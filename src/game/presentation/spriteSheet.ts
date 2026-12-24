/**
 * Pure reader for Aseprite-style sprite-sheet JSON (`File > Export Sprite
 * Sheet` with tags and slices, in either the array or the hash layout).
 * Presentation only: no Phaser, DOM or simulation imports.
 */
/**
 * Where something attached to a fighter sits in a frame: cell pixel, direction
 * in degrees (clockwise, fighter facing right) and drawing order. `hand` carries
 * an item (angle 0 = pointing up); `carry` carries another fighter (angle 0 =
 * drawn as in its own frame). TurenkiFight's own frame fields: Aseprite ignores
 * them and drops them if it re-exports the JSON.
 */
export interface SheetAnchor { readonly x: number; readonly y: number; readonly angle: number; readonly front: boolean }
export interface SheetPoint { readonly x: number; readonly y: number }
export interface SheetFrame {
  readonly x: number; readonly y: number; readonly w: number; readonly h: number; readonly duration: number;
  readonly hand?: SheetAnchor;
  readonly carry?: SheetAnchor;
  /** The cell point of this frame that is placed on an anchor (item grip, carried body). */
  readonly grip?: SheetPoint;
}
export interface SheetRect { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
export interface SpriteSheet {
  readonly tags: ReadonlyMap<string, readonly SheetFrame[]>;
  readonly slices: ReadonlyMap<string, SheetRect>;
}

const DEFAULT_DURATION_MS = 100;
type Json = Record<string, unknown>;
const isRecord = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
const isCount = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0;

function rect(value: unknown, label: string): SheetRect {
  if (!isRecord(value) || !isCount(value.x) || !isCount(value.y) || !isCount(value.w) || !isCount(value.h)
    || value.w === 0 || value.h === 0) throw new Error(`Sprite sheet: ${label} needs a rectangle`);
  return { x: value.x, y: value.y, w: value.w, h: value.h };
}

/** Optional per-frame extras; a half-written one is an error, not a silent default. */
function extras(entry: Json, label: string): Pick<SheetFrame, 'hand' | 'carry' | 'grip'> {
  const out: { hand?: SheetAnchor; carry?: SheetAnchor; grip?: SheetPoint } = {};
  for (const name of ['hand', 'carry'] as const) {
    const value = entry[name];
    if (value === undefined) continue;
    if (!isRecord(value) || !isCount(value.x) || !isCount(value.y) || !Number.isFinite(value.angle)
      || typeof value.front !== 'boolean') throw new Error(`Sprite sheet: ${label} has an invalid ${name} anchor`);
    out[name] = { x: value.x, y: value.y, angle: value.angle as number, front: value.front };
  }
  const { grip } = entry;
  if (grip !== undefined) {
    if (!isRecord(grip) || !isCount(grip.x) || !isCount(grip.y)) {
      throw new Error(`Sprite sheet: ${label} has an invalid grip`);
    }
    out.grip = { x: grip.x, y: grip.y };
  }
  return out;
}

export function parseSpriteSheet(input: unknown): SpriteSheet {
  if (!isRecord(input) || !isRecord(input.meta)) throw new Error('Sprite sheet: missing meta');
  const list = Array.isArray(input.frames) ? input.frames : isRecord(input.frames) ? Object.values(input.frames) : [];
  if (!list.length) throw new Error('Sprite sheet: no frames');
  const frames = list.map((entry, index): SheetFrame => {
    if (!isRecord(entry)) throw new Error(`Sprite sheet: frame ${index} is not an object`);
    // Trimmed or rotated cells would move the foot anchor from frame to frame.
    if (entry.rotated === true || entry.trimmed === true) {
      throw new Error('Sprite sheet: export without trim and rotation');
    }
    const duration = typeof entry.duration === 'number' && entry.duration > 0 ? entry.duration : DEFAULT_DURATION_MS;
    return { ...rect(entry.frame, `frame ${index}`), duration, ...extras(entry, `frame ${index}`) };
  });
  if (frames.some(frame => frame.w !== frames[0].w || frame.h !== frames[0].h)) {
    throw new Error('Sprite sheet: all frames must have one cell size');
  }
  const tags = new Map<string, SheetFrame[]>();
  for (const tag of Array.isArray(input.meta.frameTags) ? input.meta.frameTags : []) {
    if (!isRecord(tag) || typeof tag.name !== 'string' || !isCount(tag.from) || !isCount(tag.to)
      || tag.from > tag.to || tag.to >= frames.length) throw new Error('Sprite sheet: invalid frame tag');
    const run = frames.slice(tag.from, tag.to + 1);
    if (tag.direction === 'reverse') run.reverse();
    if (tag.direction === 'pingpong') run.push(...run.slice(1, -1).reverse());
    tags.set(tag.name.toLowerCase(), run);
  }
  const slices = new Map<string, SheetRect>();
  for (const slice of Array.isArray(input.meta.slices) ? input.meta.slices : []) {
    if (!isRecord(slice) || typeof slice.name !== 'string' || !Array.isArray(slice.keys) || !isRecord(slice.keys[0])) {
      throw new Error('Sprite sheet: invalid slice');
    }
    slices.set(slice.name.toLowerCase(), rect(slice.keys[0].bounds, `slice ${slice.name}`));
  }
  return { tags, slices };
}

/** Frame shown `elapsedMs` into a run; loops, or holds the last frame. */
export function frameAt(run: readonly SheetFrame[], elapsedMs: number, loop: boolean): number {
  const total = run.reduce((sum, frame) => sum + frame.duration, 0);
  let left = loop ? ((elapsedMs % total) + total) % total : Math.max(0, elapsedMs);
  for (let index = 0; index < run.length; index++) {
    left -= run[index].duration;
    if (left < 0) return index;
  }
  return run.length - 1;
}
