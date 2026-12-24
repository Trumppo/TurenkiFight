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
import { KNOCKDOWN_FALLBACK_POSE, knockdownProgress, knockdownTag, type KnockdownTag } from './knockdownPose';
import { localFighterHand, localFighterKey, LOCAL_FIGHTER_SCALE } from './localFighterArt';
import { frameAt, parseSpriteSheet, type SheetAnchor, type SheetFrame, type SpriteSheet } from './spriteSheet';
import { publicAssetUrl } from './visualAssets';
import { VIEWPORT } from './viewport';

/** Looks that ship a sheet. Paths are relative to the Vite public root. */
export const FIGHTER_SHEETS: Readonly<Record<string, { image: string; data: string }>> = Object.fromEntries(
  Array.from({ length: 8 }, (_, index) => [`P${index + 1}`,
    { image: `assets/fighters/p${index + 1}.png`, data: `assets/fighters/p${index + 1}.json` }]),
);
export const SHEET_TAGS = ['idle', 'walk', 'jump', 'punch', 'kick', 'jumpkick', 'hit', 'ko'] as const;
export type SheetTag = (typeof SHEET_TAGS)[number];
/**
 * Optional tags on top of the required ones. Items use `pickup` and `throw`, a
 * knocked down fighter `knockdown`, `down` and `getup`; the rest are drawn ahead
 * of the approved rules (melee, fighter throws, guard) and nothing triggers them.
 */
export const ACTION_TAGS = [
  'pickup', 'throw', 'swing', 'knockdown', 'down', 'getup', 'grab', 'lift', 'throw-body', 'carried', 'thrown', 'guard',
] as const;
export type ActionTag = (typeof ACTION_TAGS)[number];
/** What a look without a tag shows instead; every chain ends in a required tag. */
export const TAG_FALLBACK: Readonly<Record<ActionTag, ActionTag | SheetTag>> = {
  pickup: 'idle', throw: 'punch', swing: 'punch', knockdown: 'hit', down: 'ko', getup: 'hit',
  grab: 'punch', lift: 'idle', 'throw-body': 'throw', carried: 'hit', thrown: 'hit', guard: 'idle',
};
const isAction = (tag: string): tag is ActionTag => (ACTION_TAGS as readonly string[]).includes(tag);

/** The required tag a fighter without action art falls back to. */
export function baseTagFor(tag: ActionTag | SheetTag): SheetTag {
  return isAction(tag) ? baseTagFor(TAG_FALLBACK[tag]) : tag;
}

/** The frames a sheet shows for a tag: its own, or those of the first fallback it has. */
export function tagRun(sheet: SpriteSheet, tag: ActionTag | SheetTag): readonly SheetFrame[] {
  const own = sheet.tags.get(tag);
  return own?.length || !isAction(tag) ? own! : tagRun(sheet, TAG_FALLBACK[tag]);
}
/** Sheets are authored for the 640x360 backbuffer: one texel is one render pixel. */
export const SHEET_SCALE = VIEWPORT.logicalWidth / 640;
/** Vertical speed a jump starts with in the simulation; only picks the jump frame. */
const JUMP_VZ = 5.2;

export const sheetFighterKey = (look: string, pose: FighterPose | ActionTag, frame: number) =>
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

type LoadedSheet = { sheet: SpriteSheet; source: HTMLImageElement };
const sheets = new WeakMap<Phaser.Textures.TextureManager, Map<string, LoadedSheet>>();
const sheetOf = (scene: Phaser.Scene, look: string): SpriteSheet | undefined =>
  sheets.get(scene.textures)?.get(look)?.sheet;

/** One texture per frame, cut the first time it is shown. */
function cutFrame(scene: Phaser.Scene, source: HTMLImageElement, key: string,
  { x, y, w, h }: { x: number; y: number; w: number; h: number }): void {
  if (scene.textures.exists(key)) return;
  const texture = scene.textures.createCanvas(key, w, h);
  if (!texture) throw new Error(`cannot create ${key}`);
  texture.context.drawImage(source, x, y, w, h, 0, 0, w, h);
  texture.refresh();
}

export function preloadFighterSheets(scene: Phaser.Scene): void {
  if (!pixelArtEnabled(window.location.search)) return;
  for (const [look, paths] of Object.entries(FIGHTER_SHEETS)) {
    scene.load.image(sourceKey(look), publicAssetUrl(import.meta.env.BASE_URL, paths.image));
    scene.load.json(dataKey(look), publicAssetUrl(import.meta.env.BASE_URL, paths.data));
  }
}

/**
 * Validates each loaded sheet and cuts its portrait; a bad sheet is skipped
 * whole. Frames are cut as they are first shown, so a two-player match does not
 * pay for eight looks.
 */
export function createFighterSheets(scene: Phaser.Scene): void {
  if (!pixelArtEnabled(window.location.search)) return;
  const loaded = sheets.get(scene.textures) ?? new Map<string, LoadedSheet>();
  sheets.set(scene.textures, loaded);
  for (const look of Object.keys(FIGHTER_SHEETS)) {
    if (loaded.has(look)) continue;
    try {
      if (!scene.textures.exists(sourceKey(look))) throw new Error('image not loaded');
      const sheet = parseSpriteSheet(scene.cache.json.get(dataKey(look)));
      const missing = SHEET_TAGS.filter(tag => !sheet.tags.get(tag)?.length);
      if (missing.length) throw new Error(`missing tag(s): ${missing.join(', ')}`);
      const source = scene.textures.get(sourceKey(look)).getSourceImage() as HTMLImageElement;
      const inside = (f: { x: number; y: number; w: number; h: number }) =>
        f.x + f.w <= source.width && f.y + f.h <= source.height;
      if (![...sheet.tags.values()].every(run => run.every(inside))) throw new Error('frame outside the image');
      const first = sheet.tags.get('idle')![0];
      const portrait = sheet.slices.get('portrait') ?? { x: 0, y: 0, w: first.w, h: first.h };
      cutFrame(scene, source, sheetPortraitKey(look),
        { x: first.x + portrait.x, y: first.y + portrait.y, w: portrait.w, h: portrait.h });
      loaded.set(look, { sheet, source });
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
  const sheet = sheetOf(scene, look);
  const marker = sheet?.slices.get('ko-marker');
  if (!sheet || !marker) return undefined;
  const pivot = pivotOf(sheet);
  return { x: Math.round((marker.x - pivot.x) * SHEET_SCALE), y: Math.round((marker.y - pivot.y) * SHEET_SCALE) };
}

function pivotOf(sheet: SpriteSheet): { x: number; y: number } {
  const cell = sheet.tags.get('idle')![0];
  return sheet.slices.get('pivot') ?? { x: cell.w / 2, y: cell.h };
}

/** Where the dizzy stars circle when a sheet names no `down-head`: above the pivot. */
const DEFAULT_DOWN_HEAD = { x: -20, y: -15 };
/** Head of the lying code-drawn fighter (the KO pose), from the feet anchor. */
const CODE_DOWN_HEAD = { x: 16, y: -8 };
const STAR_KEY = 'knockdown-star';
const STAR_PIXELS = [
  '....k....', '...kwk...', '...kyk...', 'kkkkykkkk', 'kwyyyyyyk', '.kkyyykk.', '..kyyyk..', '..kykyk..', '..kk.kk..',
];
const STAR_COLOURS: Readonly<Record<string, string>> = { k: '#3a1c2c', w: '#fffaec', y: '#ffd84a' };

/** A downed fighter sees stars; a knocked out one never does. */
function knockdownFrame(run: readonly SheetFrame[], down: KnockdownTag, fighter: Fighter, tick: number): number {
  if (down === 'down') return frameAt(run, tick * 1000 / TICK_RATE, true);
  return Math.max(0, Math.min(run.length - 1, Math.floor(knockdownProgress(fighter) * run.length)));
}

/** Code-drawn fighters have no action art; this is how long their stand-in shows. */
const STAND_IN_MS = 250;
/** Cell anchor used when a sheet lost its `hand` fields (an Aseprite re-export). */
const lostHand = (pivot: { x: number; y: number }): SheetAnchor =>
  ({ x: pivot.x + 18, y: pivot.y - 44, angle: 45, front: true });

/** The hand of a drawn fighter, relative to its sprite. */
type Grip = {
  sprite: Phaser.GameObjects.Image;
  dx: number; dy: number; angle: number; front: boolean;
  /** Frame texture and the hand's pixel in it, for drawing the fingers over an item. */
  texture: string; px: number; py: number;
};
export type HandPlacement = Omit<Grip, 'dx' | 'dy'> & { x: number; y: number };

/**
 * Remembers when each fighter entered its pose, for the one-shot runs, where
 * the drawn hand is, for held items, and whose head the knockdown stars circle.
 */
export class FighterArt {
  private readonly started = new Map<string, { tag: SheetTag; tick: number }>();
  private readonly actions = new Map<string, { tag: ActionTag; tick: number }>();
  private readonly grips = new Map<string, Grip>();
  private readonly dizzy = new Map<string, { sprite: Phaser.GameObjects.Image; dx: number; dy: number }>();
  private readonly stars = new Map<string, Phaser.GameObjects.Image[]>();

  constructor(private readonly scene: Phaser.Scene) {}

  /** A short one-shot pose, such as a throw. An attack, a hit or a knockout cancels it. */
  play(id: string, tag: ActionTag, tick: number): void {
    this.actions.set(id, { tag, tick });
  }

  /** Where the fighter's drawn hand is now; call after the sprite has been placed. */
  hand(id: string): HandPlacement | undefined {
    const grip = this.grips.get(id);
    if (!grip) return undefined;
    const { dx, dy, ...rest } = grip;
    return { ...rest, x: grip.sprite.x + dx, y: grip.sprite.y + dy };
  }

  /** Sets texture, scale and anchor. The caller still owns position, flip, depth and tint. */
  apply(sprite: Phaser.GameObjects.Image, fighter: Fighter, look: string, pose: FighterPose,
    tick: number, backwards = false): void {
    const loaded = sheets.get(this.scene.textures)?.get(look);
    const sheet = loaded?.sheet;
    const side = fighter.facing < 0 ? -1 : 1;
    // The knockdown sequence comes from the state itself, so no hit flash or
    // fallback pose of the scene cuts it short. A knockout ends it.
    const down = fighter.eliminated || fighter.koTimer ? undefined : knockdownTag(fighter);
    if (down !== 'down') this.dizzy.delete(fighter.id);
    const busy = !!down || pose === 'punch' || pose === 'kick' || pose === 'jumpkick' || pose === 'hit' || pose === 'ko';    let action = this.actions.get(fighter.id);
    let elapsed = 0;
    if (action) {
      const duration = sheet ? tagRun(sheet, action.tag).reduce((sum, frame) => sum + frame.duration, 0) : STAND_IN_MS;
      elapsed = (tick - action.tick) * 1000 / TICK_RATE;
      // A tick that runs backwards is a rematch.
      if (busy || elapsed < 0 || elapsed >= duration) {
        this.actions.delete(fighter.id);
        action = undefined;
      }
    }
    // A fallback that ends in `idle` adds nothing: keep walking, jumping or standing.
    const shown = action && (sheet?.tags.get(action.tag)?.length || baseTagFor(action.tag) !== 'idle')
      ? action.tag : undefined;

    if (!loaded || !sheet) {
      const drawn = down ? KNOCKDOWN_FALLBACK_POSE[down] : shown ? baseTagFor(shown) : pose;
      // Lying still on the settled KO frame; the fall and get-up run once.
      const frame = down === 'down' ? 3
        : down ? Math.min(3, Math.floor(knockdownProgress(fighter) * 4))
        : shown ? Math.min(3, Math.floor(elapsed / STAND_IN_MS * 4))
        : Math.floor(tick / (pose === 'idle' ? 15 : 6)) % 4;
      if (down === 'down') {
        this.dizzy.set(fighter.id, { sprite, dx: CODE_DOWN_HEAD.x * side, dy: CODE_DOWN_HEAD.y });
      }
      const texture = localFighterKey(look, drawn, frame);
      sprite.setTexture(texture).setOrigin(0.5, 1).setScale(LOCAL_FIGHTER_SCALE);
      const hand = localFighterHand(drawn, frame);
      if (!hand) this.grips.delete(fighter.id);
      else {
        this.grips.set(fighter.id, {
          sprite, texture, px: hand.x, py: hand.y, angle: hand.angle * side, front: hand.front,
          dx: (hand.x - 44) * LOCAL_FIGHTER_SCALE * side, dy: (hand.y - 112) * LOCAL_FIGHTER_SCALE,
        });
      }
      return;
    }

    const tag = sheetTagFor(pose);
    let start = this.started.get(fighter.id);
    // A tick that runs backwards is a rematch: the old pose clock is meaningless.
    if (!start || start.tag !== tag || tick < start.tick) {
      start = { tag, tick };
      this.started.set(fighter.id, start);
    }
    const run = down ? tagRun(sheet, down) : shown ? tagRun(sheet, shown) : sheet.tags.get(tag)!;
    const index = down ? knockdownFrame(run, down, fighter, tick) : shown ? frameAt(run, elapsed, false)
      : sheetFrameIndex(run, tag, fighter, tick, tick - start.tick, backwards);
    const pivot = pivotOf(sheet);
    const x = pivot.x / run[index].w;
    // Keys follow the pose, so a depth walk or a respawn stays recognisable
    // although it reuses another tag's frames.
    const texture = sheetFighterKey(look, down ?? shown ?? pose, index);
    cutFrame(this.scene, loaded.source, texture, run[index]);
    if (down === 'down') {
      const head = sheet.slices.get('down-head');
      const offset = head ? { x: head.x - pivot.x, y: head.y - pivot.y } : DEFAULT_DOWN_HEAD;
      this.dizzy.set(fighter.id, { sprite, dx: offset.x * SHEET_SCALE * side, dy: offset.y * SHEET_SCALE });
    }
    sprite.setTexture(texture)
      // Phaser mirrors inside the frame, so an off-centre anchor mirrors too.
      .setOrigin(fighter.facing < 0 ? 1 - x : x, pivot.y / run[index].h)
      .setScale(SHEET_SCALE);
    const hand = run[index].hand ?? lostHand(pivot);
    this.grips.set(fighter.id, {
      sprite, texture, px: hand.x, py: hand.y, angle: hand.angle * side, front: hand.front,
      dx: (hand.x - pivot.x) * SHEET_SCALE * side, dy: (hand.y - pivot.y) * SHEET_SCALE,
    });
  }

  /**
   * Stars circling over every downed fighter, which is what tells them apart
   * from a knocked out one. Call once all fighters are placed. They move with
   * the match tick, and stand still under reduced motion.
   */
  drawStars(tick: number, reducedMotion: boolean): void {
    for (const [id, stars] of this.stars) {
      if (this.dizzy.has(id)) continue;
      for (const star of stars) star.destroy();
      this.stars.delete(id);
    }
    for (const [id, { sprite, dx, dy }] of this.dizzy) {
      let stars = this.stars.get(id);
      // A scene restart destroys the images but keeps this object.
      if (!stars || !stars[0]!.scene) {
        this.createStarTexture();
        stars = [0, 1, 2].map(() => this.scene.add.image(0, 0, STAR_KEY).setScale(SHEET_SCALE).setName(`knockdown-star-${id}`));
        this.stars.set(id, stars);
      }
      stars.forEach((star, index) => {
        const angle = (reducedMotion ? 0 : tick * 0.12) + index * Math.PI * 2 / 3;
        // Above the head, clear of the lying body.
        star.setPosition(sprite.x + dx + Math.cos(angle) * 11, sprite.y + dy - 8 + Math.sin(angle) * 3)
          .setDepth(sprite.depth + 0.5);
      });
    }
  }

  private createStarTexture(): void {
    if (this.scene.textures.exists(STAR_KEY)) return;
    const texture = this.scene.textures.createCanvas(STAR_KEY, 9, 9);
    if (!texture) return;
    STAR_PIXELS.forEach((row, y) => [...row].forEach((code, x) => {
      if (code === '.') return;
      texture.context.fillStyle = STAR_COLOURS[code]!;
      texture.context.fillRect(x, y, 1, 1);
    }));
    texture.refresh();
  }

  forget(id: string): void {
    this.dizzy.delete(id);
    for (const star of this.stars.get(id) ?? []) star.destroy();
    this.stars.delete(id);
    this.started.delete(id);
    this.actions.delete(id);
    this.grips.delete(id);
  }
}