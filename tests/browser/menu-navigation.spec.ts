import { expect, test, type Page } from '@playwright/test';
import { enterLocalGame } from './titleFlow';

/** UI-POLISH: the grouped lobby is used with the keyboard or a gamepad alone. */

const scene = <T>(page: Page, read: string) => page.evaluate(read) as Promise<T>;
const phase = (page: Page) => scene<string>(page, `window.__turenkiGame.scene.getScene('StationScene').state.phase`);

/** A pad whose buttons the test holds down; each press is seen by two frames. */
async function installPad(page: Page): Promise<(button: number) => Promise<void>> {
  await page.addInitScript(() => {
    const held = new Set<number>();
    (window as any).__held = held;
    navigator.getGamepads = () => [{
      index: 0, id: 'test pad', connected: true, mapping: 'standard', axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 16 }, (_, button) => ({ pressed: held.has(button), value: held.has(button) ? 1 : 0 })),
    } as unknown as Gamepad];
  });
  const frames = () => page.evaluate(() => new Promise<void>(done => {
    requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => done())));
  }));
  return async button => {
    await frames();
    await page.evaluate(index => (window as any).__held.add(index), button);
    await frames();
    await page.evaluate(index => (window as any).__held.delete(index), button);
    await frames();
  };
}

test('the arrow keys and Enter set up and start a match', async ({ page }) => {
  await enterLocalGame(page, '/');
  await page.keyboard.press('ArrowDown');
  // Nothing can start yet, so the all-bot button is the first control in use.
  await expect(page.locator('#all-bots-match')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#practice-match')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#game-mode')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#game-mode')).toHaveValue('last-man-standing');
  await expect(page.locator('#game-mode')).toBeFocused();
  // The station is outdoors, so the WEATHER row sits between ARENA and LENGTH.
  for (const id of ['#arena-select', '#weather-select', '#match-length', '#match-series']) {
    await page.keyboard.press('ArrowDown');
    await expect(page.locator(id)).toBeFocused();
  }
  await page.keyboard.press('Enter');
  await expect(page.locator('#match-series')).toHaveValue('3');
  expect(await phase(page)).toBe('lobby');
  // Esc leaves the menu without clearing the lobby.
  await page.keyboard.press('Escape');
  await expect(page.locator('#match-series')).not.toBeFocused();
  await page.locator('#all-bots-match').focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => phase(page)).not.toBe('lobby');
  // In the match the HUD shows the mode.
  await expect(page.locator('.hud-toolbar #game-mode')).toBeDisabled();
});

test('a clicked lobby button gives Enter back to the match start', async ({ page }) => {
  await enterLocalGame(page, '/');
  await page.locator('#player-count').selectOption('2');
  await page.locator('[data-player="P2"] .hud-slot-action').click();
  await expect(page.locator('[data-player="P2"] .hud-slot-action')).not.toBeFocused();
  await page.locator('[data-player="P1"] .hud-ready').click();
  await page.keyboard.down('Enter');
  await expect.poll(() => phase(page)).not.toBe('lobby');
  await page.keyboard.up('Enter');
});

test('a gamepad changes the settings, the arena and the fighter', async ({ page }) => {
  const press = await installPad(page);
  await enterLocalGame(page, '/');
  await press(13);
  await expect(page.locator('#all-bots-match')).toBeFocused();
  await press(13);
  await expect(page.locator('#practice-match')).toBeFocused();
  await press(13);
  await press(15);
  await expect(page.locator('#game-mode')).toHaveValue('last-man-standing');
  await press(5);
  await expect(page.locator('[data-player="P1"] .hud-character-select')).toHaveValue('P2');
  await press(4);
  await expect(page.locator('[data-player="P1"] .hud-character-select')).toHaveValue('P1');
  // The arena reloads the page; the lobby comes back where the player was.
  await press(13);
  await expect(page.locator('#arena-select')).toBeFocused();
  // Held until the page has gone: the reload ends the frames a press waits for.
  await page.evaluate(() => { (window as any).__held.add(15); });
  await expect(page).toHaveURL(/arena=kkauppa/);
  await expect(page.locator('#arena-select')).toBeFocused({ timeout: 20_000 });
  await expect(page.locator('#onboarding')).toBeHidden();
  await press(1);
  await expect(page.locator('#arena-select')).not.toBeFocused();
});

test('a gamepad fills in the online room form', async ({ page }) => {
  const press = await installPad(page);
  await page.goto('/online.html?action=create');
  await expect(page.locator('#online-setup')).toBeVisible();
  // The pads are read once the scene draws.
  await page.waitForFunction(() => !!(window as any).__turenkiOnlineScene);
  await press(13);
  await expect(page.locator('#room-action')).toBeFocused();
  // Join: the creator's groups are put away.
  await press(15);
  await expect(page.locator('#room-mode')).toBeHidden();
  await press(14);
  await expect(page.locator('#room-mode')).toBeVisible();
});
