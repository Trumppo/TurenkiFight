import { expect, type Page } from '@playwright/test';

/** Choose exactly the seats this scenario is exercising and confirm each human through the lobby UI. */
export async function readyRoster(page: Page, count: number, ...humans: string[]): Promise<void> {
  const capacity = page.locator('#player-count');
  if (await capacity.inputValue() !== String(count)) await capacity.selectOption(String(count));
  for (const id of humans) {
    const ready = page.locator(`[data-player="${id}"] .hud-ready`);
    await expect(ready).toBeEnabled();
    if (await ready.getAttribute('aria-pressed') !== 'true') await ready.click();
    await expect(ready).toHaveAttribute('aria-pressed', 'true');
  }
  await expect(page.locator('#start-match')).toBeEnabled();
  // The Phaser canvas is not tabbable; release the form button before a host hotkey.
  await page.locator(':focus').evaluateAll(elements => elements.forEach(el => (el as HTMLElement).blur()));
}
