/**
 * Repeatable report of bots fighting bots (PLAYTEST-BOT-REPORT), see
 * `docs/BOT_REPORT.md`. Every number is counted from consecutive simulation
 * states; the same settings give the same bytes, so there is no timestamp,
 * path or machine detail here. It drives the game and changes nothing in it.
 */
import type { CostumeSetup } from '../../tests/costumeBalance';
import { BOT_PERSONALITIES, botInputs, botPersonality, type BotPersonality } from '../../src/game/input/botPolicy';
import { outputSegments, OUTPUT_ROOT } from './reportOutput';
import { LOOK_ARCHETYPES, LOOK_IDS, LOOK_NAMES, LOOK_SPECIALS, type LookId } from '../../src/game/session/playerIdentity';
import { ARENA_RULE_IDS, type ArenaRuleId } from '../../src/game/simulation/arenas';
import { createMatchStats, emptyStats, recordTick, type FighterStats, type MatchStats } from '../../src/game/simulation/matchStats';
import { COUNTDOWN_TICKS, createState, MATCH_TICKS, step, TICK_RATE } from '../../src/game/simulation/step';
import type { EndReason, GameState, ModeId } from '../../src/game/simulation/types';

export const REPORT_MODES = ['score-brawl', 'last-man-standing', 'deathmatch'] as const satisfies readonly ModeId[];
export type ReportMode = (typeof REPORT_MODES)[number];
export const REPORT_ARENAS: readonly ArenaRuleId[] = ARENA_RULE_IDS;
/** Every match has one fighter of each costume. */
export const REPORT_FIGHTERS = LOOK_IDS.length;
/** Keeps a run light on a shared four-core machine. */
export const MAX_SEEDS = 5;
export const DEFAULT_MAX_TICKS = COUNTDOWN_TICKS + MATCH_TICKS + 10;

export type ReportOptions = {
  seeds?: readonly number[];
  modes?: readonly ReportMode[];
  arenas?: readonly ArenaRuleId[];
  /** Simulation ticks per match, countdown included; a match cut short has no duration. */
  maxTicks?: number;
};

export type ReportSetup = CostumeSetup & { mode: ReportMode; arenaId: ArenaRuleId };

/** What one fighter did: the game's own match statistics plus what only the report counts. */
export type FighterRow = FighterStats & {
  specialHits: number;
  guards: number;
  knockdowns: number;
  /** Knocked out without a `Knockout` event: an arena event or the shrinking zone. */
  unattributedDeaths: number;
  /** Ticks on the feet or in the air: not knocked out, down, carried or thrown. */
  activeTicks: number;
  crowdedTicks: number;
};

export type MatchMeasurement = {
  finished: boolean;
  endReason: EndReason | null;
  fightingTicks: number;
  /** Fighting ticks up to and including the first hit; null when nothing hit. */
  firstHitTick: number | null;
  rows: Record<string, FighterRow>;
};

export type Spread = { mean: number; min: number; max: number };
type Totals = {
  hits: number; blocks: number; guards: number; knockdowns: number; kos: number; unattributedDeaths: number;
  specialUses: number; specialHits: number;
};
/** Every metric is null for a group with no matches. */
export type Summary = { [K in keyof Totals]: number | null } & {
  matches: number;
  finished: number;
  /** Over finished matches only. */
  durationSeconds: Spread | null;
  firstHitSeconds: Spread | null;
  matchesWithoutHit: number | null;
  crowdedPct: number | null;
};
/** The fighters of one costume or one seat, added up. */
export type FighterSummary = {
  entries: number;
  hits: number | null; taken: number | null; damage: number | null; blocks: number | null; guards: number | null;
  knockdowns: number | null; kos: number | null; unattributedDeaths: number | null; throws: number | null;
  items: number | null; specialUses: number | null; specialHits: number | null; crowdedPct: number | null;
};
export type CostumeSummary = FighterSummary & { name: string };
export type Seat = `P${number}`;
export type SeatSummary = FighterSummary & {
  /** Where the seat starts a match; a respawn is aimed back there. */
  spawn: { x: number; y: number };
  /** What else sat there, in matches: the figures of a seat mix these with its place. */
  costumes: Partial<Record<LookId, number>>;
  personalities: Partial<Record<BotPersonality, number>>;
};
export type ReportMatch = Summary & {
  mode: ReportMode; arena: ArenaRuleId; seed: number; looks: readonly LookId[]; endReason: EndReason | null;
};
export type BotReport = {
  schemaVersion: 1;
  title: string;
  config: {
    seeds: number[]; modes: ReportMode[]; arenas: ArenaRuleId[]; fighters: number; maxTicks: number;
    botDifficulty: 'normal'; items: true; arenaEvents: true; matchMinutes: number; ticksPerSecond: number;
  };
  coverage: { matches: number; finished: number; modesNotRun: ReportMode[]; arenasNotRun: ArenaRuleId[] };
  totals: Summary;
  byMode: Record<ReportMode, Summary>;
  byArena: Record<ArenaRuleId, Summary>;
  byCostume: Record<LookId, CostumeSummary>;
  bySeat: Record<Seat, SeatSummary>;
  matches: ReportMatch[];
  notMeasured: string[];
};

const NOT_MEASURED = [
  'Ihmispelaaminen: hauskuus, tuntuma, vaikeus ja se, ehtiikö varoitukseen reagoida.',
  'Kuva, ääni, ruudun luettavuus ja ohjaimet.',
  'Verkkopeli: viive ja ennakointi.',
  'Aaltotila (wave), harjoittelu ja muut kuin kahdeksan taistelijan ottelut.',
  'Helpot ja vaikeat botit, esineet tai areenatapahtumat pois sekä 1 ja 3 minuutin ottelut.',
  'Kuka tai mikä aiheutti areenatapahtuman tai kutistuvan alueen tyrmäyksen: simulaatio ei kerro sitä.',
];

const seedList = (seeds: readonly number[]): number[] => {
  if (!seeds.length || seeds.length > MAX_SEEDS) throw new Error(`Give 1-${MAX_SEEDS} seeds`);
  if (seeds.some(seed => !Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff)) throw new Error('A seed is a whole number 0-4294967295');
  if (new Set(seeds).size !== seeds.length) throw new Error('Seeds must differ');
  return [...seeds].sort((a, b) => a - b);
};
/** The known values that were asked for, in their own order, so the order of a request changes nothing. */
const chosen = <T extends string>(all: readonly T[], wanted: readonly string[] | undefined, what: string): T[] => {
  if (!wanted) return [...all];
  const unknown = wanted.find(value => !(all as readonly string[]).includes(value));
  if (unknown !== undefined || !wanted.length) throw new Error(`Unknown ${what}: ${unknown ?? '(none)'}; use ${all.join(', ')}`);
  return all.filter(value => wanted.includes(value));
};

/**
 * One match per seed, mode and arena. Each depends on those three only, so a
 * partial run repeats the same matches as a full one. Costumes rotate through
 * the start places from match to match.
 */
export function reportSetups(options: ReportOptions = {}): ReportSetup[] {
  const modes = chosen(REPORT_MODES, options.modes, 'mode');
  const arenas = chosen(REPORT_ARENAS, options.arenas, 'arena');
  return seedList(options.seeds ?? [1]).flatMap(seed => modes.flatMap(mode => arenas.map(arenaId => {
    const turn = seed + 5 * REPORT_MODES.indexOf(mode) + REPORT_ARENAS.indexOf(arenaId);
    const looks = LOOK_IDS.map((_, slot) => LOOK_IDS[(slot + turn) % LOOK_IDS.length]!);
    return { mode, arenaId, ...(arenaId === 'station' ? {} : { arena: arenaId }), looks, seed };
  })));
}

/** The match as the local game creates it: each costume with its type and special move. */
export function reportState(setup: ReportSetup): { state: GameState; ids: string[] } {
  const ids = setup.looks.map((_, index) => `P${index + 1}`);
  const of = <T>(table: Record<LookId, T>) => Object.fromEntries(ids.map((id, index) => [id, table[setup.looks[index]!]]));
  const state = createState({
    ids, mode: setup.mode, ...(setup.arena ? { arena: setup.arena } : {}),
    archetypes: of(LOOK_ARCHETYPES), specials: of(LOOK_SPECIALS),
  });
  return { state, ids };
}

const emptyRow = (): FighterRow =>
  ({ ...emptyStats(), specialHits: 0, guards: 0, knockdowns: 0, unattributedDeaths: 0, activeTicks: 0, crowdedTicks: 0 });

/** Adds what only the report counts between two consecutive states of a fight. */
export function countTick(rows: Record<string, FighterRow>, previous: GameState, next: GameState): void {
  if (previous.phase !== 'fighting') return;
  for (const event of next.events) {
    if (event.type !== 'HitLanded') continue;
    const special = previous.fighters.find(f => f.id === event.attacker)?.special;
    if (special && event.move === special) rows[event.attacker!]!.specialHits++;
  }
  for (const after of next.fighters) {
    const row = rows[after.id];
    const before = previous.fighters.find(f => f.id === after.id);
    if (!row || !before) continue;
    if (!before.guardFrames && after.guardFrames) row.guards++;
    if (!before.downTicks && after.downTicks) row.knockdowns++;
    const out = (!before.koTimer && after.koTimer > 0) || (!before.eliminated && !!after.eliminated);
    if (out && !next.events.some(event => event.type === 'Knockout' && event.target === after.id)) row.unattributedDeaths++;
    if (after.eliminated || after.koTimer || after.downTicks || after.carriedBy || after.thrownBy) continue;
    row.activeTicks++;
    // The crowding measure of tests/botMetrics.ts: two or more others within 24 x 12 px.
    const near = next.fighters.filter(other => other.id !== after.id && !other.eliminated && !other.koTimer
      && Math.abs(other.x - after.x) <= 24 && Math.abs(other.y - after.y) <= 12).length;
    if (near >= 2) row.crowdedTicks++;
  }
}

/** Plays one match of bots to its end, or to `maxTicks`. */
export function measureMatch(start: GameState, ids: readonly string[], seed: number, maxTicks = DEFAULT_MAX_TICKS): MatchMeasurement {
  let state = start;
  const stats: MatchStats = createMatchStats(start);
  const rows: Record<string, FighterRow> = Object.fromEntries(ids.map(id => [id, emptyRow()]));
  let fightingTicks = 0;
  let firstHitTick: number | null = null;
  let endReason: EndReason | null = null;
  for (let tick = 0; tick < maxTicks && state.phase !== 'results'; tick++) {
    const next = step(state, botInputs(state, [...ids], seed));
    if (state.phase === 'fighting') {
      fightingTicks++;
      if (firstHitTick === null && next.events.some(event => event.type === 'HitLanded')) firstHitTick = fightingTicks;
      recordTick(stats, state, next);
      countTick(rows, state, next);
    }
    endReason = next.events.find(event => event.type === 'MatchEnded')?.reason ?? endReason;
    state = next;
  }
  for (const id of ids) Object.assign(rows[id]!, stats[id]);
  return { finished: state.phase === 'results', endReason, fightingTicks, firstHitTick, rows };
}

type Played = ReportSetup & MatchMeasurement;

const round = (value: number, decimals = 2): number => Math.round(value * 10 ** decimals) / 10 ** decimals;
const percent = (value: number, of: number): number | null => (of ? round(100 * value / of, 1) : null);
const spread = (ticks: readonly number[]): Spread | null => (ticks.length ? {
  mean: round(ticks.reduce((sum, value) => sum + value, 0) / ticks.length / TICK_RATE),
  min: round(Math.min(...ticks) / TICK_RATE),
  max: round(Math.max(...ticks) / TICK_RATE),
} : null);
const sum = (rows: readonly FighterRow[], key: keyof FighterRow): number => rows.reduce((total, row) => total + row[key], 0);

function summarise(matches: readonly Played[]): Summary {
  const rows = matches.flatMap(match => Object.values(match.rows));
  const count = (key: keyof FighterRow) => (matches.length ? sum(rows, key) : null);
  return {
    matches: matches.length,
    finished: matches.filter(match => match.finished).length,
    durationSeconds: spread(matches.filter(match => match.finished).map(match => match.fightingTicks)),
    firstHitSeconds: spread(matches.flatMap(match => (match.firstHitTick === null ? [] : [match.firstHitTick]))),
    matchesWithoutHit: matches.length ? matches.filter(match => match.firstHitTick === null).length : null,
    hits: count('hits'), blocks: count('blocks'), guards: count('guards'), knockdowns: count('knockdowns'),
    kos: count('kos'), unattributedDeaths: count('unattributedDeaths'),
    specialUses: count('specials'), specialHits: count('specialHits'),
    crowdedPct: percent(sum(rows, 'crowdedTicks'), sum(rows, 'activeTicks')),
  };
}

function summariseFighters(rows: readonly FighterRow[]): FighterSummary {
  const count = (key: keyof FighterRow) => (rows.length ? sum(rows, key) : null);
  return {
    entries: rows.length,
    hits: count('hits'), taken: count('taken'), damage: count('damage'), blocks: count('blocks'), guards: count('guards'),
    knockdowns: count('knockdowns'), kos: count('kos'), unattributedDeaths: count('unattributedDeaths'),
    throws: count('throws'), items: count('items'), specialUses: count('specials'), specialHits: count('specialHits'),
    crowdedPct: percent(sum(rows, 'crowdedTicks'), sum(rows, 'activeTicks')),
  };
}

const summariseCostume = (look: LookId, matches: readonly Played[]): CostumeSummary => ({
  name: LOOK_NAMES[look],
  ...summariseFighters(matches.flatMap(match =>
    match.looks.flatMap((worn, index) => (worn === look ? [match.rows[`P${index + 1}`]!] : [])))),
});

/** How many matches had each value, in the order of `all`. */
function tally<T extends string>(all: readonly T[], values: readonly T[]): Partial<Record<T, number>> {
  return Object.fromEntries(all.flatMap(key => {
    const times = values.filter(value => value === key).length;
    return times ? [[key, times]] : [];
  })) as Partial<Record<T, number>>;
}

/** Seats are the start places: the simulation puts P1-P8 in the same spots in every match. */
function summariseSeats(matches: readonly Played[]): Record<Seat, SeatSummary> {
  const ids = LOOK_IDS.map((_, index): Seat => `P${index + 1}`);
  const start = createState({ ids });
  return Object.fromEntries(ids.map((id, index) => {
    const { x, y } = start.fighters[index]!;
    return [id, {
      spawn: { x: round(x), y: round(y) },
      costumes: tally(LOOK_IDS, matches.map(match => match.looks[index]!)),
      personalities: tally(BOT_PERSONALITIES, matches.map(match => botPersonality(start, id, match.seed))),
      ...summariseFighters(matches.map(match => match.rows[id]!)),
    }];
  })) as Record<Seat, SeatSummary>;
}

export function buildReport(options: ReportOptions = {}): BotReport {
  const maxTicks = options.maxTicks ?? DEFAULT_MAX_TICKS;
  if (!Number.isSafeInteger(maxTicks) || maxTicks < 1 || maxTicks > DEFAULT_MAX_TICKS) throw new Error(`maxTicks is 1-${DEFAULT_MAX_TICKS}`);
  const modes = chosen(REPORT_MODES, options.modes, 'mode');
  const arenas = chosen(REPORT_ARENAS, options.arenas, 'arena');
  const played: Played[] = reportSetups(options).map(setup => {
    const { state, ids } = reportState(setup);
    return { ...setup, ...measureMatch(state, ids, setup.seed, maxTicks) };
  });
  const group = <T extends string>(keys: readonly T[], of: (match: Played) => T) =>
    Object.fromEntries(keys.map(key => [key, summarise(played.filter(match => of(match) === key))])) as Record<T, Summary>;
  return {
    schemaVersion: 1,
    title: 'TurenkiFight-bottiraportti: botit vastaan botit',
    config: {
      seeds: seedList(options.seeds ?? [1]), modes, arenas, fighters: REPORT_FIGHTERS, maxTicks,
      botDifficulty: 'normal', items: true, arenaEvents: true, matchMinutes: MATCH_TICKS / TICK_RATE / 60, ticksPerSecond: TICK_RATE,
    },
    coverage: {
      matches: played.length,
      finished: played.filter(match => match.finished).length,
      modesNotRun: REPORT_MODES.filter(mode => !modes.includes(mode)),
      arenasNotRun: REPORT_ARENAS.filter(arena => !arenas.includes(arena)),
    },
    totals: summarise(played),
    byMode: group(REPORT_MODES, match => match.mode),
    byArena: group(REPORT_ARENAS, match => match.arenaId),
    byCostume: Object.fromEntries(LOOK_IDS.map(look => [look, summariseCostume(look, played)])) as Record<LookId, CostumeSummary>,
    bySeat: summariseSeats(played),
    matches: played.map(match => ({
      mode: match.mode, arena: match.arenaId, seed: match.seed, looks: match.looks, endReason: match.endReason,
      ...summarise([match]),
    })),
    notMeasured: [...NOT_MEASURED],
  };
}

export const reportJson = (report: BotReport): string => `${JSON.stringify(report, null, 2)}\n`;

const MISSING = 'puuttuu';
const cell = (value: number | string | null): string => (value === null ? MISSING : String(value));
const seconds = (value: Spread | null): string => (value ? `${value.mean} (${value.min}–${value.max})` : MISSING);
const table = (head: readonly string[], rows: readonly (readonly string[])[]): string =>
  [head, head.map(() => '---'), ...rows].map(row => `| ${row.join(' | ')} |`).join('\n');
const SUMMARY_HEAD = ['Ottelut', 'Päättyneet', 'Kesto s', '1. osuma s', 'Ilman osumaa', 'Osumat', 'Torjunnat', 'Torjunta-asennot',
  'Kaadot', 'KO', 'Muu tyrmäys', 'Erikoiset', 'Erikoisosumat', 'Ruuhka %'];
const summaryCells = (s: Summary): string[] => [
  cell(s.matches), cell(s.finished), seconds(s.durationSeconds), seconds(s.firstHitSeconds), cell(s.matchesWithoutHit),
  ...[s.hits, s.blocks, s.guards, s.knockdowns, s.kos, s.unattributedDeaths, s.specialUses, s.specialHits, s.crowdedPct].map(cell),
];

const FIGHTER_HEAD = ['Ottelut', 'Osumat', 'Otetut', 'Vahinko', 'Torjunnat', 'Torjunta-asennot', 'Kaadettu', 'KO',
  'Muu tyrmäys', 'Heitot', 'Esineet', 'Erikoiset', 'Erikoisosumat', 'Ruuhka %'];
const fighterCells = (f: FighterSummary): string[] => [cell(f.entries), ...[f.hits, f.taken, f.damage, f.blocks, f.guards,
  f.knockdowns, f.kos, f.unattributedDeaths, f.throws, f.items, f.specialUses, f.specialHits, f.crowdedPct].map(cell)];
const tallied = (counts: Partial<Record<string, number>>): string =>
  Object.entries(counts).map(([key, times]) => `${key}×${times}`).join(' ') || MISSING;

export function reportMarkdown(report: BotReport): string {
  const { config, coverage } = report;
  const list = (values: readonly (string | number)[]) => (values.length ? values.join(', ') : 'ei mitään');
  return [
    `# ${report.title}`,
    'Jokainen taistelija on botti. Luvut eivät mittaa hauskuutta eivätkä ihmisten pelaamista.',
    '## Asetukset ja kattavuus',
    [
      `- Siemenet: ${list(config.seeds)}`,
      `- Tilat: ${list(config.modes)} (ajamatta: ${list(coverage.modesNotRun)})`,
      `- Areenat: ${list(config.arenas)} (ajamatta: ${list(coverage.arenasNotRun)})`,
      `- ${config.fighters} taistelijaa, yksi kutakin pukua; botit normal, esineet ja areenatapahtumat päällä, ${config.matchMinutes} min`,
      `- Otteluita ${coverage.matches}, päättyneitä ${coverage.finished}; simulaatiotikkejä ottelua kohti enintään ${config.maxTicks}`,
    ].join('\n'),
    '## Yhteensä, tiloittain ja areenoittain',
    table(['Ryhmä', ...SUMMARY_HEAD], [
      ['kaikki', ...summaryCells(report.totals)],
      ...Object.entries(report.byMode).map(([mode, summary]) => [mode, ...summaryCells(summary)]),
      ...Object.entries(report.byArena).map(([arena, summary]) => [arena, ...summaryCells(summary)]),
    ]),
    '## Puvuittain',
    table(['Puku', 'Nimi', ...FIGHTER_HEAD], Object.entries(report.byCostume).map(([look, c]) => [look, c.name, ...fighterCells(c)])),
    '## Istuimittain (aloituspaikka)',
    'Istuin P1–P8 aloittaa jokaisessa ottelussa samasta paikasta. Samalla istuimella on eri pukuja ja botin luonne määräytyy istuimesta ja siemenestä, joten erot eivät kerro, että paikka olisi aiheuttanut ne.',
    table(['Istuin', 'Paikka x, y', 'Puvut', 'Luonteet', ...FIGHTER_HEAD], Object.entries(report.bySeat).map(([seat, s]) =>
      [seat, `${s.spawn.x}, ${s.spawn.y}`, tallied(s.costumes), tallied(s.personalities), ...fighterCells(s)])),
    '## Ottelut',
    table(['Tila', 'Areena', 'Siemen', 'Päättyi', 'Kesto s', '1. osuma s', 'Osumat', 'KO'], report.matches.map(match => [
      match.mode, match.arena, cell(match.seed), cell(match.endReason), cell(match.durationSeconds?.mean ?? null),
      cell(match.firstHitSeconds?.mean ?? null), cell(match.hits), cell(match.kos),
    ])),
    '## Lukujen merkitys',
    [
      '- Kesto ja 1. osuma: taisteluaika lähtölaskennan jälkeen, keskiarvo (pienin–suurin). Kesto vain päättyneistä otteluista.',
      '- Osumat, torjunnat, heitot, esineet, KO ja erikoisliikkeet: pelin oma ottelutilasto (`matchStats`). Torjunnat on johdettu tiloista.',
      '- Erikoiset: käytetyt lataukset, myös alkutikillä osumaan katkennut liike. Erikoisosumat ovat osumia, ja yksi käyttö voi osua monesti.',
      '- Päättymissyy: score-brawl ei kerro sitä, joten se on puuttuva.',
      '- Kaadot: siirtymä pystystä maahan. Tyrmäävää iskua ei lasketa kaadoksi.',
      '- Muu tyrmäys: taistelija putosi ilman KO-tapahtumaa (areenatapahtuma tai kutistuva alue).',
      '- Ruuhka %: osuus pystyssä tai ilmassa olevien taistelijoiden tikeistä, joilla vähintään kaksi muuta on 24 × 12 px sisällä.',
      `- "${MISSING}": arvoa ei voitu mitata näistä otteluista; se ei tarkoita nollaa.`,
    ].join('\n'),
    '## Rajat',
    [
      '- Pieni otos: eroista ei ole arvioitu tilastollista merkitsevyyttä.',
      '- Puku, aloituspaikka ja botin luonne sekoittuvat toisiinsa, eikä paikkakierto ole tasapainotettu: syy-yhteyksiä ei voi päätellä.',
      '- Raportteja voi verrata vain, kun asetukset ovat samat; koodiversio kirjataan erikseen.',
      ...report.notMeasured.map(item => `- Ei mitattu: ${item}`),
    ].join('\n'),
  ].join('\n\n') + '\n';
}

export type CliArguments = ReportOptions & { out: string };

/** `--seeds=1,2 --modes=deathmatch --arenas=station,mesku --out=artifacts/playtest/run-1` */
export function parseArguments(argv: readonly string[]): CliArguments {
  const parsed: CliArguments = { out: OUTPUT_ROOT };
  for (const argument of argv) {
    const [, name, value] = /^--(seeds|modes|arenas|out)=(.+)$/.exec(argument) ?? [];
    if (!name || !value) throw new Error(`Unknown argument: ${argument}`);
    const values = value.split(',');
    if (name === 'out') parsed.out = outputSegments(value).join('/');
    else if (name === 'seeds') parsed.seeds = seedList(values.map(entry => (/^\d+$/.test(entry) ? Number(entry) : Number.NaN)));
    else if (name === 'modes') parsed.modes = chosen(REPORT_MODES, values, 'mode');
    else parsed.arenas = chosen(REPORT_ARENAS, values, 'arena');
  }
  return parsed;
}
