import { expect, test, type Page } from '@playwright/test';
import { createState } from '../../src/game/simulation/step';
import { crowdPlateTargetAlpha, PLATE_FLOOR_ALPHA } from '../../src/game/presentation/crowdPlates';
import { enterLocalGame } from './titleFlow';

/**
 * CROWD-READABILITY, browser side. The rules (fade curve, floors, separation,
 * hysteresis, respawn window, moving fighters) are unit-tested in
 * src/game/presentation/*.test.ts. This spec checks that the scenes apply them.
 * Three cases only: each one costs a full game load.
 */

/**
 * The browser runner loads no Vite environment, so this spec cannot import
 * viewport.ts or plateSeparation.ts. These mirror them: the 384x216 logical
 * canvas, the 35 px HUD band, the 1 px gap between plates.
 */
const LOGICAL = { width: 384, height: 216 };
const HUD_BAND = 35;
const PLATE_GAP = 1;
const PLATE_W = 18;
const PLATE_H = 14;
const platesClear = (a: { x: number; y: number }, b: { x: number; y: number }): boolean =>
  Math.abs(a.x - b.x) >= PLATE_W + PLATE_GAP || Math.abs(a.y - b.y) >= PLATE_H + PLATE_GAP;

const ids = Array.from({ length: 8 }, (_, index) => `P${index + 1}`);
type Spot = { x: number; y: number };

/** Eight fighters in a tight pile: each plate sits under a neighbour's plate. */
const pile: Spot[] = ids.map((_, index) => ({ x: 300 + (index % 4) * 12, y: 170 + Math.floor(index / 4) * 12 }));
/** Eight fighters well apart, inside the 384 px width: no plate is covered. */
const spread: Spot[] = ids.map((_, index) => ({ x: 30 + index * 40, y: 170 }));
/** The smaller crowds of the unit tests. The rest of the eight stand far off, where their plates cannot reach. */
const separationLayouts: Record<string, Spot[]> = {
  crowd2: [{ x: 300, y: 170 }, { x: 282, y: 170 }],
  crowd4: [{ x: 300, y: 170 }, { x: 276, y: 170 }, { x: 288, y: 158 }, { x: 270, y: 158 }],
  crowd8: pile,
};
const farSpot = (index: number): Spot => ({ x: 20 + index * 40, y: 200 });
const padToEight = (spots: Spot[]): Spot[] => [...spots, ...ids.slice(spots.length).map((_, index) => farSpot(index))];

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

/** Redraws until every plate's alpha stops moving: the alpha eases on the game clock. Positions are immediate. */
async function settleLocal(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => {
    const scene = (window as any).__turenkiGame.scene.getScene('StationScene');
    scene.drawFighters();
    const state: string[] = scene.debugCrowdPlates().map((reading: { alpha: number }) => `${reading.alpha}`);
    const previous = (window as any).__plateAlphas as string[] | undefined;
    (window as any).__plateAlphas = state;
    return previous !== undefined && previous.length === state.length && state.every((value, index) => value === previous[index]);
  }), { timeout: 10_000 }).toBe(true);
}

/** Plate centres as the scene draws them, with each plate's anchor (the spot above its fighter). */
const drawnPlates = (page: Page) => page.evaluate(() => {
  const scene = (window as any).__turenkiGame.scene.getScene('StationScene');
  return (scene.debugCrowdPlates() as Array<{ id: string; x: number; y: number; anchorX: number; anchorY: number }>)
    .map(reading => ({ ...reading }));
});

const localReadings = (page: Page) => page.evaluate(() =>
  (window as any).__turenkiGame.scene.getScene('StationScene').debugCrowdPlates() as
    Array<{ id: string; alpha: number; coverage: number; bot: boolean; own: boolean; restoring: boolean }>);

test('local: a crowd fades toward its floors, spread plates stay opaque, and the crowds never overlap', async ({ page }) => {
  await enterLocalGame(page, '/');
  await expect(page.locator('#game canvas')).toBeVisible();
  await addBots(page);

  // The pile: every plate faded toward its floor, bots lower than the human, the number still drawn.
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
  const markers = await page.evaluate(() => (window as any).__turenkiGame.scene.getScene('StationScene').debugPlayerMarkers()) as
    Array<{ id: string; alpha: number; visible: boolean; x: number; y: number }>;
  for (const reading of readings) {
    const marker = markers.find(entry => entry.id === reading.id)!;
    expect(marker.alpha, `${reading.id} label alpha`).toBeCloseTo(reading.alpha, 6);
    expect(marker.visible, `${reading.id} visible`).toBe(true);
  }
  const depths = await page.evaluate(() => {
    const scene = (window as any).__turenkiGame.scene.getScene('StationScene');
    const marker = (id: string) => scene.fighterMarkers.get(id);
    return { human: marker('P1').face.depth, bot: marker('P2').face.depth };
  });
  expect(depths.human).toBeGreaterThan(depths.bot);

  // Spread out: nothing covers a plate, so every plate is opaque.
  await placeLocal(page, spread);
  await settleLocal(page);
  for (const reading of await localReadings(page)) {
    expect(reading.coverage, `${reading.id} coverage`).toBe(0);
    expect(reading.alpha, `${reading.id} alpha`).toBe(1);
  }

  // Separation: no two plates overlap, all are inside the arena below the HUD, and each is near its fighter.
  for (const [layout, spots] of Object.entries(separationLayouts)) {
    await placeLocal(page, padToEight(spots));
    const plates = await drawnPlates(page);
    expect(plates, layout).toHaveLength(8);
    for (let i = 0; i < plates.length; i++) {
      for (let j = i + 1; j < plates.length; j++) {
        expect(platesClear(plates[i]!, plates[j]!), `${layout}: ${plates[i]!.id} and ${plates[j]!.id} overlap`).toBe(true);
      }
    }
    for (const plate of plates) {
      expect(plate.x - 9, `${layout} ${plate.id} left`).toBeGreaterThanOrEqual(0);
      expect(plate.x + 9, `${layout} ${plate.id} right`).toBeLessThanOrEqual(LOGICAL.width);
      expect(plate.y - 7, `${layout} ${plate.id} top`).toBeGreaterThanOrEqual(HUD_BAND);
      expect(plate.y + 7, `${layout} ${plate.id} bottom`).toBeLessThanOrEqual(LOGICAL.height);
    }
    // Each plate stays within one row pitch (16 px) of its fighter.
    for (const plate of plates.slice(0, spots.length)) {
      expect(Math.hypot(plate.x - plate.anchorX, plate.y - plate.anchorY), `${layout} ${plate.id} offset`).toBeLessThanOrEqual(16);
    }
    // The number is drawn at the plate's computed position, not at an older one.
    const labels = await page.evaluate(() => (window as any).__turenkiGame.scene.getScene('StationScene').debugPlayerMarkers()) as
      Array<{ id: string; x: number; y: number }>;
    for (const plate of plates) {
      const label = labels.find(entry => entry.id === plate.id)!;
      expect(label.x, `${layout} ${plate.id} number x`).toBeCloseTo(plate.x, 3);
      expect(label.y, `${layout} ${plate.id} number y`).toBeCloseTo(plate.y, 3);
    }
  }
});

test('phone: the crowd of eight keeps its plates apart and inside the arena', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await enterLocalGame(page, '/');
  await expect(page.locator('#game canvas')).toBeVisible();
  await addBots(page);
  await placeLocal(page, pile);
  const plates = await drawnPlates(page);
  for (let i = 0; i < plates.length; i++) {
    for (let j = i + 1; j < plates.length; j++) {
      expect(platesClear(plates[i]!, plates[j]!), `${plates[i]!.id} and ${plates[j]!.id} overlap`).toBe(true);
    }
  }
  for (const plate of plates) expect(plate.y - 7, `${plate.id} top`).toBeGreaterThanOrEqual(HUD_BAND);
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
