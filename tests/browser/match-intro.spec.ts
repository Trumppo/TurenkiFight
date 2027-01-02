import { expect, test, type Page } from '@playwright/test';
import { startMatchServer, type MatchServerHandle } from '../../server/ws/matchServer';
import { enterLocalGame } from './titleFlow';

/** The online page's snapshot phase, as the bridge reports it. */
const onlinePhase = (page: Page) => page.evaluate(() => {
  const api = (window as unknown as { __turenkiOnline?: { latestSnapshot(): { phase: string } | null } }).__turenkiOnline;
  return api?.latestSnapshot()?.phase ?? 'missing';
});

/** The local scene's phase and fighter count, read from the live game. */
const sceneState = (page: Page) => page.evaluate(() => {
  const scene = (window as any).__turenkiGame.scene.getScene('StationScene');
  return { phase: scene.state.phase as string, fighters: scene.state.fighters.length as number };
});

/** ALL BOTS starts an eight-fighter match through its real countdown. */
async function startAllBots(page: Page): Promise<void> {
  await enterLocalGame(page, '/');
  await expect(page.locator('#game canvas')).toBeVisible();
  await page.locator('#all-bots-match').click();
  await expect.poll(async () => (await sceneState(page)).phase).toBe('countdown');
}

test('the opening countdown names all eight fighters and clears when the fight starts', async ({ page }) => {
  await startAllBots(page);
  const card = page.locator('#game .intro-card');
  await expect(card).toBeVisible();
  const rows = card.locator('.intro-row');
  await expect(rows).toHaveCount(8);
  await expect(rows.nth(0).locator('.intro-name')).toHaveText('P1 BOT');
  await expect(rows.nth(2).locator('.intro-name')).toHaveText('P3 BOT');
  await expect(rows.nth(2).locator('.intro-kind')).toHaveText('RED HOOD · HEAVY');
  await expect(rows.nth(7).locator('.intro-kind')).toHaveText('MOPED YOUTH · FAST');
  // Observed state, not a timer: the card goes when the scene reaches the fight.
  await expect.poll(async () => (await sceneState(page)).phase, { timeout: 15_000 }).toBe('fighting');
  await expect(card).toBeHidden();
});

test('the intro never takes a pointer', async ({ page }) => {
  await startAllBots(page);
  const card = page.locator('#game .intro-card');
  await expect(card).toBeVisible();
  expect(await card.evaluate(element => getComputedStyle(element).pointerEvents)).toBe('none');
  const box = await card.boundingBox();
  expect(box).not.toBeNull();
  const hitIsCard = await page.evaluate(({ x, y }) =>
    !!document.elementFromPoint(x, y)?.closest('.intro-card'), { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 });
  expect(hitIsCard).toBe(false);
});

for (const viewport of [{ width: 640, height: 360 }, { width: 1280, height: 720 }]) {
  test(`eight fighters fit inside the game frame at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await startAllBots(page);
    const card = page.locator('#game .intro-card');
    await expect(card).toBeVisible();
    await expect(card.locator('.intro-row')).toHaveCount(8);
    const layout = await page.evaluate(() => {
      const card = document.querySelector<HTMLElement>('#game .intro-card')!;
      const frame = document.getElementById('game')!.getBoundingClientRect();
      const canvas = document.querySelector<HTMLCanvasElement>('#game canvas')!.getBoundingClientRect();
      const box = card.getBoundingClientRect();
      const hud = document.getElementById('fight-hud')!.getBoundingClientRect();
      const inside = (inner: DOMRect, outer: DOMRect) =>
        inner.left >= outer.left - 1 && inner.right <= outer.right + 1 && inner.top >= outer.top - 1 && inner.bottom <= outer.bottom + 1;
      return {
        cardInsideCanvas: inside(box, canvas),
        cardInsideFrame: inside(box, frame),
        // The HUD strip sits over the top of the canvas; no row may start under it.
        cardBelowHud: box.top >= hud.bottom - 1,
        rowsInside: Array.from(card.querySelectorAll<HTMLElement>('.intro-row')).every(row => inside(row.getBoundingClientRect(), box)),
        truncated: Array.from(card.querySelectorAll<HTMLElement>('.intro-name, .intro-kind')).some(line => line.scrollWidth > line.clientWidth + 1),
        cardHeightRatio: box.height / canvas.height,
        // Each entry is one left-aligned block: name and costume lines share the left edge.
        alignedLines: Array.from(card.querySelectorAll<HTMLElement>('.intro-row')).every(row => {
          const name = row.querySelector<HTMLElement>('.intro-name')!;
          const kind = row.querySelector<HTMLElement>('.intro-kind')!;
          return getComputedStyle(name).textAlign === 'left' && getComputedStyle(kind).textAlign === 'left'
            && Math.abs(name.getBoundingClientRect().left - kind.getBoundingClientRect().left) <= 1;
        }),
      };
    });
    expect(layout.alignedLines).toBe(true);
    expect(layout.cardInsideCanvas).toBe(true);
    expect(layout.cardInsideFrame).toBe(true);
    expect(layout.cardBelowHud).toBe(true);
    expect(layout.rowsInside).toBe(true);
    expect(layout.truncated).toBe(false);
    // Fits over the top of the arena; the fighters stand below it.
    expect(layout.cardHeightRatio).toBeLessThan(0.5);
    await expect.poll(async () => (await sceneState(page)).phase, { timeout: 15_000 }).toBe('fighting');
    await expect(card).toBeHidden();
  });
}

// Narrow portrait screens: two columns, the type left out, nothing cut off, and the card kept to a share of the canvas.
// The limits are the design targets for this layout; the measured values are recorded in the PR.
for (const viewport of [
  { width: 390, height: 844, maxCoverage: 0.6 },
  { width: 320, height: 568, maxCoverage: 0.75 },
]) {
  test(`eight fighters fit a narrow portrait screen at ${viewport.width}x${viewport.height} without the type`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await startAllBots(page);
    const card = page.locator('#game .intro-card');
    await expect(card).toBeVisible();
    await expect(card.locator('.intro-row')).toHaveCount(8);
    await expect(card.locator('.intro-type:visible')).toHaveCount(0);
    const readLayout = () => page.evaluate(() => {
      const card = document.querySelector<HTMLElement>('#game .intro-card')!;
      const box = card.getBoundingClientRect();
      const canvas = document.querySelector<HTMLCanvasElement>('#game canvas')!.getBoundingClientRect();
      const hud = document.getElementById('fight-hud')!.getBoundingClientRect();
      const rows = Array.from(card.querySelectorAll<HTMLElement>('.intro-row')).map(row => row.getBoundingClientRect());
      const lines = Array.from(card.querySelectorAll<HTMLElement>('.intro-name, .intro-kind'));
      return {
        // Two columns of four rows: four distinct row tops for eight entries.
        rowTops: new Set(rows.map(row => Math.round(row.top))).size,
        truncated: lines.filter(line => line.scrollWidth > line.clientWidth + 1).map(line => line.textContent),
        coverage: box.height / canvas.height,
        belowHud: box.top >= hud.bottom - 1,
        inside: rows.every(row => row.left >= box.left - 1 && row.right <= box.right + 1 && row.bottom <= box.bottom + 1),
      };
    });
    // Each name and costume is fitted to its column once its portrait has loaded: wait until no line is cut off.
    await expect.poll(async () => (await readLayout()).truncated).toEqual([]);
    const layout = await readLayout();
    expect(layout.rowTops).toBe(4);
    expect(layout.truncated).toEqual([]);
    expect(layout.belowHud).toBe(true);
    expect(layout.inside).toBe(true);
    expect(layout.coverage).toBeLessThanOrEqual(viewport.maxCoverage);
    await expect.poll(async () => (await sceneState(page)).phase, { timeout: 15_000 }).toBe('fighting');
    await expect(card).toBeHidden();
  });
}

test('the online countdown names both fighters and clears when the fight starts', async ({ browser }) => {
  test.setTimeout(90_000);
  let server: MatchServerHandle | null = null;
  const contexts = [await browser.newContext(), await browser.newContext()];
  try {
    server = await startMatchServer({
      host: '127.0.0.1', port: 0, playerIds: ['P1', 'P2'], mode: 'deathmatch',
      snapshotHz: 20, startDelayMs: 50, firstTickDelayMs: 50,
    });
    const [p1, p2] = await Promise.all(contexts.map(context => context.newPage())) as [Page, Page];
    for (const [index, page] of [p1, p2].entries()) {
      await page.goto(`/online.html?server=${encodeURIComponent(server.url!)}&player=P${index + 1}`);
    }
    const card = p1.locator('#game .intro-card');
    await expect(card).toBeVisible({ timeout: 15_000 });
    const rows = card.locator('.intro-row');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0).locator('.intro-name')).toContainText('P1');
    await expect(rows.nth(1).locator('.intro-name')).toContainText('P2');
    await expect(rows.nth(0).locator('.intro-kind')).toContainText('RED COAT');
    await expect.poll(() => onlinePhase(p1), { timeout: 15_000 }).toBe('fighting');
    await expect(card).toBeHidden();
  } finally {
    await Promise.all(contexts.map(context => context.close().catch(() => undefined)));
    await server?.close().catch(() => undefined);
  }
});

test('reduced motion shows the intro as a still, with no entrance animation', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await startAllBots(page);
  const card = page.locator('#game .intro-card');
  await expect(card).toBeVisible();
  expect(await card.evaluate(element => getComputedStyle(element).animationName)).toBe('none');
});
