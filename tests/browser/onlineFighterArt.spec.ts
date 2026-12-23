import { mkdir } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { startMatchServer, type MatchServerHandle } from '../../server/ws/matchServer';
import { openNodeSession, type NodeSession } from '../../server/ws/nodeWsClient';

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
      expect(fighter.texture).toMatch(new RegExp(`^local-fighter-${fighter.id}-[a-z]+-[0-3]$`));
      expect(fighter.scale).toBe(0.5);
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
      .toMatch(/^local-fighter-P5-ko-/);
    const after = await drawn(page);
    const eliminated = after.find(f => f.id === 'P5')!;
    // Multiply tint keeps the costume pixels visible, exactly as in local play.
    expect(eliminated).toMatchObject({ tint: 0x8995a0, tintFill: false, alpha: 0.92 });
    const knockedOut = after.find(f => f.id === 'P6')!;
    expect(knockedOut.texture).toMatch(/^local-fighter-P6-ko-/);
    expect(knockedOut.markerY).toBe(knockedOut.y - 24);
    expect(errors).toEqual([]);
  } finally {
    for (const peer of peers) peer.close();
    await server.close();
  }
});
