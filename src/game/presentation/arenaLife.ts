/**
 * ARENA-LIFE-STATION: now and then a pigeon visits the station roof. Purely
 * decorative: it is a function of the match tick, lies behind everything that
 * takes part in a fight, and reads and changes no simulation state.
 */
import type Phaser from 'phaser';
import { publicAssetUrl } from './visualAssets';
import { VIEWPORT } from './viewport';

/** One visit per this many ticks (50 s). */
export const PIGEON_PERIOD_TICKS = 3000;
/** The first visit starts this far into a match. */
export const PIGEON_FIRST_TICK = 600;
export const PIGEON_FLIGHT_TICKS = 90;
export const PIGEON_STAY_TICKS = 540;
export const PIGEON_VISIT_TICKS = PIGEON_STAY_TICKS + 2 * PIGEON_FLIGHT_TICKS;

/** Feet on the main roof ridge, in backdrop art pixels (640x360), well above the fighting floor. */
export const PIGEON_PERCH = { x: 124, y: 71 } as const;
/** Frame order in `pigeon.png`. */
export const PIGEON_FRAME = { sit: 0, look: 1, peck: 2, up: 3, down: 4 } as const;
export const PIGEON_ART_PATH = 'assets/station/pixel/pigeon.png';
export const PIGEON_ART_SIZE = { width: 16, height: 14 } as const;

const KEY = 'arena-life-pigeon';
/** Just above the station layers, below every overlay, hazard, item and fighter. */
export const PIGEON_DEPTH = -98;
const ART_SCALE = VIEWPORT.logicalWidth / 640;

export type PigeonPose = { x: number; y: number; frame: number };

const STILL: PigeonPose = { ...PIGEON_PERCH, frame: PIGEON_FRAME.sit };

/** What the perched bird does, by ticks since it landed. */
function perchedFrame(tick: number): number {
  const within = (from: number, to: number) => tick >= from && tick < to;
  if (within(120, 135) || within(150, 165) || within(330, 345)) return PIGEON_FRAME.peck;
  if (within(220, 300) || within(440, 480)) return PIGEON_FRAME.look;
  return PIGEON_FRAME.sit;
}

/**
 * Where the pigeon is at a match tick, in art pixels, or null while it is away.
 * Without motion it just sits on its roof the whole time.
 */
export function pigeonAt(matchTick: number, motion: boolean): PigeonPose | null {
  if (!motion) return STILL;
  if (!Number.isFinite(matchTick) || matchTick < PIGEON_FIRST_TICK) return null;
  const visit = Math.floor(matchTick - PIGEON_FIRST_TICK) % PIGEON_PERIOD_TICKS;
  if (visit >= PIGEON_VISIT_TICKS) return null;
  const perched = visit - PIGEON_FLIGHT_TICKS;
  if (perched >= 0 && perched < PIGEON_STAY_TICKS) return { ...PIGEON_PERCH, frame: perchedFrame(perched) };
  const frame = Math.floor(visit / 8) % 2 ? PIGEON_FRAME.down : PIGEON_FRAME.up;
  if (perched < 0) {
    // In from the left edge, levelling out onto the ridge.
    const left = 1 - visit / PIGEON_FLIGHT_TICKS;
    return { x: Math.round(PIGEON_PERCH.x - 140 * left), y: Math.round(PIGEON_PERCH.y - 40 * left * left), frame };
  }
  // Off again, climbing out over the top edge.
  const gone = (perched - PIGEON_STAY_TICKS) / PIGEON_FLIGHT_TICKS;
  return { x: Math.round(PIGEON_PERCH.x + 100 * gone), y: Math.round(PIGEON_PERCH.y - 90 * gone * gone), frame };
}

export class ArenaLifePresentation {
  private image?: Phaser.GameObjects.Image;

  /** Loads its own art after the scene is up; without the file nothing is ever drawn. */
  constructor(private readonly scene: Phaser.Scene) {
    if (scene.textures.exists(KEY)) return;
    scene.load.spritesheet(KEY, publicAssetUrl(import.meta.env.BASE_URL, PIGEON_ART_PATH),
      { frameWidth: PIGEON_ART_SIZE.width, frameHeight: PIGEON_ART_SIZE.height });
    scene.load.start();
  }

  /** `shown` is false outside a running station match; `motion` false keeps it still. */
  update(matchTick: number, shown: boolean, motion: boolean): void {
    const pose = shown ? pigeonAt(matchTick, motion) : null;
    if (!pose || !this.scene.textures.exists(KEY)) {
      this.image?.setVisible(false);
      return;
    }
    this.image ??= this.scene.add.image(0, 0, KEY, 0).setOrigin(0.5, 1).setScale(ART_SCALE)
      .setDepth(PIGEON_DEPTH).setName('arena-life-pigeon');
    this.image.setVisible(true).setFrame(pose.frame).setPosition(pose.x * ART_SCALE, pose.y * ART_SCALE);
  }

  /** Read-only, for browser checks. Position is in art pixels. */
  diagnostics(): PigeonPose | null {
    if (!this.image?.visible) return null;
    return {
      x: Math.round(this.image.x / ART_SCALE), y: Math.round(this.image.y / ART_SCALE),
      frame: Number(this.image.frame.name),
    };
  }

  destroy(): void {
    this.image?.destroy();
    this.image = undefined;
  }
}
