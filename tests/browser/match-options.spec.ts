import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { startLanHost } from '../../server/lan/lanHost';
import { ONLINE_CONNECT_TIMEOUT_MS } from '../../src/game/networking/onlineMatchController';
import type { MatchServerHandle } from '../../server/ws/matchServer';
import type { GameState } from '../../src/game/simulation/types';
import { endMatch } from './serverClock';
import { enterLocalGame } from './titleFlow';

/** Stage N3: bots, their level, items and match length, chosen in both lobbies. */

const localState = (page: Page) => page.evaluate(() =>
  (window as any).__turenkiGame.scene.getScene('StationScene').state as GameState);

test('the local lobby applies the chosen options and keeps them over a return', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await enterLocalGame(page, '/');
  const summary = page.locator('#lobby-summary');
  const ready = page.locator('[data-player="P1"] .hud-ready');
  await page.selectOption('#player-count', '4');
  await page.selectOption('#bot-count', '3');
  await expect(summary).toContainText('HUMANS 1 · BOTS 3');
  await ready.click();
  await expect(ready).toHaveAttribute('aria-pressed', 'true');
  await page.selectOption('#bot-difficulty', 'hard');
  // A changed option is a different match.
  await expect(ready).toHaveAttribute('aria-pressed', 'false');
  await page.selectOption('#match-items', 'off');
  await page.selectOption('#match-length', '1');
  await expect(summary).toContainText('BOTS 3 · BOT LEVEL HARD · ITEMS OFF · 1 MIN');
  await expect(page.locator('#match-timer')).toHaveText('01:00');
  await page.selectOption('#bot-count', '2');
  await expect(summary).toContainText('HUMANS 1 · BOTS 2');
  await expect(page.locator('[data-player="P2"]')).not.toHaveAttribute('data-bot', 'true');
  await page.selectOption('#bot-count', '3');

  await ready.click();
  await page.click('#start-match');
  await expect(page.locator('#lobby-actions')).toBeHidden();
  const match = await localState(page);
  expect(match).toMatchObject({ botDifficulty: 'hard', itemsOff: true });
  expect(match.objects).toBeUndefined();
  expect(match.fighters).toHaveLength(4);

  await page.click('#reset-match');
  await expect(summary).toContainText('BOTS 3 · BOT LEVEL HARD · ITEMS OFF · 1 MIN');
  // An arena change reloads the page; the options are still chosen afterwards.
  await page.selectOption('#arena-select', 'mesku');
  await expect(page).toHaveURL(/arena=mesku/);
  await enterLocalGame(page, page.url());
  await expect(page.locator('#bot-difficulty')).toHaveValue('hard');
  await expect(page.locator('#match-items')).toHaveValue('off');
  await expect(page.locator('#match-length')).toHaveValue('1');
  expect(errors).toEqual([]);
});

let output: string;
let server: MatchServerHandle;

test.describe('online room', () => {
  test.beforeAll(async () => {
    test.setTimeout(120_000);
    output = await mkdtemp(join(tmpdir(), 'turenki-options-dist-'));
    execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--outDir', output, '--emptyOutDir'], {
      stdio: 'pipe',
    });
    server = await startLanHost(output, { host: '127.0.0.1', port: 0 });
  });

  test.afterAll(async () => {
    await server?.close();
    if (output) await rm(output, { recursive: true, force: true });
  });

  const LINK = { timeout: ONLINE_CONNECT_TIMEOUT_MS };

  async function openRoomForm(page: Page, action: 'CREATE ROOM' | 'JOIN ROOM'): Promise<void> {
    await page.goto(`http://127.0.0.1:${server.port}/`);
    await page.getByRole('button', { name: 'ONLINE' }).click();
    await page.getByRole('link', { name: action }).click();
    await expect(page.locator('#online-setup')).toBeVisible();
    await expect(page.locator('#room-code')).toBeHidden({ timeout: 30_000 });
  }

  test('the creator chooses, every player sees it and the match plays it', async ({ browser }) => {
    test.setTimeout(120_000);
    const contexts = [await browser.newContext(), await browser.newContext()];
    const [host, guest] = await Promise.all(contexts.map(context => context.newPage())) as [Page, Page];
    const errors: string[] = [];
    for (const page of [host, guest]) page.on('pageerror', error => errors.push(error.message));
    const summary = (page: Page) => page.locator('#online-lobby-summary');
    const state = () => server.room.snapshot().state;
    try {
      await openRoomForm(host, 'CREATE ROOM');
      await host.selectOption('#room-player-count', '3');
      await host.selectOption('#room-bot-count', '1');
      await host.selectOption('#room-bot-difficulty', 'easy');
      await host.selectOption('#room-items', 'off');
      await host.selectOption('#room-duration', '1');
      await host.click('#online-connect');
      await expect(host.locator('#online-status')).toHaveAttribute('data-state', 'joined', LINK);
      await openRoomForm(guest, 'JOIN ROOM');
      await guest.click('#online-connect');
      for (const page of [host, guest]) {
        await expect(summary(page)).toContainText('1 MIN · 3/3 JOINED', LINK);
        await expect(summary(page)).toContainText('BOT LEVEL EASY · ITEMS OFF');
      }
      await expect(guest.locator('#online-lobby-config')).toBeHidden();

      // Every change by the creator takes READY back from everyone.
      for (const [control, value, shown] of [
        ['#lobby-items', 'on', 'ITEMS ON'], ['#lobby-bot-difficulty', 'hard', 'BOT LEVEL HARD'],
        ['#lobby-duration', '3', '3 MIN'], ['#lobby-items', 'off', 'ITEMS OFF'],
      ] as const) {
        await host.click('#online-ready');
        await guest.click('#online-ready');
        await expect(summary(guest)).toContainText('3 READY', LINK);
        await host.selectOption(control, value);
        await expect(summary(guest)).toContainText(shown, LINK);
        await expect(summary(guest)).toContainText('1 READY');
        await expect(guest.locator('#online-ready')).toBeEnabled();
      }

      await host.click('#online-ready');
      await guest.click('#online-ready');
      await host.click('#online-host-start');
      for (const page of [host, guest]) {
        await expect(page.locator('#online-status')).toHaveAttribute('data-state', 'running', LINK);
      }
      expect(state()).toMatchObject({ botDifficulty: 'hard', itemsOff: true });
      expect(state().remainingTicks).toBeLessThanOrEqual(3 * 3600);
      expect(state().remainingTicks).toBeGreaterThan(2 * 3600);

      endMatch(server);
      for (const page of [host, guest]) {
        await expect(page.locator('#online-status')).toHaveAttribute('data-state', 'ended', LINK);
      }
      await host.click('#online-to-lobby');
      for (const page of [host, guest]) {
        await expect(summary(page)).toContainText('3 MIN', LINK);
        await expect(summary(page)).toContainText('BOT LEVEL HARD · ITEMS OFF');
      }
      await expect(host.locator('#lobby-bot-difficulty')).toHaveValue('hard');
      await expect(host.locator('#lobby-items')).toHaveValue('off');
      expect(errors).toEqual([]);
    } finally {
      await Promise.all(contexts.map(context => context.close()));
    }
  });
});
