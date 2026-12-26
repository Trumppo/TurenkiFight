/**
 * Every number a bot decides with. Data only; see `docs/BOT_BEHAVIOUR.md` for
 * what each one does. `BOT_TUNING` is shared by all bots, `BOT_PROFILES` is what
 * makes one bot behave differently from another.
 */
import { MOVES } from '../simulation/step';
import type { BotDifficulty } from '../simulation/matchOptions';

export const BOT_TUNING = {
  /** Stop closing horizontally inside punch reach; this keeps the bot facing the target. */
  standoffDistance: 26,
  /** Stop closing vertically once within this depth difference. */
  depthTolerance: 6,
  /** Attack once the opponent is within this depth band. */
  attackDepth: 12,
  /** Do not attack while farther away on the x axis than this (mistakes aside). */
  maxAttackDistance: MOVES.kick.reach,

  /** Mirrors the movement clamp in `step.ts`; pinned by a test. */
  arenaMinX: 16,
  arenaMaxX: 368,
  arenaMinY: 124,
  arenaMaxY: 204,
  /** Horizontal gaps at or below this are treated as exactly overlapping. */
  minHorizontalDistance: 1,
  /** A target behind and closer than this is stepped away from before turning. */
  turnDistance: 8,

  /** Ticks a bot keeps one footwork tactic. */
  tacticPeriod: 48,
  /** Farther than this on x every tactic closes in. */
  engageDistance: 96,
  /** Depth offset of an angled approach, kept until this close on x. */
  flankDepth: 24,
  flankCloseDistance: 48,
  /** Distance and depth of the path around an opponent. */
  ringRadius: 38,
  /** Closer in than this much past the ring is near enough; this much inside it backs off. */
  ringReachSlack: 4,
  ringSlack: 14,
  /** Turning back only this far inside the band, so it cannot flip with backing off. */
  turnMargin: 4,
  ringDepth: 24,
  /** A bot backing off stops here and turns back only past the slack. */
  keepDistance: 68,
  keepSlack: 10,
  /** Less room than this to the wall behind: go around instead of back. */
  wallRoom: 14,
  /** Ticks per side of the depth weave while keeping distance. */
  weavePeriod: 24,
  /** How long an opponent choice is biased one way, and by how many px. */
  targetPeriod: 120,
  targetSpread: 48,
  /** Two or more others within this box: step out in depth. */
  crowdX: 20,
  crowdY: 10,
  /** Ticks per seeded roaming point while there is nobody to fight. */
  wanderPeriod: 60,
  /** A target with this many ticks of protection left is kept at a distance. */
  protectedBackOff: 20,

  /** Ticks per decision about striking, hesitating and misjudging. */
  attackWindow: 10,
  /** Extra reach a bot believes in while it misjudges the distance. */
  mistakeReach: 12,

  /**
   * A jump decision is taken only every this many ticks, per bot. It is longer
   * than a jump arc, so a landed bot cannot hop again at once.
   */
  jumpDecisionPeriod: 40,
  /** Jump-in band ends at this multiple of kick reach. */
  jumpInReachFactor: 1.5,
  /** At or below this health a bot counts as hurt and may hop defensively. */
  hurtHealthThreshold: 40,
  /** Distance from a side wall at which a bot counts as cornered. */
  cornerMargin: 32,
  /** Share of dodges against a strike that also jump. */
  dodgeJumpShare: 0.5,

  /** A held item is thrown only on a per-bot seeded tick, once per this many. */
  throwDecisionPeriod: 24,
  /** An item this close is always worth taking. */
  itemGrabRadius: 32,
  /** Ticks per decision about going for a farther item. */
  itemDecisionPeriod: 90,
  /** Leave an item to an empty-handed fighter this much closer to it. */
  itemRivalMargin: 24,

  /** Incoming items and bodies are noticed within these distances. */
  dodgeRange: 64,
  dodgeDepth: 14,

  /** Stay this far outside an arena hazard and inside the shrinking zone. */
  hazardMargin: 6,
  zoneMargin: 10,
  /** Start leaving for the next zone stage this many ticks early. */
  zoneLookaheadTicks: 120,

  /** Ticks per decision about picking bodies up. */
  grabDecisionPeriod: 60,
  /** Ticks the body must still have on the floor beyond the pickup itself. */
  grabTimeMargin: 6,
  /** A standing opponent this close on x may be walked up to and thrown. */
  standingGrabApproach: 40,
  standingGrabPeriod: 24,
  /** Ticks per decision about using a ready special move. */
  specialPeriod: 30,
  /** A guard only loses to a throw. */
  guardedGrabChance: 0.8,
} as const;

export type BotPersonality = 'brawler' | 'dodger' | 'collector' | 'thrower' | 'jumper';

export type BotProfile = {
  /** Relative weights of the footwork tactics; they sum to 1. */
  readonly tactics: { readonly press: number; readonly flank: number; readonly circle: number; readonly space: number };
  /** Share of attack windows in which a bot in reach actually strikes. */
  readonly aggression: number;
  /** Share of attack windows in which it misjudges the distance and may whiff. */
  readonly mistakeChance: number;
  /** Ticks before a bot notices a strike, a thrown item or a collapsing shelf. */
  readonly reactionTicks: number;
  /** Share of noticed threats it steps or hops out of. */
  readonly dodgeChance: number;
  readonly guardChance: number;
  /** Share of decision windows in which a ready special move in reach is used. */
  readonly specialChance: number;
  readonly standingGrabChance: number;
  readonly bodyGrabChance: number;
  /** Manhattan px within which a downed opponent is worth picking up. */
  readonly bodyGrabRadius: number;
  /** Manhattan px within which it will go for an item, and how often. */
  readonly itemRadius: number;
  readonly itemChance: number;
  /** Items this close are worth leaving an opponent in reach for; 0 means fight. */
  readonly itemBeforeFightRadius: number;
  /** Per idle tick inside the jump-in band. */
  readonly jumpInChance: number;
  /** Per jump decision tick: far away, hurt or cornered, and close by. */
  readonly approachJumpChance: number;
  readonly evasiveJumpChance: number;
  readonly bounceChance: number;
};

export const BOT_PERSONALITIES: readonly BotPersonality[] = ['brawler', 'dodger', 'collector', 'thrower', 'jumper'];

export const BOT_PROFILES: Readonly<Record<BotPersonality, BotProfile>> = {
  /** Comes straight at you and keeps hitting. */
  brawler: {
    tactics: { press: 0.55, flank: 0.3, circle: 0.1, space: 0.05 },
    aggression: 0.85, mistakeChance: 0.08, reactionTicks: 5, dodgeChance: 0.15, guardChance: 0.2, specialChance: 0.6,
    standingGrabChance: 0.12, bodyGrabChance: 0.5, bodyGrabRadius: 64, itemRadius: 110, itemChance: 0.5, itemBeforeFightRadius: 0,
    jumpInChance: 0.1, approachJumpChance: 0.4, evasiveJumpChance: 0.3, bounceChance: 0.08,
  },
  /** Circles, backs off, guards and steps out of the way. */
  dodger: {
    tactics: { press: 0.15, flank: 0.25, circle: 0.3, space: 0.3 },
    aggression: 0.65, mistakeChance: 0.08, reactionTicks: 3, dodgeChance: 0.6, guardChance: 0.4, specialChance: 0.5,
    standingGrabChance: 0.06, bodyGrabChance: 0.35, bodyGrabRadius: 64, itemRadius: 110, itemChance: 0.45, itemBeforeFightRadius: 0,
    jumpInChance: 0.06, approachJumpChance: 0.3, evasiveJumpChance: 0.7, bounceChance: 0.2,
  },
  /** Goes across the whole arena for items and uses them. */
  collector: {
    tactics: { press: 0.3, flank: 0.3, circle: 0.2, space: 0.2 },
    aggression: 0.65, mistakeChance: 0.12, reactionTicks: 5, dodgeChance: 0.25, guardChance: 0.2, specialChance: 0.5,
    standingGrabChance: 0.08, bodyGrabChance: 0.4, bodyGrabRadius: 64, itemRadius: 400, itemChance: 1, itemBeforeFightRadius: 120,
    jumpInChance: 0.07, approachJumpChance: 0.4, evasiveJumpChance: 0.4, bounceChance: 0.12,
  },
  /** Throws whatever it can get hold of: items, bodies and opponents. */
  thrower: {
    tactics: { press: 0.3, flank: 0.3, circle: 0.25, space: 0.15 },
    aggression: 0.65, mistakeChance: 0.12, reactionTicks: 5, dodgeChance: 0.2, guardChance: 0.2, specialChance: 0.5,
    standingGrabChance: 0.35, bodyGrabChance: 0.9, bodyGrabRadius: 110, itemRadius: 220, itemChance: 0.8, itemBeforeFightRadius: 0,
    jumpInChance: 0.06, approachJumpChance: 0.3, evasiveJumpChance: 0.4, bounceChance: 0.08,
  },
  /** Bounces around and attacks from the air. */
  jumper: {
    tactics: { press: 0.3, flank: 0.25, circle: 0.35, space: 0.1 },
    aggression: 0.7, mistakeChance: 0.12, reactionTicks: 5, dodgeChance: 0.25, guardChance: 0.12, specialChance: 0.55,
    standingGrabChance: 0.08, bodyGrabChance: 0.4, bodyGrabRadius: 64, itemRadius: 110, itemChance: 0.5, itemBeforeFightRadius: 0,
    jumpInChance: 0.28, approachJumpChance: 0.85, evasiveJumpChance: 0.8, bounceChance: 0.6,
  },
};

/**
 * What a difficulty level changes in every personality. `times` scales a share
 * (capped at 1), `plus` moves a value (never below 0, reaction never below 1
 * tick) and `press` turns that share of the circling and keeping distance into
 * walking straight in. Normal changes nothing.
 */
type ScaledBy = 'aggression' | 'dodgeChance' | 'guardChance' | 'standingGrabChance' | 'bodyGrabChance'
  | 'itemChance' | 'jumpInChance' | 'specialChance';
export type BotDifficultyTuning = {
  readonly times: Readonly<Partial<Record<ScaledBy, number>>>;
  readonly plus: Readonly<{ mistakeChance?: number; reactionTicks?: number }>;
  readonly press?: number;
};

export const BOT_DIFFICULTIES: Readonly<Record<Exclude<BotDifficulty, 'normal'>, BotDifficultyTuning>> = {
  /** Notices late, hesitates, misjudges the distance and seldom defends itself. */
  easy: {
    times: {
      aggression: 0.5, dodgeChance: 0.3, guardChance: 0.25, standingGrabChance: 0.4, bodyGrabChance: 0.5,
      itemChance: 0.6, jumpInChance: 0.5, specialChance: 0.4,
    },
    plus: { mistakeChance: 0.2, reactionTicks: 8 },
  },
  /**
   * Sees strikes coming, keeps at its opponent, jumps in and defends itself
   * often. It grabs less: in measured matches extra grabbing lost points.
   */
  hard: {
    times: {
      aggression: 1.4, dodgeChance: 1.3, guardChance: 1.4, standingGrabChance: 0.5, bodyGrabChance: 0.5,
      jumpInChance: 2, specialChance: 1.4,
    },
    plus: { mistakeChance: -0.08, reactionTicks: -4 },
    press: 0.75,
  },
};

function tuned(profile: BotProfile, { times, plus, press = 0 }: BotDifficultyTuning): BotProfile {
  const result: { -readonly [K in keyof BotProfile]: BotProfile[K] } = { ...profile };
  for (const [key, factor] of Object.entries(times) as Array<[ScaledBy, number]>) {
    result[key] = Math.min(1, profile[key] * factor);
  }
  result.mistakeChance = Math.max(0, profile.mistakeChance + (plus.mistakeChance ?? 0));
  result.reactionTicks = Math.max(1, profile.reactionTicks + (plus.reactionTicks ?? 0));
  const { tactics } = profile;
  result.tactics = {
    press: tactics.press + (tactics.circle + tactics.space) * press,
    flank: tactics.flank, circle: tactics.circle * (1 - press), space: tactics.space * (1 - press),
  };
  return result;
}

const profilesAt = (tuning: BotDifficultyTuning): Readonly<Record<BotPersonality, BotProfile>> =>
  Object.fromEntries(BOT_PERSONALITIES.map(id => [id, tuned(BOT_PROFILES[id], tuning)])) as Record<BotPersonality, BotProfile>;

export const BOT_DIFFICULTY_PROFILES: Readonly<Record<BotDifficulty, Readonly<Record<BotPersonality, BotProfile>>>> = {
  easy: profilesAt(BOT_DIFFICULTIES.easy),
  normal: BOT_PROFILES,
  hard: profilesAt(BOT_DIFFICULTIES.hard),
};
