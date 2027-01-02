import type Phaser from 'phaser';
import type { Fighter } from '../simulation/types';
import { FIGHTER_MARKER_FACE, FIGHTER_MARKER_OUTLINE } from './fighterMarker';
import { fighterLyingOnFloor } from './teamMarker';

/** Above the floor overlays (zone 122, hazard 123), below every fighter (depth = y >= 124). */
export const FOOT_RING_DEPTH = 123.4;

/** Half axes in logical pixels; a lying body gets the wider ring, as the team ring does. */
const STANDING = { x: 15, y: 5 };
const LYING = { x: 27, y: 8 };

/**
 * A pale ring under the feet of each free-for-all fighter. A fighter standing
 * behind a neighbour keeps a visible ground spot, so its feet can still be
 * matched to its numberplate. Team modes keep their own floor rings and carried
 * bodies have no spot of their own, so neither gets one here. Presentation only.
 */
export class FootRings {
  private readonly rings = new Map<string, { ring: Phaser.GameObjects.Graphics; lying?: boolean }>();

  constructor(private readonly scene: Phaser.Scene) {}

  update(fighter: Fighter): void {
    if (fighter.team || fighter.carriedBy) {
      this.forget(fighter.id);
      return;
    }
    let entry = this.rings.get(fighter.id);
    if (!entry) {
      entry = { ring: this.scene.add.graphics().setName(`foot-ring-${fighter.id}`).setDepth(FOOT_RING_DEPTH) };
      this.rings.set(fighter.id, entry);
    }
    const lying = fighterLyingOnFloor(fighter);
    if (entry.lying !== lying) {
      entry.lying = lying;
      paintFootRing(entry.ring, lying ? LYING : STANDING);
    }
    entry.ring.setPosition(Math.round(fighter.x), Math.round(fighter.y));
  }

  forget(id: string): void {
    const entry = this.rings.get(id);
    if (!entry) return;
    entry.ring.destroy();
    this.rings.delete(id);
  }

  /** Read-only draw diagnostics for browser checks. */
  diagnostics(): Array<{ id: string; lying: boolean; visible: boolean; x: number; y: number }> {
    return Array.from(this.rings, ([id, entry]) => ({
      id, lying: !!entry.lying, visible: entry.ring.visible, x: entry.ring.x, y: entry.ring.y,
    }));
  }
}

function paintFootRing(ring: Phaser.GameObjects.Graphics, size: { x: number; y: number }): void {
  ring.clear();
  // Ink edge under the pale line keeps the ring visible on every arena floor.
  for (const [width, stroke] of [[3, FIGHTER_MARKER_OUTLINE], [1, FIGHTER_MARKER_FACE]] as const) {
    ring.lineStyle(width, stroke, 1).strokeEllipse(0, 0, size.x * 2, size.y * 2);
  }
}
