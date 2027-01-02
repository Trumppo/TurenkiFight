import type Phaser from 'phaser';
import type { Fighter, Team } from '../simulation/types';
import { FIGHTER_MARKER_OUTLINE, paintFighterMarkerFace, TEAM_MARKS, type FighterMarker } from './fighterMarker';
import { knockdownTag } from './knockdownPose';

/** Above the floor overlays (zone 122, hazard 123), below every fighter (depth = y >= 124). */
export const TEAM_RING_DEPTH = 123.5;

/** Half axes of the ring in logical pixels; a lying body needs the wider one to stay marked. */
const STANDING = { x: 18, y: 6 };
const LYING = { x: 30, y: 9 };
/** A diamond encloses less than an ellipse of the same axes, so it is drawn a little larger. */
const DIAMOND_SCALE = 1.2;

export interface TeamRingState {
  team: Team;
  lying: boolean;
  /** False for a carried body: it has no floor spot of its own. */
  grounded: boolean;
}

/** A fighter lying on the floor: knocked down, knocked out or thrown. */
export function fighterLyingOnFloor(fighter: Fighter): boolean {
  const tag = knockdownTag(fighter);
  return !!fighter.eliminated || fighter.koTimer > 0 ||
    tag === 'knockdown' || tag === 'down' || tag === 'getup' || tag === 'thrown';
}

/** What the floor mark of a fighter shows; undefined outside team modes. */
export function teamRingState(fighter: Fighter): TeamRingState | undefined {
  if (!fighter.team) return undefined;
  return { team: fighter.team, lying: fighterLyingOnFloor(fighter), grounded: !fighter.carriedBy };
}

interface TeamMark {
  ring: Phaser.GameObjects.Graphics;
  badge: Phaser.GameObjects.Graphics;
  letter: Phaser.GameObjects.Text;
  team: Team;
  lying: boolean;
}

/**
 * The on-field team marks shared by local and online matches: a coloured ring
 * under the feet (round or diamond), a lettered badge at its front and the
 * team colour and shape on the numberplate. Presentation only.
 */
export class TeamFieldMarks {
  private readonly marks = new Map<string, TeamMark>();
  private readonly plates = new Map<string, { face: Phaser.GameObjects.Graphics; team: Team }>();

  constructor(private readonly scene: Phaser.Scene) {}

  update(fighter: Fighter, marker: FighterMarker): void {
    const id = fighter.id;
    const state = teamRingState(fighter);
    this.paintPlate(id, marker.face, state?.team);
    if (!state) {
      this.destroyMark(id);
      return;
    }
    let mark = this.marks.get(id);
    if (!mark) {
      mark = {
        ring: this.scene.add.graphics().setName(`team-ring-${id}`).setDepth(TEAM_RING_DEPTH),
        badge: this.scene.add.graphics().setName(`team-badge-${id}`),
        letter: this.scene.add.text(0, 0, '', {
          fontFamily: 'monospace', fontSize: '10px', fontStyle: 'bold', color: '#101820',
        }).setOrigin(0.5).setName(`team-letter-${id}`),
        team: state.team, lying: state.lying,
      };
      this.marks.set(id, mark);
      this.paintMark(mark, state);
    } else if (mark.team !== state.team || mark.lying !== state.lying) {
      this.paintMark(mark, state);
    }
    const x = Math.round(fighter.x), y = Math.round(fighter.y);
    const badgeY = y + (state.lying ? LYING.y : STANDING.y) + 1;
    mark.ring.setPosition(x, y).setVisible(state.grounded);
    // The badge sits at its own fighter's depth, so the feet never cover it.
    mark.badge.setPosition(x, badgeY).setDepth(y + 0.2).setVisible(state.grounded);
    mark.letter.setPosition(x, badgeY).setDepth(y + 0.21).setVisible(state.grounded);
  }

  forget(id: string): void {
    this.plates.delete(id);
    this.destroyMark(id);
  }

  /** Read-only draw diagnostics for browser checks. */
  diagnostics(): Array<{ id: string; team: Team; letter: string; lying: boolean; visible: boolean; x: number; y: number }> {
    return Array.from(this.marks, ([id, mark]) => ({
      id, team: mark.team, letter: mark.letter.text, lying: mark.lying,
      visible: mark.ring.visible && mark.letter.visible, x: mark.ring.x, y: mark.ring.y,
    }));
  }

  private paintPlate(id: string, face: Phaser.GameObjects.Graphics, team: Team | undefined): void {
    const painted = this.plates.get(id);
    const current = painted?.face === face ? painted.team : undefined;
    if (current === team) return;
    face.clear();
    paintFighterMarkerFace(face, team);
    if (team) this.plates.set(id, { face, team });
    else this.plates.delete(id);
  }

  private paintMark(mark: TeamMark, state: TeamRingState): void {
    mark.team = state.team;
    mark.lying = state.lying;
    const { colour, shape, letter } = TEAM_MARKS[state.team];
    const size = state.lying ? LYING : STANDING;
    mark.ring.clear();
    // An ink edge under the colour keeps the ring readable on every arena floor.
    for (const [width, stroke] of [[4, FIGHTER_MARKER_OUTLINE], [2, colour]] as const) {
      mark.ring.lineStyle(width, stroke, 1);
      if (shape === 'round') mark.ring.strokeEllipse(0, 0, size.x * 2, size.y * 2);
      else {
        const x = size.x * DIAMOND_SCALE, y = size.y * DIAMOND_SCALE;
        mark.ring.strokePoints(
          [{ x: -x, y: 0 }, { x: 0, y: -y }, { x, y: 0 }, { x: 0, y }] as Phaser.Math.Vector2[], true, true);
      }
    }
    mark.badge.clear();
    paintFighterMarkerFace(mark.badge, state.team, 0, 0, 14, 10);
    mark.letter.setText(letter);
  }

  private destroyMark(id: string): void {
    const mark = this.marks.get(id);
    if (!mark) return;
    mark.ring.destroy();
    mark.badge.destroy();
    mark.letter.destroy();
    this.marks.delete(id);
  }
}
