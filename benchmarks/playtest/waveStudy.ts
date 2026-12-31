/**
 * Repeatable measurement of the wave mode's current lineups (WAVE-LINEUP-STUDY),
 * see `docs/WAVE_STUDY.md`. Bots play every seat, set up as `tests/waveBalance.ts`
 * sets them up. Every number is counted from consecutive simulation states; the
 * same settings give the same bytes. It drives the game and changes nothing in it.
 *
 * `npx vite-node benchmarks/playtest/waveStudy.ts -- --wave-study [options]`
 */
import { fileURLToPath } from 'node:url';
import { botInput } from '../../src/game/input/botPolicy';
import { MAX_PLAYERS } from '../../src/game/protocol/players';
import { ARENA_RULE_IDS, type ArenaRuleId } from '../../src/game/simulation/arenas';
import { BOT_DIFFICULTY_IDS, type BotDifficulty } from '../../src/game/simulation/matchOptions';
import { createMatchStats, recordTick } from '../../src/game/simulation/matchStats';
import { MATCH_DURATION_MINUTES, matchDurationTicks, WAVE_RULES, type MatchDurationMinutes } from '../../src/game/simulation/modes';
import { COUNTDOWN_TICKS, createState, step, TICK_RATE } from '../../src/game/simulation/step';
import type { EndReason, Fighter, GameState, Team } from '../../src/game/simulation/types';
import { waveLineup, type WaveEnemy } from '../../src/game/simulation/waveEnemies';
import { outputSegments, writeReportFiles } from './reportOutput';

/** Limits of one run, for a shared four-core machine. */
export const MAX_SEEDS = 20;
export const MAX_MATCHES = 200;

export type StudyOptions = {
  seeds?: readonly number[];
  /** Fighters on the players' side: P1 and, above one, bot allies. */
  players?: readonly number[];
  /** Enemy slots in the roster. */
  enemies?: readonly number[];
  minutes?: readonly number[];
  difficulty?: BotDifficulty;
  arena?: ArenaRuleId;
  items?: boolean;
  events?: boolean;
  /** Cuts a match short; a cut match is unfinished and has no result. */
  maxTicks?: number;
};

export type StudyConfig = {
  seeds: number[]; players: number[]; enemies: number[]; minutes: MatchDurationMinutes[];
  difficulty: BotDifficulty; arena: ArenaRuleId; items: boolean; events: boolean; maxTicks: number | null;
};

export type StudySetup = {
  players: number; enemies: number; minutes: MatchDurationMinutes; seed: number;
  difficulty: BotDifficulty; arena: ArenaRuleId; items: boolean; events: boolean;
};

export type KindCounts = Partial<Record<WaveEnemy, number>>;
export type WaveRecord = {
  wave: number;
  /** Match clock from the wave's arrival to its last enemy down; null when not cleared. */
  clearSeconds: number | null;
  fielded: KindCounts;
  down: KindCounts;
};
export type PlayerRecord = { falls: number; kos: number };
export type MatchRecord = {
  seed: number;
  finished: boolean;
  /** Null for an unfinished match: its result is not known. */
  cleared: boolean | null;
  endReason: EndReason | null;
  wavesCleared: number;
  /** Match clock used; null for an unfinished match. */
  clockSeconds: number | null;
  /** One entry per player seat in this roster. */
  players: Record<string, PlayerRecord>;
  /** The waves that arrived, in order. */
  waves: WaveRecord[];
};

export type Spread = { median: number; min: number; max: number };
export type WaveSummary = {
  wave: number;
  reached: number;
  cleared: number;
  clearSeconds: Spread | null;
  /** Null when no match reached the wave. */
  fielded: KindCounts | null;
  down: KindCounts | null;
};
/** Over finished matches only; null where there is nothing to count from. */
export type StudySummary = {
  matches: number;
  finished: number;
  cleared: number | null;
  clearedPct: number | null;
  meanWavesCleared: number | null;
  /** Over cleared matches. */
  clearSeconds: Spread | null;
  /** Over all finished matches. */
  clockSeconds: Spread | null;
  players: Record<string, { entries: number; meanFalls: number; meanKos: number }>;
  waves: WaveSummary[];
};

export type StudyGroup = {
  players: number;
  enemies: number;
  minutes: MatchDurationMinutes;
  /** What the rules field with this many enemy slots, wave by wave. */
  lineups: WaveEnemy[][];
  summary: StudySummary;
  matches: MatchRecord[];
};

export type WaveStudy = {
  schemaVersion: 1;
  title: string;
  config: StudyConfig & { ticksPerSecond: number };
  coverage: { matches: number; finished: number };
  groups: StudyGroup[];
  limitations: string[];
};

const LIMITATIONS = [
  'Jokainen paikka on botti; P1 on tavallinen (normal) botti ihmisen sijaisena. Luvut eivät kerro ihmispelaamisesta, hauskuudesta tai tasapainosta.',
  'Vain nykyiset `WAVE_RULES`-kokoonpanot: simulaatiossa ei ole asetusta vaihtoehtoiselle kokoonpanolle, joten sellaisia ei ole mitattu.',
  'Aallossa on enintään kaksi vihollista: yli kahden vihollispaikan asetukset kenttäävät saman kokoonpanon (kokoonpano ja aloituspaikat eroavat).',
  'Pukuja, erikoisliikkeitä ja taistelijatyyppejä ei käytetä, kuten ei `tests/waveBalance.ts`:ssäkään.',
  'Pieni otos: erojen tilastollista merkitsevyyttä ei ole arvioitu.',
];

/** Sorted, without duplicates; throws on anything that is not in `allowed`. */
function numberList(name: string, values: readonly number[], allowed: (value: number) => boolean, range: string): number[] {
  if (!values.length || values.some(value => !Number.isSafeInteger(value) || !allowed(value))) {
    throw new Error(`${name} takes ${range}`);
  }
  if (new Set(values).size !== values.length) throw new Error(`${name} values must differ`);
  return [...values].sort((a, b) => a - b);
}

export function studyConfig(options: StudyOptions = {}): StudyConfig {
  const seeds = numberList('seeds', options.seeds ?? [1, 2, 3], value => value >= 0 && value <= 0xffffffff, 'whole numbers 0-4294967295');
  if (seeds.length > MAX_SEEDS) throw new Error(`Give at most ${MAX_SEEDS} seeds`);
  const side = (value: number) => value >= 1 && value < MAX_PLAYERS;
  const sideRange = `whole numbers 1-${MAX_PLAYERS - 1}`;
  const players = numberList('players', options.players ?? [1, 2], side, sideRange);
  const enemies = numberList('enemies', options.enemies ?? [3], side, sideRange);
  if (players.at(-1)! + enemies.at(-1)! > MAX_PLAYERS) throw new Error(`players + enemies is at most ${MAX_PLAYERS}`);
  const minutes = numberList('minutes', options.minutes ?? [1, 2],
    value => (MATCH_DURATION_MINUTES as readonly number[]).includes(value), MATCH_DURATION_MINUTES.join(', ')) as MatchDurationMinutes[];
  const difficulty = options.difficulty ?? 'normal';
  if (!BOT_DIFFICULTY_IDS.includes(difficulty)) throw new Error(`difficulty takes ${BOT_DIFFICULTY_IDS.join(', ')}`);
  const arena = options.arena ?? 'station';
  if (!ARENA_RULE_IDS.includes(arena)) throw new Error(`arena takes ${ARENA_RULE_IDS.join(', ')}`);
  const maxTicks = options.maxTicks ?? null;
  if (maxTicks !== null && (!Number.isSafeInteger(maxTicks) || maxTicks < 1)) throw new Error('maxTicks takes a positive whole number');
  const matches = seeds.length * players.length * enemies.length * minutes.length;
  if (matches > MAX_MATCHES) throw new Error(`${matches} matches asked for; one run is at most ${MAX_MATCHES}`);
  return { seeds, players, enemies, minutes, difficulty, arena, items: options.items ?? true, events: options.events ?? true, maxTicks };
}

/** The roster of `tests/waveBalance.ts`: the players' side first, then the enemy slots. */
export function studyState(setup: StudySetup): { state: GameState; ids: string[] } {
  const ids = Array.from({ length: setup.players + setup.enemies }, (_, index) => `P${index + 1}`);
  const teams = Object.fromEntries(ids.map((id, index) => [id, index < setup.players ? 'players' : 'enemies'])) as Record<string, Team>;
  const state = createState({
    ids, teams, mode: 'wave', phase: 'countdown', durationMinutes: setup.minutes, botDifficulty: setup.difficulty,
    items: setup.items, hazards: setup.events, ...(setup.arena === 'station' ? {} : { arena: setup.arena }),
  });
  return { state, ids };
}

const round = (value: number, decimals = 2): number => Math.round(value * 10 ** decimals) / 10 ** decimals;
const kindOf = (fighter: Fighter): WaveEnemy => fighter.enemy ?? 'grunt';
const addKind = (counts: KindCounts, kind: WaveEnemy, amount = 1): void => { counts[kind] = (counts[kind] ?? 0) + amount; };

export function playMatch(setup: StudySetup, maxTicks?: number): MatchRecord {
  const { seed } = setup;
  const start = studyState(setup);
  const { ids } = start;
  let { state } = start;
  const limit = maxTicks ?? COUNTDOWN_TICKS + matchDurationTicks(setup.minutes) + 10;
  const stats = createMatchStats(state);
  const falls: Record<string, number> = Object.fromEntries(ids.slice(0, setup.players).map(id => [id, 0]));
  const openWave = (at: GameState, arrived: readonly Fighter[]) => {
    const fielded: KindCounts = {};
    for (const fighter of arrived) addKind(fielded, kindOf(fighter));
    return { record: { wave: at.wave!.index + 1, clearSeconds: null, fielded, down: {} } as WaveRecord, from: at.remainingTicks };
  };
  let current = openWave(state, state.fighters.filter(f => f.team === 'enemies' && !f.eliminated));
  const waves: WaveRecord[] = [current.record];
  let endReason: EndReason | null = null;
  for (let tick = 0; tick < limit && state.phase !== 'results'; tick++) {
    const inputs = ids.map(id => botInput(id === 'P1' ? { ...state, botDifficulty: undefined } : state, id, seed));
    const next = step(state, inputs);
    recordTick(stats, state, next);
    const arrived: Fighter[] = [];
    next.fighters.forEach((fighter, index) => {
      const before = state.fighters[index]!;
      if (fighter.team !== 'enemies') {
        if (!before.koTimer && fighter.koTimer) falls[fighter.id]!++;
      } else if (!before.eliminated && fighter.eliminated) {
        addKind(current.record.down, kindOf(before));
      } else if (before.eliminated && !fighter.eliminated) {
        arrived.push(fighter);
      }
    });
    if (next.wave!.index > state.wave!.index) current.record.clearSeconds = round((current.from - next.remainingTicks) / TICK_RATE);
    if (arrived.length) {
      current = openWave(next, arrived);
      waves.push(current.record);
    }
    endReason = next.events.find(event => event.type === 'MatchEnded')?.reason ?? endReason;
    state = next;
  }
  const finished = state.phase === 'results';
  const wavesCleared = state.wave!.index;
  return {
    seed,
    finished,
    cleared: finished ? wavesCleared >= WAVE_RULES.count : null,
    endReason,
    wavesCleared,
    clockSeconds: finished ? round((matchDurationTicks(setup.minutes) - state.remainingTicks) / TICK_RATE) : null,
    players: Object.fromEntries(Object.keys(falls).map(id => [id, { falls: falls[id]!, kos: stats[id]!.kos }])),
    waves,
  };
}

const spread = (values: readonly number[]): Spread | null => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length / 2;
  const median = sorted.length % 2 ? sorted[Math.floor(middle)]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
  return { median: round(median), min: sorted[0]!, max: sorted.at(-1)! };
};
const mean = (values: readonly number[]): number => round(values.reduce((sum, value) => sum + value, 0) / values.length);
const sumKinds = (counts: readonly KindCounts[]): KindCounts => {
  const total: KindCounts = {};
  for (const entry of counts) for (const [kind, amount] of Object.entries(entry)) addKind(total, kind as WaveEnemy, amount);
  return total;
};

export function summariseMatches(matches: readonly MatchRecord[]): StudySummary {
  const finished = matches.filter(match => match.finished);
  const won = finished.filter(match => match.cleared);
  const seats = [...new Set(finished.flatMap(match => Object.keys(match.players)))];
  return {
    matches: matches.length,
    finished: finished.length,
    cleared: finished.length ? won.length : null,
    clearedPct: finished.length ? round(100 * won.length / finished.length, 1) : null,
    meanWavesCleared: finished.length ? mean(finished.map(match => match.wavesCleared)) : null,
    clearSeconds: spread(won.flatMap(match => (match.clockSeconds === null ? [] : [match.clockSeconds]))),
    clockSeconds: spread(finished.flatMap(match => (match.clockSeconds === null ? [] : [match.clockSeconds]))),
    players: Object.fromEntries(seats.map(id => {
      const rows = finished.flatMap(match => (match.players[id] ? [match.players[id]!] : []));
      return [id, { entries: rows.length, meanFalls: mean(rows.map(row => row.falls)), meanKos: mean(rows.map(row => row.kos)) }];
    })),
    waves: Array.from({ length: WAVE_RULES.count }, (_, index): WaveSummary => {
      const reached = finished.flatMap(match => match.waves.filter(wave => wave.wave === index + 1));
      const times = reached.flatMap(wave => (wave.clearSeconds === null ? [] : [wave.clearSeconds]));
      return {
        wave: index + 1,
        reached: reached.length,
        cleared: times.length,
        clearSeconds: spread(times),
        fielded: reached.length ? sumKinds(reached.map(wave => wave.fielded)) : null,
        down: reached.length ? sumKinds(reached.map(wave => wave.down)) : null,
      };
    }),
  };
}

export function buildWaveStudy(options: StudyOptions = {}): WaveStudy {
  const config = studyConfig(options);
  const { seeds, difficulty, arena, items, events, maxTicks } = config;
  const groups = config.minutes.flatMap(minutes => config.players.flatMap(players => config.enemies.map((enemies): StudyGroup => {
    const matches = seeds.map(seed =>
      playMatch({ players, enemies, minutes, seed, difficulty, arena, items, events }, maxTicks ?? undefined));
    const short = minutes <= WAVE_RULES.shortMatch.minutes;
    return {
      players, enemies, minutes,
      lineups: Array.from({ length: WAVE_RULES.count }, (_, index) => [...waveLineup(WAVE_RULES, index, enemies, short)]),
      summary: summariseMatches(matches),
      matches,
    };
  })));
  return {
    schemaVersion: 1,
    title: 'TurenkiFight-aaltomittaus: nykyiset kokoonpanot botteja vastaan',
    config: { ...config, ticksPerSecond: TICK_RATE },
    coverage: {
      matches: groups.reduce((total, group) => total + group.summary.matches, 0),
      finished: groups.reduce((total, group) => total + group.summary.finished, 0),
    },
    groups,
    limitations: [...LIMITATIONS],
  };
}

export const studyJson = (study: WaveStudy): string => `${JSON.stringify(study, null, 2)}\n`;

const MISSING = 'puuttuu';
const cell = (value: number | null): string => (value === null ? MISSING : String(value));
const range = (value: Spread | null): string => (value ? `${value.median} (${value.min}-${value.max})` : MISSING);
const kinds = (counts: KindCounts | null): string =>
  (counts === null ? MISSING : Object.entries(counts).map(([kind, amount]) => `${kind}×${amount}`).join(' ') || 'ei yhtään');
const table = (head: readonly string[], rows: readonly (readonly string[])[]): string =>
  [head, head.map(() => '---'), ...rows].map(row => `| ${row.join(' | ')} |`).join('\n');

export function studyMarkdown(study: WaveStudy): string {
  const { config, coverage, groups } = study;
  const onOff = (value: boolean) => (value ? 'päällä' : 'pois');
  const name = (group: StudyGroup) => [String(group.minutes), String(group.players), String(group.enemies)];
  const head = ['Min', 'Pelaajat', 'Vihollispaikat'];
  return [
    `# ${study.title}`,
    'Kaikki paikat ovat botteja. Luvut eivät mittaa ihmisten pelaamista, hauskuutta eivätkä tasapainoa.',
    '## Asetukset',
    [
      `- Siemenet: ${config.seeds.join(', ')}`,
      `- Botit ${config.difficulty} (P1 aina normal), areena ${config.arena}, esineet ${onOff(config.items)}, areenatapahtumat ${onOff(config.events)}`,
      `- Otteluita ${coverage.matches}, päättyneitä ${coverage.finished}; tikkiraja: ${config.maxTicks ?? 'koko ottelu'}`,
    ].join('\n'),
    '## Tulokset asetuksittain',
    table([...head, 'Ottelut', 'Päättyneet', 'Läpäisyt', 'Läpäisy %', 'Aaltoja ka.', 'Läpäisyaika s', 'Ottelun kello s'],
      groups.map(group => {
        const s = group.summary;
        return [...name(group), String(s.matches), String(s.finished), cell(s.cleared), cell(s.clearedPct),
          cell(s.meanWavesCleared), range(s.clearSeconds), range(s.clockSeconds)];
      })),
    '## Aallot',
    table([...head, 'Aalto', 'Kokoonpano', 'Saavutti', 'Läpäisi', 'Aallon kesto s', 'Kentälle yht.', 'Kaadettu pois yht.'],
      groups.flatMap(group => group.summary.waves.map(wave => [...name(group), String(wave.wave),
        group.lineups[wave.wave - 1]!.join(' + '), String(wave.reached), String(wave.cleared), range(wave.clearSeconds),
        kinds(wave.fielded), kinds(wave.down)]))),
    '## Pelaajat',
    table([...head, 'Pelaaja', 'Päättyneet', 'Tyrmätty ka.', 'KO ka.'], groups.flatMap(group => {
      const rows = Object.entries(group.summary.players);
      return rows.length
        ? rows.map(([id, row]) => [...name(group), id, String(row.entries), String(row.meanFalls), String(row.meanKos)])
        : [[...name(group), MISSING, '0', MISSING, MISSING]];
    })),
    '## Lukujen merkitys',
    [
      '- Kaikki koosteet lasketaan vain päättyneistä otteluista.',
      '- Ajat ovat ottelukelloa: lähtölaskentaa ei lasketa, aaltojen väliset tauot lasketaan otteluun mutta ei aallon kestoon.',
      '- Kestot: mediaani (pienin-suurin). Läpäisyaika vain läpäistyistä otteluista.',
      '- Tyrmätty: pelaaja putosi (myös areenatapahtumaan). KO: pelin ottelutilaston (`matchStats`) pelaajalle hyvittämät tyrmäykset.',
      '- "Kaadettu pois": vihollinen poistui aallosta mistä tahansa syystä.',
      `- "${MISSING}": arvoa ei voitu mitata näistä otteluista; se ei tarkoita nollaa.`,
    ].join('\n'),
    '## Rajat',
    study.limitations.map(item => `- ${item}`).join('\n'),
  ].join('\n\n') + '\n';
}

export type CliArguments = { options: StudyOptions; format: 'md' | 'json'; out: string | null };

/** `--seeds=1,2 --players=1,2,3 --enemies=1,3 --minutes=1,2,3 --out=artifacts/playtest/wave-1` */
export function parseArguments(argv: readonly string[]): CliArguments {
  const options: StudyOptions = {};
  let format: CliArguments['format'] = 'md';
  let out: string | null = null;
  const seen = new Set<string>();
  const whole = (value: string) => (/^\d+$/.test(value) ? Number(value) : Number.NaN);
  const toggle = (name: string, value: string): boolean => {
    if (value !== 'on' && value !== 'off') throw new Error(`--${name} takes on or off`);
    return value === 'on';
  };
  for (const argument of argv) {
    const [, name, value] = /^--([a-z-]+)=(.+)$/.exec(argument) ?? [];
    if (!name || !value) throw new Error(`Unknown argument: ${argument}`);
    if (seen.has(name)) throw new Error(`--${name} given twice`);
    seen.add(name);
    if (name === 'seeds' || name === 'players' || name === 'enemies' || name === 'minutes') options[name] = value.split(',').map(whole);
    else if (name === 'difficulty') options.difficulty = value as BotDifficulty;
    else if (name === 'arena') options.arena = value as ArenaRuleId;
    else if (name === 'items' || name === 'events') options[name] = toggle(name, value);
    else if (name === 'max-ticks') options.maxTicks = whole(value);
    else if (name === 'out') out = outputSegments(value).join('/');
    else if (name === 'format' && (value === 'md' || value === 'json')) format = value;
    else throw new Error(`Unknown argument: ${argument}`);
  }
  studyConfig(options);
  return { options, format, out };
}

export type CliOutput = {
  print: (text: string) => void;
  /** Called only when `--out` was given. */
  write: (out: string, files: Readonly<Record<string, string>>) => void;
};

/** Prints the report, or with `--out` writes both forms there. */
export function runCli(argv: readonly string[], output: CliOutput): void {
  const { options, format, out } = parseArguments(argv);
  const study = buildWaveStudy(options);
  if (out === null) {
    output.print(format === 'json' ? studyJson(study) : studyMarkdown(study));
    return;
  }
  output.write(out, { 'wave-study.json': studyJson(study), 'wave-study.md': studyMarkdown(study) });
  output.print(`wave study: ${study.coverage.matches} matches, ${study.coverage.finished} finished, written to ${out}\n`);
}

// vite-node does not put the script in `argv`, so the run has to be asked for.
const SCRIPT_FLAG = '--wave-study';
if (process.argv.includes(SCRIPT_FLAG)) {
  try {
    runCli(process.argv.slice(2).filter(argument => argument !== '--' && argument !== SCRIPT_FLAG), {
      print: text => { process.stdout.write(text); },
      write: (out, files) => writeReportFiles(fileURLToPath(new URL('../../', import.meta.url)), out, files),
    });
  } catch (error) {
    process.stderr.write(`wave study: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
