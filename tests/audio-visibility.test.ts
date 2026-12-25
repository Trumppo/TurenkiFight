import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PAGE_FADE_MS } from '../src/game/presentation/audio/audioDirector';
import { testDirector, unlockedDirector } from './fakeAudio';

/** The part of `document` the director reads. */
class Page {
  visibilityState: DocumentVisibilityState = 'visible';
  listeners = new Set<() => void>();
  addEventListener(_type: string, listener: EventListenerOrEventListenerObject): void {
    this.listeners.add(listener as () => void);
  }
  removeEventListener(_type: string, listener: EventListenerOrEventListenerObject): void {
    this.listeners.delete(listener as () => void);
  }
  turn(state: DocumentVisibilityState): void {
    this.visibilityState = state;
    for (const listener of this.listeners) listener();
  }
}

const settle = async (): Promise<void> => { await vi.advanceTimersByTimeAsync(PAGE_FADE_MS); };

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

async function playing(options: Parameters<typeof unlockedDirector>[0] = {}) {
  const page = new Page();
  const built = await unlockedDirector({ visibilityTarget: page, ...options });
  return { page, ...built };
}

describe('a hidden page', () => {
  it('fades out, drops the playing and queued effects and then suspends the clock', async () => {
    const { page, context, director } = await playing();
    director.playCue('match-end');
    director.playCue('victory');
    director.playCue('hit');
    const voices = context.effects();
    page.turn('hidden');
    expect(context.gains[0]!.gain.events.at(-1)).toMatchObject({ kind: 'target', value: 0 });
    expect(voices.every(voice => voice.stops.length === 1 && voice.disconnected)).toBe(true);
    expect(director.activeVoiceCount).toBe(0);
    expect(context.state).toBe('running');
    await settle();
    expect(context.state).toBe('suspended');
    // The loop is kept, so it continues from the same place.
    expect(context.music()[0]!.stops).toHaveLength(0);
    director.dispose();
  });

  it('queues nothing while hidden and resumes without a burst', async () => {
    const { page, context, director } = await playing();
    page.turn('hidden');
    await settle();
    const before = context.sources.length;
    for (const cue of ['hit', 'kick', 'ko', 'match-start', 'victory'] as const) director.playCue(cue);
    // Some browsers keep reporting `running` for a moment; the page state decides.
    context.state = 'running';
    director.playCue('heavy-hit');
    expect(context.sources).toHaveLength(before);
    context.state = 'suspended';
    page.turn('visible');
    await settle();
    expect(context.state).toBe('running');
    expect(context.sources).toHaveLength(before);
    expect(context.gains[0]!.gain.value).toBe(0.55);
    director.playCue('ko');
    expect(context.sources).toHaveLength(before + 1);
    director.dispose();
  });

  it('keeps mute over hiding and returning, also when the volume changes meanwhile', async () => {
    const { page, context, director } = await playing();
    director.setMuted(true);
    page.turn('hidden');
    await settle();
    director.setVolume(0.8);
    expect(context.gains[0]!.gain.value).toBe(0);
    page.turn('visible');
    await settle();
    expect(director.settings).toEqual({ muted: true, volume: 0.8 });
    expect(context.gains[0]!.gain.value).toBe(0);
    director.setMuted(false);
    expect(context.gains[0]!.gain.value).toBe(0.8);
    page.turn('hidden');
    director.setVolume(1);
    expect(context.gains[0]!.gain.value).toBe(0);
    director.dispose();
  });

  it('stays audible when the page returns before the fade has ended', async () => {
    const { page, context, director } = await playing();
    page.turn('hidden');
    page.turn('visible');
    await settle();
    expect(context.state).toBe('running');
    expect(context.gains[0]!.gain.value).toBe(0.55);
    director.dispose();
  });

  it('changes to the new match song only when the page is seen again', async () => {
    const { page, context, director } = await playing({ random: () => 0 });
    page.turn('hidden');
    await settle();
    director.setMusicScene('fight');
    expect(context.music()).toHaveLength(1);
    page.turn('visible');
    await settle();
    expect(context.music()).toHaveLength(2);
    expect(context.music()[0]!.stops).toHaveLength(1);
    director.dispose();
  });

  it('does not start audio while hidden, and starts it on the first gesture after', async () => {
    const page = new Page();
    page.visibilityState = 'hidden';
    const { context, director } = testDirector({ visibilityTarget: page });
    await director.unlock();
    expect(context.resumeCalls).toBe(0);
    expect(context.sources).toHaveLength(0);
    page.turn('visible');
    await director.unlock();
    expect(context.music()).toHaveLength(1);
    director.dispose();
    expect(page.listeners.size).toBe(0);
  });

  it('suspends again when the page is hidden while audio is still starting', async () => {
    const page = new Page();
    const { context, director } = testDirector({ visibilityTarget: page });
    const unlocking = director.unlock();
    page.turn('hidden');
    await unlocking;
    await settle();
    expect(context.state).toBe('suspended');
    expect(context.sources).toHaveLength(0);
    director.dispose();
  });
});
