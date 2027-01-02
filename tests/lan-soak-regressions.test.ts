import { connect as tcpConnect } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { OnlineMatchController } from '../src/game/networking/onlineMatchController';
import type { RoomConfiguration } from '../src/game/session/sessionEnvelope';
import { startMatchServer, type MatchServerHandle, type MatchServerOptions } from '../server/ws/matchServer';

/** One test per defect found while building the LAN soak (`lan-soak.test.ts`). */

const ROOM: RoomConfiguration = { mode: 'score-brawl', arena: 'station', playerCount: 2, durationMinutes: 1 };

let server: MatchServerHandle | null = null;
const controllers: OnlineMatchController[] = [];
const sockets: WebSocket[] = [];

afterEach(async () => {
  for (const controller of controllers.splice(0)) controller.disconnect();
  for (const socket of sockets.splice(0)) socket.terminate();
  await server?.close();
  server = null;
});

async function waitFor(label: string, check: () => boolean): Promise<void> {
  const startedAt = Date.now();
  while (!check()) {
    if (Date.now() - startedAt > 5000) throw new Error(`Timed out waiting for ${label}`);
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

async function host(options: MatchServerOptions = {}): Promise<string> {
  server = await startMatchServer({
    host: '127.0.0.1', port: 0, startMode: 'manual', allowRematch: true, recycleClosedRoom: true, ...options,
  });
  return server.url as string;
}

/** A controller whose socket the test can cut or silence. */
function client(): { controller: OnlineMatchController; socket: () => WebSocket } {
  let current: WebSocket | null = null;
  const controller = new OnlineMatchController({
    socketFactory: (url, handlers) => {
      const socket = new WebSocket(url);
      current = socket;
      sockets.push(socket);
      socket.on('open', () => handlers.onOpen());
      socket.on('message', data => handlers.onMessage(String(data)));
      socket.on('close', () => handlers.onClose());
      socket.on('error', () => handlers.onError());
      return { send: data => socket.send(data), close: (code, reason) => socket.close(code, reason) };
    },
  });
  controllers.push(controller);
  return { controller, socket: () => current! };
}

async function twoPlayers(url: string) {
  const first = client();
  const second = client();
  first.controller.connect({ url, roomConfig: ROOM });
  await waitFor('host join', () => first.controller.connectionState === 'joined');
  second.controller.connect({ url });
  await waitFor('lobby', () => first.controller.lobbyState.playerIds.length === 2 &&
    second.controller.connectionState === 'joined');
  return [first, second] as const;
}

async function finishedMatch(url: string) {
  const [first, second] = await twoPlayers(url);
  first.controller.requestReady();
  second.controller.requestReady();
  await waitFor('ready', () => first.controller.lobbyState.readyPlayerIds.length === 2);
  first.controller.requestHostStart();
  await waitFor('running', () => second.controller.connectionState === 'running');
  const room = server!.room;
  while (room.phase === 'running') room.stepOnce();
  await waitFor('results', () => second.controller.connectionState === 'ended' &&
    first.controller.connectionState === 'ended');
  return [first, second] as const;
}

describe('LAN soak regressions', () => {
  it('reports closed after leaving from the results screen', async () => {
    const [, guest] = await finishedMatch(await host());
    guest.controller.disconnect();
    expect(guest.controller.connectionState).toBe('closed');
  });

  it('notices a connection lost on the results screen and can connect again', async () => {
    const url = await host();
    const [first, second] = await finishedMatch(url);
    first.socket().terminate();
    await waitFor('loss noticed', () => first.controller.connectionState === 'closed');
    await waitFor('handover', () => second.controller.lobbyState.hostPlayerId === second.controller.playerId);
    first.controller.connect({ url });
    await waitFor('back in the room', () => first.controller.connectionState === 'ended' ||
      first.controller.connectionState === 'joined');
  });

  it('frees the seat of a player whose machine stopped answering', async () => {
    const [first, second] = await twoPlayers(await host({ heartbeatMs: 100 }));
    second.socket().pause();
    await waitFor('the seat to open', () => first.controller.lobbyState.playerIds.length === 1);
    expect(server!.room.playerCount).toBe(1);
    // Players who answer are left alone.
    await new Promise(resolve => setTimeout(resolve, 500));
    expect(first.controller.connectionState).toBe('joined');
  });

  it('survives a malformed frame from a socket it is turning away', async () => {
    await host({ playerIds: ['P1'], connectionMargin: 0 });
    // This player's seat takes the whole connection limit.
    const seated = client();
    seated.controller.connect({ url: server!.url as string, playerId: 'P1' });
    await waitFor('the only seat', () => server!.room.playerCount === 1);

    const crashes: unknown[] = [];
    const record = (error: unknown) => crashes.push(error);
    process.on('uncaughtException', record);
    try {
      const raw = tcpConnect(server!.port, '127.0.0.1');
      const closed = new Promise(resolve => raw.on('close', resolve));
      raw.on('error', () => undefined);
      raw.resume();
      // Upgrade and an unmasked (illegal) client frame in one write.
      raw.write(Buffer.concat([
        Buffer.from('GET / HTTP/1.1\r\nHost: localhost\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n' +
          'Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n'),
        Buffer.from([0x81, 0x01, 0x61]),
      ]));
      await closed;
      await new Promise(resolve => setTimeout(resolve, 50));
    } finally {
      process.off('uncaughtException', record);
    }
    expect(crashes).toEqual([]);
    expect(server!.room.connectionCount).toBe(1);
  });
});
