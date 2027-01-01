import { createServer } from 'node:net';
import { expect, test, type Page } from '@playwright/test';

/**
 * ONLINE-POLISH-1: the online picture follows the window in both directions, and
 * a refused connection is written once on the page, not again in the match HUD.
 */

async function unusedPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      probe.close(() => {
        if (address && typeof address === 'object') resolve(address.port);
        else reject(new Error('No port'));
      });
    });
  });
}

async function pictureWidth(page: Page): Promise<number> {
  return page.locator('#game canvas').evaluate(canvas => Math.round(canvas.getBoundingClientRect().width));
}

test.describe('online picture', () => {
  test('refits to a bigger window and back to a smaller one', async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 500 });
    await page.goto('/online.html');
    await expect(page.locator('#game canvas')).toBeVisible();
    const small = await pictureWidth(page);

    await page.setViewportSize({ width: 1920, height: 947 });
    await expect.poll(() => pictureWidth(page)).toBeGreaterThan(small + 100);
    const large = await pictureWidth(page);

    await page.setViewportSize({ width: 900, height: 500 });
    await expect.poll(() => pictureWidth(page)).toBeLessThan(large - 100);
  });
});

test.describe('refused connection', () => {
  test('is written once on the page and only named by state in the HUD', async ({ page }) => {
    test.setTimeout(30_000);
    const url = `ws://127.0.0.1:${await unusedPort()}`;
    await page.goto(`/online.html?server=${encodeURIComponent(url)}&player=P1`);

    const status = page.locator('#online-status');
    await expect(status).toContainText(/Connection failed|Could not connect/, { timeout: 15_000 });
    const text = await status.innerText();
    // One sentence of advice, and no second copy of the socket's message in brackets.
    expect(text.split('Check the URL').length - 1).toBe(1);
    expect(text).not.toMatch(/\([^)]*\)\s*$/);

    // The join form carries the message; the HUD names only the state.
    await expect(page.locator('#match-status')).toHaveText('ONLINE · ERROR');
    await expect(page.locator('#match-status')).not.toContainText('Check the URL');
  });
});
