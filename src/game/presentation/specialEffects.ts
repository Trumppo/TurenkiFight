/**
 * What a special move looks like beyond the fighter's own frames, the daze
 * marks of a whistled fighter and the "ready" star. Drawn from the state alone,
 * so it freezes with hit stop and reads the same from an online snapshot.
 * Read-only.
 */
import type Phaser from 'phaser';
import { isDazed, isSpecialMove, isSpecialReady, SPECIALS, type SpecialRule } from '../simulation/specials';
import type { Fighter, GameState, SpecialMove } from '../simulation/types';
import { staticEffects } from './impactEffects';
import type { EffectsLevel } from './effectsSettings';

export type SpecialPhase = 'windup' | 'active' | 'recovery';

/** The move a fighter is performing and how far it has run, in ticks. */
export function specialProgress(fighter: Pick<Fighter, 'attackMove' | 'attackFrames'>):
  { move: SpecialMove; rule: SpecialRule; elapsed: number; phase: SpecialPhase } | undefined {
  const move = fighter.attackMove;
  if (!isSpecialMove(move)) return undefined;
  const rule = SPECIALS[move];
  const elapsed = rule.startup + rule.active + rule.recovery - fighter.attackFrames;
  const phase = elapsed < rule.startup ? 'windup' : elapsed < rule.startup + rule.active ? 'active' : 'recovery';
  return { move, rule, elapsed, phase };
}

/** The coat spin turns the fighter around every few ticks. */
const SPIN_TURN_TICKS = 4;
export function spinFacing(fighter: Fighter): Fighter['facing'] | undefined {
  const progress = specialProgress(fighter);
  if (progress?.move !== 'spin' || progress.phase !== 'active') return undefined;
  const turned = Math.floor((progress.elapsed - progress.rule.startup) / SPIN_TURN_TICKS) % 2 === 1;
  return turned ? (fighter.facing === 1 ? -1 : 1) : fighter.facing;
}

/** How long the quake's ring keeps spreading after the slam. */
const RING_TICKS = 16;

type Graphics = Phaser.GameObjects.Graphics;

const ellipse = (g: Graphics, colour: number, alpha: number, width: number, x: number, y: number, rx: number, ry: number): void => {
  g.lineStyle(width, colour, alpha).strokeEllipse(x, y, rx * 2, ry * 2);
};
/** Part of an ellipse; angles in radians, 0 to the right, clockwise. */
function sweep(g: Graphics, colour: number, alpha: number, width: number, x: number, y: number, rx: number, ry: number,
  from: number, to: number): void {
  g.lineStyle(width, colour, alpha).beginPath();
  for (let step = 0; step <= 10; step++) {
    const angle = from + (to - from) * step / 10;
    const px = x + Math.cos(angle) * rx, py = y + Math.sin(angle) * ry;
    if (step) g.lineTo(px, py);
    else g.moveTo(px, py);
  }
  g.strokePath();
}
const puff = (g: Graphics, x: number, y: number, size: number, alpha: number): void => {
  g.fillStyle(0xe8dab5, alpha).fillRect(Math.round(x - size / 2), Math.round(y - size / 2), size, size);
};

function drawMove(ground: Graphics, air: Graphics, fighter: Fighter, still: boolean): void {
  const progress = specialProgress(fighter);
  if (!progress) return;
  const { move, rule, elapsed, phase } = progress;
  const side = fighter.facing;
  const x = Math.round(fighter.x), y = Math.round(fighter.y), feet = y - Math.round(fighter.z);
  const since = elapsed - rule.startup;
  // Reduced motion and effects off: only the area the move covers, standing still.
  if (still) {
    if (phase !== 'active') return;
    ellipse(ground, 0xfff1b7, 0.7, 1, x + side * (rule.reach - rule.behind) / 2, y, (rule.reach + rule.behind) / 2, rule.depth / 2);
    return;
  }
  // The wind-up shows where an area move will land.
  if (phase === 'windup' && rule.behind >= 40) ellipse(ground, 0xfff1b7, 0.45, 1, x, y, rule.reach, rule.depth);
  switch (move) {
    case 'spin': {
      if (phase !== 'active') break;
      const turn = since * 0.8;
      for (const [start, colour] of [[turn, 0xff7a6a], [turn + Math.PI, 0xfff1b7]] as const) {
        sweep(air, colour, 0.85, 3, x, feet - 22, rule.reach - 4, 11, start, start + 2.2);
        sweep(ground, colour, 0.5, 2, x, y, rule.reach, rule.depth * 0.6, start + 0.6, start + 2.4);
      }
      break;
    }
    case 'pounce': {
      if (phase !== 'active' || fighter.z <= 0) break;
      const falling = fighter.vz <= 0;
      for (const offset of [-8, 0, 8]) {
        air.lineStyle(2, falling ? 0xffd35a : 0xdff1ff, 0.75).lineBetween(
          x - side * 14 + offset * side, feet - 26 + offset, x - side * 30 + offset * side, feet - (falling ? 40 : 12) + offset);
      }
      break;
    }
    case 'quake': {
      if (since < 0 || since >= RING_TICKS) break;
      const spread = 0.25 + 0.75 * since / RING_TICKS, fade = 1 - since / RING_TICKS;
      ellipse(ground, 0xfff1b7, fade, 3, x, y, rule.reach * spread, rule.depth * spread);
      ellipse(ground, 0x8a6a48, fade, 2, x, y + 1, rule.reach * spread * 0.75, rule.depth * spread * 0.75);
      for (let i = 0; i < 10; i++) {
        const angle = i * Math.PI / 5 + 0.3;
        puff(air, x + Math.cos(angle) * rule.reach * spread, y + Math.sin(angle) * rule.depth * spread - since * (i % 3) * 0.6,
          4 + i % 3, fade);
      }
      break;
    }
    case 'staff': {
      if (since < 0 || since >= rule.active + 6) break;
      const end = Math.min(1, (since + 1) / rule.active);
      const from = side > 0 ? -2.2 : Math.PI + 2.2, to = side > 0 ? -2.2 + 3 * end : Math.PI + 2.2 - 3 * end;
      sweep(air, 0xffe0a0, 0.9 * (1 - Math.max(0, since - rule.active) / 6), 3, x + side * 8, feet - 24, rule.reach - 12, 24, from, to);
      sweep(air, 0xffffff, 0.5, 1, x + side * 8, feet - 24, rule.reach - 6, 28, from, to);
      break;
    }
    case 'whistle': {
      if (since < 0 || since >= 18) break;
      for (let ring = 0; ring < 3; ring++) {
        const age = since - ring * 4;
        if (age < 0 || age >= 12) continue;
        const spread = 0.2 + 0.8 * age / 12;
        ellipse(air, 0xffe86a, 1 - age / 14, 2, x, y - 26, rule.reach * spread, (rule.depth + 6) * spread);
      }
      break;
    }
    case 'handbag': {
      if (phase !== 'active') break;
      const turn = since * 0.52 * side;
      sweep(air, 0xff8fb0, 0.85, 3, x + side * 4, feet - 30, 24, 18, turn, turn + 2.4 * side);
      for (const back of [10, 20]) puff(ground, x - side * back, y - 2, 4, 0.7);
      break;
    }
    case 'slide': {
      if (phase !== 'active') break;
      for (let i = 0; i < 4; i++) puff(air, x - side * (16 + i * 9), y - 3 - (since + i) % 3 * 2, 7 - i, 0.85 - i * 0.15);
      air.lineStyle(1, 0xffffff, 0.7).lineBetween(x - side * 20, y - 14, x - side * 44, y - 14);
      break;
    }
    case 'rush': {
      if (phase === 'windup') { puff(ground, x - side * 8, y - 2, 4 + elapsed % 3, 0.8); break; }
      if (phase !== 'active') break;
      for (let i = 0; i < 4; i++) {
        const lineY = feet - 10 - i * 11, length = 18 + (since + i * 3) % 12;
        air.lineStyle(2, 0xdff1ff, 0.7).lineBetween(x - side * 18, lineY, x - side * (18 + length), lineY);
      }
      sweep(air, 0xffffff, 0.8, 2, x + side * 16, feet - 24, 10, 22, side > 0 ? -1.2 : Math.PI - 1.2, side > 0 ? 1.2 : Math.PI + 1.2);
      puff(ground, x - side * 12, y - 2, 5, 0.7);
      break;
    }
  }
}

/** Little notes circling a whistled fighter's head. */
function drawDaze(air: Graphics, fighter: Fighter, tick: number, still: boolean): void {
  const x = Math.round(fighter.x), y = Math.round(fighter.y) - Math.round(fighter.z) - 52;
  for (let i = 0; i < 3; i++) {
    const angle = (still ? 0 : tick * 0.18) + i * Math.PI * 2 / 3;
    const px = x + Math.round(Math.cos(angle) * 10), py = y + Math.round(Math.sin(angle) * 3);
    air.fillStyle(0x101820, 1).fillRect(px - 2, py - 3, 5, 6);
    air.fillStyle(0xffe86a, 1).fillRect(px - 1, py, 3, 2).fillRect(px + 1, py - 2, 1, 3);
  }
}

/** Half-width of the sparkle per row away from its middle: thin points, so it is no plus sign. */
const STAR_ROWS = { small: [5, 3, 1, 1, 0, 0], big: [7, 4, 2, 1, 1, 0, 0, 0] } as const;

/** A four-pointed star: the special move is charged. */
function drawReady(air: Graphics, at: { x: number; y: number }, tick: number, still: boolean): void {
  const rows = STAR_ROWS[!still && Math.floor(tick / 20) % 2 === 1 ? 'big' : 'small'];
  const x = Math.round(at.x), y = Math.round(at.y), last = rows.length - 1;
  const each = (draw: (dy: number, half: number) => void) => {
    for (let dy = -last; dy <= last; dy++) draw(dy, rows[Math.abs(dy)]!);
  };
  air.fillStyle(0x101820, 1);
  each((dy, half) => air.fillRect(x - half - 1, y + dy - 1, half * 2 + 3, 3));
  air.fillStyle(0x6cf2ff, 1);
  each((dy, half) => air.fillRect(x - half, y + dy, half * 2 + 1, 1));
  air.fillStyle(0xffffff, 1).fillRect(x - 1, y - 1, 3, 3);
}

export type SpecialDrawn = {
  /** Fighters shown as charged, fighters shown dazed, and moves in progress. */
  ready: string[];
  dazed: string[];
  moves: SpecialMove[];
};

/**
 * Draws every fighter's special effects. `markerOf` says where the slot tag of
 * a fighter is; the ready star sits beside it.
 */
export function drawSpecials(
  ground: Graphics, air: Graphics, state: Pick<GameState, 'fighters' | 'phase' | 'tick'> | null,
  markerOf: (fighter: Fighter) => { x: number; y: number }, reducedMotion: boolean, level: EffectsLevel,
): SpecialDrawn {
  ground.clear();
  air.clear();
  const drawn: SpecialDrawn = { ready: [], dazed: [], moves: [] };
  if (!state || (state.phase !== 'fighting' && state.phase !== 'countdown')) return drawn;
  const still = staticEffects(level, reducedMotion);
  for (const fighter of state.fighters) {
    if (fighter.eliminated || fighter.koTimer) continue;
    if (isSpecialMove(fighter.attackMove)) {
      drawn.moves.push(fighter.attackMove);
      drawMove(ground, air, fighter, still);
    }
    if (isDazed(fighter)) {
      drawn.dazed.push(fighter.id);
      drawDaze(air, fighter, state.tick, still);
    }
    if (isSpecialReady(fighter)) {
      drawn.ready.push(fighter.id);
      const marker = markerOf(fighter);
      drawReady(air, { x: marker.x + 17, y: marker.y }, state.tick, still);
    }
  }
  return drawn;
}
