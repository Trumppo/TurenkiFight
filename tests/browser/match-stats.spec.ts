import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { startLanHost } from '../../server/lan/lanHost';
import { ONLINE_CONNECT_TIMEOUT_MS } from '../../src/game/networking/onlineMatchController';
import type { MatchServerHandle } from '../../server/ws/matchServer';
import { endCountdown, endMatch } from './serverClock';
import { enterLocalGame } from './titleFlow';
import { readyRoster } from './readyRoster';

/** MATCH-STATS: the second view of both result cards, eight fighters at 640x360. */

/** The whole view is on screen: nothing scrolls or is cut off. */
async function expectFits(page: Page, card: string): Promise<void> {
  const size = await page.locator(card).evaluate(element => {
    const stats = element.querySelector('.match-stats')!;
    const box = element.getBoundingClientRect();
    const toggle = element.querySelector('.stats-toggle')!.getBoundingClientRect();
    return {
      card: element.scrollHeight - element.clientHeight,
      height: stats.scrollHeight - stats.clientHeight,
      width: stats.scrollWidth - stats.clientWidth,
      box: box.height,
      toggle: toggle.bottom - box.bottom,
    };
  });
  expect(size.card).toBeLessThanOrEqual(1);
  expect(size.height).toBeLessThanOrEqual(1);
  expect(size.width).toBeLessThanOrEqual(1);
  expect(size.toggle).toBeLessThanOrEqual(0);
  expect(size.box).toBeLessThanOrEqual(360);
}

const column = (page: Page, card: string, stat: string) =>
  page.locator(`${card} td[data-stat="${stat}"]`).allTextContents().then(values => values.map(Number));
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

/** Lets the bots fight until a few hits have landed, then ends the local match. */
async function playLocalMatch(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as any).__turenkiGame.scene.getScene('StationScene').state.countdownTicks = 1;
  });
  await expect.poll(() => page.evaluate(() => {
    const stats = (window as any).__turenkiGame.scene.getScene('StationScene').matchStats;
    return Object.values(stats as Record<string, { hits: number }>).reduce((total, entry) => total + entry.hits, 0);
  }), { timeout: 60_000 }).toBeGreaterThanOrEqual(6);
  await page.evaluate(() => {
    (window as any).__turenkiGame.scene.getScene('StationScene').state.remainingTicks = 1;
  });
  await expect(page.locator('#victory-reveal')).toBeVisible({ timeout: 20_000 });
}

test('the local result card shows the match and the series totals', async ({ page }, info) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 640, height: 360 });
  await enterLocalGame(page, '/');
  await page.selectOption('#bot-count', '7');
  await page.selectOption('#match-series', '3');
  await readyRoster(page, 8, 'P1');
  await page.click('#start-match');
  await playLocalMatch(page);

  const card = '#victory-reveal';
  const toggle = page.locator(`${card} .stats-toggle`);
  await expect(toggle).toHaveText('TILASTOT (T / Y)');
  await expect(page.locator(`${card} .match-stats`)).toBeHidden();
  await toggle.click();
  await expect(page.locator(`${card} h3`)).toHaveText('OTTELUN TILASTOT');
  await expect(page.locator(`${card} tbody tr`)).toHaveCount(8);
  await expect(page.locator('#victory-title')).toBeHidden();
  const first = await column(page, card, 'hits');
  expect(sum(first)).toBeGreaterThanOrEqual(6);
  expect(sum(await column(page, card, 'taken'))).toBe(sum(first));
  await expectFits(page, card);
  await page.screenshot({ path: info.outputPath('local-match-stats-640x360.png') });

  await page.keyboard.press('t');
  await expect(page.locator(`${card} h3`)).toHaveText('SARJAN TILASTOT');
  await page.keyboard.press('t');
  await expect(page.locator(`${card} .match-stats`)).toBeHidden();
  await expect(page.locator('#victory-title')).toBeVisible();

  await page.keyboard.down('Enter');
  await expect(page.locator(card)).toBeHidden({ timeout: 20_000 });
  await page.keyboard.up('Enter');
  await playLocalMatch(page);
  await toggle.click();
  const second = await column(page, card, 'hits');
  await toggle.click();
  await expect(page.locator(`${card} h3`)).toHaveText('SARJAN TILASTOT');
  expect(await column(page, card, 'hits')).toEqual(second.map((hits, i) => hits + first[i]!));
  await expectFits(page, card);
  await page.screenshot({ path: info.outputPath('local-series-stats-640x360.png') });
  expect(errors).toEqual([]);
});

let output: string;
let server: MatchServerHandle;

test.describe('online statistics', () => {
  test.beforeAll(async () => {
    test.setTimeout(120_000);
    output = await mkdtemp(join(tmpdir(), 'turenki-stats-dist-'));
    execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--outDir', output, '--emptyOutDir'], {
      stdio: 'pipe',
    });
    server = await startLanHost(output, {
      host: '127.0.0.1', port: 0, playerIds: Array.from({ length: 8 }, (_, index) => `P${index + 1}`),
    });
  });

  test.afterAll(async () => {
    await server?.close();
    if (output) await rm(output, { recursive: true, force: true });
  });

  const LINK = { timeout: ONLINE_CONNECT_TIMEOUT_MS };

  async function playOnlineMatch(): Promise<void> {
    const landed = () => server.room.orderedEvents().filter(event => event.type === 'HitLanded').length;
    endCountdown(server);
    await expect.poll(landed, { timeout: 60_000 }).toBeGreaterThanOrEqual(6);
    endMatch(server);
  }

  test('the server counts and the result card shows it', async ({ page }, info) => {
    test.setTimeout(150_000);
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.setViewportSize({ width: 640, height: 360 });
    await page.goto(`http://127.0.0.1:${server.port}/`);
    await page.getByRole('button', { name: 'ONLINE' }).click();
    await page.getByRole('link', { name: 'CREATE ROOM' }).click();
    await expect(page.locator('#room-code')).toBeHidden({ timeout: 30_000 });
    await page.selectOption('#room-player-count', '8');
    await page.selectOption('#room-bot-count', '7');
    await page.selectOption('#room-series', '3');
    await page.click('#online-connect');
    await expect(page.locator('#online-status')).toHaveAttribute('data-state', 'joined', LINK);
    await page.click('#online-ready');
    await page.click('#online-host-start');
    await expect(page.locator('#series-status')).toContainText('MATCH 1', LINK);
    await playOnlineMatch();

    const card = '#online-result';
    const toggle = page.locator(`${card} .stats-toggle`);
    await expect(toggle).toHaveText('TILASTOT (T / Y)', LINK);
    await toggle.click();
    await expect(page.locator(`${card} tbody tr`)).toHaveCount(8);
    await expect(page.locator('#online-result-winner')).toBeHidden();
    await expect(page.locator('#online-rematch')).toBeVisible();
    const first = await column(page, card, 'hits');
    expect(sum(first)).toBeGreaterThanOrEqual(6);
    await page.locator(card).scrollIntoViewIfNeeded();
    await expectFits(page, card);
    await page.screenshot({ path: info.outputPath('online-match-stats-640x360.png') });

    await page.click('#online-rematch');
    await expect(page.locator('#series-status')).toContainText('MATCH 2', LINK);
    await expect(page.locator(card)).toBeHidden();
    await playOnlineMatch();
    await expect(toggle).toHaveText('TILASTOT (T / Y)', LINK);
    await page.keyboard.press('t');
    const second = await column(page, card, 'hits');
    await page.keyboard.press('t');
    await expect(page.locator(`${card} h3`)).toHaveText('SARJAN TILASTOT');
    expect(await column(page, card, 'hits')).toEqual(second.map((hits, i) => hits + first[i]!));
    await page.locator(card).scrollIntoViewIfNeeded();
    await expectFits(page, card);
    await page.screenshot({ path: info.outputPath('online-series-stats-640x360.png') });
    expect(errors).toEqual([]);
  });
});
