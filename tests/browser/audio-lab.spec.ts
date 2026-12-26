import { expect, test } from '@playwright/test';

test('the audio candidate page plays effects and loops one song at a time', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.goto('/audio-lab.html');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('[data-clip]')).toHaveCount(16);
  await expect(page.locator('[data-music]')).toHaveCount(11);

  await page.locator('[data-clip="punch-b1"]').click();
  await expect(page.locator('#status')).toContainText('punch-b1');

  await page.locator('[data-music="music-asemalaituri"]').click();
  await expect(page.locator('body')).toHaveAttribute('data-music', 'music-asemalaituri');
  await page.locator('[data-music="music-cc0"]').click();
  await expect(page.locator('body')).toHaveAttribute('data-music', 'music-cc0');
  await expect(page.locator('[data-music][aria-pressed="true"]')).toHaveCount(1);
  await page.locator('#stop-all').click();
  await expect(page.locator('body')).toHaveAttribute('data-music', '');

  // Every candidate renders or decodes to something audible.
  const silent = await page.evaluate(async () => {
    const lab = (window as unknown as { __audioLab: { ids: string[]; wav(id: string): Promise<{ peak: number }> } }).__audioLab;
    const quiet: string[] = [];
    for (const id of lab.ids) if ((await lab.wav(id)).peak < 0.1) quiet.push(id);
    return quiet;
  });
  expect(silent).toEqual([]);
  expect(errors).toEqual([]);
});
