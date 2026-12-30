import { expect, test, type Page } from '@playwright/test';
import { startMatchServer, type MatchServerHandle } from '../../server/ws/matchServer';
import { openNodeSession } from '../../server/ws/nodeWsClient';
import { GUARD_TICKS } from '../../src/game/simulation/closeCombat';
import { MOVES } from '../../src/game/simulation/step';
import type { GameState } from '../../src/game/simulation/types';
import { endCountdown, endMatch, walkIntoReach } from './serverClock';

/**
 * What the local game has and online must too: a gamepad plays the match, combat
 * is audible, a clicked audio control does not swallow the game keys, a win is
 * celebrated and wave enemies are marked. A form field in use silences the pad.
 */

type Bridge = {
  state: string;
  audioDiagnostics(): { state: string; cueCounts: Record<string, number> };
};

const bridge = <T>(page: Page, read: 'state' | 'cues'): Promise<T> => page.evaluate(read => {
  const api = (window as typeof window & { __turenkiOnline?: Bridge }).__turenkiOnline;
  return (read === 'state' ? api?.state : api?.audioDiagnostics().cueCounts) as never;
}, read);

/** A standard-mapping pad the test can press. */
async function addPad(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const pad = {
      index: 0, id: 'QA pad', connected: true, mapping: 'standard', axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 16 }, () => ({ pressed: false })),
    };
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [pad] });
    (window as typeof window & { __pad?: typeof pad }).__pad = pad;
  });
}

const button = (page: Page, index: number, pressed: boolean) => page.evaluate(({ index, pressed }) => {
  (window as unknown as { __pad: { buttons: { pressed: boolean }[] } }).__pad.buttons[index]!.pressed = pressed;
}, { index, pressed });

const stick = (page: Page, x: number, y = 0) => page.evaluate(({ x, y }) => {
  (window as unknown as { __pad: { axes: number[] } }).__pad.axes.splice(0, 2, x, y);
}, { x, y });

let server: MatchServerHandle;

/** Animation frames the page has drawn, so its per-frame pad poll has run. */
const frames = (page: Page) => page.evaluate(() => new Promise<void>(resolve => {
  requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
}));

/** Waits for the server to simulate this many more ticks. */
async function ticks(count: number): Promise<void> {
  const from = server.room.snapshot().state.tick;
  // Measured in ticks, so only the test's own timeout bounds it.
  await expect.poll(() => server.room.snapshot().state.tick, { timeout: 0 }).toBeGreaterThanOrEqual(from + count);
}

const start = (startMode: 'auto' | 'manual'): Promise<MatchServerHandle> => startMatchServer({
  host: '127.0.0.1', port: 0, playerIds: ['P1', 'P2'], startMode, snapshotHz: 20, startDelayMs: 50, firstTickDelayMs: 50,
});


test.afterEach(async () => {
  await server.close();
});

test('a gamepad plays the match, its hit is heard and a clicked mute keeps the keys working', async ({ page, context }) => {
  // Two rendering pages and a real walk across the arena.
  test.setTimeout(60_000);
  server = await start('auto');
  const other = await context.newPage();
  await addPad(page);
  const query = `?server=${encodeURIComponent(server.url!)}&player=`;
  await page.goto(`/online.html${query}P1`);
  await expect.poll(() => bridge(page, 'state')).toBe('joined');
  await other.goto(`/online.html${query}P2`);
  await expect.poll(() => bridge(page, 'state'), { timeout: 10_000 }).toBe('running');
  endCountdown(server);
  await page.bringToFront();

  const fighter = (id: string) => server.room.snapshot().state.fighters.find(item => item.id === id)!;
  // A click unlocks audio and must leave no control focused.
  await page.locator('#audio-mute').click();
  await page.locator('#audio-mute').click();
  await expect(page.locator('#audio-mute')).not.toBeFocused();

  const startX = fighter('P1').x;
  await page.keyboard.down('d');
  await expect.poll(() => fighter('P1').x).toBeGreaterThan(startX + 5);
  await page.keyboard.up('d');

  // The stick walks into reach, on both axes, and the X button punches.
  const room = server.room as unknown as { state: GameState };
  const live = (id: string) => room.state.fighters.find(item => item.id === id)!;
  // Both axes have to be walked: the opponent spawns further off and deeper.
  expect(live('P2').x - live('P1').x).toBeGreaterThan(MOVES.punch.reach);
  expect(live('P2').y - live('P1').y).toBeGreaterThan(MOVES.punch.depth);
  await walkIntoReach(server, 'P2', MOVES.punch.reach - 2, (x, y) => stick(page, x, y));
  expect(live('P2').hitsReceived).toBe(0);
  await button(page, 2, true);
  await expect.poll(() => live('P1').previousButtons, { intervals: [20], timeout: 0 }).toContain('punch');
  await button(page, 2, false);
  await expect.poll(() => live('P2').hitsReceived, { timeout: 0 }).toBeGreaterThan(0);
  await expect.poll(async () => (await bridge<Record<string, number>>(page, 'cues')).hit ?? 0).toBeGreaterThan(0);
  // Delivered once: as many hit sounds as hits, however many frames draw them.
  await ticks(12);
  await frames(page);
  expect((await bridge<Record<string, number>>(page, 'cues')).hit).toBe(live('P2').hitsReceived);
});

test('the D-pad walks the own fighter online', async ({ page }) => {
  server = await start('auto');
  await addPad(page);
  await page.goto(`/online.html?server=${encodeURIComponent(server.url!)}&player=P1`);
  await expect.poll(() => bridge(page, 'state')).toBe('joined');
  const peer = await openNodeSession({ url: server.url!, handlers: {} });
  peer.client.join(['P2']);
  try {
    await expect.poll(() => bridge(page, 'state'), { timeout: 10_000 }).toBe('running');
    endCountdown(server);
    const fighter = () => server.room.snapshot().state.fighters.find(item => item.id === 'P1')!;
    const startX = fighter().x;
    await button(page, 15, true);
    await expect.poll(() => fighter().x).toBeGreaterThan(startX + 5);
    await button(page, 15, false);
  } finally {
    peer.close();
  }
});

test('a blocked punch is heard once, though its push is drawn over several frames', async ({ page }) => {
  server = await start('auto');
  await addPad(page);
  await page.goto(`/online.html?server=${encodeURIComponent(server.url!)}&player=P1`);
  await expect.poll(() => bridge(page, 'state')).toBe('joined');
  const peer = await openNodeSession({ url: server.url!, handlers: {} });
  peer.client.join(['P2']);
  try {
    await expect.poll(() => bridge(page, 'state'), { timeout: 10_000 }).toBe('running');
    endCountdown(server);
    const room = server.room as unknown as { state: GameState };
    const live = (id: string) => room.state.fighters.find(item => item.id === id)!;
    const blocks = async () => (await bridge<Record<string, number>>(page, 'cues')).block ?? 0;
    // P2 is placed before the guard goes up: a guarding fighter that moves reads as pushed back.
    await ticks(3);
    live('P2').x = live('P1').x + 10;
    live('P2').y = live('P1').y;
    await ticks(12);
    const stepOnce = server.room.stepOnce.bind(server.room);
    server.room.stepOnce = () => {
      live('P2').guardFrames = GUARD_TICKS;
      return stepOnce();
    };
    await ticks(12);
    const guardedX = live('P2').x;
    await button(page, 2, true);
    await expect.poll(() => live('P2').x, { intervals: [20], timeout: 0 }).toBeGreaterThan(guardedX);
    await button(page, 2, false);
    await expect.poll(blocks, { timeout: 0 }).toBeGreaterThan(0);
    await ticks(30);
    await frames(page);
    expect(await blocks()).toBe(1);
  } finally {
    peer.close();
  }
});

test('gamepad Start readies up and starts the room', async ({ page, context }) => {
  server = await start('manual');
  const other = await context.newPage();
  await addPad(page);
  await page.goto(`/online.html?action=create`);
  await page.locator('#server-url').fill(server.url!);
  await page.locator('#player-slot').selectOption('P1');
  await page.locator('#room-player-count').selectOption('2');
  await page.locator('#online-connect').click();
  await expect(page.locator('#online-ready')).toBeEnabled();
  await other.goto(`/online.html?server=${encodeURIComponent(server.url!)}&player=P2`);
  await other.locator('#online-ready').click();

  await page.bringToFront();
  // Start is held until the page has acted on it, however slowly it draws.
  await button(page, 9, true);
  await expect(page.locator('#online-ready')).toBeDisabled();
  await button(page, 9, false);
  await frames(page);
  await expect(page.locator('#online-host-start')).toBeEnabled();
  await button(page, 9, true);
  await expect.poll(() => bridge(page, 'state'), { timeout: 10_000 }).toBe('running');
  await button(page, 9, false);
});

test('a gamepad moves and attacks nothing while a form field is active', async ({ page, context }) => {
  server = await start('auto');
  const other = await context.newPage();
  await addPad(page);
  const query = `?server=${encodeURIComponent(server.url!)}&player=`;
  await page.goto(`/online.html${query}P1`);
  await expect.poll(() => bridge(page, 'state')).toBe('joined');
  await other.goto(`/online.html${query}P2`);
  await expect.poll(() => bridge(page, 'state'), { timeout: 10_000 }).toBe('running');
  endCountdown(server);
  await page.bringToFront();

  const fighter = () => server.room.snapshot().state.fighters.find(item => item.id === 'P1')!;
  const startX = fighter().x;
  await stick(page, 1);
  await expect.poll(() => fighter().x).toBeGreaterThan(startX + 5);

  // The stick stays held: entering the field must let go of it.
  await page.locator('#audio-volume').focus();
  await frames(page);
  // Standing still once the input already on its way has been played.
  await expect.poll(async () => {
    const x = fighter().x;
    await ticks(12);
    return fighter().x - x;
  }).toBe(0);
  // Room to walk on, however far the fighter got before the field was entered.
  (server.room as unknown as { state: GameState }).state.fighters.find(item => item.id === 'P1')!.x = startX;
  const stoppedX = startX;
  await button(page, 2, true);
  await frames(page);
  await ticks(20);
  expect(fighter().x).toBe(stoppedX);
  expect(fighter().attackMove).toBeNull();
  expect(fighter().previousButtons).toEqual([]);
  await button(page, 2, false);

  await page.locator('#audio-volume').blur();
  await expect.poll(() => fighter().x).toBeGreaterThan(stoppedX + 5);
  await stick(page, 0);
});

test('gamepad Start does nothing from a form field, nor when a held Start leaves it', async ({ page, context }) => {
  server = await start('manual');
  const other = await context.newPage();
  await addPad(page);
  await page.goto(`/online.html?server=${encodeURIComponent(server.url!)}&player=P1`);
  await expect(page.locator('#online-ready')).toBeEnabled();
  await other.goto(`/online.html?server=${encodeURIComponent(server.url!)}&player=P2`);
  await expect.poll(() => bridge(other, 'state')).toBe('joined');
  await page.bringToFront();
  const hold = async (pressed: boolean): Promise<void> => {
    await button(page, 9, pressed);
    await frames(page);
  };

  for (const field of ['#identity-name', '#identity-look']) {
    await page.locator(field).focus();
    await hold(true);
    await expect(page.locator('#online-ready')).toBeEnabled();
    await page.locator(field).blur();
    await frames(page);
    await expect(page.locator('#online-ready')).toBeEnabled();
    await hold(false);
  }

  // A new press outside the fields works again.
  await hold(true);
  await expect(page.locator('#online-ready')).toBeDisabled();
});

test('a dropdown chosen with the mouse releases focus, one used with the keyboard keeps it', async ({ page }) => {
  server = await start('manual');
  await addPad(page);
  await page.goto(`/online.html?server=${encodeURIComponent(server.url!)}&player=P1`);
  await expect(page.locator('#online-ready')).toBeEnabled();
  const look = page.locator('#identity-look');

  await look.focus();
  await page.keyboard.press('ArrowDown');
  await expect(look).not.toHaveValue('');
  await expect(look).toBeFocused();
  await look.blur();

  // A real click opens the list; the choice itself arrives as a change.
  await look.click();
  await look.selectOption({ index: 3 });
  await expect(look).not.toBeFocused();
  await button(page, 9, true);
  await expect(page.locator('#online-ready')).toBeDisabled();
});

test('a finished match plays the victory fanfare once', async ({ page }) => {
  server = await start('auto');
  await page.goto(`/online.html?server=${encodeURIComponent(server.url!)}&player=P1`);
  await expect.poll(() => bridge(page, 'state')).toBe('joined');
  const peer = await openNodeSession({ url: server.url!, handlers: {} });
  peer.client.join(['P2']);
  try {
    await expect.poll(() => bridge(page, 'state'), { timeout: 10_000 }).toBe('running');
    await page.locator('#audio-mute').click();
    await page.locator('#audio-mute').click();
    // Ending during the countdown would skip the fight the fanfare belongs to,
    // so the page has to have seen it begin.
    const cues = () => bridge<Record<string, number>>(page, 'cues');
    await expect.poll(async () => (await cues())['match-start'], { timeout: 20_000 }).toBe(1);
    // Shorten the real match to its last tick and give it a winner.
    const room = server.room as unknown as { state: { remainingTicks: number; fighters: { score: number }[] } };
    room.state.fighters[0]!.score = 100;
    room.state.remainingTicks = 1;
    await expect(page.locator('#online-result')).toBeVisible({ timeout: 10_000 });
    await expect.poll(async () => (await cues()).victory).toBe(1);
    // Repeated draws of the finished match must not repeat it.
    await frames(page);
    await page.waitForTimeout(300);
    expect(await cues()).toMatchObject({ victory: 1, 'match-end': 1, 'match-start': 1 });
  } finally {
    peer.close();
  }
});

test('gamepad Start on the result card starts the rematch', async ({ page }) => {
  server = await startMatchServer({
    host: '127.0.0.1', port: 0, playerIds: ['P1', 'P2'], snapshotHz: 20, startDelayMs: 50, firstTickDelayMs: 50,
    allowRematch: true,
  });
  await addPad(page);
  await page.goto(`/online.html?server=${encodeURIComponent(server.url!)}&player=P1`);
  await expect.poll(() => bridge(page, 'state')).toBe('joined');
  const peer = await openNodeSession({ url: server.url!, handlers: {} });
  peer.client.join(['P2']);
  try {
    await expect.poll(() => bridge(page, 'state'), { timeout: 10_000 }).toBe('running');
    endMatch(server);
    await expect(page.locator('#online-result')).toBeVisible({ timeout: 10_000 });

    await button(page, 9, true);
    await expect.poll(() => server.room.matchIdValue, { timeout: 10_000 }).toBe(2);
    await button(page, 9, false);
    await expect(page.locator('#online-result')).toBeHidden({ timeout: 10_000 });
  } finally {
    peer.close();
  }
});

test('the online HUD marks wave enemies as the local one does', async ({ page }) => {
  await page.goto('/online.html');
  await page.waitForFunction(() => !!(window as unknown as { __turenkiOnlineScene?: unknown }).__turenkiOnlineScene);
  const names = await page.evaluate(async () => {
    const moduleUrl = '/src/game/simulation/step.ts';
    const { createState } = await import(/* @vite-ignore */ moduleUrl);
    const state = createState({
      ids: ['P1', 'P2'], phase: 'fighting', mode: 'wave', teams: { P1: 'players', P2: 'enemies' },
    });
    // Read in the same task: the next frame redraws from the (absent) connection.
    (window as unknown as { __turenkiOnline: { renderHudSnapshotForTest(state: unknown): void } })
      .__turenkiOnline.renderHudSnapshotForTest(state);
    return ['P1', 'P2'].map(id => document.querySelector(`.hud-player[data-player="${id}"] .hud-name`)!.textContent);
  });
  expect(names).toEqual(['P1', 'P2 ENEMY']);
});
