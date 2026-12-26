import { afterEach, describe, expect, it } from 'vitest';
import { OnlineMatchController } from '../src/game/networking/onlineMatchController';
import type { BrowserSocketHandlers } from '../src/game/networking/browserWsAdapter';
import { decodeWsServerMessage, encodeWsServerMessage, type WsServerMessage } from '../src/game/networking/wsMessages';
import { encodeClientEnvelope, type ClientSessionEnvelope, type RoomConfiguration } from '../src/game/session/sessionEnvelope';
import { createMatchStats, emptyStats, recordTick } from '../src/game/simulation/matchStats';
import type { GameState } from '../src/game/simulation/types';
import { AuthoritativeWsSession } from '../server/ws/authoritativeWsSession';
import { openNodeSession } from '../server/ws/nodeWsClient';
import { startWsServer } from '../server/ws/wsServer';

/** MATCH-STATS online: the server sees every tick, so only it counts. */

const ROOM: RoomConfiguration = { mode: 'score-brawl', arena: 'station', playerCount: 3, durationMinutes: 1 };
const BEST_OF_3: RoomConfiguration = { ...ROOM, seriesLength: 3 };
type StatsMessage = Extract<WsServerMessage, { kind: 'match-stats' }>;

function harness() {
  const messages: Array<{ target: string | null; message: WsServerMessage }> = [];
  const session = new AuthoritativeWsSession({
    playerIds: ['P1', 'P2', 'P3', 'P4'], allowRematch: true,
    onOutgoing: (target, message) => messages.push({ target, message: decodeWsServerMessage(encodeWsServerMessage(message)) }),
  });
  const sequences = new Map<string, number>();
  const send = (id: string, envelope: Record<string, unknown>) => {
    const sequence = (sequences.get(id) ?? 0) + 1;
    sequences.set(id, sequence);
    session.handleMessage(id, encodeClientEnvelope({ version: 1, sequence, ...envelope } as unknown as ClientSessionEnvelope));
  };
  const join = (id: string, roomConfig?: RoomConfiguration, stats = true) => {
    session.addConnection(id, { stats });
    send(id, { kind: 'join-request', playerIds: [], autoSlot: true, ...(roomConfig ? { roomConfig } : {}) });
  };
  const start = (...ids: string[]) => {
    for (const id of ids) send(id, { kind: 'ready-request' });
    send(ids[0]!, { kind: 'start-request' });
  };
  const state = () => (session as unknown as { state: GameState }).state;
  const toResults = () => {
    state().countdownTicks = Math.min(state().countdownTicks, 1);
    for (let tick = 0; tick < 4000 && session.phase === 'running'; tick++) session.stepOnce();
    expect(session.phase).toBe('results');
  };
  /** One punch from P1 into P2, then the clock runs out. */
  const punchAndFinish = () => {
    state().countdownTicks = 1;
    session.stepOnce();
    Object.assign(state().fighters[0]!, { x: 150, y: 164, facing: 1 });
    Object.assign(state().fighters[1]!, { x: 176, y: 164, facing: -1 });
    state().fighters.slice(2).forEach(f => Object.assign(f, { x: 340, y: 200 }));
    delete state().objects;
    send('host', { kind: 'input', targetTick: session.tick + 1,
      frame: { version: 1, tick: session.tick + 1, inputs: [{ playerId: 'P1', moveX: 0, moveY: 0, jump: false, punch: true }] } });
    for (let tick = 0; tick < 30; tick++) session.stepOnce();
    state().remainingTicks = 1;
    toResults();
  };
  const sent = (target?: string): StatsMessage[] => messages
    .filter(m => m.message.kind === 'match-stats' && (target === undefined || m.target === target))
    .map(m => m.message as StatsMessage);
  const row = (message: StatsMessage, playerId: string, which: 'match' | 'series' = 'match') =>
    message[which]?.find(entry => entry.playerId === playerId);
  return { session, messages, send, join, start, state, toResults, punchAndFinish, sent, row };
}

describe('statistics from the server', () => {
  it('go to those who asked, before the result, without series totals in a single match', () => {
    const room = harness();
    room.join('host', ROOM);
    room.join('guest', undefined, false);
    room.join('third');
    room.start('host', 'guest', 'third');
    room.punchAndFinish();
    expect(room.sent('guest')).toEqual([]);
    expect(room.sent().every(message => message.series === undefined)).toBe(true);
    expect(room.sent('host')).toHaveLength(1);
    expect(room.row(room.sent('host')[0]!, 'P1')).toMatchObject({ hits: 1, damage: 10 });
    expect(room.row(room.sent('host')[0]!, 'P2')).toMatchObject({ taken: 1 });
    const toHost = room.messages.filter(m => m.target === null || m.target === 'host').map(m => m.message.kind);
    expect(toHost.lastIndexOf('match-stats')).toBeLessThan(toHost.lastIndexOf('match-end'));
  });

  it('count every tick, not only the snapshots', () => {
    const room = harness();
    room.join('host', { ...ROOM, mode: 'deathmatch', playerCount: 4, botCount: 3 });
    room.start('host');
    let state = room.state();
    const own = createMatchStats(state);
    while (room.session.phase === 'running') {
      room.session.stepOnce();
      recordTick(own, state, room.state());
      state = room.state();
    }
    const message = room.sent('host')[0]!;
    const events = room.session.orderedEvents();
    const sum = (key: 'hits' | 'kos') => message.match.reduce((total, entry) => total + entry[key], 0);
    expect(sum('hits')).toBe(events.filter(event => event.type === 'HitLanded').length);
    expect(sum('kos')).toBe(events.filter(event => event.type === 'Knockout').length);
    expect(sum('hits')).toBeGreaterThan(0);
    expect(message.match).toEqual(Object.entries(own).map(([playerId, entry]) => ({ playerId, ...entry })));
  }, 30_000);

  it('add up over a series and start afresh in a new one', () => {
    const room = harness();
    room.join('host', BEST_OF_3);
    room.join('guest');
    room.join('third');
    room.start('host', 'guest', 'third');
    room.punchAndFinish();
    expect(room.row(room.sent('host').at(-1)!, 'P1', 'series')).toMatchObject({ hits: 1 });
    room.send('host', { kind: 'rematch' });
    room.punchAndFinish();
    const second = room.sent('host').at(-1)!;
    expect(room.row(second, 'P1')).toMatchObject({ hits: 1 });
    expect(room.row(second, 'P1', 'series')).toMatchObject({ hits: 2, damage: 20 });
    room.send('host', { kind: 'lobby-request' });
    room.start('host', 'guest', 'third');
    room.punchAndFinish();
    expect(room.row(room.sent('host').at(-1)!, 'P1', 'series')).toMatchObject({ hits: 1 });
  });

  it('does not hand a leaver\'s totals to whoever takes the seat', () => {
    const room = harness();
    room.join('host', BEST_OF_3);
    room.join('guest');
    room.join('third');
    room.start('host', 'guest', 'third');
    room.punchAndFinish();
    room.session.disconnect('guest');
    room.join('newcomer');
    const caughtUp = room.sent('newcomer').at(-1) ?? room.sent().at(-1)!;
    expect(room.row(caughtUp, 'P2', 'series')).toBeUndefined();
    expect(room.row(caughtUp, 'P1', 'series')).toMatchObject({ hits: 1 });
    room.send('host', { kind: 'rematch' });
    room.punchAndFinish();
    expect(room.row(room.sent('newcomer').at(-1)!, 'P2', 'series')).toMatchObject({ taken: 1 });
  });

  it('is decoded strictly', () => {
    const entry = { playerId: 'P1', ...emptyStats() };
    const good = { version: 1, kind: 'match-stats', match: [entry], series: [entry] };
    expect(decodeWsServerMessage(JSON.stringify(good))).toEqual(good);
    for (const bad of [
      { match: [] }, { match: [entry, entry] }, { match: [{ ...entry, hits: -1 }] }, { match: [{ ...entry, hits: 1.5 }] },
      { match: [{ playerId: 'P1' }] }, { match: [{ ...entry, extra: 1 }] }, { series: 3 }, { extra: true },
    ]) {
      expect(() => decodeWsServerMessage(JSON.stringify({ ...good, ...bad })), JSON.stringify(bad)).toThrow();
    }
  });
});

describe('statistics in the client', () => {
  it('are asked for, kept with the result and dropped by the next match', () => {
    let handlers: BrowserSocketHandlers;
    let url = '';
    const session = new AuthoritativeWsSession({
      playerIds: ['P1', 'P2'], allowRematch: true,
      onOutgoing: (target, message) => {
        if (target === null || target === 'c') handlers.onMessage(encodeWsServerMessage(message));
      },
    });
    const controller = new OnlineMatchController({
      socketFactory: (address, socketHandlers) => {
        url = address;
        handlers = socketHandlers;
        return { send: data => { session.handleMessage('c', data); }, close: () => undefined };
      },
    });
    controller.connect({
      url: 'ws://127.0.0.1:1', playerId: 'P1',
      roomConfig: { mode: 'score-brawl', arena: 'station', playerCount: 2, durationMinutes: 1, botCount: 1 },
    });
    session.addConnection('c', { events: true, stats: true });
    handlers!.onOpen();
    expect(new URL(url).searchParams.get('stats')).toBe('1');
    expect(session.beginMatch()).toBe(true);
    expect(controller.matchStats).toBeNull();
    for (let tick = 0; tick < 4000 && session.phase === 'running'; tick++) session.stepOnce();
    expect(Object.keys(controller.matchStats!.match)).toEqual(['P1', 'P2']);
    expect(controller.matchStats!.series).toBeNull();
    controller.requestRematch();
    expect(controller.matchStats).toBeNull();
    controller.disconnect();
  });
});

describe('the socket address', () => {
  const servers: Awaited<ReturnType<typeof startWsServer>>[] = [];
  const clients: Awaited<ReturnType<typeof openNodeSession>>[] = [];
  afterEach(async () => {
    for (const client of clients.splice(0)) client.close();
    for (const server of servers.splice(0)) await server.close();
  });

  it('asks for statistics, so an older client is never sent them', async () => {
    const server = await startWsServer({ port: 0, tickMode: 'manual', playerIds: ['P1', 'P2'], openingCountdown: false });
    servers.push(server);
    const open = async (query: string, slot: string) => {
      const seen: string[] = [];
      const session = await openNodeSession({
        url: `ws://127.0.0.1:${server.port}/${query}`,
        onWireMessage: () => undefined,
        handlers: {
          onJoinResult: () => seen.push('join-result'),
          onMatchStats: () => seen.push('match-stats'),
          onMatchEnd: () => seen.push('match-end'),
          onProtocolError: detail => seen.push(detail),
        },
      });
      clients.push(session);
      session.client.join([slot]);
      await expect.poll(() => seen).toContain('join-result');
      return seen;
    };
    const current = await open('?events=1&stats=1', 'P1');
    const older = await open('?events=1', 'P2');
    server.room.beginMatch();
    (server.room as unknown as { state: GameState }).state.remainingTicks = 1;
    server.stepOnce();
    await expect.poll(() => older).toContain('match-end');
    await expect.poll(() => current).toContain('match-end');
    expect(current).toEqual(['join-result', 'match-stats', 'match-end']);
    expect(older).toEqual(['join-result', 'match-end']);
  });
});
