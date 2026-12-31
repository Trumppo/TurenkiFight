import { TICK_RATE } from '../simulation/step';
import { matchBotSeed } from '../input/botPolicy';
import type { GameState, PlayerInput } from '../simulation/types';
import { AUTOPILOT_INTENTS, autopilotInput, buttonsOf, type AutopilotIntent } from './autopilot';
import { measuredAge, observeMatch, type AgentSource } from './observation';

/**
 * Opt-in control of this tab's own fighter by an external agent
 * (`?agent=NAME`, development server only; see `docs/AGENT_BROWSER_PLAY.md`).
 *
 * An agent is far slower than the game, so it does not send frames. It leases
 * one input for a bounded number of input frames, one frame per tick. There is
 * no queue: a newer command replaces the running one. When a lease ends for any
 * reason the next frame is neutral.
 *
 * Instead of, or between, leases an agent can start the autopilot: the built-in
 * bot plays the fighter under an intent the agent picks, until the match ends,
 * the connection is lost or the agent releases it (not on blur). A lease
 * overrides it. Every frame sent is counted by who chose it (`report`).
 *
 * The agent name keeps an agent from acting in another agent's tab by mistake.
 * It is not a security boundary: whoever can evaluate script in the tab can do
 * anything the page can.
 */

export const AGENT_MAX_TICKS = 120;
export const AGENT_DEFAULT_MAX_AGE_TICKS = 10 * TICK_RATE;
export const AGENT_MAX_AGE_TICKS = 30 * TICK_RATE;
/** Wall-clock slack before a lease that is not being sampled is dropped. */
export const AGENT_TIMEOUT_SLACK_MS = 750;

const AGENT_NAME = /^[A-Za-z0-9_-]{1,32}$/;
const BUTTONS = ['jump', 'punch', 'kick', 'jumpkick'] as const;
const AXES = ['moveX', 'moveY'] as const;
const COMMAND_KEYS = ['seq', 'match', 'basedOnTick', 'ticks', 'input', 'maxAgeTicks'];
const AUTO_KEYS = ['seq', 'match', 'basedOnTick', 'intent', 'validTicks', 'maxAgeTicks'];

/** How long an intent holds before the autopilot falls back to `balanced`. */
export const AUTOPILOT_DEFAULT_VALID_TICKS = 10 * TICK_RATE;
export const AUTOPILOT_MAX_VALID_TICKS = 60 * TICK_RATE;
/** The autopilot presses nothing on a snapshot older than this. */
export const AUTOPILOT_MAX_SNAPSHOT_AGE_MS = 500;
/** Base of the bot seed; the page does not know the server's. */
const AUTOPILOT_SEED = 1;
/** Matches whose reports are kept, and intent changes kept in each. */
const MAX_REPORTS = 8;
const MAX_CHANGES = 500;

/** Who chose a sent frame. Every frame is counted in exactly one. */
export type AgentFrameSource = 'model-act' | 'policy-model-intent' | 'policy-default' | 'neutral-failsafe';
/** Why a `neutral-failsafe` frame was neutral. `idle`: no lease and no autopilot. */
export type AgentNeutralReason = 'idle' | 'stale-snapshot' | 'not-fighting' | 'error' | 'policy-refused';
export type AgentIntentSource = 'model' | 'default';

export type AgentIntentChange = {
  /** Tick of the newest snapshot when the change took effect. */
  readonly tick: number | null;
  readonly kind: 'on' | 'intent' | 'expired' | 'off';
  readonly intent: AutopilotIntent;
  readonly source: AgentIntentSource;
  /** Set for `off` only. */
  readonly reason?: 'match-over' | 'disconnected' | 'released';
};

export type AgentMatchReport = {
  match: number;
  /** Always the sum of `frames`. */
  sent: number;
  frames: Record<AgentFrameSource, number>;
  /** Sums to `frames['neutral-failsafe']`. */
  neutral: Record<AgentNeutralReason, number>;
  /** Exceptions caught in the autopilot. */
  errors: number;
  changes: AgentIntentChange[];
  droppedChanges: number;
};

type Autopilot = {
  intent: AutopilotIntent;
  source: AgentIntentSource;
  /** Null once the intent is the default. */
  expiresAtTick: number | null;
};

function emptyReport(match: number): AgentMatchReport {
  return {
    match,
    sent: 0,
    frames: { 'model-act': 0, 'policy-model-intent': 0, 'policy-default': 0, 'neutral-failsafe': 0 },
    neutral: { idle: 0, 'stale-snapshot': 0, 'not-fighting': 0, error: 0, 'policy-refused': 0 },
    errors: 0,
    changes: [],
    droppedChanges: 0,
  };
}

type Held = Omit<PlayerInput, 'playerId' | 'attack' | 'grab'> & { punch: boolean; kick: boolean; jumpkick: boolean };

export type AgentRefusal =
  | 'wrong-agent' | 'invalid' | 'duplicate-seq' | 'not-fighting' | 'link-stale' | 'wrong-match' | 'stale';

/** Why an accepted lease ended. */
export type AgentOutcome = 'expired' | 'replaced' | 'released' | 'blur' | 'timeout' | 'match-over' | 'disconnected';

export type AgentActResult =
  | { ok: true; outcome: AgentOutcome; framesSent: number; tick: number | null }
  | { ok: false; reason: AgentRefusal };

export type AgentAutoResult =
  | { ok: true; intent: AutopilotIntent; source: AgentIntentSource; tick: number; expiresAtTick: number | null }
  | { ok: false; reason: AgentRefusal };

type Lease = {
  readonly held: Held;
  readonly ticks: number;
  readonly deadline: number;
  readonly resolve: (result: AgentActResult) => void;
  readonly timer: ReturnType<typeof setTimeout>;
  framesSent: number;
};

export function agentNameFrom(raw: string | null): string | null {
  return raw !== null && AGENT_NAME.test(raw) ? raw : null;
}

const NEUTRAL: Held = { moveX: 0, moveY: 0, jump: false, punch: false, kick: false, jumpkick: false };

/** The same movement with every button up. */
const released = (held: Held): Held => ({ ...held, jump: false, punch: false, kick: false, jumpkick: false });

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function integerIn(value: unknown, min: number, max: number): value is number {
  return Number.isInteger(value) && (value as number) >= min && (value as number) <= max;
}

/** A private copy of the whitelisted controls, or null for anything else. */
function parseHeld(raw: unknown): Held | null {
  if (!isRecord(raw)) return null;
  const held: Held = { ...NEUTRAL };
  for (const [key, value] of Object.entries(raw)) {
    if ((AXES as readonly string[]).includes(key) && (value === -1 || value === 0 || value === 1)) {
      held[key as typeof AXES[number]] = value;
    } else if ((BUTTONS as readonly string[]).includes(key) && typeof value === 'boolean') {
      held[key as typeof BUTTONS[number]] = value;
    } else {
      return null;
    }
  }
  return held;
}

export class AgentControl {
  private lease: Lease | null = null;
  private lastSeq = 0;
  /** Counts matches seen by this page, so a command cannot cross into another. */
  private match = 0;
  private running = false;
  /** The buttons of the last frame handed to the controller. */
  private lastFrame: Held = NEUTRAL;
  /** A button must be up for one frame before it counts as pressed again. */
  private releaseFirst = false;
  private pilot: Autopilot | null = null;
  private reports: AgentMatchReport[] = [];

  constructor(
    readonly name: string,
    private readonly source: AgentSource,
    private readonly now: () => number = () => performance.now(),
  ) {}

  /** Call on every status change of the controller. */
  statusChanged(): void {
    const state = this.source.status.state;
    const running = state === 'running';
    if (running && !this.running) {
      this.match += 1;
      this.lastFrame = NEUTRAL;
      this.report();
    }
    this.running = running;
    if (!running) {
      const outcome = state === 'ended' ? 'match-over' : 'disconnected';
      this.interrupt(outcome);
      this.autopilotOff(outcome);
    }
  }

  observe(agent: unknown) {
    if (agent !== this.name) return { ok: false as const, reason: 'wrong-agent' as const };
    return {
      ok: true as const,
      agent: this.name,
      /** `seq`, `match` and `tick` are what the next command must carry. */
      seq: this.lastSeq + 1,
      match: this.match,
      action: this.lease ? { framesSent: this.lease.framesSent, ticks: this.lease.ticks } : null,
      autopilot: this.pilot ? { ...this.pilot } : null,
      ...observeMatch(this.source),
    };
  }

  /** Resolves when the lease ends, or at once when the command is refused. */
  act(agent: unknown, command: unknown): Promise<AgentActResult> {
    const refuse = (reason: AgentRefusal): Promise<AgentActResult> => Promise.resolve({ ok: false, reason });
    if (agent !== this.name) return refuse('wrong-agent');
    // First: outside a fight an observation has no tick to build a command from.
    const state = this.source.latestState();
    if (!this.running || state?.phase !== 'fighting') return refuse('not-fighting');
    if (!isRecord(command) || Object.keys(command).some(key => !COMMAND_KEYS.includes(key))) return refuse('invalid');
    const { ticks, input } = command;
    const held = parseHeld(input);
    if (held === null || !integerIn(ticks, 1, AGENT_MAX_TICKS)) return refuse('invalid');
    const seq = this.checkHeader(command, state);
    if (typeof seq !== 'number') return refuse(seq);

    this.finish('replaced');
    this.lastSeq = seq;
    this.releaseFirst = BUTTONS.some(button => held[button] && this.lastFrame[button]);
    const duration = (ticks * 1000) / TICK_RATE + AGENT_TIMEOUT_SLACK_MS;
    return new Promise(resolve => {
      this.lease = {
        held,
        ticks,
        framesSent: 0,
        deadline: this.now() + duration,
        timer: setTimeout(() => this.finish('timeout'), duration),
        resolve,
      };
    });
  }

  /**
   * Starts the autopilot, or changes its intent. It is allowed during the
   * countdown; frames stay neutral until the fight. An intent holds for
   * `validTicks` of game time, then `balanced` applies, marked as the default.
   * A running lease goes on and overrides it.
   */
  auto(agent: unknown, command: unknown): AgentAutoResult {
    const refuse = (reason: AgentRefusal): AgentAutoResult => ({ ok: false, reason });
    if (agent !== this.name) return refuse('wrong-agent');
    const state = this.source.latestState();
    if (!this.running || !state || (state.phase !== 'fighting' && state.phase !== 'countdown')) {
      return refuse('not-fighting');
    }
    if (!isRecord(command) || Object.keys(command).some(key => !AUTO_KEYS.includes(key))) return refuse('invalid');
    const { intent, validTicks = AUTOPILOT_DEFAULT_VALID_TICKS } = command;
    if (intent !== undefined && !(AUTOPILOT_INTENTS as readonly unknown[]).includes(intent)) return refuse('invalid');
    if (!integerIn(validTicks, 1, AUTOPILOT_MAX_VALID_TICKS)) return refuse('invalid');
    const seq = this.checkHeader(command, state);
    if (typeof seq !== 'number') return refuse(seq);

    this.lastSeq = seq;
    const kind = this.pilot ? 'intent' : 'on';
    this.pilot = intent === undefined
      ? { intent: 'balanced', source: 'default', expiresAtTick: null }
      : { intent: intent as AutopilotIntent, source: 'model', expiresAtTick: state.tick + validTicks };
    this.change(kind, state.tick);
    return { ok: true, ...this.pilot, tick: state.tick };
  }

  /** The frame counts and intent changes of this page's latest matches, oldest first. */
  reportFor(agent: unknown) {
    if (agent !== this.name) return { ok: false as const, reason: 'wrong-agent' as const };
    return { ok: true as const, agent: this.name, matches: structuredClone(this.reports) };
  }

  release(agent: unknown): { ok: boolean; reason?: 'wrong-agent' } {
    if (agent !== this.name) return { ok: false, reason: 'wrong-agent' };
    this.finish('released');
    this.autopilotOff('released');
    return { ok: true };
  }

  /** Ends the lease from the page's side, such as on blur. The autopilot goes on. */
  interrupt(outcome: AgentOutcome): void {
    this.finish(outcome);
  }

  /** The controller's input reader: called once for every input frame it sends. */
  input(): PlayerInput {
    const playerId = this.source.playerId;
    if (this.lease && this.now() >= this.lease.deadline) this.finish('timeout');
    const lease = this.lease;
    const report = this.report();
    let frame = NEUTRAL;
    let source: AgentFrameSource = 'neutral-failsafe';
    let neutral: AgentNeutralReason = 'idle';
    if (lease) {
      source = 'model-act';
      frame = lease.held;
      if (this.releaseFirst) {
        this.releaseFirst = false;
        frame = released(frame);
      } else {
        lease.framesSent += 1;
        if (lease.framesSent >= lease.ticks) this.finish('expired');
      }
    } else if (this.pilot) {
      try {
        const chosen = this.pilotFrame(this.pilot);
        if (typeof chosen === 'string') {
          neutral = chosen;
        } else {
          frame = chosen;
          source = this.pilot.source === 'model' ? 'policy-model-intent' : 'policy-default';
        }
      } catch {
        report.errors += 1;
        neutral = 'error';
      }
    }
    report.sent += 1;
    report.frames[source] += 1;
    if (source === 'neutral-failsafe') report.neutral[neutral] += 1;
    this.lastFrame = frame;
    return { playerId, ...frame };
  }

  /** The autopilot's next frame, or why it must be neutral. */
  private pilotFrame(pilot: Autopilot): Held | AgentNeutralReason {
    const state = this.source.latestState();
    if (state && pilot.expiresAtTick !== null && state.tick >= pilot.expiresAtTick) {
      Object.assign(pilot, { intent: 'balanced', source: 'default', expiresAtTick: null });
      this.change('expired', state.tick);
    }
    if (state?.phase !== 'fighting') return 'not-fighting';
    const age = measuredAge(this.source.linkInfo().lastSnapshotAgeMs);
    if (age === null || age > AUTOPILOT_MAX_SNAPSHOT_AGE_MS) return 'stale-snapshot';
    const result = autopilotInput({
      state,
      slot: this.source.playerId,
      intent: pilot.intent,
      sentButtons: buttonsOf({ playerId: this.source.playerId, ...this.lastFrame }),
      seed: matchBotSeed(AUTOPILOT_SEED, this.match),
    });
    if (!result.ok) return 'policy-refused';
    const { moveX, moveY, jump, punch = false, kick = false, jumpkick = false } = result.input;
    const frame: Held = { moveX, moveY, jump, punch, kick, jumpkick };
    // The bot presses without regard to what is down; a press needs a release first.
    return BUTTONS.some(button => frame[button] && this.lastFrame[button]) ? released(frame) : frame;
  }

  /** The counters of the current match. */
  private report(): AgentMatchReport {
    let report = this.reports[this.reports.length - 1];
    if (report?.match !== this.match) {
      report = emptyReport(this.match);
      this.reports.push(report);
      if (this.reports.length > MAX_REPORTS) this.reports.shift();
    }
    return report;
  }

  private change(kind: AgentIntentChange['kind'], tick: number | null, reason?: AgentIntentChange['reason']): void {
    const { intent, source } = this.pilot!;
    const report = this.report();
    if (report.changes.length >= MAX_CHANGES) report.droppedChanges += 1;
    else report.changes.push({ tick, kind, intent, source, ...(reason ? { reason } : {}) });
  }

  private autopilotOff(reason: NonNullable<AgentIntentChange['reason']>): void {
    if (!this.pilot) return;
    // Leaving drops the snapshots, so there may be no tick to name.
    this.change('off', this.source.latestState()?.tick ?? null, reason);
    this.pilot = null;
  }

  /** The checks every command carries; the sequence number, or the refusal. */
  private checkHeader(command: Record<string, unknown>, state: GameState): number | AgentRefusal {
    const { seq, match, basedOnTick, maxAgeTicks = AGENT_DEFAULT_MAX_AGE_TICKS } = command;
    if (!integerIn(seq, 1, Number.MAX_SAFE_INTEGER) || !integerIn(match, 0, Number.MAX_SAFE_INTEGER) ||
        !integerIn(basedOnTick, 0, Number.MAX_SAFE_INTEGER) || !integerIn(maxAgeTicks, 1, AGENT_MAX_AGE_TICKS)) {
      return 'invalid';
    }
    if (seq <= this.lastSeq) return 'duplicate-seq';
    const link = this.source.linkInfo();
    if (link.stale || measuredAge(link.lastSnapshotAgeMs) === null) return 'link-stale';
    if (match !== this.match) return 'wrong-match';
    if (basedOnTick > state.tick) return 'invalid';
    if (state.tick - basedOnTick > maxAgeTicks) return 'stale';
    return seq;
  }

  private finish(outcome: AgentOutcome): void {
    const lease = this.lease;
    if (!lease) return;
    this.lease = null;
    this.releaseFirst = false;
    clearTimeout(lease.timer);
    lease.resolve({ ok: true, outcome, framesSent: lease.framesSent, tick: this.source.latestState()?.tick ?? null });
  }
}

/**
 * The page-side surface: `window.__turenkiAgent`. It holds functions only, so
 * neither the control nor the controller can be reached through it.
 */
export function exposeAgentControl(target: object, control: AgentControl, pressStart: () => string | null): void {
  Object.defineProperty(target, '__turenkiAgent', {
    value: Object.freeze({
      version: 1,
      observe: (agent: unknown) => control.observe(agent),
      act: (agent: unknown, command: unknown) => control.act(agent, command),
      auto: (agent: unknown, command: unknown) => control.auto(agent, command),
      report: (agent: unknown) => control.reportFor(agent),
      release: (agent: unknown) => control.release(agent),
      /** What Start on a gamepad does: READY, HOST START or play again. */
      pressStart: (agent: unknown) => agent === control.name
        ? { ok: true, pressed: pressStart() }
        : { ok: false, reason: 'wrong-agent' },
    }),
  });
}
