import net from 'node:net';

export type DelayProxy = {
  readonly port: number;
  /** Clients connected through the proxy right now. */
  readonly connections: number;
  /** Breaks every open connection and loses what is queued; new ones are accepted. */
  cut(): void;
  /** `cut`, then frees the port. */
  close(): Promise<void>;
};

/**
 * A local TCP proxy in front of a match server: delays both directions by
 * `oneWayMs` plus seeded jitter and keeps the order, as TCP does. With
 * `stallMs`, nothing gets through during the first `stallMs` of every
 * `STALL_EVERY_MS`, like a retransmission holding the stream up.
 */
export const STALL_EVERY_MS = 1500;

/**
 * When the next chunk of one direction is due: never before the one queued
 * ahead of it (`previousDue`). The same seed gives the same delays.
 */
export function delaySchedule(
  oneWayMs: number, jitterMs = 0, stallMs = 0, seed = 7,
): (now: number, previousDue?: number) => number {
  let state = seed;
  return (now, previousDue = 0) => {
    state = (state * 48271) % 2147483647;
    let due = Math.max(now + oneWayMs + (state / 2147483647) * jitterMs, previousDue);
    if (stallMs > 0 && due % STALL_EVERY_MS < stallMs) due += stallMs - (due % STALL_EVERY_MS);
    return due;
  };
}

export function startDelayProxy(
  target: number, oneWayMs: number, jitterMs = 0, stallMs = 0, seed = 7,
): Promise<DelayProxy> {
  const clients = new Set<net.Socket>();
  const sockets = new Set<net.Socket>();
  const impaired = oneWayMs > 0 || jitterMs > 0 || stallMs > 0;
  let streams = 0;
  // One queue and one timer per direction: a timer per chunk may fire out of
  // order when several are due together, which TCP never does.
  const pipe = (from: net.Socket, to: net.Socket) => {
    const schedule = delaySchedule(oneWayMs, jitterMs, stallMs, seed + streams++);
    // A null chunk is the end of the stream: it follows the data, as a FIN does.
    const queue: { due: number; chunk: Buffer | null }[] = [];
    let timer: ReturnType<typeof setTimeout> | null = null;
    let ended = false;
    const deliver = (chunk: Buffer | null): void => {
      if (to.destroyed) return;
      if (chunk) to.write(chunk);
      else to.end();
    };
    // Never a negative wait: Node warns about one on stderr.
    const wake = (due: number): void => { timer = setTimeout(flush, Math.max(0, due - performance.now())); };
    const flush = (): void => {
      timer = null;
      while (queue.length > 0 && queue[0]!.due <= performance.now()) deliver(queue.shift()!.chunk);
      if (queue.length > 0) wake(queue[0]!.due);
    };
    const forward = (chunk: Buffer | null): void => {
      if (!impaired) { deliver(chunk); return; }
      const due = schedule(performance.now(), queue.at(-1)?.due);
      queue.push({ due, chunk });
      if (timer === null) wake(due);
    };
    sockets.add(from);
    from.on('data', forward);
    from.on('end', () => { ended = true; forward(null); });
    from.on('close', () => {
      sockets.delete(from);
      clients.delete(from);
      if (!ended) to.destroy();
    });
    from.on('error', () => to.destroy());
    // Nothing left to deliver to.
    to.on('close', () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      queue.length = 0;
    });
  };
  const server = net.createServer(client => {
    const upstream = net.connect(target, '127.0.0.1');
    client.setNoDelay(true);
    upstream.setNoDelay(true);
    clients.add(client);
    pipe(client, upstream);
    pipe(upstream, client);
  });
  const cut = (): void => {
    for (const socket of sockets) socket.destroy();
    sockets.clear();
    clients.clear();
  };
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve({
      port: (server.address() as net.AddressInfo).port,
      get connections() { return clients.size; },
      cut,
      close: () => new Promise<void>(done => {
        cut();
        server.close(() => done());
      }),
    }));
  });
}
