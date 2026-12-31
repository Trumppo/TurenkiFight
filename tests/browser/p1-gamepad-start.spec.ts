import { readyRoster } from './readyRoster';
import { test, expect } from '@playwright/test';

import { enterLocalGame } from './titleFlow';
test('P1 explicitly binds an unassigned gamepad Start; nonhost cannot start; reconnect requires explicit host Start', async ({ page }) => {
  await page.addInitScript(() => {
    const pads = Array.from({ length: 4 }, (_, index) => ({
      index, connected: true, id: 'QA pad ' + index, mapping: 'standard',
      axes: [0, 0, 0, 0], buttons: Array.from({ length: 16 }, () => ({ pressed: false, touched: false, value: 0 })),
      timestamp: 0,
    }));
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => pads.map(p => p.connected ? p : null) });
    (window as typeof window & { __qaPads?: typeof pads }).__qaPads = pads;
  });
  await enterLocalGame(page, '/');
  await expect(page.locator('#game canvas')).toBeVisible();
  const inspect = () => page.evaluate(() => {
    const scene = (window as typeof window & {
      __turenkiGame?: { scene: { getScene: (name: string) => {
        state: { phase: string; fighters: { id: string }[] };
        gamepadSlots: Map<number, string>;
      } } };
    }).__turenkiGame!.scene.getScene('StationScene');
    return { phase: scene.state.phase, roster: scene.state.fighters.map(f => f.id), slots: [...scene.gamepadSlots.entries()] };
  });
  const button = async (index: number, buttonIndex: number, pressed: boolean) =>
    page.evaluate(({ index, buttonIndex, pressed }) => {
      (window as typeof window & { __qaPads?: { buttons: { pressed: boolean }[] }[] }).__qaPads![index].buttons[buttonIndex].pressed = pressed;
    }, { index, buttonIndex, pressed });

  expect((await inspect()).roster).toEqual(['P1']);
  await button(0, 9, true);
  await expect.poll(async () => (await inspect()).phase).toBe('lobby');
  expect((await inspect()).slots).toEqual([]);
  await button(0, 9, false);

  // The keyboard explicitly joins P2; pads 1 and 2 join P3/P4.
  await page.keyboard.down('Shift');
  await expect.poll(async () => (await inspect()).roster).toEqual(['P1', 'P2']);
  await page.keyboard.up('Shift');
  await button(1, 8, true);
  await expect.poll(async () => (await inspect()).roster).toEqual(['P1', 'P2', 'P3']);
  await button(1, 8, false);
  await button(2, 8, true);
  await expect.poll(async () => (await inspect()).roster).toEqual(['P1', 'P2', 'P3', 'P4']);
  await button(2, 8, false);

  await readyRoster(page, 4, 'P1', 'P2', 'P3', 'P4');
  await button(1, 9, true); // P3 is not the host.
  await expect.poll(async () => (await inspect()).phase).toBe('lobby');
  await button(1, 9, false);
  await button(0, 9, true); // Unassigned pad explicitly claims P1 and starts.
  await expect.poll(async () => (await inspect()).phase).toBe('countdown');
  expect((await inspect()).slots).toEqual([[1, 'P3'], [2, 'P4'], [0, 'P1']]);
  await button(0, 9, false);
  const result = await page.evaluate(async () => {
    const scene = (window as typeof window & {
      __turenkiGame?: { scene: { getScene: (name: string) => { state: unknown } } };
    }).__turenkiGame!.scene.getScene('StationScene');
    const moduleUrl = '/src/game/simulation/step.ts';
    const sim = await import(/* @vite-ignore */ moduleUrl);
    let state = scene.state as ReturnType<typeof sim.createState>;
    for (let i = 0; i < sim.COUNTDOWN_TICKS + sim.MATCH_TICKS; i++) state = sim.step(state, []);
    scene.state = state;
    return state.phase;
  });
  expect(result).toBe('results');

  // Disconnect releases the active binding. If the browser preserves the
  // identity, reconnect restores P1 but still requires an explicit Start to
  // begin the rematch.
  await page.evaluate(() => {
    (window as typeof window & { __qaPads?: { connected: boolean }[] }).__qaPads![0].connected = false;
  });
  await expect.poll(async () => (await inspect()).slots).not.toContainEqual([0, 'P1']);
  await page.evaluate(() => {
    (window as typeof window & { __qaPads?: { connected: boolean }[] }).__qaPads![0].connected = true;
  });
  await expect.poll(async () => (await inspect()).slots).toContainEqual([0, 'P1']);
  expect((await inspect()).phase).toBe('results');
  await button(0, 9, true);
  await expect.poll(async () => (await inspect()).phase).toBe('countdown');
  expect((await inspect()).slots).toContainEqual([0, 'P1']);
  expect((await inspect()).roster).toEqual(['P1', 'P2', 'P3', 'P4']);
  await button(0, 9, false);
});

test('P1 host Start pauses and resumes countdown and fight once per press; others do not', async ({ page }) => {
  await page.addInitScript(() => {
    const pads = Array.from({ length: 2 }, (_, index) => ({
      index, connected: true, id: 'QA pad ' + index, mapping: 'standard',
      axes: [0, 0, 0, 0], buttons: Array.from({ length: 16 }, () => ({ pressed: false, touched: false, value: 0 })),
      timestamp: 0,
    }));
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => pads.map(p => p.connected ? p : null) });
    (window as any).__qaPads = pads;
  });
  await enterLocalGame(page, '/');
  const inspect = () => page.evaluate(() => {
    const scene = (window as any).__turenkiGame.scene.getScene('StationScene');
    return {
      phase: scene.state.phase as string, tick: scene.state.tick as number, paused: scene.paused as boolean,
      slots: [...scene.gamepadSlots.entries()] as [number, string][],
    };
  });
  const set = (index: number, values: { start?: boolean; view?: boolean; connected?: boolean }) =>
    page.evaluate(({ index, values }) => {
      const pad = (window as any).__qaPads[index];
      if (values.start !== undefined) pad.buttons[9].pressed = values.start;
      if (values.view !== undefined) pad.buttons[8].pressed = values.view;
      if (values.connected !== undefined) pad.connected = values.connected;
    }, { index, values });
  // Lets the scene read the pads a few times; a slow machine only takes longer.
  const frames = async () => {
    const from = await page.evaluate(() => (window as any).__turenkiGame.loop.frame as number);
    await page.waitForFunction(target => (window as any).__turenkiGame.loop.frame >= target, from + 4);
  };
  const press = async (index: number) => { await set(index, { start: true }); await frames(); };
  const release = async (index: number) => { await set(index, { start: false }); await frames(); };
  const expectFrozen = async () => {
    const before = await inspect();
    expect(before.paused).toBe(true);
    await frames();
    expect(await inspect()).toEqual(before);
    return before;
  };

  await set(1, { view: true });
  await expect.poll(async () => (await inspect()).slots).toEqual([[1, 'P2']]);
  await set(1, { view: false });
  await readyRoster(page, 2, 'P1', 'P2');

  // The press that claims P1 and starts the match does not also pause it, however long it is held.
  await press(0);
  await expect.poll(async () => (await inspect()).phase).toBe('countdown');
  await frames();
  expect((await inspect()).paused).toBe(false);
  await release(0);

  // Countdown.
  await press(0);
  expect((await expectFrozen()).phase).toBe('countdown'); // Still held: no flicker.
  await expect(page.locator('#match-status')).toContainText('PAUSED');
  await release(0);
  await expectFrozen();
  await press(0);
  await expect.poll(async () => (await inspect()).paused).toBe(false);
  await frames();
  expect((await inspect()).paused).toBe(false);
  await release(0);

  // Fight.
  await expect.poll(async () => (await inspect()).phase, { timeout: 20_000 }).toBe('fighting');
  await press(1); // P2 is not the host.
  expect((await inspect()).paused).toBe(false);
  await release(1);
  await press(0);
  expect((await expectFrozen()).phase).toBe('fighting');
  await release(0);
  await press(1);
  await expectFrozen();
  await release(1);

  // Keyboard P and the pad share one pause.
  await page.keyboard.press('p');
  await expect.poll(async () => (await inspect()).paused).toBe(false);
  await page.keyboard.press('p');
  await expect.poll(async () => (await inspect()).paused).toBe(true);
  await press(0);
  await expect.poll(async () => (await inspect()).paused).toBe(false);
  await release(0);

  // A window blur, or a pad that returns with Start already down, is not a press.
  await press(0);
  await expectFrozen();
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await expectFrozen();
  await set(0, { connected: false });
  await expect.poll(async () => (await inspect()).slots).toEqual([[1, 'P2']]);
  await set(0, { connected: true });
  await expect.poll(async () => (await inspect()).slots).toContainEqual([0, 'P1']);
  await frames();
  await expectFrozen();
  await release(0);
  await press(0);
  await expect.poll(async () => (await inspect()).paused).toBe(false);
  await release(0);
  const resumed = await inspect();
  await expect.poll(async () => (await inspect()).tick).toBeGreaterThan(resumed.tick);
});
