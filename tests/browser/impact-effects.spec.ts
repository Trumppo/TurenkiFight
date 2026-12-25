import { expect, test, type Page } from '@playwright/test';
import { startMatchServer } from '../../server/ws/matchServer';
import { openNodeSession } from '../../server/ws/nodeWsClient';
import { MOVES } from '../../src/game/simulation/step';
import type { GameState } from '../../src/game/simulation/types';
import { endCountdown } from './serverClock';
import { enterLocalGame, pauseLocalScene } from './titleFlow';

interface Effects {
  shakes: number[];
  impacts: string[];
  dust: number;
  flash: number;
}

/**
 * Keeps a record of what a scene showed, frame by frame: the effects are far
 * shorter than a test's own round trip to the page.
 */
async function record(page: Page, scene: 'local' | 'online'): Promise<void> {
  await page.evaluate(scene => {
    const view = window as any;
    const target = scene === 'local' ? view.__turenkiGame.scene.getScene('StationScene') : view.__turenkiOnlineScene;
    const fx: Effects = view.__fx = { shakes: [], impacts: [], dust: 0, flash: 0 };
    const camera = target.cameras.main;
    const shake = camera.shake.bind(camera);
    camera.shake = (duration: number, intensity: number, force: boolean) => {
      fx.shakes.push(intensity);
      return shake(duration, intensity, force);
    };
    const feedback = target.combatFeedback;
    const draw = feedback.draw.bind(feedback);
    feedback.draw = (...args: unknown[]) => {
      const now = feedback.diagnostics();
      fx.impacts = [...new Set([...fx.impacts, ...now.impacts])];
      fx.dust = Math.max(fx.dust, now.liveDust);
      fx.flash = Math.max(fx.flash, now.flashAlpha);
      return draw(...args);
    };
  }, scene);
}

const effects = (page: Page): Promise<Effects> => page.evaluate(() => (window as any).__fx);

/** Lands a strike of P1 on P2 in the paused local scene and runs a quarter of a second. */
async function strike(page: Page, move: 'punch' | 'sweep'): Promise<Effects> {
  await record(page, 'local');
  await page.evaluate(async ({ move, frames }) => {
    const moduleUrl = '/src/game/simulation/step.ts';
    const { createState } = await import(/* @vite-ignore */ moduleUrl);
    const scene = (window as any).__turenkiGame.scene.getScene('StationScene');
    const state = createState({ ids: ['P1', 'P2'], phase: 'fighting' });
    const [p1, p2] = state.fighters;
    Object.assign(p1, { x: 170, y: 160, facing: 1, attackMove: move, attackFrames: frames, attackCooldown: frames });
    Object.assign(p2, { x: 190, y: 160 });
    scene.combatFeedback.reset();
    scene.cameras.main.shakeEffect.reset();
    scene.state = state;
    scene.elapsedMs = 0;
    scene.drawFighters();
    scene.update(0, 20);
    scene.update(0, 250);
  }, { move, frames: MOVES[move].active + MOVES[move].recovery });
  return effects(page);
}

test('a heavy hit shakes harder than a jab, flashes once and raises dust', async ({ page }) => {
  await enterLocalGame(page, '/');
  await pauseLocalScene(page);
  const jab = await strike(page, 'punch');
  expect(jab.impacts).toEqual(['light']);
  expect(jab).toMatchObject({ dust: 0, flash: 0 });
  expect(jab.shakes).toEqual([0.0015]);

  const sweep = await strike(page, 'sweep');
  expect(sweep.impacts).toEqual(['heavy']);
  expect(sweep.shakes).toEqual([0.0045]);
  expect(sweep.flash).toBeGreaterThan(0);
  expect(sweep.dust).toBe(1);
});

test('the FX button steps through the levels by mouse and keyboard and is remembered', async ({ page }) => {
  await enterLocalGame(page, '/');
  const button = page.locator('#effects-level');
  await expect(button).toHaveText('FX FULL');
  await button.click();
  await expect(button).toHaveText('FX LOW');
  await expect(button).not.toBeFocused();
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(button).toHaveText('FX OFF');
  await expect(button).toBeFocused();
  await page.keyboard.press('Space');
  await expect(button).toHaveText('FX FULL');
  await page.keyboard.press('Space');
  await page.keyboard.press('Space');
  await expect(button).toHaveText('FX OFF');

  await page.reload();
  await enterLocalGame(page);
  await expect(button).toHaveText('FX OFF');
  await pauseLocalScene(page);
  const sweep = await strike(page, 'sweep');
  expect(sweep.impacts).toEqual(['heavy']);
  expect(sweep.shakes).toEqual([]);
});

test('the header controls do not cover the title on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await enterLocalGame(page, '/');
  const gap = await page.evaluate(() => {
    const title = document.querySelector('.page-header h1')!.getBoundingClientRect();
    const controls = document.querySelector('.audio-controls')!.getBoundingClientRect();
    return controls.top - title.bottom;
  });
  expect(gap).toBeGreaterThanOrEqual(0);
});

test('reduced motion keeps the screen still on a heavy hit', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await enterLocalGame(page, '/');
  await pauseLocalScene(page);
  const sweep = await strike(page, 'sweep');
  expect(sweep.impacts).toEqual(['heavy']);
  expect(sweep.shakes).toEqual([]);
});

test('an online match shows the same heavy impact from the server events', async ({ page }) => {
  test.setTimeout(60_000);
  const server = await startMatchServer({
    host: '127.0.0.1', port: 0, playerIds: ['P1', 'P2'], startMode: 'auto', snapshotHz: 20,
    startDelayMs: 50, firstTickDelayMs: 50,
  });
  try {
    await page.goto(`/online.html?server=${encodeURIComponent(server.url!)}&player=P1`);
    await expect(page.locator('#effects-level')).toHaveText('FX FULL');
    const peer = await openNodeSession({ url: server.url!, handlers: {} });
    peer.client.join(['P2']);
    try {
      await expect.poll(() => page.evaluate(() => (window as any).__turenkiOnline?.state), { timeout: 10_000 })
        .toBe('running');
      endCountdown(server);
      const room = server.room as unknown as { state: GameState };
      const live = (id: string) => room.state.fighters.find(item => item.id === id)!;
      await expect.poll(() => page.evaluate(() => (window as any).__turenkiOnlineScene?.debugFighters().length ?? 0))
        .toBe(2);
      await record(page, 'online');
      // The server resolves an ordinary sweep that is about to connect.
      const [p1, p2] = [live('P1'), live('P2')];
      Object.assign(p2, { x: p1.x + 20, y: p1.y });
      const frames = MOVES.sweep.active + MOVES.sweep.recovery;
      Object.assign(p1, { facing: 1, attackMove: 'sweep', attackFrames: frames, attackCooldown: frames, hitTargets: [] });

      await expect.poll(async () => (await effects(page)).dust, { timeout: 0 }).toBeGreaterThan(0);
      const seen = await effects(page);
      expect(seen.impacts).toEqual(['heavy']);
      expect(seen.shakes).toEqual([0.0045]);
      expect(seen.flash).toBeGreaterThan(0);
    } finally {
      peer.close();
    }
  } finally {
    await server.close();
  }
});
