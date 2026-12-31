/**
 * What a special move looks like beyond the fighter's own frames, the daze
 * marks of a whistled fighter and the "ready" star. Drawn from the state alone,
 * so it freezes with hit stop and reads the same from an online snapshot. The
 * name shown over a fighter is the one part that remembers what it has seen.
 * Read-only.
 */
import type Phaser from 'phaser';
import { isDazed, isSpecialMove, isSpecialReady, SPECIALS, type SpecialRule } from '../simulation/specials';
import type { Fighter, GameState, SpecialMove } from '../simulation/types';
import { staticEffects } from './impactEffects';
import type { EffectsLevel } from './effectsSettings';
import { VIEWPORT } from './viewport';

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

/** How long a move's name stays up, in simulation ticks from when it is first seen. */
export const CALLOUT_TICKS = 60;
/** At most this many names are on the screen; a crowd shows fewer names, not smaller ones. */
export const MAX_SPECIAL_CALLOUTS = 4;
/** The highest a name's middle goes; the desktop HUD covers the strip above. */
export const CALLOUT_MIN_Y = 40;
/** Heights above its usual place that a crowded name may move to. */
const CALLOUT_LIFTS = [0, 11, 22] as const;

type CalloutState = Pick<GameState, 'fighters' | 'phase' | 'tick' | 'startTick'>;
export type SpecialCallout = { id: string; move: SpecialMove; since: number };

/**
 * Which names are up, one for each use of a move seen starting or running.
 * Time is the simulation's: a pause holds a name, and a state seen again or
 * arriving late changes nothing.
 */
export class SpecialCalloutLog {
  private readonly shown = new Map<string, SpecialCallout>();
  private readonly running = new Map<string, { move: SpecialMove; frames: number }>();
  private seen: { tick: number; startTick: number | undefined } | undefined;

  observe(state: CalloutState | null): void {
    if (!state || state.phase !== 'fighting') return this.reset();
    if (this.seen) {
      // A new match; an older state of the same match is stale instead.
      if (state.startTick !== this.seen.startTick) this.reset();
      else if (state.tick <= this.seen.tick) return;
    }
    this.seen = { tick: state.tick, startTick: state.startTick };
    for (const [id, callout] of this.shown) {
      if (state.tick >= callout.since + CALLOUT_TICKS) this.shown.delete(id);
    }
    const present = new Set<string>();
    for (const fighter of state.fighters) {
      if (fighter.eliminated || fighter.koTimer) continue;
      present.add(fighter.id);
      const move = fighter.attackMove;
      if (!isSpecialMove(move)) {
        this.running.delete(fighter.id);
        continue;
      }
      const before = this.running.get(fighter.id);
      if (!before || before.move !== move || fighter.attackFrames > before.frames) {
        this.shown.set(fighter.id, { id: fighter.id, move, since: state.tick });
      }
      this.running.set(fighter.id, { move, frames: fighter.attackFrames });
    }
    for (const map of [this.shown, this.running]) {
      for (const id of map.keys()) if (!present.has(id)) map.delete(id);
    }
  }

  list(): SpecialCallout[] {
    return [...this.shown.values()];
  }

  reset(): void {
    this.shown.clear();
    this.running.clear();
    this.seen = undefined;
  }
}

/** A rectangle given by its middle. */
export type CalloutBox = { x: number; y: number; width: number; height: number };
const overlaps = (a: CalloutBox, b: CalloutBox): boolean =>
  Math.abs(a.x - b.x) * 2 < a.width + b.width && Math.abs(a.y - b.y) * 2 < a.height + b.height;

/** How far to the side of its fighter a name goes when the top of the view leaves no room above. */
const CALLOUT_SIDE = 20;

export type PlacedCallout = CalloutBox & { id: string; spot: number };

/**
 * Places names in the order given, clear of `obstacles` and of each other,
 * inside the view: over the fighter, or beside them when they are too high up
 * for that. One that fits nowhere, or comes after the limit, is left out.
 */
export function layoutCallouts(
  wanted: ReadonlyArray<CalloutBox & { id: string; spot?: number }>, obstacles: readonly CalloutBox[],
): PlacedCallout[] {
  const placed: PlacedCallout[] = [];
  for (const { id, x, y, width, height, spot: last } of wanted) {
    if (placed.length === MAX_SPECIAL_CALLOUTS) break;
    const left = Math.ceil(width / 2) + 1;
    const spots = CALLOUT_LIFTS.map(lift => ({ dx: 0, lift: lift as number }));
    if (y < CALLOUT_MIN_Y) {
      for (const side of [1, -1]) spots.push({ dx: side * (width / 2 + CALLOUT_SIDE), lift: 0 });
    }
    // Where it was last stays first choice, so that a name does not hop about.
    const order = spots.map((_, spot) => spot);
    if (last !== undefined && spots[last]) order.unshift(last);
    for (const spot of order) {
      const { dx, lift } = spots[spot]!;
      const at = Math.round(Math.max(left, Math.min(VIEWPORT.logicalWidth - left, x + dx)));
      const box = { id, spot, x: at, y: Math.round(Math.max(CALLOUT_MIN_Y, y - lift)), width, height };
      if (obstacles.some(other => overlaps(box, other)) || placed.some(other => overlaps(box, other))) continue;
      placed.push(box);
      break;
    }
  }
  return placed;
}

export type CalloutView = {
  /** Where the slot tag of a fighter is. */
  tagOf: (fighter: Fighter) => { x: number; y: number };
  /** The player name over the slot tag, where one is shown. */
  nameOf?: (fighter: Fighter) => CalloutBox | undefined;
  /** Fighters played on this screen; their names go first. */
  own: (id: string) => boolean;
};

export type CalloutShown = PlacedCallout & { text: string };

/** The names of special moves over their users. Still at every setting; none with effects off. */
export class SpecialCalloutPresentation {
  private readonly log = new SpecialCalloutLog();
  private readonly labels = new Map<string, Phaser.GameObjects.Text>();
  private readonly spots = new Map<string, number>();
  private drawn: CalloutShown[] = [];

  observe(state: CalloutState | null): void {
    this.log.observe(state);
  }

  draw(scene: Phaser.Scene, fighters: readonly Fighter[], view: CalloutView, level: EffectsLevel): void {
    const callouts = level === 'off' ? [] : this.log.list()
      .sort((a, b) => Number(view.own(b.id)) - Number(view.own(a.id)) || a.since - b.since || a.id.localeCompare(b.id));
    const obstacles: CalloutBox[] = [];
    const standing = fighters.filter(fighter => !fighter.eliminated && !fighter.koTimer);
    // Tags and names stay up over a fallen fighter too; bodies count while standing.
    for (const fighter of fighters) {
      const tag = view.tagOf(fighter), name = view.nameOf?.(fighter);
      obstacles.push({ x: tag.x, y: tag.y, width: 18, height: 14 });
      if (name) obstacles.push(name);
      if (fighter.eliminated || fighter.koTimer) continue;
      if (isSpecialReady(fighter)) obstacles.push({ x: tag.x + 17, y: tag.y, width: 15, height: 13 });
      obstacles.push({ x: fighter.x, y: fighter.y - fighter.z - 26, width: 22, height: 52 });
    }
    const wanted = callouts.flatMap(({ id, move }) => {
      const fighter = standing.find(other => other.id === id);
      if (!fighter) return [];
      const label = this.label(scene, id, SPECIALS[move].name);
      const name = view.nameOf?.(fighter);
      // Over the fighter's own tag, and over the player name where there is one.
      const top = Math.min(view.tagOf(fighter).y - 7, name ? name.y - name.height / 2 : Infinity);
      const height = label.height - 2;
      return [{ id, x: fighter.x, y: top - 1 - height / 2, width: label.width - 2, height, spot: this.spots.get(id) }];
    });
    this.drawn = layoutCallouts(wanted, obstacles).map(box => ({ ...box, text: this.labels.get(box.id)!.text }));
    for (const label of this.labels.values()) if (label.scene) label.setVisible(false);
    for (const box of this.drawn) {
      this.spots.set(box.id, box.spot);
      this.labels.get(box.id)!.setPosition(box.x, box.y).setVisible(true);
    }
  }

  private label(scene: Phaser.Scene, id: string, words: string): Phaser.GameObjects.Text {
    let label = this.labels.get(id);
    // A restarted scene has already destroyed its objects.
    if (!label?.scene) {
      label = scene.add.text(0, 0, '', {
        fontFamily: 'monospace', fontSize: '9px', fontStyle: 'bold', color: '#9ff6ff',
        stroke: '#101820', strokeThickness: 3,
      }).setOrigin(0.5).setName(`special-callout-${id}`).setDepth(999_996).setVisible(false);
      this.labels.set(id, label);
    }
    if (label.text !== words) label.setText(words);
    return label;
  }

  /** The names on the screen as last drawn. */
  shown(): CalloutShown[] {
    return this.drawn.map(box => ({ ...box }));
  }

  reset(): void {
    this.log.reset();
    this.spots.clear();
    this.drawn = [];
    for (const label of this.labels.values()) if (label.scene) label.destroy();
    this.labels.clear();
  }
}
