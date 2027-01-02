/**
 * ARENA-WEATHER: cosmetic rain or snow over the outdoor arenas. Presentation
 * only. It reads no simulation state, plays no sound, changes no rule and is
 * not shared between players: each screen runs its own frame count.
 *
 * The particles sit above the arena backdrop and below the fighters, the hazard
 * band and the fighter markers, so none of them is hidden by the weather. With
 * reduced motion, or with FX OFF, the same particles are drawn still.
 *
 * Particles are spread by a fixed integer hash instead of Math.random, so a
 * screen can be repeated exactly and the tests can check it.
 */
import type Phaser from 'phaser';
import { effectsLevel, type EffectsLevel } from './effectsSettings';
import { VIEWPORT } from './viewport';

export const WEATHER_KINDS = ['off', 'rain', 'snow'] as const;
export type WeatherKind = (typeof WEATHER_KINDS)[number];
export type WeatherMotion = 'moving' | 'still';

export const WEATHER_STORAGE_KEY = 'turenkifight.weather';
/** Above the station's sky (-99) and the arena backdrops (-100); the fighters are at their y, 120 and up. */
export const WEATHER_DEPTH = -90;
/** Particles per screen, by effects level. The count never changes from frame to frame. */
export const WEATHER_PARTICLES = { full: 48, light: 24 } as const;

const RAIN_COLOUR = 0xbfd8ea;
const SNOW_COLOUR = 0xf4f8ff;

/**
 * Rain streaks, in logical scene pixels (the render is about 1.7 times larger at
 * 640x360). Thin and faint streaks were lost at that size, so they are wider,
 * longer and more opaque. They stay below the fighters and the hazard band, and
 * alpha is capped so they do not wash out the backdrop or the fighter markers.
 */
export const RAIN_STREAK = {
  width: 2,
  minLength: 7,
  maxLength: 11,
  minAlpha: 0.5,
  maxAlpha: 0.75,
} as const;

type Store = Pick<Storage, 'getItem' | 'setItem'>;

const browserStorage = (): Store | undefined => {
  try { return window.localStorage; } catch { return undefined; }
};

/** Anything that is not a known kind, including a missing value, means off. */
export function parseWeather(raw: unknown): WeatherKind {
  return WEATHER_KINDS.find(kind => kind === raw) ?? 'off';
}

/** The player's choice, kept in this browser. Off until they pick rain or snow. */
export function loadWeather(storage: Store | undefined = browserStorage()): WeatherKind {
  try {
    return parseWeather(storage?.getItem(WEATHER_STORAGE_KEY));
  } catch {
    return 'off';
  }
}

export function saveWeather(kind: WeatherKind, storage: Store | undefined = browserStorage()): void {
  try { storage?.setItem(WEATHER_STORAGE_KEY, kind); } catch { /* Storage is optional. */ }
}

/** Weather is shown only where the arena is outdoors. */
export const effectiveWeather = (kind: WeatherKind, outdoor: boolean): WeatherKind => (outdoor ? kind : 'off');

export const weatherMotion = (level: EffectsLevel, reducedMotion: boolean): WeatherMotion =>
  reducedMotion || level === 'off' ? 'still' : 'moving';

export interface WeatherParticle {
  /** Logical scene pixels, 0 <= x < width and 0 <= y < height. */
  readonly x: number;
  readonly y: number;
  /** Rain: streak length. Snow: radius. */
  readonly size: number;
  readonly alpha: number;
}

/** A small integer hash into [0, 1): the same index and salt always give the same value. */
function unit(index: number, salt: number): number {
  let h = Math.imul(index + 1, 0x9e3779b1) ^ Math.imul(salt + 7, 0x85ebca77);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

const wrap = (value: number, size: number): number => ((value % size) + size) % size;

function rainDrop(index: number, frame: number, width: number, height: number): WeatherParticle {
  const speed = 2.5 + unit(index, 3) * 1.5;
  return {
    x: wrap(unit(index, 1) * width + frame * 0.4, width),
    y: wrap(unit(index, 2) * height + frame * speed, height),
    size: RAIN_STREAK.minLength + unit(index, 4) * (RAIN_STREAK.maxLength - RAIN_STREAK.minLength),
    alpha: RAIN_STREAK.minAlpha + unit(index, 5) * (RAIN_STREAK.maxAlpha - RAIN_STREAK.minAlpha),
  };
}

function snowFlake(index: number, frame: number, width: number, height: number): WeatherParticle {
  const sway = Math.sin(frame * 0.04 + unit(index, 6) * Math.PI * 2) * 3;
  const speed = 0.3 + unit(index, 3) * 0.4;
  return {
    x: wrap(unit(index, 1) * width + sway, width),
    y: wrap(unit(index, 2) * height + frame * speed, height),
    size: unit(index, 4) < 0.25 ? 1.5 : 1,
    alpha: 0.6 + unit(index, 5) * 0.35,
  };
}

/**
 * The particles of one frame. Still (reduced motion or FX OFF) means frame 0 at
 * every call. Pure: no clock, no random numbers, no state.
 */
export function weatherParticles(
  kind: WeatherKind,
  frame: number,
  level: EffectsLevel,
  reducedMotion: boolean,
  width: number = VIEWPORT.logicalWidth,
  height: number = VIEWPORT.logicalHeight,
): WeatherParticle[] {
  if (kind === 'off') return [];
  const count = level === 'full' ? WEATHER_PARTICLES.full : WEATHER_PARTICLES.light;
  const t = weatherMotion(level, reducedMotion) === 'still' ? 0 : frame;
  return Array.from({ length: count }, (_, index) => (kind === 'rain'
    ? rainDrop(index, t, width, height)
    : snowFlake(index, t, width, height)));
}

export interface WeatherDiagnostics {
  readonly kind: WeatherKind;
  readonly motion: WeatherMotion;
  readonly particles: number;
  readonly frame: number;
  /** Changes with the picture, not with time: equal values mean the same particles. */
  readonly signature: number;
}

/** The weather clock runs at the 60 ticks per second of the simulation, in real time. */
export const WEATHER_TICKS_PER_MS = 60 / 1000;
/** A longer gap (a hidden tab, a stalled frame) counts as this much, so the rain does not jump. */
export const WEATHER_MAX_STEP_MS = 250;

/**
 * Advances the weather clock by one rendered frame's time. Time-based, so the
 * weather moves at the same speed on a fast and a slow screen. A paused match
 * adds nothing. Pure, so the tests can check it without Phaser.
 */
export function advanceWeatherClock(clock: number, deltaMs: number, paused: boolean): number {
  if (paused || !Number.isFinite(deltaMs) || deltaMs <= 0) return clock;
  return clock + Math.min(deltaMs, WEATHER_MAX_STEP_MS) * WEATHER_TICKS_PER_MS;
}

/** Draws the weather of one scene. Nothing is created until weather is shown. */
export class ArenaWeather {
  private graphics?: Phaser.GameObjects.Graphics;
  private kind: WeatherKind = 'off';
  private outdoor = false;
  /** Weather ticks since the scene started; fractional, advanced by real time. */
  private clock = 0;
  private last = { particles: 0, motion: 'still' as WeatherMotion, signature: 0 };

  constructor(private readonly scene: Phaser.Scene) {}

  /** The player's choice and whether the arena on show is outdoors. Takes effect on the next update. */
  configure(kind: WeatherKind, outdoor: boolean): void {
    const before = this.effective;
    this.kind = kind;
    this.outdoor = outdoor;
    // Called every frame by the online scene, so only a change costs anything.
    if (this.effective === before) return;
    if (this.effective === 'off') {
      this.graphics?.clear().setVisible(false);
      this.last = { particles: 0, motion: 'still', signature: 0 };
    }
  }

  get effective(): WeatherKind {
    return effectiveWeather(this.kind, this.outdoor);
  }

  /**
   * Called once per rendered frame with the frame's time. A paused match holds
   * the picture where it is.
   */
  update(reducedMotion: boolean, deltaMs: number, paused: boolean): void {
    this.clock = advanceWeatherClock(this.clock, deltaMs, paused);
    const kind = this.effective;
    if (kind === 'off') return;
    this.graphics ??= this.scene.add.graphics().setDepth(WEATHER_DEPTH);
    const level = effectsLevel();
    const particles = weatherParticles(kind, this.clock, level, reducedMotion);
    const graphics = this.graphics.clear().setVisible(true);
    if (kind === 'rain') {
      for (const drop of particles) {
        graphics.lineStyle(RAIN_STREAK.width, RAIN_COLOUR, drop.alpha);
        graphics.lineBetween(drop.x, drop.y, drop.x - 2, drop.y + drop.size);
      }
    } else {
      for (const flake of particles) {
        graphics.fillStyle(SNOW_COLOUR, flake.alpha);
        graphics.fillCircle(flake.x, flake.y, flake.size);
      }
    }
    this.last = {
      particles: particles.length,
      motion: weatherMotion(level, reducedMotion),
      signature: particles.reduce((sum, p) => sum + Math.round(p.x * 10) + Math.round(p.y) * 1000, 0),
    };
  }

  diagnostics(): WeatherDiagnostics {
    return { kind: this.effective, frame: this.clock, ...this.last };
  }

  destroy(): void {
    this.graphics?.destroy();
    this.graphics = undefined;
  }
}
