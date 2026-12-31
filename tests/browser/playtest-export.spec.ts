import { readFile } from 'node:fs/promises';
import { expect, test, type Download, type Page } from '@playwright/test';
import { enterLocalGame } from './titleFlow';
import { readyRoster } from './readyRoster';

/** PLAYTEST-LOCAL-EXPORT: the opt-in JSON file of the local result card. */

const CARD = '#victory-reveal';
const NAME = 'Salainen';

const scene = <T>(page: Page, read: string): Promise<T> => page.evaluate(
  body => new Function('scene', body)((window as any).__turenkiGame.scene.getScene('StationScene')), read);

/** Starts a match and ends it at once; the reveal is still running when this returns. */
async function finishMatch(page: Page): Promise<void> {
  await scene(page, 'scene.state.countdownTicks = 1;');
  await expect.poll(() => scene(page, 'return scene.state.phase;'), { timeout: 30_000 }).toBe('fighting');
  await scene(page, 'scene.state.remainingTicks = 1;');
  await expect(page.locator(CARD)).toBeVisible({ timeout: 20_000 });
}

async function openResult(page: Page, path: string, bots = 7): Promise<void> {
  await page.setViewportSize({ width: 640, height: 360 });
  await enterLocalGame(page, path);
  await page.locator('[data-player="P1"] .hud-alias').fill(NAME);
  await page.selectOption('#player-count', String(bots + 1));
  await page.selectOption('#bot-count', String(bots));
  await page.selectOption('#match-series', '3');
  await readyRoster(page, bots + 1, 'P1');
  await page.click('#start-match');
  await finishMatch(page);
}

/** Lets the frames and any would-be download happen. */
const frames = (page: Page) => page.evaluate(() => new Promise<void>(resolve => {
  let left = 10;
  const next = (): void => { if (--left) requestAnimationFrame(next); else resolve(); };
  requestAnimationFrame(next);
}));

const content = async (download: Download) => JSON.parse(await readFile(await download.path(), 'utf8'));
const revealed = (page: Page) => expect(page.locator(CARD)).not.toHaveClass(/is-revealing/);
/** Everything of the match that a save must leave alone. */
const match = (page: Page) =>
  scene<string>(page, 'return JSON.stringify([scene.state, scene.series, scene.matchStats, scene.seriesStats]);');

test('without ?playtest=1 the result card has no export and saves nothing', async ({ page }) => {
  test.setTimeout(90_000);
  const downloads: Download[] = [];
  page.on('download', download => downloads.push(download));
  await openResult(page, '/?playtest=0', 1);
  await page.keyboard.press('e');
  await revealed(page);
  await page.keyboard.press('3');
  await page.keyboard.press('e');
  await frames(page);
  await expect(page.locator('.playtest-export')).toHaveCount(0);
  expect(downloads).toEqual([]);
});

test('opt-in export: skipping saves nothing, a deliberate key writes only the listed fields', async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  const downloads: Download[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('download', download => downloads.push(download));
  await openResult(page, '/?playtest=1');

  // The controls come after the reveal, and the press that skips it does only that.
  await expect(page.locator(CARD)).toHaveClass(/is-revealing/);
  await expect(page.locator('.playtest-export')).toBeHidden();
  await page.keyboard.press('e');
  await revealed(page);
  await expect(page.locator('.playtest-export')).toBeVisible();
  await frames(page);
  expect(downloads).toEqual([]);

  // Eight fighters, a series and the controls fit the card at 640x360.
  const size = await page.locator(CARD).evaluate(card => ({
    overflow: card.scrollHeight - card.clientHeight,
    card: card.getBoundingClientRect(),
    row: card.querySelector('.playtest-export')!.getBoundingClientRect(),
  }));
  expect(size.overflow).toBeLessThanOrEqual(1);
  expect(size.row.top).toBeGreaterThanOrEqual(size.card.top);
  expect(size.row.bottom).toBeLessThanOrEqual(size.card.bottom);
  expect(size.card.bottom).toBeLessThanOrEqual(360);
  await page.screenshot({ path: info.outputPath('playtest-export-640x360.png') });

  const before = await match(page);
  const requests: string[] = [];
  page.on('request', request => { if (!/^(blob|data):/.test(request.url())) requests.push(request.url()); });

  await page.keyboard.press('4');
  await expect(page.locator('.playtest-rating')).toHaveValue('4');
  const [first] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('e')]);
  expect(first.suggestedFilename()).toBe('turenkifight-playtest.json');
  const data = await content(first);
  expect(Object.keys(data)).toEqual(['format', 'schemaVersion', 'rating', 'match', 'settings', 'series', 'fighters']);
  expect(data.rating).toBe(4);
  expect(data.match).toMatchObject({ mode: 'score-brawl', arena: 'station', endReason: 'time' });
  expect(data.match.fightSeconds).toEqual(expect.any(Number));
  expect(data.series).toEqual({ length: 3, match: 1 });
  expect(data.fighters).toHaveLength(8);
  expect(data.fighters.map((fighter: { control: string }) => fighter.control)).toEqual(['human', ...Array(7).fill('bot')]);
  expect(JSON.stringify(data)).not.toContain(NAME);

  // Tab reaches the button; Enter saves once and does not start the next match, even when held.
  await page.locator('.playtest-rating').focus();
  await page.keyboard.press('Tab');
  await expect(page.locator('.playtest-save')).toBeFocused();
  await page.keyboard.down('Enter');
  await page.keyboard.down('Enter');
  await frames(page);
  expect(downloads).toHaveLength(1);
  await Promise.all([page.waitForEvent('download'), page.keyboard.up('Enter')]);
  await frames(page);
  expect(downloads).toHaveLength(2);
  await expect(page.locator(CARD)).toBeVisible();

  // Space on the button and a click save too.
  await page.locator('.playtest-save').focus();
  await Promise.all([page.waitForEvent('download'), page.keyboard.press('Space')]);
  await Promise.all([page.waitForEvent('download'), page.locator('.playtest-save').click()]);

  // Behind the statistics the hot key does nothing.
  await page.keyboard.press('t');
  await expect(page.locator('.playtest-export')).toBeHidden();
  await page.keyboard.press('e');
  await frames(page);
  await page.keyboard.press('t');
  await page.keyboard.press('t');
  await expect(page.locator('.playtest-export')).toBeVisible();
  expect(downloads).toHaveLength(4);

  expect(await match(page)).toBe(before);
  expect(requests).toEqual([]);

  // With nothing focused Enter still starts the next match, and its card starts unrated.
  await page.keyboard.down('Enter');
  await expect(page.locator(CARD)).toBeHidden({ timeout: 20_000 });
  await page.keyboard.up('Enter');
  await finishMatch(page);
  await page.keyboard.press('Shift');
  await revealed(page);
  await expect(page.locator('.playtest-rating')).toHaveValue('');
  expect(downloads).toHaveLength(4);
  expect(errors).toEqual([]);
});

test('opt-in export with a gamepad: LB and RB rate, View saves', async ({ page }) => {
  test.setTimeout(90_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    const pressed = new Set<number>();
    (window as any).__pad = pressed;
    Object.defineProperty(navigator, 'getGamepads', {
      value: () => [{
        index: 0, id: 'Secret Pad 045e', connected: true, mapping: 'standard', axes: [0, 0],
        buttons: Array.from({ length: 16 }, (_, button) => ({ pressed: pressed.has(button) })),
      }],
    });
  });
  const downloads: Download[] = [];
  page.on('download', download => downloads.push(download));
  await openResult(page, '/?playtest=1', 1);
  await expect(page.locator('.playtest-export')).toBeVisible();

  const hold = async (button: number, down: boolean): Promise<void> => {
    await page.evaluate(([index, on]) => {
      const pressed = (window as any).__pad as Set<number>;
      if (on) pressed.add(index as number); else pressed.delete(index as number);
    }, [button, down]);
    await frames(page);
  };
  for (let i = 0; i < 2; i++) { await hold(5, true); await hold(5, false); }
  await expect(page.locator('.playtest-rating')).toHaveValue('2');
  // Punching on the result card saves nothing.
  await hold(2, true);
  await hold(2, false);
  expect(downloads).toEqual([]);
  const [download] = await Promise.all([page.waitForEvent('download'), hold(8, true)]);
  await frames(page);
  expect(downloads).toHaveLength(1);
  const data = await content(download);
  expect(data.rating).toBe(2);
  expect(JSON.stringify(data)).not.toContain('Secret Pad');
});
