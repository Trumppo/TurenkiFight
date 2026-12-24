import { botInputs } from '../src/game/input/botPolicy';
import { COUNTDOWN_TICKS, MATCH_TICKS, createState, step } from '../src/game/simulation/step';
import type { ArenaId, GameState, ModeId } from '../src/game/simulation/types';

/**
 * Counts what bots actually did in a match, from simulation state transitions
 * only, so the same numbers can be measured for any bot policy.
 */
export type BotMetrics = {
  matches: number;
  /** Fighting ticks summed over matches. */
  ticks: number;
  finished: number;
  jumps: number;
  punches: number;
  kicks: number;
  jumpkicks: number;
  guards: number;
  standingThrows: number;
  bodyThrows: number;
  itemPickups: number;
  itemThrows: number;
  swings: number;
  hits: number;
  knockouts: number;
  /** Share of free grounded bot-ticks with any movement. */
  movingPct: number;
  /** Share of free grounded bot-ticks with a depth component. */
  depthPct: number;
  /** Share of free bot-ticks spent backing away from the nearest opponent. */
  retreatPct: number;
  /** Movement direction reversals per bot per second: the jitter measure. */
  reversalsPerSecond: number;
  /** Times a bot reversed four times within half a second: visible shaking. */
  shakes: number;
  /** Share of bot-ticks spent within 24 x 12 px of two or more others. */
  crowdedPct: number;
  /** Longest run of ticks one free bot did not move or act at all. */
  longestIdle: number;
  /** Damage taken from arena hazards and the shrinking zone. */
  environmentDamage: number;
  /** The same actions split by who did them; empty without a personality lookup. */
  byPersonality: Record<string, PersonalityTally>;
};

export type PersonalityTally = {
  freeTicks: number; retreats: number; jumps: number; strikes: number; throws: number; pickups: number; guards: number;
};

export type PersonalityOf = (state: GameState, playerId: string, seed: number) => string;

export type BotMatchSetup = {
  mode: ModeId; arena?: ArenaId; players: number; seed: number; limit?: number;
  /** Arena events; see botMatchState for the default. */
  hazards?: boolean;
};

export function botMatchState(setup: BotMatchSetup): { state: GameState; ids: string[] } {
  const ids = Array.from({ length: setup.players }, (_, index) => `P${index + 1}`);
  const teams = setup.mode === 'wave'
    ? Object.fromEntries(ids.map((id, index) => [id, index < ids.length / 2 ? 'players' as const : 'enemies' as const]))
    : undefined;
  // The baseline these matches are compared with had the K-kauppa shelf only, so by default the later
  // events stay off (ARENA-EVENTS-N4). tests/arena-events-bots.test.ts compares them on and off.
  const hazards = setup.hazards ?? setup.arena === 'kkauppa';
  const state = createState({
    ids, phase: 'countdown', mode: setup.mode,
    ...(setup.arena ? { arena: setup.arena } : {}),
    ...(teams ? { teams } : {}),
    ...(hazards ? {} : { hazards: false }),
  });
  return { state, ids };
}

export function measureBots(setups: readonly BotMatchSetup[], personalityOf?: PersonalityOf): BotMetrics {
  const byPersonality: Record<string, PersonalityTally> = {};
  const tally = (state: GameState, id: string, seed: number): PersonalityTally =>
    byPersonality[personalityOf?.(state, id, seed) ?? ''] ??=
      { freeTicks: 0, retreats: 0, jumps: 0, strikes: 0, throws: 0, pickups: 0, guards: 0 };
  const total = {
    matches: 0, ticks: 0, finished: 0, jumps: 0, punches: 0, kicks: 0, jumpkicks: 0, guards: 0, standingThrows: 0,
    bodyThrows: 0, shakes: 0, itemPickups: 0, itemThrows: 0, swings: 0, hits: 0, knockouts: 0, longestIdle: 0, environmentDamage: 0,
  };
  let free = 0, moving = 0, depth = 0, retreat = 0, reversals = 0, crowded = 0, botTicks = 0;
  for (const setup of setups) {
    const match = botMatchState(setup);
    let state = match.state;
    const limit = setup.limit ?? COUNTDOWN_TICKS + MATCH_TICKS + 10;
    const heading = new Map<string, number>();
    const idle = new Map<string, number>();
    const turns = new Map<string, number[]>();
    const headingY = new Map<string, number>();
    total.matches++;
    for (let tick = 0; tick < limit && state.phase !== 'results'; tick++) {
      const inputs = botInputs(state, match.ids, setup.seed);
      const next = step(state, inputs);
      if (state.phase === 'fighting') {
        total.ticks++;
        const frozen = (state.hitStopTicks ?? 0) > 0;
        next.fighters.forEach((after, index) => {
          const before = state.fighters[index]!;
          const input = inputs[index]!;
          const mine = tally(state, after.id, setup.seed);
          if (!before.attackMove && after.attackMove) {
            if (after.attackMove === 'toss' || after.attackMove === 'heave') mine.throws++;
            else mine.strikes++;
          }
          if (before.z === 0 && after.z > 0 && !after.carriedBy && !after.thrownBy) mine.jumps++;
          if (!before.guardFrames && after.guardFrames) mine.guards++;
          if (!before.grabFrames && after.grabFrames) mine.throws++;
          if (!before.throwFrames && after.throwFrames) mine.throws++;
          if (!before.attackMove && after.attackMove) {
            if (after.attackMove === 'punch') total.punches++;
            else if (after.attackMove === 'kick') total.kicks++;
            else if (after.attackMove === 'jumpkick') total.jumpkicks++;
            else if (after.attackMove === 'swing' || after.attackMove === 'poke' || after.attackMove === 'sweep') total.swings++;
            else if (after.attackMove === 'toss' || after.attackMove === 'heave') total.itemThrows++;
          }
          if (before.z === 0 && after.z > 0 && !after.carriedBy && !after.thrownBy) total.jumps++;
          if (!before.guardFrames && after.guardFrames) total.guards++;
          if (!before.grabFrames && after.grabFrames) total.standingThrows++;
          if (!before.thrownBy && after.thrownBy && state.fighters.find(f => f.id === after.thrownBy)?.throwFrames) total.bodyThrows++;
          if (after.eliminated || after.koTimer || after.downTicks || after.carriedBy || after.thrownBy) {
            idle.set(after.id, 0);
            return;
          }
          botTicks++;
          const near = next.fighters.filter(other => other.id !== after.id && !other.eliminated && !other.koTimer
            && Math.abs(other.x - after.x) <= 24 && Math.abs(other.y - after.y) <= 12).length;
          if (near >= 2) crowded++;
          if (frozen || before.hitstun || before.attackMove || before.z > 0) { idle.set(after.id, 0); return; }
          free++;
          mine.freeTicks++;
          const acted = input.moveX || input.moveY || input.jump || input.punch || input.kick || input.jumpkick;
          const run = acted || before.guardFrames || before.throwFrames || before.grabFrames ? 0 : (idle.get(after.id) ?? 0) + 1;
          idle.set(after.id, run);
          total.longestIdle = Math.max(total.longestIdle, run);
          if (input.moveX || input.moveY) moving++;
          if (input.moveY) depth++;
          if (input.moveX) {
            const foes = state.fighters.filter(f => f.id !== before.id && !f.eliminated && !f.koTimer
              && (before.team === undefined || f.team !== before.team));
            foes.sort((a, b) => Math.hypot(a.x - before.x, a.y - before.y) - Math.hypot(b.x - before.x, b.y - before.y));
            if (foes[0] && (foes[0].x - before.x) * input.moveX < 0) { retreat++; mine.retreats++; }
            const previous = heading.get(after.id);
            if (previous !== undefined && previous !== input.moveX) {
              reversals++;
              const recent = [...(turns.get(after.id) ?? []).filter(at => tick - at < 30), tick];
              if (recent.length >= 4) { total.shakes++; recent.length = 0; }
              turns.set(after.id, recent);
            }
            heading.set(after.id, input.moveX);
          }
        });
        for (const object of next.objects ?? []) {
          if (object.state !== 'held') continue;
          const before = state.objects?.find(item => item.id === object.id);
          if (!before || before.state !== 'held' || before.holder !== object.holder) {
            total.itemPickups++;
            tally(state, object.holder!, setup.seed).pickups++;
          }
        }
        const attacked = new Set(next.events.filter(e => e.type === 'HitLanded').map(e => e.target));
        next.fighters.forEach((after, index) => {
          const lost = state.fighters[index]!.health - after.health;
          if (lost > 0 && !attacked.has(after.id)) total.environmentDamage += lost;
        });
        total.hits += next.events.filter(e => e.type === 'HitLanded').length;
        total.knockouts += next.events.filter(e => e.type === 'Knockout').length;
      }
      state = next;
    }
    if (state.phase === 'results') total.finished++;
  }
  const pct = (value: number, of: number): number => Math.round(1000 * value / Math.max(1, of)) / 10;
  return {
    ...total,
    movingPct: pct(moving, free),
    depthPct: pct(depth, free),
    retreatPct: pct(retreat, free),
    reversalsPerSecond: Math.round(100 * reversals / Math.max(1, botTicks / 60)) / 100,
    crowdedPct: pct(crowded, botTicks),
    byPersonality,
  };
}

/** The fixed set of matches used for the before/after comparison. */
export function comparisonSetups(): BotMatchSetup[] {
  const setups: BotMatchSetup[] = [];
  const arenas: (ArenaId | undefined)[] = [undefined, 'mesku', 'kkauppa', 'tyovaentalo'];
  for (const mode of ['score-brawl', 'last-man-standing', 'deathmatch', 'wave'] as const) {
    arenas.forEach((arena, index) => setups.push({ mode, arena, players: index % 2 ? 8 : 4, seed: 100 + index }));
  }
  return setups;
}
