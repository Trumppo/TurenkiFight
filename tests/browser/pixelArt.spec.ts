import { expect, test, type Page } from '@playwright/test';
import { enterLocalGame } from './titleFlow';

const drawn = (page: Page) => page.evaluate(() => {
  const scene = (window as any).__turenkiGame.scene.getScene('StationScene');
  return {
    p1: scene.fighterSprites.get('P1')?.texture.key as string | undefined,
    layers: scene.children.list.filter((child: any) => child.name.startsWith('station-layer-')).length,
  };
});

test('P1 and the station use the pixel art by default', async ({ page }) => {
  await enterLocalGame(page);
  await expect.poll(() => drawn(page)).toEqual({ p1: expect.stringMatching(/^sheet-fighter-P1-idle-\d+$/), layers: 6 });
});

test('?art=classic keeps the previous art', async ({ page }) => {
  await enterLocalGame(page, '/?art=classic');
  await expect.poll(() => drawn(page)).toEqual({ p1: expect.stringMatching(/^local-fighter-P1-idle-[0-3]$/), layers: 0 });
});

test('missing art files fall back to the built-in art without breaking the game', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route(/assets\/(fighters\/p1\.png|station\/pixel\/sky\.png)/, route => route.fulfill({ status: 404 }));
  await enterLocalGame(page);
  await expect.poll(() => drawn(page)).toEqual({ p1: expect.stringMatching(/^local-fighter-P1-idle-[0-3]$/), layers: 0 });
  expect(errors).toEqual([]);
});
