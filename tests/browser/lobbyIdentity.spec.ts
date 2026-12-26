import { expect, test, type Page } from '@playwright/test';
import { readyRoster } from './readyRoster';
import { enterLocalGame } from './titleFlow';

async function fillBots(page: Page, players: number): Promise<void> {
  await page.locator('#player-count').selectOption(String(players));
  for (let slot = 2; slot <= players; slot++) await page.locator(`[data-player="P${slot}"] .hud-slot-action`).click();
}

// Generous ceiling for loaded machines; every assertion keeps its own condition.
test.describe.configure({ timeout: 90_000 });

const card = (page: Page, id: string) => page.locator(`[data-player="${id}"]`);

/** Run the real scene loop with fixed frame times until the match ends. */
const playToResults = (page: Page) => page.evaluate(() => {
  const scene = (window as any).__turenkiGame.scene.getScene('StationScene');
  for (let batch = 0; scene.state.phase !== 'results'; batch++) {
    if (batch > 700) throw new Error('Match did not reach results');
    scene.update(0, 250);
  }
  const ranking = scene.resultRanking;
  return { draw: ranking.draw as boolean, order: ranking.order.map((entry: { id: string }) => entry.id) as string[] };
});

test('results title, podium, later places, status line and cards show the alias with the slot marker', async ({ page }) => {
  await enterLocalGame(page);
  await fillBots(page, 4);
  const names: Record<string, string> = { P1: 'Make', P2: 'Aino', P3: 'Veeti', P4: '<b>x</b>' };
  for (const [id, name] of Object.entries(names)) await card(page, id).locator('.hud-alias').fill(name);
  await readyRoster(page, 4, 'P1');
  await page.locator('#start-match').click();
  const { draw, order } = await playToResults(page);
  expect(draw).toBe(false);
  const shown = order.map(id => `${names[id]} · ${id}`);

  await expect(page.locator('#victory-title')).toHaveText(shown[0]);
  await expect(page.locator('#victory-title')).toHaveAttribute('aria-label', `Winner: ${shown[0]}`);
  await expect(page.locator('#victory-podium .victory-place-name')).toHaveText(shown.slice(1, 3));
  await expect(page.locator('#victory-rest')).toHaveText(`PLACES: 4TH ${shown[3]}`);
  await expect(page.locator('#match-status')).toContainText(`WINNER: ${shown[0]}`);
  for (const [id, name] of Object.entries(names)) await expect(card(page, id).locator('.hud-name')).toHaveText(`${name} · ${id}`);
  // Alias text is never parsed as markup.
  await expect(page.locator('#victory-reveal b, #player-hud b')).toHaveCount(0);
});

test('identical inputs give identical states and events whatever the aliases of the chosen costumes', async ({ page, context }) => {
  test.setTimeout(240_000); // Two complete matches, hashed after every tick.
  async function run(target: Page, custom: boolean) {
    await enterLocalGame(target);
    await target.locator('#player-count').selectOption('4');
    await target.keyboard.down('Shift');
    await expect(card(target, 'P2').locator('.hud-ready')).toBeEnabled();
    await target.keyboard.up('Shift');
    for (const id of ['P3', 'P4']) await card(target, id).locator('.hud-slot-action').click();
    for (const [index, id] of ['P1', 'P2', 'P3', 'P4'].entries()) {
      await card(target, id).locator('.hud-alias').fill(custom ? `Nimi ${index}` : '');
      // Costumes other than the slot's own. A costume carries its fighter type and special move,
      // so both runs wear the same ones and only the alias differs.
      await card(target, id).locator('.hud-character-select').selectOption(['P5', 'P4', 'P6', 'P2'][index]!);
    }
    await readyRoster(target, 4, 'P1', 'P2');
    return target.evaluate(() => {
      const scene = (window as any).__turenkiGame.scene.getScene('StationScene');
      // Start and play synchronously so no real animation frame can interleave.
      scene.audio = undefined; // Thousands of cues at one instant only stall the audio thread.
      (document.getElementById('start-match') as HTMLButtonElement).click();
      let hash = 0x811c9dc5;
      let hashedTick = -1;
      let updates = 0;
      const hashes: number[] = [];
      // The scene observes the state after every fixed simulation step: hash each tick there.
      const observe = scene.combatFeedback.observe.bind(scene.combatFeedback);
      scene.combatFeedback.observe = (state: { tick: number; events: unknown[] }) => {
        observe(state);
        if (state.tick === hashedTick) return;
        hashedTick = state.tick;
        const text = JSON.stringify(state);
        for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0;
        hashes.push(hash);
      };
      while (scene.state.phase !== 'results') {
        // Scripted human inputs, a pure function of the update number (15 ticks each).
        const beat = Math.floor(updates / 2);
        scene.keys.D.isDown = beat % 4 === 0;
        scene.keys.A.isDown = beat % 4 === 2;
        scene.keys.F.isDown = updates % 3 === 0;
        scene.cursors.left.isDown = beat % 4 === 1;
        scene.keys.L.isDown = updates % 4 === 0;
        scene.update(0, 250);
        if (++updates > 700) throw new Error('Match did not reach results');
      }
      const serialized = JSON.stringify(scene.state);
      return {
        hashes, serialized,
        events: JSON.stringify(scene.matchEvents),
        texture: scene.fighterSprites.get('P1').texture.key as string,
        name: document.querySelector('[data-player="P1"] .hud-name')!.textContent,
      };
    });
  }

  const plain = await run(page, false);
  const second = await context.newPage();
  await page.close(); // Keep the finished game from competing for the CPU.
  const custom = await run(second, true);
  // The presentation really differs between the runs.
  expect(plain.name).toBe('P1');
  expect(custom.name).toBe('Nimi 0 · P1');
  expect(plain.texture).toMatch(/^sheet-fighter-P5-/);
  expect(custom.texture).toMatch(/^sheet-fighter-P5-/);
  // The simulation does not, and the chosen costumes reached it.
  expect(JSON.parse(plain.serialized).fighters.map((f: { special?: string }) => f.special))
    .toEqual(['whistle', 'staff', 'handbag', 'pounce']);
  expect(plain.hashes.length).toBeGreaterThan(1000);
  expect(custom.hashes).toEqual(plain.hashes);
  expect(custom.serialized).toBe(plain.serialized);
  expect(custom.events).toBe(plain.events);
  expect(custom.serialized).not.toContain('Nimi');
});

test('alias input strips control characters, trims and keeps at most 12 code points', async ({ page }) => {
  await enterLocalGame(page);
  const input = card(page, 'P1').locator('.hud-alias');
  const stored = () => page.evaluate(() => localStorage.getItem('turenkifight.alias.P1'));
  const cases: Array<[raw: string, clean: string]> = [
    ['abcdefghijklmnop', 'abcdefghijkl'],
    ['🚂'.repeat(14), '🚂'.repeat(12)],
    ['abcdefghijk🚂z', 'abcdefghijk🚂'],
    ['   Make   ', 'Make'],
    ['Ma\u0001\u0009ke\u007f\u0085', 'Make'],
    ['abcdefghijk lmn', 'abcdefghijk'],
    ['     ', ''],
  ];
  for (const [raw, clean] of cases) {
    await input.fill(raw);
    expect(await stored(), JSON.stringify(raw)).toBe(clean);
    await input.blur();
    await expect(input).toHaveValue(clean);
  }
  // Typing past the limit keeps the field at 12 code points.
  await input.fill('');
  await input.pressSequentially('abcdefghijklmnop');
  await expect(input).toHaveValue('abcdefghijkl');

  // Values already in storage are cleaned on load.
  await page.evaluate(() => localStorage.setItem('turenkifight.alias.P1', '  \u0007' + '🚂'.repeat(20)));
  await enterLocalGame(page);
  await expect(card(page, 'P1').locator('.hud-alias')).toHaveValue('🚂'.repeat(12));
});

test('typing game keys into the alias field edits text and triggers nothing', async ({ page }) => {
  await enterLocalGame(page);
  await page.locator('#player-count').selectOption('4');
  await card(page, 'P2').locator('.hud-slot-action').click();
  const snapshot = () => page.evaluate(() => {
    const scene = (window as any).__turenkiGame.scene.getScene('StationScene');
    return {
      phase: scene.state.phase as string,
      fighters: scene.state.fighters.map((f: { id: string; x: number; y: number }) => `${f.id}:${f.x},${f.y}`) as string[],
      bots: [...scene.botSlots] as string[],
      keysDown: Object.values(scene.keys as Record<string, { isDown: boolean }>).filter(key => key.isDown).length,
    };
  });
  const before = await snapshot();
  const input = card(page, 'P1').locator('.hud-alias');
  await input.click();
  const frames = () => page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  // Join, bot add/remove, all-bots, pause, movement and attack keys.
  for (const key of ['Shift', 'b', 'v', 'o', 'p', 'w', 'a', 's', 'd', 'f', 'Space']) {
    await page.keyboard.down(key);
    await frames();
    expect(await snapshot(), key).toEqual(before);
    await page.keyboard.up(key);
  }
  await expect(input).toHaveValue('bvopwasdf ');
  // Host start and reset keys.
  for (const key of ['Enter', 'Escape']) {
    await page.keyboard.down(key);
    await frames();
    expect(await snapshot(), key).toEqual(before);
    await page.keyboard.up(key);
  }
});

for (const viewport of [{ width: 640, height: 360 }, { width: 1280, height: 720 }]) {
  test(`eight longest aliases stay readable in lobby, match and results at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await enterLocalGame(page);
    await fillBots(page, 8);
    for (let slot = 1; slot <= 8; slot++) await card(page, `P${slot}`).locator('.hud-alias').fill('WWWWWWWWWWWW');

    /** Visible HUD texts must stay inside their card, unclipped and not on top of each other. */
    const layoutProblems = () => page.evaluate(() => {
      const problems: string[] = [];
      const visible = (element: Element) => element.getClientRects().length > 0;
      const overlap = (a: DOMRect, b: DOMRect) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1
        && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
      for (const node of Array.from(document.querySelectorAll<HTMLElement>('.hud-player')).filter(visible)) {
        const id = node.dataset.player;
        const box = node.getBoundingClientRect();
        const parts = Array.from(node.querySelectorAll<HTMLElement>(
          '.hud-name, .hud-score, .hud-health, .hud-character-select, .hud-slot-action, .hud-alias, .hud-ready')).filter(visible);
        for (const part of parts) {
          const rect = part.getBoundingClientRect();
          if (rect.left < box.left - 1 || rect.right > box.right + 1) problems.push(`${id} ${part.className} leaves its card`);
          if (!part.matches('input, select') && part.scrollWidth > part.clientWidth + 1 && part.clientWidth > 0) {
            problems.push(`${id} ${part.className} is clipped`);
          }
          if (parseFloat(getComputedStyle(part).fontSize) < 14 && part.matches('.hud-name, .hud-score, .hud-health')) {
            problems.push(`${id} ${part.className} is under 14px`);
          }
        }
        parts.forEach((a, i) => parts.slice(i + 1).forEach(b => {
          if (overlap(a.getBoundingClientRect(), b.getBoundingClientRect())) problems.push(`${id} ${a.className} overlaps ${b.className}`);
        }));
      }
      const status = document.getElementById('match-status')!.getBoundingClientRect();
      for (const selector of ['.mode-control', '#match-timer', '.hud-actions']) {
        if (overlap(status, document.querySelector(selector)!.getBoundingClientRect())) problems.push(`status overlaps ${selector}`);
      }
      const range = document.createRange();
      range.selectNodeContents(document.getElementById('match-status')!);
      if (range.getBoundingClientRect().right > status.right + 1) problems.push('status text overflows');
      return problems;
    });

    expect(await layoutProblems(), 'lobby').toEqual([]);
    await readyRoster(page, 8, 'P1');
    await page.locator('#start-match').click();
    await expect(card(page, 'P1').locator('.hud-score')).toBeVisible();
    expect(await layoutProblems(), 'match').toEqual([]);

    await playToResults(page);
    await page.keyboard.press('x'); // Skip the reveal animation.
    await expect(page.locator('#victory-reveal')).not.toHaveClass(/is-revealing/);
    expect(await layoutProblems(), 'results').toEqual([]);
    const panel = await page.evaluate(() => {
      const root = document.getElementById('victory-reveal')!;
      const box = root.getBoundingClientRect();
      const hudBottom = document.getElementById('fight-hud')!.getBoundingClientRect().bottom;
      const texts = Array.from(root.querySelectorAll<HTMLElement>('.victory-kicker, .victory-title, .victory-place, .victory-rest'));
      return {
        clipped: texts.filter(node => {
          const rect = node.getBoundingClientRect();
          return rect.left < box.left - 1 || rect.right > box.right + 1 || rect.top < box.top - 1 || rect.bottom > box.bottom + 1;
        }).map(node => node.className),
        coveredByHud: texts.filter(node => node.getBoundingClientRect().top < hudBottom - 1).map(node => node.className),
        insideViewport: box.left >= 0 && box.right <= window.innerWidth && box.bottom <= window.innerHeight,
      };
    });
    expect(panel).toEqual({ clipped: [], coveredByHud: [], insideViewport: true });
    await page.screenshot({ path: `artifacts/visual/local-alias-results-${viewport.width}.png`, animations: 'disabled' });
  });
}
