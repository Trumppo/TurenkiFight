import { mkdir } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { startMatchServer, type MatchServerHandle } from '../../server/ws/matchServer';
import { openNodeSession, type NodeSession } from '../../server/ws/nodeWsClient';
import { createState, step } from '../../src/game/simulation/step';
import type { GameState, PlayerInput } from '../../src/game/simulation/types';
import { koMarkerOffset } from './handAnchor';

/**
 * Online matches draw the same dedicated fighter art as local play. The costume
 * follows the authoritative slot ID, and only authoritative state drives it.
 */

const IDS = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8'];

type Drawn = { id: string; texture: string; scale: number; tint: number; tintFill: boolean; alpha: number; markerY: number; y: number };

const drawn = (page: Page): Promise<Drawn[]> => page.evaluate(() => {
  const scene = (window as any).__turenkiOnlineScene;
  if (!scene) return [];
  const markers = scene.debugPlayerMarkers() as Array<{ id: string; y: number }>;
  return Array.from(scene.fighterSprites as Map<string, any>, ([id, sprite]) => ({
    id,
    texture: sprite.texture.key as string,
    scale: sprite.scaleX as number,
    tint: sprite.tintTopLeft as number,
    tintFill: sprite.tintFill as boolean,
    alpha: sprite.alpha as number,
    markerY: markers.find(marker => marker.id === id)!.y,
    y: sprite.y as number,
  })).sort((a, b) => a.id.localeCompare(b.id));
});

test('online match draws all eight dedicated fighters from authoritative state', async ({ page }) => {
  test.setTimeout(60_000);
  let server: MatchServerHandle;
  try {
    server = await startMatchServer({
      host: '127.0.0.1', port: 0, playerIds: IDS, snapshotHz: 20, startDelayMs: 50, firstTickDelayMs: 50,
    });
  } catch (error) {
    test.skip(true, `WebSocket server could not bind: ${error instanceof Error ? error.message : String(error)}`);
    return;
  }
  const peers: NodeSession[] = [];
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    const url = server.url!;
    await page.goto(`/online.html?server=${encodeURIComponent(url)}&player=P1`);
    await expect.poll(() => page.evaluate(() => (window as any).__turenkiOnline?.state ?? 'missing'))
      .toMatch(/joined|running/);
    for (const id of IDS.slice(1)) {
      let accepted!: () => void;
      const joined = new Promise<void>(resolve => { accepted = resolve; });
      const session = await openNodeSession({ url, handlers: { onJoinResult: result => { if (result.accepted) accepted(); } } });
      peers.push(session);
      session.client.join([id]);
      await joined;
    }
    await expect.poll(() => page.evaluate(() => (window as any).__turenkiOnline?.latestSnapshot()?.phase ?? ''),
      { timeout: 10_000 }).toBe('fighting');

    await expect.poll(async () => (await drawn(page)).length).toBe(8);
    for (const fighter of await drawn(page)) {
      // Every slot is drawn from its own PNG sheet.
      expect(fighter.texture).toMatch(new RegExp(`^sheet-fighter-${fighter.id}-(?:[a-z]+|throw-body)-\\d+$`));
      expect(fighter.scale).toBeCloseTo(0.6);
    }
    await mkdir('artifacts/visual', { recursive: true });
    await page.locator('#game canvas').screenshot({ path: 'artifacts/visual/online-eight-fighters.png' });

    // Freeze one authoritative-shaped state to check the KO treatment deterministically.
    await page.evaluate(() => {
      const scene = (window as any).__turenkiOnlineScene;
      const state = structuredClone((window as any).__turenkiOnline.controller.latestState());
      state.events = [];
      for (const fighter of state.fighters) fighter.protection = 0;
      state.fighters.find((f: any) => f.id === 'P5').eliminated = true;
      state.fighters.find((f: any) => f.id === 'P6').koTimer = 30;
      scene.controller.renderState = () => state;
    });
    await expect.poll(async () => (await drawn(page)).find(f => f.id === 'P5')?.texture)
      .toMatch(/^sheet-fighter-P5-ko-/);
    const after = await drawn(page);
    const eliminated = after.find(f => f.id === 'P5')!;
    // Multiply tint keeps the costume pixels visible, exactly as in local play.
    expect(eliminated).toMatchObject({ tint: 0x8995a0, tintFill: false, alpha: 0.92 });
    const knockedOut = after.find(f => f.id === 'P6')!;
    expect(knockedOut.texture).toMatch(/^sheet-fighter-P6-ko-/);
    // The numberplate sits on the sheet's own anchor, above the lying body.
    // The plate eases onto its anchor on the game clock; wait until it has arrived, then check the same equality.
    await expect.poll(async () => {
      const fresh = (await drawn(page)).find(f => f.id === 'P6')!;
      return fresh.markerY - (fresh.y + koMarkerOffset('P6').y);
    }, { timeout: 10_000 }).toBe(0);
    expect(errors).toEqual([]);
  } finally {
    for (const peer of peers) peer.close();
    await server.close();
  }
});

/**
 * The tests below need no server: simulation-produced snapshots enter the real
 * controller, so interpolation, the scene update and drawing run as in a match,
 * and each assertion belongs to an exact tick instead of wall-clock timing.
 */
async function openIdleOnlinePage(page: Page): Promise<void> {
  await page.goto('/online.html');
  await page.waitForFunction(() => !!(window as any).__turenkiOnlineScene && !!(window as any).__turenkiOnline);
}

async function presentSnapshot(page: Page, state: GameState): Promise<void> {
  await page.evaluate(next => (window as any).__turenkiOnline.controller.noteSnapshot({ version: 1, state: next }), state);
  await page.waitForFunction(tick => (window as any).__turenkiOnlineScene.lastPresentedTick === tick, state.tick);
}

const input = (playerId: string, punch = false): PlayerInput =>
  ({ playerId, moveX: 0, moveY: 0, jump: false, punch, kick: false, jumpkick: false });

test('a landed hit in authoritative snapshots flashes the online target and then clears', async ({ page }) => {
  let state = createState(['P1', 'P2'], 'fighting');
  Object.assign(state.fighters[0]!, { x: 200, y: 200, facing: 1 });
  Object.assign(state.fighters[1]!, { x: 225, y: 200, facing: -1 });
  let before = state;
  for (let i = 0; i < 40 && !state.events.some(event => event.type === 'HitLanded'); i++) {
    before = state;
    state = step(state, [input('P1', i === 0), input('P2')]);
  }
  expect(state.events).toContainEqual(expect.objectContaining({ type: 'HitLanded', attacker: 'P1', target: 'P2' }));
  expect(state.fighters[1]!.health).toBeLessThan(before.fighters[1]!.health);

  await openIdleOnlinePage(page);
  const untinted = { tint: 0xffffff, tintFill: false };
  await presentSnapshot(page, before);
  expect((await drawn(page)).map(({ tint, tintFill }) => ({ tint, tintFill }))).toEqual([untinted, untinted]);

  const hitTick = state.tick;
  for (let age = 0; age <= 13; age++) {
    await presentSnapshot(page, state);
    const [attacker, target] = await drawn(page);
    expect(attacker, 'attacker age ' + age).toMatchObject(untinted);
    if (age < 12) {
      // One solid hit-pop frame per six ticks, a warm multiply tint otherwise.
      expect(target, 'target age ' + age).toMatchObject({ tint: 0xffe3a0, tintFill: state.tick % 6 === 0 });
      expect(target!.texture).toMatch(/^sheet-fighter-P2-hit-/);
    } else {
      expect(target, 'target age ' + age).toMatchObject(untinted);
      expect(target!.texture).not.toContain('-hit-');
    }
    state = step(state, [input('P1'), input('P2')]);
    expect(state.tick).toBe(hitTick + age + 1);
  }
});

test('online music follows lobby, fight, results and leaving', async ({ page }) => {
  await openIdleOnlinePage(page);
  const musicScene = () => page.evaluate(() => (window as any).__turenkiOnlineScene.audio.director.musicScene as string);
  await expect.poll(musicScene).toBe('lobby');
  const state = createState(['P1', 'P2'], 'fighting');
  await presentSnapshot(page, state);
  await expect.poll(musicScene).toBe('fight');
  await presentSnapshot(page, { ...state, tick: state.tick + 1, phase: 'results' });
  await expect.poll(musicScene).toBe('results');
  await page.evaluate(() => (window as any).__turenkiOnline.controller.disconnect());
  await expect.poll(musicScene).toBe('lobby');
});
