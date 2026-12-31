import { afterEach, describe, expect, it } from 'vitest';
import type { SessionClientHandlers } from '../src/game/networking/wsSessionClient';
import { JoinThrottle } from '../server/ws/joinThrottle';
import { startMatchServer, type MatchServerHandle, type MatchServerOptions } from '../server/ws/matchServer';
import { openNodeSession, type NodeSession } from '../server/ws/nodeWsClient';

const ROOM = 'QZXWV7';
const servers: MatchServerHandle[] = [];
const clients: NodeSession[] = [];
afterEach(async () => {
  for (const client of clients.splice(0)) client.close();
  for (const server of servers.splice(0)) await server.close();
});

async function start(options: MatchServerOptions = {}): Promise<MatchServerHandle> {
  const server = await startMatchServer({ host: '127.0.0.1', port: 0, roomCode: ROOM, ...options });
  servers.push(server);
  return server;
}

async function connect(server: MatchServerHandle, handlers: SessionClientHandlers = {}): Promise<NodeSession> {
  const session = await openNodeSession({ url: `ws://127.0.0.1:${server.port}`, handlers });
  clients.push(session);
  return session;
}

/** Resolves once the server has answered the join or dropped the socket. */
async function join(server: MatchServerHandle, playerId: string, code: string): Promise<boolean> {
  let answer: (accepted: boolean) => void = () => undefined;
  const answered = new Promise<boolean>(resolve => { answer = resolve; });
  const session = await connect(server, {
    onJoinResult: result => answer(result.accepted),
    onError: () => answer(false),
    onTransportClosed: () => answer(false),
  });
  session.client.join([playerId], code);
  return answered;
}

describe('join throttle', () => {
  const policy = { freeFailures: 2, windowMs: 1000, intervalMs: 100, maxWaiting: 2 };

  it('paces only after repeated wrong codes, bounds the queue and recovers', () => {
    const throttle = new JoinThrottle(policy);
    throttle.noteFailure(0);
    expect(throttle.admit(1)).toBe(0);
    throttle.noteFailure(1);
    expect(throttle.admit(10)).toBe(100);
    expect(throttle.admit(10)).toBe(200);
    expect(throttle.admit(10)).toBeNull();
    throttle.release();
    expect(throttle.admit(110)).toBe(200);
    expect(throttle.admit(1000)).toBe(0);
  });
});

describe('match server peer limits', () => {
  it('delays a join after repeated wrong codes and still lets the right code in', async () => {
    const server = await start();
    const quick = performance.now();
    for (let index = 0; index < 5; index++) expect(await join(server, 'P1', 'WRONG7')).toBe(false);
    expect(performance.now() - quick).toBeLessThan(4000);
    const paced = performance.now();
    expect(await join(server, 'P1', ROOM)).toBe(true);
    expect(performance.now() - paced).toBeGreaterThanOrEqual(900);
  }, 20_000);

  it('closes a socket that never takes a seat and keeps one that did', async () => {
    const server = await start({ joinTimeoutMs: 200 });
    expect(await join(server, 'P1', ROOM)).toBe(true);
    let dropped: () => void = () => undefined;
    const closed = new Promise<void>(resolve => { dropped = resolve; });
    await connect(server, { onTransportClosed: () => dropped() });
    await closed;
    expect(server.room.connectionCount).toBe(1);
    expect(server.room.playerCount).toBe(1);
  }, 10_000);

  it('caps the connection log lines a flood can cause', async () => {
    const lines: string[] = [];
    const server = await start({ log: line => lines.push(line) });
    for (let index = 0; index < 50; index++) (await connect(server)).close();
    await new Promise(resolve => setTimeout(resolve, 200));
    expect(lines.length).toBeLessThanOrEqual(62);
  }, 30_000);
});
