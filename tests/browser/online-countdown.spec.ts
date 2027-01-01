import { expect, test, type Page } from '@playwright/test';
import { startMatchServer, type MatchServerHandle } from '../../server/ws/matchServer';
import type { GameState } from '../../src/game/simulation/types';
import { holdCountdownAt, type CountdownHold } from './serverClock';

/** Online shows the same START 3/2/1 as local play, on every match. */

/** Keeps every text the HUD status line has shown. */
async function logStatus(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const log: string[] = [];
    (window as unknown as { statusLog: string[] }).statusLog = log;
    window.addEventListener('DOMContentLoaded', () => {
      const status = document.getElementById('match-status')!;
      new MutationObserver(() => {
        const text = status.textContent ?? '';
        if (text !== log.at(-1)) log.push(text);
      }).observe(status, { childList: true, characterData: true, subtree: true });
    });
  });
}

const countdownSeen = (page: Page): Promise<string[]> => page.evaluate(() =>
  (window as unknown as { statusLog: string[] }).statusLog.filter(text => text.startsWith('START')));

/**
 * One 3, 2, 1 count. The server clock is held on each number, and moves on only
 * once both pages show it as their latest START text. A page that renders slowly
 * therefore still shows every number, where a free-running clock could skip one.
 */
async function countDown(hold: CountdownHold, pages: Page[]): Promise<void> {
  for (const seconds of [3, 2, 1]) {
    for (const page of pages) {
      await expect.poll(async () => ((await countdownSeen(page)).at(-1) ?? '').startsWith(`START ${seconds}`),
        { message: `START ${seconds} shown`, timeout: 15_000 }).toBe(true);
    }
    hold.next(seconds > 1 ? seconds - 1 : null);
  }
}

const bridge = (page: Page) => page.evaluate(() => {
  const api = (window as unknown as { __turenkiOnline?: { latestSnapshot(): { phase: string } | null } })
    .__turenkiOnline;
  return api?.latestSnapshot()?.phase ?? 'missing';
});

test('counts down 3, 2, 1 before the first match and before a rematch', async ({ browser }) => {
  test.setTimeout(90_000);
  let server: MatchServerHandle | null = null;
  const contexts = [
    await browser.newContext(),
    // A short desktop window shows the count alone, as local play does.
    await browser.newContext({ viewport: { width: 960, height: 540 } }),
  ];
  try {
    server = await startMatchServer({
      host: '127.0.0.1', port: 0, playerIds: ['P1', 'P2'], mode: 'deathmatch', allowRematch: true,
      snapshotHz: 20, startDelayMs: 50, firstTickDelayMs: 50,
    });
    // Held on the first number from the start: the count runs only as the pages show it.
    const hold = holdCountdownAt(server, 3);
    const [p1, p2] = await Promise.all(contexts.map(context => context.newPage())) as [Page, Page];
    const errors: string[] = [];
    for (const [index, page] of [p1, p2].entries()) {
      page.on('pageerror', error => errors.push(error.message));
      await logStatus(page);
      await page.goto(`/online.html?server=${encodeURIComponent(server.url!)}&player=P${index + 1}`);
    }
    const full = ['START 3 · DEATHMATCH', 'START 2 · DEATHMATCH', 'START 1 · DEATHMATCH'];
    const short = ['START 3', 'START 2', 'START 1'];

    await expect(p1.locator('#match-status')).toHaveText(/^START [123]/, { timeout: 15_000 });
    // On screen without scrolling, at the default desktop size.
    await expect(p1.locator('#match-status')).toBeInViewport();
    await countDown(hold, [p1, p2]);
    for (const page of [p1, p2]) await expect.poll(() => bridge(page), { timeout: 15_000 }).toBe('fighting');
    expect(await countdownSeen(p1)).toEqual(full);
    expect(await countdownSeen(p2)).toEqual(short);
    // The connection status returns when the fight begins.
    for (const page of [p1, p2]) await expect(page.locator('#match-status')).not.toHaveText(/START/);

    (server.room as unknown as { state: GameState }).state.remainingTicks = 1;
    await expect(p1.locator('#online-rematch')).toBeVisible({ timeout: 15_000 });
    // Held again before the click, so the rematch's first number is held too.
    const rematchHold = holdCountdownAt(server, 3);
    await p1.click('#online-rematch');
    await countDown(rematchHold, [p1, p2]);
    for (const page of [p1, p2]) await expect.poll(() => bridge(page), { timeout: 15_000 }).toBe('fighting');
    expect(await countdownSeen(p1)).toEqual([...full, ...full]);
    expect(await countdownSeen(p2)).toEqual([...short, ...short]);
    expect(errors).toEqual([]);
  } finally {
    await Promise.all(contexts.map(context => context.close().catch(() => undefined)));
    await server?.close().catch(() => undefined);
  }
});
