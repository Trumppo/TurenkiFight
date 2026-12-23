/**
 * Layered pixel backdrop for the Turenki station, drawn over the SVG backdrop.
 * If any layer is missing, nothing is added and the SVG stays visible.
 */
import type Phaser from 'phaser';
import { pixelArtEnabled } from './fighterArt';
import { publicAssetUrl } from './visualAssets';
import { VIEWPORT } from './viewport';

/** Back to front, all behind the arena overlays. 640x360 PNGs, one texel per render pixel. */
export const STATION_LAYERS = [
  { name: 'sky', depth: -99.5 },
  { name: 'clouds', depth: -99.4 },
  { name: 'far', depth: -99.3 },
  { name: 'station', depth: -99.2 },
  { name: 'platform', depth: -99.1 },
] as const;
export const stationLayerPath = (name: string) => `assets/station/pixel/${name}.png`;
const key = (name: string) => `station-layer-${name}`;
/** The cloud layer moves one texel this often. */
const DRIFT_TICKS = 20;

export function preloadStationLayers(scene: Phaser.Scene): void {
  if (!pixelArtEnabled(window.location.search)) return;
  for (const { name } of STATION_LAYERS) {
    scene.load.image(key(name), publicAssetUrl(import.meta.env.BASE_URL, stationLayerPath(name)));
  }
}

export class StationLayers {
  private readonly images: Phaser.GameObjects.Image[] = [];
  private readonly clouds: Phaser.GameObjects.Image[] = [];

  constructor(scene: Phaser.Scene) {
    if (!STATION_LAYERS.every(({ name }) => scene.textures.exists(key(name)))) return;
    const add = (name: string, depth: number) => {
      const image = scene.add.image(0, 0, key(name)).setOrigin(0, 0)
        .setDisplaySize(VIEWPORT.logicalWidth, VIEWPORT.logicalHeight).setDepth(depth).setName(key(name));
      this.images.push(image);
      return image;
    };
    for (const { name, depth } of STATION_LAYERS) {
      const image = add(name, depth);
      // A second copy fills the gap the drifting one leaves behind.
      if (name === 'clouds') this.clouds.push(image, add(name, depth));
    }
    this.update(0, true);
  }

  update(tick: number, reducedMotion: boolean): void {
    if (!this.clouds.length) return;
    const offset = reducedMotion ? 0 : (Math.floor(tick / DRIFT_TICKS) % 640) * VIEWPORT.logicalWidth / 640;
    this.clouds[0].setX(-offset);
    this.clouds[1].setX(VIEWPORT.logicalWidth - offset);
  }

  setVisible(visible: boolean): void {
    for (const image of this.images) image.setVisible(visible);
  }
}
