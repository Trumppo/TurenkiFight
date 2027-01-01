/**
 * ARENA-WEATHER: cosmetic rain or snow over outdoor arenas. These tests pin the
 * presentation rules: the setting, which arenas may show weather, where the
 * particles are, that reduced motion and FX OFF keep them still, and that the
 * simulation does not change with weather on screen.
 */
import { describe, expect, it, vi } from 'vitest';
import { ARENA_MANIFESTS, validateArenaManifest } from '../src/game/presentation/arenaVisuals';
import {
  RAIN_STREAK, WEATHER_MAX_STEP_MS, WEATHER_PARTICLES, WEATHER_STORAGE_KEY, advanceWeatherClock, effectiveWeather,
  loadWeather, parseWeather, saveWeather,
  weatherMotion, weatherParticles, type WeatherKind,
} from '../src/game/presentation/weather';
import { createState, step } from '../src/game/simulation/step';

const memory = (initial: string | null = null) => {
  let value: string | null = initial;
  const store = {
    getItem: (key: string) => (key === WEATHER_STORAGE_KEY ? value : null),
    setItem: (key: string, next: string) => { if (key === WEATHER_STORAGE_KEY) value = next; },
  };
  return { store, read: () => value };
};

const broken = {
  getItem: () => { throw new Error('storage disabled'); },
  setItem: () => { throw new Error('storage disabled'); },
};

/** Logical scene size, the space the particles are drawn in. */
const W = 384;
const H = 216;

describe('arena weather setting', () => {
  it('is off by default and treats anything unknown as off', () => {
    expect(loadWeather(memory().store)).toBe('off');
    expect(loadWeather(memory('thunder').store)).toBe('off');
    expect(loadWeather(broken)).toBe('off');
    expect(parseWeather(undefined)).toBe('off');
  });

  it('remembers the choice in the browser storage', () => {
    const { store, read } = memory();
    saveWeather('snow', store);
    expect(read()).toBe('snow');
    expect(loadWeather(store)).toBe('snow');
    saveWeather('rain', store);
    expect(loadWeather(store)).toBe('rain');
    expect(() => saveWeather('rain', broken)).not.toThrow();
  });

  it('never shows weather over an indoor arena, whatever the choice', () => {
    expect(effectiveWeather('rain', false)).toBe('off');
    expect(effectiveWeather('snow', false)).toBe('off');
    expect(effectiveWeather('rain', true)).toBe('rain');
    expect(effectiveWeather('snow', true)).toBe('snow');
    expect(effectiveWeather('off', true)).toBe('off');
  });
});

describe('outdoor flag of the arena manifests', () => {
  it('marks the station, Mesku, the workers hall, the schoolyard and the sugar factory outdoor and K-kauppa indoor', () => {
    const outdoor = Object.fromEntries(Object.entries(ARENA_MANIFESTS).map(([id, manifest]) => [id, manifest.outdoor]));
    expect(outdoor).toEqual({ station: true, mesku: true, kkauppa: false, tyovaentalo: true, koulu: true, sokeritehdas: true });
  });

  it('requires a boolean outdoor flag on every arena', () => {
    const { outdoor: _omitted, ...missing } = structuredClone(ARENA_MANIFESTS.station);
    expect(() => validateArenaManifest(missing)).toThrow(/outdoor must be true or false/);
    expect(() => validateArenaManifest({ ...structuredClone(ARENA_MANIFESTS.station), outdoor: 'yes' }))
      .toThrow(/outdoor must be true or false/);
    expect(() => validateArenaManifest(structuredClone(ARENA_MANIFESTS.station))).not.toThrow();
  });
});

describe('weather particles', () => {
  it('draws nothing when the weather is off', () => {
    expect(weatherParticles('off', 10, 'full', false)).toEqual([]);
  });

  it('keeps a fixed count per effects level', () => {
    for (const kind of ['rain', 'snow'] as const) {
      expect(weatherParticles(kind, 5, 'full', false)).toHaveLength(WEATHER_PARTICLES.full);
      expect(weatherParticles(kind, 5, 'light', false)).toHaveLength(WEATHER_PARTICLES.light);
      expect(weatherParticles(kind, 900, 'off', false)).toHaveLength(WEATHER_PARTICLES.light);
    }
    expect(WEATHER_PARTICLES.full).toBeLessThanOrEqual(64);
  });

  it('keeps every particle on the logical screen over a long run', () => {
    for (const kind of ['rain', 'snow'] as const) {
      for (let frame = 0; frame < 4000; frame += 37) {
        for (const p of weatherParticles(kind, frame, 'full', false)) {
          expect(p.x).toBeGreaterThanOrEqual(0);
          expect(p.x).toBeLessThan(W);
          expect(p.y).toBeGreaterThanOrEqual(0);
          expect(p.y).toBeLessThan(H);
          expect(p.alpha).toBeGreaterThan(0);
          expect(p.alpha).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it('moves with full motion and is the same every time for the same frame', () => {
    for (const kind of ['rain', 'snow'] as const) {
      const first = weatherParticles(kind, 10, 'full', false);
      expect(weatherParticles(kind, 10, 'full', false)).toEqual(first);
      const moved = weatherParticles(kind, 11, 'full', false);
      const changed = first.filter((p, i) => p.y !== moved[i]!.y || p.x !== moved[i]!.x);
      expect(changed.length, kind).toBeGreaterThan(WEATHER_PARTICLES.full / 2);
    }
  });

  it('stays still with reduced motion and with FX OFF', () => {
    expect(weatherMotion('full', true)).toBe('still');
    expect(weatherMotion('light', true)).toBe('still');
    expect(weatherMotion('off', false)).toBe('still');
    expect(weatherMotion('full', false)).toBe('moving');
    expect(weatherMotion('light', false)).toBe('moving');
    for (const kind of ['rain', 'snow'] as const) {
      expect(weatherParticles(kind, 0, 'full', true)).toEqual(weatherParticles(kind, 500, 'full', true));
      expect(weatherParticles(kind, 0, 'off', false)).toEqual(weatherParticles(kind, 900, 'off', false));
    }
  });

  it('draws rain streaks wide, long and opaque enough to read at 640x360', () => {
    expect(RAIN_STREAK.width).toBeGreaterThanOrEqual(2);
    expect(RAIN_STREAK.minLength).toBeGreaterThanOrEqual(7);
    expect(RAIN_STREAK.minAlpha).toBeGreaterThanOrEqual(0.5);
    // Capped, so the streaks never wash out the backdrop or the fighter markers.
    expect(RAIN_STREAK.maxAlpha).toBeLessThanOrEqual(0.75);
    for (const drop of weatherParticles('rain', 33, 'full', false)) {
      expect(drop.size).toBeGreaterThanOrEqual(RAIN_STREAK.minLength);
      expect(drop.size).toBeLessThanOrEqual(RAIN_STREAK.maxLength);
      expect(drop.alpha).toBeGreaterThanOrEqual(RAIN_STREAK.minAlpha);
      expect(drop.alpha).toBeLessThanOrEqual(RAIN_STREAK.maxAlpha);
    }
  });

  it('uses no random numbers, so a screen can be repeated exactly', () => {
    const spy = vi.spyOn(Math, 'random');
    try {
      for (const kind of ['rain', 'snow'] as WeatherKind[]) weatherParticles(kind, 77, 'full', false);
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });
});

describe('weather clock', () => {
  it('runs at the simulation rate in real time: one second is 60 ticks', () => {
    // Five frames of 200 ms, each under the cap, make one second.
    let clock = 0;
    for (let i = 0; i < 5; i += 1) clock = advanceWeatherClock(clock, 200, false);
    expect(clock).toBeCloseTo(60, 9);
  });

  it('gives the same result for many short frames as for fewer long ones', () => {
    // 125 frames of 8 ms and 25 frames of 40 ms are both one second.
    let short = 0;
    for (let i = 0; i < 125; i += 1) short = advanceWeatherClock(short, 8, false);
    let long = 0;
    for (let i = 0; i < 25; i += 1) long = advanceWeatherClock(long, 40, false);
    expect(short).toBeCloseTo(60, 9);
    expect(long).toBeCloseTo(short, 9);
  });

  it('adds nothing while the match is paused, however long the pause', () => {
    expect(advanceWeatherClock(42, 5000, true)).toBe(42);
    let clock = 10;
    for (let i = 0; i < 50; i += 1) clock = advanceWeatherClock(clock, 16.7, true);
    expect(clock).toBe(10);
  });

  it('caps one long gap, so a stalled or hidden tab does not make the rain jump', () => {
    expect(advanceWeatherClock(0, 10_000, false)).toBeCloseTo(WEATHER_MAX_STEP_MS * 60 / 1000, 9);
  });

  it('ignores a zero, negative or missing step', () => {
    expect(advanceWeatherClock(7, 0, false)).toBe(7);
    expect(advanceWeatherClock(7, -16, false)).toBe(7);
    expect(advanceWeatherClock(7, Number.NaN, false)).toBe(7);
  });
});

describe('weather and the simulation', () => {
  it('leaves the match unchanged whether or not weather is drawn between its ticks', () => {
    const run = (withWeather: boolean): string[] => {
      let state = createState({
        ids: ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8'], phase: 'fighting', hazards: true, arena: 'koulu',
      });
      const trace: string[] = [];
      for (let tick = 0; tick < 600; tick += 1) {
        if (withWeather) {
          for (const kind of ['rain', 'snow'] as const) weatherParticles(kind, tick, 'full', false);
        }
        state = step(state, []);
        if (tick % 60 === 0) {
          trace.push(JSON.stringify([state.tick, state.fighters.map(f => [f.x, f.y, f.health])]));
        }
      }
      return trace;
    };
    const plain = run(false);
    expect(plain.length).toBeGreaterThan(5);
    expect(run(true)).toEqual(plain);
  });
});
