import { connect, createServer, type Server, type Socket } from 'node:net';
import { WebSocketServer } from 'ws';
import { afterEach, describe, expect, it } from 'vitest';
import { OnlineMatchController } from '../src/game/networking/onlineMatchController';
import { startMatchServer, type MatchServerHandle } from '../server/ws/matchServer';

/** The retry happens halfway, so this leaves a healthy handshake two seconds. */
const DEADLINE_MS = 4_000;

let server: MatchServerHandle | null = null;
let proxy: Server | null = null;
let wss: WebSocketServer | null = null;
const sockets: Socket[] = [];
const controllers: OnlineMatchController[] = [];

afterEach(async () => {
  for (const controller of controllers.splice(0)) controller.disconnect();
  for (const socket of sockets.splice(0)) socket.destroy();
  if (proxy) await new Promise(resolve => proxy!.close(resolve));
  if (wss) await new Promise(resolve => wss!.close(resolve));
  await server?.close();
  proxy = null;
  wss = null;
  server = null;
});

/**
 * A TCP proxy in front of a real match server. The first `silent` handshake
 * requests are read and never answered. Handshakes are counted, not TCP
 * connections: Node's WebSocket also opens an idle one after an abort.
 */
async function startProxy(silent: number) {
  server = await startMatchServer({ host: '127.0.0.1', port: 0, startMode: 'manual' });
  const state = { handshakes: 0, silent };
  proxy = createServer(client => {
    sockets.push(client);
    client.on('error', () => {});
    client.once('data', request => {
      state.handshakes += 1;
      if (state.handshakes <= state.silent) return;
      const upstream = connect(server!.port, '127.0.0.1');
      sockets.push(upstream);
      upstream.on('error', () => client.destroy());
      upstream.write(request);
      client.pipe(upstream).pipe(client);
    });
  });
  await new Promise<void>(resolve => proxy!.listen(0, '127.0.0.1', resolve));
  const address = proxy.address() as { port: number };
  return { url: `ws://127.0.0.1:${address.port}`, state };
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

describe('online connect retry', () => {
  it('opens one new socket when the first handshake never completes', async () => {
    const { url, state } = await startProxy(1);
    const messages: string[] = [];
    const client = controller(messages);
    client.connect({ url, playerId: 'P1' });
    await waitFor('join', () => client.connectionState === 'joined');
    expect(state.handshakes).toBe(2);
    expect(messages.some(message => message.includes('trying once more'))).toBe(true);
    expect(server!.room.playerCount).toBe(1);
  });

  it('gives up at the same deadline after one retry, and connecting again works', async () => {
    const { url, state } = await startProxy(2);
    const client = controller();
    const started = Date.now();
    client.connect({ url, playerId: 'P1' });
    await waitFor('failure', () => client.connectionState === 'error');
    expect(Date.now() - started).toBeGreaterThanOrEqual(DEADLINE_MS - 50);
    expect(client.status.message).toContain('No join response');
    expect(state.handshakes).toBe(2);

    client.connect({ url, playerId: 'P1' });
    await waitFor('join after the failure', () => client.connectionState === 'joined');
    expect(state.handshakes).toBe(3);
  });

  it('does not retry once the socket has opened, so a join is never sent twice', async () => {
    wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    await new Promise(resolve => wss!.once('listening', resolve));
    let connections = 0;
    let joins = 0;
    wss.on('connection', socket => {
      connections += 1;
      socket.on('message', () => { joins += 1; });
    });
    const client = controller();
    client.connect({ url: `ws://127.0.0.1:${(wss.address() as { port: number }).port}`, playerId: 'P1' });
    await waitFor('failure', () => client.connectionState === 'error');
    expect(connections).toBe(1);
    expect(joins).toBe(1);
  });
});
