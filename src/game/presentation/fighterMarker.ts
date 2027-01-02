import Phaser from 'phaser';
import type { Team } from '../simulation/types';

/**
 * Contrast target for the small, persistent player-ID tags on both arena styles.
 * Markers live on the 640x360 logical canvas, so their type is sized for that canvas
 * rather than for DOM text. HUD text keeps its own 14 px minimum.
 */
export const FIGHTER_MARKER_CONTRAST_THRESHOLD = 3;
export const FIGHTER_MARKER_TEXT_SIZE = 12;
export const FIGHTER_MARKER_FACE = 0xfff1b7;
export const FIGHTER_MARKER_OUTLINE = 0x101820;

/** Combat-plane base fills sampled from the unchanged arena SVG backgrounds. */
export const FIGHTER_MARKER_FLOORS = {
  stationClassic: 0x76786f,
  stationRetro: 0x6f7470,
  kkauppaClassic: 0x7d8580,
  kkauppaRetro: 0x727d79,
  meskuRetro: 0x666a64,
  tyovaentaloRetro: 0x7b7784,
  kouluRetro: 0x7b7784,
  sokeritehdasRetro: 0x7c716a,
} as const;

const rgb = (color: number): [number, number, number] => [
  (color >> 16) & 0xff,
  (color >> 8) & 0xff,
  color & 0xff,
];

function luminance(color: number): number {
  const [r, g, b] = rgb(color).map(value => {
    const channel = value / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG relative-luminance contrast ratio, exposed for semantic visual QA. */
export function contrastRatio(first: number, second: number): number {
  const a = luminance(first);
  const b = luminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

export function playerMarkerLabel(playerId: string): string {
  const match = /^P([1-8])$/.exec(playerId);
  if (!match) throw new Error(`Unknown player marker ID: ${playerId}`);
  return match[1];
}

/**
 * Compact two-row fan that keeps a tag close to its fighter's head. The tag is
 * always within about one fighter height of the anchor, so it still reads as
 * belonging to that fighter even in a crowd of eight.
 */
export function fighterMarkerOffset(playerId: string): { x: number; y: number } {
  const index = Number(playerMarkerLabel(playerId)) - 1;
  const column = index % 4;
  const row = Math.floor(index / 4);
  // The second row clears the first by 3 px, so P1/P5 through P4/P8 no longer fuse into one plate.
  return { x: [-27, -9, 9, 27][column], y: row === 0 ? -64 : -81 };
}

export interface FighterMarker {
  face: Phaser.GameObjects.Graphics;
  label: Phaser.GameObjects.Text;
}

/**
 * How each side of a team mode looks on the field. Colour is never the only cue:
 * the sides also differ by outline shape and by letter (A = ally, E = enemy).
 * Blue and orange stay apart under the common colour vision deficiencies.
 */
export const TEAM_MARKS = {
  players: { letter: 'A', colour: 0x8fdcff, shape: 'round' },
  enemies: { letter: 'E', colour: 0xffa24a, shape: 'pointed' },
} as const satisfies Record<Team, { letter: string; colour: number; shape: 'round' | 'pointed' }>;

/**
 * A plate of `width` by `height` around (x, y): rounded corners for the players,
 * pointed ends for the enemies, cream and rounded without a team. Both team
 * shapes stay inside the same box, so the eight-player fan never overlaps more.
 */
/** Size of one numberplate in logical pixels. */
export const FIGHTER_PLATE_SIZE = { width: 18, height: 14 } as const;
/** Depths of a plate's face and its number. The viewer's own plate sits above the others. */
export const FIGHTER_PLATE_DEPTH = { face: 999_999, label: 1_000_000 } as const;
export const HUMAN_FIGHTER_PLATE_DEPTH = { face: 1_000_002, label: 1_000_003 } as const;
export const OWN_FIGHTER_PLATE_DEPTH = { face: 1_000_010, label: 1_000_011 } as const;

/** Bot plates lowest, human plates above them, the viewer's own plate topmost. */
export function fighterPlateDepth(plate: { bot: boolean; own: boolean }): { face: number; label: number } {
  if (plate.own) return OWN_FIGHTER_PLATE_DEPTH;
  return plate.bot ? FIGHTER_PLATE_DEPTH : HUMAN_FIGHTER_PLATE_DEPTH;
}

export function paintFighterMarkerFace(
  face: Phaser.GameObjects.Graphics, team?: Team, x = 0, y = 0,
  width: number = FIGHTER_PLATE_SIZE.width, height: number = FIGHTER_PLATE_SIZE.height,
): void {
  const mark = team && TEAM_MARKS[team];
  const left = x - width / 2, top = y - height / 2;
  face.fillStyle(mark ? mark.colour : FIGHTER_MARKER_FACE, 1).lineStyle(1, FIGHTER_MARKER_OUTLINE, 1);
  if (mark?.shape !== 'pointed') {
    const radius = mark ? 5 : 2;
    face.fillRoundedRect(left, top, width, height, radius).strokeRoundedRect(left, top, width, height, radius);
    return;
  }
  const tip = 4, right = left + width, bottom = top + height;
  const points = [
    { x: left, y }, { x: left + tip, y: top }, { x: right - tip, y: top },
    { x: right, y }, { x: right - tip, y: bottom }, { x: left + tip, y: bottom },
  ] as Phaser.Math.Vector2[];
  face.fillPoints(points, true).strokePoints(points, true);
}

/**
 * Small cream numberplate with an ink outline. Each marker is tied to the stable
 * player ID, not the fighter's palette or animation state. `label` remains a
 * standalone Text object so StationScene's existing `koMarkers` read API stays
 * compatible while its visibility becomes persistent.
 */
export function createFighterMarker(scene: Phaser.Scene, playerId: string): FighterMarker {
  const face = scene.add.graphics();
  paintFighterMarkerFace(face);
  const label = scene.add.text(0, 0, `P${playerMarkerLabel(playerId)}`, {
    fontFamily: 'monospace',
    fontSize: `${FIGHTER_MARKER_TEXT_SIZE}px`,
    fontStyle: 'bold',
    color: '#101820',
    align: 'center',
  }).setOrigin(0.5).setName(`fighter-marker-${playerId}`).setDepth(FIGHTER_PLATE_DEPTH.label);
  face.setName(`fighter-marker-face-${playerId}`).setDepth(FIGHTER_PLATE_DEPTH.face);
  return { face, label };
}

/** Diagnostic data for browser semantic checks; it does not affect presentation state. */
export function fighterMarkerDiagnostics(markers: ReadonlyMap<string, FighterMarker>): Array<{
  id: string;
  label: string;
  visible: boolean;
  alpha: number;
  fontSize: number;
  x: number;
  y: number;
}> {
  return Array.from(markers, ([id, marker]) => {
    const label = marker.label;
    return {
      id,
      label: label.text,
      visible: marker.face.visible && label.visible,
      alpha: label.alpha,
      fontSize: Number.parseFloat(String(label.style.fontSize)),
      x: label.x,
      y: label.y,
    };
  });
}
