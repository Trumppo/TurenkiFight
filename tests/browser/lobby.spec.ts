import { readyRoster } from './readyRoster';
import { test, expect } from '@playwright/test';

import { enterLocalGame } from './titleFlow';
test('lobby requires explicit joining, P1 host and two players', async ({ page }) => {
  await page.addInitScript(() => {
    const pad = {
      index: 0, connected: true, id: 'Unassigned gamepad', mapping: 'standard',
      axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 16 }, () => ({ pressed: false, touched: false, value: 0 })),
      timestamp: 0,
    };
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [pad] });
    (window as typeof window & { __testPad?: typeof pad }).__testPad = pad;
  });
  await enterLocalGame(page, '/');
  await expect(page.locator('#game canvas')).toBeVisible();
  const state = () => page.evaluate(() => {
    const game = (window as typeof window & {
      __turenkiGame?: { scene: { getScene: (key: string) => { state: { phase: string; fighters: unknown[] } } } }
    }).__turenkiGame!;
    const s = game.scene.getScene('StationScene').state;
    return { phase: s.phase, count: s.fighters.length };
  });
  await expect.poll(state).toEqual({ phase: 'lobby', count: 1 });
  await page.keyboard.down('Enter');
  await expect.poll(state).toEqual({ phase: 'lobby', count: 1 });
  await page.keyboard.up('Enter');
  await page.evaluate(() => {
    (window as typeof window & { __testPad?: { buttons: { pressed: boolean }[] } }).__testPad!.buttons[9].pressed = true;
  });
  await expect.poll(state).toEqual({ phase: 'lobby', count: 1 });
  await page.evaluate(() => {
    const buttons = (window as typeof window & { __testPad?: { buttons: { pressed: boolean }[] } }).__testPad!.buttons;
    buttons[9].pressed = false;
    buttons[8].pressed = true;
  });
  await expect.poll(state).toEqual({ phase: 'lobby', count: 2 });
  await page.waitForTimeout(80);
  expect(await state()).toEqual({ phase: 'lobby', count: 2 }); // Held Join must not duplicate.
  await page.evaluate(() => {
    const buttons = (window as typeof window & { __testPad?: { buttons: { pressed: boolean }[] } }).__testPad!.buttons;
    buttons[8].pressed = false;
    buttons[9].pressed = true;
  });
  await expect.poll(state).toEqual({ phase: 'lobby', count: 2 });
  await readyRoster(page, 2, 'P1', 'P2');
  await page.keyboard.down('Enter');
  await expect.poll(state).toEqual({ phase: 'countdown', count: 2 });
  await page.keyboard.up('Enter');
  await page.evaluate(async () => {
    const game = (window as typeof window & {
      __turenkiGame?: { scene: { getScene: (key: string) => { state: unknown } } }
    }).__turenkiGame!;
    const scene = game.scene.getScene('StationScene');
    const moduleUrl = '/src/game/simulation/step.ts';
    const simulation = await import(/* @vite-ignore */ moduleUrl);
    let s = scene.state as ReturnType<typeof simulation.createState>;
    for (let tick = 0; tick < simulation.COUNTDOWN_TICKS + simulation.MATCH_TICKS; tick++) s = simulation.step(s, []);
    scene.state = s;
  });
  await expect.poll(state).toEqual({ phase: 'results', count: 2 });
  await page.keyboard.down('Enter');
  await expect.poll(state).toEqual({ phase: 'countdown', count: 2 });
  await page.keyboard.up('Enter');
});
