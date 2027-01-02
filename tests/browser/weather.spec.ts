/**
 * ARENA-WEATHER: rain or snow over an outdoor arena, chosen in the local lobby
 * and kept in this browser. K-kauppa gets none. Reduced motion keeps the
 * particles still. Every check waits for the observed state, never for time.
 */
import { expect, test, type Page } from '@playwright/test';
import { enterLocalGame } from './titleFlow';

type Weather = { kind: string; motion: string; particles: number; frame: number; signature: number } | null;

const weather = (page: Page): Promise<Weather> => page.evaluate(() =>
  (window as any).__turenkiGame.scene.getScene('StationScene').weatherDiagnostics());

test('weather is off by default, and the row is offered over the station but not over K-kauppa', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await enterLocalGame(page, '/');
  await expect(page.locator('#weather-select')).toHaveValue('off');
  await expect(page.locator('#weather-control')).toBeVisible();
  await expect.poll(() => weather(page)).toMatchObject({ kind: 'off', particles: 0 });

  await enterLocalGame(page, '/?arena=kkauppa');
  await expect(page.locator('#weather-control')).toBeHidden();
  await expect.poll(() => weather(page)).toMatchObject({ kind: 'off', particles: 0 });
});

test('rain falls over the station and the choice survives a reload', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await enterLocalGame(page, '/');
  await page.locator('#weather-select').selectOption('rain');
  await expect.poll(() => weather(page)).toMatchObject({ kind: 'rain', motion: 'moving', particles: 48 });
  const first = (await weather(page))!.signature;
  // Moving means the same particles are elsewhere a few frames later.
  await expect.poll(async () => (await weather(page))!.signature).not.toBe(first);

  await enterLocalGame(page, '/');
  await expect(page.locator('#weather-select')).toHaveValue('rain');
  await expect.poll(() => weather(page)).toMatchObject({ kind: 'rain', motion: 'moving' });
});

test('snow stays still with reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 640, height: 360 });
  await enterLocalGame(page, '/');
  await page.locator('#weather-select').selectOption('snow');
  await expect.poll(() => weather(page)).toMatchObject({ kind: 'snow', motion: 'still', particles: 48 });
  const still = (await weather(page))!;
  // Several frames later the frame count has gone up and the picture has not changed.
  await expect.poll(async () => (await weather(page))!.frame).toBeGreaterThan(still.frame + 3);
  expect((await weather(page))!.signature).toBe(still.signature);
});

/** Waits for a number of rendered frames: an observed count, not a time. */
const renderedFrames = (page: Page, count: number) => page.evaluate((n) => new Promise<void>(done => {
  let left = n;
  const step = (): void => { if (--left <= 0) done(); else requestAnimationFrame(step); };
  requestAnimationFrame(step);
}), count);

test('weather holds still while the match is paused and moves again after resume', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await enterLocalGame(page, '/');
  await page.locator('#weather-select').selectOption('rain');
  await page.locator('#all-bots-match').click();
  await expect.poll(() => page.evaluate(() =>
    (window as any).__turenkiGame.scene.getScene('StationScene').state.phase)).toBe('fighting');
  await page.locator('#pause-match').click();
  await expect(page.locator('#pause-match')).toHaveText('RESUME');

  const frozen = await weather(page);
  await renderedFrames(page, 8);
  expect(await weather(page)).toEqual(frozen);

  await page.locator('#pause-match').click();
  await expect(page.locator('#pause-match')).toHaveText('PAUSE');
  await expect.poll(async () => (await weather(page))!.frame).toBeGreaterThan(frozen!.frame);
});

test('a K-kauppa room shows no weather, even with rain chosen before', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => window.localStorage.setItem('turenkifight.weather', 'rain'));
  await enterLocalGame(page, '/?arena=kkauppa');
  await expect(page.locator('#weather-control')).toBeHidden();
  await expect.poll(() => weather(page)).toMatchObject({ kind: 'off', particles: 0 });
});
