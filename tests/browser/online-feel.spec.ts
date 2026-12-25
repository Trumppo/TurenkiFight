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

/**
 * The server's P1 position over time. The page draws a frame before the test
 * hears of it, so on a busy machine "where the server is now" is another moment.
 */
function recordServer(server: MatchServerHandle): (at: number) => number {
  const room = server.room;
  const stepOnce = room.stepOnce.bind(room);
  const history = [{ at: 0, x: serverX(server) }];
  room.stepOnce = () => {
    const result = stepOnce();
    history.push({ at: Date.now(), x: serverX(server) });
    return result;
  };
  return at => history.filter(entry => entry.at <= at).pop()!.x;
}

/** The own fighter as just drawn, and when. */
const drawnFrame = (page: Page): Promise<{ x: number; at: number }> => page.evaluate(() =>
  new Promise(resolve => requestAnimationFrame(() => resolve({
    x: (window as any).__turenkiOnline.renderedFighters().find((fighter: { id: string }) => fighter.id === 'P1').x,
    at: Date.now(),
  }))));

/** What the server got and what the client believed, for a walk that failed. */
function watchInput(server: MatchServerHandle, page: Page): () => Promise<string> {
  const room = server.room;
  const handle = room.handleMessage.bind(room);
  const seen = { frames: 0, moving: 0, refused: {} as Record<string, number>, lead: [] as number[] };
  room.handleMessage = (connection, data) => {
    const sentAt = room.tick;
    const result = handle(connection, data);
    const message = JSON.parse(typeof data === 'string' ? data : new TextDecoder().decode(data));
    if (message.kind === 'input' && message.frame.inputs[0].playerId === 'P1') {
      seen.frames += 1;
      if (message.frame.inputs[0].moveX !== 0) seen.moving += 1;
      seen.lead = [...seen.lead.slice(-39), message.targetTick - sentAt];
      if (result && !result.accepted) seen.refused[result.code] = (seen.refused[result.code] ?? 0) + 1;
    }
    return result;
  };
  return async () => JSON.stringify({
    serverTick: room.tick, serverPhase: live(server).phase, fighter: live(server).fighters[0], ...seen,
    client: await page.evaluate(() => {
      const c = (window as any).__turenkiOnline.controller;
      return {
        state: c.connectionState, detail: c.status.detail, nextTick: c.nextTick, snapshotTick: c.latestTick,
        rtt: c.rttSamples.map(Math.round), sent: c.inputsSent, answered: c.inputsAnswered,
        msPerTick: c.serverClock.msPerTick,
        estimate: c.serverClock.tickAt(performance.now()), snapshotAge: Math.round(c.linkInfo().lastSnapshotAgeMs),
        focus: document.hasFocus(), active: document.activeElement?.tagName,
      };
    }),
  });
}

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
      await expect.poll(() => own.evaluate(() => (window as any).__turenkiOnline.latestSnapshot()?.phase),
        { timeout: 15_000 }).toBe('fighting');
      await expect.poll(() => own.evaluate(() => (window as any).__turenkiOnline.rttMs)).toBeGreaterThan(150);

      const diagnose = watchInput(server, own);
      const serverXAt = recordServer(server);
      const start = serverX(server);
      const leads: number[] = [];
      await own.bringToFront();
      await own.keyboard.down('d');
      // Sampled until the authority has walked a clear distance.
      try {
        await expect.poll(async () => {
          const frame = await drawnFrame(own);
          leads.push(frame.x - serverXAt(frame.at));
          return serverX(server!) - start;
        }, { intervals: [50], timeout: 15_000 }).toBeGreaterThan(60);
      } catch (error) {
        throw new Error(`${(error as Error).message}\n${await diagnose()}`);
      }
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
