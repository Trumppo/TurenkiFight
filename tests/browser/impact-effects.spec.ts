import { expect, test, type Page } from '@playwright/test';
import { startMatchServer } from '../../server/ws/matchServer';
import { openNodeSession } from '../../server/ws/nodeWsClient';
import { GUARD_TICKS } from '../../src/game/simulation/closeCombat';
import { ARENA_BOUNDS, MOVES, TICK_RATE } from '../../src/game/simulation/step';
import type { GameState } from '../../src/game/simulation/types';
import { endCountdown } from './serverClock';
import { enterLocalGame, pauseLocalScene } from './titleFlow';

interface Effects {
  shakes: number[];
  impacts: string[];
  dust: number;
  flash: number;
  blocks: string[];
}

/**
 * Keeps a record of what a scene showed, frame by frame: the effects are far
 * shorter than a test's own round trip to the page.
 */
async function record(page: Page, scene: 'local' | 'online'): Promise<void> {
  await page.evaluate(scene => {
    const view = window as any;
    const target = scene === 'local' ? view.__turenkiGame.scene.getScene('StationScene') : view.__turenkiOnlineScene;
    const fx: Effects = view.__fx = { shakes: [], impacts: [], dust: 0, flash: 0, blocks: [] };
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
      fx.blocks = [...new Set([...fx.blocks, ...now.blockTargets])];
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

/** P1 punches into P2's guard in the paused local scene. */
async function punchGuard(page: Page): Promise<Effects> {
  await record(page, 'local');
  await page.evaluate(async ({ frames, guardFrames }) => {
    const moduleUrl = '/src/game/simulation/step.ts';
    const { createState } = await import(/* @vite-ignore */ moduleUrl);
    const scene = (window as any).__turenkiGame.scene.getScene('StationScene');
    const state = createState({ ids: ['P1', 'P2'], phase: 'fighting' });
    const [p1, p2] = state.fighters;
    Object.assign(p1, { x: 170, y: 160, facing: 1, attackMove: 'punch', attackFrames: frames, attackCooldown: frames });
    Object.assign(p2, { x: 190, y: 160, facing: -1, guardFrames });
    scene.combatFeedback.reset();
    scene.cameras.main.shakeEffect.reset();
    scene.state = state;
    scene.elapsedMs = 0;
    scene.drawFighters();
    // Short of the mark's life, so that it is still on screen for a picture.
    scene.update(0, 20);
    scene.update(0, 100);
    scene.update(0, 20);
  }, { frames: MOVES.punch.startup + MOVES.punch.active + MOVES.punch.recovery, guardFrames: GUARD_TICKS });
  return effects(page);
}

test('a blocked punch shows the shield mark and no hit effect', async ({ page }, testInfo) => {
  await enterLocalGame(page, '/');
  await pauseLocalScene(page);
  const block = await punchGuard(page);
  expect(block).toEqual({ shakes: [], impacts: [], dust: 0, flash: 0, blocks: ['P2'] });
  await testInfo.attach('block-mark', { body: await page.locator('canvas').screenshot(), contentType: 'image/png' });
  if (process.env.BLOCK_SHOT) await page.locator('canvas').screenshot({ path: process.env.BLOCK_SHOT });
});

test('reduced motion and FX OFF still show the block mark', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await enterLocalGame(page, '/');
  await pauseLocalScene(page);
  expect((await punchGuard(page)).blocks).toEqual(['P2']);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const button = page.locator('#effects-level');
  await button.click();
  await button.click();
  await expect(button).toHaveText('FX OFF');
  expect((await punchGuard(page)).blocks).toEqual(['P2']);
});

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
      expect(seen.blocks).toEqual([]);
    } finally {
      peer.close();
    }
  } finally {
    await server.close();
  }
});

interface OnlineBlock {
  name: string;
  attack: 'punch' | 'bottle';
  guard?: false;
  /** The guarding fighter stands against the arena edge. */
  edge?: true;
  /** FX OFF and reduced motion. */
  still?: true;
  snapshotHz?: 10;
}

const ONLINE_BLOCKS: readonly OnlineBlock[] = [
  { name: 'marks a blocked punch', attack: 'punch' },
  { name: 'marks a blocked bottle once', attack: 'bottle' },
  { name: 'marks a blocked bottle at the arena edge, FX off and reduced motion', attack: 'bottle', edge: true, still: true },
  { name: 'marks a blocked bottle at 10 Hz snapshots', attack: 'bottle', snapshotHz: 10 },
  { name: 'shows a hit and no mark for an unguarded bottle', attack: 'bottle', guard: false },
];

for (const scenario of ONLINE_BLOCKS) {
  test(`an online match ${scenario.name}`, async ({ page }) => {
    test.setTimeout(60_000);
    const snapshotHz = scenario.snapshotHz ?? 20;
    const interval = TICK_RATE / snapshotHz;
    const server = await startMatchServer({
      host: '127.0.0.1', port: 0, playerIds: ['P1', 'P2'], startMode: 'auto', snapshotHz,
      startDelayMs: 50, firstTickDelayMs: 50,
    });
    try {
      if (scenario.still) {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.addInitScript(() => localStorage.setItem('turenkifight.effects', 'off'));
      }
      await page.goto(`/online.html?server=${encodeURIComponent(server.url!)}&player=P1`);
      const peer = await openNodeSession({ url: server.url!, handlers: {} });
      peer.client.join(['P2']);
      try {
        await expect.poll(() => page.evaluate(() => (window as any).__turenkiOnline?.state), { timeout: 10_000 })
          .toBe('running');
        await expect(page.locator('#effects-level')).toHaveText(scenario.still ? 'FX OFF' : 'FX FULL');
        endCountdown(server);
        await expect.poll(() => page.evaluate(() => (window as any).__turenkiOnlineScene?.debugFighters().length ?? 0))
          .toBe(2);
        await record(page, 'online');
        await page.evaluate(() => {
          const view = window as any;
          const feedback = view.__turenkiOnlineScene.combatFeedback;
          const mark = feedback.addBlockMark.bind(feedback);
          view.__marks = [];
          feedback.addBlockMark = (fighter: { id: string }) => { view.__marks.push(fighter.id); mark(fighter); };
        });

        // The server is held between snapshots, so the page sees every one of
        // them however slowly it draws.
        const room = server.room;
        const tick = room.stepOnce.bind(room);
        let limit = 0;
        room.stepOnce = () => room.tick >= limit
          ? { stepped: false, tick: room.tick, snapshotSent: false, complete: false }
          : tick();
        const seenTick = () => page.evaluate(() => (window as any).__turenkiOnlineScene.combatFeedback.guards?.tick ?? -1);
        const advance = async (): Promise<void> => {
          limit = (Math.floor(room.tick / interval) + 1) * interval;
          await expect.poll(seenTick, { intervals: [20], timeout: 0 }).toBe(limit);
        };
        await advance();

        const live = (server.room as unknown as { state: GameState }).state;
        const [p1, p2] = live.fighters;
        const x = scenario.edge ? ARENA_BOUNDS.maxX - 40 : 170;
        Object.assign(p1!, { x, y: 160, facing: 1, hitTargets: [] });
        const gap = scenario.attack === 'punch' ? 20 : 40;
        Object.assign(p2!, {
          x: scenario.edge ? ARENA_BOUNDS.maxX : x + gap, y: 160, facing: -1,
          ...(scenario.guard === false ? {} : { guardFrames: GUARD_TICKS }),
        });
        const move = scenario.attack === 'punch' ? 'punch' : 'toss';
        const frames = MOVES[move].startup + MOVES[move].active + MOVES[move].recovery;
        Object.assign(p1!, { attackMove: move, attackFrames: frames, attackCooldown: frames });
        live.objects = scenario.attack === 'punch' ? [] :
          [{ id: 'O1', kind: 'bottle', x, y: 160, z: 12, state: 'held', holder: 'P1', expiresAt: room.tick + 600 }];

        const items: string[] = [];
        for (let snapshot = 0; snapshot * interval < 36; snapshot++) {
          await advance();
          items.push(await page.evaluate(() =>
            (window as any).__turenkiOnlineScene.combatFeedback.guards.objects?.[0]?.state ?? 'none'));
        }
        const marks = await page.evaluate(() => (window as any).__marks as string[]);
        const health = (server.room as unknown as { state: GameState }).state.fighters[1]!.health;
        const seen = await effects(page);
        // The bottle really flew across the snapshots the page received, and broke.
        if (scenario.attack === 'bottle') {
          expect(items).toContain('airborne');
          expect(items.at(-1)).toBe('none');
        }
        if (scenario.guard === false) {
          expect(health).toBeLessThan(100);
          expect(marks).toEqual([]);
          expect(seen.impacts).toEqual(['heavy']);
        } else {
          expect(health).toBe(100);
          expect(marks).toEqual(['P2']);
          expect(seen).toMatchObject({ blocks: ['P2'], impacts: [], shakes: [], dust: 0, flash: 0 });
        }
      } finally {
        peer.close();
      }
    } finally {
      await server.close();
    }
  });
}
