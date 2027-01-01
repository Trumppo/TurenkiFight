/**
 * Headless stress run of bot matches (BOT-STRESS), see
 * `docs/BOT_STRESS_2027-01-01.md`. Match number `index` always builds the same
 * match, so any finding is replayed from that one number. The harness only
 * reads the game: it changes no rule and no value.
 */
import { createHash } from 'node:crypto';
import { botInputs } from '../../src/game/input/botPolicy';
import { MAX_PLAYERS } from '../../src/game/protocol/players';
import { decodeStateSnapshot, encodeStateSnapshot } from '../../src/game/protocol/stateSnapshot';
import { LOOK_ARCHETYPES, LOOK_IDS, LOOK_SPECIALS, type LookId } from '../../src/game/session/playerIdentity';
import { ARENA_RULE_IDS, type ArenaRuleId } from '../../src/game/simulation/arenas';
import { BOT_DIFFICULTY_IDS, type BotDifficulty } from '../../src/game/simulation/matchOptions';
import { MATCH_DURATION_MINUTES, matchDurationTicks, MODE_IDS, modeRules, modeWinner, type MatchDurationMinutes } from '../../src/game/simulation/modes';
import { ARENA_BOUNDS, COUNTDOWN_TICKS, createState, OBJECT_SPAWN_TABLE, step } from '../../src/game/simulation/step';
import type { EndReason, Fighter, GameState, ModeId, PlayerInput, Team } from '../../src/game/simulation/types';
import { enemyMaxHealth } from '../../src/game/simulation/waveEnemies';

export type InputPolicy = 'bot' | 'mash';

export type StressSetup = {
  index: number;
  inputs: InputPolicy;
  mode: ModeId;
  arena: ArenaRuleId;
  fighters: number;
  /** Wave mode only: fighters on the players' side. */
  players: number;
  items: boolean;
  events: boolean;
  difficulty: BotDifficulty;
  minutes: MatchDurationMinutes;
  looks: LookId[];
  seed: number;
  startTick: number;
};

const COUNTS = Array.from({ length: MAX_PLAYERS - 1 }, (_, i) => i + 2);
/** Every mode, arena, fighter count, item and event setting once. */
export const CELLS = MODE_IDS.length * ARENA_RULE_IDS.length * COUNTS.length * 2 * 2;

/** mulberry32: a small seeded generator, for choosing setups only. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function stressSetup(index: number, inputs: InputPolicy = 'bot'): StressSetup {
  let cell = index % CELLS;
  const take = <T>(values: readonly T[]): T => {
    const value = values[cell % values.length]!;
    cell = Math.floor(cell / values.length);
    return value;
  };
  const mode = take(MODE_IDS);
  const arena = take(ARENA_RULE_IDS);
  const fighters = take(COUNTS);
  const items = take([true, false] as const);
  const events = take([true, false] as const);

  const draw = random(Math.imul(index + 1, 0x9e3779b1));
  const pick = <T>(values: readonly T[]): T => values[Math.floor(draw() * values.length)]!;
  const difficulty = pick(['easy', 'normal', 'normal', 'normal', 'hard'] as const satisfies readonly (typeof BOT_DIFFICULTY_IDS)[number][]);
  const minutes = pick([MATCH_DURATION_MINUTES[0], MATCH_DURATION_MINUTES[1], MATCH_DURATION_MINUTES[1], MATCH_DURATION_MINUTES[2]]);
  const deck = [...LOOK_IDS] as LookId[];
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(draw() * (i + 1));
    [deck[i], deck[j]] = [deck[j]!, deck[i]!];
  }
  const players = mode === 'wave' ? 1 + Math.floor(draw() * (fighters - 1)) : 0;
  const seed = Math.floor(draw() * 0x100000000) >>> 0;
  const startTick = draw() < 0.1 ? 1 + Math.floor(draw() * 1_000_000) : 0;
  return { index, inputs, mode, arena, fighters, players, items, events, difficulty, minutes, looks: deck.slice(0, fighters), seed, startTick };
}

export const fighterIds = (setup: Pick<StressSetup, 'fighters'>): string[] =>
  Array.from({ length: setup.fighters }, (_, i) => `P${i + 1}`);

/** The match as the game creates it: costume types and specials, teams in wave mode. */
export function stressState(setup: StressSetup, startTick = setup.startTick): GameState {
  const ids = fighterIds(setup);
  const byId = <T>(table: Record<LookId, T>) => Object.fromEntries(ids.map((id, i) => [id, table[setup.looks[i]!]]));
  return createState({
    ids, mode: setup.mode, phase: 'countdown',
    ...(setup.arena === 'station' ? {} : { arena: setup.arena }),
    archetypes: byId(LOOK_ARCHETYPES), specials: byId(LOOK_SPECIALS),
    ...(setup.mode === 'wave'
      ? { teams: Object.fromEntries(ids.map((id, i) => [id, i < setup.players ? 'players' : 'enemies'])) as Record<string, Team> }
      : {}),
    items: setup.items, hazards: setup.events, botDifficulty: setup.difficulty, durationMinutes: setup.minutes,
    ...(startTick ? { startTick } : {}),
  });
}

const AXIS = [-1, 0, 1] as const;

/** Random buttons held for a few ticks: reaches chords and timings bots never try. */
function mashInputs(state: GameState, ids: readonly string[], seed: number): PlayerInput[] {
  const window = Math.floor((state.tick - (state.startTick ?? 0)) / 3);
  return ids.map((playerId, i) => {
    const draw = random(Math.imul(seed ^ Math.imul(i + 1, 0x85ebca6b), 0x01000193) ^ Math.imul(window + 1, 0x9e3779b1));
    const moveX = AXIS[Math.floor(draw() * 3)]!;
    const moveY = AXIS[Math.floor(draw() * 3)]!;
    return { playerId, moveX, moveY, jump: draw() < 0.25, punch: draw() < 0.35, kick: draw() < 0.3, jumpkick: draw() < 0.15 };
  });
}

const inputsFor = (state: GameState, setup: StressSetup, ids: readonly string[]): PlayerInput[] =>
  setup.inputs === 'bot' ? botInputs(state, ids, setup.seed) : mashInputs(state, ids, setup.seed);

/** A write to an earlier state throws instead of going unnoticed. */
function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

const digestOf = (text: string): string => createHash('md5').update(text).digest('hex').slice(0, 12);
const hashState = (state: GameState): string => digestOf(JSON.stringify(state));

function nonFinite(value: unknown, path: string): string | null {
  if (typeof value === 'number') return Number.isFinite(value) ? null : path;
  if (!value || typeof value !== 'object') return value === undefined ? path : null;
  for (const [key, child] of Object.entries(value)) {
    const found = nonFinite(child, `${path}.${key}`);
    if (found) return found;
  }
  return null;
}

const TIMERS = ['attackCooldown', 'attackFrames', 'hitstun', 'koTimer', 'protection', 'downTicks', 'throwFrames',
  'grabImmunity', 'guardFrames', 'grabFrames', 'specialCooldown', 'dazeFrames'] as const;
const NEVER_FALLS = ['koCount', 'hitsReceived', 'frags', 'deaths', 'damageDealt'] as const;
/** Well above the highest point a jump, a leap or a carried body reaches. */
const MAX_Z = 100;

export type Violation = { kind: string; detail: string };

/** Knocked down or out: not able to hold anything. */
const isFelled = (f: Fighter): boolean => !!f.eliminated || f.koTimer > 0 || !!f.downTicks;

/** What must hold between two consecutive states of any match. */
export function stateViolations(previous: GameState, next: GameState, players: number): Violation[] {
  const found: Violation[] = [];
  const add = (kind: string, detail: string) => found.push({ kind, detail });
  const bad = nonFinite(next, 'state');
  if (bad) add('non-finite', bad);
  const rules = modeRules(next.mode);
  next.fighters.forEach((f, i) => {
    const before = previous.fighters[i]!;
    const at = `${f.id} x=${f.x} y=${f.y} z=${f.z}`;
    if (f.x < ARENA_BOUNDS.minX || f.x > ARENA_BOUNDS.maxX || f.y < ARENA_BOUNDS.minY || f.y > ARENA_BOUNDS.maxY) {
      add('fighter-out-of-bounds', at);
    }
    if (f.z < 0 || f.z > MAX_Z) add('fighter-height', at);
    const maxHealth = next.mode === 'wave' && f.team === 'enemies'
      ? enemyMaxHealth(f.enemy ?? 'grunt', players, next.wave?.short) : 100;
    if (!Number.isInteger(f.health) || f.health < 0 || f.health > maxHealth) add('health-range', `${f.id} health=${f.health} max=${maxHealth}`);
    for (const key of TIMERS) {
      const value = f[key];
      if (value !== undefined && (!Number.isInteger(value) || value < 0)) add('timer-range', `${f.id} ${key}=${value}`);
    }
    const out = f.koTimer > 0 || !!f.eliminated;
    if ((f.health === 0) !== out) add('health-ko-mismatch', `${f.id} health=${f.health} koTimer=${f.koTimer} eliminated=${f.eliminated}`);
    for (const key of NEVER_FALLS) {
      if ((f[key] ?? 0) < (before[key] ?? 0)) add('counter-fell', `${f.id} ${key} ${before[key]}->${f[key]}`);
    }
    if (rules.respawn === 'eliminate' && before.eliminated && !f.eliminated) add('eliminated-returned', f.id);
    if (before.eliminated && f.eliminated && (f.x !== before.x || f.y !== before.y || f.health !== before.health)) {
      add('eliminated-changed', at);
    }
    // A hit is the only thing allowed to lose health, apart from the zone and arena events.
    if (f.health > before.health && !next.events.some(e => e.type === 'Respawned' && e.target === f.id)) {
      add('health-rose', `${f.id} ${before.health}->${f.health}`);
    }
  });
  const objects = next.objects ?? [];
  if (objects.length > OBJECT_SPAWN_TABLE.maxUnbroken) add('too-many-objects', `${objects.length}`);
  if (new Set(objects.map(o => o.id)).size !== objects.length) add('duplicate-object-id', objects.map(o => o.id).join());
  const holders = new Set<string>();
  for (const object of objects) {
    if (object.x < ARENA_BOUNDS.minX || object.x > ARENA_BOUNDS.maxX || object.y < ARENA_BOUNDS.minY ||
        object.y > ARENA_BOUNDS.maxY || object.z < 0 || object.z > MAX_Z) {
      add('object-out-of-bounds', `${object.id} ${object.kind} x=${object.x} y=${object.y} z=${object.z}`);
    }
    if (object.state !== 'held') continue;
    const holder = next.fighters.find(f => f.id === object.holder);
    if (!holder || isFelled(holder)) {
      // The object stage is skipped while hit stop runs, and the zone and arena events come after it,
      // so both can leave the drop to a later tick. Anything else is a holder that should not exist.
      const detail = `${object.id} holder=${object.holder} koTimer=${holder?.koTimer} down=${holder?.downTicks} out=${holder?.eliminated}`;
      const byEvent = !!holder && (holder.koTimer > 0 || !!holder.eliminated) &&
        !next.events.some(e => e.type === 'Knockout' && e.target === holder.id);
      if (holder && previous.hitStopTicks) add('item-kept-by-felled-fighter-in-hit-stop', detail);
      else if (byEvent) add('item-kept-after-event-knockout', detail);
      else add('invalid-holder', detail);
    }
    if (holders.has(object.holder!)) add('two-items-held', object.holder!);
    holders.add(object.holder!);
  }
  if (previous.phase === 'fighting') {
    const fell = previous.remainingTicks - next.remainingTicks;
    const cleared = next.events.some(e => e.type === 'MatchEnded' && e.reason === 'waves-cleared');
    if (fell !== 1 && !(cleared && fell === 0)) add('clock', `${previous.remainingTicks}->${next.remainingTicks}`);
  }
  const ended = next.events.find(e => e.type === 'MatchEnded');
  if (ended?.reason === 'frag-limit' && !next.fighters.some(f => (f.frags ?? 0) >= rules.fragLimit!)) add('end-reason', 'frag-limit without 20 frags');
  if (ended?.reason === 'elimination' && next.fighters.filter(f => !f.eliminated).length > 1) add('end-reason', 'elimination with two standing');
  if (ended?.reason === 'time' && next.remainingTicks !== 0) add('end-reason', 'time with clock left');
  if (ended?.reason === 'waves-cleared' && next.wave?.index !== rules.wave?.count) add('end-reason', 'waves-cleared early');
  return found;
}

export type Finding = Violation & { tick: number };

export type MatchResult = {
  setup: StressSetup;
  finished: boolean;
  endReason: EndReason | 'score-time' | null;
  /** Match ticks from creation to the last one stepped. */
  ticks: number;
  fightingTicks: number;
  hits: number;
  /** Longest stretch of fighting without any hit. */
  maxNoHitTicks: number;
  /** Longest stretch one fighter, up and free, neither moved nor acted. */
  maxIdleTicks: number;
  idleFighter: string | null;
  /** Longest time an item stayed with a fighter who was down or out. */
  maxFelledHoldTicks: number;
  /** Outright winner, or null for a draw or an unfinished match. */
  winner: string | null;
  wavesCleared: number | null;
  /** Fingerprint of every state of the match, in order. */
  digest: string;
  findings: Finding[];
};

/** Ticks between codec checks on quiet ticks; every tick with an event is checked too. */
export const SNAPSHOT_EVERY = 4;
const RESTORE_COMPARE_EVERY = 30;

export type PlayOptions = {
  maxTicks?: number;
  /** Replay the recorded inputs, restore from a snapshot half way and, for a late start, compare with tick 0. */
  determinism?: boolean;
};

/** One finding per kind: the first tick it happened. */
function recorder(findings: Finding[]) {
  const seen = new Set<string>();
  return (tick: number, kind: string, detail: string) => {
    if (seen.has(kind)) return;
    seen.add(kind);
    findings.push({ kind, detail, tick });
  };
}

/** The state with the match's start tick taken out of every absolute tick. */
function rebased(state: GameState): string {
  const offset = state.startTick ?? 0;
  const { startTick: _, ...rest } = state;
  return JSON.stringify(rest, (key, value: unknown) =>
    typeof value === 'number' && ['tick', 'spawnTick', 'expiresAt', 'blockedUntil'].includes(key) ? value - offset : value);
}

export function playStressMatch(setup: StressSetup, options: PlayOptions = {}): MatchResult {
  const ids = fighterIds(setup);
  const limit = options.maxTicks ?? COUNTDOWN_TICKS + matchDurationTicks(setup.minutes) + 10;
  const findings: Finding[] = [];
  const note = recorder(findings);
  const recorded: PlayerInput[][] = [];
  const hashes: string[] = [];
  const idle = new Map<string, number>();
  let state: GameState;
  let ticks = 0, fightingTicks = 0, hits = 0, noHit = 0, maxNoHitTicks = 0, maxIdleTicks = 0;
  let idleFighter: string | null = null;
  let maxFelledHoldTicks = 0;
  const felledHold = new Map<string, number>();
  let endReason: MatchResult['endReason'] = null;
  const result = (final: GameState | null): MatchResult => {
    const finished = final?.phase === 'results';
    return {
      setup, finished, endReason, ticks, fightingTicks, hits, maxNoHitTicks, maxIdleTicks, idleFighter, maxFelledHoldTicks,
      winner: finished ? modeWinner(final.fighters, modeRules(final.mode)) : null,
      wavesCleared: final?.wave?.index ?? null,
      digest: digestOf(hashes.join()), findings,
    };
  };
  try {
    state = deepFreeze(stressState(setup));
  } catch (error) {
    note(0, 'crash', `createState: ${String(error)}`);
    return result(null);
  }
  hashes.push(hashState(state));
  for (; ticks < limit && state.phase !== 'results'; ticks++) {
    let next: GameState;
    try {
      const inputs = inputsFor(state, setup, ids);
      recorded.push(inputs);
      next = deepFreeze(step(state, inputs));
    } catch (error) {
      note(ticks, 'crash', error instanceof Error ? `${error.message} ${error.stack?.split('\n')[1]?.trim() ?? ''}` : String(error));
      return result(state);
    }
    for (const violation of stateViolations(state, next, setup.players)) note(ticks + 1, violation.kind, violation.detail);
    // The codec is the strictest statement of what a state may look like, and what an online room sends.
    if (next.events.length || next.tick % SNAPSHOT_EVERY === 0 || next.phase === 'results') {
      try {
        encodeStateSnapshot({ version: 1, state: next });
      } catch (error) {
        const cause = next.fighters.map(f => JSON.stringify(f)).join(' ').slice(0, 1500);
        note(ticks + 1, 'snapshot-rejected', `${String(error)} ${cause}`);
      }
    }
    for (const object of next.objects ?? []) {
      const holder = object.state === 'held' ? next.fighters.find(f => f.id === object.holder) : undefined;
      const held = holder && isFelled(holder) ? (felledHold.get(object.id) ?? 0) + 1 : 0;
      felledHold.set(object.id, held);
      maxFelledHoldTicks = Math.max(maxFelledHoldTicks, held);
    }
    hashes.push(hashState(next));
    if (state.phase === 'fighting') {
      fightingTicks++;
      const landed = next.events.filter(e => e.type === 'HitLanded').length;
      hits += landed;
      noHit = landed ? 0 : noHit + 1;
      maxNoHitTicks = Math.max(maxNoHitTicks, noHit);
      next.fighters.forEach((f, i) => {
        const before = state.fighters[i]!;
        const still = !f.eliminated && !f.koTimer && !f.downTicks && !f.dazeFrames && !f.carriedBy && !f.attackMove &&
          !f.guardFrames && !f.grabFrames && !f.throwFrames && f.x === before.x && f.y === before.y && f.z === before.z;
        const streak = still ? (idle.get(f.id) ?? 0) + 1 : 0;
        idle.set(f.id, streak);
        if (streak > maxIdleTicks) { maxIdleTicks = streak; idleFighter = f.id; }
      });
    }
    const ended = next.events.find(e => e.type === 'MatchEnded');
    if (ended) endReason = ended.reason ?? 'score-time';
    state = next;
  }
  if (options.maxTicks === undefined && state.phase !== 'results') note(ticks, 'never-ended', `phase=${state.phase} remaining=${state.remainingTicks}`);
  if (state.phase === 'results') {
    const after = step(state, inputsFor(state, setup, ids));
    if (hashState({ ...after, tick: state.tick, events: [...state.events] }) !== hashState({ ...state, events: [...state.events] })) {
      note(ticks, 'results-not-final', 'a step after the results changed the state');
    }
  }
  if (options.determinism !== false) {
    try {
      checkDeterminism(setup, ids, recorded, hashes, note);
    } catch (error) {
      note(ticks, 'determinism-crash', String(error));
    }
  }
  return result(state);
}

function checkDeterminism(
  setup: StressSetup, ids: readonly string[], recorded: readonly PlayerInput[][], hashes: readonly string[],
  note: (tick: number, kind: string, detail: string) => void,
): void {
  // 1. Same inputs, handed over in the opposite order, give the same states.
  let replay = stressState(setup);
  const restoreAt = recorded.length ? 1 + (setup.seed % recorded.length) : 0;
  let snapshot: string | null = null;
  for (let i = 0; i < recorded.length; i++) {
    replay = step(replay, [...recorded[i]!].reverse());
    if (hashState(replay) !== hashes[i + 1]) {
      note(i + 1, 'replay-mismatch', 'recorded inputs, reversed order, gave another state');
      return;
    }
    if (i + 1 === restoreAt) snapshot = encodeStateSnapshot({ version: 1, state: replay });
  }
  // 2. A state restored from its wire form continues the same way, bots included.
  if (snapshot !== null) {
    let original = stressState(setup);
    for (let i = 0; i < restoreAt; i++) original = step(original, recorded[i]!);
    let restored = decodeStateSnapshot(snapshot).state;
    for (let i = restoreAt; i < recorded.length; i++) {
      const inputs = inputsFor(restored, setup, ids);
      if (JSON.stringify(inputs) !== JSON.stringify(recorded[i])) {
        note(i, 'restore-input-mismatch', `restored at ${restoreAt}: ${JSON.stringify(inputs)} != ${JSON.stringify(recorded[i])}`);
        return;
      }
      original = step(original, recorded[i]!);
      restored = step(restored, inputs);
      const compare = (i - restoreAt) % RESTORE_COMPARE_EVERY === 0 || i === recorded.length - 1;
      if (compare && encodeStateSnapshot({ version: 1, state: restored }) !== encodeStateSnapshot({ version: 1, state: original })) {
        note(i + 1, 'restore-state-mismatch', `restored at ${restoreAt}`);
        return;
      }
    }
  }
  // 3. A match created at a later tick plays the same as one created at tick 0.
  if (setup.startTick) {
    let late = stressState(setup);
    let early = stressState(setup, 0);
    for (let i = 0; i < recorded.length; i++) {
      late = step(late, inputsFor(late, setup, ids));
      early = step(early, inputsFor(early, setup, ids));
      if (rebased(late) !== rebased(early)) {
        note(i + 1, 'start-tick-changes-match', `startTick=${setup.startTick}`);
        return;
      }
    }
  }
}

// ---------------------------------------------------------------- aggregation

/** Sums of numbers; keys that begin with `max` keep the largest; arrays are example lists. */
export type Aggregate = { [key: string]: number | string | Aggregate | unknown[] };
export const MAX_EXAMPLES = 8;

export function merge(into: Aggregate, from: Aggregate): Aggregate {
  for (const [key, value] of Object.entries(from)) {
    const held = into[key];
    if (typeof value === 'number') into[key] = held === undefined ? value : key.startsWith('max') ? Math.max(held as number, value) : (held as number) + value;
    else if (Array.isArray(value)) {
      into[key] = [...((held as unknown[] | undefined) ?? []), ...value]
        .sort((a, b) => (a as { index: number }).index - (b as { index: number }).index).slice(0, MAX_EXAMPLES);
    } else if (typeof value === 'string') into[key] = value;
    else into[key] = merge((held as Aggregate | undefined) ?? {}, value);
  }
  return into;
}

/** A fighter's standing in one match: won it, and what an equal chance would have given. */
const share = (won: boolean, chance: number): Aggregate =>
  ({ entries: 1, wins: won ? 1 : 0, expected: chance, variance: chance * (1 - chance) });

/** Idle or hitless stretches longer than these are listed for a look. */
export const LONG_IDLE_TICKS = 600;
export const LONG_NO_HIT_TICKS = 1800;

export function matchAggregate(result: MatchResult): Aggregate {
  const { setup } = result;
  const { index, mode, inputs } = setup;
  const total: Aggregate = {};
  const count = (path: string[], value: Aggregate) => {
    merge(total, path.reduceRight<Aggregate>((child, key) => ({ [key]: child }), value));
  };
  count(['totals', inputs], {
    matches: 1, finished: result.finished ? 1 : 0, ticks: result.ticks, fightingTicks: result.fightingTicks, hits: result.hits,
    withFindings: result.findings.length ? 1 : 0, lateStart: setup.startTick ? 1 : 0,
  });
  for (const finding of result.findings) {
    count(['findings', finding.kind], { count: 1, examples: [{ index, inputs, tick: finding.tick, detail: finding.detail.slice(0, 600) }] });
  }
  count(['coverage', inputs, 'mode', mode], { matches: 1 });
  count(['coverage', inputs, 'arena', setup.arena], { matches: 1 });
  count(['coverage', inputs, 'fighters', String(setup.fighters)], { matches: 1 });
  count(['coverage', inputs, 'items', setup.items ? 'on' : 'off'], { matches: 1 });
  count(['coverage', inputs, 'events', setup.events ? 'on' : 'off'], { matches: 1 });
  count(['coverage', inputs, 'difficulty', setup.difficulty], { matches: 1 });
  count(['coverage', inputs, 'minutes', String(setup.minutes)], { matches: 1 });
  count(['coverage', inputs, 'cells', String(index % CELLS)], { matches: 1 });
  if (result.maxFelledHoldTicks) {
    count(['observations', `felled-holder-${inputs}`], { count: 1, maxTicks: result.maxFelledHoldTicks, examples: [{ index, ticks: result.maxFelledHoldTicks, mode, arena: setup.arena }] });
  }
  if (inputs !== 'bot') return total;

  if (result.maxIdleTicks >= LONG_IDLE_TICKS) {
    count(['observations', 'long-idle'], { count: 1, maxTicks: result.maxIdleTicks, examples: [{ index, ticks: result.maxIdleTicks, fighter: result.idleFighter, mode, arena: setup.arena }] });
  }
  if (result.maxNoHitTicks >= LONG_NO_HIT_TICKS) {
    count(['observations', 'long-no-hit'], { count: 1, maxTicks: result.maxNoHitTicks, examples: [{ index, ticks: result.maxNoHitTicks, mode, arena: setup.arena, fighters: setup.fighters }] });
  }
  if (!result.hits) count(['observations', 'no-hit-match'], { count: 1, examples: [{ index, mode, arena: setup.arena }] });
  if (!result.finished) return total;

  const cleared = mode === 'wave' && result.endReason === 'waves-cleared';
  count(['outcomes', mode, String(setup.fighters)], {
    matches: 1, draws: mode !== 'wave' && result.winner === null ? 1 : 0, fightingTicks: result.fightingTicks,
    [String(result.endReason)]: 1,
  });
  fighterIds(setup).forEach((id, seat) => {
    const look = setup.looks[seat]!;
    if (mode === 'wave') {
      if (seat >= setup.players) return;
      const value = { entries: 1, wins: cleared ? 1 : 0 };
      count(['wave', 'look', look], value);
      count(['wave', 'type', LOOK_ARCHETYPES[look]], value);
      return;
    }
    const value = share(result.winner === id, 1 / setup.fighters);
    for (const group of [mode, 'all']) {
      count(['balance', group, 'look', look], value);
      count(['balance', group, 'type', LOOK_ARCHETYPES[look]], value);
      count(['balance', group, 'seat', `${setup.fighters}-${id}`], value);
    }
    count(['balance', 'difficulty', setup.difficulty, look], value);
    if (setup.fighters === 2) count(['balance', 'duel', 'look', look], value);
  });
  if (mode === 'wave') {
    count(['wave', 'roster', `${setup.players}v${setup.fighters - setup.players}`], { matches: 1, cleared: cleared ? 1 : 0 });
    count(['wave', 'difficulty', setup.difficulty], { matches: 1, cleared: cleared ? 1 : 0 });
    count(['wave', 'minutes', String(setup.minutes)], { matches: 1, cleared: cleared ? 1 : 0 });
  }
  return total;
}
