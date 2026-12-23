import { mkdir } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { startMatchServer } from '../../server/ws/matchServer';
import { openNodeSession, type NodeSession } from '../../server/ws/nodeWsClient';
import type { GameState } from '../../src/game/simulation/types';

/**
 * Names and fighter choice travel through the authoritative server and show up
 * in the lobby, HUD, arena and results of every player, as text only.
 */

const status = (page: Page) => page.locator('#online-status');
const roster = (page: Page) => page.locator('#online-lobby-roster');

async function setName(page: Page, name: string): Promise<void> {
  await page.fill('#identity-name', name);
  await page.locator('#identity-name').press('Enter');
}

/** Costume textures and name tags actually drawn in the arena. */
const drawn = (page: Page) => page.evaluate(() => {
  const scene = (window as any).__turenkiOnlineScene;
  return Array.from(scene.fighterSprites as Map<string, any>, ([id, sprite]) => ({
    id,
    look: (sprite.texture.key as string).split('-')[2],
    name: scene.nameTags.get(id).text as string,
  })).sort((a, b) => a.id.localeCompare(b.id));
});

test('two players see each other\'s names and fighters from lobby to results', async ({ browser }) => {
  test.setTimeout(90_000);
  const server = await startMatchServer({
    host: '127.0.0.1', port: 0, playerIds: ['P1', 'P2'], startMode: 'manual', allowRematch: true,
    firstTickDelayMs: 50,
  });
  const contexts = [
    await browser.newContext({ viewport: { width: 1280, height: 720 } }),
    await browser.newContext({ viewport: { width: 640, height: 360 } }),
  ];
  const [host, guest] = await Promise.all(contexts.map(context => context.newPage())) as [Page, Page];
  const errors: string[] = [];
  for (const page of [host, guest]) {
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', dialog => { errors.push(dialog.message()); void dialog.dismiss(); });
  }
  try {
    for (const [page, slot] of [[host, 'P1'], [guest, 'P2']] as const) {
      await page.goto(`/online.html?server=${encodeURIComponent(server.url!)}&player=${slot}`);
      await expect(status(page)).toHaveAttribute('data-state', 'joined', { timeout: 15_000 });
      await expect(page.locator('#identity-name')).toBeVisible();
    }
    await setName(host, 'Make');
    await host.selectOption('#identity-look', 'P5');
    // Markup is only ever text, and the field itself cuts to 12 characters.
    await setName(guest, '<img src=x onerror=alert(1)>');
    await expect(guest.locator('#identity-name')).toHaveValue('<img src=x o');
    for (const page of [host, guest]) {
      await expect(roster(page)).toContainText('Make · P1');
      await expect(roster(page)).toContainText('STATION MASTER');
      await expect(roster(page)).toContainText('<img src=x o · P2');
      await expect(page.locator('#online-lobby img, #player-hud img')).toHaveCount(0);
    }

    await host.click('#online-ready');
    await guest.click('#online-ready');
    await expect(host.locator('#online-host-start')).toBeEnabled();
    // A change clears only the changed player's READY and blocks the start.
    await setName(guest, 'Liisa');
    for (const page of [host, guest]) {
      await expect(roster(page)).toContainText('P1 READY');
      await expect(roster(page)).toContainText('P2 WAITING');
    }
    await expect(host.locator('#online-host-start')).toBeDisabled();
    await expect(guest.locator('#online-ready')).toBeEnabled();
    await guest.click('#online-ready');
    await host.click('#online-host-start');

    for (const page of [host, guest]) {
      await expect(status(page)).toHaveAttribute('data-state', 'running', { timeout: 15_000 });
      await expect(page.locator('#online-identity')).toBeHidden();
      await expect(page.locator('[data-player="P1"] .hud-name')).toHaveText('P1 Make');
      await expect(page.locator('[data-player="P2"] .hud-name')).toHaveText('P2 Liisa');
      await expect.poll(() => drawn(page)).toEqual([
        { id: 'P1', look: 'P5', name: 'Make' },
        { id: 'P2', look: 'P2', name: 'Liisa' },
      ]);
    }
    await mkdir('artifacts/visual', { recursive: true });
    await guest.locator('#game').screenshot({ path: 'artifacts/visual/online-identity-match-640x360.png' });
    await host.locator('#game').screenshot({ path: 'artifacts/visual/online-identity-match-1280x720.png' });

    // Shorten the real match to its last tick.
    const state = (server.room as unknown as { state: GameState }).state;
    state.fighters[0]!.score = 3;
    state.remainingTicks = 1;
    for (const page of [host, guest]) {
      await expect(page.locator('#online-result-winner')).toHaveText('Make · P1', { timeout: 15_000 });
      await expect(page.locator('#online-result-winner')).toHaveAttribute('aria-label', 'Winner: Make · P1');
      await expect(page.locator('#online-result-podium')).toContainText('Liisa · P2');
    }
    await guest.locator('#game').screenshot({ path: 'artifacts/visual/online-identity-results-640x360.png' });

    await host.click('#online-rematch');
    for (const page of [host, guest]) {
      await expect(status(page)).toHaveAttribute('data-state', 'running', { timeout: 15_000 });
      await expect(page.locator('[data-player="P1"] .hud-name')).toHaveText('P1 Make');
    }
    expect(errors).toEqual([]);
  } finally {
    await Promise.all(contexts.map(context => context.close()));
    await server.close();
  }
});

for (const viewport of [{ width: 640, height: 360 }, { width: 1280, height: 720 }]) {
  const size = `${viewport.width}x${viewport.height}`;

  test(`eight longest names keep slot, score and health readable at ${size}`, async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize(viewport);
    const ids = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8'] as const;
    const server = await startMatchServer({
      host: '127.0.0.1', port: 0, playerIds: ids, startDelayMs: 50, firstTickDelayMs: 50,
    });
    const peers: NodeSession[] = [];
    try {
      await page.goto(`/online.html?server=${encodeURIComponent(server.url!)}&player=P1`);
      await expect(status(page)).toHaveAttribute('data-state', 'joined', { timeout: 15_000 });
      await setName(page, 'WWWWWWWWWWWW');
      for (const id of ids.slice(1)) {
        let accepted!: () => void;
        const joined = new Promise<void>(resolve => { accepted = resolve; });
        const session = await openNodeSession({ url: server.url!, handlers: {
          onJoinResult: result => { if (result.accepted) accepted(); },
        } });
        peers.push(session);
        session.client.join([id]);
        await joined;
        session.client.identify(id, 'WWWWWWWWWWWW', id);
      }
      await expect(page.locator('[data-player="P8"] .hud-name')).toHaveText('P8 WWWWWWWWWWWW');
      await expect(status(page)).toHaveAttribute('data-state', 'running', { timeout: 15_000 });

      const measured = await page.evaluate(() => {
        const canvas = document.querySelector('#game canvas')!.getBoundingClientRect();
        const hud = document.getElementById('fight-hud')!.getBoundingClientRect();
        const extraRows = ['zone-status', 'station-event-status']
          .reduce((sum, id) => sum + document.getElementById(id)!.getBoundingClientRect().height, 0);
        const bad = Array.from(document.querySelectorAll<HTMLElement>('#player-hud .hud-player')).filter(card => {
          const box = card.getBoundingClientRect();
          const [name, ...values] = Array.from(card.children, part => part as HTMLElement);
          // The name may be shortened, but "P8 " and some of it stay; values are whole.
          const fits = values.every(part => part.scrollWidth <= part.clientWidth + 1 &&
            part.getBoundingClientRect().right <= box.right + 0.5);
          return !fits || name!.clientWidth < 45 ||
            name!.getBoundingClientRect().right > values[0]!.getBoundingClientRect().left + 0.5;
        }).map(card => card.dataset.player);
        return { bad, bandUsed: (hud.bottom - canvas.top - extraRows) / canvas.height };
      });
      expect(measured.bad).toEqual([]);
      expect(measured.bandUsed).toBeLessThanOrEqual(35 / 216);
      await mkdir('artifacts/visual', { recursive: true });
      await page.locator('#game').screenshot({ path: `artifacts/visual/online-identity-hud8-${size}.png` });
    } finally {
      for (const peer of peers) peer.close();
      await server.close();
    }
  });
}
