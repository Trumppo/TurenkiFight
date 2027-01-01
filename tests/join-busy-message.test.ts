import { WebSocketServer } from 'ws';
import { afterEach, describe, expect, it } from 'vitest';
import { openBrowserSession, type BrowserSocketHandlers } from '../src/game/networking/browserWsAdapter';
import { isJoinBusyClose, JOIN_BUSY_CLOSE_CODE, JOIN_BUSY_CLOSE_REASON } from '../src/game/networking/joinBusy';
import { OnlineMatchController } from '../src/game/networking/onlineMatchController';
import type { TransportClose } from '../src/game/networking/wsSessionClient';
import { CLOSE_REASON_JOINS_BUSY, CLOSE_REASON_RATE_LIMITED } from '../server/ws/clientMessageLimits';
import { startMatchServer, type MatchServerHandle, type MatchServerOptions } from '../server/ws/matchServer';
import { openNodeSession, type NodeSession } from '../server/ws/nodeWsClient';

const ROOM = 'QZXWV7';
const DEADLINE_MS = 4_000;
const BUSY_TEXT = /busy checking room codes/;

/** One wrong code fills the (zero-length) queue, so every join after it is refused at once. */
const FULL_QUEUE = { freeFailures: 1, windowMs: 60_000, intervalMs: 1000, maxWaiting: 0 };

const servers: MatchServerHandle[] = [];
const sessions: NodeSession[] = [];
const controllers: OnlineMatchController[] = [];
const sockets: WebSocketServer[] = [];

afterEach(async () => {
  for (const controller of controllers.splice(0)) controller.disconnect();
  for (const session of sessions.splice(0)) session.close();
  for (const server of servers.splice(0)) await server.close();
  for (const wss of sockets.splice(0)) await new Promise(resolve => wss.close(resolve));
});

async function start(options: MatchServerOptions = {}): Promise<MatchServerHandle> {
  const server = await startMatchServer({ host: '127.0.0.1', port: 0, roomCode: ROOM, ...options });
  servers.push(server);
  return server;
}

function controller(messages: string[] = []): OnlineMatchController {
  const created = new OnlineMatchController({
    connectTimeoutMs: DEADLINE_MS,
    onStatus: status => messages.push(status.message),
  });
  controllers.push(created);
  return created;
}

async function waitFor(label: string, done: () => boolean): Promise<void> {
  const deadline = Date.now() + DEADLINE_MS * 2;
  while (!done()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}`);
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}

/** A join with a wrong code; resolves once the server has answered it, so it is counted. */
async function wrongCode(server: MatchServerHandle): Promise<void> {
  let answered: () => void = () => undefined;
  const done = new Promise<void>(resolve => { answered = resolve; });
  const session = await openNodeSession({
    url: `ws://127.0.0.1:${server.port}`,
    handlers: {
      onJoinResult: () => answered(),
      onError: () => answered(),
      onTransportClosed: () => answered(),
    },
  });
  sessions.push(session);
  session.client.join(['P1'], 'WRONG7');
  await done;
}

describe('join refusal close reaches the client', () => {
  it('passes the close code and reason from the socket to the client core', () => {
    const captured: { handlers?: BrowserSocketHandlers } = {};
    const closes: (TransportClose | undefined)[] = [];
    openBrowserSession({
      url: 'ws://unused.invalid',
      roomId: ROOM,
      handlers: { onTransportClosed: close => { closes.push(close); } },
      socketFactory: (_url, handlers) => {
        captured.handlers = handlers;
        return { send: () => undefined, close: () => undefined };
      },
    });
    captured.handlers!.onClose({ code: JOIN_BUSY_CLOSE_CODE, reason: JOIN_BUSY_CLOSE_REASON });
    expect(closes).toEqual([{ code: 1013, reason: JOIN_BUSY_CLOSE_REASON }]);
  });

  it('recognises the join refusal, not the message-rate close that also uses code 1013', () => {
    expect(CLOSE_REASON_JOINS_BUSY).toBe(JOIN_BUSY_CLOSE_REASON);
    expect(isJoinBusyClose({ code: 1013, reason: JOIN_BUSY_CLOSE_REASON })).toBe(true);
    expect(isJoinBusyClose({ code: 1013, reason: CLOSE_REASON_RATE_LIMITED })).toBe(false);
    expect(isJoinBusyClose({ code: 1006, reason: JOIN_BUSY_CLOSE_REASON })).toBe(false);
    expect(isJoinBusyClose(undefined)).toBe(false);
  });
});

describe('join refused while the queue is full', () => {
  it('says the server is busy, not unreachable, even for a correct room code', async () => {
    const server = await start({ joinThrottle: FULL_QUEUE });
    await wrongCode(server);

    const client = controller();
    client.connect({ url: `ws://127.0.0.1:${server.port}`, playerId: 'P1', roomCode: ROOM });
    await waitFor('refusal', () => client.connectionState === 'error');

    expect(client.status.message).toMatch(BUSY_TEXT);
    expect(client.status.message).toContain('try again');
    expect(client.status.message).not.toContain('Could not connect');
    // The close reason says the same refusal again, so it is not repeated as the detail.
    expect(client.status.detail).toBeUndefined();
    expect(server.room.playerCount).toBe(0);
  });

  it.each([
    [1000, 'server closed'],
    [1013, CLOSE_REASON_RATE_LIMITED],
  ])('keeps the connection-failure message for a close %i "%s"', async (code, reason) => {
    const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    sockets.push(wss);
    await new Promise(resolve => wss.once('listening', resolve));
    wss.on('connection', socket => socket.close(code, reason));

    const client = controller();
    client.connect({ url: `ws://127.0.0.1:${(wss.address() as { port: number }).port}`, playerId: 'P1', roomCode: ROOM });
    await waitFor('failure', () => client.connectionState === 'error');

    expect(client.status.message).toContain('Could not connect');
    expect(client.status.message).not.toMatch(BUSY_TEXT);
  });
});
