/**
 * Local practice (docs/PRACTICE_MODE.md). Headless and deterministic: an
 * ordinary `step` followed by the practice rules, so the match simulation is
 * not changed. There is no clock, no score and no knockout; health and cooldowns
 * come back (the player's special move is ready at once), and the chosen item
 * never runs out.
 */
import { GUARD_COOLDOWN_TICKS, GUARD_TICKS } from './closeCombat';
import { createState, step, type MatchSetup } from './step';
import type { Fighter, GameState, ObjectKind, PlayerId, PlayerInput, SimObject } from './types';
import { ITEM_LIFETIME_TICKS } from './items';
import { isDazed } from './specials';

export const PRACTICE_PLAYER = 'P1';
export const PRACTICE_OPPONENT = 'P2';
export const PRACTICE_BEHAVIOURS = ['stand', 'block', 'bot'] as const;
export type PracticeBehaviour = (typeof PRACTICE_BEHAVIOURS)[number];

/** Health is full again this long after the last damage. */
export const PRACTICE_HP_REFILL_TICKS = 90;
/** Health is full again at once below this; more than any one hit takes. */
export const PRACTICE_HP_FLOOR = 40;
/** A thrown or broken item is replaced after this long. */
export const PRACTICE_ITEM_RESTOCK_TICKS = 60;

export type PracticeSetup = Pick<MatchSetup, 'archetypes' | 'specials' | 'arena' | 'hazards' | 'botDifficulty'>;

export type PracticeSession = {
  readonly state: GameState;
  readonly behaviour: PracticeBehaviour;
  readonly item: ObjectKind | null;
  /** Tick each fighter last lost health. */
  readonly hurtAt: Readonly<Record<PlayerId, number>>;
  /** Tick the chosen item was found missing. */
  readonly itemGoneAt?: number;
};

const START = { [PRACTICE_PLAYER]: { x: 150, y: 165, facing: 1 }, [PRACTICE_OPPONENT]: { x: 234, y: 165, facing: -1 } } as const;

export function createPracticeSession(
  setup: PracticeSetup = {}, behaviour: PracticeBehaviour = 'stand', item: ObjectKind | null = null,
): PracticeSession {
  const state = createState({ ...setup, ids: [PRACTICE_PLAYER, PRACTICE_OPPONENT], phase: 'fighting', items: false });
  for (const fighter of state.fighters) Object.assign(fighter, START[fighter.id as keyof typeof START]);
  // The press that chose practice is still down: it is not a jump or a punch.
  state.fighters[0]!.previousButtons = ['punch', 'kick', 'jumpkick', 'jump'];
  return setPracticeItem({ state, behaviour, item: null, hurtAt: {} }, item);
}

export function setPracticeBehaviour(session: PracticeSession, behaviour: PracticeBehaviour): PracticeSession {
  return { ...session, behaviour };
}

/** An item at the player's feet, picked up as soon as the player is free to. */
function itemAtPlayer(state: GameState, kind: ObjectKind): SimObject {
  const player = state.fighters.find(fighter => fighter.id === PRACTICE_PLAYER)!;
  return { id: 'O1', kind, x: player.x, y: player.y, z: 0, state: 'ground' };
}

/** Replaces whatever lies or is held with one of this kind, or with nothing. */
export function setPracticeItem(session: PracticeSession, item: ObjectKind | null): PracticeSession {
  const { objects: _old, ...state } = session.state;
  const { itemGoneAt: _gone, ...rest } = session;
  return { ...rest, item, state: item ? { ...state, objects: [itemAtPlayer(state, item)] } : state };
}

const canRaiseGuard = (fighter: Fighter): boolean =>
  !fighter.koTimer && !fighter.downTicks && !fighter.hitstun && fighter.z === 0 && fighter.vz === 0 &&
  fighter.carriedBy === undefined && fighter.thrownBy === undefined && !fighter.grabFrames && !fighter.throwFrames &&
  !isDazed(fighter);

/** A standing or blocking opponent turns to the player and does nothing else. */
function poseOpponent(state: GameState, behaviour: PracticeBehaviour): GameState {
  if (behaviour === 'bot') return state;
  const player = state.fighters.find(fighter => fighter.id === PRACTICE_PLAYER)!;
  return {
    ...state,
    fighters: state.fighters.map(fighter => {
      if (fighter.id !== PRACTICE_OPPONENT || !canRaiseGuard(fighter)) return fighter;
      const posed: Fighter = { ...fighter, facing: player.x < fighter.x ? -1 : 1, attackMove: null, attackFrames: 0, attackCooldown: 0 };
      if (behaviour === 'block') posed.guardFrames = GUARD_TICKS;
      else delete posed.guardFrames;
      return posed;
    }),
  };
}

/**
 * One tick. The opponent's input counts only while it is a bot; the caller
 * makes it, as in a local match.
 */
export function stepPractice(session: PracticeSession, inputs: PlayerInput[]): PracticeSession {
  const before = poseOpponent(session.state, session.behaviour);
  const next = step(before, session.behaviour === 'bot' ? inputs : inputs.filter(i => i.playerId !== PRACTICE_OPPONENT));
  next.remainingTicks = before.remainingTicks;
  const hurtAt = { ...session.hurtAt };
  for (const fighter of next.fighters) {
    fighter.score = 0;
    fighter.koCount = 0;
    fighter.hitsReceived = 0;
    if (fighter.health < before.fighters.find(f => f.id === fighter.id)!.health) hurtAt[fighter.id] = next.tick;
    if (fighter.health < PRACTICE_HP_FLOOR || next.tick - (hurtAt[fighter.id] ?? 0) >= PRACTICE_HP_REFILL_TICKS) {
      fighter.health = 100;
    }
    // The guard's recovery still happens; only the wait for the next one goes.
    if (fighter.guardFrames && fighter.guardFrames <= GUARD_COOLDOWN_TICKS) delete fighter.guardFrames;
    // The player's special move is ready again at once; a bot recharges as in a match.
    if (fighter.id === PRACTICE_PLAYER) delete fighter.specialCooldown;
    // A daze runs its course, without the immunity after it.
    if (fighter.dazeFrames && !isDazed(fighter)) delete fighter.dazeFrames;
  }
  for (const object of next.objects ?? []) {
    delete object.spawnTick;
    if (object.expiresAt !== undefined) object.expiresAt = next.tick + ITEM_LIFETIME_TICKS;
  }
  const { itemGoneAt, ...rest } = session;
  const result: PracticeSession = { ...rest, state: next, hurtAt };
  if (!session.item || next.objects?.some(object => object.kind === session.item)) return result;
  const goneAt = itemGoneAt ?? next.tick;
  if (next.tick - goneAt < PRACTICE_ITEM_RESTOCK_TICKS) return { ...result, itemGoneAt: goneAt };
  return setPracticeItem(result, session.item);
}
