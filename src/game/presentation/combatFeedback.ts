import type Phaser from 'phaser';
import { KNOCKDOWN_TICKS } from '../simulation/step';
import type { GameEvent, GameState, Fighter, Move } from '../simulation/types';
import { blockedFighters, type GuardView } from './audio/combatCues';
import type { EffectsLevel } from './effectsSettings';
import {
  BLOCK_MARK, bossRole, burstStyle, ENTRANCE_PUNCH, flashFor, hitStrength, ImpactFlash, punchFor, SLAM_PUNCH, staticEffects,
  strengthFromDamage, strongerPunch, type Impact, type Punch,
} from './impactEffects';
import { knockdownTag } from './knockdownPose';
import { VIEWPORT } from './viewport';

export const MAX_LIVE_HIT_SPARKS = 12;
export const MAX_LIVE_DUST = 12;
export const MAX_LIVE_BLOCK_MARKS = 8;
const KNOCKOUT_CUE_LIFETIME_MS = 240;
const KNOCKOUT_FLASH_LIFETIME_MS = 90;
const MAX_LIVE_KNOCKOUT_CUES = 8;
/** A fighter floored while standing needs this much of its fall before the dust. */
const FALL_DUST_TICKS = 8;
const OUTLINE_COLOR = 0x101820;
const FLASH_COLOR = 0xfff4d6;
/** The flash overshoots the view so that a shaking camera never shows its edge. */
const FLASH_MARGIN = 40;
const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));
const easeOut = (value: number): number => 1 - (1 - value) * (1 - value);

type DustKind = 'whoosh' | 'fall' | 'slam' | 'ko' | 'boss';
const DUST: Readonly<Record<DustKind, { lifeMs: number; puffs: number; spread: number; size: number }>> = {
  whoosh: { lifeMs: 220, puffs: 4, spread: 14, size: 4 },
  fall: { lifeMs: 380, puffs: 6, spread: 24, size: 6 },
  slam: { lifeMs: 480, puffs: 10, spread: 34, size: 8 },
  ko: { lifeMs: 440, puffs: 8, spread: 28, size: 7 },
  boss: { lifeMs: 640, puffs: 16, spread: 52, size: 9 },
};
const DUST_COLORS = [0xe8dab5, 0xc2ae86] as const;
const DUST_SHADE = 0x5f533f;
/** Dust starts beside the body, which would otherwise hide it. */
const DUST_OFFSET = 10;

interface ImpactSpark {
  x: number;
  y: number;
  ageMs: number;
  impact: Impact;
  /** Turns the shards so that two bursts in a row do not look alike. */
  turn: number;
}

interface KnockoutCue {
  fighterId: string;
  x: number;
  y: number;
  ageMs: number;
}

interface BlockMark {
  fighterId: string;
  x: number;
  y: number;
  ageMs: number;
}

interface Dust {
  x: number;
  y: number;
  ageMs: number;
  kind: DustKind;
}

/** What was last seen of a fighter's body, to notice it landing or leaving the hands. */
interface Body {
  landed: boolean;
  thrown: boolean;
  out: boolean;
}

function fighterById(fighters: readonly Fighter[], id: string | undefined): Fighter | undefined {
  return id ? fighters.find(fighter => fighter.id === id) : undefined;
}

function fighterCenter(fighter: Fighter): { x: number; y: number } {
  return { x: fighter.x, y: fighter.y - fighter.z - 24 };
}

/** A copy of what the block reading compares, safe from a state changed in place. */
function guardMemory(state: GuardView): GuardView {
  return {
    tick: state.tick,
    phase: state.phase,
    fighters: state.fighters.map(fighter => ({ ...fighter, hitTargets: [...fighter.hitTargets] })),
    objects: state.objects?.map(object => ({ ...object })),
  };
}

function hasLanded(fighter: Fighter): boolean {
  if (!fighter.downTicks || fighter.z > 0 || fighter.thrownBy || fighter.carriedBy) return false;
  return knockdownTag(fighter) !== 'knockdown' || KNOCKDOWN_TICKS - fighter.downTicks >= FALL_DUST_TICKS;
}

/** Stores short-lived presentation cues. It has no access to or influence on simulation state. */
export class CombatFeedbackState {
  private readonly sparks: ImpactSpark[] = [];
  private readonly knockouts: KnockoutCue[] = [];
  private readonly dust: Dust[] = [];
  private readonly blocks: BlockMark[] = [];
  private guards: GuardView | null = null;
  private readonly bodies = new Map<string, Body>();
  private readonly flash = new ImpactFlash();
  private readonly seenEvents = new Map<string, number>();
  private punch: Punch | null = null;
  private lastEventTick = -1;
  private bursts = 0;

  /**
   * Blocks are read from `guards`, by default `state` itself. Without its
   * `phase` and `objects` only blocked strikes are seen, not blocked items.
   */
  observe(state: Pick<GameState, 'tick' | 'events' | 'fighters'> & GuardView, guards: GuardView = state): void {
    if (state.tick < this.lastEventTick) {
      this.seenEvents.clear();
      this.bodies.clear();
    }
    this.lastEventTick = state.tick;
    for (const [key, eventTick] of this.seenEvents) {
      if (eventTick < state.tick - 120) this.seenEvents.delete(key);
    }

    const knockedOut = new Set(state.events.filter(event => event.type === 'Knockout').map(event => event.target));
    state.events.forEach((event, index) => {
      const key = `${event.tick}:${event.type}:${event.attacker ?? ''}:${event.target ?? ''}:${event.move ?? ''}:${index}`;
      if (this.seenEvents.has(key)) return;
      this.seenEvents.set(key, event.tick);

      if (event.type === 'HitLanded') this.addHit(event, state.fighters, knockedOut.has(event.target));
      else if (event.type === 'Knockout') {
        const target = fighterById(state.fighters, event.target);
        if (target) this.addKnockout(target, fighterById(state.fighters, event.attacker));
      }
    });
    for (const fighter of state.fighters) this.observeBody(fighter);
    this.observeGuards(guards);
  }

  /** The observed match is gone: the next one is not compared with it. */
  forgetGuards(): void {
    this.guards = null;
  }

  /** Existing online health-delta fallback for snapshots without their event batch. */
  observeHealthDrop(fighter: Fighter, damage = 10): void {
    this.addSpark(fighterCenter(fighter), { strength: strengthFromDamage(damage), boss: bossRole(undefined, fighter) });
  }

  /** Online fallback for the screen's answer to a hit that had no event. */
  observeAttackHit(target: Fighter, move?: Move): void {
    this.request(punchFor({ strength: hitStrength(move), boss: bossRole(undefined, target) }));
  }

  /** Online fallback for a knockout whose event tick was not in a snapshot. */
  observeKnockout(fighter: Fighter): void {
    if (this.knockouts.some(cue => cue.fighterId === fighter.id)) return;
    this.addKnockout(fighter);
  }

  /** The strongest shake and flash asked for since the last call. */
  takePunch(): Punch | null {
    const punch = this.punch;
    this.punch = null;
    return punch;
  }

  advance(deltaMs: number): void {
    const elapsed = Math.max(0, deltaMs);
    for (const spark of this.sparks) spark.ageMs += elapsed;
    for (const cue of this.knockouts) cue.ageMs += elapsed;
    for (const puff of this.dust) puff.ageMs += elapsed;
    for (const mark of this.blocks) mark.ageMs += elapsed;
    this.flash.advance(elapsed);
    this.removeExpired(this.sparks, spark => burstStyle(spark.impact).lifeMs);
    this.removeExpired(this.knockouts, () => KNOCKOUT_CUE_LIFETIME_MS);
    this.removeExpired(this.dust, puff => DUST[puff.kind].lifeMs);
    this.removeExpired(this.blocks, () => BLOCK_MARK.lifeMs);
  }

  diagnostics(): {
    liveSparks: number; maxLiveSparks: number; knockoutTargets: string[];
    impacts: string[]; liveDust: number; flashAlpha: number; blockTargets: string[];
  } {
    return {
      liveSparks: this.sparks.length,
      maxLiveSparks: MAX_LIVE_HIT_SPARKS,
      knockoutTargets: this.knockouts.map(cue => cue.fighterId),
      impacts: this.sparks.map(({ impact }) => impact.boss ? `${impact.strength}:boss-${impact.boss}` : impact.strength),
      liveDust: this.dust.length,
      flashAlpha: this.flash.alpha(),
      blockTargets: this.blocks.map(mark => mark.fighterId),
    };
  }

  reset(): void {
    this.sparks.length = 0;
    this.knockouts.length = 0;
    this.dust.length = 0;
    this.blocks.length = 0;
    this.guards = null;
    this.bodies.clear();
    this.flash.reset();
    this.seenEvents.clear();
    this.punch = null;
    this.lastEventTick = -1;
  }

  draw(graphics: Phaser.GameObjects.Graphics, reducedMotion: boolean, level: EffectsLevel = 'full'): void {
    graphics.clear();
    const still = staticEffects(level, reducedMotion);
    if (!still) {
      const flash = flashFor(this.flash.alpha(), level, reducedMotion);
      if (flash > 0) {
        graphics.fillStyle(FLASH_COLOR, flash).fillRect(-FLASH_MARGIN, -FLASH_MARGIN,
          VIEWPORT.logicalWidth + FLASH_MARGIN * 2, VIEWPORT.logicalHeight + FLASH_MARGIN * 2);
      }
      for (const puff of this.dust) this.drawDust(graphics, puff, level);
    }

    for (const spark of this.sparks) {
      if (still) graphics.fillStyle(0xffe3a0, 0.95).fillRect(spark.x - 2, spark.y - 2, 4, 4);
      else this.drawBurst(graphics, spark, level);
    }

    for (const cue of this.knockouts) {
      const progress = clamp01(cue.ageMs / KNOCKOUT_CUE_LIFETIME_MS);
      const radius = Math.round(still ? 9 : 9 + progress * 5);
      const alpha = still ? 0.9 : 1 - progress;
      graphics.lineStyle(2, 0xfff1b7, alpha).strokeCircle(cue.x, cue.y, radius);
      if (!still && cue.ageMs < KNOCKOUT_FLASH_LIFETIME_MS) {
        // A compact accent sits on the KO fighter only; it is not a screen flash.
        graphics.fillStyle(0xfff1b7, 0.45).fillRect(cue.x - 2, cue.y - 2, 4, 4);
      }
    }

    for (const mark of this.blocks) this.drawBlockMark(graphics, mark, still, level);
  }

  /** An outlined pixel shield; still under reduced motion and with effects off. */
  private drawBlockMark(graphics: Phaser.GameObjects.Graphics, mark: BlockMark, still: boolean, level: EffectsLevel): void {
    const progress = still ? 0 : clamp01(mark.ageMs / BLOCK_MARK.lifeMs);
    const alpha = 1 - progress ** 3;
    const { x } = mark;
    const y = mark.y - Math.round(progress * BLOCK_MARK.rise);
    graphics.fillStyle(OUTLINE_COLOR, alpha);
    BLOCK_MARK.rows.forEach((width, row) => graphics.fillRect(x - (width + 1) / 2, y + row - 1, width + 2, 3));
    graphics.fillStyle(BLOCK_MARK.color, alpha);
    BLOCK_MARK.rows.forEach((width, row) => graphics.fillRect(x - (width - 1) / 2, y + row, width, 1));
    graphics.fillStyle(BLOCK_MARK.core, alpha).fillRect(x, y + 1, 1, 7).fillRect(x - 3, y + 3, 7, 1);
    if (still || level !== 'full') return;
    const reach = 8 + Math.round(easeOut(progress) * 6);
    graphics.fillRect(x - reach - 2, y + 3, 3, 1).fillRect(x + reach, y + 3, 3, 1);
  }

  private observeGuards(state: GuardView): void {
    const previous = this.guards;
    if (previous?.tick === state.tick) return;
    this.guards = guardMemory(state);
    if (!previous) return;
    for (const fighter of blockedFighters(previous, state)) this.addBlockMark(fighter);
  }

  /** One mark a fighter: a new block takes the place of the last one. */
  private addBlockMark(fighter: Fighter): void {
    const old = this.blocks.findIndex(mark => mark.fighterId === fighter.id);
    if (old >= 0) this.blocks.splice(old, 1);
    else if (this.blocks.length === MAX_LIVE_BLOCK_MARKS) this.blocks.shift();
    const x = Math.round(fighter.x + fighter.facing * BLOCK_MARK.forward);
    this.blocks.push({
      fighterId: fighter.id,
      x: Math.max(8, Math.min(VIEWPORT.logicalWidth - 8, x)),
      y: Math.round(fighter.y - fighter.z - BLOCK_MARK.height),
      ageMs: 0,
    });
  }

  /** Outlined pixel shards flying out of the point of impact. */
  private drawBurst(graphics: Phaser.GameObjects.Graphics, spark: ImpactSpark, level: EffectsLevel): void {
    const style = burstStyle(spark.impact);
    const progress = clamp01(spark.ageMs / style.lifeMs);
    const alpha = 1 - progress * progress;
    const block = (x: number, y: number, size: number, color: number, opacity: number): void => {
      graphics.fillStyle(color, opacity)
        .fillRect(Math.round(x - size / 2), Math.round(y - size / 2), size, size);
    };
    if (style.ring && level === 'full') {
      const radius = style.reach * easeOut(progress);
      const points = 16;
      for (let index = 0; index < points && radius > 3; index++) {
        const angle = index * Math.PI * 2 / points;
        block(spark.x + Math.cos(angle) * radius, spark.y + Math.sin(angle) * radius, 2, style.core, alpha * 0.8);
      }
    }
    const shards = level === 'light' ? Math.ceil(style.shards / 2) : style.shards;
    const size = Math.max(1, Math.round(style.size * (1 - progress * 0.6)));
    for (let index = 0; index < shards; index++) {
      const angle = spark.turn + index * Math.PI * 2 / shards;
      // Every other shard flies a little short, so the burst is ragged, not a circle.
      const distance = 3 + style.reach * easeOut(progress) * (index % 2 ? 0.65 : 1);
      const x = spark.x + Math.cos(angle) * distance;
      const y = spark.y + Math.sin(angle) * distance;
      block(x, y, size + 2, OUTLINE_COLOR, alpha * 0.7);
      block(x, y, size, style.color, alpha);
    }
    if (progress < 0.45) {
      const arm = style.size * 2 + 1;
      graphics.fillStyle(style.core, 1)
        .fillRect(spark.x - arm, spark.y - 1, arm * 2, 2)
        .fillRect(spark.x - 1, spark.y - arm, 2, arm * 2);
    }
  }

  /** Puffs rolling away along the floor to both sides. */
  private drawDust(graphics: Phaser.GameObjects.Graphics, puff: Dust, level: EffectsLevel): void {
    const style = DUST[puff.kind];
    const progress = clamp01(puff.ageMs / style.lifeMs);
    const count = level === 'light' ? Math.ceil(style.puffs / 2) : style.puffs;
    const pairs = Math.ceil(count / 2);
    for (let index = 0; index < count; index++) {
      const side = index % 2 ? 1 : -1;
      const reach = (Math.floor(index / 2) + 1) / pairs;
      const size = Math.max(2, Math.round(style.size * (1 - progress * 0.6)) - index % 2);
      const x = Math.round(puff.x + side * (DUST_OFFSET + style.spread * easeOut(progress) * reach) - size / 2);
      const y = Math.round(puff.y - progress * style.spread * 0.2 * (1 + index % 3) / 2) - size + 2;
      const color = DUST_COLORS[Math.floor(index / 2) % DUST_COLORS.length]!;
      const alpha = 0.95 * (1 - progress * progress);
      // A shaded base, a body and a bump on top make a pixel cloud.
      graphics.fillStyle(DUST_SHADE, alpha * 0.6).fillRect(x - 1, y + 1, size + 2, size);
      graphics.fillStyle(color, alpha).fillRect(x, y, size, size - 1)
        .fillRect(x + 1, y - Math.ceil(size / 3), Math.ceil(size / 2), Math.ceil(size / 3));
    }
  }

  private addHit(event: GameEvent, fighters: readonly Fighter[], knocksOut: boolean): void {
    const target = fighterById(fighters, event.target);
    if (!target) return;
    const attacker = fighterById(fighters, event.attacker);
    // A thrown item or body hits far from its thrower, so the burst sits on the target.
    const position = attacker && event.move !== 'throw'
      ? { x: (attacker.x + target.x) / 2, y: (attacker.y - attacker.z + target.y - target.z) / 2 - 24 }
      : fighterCenter(target);
    const impact: Impact = { strength: knocksOut ? 'ko' : hitStrength(event.move), boss: bossRole(attacker, target) };
    this.addSpark(position, impact);
    this.request(punchFor(impact));
  }

  private addKnockout(fighter: Fighter, attacker?: Fighter): void {
    const x = Math.round(fighter.x);
    if (this.knockouts.length === MAX_LIVE_KNOCKOUT_CUES) this.knockouts.shift();
    this.knockouts.push({ fighterId: fighter.id, x, y: Math.round(fighter.y - fighter.z - 1), ageMs: 0 });
    this.addDust(x, fighter.y, fighter.enemy === 'boss' ? 'boss' : 'ko');
    this.request(punchFor({ strength: 'ko', boss: bossRole(attacker, fighter) }));
  }

  /** Dust comes from what the body does, so it needs no event and works online too. */
  private observeBody(fighter: Fighter): void {
    const now: Body = { landed: hasLanded(fighter), thrown: !!fighter.thrownBy, out: !!fighter.eliminated };
    const before = this.bodies.get(fighter.id);
    this.bodies.set(fighter.id, now);
    if (!before) return;
    if (now.thrown && !before.thrown) this.addDust(fighter.x, fighter.y, 'whoosh');
    if (now.landed && !before.landed) {
      this.addDust(fighter.x, fighter.y, before.thrown ? 'slam' : 'fall');
      if (before.thrown) this.request(SLAM_PUNCH);
    }
    if (before.out && !now.out && fighter.enemy === 'boss') {
      this.addDust(fighter.x, fighter.y, 'boss');
      this.request(ENTRANCE_PUNCH);
    }
  }

  private request(punch: Punch): void {
    this.punch = strongerPunch(this.punch, punch);
    this.flash.trigger(punch.flash);
  }

  private addSpark(position: { x: number; y: number }, impact: Impact): void {
    if (this.sparks.length === MAX_LIVE_HIT_SPARKS) this.sparks.shift();
    this.sparks.push({
      x: Math.round(position.x), y: Math.round(position.y), ageMs: 0, impact, turn: (this.bursts++ % 8) * 0.29,
    });
  }

  private addDust(x: number, y: number, kind: DustKind): void {
    if (this.dust.length === MAX_LIVE_DUST) this.dust.shift();
    this.dust.push({ x: Math.round(x), y: Math.round(y), ageMs: 0, kind });
  }

  private removeExpired<T extends { ageMs: number }>(items: T[], lifetime: (item: T) => number): void {
    for (let i = items.length - 1; i >= 0; i--) if (items[i]!.ageMs >= lifetime(items[i]!)) items.splice(i, 1);
  }
}
