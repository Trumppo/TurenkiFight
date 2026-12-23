import { describe, expect, it } from 'vitest';
import { gamepadPlayerInput, withGamepads } from '../src/game/input/gamepadMapping';
import { CueBridge, type AudioCue } from '../src/game/presentation/audio/cueBridge';
import { snapshotTransitions } from '../src/game/presentation/snapshotTransitions';
import { createState, step } from '../src/game/simulation/step';
import type { GameState, PlayerInput } from '../src/game/simulation/types';

/** Online snapshots arrive every third tick and carry that tick's events only. */
const SNAPSHOT_INTERVAL = 3;
const COMBAT: readonly AudioCue[] = ['hit', 'kick', 'ko', 'respawn', 'match-start'];

/** P1 keeps attacking a P2 who stands in reach; the real simulation does the rest. */
function fight(start: GameState, ticks: number): GameState[] {
  const states = [start];
  for (let tick = 0; tick < ticks; tick++) {
    const state = states[states.length - 1]!;
    const [a, b] = state.fighters;
    const move = Math.floor(tick / 40) % 2 === 0 ? 'punch' : 'kick';
    const gap = b!.x - a!.x;
    const input: PlayerInput = {
      playerId: 'P1', moveX: gap > 28 ? 1 : gap < 12 ? -1 : 0, moveY: Math.abs(b!.y - a!.y) > 4 ? (b!.y > a!.y ? 1 : -1) : 0, jump: false,
      punch: move === 'punch' && tick % 40 === 0, kick: move === 'kick' && tick % 40 === 0,
    };
    states.push(step(state, [input]));
  }
  return states;
}

function cues(states: readonly GameState[], sparse: boolean): AudioCue[] {
  const heard: AudioCue[] = [];
  const bridge = new CueBridge(cue => heard.push(cue), false, sparse);
  for (const state of states) bridge.observe(state);
  return heard.filter(cue => COMBAT.includes(cue));
}

const count = (heard: readonly AudioCue[]) =>
  Object.fromEntries(COMBAT.map(cue => [cue, heard.filter(item => item === cue).length]));

describe('online combat cues from sparse snapshots', () => {
  const states = fight(createState({ ids: ['P1', 'P2'], phase: 'countdown' }), 1600);
  const sampled = states.filter(state => state.tick % SNAPSHOT_INTERVAL === 0);
  const local = count(cues(states, false));

  it('exercises hits, kicks, a knockout and a respawn', () => {
    for (const cue of ['hit', 'kick', 'ko', 'respawn', 'match-start'] as const) expect(local[cue]).toBeGreaterThan(0);
  });

  it('loses cues when only the sampled events are used', () => {
    const fromEvents = count(cues(sampled, false));
    expect(fromEvents.hit! + fromEvents.kick!).toBeLessThan(local.hit! + local.kick!);
  });

  it('plays the same combat cues as the local game from state changes', () => {
    for (let offset = 0; offset < SNAPSHOT_INTERVAL; offset++) {
      const snapshots = states.filter(state => state.tick % SNAPSHOT_INTERVAL === offset);
      expect(count(cues(snapshots, true))).toEqual(local);
    }
  });

  it('plays each cue once while the same snapshot is drawn on many frames', () => {
    expect(count(cues(sampled.flatMap(state => [state, state, state]), true))).toEqual(local);
  });

  it('announces a first match that starts without a countdown', () => {
    const heard: AudioCue[] = [];
    new CueBridge(cue => heard.push(cue), true, true).observe(createState(['P1', 'P2'], 'fighting'));
    expect(heard).toEqual(['match-start']);
  });

  it('carries nothing over from a finished match to its rematch', () => {
    const finished = createState(['P1', 'P2'], 'fighting');
    finished.tick = 100;
    finished.phase = 'results';
    finished.fighters[1]!.koTimer = 60;
    const rematch = createState(['P1', 'P2'], 'countdown');
    rematch.tick = 130;
    expect(snapshotTransitions(finished, rematch)).toEqual([]);
  });

  it('stays silent for a death that no fighter caused', () => {
    const before = createState(['P1', 'P2'], 'fighting');
    const after = structuredClone(before);
    after.tick = 3;
    after.fighters[0]!.health = 0;
    after.fighters[0]!.koTimer = 180;
    expect(snapshotTransitions(before, after)).toEqual([]);
  });
});

describe('gamepad input online', () => {
  const idle: PlayerInput = {
    playerId: 'P3', moveX: 0, moveY: 0, jump: false, punch: false, kick: false, jumpkick: false, grab: false,
  };
  const pad = (axes: number[], ...down: number[]) => ({
    axes, buttons: Array.from({ length: 10 }, (_, index) => ({ pressed: down.includes(index) })),
  });

  it('drives the own slot with the same mapping as local play', () => {
    expect(withGamepads(idle, [null, pad([-1, 1], 0, 4)])).toEqual(gamepadPlayerInput('P3', pad([-1, 1], 0, 4)));
  });

  it('keeps the keyboard working beside an idle pad', () => {
    const keys: PlayerInput = { ...idle, moveX: 1, punch: true };
    expect(withGamepads(keys, [pad([0, 0])])).toEqual(keys);
    expect(withGamepads(keys, [])).toBe(keys);
  });
});
