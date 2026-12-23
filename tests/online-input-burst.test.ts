import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OnlineMatchController } from '../src/game/networking/onlineMatchController';
import type { BrowserSocketHandlers } from '../src/game/networking/browserWsAdapter';
import { encodeWsServerMessage } from '../src/game/networking/wsMessages';
import { encodeClientEnvelope } from '../src/game/session/sessionEnvelope';
import { TICK_RATE } from '../src/game/simulation/step';
import { AuthoritativeWsSession } from '../server/ws/authoritativeWsSession';
import { CLIENT_MESSAGE_POLICY, ClientMessageGuard } from '../server/ws/clientMessageLimits';

/**
 * A stall must not turn an honest client into a flood. The controller runs
 * against the real authoritative session and the real message guard over an
 * in-memory link whose two directions can be held back and released at once,
 * the way TCP delivers after a stall.
 */

const TICK_MS = 1000 / TICK_RATE;

function match() {
  let handlers!: BrowserSocketHandlers;
  let holdUp = false;
  let holdDown = false;
  const up: string[] = [];
  const down: string[] = [];
  let closedFor: string | null = null;
  let acceptedInputs = 0;
  const guard = new ClientMessageGuard(CLIENT_MESSAGE_POLICY);
  const session = new AuthoritativeWsSession({
    playerIds: ['P1', 'P2'],
    onOutgoing: (target, message) => {
      if (target !== null && target !== 'host') return;
      down.push(encodeWsServerMessage(message));
    },
  });
  /** As on a socket, a reply never arrives inside the send that caused it. */
  const deliver = (): void => {
    if (holdDown) return;
    while (down.length > 0) handlers.onMessage(down.shift()!);
  };

  const receive = (data: string): void => {
    if (closedFor !== null) return;
    const violation = guard.admit(Buffer.byteLength(data), Date.now());
    if (violation) {
      closedFor = violation.reason;
      session.disconnect('host', { reserve: false });
      return;
    }
    const result = session.handleMessage('host', data);
    if (result?.accepted && result.envelope.kind === 'input') acceptedInputs += 1;
  };

  const controller = new OnlineMatchController({
    now: () => Date.now(),
    socketFactory: (_url, socketHandlers) => {
      handlers = socketHandlers;
      return {
        send: data => { if (holdUp) up.push(data); else receive(data); },
        close: () => undefined,
      };
    },
  });
  controller.connect({ url: 'ws://lan.test', playerId: 'P1' });
  session.addConnection('host');
  handlers.onOpen();
  session.addConnection('guest');
  session.handleMessage('guest', encodeClientEnvelope(
    { version: 1, kind: 'join-request', sequence: 1, playerIds: ['P2'] }));
  deliver();
  expect(session.beginMatch()).toBe(true);
  deliver();

  return {
    session,
    controller,
    get closedFor() { return closedFor; },
    get acceptedInputs() { return acceptedInputs; },
    /** Server ticks and client timers advance together. */
    run(ms: number): void {
      for (let tick = 0; tick < Math.round(ms / TICK_MS); tick += 1) {
        session.stepOnce();
        deliver();
        vi.advanceTimersByTime(TICK_MS);
        deliver();
      }
    },
    /** The page is frozen: no timer fires and arriving messages queue up. */
    pageStall(ms: number): void {
      holdDown = true;
      for (let tick = 0; tick < Math.round(ms / TICK_MS); tick += 1) session.stepOnce();
      vi.setSystemTime(Date.now() + ms);
      holdDown = false;
      deliver();
    },
    /** The page keeps running while one or both directions of the link stall. */
    linkStall(ms: number, direction: 'both' | 'up'): void {
      holdUp = true;
      holdDown = direction === 'both';
      this.run(ms);
      holdUp = false;
      holdDown = false;
      for (const data of up.splice(0)) receive(data);
      deliver();
    },
  };
}

describe('input after a stall', () => {
  beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }); });
  afterEach(() => { vi.useRealTimers(); });

  it('sends input for every tick on a healthy link', () => {
    const play = match();
    play.run(1000);
    const before = play.acceptedInputs;
    play.run(10_000);
    expect(play.acceptedInputs - before).toBeGreaterThanOrEqual(10 * TICK_RATE - 6);
    expect(play.closedFor).toBeNull();
    play.controller.disconnect();
  });

  it.each([
    ['the page freezes', (play: ReturnType<typeof match>) => play.pageStall(8000)],
    ['the network stalls', (play: ReturnType<typeof match>) => play.linkStall(8000, 'both')],
    ['only sending stalls', (play: ReturnType<typeof match>) => play.linkStall(8000, 'up')],
  ])('keeps the host connected and playing when %s', (_name, stall) => {
    const play = match();
    play.run(2000);
    stall(play);
    expect(play.closedFor).toBeNull();
    play.run(1000);
    const before = play.acceptedInputs;
    play.run(2000);
    expect(play.closedFor).toBeNull();
    expect(play.session.phase).toBe('running');
    expect(play.controller.connectionState).toBe('running');
    expect(play.acceptedInputs - before).toBeGreaterThanOrEqual(2 * TICK_RATE - 6);
    play.controller.disconnect();
  });
});
