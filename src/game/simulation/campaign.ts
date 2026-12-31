/**
 * Three-match campaign prototype (CAMPAIGN-CORE, docs/CAMPAIGN_PROTOTYPE.md).
 * Like a series, it lives around the simulation and never in it: each stage is
 * an ordinary match, judged by the mode's own result rules. Pure data: no
 * clock, randomness, storage, UI or network.
 *
 * The stages, their order and their opponents are an unapproved proposal.
 */
import { MODE_IDS, type MatchDurationMinutes } from './modes';
import type { ChosenBotDifficulty } from './matchOptions';
import { rankedWinner, rankMatch } from './ranking';
import { matchWinnerSide } from './series';
import { createState, type MatchSetup } from './step';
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

export const CAMPAIGN_STAGES: readonly CampaignStage[] = [
  { id: 'station', mode: 'score-brawl', bots: 2 },
  { id: 'mesku', mode: 'last-man-standing', arena: 'mesku', bots: 2 },
  // Two enemy slots field both fighters of the second and the boss wave.
  { id: 'schoolyard', mode: 'wave', arena: 'koulu', bots: 2 },
];

export type CampaignState = {
  readonly stages: readonly CampaignStage[];
  /** Index of the stage to play; `stages.length` once the campaign is won. */
  readonly stage: number;
  /** Matches already lost or drawn on this stage. */
  readonly retries: number;
  /** Matches recorded, retries included. */
  readonly played: number;
};

export type CampaignMatch = {
  /** 1-based number of this match in the campaign. A result is accepted once. */
  readonly number: number;
  readonly stageId: string;
  /** Ready for `createState`; the caller may add costumes (`archetypes`, `specials`). */
  readonly setup: MatchSetup;
  readonly botIds: readonly PlayerId[];
};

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
    ...(stage.arena ? { arena: stage.arena } : {}),
    ...(stage.durationMinutes ? { durationMinutes: stage.durationMinutes } : {}),
    ...(stage.botDifficulty ? { botDifficulty: stage.botDifficulty } : {}),
    ...(stage.mode === 'wave'
      ? { teams: Object.fromEntries(ids.map(id => [id, id === CAMPAIGN_PLAYER ? 'players' : 'enemies'])) as Record<PlayerId, Team> }
      : {}),
  };
}

/** A campaign at its first stage. Unplayable stage data fails here, not mid-campaign. */
export function newCampaign(stages: readonly CampaignStage[] = CAMPAIGN_STAGES): CampaignState {
  if (!stages.length) throw new Error('A campaign needs at least one stage');
  if (new Set(stages.map(stage => stage.id)).size !== stages.length) throw new Error('Campaign stage ids must be unique');
  for (const stage of stages) {
    if (!MODE_IDS.includes(stage.mode)) throw new Error('Invalid campaign stage mode');
    if (!Number.isInteger(stage.bots) || stage.bots < 1 || stage.bots > MAX_BOTS) {
      throw new Error('Invalid campaign stage bot count');
    }
    createState(stageSetup(stage));
  }
  return { stages, stage: 0, retries: 0, played: 0 };
}

/** The match to play next, or null once the campaign is won. */
export function campaignMatch(campaign: CampaignState): CampaignMatch | null {
  const stage = campaign.stages[campaign.stage];
  if (!stage) return null;
  return { number: campaign.played + 1, stageId: stage.id, setup: stageSetup(stage), botIds: stageBots(stage) };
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
 * The campaign after the result of its current match. Only a win advances; a
 * loss or a draw leaves the same stage to be played again, without limit.
 *
 * `finished` is the state on the tick the match ended, or a later one together
 * with the `events` collected during the match. A result for any other match
 * than the current one, a match that has not ended and a match that does not
 * fit the stage are refused with an error and change nothing.
 */
export function recordCampaignMatch(
  campaign: CampaignState, match: CampaignMatch, finished: GameState, events: readonly GameEvent[] = finished.events,
): { campaign: CampaignState; outcome: CampaignOutcome } {
  const stage = campaign.stages[campaign.stage];
  if (!stage) throw new Error('The campaign is already completed');
  if (match.number !== campaign.played + 1 || match.stageId !== stage.id) {
    throw new Error('Result is not for the current campaign match');
  }
  if (!isStageMatch(stage, finished)) throw new Error('Result does not fit the campaign stage');
  const end = [...events].reverse().find(event => event.type === 'MatchEnded');
  if (finished.phase !== 'results' || !end) throw new Error('The campaign match has not ended');
  // The result card's rules: a shared top place is a draw, and wave is won by clearing it.
  const side = matchWinnerSide(stage.mode, end.reason ?? 'time', rankedWinner(rankMatch(finished, events), events));
  const outcome: CampaignOutcome = side === null ? 'draw'
    : side === CAMPAIGN_PLAYER || side === 'players' ? 'win' : 'loss';
  return {
    outcome,
    campaign: {
      stages: campaign.stages,
      stage: campaign.stage + (outcome === 'win' ? 1 : 0),
      retries: outcome === 'win' ? 0 : campaign.retries + 1,
      played: campaign.played + 1,
    },
  };
}
