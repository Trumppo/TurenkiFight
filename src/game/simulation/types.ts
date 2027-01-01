import type { ArchetypeId } from './archetypes';
import type { ChosenBotDifficulty } from './matchOptions';
import type { EnemyKind, WaveEnemy } from './waveEnemies';

export type Direction = -1 | 1;
export type PlayerId = string;
/** One per costume; see `specials.ts`. */
export type SpecialMove = 'spin' | 'pounce' | 'quake' | 'staff' | 'whistle' | 'handbag' | 'slide' | 'rush';
/** `throw` is a projectile hit, not a fighter attack; `MOVES.throw` carries only hit values. */
export type Move = SpecialMove | 'punch' | 'kick' | 'jumpkick' | 'throw' | /** Racket swing. */ 'swing' | /** Umbrella thrust. */ 'poke' | /** Broom sweep. */ 'sweep' | /** Heavy wind-up of the chair. */ 'heave' | /** Wind-up of throwing the held item. */ 'toss';
/** Arena items. Their values are one row each in `items.ts`. */
export type ObjectKind = 'bottle' | 'racket' | 'umbrella' | 'broom' | 'chair' | 'crate';
export type ObjectState = 'ground' | 'held' | 'airborne' | 'broken';
/**
 * Deterministic non-fighter entity. `id` is stable while the object exists
 * (`O1`, `O2`, ...). `holder` is present while the object is held or in flight
 * (the thrower keeps attribution). Airborne objects persist their velocity so a
 * snapshot restores the exact arc without recomputing it.
 */
export type SimObject = {
  id: string;
  kind: ObjectKind;
  x: number;
  y: number;
  z: number;
  state: ObjectState;
  holder?: PlayerId;
  /** Simulation tick the object entered the arena. */
  spawnTick?: number;
  /** Airborne only: horizontal px per tick, signed. */
  vx?: number;
  /** Airborne only: vertical px per tick. */
  vz?: number;
  /** Tick the item goes; set at the first pickup and never reset. */
  expiresAt?: number;
  /** The fighter who dropped it and may not take it back before `blockedUntil`. */
  blockedFor?: PlayerId;
  blockedUntil?: number;
};
export type Phase = 'lobby' | 'countdown' | 'fighting' | 'results';
/**
 * Optional combat side. Absent means free-for-all: the historical modes never
 * set it, so their snapshots stay byte-identical. With a team set, attacks and
 * thrown objects never damage or target a teammate (ADR 0005).
 */
export type Team = 'players' | 'enemies';
/** Match rules are selected once at match creation, never per input frame. */
export type ModeId = 'score-brawl' | 'last-man-standing' | 'deathmatch' | 'wave';
/**
 * Optional arena gameplay id (ADR 0006). Absent means the Turenki station, so
 * historical states keep their exact canonical shape. `mesku` is part of the
 * closed union even though its arena rules are still hazard-free.
 */
export type ArenaId = 'mesku' | 'kkauppa' | 'tyovaentalo' | 'koulu' | 'sokeritehdas';
export type EndReason = 'elimination' | 'frag-limit' | 'time' | 'waves-cleared';
/**
 * Co-op wave progress (ADR 0005). `index` counts cleared waves, so the wave
 * being fought is `index + 1`. `countdownTicks` runs only between waves, and
 * `remaining` counts the live enemies of the current wave. Present only in
 * `wave` mode and canonically omitted everywhere else.
 */
export type WaveState = { index: number; countdownTicks: number; remaining: number; /** Present only in a short match, which fields `WaveRules.shortMatch`. */ short?: true };
export type RespawnPolicy = 'respawn' | 'eliminate';
/** Ordered timer tie-break criteria. Lower is better only for `deaths` and `hitsReceived`. */
export type TieBreakCriterion = 'score' | 'health' | 'kos' | 'frags' | 'deaths' | 'damage' | 'hitsReceived';
export type ModeRules = {
  id: ModeId;
  /** Per-fighter stocks before elimination; null means unlimited respawns. */
  stocks: number | null;
  respawn: RespawnPolicy;
  fragLimit: number | null;
  timerTicks: number;
  tieBreak: readonly TieBreakCriterion[];
  /** Score Brawl scoring is the only mode that writes hit/KO score. */
  hitScoring: boolean;
  koScoring: boolean;
  fragScoring: boolean;
  trackDamage: boolean;
  trackDeaths: boolean;
  /**
   * Enables the shrinking safe platform from `zone.ts`: outside damage and
   * spawn clamping. Only Deathmatch sets this, so Score Brawl and Last Man
   * Standing keep their byte-identical historical behaviour.
   */
  shrinkingZone: boolean;
  /**
   * Wave lifecycle settings, present only for `wave` mode. Kept on the rules
   * table so the tick loop reads data instead of branching on a mode id.
   */
  wave: WaveRules | null;
};
/**
 * Wave configuration. `count` waves are cleared, a later wave starts after
 * `countdownTicks` fighting ticks (`bossCountdownTicks` when it brings the
 * boss), and `plan` names each wave's enemies (see `waveEnemies.ts`). A match
 * of at most `shortMatch.minutes` uses `shortMatch` instead, so that its three
 * waves fit its clock.
 */
export type WaveRules = {
  count: number;
  countdownTicks: number;
  /** The pause before the boss wave, long enough to warn of it. */
  bossCountdownTicks: number;
  /** One lineup per wave; the roster's enemy slots cap how many of it appear. */
  plan: readonly (readonly WaveEnemy[])[];
  shortMatch: {
    minutes: number;
    plan: readonly (readonly WaveEnemy[])[];
    /** Every enemy's health, percent of its full health. */
    healthPct: number;
  };
  /** Fighters on this team are knocked out of the wave instead of respawning. */
  enemyTeam: Team;
  /** Only attacks from this team write score, as Score Brawl does. */
  scoringTeam: Team;
};
export type PlayerInput = { playerId: PlayerId; moveX: -1 | 0 | 1; moveY: -1 | 0 | 1; jump: boolean; punch?: boolean; kick?: boolean; jumpkick?: boolean; attack?: boolean; /** Accepted on the wire for old clients; the rules ignore it since items are picked up automatically. */ grab?: boolean };
/**
 * Mode-specific fields are optional so a Score Brawl fighter keeps its exact
 * historical JSON shape. Last Man Standing adds `eliminated`/`damageDealt`;
 * Deathmatch adds `frags`/`deaths`/`damageDealt`; wave mode adds `team` and
 * uses `eliminated` for enemies knocked out of the current wave.
 */
export type Fighter = { id: PlayerId; x: number; y: number; z: number; vz: number; facing: Direction; health: number; score: number; koCount: number; hitsReceived: number; attackCooldown: number; attackFrames: number; attackMove: Move | null; hitTargets: string[]; hitstun: number; /** Signed px still to slide from the last hit. Absent means 0 and is omitted from the wire. */ knockback?: number; /** Live ticks left on the ground after a knockdown. Absent means standing and is omitted from the wire. */ downTicks?: number; /** Ticks left of a pickup-and-throw action (see `bodyThrow.ts`). */ throwFrames?: number; /** The body being picked up or carried. */ throwTarget?: PlayerId; carriedBy?: PlayerId; /** Set while flying after a throw, with `thrownVx`. */ thrownBy?: PlayerId; thrownVx?: number; /** Live ticks during which this fighter cannot be picked up or grabbed. */ grabImmunity?: number; /** Ticks left of a guard, its recovery and its cooldown (see `closeCombat.ts`). */ guardFrames?: number; /** Ticks left of a standing throw, with `grabTarget` until the grip closes. */ grabFrames?: number; grabTarget?: PlayerId; koTimer: number; protection: number; previousButtons: string[]; eliminated?: boolean; frags?: number; deaths?: number; damageDealt?: number; /** Optional combat side; absent means free-for-all. */ team?: Team; /** Fighter type fixed at match creation; absent means balanced and is omitted from the wire. */ archetype?: Exclude<ArchetypeId, 'balanced'>; /** Wave enemy type; absent means an ordinary fighter. */ enemy?: EnemyKind; /** Costume special move fixed at match creation; absent means none. */ special?: SpecialMove; /** Ticks until it is ready again; absent means ready. */ specialCooldown?: number; /** Ticks left of a whistle daze and the immunity after it (see `specials.ts`). */ dazeFrames?: number };
export type GameEvent = { tick: number; type: 'HitLanded' | 'Knockout' | 'Respawned' | 'MatchStarted' | 'MatchEnded'; attacker?: PlayerId; target?: PlayerId; move?: Move; reason?: EndReason; winner?: PlayerId | null };
/**
 * `hitStopTicks` is the deterministic freeze counter from `step.ts`: a clean
 * hit sets 3, a knockout 5, and the counter counts down once per fighting tick.
 * It is optional: absent means 0 and it is omitted from the wire when idle.
 * `mode` is absent for Score Brawl; it is present only for the newer
 * rules-driven modes.
 * `arena` is absent for the station and present only for arenas with their own
 * gameplay data, so station snapshots keep their historical bytes.
 * `hazards` is present only, as `false`, in a match with arena events switched off.
 * `startTick` is the tick the match was created at; absent means 0 and it is
 * omitted, so only a later online match carries it (see `matchTick`).
 */
export type GameState = { tick: number; startTick?: number; fighters: Fighter[]; /** Present only while at least one object exists; canonically omitted when empty. */ objects?: SimObject[]; phase: Phase; countdownTicks: number; remainingTicks: number; hitStopTicks?: number; events: GameEvent[]; mode?: ModeId; /** Present only in wave mode; canonically omitted everywhere else. */ wave?: WaveState; /** Present only outside the station; canonically omitted for the default arena. */ arena?: ArenaId; /** Match options fixed at creation. Bot skill is read by the bot policy only; normal is omitted. */ botDifficulty?: ChosenBotDifficulty; /** Present only when the room turned items off. */ itemsOff?: true; /** Present only when the room turned arena events off. */ hazards?: false };
