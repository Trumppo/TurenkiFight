import net from 'node:net';
import { describe, expect, it } from 'vitest';
import { startDelayProxy } from './browser/delayProxy';

/** The measurement link must delay like TCP does: late, never out of order. */
describe('delay proxy', () => {
  it('keeps the order through jitter and a stall', async () => {
    const count = 1500;
    let received = '';
    const sink = net.createServer(socket => { socket.on('data', data => { received += data.toString(); }); });
    await new Promise<void>(resolve => sink.listen(0, '127.0.0.1', resolve));
    const proxy = await startDelayProxy((sink.address() as net.AddressInfo).port, 5, 5, 150);
    const client = net.connect(proxy.port, '127.0.0.1');
    client.setNoDelay(true);
    try {
      await new Promise(resolve => client.once('connect', resolve));
      // About two seconds of small writes, so at least one stall holds many back.
      const started = performance.now();
      let sent = 0;
      while (sent < count) {
        while (sent < count && sent < (performance.now() - started) * 0.75) client.write(`${sent++}\n`);
        await new Promise(resolve => setTimeout(resolve, 1));
      }
      await expect.poll(() => received.split('\n').length - 1, { timeout: 10_000 }).toBe(count);
      expect(received.trim().split('\n').map(Number)).toEqual(Array.from({ length: count }, (_, index) => index));
    } finally {
      client.destroy();
      proxy.close();
      sink.close();
    }
  }, 20_000);
});
