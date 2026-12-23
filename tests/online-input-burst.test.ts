import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OnlineMatchController } from '../src/game/networking/onlineMatchController';
import type { BrowserSocketHandlers } from '../src/game/networking/browserWsAdapter';
import { encodeWsServerMessage } from '../src/game/networking/wsMessages';
import {
  decodeClientEnvelope,
  encodeClientEnvelope,
  type ClientSessionEnvelope,
} from '../src/game/session/sessionEnvelope';
import { TICK_RATE } from '../src/game/simulation/step';
import type { PlayerInput } from '../src/game/simulation/types';
import { AuthoritativeWsSession } from '../server/ws/authoritativeWsSession';
import { CLIENT_MESSAGE_POLICY, ClientMessageGuard } from '../server/ws/clientMessageLimits';

/**
 * A stall must not turn an honest client into a flood, and latency alone must
 * not look like a stall. The controller runs against the real authoritative
 * session and the real message guard over an in-memory link that keeps order,
 * delays both directions and can hold them back the way TCP does.
 */

const TICK_MS = 1000 / TICK_RATE;

type Keys = Omit<PlayerInput, 'playerId'>;
const NEUTRAL: Keys = { moveX: 0, moveY: 0, jump: false, punch: false, kick: false, jumpkick: false };

type Frame = { at: number; tick: number; accepted: boolean; input: PlayerInput };
type Queued = { due: number; data: string };

function match(options: { rttMs?: number; role?: 'host' | 'guest' } = {}) {
  const oneWayMs = (options.rttMs ?? 0) / 2;
  const slot = options.role === 'guest' ? 'P2' : 'P1';
  let handlers!: BrowserSocketHandlers;
  let connection = '';
  let connections = 0;
  let guard!: ClientMessageGuard;
  let holdUp = false;
  let holdDown = false;
  let up: Queued[] = [];
  let down: Queued[] = [];
  let closedFor: string | null = null;
  const frames: Frame[] = [];
  let keys: Keys = { ...NEUTRAL };
  const session = new AuthoritativeWsSession({
    playerIds: ['P1', 'P2'],
    allowRematch: true,
    rejoinWindowMs: 60_000,
    now: () => Date.now(),
    onOutgoing: (target, message) => {
      if (target !== null && target !== connection) return;
      down.push({ due: Date.now() + oneWayMs, data: encodeWsServerMessage(message) });
    },
  });

  const receive = (data: string): void => {
    if (closedFor !== null) return;
    const violation = guard.admit(Buffer.byteLength(data), Date.now());
    if (violation) {
      closedFor = violation.reason;
      session.disconnect(connection, { reserve: false });
      return;
    }
    const envelope = decodeClientEnvelope(data);
    const result = session.handleMessage(connection, data);
    if (envelope.kind === 'input') {
      frames.push({
        at: Date.now(),
        tick: envelope.targetTick,
        accepted: result?.accepted === true,
        input: envelope.frame.inputs[0]!,
      });
    }
  };

  /** Hands over whatever has arrived by now, in the order it was sent. */
  const deliver = (): void => {
    while (!holdUp && up.length > 0 && up[0]!.due <= Date.now()) receive(up.shift()!.data);
    while (!holdDown && down.length > 0 && down[0]!.due <= Date.now()) handlers.onMessage(down.shift()!.data);
  };

  const controller = new OnlineMatchController({
    now: () => Date.now(),
    socketFactory: (_url, socketHandlers) => {
      handlers = socketHandlers;
      return {
        send: data => { up.push({ due: Date.now() + oneWayMs, data }); },
        close: () => undefined,
      };
    },
  });
  controller.setInputReader(() => ({ playerId: slot, ...keys }));

  /** Server ticks, deliveries and client timers advance together. */
  const run = (ms: number): void => {
    for (let tick = 0; tick < Math.round(ms / TICK_MS); tick += 1) {
      session.stepOnce();
      deliver();
      vi.advanceTimersByTime(TICK_MS);
      deliver();
    }
  };

  const open = (): void => {
    connections += 1;
    connection = `client-${connections}`;
    guard = new ClientMessageGuard(CLIENT_MESSAGE_POLICY);
    up = [];
    down = [];
    holdUp = false;
    holdDown = false;
    controller.connect({ url: 'ws://lan.test', playerId: slot });
    session.addConnection(connection);
    handlers.onOpen();
  };

  let otherSequence = 0;
  const other = (envelope: Record<string, unknown>): void => {
    otherSequence += 1;
    session.handleMessage('other', encodeClientEnvelope(
      { version: 1, sequence: otherSequence, ...envelope } as unknown as ClientSessionEnvelope));
  };
  const joinOther = (): void => {
    session.addConnection('other');
    other({ kind: 'join-request', playerIds: [slot === 'P1' ? 'P2' : 'P1'] });
  };

  // The first connection to join is the host.
  if (slot === 'P2') joinOther();
  open();
  run((options.rttMs ?? 0) + 100);
  if (slot === 'P1') joinOther();
  expect(session.beginMatch()).toBe(true);
  run((options.rttMs ?? 0) + 100);
  expect(controller.connectionState).toBe('running');

  return {
    session,
    controller,
    run,
    other,
    frames,
    get closedFor() { return closedFor; },
    press(next: Partial<Keys>): void { keys = { ...NEUTRAL, ...next }; },
    fighterX: (): number => session.snapshot().state.fighters.find(fighter => fighter.id === slot)!.x,
    /** Frames that reached the server while `ms` passed. */
    during(ms: number): Frame[] {
      const from = frames.length;
      run(ms);
      return frames.slice(from);
    },
    /** The page is frozen: no timer fires and arriving messages queue up. */
    pageStall(ms: number, meanwhile?: () => void): void {
      holdDown = true;
      for (let tick = 0; tick < Math.round(ms / TICK_MS); tick += 1) session.stepOnce();
      vi.setSystemTime(Date.now() + ms);
      meanwhile?.();
      holdDown = false;
      deliver();
    },
    /** The page keeps running while one or both directions of the link stall. */
    linkStall(ms: number, direction: 'both' | 'up', meanwhile?: () => void): void {
      holdUp = true;
      holdDown = direction === 'both';
      run(ms / 2);
      meanwhile?.();
      run(ms / 2);
      holdUp = false;
      holdDown = false;
      deliver();
    },
    /**
     * Sending stalls, the socket drops without a leave and the same page joins
     * again. Returns the frames of the first 100 ms on the new socket.
     */
    dropAndRejoin(stallMs: number): Frame[] {
      // Snapshots keep arriving, so the client fills its whole window.
      holdUp = true;
      run(stallMs);
      const dropped = connection;
      handlers.onClose();
      session.disconnect(dropped);
      expect(controller.connectionState).toBe('closed');
      const from = frames.length;
      open();
      run(100);
      return frames.slice(from);
    },
  };
}

type Play = ReturnType<typeof match>;

const increasing = (frames: Frame[]): boolean =>
  frames.every((frame, index) => index === 0 || frame.tick > frames[index - 1]!.tick);

function expectStillPlaying(play: Play): void {
  expect(play.closedFor).toBeNull();
  expect(play.session.phase).toBe('running');
  expect(play.controller.connectionState).toBe('running');
}

beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }); });
afterEach(() => { vi.useRealTimers(); });

describe('input after a stall', () => {
  it('sends input for every tick on a healthy link', () => {
    const play = match();
    const frames = play.during(10_000);
    expect(frames.filter(frame => frame.accepted).length).toBeGreaterThanOrEqual(10 * TICK_RATE - 6);
    expectStillPlaying(play);
    play.controller.disconnect();
  });

  it.each([
    ['the page freezes', (play: Play) => play.pageStall(8000)],
    ['the network stalls', (play: Play) => play.linkStall(8000, 'both')],
    ['only sending stalls', (play: Play) => play.linkStall(8000, 'up')],
    ['sending stalls for a long time', (play: Play) => play.linkStall(40_000, 'up')],
  ])('keeps the host connected and playing when %s', (_name, stall) => {
    const play = match();
    play.run(2000);
    stall(play);
    expect(play.closedFor).toBeNull();
    play.run(1000);
    const frames = play.during(2000);
    expectStillPlaying(play);
    expect(frames.filter(frame => frame.accepted).length).toBeGreaterThanOrEqual(2 * TICK_RATE - 6);
    play.controller.disconnect();
  });
});

describe('input on a slow but healthy link', () => {
  // Frames this late are refused by the server's eight-tick window, with or
  // without pacing. What matters here is that the client keeps sending them.
  it.each([150, 1500, 2000])('keeps sending every tick at a round trip of %i ms', rttMs => {
    const play = match({ rttMs });
    play.run(3 * rttMs);
    // Ten one-second slices, so a repeating pause cannot hide in a total.
    for (let second = 0; second < 20; second += 2) {
      const frames = play.during(2000);
      expect(frames.length, `from second ${second}`).toBeGreaterThanOrEqual(2 * TICK_RATE - 8);
      expect(increasing(frames)).toBe(true);
    }
    expectStillPlaying(play);
    play.controller.disconnect();
  });

  it('slows down instead of flooding when the delay outgrows the window', () => {
    const play = match({ rttMs: 4000 });
    play.run(12_000);
    expect(play.during(20_000).length).toBeGreaterThan(20 * TICK_RATE / 3);
    expectStillPlaying(play);
    play.controller.disconnect();
  });

  it.each([
    ['sending', 'up' as const],
    ['both directions', 'both' as const],
  ])('survives a stall of %s on a slow link', (_name, direction) => {
    const play = match({ rttMs: 1500 });
    play.run(5000);
    play.linkStall(8000, direction);
    play.run(5000);
    const frames = play.during(4000);
    expectStillPlaying(play);
    expect(frames.length).toBeGreaterThanOrEqual(4 * TICK_RATE - 12);
    play.controller.disconnect();
  });
});

describe('keys around a stall', () => {
  it('delivers each press and release on a healthy link', () => {
    const play = match();
    play.run(1000);
    const from = play.frames.length;
    for (let tap = 0; tap < 5; tap += 1) {
      play.press({ punch: true });
      play.run(50);
      play.press({});
      play.run(50);
    }
    const punches = play.frames.slice(from).filter(frame => frame.accepted).map(frame => frame.input.punch);
    const presses = punches.filter((punch, index) => punch && !punches[index - 1]).length;
    expect(presses).toBe(5);
    expect(punches.at(-1)).toBe(false);
    play.controller.disconnect();
  });

  it.each([
    ['a page freeze', (play: Play, meanwhile: () => void) => play.pageStall(5000, meanwhile)],
    ['a network stall', (play: Play, meanwhile: () => void) => play.linkStall(5000, 'both', meanwhile)],
    ['a send stall', (play: Play, meanwhile: () => void) => play.linkStall(5000, 'up', meanwhile)],
  ])('does not leave a key down that was released during %s', (_name, stall) => {
    const play = match();
    play.press({ moveX: 1 });
    play.run(500);
    stall(play, () => play.press({}));
    play.run(500);
    const restingX = play.fighterX();
    const after = play.during(1000).filter(frame => frame.accepted);
    expect(after.length).toBeGreaterThan(TICK_RATE / 2);
    expect(after.every(frame => frame.input.moveX === 0)).toBe(true);
    expect(play.fighterX()).toBe(restingX);

    // A key pressed afterwards arrives, and so does its release.
    play.press({ jump: true });
    const pressed = play.during(100).filter(frame => frame.accepted);
    play.press({});
    const released = play.during(200).filter(frame => frame.accepted);
    expect(pressed.some(frame => frame.input.jump)).toBe(true);
    expect(released.at(-1)!.input.jump).toBe(false);
    play.controller.disconnect();
  });

  it('sends a key that is still held when the link comes back', () => {
    const play = match();
    play.run(500);
    play.linkStall(5000, 'both', () => play.press({ moveX: -1 }));
    play.run(500);
    const frames = play.during(500).filter(frame => frame.accepted);
    expect(frames.length).toBeGreaterThan(0);
    expect(frames.every(frame => frame.input.moveX === -1)).toBe(true);
    play.controller.disconnect();
  });
});

describe('pacing across matches and connections', () => {
  it('keeps sending and stays protected after a rematch', () => {
    const play = match();
    play.run(125_000);
    expect(play.controller.connectionState).toBe('ended');
    play.controller.requestRematch();
    play.run(4000);
    const first = play.during(10_000);
    expectStillPlaying(play);
    expect(first.filter(frame => frame.accepted).length).toBeGreaterThanOrEqual(10 * TICK_RATE - 6);

    play.linkStall(8000, 'up');
    play.run(1000);
    const frames = play.during(2000);
    expectStillPlaying(play);
    expect(frames.filter(frame => frame.accepted).length).toBeGreaterThanOrEqual(2 * TICK_RATE - 6);
    play.controller.disconnect();
  });

  it('survives a send stall that lasts over the end of a match and a rematch', () => {
    const play = match();
    play.run(117_000);
    expectStillPlaying(play);
    play.linkStall(12_000, 'up', () => {
      expect(play.controller.connectionState).toBe('ended');
      play.other({ kind: 'rematch' });
    });
    expect(play.closedFor).toBeNull();
    play.run(5000);
    const frames = play.during(2000);
    expectStillPlaying(play);
    expect(frames.filter(frame => frame.accepted).length).toBeGreaterThanOrEqual(2 * TICK_RATE - 6);
    play.controller.disconnect();
  });

  it('starts afresh when the same page rejoins after a drop', () => {
    const play = match({ role: 'guest' });
    play.run(1000);
    // The window is full at the drop; the new socket must not inherit it.
    expect(play.dropAndRejoin(8000).length).toBeGreaterThanOrEqual(4);
    const frames = play.during(2000);
    expectStillPlaying(play);
    expect(frames.filter(frame => frame.accepted).length).toBeGreaterThanOrEqual(2 * TICK_RATE - 6);
    play.controller.disconnect();
  });
});
