import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { startLanHost } from '../../server/lan/lanHost';
import { ONLINE_CONNECT_TIMEOUT_MS } from '../../src/game/networking/onlineMatchController';
import type { MatchServerHandle } from '../../server/ws/matchServer';
import type { GameState } from '../../src/game/simulation/types';

/** Room bots end to end: the production build served by the LAN host. */

let output: string;
let server: MatchServerHandle;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  output = await mkdtemp(join(tmpdir(), 'turenki-bots-dist-'));
  execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--outDir', output, '--emptyOutDir'], {
    stdio: 'pipe',
  });
  server = await startLanHost(output, { host: '127.0.0.1', port: 0 });
});

test.afterAll(async () => {
  await server?.close();
  if (output) await rm(output, { recursive: true, force: true });
});

const PAGE_LOAD = { timeout: 30_000 };
const LINK = { timeout: ONLINE_CONNECT_TIMEOUT_MS };
const status = (page: Page) => page.locator('#online-status');
const card = (page: Page, id: string) => page.locator(`.hud-player[data-player="${id}"]`);
const fighter = (id: string) => server.room.snapshot().state.fighters.find(f => f.id === id)!;

async function openRoomForm(page: Page, action: 'CREATE ROOM' | 'JOIN ROOM'): Promise<void> {
  await page.goto(`http://127.0.0.1:${server.port}/`);
  await page.getByRole('button', { name: 'ONLINE' }).click();
  await page.getByRole('link', { name: action }).click();
  await expect(page.locator('#online-setup')).toBeVisible();
  await expect(page.locator('#room-code')).toBeHidden(PAGE_LOAD);
}

/** Ends the running match on the next tick. */
function finishAtTime(): void {
  (server.room as unknown as { state: GameState }).state.remainingTicks = 1;
}

test('one browser plays against bots and rematches them', async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await openRoomForm(page, 'CREATE ROOM');
  await page.selectOption('#room-player-count', '4');
  await page.selectOption('#room-bot-count', '3');
  await page.click('#online-connect');
  await expect(status(page)).toHaveAttribute('data-state', 'joined', LINK);
  await expect(page.locator('#online-lobby-summary')).toContainText('3 BOTS', LINK);
  await expect(page.locator('#online-lobby-roster')).toContainText('P2 BOT READY');
  await page.click('#online-ready');
  await page.click('#online-host-start');
  await expect(status(page)).toHaveAttribute('data-state', 'running', LINK);
  for (const id of ['P2', 'P3', 'P4']) await expect(card(page, id)).toHaveClass(/is-bot/, LINK);
  await expect(card(page, 'P1')).not.toHaveClass(/is-bot/);
  const start = { x: fighter('P4').x, y: fighter('P4').y };
  await expect.poll(() => fighter('P4').x !== start.x || fighter('P4').y !== start.y, LINK).toBe(true);

  finishAtTime();
  await expect(status(page)).toHaveAttribute('data-state', 'ended', LINK);
  await expect(page.locator('#online-result')).toContainText('BOT', LINK);
  await page.click('#online-rematch');
  await expect(status(page)).toHaveAttribute('data-state', 'running', LINK);
  await expect(card(page, 'P2')).toHaveClass(/is-bot/);
  await page.click('#online-leave');
  await expect.poll(() => server.room.phase, LINK).toBe('lobby');
  expect(errors).toEqual([]);
});

test('two browsers share a room with bots that the host adjusts in the lobby', async ({ browser }) => {
  test.setTimeout(90_000);
  const contexts = [await browser.newContext(), await browser.newContext()];
  const [host, guest] = await Promise.all(contexts.map(context => context.newPage())) as [Page, Page];
  const errors: string[] = [];
  for (const page of [host, guest]) page.on('pageerror', error => errors.push(error.message));
  try {
    await openRoomForm(host, 'CREATE ROOM');
    await host.selectOption('#room-player-count', '4');
    await host.selectOption('#room-bot-count', '3');
    await host.click('#online-connect');
    await expect(status(host)).toHaveAttribute('data-state', 'joined', LINK);
    // Every other seat is a bot's, and the late guest still gets one.
    await openRoomForm(guest, 'JOIN ROOM');
    await guest.click('#online-connect');
    await expect(status(guest)).toHaveAttribute('data-state', 'joined', LINK);
    await expect(guest.locator('#online-lobby-roster')).toContainText('P2 (YOU) WAITING', LINK);
    await expect(host.locator('#online-lobby-summary')).toContainText('2 BOTS', LINK);
    await expect(guest.locator('#online-lobby-bots')).toBeHidden();
    await host.selectOption('#online-lobby-bots', '1');
    await expect(guest.locator('#online-lobby-summary')).toContainText('1 BOT', LINK);
    await expect(guest.locator('#online-lobby-roster')).toContainText('P4 BOT READY');
    await host.selectOption('#online-lobby-bots', '2');
    await expect(guest.locator('#online-lobby-roster')).toContainText('P3 BOT READY', LINK);

    await host.click('#online-ready');
    await guest.click('#online-ready');
    await host.click('#online-host-start');
    for (const page of [host, guest]) {
      await expect(status(page)).toHaveAttribute('data-state', 'running', LINK);
      await expect(card(page, 'P3')).toHaveClass(/is-bot/, LINK);
    }
    finishAtTime();
    for (const page of [host, guest]) await expect(status(page)).toHaveAttribute('data-state', 'ended', LINK);
    await guest.click('#online-rematch');
    for (const page of [host, guest]) {
      await expect(status(page)).toHaveAttribute('data-state', 'running', LINK);
      await expect(card(page, 'P4')).toHaveClass(/is-bot/);
    }
    expect(errors).toEqual([]);
  } finally {
    await Promise.all(contexts.map(context => context.close()));
  }
});
