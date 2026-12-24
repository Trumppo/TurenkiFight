import { describe, expect, it } from 'vitest';
import { PLACEHOLDER_CUE_ASSETS } from '../src/game/presentation/audio/audioAssets';
import { AudioDirector } from '../src/game/presentation/audio/audioDirector';
import { CueBridge, cueForGameEvent, type AudioCue } from '../src/game/presentation/audio/cueBridge';
import { CUE_LIMITS, SFX_BUS_LEVEL, VOICE_CAPS, type CuePriority } from '../src/game/presentation/audio/mixLevels';
import { resultCue } from '../src/game/presentation/audio/resultCue';
import { cueSeconds, VoiceLimiter } from '../src/game/presentation/audio/voiceLimiter';
import { BODY_THROW_TICKS } from '../src/game/simulation/bodyThrow';
import { GUARD_TICKS } from '../src/game/simulation/closeCombat';
import { createState, step } from '../src/game/simulation/step';
import type { Fighter, GameState, PlayerInput } from '../src/game/simulation/types';

const ALL_CUES = Object.keys(PLACEHOLDER_CUE_ASSETS) as AudioCue[];

/** P1 faces P2, who stands `gap` pixels ahead. */
function duel(gap = 20): GameState {
  const state = createState(['P1', 'P2'], 'fighting');
  Object.assign(state.fighters[0]!, { x: 300, y: 150, facing: 1, protection: 0 });
  Object.assign(state.fighters[1]!, { x: 300 + gap, y: 150, facing: -1, protection: 0 });
  return state;
}

const input = (playerId: string, extra: Partial<PlayerInput>): PlayerInput =>
  ({ playerId, moveX: 0, moveY: 0, jump: false, ...extra });

/** Runs the real simulation; `inputs` gives the buttons of each tick. */
function run(start: GameState, ticks: number, inputs: (tick: number) => PlayerInput[]): GameState[] {
  const states = [start];
  for (let tick = 0; tick < ticks; tick++) states.push(step(states[states.length - 1]!, inputs(tick)));
  return states;
}

function hear(states: readonly GameState[], interval = 1): AudioCue[] {
  const cues: AudioCue[] = [];
  const bridge = new CueBridge(cue => cues.push(cue), false, interval > 1);
  for (const state of states) if (state.tick % interval === 0) bridge.observe(state);
  return cues;
}

const times = (cues: readonly AudioCue[], cue: AudioCue): number => cues.filter(item => item === cue).length;

const once = (tick: number, inputs: PlayerInput[]) => (at: number): PlayerInput[] => at === tick ? inputs : [];

describe('hit weight', () => {
  it('gives each weight of hit its own sound', () => {
    const cue = (move: 'punch' | 'kick' | 'jumpkick' | 'swing' | 'throw') =>
      cueForGameEvent({ tick: 1, type: 'HitLanded', move });
    expect([cue('punch'), cue('kick'), cue('jumpkick'), cue('swing'), cue('throw')])
      .toEqual(['hit', 'kick', 'heavy-hit', 'racket-hit', 'heavy-hit']);
  });

  it('makes a heavier hit longer and lower', () => {
    const shape = (cue: AudioCue) => {
      const asset = PLACEHOLDER_CUE_ASSETS[cue];
      if (asset.kind !== 'synth') throw new Error(cue);
      return asset.shape;
    };
    expect(shape('hit').duration).toBeLessThan(shape('kick').duration);
    expect(shape('kick').duration).toBeLessThan(shape('heavy-hit').duration);
    expect(shape('hit').frequency).toBeGreaterThan(shape('kick').frequency);
    expect(shape('kick').frequency).toBeGreaterThan(shape('heavy-hit').frequency);
  });
});

describe('throws, knockdown and guard', () => {
  const grab = [input('P1', { punch: true, kick: true })];
  const guard = input('P2', { punch: true, jump: true });

  it.each([1, 3])('sounds a standing throw from grip to landing (every %i ticks)', interval => {
    const cues = hear(run(duel(), 90, once(0, grab)), interval);
    for (const cue of ['grab', 'body-throw', 'body-land'] as const) expect([cue, times(cues, cue)]).toEqual([cue, 1]);
    // The landing is the thud; no second fall or jump sound on top of it.
    for (const cue of ['knockdown', 'land', 'jump'] as const) expect([cue, times(cues, cue)]).toEqual([cue, 0]);
  });

  it.each([1, 3])('sounds picking up and throwing a downed body (every %i ticks)', interval => {
    const start = duel();
    start.fighters[1]!.downTicks = 72;
    const cues = hear(run(start, BODY_THROW_TICKS + 30, once(0, grab)), interval);
    for (const cue of ['grab', 'body-throw', 'body-land'] as const) expect([cue, times(cues, cue)]).toEqual([cue, 1]);
    expect(times(cues, 'jump')).toBe(0);
    expect(times(cues, 'land')).toBe(0);
  });

  it.each([1, 3])('sounds a knockdown when a fighter falls (every %i ticks)', interval => {
    const jumpkick = (tick: number) =>
      tick === 0 ? [input('P1', { jump: true })] : tick === 18 ? [input('P1', { jumpkick: true })] : [];
    const cues = hear(run(duel(30), 60, jumpkick), interval);
    expect(times(cues, 'heavy-hit')).toBe(1);
    expect(times(cues, 'knockdown')).toBe(1);
  });

  it('keeps the fall silent for a knockout, which has its own sound', () => {
    const before = duel();
    const after = structuredClone(before);
    after.tick = 1;
    after.fighters[1]!.koTimer = 180;
    expect(hear([before, after])).not.toContain('knockdown');
  });

  it.each([1, 3])('tells a raised guard from a blocked strike (every %i ticks)', interval => {
    const inputs = (tick: number) => tick === 0 ? [guard] : tick === 6 ? [input('P1', { punch: true })] : [];
    const states = run(duel(), GUARD_TICKS, inputs);
    expect(states.at(-1)!.fighters[1]!.health).toBe(100);
    const cues = hear(states, interval);
    expect(times(cues, 'guard')).toBe(1);
    expect(times(cues, 'block')).toBe(1);
    expect(times(cues, 'hit')).toBe(0);
  });

  it.each([1, 2])('sounds an early blocked punch once, also when it ends inside the guard (tick %i)', at => {
    const inputs = (tick: number) => tick === 0 ? [guard] : tick === at ? [input('P1', { punch: true })] : [];
    expect(times(hear(run(duel(), GUARD_TICKS, inputs)), 'block')).toBe(1);
  });

  it('sounds a block at the arena edge, where nothing can be pushed back', () => {
    const edge = duel();
    edge.fighters[0]!.x = 348;
    edge.fighters[1]!.x = 368;
    const states = run(edge, 30, tick => tick === 0 ? [guard] : tick === 6 ? [input('P1', { punch: true })] : []);
    expect(states.at(-1)!.fighters[1]!.x).toBe(edge.fighters[1]!.x);
    const cues: AudioCue[] = [];
    const bridge = new CueBridge(cue => cues.push(cue));
    for (const state of states) bridge.observe(state);
    expect(times(cues, 'block')).toBe(1);
  });

  it('sounds a guarded bottle, which lands in no attacker hit list', () => {
    const before = duel(100);
    Object.assign(before.fighters[1]!, { guardFrames: GUARD_TICKS - 2 });
    const after = structuredClone(before);
    after.tick = 1;
    after.fighters[1]!.x += 3;
    after.fighters[1]!.guardFrames = GUARD_TICKS - 3;
    expect(hear([before, after])).toEqual(['block']);
  });

  it('plays each of them once while the same state is drawn on many frames', () => {
    const states = run(duel(), 90, once(0, grab));
    const cues = hear(states.flatMap(state => [state, state, state]));
    expect(times(cues, 'body-throw')).toBe(1);
    expect(times(cues, 'body-land')).toBe(1);
  });

  it('carries nothing over to a rematch', () => {
    const finished = duel();
    Object.assign(finished, { tick: 100, phase: 'results' });
    const rematch = createState(['P1', 'P2'], 'countdown');
    rematch.tick = 130;
    Object.assign(rematch.fighters[0]!, { guardFrames: GUARD_TICKS, throwFrames: 10 } satisfies Partial<Fighter>);
    expect(hear([finished, rematch])).toEqual(['confirm']);
  });
});

describe('result sounds', () => {
  it('celebrates every finished match except a wave match that was not cleared', () => {
    expect(resultCue('score-brawl', 'time')).toBe('victory');
    expect(resultCue(undefined, undefined)).toBe('victory');
    expect(resultCue('last-man-standing', 'elimination')).toBe('victory');
    expect(resultCue('wave', 'waves-cleared')).toBe('victory');
    expect(resultCue('wave', 'time')).toBe('defeat');
  });

  it('starts the result phrase after the end horn instead of on top of it', async () => {
    const { director, starts } = await recording();
    director.playCue('match-end');
    director.playCue('victory');
    const [horn, first] = starts;
    expect(first! - horn!).toBeCloseTo(cueSeconds('match-end'), 6);
    director.dispose();
  });
});

describe('mix', () => {
  it('gives every cue a priority and a limit', () => {
    expect(Object.keys(CUE_LIMITS).sort()).toEqual([...ALL_CUES].sort());
    for (const cue of ALL_CUES) expect(cueSeconds(cue)).toBeGreaterThan(0);
  });

  it('stays below full scale at maximum volume with every voice in use', () => {
    const loudest = Math.max(...ALL_CUES.map(cue => {
      const asset = PLACEHOLDER_CUE_ASSETS[cue];
      return asset.kind === 'synth' ? (asset.shape.peak ?? 0.15) + (asset.shape.noise ?? 0) : 0;
    }));
    expect(VOICE_CAPS.high * loudest * SFX_BUS_LEVEL).toBeLessThan(1);
    expect(VOICE_CAPS.low).toBeLessThan(VOICE_CAPS.normal);
    expect(VOICE_CAPS.normal).toBeLessThan(VOICE_CAPS.high);
  });

  it('plays one sound for the same cue raised many times in one tick', () => {
    const limiter = new VoiceLimiter();
    const admitted = Array.from({ length: 8 }, () => limiter.admit('jump', 1)).filter(Boolean);
    expect(admitted).toHaveLength(1);
  });

  it('limits how many of one cue overlap and frees the place when it has ended', () => {
    const limiter = new VoiceLimiter();
    const { voices, gap } = CUE_LIMITS.ko;
    const long = cueSeconds('ko');
    expect(gap * voices).toBeLessThan(long);
    for (let index = 0; index < voices; index++) expect(limiter.admit('ko', index * gap)).toBe(true);
    expect(limiter.admit('ko', voices * gap)).toBe(false);
    expect(limiter.admit('ko', long + 0.001)).toBe(true);
  });

  it('drops movement sounds first and keeps room for the important ones', () => {
    const limiter = new VoiceLimiter();
    const byPriority = (priority: CuePriority) => ALL_CUES.filter(cue => CUE_LIMITS[cue].priority === priority);
    const fill = (cues: AudioCue[]) => cues.filter(cue => limiter.admit(cue, 0)).length;
    expect(fill(byPriority('normal'))).toBe(Math.min(byPriority('normal').length, VOICE_CAPS.normal));
    expect(fill(byPriority('low'))).toBe(0);
    expect(limiter.admit('ko', 0)).toBe(true);
    expect(byPriority('high')).toEqual(expect.arrayContaining(['ko', 'victory', 'defeat', 'match-start']));
  });

  it('is applied by the director, without touching mute or volume', async () => {
    const { director, starts } = await recording();
    for (let fighter = 0; fighter < 8; fighter++) director.playCue('knockdown');
    expect(starts).toHaveLength(1);
    expect(director.settings).toEqual({ muted: false, volume: 0.55 });
    director.dispose();
  });
});

/** A director on a silent fake context; `starts` holds the start time of every effect oscillator. */
async function recording(): Promise<{ director: AudioDirector; starts: number[] }> {
  const starts: number[] = [];
  const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {},
    exponentialRampToValueAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() {} });
  const node = () => ({ connect() {}, disconnect() {}, start() {}, stop() {}, onended: null });
  const context = {
    currentTime: 0, sampleRate: 8000, state: 'running', destination: node(),
    createGain: () => ({ ...node(), gain: param() }),
    createOscillator: () => ({ ...node(), frequency: param(), start: (when: number) => { starts.push(when); } }),
    createBuffer: (_: number, length: number) => ({ getChannelData: () => new Float32Array(length) }),
    createBufferSource: () => ({ ...node(), playbackRate: param() }),
    resume: async () => {}, close: async () => {},
  };
  const director = new AudioDirector({
    contextFactory: () => context as unknown as AudioContext, storage: null, gestureTarget: null,
    setIntervalFn: () => 1 as unknown as ReturnType<typeof setInterval>, clearIntervalFn: () => undefined,
  });
  await director.unlock();
  // The music loop's first note is scheduled at unlock.
  starts.length = 0;
  return { director, starts };
}
