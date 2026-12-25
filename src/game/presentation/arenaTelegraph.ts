import Phaser from 'phaser';
import {
  activeHazard, hazardActiveStart, hazardPhaseAt, hazardWarningStart, isHazardDamageTick, isInsideHazardBand,
  type ArenaHazard, type ArenaRuleId,
} from '../simulation/arenas';
import { TICK_RATE } from '../simulation/step';
import { isInsideZone, isZoneDamageTick } from '../simulation/zone';
import { matchTick } from '../simulation/matchTick';
import type { ArenaId, Fighter, GameState } from '../simulation/types';
import type { HazardPhase } from '../simulation/arenas';
import type { AudioCue } from './audio/cueBridge';
import { publicAssetUrl } from './visualAssets';
import { VIEWPORT } from './viewport';

/** What one arena's event looks and sounds like. The rules hold the rest. */
type EventSkin = {
  readonly place: string;
  /** The word before the countdown. */
  readonly coming: string;
  readonly warningCue: AudioCue;
  readonly activeCue: AudioCue | null;
  /** The shelf is a fixed prop, so its place stays marked between events. */
  readonly alwaysMarked: boolean;
  /** What crosses the arena, right to left; frames are swapped as it goes. */
  readonly art: { readonly frames: readonly string[]; readonly feetY: number; readonly depth: number } | null;
};

export const EVENT_SKINS: Readonly<Record<ArenaRuleId, EventSkin>> = {
  station: {
    place: 'TRACK EDGE', coming: 'TRAIN', warningCue: 'train-horn', activeCue: 'train-pass', alwaysMarked: false,
    // Behind every fighter: the track runs between the station and the platform.
    art: { frames: ['train'], feetY: 126, depth: 121 },
  },
  tyovaentalo: {
    place: 'DANCE LANE', coming: 'LETKA', warningCue: 'letka-call', activeCue: 'letka-stomp', alwaysMarked: false,
    art: { frames: ['letka-a', 'letka-b'], feetY: 169, depth: 165 },
  },
  mesku: {
    place: 'STREET EDGE', coming: 'MOPEDS', warningCue: 'moped-buzz', activeCue: 'moped-pass', alwaysMarked: false,
    art: { frames: ['mopeds-a', 'mopeds-b'], feetY: 197, depth: 193 },
  },
  koulu: {
    place: 'YARD CROSSING', coming: 'RECESS', warningCue: 'school-bell', activeCue: 'rush-feet', alwaysMarked: false,
    art: { frames: ['rush-a', 'rush-b'], feetY: 180, depth: 176 },
  },
  kkauppa: {
    place: 'SHELF ZONE', coming: 'DROP', warningCue: 'shop-bell', activeCue: null, alwaysMarked: true, art: null,
  },
};

/** The art starts crossing this long before it hurts, so it is seen arriving. */
export const EVENT_LEAD_TICKS = 30;
/** One art texel per render pixel. */
const ART_SCALE = VIEWPORT.logicalWidth / 640;
const artKey = (name: string): string => `arena-event-${name}`;
export const eventArtPath = (name: string): string => `assets/hazards/${name}.png`;

/**
 * Fetched after the scene is up, not in `preload`: the art is first needed
 * well into a match and must not delay the lobby controls.
 */
function loadEventArt(scene: Phaser.Scene): void {
  for (const skin of Object.values(EVENT_SKINS)) {
    for (const name of skin.art?.frames ?? []) {
      if (scene.textures.exists(artKey(name))) continue;
      scene.load.image(artKey(name), publicAssetUrl(import.meta.env.BASE_URL, eventArtPath(name)));
    }
  }
  scene.load.start();
}

/**
 * Left edge of the crossing art at `phaseTick`, or null while nothing crosses.
 * It enters at the right edge and has left at the left one when the event ends.
 */
export function eventArtX(phaseTick: number, hazard: ArenaHazard, width: number, reducedMotion: boolean): number | null {
  const activeStart = hazardActiveStart(hazard);
  // Without motion it simply stands in the middle while it is dangerous.
  if (reducedMotion) return phaseTick >= activeStart ? (VIEWPORT.logicalWidth - width) / 2 : null;
  const start = activeStart - EVENT_LEAD_TICKS;
  if (phaseTick < start) return null;
  const progress = (phaseTick - start) / (hazard.periodTicks - start);
  return Math.round(VIEWPORT.logicalWidth - (VIEWPORT.logicalWidth + width) * progress);
}

/**
 * Read-only arena event presentation. All timing and geometry come from the
 * simulation's arena table and use the same global tick as damage resolution.
 */
export class ArenaTelegraphPresentation {
  private readonly band: Phaser.GameObjects.Graphics;
  private readonly damageEdge: Phaser.GameObjects.Graphics;
  private readonly label: Phaser.GameObjects.Text;
  private lastCueCycle = -1;
  private cueCount = 0;
  private phase: HazardPhase = 'idle';
  private bandVisible = false;
  private warningStart = 0;
  private edgeVisible = false;
  private damageUntilTick = -1;
  private lastActiveCueCycle = -1;
  private art?: Phaser.GameObjects.Image;
  private artName: string | null = null;

  constructor(private readonly scene: Phaser.Scene, private readonly playCue: (cue: AudioCue) => void) {
    // The marking sits just above the composite backdrop but below fighters,
    // shadows and the mode-zone overlay. Integer drawing keeps it pixel crisp.
    this.band = scene.add.graphics().setDepth(123).setVisible(false);
    // In world coordinates, which are the logical viewport: the zoomed camera
    // would push a screen-sized frame out of sight.
    this.damageEdge = scene.add.graphics().setDepth(1_000_000).setVisible(false);
    this.label = scene.add.text(270, 160, '', {
      fontFamily: 'monospace', fontSize: '10px', fontStyle: 'bold',
      color: '#e8c786', backgroundColor: '#172536',
      padding: { x: 4, y: 3 }, stroke: '#101820', strokeThickness: 2,
    }).setOrigin(0, 0).setScrollFactor(0).setDepth(10_001).setVisible(false);
    loadEventArt(scene);
  }

  /** Tick of the current match; an omitted arena is the station, `false` means events are off. */
  update(tick: number, fighting: boolean, arena?: ArenaId, hazards?: false): void {
    const hazard = activeHazard({ arena, hazards });
    const skin = EVENT_SKINS[arena ?? 'station'];
    const reducedMotion = typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.phase = fighting ? hazardPhaseAt(tick, hazard) : 'idle';
    this.bandVisible = fighting && !!hazard && (skin.alwaysMarked || this.phase !== 'idle');
    this.warningStart = hazard ? hazardWarningStart(hazard) : 0;
    this.band.clear().setVisible(this.bandVisible);
    this.label.setVisible(this.bandVisible);
    // Top centre, clear of the fighters' tags; the shelf's stays where it was.
    if (skin.art) this.label.setOrigin(0.5, 0).setPosition(320, 93);
    else this.label.setOrigin(0, 0).setPosition(270, 160);
    if (!fighting) {
      this.lastCueCycle = -1;
      this.lastActiveCueCycle = -1;
      this.damageUntilTick = -1;
    }
    this.drawArt(tick, fighting ? hazard : null, skin, reducedMotion);

    if (this.bandVisible && hazard) {
      const phaseTick = tick % hazard.periodTicks;
      const pulse = reducedMotion || Math.floor(phaseTick / 8) % 2 === 0;
      const active = this.phase === 'active';
      const warning = this.phase === 'warning';
      const color = active ? 0xf35445 : warning ? 0xffb52e : 0xd5aa61;
      const alpha = active ? (pulse ? 0.34 : 0.22) : warning ? (pulse ? 0.3 : 0.15) : 0.095;
      const band = hazard.band;
      const left = 16;
      const width = 352;
      const height = band.maxY - band.minY + 1;
      this.band.fillStyle(color, alpha);
      this.band.fillRect(left, band.minY, width, height);
      this.band.lineStyle(active ? 2 : warning ? 2 : 1, color, active ? 0.98 : warning ? (pulse ? 0.95 : 0.7) : 0.5);
      this.band.strokeRect(left, band.minY, width, height);
      this.band.lineStyle(1, color, active ? 0.65 : warning ? 0.55 : 0.24);
      for (let x = left + 8; x < left + width; x += 16) {
        this.band.beginPath();
        this.band.moveTo(x, band.minY + 2);
        this.band.lineTo(x + 7, band.minY + 9);
        this.band.moveTo(x, band.maxY - 2);
        this.band.lineTo(x + 7, band.maxY - 9);
        this.band.strokePath();
      }

      const iconX = left + 5;
      const iconY = band.minY + 5;
      if (skin.art) {
        // Arrows run the way the danger comes through.
        const shift = reducedMotion ? 0 : Math.floor(phaseTick / 4) % 12;
        const middle = Math.round((band.minY + band.maxY) / 2);
        this.band.lineStyle(2, 0xfff1b7, warning && !pulse ? 0.55 : 0.95);
        for (let x = left + width - 12 - shift; x > left + 6; x -= 48) {
          for (const dx of [0, 8]) {
            this.band.lineBetween(x + dx, middle - 5, x + dx - 5, middle);
            this.band.lineBetween(x + dx - 5, middle, x + dx, middle + 5);
          }
        }
      } else {
        // A small, static shelf pictogram makes the warning read as an arena
        // prop/location rather than another moving mode boundary.
        this.band.fillStyle(0x172536, 0.94).fillRect(iconX, iconY, 27, 22);
        this.band.lineStyle(2, 0xffd887, active ? 1 : 0.95);
        this.band.lineBetween(iconX + 4, iconY + 5, iconX + 23, iconY + 5);
        this.band.lineBetween(iconX + 6, iconY + 5, iconX + 6, iconY + 18);
        this.band.lineBetween(iconX + 21, iconY + 5, iconX + 21, iconY + 18);
        this.band.lineBetween(iconX + 5, iconY + 11, iconX + 22, iconY + 11);
        this.band.lineBetween(iconX + 5, iconY + 17, iconX + 22, iconY + 17);
      }

      const warningSeconds = Math.ceil((hazard.periodTicks - hazard.activeTicks - phaseTick) / TICK_RATE);
      this.label.setText(warning
        ? `ARENA: ${skin.place} · ${skin.coming} ${warningSeconds}S`
        : active ? `ARENA: ${skin.place} · ACTIVE` : `ARENA: ${skin.place}`)
        .setColor(active ? '#ff8974' : warning ? (pulse ? '#ffe08a' : '#ffbd55') : '#ddc18b')
        .setBackgroundColor(active ? '#522c32' : warning ? '#493b24' : '#172536');

      const cycle = Math.floor(tick / hazard.periodTicks);
      // Each sound exactly once per event, despite repeated render frames.
      if (warning && cycle !== this.lastCueCycle) {
        this.lastCueCycle = cycle;
        this.cueCount++;
        this.playCue(skin.warningCue);
      }
      if (active && skin.activeCue && cycle !== this.lastActiveCueCycle) {
        this.lastActiveCueCycle = cycle;
        this.cueCount++;
        this.playCue(skin.activeCue);
      }
    }

    this.edgeVisible = fighting && tick <= this.damageUntilTick;
    this.damageEdge.clear().setVisible(this.edgeVisible);
    if (this.edgeVisible) {
      this.damageEdge.fillStyle(0xf0443c, 0.22);
      const { logicalWidth: w, logicalHeight: h } = VIEWPORT;
      this.damageEdge.fillRect(0, 0, w, 5);
      this.damageEdge.fillRect(0, h - 5, w, 5);
      this.damageEdge.fillRect(0, 5, 5, h - 10);
      this.damageEdge.fillRect(w - 5, 5, 5, h - 10);
      this.damageEdge.lineStyle(1, 0xff8b72, 0.9);
      this.damageEdge.strokeRect(1, 1, w - 2, h - 2);
    }
  }

  private drawArt(tick: number, hazard: ArenaHazard | null, skin: EventSkin, reducedMotion: boolean): void {
    const art = skin.art;
    this.artName = null;
    if (art && hazard) {
      const phaseTick = tick % hazard.periodTicks;
      const name = art.frames[reducedMotion ? 0 : Math.floor(phaseTick / 8) % art.frames.length]!;
      const key = artKey(name);
      if (this.scene.textures.exists(key)) {
        const width = this.scene.textures.get(key).getSourceImage().width * ART_SCALE;
        const x = eventArtX(phaseTick, hazard, width, reducedMotion);
        if (x !== null) {
          this.art ??= this.scene.add.image(0, 0, key).setOrigin(0, 1).setScale(ART_SCALE).setName('arena-event-art');
          this.art.setTexture(key).setPosition(x, art.feetY).setDepth(art.depth);
          this.artName = name;
        }
      }
    }
    this.art?.setVisible(this.artName !== null);
  }

  /** Highlight a confirmed health loss without changing any authoritative data. */
  notifyDamage(tick: number): void {
    if (Number.isFinite(tick)) this.damageUntilTick = Math.max(this.damageUntilTick, tick + 18);
  }

  diagnostics(): { active: boolean; phase: HazardPhase; bandVisible: boolean; warningStart: number; cueCount: number; damageFeedback: boolean; art: string | null } {
    return {
      art: this.artName,
      active: this.phase === 'warning',
      phase: this.phase,
      bandVisible: this.bandVisible,
      warningStart: this.warningStart,
      cueCount: this.cueCount,
      damageFeedback: this.edgeVisible,
    };
  }

  destroy(): void {
    this.band.destroy();
    this.damageEdge.destroy();
    this.label.destroy();
    this.art?.destroy();
    this.art = undefined;
    this.artName = null;
    this.lastCueCycle = -1;
    this.lastActiveCueCycle = -1;
    this.cueCount = 0;
    this.phase = 'idle';
    this.bandVisible = false;
    this.edgeVisible = false;
    this.damageUntilTick = -1;
  }
}

/**
 * Sparse online snapshots may skip intermediate ticks; look for a simulation
 * damage cadence tick in the observed interval and require both a health loss
 * and a position in/at the hazard band. This is presentation inference only.
 */
export function observedHazardDamage(
  previousTick: number,
  currentTick: number,
  arena: ArenaId | undefined,
  fighting: boolean,
  previousHealth: number,
  currentHealth: number,
  previousY: number,
  currentY: number,
  hazards?: false,
): boolean {
  if (!fighting || currentHealth >= previousHealth) return false;
  const hazard = activeHazard({ arena, hazards });
  if (!hazard || !isInsideHazardBand(previousY, hazard.band) && !isInsideHazardBand(currentY, hazard.band)) return false;
  const start = Math.max(0, Number.isFinite(previousTick) ? previousTick + 1 : currentTick);
  const end = Math.max(start, currentTick);
  for (let tick = start; tick <= end; tick++) if (isHazardDamageTick(tick, hazard)) return true;
  return false;
}

/** Avoid blaming the arena event when an earlier combat/Deathmatch-zone KO won the tick. */
export function hazardDamagePreemptedByKnockout(state: GameState, fighter: Fighter): boolean {
  if (state.events.some(event => event.type === 'Knockout' && event.target === fighter.id)) return true;
  return state.mode === 'deathmatch' && fighter.health === 0 && fighter.koTimer > 0 &&
    isZoneDamageTick(matchTick(state)) && !isInsideZone(fighter.x, matchTick(state));
}
