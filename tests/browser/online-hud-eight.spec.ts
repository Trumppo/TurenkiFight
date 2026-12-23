import { mkdir } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { startMatchServer, type MatchServerHandle } from '../../server/ws/matchServer';
import { openNodeSession, type NodeSession } from '../../server/ws/nodeWsClient';
import type { ModeId } from '../../src/game/simulation/types';

/**
 * The online scoreboard shows one card per configured slot, up to eight, inside
 * the arena's reserved scoreboard strip and with the local player marked.
 */

const IDS = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8'];
const VIEWPORTS = [{ width: 640, height: 360 }, { width: 1280, height: 720 }];
/** Scoreboard band of the 384x216 camera. */
const BAND = 35 / 216;

async function joinMatch(page: Page, ids: string[], local: string, mode?: ModeId) {
  const server: MatchServerHandle = await startMatchServer({
    host: '127.0.0.1', port: 0, playerIds: ids, snapshotHz: 20, startDelayMs: 50, firstTickDelayMs: 50,
    ...(mode ? { mode } : {}),
  });
  const peers: NodeSession[] = [];
  const close = async () => {
    for (const peer of peers) peer.close();
    await server.close();
  };
  const url = server.url!;
  await page.goto(`/online.html?server=${encodeURIComponent(url)}&player=${local}`);
  await expect.poll(() => page.evaluate(() => (window as any).__turenkiOnline?.state ?? 'missing'))
    .toMatch(/joined|running/);
  for (const id of ids.filter(candidate => candidate !== local)) {
    let accepted!: () => void;
    const joined = new Promise<void>(resolve => { accepted = resolve; });
    const session = await openNodeSession({ url, handlers: { onJoinResult: result => { if (result.accepted) accepted(); } } });
    peers.push(session);
    session.client.join([id]);
    await joined;
  }
  await expect.poll(() => page.evaluate(() => (window as any).__turenkiOnline?.latestSnapshot()?.phase ?? ''),
    { timeout: 10_000 }).toBe('fighting');
  return { close };
}

/** Cards, what is painted in them and where the HUD ends relative to the arena. */
const measure = (page: Page) => page.evaluate(() => {
  const canvas = document.querySelector('#game canvas')!.getBoundingClientRect();
  const hud = document.getElementById('fight-hud')!.getBoundingClientRect();
  // The shrinking-zone and station-event rows come and go; measure without them.
  const extraRows = ['zone-status', 'station-event-status']
    .reduce((sum, id) => sum + document.getElementById(id)!.getBoundingClientRect().height, 0);
  const cards = Array.from(document.querySelectorAll<HTMLElement>('#player-hud .hud-player'))
    .filter(card => card.getClientRects().length > 0)
    .map(card => {
      const box = card.getBoundingClientRect();
      const parts = Array.from(card.children, part => part as HTMLElement);
      return {
        id: card.dataset.player!,
        local: card.classList.contains('is-local'),
        // Every field stays inside its card without being clipped or covered.
        fits: parts.every((part, index) => {
          const rect = part.getBoundingClientRect();
          const next = parts[index + 1]?.getBoundingClientRect();
          return part.scrollWidth <= part.clientWidth + 1 && rect.right <= box.right + 0.5 &&
            (!next || rect.right <= next.left + 0.5);
        }),
        painted: parts.map(part => getComputedStyle(part).fontSize === '0px' ? part.dataset.short : part.textContent),
        fontSize: Number.parseFloat(getComputedStyle(card).fontSize),
      };
    });
  return { cards, bandUsed: (hud.bottom - canvas.top - extraRows) / canvas.height };
});

for (const viewport of VIEWPORTS) {
  const size = `${viewport.width}x${viewport.height}`;

  test(`online HUD shows all eight players and marks the local one at ${size}`, async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize(viewport);
    const match = await joinMatch(page, IDS, 'P6');
    try {
      const { cards, bandUsed } = await measure(page);
      expect(cards.map(card => card.id)).toEqual(IDS);
      expect(cards.filter(card => card.local).map(card => card.id)).toEqual(['P6']);
      expect(cards.filter(card => !card.fits || card.fontSize < 14)).toEqual([]);
      expect(cards[5]!.painted).toEqual(['P6 YOU', '0', 'HP 100']);
      expect(cards[7]!.painted).toEqual(['P8', '0', 'HP 100']);
      await mkdir('artifacts/visual', { recursive: true });
      await page.locator('#game').screenshot({ path: `artifacts/visual/online-hud-8-${size}.png` });
      expect(bandUsed).toBeLessThanOrEqual(BAND);
      await expect(page.locator('[data-player="P6"]')).toHaveAttribute('aria-label', 'P6, score 0, health 100, you');

      await page.locator('#online-leave').click();
      await expect(page.locator('#player-hud .hud-player.is-local')).toHaveCount(0);
      await expect(page.locator('#player-hud .hud-player:visible')).toHaveCount(4);
    } finally {
      await match.close();
    }
  });

  for (const [mode, short, full] of [
    ['deathmatch', ['F12', 'D10'], ['FRAGS 12', 'DEATHS 10']],
    ['last-man-standing', ['S0', 'OUT'], ['STOCK 0', 'ELIMINATED']],
  ] as const) {
    test(`eight ${mode} cards stay readable at ${size}`, async ({ page }) => {
      test.setTimeout(60_000);
      await page.setViewportSize(viewport);
      const match = await joinMatch(page, IDS, 'P8', mode);
      try {
        // Freeze the widest values a card has to hold.
        await page.evaluate(() => {
          const scene = (window as any).__turenkiOnlineScene;
          const state = structuredClone((window as any).__turenkiOnline.controller.latestState());
          state.events = [];
          for (const fighter of state.fighters) Object.assign(fighter, { frags: 12, deaths: 10, eliminated: true });
          scene.controller.renderState = () => state;
        });
        await expect(page.locator('[data-player="P8"] .hud-score')).toHaveText(full[0]);
        await expect(page.locator('[data-player="P8"] .hud-health')).toHaveText(full[1]);
        const { cards } = await measure(page);
        expect(cards.map(card => card.id)).toEqual(IDS);
        expect(cards.filter(card => !card.fits || card.fontSize < 14)).toEqual([]);
        // Narrow cards abbreviate; wide ones keep the full words.
        expect(cards[7]!.painted.slice(1)).toEqual(viewport.width < 1000 ? [...short] : [...full]);
        await mkdir('artifacts/visual', { recursive: true });
        await page.locator('#game').screenshot({ path: `artifacts/visual/online-hud-8-${mode}-${size}.png` });
      } finally {
        await match.close();
      }
    });
  }
}

test('a two-player online match shows only its two cards', async ({ page }) => {
  const match = await joinMatch(page, ['P1', 'P2'], 'P2');
  try {
    await expect(page.locator('#player-hud .hud-player:visible')).toHaveCount(2);
    await expect(page.locator('[data-player="P2"] .hud-name')).toHaveText('P2 YOU');
    await expect(page.locator('[data-player="P1"] .hud-name')).toHaveText('P1');
  } finally {
    await match.close();
  }
});

test('a room still waiting for players already shows every configured slot', async ({ page }) => {
  const server = await startMatchServer({ host: '127.0.0.1', port: 0, playerIds: IDS });
  try {
    await page.goto(`/online.html?server=${encodeURIComponent(server.url!)}&player=P7`);
    await expect.poll(() => page.evaluate(() => (window as any).__turenkiOnline?.state ?? 'missing')).toBe('joined');
    await expect(page.locator('#player-hud .hud-player:visible')).toHaveCount(8);
    await expect(page.locator('#player-hud .hud-player.is-local .hud-name')).toHaveText('P7 YOU');
  } finally {
    await server.close();
  }
});
