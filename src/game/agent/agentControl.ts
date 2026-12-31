import { TICK_RATE } from '../simulation/step';
import type { PlayerInput } from '../simulation/types';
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

type Held = Omit<PlayerInput, 'playerId' | 'attack' | 'grab'> & { punch: boolean; kick: boolean; jumpkick: boolean };

export type AgentRefusal =
  | 'wrong-agent' | 'invalid' | 'duplicate-seq' | 'not-fighting' | 'link-stale' | 'wrong-match' | 'stale';

/** Why an accepted lease ended. */
export type AgentOutcome = 'expired' | 'replaced' | 'released' | 'blur' | 'timeout' | 'match-over' | 'disconnected';

export type AgentActResult =
  | { ok: true; outcome: AgentOutcome; framesSent: number; tick: number | null }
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

  constructor(
    readonly name: string,
    private readonly source: AgentSource,
    private readonly now: () => number = () => performance.now(),
  ) {}

  /** Call on every status change of the controller. */
  statusChanged(): void {
    const state = this.source.status.state;
    const running = state === 'running';
    if (running && !this.running) this.match += 1;
    this.running = running;
    if (!running) this.interrupt(state === 'ended' ? 'match-over' : 'disconnected');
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
    const { seq, match, basedOnTick, ticks, input, maxAgeTicks = AGENT_DEFAULT_MAX_AGE_TICKS } = command;
    const held = parseHeld(input);
    if (held === null || !integerIn(seq, 1, Number.MAX_SAFE_INTEGER) || !integerIn(ticks, 1, AGENT_MAX_TICKS) ||
        !integerIn(match, 0, Number.MAX_SAFE_INTEGER) || !integerIn(basedOnTick, 0, Number.MAX_SAFE_INTEGER) ||
        !integerIn(maxAgeTicks, 1, AGENT_MAX_AGE_TICKS)) {
      return refuse('invalid');
    }
    if (seq <= this.lastSeq) return refuse('duplicate-seq');
    const link = this.source.linkInfo();
    if (link.stale || measuredAge(link.lastSnapshotAgeMs) === null) return refuse('link-stale');
    if (match !== this.match) return refuse('wrong-match');
    if (basedOnTick > state.tick) return refuse('invalid');
    if (state.tick - basedOnTick > maxAgeTicks) return refuse('stale');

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

  release(agent: unknown): { ok: boolean; reason?: 'wrong-agent' } {
    if (agent !== this.name) return { ok: false, reason: 'wrong-agent' };
    this.finish('released');
    return { ok: true };
  }

  /** Ends the lease from the page's side, such as on blur. */
  interrupt(outcome: AgentOutcome): void {
    this.finish(outcome);
  }

  /** The controller's input reader: called once for every input frame it sends. */
  input(): PlayerInput {
    const playerId = this.source.playerId;
    if (this.lease && this.now() >= this.lease.deadline) this.finish('timeout');
    const lease = this.lease;
    let frame = lease?.held ?? NEUTRAL;
    if (lease && this.releaseFirst) {
      this.releaseFirst = false;
      frame = { ...frame, jump: false, punch: false, kick: false, jumpkick: false };
    } else if (lease) {
      lease.framesSent += 1;
      if (lease.framesSent >= lease.ticks) this.finish('expired');
    }
    this.lastFrame = frame;
    return { playerId, ...frame };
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
      release: (agent: unknown) => control.release(agent),
      /** What Start on a gamepad does: READY, HOST START or play again. */
      pressStart: (agent: unknown) => agent === control.name
        ? { ok: true, pressed: pressStart() }
        : { ok: false, reason: 'wrong-agent' },
    }),
  });
}
