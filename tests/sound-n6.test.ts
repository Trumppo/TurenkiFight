import { describe, expect, it } from 'vitest';
import { AudioDirector } from '../src/game/presentation/audio/audioDirector';
import { CueBridge, cueForGameEvent, type AudioCue } from '../src/game/presentation/audio/cueBridge';
import { CUE_LIMITS, VOICE_CAPS, type CuePriority } from '../src/game/presentation/audio/mixLevels';
import { CUE_SOUNDS } from '../src/game/presentation/audio/soundBank';
import { EVENT_ARRIVAL_TICKS, EVENT_DEPARTURE_TICKS, EVENT_SKINS } from '../src/game/presentation/arenaTelegraph';
import { resultCue } from '../src/game/presentation/audio/resultCue';
import { cueSeconds, VoiceLimiter } from '../src/game/presentation/audio/voiceLimiter';
import { BODY_THROW_TICKS } from '../src/game/simulation/bodyThrow';
import { GUARD_TICKS } from '../src/game/simulation/closeCombat';
import { ARENA_RULES } from '../src/game/simulation/arenas';
import { createState, step, TICK_RATE } from '../src/game/simulation/step';
import type { Fighter, GameState, PlayerInput } from '../src/game/simulation/types';
import { unlockedDirector, type Source } from './fakeAudio';
import { soundTelegraph } from './fakeTelegraphScene';

const ALL_CUES = Object.keys(CUE_SOUNDS) as AudioCue[];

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
    // The lowest pitch the body of the blow falls to.
    const floor = (cue: AudioCue): number =>
      Math.min(...CUE_SOUNDS[cue].layers.filter(layer => layer.source === 'sine').map(layer => layer.endFrequency!));
    expect(cueSeconds('hit')).toBeLessThan(cueSeconds('kick'));
    expect(cueSeconds('kick')).toBeLessThan(cueSeconds('heavy-hit'));
    expect(floor('hit')).toBeGreaterThan(floor('kick'));
    expect(floor('kick')).toBeGreaterThan(floor('heavy-hit'));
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
    // Only the announcer's call for the new countdown and the lobby-style confirmation.
    expect(hear([finished, rematch])).toEqual(['call-start', 'confirm']);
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
    const [horn, first] = starts();
    expect(first! - horn!).toBeCloseTo(cueSeconds('match-end'), 6);
    director.dispose();
  });
});

describe('mix', () => {
  it('gives every cue a priority and a limit', () => {
    expect(Object.keys(CUE_LIMITS).sort()).toEqual([...ALL_CUES].sort());
    for (const cue of ALL_CUES) expect(cueSeconds(cue)).toBeGreaterThan(0);
  });

  it('caps the voices by priority', () => {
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
    expect(starts()).toHaveLength(1);
    expect(director.settings).toEqual({ muted: false, volume: 0.55 });
    director.dispose();
  });
});

describe('arena event sounds', () => {
  const moving = ['station', 'tyovaentalo', 'mesku', 'koulu', 'sokeritehdas'] as const;

  it('cuts each leaving sound from the end of its own pass', () => {
    for (const arena of moving) {
      const { activeCue, leaveCue } = EVENT_SKINS[arena];
      const pass = CUE_SOUNDS[activeCue!];
      const leave = CUE_SOUNDS[leaveCue!];
      expect(leave.level, arena).toBeLessThan(pass.level);
      // The same synthesis: only the moment, and the length of the road noise, differ.
      const voice = ({ start, duration, attack, release, ...rest }: (typeof pass.layers)[number]) => JSON.stringify(rest);
      const voices = new Set(pass.layers.map(voice));
      for (const layer of leave.layers) expect(voices.has(voice(layer)), `${arena} ${voice(layer)}`).toBe(true);
    }
  });

  it('fits the sounds of an event one after another between the ticks of its picture', () => {
    for (const arena of moving) {
      const { warningCue, activeCue, leaveCue } = EVENT_SKINS[arena];
      const { warningTicks, activeTicks } = ARENA_RULES[arena].hazard!;
      expect(cueSeconds(warningCue), arena).toBeLessThanOrEqual((warningTicks - EVENT_ARRIVAL_TICKS) / TICK_RATE);
      // From the art starting in to it starting out.
      expect(cueSeconds(activeCue!), arena)
        .toBeLessThanOrEqual((EVENT_ARRIVAL_TICKS + activeTicks - EVENT_DEPARTURE_TICKS) / TICK_RATE);
      expect(cueSeconds(leaveCue!), arena).toBeLessThanOrEqual(EVENT_DEPARTURE_TICKS / TICK_RATE);
    }
  });

  /** Plays `cycles` events of an arena through a director, on an audio clock that follows the ticks. */
  async function events(arena: typeof moving[number], cycles: number, before?: 'muted' | 'hidden') {
    const page = Object.assign(new EventTarget(), { visibilityState: 'visible' as DocumentVisibilityState });
    const { context, director } = await unlockedDirector({ visibilityTarget: page });
    if (before === 'muted') director.setMuted(true);
    if (before === 'hidden') { page.visibilityState = 'hidden'; page.dispatchEvent(new Event('visibilitychange')); }
    const telegraph = soundTelegraph(cue => director.playCue(cue));
    const ringing: Source[] = [];
    let most = 0;
    for (let tick = 0; tick < cycles * ARENA_RULES[arena].hazard!.periodTicks; tick++) {
      context.currentTime = tick / TICK_RATE;
      // A source ends when its buffer has run out.
      for (const source of ringing.splice(0)) {
        if (source.startAt! + source.buffer!.duration > context.currentTime) ringing.push(source);
        else source.onended?.(new Event('ended'));
      }
      const played = context.effects().length;
      telegraph.update(tick, true, arena === 'station' ? undefined : arena);
      ringing.push(...context.effects().slice(played));
      most = Math.max(most, ringing.length);
    }
    return { context, director, page, telegraph, ringing, most };
  }

  it.each(moving)('%s: plays one event sound at a time and keeps no node afterwards', async arena => {
    const { context, director, ringing, most } = await events(arena, 4);
    expect(context.effects()).toHaveLength(12);
    expect(context.effects().every(source => !source.loop)).toBe(true);
    expect(most).toBe(1);
    expect(ringing).toEqual([]);
    expect(director.activeVoiceCount).toBe(0);
    expect(context.effects().every(source => source.disconnected)).toBe(true);
    director.dispose();
  });

  it.each(['muted', 'hidden'] as const)('is silent while %s, with nothing queued for later', async state => {
    const { context, director, page, telegraph } = await events('station', 1, state);
    expect(context.effects()).toHaveLength(0);
    if (state === 'muted') director.setMuted(false);
    else { page.visibilityState = 'visible'; page.dispatchEvent(new Event('visibilitychange')); await Promise.resolve(); }
    telegraph.update(ARENA_RULES.station.hazard!.periodTicks - 1, true);
    expect(context.effects()).toHaveLength(0);
    director.dispose();
  });
});

/** A director on a silent fake context; `starts()` lists the start times of the effects. */
async function recording(): Promise<{ director: AudioDirector; starts: () => number[] }> {
  const { context, director } = await unlockedDirector();
  return { director, starts: () => context.effects().map(source => source.startAt!) };
}
