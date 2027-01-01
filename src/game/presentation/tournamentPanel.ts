/**
 * TOURNAMENT-UI-LOCAL: the local side of the single-elimination tournament
 * prototype (`docs/TOURNAMENT.md`). `TournamentManager` holds the one current
 * tournament value of the page and `TournamentPanel` shows its setup, bracket
 * and champion. The rules are the reducer's (`simulation/tournament.ts`); the
 * scene plays each bout as an ordinary match. Nothing here is saved, sent
 * anywhere or read by the simulation.
 */
import {
  newTournament, recordTournamentMatch, startTournamentMatch, tournamentMatch,
  type TournamentRejection, type TournamentResult, type TournamentState, type TournamentTicket,
} from '../simulation/tournament';
import { displayKey, type KeyboardLayout } from '../input/keyboardMapping';
import { isLookId, LOOK_IDS, LOOK_NAMES, type LookId } from '../session/playerIdentity';
import type { PlayerId } from '../simulation/types';

export const TOURNAMENT_SIZES = [4, 8] as const;
export type TournamentSize = (typeof TOURNAMENT_SIZES)[number];
export type EntrantKind = 'human' | 'bot';
export type TournamentMode = 'score-brawl' | 'last-man-standing';
export const TOURNAMENT_MODES: readonly TournamentMode[] = ['score-brawl', 'last-man-standing'];
export const ENTRANT_NAME_MAX = 12;

const MODE_LABELS: Record<TournamentMode, string> = {
  'score-brawl': 'Score Brawl',
  'last-man-standing': 'Last Man Standing',
};
const KIND_LABELS: Record<EntrantKind, string> = { human: 'IHMINEN', bot: 'BOTTI' };
/** The two seats of a bout, in the order the tournament lists its players. */
const SEATS = ['P1', 'P2'] as const;
type Seat = (typeof SEATS)[number];

/** One entrant as the form gives it. The name is the entrant's id in the tournament. */
export type EntrantSetup = { readonly name: string; readonly kind: EntrantKind; readonly look: LookId };
export type TournamentSetup = {
  readonly size: TournamentSize;
  readonly mode: TournamentMode;
  readonly entrants: readonly EntrantSetup[];
};

/** A name as the tournament keeps it: single spaces, trimmed, at most 12 characters. */
export function normalizeName(raw: string): string {
  return Array.from(raw.replace(/\s+/g, ' ').trim()).slice(0, ENTRANT_NAME_MAX).join('');
}

/** The first problem with the setup in Finnish, or null when it can be played. */
export function setupProblem(setup: TournamentSetup): string | null {
  if (!TOURNAMENT_SIZES.includes(setup.size)) return 'Valitse 4 tai 8 osallistujaa.';
  if (!TOURNAMENT_MODES.includes(setup.mode)) return 'Valitse pelimuoto.';
  const entrants = setup.entrants.slice(0, setup.size);
  if (entrants.length < setup.size) return 'Täytä kaikki osallistujapaikat.';
  const names = entrants.map(entrant => normalizeName(entrant.name));
  if (names.some(name => name === '')) return 'Anna jokaiselle osallistujalle nimi.';
  if (new Set(names.map(name => name.toLowerCase())).size !== names.length) return 'Kahdella osallistujalla ei saa olla samaa nimeä.';
  if (!entrants.every(entrant => isLookId(entrant.look))) return 'Valitse jokaiselle osallistujalle hahmo.';
  if (new Set(entrants.map(entrant => entrant.look)).size !== entrants.length) return 'Kahdella osallistujalla ei saa olla samaa hahmoa.';
  return null;
}

/** The entrants of a setup that has no problem, names normalized, in the order given. */
export function normalizedEntrants(setup: TournamentSetup): EntrantSetup[] {
  return setup.entrants.slice(0, setup.size).map(entrant => ({ ...entrant, name: normalizeName(entrant.name) }));
}

export type BoutSeat = { readonly id: Seat; readonly entrant: EntrantSetup };
export type TournamentBout = {
  readonly ticket: TournamentTicket;
  readonly seats: readonly [BoutSeat, BoutSeat];
};

/** What a bout ended with, as the tournament records it. */
export type BoutOutcome = {
  readonly applied: boolean;
  readonly winner: string | null;
  readonly draw: boolean;
  readonly champion: string | null;
  readonly reason?: TournamentRejection;
};

const randomId = (): string => Array.from(crypto.getRandomValues(new Uint32Array(4)), part => part.toString(36)).join('-');
const randomSeed = (): number => crypto.getRandomValues(new Uint32Array(1))[0]!;

/**
 * The only holder of the tournament value. Every transition reads the current
 * value and stores its successor in the same synchronous step, so a report that
 * arrives twice or late meets the value as it is now and is refused.
 */
export class TournamentManager {
  private current: TournamentState | null = null;
  private entrants: readonly EntrantSetup[] = [];
  private mode: TournamentMode = 'score-brawl';
  private generation = 0;
  /** The bout being played; null when none is, so a result is wanted for none. */
  private bout: TournamentBout | null = null;

  constructor(
    private readonly newId: () => string = randomId,
    private readonly newSeed: () => number = randomSeed,
  ) {}

  get tournament(): TournamentState | null { return this.current; }
  get running(): TournamentBout | null { return this.bout; }
  get chosenMode(): TournamentMode { return this.mode; }
  /** The entrants of the current tournament, names normalized. */
  get roster(): readonly EntrantSetup[] { return this.entrants; }

  /** A tournament at its first bout, replacing any earlier one. Throws on a setup with a problem. */
  begin(setup: TournamentSetup): TournamentState {
    const problem = setupProblem(setup);
    if (problem) throw new Error(problem);
    this.entrants = normalizedEntrants(setup);
    this.mode = setup.mode;
    this.bout = null;
    this.current = newTournament(
      { tournamentId: this.newId(), generation: ++this.generation },
      this.entrants.map(entrant => entrant.name),
      this.newSeed(),
    );
    return this.current;
  }

  end(): void {
    this.current = null;
    this.entrants = [];
    this.bout = null;
  }

  /**
   * The next bout, or null when there is none. Starting again while a bout is
   * running abandons it: the tournament then refuses its old result.
   */
  start(): TournamentBout | null {
    if (!this.current) return null;
    const started = startTournamentMatch(this.current, this.current);
    if (!started.applied) return null;
    this.current = started.tournament;
    const match = tournamentMatch(this.current);
    if (!match) return null;
    const [first, second] = match.players;
    this.bout = {
      ticket: match.ticket,
      seats: [{ id: 'P1', entrant: this.entrantNamed(first) }, { id: 'P2', entrant: this.entrantNamed(second) }],
    };
    return this.bout;
  }

  /** The player left the bout: nothing is recorded and the bout stays to be played. */
  abandon(): void {
    this.bout = null;
  }

  /** Reports the bout: the winning seat, or null for a draw (which is played again). */
  record(side: PlayerId | null): BoutOutcome | null {
    const bout = this.bout;
    if (!this.current || !bout) return null;
    const seat = bout.seats.find(candidate => candidate.id === side);
    const result: TournamentResult = seat ? { kind: 'win', winner: seat.entrant.name } : { kind: 'draw' };
    const step = recordTournamentMatch(this.current, { ticket: bout.ticket, result });
    this.current = step.tournament;
    if (!step.applied) {
      this.bout = null;
      return { applied: false, winner: null, draw: false, champion: null, reason: step.reason };
    }
    this.bout = null;
    return {
      applied: true,
      winner: seat ? seat.entrant.name : null,
      draw: !seat,
      champion: step.tournament.champion,
    };
  }

  /** Ids of the seats that are bots in a bout. */
  botSeats(bout: TournamentBout): Seat[] {
    return bout.seats.filter(seat => seat.entrant.kind === 'bot').map(seat => seat.id);
  }

  private entrantNamed(name: string | null): EntrantSetup {
    const entrant = this.entrants.find(candidate => candidate.name === name);
    if (!entrant) throw new Error('Unknown tournament entrant');
    return entrant;
  }
}

/** The bout as the Finnish text of a result: who won, or that it is played again. */
export function resultNote(outcome: BoutOutcome): string {
  if (!outcome.applied) return 'Tulosta ei kirjattu.';
  if (outcome.draw) return 'Tasapeli: ottelu pelataan uudelleen.';
  if (outcome.champion) return `${outcome.winner} voitti turnauksen!`;
  return `${outcome.winner} voitti ottelun.`;
}

/** The name of a round counted from the final: 1 is the final, 2 the semi-finals. */
export function roundLabel(round: number, rounds: number): string {
  const fromFinal = rounds - 1 - round;
  if (fromFinal === 0) return 'Finaali';
  if (fromFinal === 1) return 'Välierä';
  return 'Neljännesvälierä';
}

export type BracketPlayer = { readonly name: string | null; readonly kind: EntrantKind | null; readonly look: LookId | null; readonly winner: boolean };
export type BracketBout = {
  readonly round: number;
  readonly match: number;
  readonly label: string;
  readonly state: 'played' | 'current' | 'locked';
  readonly players: readonly [BracketPlayer, BracketPlayer];
  /** Draws so far in this bout; it is played again after each. */
  readonly draws: number;
};

/** The bracket as rows of bouts, round by round, with the entrants' kind and costume. */
export function bracketView(tournament: TournamentState, roster: readonly EntrantSetup[]): BracketBout[][] {
  const rounds = tournament.rounds.length;
  const find = (name: string | null) => roster.find(entrant => entrant.name === name) ?? null;
  return tournament.rounds.map((bouts, round) => bouts.map((bout, match): BracketBout => {
    const current = tournament.current?.round === round && tournament.current.match === match;
    const state = bout.winner !== null ? 'played' : current ? 'current' : 'locked';
    const player = (name: string | null): BracketPlayer => {
      const entrant = find(name);
      return { name, kind: entrant?.kind ?? null, look: entrant?.look ?? null, winner: name !== null && name === bout.winner };
    };
    return {
      round, match, label: roundLabel(round, rounds), state,
      players: [player(bout.players[0]), player(bout.players[1])],
      draws: tournament.results.filter(entry => entry.round === round && entry.match === match && entry.result.kind === 'draw').length,
    };
  }));
}

/**
 * One seat of the next bout and what drives it. A human seat is driven by the pad bound to the seat when there is
 * one (a pad replaces the keys of its seat), otherwise by the seat's keyboard layout. Bots ignore both.
 */
export type BoutControl = {
  readonly seat: 'P1' | 'P2';
  readonly name: string | null;
  readonly kind: EntrantKind | null;
  /** The seat's keyboard layout, as shown to the player. */
  readonly keys: string;
  /** The index of the pad bound to the seat, or undefined. */
  readonly pad: number | undefined;
};

/** The keys of a layout as the player reads them: the moves, then the four buttons. */
export function keysText(layout: KeyboardLayout): string {
  const moves = [...layout.moveX, ...layout.moveY].map(displayKey).join(' ');
  const buttons = [layout.jump, layout.punch, layout.kick, layout.jumpkick].map(displayKey).join(' ');
  return `${moves} · ${buttons}`;
}

/** One seat of the next bout, in the card's words: who plays it and with what. */
export function controlLine(control: BoutControl): string {
  const who = `${control.seat} ${control.name ?? '?'}`;
  if (control.kind === 'bot') {
    return control.pad === undefined ? `${who} (botti)` : `${who} (botti) · pad ${control.pad + 1} ei käytössä`;
  }
  const how = control.pad === undefined ? `näppäimet ${control.keys}` : `pad ${control.pad + 1}`;
  return `${who} (ihminen): ${how}`;
}

/** How a pad gets a seat on the bracket card. */
export const PAD_HINT = 'Padi: A tai Start liittää ensimmäisen padin P1:een, Start toisen P2:een. Muut padit eivät ohjaa korttia.';

/** The line under the bracket: the bout to play next, or the champion. */
export function statusLine(tournament: TournamentState, roster: readonly EntrantSetup[]): string {
  if (tournament.champion) return `MESTARI: ${tournament.champion}`;
  const position = tournament.current;
  if (!position) return '';
  const bout = tournament.rounds[position.round]![position.match]!;
  const side = (name: string | null) => {
    const entrant = roster.find(candidate => candidate.name === name);
    return `${name} (${entrant ? KIND_LABELS[entrant.kind].toLowerCase() : '?'})`;
  };
  const draws = tournament.results.some(entry => entry.round === position.round && entry.match === position.match
    && entry.result.kind === 'draw');
  const next = `Seuraava ottelu: ${side(bout.players[0])} vs ${side(bout.players[1])}`;
  return draws ? `${next} · uusinta` : next;
}

/** The two roles of a player in the panel's text. */
export const kindLabel = (kind: EntrantKind | null): string => (kind ? KIND_LABELS[kind] : '');
export const modeLabel = (mode: TournamentMode): string => MODE_LABELS[mode];

export type TournamentActions = {
  begin(setup: TournamentSetup): void;
  play(): void;
  leave(): void;
};

type EntrantRow = { readonly item: HTMLLIElement; readonly name: HTMLInputElement; readonly kind: HTMLSelectElement; readonly look: HTMLSelectElement };

const DEFAULT_NAMES = ['Ada', 'Bo', 'Cy', 'Dee', 'Eve', 'Fi', 'Gus', 'Hal'];

/**
 * The card over the arena: the setup form, the bracket and the champion. Its
 * buttons are assigned, not added, so a later scene on the page replaces them.
 */
export class TournamentPanel {
  private readonly setupView: HTMLElement;
  private readonly bracketRoot: HTMLElement;
  private readonly sizeSelect: HTMLSelectElement;
  private readonly modeSelect: HTMLSelectElement;
  private readonly rows: EntrantRow[];
  private readonly message: HTMLElement;
  private readonly rounds: HTMLElement;
  private readonly status: HTMLElement;
  private readonly controlsText: HTMLElement;
  private readonly padHint: HTMLElement;
  private readonly champion: HTMLElement;
  private readonly play: HTMLButtonElement;

  private constructor(private readonly root: HTMLElement, private readonly actions: TournamentActions) {
    this.setupView = root.querySelector<HTMLElement>('#tournament-setup')!;
    this.bracketRoot = root.querySelector<HTMLElement>('#tournament-bracket-view')!;
    this.sizeSelect = root.querySelector<HTMLSelectElement>('#tournament-size')!;
    this.modeSelect = root.querySelector<HTMLSelectElement>('#tournament-mode')!;
    this.message = root.querySelector<HTMLElement>('#tournament-message')!;
    this.rounds = root.querySelector<HTMLElement>('#tournament-rounds')!;
    this.status = root.querySelector<HTMLElement>('#tournament-status')!;
    this.controlsText = root.querySelector<HTMLElement>('#tournament-controls')!;
    this.padHint = root.querySelector<HTMLElement>('#tournament-pad-hint')!;
    this.champion = root.querySelector<HTMLElement>('#tournament-champion')!;
    this.play = root.querySelector<HTMLButtonElement>('#tournament-play')!;
    this.rows = this.buildRows(root.querySelector<HTMLElement>('#tournament-entrants')!);
    this.modeSelect.replaceChildren(...TOURNAMENT_MODES.map(mode => new Option(MODE_LABELS[mode], mode)));
    this.sizeSelect.onchange = () => { this.sizeSelect.blur(); this.showRows(Number(this.sizeSelect.value)); };
    this.showRows(Number(this.sizeSelect.value));
    root.querySelector<HTMLButtonElement>('#tournament-begin')!.onclick = event => {
      (event.currentTarget as HTMLElement).blur();
      const setup = this.readSetup();
      const problem = setupProblem(setup);
      if (problem) { this.message.textContent = problem; return; }
      this.message.textContent = '';
      this.actions.begin(setup);
    };
    this.play.onclick = () => { this.play.blur(); this.actions.play(); };
    root.querySelector<HTMLButtonElement>('#tournament-leave')!.onclick = event => {
      (event.currentTarget as HTMLElement).blur();
      this.actions.leave();
    };
    root.querySelector<HTMLButtonElement>('#tournament-setup-leave')!.onclick = event => {
      (event.currentTarget as HTMLElement).blur();
      this.actions.leave();
    };
  }

  static find(actions: TournamentActions): TournamentPanel | undefined {
    const root = document.getElementById('tournament-panel');
    return root ? new TournamentPanel(root, actions) : undefined;
  }

  /** The setup form, with the entrants as last chosen. */
  showSetup(): void {
    this.root.classList.remove('is-champion');
    this.setupView.hidden = false;
    this.bracketRoot.hidden = true;
    this.root.hidden = false;
  }

  /** The bracket of the current tournament, or its champion screen once there is one. */
  /** The seat lines of the next bout. Called again whenever a pad joins or leaves; the text changes only when it must. */
  showControls(controls: readonly BoutControl[], won: boolean): void {
    const controlText = controls.length ? `Seuraavan ottelun ohjaus: ${controls.map(controlLine).join(' · ')}` : '';
    if (this.controlsText.textContent !== controlText) this.controlsText.textContent = controlText;
    if (this.padHint.textContent !== PAD_HINT) this.padHint.textContent = PAD_HINT;
    // The champion's card has no next bout to control.
    this.controlsText.hidden = won || !controls.length;
    this.padHint.hidden = won;
  }

  showBracket(tournament: TournamentState, roster: readonly EntrantSetup[], note: string, mode: TournamentMode,
    controls: readonly BoutControl[]): void {
    this.setupView.hidden = true;
    this.bracketRoot.hidden = false;
    this.root.hidden = false;
    const won = tournament.champion !== null;
    this.showControls(controls, won);
    this.root.classList.toggle('is-champion', won);
    this.champion.hidden = !won;
    if (won && this.champion.textContent !== `MESTARI: ${tournament.champion}`) {
      this.champion.textContent = `MESTARI: ${tournament.champion}`;
    }
    const line = won ? '' : [note, statusLine(tournament, roster)].filter(Boolean).join(' · ');
    if (this.status.textContent !== line) this.status.textContent = line;
    this.status.hidden = won;
    this.play.hidden = won;
    const label = tournament.current ? `PELAA: ${roundLabel(tournament.current.round, tournament.rounds.length).toUpperCase()}` : '';
    if (this.play.textContent !== label) this.play.textContent = label;
    this.rounds.replaceChildren(...bracketView(tournament, roster).map(bouts => this.roundElement(bouts, mode)));
    this.root.setAttribute('aria-label', `Turnaus, kokeilu, ${modeLabel(mode)}`);
  }

  hide(): void {
    this.root.hidden = true;
  }

  /** The form as it stands: size, mode and each shown entrant. */
  readSetup(): TournamentSetup {
    const size = Number(this.sizeSelect.value) as TournamentSize;
    return {
      size,
      mode: this.modeSelect.value as TournamentMode,
      entrants: this.rows.slice(0, size).map(row => ({
        name: row.name.value,
        kind: row.kind.value as EntrantKind,
        look: row.look.value as LookId,
      })),
    };
  }

  private showRows(size: number): void {
    this.rows.forEach((row, index) => { row.item.hidden = index >= size; });
  }

  private buildRows(list: HTMLElement): EntrantRow[] {
    const rows = DEFAULT_NAMES.map((name, index): EntrantRow => {
      const item = document.createElement('li');
      const label = (text: string) => { const span = document.createElement('span'); span.textContent = text; return span; };
      const nameInput = document.createElement('input');
      nameInput.type = 'text';
      nameInput.maxLength = ENTRANT_NAME_MAX;
      nameInput.autocomplete = 'off';
      nameInput.spellcheck = false;
      nameInput.value = name;
      nameInput.setAttribute('aria-label', `Osallistuja ${index + 1} nimi`);
      const kind = select(`Osallistuja ${index + 1} tyyppi`, [['human', 'Ihminen'], ['bot', 'Botti']]);
      const look = select(`Osallistuja ${index + 1} hahmo`, LOOK_IDS.map(id => [id, `${id} ${LOOK_NAMES[id]}`]));
      kind.value = index === 0 ? 'human' : 'bot';
      look.value = LOOK_IDS[index]!;
      item.append(label(`${index + 1}.`), nameInput, kind, look);
      return { item, name: nameInput, kind, look };
    });
    list.replaceChildren(...rows.map(row => row.item));
    return rows;
  }

  private roundElement(bouts: readonly BracketBout[], mode: TournamentMode): HTMLElement {
    const section = document.createElement('li');
    section.className = 'tournament-round';
    const heading = document.createElement('h3');
    heading.textContent = bouts[0]?.label ?? '';
    const list = document.createElement('ol');
    list.replaceChildren(...bouts.map(bout => this.boutElement(bout, mode)));
    section.append(heading, list);
    return section;
  }

  private boutElement(bout: BracketBout, mode: TournamentMode): HTMLElement {
    const item = document.createElement('li');
    item.className = 'tournament-bout';
    item.dataset.state = bout.state;
    item.dataset.round = String(bout.round);
    item.dataset.match = String(bout.match);
    if (bout.state === 'current') item.setAttribute('aria-current', 'step');
    for (const player of bout.players) {
      const side = document.createElement('span');
      side.className = 'tournament-side';
      if (player.winner) side.dataset.winner = '';
      const name = document.createElement('b');
      name.textContent = player.name ?? '?';
      const kind = document.createElement('i');
      kind.textContent = kindLabel(player.kind);
      side.append(name, kind);
      item.append(side);
    }
    if (bout.draws > 0) {
      const draws = document.createElement('small');
      draws.textContent = `tasapeli ${bout.draws}×`;
      item.append(draws);
    }
    item.title = `${modeLabel(mode)} · ${bout.label}`;
    return item;
  }
}

/** A select built from code, with its options given as [value, label] pairs. */
function select(label: string, options: ReadonlyArray<readonly [string, string]>): HTMLSelectElement {
  const element = document.createElement('select');
  element.setAttribute('aria-label', label);
  element.replaceChildren(...options.map(([value, text]) => new Option(text, value)));
  return element;
}
