/** WAVE-DEPTH-N7: the enemy types' art, the boss warning and the boss HUD, local and online. */
import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { startMatchServer, type MatchServerHandle } from '../../server/ws/matchServer';
import type { GameState } from '../../src/game/simulation/types';
import { endCountdown } from './serverClock';
import { enterLocalGame } from './titleFlow';

const screenshotDir = join(process.cwd(), 'artifacts', 'visual');

/**
 * Draws one wave state and holds the scene there: `warning` is the pause before
 * the boss, `boss` the last wave, `middle` the runner and the bruiser.
 */
function show(page: Page, moment: 'middle' | 'warning' | 'boss') {
  return page.evaluate(async ({ moment }) => {
    const url = '/src/game/simulation/step.ts';
    const sim = await import(/* @vite-ignore */ url);
    let state = sim.createState({
      ids: ['P1', 'P2', 'P3'], phase: 'fighting', mode: 'wave', teams: { P1: 'players', P2: 'enemies', P3: 'enemies' },
    });
    // Let the simulation itself bring the wave in, so it is the real thing.
    state.wave = { index: moment === 'middle' ? 1 : 2, countdownTicks: moment === 'middle' ? 120 : 180, remaining: 0 };
    for (const fighter of state.fighters.slice(1)) { fighter.eliminated = true; fighter.health = 0; }
    const ticks = moment === 'warning' ? 30 : state.wave.countdownTicks;
    for (let tick = 0; tick < ticks; tick++) state = sim.step(state, []);
    const places = [[90, 160], [215, 150], [310, 170]];
    state.fighters.forEach((fighter: any, index: number) => {
      [fighter.x, fighter.y] = places[index]!;
      fighter.facing = index ? -1 : 1;
      fighter.protection = 0;
    });
    const scene = (window as any).__turenkiGame.scene.getScene('StationScene');
    scene.update = () => {};
    scene.selectedMode = 'wave';
    scene.botSlots = new Set(['P2', 'P3']);
    scene.state = state;
    scene.drawFighters();
    // `update` is held, so the audio is shown the state here.
    scene.observeAudio(state);
    scene.scene.pause();
    return { kinds: state.fighters.map((fighter: any) => fighter.enemy ?? null) };
  }, { moment });
}

const localSong = (page: Page) => page.evaluate(() =>
  (window as any).__turenkiGame.scene.getScene('StationScene').audio.director.musicSong as string);

const textures = (page: Page) => page.evaluate(() => {
  const scene = (window as any).__turenkiGame.scene.getScene('StationScene');
  return ['P2', 'P3'].map(id => scene.fighterSprites.get(id)?.texture.key as string);
});

for (const viewport of [
  { width: 640, height: 360, url: '/' },
  { width: 1280, height: 720, url: '/?scale=2' },
  { width: 390, height: 844, url: '/' },
]) {
  test(`local boss wave at ${viewport.width}x${viewport.height}`, async ({ page }, testInfo) => {
    // Three page loads in one test.
    test.setTimeout(90_000);
    mkdirSync(screenshotDir, { recursive: true });
    const shot = async (name: string) => {
      const path = join(screenshotDir, `n7-${name}-${viewport.width}x${viewport.height}.png`);
      await page.screenshot({ path });
      await testInfo.attach(name, { path, contentType: 'image/png' });
    };
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await enterLocalGame(page, viewport.url);

    expect((await show(page, 'middle')).kinds).toEqual([null, 'runner', 'bruiser']);
    await expect.poll(() => textures(page)).toEqual([
      expect.stringContaining('sheet-fighter-runner-'), expect.stringContaining('sheet-fighter-bruiser-'),
    ]);
    await expect(page.locator('#wave-boss')).toBeHidden();
    await shot('middle');

    await page.reload();
    await enterLocalGame(page, viewport.url);
    await show(page, 'warning');
    await expect(page.locator('#wave-countdown')).toHaveText('WARNING: BOSS IN 3');
    // The warning already brings in the boss song.
    expect(await localSong(page)).toBe('pomo');
    await expect(page.locator('#wave-status')).toHaveClass(/is-boss-warning/);
    await expect(page.locator('#wave-boss')).toBeHidden();
    expect(await page.evaluate(() => (window as any).__turenkiGame.scene.getScene('StationScene')
      .children.getByName('boss-warning')?.visible)).toBe(true);
    await shot('warning');

    await page.reload();
    await enterLocalGame(page, viewport.url);
    expect((await show(page, 'boss')).kinds).toEqual([null, 'boss', 'runner']);
    await expect.poll(() => textures(page)).toEqual([
      expect.stringContaining('sheet-fighter-boss-'), expect.stringContaining('sheet-fighter-runner-'),
    ]);
    await expect(page.locator('#wave-boss')).toBeVisible();
    await expect(page.locator('#wave-boss')).toContainText('THE FOREMAN');
    await expect(page.locator('#wave-boss .wave-boss-hp')).toHaveText('150/150');
    await expect(page.locator('[data-player="P2"] .hud-health')).toHaveText('H150');
    const hud = await page.locator('#wave-status').evaluate(node => ({
      width: node.clientWidth, scrollWidth: node.scrollWidth,
    }));
    expect(hud.scrollWidth).toBeLessThanOrEqual(hud.width);
    await shot('boss');

    // A hit shows on the bar.
    await page.evaluate(() => {
      const scene = (window as any).__turenkiGame.scene.getScene('StationScene');
      scene.state.fighters[1].health = 60;
      scene.drawFighters();
    });
    await expect(page.locator('#wave-boss .wave-boss-hp')).toHaveText('60/150');
    await expect(page.locator('#wave-boss .wave-boss-bar')).toHaveAttribute('aria-valuenow', '60');
  });
}

/**
 * A real server and browser client. The test only skips the first two waves in
 * the server's state and stops its clock at the two moments to look at.
 */
test('online: a real server warns of the boss and then brings it in', async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  mkdirSync(screenshotDir, { recursive: true });
  await page.setViewportSize({ width: 1280, height: 720 });
  const server: MatchServerHandle = await startMatchServer({
    host: '127.0.0.1', port: 0, playerIds: ['P1', 'P2', 'P3'], mode: 'wave', startMode: 'manual',
    startDelayMs: 0, firstTickDelayMs: 0, snapshotHz: 20,
  });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto(`/online.html?server=${encodeURIComponent(server.url!)}&player=P1`);
    await expect.poll(() => page.evaluate(() => (window as any).__turenkiOnline?.state)).toBe('joined');
    const room = server.room as unknown as { state: GameState; stepOnce: () => unknown; tick: number };
    // The clock stops where `holdAt` holds, and runs on when it changes.
    let holdAt = (state: GameState): boolean => state.phase === 'fighting';
    const step = server.room.stepOnce.bind(server.room);
    server.room.stepOnce = () => room.state && holdAt(room.state)
      ? { stepped: false, tick: server.room.tick, snapshotSent: false, complete: false }
      : step();
    expect(server.start()).toEqual({ started: true });
    await expect.poll(() => room.state?.phase).toMatch(/countdown|fighting/);
    endCountdown(server);
    await expect.poll(() => room.state.phase).toBe('fighting');
    const onlineSong = () => page.evaluate(() => (window as any).__turenkiOnline.song() as string);
    await expect.poll(onlineSong).not.toBe('pomo');

    for (const fighter of room.state.fighters.filter(item => item.team === 'enemies')) {
      fighter.eliminated = true;
      fighter.health = 0;
    }
    room.state.wave = { index: 2, countdownTicks: 180, remaining: 0 };
    holdAt = state => state.wave!.countdownTicks <= 160;
    await expect(page.locator('#wave-countdown')).toHaveText('WARNING: BOSS IN 3');
    await expect.poll(onlineSong).toBe('pomo');
    await expect(page.locator('#wave-boss')).toBeHidden();
    await page.screenshot({ path: join(screenshotDir, 'n7-online-warning-1280x720.png') });

    let arrived = 0;
    holdAt = state => state.wave!.countdownTicks === 0 && ++arrived > 12;
    // The server's clock, however slow, decides when the boss is in.
    await expect.poll(() => arrived, { intervals: [20], timeout: 0 }).toBeGreaterThan(12);
    await expect(page.locator('#wave-boss')).toBeVisible();
    await expect(page.locator('#wave-boss')).toContainText('THE FOREMAN');
    await expect(page.locator('#wave-boss .wave-boss-hp')).toHaveText('150/150');
    await expect(page.locator('[data-player="P2"] .hud-health')).toContainText('150');
    const path = join(screenshotDir, 'n7-online-boss-1280x720.png');
    await page.screenshot({ path });
    await testInfo.attach('online', { path, contentType: 'image/png' });
    expect(errors).toEqual([]);
  } finally {
    await server.close();
  }
});