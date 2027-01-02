import { expect, test, type Page } from '@playwright/test';

import { enterLocalGame } from './titleFlow';

function errorsOf(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error' || /TurenkiFight audio/.test(message.text())) errors.push(message.text()); });
  return errors;
}

const audio = (page: Page) => page.evaluate(() => {
  const director = (window as any).__turenkiGame?.scene.getScene('StationScene')?.audio?.director;
  return {
    state: director?.contextState as string | undefined,
    ambience: director?.ambience as string | null | undefined,
    // Started, not only wanted: the loop is rendered in the worker first.
    playing: director?.['ambiencePlaying']?.id as string | undefined,
    shouts: director?.shouts as boolean | undefined,
  };
});

test('the arena is heard in a local game and the shouts have a switch of their own', async ({ page }) => {
  const errors = errorsOf(page);
  await enterLocalGame(page, '/?arena=koulu');
  await page.keyboard.press('Shift');
  await expect.poll(async () => (await audio(page)).playing, { timeout: 20_000 }).toBe('koulu');

  const toggle = page.locator('#audio-shouts');
  await expect(toggle).toHaveText('VOX');
  await toggle.click();
  await expect(toggle).toHaveText('NO VOX');
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  expect((await audio(page)).shouts).toBe(false);
  expect(await page.evaluate(() => localStorage.getItem('turenkifight.shouts.v1'))).toBe('off');
  await expect(page.locator('#audio-mute')).toHaveText('MUTE');
  expect(errors).toEqual([]);
});

test('the controls with the new switch still fit a short and a narrow screen', async ({ page }) => {
  for (const viewport of [{ width: 640, height: 360 }, { width: 390, height: 844 }, { width: 1280, height: 720 }]) {
    await page.setViewportSize(viewport);
    await enterLocalGame(page, '/');
    await expect(page.locator('#audio-shouts')).toBeVisible();
    const box = await page.locator('.audio-controls').boundingBox();
    expect(box!.x, `${viewport.width}`).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, `${viewport.width}`).toBeLessThanOrEqual(viewport.width);
  }
});

test('the sound board offers every shout, announcer call and arena', async ({ page }) => {
  const errors = errorsOf(page);
  await page.goto('/sounds.html');
  await expect(page.locator('[data-shout]')).toHaveCount(32);
  await expect(page.locator('[data-call]')).toHaveText(['Match begins', 'Last 10 seconds', 'Winner']);
  await expect(page.locator('[data-ambience]')).toHaveText(['Asema', 'Työväentalo', 'K-kauppa', 'Mesku', 'Sokeritehdas', 'Koulun piha', 'Stop']);
  for (const selector of ['[data-call="call-start"]', '[data-shout="P3-ko"]', '[data-ambience="mesku"]', '[data-ambience="off"]']) {
    await page.locator(selector).click();
  }
  expect(errors).toEqual([]);
});
