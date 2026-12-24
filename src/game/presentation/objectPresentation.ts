import type Phaser from 'phaser';
import type { Fighter, GameState, SimObject } from '../simulation/types';
import { ITEM_BLINK_TICKS, ITEM_KINDS, itemDeadline } from '../simulation/items';
import { TICK_RATE } from '../simulation/step';
import { pixelArtEnabled, SHEET_SCALE, type FighterArt, type HandPlacement } from './fighterArt';
import { itemTransitions, rememberItems, type ItemMemory } from './itemTransitions';
import { frameAt, parseSpriteSheet, type SheetFrame, type SpriteSheet } from './spriteSheet';
import { publicAssetUrl } from './visualAssets';

const TEXTURE_RETRO = 'm12-bottle-retro';
const RACKET_FALLBACK = 'racket-retro';
const fallbackKey = (kind: SimObject['kind']) =>
  kind === 'bottle' ? TEXTURE_RETRO : kind === 'racket' ? RACKET_FALLBACK : `${kind}-retro`;
/** Stand-ins for a missing sheet, as filled rectangles: `[x, y, width, height, colour]` in a 20x20 cell. */
const FALLBACK_BLOCKS: Readonly<Record<Exclude<SimObject['kind'], 'bottle' | 'racket'>, readonly (readonly number[])[]>> = {
  umbrella: [[9, 1, 2, 2, 0xaab4c0], [7, 3, 6, 10, 0x31439a], [9, 13, 2, 5, 0xc78b1f], [11, 17, 3, 2, 0xc78b1f]],
  broom: [[9, 1, 2, 13, 0xc78b1f], [3, 13, 14, 3, 0xc9503f], [2, 16, 16, 3, 0xe2b64c]],
  chair: [[4, 1, 3, 18, 0xa5632a], [4, 2, 8, 3, 0xd69446], [4, 10, 13, 3, 0xd69446], [14, 13, 3, 6, 0xa5632a]],
  crate: [[4, 3, 4, 5, 0xeef3f7], [11, 3, 4, 5, 0xeef3f7], [2, 8, 16, 11, 0xb93038], [4, 12, 3, 5, 0x7c1f2b],
    [9, 12, 3, 5, 0x7c1f2b], [14, 12, 3, 5, 0x7c1f2b]],
};
/** Heavy things hang upright from the hand instead of turning with the wrist. */
const HELD_UPRIGHT: ReadonlySet<SimObject['kind']> = new Set(['chair', 'crate']);
/** Floor shadow width per item, times the bottle's. */
const SHADOW_WIDTH: Readonly<Record<SimObject['kind'], number>> =
  { bottle: 1, racket: 1.2, umbrella: 1.7, broom: 2, chair: 1.6, crate: 1.8 };
/** Blink half period in ticks for the last, middle and first second of the warning. */
const BLINK_HALF_TICKS = [4, 8, 15] as const;

/**
 * False on the dark half of a blink. An item warns for three seconds before its
 * timer runs out, faster each second; read from the tick alone, so it looks the
 * same online and locally.
 */
export function itemShown(object: Pick<SimObject, 'state' | 'expiresAt' | 'spawnTick'>, tick: number): boolean {
  const deadline = itemDeadline(object);
  if (deadline === undefined) return true;
  const left = deadline - tick;
  if (left > ITEM_BLINK_TICKS) return true;
  const half = BLINK_HALF_TICKS[Math.max(0, Math.min(2, Math.floor((left - 1) / (ITEM_BLINK_TICKS / 3))))]!;
  return Math.floor(Math.max(0, left) / half) % 2 === 0;
}
const ITEM_SHEET = { image: 'assets/items/items.png', data: 'assets/items/items.json' } as const;
const SOURCE_KEY = 'item-sheet-source';
const DATA_KEY = 'item-sheet-data';
/** Every item kind needs these `<kind>:<state>` tags; `held` and `spin` hold one rotation per step. */
export const ITEM_STATES = ['held', 'spin', 'ground', 'break'] as const;
type ItemState = (typeof ITEM_STATES)[number];
const itemKey = (kind: SimObject['kind'], state: ItemState, frame: number) => `item-${kind}-${state}-${frame}`;
/** The puff of an item whose time ran out; the same for every kind. */
const VANISH_TAG = 'vanish';
const vanishKey = (frame: number) => `item-vanish-${frame}`;
/** Fingers: this many texels around the hand are redrawn over a held item. */
const FIST_RADIUS = 5;

const sheets = new WeakMap<Phaser.Textures.TextureManager, SpriteSheet>();

export function preloadItemSheet(scene: Phaser.Scene): void {
  if (!pixelArtEnabled(window.location.search)) return;
  scene.load.image(SOURCE_KEY, publicAssetUrl(import.meta.env.BASE_URL, ITEM_SHEET.image));
  scene.load.json(DATA_KEY, publicAssetUrl(import.meta.env.BASE_URL, ITEM_SHEET.data));
}

/** Cuts the item sheet into textures; undefined keeps the code-drawn bottle. */
function createItemSheet(scene: Phaser.Scene): SpriteSheet | undefined {
  if (!pixelArtEnabled(window.location.search)) return undefined;
  const loaded = sheets.get(scene.textures);
  if (loaded) return loaded;
  try {
    if (!scene.textures.exists(SOURCE_KEY)) throw new Error('image not loaded');
    const sheet = parseSpriteSheet(scene.cache.json.get(DATA_KEY));
    const source = scene.textures.get(SOURCE_KEY).getSourceImage() as HTMLImageElement;
    const cut = (tag: string, keyOf: (index: number) => string) => {
      const run = sheet.tags.get(tag);
      if (!run?.length) throw new Error(`missing tag ${tag}`);
      run.forEach((frame, index) => {
        const key = keyOf(index);
        if (frame.x + frame.w > source.width || frame.y + frame.h > source.height) throw new Error('frame outside the image');
        if (scene.textures.exists(key)) return;
        const texture = scene.textures.createCanvas(key, frame.w, frame.h);
        if (!texture) throw new Error(`cannot create ${key}`);
        texture.context.drawImage(source, frame.x, frame.y, frame.w, frame.h, 0, 0, frame.w, frame.h);
        texture.refresh();
      });
    };
    for (const kind of ITEM_KINDS) for (const state of ITEM_STATES) {
      cut(`${kind}:${state}`, index => itemKey(kind, state, index));
    }
    cut(VANISH_TAG, vanishKey);
    sheets.set(scene.textures, sheet);
    return sheet;
  } catch (error) {
    console.warn('Item sheet unavailable, using built-in art:', error);
    return undefined;
  }
}

type ObjectDrawDiagnostic = {
  id: string;
  state: SimObject['state'];
  x: number;
  y: number;
  z: number;
  screenX: number;
  screenY: number;
  visible: boolean;
  texture: string;
};

/** Snapshot-only object art shared by the local and online Phaser scenes. */
export class ObjectPresentation {
  private readonly sprites = new Map<string, Phaser.GameObjects.Image>();
  private readonly fists = new Map<string, Phaser.GameObjects.Image>();
  private readonly shadows = new Map<string, Phaser.GameObjects.Ellipse>();
  private readonly breaks = new Set<{ image: Phaser.GameObjects.Image; timer: Phaser.Time.TimerEvent }>();
  private readonly hint?: HTMLElement;
  private readonly sheet?: SpriteSheet;
  private memory: ItemMemory | null = null;

  constructor(private readonly scene: Phaser.Scene, private readonly fighterArt?: FighterArt) {
    this.sheet = createItemSheet(scene);
    if (!scene.textures.exists(TEXTURE_RETRO)) this.createBottleTexture();
    if (!scene.textures.exists(RACKET_FALLBACK)) this.createRacketTexture();
    this.createBlockTextures();
    this.hint = document.getElementById('object-hint') ?? undefined;
    if (this.hint) this.hint.hidden = true;
  }

  /**
   * Reads pickups, throws and breaks from how the objects changed. Call before
   * the fighters are drawn, so the thrower's pose starts in the same frame.
   */
  observe(state: GameState | null): void {
    if (!state) {
      this.memory = null;
      this.clearBreaks();
      return;
    }
    if (this.memory && state.tick < this.memory.tick) this.clearBreaks();
    for (const event of itemTransitions(this.memory, state)) {
      if (event.type === 'break') this.shatter(event.kind, event.x, event.y, event.z);
      else if (event.type === 'expire') this.vanish(event.x, event.y, event.z);
      else this.fighterArt?.play(event.fighter, event.type, state.tick);
    }
    this.memory = rememberItems(state);
  }

  /** Call after the fighters are drawn: a held item follows the drawn hand. */
  draw(state: GameState | null): void {
    const objects = state?.objects ?? [];
    const liveIds = new Set(objects.map(object => object.id));
    for (const [id, sprite] of this.sprites) {
      if (liveIds.has(id)) continue;
      sprite.destroy();
      this.sprites.delete(id);
      this.shadows.get(id)?.destroy();
      this.shadows.delete(id);
      this.fists.get(id)?.destroy();
      this.fists.delete(id);
    }

    for (const object of objects) {
      let sprite = this.sprites.get(object.id);
      if (!sprite) {
        sprite = this.scene.add.image(0, 0, TEXTURE_RETRO).setOrigin(0.5, 0.5);
        this.sprites.set(object.id, sprite);
        this.shadows.set(object.id, this.scene.add.ellipse(0, 0, 11, 3, 0x172536, 0.72));
      }
      const shadow = this.shadows.get(object.id)!;
      const floorX = Math.round(object.x);
      const floorY = Math.round(object.y);
      const holder = object.state === 'held' ? state?.fighters.find(fighter => fighter.id === object.holder) : undefined;
      this.fists.get(object.id)?.setVisible(false);
      sprite.setFlipX(false);

      if (object.state === 'held' && holder) {
        shadow.setVisible(false);
        const hand = this.sheet ? this.fighterArt?.hand(holder.id) : undefined;
        // A thrust points the umbrella straight ahead, whatever the punch frame's wrist does.
        if (hand) this.drawInHand(object, sprite, hand, holder);
        else {
          // Built-in bottle: a fixed offset in front of the holder's torso.
          this.use(sprite, object.kind, 'held', holder.facing < 0 ? 7 : 1);
          sprite.setPosition(Math.round(object.x + holder.facing * 15), Math.round(object.y - holder.z - 25))
            .setAngle(0).setDepth(Math.round(holder.y) + 0.25);
        }
      } else if (object.state === 'airborne') {
        // x/y/z are authoritative snapshot coordinates. The presentation only
        // projects z upward; it never replays or recomputes the flight arc.
        const left = (object.vx ?? 1) < 0;
        const run = this.sheet?.tags.get(`${object.kind}:spin`);
        if (run) {
          const turn = frameAt(run, (state?.tick ?? 0) * 1000 / TICK_RATE, true);
          this.use(sprite, object.kind, 'spin', left ? (run.length - turn) % run.length : turn);
        } else sprite.setAngle(left ? -34 : 34);
        sprite.setPosition(floorX, Math.round(object.y - object.z)).setDepth(floorY + 0.25);
        shadow.setPosition(floorX, floorY + 1).setScale(0.8, 0.65).setDepth(floorY - 0.25).setVisible(true);
      } else {
        // Ground bottles lie across the floor, away from the amber zone posts.
        this.use(sprite, object.kind, 'ground', 0);
        if (!this.sheet) sprite.setAngle(90);
        sprite.setPosition(floorX, floorY - 2).setDepth(floorY + 0.25);
        shadow.setPosition(floorX, floorY + 1).setScale(SHADOW_WIDTH[object.kind], 0.75)
          .setDepth(floorY - 0.25).setVisible(true);
      }
      const shown = itemShown(object, state!.tick);
      sprite.setVisible(shown);
      if (!shown) this.fists.get(object.id)?.setVisible(false);
    }

    if (this.hint) this.hint.hidden = !objects.length || state?.phase !== 'fighting';
  }

  diagnostics(state: GameState | null): ObjectDrawDiagnostic[] {
    return (state?.objects ?? []).map(object => {
      const sprite = this.sprites.get(object.id);
      return {
        id: object.id, state: object.state, x: object.x, y: object.y, z: object.z,
        screenX: sprite?.x ?? 0, screenY: sprite?.y ?? 0, visible: sprite?.visible ?? false,
        texture: sprite?.texture.key ?? '',
      };
    });
  }

  destroy(): void {
    for (const sprite of this.sprites.values()) sprite.destroy();
    for (const fist of this.fists.values()) fist.destroy();
    for (const shadow of this.shadows.values()) shadow.destroy();
    this.sprites.clear();
    this.fists.clear();
    this.shadows.clear();
    this.clearBreaks();
    this.memory = null;
    if (this.hint) this.hint.hidden = true;
  }

  private frame(kind: SimObject['kind'], state: ItemState, index: number): SheetFrame | undefined {
    return this.sheet?.tags.get(`${kind}:${state}`)?.[index];
  }

  /** Sheet texture anchored at its grip; without a sheet the built-in bottle stays. */
  private use(image: Phaser.GameObjects.Image, kind: SimObject['kind'], state: ItemState, index: number): void {
    const frame = this.frame(kind, state, index);
    if (!frame) {
      image.setTexture(fallbackKey(kind)).setOrigin(0.5, 0.5).setScale(1).setAngle(0);
      return;
    }
    const grip = frame.grip ?? { x: frame.w / 2, y: frame.h / 2 };
    image.setTexture(itemKey(kind, state, index)).setOrigin(grip.x / frame.w, grip.y / frame.h)
      .setScale(SHEET_SCALE).setAngle(0);
  }

  private drawInHand(object: SimObject, sprite: Phaser.GameObjects.Image, hand: HandPlacement,
    holder: Pick<Fighter, 'facing' | 'attackMove'>): void {
    // The rotations are drawn, so the light stays on the same side in both facings.
    const turns = this.sheet!.tags.get(`${object.kind}:held`)!.length;
    const upright = HELD_UPRIGHT.has(object.kind);
    const angle = upright ? 0 : holder.attackMove === 'poke' ? holder.facing * 90 : hand.angle;
    this.use(sprite, object.kind, 'held', ((Math.round(angle / (360 / turns)) % turns) + turns) % turns);
    // An upright item is mirrored, so a chair's back stays on the holder's side.
    sprite.setFlipX(upright && holder.facing < 0);
    const fighter = hand.sprite;
    sprite.setPosition(hand.x, hand.y).setDepth(fighter.depth + (hand.front ? 0.25 : -0.1));
    if (!hand.front) return;
    const key = this.fistTexture(hand);
    if (!key) return;
    let fist = this.fists.get(object.id);
    if (!fist) {
      fist = this.scene.add.image(0, 0, key);
      this.fists.set(object.id, fist);
    }
    fist.setTexture(key).setPosition(hand.x, hand.y).setScale(fighter.scaleX, fighter.scaleY)
      .setFlipX(fighter.flipX).setDepth(fighter.depth + 0.3).setAlpha(fighter.alpha).setVisible(true);
    // Hit flashes and knockout shading cover the fingers too.
    fist.clearTint();
    if (fighter.isTinted) {
      if (fighter.tintFill) fist.setTintFill(fighter.tintTopLeft);
      else fist.setTint(fighter.tintTopLeft);
    }
  }

  private fistTexture(hand: HandPlacement): string | undefined {
    const key = `${hand.texture}-fist`;
    if (this.scene.textures.exists(key)) return key;
    const size = FIST_RADIUS * 2;
    const texture = this.scene.textures.createCanvas(key, size, size);
    if (!texture) return undefined;
    const source = this.scene.textures.get(hand.texture).getSourceImage() as HTMLCanvasElement;
    texture.context.drawImage(source, hand.px - FIST_RADIUS, hand.py - FIST_RADIUS, size, size, 0, 0, size, size);
    const pixels = texture.context.getImageData(0, 0, size, size);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      if ((x + 0.5 - FIST_RADIUS) ** 2 + (y + 0.5 - FIST_RADIUS) ** 2 > FIST_RADIUS ** 2) pixels.data[(y * size + x) * 4 + 3] = 0;
    }
    texture.context.putImageData(pixels, 0, 0);
    texture.refresh();
    return key;
  }

  private shatter(kind: SimObject['kind'], x: number, y: number, z: number): void {
    const run = this.sheet?.tags.get(`${kind}:break`);
    if (!run) return;
    this.playOnce('item-break', run, x, y, z, (image, index) => this.use(image, kind, 'break', index));
  }

  private vanish(x: number, y: number, z: number): void {
    const run = this.sheet?.tags.get(VANISH_TAG);
    if (!run) return;
    this.playOnce('item-expire', run, x, y, z, (image, index) => {
      const frame = run[index]!;
      const grip = frame.grip ?? { x: frame.w / 2, y: frame.h / 2 };
      image.setTexture(vanishKey(index)).setOrigin(grip.x / frame.w, grip.y / frame.h).setScale(SHEET_SCALE);
    });
  }

  /** Plays an effect where an item was, then removes it. */
  private playOnce(name: string, run: readonly SheetFrame[], x: number, y: number, z: number,
    show: (image: Phaser.GameObjects.Image, index: number) => void): void {
    const image = this.scene.add.image(Math.round(x), Math.round(y - z), TEXTURE_RETRO)
      .setDepth(Math.round(y) + 0.35).setName(name);
    let index = 0;
    show(image, index);
    const effect = {
      image,
      timer: this.scene.time.addEvent({
        delay: run[0]!.duration,
        repeat: run.length - 1,
        callback: () => {
          if (++index < run.length) {
            show(image, index);
            return;
          }
          image.destroy();
          this.breaks.delete(effect);
        },
      }),
    };
    this.breaks.add(effect);
  }

  private clearBreaks(): void {
    for (const { image, timer } of this.breaks) {
      timer.remove(false);
      image.destroy();
    }
    this.breaks.clear();
  }

  private createBlockTextures(): void {
    for (const [kind, blocks] of Object.entries(FALLBACK_BLOCKS) as [SimObject['kind'], readonly (readonly number[])[]][]) {
      if (this.scene.textures.exists(fallbackKey(kind))) continue;
      const graphics = this.scene.make.graphics({ x: 0, y: 0 });
      // A dark outline first, then the colours on top.
      for (const [x, y, w, h] of blocks) graphics.fillStyle(0x182b31, 1).fillRect(x! - 1, y! - 1, w! + 2, h! + 2);
      for (const [x, y, w, h, colour] of blocks) graphics.fillStyle(colour!, 1).fillRect(x!, y!, w!, h!);
      graphics.generateTexture(fallbackKey(kind), 20, 20);
      graphics.destroy();
    }
  }

  /** Stand-in for a missing sheet: a strung oval on a handle. */
  private createRacketTexture(): void {
    const graphics = this.scene.make.graphics({ x: 0, y: 0 });
    graphics.fillStyle(0x182b31, 1).fillEllipse(10, 7, 14, 14).fillRect(8, 12, 4, 8);
    graphics.fillStyle(0xf17358, 1).fillEllipse(10, 7, 11, 11).fillRect(9, 13, 2, 6);
    graphics.fillStyle(0xfff4cf, 1).fillEllipse(10, 7, 8, 8);
    graphics.lineStyle(1, 0x6f8a8a, 1).lineBetween(8, 4, 8, 10).lineBetween(12, 4, 12, 10).lineBetween(7, 7, 13, 7);
    graphics.generateTexture(RACKET_FALLBACK, 20, 20);
    graphics.destroy();
  }

  private createBottleTexture(): void {
    const graphics = this.scene.make.graphics({ x: 0, y: 0 });
    const outline = 0x182b31;
    const glass = 0x3e8c7f;
    const glassLight = 0x91d8bc;
    const label = 0xffe39a;
    const cap = 0xf17358;

    // Block-by-block bottle silhouette: dark outline, flared shoulders, neck,
    // bright cap and a cream label remain legible after nearest-neighbor scale.
    graphics.fillStyle(outline, 1).fillRect(7, 1, 6, 3);
    graphics.fillStyle(cap, 1).fillRect(8, 2, 4, 1);
    graphics.fillStyle(outline, 1).fillRect(8, 4, 4, 5);
    graphics.fillStyle(glass, 1).fillRect(9, 5, 2, 3);
    graphics.fillStyle(outline, 1).fillRect(6, 8, 8, 3);
    graphics.fillStyle(outline, 1).fillRect(5, 10, 10, 8);
    graphics.fillStyle(outline, 1).fillRect(6, 17, 8, 2);
    graphics.fillStyle(glass, 1).fillRect(7, 9, 6, 8);
    graphics.fillStyle(glass, 1).fillRect(6, 11, 8, 5);
    graphics.fillStyle(glassLight, 1).fillRect(7, 10, 1, 6);
    graphics.fillStyle(label, 1).fillRect(8, 11, 5, 4);
    graphics.fillStyle(0x41534a, 1).fillRect(9, 12, 3, 1);
    graphics.fillStyle(glass, 1).fillRect(7, 16, 6, 1);
    graphics.generateTexture(TEXTURE_RETRO, 20, 20);
    graphics.destroy();
  }
}
