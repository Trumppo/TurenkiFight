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
  }
  await expect(page.locator('#game canvas')).toBeVisible();
  // The menu button becomes hidden when LOCAL FIGHT is selected. Focus the game
  // surface so subsequent synthetic keyboard input reaches the Phaser window.
  await page.locator('#game canvas').focus();
}
