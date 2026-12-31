import net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { delaySchedule, STALL_EVERY_MS, startDelayProxy, type DelayProxy } from './browser/delayProxy';

const listen = (server: net.Server): Promise<number> => new Promise(resolve =>
  server.listen(0, '127.0.0.1', () => resolve((server.address() as net.AddressInfo).port)));

const connected = (port: number): Promise<net.Socket> => new Promise((resolve, reject) => {
  const socket = net.connect(port, '127.0.0.1', () => resolve(socket));
  socket.once('error', reject);
});

/** The measurement link must delay like TCP does: late, never out of order. */
describe('delay proxy', () => {
  let proxy: DelayProxy | null = null;
  let target: net.Server | null = null;
  const open: net.Socket[] = [];

  afterEach(async () => {
    for (const socket of open.splice(0)) socket.destroy();
    await proxy?.close();
    proxy = null;
    const closing = target;
    target = null;
    if (closing) await new Promise(resolve => closing.close(resolve));
  });

  it('draws the same delays from the same seed, in order and outside the stalls', () => {
    const run = (seed: number): number[] => {
      const schedule = delaySchedule(40, 30, 250, seed);
      let due = 0;
      return Array.from({ length: 500 }, (_, index) => (due = schedule(index * 7, due)));
    };
    const first = run(7);
    expect(run(7)).toEqual(first);
    expect(run(8)).not.toEqual(first);
    first.forEach((due, index) => {
      expect(due).toBeGreaterThanOrEqual(index * 7 + 40);
      expect(due).toBeGreaterThanOrEqual(first[index - 1] ?? 0);
      // Rounding may leave a due time a hair inside the window.
      expect(due % STALL_EVERY_MS).toBeGreaterThan(250 - 1e-6);
    });
  });

  it('delivers the data before the end of the stream', async () => {
    target = net.createServer(socket => { socket.end('last words'); });
    proxy = await startDelayProxy(await listen(target), 20, 10);
    const client = await connected(proxy.port);
    open.push(client);
    let received = '';
    client.on('data', data => { received += data.toString(); });
    await new Promise(resolve => client.once('end', resolve));
    expect(received).toBe('last words');
  });

  it('breaks both ends of a cut link, loses what was queued and accepts again', async () => {
    let received = '';
    const upstream: net.Socket[] = [];
    target = net.createServer(socket => {
      upstream.push(socket);
      open.push(socket);
      socket.on('error', () => undefined);
      socket.on('data', data => { received += data.toString(); });
    });
    // Far too slow to deliver before the cut.
    proxy = await startDelayProxy(await listen(target), 60_000);
    const client = await connected(proxy.port);
    open.push(client);
    client.on('error', () => undefined);
    const clientClosed = new Promise(resolve => client.once('close', resolve));
    client.write('lost');
    await expect.poll(() => proxy!.connections === 1 && upstream.length === 1).toBe(true);
    const upstreamClosed = new Promise(resolve => upstream[0]!.once('close', resolve));
    proxy.cut();
    await Promise.all([clientClosed, upstreamClosed]);
    expect(proxy.connections).toBe(0);
    expect(received).toBe('');
    open.push(await connected(proxy.port));
    await expect.poll(() => upstream.length).toBe(2);
  });

  it('frees its port and its sockets when closed', async () => {
    target = net.createServer(socket => { open.push(socket); socket.on('error', () => undefined); });
    const targetPort = await listen(target);
    const handles = (): number => process.getActiveResourcesInfo().filter(kind => kind === 'TCPServerWrap').length;
    const closing = await startDelayProxy(targetPort, 5);
    const listening = handles();
    const client = await connected(closing.port);
    open.push(client);
    client.on('error', () => undefined);
    await expect.poll(() => open.length).toBe(2);
    const gone = Promise.all(open.map(socket => new Promise(resolve => socket.once('close', resolve))));
    await closing.close();
    await gone;
    await expect.poll(handles).toBeLessThan(listening);
    await expect(connected(closing.port)).rejects.toThrow(/ECONNREFUSED/);
  });

  it('keeps the order through jitter and a stall', async () => {
    const count = 1500;
    let received = '';
    target = net.createServer(socket => { socket.on('data', data => { received += data.toString(); }); });
    proxy = await startDelayProxy(await listen(target), 5, 5, 150);
    const client = await connected(proxy.port);
    open.push(client);
    client.setNoDelay(true);
    // About two seconds of small writes, so at least one stall holds many back.
    const started = performance.now();
    let sent = 0;
    while (sent < count) {
      while (sent < count && sent < (performance.now() - started) * 0.75) client.write(`${sent++}\n`);
      await new Promise(resolve => setTimeout(resolve, 1));
    }
    await expect.poll(() => received.split('\n').length - 1, { timeout: 10_000 }).toBe(count);
    expect(received.trim().split('\n').map(Number)).toEqual(Array.from({ length: count }, (_, index) => index));
  }, 20_000);
});
