/**
 * ARENA-EVENTS-N4: the Arena events option changes the match that is played,
 * and in an online room a change by the creator takes READY back and shows to
 * the others. Writes screenshots to artifacts/screenshots/n4-switch-*.
 */
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { startLanHost } from '../../server/lan/lanHost';
import { ONLINE_CONNECT_TIMEOUT_MS } from '../../src/game/networking/onlineMatchController';
import type { MatchServerHandle } from '../../server/ws/matchServer';
import { ARENA_RULES, hazardActiveStart, hazardWarningStart } from '../../src/game/simulation/arenas';
import { readyRoster } from './readyRoster';
import { enterLocalGame } from './titleFlow';

const hazard = ARENA_RULES.station.hazard!;
const inBand = (hazard.band.minY + hazard.band.maxY) / 2;
const clear = hazard.band.maxY + 30;

const scene = (page: Page) => page.evaluate(() => {
  const live = (window as any).__turenkiGame.scene.getScene('StationScene');
  return {
    phase: live.state.phase as string,
    tick: live.state.tick as number,
    hazards: live.state.hazards as false | undefined,
    health: live.state.fighters.map((fighter: { health: number }) => fighter.health) as number[],
    telegraph: live.arenaTelegraph.diagnostics() as { phase: string; bandVisible: boolean },
  };
});

/** Runs the scene's own update loop until the match has reached `tick`. */
const runTo = (page: Page, tick: number) => page.evaluate((target) => {
  const live = (window as any).__turenkiGame.scene.getScene('StationScene');
  for (let i = 0; live.state.tick < target; i += 1) {
    if (i > 2000) throw new Error(`Stuck at tick ${live.state.tick} in ${live.state.phase}`);
    live.update(0, Math.min(250, (target - live.state.tick) * 1000 / 60 + 0.01));
  }
}, tick);

for (const choice of ['on', 'off'] as const) {
  test(`local match with arena events ${choice}: a fighter in the train's way ${choice === 'on' ? 'is hurt' : 'is not touched'}`,
    async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', error => errors.push(error.message));
      await enterLocalGame(page, '/');
      await page.selectOption('#match-events', choice);
      // A second person on the keyboard: nobody moves or hits anybody.
      await page.keyboard.down('Shift');
      await expect.poll(() => page.evaluate(() =>
        (window as any).__turenkiGame.scene.getScene('StationScene').state.fighters.length)).toBe(2);
      await page.keyboard.up('Shift');
      await readyRoster(page, 2, 'P1', 'P2');
      await page.click('#start-match');
      await expect.poll(async () => (await scene(page)).phase).not.toBe('lobby');
      // From here on the test drives the scene's update itself.
      await page.evaluate(() => (window as any).__turenkiGame.scene.getScene('StationScene').scene.pause());
      await runTo(page, 200);
      const started = await scene(page);
      expect(started).toMatchObject({ phase: 'fighting', hazards: choice === 'on' ? undefined : false, health: [100, 100] });

      // Skip the quiet time: put P1 where the train passes and go on from just before the warning.
      await page.evaluate(({ tick, inBand, clear }) => {
        const live = (window as any).__turenkiGame.scene.getScene('StationScene');
        live.state.tick = tick;
        Object.assign(live.state.fighters[0], { x: 120, y: inBand });
        Object.assign(live.state.fighters[1], { x: 300, y: clear });
      }, { tick: hazardWarningStart(hazard) - 10, inBand, clear });
      await runTo(page, hazardWarningStart(hazard) + 60);
      const warned = await scene(page);
      expect(warned.telegraph.phase).toBe(choice === 'on' ? 'warning' : 'idle');
      expect(warned.telegraph.bandVisible).toBe(choice === 'on');
      expect(warned.health).toEqual([100, 100]);

      await runTo(page, hazardActiveStart(hazard) + 60);
      await mkdir('artifacts/screenshots', { recursive: true });
      await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      await page.locator('#game canvas').screenshot({ path: `artifacts/screenshots/n4-switch-local-${choice}.png` });

      await runTo(page, hazard.periodTicks + 10);
      expect((await scene(page)).health).toEqual(choice === 'on' ? [80, 100] : [100, 100]);
      expect(errors).toEqual([]);
    });
}

test.describe('online room', () => {
  let output: string;
  let server: MatchServerHandle;

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    output = await mkdtemp(join(tmpdir(), 'turenki-events-dist-'));
    execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--outDir', output, '--emptyOutDir'], {
      stdio: 'pipe',
    });
    server = await startLanHost(output, { host: '127.0.0.1', port: 0 });
  });

  test.afterAll(async () => {
    await server?.close();
    if (output) await rm(output, { recursive: true, force: true });
  });

  const LINK = { timeout: ONLINE_CONNECT_TIMEOUT_MS };

  async function openRoomForm(page: Page, action: 'CREATE ROOM' | 'JOIN ROOM'): Promise<void> {
    await page.goto(`http://127.0.0.1:${server.port}/`);
    await page.getByRole('button', { name: 'ONLINE' }).click();
    await page.getByRole('link', { name: action }).click();
    await expect(page.locator('#online-setup')).toBeVisible();
    await expect(page.locator('#room-code')).toBeHidden({ timeout: 30_000 });
  }

  test('the creator switches events after everyone is ready: READY is taken back and the others see it', async ({ browser }) => {
    test.setTimeout(120_000);
    const contexts = [await browser.newContext(), await browser.newContext()];
    const [host, guest] = await Promise.all(contexts.map(context => context.newPage())) as [Page, Page];
    const errors: string[] = [];
    for (const page of [host, guest]) page.on('pageerror', error => errors.push(error.message));
    const summary = (page: Page) => page.locator('#online-lobby-summary');
    const state = () => server.room.snapshot().state;
    const readyBoth = async () => {
      await host.click('#online-ready');
      await guest.click('#online-ready');
      for (const page of [host, guest]) await expect(summary(page)).toContainText('4 READY', LINK);
    };
    try {
      await openRoomForm(host, 'CREATE ROOM');
      await host.selectOption('#room-player-count', '4');
      await host.selectOption('#room-bot-count', '2');
      await host.click('#online-connect');
      await expect(host.locator('#online-status')).toHaveAttribute('data-state', 'joined', LINK);
      await openRoomForm(guest, 'JOIN ROOM');
      await guest.click('#online-connect');
      for (const page of [host, guest]) await expect(summary(page)).toContainText('EVENTS ON', LINK);

      for (const [value, shown, hazards] of [['off', 'EVENTS OFF', false], ['on', 'EVENTS ON', undefined], ['off', 'EVENTS OFF', false]] as const) {
        await readyBoth();
        await host.selectOption('#lobby-events', value);
        for (const page of [host, guest]) {
          await expect(summary(page)).toContainText(shown, LINK);
          // Only the two bots are still ready.
          await expect(summary(page)).toContainText('2 READY');
          await expect(page.locator('#online-ready')).toBeEnabled();
        }
        expect(state().hazards).toBe(hazards);
      }
      await mkdir('artifacts/screenshots', { recursive: true });
      await guest.screenshot({ path: 'artifacts/screenshots/n4-switch-online-guest.png' });

      await readyBoth();
      await host.click('#online-host-start');
      for (const page of [host, guest]) await expect(page.locator('#online-status')).toHaveAttribute('data-state', 'running', LINK);
      expect(state().hazards).toBe(false);
      expect(errors).toEqual([]);
    } finally {
      await Promise.all(contexts.map(context => context.close()));
    }
  });
});
