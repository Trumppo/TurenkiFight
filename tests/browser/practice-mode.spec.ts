import { expect, test, type Page } from '@playwright/test';
import { enterLocalGame } from './titleFlow';

/** PRACTICE-MODE: a local match against a chosen opponent, with no clock or score. */

const read = <T>(page: Page, expression: string) =>
  page.evaluate(`(() => { const scene = window.__turenkiGame.scene.getScene('StationScene'); return ${expression}; })()`) as Promise<T>;
/** Puts the player in punching distance, facing the opponent. */
// Walking there would depend on how fast a loaded machine ticks.
const stepUp = (page: Page) => read(page, `void (scene.practice.state.fighters[0].x = scene.practice.state.fighters[1].x - 20)`);
const held = (page: Page) => read<string>(page, `(scene.state.objects ?? []).map(o => o.kind + ':' + o.state + ':' + (o.holder ?? '')).join()`);

async function startPractice(page: Page): Promise<void> {
  await enterLocalGame(page, '/');
  await page.locator('#practice-match').click();
  await expect(page.locator('#practice-panel')).toBeVisible();
}

test('practice starts from the lobby with the move list, a chosen opponent and item, and returns', async ({ page }, info) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await startPractice(page);
  expect(await read(page, 'scene.state.phase')).toBe('fighting');
  await expect(page.locator('#match-timer')).toHaveText('∞');
  await expect(page.locator('#match-status')).toContainText('PRACTICE');
  await expect(page.locator('.hud-player:visible')).toHaveCount(2);
  await expect(page.locator('.hud-score:visible')).toHaveCount(0);
  await expect(page.locator('#lobby-actions')).toBeHidden();
  const moves = page.locator('#practice-moves li');
  await expect(moves).toHaveCount(8);
  await expect(moves.nth(2)).toContainText('F');
  await expect(moves.nth(6)).toContainText('F + SPACE');
  await expect(moves.nth(6)).toContainText('X + A');
  // The special move of the costume P1 wears, with its keys and pad buttons.
  await expect(moves.nth(7)).toContainText('SPECIAL: Takinpyörähdys (RED COAT)');
  await expect(moves.nth(7)).toContainText('G + SPACE');
  await expect(moves.nth(7)).toContainText('B + A');
  // The list is read while playing: it is on screen without scrolling.
  await expect(page.locator('#practice-panel')).toBeInViewport({ ratio: 1 });
  await expect(page.locator('#game canvas')).toBeInViewport({ ratio: 1 });
  // The canvas follows its frame when the panel takes room. As in the lobby,
  // Phaser fits it to the frame's outer size, so it may cover the 4 px border.
  await expect.poll(() => page.evaluate(() => {
    const frame = document.querySelector('#game')!.getBoundingClientRect();
    const canvas = document.querySelector('#game canvas')!.getBoundingClientRect();
    return Math.max(frame.left - canvas.left, canvas.right - frame.right, canvas.bottom - frame.bottom);
  })).toBeLessThanOrEqual(5);

  await page.locator('#practice-item').selectOption('racket');
  await expect.poll(() => held(page)).toBe('racket:held:P1');
  await page.locator('#practice-behaviour').selectOption('block');
  await expect.poll(() => read(page, `scene.state.fighters[1].guardFrames > 0`)).toBe(true);
  await page.screenshot({ path: info.outputPath('practice-1280x720.png') });

  await page.locator('#practice-behaviour').selectOption('bot');
  const startX = await read<number>(page, 'scene.state.fighters[1].x');
  await expect.poll(() => read<number>(page, 'scene.state.fighters[1].x'), { timeout: 20_000 }).not.toBe(startX);

  await page.locator('#practice-leave').click();
  await expect(page.locator('#practice-panel')).toBeHidden();
  await expect(page.locator('#lobby-actions')).toBeVisible();
  expect(await read(page, 'scene.state.phase')).toBe('lobby');
  // The lobby roster is the one practice was started from.
  expect(await read(page, `scene.state.fighters.map(f => f.id).join()`)).toBe('P1');
  await expect(page.locator('.hud-player:visible')).toHaveCount(8);
});

test('the keyboard fights, restarts and leaves practice', async ({ page }) => {
  await startPractice(page);
  const startX = await read<number>(page, 'scene.state.fighters[0].x');
  await page.keyboard.down('KeyD');
  await expect.poll(() => read<number>(page, 'scene.state.fighters[0].x')).toBeGreaterThan(startX + 10);
  await page.keyboard.up('KeyD');
  await stepUp(page);
  await page.keyboard.down('KeyF');
  await expect.poll(() => read<number>(page, 'scene.state.fighters[1].health'), { timeout: 20_000 }).toBeLessThan(100);
  await page.keyboard.up('KeyF');
  await expect.poll(() => read<number>(page, 'scene.state.fighters[1].health'), { timeout: 20_000 }).toBe(100);
  await page.keyboard.press('Enter', { delay: 120 });
  await expect.poll(() => read<number>(page, 'scene.state.fighters[0].x')).toBe(startX);
  await page.keyboard.press('KeyB', { delay: 120 });
  await expect(page.locator('#practice-behaviour')).toHaveValue('block');
  await page.keyboard.press('KeyV', { delay: 120 });
  await expect(page.locator('#practice-item')).toHaveValue('bottle');
  await page.keyboard.press('Escape', { delay: 120 });
  await expect(page.locator('#lobby-actions')).toBeVisible();
  expect(await read(page, 'scene.state.phase')).toBe('lobby');
});

test('a gamepad alone starts practice, changes it and leaves', async ({ page }) => {
  await page.addInitScript(() => {
    const down = new Set<number>();
    (window as any).__held = down;
    navigator.getGamepads = () => [{
      index: 0, id: 'test pad', connected: true, mapping: 'standard', axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 16 }, (_, button) => ({ pressed: down.has(button), value: down.has(button) ? 1 : 0 })),
    } as unknown as Gamepad];
  });
  const frames = () => page.evaluate(() => new Promise<void>(done => {
    requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => done())));
  }));
  const press = async (button: number) => {
    await frames();
    await page.evaluate(index => (window as any).__held.add(index), button);
    await frames();
    await page.evaluate(index => (window as any).__held.delete(index), button);
    await frames();
  };
  await enterLocalGame(page, '/');
  await page.locator('#practice-match').focus();
  await press(0);
  await expect(page.locator('#practice-panel')).toBeVisible();
  await press(4);
  await expect(page.locator('#practice-behaviour')).toHaveValue('block');
  await press(5);
  await expect(page.locator('#practice-item')).toHaveValue('bottle');
  await expect.poll(() => held(page)).toBe('bottle:held:P1');
  // The D-pad walks the fighter as the stick does.
  const startX = await read<number>(page, 'scene.state.fighters[0].x');
  await page.evaluate(() => (window as any).__held.add(15));
  await expect.poll(() => read<number>(page, 'scene.state.fighters[0].x')).toBeGreaterThan(startX + 10);
  await page.evaluate(() => (window as any).__held.delete(15));
  await press(8);
  await expect(page.locator('#lobby-actions')).toBeVisible();
  // The press that left did not also take a seat in the lobby.
  expect(await read(page, `scene.state.fighters.map(f => f.id).join()`)).toBe('P1');
});

for (const size of [{ width: 640, height: 360 }, { width: 390, height: 780 }]) {
  test(`practice fits ${size.width}x${size.height} without a sideways scroll`, async ({ page }, info) => {
    await page.setViewportSize(size);
    await startPractice(page);
    await expect(page.locator('#practice-moves li')).toHaveCount(8);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await expect(page.locator('#game canvas')).toBeInViewport();
    await page.screenshot({ path: info.outputPath(`practice-${size.width}x${size.height}.png`), fullPage: true });
  });
}
