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
import type { Fighter, Move, SpecialMove } from '../simulation/types';
import type { EnemyKind } from '../simulation/waveEnemies';
import { FRAMES_PER_POSE, POSES, type FighterPose } from './fighterSprites';
import { KNOCKDOWN_FALLBACK_POSE, knockdownProgress, knockdownTag, progressFrame, type KnockdownTag } from './knockdownPose';
import {
  isLocalThrowTag, localFighterHand, localFighterKey, localThrowCarry, localThrowKey, LOCAL_FIGHTER_SCALE, LOCAL_THROW_FRAMES,
} from './localFighterArt';
import { frameAt, parseSpriteSheet, type SheetAnchor, type SheetFrame, type SpriteSheet } from './spriteSheet';
import { publicAssetUrl } from './visualAssets';
import { specialProgress, spinFacing } from './specialEffects';
import { VIEWPORT } from './viewport';

/** Looks that ship a sheet. Paths are relative to the Vite public root. */
export const FIGHTER_SHEETS: Readonly<Record<string, { image: string; data: string }>> = Object.fromEntries(
  Array.from({ length: 8 }, (_, index) => [`P${index + 1}`,
    { image: `assets/fighters/p${index + 1}.png`, data: `assets/fighters/p${index + 1}.json` }]),
);
/** Wave enemy types draw their own sheet, keyed by the type (`scripts/art/enemies.mjs`). */
export const ENEMY_SHEETS: Readonly<Record<EnemyKind, { image: string; data: string }>> = {
  runner: { image: 'assets/enemies/runner.png', data: 'assets/enemies/runner.json' },
  bruiser: { image: 'assets/enemies/bruiser.png', data: 'assets/enemies/bruiser.json' },
  boss: { image: 'assets/enemies/boss.png', data: 'assets/enemies/boss.json' },
};
/**
 * The special move of each costume, on a sheet of its own with one tag,
 * `special` (`scripts/art/specials.mjs`). Without it the fighter strikes with
 * its ordinary frames.
 */
export const SPECIAL_SHEETS: Readonly<Record<string, { image: string; data: string }>> = Object.fromEntries(
  Object.keys(FIGHTER_SHEETS).map(look => [look,
    { image: `assets/specials/${look.toLowerCase()}.png`, data: `assets/specials/${look.toLowerCase()}.json` }]),
);
const specialKey = (look: string) => `special-${look}`;
const allSheets = () => Object.entries({ ...FIGHTER_SHEETS, ...ENEMY_SHEETS });
export const SHEET_TAGS = ['idle', 'walk', 'jump', 'punch', 'kick', 'jumpkick', 'hit', 'ko'] as const;
export type SheetTag = (typeof SHEET_TAGS)[number];
/**
 * Optional tags on top of the required ones. Items use `pickup` and `throw`, a
 * knocked down fighter `knockdown`, `down` and `getup`, a body throw `grab`, `lift`,
 * `throw-body`, `carried` and `thrown`; `swing` and `guard` are drawn ahead of the
 * approved rules and nothing triggers them.
 */
export const ACTION_TAGS = [
  'pickup', 'throw', 'swing', 'knockdown', 'down', 'getup', 'grab', 'lift', 'throw-body', 'carried', 'thrown', 'guard',
] as const;
export type ActionTag = (typeof ACTION_TAGS)[number];
/** What a look without a tag shows instead; every chain ends in a required tag. */
export const TAG_FALLBACK: Readonly<Record<ActionTag, ActionTag | SheetTag>> = {
  pickup: 'idle', throw: 'punch', swing: 'punch', knockdown: 'hit', down: 'ko', getup: 'hit',
  grab: 'punch', lift: 'idle', 'throw-body': 'throw', carried: 'ko', thrown: 'ko', guard: 'idle',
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

export const sheetFighterKey = (look: string, pose: FighterPose | ActionTag | SpecialMove, frame: number) =>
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
  run: readonly SheetFrame[], tag: SheetTag, fighter: Pick<Fighter, 'attackFrames' | 'vz'> & { attackMove?: Move | null },
  tick: number, poseTicks: number, backwards = false,
): number {
  const duration = run.reduce((sum, frame) => sum + frame.duration, 0);
  if (tag === 'punch' || tag === 'kick' || tag === 'jumpkick') {
    // The umbrella's thrust shows the punch frames on its own timing.
    const move = MOVES[tag === 'punch' && fighter.attackMove === 'poke' ? 'poke' : tag];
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
  for (const [look, paths] of [...allSheets(), ...Object.entries(SPECIAL_SHEETS).map(([id, paths]) => [specialKey(id), paths] as const)]) {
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
  for (const [look] of allSheets()) {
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
  for (const look of Object.keys(SPECIAL_SHEETS)) {
    const key = specialKey(look);
    if (loaded.has(key)) continue;
    try {
      if (!scene.textures.exists(sourceKey(key))) throw new Error('image not loaded');
      const sheet = parseSpriteSheet(scene.cache.json.get(dataKey(key)));
      const source = scene.textures.get(sourceKey(key)).getSourceImage() as HTMLImageElement;
      const run = sheet.tags.get('special');
      if (!run?.length || run.some(f => f.x + f.w > source.width || f.y + f.h > source.height)) {
        throw new Error('missing or misplaced special frames');
      }
      loaded.set(key, { sheet, source });
    } catch (error) {
      console.warn(`Special move sheet ${look} unavailable, using ordinary strikes:`, error);
    }
  }
}

export function fighterPortraitKey(scene: Phaser.Scene, look: string): string {
  return sheets.get(scene.textures)?.has(look) ? sheetPortraitKey(look) : localFighterKey(look, 'idle', 0);
}

/**
 * The frames of a victory pose: the idle stance, then the hop, cut from the
 * look's own sheet. Without a sheet the code-drawn idle and jump frames are used.
 * Returns texture keys in the order to show them.
 */
export function victoryPoseKeys(scene: Phaser.Scene, look: string): string[] {
  const loaded = sheets.get(scene.textures)?.get(look);
  if (!loaded) {
    return (['idle', 'jump'] as const).flatMap(pose =>
      Array.from({ length: FRAMES_PER_POSE }, (_, frame) => localFighterKey(look, pose, frame)));
  }
  return [...tagRun(loaded.sheet, 'idle'), ...tagRun(loaded.sheet, 'jump')].map((frame, index) => {
    const key = `sheet-fighter-${look}-victory-${index}`;
    cutFrame(scene, loaded.source, key, frame);
    return key;
  });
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

/**
 * Lying, carried and flying bodies loop their own art and hold the last frame of a
 * stand-in; the rest run once with the state.
 */
function knockdownFrame(run: readonly SheetFrame[], down: KnockdownTag, fighter: Fighter, tick: number,
  own: boolean): number {
  if (down === 'down' || down === 'carried' || down === 'thrown') {
    return own ? frameAt(run, tick * 1000 / TICK_RATE, true) : run.length - 1;
  }
  return progressFrame(knockdownProgress(fighter), run.length);
}

/** Feet anchor, held point and flight height of the code-drawn art, in pixels of its 88x112 texture. */
const CODE_CEL = { w: 88, h: 112 };
const CODE_GRIP = { x: 45, y: 106 };
/** A flying body is drawn this far above its feet point, level with where it left the hands. */
const CODE_FLIGHT_LIFT = 36;

/** Cell anchors used when a sheet has no `carry` or `grip` fields: overhead, and the middle of the back. */
const lostCarry = (pivot: { x: number; y: number }): SheetAnchor =>
  ({ x: pivot.x, y: pivot.y - 90, angle: 0, front: false });
const lostGrip = (pivot: { x: number; y: number }) => ({ x: pivot.x, y: pivot.y - 30 });

/** Where a thrower's hands hold the body, relative to its sprite. */
type Hold = { sprite: Phaser.GameObjects.Image; dx: number; dy: number; angle: number; front: boolean };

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
  private readonly holds = new Map<string, Hold>();
  private readonly bodies = new Map<string, Phaser.GameObjects.Image>();
  private readonly flung = new Map<string, Fighter['facing']>();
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

  /**
   * The fighter as drawn: a lifted body faces the way its carrier does and keeps
   * that through the flight and until it is up, so it never mirrors mid-air or
   * on landing. The state itself is not changed; use the result for drawing.
   */
  oriented(fighter: Fighter, fighters: readonly Fighter[]): Fighter {
    const carrier = fighter.carriedBy ? fighters.find(f => f.id === fighter.carriedBy) : undefined;
    let facing = carrier?.facing;
    const spin = spinFacing(fighter);
    if (spin) return spin === fighter.facing ? fighter : { ...fighter, facing: spin };
    if (fighter.thrownBy) facing = (fighter.thrownVx ?? 0) < 0 ? -1 : 1;
    if (facing) this.flung.set(fighter.id, facing);
    else if (fighter.downTicks && !fighter.koTimer) facing = this.flung.get(fighter.id);
    else this.flung.delete(fighter.id);
    return facing && facing !== fighter.facing ? { ...fighter, facing } : fighter;
  }

  /**
   * Moves every carried body into its carrier's hands. Call once all fighters
   * are placed; it overrides the position and depth the scene gave the body.
   */
  placeCarried(fighters: readonly Fighter[]): void {
    for (const fighter of fighters) {
      const hold = fighter.carriedBy ? this.holds.get(fighter.carriedBy) : undefined;
      const body = this.bodies.get(fighter.id);
      if (!hold || !body) continue;
      body.setPosition(hold.sprite.x + hold.dx, hold.sprite.y + hold.dy)
        .setAngle(hold.angle)
        .setDepth(hold.sprite.depth + (hold.front ? 0.1 : -0.1));
    }
  }

  /** Sets texture, scale and anchor. The caller still owns position, flip, depth and tint. */
  apply(sprite: Phaser.GameObjects.Image, fighter: Fighter, look: string, pose: FighterPose,
    tick: number, backwards = false): void {
    // A wave enemy wears its type's sheet; without it, the slot's costume.
    if (fighter.enemy && sheets.get(this.scene.textures)?.has(fighter.enemy)) look = fighter.enemy;
    const loaded = sheets.get(this.scene.textures)?.get(look);
    const sheet = loaded?.sheet;
    const side = fighter.facing < 0 ? -1 : 1;
    // The knockdown sequence comes from the state itself, so no hit flash or
    // fallback pose of the scene cuts it short. A knockout ends it.
    const down = fighter.eliminated || fighter.koTimer ? undefined : knockdownTag(fighter);
    if (down !== 'down') this.dizzy.delete(fighter.id);
    this.holds.delete(fighter.id);
    this.bodies.set(fighter.id, sprite);
    sprite.setAngle(0);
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
      if (down && isLocalThrowTag(down)) {
        const frame = progressFrame(knockdownProgress(fighter), LOCAL_THROW_FRAMES[down]);
        sprite.setTexture(localThrowKey(look, down, frame)).setOrigin(0.5, 1).setScale(LOCAL_FIGHTER_SCALE);
        this.grips.delete(fighter.id);
        const hands = localThrowCarry(down, frame);
        if (hands) {
          this.holds.set(fighter.id, {
            sprite, angle: hands.angle * side, front: false,
            dx: (hands.x - CODE_CEL.w / 2) * LOCAL_FIGHTER_SCALE * side,
            dy: (hands.y - CODE_CEL.h) * LOCAL_FIGHTER_SCALE,
          });
        }
        return;
      }
      const lying = down === 'down' || down === 'carried' || down === 'thrown';
      const drawn = down ? KNOCKDOWN_FALLBACK_POSE[down] : shown ? baseTagFor(shown) : pose;
      // Lying still on the settled KO frame; the fall and get-up run once.
      const frame = lying ? 3
        : down ? Math.min(3, Math.floor(knockdownProgress(fighter) * 4))
        : shown ? Math.min(3, Math.floor(elapsed / STAND_IN_MS * 4))
        : Math.floor(tick / (pose === 'idle' ? 15 : 6)) % 4;
      if (down === 'down') {
        this.dizzy.set(fighter.id, { sprite, dx: CODE_DOWN_HEAD.x * side, dy: CODE_DOWN_HEAD.y });
      }
      const texture = localFighterKey(look, drawn, frame);
      sprite.setTexture(texture).setOrigin(0.5, 1).setScale(LOCAL_FIGHTER_SCALE);
      if (down === 'carried') {
        const x = CODE_GRIP.x / CODE_CEL.w;
        sprite.setOrigin(side < 0 ? 1 - x : x, CODE_GRIP.y / CODE_CEL.h);
      }
      if (down === 'thrown') sprite.setOrigin(0.5, 1 + CODE_FLIGHT_LIFT / CODE_CEL.h);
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

    // A special move shows its own frames; the costume owns the move, so a sheet matches.
    const special = !down && pose !== 'ko' && pose !== 'hit' ? specialProgress(fighter) : undefined;
    const moveSheet = special && sheets.get(this.scene.textures)?.get(specialKey(look));
    if (special && moveSheet) {
      const run = moveSheet.sheet.tags.get('special')!;
      const index = frameAt(run, (special.elapsed + 0.5) * 1000 / TICK_RATE, false);
      const pivot = pivotOf(sheet);
      const texture = sheetFighterKey(look, special.move, index);
      cutFrame(this.scene, moveSheet.source, texture, run[index]!);
      const x = pivot.x / run[index]!.w;
      sprite.setTexture(texture).setOrigin(fighter.facing < 0 ? 1 - x : x, pivot.y / run[index]!.h).setScale(SHEET_SCALE);
      const hand = run[index]!.hand ?? lostHand(pivot);
      this.grips.set(fighter.id, {
        sprite, texture, px: hand.x, py: hand.y, angle: hand.angle * side, front: hand.front,
        dx: (hand.x - pivot.x) * SHEET_SCALE * side, dy: (hand.y - pivot.y) * SHEET_SCALE,
      });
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
    const index = down ? knockdownFrame(run, down, fighter, tick, !!sheet.tags.get(down)?.length) : shown ? frameAt(run, elapsed, false)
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
    // A carried body hangs from its grip instead of standing on its feet.
    const held = down === 'carried' ? run[index].grip ?? lostGrip(pivot) : undefined;
    const originX = held ? held.x / run[index].w : x;
    sprite.setTexture(texture)
      // Phaser mirrors inside the frame, so an off-centre anchor mirrors too.
      .setOrigin(fighter.facing < 0 ? 1 - originX : originX, (held?.y ?? pivot.y) / run[index].h)
      .setScale(SHEET_SCALE);
    if (down && down !== 'guard' && isLocalThrowTag(down)) {
      const carry = run[index].carry ?? lostCarry(pivot);
      this.holds.set(fighter.id, {
        sprite, angle: carry.angle * side, front: carry.front,
        dx: (carry.x - pivot.x) * SHEET_SCALE * side, dy: (carry.y - pivot.y) * SHEET_SCALE,
      });
    }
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
    this.holds.delete(id);
    this.bodies.delete(id);
    this.flung.delete(id);
  }
}