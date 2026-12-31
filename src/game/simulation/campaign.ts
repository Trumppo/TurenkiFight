/**
 * Three-match campaign prototype (CAMPAIGN-CORE, docs/CAMPAIGN_PROTOTYPE.md).
 * Like a series, it lives around the simulation and never in it: each stage is
 * an ordinary match, judged by the mode's own result rules. Pure data: no
 * clock, randomness, storage, UI or network, and nothing remembered outside the
 * values themselves. Campaign values, tickets and reports are JSON data, and
 * every transition is a function of its arguments alone.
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

/**
 * Which campaign a value belongs to. The caller chooses both, and must not give
 * the same pair to two campaigns whose reports could meet: nothing here can
 * tell them apart.
 */
export type CampaignIdentity = {
  readonly campaignId: string;
  /** For instance raised each time the same campaign id is started over. */
  readonly generation: number;
};

export type CampaignOutcome = 'win' | 'loss' | 'draw';

/** A result that has been applied: its attempt is used up. */
export type CampaignResult = {
  readonly attempt: number;
  readonly stageId: string;
  readonly outcome: CampaignOutcome;
};

export type CampaignState = CampaignIdentity & {
  /** Raised by every applied transition. */
  readonly version: number;
  readonly stages: readonly CampaignStage[];
  /** Index of the stage to play; `stages.length` once the campaign is won. */
  readonly stage: number;
  /** Matches already lost or drawn on this stage. */
  readonly retries: number;
  /** Matches started, abandoned ones included. */
  readonly attempts: number;
  /** The one attempt a result is accepted for, or null when none is running. */
  readonly activeAttempt: number | null;
  readonly results: readonly CampaignResult[];
};

/** What a result is reported against: the campaign value the match was read from. */
export type CampaignTicket = CampaignIdentity & {
  readonly version: number;
  readonly attempt: number;
};

export type CampaignMatch = {
  readonly ticket: CampaignTicket;
  readonly stageId: string;
  /** Ready for `createState`; the caller may add costumes (`archetypes`, `specials`). */
  readonly setup: Readonly<MatchSetup>;
  readonly botIds: readonly PlayerId[];
};

export type CampaignReport = {
  readonly ticket: CampaignTicket;
  /** The state on the tick the match ended, or a later one together with `events`. */
  readonly finished: GameState;
  /** The events collected during the match; `finished.events` when omitted. */
  readonly events?: readonly GameEvent[];
};

export type CampaignRejection =
  | 'wrong-campaign' | 'wrong-generation' | 'stale-version' | 'wrong-attempt'
  | 'completed' | 'setup-mismatch' | 'not-ended' | 'clock-mismatch';

/** A refused transition returns the very campaign value it was given. */
export type CampaignRefusal = {
  readonly applied: false;
  readonly campaign: CampaignState;
  readonly reason: CampaignRejection;
};
export type CampaignStart = { readonly applied: true; readonly campaign: CampaignState } | CampaignRefusal;
export type CampaignRecord =
  | { readonly applied: true; readonly campaign: CampaignState; readonly outcome: CampaignOutcome }
  | CampaignRefusal;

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

/** A frozen copy, so a value restored from JSON is as fixed as a new one afterwards. */
function seal(campaign: CampaignState): CampaignState {
  return Object.freeze({
    ...campaign,
    stages: copyStages(campaign.stages),
    results: Object.freeze(campaign.results.map(result => Object.freeze({ ...result }))),
  });
}

const refuse = (campaign: CampaignState, reason: CampaignRejection): CampaignRefusal =>
  Object.freeze({ applied: false, campaign, reason });

/** Compare-and-swap: the caller's view must be of this campaign as it is now. */
function mismatch(
  campaign: CampaignState, seen: CampaignIdentity & { readonly version: number },
): CampaignRejection | null {
  if (seen.campaignId !== campaign.campaignId) return 'wrong-campaign';
  if (seen.generation !== campaign.generation) return 'wrong-generation';
  return seen.version === campaign.version ? null : 'stale-version';
}

/** A campaign at its first stage. Unplayable data fails here, not mid-campaign. */
export function newCampaign(
  { campaignId, generation }: CampaignIdentity, definitions: readonly CampaignStage[] = CAMPAIGN_STAGES,
): CampaignState {
  if (typeof campaignId !== 'string' || !campaignId) throw new Error('Invalid campaign id');
  if (!Number.isSafeInteger(generation) || generation < 0) throw new Error('Invalid campaign generation');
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
  return seal({
    campaignId, generation, version: 0, stages, stage: 0, retries: 0, attempts: 0, activeAttempt: null, results: [],
  });
}

/**
 * Starts the next attempt. `seen` is the campaign value the player acted on, so
 * a repeated or late request is refused. Starting again while an attempt is
 * running abandons it: its result is no longer accepted.
 */
export function startCampaignMatch(
  campaign: CampaignState, seen: CampaignIdentity & { readonly version: number },
): CampaignStart {
  const reason = mismatch(campaign, seen) ?? (campaignCompleted(campaign) ? 'completed' : null);
  if (reason) return refuse(campaign, reason);
  const attempt = campaign.attempts + 1;
  return Object.freeze({
    applied: true,
    campaign: seal({ ...campaign, version: campaign.version + 1, attempts: attempt, activeAttempt: attempt }),
  });
}

/** The running attempt's match, or null when none is running. */
export function campaignMatch(campaign: CampaignState): CampaignMatch | null {
  const stage = campaign.stages[campaign.stage];
  const attempt = campaign.activeAttempt;
  if (!stage || attempt === null) return null;
  const setup = stageSetup(stage);
  Object.freeze(setup.ids);
  if (setup.teams) Object.freeze(setup.teams);
  const { campaignId, generation, version } = campaign;
  return Object.freeze({
    ticket: Object.freeze({ campaignId, generation, version, attempt }),
    stageId: stage.id,
    setup: Object.freeze(setup),
    botIds: Object.freeze(stageBots(stage)),
  });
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
 * The result reducer. Only a win advances; a loss or a draw leaves the same
 * stage to be played again, without limit. A report that is not for the running
 * attempt of this value, or whose state does not fit the stage, is refused and
 * the value comes back unchanged.
 *
 * Being a pure function, it gives the same successor every time it gets the
 * same value and report. A caller therefore always passes the campaign it holds
 * now, never one captured earlier: against the successor, the same report is
 * stale.
 *
 * The checks catch a caller's mistakes, not a hostile caller: the state and
 * events are whatever the caller supplies, and nothing proves they came from
 * the match the ticket was read for.
 */
export function recordCampaignMatch(campaign: CampaignState, report: CampaignReport): CampaignRecord {
  const { ticket, finished, events = finished.events } = report;
  const stale = mismatch(campaign, ticket);
  if (stale) return refuse(campaign, stale);
  const stage = campaign.stages[campaign.stage];
  if (!stage || ticket.attempt !== campaign.activeAttempt) return refuse(campaign, 'wrong-attempt');
  if (!isStageMatch(stage, finished)) return refuse(campaign, 'setup-mismatch');
  const end = [...events].reverse().find(event => event.type === 'MatchEnded');
  if (finished.phase !== 'results' || !end) return refuse(campaign, 'not-ended');
  if (!hasStageClock(stage, finished, end)) return refuse(campaign, 'clock-mismatch');
  // The result card's rules: a shared top place is a draw, and wave is won by clearing it.
  const side = matchWinnerSide(stage.mode, end.reason ?? 'time', rankedWinner(rankMatch(finished, events), events));
  const outcome: CampaignOutcome = side === null ? 'draw'
    : side === CAMPAIGN_PLAYER || side === 'players' ? 'win' : 'loss';
  return Object.freeze({
    applied: true,
    outcome,
    campaign: seal({
      ...campaign,
      version: campaign.version + 1,
      stage: campaign.stage + (outcome === 'win' ? 1 : 0),
      retries: outcome === 'win' ? 0 : campaign.retries + 1,
      activeAttempt: null,
      results: [...campaign.results, { attempt: ticket.attempt, stageId: stage.id, outcome }],
    }),
  });
}
