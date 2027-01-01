import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { expect, test, type Page } from '@playwright/test';
import { startLanHost } from '../../server/lan/lanHost';
import { ONLINE_CONNECT_TIMEOUT_MS } from '../../src/game/networking/onlineMatchController';
import type { MatchServerHandle } from '../../server/ws/matchServer';
import type { GameState } from '../../src/game/simulation/types';
import { endCountdown } from './serverClock';

/**
 * Production build served by the LAN host: one port, no Vite dev server, no
 * test hooks. Players only open the address and click; the test reads fighter
 * positions from the authoritative server, not from the page.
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
  server = await startLanHost(output, { host: '127.0.0.1', port: 0, log: note });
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
const fighterX = (id: string): number =>
  server.room.snapshot().state.fighters.find(fighter => fighter.id === id)!.x;

async function openRoomForm(page: Page, action: 'CREATE ROOM' | 'JOIN ROOM'): Promise<void> {
  await page.goto(`http://127.0.0.1:${server.port}/`);
  await page.getByRole('button', { name: 'ONLINE' }).click();
  await page.getByRole('link', { name: action }).click();
  await expect(page.locator('#online-setup')).toBeVisible();
  // Nothing to type and no slot to pick.
  for (const field of ['#server-url', '#room-code', '#player-slot']) {
    await expect(page.locator(field)).toBeHidden(PAGE_LOAD);
  }
}

test('two browsers join by address alone, play, rematch and move to a new room without reloading', async ({ browser }) => {
  // Two pages boot the game, freeze for nine seconds and play a rematch.
  test.setTimeout(180_000);
  const contexts = [await browser.newContext(), await browser.newContext()];
  const [host, guest] = await Promise.all(contexts.map(context => context.newPage())) as [Page, Page];
  const errors: string[] = [];
  for (const page of [host, guest]) page.on('pageerror', error => errors.push(error.message));
  try {
    await openRoomForm(host, 'CREATE ROOM');
    await host.selectOption('#room-player-count', '2');
    await host.selectOption('#room-duration', '1');
    await host.click('#online-connect');
    await expect(status(host)).toHaveAttribute('data-state', 'joined', LINK);
    await openRoomForm(guest, 'JOIN ROOM');
    await guest.click('#online-connect');
    await expect(status(guest)).toHaveAttribute('data-state', 'joined', LINK);
    await expect(host.locator('#online-keys')).toContainText('You are P1', LINK);
    await expect(guest.locator('#online-keys')).toContainText('You are P2', LINK);
    await expect(guest.locator('#online-lobby-roster')).toContainText('P2 (YOU) WAITING', LINK);

    await host.click('#online-ready');
    await guest.click('#online-ready');
    await host.click('#online-host-start');
    for (const page of [host, guest]) {
      await expect(status(page)).toHaveAttribute('data-state', 'running', LINK);
      await expect.poll(() => snapshots(page), LINK).toBeGreaterThan(10);
    }
    endCountdown(server);

    // The second computer plays with the same WASD keys although it is P2.
    const before = fighterX('P2');
    await guest.keyboard.down('a');
    await expect.poll(() => fighterX('P2'), LINK).toBeLessThan(before - 20);
    await guest.keyboard.up('a');

    // A frozen host page must not flood the server when it wakes up: being
    // disconnected for that would close the room for everyone.
    await host.evaluate(() => {
      const until = performance.now() + 6000;
      while (performance.now() < until) { /* block the main thread */ }
    });
    const beforeResume = await snapshots(host);
    await expect.poll(() => snapshots(host), LINK).toBeGreaterThan(beforeResume + 40);
    for (const page of [host, guest]) await expect(status(page)).toHaveAttribute('data-state', 'running');

    // A key released while the page was frozen must not stay down afterwards.
    await guest.keyboard.down('a');
    const frozen = guest.evaluate(() => {
      const until = performance.now() + 3000;
      while (performance.now() < until) { /* block the main thread */ }
    });
    await Promise.all([frozen, guest.keyboard.up('a')]);
    const rested = fighterX('P2');
    // With `a` stuck the two directions would cancel out.
    await guest.keyboard.down('d');
    await expect.poll(() => fighterX('P2'), LINK).toBeGreaterThan(rested + 20);
    await guest.keyboard.up('d');

    // The match lasts the chosen minute on the server's clock. A loaded machine
    // drops ticks, so a real minute has no upper bound: skip to the last five
    // seconds, and let those run out by themselves however long they take.
    const room = server.room as unknown as { state: GameState };
    expect(room.state.remainingTicks).toBeGreaterThan(60);
    expect(room.state.remainingTicks).toBeLessThan(3600);
    room.state.remainingTicks = 300;
    await expect(host.locator('#match-timer')).toHaveText(/^00:0[1-5]$/, { timeout: 0 });
    for (const page of [host, guest]) {
      await expect(status(page)).toHaveAttribute('data-state', 'ended', { timeout: 0 });
      await expect(page.locator('#match-timer')).toHaveText('00:00');
    }
    await guest.click('#online-rematch');
    await host.click('#online-rematch');
    for (const page of [host, guest]) await expect(status(page)).toHaveAttribute('data-state', 'running', LINK);

    // A reload is a dropped connection: the seat waits and the form offers JOIN ROOM.
    // The creator's own reload also hands the room to the guest.
    for (const [page, other] of [[guest, host], [host, guest]] as const) {
      await page.reload();
      await expect(page.locator('#room-action')).toHaveValue('join', PAGE_LOAD);
      await expect.poll(() => server.room.reservationCount, LINK).toBe(1);
      await expect(status(other)).toHaveAttribute('data-state', 'running');
      await page.click('#online-connect');
      await expect(status(page)).toHaveAttribute('data-state', 'running', LINK);
      expect(server.room.reservationCount).toBe(0);
      expect(page.url()).not.toContain('room=');
    }

    // LEAVE gives the seat up; the match goes on for whoever stays.
    await host.click('#online-leave');
    await expect.poll(() => server.room.playerCount, LINK).toBe(1);
    await expect(status(guest)).toHaveAttribute('data-state', 'running');
    await expect(host.locator('#room-action')).toHaveValue('join');
    // The last one out closes the room.
    await guest.click('#online-leave');
    await expect.poll(() => server.room.phase, LINK).toBe('lobby');
    await expect(guest.locator('#online-setup')).toBeVisible();
    // Too early: the guest is told so and does not silently become the host.
    await guest.click('#online-connect');
    await expect(status(guest)).toContainText('no-room-yet', LINK);
    note('test: host creates the next room');
    await host.selectOption('#room-action', 'create');
    // The reload put the form back on its defaults.
    await host.selectOption('#room-player-count', '2');
    await host.click('#online-connect');
    await expect(status(host)).toHaveAttribute('data-state', 'joined', LINK);
    await guest.click('#online-connect');
    await expect(status(guest)).toHaveAttribute('data-state', 'joined', LINK);
    await expect(host.locator('#online-lobby-summary')).toContainText('2/2 JOINED', LINK);
    expect(errors).toEqual([]);
  } finally {
    await Promise.all(contexts.map(context => context.close()));
  }
});
