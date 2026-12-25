/**
 * WAVE-DEPTH-N7: enemy types as data and a boss on the last wave.
 */
import { describe, expect, it } from 'vitest';
import { botInput, botInputs, botPersonality } from '../src/game/input/botPolicy';
import { stateSnapshotFingerprint } from '../src/game/protocol/fingerprint';
import { decodeStateSnapshot, encodeStateSnapshot, parseStateSnapshot } from '../src/game/protocol/stateSnapshot';
import { CueBridge, type AudioCue } from '../src/game/presentation/audio/cueBridge';
import { bossView, waveCountdownText } from '../src/game/presentation/waveBoss';
import { canLift } from '../src/game/simulation/bodyThrow';
import { canGrabStanding } from '../src/game/simulation/closeCombat';
import { canTakeItem } from '../src/game/simulation/items';
import { createState, FIGHTER_SPEED, MOVES, step, WAVE_RULES, type MatchSetup } from '../src/game/simulation/step';
import type { Fighter, GameState, Move, PlayerInput, Team } from '../src/game/simulation/types';
import { bossFighter, ENEMY_KINDS, enemyMaxHealth, waveLineup } from '../src/game/simulation/waveEnemies';

/** `players` humans against `enemies` enemy slots, already fighting. */
function wave(players = 1, enemies = 3, options: MatchSetup = {}): GameState {
  const ids = Array.from({ length: players + enemies }, (_, index) => `P${index + 1}`);
  const teams = Object.fromEntries(ids.map((id, index) => [id, index < players ? 'players' : 'enemies'])) as Record<string, Team>;
  return createState({ ids, teams, mode: 'wave', phase: 'fighting', ...options });
}

const fighter = (state: GameState, id: string): Fighter => state.fighters.find(item => item.id === id)!;
const enemies = (state: GameState): Fighter[] => state.fighters.filter(item => item.team === 'enemies' && !item.eliminated);
const kinds = (state: GameState): string[] => enemies(state).map(item => item.enemy ?? 'grunt');
const advance = (state: GameState, ticks: number, inputs: PlayerInput[] = []): GameState => {
  let current = state;
  for (let tick = 0; tick < ticks; tick++) current = step(current, inputs);
  return current;
};
const patch = (state: GameState, id: string, change: Partial<Fighter>): GameState =>
  ({ ...state, fighters: state.fighters.map(item => item.id === id ? { ...item, ...change } : item) });

/** `attacker` stands just left of `target` with `move` on its first active tick. */
function strike(state: GameState, attackerId: string, targetId: string, move: Move = 'punch'): GameState {
  const profile = MOVES[move];
  let next = patch(state, targetId, { protection: 0 });
  const target = fighter(next, targetId);
  next = patch(next, attackerId, {
    x: target.x - 20, y: target.y, z: target.z, vz: 0, facing: 1, hitstun: 0, protection: 0, koTimer: 0,
    attackMove: move, attackFrames: profile.active + profile.recovery,
    attackCooldown: profile.startup + profile.active + profile.recovery, hitTargets: [],
  });
  return step(next, []);
}

/** Knocks out every live enemy and lets the pause before the next wave run. */
function clearWave(state: GameState, next = true): GameState {
  let current = state;
  for (const enemy of enemies(current)) {
    current = strike(patch(current, enemy.id, { health: 1 }), 'P1', enemy.id);
  }
  if (!next) return current;
  return advance(current, current.wave!.countdownTicks);
}

const toBossWave = (state: GameState): GameState => clearWave(clearWave(state));

describe('enemy types as data', () => {
  it('lists the three waves, the boss only on the last one', () => {
    expect(WAVE_RULES.plan).toHaveLength(WAVE_RULES.count);
    expect(WAVE_RULES.plan.slice(0, -1).flat()).not.toContain('boss');
    expect(WAVE_RULES.plan.at(-1)![0]).toBe('boss');
    expect(waveLineup(WAVE_RULES, 0, 7)).toEqual(['grunt']);
    expect(waveLineup(WAVE_RULES, 1, 7)).toEqual(['runner', 'bruiser']);
    expect(waveLineup(WAVE_RULES, 2, 7)).toEqual(['boss', 'runner']);
    expect(waveLineup(WAVE_RULES, 2, 1)).toEqual(['boss']);
    expect(waveLineup(WAVE_RULES, 1, 1)).toEqual(['runner']);
  });

  it('gives each type its own numbers', () => {
    const { runner, bruiser, boss } = ENEMY_KINDS;
    expect(runner.speedPct).toBeGreaterThan(100);
    expect(runner.health).toBeLessThan(100);
    expect(bruiser.health).toBeGreaterThan(100);
    expect(bruiser.speedPct).toBeLessThan(100);
    expect(boss.health).toBeGreaterThan(bruiser.health);
    expect(boss.damagePct).toBeGreaterThan(100);
    expect(boss.armoured).toBe(true);
    expect(boss.usesItems).toBe(false);
  });

  it('plays the lineup of each wave with full health', () => {
    let state = wave(1, 3);
    // Wave 1 is the ordinary fighter, so its state has no new field.
    expect(kinds(state)).toEqual(['grunt']);
    expect(state.fighters.some(item => 'enemy' in item)).toBe(false);
    state = clearWave(state);
    expect(kinds(state)).toEqual(['runner', 'bruiser']);
    expect(enemies(state).map(item => item.health)).toEqual([ENEMY_KINDS.runner.health, ENEMY_KINDS.bruiser.health]);
    state = clearWave(state);
    expect(kinds(state)).toEqual(['boss', 'runner']);
    expect(enemies(state).map(item => item.health)).toEqual([ENEMY_KINDS.boss.health, ENEMY_KINDS.runner.health]);
    expect(bossFighter(state)?.id).toBe('P2');
    state = clearWave(state, false);
    expect(state.phase).toBe('results');
    expect(state.events.find(event => event.type === 'MatchEnded')).toMatchObject({ reason: 'waves-cleared', winner: 'P1' });
  });

  it('keeps one enemy slot interesting: grunt, runner, boss', () => {
    let state = wave(1, 1);
    expect(kinds(state)).toEqual(['grunt']);
    state = clearWave(state);
    expect(kinds(state)).toEqual(['runner']);
    state = clearWave(state);
    expect(kinds(state)).toEqual(['boss']);
  });

  it('gives a longer warning before the boss wave than before the others', () => {
    expect(WAVE_RULES.bossCountdownTicks).toBeGreaterThan(WAVE_RULES.countdownTicks);
    let state = clearWave(wave(), false);
    expect(state.wave!.countdownTicks).toBe(WAVE_RULES.countdownTicks);
    state = clearWave(advance(state, WAVE_RULES.countdownTicks), false);
    expect(state.wave).toMatchObject({ index: 2, countdownTicks: WAVE_RULES.bossCountdownTicks });
    state = advance(state, WAVE_RULES.bossCountdownTicks - 1);
    expect(bossFighter(state)).toBeUndefined();
    state = step(state, []);
    expect(bossFighter(state)?.enemy).toBe('boss');
  });

  it('makes the boss tougher for every further player', () => {
    for (const players of [1, 2, 4]) {
      const boss = bossFighter(toBossWave(wave(players, 1)))!;
      expect(boss.health).toBe(enemyMaxHealth('boss', players));
    }
    expect(enemyMaxHealth('boss', 1)).toBe(ENEMY_KINDS.boss.health);
    expect(enemyMaxHealth('boss', 4)).toBeGreaterThan(enemyMaxHealth('boss', 2));
    expect(enemyMaxHealth('runner', 4)).toBe(ENEMY_KINDS.runner.health);
  });

  it('applies the type to damage, push and walking', () => {
    const state = toBossWave(wave(1, 3));
    const [boss, runner] = enemies(state);
    const hurt = strike(state, boss!.id, 'P1');
    expect(fighter(hurt, 'P1').health).toBe(100 - Math.round(MOVES.punch.damage * ENEMY_KINDS.boss.damagePct / 100));
    const pushed = strike(state, 'P1', boss!.id, 'kick');
    const light = strike(state, 'P1', runner!.id, 'kick');
    expect(fighter(pushed, boss!.id).knockback!).toBeLessThan(fighter(light, runner!.id).knockback!);
    // Without protection or a freeze the two walk at their own pace.
    const open = patch(state, runner!.id, { x: 200, y: 160, protection: 0 });
    const walked = step(open, [{ playerId: runner!.id, moveX: -1, moveY: 0, jump: false }]);
    expect(200 - fighter(walked, runner!.id).x).toBeCloseTo(FIGHTER_SPEED * ENEMY_KINDS.runner.speedPct / 100);
  });
});

describe('the boss is armoured', () => {
  const state = toBossWave(wave(1, 3));
  const boss = bossFighter(state)!.id;

  it('is staggered but never knocked down', () => {
    const hit = strike(state, 'P1', boss, 'jumpkick');
    expect(fighter(hit, boss).health).toBeLessThan(fighter(state, boss).health);
    expect(fighter(hit, boss).hitstun).toBeGreaterThan(0);
    expect(fighter(hit, boss).downTicks).toBeUndefined();
    // The same kick fells an ordinary enemy.
    expect(fighter(strike(state, 'P1', 'P3', 'jumpkick'), 'P3').downTicks).toBeGreaterThan(0);
  });

  it('cannot be grabbed or lifted, and takes no item', () => {
    const me = fighter(state, 'P1');
    const it_ = { ...fighter(state, boss), protection: 0 };
    expect(canGrabStanding(me, it_)).toBe(false);
    expect(canLift(me, { ...it_, downTicks: 40 })).toBe(false);
    expect(canTakeItem(it_)).toBe(false);
    expect(canTakeItem({ ...fighter(state, 'P3'), protection: 0 })).toBe(true);
  });

  it('stands through a thrown body', () => {
    let flying = patch(state, boss, { x: 200, y: 160, protection: 0 });
    flying = patch(flying, 'P3', { x: 194, y: 160, z: 20, vz: 0, protection: 0, downTicks: 60, thrownBy: 'P1', thrownVx: 4 });
    const next = step(flying, []);
    expect(fighter(next, boss).downTicks).toBeUndefined();
  });
});

describe('snapshots', () => {
  const boss = toBossWave(wave(2, 2));

  it('round-trip the enemy types and the boss health', () => {
    expect(bossFighter(boss)!.health).toBeGreaterThan(100);
    const decoded = decodeStateSnapshot(encodeStateSnapshot({ version: 1, state: boss })).state;
    expect(decoded).toEqual(boss);
  });

  it('accept the longer boss countdown', () => {
    const counting = clearWave(clearWave(wave()), false);
    expect(decodeStateSnapshot(encodeStateSnapshot({ version: 1, state: counting })).state).toEqual(counting);
  });

  it('reject a type or health that cannot happen', () => {
    const rejects = (state: GameState) => expect(() => parseStateSnapshot({ version: 1, state })).toThrow(/Malformed/);
    const id = bossFighter(boss)!.id;
    rejects(patch(boss, id, { enemy: 'dragon' as never }));
    rejects(patch(boss, id, { health: enemyMaxHealth('boss', 2) + 1 }));
    rejects(patch(boss, 'P1', { enemy: 'runner' }));
    rejects(patch(boss, 'P1', { health: 101 }));
    const brawl = createState(['P1', 'P2'], 'fighting');
    rejects(patch(brawl, 'P2', { enemy: 'runner' }));
    rejects(patch(brawl, 'P2', { health: 101 }));
  });
});

describe('bots, options and determinism', () => {
  it('gives an enemy type its own temperament at every difficulty', () => {
    const state = toBossWave(wave(1, 3));
    for (const seed of [1, 2, 3, 4, 5]) {
      expect(botPersonality(state, 'P2', seed)).toBe('brawler');
      expect(botPersonality(state, 'P3', seed)).toBe('jumper');
    }
  });

  it('keeps items off, the chosen length and the arena events', () => {
    const state = toBossWave(wave(1, 3, { items: false, durationMinutes: 3, botDifficulty: 'hard', hazards: true }));
    expect(state).toMatchObject({ itemsOff: true, botDifficulty: 'hard' });
    expect(state.objects).toBeUndefined();
    expect(state.remainingTicks).toBeGreaterThan(2 * 60 * 60);
    // The station's express hurts the boss like anyone else.
    const boss = bossFighter(state)!;
    const inBand = patch(state, boss.id, { y: 130, protection: 0 });
    const after = advance({ ...inBand, tick: 2399 - 120, hitStopTicks: 0 }, 1);
    expect(fighter(after, boss.id).health).toBe(boss.health - 2);
  });

  it('replays an all-bot match through every wave, also from a snapshot taken on the way', () => {
    const ids = ['P1', 'P2', 'P3', 'P4'];
    const run = (from: GameState, ticks: number) => {
      let state = from;
      for (let tick = 0; tick < ticks && state.phase !== 'results'; tick++) {
        state = step(state, botInputs(state, ids, 11));
      }
      return state;
    };
    const start = wave(2, 2, { durationMinutes: 3 });
    const whole = run(start, 12_000);
    expect(whole.phase).toBe('results');
    const half = run(start, Math.floor((whole.tick - start.tick) / 2));
    const resumed = run(decodeStateSnapshot(encodeStateSnapshot({ version: 1, state: half })).state, 12_000);
    expect(stateSnapshotFingerprint({ version: 1, state: resumed }))
      .toBe(stateSnapshotFingerprint({ version: 1, state: whole }));
  });

  it('lets a boss bot fight on when only players are left to hit', () => {
    const state = toBossWave(wave(1, 1));
    const input = botInput(patch(patch(state, 'P1', { x: 60, protection: 0 }), 'P2', { x: 300 }), 'P2', 3);
    expect(input.moveX).toBe(-1);
  });
});

describe('what players see of the boss', () => {
  const warning = clearWave(clearWave(wave(2, 2)), false);
  const fighting = advance(warning, WAVE_RULES.bossCountdownTicks);

  it('warns before the wave, then shows the health bar, then nothing', () => {
    expect(bossView(wave())).toEqual({ kind: 'none' });
    expect(bossView(clearWave(wave(), false))).toEqual({ kind: 'none' });
    expect(bossView(warning)).toEqual({ kind: 'warning', name: ENEMY_KINDS.boss.name });
    expect(waveCountdownText(warning, 3)).toBe('WARNING: BOSS IN 3');
    expect(waveCountdownText(clearWave(wave(), false), 2)).toBe('NEXT WAVE IN 2');
    expect(waveCountdownText(warning, 0)).toBe('');
    const max = enemyMaxHealth('boss', 2);
    expect(bossView(fighting)).toEqual({ kind: 'fight', name: ENEMY_KINDS.boss.name, health: max, max });
    expect(bossView(clearWave(fighting, false))).toEqual({ kind: 'none' });
    expect(bossView(createState(['P1', 'P2'], 'fighting'))).toEqual({ kind: 'none' });
    expect(bossView(null)).toEqual({ kind: 'none' });
  });

  it('sounds the warning once', () => {
    const cues: AudioCue[] = [];
    const bridge = new CueBridge(cue => cues.push(cue));
    let state = toBossWave(wave());
    bridge.observe(clearWave(wave(), false));
    for (state = clearWave(clearWave(wave()), false); state.wave!.countdownTicks; state = step(state, [])) bridge.observe(state);
    bridge.observe(state);
    expect(cues.filter(cue => cue === 'time-warning')).toHaveLength(1);
  });
});
describe('a one-minute match', () => {
  const short = () => wave(1, 3, { durationMinutes: 1 });
  const { healthPct } = WAVE_RULES.shortMatch;
  const scaled = (health: number) => Math.round(health * healthPct / 100);

  it('brings one enemy a wave, each with less health', () => {
    let state = short();
    expect(state.wave!.short).toBe(true);
    expect([kinds(state), enemies(state).map(item => item.health)]).toEqual([['grunt'], [scaled(100)]]);
    state = clearWave(state);
    expect([kinds(state), enemies(state).map(item => item.health)]).toEqual([['runner'], [scaled(ENEMY_KINDS.runner.health)]]);
    state = clearWave(state);
    expect([kinds(state), enemies(state).map(item => item.health)]).toEqual([['boss'], [scaled(ENEMY_KINDS.boss.health)]]);
    expect(bossView(state)).toMatchObject({ health: scaled(ENEMY_KINDS.boss.health), max: scaled(ENEMY_KINDS.boss.health) });
    expect(clearWave(state, false).phase).toBe('results');
  });

  it('leaves longer matches as they were', () => {
    for (const durationMinutes of [2, 3] as const) {
      const state = wave(1, 3, { durationMinutes });
      expect(state.wave).not.toHaveProperty('short');
      expect(enemies(state)[0]!.health).toBe(100);
    }
    expect(wave().wave).not.toHaveProperty('short');
  });

  it('round-trips its mark and rejects full health or a made-up mark', () => {
    const state = toBossWave(short());
    expect(decodeStateSnapshot(encodeStateSnapshot({ version: 1, state })).state).toEqual(state);
    const rejects = (next: GameState) => expect(() => parseStateSnapshot({ version: 1, state: next })).toThrow(/Malformed/);
    rejects(patch(state, bossFighter(state)!.id, { health: ENEMY_KINDS.boss.health }));
    rejects({ ...state, wave: { ...state.wave!, short: false as never } });
    rejects(patch(short(), 'P2', { health: 100 }));
  });
});