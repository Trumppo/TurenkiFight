import { expect, test } from '@playwright/test';
import { startMatchServer } from '../../server/ws/matchServer';
import { enterLocalGame } from './titleFlow';

const TEXTURE = 'arena-koulu-backdrop';

test('the school yard is picked in the local lobby and played with bots', async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  await enterLocalGame(page);
  await page.locator('#arena-select').selectOption('koulu');
  await expect(page).toHaveURL(/arena=koulu/);
  await enterLocalGame(page, '/?arena=koulu');
  await expect(page.locator('.page-header p')).toContainText('Turengin koulun piha');
  const scene = () => page.evaluate(key => {
    const station = (window as any).__turenkiGame?.scene.getScene('StationScene');
    return station ? { texture: station.textures.exists(key), arena: station.state.arena, phase: station.state.phase } : null;
  }, TEXTURE);
  await expect.poll(scene).toEqual({ texture: true, arena: 'koulu', phase: 'lobby' });
  await page.locator('#all-bots-match').click();
  await expect.poll(async () => (await scene())?.phase, { timeout: 30_000 }).toBe('fighting');
  expect((await scene())?.arena).toBe('koulu');
  await page.screenshot({ path: testInfo.outputPath('local.png') });
});

test('an online room in the school yard shows it to the player', async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  const server = await startMatchServer({
    host: '127.0.0.1', port: 0, playerIds: ['P1', 'P2'], startMode: 'manual', firstTickDelayMs: 1,
  });
  try {
    await page.goto('/online.html');
    await page.fill('#server-url', server.url!);
    await page.selectOption('#room-arena', 'koulu');
    await page.selectOption('#room-player-count', '2');
    await page.selectOption('#room-bot-count', '1');
    await page.click('#online-connect');
    await expect.poll(() => page.evaluate(() => (window as any).__turenkiOnline?.arenaBackdropTexture())).toBe(TEXTURE);
    expect(server.room.snapshot().state.arena).toBe('koulu');
    await page.locator('#online-ready').click();
    await page.locator('#online-host-start').click();
    await expect.poll(() => page.evaluate(() => (window as any).__turenkiOnline?.latestSnapshot()?.phase),
      { timeout: 30_000 }).toBe('fighting');
    await expect(page.locator('#game canvas')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('online.png') });
  } finally {
    await page.close();
    await server.close();
  }
});
