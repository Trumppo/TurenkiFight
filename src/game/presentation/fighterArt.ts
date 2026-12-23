/**
 * Fighter drawing shared by local and online matches. A look with a loaded PNG
 * sheet uses it; every other look, and any sheet that fails to load or parse,
 * uses the code-drawn art from `localFighterArt.ts`.
 *
 * Reads fighter state to choose a frame and never changes it, so reach and
 * hitboxes stay exactly as the simulation defines them.
 */
import type Phaser from 'phaser';
import { MOVES, TICK_RATE } from '../simulation/step';
import type { Fighter } from '../simulation/types';
import { POSES, type FighterPose } from './fighterSprites';
import { localFighterKey, LOCAL_FIGHTER_SCALE } from './localFighterArt';
import { frameAt, parseSpriteSheet, type SheetFrame, type SpriteSheet } from './spriteSheet';
import { publicAssetUrl } from './visualAssets';
import { VIEWPORT } from './viewport';

/** Looks that ship a sheet. Paths are relative to the Vite public root. */
export const FIGHTER_SHEETS: Readonly<Record<string, { image: string; data: string }>> = {
  P1: { image: 'assets/fighters/p1.png', data: 'assets/fighters/p1.json' },
};
export const SHEET_TAGS = ['idle', 'walk', 'jump', 'punch', 'kick', 'jumpkick', 'hit', 'ko'] as const;
export type SheetTag = (typeof SHEET_TAGS)[number];
/** Sheets are authored for the 640x360 backbuffer: one texel is one render pixel. */
export const SHEET_SCALE = VIEWPORT.logicalWidth / 640;
/** Vertical speed a jump starts with in the simulation; only picks the jump frame. */
const JUMP_VZ = 5.2;

export const sheetFighterKey = (look: string, pose: FighterPose, frame: number) =>
  `sheet-fighter-${look}-${pose}-${frame}`;
const sheetPortraitKey = (look: string) => `sheet-fighter-${look}-portrait`;
const sourceKey = (look: string) => `sheet-source-${look}`;
const dataKey = (look: string) => `sheet-data-${look}`;

/** `?art=classic` keeps the previous code-drawn art, for comparison and as an escape hatch. */
export function pixelArtEnabled(search: string): boolean {
  return new URLSearchParams(search).get('art') !== 'classic';
}

export const sheetTagFor = (pose: FighterPose): SheetTag =>
  pose === 'depth' ? 'walk' : pose === 'respawn' ? 'idle' : pose;

/**
 * Attacks follow the simulation's own attack timer (so hit stop freezes them
 * too), jumps follow vertical speed, and the rest follow time.
 */
export function sheetFrameIndex(
  run: readonly SheetFrame[], tag: SheetTag, fighter: Pick<Fighter, 'attackFrames' | 'vz'>,
  tick: number, poseTicks: number, backwards = false,
): number {
  const duration = run.reduce((sum, frame) => sum + frame.duration, 0);
  if (tag === 'punch' || tag === 'kick' || tag === 'jumpkick') {
    const move = MOVES[tag];
    const total = move.startup + move.active + move.recovery;
    // Sample mid-tick, so a frame boundary never rounds an active tick back into the wind-up.
    return frameAt(run, (total - fighter.attackFrames + 0.5) / total * duration, false);
  }
  if (tag === 'jump') {
    const progress = (JUMP_VZ - fighter.vz) / (2 * JUMP_VZ);
    return Math.max(0, Math.min(run.length - 1, Math.floor(progress * run.length)));
  }
  if (tag === 'hit' || tag === 'ko') return frameAt(run, poseTicks * 1000 / TICK_RATE, false);
  const index = frameAt(run, tick * 1000 / TICK_RATE, true);
  return tag === 'walk' && backwards ? run.length - 1 - index : index;
}

const sheets = new WeakMap<Phaser.Textures.TextureManager, Map<string, SpriteSheet>>();

export function preloadFighterSheets(scene: Phaser.Scene): void {
  if (!pixelArtEnabled(window.location.search)) return;
  for (const [look, paths] of Object.entries(FIGHTER_SHEETS)) {
    scene.load.image(sourceKey(look), publicAssetUrl(import.meta.env.BASE_URL, paths.image));
    scene.load.json(dataKey(look), publicAssetUrl(import.meta.env.BASE_URL, paths.data));
  }
}

/** Cuts each loaded sheet into one texture per frame. A bad sheet is skipped whole. */
export function createFighterSheets(scene: Phaser.Scene): void {
  if (!pixelArtEnabled(window.location.search)) return;
  const loaded = sheets.get(scene.textures) ?? new Map<string, SpriteSheet>();
  sheets.set(scene.textures, loaded);
  for (const look of Object.keys(FIGHTER_SHEETS)) {
    if (loaded.has(look)) continue;
    try {
      if (!scene.textures.exists(sourceKey(look))) throw new Error('image not loaded');
      const sheet = parseSpriteSheet(scene.cache.json.get(dataKey(look)));
      const missing = SHEET_TAGS.filter(tag => !sheet.tags.get(tag)?.length);
      if (missing.length) throw new Error(`missing tag(s): ${missing.join(', ')}`);
      const source = scene.textures.get(sourceKey(look)).getSourceImage() as HTMLImageElement;
      const cut = (key: string, x: number, y: number, w: number, h: number): void => {
        if (x + w > source.width || y + h > source.height) throw new Error('frame outside the image');
        if (scene.textures.exists(key)) return;
        const texture = scene.textures.createCanvas(key, w, h);
        if (!texture) throw new Error(`cannot create ${key}`);
        texture.context.drawImage(source, x, y, w, h, 0, 0, w, h);
        texture.refresh();
      };
      // Keys follow the pose, so a depth walk or a respawn stays recognisable
      // although it reuses another tag's frames.
      for (const pose of POSES) {
        sheet.tags.get(sheetTagFor(pose))!.forEach((f, index) => cut(sheetFighterKey(look, pose, index), f.x, f.y, f.w, f.h));
      }
      const first = sheet.tags.get('idle')![0];
      const portrait = sheet.slices.get('portrait') ?? { x: 0, y: 0, w: first.w, h: first.h };
      cut(sheetPortraitKey(look), first.x + portrait.x, first.y + portrait.y, portrait.w, portrait.h);
      loaded.set(look, sheet);
    } catch (error) {
      console.warn(`Fighter sheet ${look} unavailable, using built-in art:`, error);
    }
  }
}

export function fighterPortraitKey(scene: Phaser.Scene, look: string): string {
  return sheets.get(scene.textures)?.has(look) ? sheetPortraitKey(look) : localFighterKey(look, 'idle', 0);
}

/**
 * Numberplate spot over a knocked out sheet fighter, in logical pixels from the
 * feet for a right-facing fighter; undefined keeps the built-in art's spot.
 */
export function sheetKoAnchor(scene: Phaser.Scene, look: string): { x: number; y: number } | undefined {
  const sheet = sheets.get(scene.textures)?.get(look);
  const marker = sheet?.slices.get('ko-marker');
  if (!sheet || !marker) return undefined;
  const pivot = pivotOf(sheet);
  return { x: Math.round((marker.x - pivot.x) * SHEET_SCALE), y: Math.round((marker.y - pivot.y) * SHEET_SCALE) };
}

function pivotOf(sheet: SpriteSheet): { x: number; y: number } {
  const cell = sheet.tags.get('idle')![0];
  return sheet.slices.get('pivot') ?? { x: cell.w / 2, y: cell.h };
}

/** Remembers when each fighter entered its pose, for the one-shot hit and KO runs. */
export class FighterArt {
  private readonly started = new Map<string, { tag: SheetTag; tick: number }>();

  constructor(private readonly scene: Phaser.Scene) {}

  /** Sets texture, scale and anchor. The caller still owns position, flip, depth and tint. */
  apply(sprite: Phaser.GameObjects.Image, fighter: Fighter, look: string, pose: FighterPose,
    tick: number, backwards = false): void {
    const sheet = sheets.get(this.scene.textures)?.get(look);
    if (!sheet) {
      const frame = Math.floor(tick / (pose === 'idle' ? 15 : 6)) % 4;
      sprite.setTexture(localFighterKey(look, pose, frame)).setOrigin(0.5, 1).setScale(LOCAL_FIGHTER_SCALE);
      return;
    }
    const tag = sheetTagFor(pose);
    let start = this.started.get(fighter.id);
    // A tick that runs backwards is a rematch: the old pose clock is meaningless.
    if (!start || start.tag !== tag || tick < start.tick) {
      start = { tag, tick };
      this.started.set(fighter.id, start);
    }
    const run = sheet.tags.get(tag)!;
    const index = sheetFrameIndex(run, tag, fighter, tick, tick - start.tick, backwards);
    const pivot = pivotOf(sheet);
    const x = pivot.x / run[index].w;
    sprite.setTexture(sheetFighterKey(look, pose, index))
      // Phaser mirrors inside the frame, so an off-centre anchor mirrors too.
      .setOrigin(fighter.facing < 0 ? 1 - x : x, pivot.y / run[index].h)
      .setScale(SHEET_SCALE);
  }

  forget(id: string): void {
    this.started.delete(id);
  }
}
