import { test, expect, type Page } from '@playwright/test';
import { enterLocalGame } from './titleFlow';

const scene = (page: Page) => page.evaluate(() => {
  const game = (window as any).__turenkiGame;
  const view = game.scene.getScene('StationScene');
  return { seed: view.botSeed as number, phase: view.state.phase as string };
});

/** Starts an all-bot match, returns its seed and goes back to the lobby. */
async function playOnce(page: Page): Promise<number> {
  await page.locator('#all-bots-match').click();
  // Countdown or already fighting: a loaded machine may look late.
  await expect.poll(async () => (await scene(page)).phase).not.toBe('lobby');
  const { seed } = await scene(page);
  await page.locator('#reset-match').click();
  await expect.poll(async () => (await scene(page)).phase).toBe('lobby');
  return seed;
}

test('every local match draws its own bot seed, so a slot does not keep one personality', async ({ page }) => {
  await enterLocalGame(page, '/', null);
  const seeds = [await playOnce(page), await playOnce(page), await playOnce(page)];
  expect(new Set(seeds).size).toBe(3);
});

test('?botSeed= pins the bot seed of every local match', async ({ page }) => {
  await enterLocalGame(page, '/?botSeed=7');
  expect([await playOnce(page), await playOnce(page)]).toEqual([7, 7]);
});
