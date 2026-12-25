import net from 'node:net';

export type DelayProxy = { readonly port: number; close(): void };

/**
 * A local TCP proxy in front of a match server: delays both directions by
 * `oneWayMs` plus seeded jitter and keeps the order, as TCP does. With
 * `stallMs`, nothing gets through during the first `stallMs` of every
 * `STALL_EVERY_MS`, like a retransmission holding the stream up.
 */
export const STALL_EVERY_MS = 1500;

export function startDelayProxy(target: number, oneWayMs: number, jitterMs = 0, stallMs = 0): Promise<DelayProxy> {
  let seed = 7;
  const delay = () => {
    seed = (seed * 48271) % 2147483647;
    return oneWayMs + (seed / 2147483647) * jitterMs;
  };
  const sockets = new Set<net.Socket>();
  const pipe = (from: net.Socket, to: net.Socket) => {
    let last = 0;
    sockets.add(from);
    from.on('data', chunk => {
      if (oneWayMs === 0 && jitterMs === 0 && stallMs === 0) { to.write(chunk); return; }
      const now = performance.now();
      let due = Math.max(now + delay(), last);
      if (stallMs > 0 && due % STALL_EVERY_MS < stallMs) due += stallMs - (due % STALL_EVERY_MS);
      last = due;
      setTimeout(() => { if (!to.destroyed) to.write(chunk); }, due - now);
    });
    from.on('close', () => to.destroy());
    from.on('error', () => to.destroy());
  };
  const server = net.createServer(client => {
    const upstream = net.connect(target, '127.0.0.1');
    client.setNoDelay(true);
    upstream.setNoDelay(true);
    pipe(client, upstream);
    pipe(upstream, client);
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({
    port: (server.address() as net.AddressInfo).port,
    close: () => { for (const socket of sockets) socket.destroy(); server.close(); },
  })));
}
