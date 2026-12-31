/**
 * ARENA-LIFE-STATION: the pigeon on the station roof. Writes before and after
 * pictures to artifacts/screenshots/arena-life-*.
 */
import { mkdir } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { createState } from '../../src/game/simulation/step';
import { enterLocalGame, pauseLocalScene } from './titleFlow';

// Mirrors arenaLife.ts, which needs Vite to be imported; tests/arena-life.test.ts covers the schedule itself.
const PIGEON_FIRST_TICK = 600;
const PIGEON_FLIGHT_TICKS = 90;
const PIGEON_PERCH = { x: 124, y: 71 };
const PIGEON_FRAME = { sit: 0, look: 1, peck: 2, up: 3, down: 4 };
const PERCHED = PIGEON_FIRST_TICK + PIGEON_FLIGHT_TICKS + 10;
const SITTING = { ...PIGEON_PERCH, frame: PIGEON_FRAME.sit };

function fixture(tick: number, phase: 'countdown' | 'fighting' | 'results' = 'fighting', arena?: 'mesku') {
  const state = createState({ ids: ['P1', 'P2', 'P3', 'P4'], phase, ...(arena ? { arena } : {}) });
  state.tick = tick;
  return state;
}

/** Opens a local game and stops its clock, so that states are presented one by one. */
async function open(page: Page, path = '/', art = true): Promise<void> {
  await enterLocalGame(page, path);
  await expect.poll(() => page.evaluate(() => !!(window as any).__turenkiGame?.scene.getScene('StationScene').arenaTelegraph))
    .toBe(true);
  if (art) {
    await expect.poll(() => page.evaluate(() =>
      (window as any).__turenkiGame.scene.getScene('StationScene').textures.exists('arena-life-pigeon'))).toBe(true);
  }
  await pauseLocalScene(page);
}

/** What is drawn of the pigeon for a state. */
const draw = (page: Page, state: ReturnType<typeof fixture>) => page.evaluate(next => {
  const scene = (window as any).__turenkiGame.scene.getScene('StationScene');
  scene.state = next;
  scene.previous.clear();
  scene.lastDrawTick = undefined;
  scene.drawFighters();
  return scene.arenaLife?.diagnostics() ?? null;
}, state);

async function shot(page: Page, name: string): Promise<void> {
  await mkdir('artifacts/screenshots', { recursive: true });
  // Two frames, so the paused scene has been rendered with the new objects.
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await page.locator('#game canvas').screenshot({ path: `artifacts/screenshots/arena-life-${name}.png` });
}

test.beforeEach(async ({ page }) => { await page.setViewportSize({ width: 1280, height: 720 }); });

test('the pigeon follows the match tick: away, flying in, sitting, gone', async ({ page }) => {
  await open(page);
  expect(await draw(page, fixture(PIGEON_FIRST_TICK - 1))).toBeNull();
  await shot(page, 'before');
  const flying = await draw(page, fixture(PIGEON_FIRST_TICK + 60));
  expect([PIGEON_FRAME.up, PIGEON_FRAME.down]).toContain(flying!.frame);
  await shot(page, 'flying');
  expect(await draw(page, fixture(PERCHED, 'countdown'))).toEqual(SITTING);
  expect(await draw(page, fixture(PERCHED))).toEqual(SITTING);
  await shot(page, 'perched');
  expect(await draw(page, fixture(PERCHED, 'results'))).toBeNull();
  // A match that started late counts from its own start.
  expect(await draw(page, { ...fixture(5000 + PERCHED), startTick: 5000 })).toEqual(SITTING);
});

test('reduced motion and FX OFF keep it sitting still', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page);
  for (const tick of [1, PIGEON_FIRST_TICK + 60, PERCHED + 130]) expect(await draw(page, fixture(tick))).toEqual(SITTING);

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.evaluate(() => localStorage.setItem('turenkifight.effects', 'off'));
  await open(page);
  expect(await draw(page, fixture(PIGEON_FIRST_TICK + 60))).toEqual(SITTING);
});

test('another arena and the classic art have no pigeon', async ({ page }) => {
  for (const path of ['/?arena=mesku', '/?art=classic']) {
    await open(page, path, false);
    expect(await draw(page, fixture(PERCHED, 'fighting', path.includes('mesku') ? 'mesku' : undefined))).toBeNull();
  }
});

/** A bot match played by fixed steps; the whole state it ends in. */
async function play(page: Page, art: boolean): Promise<string> {
  await open(page, '/', art);
  return page.evaluate(() => {
    const scene = (window as any).__turenkiGame.scene.getScene('StationScene');
    scene.startAllBotMatch();
    for (let batch = 0; batch < 100; batch++) scene.update(0, 250);
    return JSON.stringify(scene.state);
  });
}

test('a missing picture breaks nothing, and the picture changes no state', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const withArt = await play(page, true);
  expect(JSON.parse(withArt).tick).toBeGreaterThan(PIGEON_FIRST_TICK);
  await page.route('**/assets/station/pixel/pigeon.png', route => route.fulfill({ status: 404 }));
  const without = await play(page, false);
  expect(without).toBe(withArt);
  expect(await draw(page, fixture(PERCHED))).toBeNull();
  expect(await page.evaluate(() =>
    !!(window as any).__turenkiGame.scene.getScene('StationScene').children.getByName('station-layers'))).toBe(true);
  expect(errors).toEqual([]);
});

test('online: the pigeon follows the snapshot and only visits the station', async ({ page }) => {
  await page.goto('/online.html');
  await expect.poll(() => page.evaluate(() =>
    !!(window as any).__turenkiOnlineScene?.textures.exists('arena-life-pigeon'))).toBe(true);
  // Through the scene's own update, with the snapshot it would draw.
  const present = (state: ReturnType<typeof fixture>) => page.evaluate(next => {
    const scene = (window as any).__turenkiOnlineScene;
    scene.scene.pause();
    scene.controller.renderState = () => next;
    scene.update(0, 16);
    return scene.debugArenaLife();
  }, state);
  expect(await present(fixture(PERCHED))).toEqual(SITTING);
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await mkdir('artifacts/screenshots', { recursive: true });
  await page.locator('#game canvas').screenshot({ path: 'artifacts/screenshots/arena-life-online.png' });
  expect(await present(fixture(PIGEON_FIRST_TICK - 1))).toBeNull();
  expect(await present(fixture(PERCHED, 'results'))).toBeNull();
  expect(await present(fixture(PERCHED, 'fighting', 'mesku'))).toBeNull();
});
