/**
 * Layered pixel backdrop for the Turenki station, replacing the SVG backdrop.
 * If any layer is missing, nothing is added and the SVG stays visible.
 *
 * The layers are composited into one texture, redrawn only when the clouds
 * move: drawing each as its own full-screen image costs a fifth of the frame
 * rate under software rendering.
 */
import type Phaser from 'phaser';
import { pixelArtEnabled } from './fighterArt';
import { publicAssetUrl } from './visualAssets';
import { VIEWPORT } from './viewport';

/** Back to front. 640x360 PNGs, one texel per render pixel. */
export const STATION_LAYERS = ['sky', 'clouds', 'far', 'station', 'platform'] as const;
export const stationLayerPath = (name: string) => `assets/station/pixel/${name}.png`;
const key = (name: string) => `station-layer-${name}`;
const COMPOSITE_KEY = 'station-layers';
/** Same place as the SVG backdrop, below every arena overlay. */
const DEPTH = -99;
const WIDTH = 640;
const HEIGHT = 360;
/** The cloud layer moves one texel this often. */
const DRIFT_TICKS = 20;

export function preloadStationLayers(scene: Phaser.Scene): void {
  if (!pixelArtEnabled(window.location.search)) return;
  for (const name of STATION_LAYERS) {
    scene.load.image(key(name), publicAssetUrl(import.meta.env.BASE_URL, stationLayerPath(name)));
  }
}

export class StationLayers {
  private texture?: Phaser.Textures.CanvasTexture;
  private image?: Phaser.GameObjects.Image;
  private offset = -1;

  constructor(private readonly scene: Phaser.Scene) {
    if (!STATION_LAYERS.every(name => scene.textures.exists(key(name)))) return;
    this.texture = scene.textures.exists(COMPOSITE_KEY)
      ? scene.textures.get(COMPOSITE_KEY) as Phaser.Textures.CanvasTexture
      : scene.textures.createCanvas(COMPOSITE_KEY, WIDTH, HEIGHT) ?? undefined;
    if (!this.texture) return;
    this.update(0, true);
    this.image = scene.add.image(0, 0, COMPOSITE_KEY).setOrigin(0, 0)
      .setDisplaySize(VIEWPORT.logicalWidth, VIEWPORT.logicalHeight).setDepth(DEPTH).setName(COMPOSITE_KEY);
  }

  /** Whether the layers loaded, so the SVG backdrop under them need not be drawn. */
  get present(): boolean { return this.image !== undefined; }

  update(tick: number, reducedMotion: boolean): void {
    const offset = reducedMotion ? 0 : Math.floor(tick / DRIFT_TICKS) % WIDTH;
    if (!this.texture || offset === this.offset) return;
    this.offset = offset;
    const context = this.texture.context;
    for (const name of STATION_LAYERS) {
      const source = this.scene.textures.get(key(name)).getSourceImage() as HTMLImageElement;
      if (name !== 'clouds') context.drawImage(source, 0, 0);
      else {
        context.drawImage(source, -offset, 0);
        // A second copy fills the gap the drifting one leaves behind.
        context.drawImage(source, WIDTH - offset, 0);
      }
    }
    this.texture.refresh();
  }

  setVisible(visible: boolean): void {
    this.image?.setVisible(visible);
  }
}
