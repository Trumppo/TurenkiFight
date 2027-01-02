import { expect, test } from '@playwright/test';

/**
 * The game chunk: Phaser (prebundled by the dev server) and the station scene.
 * The title page does not need either; LOCAL FIGHT does. Routes are set before
 * the page loads, so the background prefetch is held or failed too.
 */
const GAME_CHUNK = /\/(?:phaser\.js|StationScene\.ts)(?:\?|$)/;

test('while the game chunk is still loading, LOCAL shows Ladataan and START MATCH stays disabled', async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route(GAME_CHUNK, async route => {
    await held;
    await route.continue();
  });
  await page.goto('/');
  await expect(page.locator('[data-route="local"]')).toBeVisible();

  await page.locator('[data-route="local"]').click();
  await expect(page.locator('#game-load')).toBeVisible();
  await expect(page.locator('#game-load-message')).toHaveText('Ladataan…');
  await expect(page.locator('#game-load-retry')).toBeHidden();
  await expect(page.locator('#start-match')).toBeDisabled();
  await expect(page.locator('#game canvas')).toHaveCount(0);

  release();
  await expect(page.locator('#game canvas')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#game-load')).toBeHidden();
});

test('a failed game load shows an error with a retry, and the retry enters the lobby', async ({ page }) => {
  let failing = true;
  await page.route(GAME_CHUNK, route => (failing ? route.abort() : route.continue()));
  await page.goto('/');
  await expect(page.locator('[data-route="local"]')).toBeVisible();

  await page.locator('[data-route="local"]').click();
  await expect(page.locator('#game-load-message')).toHaveText('Pelin lataaminen epäonnistui.', { timeout: 20_000 });
  await expect(page.locator('#game-load-retry')).toBeVisible();
  await expect(page.locator('#start-match')).toBeDisabled();
  await expect(page.locator('#game canvas')).toHaveCount(0);

  // The retry reloads the page; the chunk must come back this time.
  failing = false;
  await page.locator('#game-load-retry').click();
  await expect(page.locator('#game canvas')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#lobby-actions')).toBeVisible();
  await expect(page.locator('#game-load')).toBeHidden();
});
