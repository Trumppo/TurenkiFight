import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { expect, test, type Page } from '@playwright/test';
import { startLanHost } from '../../server/lan/lanHost';
import { ONLINE_CONNECT_TIMEOUT_MS } from '../../src/game/networking/onlineMatchController';
import type { MatchServerHandle } from '../../server/ws/matchServer';

/**
 * Production build served by the LAN host: one port, no Vite dev server, no
 * test hooks. Only what a player can see and click is used.
 */

let output: string;
let server: MatchServerHandle;
// Printed when the test fails. A page stuck in `connecting` is explained by
// whether its connection reached the server, and whether the server, which
// shares this process, was able to run at all.
const serverLog: string[] = [];
const serverLoop = monitorEventLoopDelay({ resolution: 20 });
const note = (line: string): void => { serverLog.push(`${new Date().toISOString()} ${line}`); };

test.beforeAll(async () => {
  test.setTimeout(120_000);
  output = await mkdtemp(join(tmpdir(), 'turenki-lan-dist-'));
  execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--outDir', output, '--emptyOutDir'], {
    stdio: 'pipe',
  });
  server = await startLanHost(output, { host: '127.0.0.1', port: 0, roomCode: 'ABCDE', log: note });
});

test.beforeEach(() => {
  serverLog.length = 0;
  serverLoop.reset();
  serverLoop.enable();
});

test.afterEach(async ({ browserName: _ }, testInfo) => {
  serverLoop.disable();
  if (testInfo.status === testInfo.expectedStatus) return;
  note(`longest server event loop delay during the test: ${Math.round(serverLoop.max / 1e6)} ms`);
  const body = serverLog.join('\n');
  console.log(body);
  await testInfo.attach('server-log', { body, contentType: 'text/plain' });
});

test.afterAll(async () => {
  await server?.close();
  if (output) await rm(output, { recursive: true, force: true });
});

// Loading and booting the game depends on how busy the machine is and is not
// what this test is about. The form is used as soon as it works, so joining
// while Phaser is still booting stays covered.
const PAGE_LOAD = { timeout: 30_000 };
// A server round trip gets the client's own deadline: after it an unanswered
// join turns into `error`, so waiting this long cannot hide a lost message.
const LINK = { timeout: ONLINE_CONNECT_TIMEOUT_MS };

const status = (page: Page) => page.locator('#online-status');
const snapshots = async (page: Page): Promise<number> =>
  Number(/SNAP (\d+)/.exec(await page.locator('#online-metrics').innerText())?.[1] ?? 0);

async function connectTo(page: Page, action: 'CREATE ROOM' | 'JOIN ROOM', slot: string): Promise<void> {
  const origin = `http://127.0.0.1:${server.port}`;
  await page.goto(`${origin}/`);
  await page.getByRole('button', { name: 'ONLINE' }).click();
  await page.getByRole('link', { name: action }).click();
  // The server field already points at the host that served the page.
  await expect(page.locator('#server-url')).toHaveValue(`ws://127.0.0.1:${server.port}`, PAGE_LOAD);
  await page.fill('#room-code', 'ABCDE');
  await page.selectOption('#player-slot', slot);
  if (action === 'CREATE ROOM') await page.selectOption('#room-player-count', '2');
  await page.click('#online-connect');
}

test('LAN host serves the built game and two browsers create, join, ready and start', async ({ browser }) => {
  test.setTimeout(90_000);
  const contexts = [await browser.newContext(), await browser.newContext()];
  const [host, guest] = await Promise.all(contexts.map(context => context.newPage())) as [Page, Page];
  const errors: string[] = [];
  for (const page of [host, guest]) page.on('pageerror', error => errors.push(error.message));
  try {
    await connectTo(host, 'CREATE ROOM', 'P1');
    await expect(status(host)).toHaveAttribute('data-state', 'joined', LINK);
    await connectTo(guest, 'JOIN ROOM', 'P2');
    await expect(status(guest)).toHaveAttribute('data-state', 'joined', LINK);

    await host.click('#online-ready');
    await guest.click('#online-ready');
    await host.click('#online-host-start');
    for (const page of [host, guest]) {
      await expect(status(page)).toHaveAttribute('data-state', 'running', LINK);
      await expect.poll(() => snapshots(page), LINK).toBeGreaterThan(10);
      await expect(page.locator('#game canvas')).toBeVisible();
    }

    // The host leaving frees the server for a new room without a restart.
    await host.click('#online-leave');
    await expect(status(guest)).toHaveAttribute('data-state', 'closed', LINK);
    note('test: host creates the next room');
    await host.click('#online-connect');
    await expect(status(host)).toHaveAttribute('data-state', 'joined', LINK);
    await expect(host.locator('#online-lobby-summary')).toContainText('1/2 JOINED', LINK);
    expect(errors).toEqual([]);
  } finally {
    await Promise.all(contexts.map(context => context.close()));
  }
});
