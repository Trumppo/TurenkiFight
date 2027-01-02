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
import { readyRoster } from './readyRoster';

/** WP3: a series of matches with a running score, locally and online. */

/** Ends the local match on the next ticks with `winner` as the only fighter with points. */
async function winLocalMatch(page: Page, winner: string): Promise<void> {
  await page.evaluate(id => {
    const state = (window as any).__turenkiGame.scene.getScene('StationScene').state as GameState;
    for (const fighter of state.fighters) fighter.score = fighter.id === id ? 9 : 0;
    state.countdownTicks = 1;
    state.remainingTicks = 1;
  }, winner);
  await expect(page.locator('#victory-reveal')).toBeVisible({ timeout: 20_000 });
}

/** The next match from the local result screen, once the last one is gone. */
async function playOn(page: Page): Promise<void> {
  await page.keyboard.down('Enter');
  await expect(page.locator('#victory-reveal')).toBeHidden({ timeout: 20_000 });
  await page.keyboard.up('Enter');
}

test('a local best of three keeps the score, crowns a champion and resets in the lobby', async ({ page }, info) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1280, height: 720 });
  await enterLocalGame(page, '/');
  const series = page.locator('#series-status');
  await page.selectOption('#player-count', '4');
  await page.selectOption('#bot-count', '3');
  await page.selectOption('#match-series', '3');
  await expect(page.locator('#lobby-summary')).toContainText('BEST OF 3');
  await expect(series).toBeHidden();
  await readyRoster(page, 4, 'P1');
  await page.click('#start-match');
  await expect(series).toHaveText('BEST OF 3 · MATCH 1 · NO WINS YET');

  await winLocalMatch(page, 'P2');
  await expect(page.locator('#victory-kicker')).toHaveText('MATCH 1 · BEST OF 3');
  await expect(page.locator('#victory-series')).toHaveText('SERIES · FIRST TO 2 WINS · P2 1');
  await expect(page.locator('#victory-champion')).toBeHidden();
  await expect(page.locator('#match-status')).toHaveAttribute('aria-label', /ENTER: NEXT MATCH/);
  await page.screenshot({ path: info.outputPath('local-series-match-1.png') });

  await expect(series).toHaveText('MATCH POINT: P2 · BEST OF 3 · AFTER MATCH 1 · P2 1');
  const countdown = await watchText(page, '#match-status');
  await playOn(page);
  await expect(series).toHaveText('MATCH POINT: P2 · BEST OF 3 · MATCH 2 · P2 1');
  await expect.poll(countdown).toContain('MATCH POINT: P2');
  await page.screenshot({ path: info.outputPath('local-series-hud.png') });
  await winLocalMatch(page, 'P2');
  await expect(page.locator('#victory-kicker')).toHaveText('SERIES CHAMPION');
  await expect(page.locator('#victory-series')).toHaveText('P2 WINS THE SERIES · P2 2');
  await expect(page.locator('#victory-reveal')).toHaveClass(/is-champion/);
  // The champion's victory pose takes the place of the portrait on the deciding match.
  await expect(page.locator('#victory-pose')).toBeVisible();
  await expect(page.locator('#victory-champion')).toBeHidden();
  await expect(series).toContainText('P2 WINS THE SERIES');
  await page.keyboard.press('Shift'); // Ends the reveal animation.
  await expect(page.locator('#victory-reveal')).not.toHaveClass(/is-revealing/);
  await page.screenshot({ path: info.outputPath('local-series-champion.png') });
  // The whole card is readable: nothing is cut off at the desktop size.
  expect(await page.locator('#victory-reveal').evaluate(card => card.scrollHeight - card.clientHeight)).toBeLessThanOrEqual(1);

  // After a decided series the next match opens a new one.
  await playOn(page);
  await expect(series).toHaveText('BEST OF 3 · MATCH 1 · NO WINS YET');
  await winLocalMatch(page, 'P3');
  await expect(page.locator('#victory-series')).toHaveText('SERIES · FIRST TO 2 WINS · P3 1');

  // Back to the lobby ends the series.
  await page.click('#reset-match');
  await expect(series).toBeHidden();
  await expect(page.locator('#match-series')).toHaveValue('3');
  await readyRoster(page, 4, 'P1');
  await page.click('#start-match');
  await expect(series).toHaveText('BEST OF 3 · MATCH 1 · NO WINS YET');
  expect(errors).toEqual([]);
});

test('eight fighters fit a short window, and a wave series is scored by team', async ({ page }, info) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 844, height: 390 });
  await enterLocalGame(page, '/');
  await page.selectOption('#bot-count', '7');
  await page.selectOption('#match-series', '3');
  await readyRoster(page, 8, 'P1');
  await page.click('#start-match');
  for (let match = 0; match < 2; match++) {
    await winLocalMatch(page, 'P5');
    if (match === 0) await playOn(page);
  }
  await expect(page.locator('#victory-kicker')).toHaveText('SERIES CHAMPION');
  await page.keyboard.press('Shift'); // Ends the reveal animation.
  await expect(page.locator('#victory-reveal')).not.toHaveClass(/is-revealing/);
  await page.screenshot({ path: info.outputPath('local-series-champion-844x390-8p.png') });
  expect(await page.locator('#victory-reveal').evaluate(card => card.scrollHeight - card.clientHeight)).toBeLessThanOrEqual(1);

  await page.click('#reset-match');
  await page.selectOption('#game-mode', 'wave');
  await readyRoster(page, 8, 'P1');
  await page.click('#start-match');
  // Time runs out with waves left: the enemies take the match, whoever scored.
  await winLocalMatch(page, 'P1');
  await expect(page.locator('#victory-series')).toHaveText('SERIES · FIRST TO 2 WINS · ENEMIES 1');
  await playOn(page);
  await expect(page.locator('#series-status'))
    .toHaveText('MATCH POINT: ENEMIES · BEST OF 3 · MATCH 2 · ENEMIES 1');
  await winLocalMatch(page, 'P1');
  await expect(page.locator('#victory-kicker')).toHaveText('SERIES LOST');
  await expect(page.locator('#victory-series')).toHaveText('ENEMIES WIN THE SERIES · ENEMIES 2');
  await expect(page.locator('#victory-reveal')).not.toHaveClass(/is-champion/);
  await expect(page.locator('#victory-champion')).toBeHidden();
});

/** Records every text an element shows from now on, so a short countdown is never missed. */
async function watchText(page: Page, selector: string): Promise<() => Promise<string>> {
  const key = await page.evaluate(wanted => {
    const node = document.querySelector(wanted)!;
    const logs = ((window as any).__seenTexts ??= []) as string[][];
    const seen: string[] = [];
    new MutationObserver(() => seen.push(node.textContent ?? ''))
      .observe(node, { childList: true, characterData: true, subtree: true });
    return logs.push(seen) - 1;
  }, selector);
  return () => page.evaluate(index => ((window as any).__seenTexts[index] as string[]).join('\n'), key);
}

/** Keeps the local countdown on screen long enough to measure it. */
const holdCountdown = (page: Page) => page.evaluate(() => {
  const state = (window as any).__turenkiGame.scene.getScene('StationScene').state as GameState;
  if (state.phase === 'countdown') state.countdownTicks = 60 * 60;
  return state.phase;
});

test('match point in a best of five with eight fighters fits 640x360 and clears with the series', async ({ page }, info) => {
  test.setTimeout(120_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 640, height: 360 });
  await enterLocalGame(page, '/');
  const series = page.locator('#series-status');
  const status = page.locator('#match-status');
  await page.selectOption('#bot-count', '7');
  await page.selectOption('#match-series', '5');
  await readyRoster(page, 8, 'P1');
  await page.click('#start-match');
  await winLocalMatch(page, 'P5');
  // One win of the three needed is not match point.
  await expect(series).toHaveText('BEST OF 5 · AFTER MATCH 1 · P5 1');

  await playOn(page);
  await expect(series).toHaveText('BEST OF 5 · MATCH 2 · P5 1');
  const hudHeight = () => page.locator('#fight-hud').evaluate(hud => hud.getBoundingClientRect().height);
  expect(await holdCountdown(page)).toBe('countdown');
  await expect(status).toHaveText('START 60');
  const plain = await hudHeight();
  await winLocalMatch(page, 'P5');

  await playOn(page);
  expect(await holdCountdown(page)).toBe('countdown');
  await expect(status).toHaveText('START 60 · MATCH POINT');
  await expect(status).toHaveAttribute('aria-label', 'START 60 · MATCH POINT: P5');
  await expect(series).toHaveText('MATCH POINT: P5 · BEST OF 5 · MATCH 3 · P5 2');
  // Clicking the lobby controls scrolled the page; the frame is judged from its top.
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(status).toBeInViewport({ ratio: 1 });
  await expect(series).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath('match-point-countdown-640x360-8p.png') });
  // The mark adds no line to the HUD and the countdown is not cut off.
  expect(await hudHeight()).toBeLessThanOrEqual(plain + 1);
  expect(await status.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0);

  // A draw gives nobody a win: match point stays, once.
  await winLocalMatch(page, '');
  await playOn(page);
  await expect(series).toHaveText('MATCH POINT: P5 · BEST OF 5 · MATCH 4 · P5 2');

  // The decided series takes it away, on the result and in the series that follows.
  await winLocalMatch(page, 'P5');
  await expect(series).not.toContainText('MATCH POINT');
  await playOn(page);
  await expect(series).toHaveText('BEST OF 5 · MATCH 1 · NO WINS YET');
});

test('match point never follows into the lobby, the campaign or a single match', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 720 });
  await enterLocalGame(page, '/');
  const series = page.locator('#series-status');
  await page.selectOption('#player-count', '2');
  await page.selectOption('#bot-count', '1');
  await page.selectOption('#match-series', '3');
  await readyRoster(page, 2, 'P1');
  await page.click('#start-match');
  await winLocalMatch(page, 'P2');
  await expect(series).toContainText('MATCH POINT: P2');
  await page.click('#reset-match');
  await expect(series).toBeHidden();

  // A campaign stage is one match, whatever the lobby's series option says.
  const campaignStatus = await watchText(page, '#match-status');
  await page.click('#campaign-match');
  await expect(page.locator('#campaign-panel')).toBeVisible();
  await expect(series).toBeHidden();
  // The scene reads keys once a frame: held until it has been seen.
  await page.keyboard.down('Enter');
  await expect(page.locator('#campaign-panel')).toBeHidden({ timeout: 20_000 });
  await page.keyboard.up('Enter');
  await expect.poll(campaignStatus).toContain('START');
  await expect(series).toBeHidden();
  expect(await campaignStatus()).not.toContain('MATCH POINT');
  // Out of the match to the card, then out of the campaign.
  await page.click('#reset-match');
  await expect(page.locator('#campaign-panel')).toBeVisible();
  await page.click('#reset-match');
  await expect(page.locator('#campaign-panel')).toBeHidden();

  await page.selectOption('#match-series', '1');
  await readyRoster(page, 2, 'P1');
  await page.click('#start-match');
  await winLocalMatch(page, 'P2');
  const rematchStatus = await watchText(page, '#match-status');
  await playOn(page);
  await expect.poll(rematchStatus).toContain('START');
  expect(await rematchStatus()).not.toContain('MATCH POINT');
  await expect(series).toBeHidden();
});

let output: string;
let server: MatchServerHandle;

test.describe('online series', () => {
  test.beforeAll(async () => {
    test.setTimeout(120_000);
    output = await mkdtemp(join(tmpdir(), 'turenki-series-dist-'));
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

  const winMatch = (winner: string) => {
    const state = (server.room as unknown as { state: GameState }).state;
    for (const fighter of state.fighters) fighter.score = fighter.id === winner ? 9 : 0;
    endMatch(server);
  };

  test('the host chooses the series, everyone sees the score and the champion', async ({ browser }, info) => {
    test.setTimeout(120_000);
    const contexts = [await browser.newContext(), await browser.newContext()];
    const [host, guest] = await Promise.all(contexts.map(context => context.newPage())) as [Page, Page];
    const errors: string[] = [];
    for (const page of [host, guest]) page.on('pageerror', error => errors.push(error.message));
    try {
      await openRoomForm(host, 'CREATE ROOM');
      await host.selectOption('#room-player-count', '3');
      await host.selectOption('#room-bot-count', '1');
      await host.selectOption('#room-series', '5');
      await host.click('#online-connect');
      await expect(host.locator('#online-status')).toHaveAttribute('data-state', 'joined', LINK);
      await openRoomForm(guest, 'JOIN ROOM');
      await guest.click('#online-connect');
      for (const page of [host, guest]) {
        await expect(page.locator('#online-lobby-summary')).toContainText('BEST OF 5', LINK);
      }
      await host.selectOption('#lobby-series', '3');
      await expect(guest.locator('#online-lobby-summary')).toContainText('BEST OF 3', LINK);
      await host.click('#online-ready');
      await guest.click('#online-ready');
      await host.click('#online-host-start');
      for (const page of [host, guest]) {
        await expect(page.locator('#series-status')).toHaveText('BEST OF 3 · MATCH 1 · NO WINS YET', LINK);
      }

      winMatch('P2');
      for (const page of [host, guest]) {
        await expect(page.locator('#online-result-kicker')).toHaveText('MATCH 1 · BEST OF 3', LINK);
        await expect(page.locator('#online-result-series')).toHaveText('SERIES · FIRST TO 2 WINS · P2 1');
        await expect(page.locator('#online-rematch')).toHaveText('SEURAAVA OTTELU');
      }
      for (const page of [host, guest]) {
        await expect(page.locator('#series-status')).toHaveText('MATCH POINT: P2 · BEST OF 3 · AFTER MATCH 1 · P2 1');
      }
      const countdowns = await Promise.all([host, guest].map(page => watchText(page, '#match-status')));
      await guest.click('#online-rematch');
      for (const page of [host, guest]) {
        await expect(page.locator('#series-status'))
          .toHaveText('MATCH POINT: P2 · BEST OF 3 · MATCH 2 · P2 1', LINK);
        await expect(page.locator('#online-result')).toBeHidden();
      }
      for (const countdown of countdowns) await expect.poll(countdown, LINK).toContain('MATCH POINT: P2');
      await host.screenshot({ path: info.outputPath('online-series-hud.png') });

      winMatch('P2');
      for (const page of [host, guest]) {
        await expect(page.locator('#online-result-kicker')).toHaveText('SERIES CHAMPION', LINK);
        await expect(page.locator('#online-result-series')).toHaveText('P2 WINS THE SERIES · P2 2');
        // The champion's victory pose takes the place of the portrait on the deciding match (as locally).
        await expect(page.locator('#victory-pose')).toBeVisible();
        await expect(page.locator('#online-result-champion')).toBeHidden();
        await expect(page.locator('#online-rematch')).toHaveText('UUSI SARJA');
        await expect(page.locator('#series-status')).not.toContainText('MATCH POINT');
      }
      await host.setViewportSize({ width: 1280, height: 720 });
      await host.screenshot({ path: info.outputPath('online-series-champion.png') });

      await host.click('#online-rematch');
      for (const page of [host, guest]) {
        await expect(page.locator('#series-status')).toHaveText('BEST OF 3 · MATCH 1 · NO WINS YET', LINK);
      }
      winMatch('P1');
      await expect(host.locator('#online-result-series')).toContainText('P1 1', LINK);
      await host.click('#online-to-lobby');
      for (const page of [host, guest]) {
        await expect(page.locator('#online-lobby-summary')).toContainText('BEST OF 3', LINK);
        await expect(page.locator('#series-status')).toBeHidden();
      }
      await host.click('#online-ready');
      await guest.click('#online-ready');
      await host.click('#online-host-start');
      await expect(guest.locator('#series-status')).toHaveText('BEST OF 3 · MATCH 1 · NO WINS YET', LINK);
      expect(errors).toEqual([]);
    } finally {
      await Promise.all(contexts.map(context => context.close()));
    }
  });
});
