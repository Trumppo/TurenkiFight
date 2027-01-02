/**
 * Local, opt-in (`?playtest=1`) export of one finished local match as a JSON file
 * (`docs/PLAYTEST_EXPORT.md`). Nothing is sent anywhere. The file is composed
 * field by field from a closed list: every value is a number, a boolean or one
 * of a fixed set of words, so no name, device or browser detail can ride along.
 * Presentation only; it reads the match and never writes to it.
 */
import { isArchetypeId, type ArchetypeId } from '../simulation/archetypes';
import { STAT_KEYS, emptyStats, type FighterStats, type MatchStats } from '../simulation/matchStats';
import { BOT_DIFFICULTY_IDS, type BotDifficulty } from '../simulation/matchOptions';
import { MATCH_DURATION_MINUTES } from '../simulation/modes';
import { SERIES_LENGTHS } from '../simulation/series';
import type { EndReason, ModeId } from '../simulation/types';

export const PLAYTEST_FILE_NAME = 'turenkifight-playtest.json';

const MODES: readonly ModeId[] = ['score-brawl', 'last-man-standing', 'deathmatch', 'wave'];
const ARENAS = ['station', 'kkauppa', 'mesku', 'tyovaentalo', 'koulu', 'sokeritehdas'] as const;
const END_REASONS: readonly EndReason[] = ['elimination', 'frag-limit', 'time', 'waves-cleared'];
const SLOT = /^P[1-8]$/;
export const RATINGS = [1, 2, 3, 4, 5] as const;

export const playtestEnabled = (search: string): boolean => new URLSearchParams(search).get('playtest') === '1';

/** What the result screen knows. Anything beyond these fields is never read. */
export type PlaytestSource = {
  mode: string;
  arena: string;
  endReason: string;
  /** Ticks from MatchStarted to MatchEnded; null when either was not seen. */
  fightTicks: number | null;
  tickRate: number;
  /** A slot, a wave team or null for a draw. */
  winner: string | null;
  durationMinutes: number;
  botDifficulty: string;
  items: boolean;
  hazards: boolean;
  seriesLength: number;
  /** Which match of the series this was, from 1. */
  seriesMatch: number;
  fighters: ReadonlyArray<{ id: string; archetype?: string; bot: boolean; place: number | null }>;
  stats: Readonly<MatchStats> | null;
};

export type PlaytestExport = {
  format: 'turenkifight-playtest';
  schemaVersion: 1;
  rating: number | null;
  match: {
    mode: ModeId | null;
    arena: (typeof ARENAS)[number] | null;
    endReason: EndReason | null;
    fightSeconds: number | null;
    winner: string | null;
  };
  settings: {
    durationMinutes: number | null;
    botDifficulty: BotDifficulty | null;
    items: boolean;
    hazards: boolean;
  };
  series: { length: number | null; match: number | null };
  fighters: Array<{
    slot: string;
    control: 'human' | 'bot';
    type: ArchetypeId;
    place: number | null;
    stats: FighterStats | null;
  }>;
};

const oneOf = <T>(allowed: readonly T[], value: unknown): T | null =>
  allowed.includes(value as T) ? value as T : null;
const count = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;

/** The figures of one fighter, key by key; whatever else the row holds stays behind. */
function statsOf(row: Readonly<FighterStats> | undefined): FighterStats | null {
  if (!row) return null;
  const stats = emptyStats();
  for (const key of STAT_KEYS) stats[key] = count(row[key]) ?? 0;
  return stats;
}

export function buildPlaytestExport(source: PlaytestSource, rating: number | null): PlaytestExport {
  const ticks = source.fightTicks === null ? null : count(source.fightTicks);
  return {
    format: 'turenkifight-playtest',
    schemaVersion: 1,
    rating: oneOf(RATINGS, rating),
    match: {
      mode: oneOf(MODES, source.mode),
      arena: oneOf(ARENAS, source.arena),
      endReason: oneOf(END_REASONS, source.endReason),
      fightSeconds: ticks === null ? null : Math.round(ticks / source.tickRate),
      winner: typeof source.winner === 'string' && (SLOT.test(source.winner)
        || source.winner === 'players' || source.winner === 'enemies') ? source.winner : null,
    },
    settings: {
      durationMinutes: oneOf(MATCH_DURATION_MINUTES, source.durationMinutes),
      botDifficulty: oneOf(BOT_DIFFICULTY_IDS, source.botDifficulty),
      items: source.items === true,
      hazards: source.hazards === true,
    },
    series: { length: oneOf(SERIES_LENGTHS, source.seriesLength), match: count(source.seriesMatch) },
    fighters: source.fighters.filter(fighter => SLOT.test(fighter.id)).map(fighter => ({
      slot: fighter.id,
      control: fighter.bot ? 'bot' : 'human',
      type: isArchetypeId(fighter.archetype) ? fighter.archetype : 'balanced',
      place: count(fighter.place),
      stats: statsOf(source.stats?.[fighter.id]),
    })),
  };
}

/** Save and the rating are also reachable without a pointer. */
export const EXPORT_KEY = 'KeyE';
/** LB and RB change the rating, View saves: none of them is used in a fight. */
export const EXPORT_PAD = { lower: 4, raise: 5, save: 8 } as const;

type PadLike = { readonly index: number; readonly buttons: ReadonlyArray<{ readonly pressed?: boolean } | undefined> };

function download(text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = PLAYTEST_FILE_NAME;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** The rating and the save button of the local result card. */
export class PlaytestPanel {
  private source: PlaytestSource | null = null;
  private readonly root = document.createElement('div');
  private readonly rating = document.createElement('select');
  private readonly button = document.createElement('button');
  private readonly status = document.createElement('span');
  private readonly held = new Map<number, Set<number>>();
  /** Enter or Space is down on the save button; it acts when the key comes up. */
  private armed = false;

  /** `bound` tells which keys a player fights with; the guidance leaves those out. */
  constructor(private readonly card: HTMLElement, before: Element | null,
    private readonly bound: (code: string) => boolean = () => false) {
    this.root.className = 'playtest-export';
    this.root.hidden = true;
    const label = document.createElement('label');
    this.rating.className = 'playtest-rating';
    this.rating.append(new Option('–', ''), ...RATINGS.map(value => new Option(String(value))));
    label.append('TUNTUMA 1–5 ', this.rating);
    this.button.type = 'button';
    this.button.className = 'playtest-save';
    this.status.className = 'playtest-status';
    this.status.setAttribute('role', 'status');
    this.root.append(label, this.button, this.status);
    card.insertBefore(this.root, before);
    this.button.addEventListener('click', () => {
      this.button.blur();
      this.save();
    });
    // Both act on release: a held Enter must not go on to start a rematch, and
    // the game cancels the browser's own Space activation on keyup.
    this.button.addEventListener('keyup', event => {
      if (!this.armed || !/^(Enter|NumpadEnter|Space)$/.test(event.code)) return;
      event.preventDefault();
      this.armed = false;
      this.button.click();
    });
    this.button.addEventListener('blur', () => { this.armed = false; });
  }

  /** Names only the keys that work with the present bindings; call again after a remap. */
  describeKeys(): void {
    const save = !this.bound(EXPORT_KEY);
    this.button.textContent = `TALLENNA JSON (${save ? 'E / ' : ''}VIEW)`;
    if (save) this.button.setAttribute('aria-keyshortcuts', 'E');
    else this.button.removeAttribute('aria-keyshortcuts');
    const digits = [0, ...RATINGS].filter(digit => !this.bound(`Digit${digit}`) || !this.bound(`Numpad${digit}`));
    const keys = digits.length === 6 ? 'näppäimet 0–5, ' : digits.length ? `näppäimet ${digits.join(' ')}, ` : '';
    this.rating.setAttribute('aria-label', `Tuntuma 1–5, valinnainen (${keys}ohjain LB / RB)`);
  }

  show(source: PlaytestSource): void {
    this.describeKeys();
    this.source = source;
    this.rating.value = '';
    this.status.textContent = '';
    this.held.clear();
    this.root.hidden = false;
  }

  hide(): void {
    this.source = null;
    this.held.clear();
    this.root.hidden = true;
  }

  /** True when the key is for a focused control of this panel and not for the game. */
  ownsKey(event: KeyboardEvent): boolean {
    if (!(event.target instanceof Node) || !this.root.contains(event.target)) return false;
    if (!/^(Enter|NumpadEnter|Space|Arrow(Up|Down|Left|Right))$/.test(event.code)) return false;
    if (event.target === this.button && /^(Enter|NumpadEnter|Space)$/.test(event.code)) {
      event.preventDefault();
      if (!event.repeat) this.armed = true;
    }
    return true;
  }

  /** The hot keys. The caller keeps them from the press that only skips the reveal. */
  key(event: KeyboardEvent): void {
    if (!this.usable() || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    const digit = /^(?:Digit|Numpad)([0-5])$/.exec(event.code)?.[1];
    if (digit !== undefined) this.rating.value = digit === '0' ? '' : digit;
    else if (event.code === EXPORT_KEY) this.save();
  }

  /** One press is one action; what is held when the card appears is not a press. */
  pads(pads: readonly PadLike[]): void {
    for (const pad of pads) {
      const now = new Set<number>(Object.values(EXPORT_PAD).filter(button => pad.buttons[button]?.pressed));
      const before = this.held.get(pad.index);
      this.held.set(pad.index, now);
      if (!before || !this.usable()) continue;
      const fresh = (button: number): boolean => now.has(button) && !before.has(button);
      const value = Number(this.rating.value);
      if (fresh(EXPORT_PAD.raise)) this.rating.value = String(Math.min(5, value + 1));
      if (fresh(EXPORT_PAD.lower)) this.rating.value = value > 1 ? String(value - 1) : '';
      if (fresh(EXPORT_PAD.save)) this.save();
    }
  }

  /** Not while the reveal runs, nor behind the statistics view. */
  private usable(): boolean {
    return this.source !== null && !this.card.hidden
      && !this.card.classList.contains('is-revealing') && !this.card.classList.contains('is-stats');
  }

  private save(): void {
    if (!this.usable()) return;
    const data = buildPlaytestExport(this.source!, this.rating.value === '' ? null : Number(this.rating.value));
    download(`${JSON.stringify(data, null, 2)}\n`);
    this.status.textContent = 'LADATTU';
  }
}
