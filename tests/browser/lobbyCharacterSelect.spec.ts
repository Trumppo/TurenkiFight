import { readyRoster } from './readyRoster';
import { test, expect, type Page } from '@playwright/test';

import { enterLocalGame } from './titleFlow';
import { PERSONAS } from '../../src/game/presentation/personas';
import { LOOK_IDS, LOOK_NAMES } from '../../src/game/session/playerIdentity';
type CharacterDiagnostics = {
  stateJson: string;
  p1Texture: string;
  p1Character: string;
  p1Name: string;
  activeCount: number;
  p5SelectorHidden: boolean;
  textureKeys: string[];
};

const diagnostics = (page: Page) => page.evaluate<CharacterDiagnostics>(() => {
  const game = (window as typeof window & {
    __turenkiGame?: { scene: { getScene: (key: string) => any } };
  }).__turenkiGame!;
  const scene = game.scene.getScene('StationScene');
  const p1Select = document.querySelector<HTMLSelectElement>('[data-player="P1"] .hud-character-select')!;
  const p5Select = document.querySelector<HTMLSelectElement>('[data-player="P5"] .hud-character-select')!;
  return {
    stateJson: JSON.stringify({ ...scene.state, tick: 0, events: [] }),
    p1Texture: scene.fighterSprites.get('P1')?.texture.key ?? '',
    p1Character: p1Select.value,
    p1Name: document.querySelector('[data-player="P1"] .hud-name')?.textContent ?? '',
    activeCount: scene.selectedPlayerCount,
    p5SelectorHidden: p5Select.hidden || !!p5Select.parentElement?.hidden,
    textureKeys: ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8'].map(id => `local-fighter-${id}-idle-0`)
      .filter(key => scene.textures.exists(key)),
  };
});

test('local character selection shows the type, leaves the lobby state alone and persists', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('turenkifight.playerCount', '8');
    if (localStorage.getItem('turenkifight.characterSelections') === null) {
      localStorage.removeItem('turenkifight.characterSelections');
    }
  });
  await enterLocalGame(page, '/');
  await expect(page.locator('[data-player="P1"] .hud-character-select')).toBeVisible();

  // A choice in the lobby changes only what is drawn; the type applies at match start.
  const before = await diagnostics(page);
  await page.locator('[data-player="P1"] .hud-character-select').selectOption('P5');
  await page.waitForTimeout(100); // allow draw
  const after = await diagnostics(page);
  expect(after.stateJson).toBe(before.stateJson); // simulation state unchanged
  expect(after.p1Texture).not.toBe(before.p1Texture); // presentation changed

  await page.locator('[data-player="P1"] .hud-character-select').selectOption('P6');
  await expect.poll(() => diagnostics(page)).toMatchObject({
    p1Character: 'P6',
    activeCount: 8,
  });
  const after2 = await diagnostics(page);
  // The sprite keeps animating while the browser test polls; assert the chosen
  // character's idle animation, not one timing-dependent animation frame.
  expect(after2.p1Texture).toMatch(/^sheet-fighter-P6-idle-\d+$/);
  expect(after2.stateJson).toBe(before.stateJson);
  await expect(page.locator('[data-player="P1"] .hud-character-select')).toHaveAttribute('aria-label', 'P1 character: KIOSK VENDOR, HEAVY type');
  expect(after2.textureKeys).toHaveLength(8);
  // The list is grouped by fighter type, and the lobby writes it under the fighter.
  await expect(page.locator('[data-player="P1"] optgroup[label="HEAVY"] option')).toHaveText(['P3', 'P6']);
  expect(await page.evaluate(() => {
    const scene = (window as any).__turenkiGame.scene.getScene('StationScene');
    return [scene.typeTags.get('P1').text, scene.typeTags.get('P1').visible];
  })).toEqual(['HEAVY', true]);

  await page.reload();
  await enterLocalGame(page);
  await expect(page.locator('[data-player="P1"] .hud-character-select')).toHaveValue('P6');
  await expect(page.locator('[data-player="P1"] .hud-character-select')).toHaveAttribute('aria-label', 'P1 character: KIOSK VENDOR, HEAVY type');
});

for (const viewport of [{ width: 640, height: 360 }, { width: 1280, height: 720 }]) {
  test(`fighter lines follow the choice at ${viewport.width}x${viewport.height} with eight seats`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.addInitScript(() => localStorage.setItem('turenkifight.playerCount', '8'));
    await enterLocalGame(page, '/');
    const line = page.locator('#lobby-persona');
    await expect(line).toHaveText(`P1 RED COAT: ${PERSONAS.P1}`);

    // Every costume, the longest name and line included, stays whole on screen.
    const select = page.locator('[data-player="P8"] .hud-character-select');
    await select.focus();
    for (const look of LOOK_IDS) {
      await select.selectOption(look);
      await expect(line).toHaveText(`P8 ${LOOK_NAMES[look]}: ${PERSONAS[look]}`);
      await expect(select).toHaveAccessibleDescription(PERSONAS[look]);
      expect(await line.evaluate(node => {
        const box = node.getBoundingClientRect();
        const stage = document.getElementById('game')!.getBoundingClientRect();
        const overlaps = (selector: string) => {
          const other = document.querySelector(selector)!.getBoundingClientRect();
          return box.left < other.right && other.left < box.right && box.top < other.bottom && other.top < box.bottom;
        };
        return {
          inStage: box.left >= stage.left && box.right <= stage.right && box.bottom <= stage.bottom,
          inWindow: box.bottom <= window.innerHeight,
          clipped: node.scrollWidth > node.clientWidth || node.scrollHeight > node.clientHeight,
          covers: ['#fight-hud', '#keyboard-editor'].filter(overlaps),
        };
      })).toEqual({ inStage: true, inWindow: true, clipped: false, covers: [] });
    }

    // The line follows the card in use, and each choice keeps its own description.
    await page.locator('[data-player="P3"] .hud-character-select').focus();
    await expect(line).toHaveText(`P3 RED HOOD: ${PERSONAS.P3}`);
    await expect(page.locator('[data-player="P1"] .hud-character-select')).toHaveAccessibleDescription(PERSONAS.P1);

    // A removed seat hands the line back to the host; the match hides it.
    await page.locator('#player-count').selectOption('1');
    await expect(line).toHaveText(`P1 RED COAT: ${PERSONAS.P1}`);
    await readyRoster(page, 1, 'P1');
    await page.locator('#start-match').click();
    await expect(line).toBeHidden();
  });
}

/** Where the line is, what it touches and whether all of its text is inside it. */
const lineLayout = (page: Page) => page.locator('#lobby-persona').evaluate(node => {
  const box = node.getBoundingClientRect();
  const range = document.createRange();
  range.selectNodeContents(node);
  const text = Array.from(range.getClientRects());
  const stage = document.getElementById('game')!.getBoundingClientRect();
  const canvas = document.querySelector('#game canvas')!.getBoundingClientRect();
  return {
    // Relative to the canvas, which a page scroll or re-centring moves as a whole.
    box: [box.x - canvas.x, box.y - canvas.y, box.width, box.height].map(Math.round),
    textInside: text.length > 0 && text.every(row => row.left >= box.left - 0.5 && row.right <= box.right + 0.5
      && row.top >= box.top - 0.5 && row.bottom <= box.bottom + 0.5),
    clipped: node.scrollWidth > node.clientWidth || node.scrollHeight > node.clientHeight,
    inStage: box.left >= stage.left && box.right <= stage.right && box.top >= stage.top
      && box.bottom <= Math.min(stage.bottom, window.innerHeight),
    covers: ['#fight-hud', '#keyboard-editor > summary', '.keyboard-editor-panel'].filter(selector => {
      const other = document.querySelector(selector)!.getBoundingClientRect();
      return other.width > 0 && box.left < other.right && other.left < box.right
        && box.top < other.bottom && other.top < box.bottom;
    }),
  };
});
const wholeLine = { textInside: true, clipped: false, inStage: true, covers: [] };

for (const viewport of [{ width: 640, height: 360 }, { width: 1280, height: 720 }]) {
  test(`the open KEYS panel leaves the fighter line readable at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.addInitScript(() => localStorage.setItem('turenkifight.playerCount', '8'));
    await enterLocalGame(page, '/');
    const line = page.locator('#lobby-persona');
    const select = page.locator('[data-player="P1"] .hud-character-select');
    await expect(line).toHaveText(`P1 RED COAT: ${PERSONAS.P1}`);
    const before = await diagnostics(page);
    const closed = await lineLayout(page);
    expect(closed).toMatchObject(wholeLine);
    const cards = () => page.locator('#player-hud .hud-player').evaluateAll(nodes => nodes.map(node => {
      const box = node.getBoundingClientRect();
      return [box.x, box.y, box.width, box.height].map(Math.round);
    }));
    const closedCards = await cards();
    expect(closedCards).toHaveLength(8);

    await page.locator('#keyboard-editor > summary').click();
    await expect(page.locator('.keyboard-editor-panel')).toBeVisible();
    expect(await cards()).toEqual(closedCards);
    for (const look of LOOK_IDS) {
      await select.selectOption(look);
      await expect(line).toHaveText(`P1 ${LOOK_NAMES[look]}: ${PERSONAS[look]}`);
      await expect(select).toHaveAccessibleDescription(PERSONAS[look]);
      expect(await lineLayout(page)).toMatchObject(wholeLine);
    }

    // The editor keeps working: another slot, a key capture and its cancel.
    await page.locator('#keyboard-slot').selectOption('P2');
    const binding = page.locator('.keyboard-binding').first();
    await binding.click();
    await page.keyboard.press('Escape');
    await expect(page.locator('#keyboard-editor')).toHaveAttribute('open', '');
    expect(await lineLayout(page)).toMatchObject(wholeLine);

    await select.selectOption('P1');
    await page.locator('#keyboard-editor > summary').click();
    await expect(page.locator('.keyboard-editor-panel')).toBeHidden();
    // The pointer is left where the panel was, over a card the line would follow.
    await page.mouse.move(2, viewport.height - 2);
    await select.focus();
    await expect(line).toHaveText(`P1 RED COAT: ${PERSONAS.P1}`);
    expect(await lineLayout(page)).toEqual(closed);
    expect((await diagnostics(page)).stateJson).toBe(before.stateJson);
  });
}

test('a stale stored costume keeps the default fighter and its line', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('turenkifight.characterSelections', '{"P1":"<img src=x>"}'));
  await enterLocalGame(page, '/');
  await expect(page.locator('#lobby-persona')).toHaveText(`P1 RED COAT: ${PERSONAS.P1}`);
});

test('character selectors follow the active player-count boundary', async ({ page }) => {
  await enterLocalGame(page, '/');
  await page.locator('#player-count').selectOption('4');
  await expect(page.locator('[data-player="P4"] .hud-character-select')).toBeVisible();
  await expect(page.locator('[data-player="P5"] .hud-character-select')).toBeHidden();
  await expect.poll(() => diagnostics(page)).toMatchObject({ activeCount: 4, p5SelectorHidden: true });

  await page.locator('[data-player="P1"] .hud-character-select').selectOption('P8');
  await page.locator('#player-count').selectOption('1');
  await readyRoster(page, 1, 'P1');
  await page.locator('#start-match').click();
  await expect.poll(() => page.evaluate(() => {
    const game = (window as typeof window & { __turenkiGame?: { scene: { getScene: (key: string) => any } } }).__turenkiGame!;
    return game.scene.getScene('StationScene').state.phase;
  })).toBe('countdown');
  await expect(page.locator('[data-player="P1"] .hud-character-select')).toBeDisabled();
  // The type labels belong to the lobby; P1 wears the P8 costume, so the match
  // gives that fighter its fast type.
  expect(await page.evaluate(() => {
    const game = (window as typeof window & { __turenkiGame?: { scene: { getScene: (key: string) => any } } }).__turenkiGame!;
    const scene = game.scene.getScene('StationScene');
    return [scene.state.fighters[0].archetype, scene.typeTags.get('P1').visible];
  })).toEqual(['fast', false]);
});
