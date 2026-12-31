/**
 * Three-match campaign prototype (CAMPAIGN-CORE, docs/CAMPAIGN_PROTOTYPE.md).
 * Like a series, it lives around the simulation and never in it: each stage is
 * an ordinary match, judged by the mode's own result rules. Pure data: no
 * clock, randomness, storage, UI or network.
 *
 * The stages, their order and their opponents are an unapproved proposal.
 */
import { MODE_IDS, matchDurationTicks, modeRules, type MatchDurationMinutes } from './modes';
import { isChosenBotDifficulty, type ChosenBotDifficulty } from './matchOptions';
import { rankedWinner, rankMatch } from './ranking';
import { matchWinnerSide } from './series';
import { COUNTDOWN_TICKS, createState, type MatchSetup } from './step';
import type { ArenaId, GameEvent, GameState, ModeId, PlayerId, Team } from './types';

export const CAMPAIGN_PLAYER: PlayerId = 'P1';
const MAX_BOTS = 7;

export type CampaignStage = {
  readonly id: string;
  readonly mode: ModeId;
  /** Absent means the station. */
  readonly arena?: ArenaId;
  /** Opponents in slots P2 onwards. In wave mode they are the enemy slots. */
  readonly bots: number;
  /** Omitted is the two-minute match. */
  readonly durationMinutes?: MatchDurationMinutes;
  /** Omitted is normal. */
  readonly botDifficulty?: ChosenBotDifficulty;
};

/** A frozen copy of the known fields; every one of them is validated as a primitive. */
function copyStage({ id, mode, arena, bots, durationMinutes, botDifficulty }: CampaignStage): CampaignStage {
  return Object.freeze({
    id, mode, bots,
    ...(arena === undefined ? {} : { arena }),
    ...(durationMinutes === undefined ? {} : { durationMinutes }),
    ...(botDifficulty === undefined ? {} : { botDifficulty }),
  });
}

const copyStages = (stages: readonly CampaignStage[]): readonly CampaignStage[] =>
  Object.freeze(Array.from(stages, copyStage));

export const CAMPAIGN_STAGES: readonly CampaignStage[] = copyStages([
  { id: 'station', mode: 'score-brawl', bots: 2 },
  { id: 'mesku', mode: 'last-man-standing', arena: 'mesku', bots: 2 },
  // Two enemy slots field both fighters of the second and the boss wave.
  { id: 'schoolyard', mode: 'wave', arena: 'koulu', bots: 2 },
]);

export type CampaignState = {
  readonly stages: readonly CampaignStage[];
  /** Index of the stage to play; `stages.length` once the campaign is won. */
  readonly stage: number;
  /** Matches already lost or drawn on this stage. */
  readonly retries: number;
  /** Matches recorded, retries included. */
  readonly played: number;
};

/**
 * The match to play, and the token its result is reported with: only the object
 * `campaignMatch` issued for this very campaign value is accepted, not a copy.
 */
export type CampaignMatch = {
  /** 1-based number of this match in the campaign. */
  readonly number: number;
  readonly stageId: string;
  /** Ready for `createState`; the caller may add costumes (`archetypes`, `specials`). */
  readonly setup: Readonly<MatchSetup>;
  readonly botIds: readonly PlayerId[];
};

/** Tokens by campaign value. In memory only: no randomness, nothing to save. */
const issued = new WeakMap<CampaignState, CampaignMatch>();
/** Campaign values whose result is in. Each has at most one successor. */
const recorded = new WeakSet<CampaignState>();

export type CampaignOutcome = 'win' | 'loss' | 'draw';

export const campaignCompleted = (campaign: CampaignState): boolean => campaign.stage >= campaign.stages.length;

function stageBots(stage: CampaignStage): PlayerId[] {
  return Array.from({ length: stage.bots }, (_, index) => `P${index + 2}`);
}

function stageSetup(stage: CampaignStage): MatchSetup {
  const ids = [CAMPAIGN_PLAYER, ...stageBots(stage)];
  return {
    ids,
    mode: stage.mode,
    ...(stage.arena === undefined ? {} : { arena: stage.arena }),
    ...(stage.durationMinutes === undefined ? {} : { durationMinutes: stage.durationMinutes }),
    ...(stage.botDifficulty === undefined ? {} : { botDifficulty: stage.botDifficulty }),
    ...(stage.mode === 'wave'
      ? { teams: Object.fromEntries(ids.map(id => [id, id === CAMPAIGN_PLAYER ? 'players' : 'enemies'])) as Record<PlayerId, Team> }
      : {}),
  };
}

/** A campaign at its first stage. Unplayable stage data fails here, not mid-campaign. */
export function newCampaign(definitions: readonly CampaignStage[] = CAMPAIGN_STAGES): CampaignState {
  // Copy first, so what is validated is what is played.
  const stages = copyStages(definitions);
  if (!stages.length) throw new Error('A campaign needs at least one stage');
  if (new Set(stages.map(stage => stage.id)).size !== stages.length) throw new Error('Campaign stage ids must be unique');
  for (const stage of stages) {
    if (typeof stage.id !== 'string' || !stage.id) throw new Error('Invalid campaign stage id');
    if (!MODE_IDS.includes(stage.mode)) throw new Error('Invalid campaign stage mode');
    if (stage.arena !== undefined && typeof stage.arena !== 'string') throw new Error('Invalid campaign stage arena');
    // `createState` leaves `normal` out of the state, so no result could ever match it.
    if (stage.botDifficulty !== undefined && !isChosenBotDifficulty(stage.botDifficulty)) {
      throw new Error('Invalid campaign stage bot difficulty');
    }
    if (!Number.isInteger(stage.bots) || stage.bots < 1 || stage.bots > MAX_BOTS) {
      throw new Error('Invalid campaign stage bot count');
    }
    createState(stageSetup(stage));
  }
  return Object.freeze({ stages, stage: 0, retries: 0, played: 0 });
}

/** The match to play next, or null once the campaign is won. */
export function campaignMatch(campaign: CampaignState): CampaignMatch | null {
  const stage = campaign.stages[campaign.stage];
  if (!stage) return null;
  let match = issued.get(campaign);
  if (!match) {
    const setup = stageSetup(stage);
    Object.freeze(setup.ids);
    if (setup.teams) Object.freeze(setup.teams);
    match = Object.freeze({
      number: campaign.played + 1, stageId: stage.id,
      setup: Object.freeze(setup), botIds: Object.freeze(stageBots(stage)),
    });
    issued.set(campaign, match);
  }
  return match;
}

function isStageMatch(stage: CampaignStage, state: GameState): boolean {
  const setup = stageSetup(stage);
  return (state.mode ?? 'score-brawl') === stage.mode
    && state.arena === stage.arena
    && state.botDifficulty === stage.botDifficulty
    && state.itemsOff === undefined
    && state.hazards === undefined
    && state.fighters.length === setup.ids!.length
    && state.fighters.every((fighter, index) =>
      fighter.id === setup.ids![index] && fighter.team === setup.teams?.[fighter.id]);
}

/**
 * Whether the match clock started at the stage's length. `GameState` does not
 * keep the setup's duration, but `step` counts every tick and takes one off the
 * clock per fighting tick, except on the tick that clears the last wave.
 */
function hasStageClock(stage: CampaignStage, finished: GameState, end: GameEvent): boolean {
  const length = stage.durationMinutes === undefined
    ? modeRules(stage.mode).timerTicks : matchDurationTicks(stage.durationMinutes);
  const fought = end.tick - (finished.startTick ?? 0) - COUNTDOWN_TICKS;
  return finished.remainingTicks + fought - (end.reason === 'waves-cleared' ? 1 : 0) === length;
}

/**
 * The campaign after the result of its current match. Only a win advances; a
 * loss or a draw leaves the same stage to be played again, without limit.
 *
 * `finished` is the state on the tick the match ended, or a later one together
 * with the `events` collected during the match. A token other than the current
 * one, a match that has not ended and a state that does not fit the stage are
 * refused with an error and change nothing.
 *
 * A campaign value takes one result. Reporting it again throws, also with the
 * same token and state, so a late callback that still holds an old value gets
 * no state it could put over a newer one. A refused report does not use it up.
 *
 * This guards against a caller's mistakes, not a hostile caller: the state and
 * events are whatever the caller supplies, and nothing proves they came from
 * the match the token was issued for.
 */
export function recordCampaignMatch(
  campaign: CampaignState, match: CampaignMatch, finished: GameState, events: readonly GameEvent[] = finished.events,
): { campaign: CampaignState; outcome: CampaignOutcome } {
  const stage = campaign.stages[campaign.stage];
  if (!stage) throw new Error('The campaign is already completed');
  if (recorded.has(campaign)) throw new Error('A result is already recorded for this campaign value');
  if (match !== issued.get(campaign)) {
    throw new Error('Result is not for the current campaign match');
  }
  if (!isStageMatch(stage, finished)) throw new Error('Result does not fit the campaign stage');
  const end = [...events].reverse().find(event => event.type === 'MatchEnded');
  if (finished.phase !== 'results' || !end) throw new Error('The campaign match has not ended');
  if (!hasStageClock(stage, finished, end)) throw new Error('Result does not fit the campaign stage clock');
  // The result card's rules: a shared top place is a draw, and wave is won by clearing it.
  const side = matchWinnerSide(stage.mode, end.reason ?? 'time', rankedWinner(rankMatch(finished, events), events));
  const outcome: CampaignOutcome = side === null ? 'draw'
    : side === CAMPAIGN_PLAYER || side === 'players' ? 'win' : 'loss';
  recorded.add(campaign);
  return {
    outcome,
    campaign: Object.freeze({
      stages: campaign.stages,
      stage: campaign.stage + (outcome === 'win' ? 1 : 0),
      retries: outcome === 'win' ? 0 : campaign.retries + 1,
      played: campaign.played + 1,
    }),
  };
}
