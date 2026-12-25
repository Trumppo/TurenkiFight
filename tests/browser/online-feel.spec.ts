import { expect, test, type Page } from '@playwright/test';
import { startMatchServer, type MatchServerHandle } from '../../server/ws/matchServer';
import type { GameState } from '../../src/game/simulation/types';
import { startDelayProxy, type DelayProxy } from './delayProxy';
import { endCountdown } from './serverClock';

/**
 * ONLINE-FEEL-N8: on a delayed link the own fighter is drawn ahead of the
 * authority, meets it again at rest, and `?predict=off` draws snapshots only.
 */
const live = (server: MatchServerHandle): GameState => (server.room as unknown as { state: GameState }).state;
const serverX = (server: MatchServerHandle): number =>
  live(server).fighters.find(fighter => fighter.id === 'P1')!.x;
const drawnX = (page: Page): Promise<number> => page.evaluate(() =>
  (window as any).__turenkiOnline.renderedFighters().find((fighter: { id: string }) => fighter.id === 'P1').x);

for (const predict of [true, false]) {
  test(`own fighter on a delayed link with prediction ${predict ? 'on' : 'off'}`, async ({ browser }) => {
    test.setTimeout(60_000);
    let server: MatchServerHandle | undefined;
    let proxy: DelayProxy | undefined;
    const contexts = [await browser.newContext(), await browser.newContext()];
    try {
      server = await startMatchServer({
        host: '127.0.0.1', port: 0, playerIds: ['P1', 'P2'], snapshotHz: 20,
        startDelayMs: 50, firstTickDelayMs: 50,
      });
      proxy = await startDelayProxy(server.port, 100);
      const [own, other] = await Promise.all(contexts.map(context => context.newPage())) as [Page, Page];
      const errors: string[] = [];
      own.on('pageerror', error => errors.push(error.message));
      await own.goto(`/online.html?server=ws://127.0.0.1:${proxy.port}&player=P1${predict ? '' : '&predict=off'}`);
      await other.goto(`/online.html?server=${encodeURIComponent(server.url!)}&player=P2`);
      await expect.poll(() => server!.room.phase, { timeout: 15_000 }).toBe('running');
      // Nothing to walk into or pick up.
      live(server).itemsOff = true;
      delete live(server).objects;
      endCountdown(server);
      await expect.poll(() => own.evaluate(() => (window as any).__turenkiOnline.latestSnapshot()?.phase))
        .toBe('fighting');
      await expect.poll(() => own.evaluate(() => (window as any).__turenkiOnline.rttMs)).toBeGreaterThan(150);

      const start = serverX(server);
      const leads: number[] = [];
      await own.bringToFront();
      await own.keyboard.down('d');
      // Sampled until the authority has walked a clear distance.
      await expect.poll(async () => {
        leads.push(await drawnX(own) - serverX(server!));
        return serverX(server!) - start;
      }, { intervals: [50], timeout: 15_000 }).toBeGreaterThan(60);
      await own.keyboard.up('d');

      // A sprite is drawn on whole pixels.
      if (predict) expect(Math.max(...leads)).toBeGreaterThan(8);
      else expect(Math.max(...leads)).toBeLessThanOrEqual(1);
      await expect.poll(async () => Math.abs(await drawnX(own) - serverX(server!)), { timeout: 15_000 })
        .toBeLessThanOrEqual(1);
      expect(errors).toEqual([]);
    } finally {
      await Promise.all(contexts.map(context => context.close().catch(() => undefined)));
      proxy?.close();
      await server?.close().catch(() => undefined);
    }
  });
}
