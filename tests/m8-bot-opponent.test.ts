import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { COUNTDOWN_TICKS, MATCH_TICKS, createState, step } from '../src/game/simulation/step';
import { botInput, botNeutralInput } from '../src/game/input/botPolicy';
import type { GameEvent, GameState, ModeId, PlayerInput } from '../src/game/simulation/types';

const BOT_SEED = 0x5eed;
const BOT_IDS = ['P2', 'P3', 'P4'] as const;

const neutral = (playerId: string): PlayerInput => ({ playerId, moveX: 0, moveY: 0, jump: false });
const hash = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function fighterPosition(state: GameState, id: string, x: number, y: number, facing: 1 | -1 = 1): GameState {
  return {
    ...state,
    fighters: state.fighters.map(fighter => fighter.id === id ? { ...fighter, x, y, facing } : fighter),
  };
}

/** A deterministic human input trace; keeps P1 fighting but out of the bots' way. */
function humanInput(state: GameState): PlayerInput {
  return {
    playerId: 'P1',
    moveX: Math.floor(state.tick / 90) % 2 ? 1 : -1,
    moveY: 0,
    jump: state.tick % 137 === 0,
    punch: state.tick % 53 === 0,
    kick: state.tick % 211 === 0,
  };
}

function runBotMatch(mode: ModeId): { state: GameState; events: GameEvent[]; ticks: number } {
  // Events off: these pins record combat; the station's train has its own tests.
  let state = createState({ ids: ['P1', 'P2', 'P3', 'P4'], phase: 'countdown', mode, hazards: false });
  const events: GameEvent[] = [];
  const limit = COUNTDOWN_TICKS + MATCH_TICKS + 10;
  let ticks = 0;
  while (state.phase !== 'results' && ticks < limit) {
    const inputs = [humanInput(state), ...BOT_IDS.map(id => botInput(state, id, BOT_SEED))];
    state = step(state, inputs);
    events.push(...state.events);
    ticks++;
  }
  return { state, events, ticks };
}

describe('M8 bot policy', () => {
  it('is pure: same state, player and seed give the same input and never mutate the state', () => {
    const state = createState({ ids: ['P1', 'P2', 'P3'], phase: 'fighting' });
    const before = JSON.stringify(state);
    const first = botInput(state, 'P2', 123);
    const second = botInput(state, 'P2', 123);
    expect(second).toEqual(first);
    expect(JSON.stringify(state)).toBe(before);
  });

  it('varies deterministically with the seed across ticks', () => {
    const base = createState({ ids: ['P1', 'P2'], phase: 'fighting' });
    const inRange = fighterPosition(fighterPosition(base, 'P1', 120, 160, -1), 'P2', 100, 160, 1);
    const sample = (seed: number) => {
      const seen: string[] = [];
      for (let tick = 0; tick < 96; tick++) {
        const state = { ...inRange, tick };
        seen.push(JSON.stringify(botInput(state, 'P2', seed)));
      }
      return seen;
    };
    const first = sample(7);
    expect(sample(7)).toEqual(first);
    expect(sample(8)).not.toEqual(first);
  });

  it('moves toward the nearest living opponent in both axes', () => {
    const base = createState({ ids: ['P1', 'P2', 'P3'], phase: 'fighting' });
    const state = fighterPosition(
      fighterPosition(fighterPosition(base, 'P1', 300, 160, -1), 'P3', 40, 140, 1),
      'P2', 200, 204, 1,
    );
    // Starting deeper than any angled approach, so it has to close in depth too.
    // P2 is nearest to P1 (dx +100) and must move right and up, not toward P3.
    expect(botInput(state, 'P2', BOT_SEED)).toMatchObject({ moveX: 1, moveY: -1 });
    // Once P1 is eliminated, the only living opponent is P3 on the left.
    const afterElimination = {
      ...state,
      fighters: state.fighters.map(fighter => fighter.id === 'P1' ? { ...fighter, eliminated: true } : fighter),
    };
    expect(botInput(afterElimination, 'P2', BOT_SEED)).toMatchObject({ moveX: -1, moveY: -1 });
  });

  it('jumps occasionally while approaching instead of every tick', () => {
    const base = createState({ ids: ['P1', 'P2'], phase: 'fighting' });
    const far = fighterPosition(fighterPosition(base, 'P1', 360, 160, -1), 'P2', 40, 160, 1);
    let jumps = 0;
    for (let tick = 0; tick < 2000; tick++) {
      if (botInput({ ...far, tick }, 'P2', BOT_SEED).jump) jumps++;
    }
    expect(jumps).toBeGreaterThan(0);
    expect(jumps).toBeLessThan(200);
  });

  it('attacks when the opponent is inside reach and depth, and not while facing away', () => {
    const base = createState({ ids: ['P1', 'P2'], phase: 'fighting' });
    const inRange = fighterPosition(fighterPosition(base, 'P1', 120, 160, -1), 'P2', 100, 160, 1);
    const attack = botInput(inRange, 'P2', BOT_SEED);
    expect(attack.punch || attack.kick).toBe(true);
    // A standing throw is punch and kick together and carries no jumpkick key.
    expect(!!attack.jumpkick).toBe(false);

    const behind = fighterPosition(fighterPosition(base, 'P1', 40, 160, -1), 'P2', 60, 160, 1);
    const noAttack = botInput(behind, 'P2', BOT_SEED);
    expect(!!(noAttack.punch || noAttack.kick || noAttack.jumpkick)).toBe(false);
  });

  it('returns neutral input for eliminated, knocked-out, orphaned and non-fighting bots', () => {
    const base = createState({ ids: ['P1', 'P2', 'P3'], phase: 'fighting' });
    const neutralFor = (state: GameState, id = 'P2') => {
      const input = botInput(state, id, BOT_SEED);
      expect(input).toEqual(botNeutralInput(id));
    };
    neutralFor({ ...base, fighters: base.fighters.map(f => f.id === 'P2' ? { ...f, eliminated: true } : f) });
    neutralFor({ ...base, fighters: base.fighters.map(f => f.id === 'P2' ? { ...f, koTimer: 1 } : f) });
    neutralFor({ ...base, fighters: base.fighters.filter(f => f.id !== 'P2') });
    neutralFor({ ...base, phase: 'lobby' });
    neutralFor({ ...base, phase: 'results' });
    // No living opponent left: a bot has nothing to attack.
    neutralFor({ ...base, fighters: base.fighters.map(f => f.id === 'P2' ? f : { ...f, eliminated: true }) });
  });
});

describe('M8 bots fight in the simulation', () => {
  it('lands hits within a bounded number of ticks instead of idling', () => {
    let state = createState({ ids: ['P1', 'P2'], phase: 'fighting' });
    const start = state.fighters.find(f => f.id === 'P2')!;
    const hitTicks: number[] = [];
    // A knocked out human respawns at full health, so read the lowest value.
    let lowestHealth = 100;
    for (let tick = 0; tick < 1200 && state.phase !== 'results'; tick++) {
      state = step(state, [neutral('P1'), botInput(state, 'P2', BOT_SEED)]);
      hitTicks.push(...state.events.filter(event => event.type === 'HitLanded' && event.attacker === 'P2').map(event => event.tick));
      lowestHealth = Math.min(lowestHealth, state.fighters.find(f => f.id === 'P1')!.health);
    }
    const bot = state.fighters.find(f => f.id === 'P2')!;
    const human = state.fighters.find(f => f.id === 'P1')!;
    expect(hitTicks.length).toBeGreaterThan(0);
    expect(hitTicks[0]).toBeLessThan(600);
    expect(human.hitsReceived).toBeGreaterThan(0);
    expect(lowestHealth).toBeLessThan(100);
    expect(bot.x).not.toBe(start.x);
  });

  it('Score Brawl: bot hits score points, KOs earn score and the KO respawns', () => {
    let state = createState({ ids: ['P1', 'P2'], phase: 'fighting' });
    state = fighterPosition(state, 'P2', 100, 160, 1);
    state = fighterPosition(state, 'P1', 125, 160, -1);
    state = { ...state, fighters: state.fighters.map(f => f.id === 'P1' ? { ...f, health: 10 } : f) };
    // Lively bots hesitate and may throw first (5 damage), so allow a few exchanges.
    for (let tick = 0; tick < 240 && !state.fighters.find(f => f.id === 'P2')!.koCount; tick++) {
      state = step(state, [neutral('P1'), botInput(state, 'P2', BOT_SEED)]);
    }
    const bot = state.fighters.find(f => f.id === 'P2')!;
    const human = state.fighters.find(f => f.id === 'P1')!;
    expect(bot.score).toBeGreaterThanOrEqual(500);
    expect(bot.koCount).toBe(1);
    expect(human.koTimer).toBeGreaterThan(0);
    for (let tick = 0; tick < 181; tick++) state = step(state, [neutral('P1'), botInput(state, 'P2', BOT_SEED)]);
    expect(state.fighters.find(f => f.id === 'P1')!.health).toBe(100);
    expect(state.fighters.find(f => f.id === 'P1')!.protection).toBeGreaterThan(0);
  });

  it('Last Man Standing: a bot KO eliminates it permanently and the match ends', () => {
    let state = createState({ ids: ['P1', 'P2'], phase: 'fighting', mode: 'last-man-standing' });
    state = fighterPosition(state, 'P1', 100, 160, 1);
    state = fighterPosition(state, 'P2', 125, 160, -1);
    state = { ...state, fighters: state.fighters.map(f => f.id === 'P2' ? { ...f, health: 10 } : f) };
    for (let tick = 0; tick < 20 && state.phase !== 'results'; tick++) {
      state = step(state, [tick === 0 ? { ...neutral('P1'), punch: true } : neutral('P1'), botInput(state, 'P2', BOT_SEED)]);
    }
    const bot = state.fighters.find(f => f.id === 'P2')!;
    expect(bot.eliminated).toBe(true);
    expect(bot.koTimer).toBe(0);
    expect(state.phase).toBe('results');
    expect(state.events.find(event => event.type === 'MatchEnded')).toMatchObject({ reason: 'elimination', winner: 'P1' });
    expect(botInput(state, 'P2', BOT_SEED)).toEqual(botNeutralInput('P2'));
  });

  it('Deathmatch: a bot earns a frag, then keeps playing after the target respawns', () => {
    let state = createState({ ids: ['P1', 'P2'], phase: 'fighting', mode: 'deathmatch' });
    state = fighterPosition(state, 'P2', 100, 160, 1);
    state = fighterPosition(state, 'P1', 125, 160, -1);
    state = { ...state, fighters: state.fighters.map(f => f.id === 'P1' ? { ...f, health: 10 } : f) };
    for (let tick = 0; tick < 240 && (state.fighters.find(f => f.id === 'P2')!.frags ?? 0) === 0; tick++) {
      state = step(state, [neutral('P1'), botInput(state, 'P2', BOT_SEED)]);
    }
    expect(state.fighters.find(f => f.id === 'P2')!.frags).toBe(1);
    expect(state.fighters.find(f => f.id === 'P1')!.deaths).toBe(1);
    for (let tick = 0; tick < 181; tick++) state = step(state, [neutral('P1'), botInput(state, 'P2', BOT_SEED)]);
    expect(state.fighters.find(f => f.id === 'P1')!.health).toBe(100);
    expect(state.phase).not.toBe('results');
  });
});

describe('M8 bot match determinism', () => {
  for (const mode of ['score-brawl', 'last-man-standing', 'deathmatch'] as const) {
    it(`replays a four-player ${mode} bot match with identical state and ordered events`, () => {
      const first = runBotMatch(mode);
      const second = runBotMatch(mode);
      expect(second.ticks).toBe(first.ticks);
      expect(second.state).toEqual(first.state);
      expect(second.events).toEqual(first.events);
      expect(first.state.phase).toBe('results');
      expect(first.ticks).toBeLessThanOrEqual(COUNTDOWN_TICKS + MATCH_TICKS);
      expect(hash(first.state)).toBe(hash(second.state));
      expect(hash(first.events)).toBe(hash(second.events));
    });
  }

  it('pins the four-player Score Brawl bot replay hashes', () => {
    const run = runBotMatch('score-brawl');
    // M12 bot items moves both pins again: bots now pick up and throw bottles
    // with the same grab action as a human, so the deterministic object stage
    // feeds back into movement, hits and the ordered event stream.
    // Previous M12-items (spawn only, bots ignored bottles) pins:
    // state fda12ce0b37865f62349bcb69daeed9cabe8c5c8fd01294017b364d054ec7e6b,
    // events 3b41dc0584908a2a6aaf41266791528ef996ddb74de6ff2e22418c4b4b9d89b9.
    // Earlier M12-mobility state pin: 8c11ffb1c40ffd06645f8490aa40f6f6c3ec1646d9696a07899492af98cb42ce.
    // Hit-stop-only pins: state 27349f211dcf44de2d24454004d9fd9e872caa5213252617caf82e42194643cc,
    // events 0cc6d12cdde9d33716d7eb3aff0fbd143da17ad9155cd6d8210d183420d12064.
    // Knockdown (2026-12-24) pins before this one:
    // state cf5a6bae199cd9a97dccd09da94301c61794541bb60adcc459cd5f50bf88d344,
    // events d852a29d91e7ebde701bd9d3c7cfea58e34d394a8f659a2cdcd21222f0918d09.
    // Body throws (2026-12-24) pins before this one:
    // state ad7cbce0effe7b5f31705eecc1cacbc38f33fb78f02dcdd68ec77dd4c7e790b0,
    // events d07a9348daaff0bd231ef7849125c44df07cb8869f26ab4d160652cf5a8c73c1.
    // Standing throw and guard (2026-12-24) pins before this one:
    // state d6801959af643afa8efba9072a71539c4f633a1414af8cfb6c5d9a1e3bacce5c,
    // events 9280f1854621bc708a0eae8209316ee6f7717752cb6692a1c6fdb7ec98ecd192.
    // Item rules (2026-12-24) pins before this one:
    // state 99a0bd17caea77927f79c1c788378743bb582a8fdd7cb98624841f503681f787,
    // events 855cdf962d74918f338fe39420dfb6a9d0afe8ec1451487c0e8933bce5a4541f.
    // Stage items (2026-12-24) pins before this one:
    // state 42c7a6508eb2cf329e280751d7aa6de148cf60a4a626fb574c79417c0c38b424,
    // events 8a5e561b7bcdf42c2c7ac0b6654e272376fe21355f6c0cc29798479b5398d5b5.
    // Lively bots (2026-12-24) pins before this one:
    // state 42934739b4f32a66ff44409ef880ab1b8c3ca153d7134ad01c78dd474b4f0d2a,
    // events 142c8df493b9c7c6fe63ac923c1be45d00a101d1aa0c8fc7ba8bb2cd726b2374.
    // More items (N5): the station also spawns an umbrella. Pins before this one:
    // state f91a6dc490dd82eca62f9c9bd80e17b71319be16d6539cc9f883e77c71439aa2,
    // events ccaca83cbe926e69217ff5958148b5295dbb3dff3c0b152aa03da5640088f4ca.
    // The pins predate the event switch; apart from that one field the bytes are the same.
    const { hazards, ...pinned } = run.state;
    expect(hazards).toBe(false);
    expect(hash(pinned)).toBe('12d4ff61038bc6d22497acbdcab653536e94e72ba06dede0e862ef46c232d83c');
    expect(hash(run.events)).toBe('dba92c87f6350a84f6f844afed567f38bbc747f7d4c03da21268bdc406b07424');
  });
});
