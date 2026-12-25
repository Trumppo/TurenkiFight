import { describe, expect, it } from 'vitest';
import { CueBridge } from '../src/game/presentation/audio/cueBridge';
import {
  DEFAULT_MASTER_VOLUME, LIMITER_CEILING, MUSIC_BUS_LEVEL, MUSIC_SCENE_LEVELS,
} from '../src/game/presentation/audio/mixLevels';
import { createState } from '../src/game/simulation/step';
import { unlockedDirector as unlocked } from './fakeAudio';

describe('headroom', () => {
  it('starts below full volume and keeps the limiter under full scale', () => {
    expect(DEFAULT_MASTER_VOLUME).toBeLessThanOrEqual(0.6);
    expect(LIMITER_CEILING).toBeLessThan(1);
  });
});

describe('music scenes', () => {
  it('selects lobby, fight and results levels with a fade on each real change only', async () => {
    const { context, director } = await unlocked();
    const [master, music, sfx] = context.gains;
    expect(music!.gain.value).toBeCloseTo(MUSIC_BUS_LEVEL * MUSIC_SCENE_LEVELS.lobby);
    expect(MUSIC_SCENE_LEVELS.lobby).toBeGreaterThan(MUSIC_SCENE_LEVELS.fight);
    expect(MUSIC_SCENE_LEVELS.fight).toBeGreaterThan(MUSIC_SCENE_LEVELS.results);

    for (const scene of ['fight', 'results', 'lobby', 'fight'] as const) {
      context.currentTime += 1;
      director.setMusicScene(scene);
      const last = music!.gain.events.at(-1)!;
      expect(last.kind).toBe('target');
      expect(last.value).toBeCloseTo(MUSIC_BUS_LEVEL * MUSIC_SCENE_LEVELS[scene]);
      expect(last.constant).toBeGreaterThanOrEqual(0.2);
    }

    const before = [master, music, sfx].map(bus => bus!.gain.events.length);
    for (let frame = 0; frame < 600; frame++) director.setMusicScene('fight');
    expect([master, music, sfx].map(bus => bus!.gain.events.length)).toEqual(before);
    // Scene frames do not restart the loop.
    expect(context.music().filter(source => source.stops.length === 0)).toHaveLength(1);
    director.dispose();
  });

  it('keeps the two-state ducking call of the online scene working', async () => {
    const { director } = await unlocked();
    director.setMusicDucked(true);
    expect(director.musicScene).toBe('results');
    director.setMusicDucked(false);
    expect(director.musicScene).toBe('fight');
    director.dispose();
  });

  it('keeps the chosen scene level through mute and volume changes', async () => {
    const { context, director } = await unlocked();
    director.setMusicScene('results');
    director.setMuted(true);
    director.setMuted(false);
    director.setVolume(1);
    expect(context.gains[1]!.gain.value).toBeCloseTo(MUSIC_BUS_LEVEL * MUSIC_SCENE_LEVELS.results);
    director.dispose();
  });

});

describe('repeated matches', () => {
  it('cancels a queued victory phrase when the results are left', async () => {
    const { context, director } = await unlocked();
    director.setMusicScene('results');
    director.playCue('match-end');
    director.playCue('victory');
    director.playCue('confirm');
    const [, victory, confirm] = context.effects();
    director.setMusicScene('lobby');
    expect(victory!.stops).toHaveLength(1);
    expect(confirm!.stops).toHaveLength(0);
    director.dispose();
  });

  it('does not accumulate gain nodes, voices or bus automation over many matches', async () => {
    const { context, director } = await unlocked();
    const bridge = new CueBridge(cue => director.playCue(cue));
    const busEvents: number[] = [];
    const loose: number[] = [];
    for (let match = 0; match < 5; match++) {
      for (const phase of ['lobby', 'countdown', 'fighting', 'results'] as const) {
        context.currentTime += 1;
        const state = createState(['P1', 'P2'], phase);
        state.events = phase === 'results' ? [{ tick: 100, type: 'MatchEnded' }] : [];
        bridge.observe(state);
        director.setMusicScene(phase === 'results' ? 'results' : phase === 'lobby' ? 'lobby' : 'fight');
      }
      director.playCue('victory');
      bridge.reset();
      director.setMusicScene('lobby');
      context.finishAll();
      for (const song of context.music()) if (song.stops.length) song.onended?.(new Event('ended'));
      expect(director.activeVoiceCount).toBe(0);
      loose.push(context.gains.filter(node => !node.disconnected).length);
      busEvents.push(context.gains[1]!.gain.events.length);
    }
    // Each match adds the same fade events and nothing per frame or per voice.
    const growth = busEvents.slice(1).map((count, index) => count - busEvents[index]!);
    expect(new Set(growth).size).toBe(1);
    expect(growth[0]).toBeLessThanOrEqual(3);
    // Three buses, the limiter's drive and the one playing song.
    expect(new Set(loose)).toEqual(new Set([5]));
    director.dispose();
  });
});
