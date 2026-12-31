/**
 * Summary of one match recorder log (`src/game/agent/cli/recorderCore.mjs`).
 * Offline: it reads one file and writes Markdown and JSON into
 * `artifacts-agentplay/report`. Usage is in `docs/AGENT_BROWSER_PLAY.md`.
 *
 * Another process wrote the log, so nothing in it is trusted. A record is used
 * only when every field read from it has the expected shape, and a string only
 * when it is one of a closed list or a slot id. No other text, key, path or
 * file name reaches a report or an error message.
 */
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const REPORT_VERSION = 4;
export const REPORT_DIRECTORY = 'artifacts-agentplay/report';
const MAX_LOG_BYTES = 32 * 1024 * 1024;
const MAX_LINE_CHARS = 64 * 1024;
/** `DEFAULT_ACT_LIMIT` of the recorder; `--limit` may set any whole number up to `MAX_LIMIT`. */
export const DEFAULT_LIMIT = 4;
const MAX_LIMIT = 10_000;
const MAX_LOGGED_REFUSALS = 100;
/** How far a recorded duration may place a start on the wrong side of a moment: rounding and a slow write. */
const CLOCK_SLACK_MS = 5;

const AGENTS = ['alpha', 'beta'] as const;
type Agent = (typeof AGENTS)[number];
export const OUTCOMES = ['expired', 'replaced', 'released', 'blur', 'timeout', 'match-over', 'disconnected'] as const;
export const REFUSALS =
  ['wrong-agent', 'invalid', 'duplicate-seq', 'not-fighting', 'link-stale', 'wrong-match', 'stale'] as const;
export const END_REASONS = ['elimination', 'frag-limit', 'time', 'waves-cleared'] as const;
const FAILURES = ['timeout', 'exit', 'bad-output'] as const;
const RECORDER_REFUSALS = ['invalid', 'busy', 'observe-limit', 'unknown-observation', 'limit-reached'] as const;
const BUTTONS = ['jump', 'punch', 'kick', 'jumpkick'] as const;
export const CONNECTIONS = ['idle', 'connecting', 'joined', 'running', 'ended', 'closed', 'error'] as const;
export const PHASES = ['lobby', 'countdown', 'fighting', 'results'] as const;
const REQUESTS = ['observe', 'act', 'auto', 'other'] as const;
/** The reasons the recorder gives each kind of request. */
const REFUSED_WITH: Record<(typeof REQUESTS)[number], readonly string[]> = {
  observe: ['invalid', 'busy', 'observe-limit'],
  act: ['invalid', 'unknown-observation', 'limit-reached'],
  auto: ['invalid', 'unknown-observation', 'limit-reached'],
  other: [],
};
/**
 * The autopilot's report, as `src/game/agent/agentControl.ts` writes it and
 * `recorderView.mjs` copies it. Frames are counted by who chose them; a neutral
 * frame is counted once more by why it was neutral.
 */
export const FRAME_SOURCES = ['model-act', 'policy-model-intent', 'policy-default', 'neutral-failsafe'] as const;
export const NEUTRAL_REASONS = ['idle', 'stale-snapshot', 'not-fighting', 'error', 'policy-refused'] as const;
/** Column titles for the neutral reasons: waiting ones are not held back, the others are. */
const NEUTRAL_LABELS: Record<(typeof NEUTRAL_REASONS)[number], string> = {
  idle: 'idle (waiting)',
  'stale-snapshot': 'stale-snapshot (held back)',
  'not-fighting': 'not-fighting (waiting)',
  error: 'error (held back)',
  'policy-refused': 'policy-refused (held back)',
};
export const INTENTS = ['attack', 'evade', 'items', 'throw', 'air', 'balanced'] as const;
const CHANGE_KINDS = ['on', 'intent', 'expired', 'off'] as const;
const SOURCES = ['model', 'default'] as const;
const CHANGE_REASONS = ['match-over', 'disconnected', 'released'] as const;
const MAX_AUTOPILOT_MATCHES = 8;
const MAX_AUTOPILOT_CHANGES = 500;
const MAX_VALID_TICKS = 3600;

/** The message is fixed text: never anything read from the file or its path. */
export class MatchLogError extends Error {}

/** Thrown inside the parser when a record does not have the expected shape. */
const REJECT = Symbol('reject');
const reject = (): never => {
  throw REJECT;
};

type Json = Record<string, unknown>;
const object = (value: unknown): Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Json : reject();
const array = (value: unknown, max: number): unknown[] =>
  Array.isArray(value) && value.length <= max ? value : reject();
const int = (value: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): number =>
  Number.isSafeInteger(value) && (value as number) >= min && (value as number) <= max ? value as number : reject();
const num = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : reject());
const bool = (value: unknown): boolean => (typeof value === 'boolean' ? value : reject());
const oneOf = <T extends string>(allowed: readonly T[], value: unknown): T =>
  allowed.includes(value as T) ? value as T : reject();
/** A word the recorder writes itself when the page said something it did not know. */
const word = <T extends string>(allowed: readonly T[], value: unknown) =>
  oneOf<T | 'unrecognized'>([...allowed, 'unrecognized'], value);
const slot = (value: unknown): string =>
  typeof value === 'string' && /^P[1-8]$/.test(value) ? value : reject();
const orNull = <T>(value: unknown, check: (value: unknown) => T): T | null => (value === null ? null : check(value));
const agentName = (value: unknown): Agent => oneOf(AGENTS, value);

type Reply =
  | { ok: true; outcome: string | null; framesSent: number | null; tick: number | null }
  | { ok: true; intent: string | null; source: string | null; tick: number | null; expiresAtTick: number | null }
  | { ok: false; reason: string | null; failure?: string };

type Input = { moveX: number; moveY: number; jump: boolean; punch: boolean; kick: boolean; jumpkick: boolean };

/** What an `act` asked for, or what an `auto` asked for. Logs from before `auto` have only `act`. */
type Sent = { seq: number; match: number; basedOnTick: number } & (
  | { kind: 'act'; ticks: number; input: Input }
  | { kind: 'auto'; intent: (typeof INTENTS)[number] | null; validTicks: number | null }
);

export type ActionRow = Sent & {
  action: number;
  replyToActMs: number;
  observationsSince: number;
  /** Null when the log holds no result for the request. */
  callMs: number | null;
  reply: Reply | null;
};

export interface AutopilotChange {
  tick: number | null;
  kind: string;
  intent: string;
  source: string;
  reason: string | null;
}

export interface AutopilotMatch {
  match: number;
  sent: number;
  frames: Record<(typeof FRAME_SOURCES)[number], number>;
  neutral: Record<(typeof NEUTRAL_REASONS)[number], number>;
  errors: number;
  changes: AutopilotChange[];
  droppedChanges: number;
}

interface Result {
  match: number;
  tick: number | null;
  observedBy: Agent;
  winner: string | null;
  reason: string | null;
  ranking: Array<{ id: string | null; rank: number | null; metric: number | null }>;
  fighters: Array<{
    id: string | null;
    score: number | null;
    health: number | null;
    eliminated: boolean | null;
    frags: number | null;
    deaths: number | null;
  }>;
}

interface EndCounts {
  actsUsed: number;
  actsRemaining: number;
  observations: number;
  refused: number;
  outsideWrapperActs: number;
}

type LogRecord = { n: number; atMs: number } & (
  | { type: 'session-start'; limit: number; maxObservations: number; autopilotReport: boolean }
  | {
      type: 'observe';
      agent: Agent;
      purpose: 'agent' | 'final';
      callMs: number;
      you: string | null;
      seq: number;
      match: number;
      tick: number | null;
      running: boolean;
      phase: string | null;
      /** The result row the recorder writes after this observation, if the match had ended. */
      ended: Result | null;
    }
  | { type: 'observe-failed'; agent: Agent; purpose: 'agent' | 'final'; callMs: number | null; failure: string }
  | { type: 'act-request'; agent: Agent; observationRecord: number; row: ActionRow }
  | { type: 'act-result'; agent: Agent; action: number; callMs: number; reply: Reply }
  | { type: 'result'; result: Result }
  | { type: 'refused'; agent: Agent | null; request: (typeof REQUESTS)[number]; reason: string }
  | { type: 'undelivered'; agent: Agent; of: number }
  | { type: 'outside-wrapper-act'; agent: Agent; pageSeq: number }
  | { type: 'autopilot'; agent: Agent; matches: AutopilotMatch[] }
  | { type: 'autopilot-failed'; agent: Agent; failure: string }
  | {
      type: 'session-end';
      limit: number;
      agents: Record<Agent, EndCounts>;
      unknownRefused: number;
      result: 'recorded' | 'missing';
      recordingComplete: boolean;
    }
);

function sent(value: unknown, kind: 'act' | 'auto'): Sent {
  const command = object(value);
  const seq = int(command.seq);
  const match = int(command.match);
  const basedOnTick = int(command.basedOnTick);
  if (kind === 'auto') {
    return {
      kind, seq, match, basedOnTick,
      intent: orNull(command.intent, intent => oneOf(INTENTS, intent)),
      validTicks: orNull(command.validTicks, ticks => int(ticks, 1, MAX_VALID_TICKS)),
    };
  }
  const input = object(command.input);
  const axis = (move: unknown) => int(move, -1, 1);
  return {
    kind, seq, match, basedOnTick,
    ticks: int(command.ticks, 1, 120),
    input: {
      moveX: axis(input.moveX),
      moveY: axis(input.moveY),
      jump: bool(input.jump),
      punch: bool(input.punch),
      kick: bool(input.kick),
      jumpkick: bool(input.jumpkick),
    },
  };
}

function replyOf(value: unknown): Reply {
  const reply = object(value);
  if (bool(reply.ok)) {
    // An `auto` reply has a source; an `act` reply has an outcome.
    if ('source' in reply) {
      return {
        ok: true,
        intent: orNull(reply.intent, intent => word(INTENTS, intent)),
        source: orNull(reply.source, source => word(SOURCES, source)),
        tick: orNull(reply.tick, tick => int(tick)),
        expiresAtTick: orNull(reply.expiresAtTick, tick => int(tick)),
      };
    }
    return {
      ok: true,
      outcome: orNull(reply.outcome, outcome => word(OUTCOMES, outcome)),
      framesSent: orNull(reply.framesSent, frames => int(frames)),
      tick: orNull(reply.tick, tick => int(tick)),
    };
  }
  if (reply.reason === 'cli-failed') return { ok: false, reason: 'cli-failed', failure: oneOf(FAILURES, reply.failure) };
  return { ok: false, reason: orNull(reply.reason, reason => word(REFUSALS, reason)) };
}

function resultOf(record: Json): Result {
  const result = object(record.result);
  return {
    match: int(record.match),
    tick: orNull(record.tick, tick => int(tick)),
    observedBy: agentName(record.observedBy),
    winner: orNull(result.winner, slot),
    reason: orNull(result.reason, reason => word(END_REASONS, reason)),
    ranking: array(result.ranking, 8).map(entry => {
      const rank = object(entry);
      return { id: orNull(rank.id, slot), rank: orNull(rank.rank, int), metric: orNull(rank.metric, num) };
    }),
    fighters: array(record.fighters, 16).map(entry => {
      const fighter = object(entry);
      return {
        id: orNull(fighter.id, slot),
        score: orNull(fighter.score, num),
        health: orNull(fighter.health, num),
        eliminated: orNull(fighter.eliminated, bool),
        frags: orNull(fighter.frags, num),
        deaths: orNull(fighter.deaths, num),
      };
    }),
  };
}

function endCounts(value: unknown): EndCounts {
  const counts = object(value);
  return {
    actsUsed: int(counts.actsUsed),
    actsRemaining: int(counts.actsRemaining),
    observations: int(counts.observations),
    refused: int(counts.refused),
    outsideWrapperActs: int(counts.outsideWrapperActs),
  };
}

function observed(view: Json, observedBy: Agent) {
  const match = int(view.match);
  const connection = orNull(view.connection, value => word(CONNECTIONS, value));
  autopilotState(view.autopilot);
  return {
    you: orNull(view.you, slot),
    seq: int(view.seq, 1),
    match,
    tick: orNull(view.tick, tick => int(tick)),
    running: connection === 'running',
    phase: orNull(view.phase, phase => word(PHASES, phase)),
    ended: connection === 'ended' && view.result !== null
      ? resultOf({ match, tick: view.tick, observedBy, result: view.result, fighters: view.fighters })
      : null,
  };
}

/** The autopilot state an observation carries, checked but not kept; absent in older logs. */
function autopilotState(value: unknown): void {
  if (value === undefined || value === null) return;
  const state = object(value);
  oneOf(INTENTS, state.intent);
  oneOf(SOURCES, state.source);
  orNull(state.expiresAtTick, tick => int(tick));
}

function autopilotMatchOf(value: unknown): AutopilotMatch {
  const match = object(value);
  const frames = object(match.frames);
  const neutral = object(match.neutral);
  return {
    match: int(match.match),
    sent: int(match.sent),
    frames: Object.fromEntries(FRAME_SOURCES.map(source => [source, int(frames[source])])) as AutopilotMatch['frames'],
    neutral: Object.fromEntries(NEUTRAL_REASONS.map(reason => [reason, int(neutral[reason])])) as AutopilotMatch['neutral'],
    errors: int(match.errors),
    changes: array(match.changes, MAX_AUTOPILOT_CHANGES).map(entry => {
      const change = object(entry);
      return {
        tick: orNull(change.tick, tick => int(tick)),
        kind: word(CHANGE_KINDS, change.kind),
        intent: word(INTENTS, change.intent),
        source: word(SOURCES, change.source),
        reason: orNull(change.reason, reason => word(CHANGE_REASONS, reason)),
      };
    }),
    droppedChanges: int(match.droppedChanges),
  };
}

/** The record of one line, or `'unknown-type'`; throws `REJECT` for a bad shape. */
function parseRecord(line: string): LogRecord | 'unknown-type' {
  if (line.length > MAX_LINE_CHARS) reject();
  let data: unknown;
  try {
    data = JSON.parse(line);
  } catch {
    reject();
  }
  const record = object(data);
  if (record.v !== 1 || typeof record.type !== 'string') reject();
  const base = { n: int(record.n, 1), atMs: int(record.atMs) };
  const agent = () => agentName(record.agent);
  const purpose = () => oneOf(['agent', 'final'] as const, record.purpose);
  switch (record.type) {
    case 'session-start':
      return {
        ...base, type: 'session-start',
        limit: int(record.limit, 1, MAX_LIMIT), maxObservations: int(record.maxObservations, 1, MAX_LIMIT),
        // Absent in logs from before the autopilot report: those are read without its checks.
        autopilotReport: record.autopilotReport === undefined ? false : bool(record.autopilotReport),
      };
    case 'observe': {
      const by = agent();
      return {
        ...base, type: 'observe', agent: by, purpose: purpose(),
        callMs: int(record.callMs), ...observed(object(record.view), by),
      };
    }
    case 'observe-failed':
      return {
        ...base, type: 'observe-failed', agent: agent(), purpose: purpose(),
        callMs: orNull(record.callMs, ms => int(ms)), failure: oneOf(FAILURES, record.failure),
      };
    case 'act-request': {
      // Logs from before `auto` have no kind: every request there is an `act`.
      const kind = record.kind === undefined ? 'act' : oneOf(['act', 'auto'] as const, record.kind);
      return {
        ...base, type: 'act-request', agent: agent(), observationRecord: int(record.observationRecord, 1),
        row: {
          action: int(record.action, 1),
          ...sent(record.command, kind),
          replyToActMs: int(record.replyToActMs),
          observationsSince: int(record.observationsSince),
          callMs: null,
          reply: null,
        },
      };
    }
    case 'act-result':
      return {
        ...base, type: 'act-result', agent: agent(), action: int(record.action, 1),
        callMs: int(record.callMs), reply: replyOf(record.reply),
      };
    case 'result':
      return { ...base, type: 'result', result: resultOf(record) };
    case 'refused':
      return {
        ...base, type: 'refused', agent: orNull(record.agent, agentName), request: oneOf(REQUESTS, record.request),
        reason: oneOf(RECORDER_REFUSALS, record.reason),
      };
    case 'undelivered':
      return { ...base, type: 'undelivered', agent: agent(), of: int(record.of, 1) };
    case 'outside-wrapper-act':
      return { ...base, type: 'outside-wrapper-act', agent: agent(), pageSeq: int(record.pageSeq) };
    case 'autopilot':
      return {
        ...base, type: 'autopilot', agent: agent(),
        matches: array(record.matches, MAX_AUTOPILOT_MATCHES).map(autopilotMatchOf),
      };
    case 'autopilot-failed':
      return { ...base, type: 'autopilot-failed', agent: agent(), failure: oneOf(FAILURES, record.failure) };
    case 'session-end': {
      const agents = object(record.agents);
      return {
        ...base, type: 'session-end', limit: int(record.limit, 1, MAX_LIMIT),
        agents: { alpha: endCounts(agents.alpha), beta: endCounts(agents.beta) },
        unknownRefused: int(record.unknownRefused),
        result: oneOf(['recorded', 'missing'] as const, record.result),
        recordingComplete: bool(record.recordingComplete),
      };
    }
    default:
      return 'unknown-type';
  }
}

export interface Spread {
  count: number;
  min: number | null;
  median: number | null;
  max: number | null;
}

/** The median of an even number of values is the mean of the middle two. */
export function spread(values: readonly number[]): Spread {
  const sorted = [...values].sort((a, b) => a - b);
  const count = sorted.length;
  if (!count) return { count, min: null, median: null, max: null };
  const middle = Math.floor(count / 2);
  const median = count % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
  return { count, min: sorted[0]!, median, max: sorted[count - 1]! };
}

const tally = (values: readonly string[]): Record<string, number> => {
  const counts: Record<string, number> = {};
  for (const value of [...values].sort()) counts[value] = (counts[value] ?? 0) + 1;
  return counts;
};

/**
 * The autopilot's frames of one agent, summed over the matches its page reported.
 * `waiting` and `heldBack` are kept apart: an idle frame (no lease, no autopilot)
 * is waiting, not a fail-safe; the autopilot holding back is a different thing.
 */
function autopilotSummary(name: Agent, records: readonly LogRecord[]) {
  const reports = records.filter(record => record.type === 'autopilot' && record.agent === name);
  const matches = reports.flatMap(report => (report.type === 'autopilot' ? report.matches : []));
  const failedReads = records.filter(record => record.type === 'autopilot-failed' && record.agent === name).length;
  const sum = (pick: (match: AutopilotMatch) => number) => matches.reduce((total, match) => total + pick(match), 0);
  const frames = Object.fromEntries(FRAME_SOURCES.map(source => [source, sum(match => match.frames[source])])) as
    AutopilotMatch['frames'];
  const neutral = Object.fromEntries(NEUTRAL_REASONS.map(reason => [reason, sum(match => match.neutral[reason])])) as
    AutopilotMatch['neutral'];
  const sent = sum(match => match.sent);
  const builtIn = frames['policy-model-intent'] + frames['policy-default'];
  return {
    recorded: reports.length > 0,
    failedReads,
    matches,
    totals: {
      sent,
      frames,
      neutral,
      waiting: neutral.idle + neutral['not-fighting'],
      heldBack: neutral['stale-snapshot'] + neutral.error + neutral['policy-refused'],
      errors: sum(match => match.errors),
      intentChanges: sum(match => match.changes.length),
      droppedChanges: sum(match => match.droppedChanges),
      builtInFrames: builtIn,
      builtInShare: sent > 0 ? builtIn / sent : null,
      /** Where the built-in bot chose most frames, the match says nothing about the models. */
      mostlyBuiltIn: sent > 0 && builtIn * 2 > sent,
    },
  };
}

function agentSummary(name: Agent, records: readonly LogRecord[], rows: readonly ActionRow[], limit: number) {
  const own = records.filter(record => 'agent' in record && record.agent === name);
  const observes = own.filter(record => record.type === 'observe');
  const failed = own.filter(record => record.type === 'observe-failed');
  const replies = rows.flatMap(row => (row.reply ? [row.reply] : []));
  return {
    slots: [...new Set(observes.flatMap(record => (record.you ? [record.you] : [])))].sort(),
    actionLimit: limit,
    /** Both kinds share the limit: an `auto` takes an action as an `act` does. */
    actionRequests: rows.length,
    actRequests: rows.filter(row => row.kind === 'act').length,
    autoRequests: rows.filter(row => row.kind === 'auto').length,
    actionResults: {
      ok: replies.filter(reply => reply.ok).length,
      notOk: replies.filter(reply => !reply.ok).length,
      missing: rows.length - replies.length,
      outcomes: tally(replies.flatMap(reply => (reply.ok && 'outcome' in reply ? [reply.outcome ?? 'none'] : []))),
      autoIntents: tally(replies.flatMap(reply =>
        reply.ok && 'source' in reply ? [`${reply.intent ?? 'none'} (${reply.source ?? 'none'})`] : [])),
      refusals: tally(replies.flatMap(reply =>
        reply.ok ? [] : [reply.failure ? `cli-failed:${reply.failure}` : reply.reason ?? 'none'])),
    },
    ticksRequested: rows.reduce((sum, row) => sum + (row.kind === 'act' ? row.ticks : 0), 0),
    framesSentReported: replies.reduce((sum, reply) =>
      sum + (reply.ok && 'framesSent' in reply ? reply.framesSent ?? 0 : 0), 0),
    observations: observes.filter(record => record.purpose === 'agent').length,
    observationFailures: failed.filter(record => record.purpose === 'agent').length,
    finalLookFailures: failed.filter(record => record.purpose === 'final').length,
    recorderRefusals: tally(own.flatMap(record => (record.type === 'refused' ? [record.reason] : []))),
    undelivered: own.filter(record => record.type === 'undelivered').length,
    outsideWrapperActs: own.filter(record => record.type === 'outside-wrapper-act').length,
    replyToActMs: spread(rows.map(row => row.replyToActMs)),
    observeCallMs: spread(observes.filter(record => record.purpose === 'agent').map(record => record.callMs)),
    actCallMs: spread(rows.flatMap(row => (row.callMs === null ? [] : [row.callMs]))),
    autopilot: autopilotSummary(name, records),
    actions: rows,
  };
}

type Observation = Extract<LogRecord, { type: 'observe' }>;

/** Contradictions between records that the recorder could not have written; each is counted. */
const ISSUES = [
  'timeOrderBreaks',
  'duplicateActionRecords',
  'actionNumberBreaks',
  'actionsOverLimit',
  'requestsWithoutObservation',
  'commandSeqMismatches',
  'commandMatchMismatches',
  'commandTickMismatches',
  'observationsSinceMismatches',
  'resultsWithoutRequest',
  'requestsWithoutResult',
  'okOnUnplayableObservation',
  'resultsUnlikeTheirRequest',
  'durationsLongerThanTheLog',
  'duplicateResults',
  'resultsUnlikeTheirObservation',
  'endedObservationsWithoutResult',
  'refusalsUnlikeTheLog',
  'observationsOverLimit',
  'undeliveredWithoutTarget',
  'outsideActMismatches',
  'finalLookBreaks',
  'autopilotBreaks',
  'autopilotFailures',
  'autopilotSumMismatches',
] as const;

/** What the recorder held for one agent, rebuilt from its records. */
const newTrail = () => ({
  /** Token `seq:match:tick` to the number of the first delivered observation with it. */
  tokens: new Map<string, number>(),
  /** Observation record number to the count of observe requests at that point. */
  ordinals: new Map<number, number>(),
  observations: 0,
  /** Requests since the last observation record: when each was written, and what it counted. */
  requests: [] as Array<{ atMs: number; oneMore: boolean }>,
  actions: new Map<number, { row: ActionRow; observation: Observation | null; atMs: number }>(),
  lastAction: 0,
  /** Page sequence numbers that may have been accepted, and those on their way. */
  accepted: new Set<number>(),
  sending: new Map<number, number>(),
  lastFlaggedSeq: 0,
  finalLooks: 0,
  /** Autopilot reports of this agent, good or failed: one is expected when the log says so. */
  autopilot: 0,
});

const token = (seq: number, match: number, tick: number) => `${seq}:${match}:${tick}`;

/**
 * Follows the records as `recorderCore.mjs` writes them. The recorder takes an
 * action on any delivered observation with a tick, whatever its phase or
 * `usable`; the page then judges it, so a refusal is never a contradiction. An
 * accepted one is, if the observation it names could not have led to it.
 */
function crossCheck(records: readonly LogRecord[], start: Extract<LogRecord, { type: 'session-start' }>) {
  const issues = Object.fromEntries(ISSUES.map(name => [name, 0])) as Record<(typeof ISSUES)[number], number>;
  const flag = (name: (typeof ISSUES)[number]) => {
    issues[name] += 1;
  };
  const trails: Record<Agent, ReturnType<typeof newTrail>> = { alpha: newTrail(), beta: newTrail() };
  const byNumber = new Map<number, LogRecord>();
  const results: Result[] = [];
  /** Match number to the first record that saw it ended. */
  const firstEnded = new Map<number, number>();
  const playedMatches = new Set<number>();
  const undelivered = new Set<number>();
  let shuttingDown = false;
  let previous: LogRecord | undefined;

  for (const record of records) {
    if (record.atMs < (previous?.atMs ?? 0)) flag('timeOrderBreaks');
    // Written just before the observation that showed it.
    if (previous?.type === 'outside-wrapper-act' && !(record.type === 'observe' && record.agent === previous.agent)) {
      flag('outsideActMismatches');
    }
    switch (record.type) {
      case 'observe':
      case 'observe-failed': {
        const trail = trails[record.agent];
        const own = record.purpose === 'agent';
        if (own) {
          if (shuttingDown) flag('finalLookBreaks');
          trail.observations += 1;
          // One under way at a request was counted by it; one begun later was not.
          const began = record.atMs - (record.callMs ?? 0);
          for (const { atMs, oneMore } of trail.requests.splice(0)) {
            if (oneMore ? began > atMs + CLOCK_SLACK_MS : began < atMs - CLOCK_SLACK_MS) {
              flag('observationsSinceMismatches');
            }
          }
          if (trail.observations > start.maxObservations) flag('observationsOverLimit');
        } else {
          shuttingDown = true;
          trail.finalLooks += 1;
        }
        if (record.type !== 'observe') break;
        // The recorder's own rule for an action it did not send.
        const last = record.seq - 1;
        const expected = last !== 0 && last !== trail.lastFlaggedSeq && !trail.accepted.has(last) &&
          !trail.sending.get(last);
        const flagged = previous?.type === 'outside-wrapper-act' && previous.agent === record.agent
          ? previous.pageSeq
          : null;
        if (expected ? flagged !== last : flagged !== null) flag('outsideActMismatches');
        if (expected) trail.lastFlaggedSeq = last;
        if (own) {
          trail.ordinals.set(record.n, trail.observations);
          if (record.tick !== null) {
            const held = token(record.seq, record.match, record.tick);
            if (!trail.tokens.has(held)) trail.tokens.set(held, record.n);
          }
        }
        if (record.ended) {
          if (!firstEnded.has(record.match)) firstEnded.set(record.match, record.n);
        } else if (record.running && record.match > 0) playedMatches.add(record.match);
        break;
      }
      case 'act-request': {
        const trail = trails[record.agent];
        const { row } = record;
        if (shuttingDown) flag('finalLookBreaks');
        playedMatches.add(row.match);
        if (trail.actions.has(row.action)) {
          flag('duplicateActionRecords');
          break;
        }
        if (row.action !== trail.lastAction + 1) flag('actionNumberBreaks');
        trail.lastAction = row.action;
        if (row.action > start.limit) flag('actionsOverLimit');
        const basis = byNumber.get(record.observationRecord);
        const observation = basis?.type === 'observe' && basis.agent === record.agent && basis.purpose === 'agent'
          ? basis
          : null;
        if (!observation) flag('requestsWithoutObservation');
        else {
          if (row.seq !== observation.seq) flag('commandSeqMismatches');
          if (row.match !== observation.match) flag('commandMatchMismatches');
          if (row.basedOnTick !== observation.tick) flag('commandTickMismatches');
          // Of equal tokens the recorder holds the first one delivered.
          if (observation.tick !== null &&
              trail.tokens.get(token(observation.seq, observation.match, observation.tick)) !== observation.n) {
            flag('requestsWithoutObservation');
          }
          const since = trail.observations - trail.ordinals.get(observation.n)!;
          // One more than is written so far means an observation was under way.
          const oneMore = row.observationsSince === since + 1;
          if (!oneMore && row.observationsSince !== since) flag('observationsSinceMismatches');
          trail.requests.push({ atMs: record.atMs, oneMore });
          if (row.replyToActMs > record.atMs - observation.atMs + 1) flag('durationsLongerThanTheLog');
        }
        trail.sending.set(row.seq, (trail.sending.get(row.seq) ?? 0) + 1);
        trail.actions.set(row.action, { row: { ...row }, observation, atMs: record.atMs });
        break;
      }
      case 'act-result': {
        const trail = trails[record.agent];
        const action = trail.actions.get(record.action);
        if (shuttingDown) flag('finalLookBreaks');
        if (!action) {
          flag('resultsWithoutRequest');
          break;
        }
        const { row, observation } = action;
        if (row.reply) {
          flag('duplicateActionRecords');
          break;
        }
        const { reply } = record;
        Object.assign(row, { callMs: record.callMs, reply });
        trail.sending.set(row.seq, (trail.sending.get(row.seq) ?? 0) - 1);
        // As the recorder: without a reply from the page it may have been taken.
        if (reply.ok || reply.failure) trail.accepted.add(row.seq);
        if (record.callMs > record.atMs - action.atMs + 1) flag('durationsLongerThanTheLog');
        if (!reply.ok) break;
        if (row.kind === 'auto') {
          // The page takes an intent while running, in the countdown or the fight.
          if (observation && (!observation.running || !['countdown', 'fighting'].includes(observation.phase ?? ''))) {
            flag('okOnUnplayableObservation');
          }
          if (!('source' in reply)) {
            flag('resultsUnlikeTheirRequest');
            break;
          }
          // No intent asked for means the page's default; an intent means the model's, held for validTicks.
          const { intent, source, tick, expiresAtTick } = reply;
          const expiryFits = source === 'default' ? expiresAtTick === null
            : expiresAtTick !== null && (tick === null || row.validTicks === null || expiresAtTick === tick + row.validTicks);
          if (intent !== (row.intent ?? 'balanced') || source !== (row.intent === null ? 'default' : 'model') ||
              !expiryFits || (tick !== null && tick < row.basedOnTick)) {
            flag('resultsUnlikeTheirRequest');
          }
          break;
        }
        if (!('outcome' in reply)) {
          flag('resultsUnlikeTheirRequest');
          break;
        }
        // The page accepts only while running; a match's results do not turn back.
        if (observation && (!observation.running || observation.phase === 'results')) flag('okOnUnplayableObservation');
        const { framesSent, outcome, tick } = reply;
        if ((framesSent !== null && (framesSent > row.ticks || (outcome === 'expired' && framesSent !== row.ticks))) ||
            (tick !== null && tick < row.basedOnTick)) {
          flag('resultsUnlikeTheirRequest');
        }
        break;
      }
      case 'result':
        // One per match number, written straight after the first observation that saw the end.
        if (results.some(result => result.match === record.result.match)) flag('duplicateResults');
        else if (previous?.type !== 'observe' || firstEnded.get(record.result.match) !== previous.n ||
            JSON.stringify(previous.ended) !== JSON.stringify(record.result)) {
          flag('resultsUnlikeTheirObservation');
        }
        results.push(record.result);
        break;
      case 'autopilot': {
        trails[record.agent].autopilot += 1;
        if (!shuttingDown) flag('autopilotBreaks');
        for (const match of record.matches) {
          const framed = FRAME_SOURCES.reduce((sum, source) => sum + match.frames[source], 0);
          const neutral = NEUTRAL_REASONS.reduce((sum, reason) => sum + match.neutral[reason], 0);
          // Every sent frame has one source, and every neutral frame one reason, which is also counted as neutral-failsafe.
          if (match.sent !== framed || neutral !== match.frames['neutral-failsafe']) flag('autopilotSumMismatches');
        }
        break;
      }
      case 'autopilot-failed':
        trails[record.agent].autopilot += 1;
        if (!shuttingDown) flag('autopilotBreaks');
        flag('autopilotFailures');
        break;
      case 'refused': {
        const trail = record.agent === null ? null : trails[record.agent];
        const possible = trail === null
          ? record.request === 'other' && record.reason === 'invalid'
          : REFUSED_WITH[record.request].includes(record.reason) &&
            (record.reason !== 'limit-reached' || trail.actions.size >= start.limit) &&
            (record.reason !== 'observe-limit' || trail.observations >= start.maxObservations);
        if (!possible) flag('refusalsUnlikeTheLog');
        break;
      }
      case 'undelivered': {
        const trail = trails[record.agent];
        const target = byNumber.get(record.of);
        if (shuttingDown) flag('finalLookBreaks');
        const reply = target?.type === 'act-result' || (target?.type === 'observe' && target.purpose === 'agent');
        if (!reply || target.agent !== record.agent || undelivered.has(record.of)) {
          flag('undeliveredWithoutTarget');
          break;
        }
        undelivered.add(record.of);
        if (target.type !== 'observe' || target.tick === null) break;
        // An observation that never arrived cannot be acted on.
        for (const action of trail.actions.values()) {
          if (action.observation?.n === target.n) flag('requestsWithoutObservation');
        }
        const held = token(target.seq, target.match, target.tick);
        if (trail.tokens.get(held) === target.n) trail.tokens.delete(held);
        break;
      }
    }
    byNumber.set(record.n, record);
    previous = record;
  }

  const resultMatches = new Set(results.map(result => result.match));
  const ended = records.at(-1)?.type === 'session-end';
  for (const name of AGENTS) {
    const trail = trails[name];
    issues.observationsSinceMismatches += trail.requests.filter(request => request.oneMore).length;
    for (const { row } of trail.actions.values()) if (row.reply === null) flag('requestsWithoutResult');
    // The recorder looks once at each tab before it writes the session end.
    if (ended && trail.finalLooks !== 1) flag('finalLookBreaks');
    // Its autopilot report is read once, after those looks, when the log says it was: an older log has none.
    if (ended && trail.autopilot !== (start.autopilotReport ? 1 : 0)) flag('autopilotBreaks');
  }
  issues.endedObservationsWithoutResult = [...firstEnded.keys()].filter(match => !resultMatches.has(match)).length;

  return {
    issues,
    results,
    rows: (name: Agent) => [...trails[name].actions.values()].map(({ row }) => row).sort((a, b) => a.action - b.action),
    matchesWithoutResult: [...playedMatches].filter(match => !resultMatches.has(match)).sort((a, b) => a - b),
  };
}

export type MatchReport = ReturnType<typeof buildReport>;

export function buildReport(bytes: Uint8Array) {
  if (bytes.length > MAX_LOG_BYTES) throw new MatchLogError('The log is too large');
  const lines = Buffer.from(bytes).toString('utf8').split('\n');
  // A complete record ends in a newline; anything after the last one was cut off.
  const tornLastLine = lines.pop() !== '';
  const records: LogRecord[] = [];
  let rejectedLines = 0;
  let unknownTypeRecords = 0;
  let sessionStarts = 0;
  let ended = false;
  let linesAfterSessionEnd = 0;
  for (const line of lines) {
    // The recorder writes nothing after its session end, so nothing there is used.
    const late = ended;
    if (late) linesAfterSessionEnd += 1;
    try {
      const record = parseRecord(line);
      if (record === 'unknown-type') unknownTypeRecords += 1;
      else {
        if (record.type === 'session-start') sessionStarts += 1;
        if (!late) records.push(record);
        if (record.type === 'session-end') ended = true;
      }
    } catch (error) {
      if (error !== REJECT) throw error;
      rejectedLines += 1;
    }
  }
  const start = records[0];
  if (start?.type !== 'session-start' || start.n !== 1) {
    throw new MatchLogError('Not a match recorder log: it does not begin with a session start');
  }
  if (sessionStarts > 1) {
    throw new MatchLogError('More than one session start: give the log of one recorder instance');
  }

  const { issues, results, rows, matchesWithoutResult } = crossCheck(records, start);

  const agents = Object.fromEntries(AGENTS.map(name => [
    name,
    agentSummary(name, records, rows(name), start.limit),
  ])) as Record<Agent, ReturnType<typeof agentSummary>>;
  const unattributedRefusals = tally(records.flatMap(record =>
    record.type === 'refused' && record.agent === null ? [record.reason] : []));

  const end = records.at(-1);
  const sessionEnd = end?.type === 'session-end' ? end : null;
  // The recorder writes down its first 100 refusals and counts all of them.
  const everyRefusalWritten = records.filter(record => record.type === 'refused').length < MAX_LOGGED_REFUSALS;
  const refusalsAgree = (stated: number, written: Record<string, number>) => {
    const total = Object.values(written).reduce((sum, count) => sum + count, 0);
    return everyRefusalWritten ? stated === total : stated >= total;
  };
  const sessionEndMismatches = sessionEnd === null ? [] : [
    sessionEnd.limit !== start.limit && 'limit',
    sessionEnd.result !== (results.length ? 'recorded' : 'missing') && 'result',
    !refusalsAgree(sessionEnd.unknownRefused, unattributedRefusals) && 'unknownRefused',
    ...AGENTS.flatMap(name => {
      const stated = sessionEnd.agents[name];
      const seen = agents[name];
      return [
        stated.actsUsed !== seen.actionRequests && `${name}.actsUsed`,
        stated.actsRemaining !== start.limit - stated.actsUsed && `${name}.actsRemaining`,
        stated.observations !== seen.observations + seen.observationFailures && `${name}.observations`,
        stated.outsideWrapperActs !== seen.outsideWrapperActs && `${name}.outsideWrapperActs`,
        !refusalsAgree(stated.refused, seen.recorderRefusals) && `${name}.refused`,
      ];
    }),
  ].filter((mismatch): mismatch is string => mismatch !== false);

  const checks = {
    sessionEndPresent: sessionEnd !== null,
    recordingCompleteStated: sessionEnd?.recordingComplete ?? null,
    tornLastLine,
    rejectedLines,
    unknownTypeRecords,
    linesAfterSessionEnd,
    numberingBreaks: records.filter((record, index) => record.n !== (records[index - 1]?.n ?? 0) + 1).length,
    ...issues,
    sessionEndMismatches,
  };
  const used = { alpha: agents.alpha.actionRequests, beta: agents.beta.actionRequests };

  return {
    reportVersion: REPORT_VERSION,
    input: { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') },
    quota: {
      configuredPerAgent: start.limit,
      isRecorderDefault: start.limit === DEFAULT_LIMIT,
      actionRequests: used,
      sameNumberOfActions: used.alpha === used.beta,
      bothUsedAll: used.alpha === start.limit && used.beta === start.limit,
    },
    /** Whether the log is of a recorder that writes the autopilot report; older logs are not checked for it. */
    autopilotReport: start.autopilotReport,
    recordsUsed: records.length,
    lastRecordAtMs: records.at(-1)!.atMs,
    checks,
    /** Consistency only: it says nothing about who wrote the log or what else happened. */
    logLooksComplete: sessionEnd?.recordingComplete === true && !tornLastLine &&
      Object.values(checks).every(value => typeof value !== 'number' || value === 0) &&
      sessionEndMismatches.length === 0,
    sessionEnd: sessionEnd && {
      atMs: sessionEnd.atMs,
      result: sessionEnd.result,
      recordingComplete: sessionEnd.recordingComplete,
      agents: sessionEnd.agents,
      unknownRefused: sessionEnd.unknownRefused,
    },
    unattributedRefusals,
    results,
    /** Match numbers, as each tab counts them, seen running but with no result record. */
    matchesWithoutResult,
    agents,
    notMeasured: ['modelDecisionMs', 'pageToServerMs', 'serverMs'],
    limitations: LIMITATIONS,
  };
}
export const LIMITATIONS: readonly string[] = [
  'The log was written by another process and is not authenticated. This report checks its shape, not its truth.',
  'The log checks compare records with each other. A log rewritten consistently passes them, and what the page ' +
    'judged (link, sequence number, age of an observation) cannot be repeated from the log.',
  '`replyToActMs` runs from the recorder handing an observation to an agent until the matching `act` request arrives. ' +
    'It includes the agent harness, shell, command line helper start-up and model time, and anything done in between. ' +
    'It is not model decision time, network latency or server latency.',
  '`callMs` is the recorder running its helper. For `act` it includes the lease playing out. It is not a latency.',
  'The action limit holds for one recorder instance. A restarted recorder counts from zero; other logs are not read.',
  'Whether the configured limit was the intended one is not in the log. Compare two runs only when it is, the runs ' +
    'share it and both agents made the same number of actions.',
  'Each tab counts its own matches, and the recorder keeps one result for each match number. A reloaded tab can ' +
    'repeat a number, and then a later result is not in the log.',
  'The recorder is not a security boundary. Anyone with a shell on this computer can drive the tabs directly, ' +
    'with `agentTab.mjs` or the unauthenticated loopback DevTools (CDP) port, past the limit.',
  'An outside-wrapper action is detected only from the page sequence number. A direct call the page refused, ' +
    '`release`, lobby presses and scripts that skip the agent interface are not seen; an action made in a tab ' +
    'before the recorder started is reported too. A count of zero does not prove that none happened.',
  'The log does not say which model or person was behind an agent name, and does not show that both had the same ' +
    'instructions or tools. This report is not evidence of a fair match or of which model plays better.',
  'The server ticks each input frame reached are not in the log.',
  'With the autopilot the built-in bot chose frames of the fighter (`policy-*`). A match where it chose most of them says ' +
    'nothing about model skill; the autopilot section gives the share for each agent. Even less than half, the result is ' +
    'not the model alone.',
  'The page keeps only its last 8 matches of autopilot report, and the recorder reads it once, when it stops. Earlier ' +
    'matches of a long run are not in the log.',
  'A log from before the autopilot has no autopilot report and is read without its checks. `idle` frames are waiting, ' +
    'not fail-safes, and are reported apart from the frames the autopilot held back.',
];

const cell = (value: number | string | boolean | null) => (value === null ? '�' : String(value));
const counts = (values: Record<string, number>) =>
  Object.entries(values).map(([key, count]) => `${key} ${count}`).join(', ') || 'none';
const table = (header: readonly string[], rows: ReadonlyArray<ReadonlyArray<string>>) => [
  `| ${header.join(' | ')} |`,
  `|${header.map(() => ' --- ').join('|')}|`,
  ...rows.map(row => `| ${row.join(' | ')} |`),
];

const describeReply = (reply: Reply | null) => {
  if (!reply) return 'no result recorded';
  if (reply.ok) {
    return 'outcome' in reply ? `ok, ${cell(reply.outcome)}` : `ok, intent ${cell(reply.intent)} (${cell(reply.source)})`;
  }
  return `not ok, ${cell(reply.reason)}${reply.failure ? ` (${reply.failure})` : ''}`;
};

const framesOf = (reply: Reply | null) => (reply?.ok && 'framesSent' in reply ? cell(reply.framesSent) : '�');

const describeInput = (input: Input) =>
  [`x ${input.moveX}`, `y ${input.moveY}`, ...BUTTONS.filter(button => input[button])].join(', ');

const describeRequest = (row: ActionRow) => (row.kind === 'act'
  ? `${row.ticks} ticks, ${describeInput(row.input)}`
  : `intent ${row.intent ?? 'page default'}, valid ${row.validTicks ?? 'page default'} ticks`);

const autopilotFrames = (agent: MatchReport['agents'][Agent]) => (agent.autopilot.recorded
  ? Object.values(agent.autopilot.totals.frames).join(' / ')
  : agent.autopilot.failedReads ? 'read failed' : 'not recorded');

export const reportJson = (report: MatchReport) => `${JSON.stringify(report, null, 2)}\n`;

/**
 * The autopilot of each agent, match by match. Idle frames are waiting, not a
 * fail-safe, and are never counted with the frames the autopilot held back.
 */
function autopilotSection(report: MatchReport): string[] {
  const lines = [
    '', '## Autopilot', '',
    'With the autopilot the built-in bot plays the fighter, not the model. Every sent frame is counted once by who chose it. ' +
      'A neutral frame is also counted by why it was neutral: idle (no lease and no autopilot) and not-fighting are waiting; ' +
      'stale-snapshot, error and policy-refused are the autopilot holding back.',
  ];
  if (!report.autopilotReport) lines.push('', 'Not recorded: this log predates the autopilot report.');
  for (const name of AGENTS) {
    const { autopilot } = report.agents[name];
    lines.push('', `### ${name}`, '');
    if (!autopilot.recorded) {
      lines.push(autopilot.failedReads
        ? 'The autopilot report could not be read when the recorder stopped.'
        : 'No autopilot report recorded.');
      continue;
    }
    const { totals } = autopilot;
    const share = totals.builtInShare === null ? 'no frames' : `${(totals.builtInShare * 100).toFixed(1)}%`;
    lines.push(
      `The built-in bot chose ${totals.builtInFrames} of ${totals.sent} frames sent (${share}). ` +
        (totals.mostlyBuiltIn
          ? 'It played most of them, so the matches above, summed here, say nothing about model skill.'
          : totals.builtInFrames === 0
            ? 'It chose none of them.'
            : 'It played less than half of them; the result still mixes the bot with the model.'),
      '',
    );
    if (!autopilot.matches.length) {
      lines.push('No match reported.');
      continue;
    }
    lines.push(...table(['Match', 'Sent', ...FRAME_SOURCES], autopilot.matches.map(match =>
      [String(match.match), String(match.sent), ...FRAME_SOURCES.map(source => String(match.frames[source]))])));
    // The headers and the cells both follow NEUTRAL_REASONS, so they cannot disagree on order.
    lines.push('', ...table(
      ['Match', ...NEUTRAL_REASONS.map(reason => NEUTRAL_LABELS[reason]), 'Errors', 'Intent changes', 'Dropped changes'],
      autopilot.matches.map(match => [
        String(match.match), ...NEUTRAL_REASONS.map(reason => String(match.neutral[reason])),
        String(match.errors), String(match.changes.length), String(match.droppedChanges),
      ]),
    ));
    lines.push('', `Waiting ${totals.waiting}, held back ${totals.heldBack}, errors ${totals.errors}, ` +
      `intent changes ${totals.intentChanges}, dropped ${totals.droppedChanges}.`);
    if (autopilot.failedReads) lines.push('', `Reads that failed when the recorder stopped: ${autopilot.failedReads}.`);
  }
  return lines;
}

export function reportMarkdown(report: MatchReport): string {
  const both = (label: string, pick: (agent: MatchReport['agents'][Agent]) => string) =>
    [label, ...AGENTS.map(name => pick(report.agents[name]))];
  const times = ({ count, min, median, max }: Spread) =>
    count ? `${cell(median)} (${cell(min)}�${cell(max)}, n=${count})` : '�';
  const { quota } = report;
  const yes = (value: boolean) => (value ? 'yes' : 'no');
  const lines = [
    '# Recorded agent match',
    '',
    `Input: ${report.input.bytes} bytes, SHA-256 \`${report.input.sha256}\`. Report version ${report.reportVersion}.`,
    '',
    report.logLooksComplete
      ? 'The log is consistent with a complete recording. This does not verify that it is genuine.'
      : '**The log is incomplete or inconsistent: counts and times below may be short of what happened.**',
    '',
    '## Quota',
    '',
    `Configured: ${quota.configuredPerAgent} actions per agent (${quota.isRecorderDefault ? 'the' : 'not the'} ` +
      `recorder default of ${DEFAULT_LIMIT}).`,
    `Requested: ${AGENTS.map(name => `${name} ${quota.actionRequests[name]} of ${quota.configuredPerAgent}`).join(', ')}. ` +
      `Same number: ${yes(quota.sameNumberOfActions)}. Both used all: ${yes(quota.bothUsedAll)}.`,
    '',
    '## Log checks',
    '',
    ...table(['Check', 'Value'], Object.entries(report.checks).map(([key, value]) =>
      [key, Array.isArray(value) ? value.join(', ') || 'none' : cell(value)])),
    '',
    '## Agents',
    '',
    ...table(['Measured', ...AGENTS], [
      both('Slot', agent => agent.slots.join(', ') || '�'),
      both('Actions requested / limit', agent => `${agent.actionRequests} / ${agent.actionLimit}`),
      both('Requests: act / auto', agent => `${agent.actRequests} / ${agent.autoRequests}`),
      both('Autopilot frames: model-act / policy-model-intent / policy-default / neutral-failsafe', autopilotFrames),
      both('Results ok / not ok / missing', ({ actionResults: r }) => `${r.ok} / ${r.notOk} / ${r.missing}`),
      both('Lease outcomes', agent => counts(agent.actionResults.outcomes)),
      both('Not ok reasons', agent => counts(agent.actionResults.refusals)),
      both('Ticks requested / frames reported sent', agent => `${agent.ticksRequested} / ${agent.framesSentReported}`),
      both('Observations / failed', agent => `${agent.observations} / ${agent.observationFailures}`),
      both('Failed final looks', agent => String(agent.finalLookFailures)),
      both('Refused by the recorder', agent => counts(agent.recorderRefusals)),
      both('Undelivered replies', agent => String(agent.undelivered)),
      both('Outside-wrapper actions seen', agent => String(agent.outsideWrapperActs)),
      both('replyToActMs, median (min�max)', agent => times(agent.replyToActMs)),
      both('observe callMs, median (min�max)', agent => times(agent.observeCallMs)),
      both('act callMs, median (min�max)', agent => times(agent.actCallMs)),
    ]),
    '',
    `Refusals with no agent: ${counts(report.unattributedRefusals)}.`,
  ];
  for (const name of AGENTS) {
    lines.push('', `## Actions of ${name}`, '');
    const { actions } = report.agents[name];
    if (!actions.length) lines.push('None recorded.');
    else {
      lines.push(...table(
        ['#', 'Kind', 'From tick', 'Request', 'replyToActMs', 'Observations since', 'callMs', 'Result', 'Frames', 'End tick'],
        actions.map(row => [
          String(row.action), row.kind, String(row.basedOnTick), describeRequest(row),
          String(row.replyToActMs), String(row.observationsSince), cell(row.callMs), describeReply(row.reply),
          framesOf(row.reply), row.reply?.ok ? cell(row.reply.tick) : '�',
        ]),
      ));
    }
  }
  lines.push(...autopilotSection(report));
  lines.push('', '## Match result', '');
  if (!report.results.length) lines.push('No result record. None is derived from other records.');
  for (const match of report.matchesWithoutResult) lines.push(`Match ${match}: seen running, no result record.`, '');
  for (const result of report.results) {
    lines.push(
      `Match ${result.match}, tick ${cell(result.tick)}: winner ${cell(result.winner)}, ` +
        `reason ${cell(result.reason)} (observed through ${result.observedBy}).`,
      '',
      ...table(['Slot', 'Rank', 'Metric'], result.ranking.map(entry =>
        [cell(entry.id), cell(entry.rank), cell(entry.metric)])),
      '',
      ...table(['Slot', 'Score', 'Health', 'Eliminated', 'Frags', 'Deaths'], result.fighters.map(fighter =>
        [fighter.id, fighter.score, fighter.health, fighter.eliminated, fighter.frags, fighter.deaths].map(cell))),
      '',
    );
  }
  lines.push(
    '',
    `Session end: ${report.sessionEnd
      ? `recorded at ${report.sessionEnd.atMs} ms, result ${report.sessionEnd.result}, ` +
        `recordingComplete ${report.sessionEnd.recordingComplete}.`
      : `not in the log. The last used record is at ${report.lastRecordAtMs} ms.`}`,
    '',
    '## Not measured and limits',
    '',
    `Not measured: ${report.notMeasured.join(', ')}.`,
    '',
    ...report.limitations.map(limit => `- ${limit}`),
    '',
  );
  return lines.join('\n');
}

function readLog(path: string): Buffer {
  try {
    const info = statSync(path);
    if (info.isFile() && info.size <= MAX_LOG_BYTES) return readFileSync(path, { flag: 'r' });
  } catch {
    // The system's message names the path, so it is not passed on.
  }
  throw new MatchLogError('Cannot read the log: it must be a readable file of at most 32 MiB');
}

/** `artifacts-agentplay/report` under the project; a link or a file on the way is refused. */
function reportDirectory(projectRoot: string): string {
  let directory = realpathSync(projectRoot);
  for (const name of REPORT_DIRECTORY.split('/')) {
    directory = join(directory, name);
    if (!lstatSync(directory, { throwIfNoEntry: false })) mkdirSync(directory, { mode: 0o700 });
    if (!lstatSync(directory).isDirectory()) {
      throw new MatchLogError(`${REPORT_DIRECTORY} must consist of real directories`);
    }
  }
  return directory;
}

/**
 * Reads the log and writes the two reports, named after its content. Nothing is
 * ever overwritten: an identical report is left as it is, another one refuses.
 */
export function writeMatchReport(logPath: string, projectRoot: string): { files: string[]; complete: boolean } {
  const report = buildReport(readLog(resolve(logPath)));
  const directory = reportDirectory(projectRoot);
  const stem = `match-report-v${REPORT_VERSION}-${report.input.sha256.slice(0, 16)}`;
  const targets = [[`${stem}.md`, reportMarkdown(report)], [`${stem}.json`, reportJson(report)]] as const;
  const missing = targets.filter(([name, content]) => {
    const path = join(directory, name);
    const info = lstatSync(path, { throwIfNoEntry: false });
    if (!info) return true;
    if (info.isFile() && readFileSync(path, 'utf8') === content) return false;
    throw new MatchLogError(`Will not overwrite ${REPORT_DIRECTORY}/${name}: it holds something else`);
  });
  for (const [name, content] of missing) writeFileSync(join(directory, name), content, { flag: 'wx', mode: 0o600 });
  return { files: targets.map(([name]) => `${REPORT_DIRECTORY}/${name}`), complete: report.logLooksComplete };
}
