import { expect, test, type Page } from '@playwright/test';
import { createState } from '../../src/game/simulation/step';
import { crowdPlateTargetAlpha, PLATE_FLOOR_ALPHA } from '../../src/game/presentation/crowdPlates';
import { enterLocalGame } from './titleFlow';

/**
 * CROWD-READABILITY: numberplates fade as other plates and bodies cover them,
 * never below their floor, and the fade is presentation only.
 */

const ids = Array.from({ length: 8 }, (_, index) => `P${index + 1}`);
type Spot = { x: number; y: number };

/** Eight fighters in a tight pile: each plate sits partly under a neighbour's plate. */
const pile: Spot[] = ids.map((_, index) => ({ x: 300 + (index % 4) * 12, y: 170 + Math.floor(index / 4) * 12 }));
/** Eight fighters well apart, inside the 384 px logical width (positions clamp at its edges): no plate is covered. */
const spread: Spot[] = ids.map((_, index) => ({ x: 30 + index * 40, y: 170 }));

async function addBots(page: Page): Promise<void> {
  for (const id of ids.slice(1)) await page.locator(`[data-player="${id}"] .hud-slot-action`).click();
  await expect.poll(() => page.evaluate(() => (window as any).__turenkiGame.scene.getScene('StationScene').state.fighters.length))
    .toBe(8);
}

async function placeLocal(page: Page, spots: Spot[]): Promise<void> {
  await page.evaluate((spots: Spot[]) => {
    const scene = (window as any).__turenkiGame.scene.getScene('StationScene');
    if (scene.sys.isActive()) scene.sys.pause();
    scene.state.fighters.forEach((fighter: any, index: number) => {
      fighter.x = spots[index]!.x;
      fighter.y = spots[index]!.y;
      fighter.z = 0;
    });
    scene.drawFighters();
  }, spots);
}

/** Redraws until every plate's alpha stops moving: the fade eases on the game clock. */
async function settleLocal(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => {
    const scene = (window as any).__turenkiGame.scene.getScene('StationScene');
    scene.drawFighters();
    const alphas: number[] = scene.debugCrowdPlates().map((reading: { alpha: number }) => reading.alpha);
    const previous = (window as any).__plateAlphas as number[] | undefined;
    (window as any).__plateAlphas = alphas;
    return previous !== undefined && previous.length === alphas.length && alphas.every((value, index) => value === previous[index]);
  }), { timeout: 10_000 }).toBe(true);
}

const localReadings = (page: Page) => page.evaluate(() =>
  (window as any).__turenkiGame.scene.getScene('StationScene').debugCrowdPlates() as
    Array<{ id: string; alpha: number; coverage: number; bot: boolean; own: boolean; restoring: boolean }>);

test('a crowded local pile fades every plate toward its floor, bots lower than the human', async ({ page }) => {
  await enterLocalGame(page, '/');
  await expect(page.locator('#game canvas')).toBeVisible();
  await addBots(page);
  await placeLocal(page, pile);
  await settleLocal(page);

  const readings = await localReadings(page);
  expect(readings.map(reading => reading.id)).toEqual(ids);
  expect(readings.find(reading => reading.id === 'P1')!.bot).toBe(false);
  for (const reading of readings) {
    const floor = reading.bot ? PLATE_FLOOR_ALPHA.bot : PLATE_FLOOR_ALPHA.human;
    expect(reading.coverage, `${reading.id} coverage`).toBeGreaterThan(0.2);
    expect(reading.alpha, `${reading.id} alpha`).toBeGreaterThanOrEqual(floor - 1e-6);
    expect(reading.alpha, `${reading.id} faded`).toBeLessThan(0.95);
    expect(reading.alpha).toBeCloseTo(crowdPlateTargetAlpha({ coverage: reading.coverage, bot: reading.bot, own: false, restoring: false, team: false }), 6);
  }

  // The number is still drawn: the alpha reaches the label, and every plate stays visible.
  const markers = await page.evaluate(() => (window as any).__turenkiGame.scene.getScene('StationScene').debugPlayerMarkers()) as
    Array<{ id: string; alpha: number; visible: boolean }>;
  for (const reading of readings) {
    const marker = markers.find(entry => entry.id === reading.id)!;
    expect(marker.alpha, `${reading.id} label alpha`).toBeCloseTo(reading.alpha, 6);
    expect(marker.visible, `${reading.id} visible`).toBe(true);
  }
});

test('plates that nothing covers stay fully opaque', async ({ page }) => {
  await enterLocalGame(page, '/');
  await expect(page.locator('#game canvas')).toBeVisible();
  await addBots(page);
  await placeLocal(page, spread);
  await settleLocal(page);
  for (const reading of await localReadings(page)) {
    expect(reading.coverage, `${reading.id} coverage`).toBe(0);
    expect(reading.alpha, `${reading.id} alpha`).toBe(1);
  }
});

test('under reduced motion a plate takes its new alpha at once, without easing', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await enterLocalGame(page, '/');
  await expect(page.locator('#game canvas')).toBeVisible();
  await addBots(page);
  await placeLocal(page, spread);
  await placeLocal(page, pile);
  for (const reading of await localReadings(page)) {
    expect(reading.alpha, `${reading.id} alpha after one redraw`).toBeCloseTo(
      crowdPlateTargetAlpha({ coverage: reading.coverage, bot: reading.bot, own: false, restoring: false, team: false }), 6);
    expect(reading.alpha).toBeLessThan(1);
  }
});

test('a fighter that comes back from being out has its plate restored before it fades again', async ({ page }) => {
  await enterLocalGame(page, '/');
  await expect(page.locator('#game canvas')).toBeVisible();
  await addBots(page);
  await placeLocal(page, pile);
  await settleLocal(page);
  const crowded = (await localReadings(page)).find(reading => reading.id === 'P3')!;

  await page.evaluate(() => {
    const scene = (window as any).__turenkiGame.scene.getScene('StationScene');
    Object.assign(scene.state.fighters[2], { health: 0, koTimer: 30 });
    scene.drawFighters();
  });
  await page.evaluate(() => {
    const scene = (window as any).__turenkiGame.scene.getScene('StationScene');
    Object.assign(scene.state.fighters[2], { health: 100, koTimer: 0 });
    scene.drawFighters();
  });
  // The plate eases up on the game clock while the window is open.
  await expect.poll(async () => {
    await page.evaluate(() => (window as any).__turenkiGame.scene.getScene('StationScene').drawFighters());
    const plate = (await localReadings(page)).find(reading => reading.id === 'P3')!;
    return plate.restoring && plate.alpha > crowded.alpha + 0.05;
  }, { timeout: 10_000 }).toBe(true);

  // The window closes on the game clock; the crowd then fades the plate again.
  await expect.poll(async () => {
    await page.evaluate(() => (window as any).__turenkiGame.scene.getScene('StationScene').drawFighters());
    return (await localReadings(page)).find(reading => reading.id === 'P3')!.restoring;
  }, { timeout: 10_000 }).toBe(false);
  await settleLocal(page);
  const faded = (await localReadings(page)).find(reading => reading.id === 'P3')!;
  expect(faded.alpha).toBeLessThan(0.95);
});

test('online: the viewer\'s own plate stays opaque and on top while the crowd fades', async ({ page }) => {
  await page.goto('/online.html');
  await page.waitForFunction(() => !!(window as any).__turenkiOnlineScene && !!(window as any).__turenkiOnline);
  // The tight four-fighter pile from the unit tests; P2 is the viewer.
  const four = createState(['P1', 'P2', 'P3', 'P4'], 'fighting');
  const spots: Spot[] = [{ x: 300, y: 170 }, { x: 276, y: 170 }, { x: 288, y: 158 }, { x: 270, y: 158 }];
  four.fighters.forEach((fighter, index) => Object.assign(fighter, spots[index]!));
  await page.evaluate(() => { (window as any).__turenkiOnline.controller.playerIdValue = 'P2'; });

  const draw = () => page.evaluate((next: unknown) => {
    const api = (window as any).__turenkiOnline;
    const scene = (window as any).__turenkiOnlineScene;
    api.controller.noteSnapshot({ version: 1, state: next });
    scene.update(performance.now(), 16);
    return scene.debugCrowdPlates() as Array<{ id: string; alpha: number; own: boolean; coverage: number; bot: boolean }>;
  }, four);
  let previous: number[] = [];
  await expect.poll(async () => {
    const alphas = (await draw()).map(reading => reading.alpha);
    const settled = previous.length === alphas.length && alphas.every((value, index) => value === previous[index]);
    previous = alphas;
    return settled;
  }, { timeout: 10_000 }).toBe(true);

  const readings = await draw();
  const own = readings.find(reading => reading.id === 'P2')!;
  expect(own.own).toBe(true);
  expect(own.alpha).toBe(1);
  for (const reading of readings.filter(entry => entry.id !== 'P2')) {
    expect(reading.own).toBe(false);
    expect(reading.alpha, `${reading.id} faded`).toBeLessThan(0.95);
    expect(reading.alpha).toBeGreaterThanOrEqual(PLATE_FLOOR_ALPHA.human - 1e-6);
  }
  const depths = await page.evaluate(() => {
    const scene = (window as any).__turenkiOnlineScene;
    const marker = (id: string) => scene.fighterMarkers.get(id);
    return {
      own: { face: marker('P2').face.depth, label: marker('P2').label.depth, name: scene.nameTags.get('P2').alpha },
      other: { face: marker('P1').face.depth, label: marker('P1').label.depth },
    };
  });
  expect(depths.own.face).toBeGreaterThan(depths.other.face);
  expect(depths.own.label).toBeGreaterThan(depths.other.label);
  expect(depths.own.name).toBe(1);
});
