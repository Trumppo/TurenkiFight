import { botInput, botPersonality } from '../input/botPolicy';
import type { BotPersonality } from '../input/botProfiles';
import type { GameState, PlayerId, PlayerInput } from '../simulation/types';

/**
 * Autopilot for an agent-controlled fighter (AGENT-AUTOPILOT, slice 1). Pure:
 * no clock, no randomness, no mutation of the state it is given.
 *
 * It does not contain a second bot. It reuses `botInput` with the built-in bot
 * personalities, so an agent that picks an intent plays as that bot would. The
 * owner approved on 2026-12-31 that the in-game bot may play on behalf of an
 * external browser agent, provided the match log shows it.
 *
 * `botPersonality` depends on the seed and on the slot's place in the roster, so
 * an intent is reached by choosing a seed. The chosen seed depends only on the
 * base seed, the slot and the intent (and on the roster order), so it is the
 * same on every tick of a match. Choosing it per tick would make the bot's
 * windowed decisions flip from tick to tick.
 */

/** What the agent wants its fighter to do. `balanced` keeps the match's own personality. */
export const AUTOPILOT_INTENTS = ['attack', 'evade', 'items', 'throw', 'air', 'balanced'] as const;
export type AutopilotIntent = (typeof AUTOPILOT_INTENTS)[number];

/** The bot personality each intent asks for. */
export const INTENT_PERSONALITY: Readonly<Record<Exclude<AutopilotIntent, 'balanced'>, BotPersonality>> = {
  attack: 'brawler',
  evade: 'dodger',
  items: 'collector',
  throw: 'thrower',
  air: 'jumper',
};

/** Button labels the simulation writes into `previousButtons` (mirrors `step.ts`). */
const BUTTON_LABELS = ['punch', 'kick', 'jumpkick', 'jump'] as const;

/** Seeds tried before giving up. Each candidate has about a one in five chance of the wanted personality. */
const SEED_SEARCH_LIMIT = 4096;

export type AutopilotRequest = {
  readonly state: GameState;
  /** The player id of the fighter, e.g. `P1`. */
  readonly slot: PlayerId;
  /** Defaults to `balanced`. */
  readonly intent?: AutopilotIntent;
  /**
   * The buttons last SENT for this slot, taken from the caller's own frames. The
   * snapshot lags, so `previousButtons` in `state` may not say what is held.
   */
  readonly sentButtons?: readonly string[];
  /** The match's bot seed. The chosen seed is derived from it. */
  readonly seed: number;
};

export type AutopilotResult =
  | { readonly ok: true; readonly input: PlayerInput; readonly seed: number; readonly personality: BotPersonality }
  | { readonly ok: false; readonly reason: 'unknown-slot' | 'fixed-personality' | 'no-seed' };

/** The buttons a frame presses, in the simulation's labels. */
export function buttonsOf(input: PlayerInput): string[] {
  return [
    ...(input.punch || input.attack ? ['punch'] : []),
    ...(input.kick ? ['kick'] : []),
    ...(input.jumpkick ? ['jumpkick'] : []),
    ...(input.jump ? ['jump'] : []),
  ];
}

/**
 * The seed under which `slot` is dealt the personality of `intent`, starting
 * from `seed`. `balanced` returns `seed` unchanged. `undefined` when no seed in
 * the search gives that personality.
 */
export function autopilotSeed(state: GameState, slot: PlayerId, intent: AutopilotIntent, seed: number): number | undefined {
  if (intent === 'balanced') return seed;
  const wanted = INTENT_PERSONALITY[intent];
  for (let k = 0; k < SEED_SEARCH_LIMIT; k++) {
    const candidate = (seed ^ Math.imul(k, 0x9e3779b1)) >>> 0;
    if (botPersonality(state, slot, candidate) === wanted) return candidate;
  }
  return undefined;
}

/**
 * One tick of input for an agent-controlled fighter. The result depends only on
 * the request. `state` is not changed: the sent buttons go into a copy.
 */
export function autopilotInput(request: AutopilotRequest): AutopilotResult {
  const { state, slot, seed } = request;
  const intent = request.intent ?? 'balanced';
  const self = state.fighters.find(fighter => fighter.id === slot);
  if (!self) return { ok: false, reason: 'unknown-slot' };
  // A wave enemy's personality is fixed by its kind, so no seed can give another.
  if (intent !== 'balanced' && self.enemy !== undefined) return { ok: false, reason: 'fixed-personality' };
  const chosen = autopilotSeed(state, slot, intent, seed);
  if (chosen === undefined) return { ok: false, reason: 'no-seed' };

  const sent = (request.sentButtons ?? []).filter(label => (BUTTON_LABELS as readonly string[]).includes(label));
  const view: GameState = {
    ...state,
    fighters: state.fighters.map(fighter => fighter.id === slot ? { ...fighter, previousButtons: [...sent] } : fighter),
  };
  return {
    ok: true,
    input: botInput(view, slot, chosen),
    seed: chosen,
    personality: botPersonality(state, slot, chosen),
  };
}
