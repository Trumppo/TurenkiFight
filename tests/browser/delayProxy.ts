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
  // One queue and one timer per direction: a timer per chunk may fire out of
  // order when several are due together, which TCP never does.
  const pipe = (from: net.Socket, to: net.Socket) => {
    const queue: { due: number; chunk: Buffer }[] = [];
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = (): void => {
      timer = null;
      while (queue.length > 0 && queue[0]!.due <= performance.now()) {
        const { chunk } = queue.shift()!;
        if (!to.destroyed) to.write(chunk);
      }
      if (queue.length > 0) timer = setTimeout(flush, queue[0]!.due - performance.now());
    };
    sockets.add(from);
    from.on('data', (chunk: Buffer) => {
      if (oneWayMs === 0 && jitterMs === 0 && stallMs === 0) { to.write(chunk); return; }
      let due = Math.max(performance.now() + delay(), queue.at(-1)?.due ?? 0);
      if (stallMs > 0 && due % STALL_EVERY_MS < stallMs) due += stallMs - (due % STALL_EVERY_MS);
      queue.push({ due, chunk });
      timer ??= setTimeout(flush, due - performance.now());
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
