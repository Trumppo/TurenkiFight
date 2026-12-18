import { expect, test, type Page } from '@playwright/test';
import { enterLocalGame } from './titleFlow';

async function expectMenu(page: Page, screen: 'menu' | 'online'): Promise<void> {
  const onboarding = page.locator('#onboarding');
  await expect(onboarding).toHaveAttribute('data-screen', screen);
  const routes = screen === 'menu' ? ['local', 'online'] : ['create', 'join', 'back'];
  await expect(onboarding.locator('[data-route]:visible')).toHaveCount(routes.length);
  for (const route of routes) {
    const control = route === 'create' || route === 'join' ? 'a' : 'button';
    await expect(onboarding.locator(`${control}[data-route="${route}"]`)).toBeVisible();
  }
  await expect(page.locator('#game canvas')).toHaveCount(0);
  await expect(page.locator('#lobby-actions')).toBeHidden();
}

test('fresh load offers Local and Online without an activation step', async ({ page }) => {
  await page.goto('/');
  await expectMenu(page, 'menu');
  await page.keyboard.press('Shift');
  await expectMenu(page, 'menu');
});

test('keyboard can open the online choices and return without starting a game', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('[data-route="local"]')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.locator('[data-route="online"]')).toBeFocused();
  await page.keyboard.down('Enter');
  await expectMenu(page, 'online');
  await expect(page.locator('[data-route="create"]')).toBeFocused();
  await page.keyboard.down('Enter'); // A repeat must not activate the newly focused Create link.
  await page.keyboard.up('Enter');
  await expectMenu(page, 'online');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(page.locator('[data-route="back"]')).toBeFocused();
  await page.keyboard.press('Space');
  await expectMenu(page, 'menu');
  await expect(page.locator('[data-route="online"]')).toBeFocused();
});

test('gamepad can choose Online and holding confirm does not select a room route', async ({ page }) => {
  await page.addInitScript(() => {
    const buttons = Array.from({ length: 16 }, () => ({ pressed: false, touched: false, value: 0 }));
    const pad = { index: 0, id: 'QA virtual pad', connected: true, mapping: 'standard', axes: [], buttons, timestamp: 0 };
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [pad] });
    (window as typeof window & { __qaMenuButtons?: typeof buttons }).__qaMenuButtons = buttons;
  });
  const button = (index: number, pressed: boolean) => page.evaluate(async ({ index, pressed }) => {
    const buttons = (window as typeof window & { __qaMenuButtons: { pressed: boolean; value: number }[] }).__qaMenuButtons;
    buttons[index].pressed = pressed;
    buttons[index].value = Number(pressed);
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  }, { index, pressed });
  await page.goto('/');
  await expectMenu(page, 'menu');
  await button(13, true); // D-pad down: Local → Online
  await button(13, false);
  await button(0, true); // Confirm remains down across the screen change.
  await expectMenu(page, 'online');
  await button(0, false);
  await expectMenu(page, 'online');
});

test('Local opens the playable lobby directly', async ({ page }) => {
  await page.goto('/');
  await expectMenu(page, 'menu');
  await page.locator('[data-route="local"]').click();
  await expect(page.locator('#game canvas')).toBeVisible();
  await expect(page.locator('#lobby-actions')).toBeVisible();
});

for (const route of ['create', 'join'] as const) {
  test(`Online → ${route} opens the corresponding room form`, async ({ page }) => {
    await page.goto('/');
    await page.locator('[data-route="online"]').click();
    await expectMenu(page, 'online');
    await page.locator(`[data-route="${route}"]`).click();

    await expect(page).toHaveURL(new RegExp(`/online\\.html\\?action=${route}$`));
    await expect(page.locator('#room-action')).toHaveValue(route);
    await expect(page.getByRole('button', { name: route === 'join' ? 'Join room' : 'Create room', exact: true })).toBeVisible();
    for (const id of ['room-mode', 'room-arena', 'room-player-count', 'room-duration']) {
      await expect(page.locator(`#${id}`)).toBeEnabled({ enabled: route === 'create' });
    }
  });
}

test('an invalid auto-join link returns a usable join form', async ({ page }) => {
  await page.goto('/online.html?action=create&server=ws://127.0.0.1:8787&player=P9');
  await expect(page.locator('#online-error')).toContainText('Choose a slot');
  await expect(page.locator('#room-action')).toHaveValue('join');
  await expect(page.getByRole('button', { name: 'Join room', exact: true })).toBeVisible();
  await expect(page.locator('#room-mode')).toBeDisabled();

  await page.locator('#room-action').selectOption('create');
  await expect(page.getByRole('button', { name: 'Create room', exact: true })).toBeVisible();
  await expect(page.locator('#room-mode')).toBeEnabled();
});

test('shared helper retains the eager-canvas path when onboarding is absent', async ({ page }) => {
  await page.route('**/', route => route.fulfill({
    status: 200,
    contentType: 'text/html',
    body: '<!doctype html><html><body><main><div id="game"><canvas></canvas></div></main></body></html>',
  }));
  await enterLocalGame(page, '/');
  await expect(page.locator('#game canvas')).toBeVisible();
});
