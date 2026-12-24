import { expect, type Page } from '@playwright/test';

/** Select Local on the entry menu, or wait for the canvas on an eager-game page. */
export async function enterLocalGame(page: Page, path = '/'): Promise<void> {
  await page.goto(path);
  const onboarding = page.locator('#onboarding');
  if (await onboarding.count()) {
    await expect(onboarding).toHaveAttribute('data-screen', 'menu');
    await expect(page.locator('#game canvas')).toHaveCount(0);
    await expect(page.locator('#lobby-actions')).toBeHidden();
    await page.locator('[data-route="local"]').click();
    // The canvas appears before the scene wires the lobby controls. An option
    // selected in that gap is silently overwritten, so wait for the scene's HUD.
    await expect(page.locator('#player-hud .is-lobby-slot').first()).toBeVisible({ timeout: 20_000 });
  }
  await expect(page.locator('#game canvas')).toBeVisible();
  // The menu button becomes hidden when LOCAL FIGHT is selected. Focus the game
  // surface so subsequent synthetic keyboard input reaches the Phaser window.
  await page.locator('#game canvas').focus();
}

/**
 * Stops the local scene's own updates so that a test can present states one by one.
 * The braces matter: Phaser returns the scene plugin from `pause()`, and returning
 * that from `evaluate` makes Playwright copy the whole game, every texture buffer
 * included, to the test process (about 90 MB, over a minute on a loaded machine).
 */
export async function pauseLocalScene(page: Page): Promise<void> {
  await page.evaluate(() => { (window as any).__turenkiGame.scene.getScene('StationScene').scene.pause(); });
}

/** Lets a scene paused by `pauseLocalScene` update again. */
export async function resumeLocalScene(page: Page): Promise<void> {
  await page.evaluate(() => { (window as any).__turenkiGame.scene.getScene('StationScene').scene.resume(); });
}
