import { expect, test, type Page } from '@playwright/test';

/**
 * The game chunk: Phaser (prebundled by the dev server) and the station scene.
 * The title page does not need either; LOCAL FIGHT does. Routes are set before
 * the page loads, so the background prefetch is held or failed too.
 */
const GAME_CHUNK = /\/(?:phaser\.js|StationScene\.ts)(?:\?|$)/;
/** Every lobby button that starts a match (main.ts MATCH_BUTTON_IDS). */
const MATCH_BUTTONS = ['#start-match', '#all-bots-match', '#practice-match', '#campaign-match', '#tournament-match'];

/** A virtual gamepad that reports the button states the page polls. */
async function installVirtualPad(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const buttons = Array.from({ length: 16 }, () => ({ pressed: false, touched: false, value: 0 }));
    const pad = { index: 0, id: 'QA virtual pad', connected: true, mapping: 'standard', axes: [], buttons, timestamp: 0 };
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [pad] });
    (window as typeof window & { __qaPadButtons?: typeof buttons }).__qaPadButtons = buttons;
  });
}

/** Presses or releases one pad button and waits two frames for the page to poll it. */
function padButton(page: Page, index: number, pressed: boolean): Promise<void> {
  return page.evaluate(async ({ index, pressed }) => {
    const buttons = (window as typeof window & { __qaPadButtons: { pressed: boolean; value: number }[] }).__qaPadButtons;
    buttons[index].pressed = pressed;
    buttons[index].value = Number(pressed);
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  }, { index, pressed });
}

test('while the game chunk is still loading, LOCAL shows Ladataan and the match buttons stay disabled', async ({ page }) => {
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
  for (const button of MATCH_BUTTONS) await expect(page.locator(button)).toBeDisabled();
  await expect(page.locator('#game canvas')).toHaveCount(0);

  release();
  await expect(page.locator('#game canvas')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#game-load')).toBeHidden();
  // The scene does not own these three: they are enabled again once the game is there.
  for (const button of ['#practice-match', '#campaign-match', '#tournament-match']) {
    await expect(page.locator(button)).toBeEnabled();
  }
});

test('a failed game load shows an error with a retry, and the retry enters the lobby', async ({ page }) => {
  let failing = true;
  await page.route(GAME_CHUNK, route => (failing ? route.abort() : route.continue()));
  await page.goto('/');
  await expect(page.locator('[data-route="local"]')).toBeVisible();

  await page.locator('[data-route="local"]').click();
  await expect(page.locator('#game-load-message')).toHaveText('Pelin lataaminen epäonnistui.', { timeout: 20_000 });
  await expect(page.locator('#game-load-retry')).toBeVisible();
  await expect(page.locator('#game-load-retry')).toBeFocused();
  for (const button of MATCH_BUTTONS) await expect(page.locator(button)).toBeDisabled();
  await expect(page.locator('#game canvas')).toHaveCount(0);

  // The retry reloads the page; the chunk must come back this time.
  failing = false;
  await page.locator('#game-load-retry').click();
  await expect(page.locator('#game canvas')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#lobby-actions')).toBeVisible();
  await expect(page.locator('#game-load')).toBeHidden();
});

test('a gamepad A on the load-error view retries the load', async ({ page }) => {
  let failing = true;
  await page.route(GAME_CHUNK, route => (failing ? route.abort() : route.continue()));
  await installVirtualPad(page);
  await page.goto('/');

  // A on the title screen chooses LOCAL, the focused first item.
  await padButton(page, 0, true);
  await padButton(page, 0, false);
  await expect(page.locator('#game-load-message')).toHaveText('Pelin lataaminen epäonnistui.', { timeout: 20_000 });
  await expect(page.locator('#game-load-retry')).toBeFocused();

  failing = false;
  // A retry reloads the page, so this press's evaluate may see the navigation.
  await padButton(page, 0, true).catch(() => undefined);
  await expect(page.locator('#game canvas')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#game-load')).toBeHidden();
});
