import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { startMatchServer, type MatchServerHandle } from '../../server/ws/matchServer';
import { openNodeSession, type NodeSession } from '../../server/ws/nodeWsClient';
import type { GameState } from '../../src/game/simulation/types';
import { coveredTextLines, recordResizeObserverErrors } from './victoryPoseLayout';

/**
 * VICTORY-POSE on the online result card (ONLINE-VICTORY-POSE). The pose is
 * presentation only: the winner comes from the authoritative result, and the
 * pose rules are the local card's.
 */

type OnlineBridge = {
  state: string;
  latestSnapshot(): { phase: string } | null;
  resultPayload(): { winner: string | null } | null;
  victoryPoseState(): { frames: number; last: boolean; running: boolean } | null;
};

const SETTLE_TIMEOUT_MS = 20_000;
const status = (page: Page) => page.locator('#online-status');
const bridge = (page: Page) => page.evaluate(() => {
  const api = (window as typeof window & { __turenkiOnline?: OnlineBridge }).__turenkiOnline;
  return api?.victoryPoseState() ?? null;
});

async function setName(page: Page, name: string): Promise<void> {
  await page.fill('#identity-name', name);
  await page.locator('#identity-name').press('Enter');
}

/** Two players, the page's own P1 named `name`, a real match started by the server. */
async function startMatch(
  browser: Browser,
  name: string,
  viewport = { width: 1280, height: 720 },
  reducedMotion = false,
): Promise<{ server: MatchServerHandle; context: BrowserContext; page: Page; peer: NodeSession }> {
  const server = await startMatchServer({
    host: '127.0.0.1', port: 0, playerIds: ['P1', 'P2'], snapshotHz: 20, startDelayMs: 50, firstTickDelayMs: 50,
  });
  const context = await browser.newContext({ viewport, reducedMotion: reducedMotion ? 'reduce' : 'no-preference' });
  const page = await context.newPage();
  await page.goto(`/online.html?server=${encodeURIComponent(server.url!)}&player=P1`);
  await expect(status(page)).toHaveAttribute('data-state', 'joined', { timeout: 15_000 });
  await setName(page, name);
  let accepted!: () => void;
  const joined = new Promise<void>(resolve => { accepted = resolve; });
  const peer = await openNodeSession({ url: server.url!, handlers: {
    onJoinResult: result => { if (result.accepted) accepted(); },
  } });
  peer.client.join(['P2']);
  await joined;
  await expect(status(page)).toHaveAttribute('data-state', 'running', { timeout: 15_000 });
  await expect.poll(() => page.evaluate(() => {
    const api = (window as typeof window & { __turenkiOnline?: OnlineBridge }).__turenkiOnline;
    return api?.latestSnapshot()?.phase ?? '';
  }), { timeout: 15_000 }).toBe('fighting');
  return { server, context, page, peer };
}

/** Shortens the real authoritative match to its last tick with the given scores. */
function finishAtTime(server: MatchServerHandle, scores: readonly number[]): void {
  const roomState = server.room as unknown as { state: GameState };
  roomState.state.remainingTicks = 1;
  scores.forEach((score, index) => {
    if (roomState.state.fighters[index]) roomState.state.fighters[index].score = score;
  });
}

/** Every text line in the result card, except the pose itself, must stay clear of the pose's box. */
const readCoverage = (page: Page) => coveredTextLines(page, 'online-result');

test('the single winner strikes the victory pose on the online result card and holds its last frame', async ({ browser }) => {
  test.setTimeout(60_000);
  const { server, context, page, peer } = await startMatch(browser, 'Make');
  try {
    finishAtTime(server, [80, 10]);
    await expect(page.locator('#online-result')).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('#online-result-winner')).toHaveText('Make · P1');
    const pose = page.locator('#victory-pose');
    await expect(pose).toBeVisible();
    await expect(pose).toHaveAttribute('src', /^data:image\//);
    // The frames change while the pose runs: observed, not timed.
    const first = await pose.getAttribute('src');
    await expect.poll(() => pose.getAttribute('src')).not.toBe(first);
    await expect.poll(async () => (await bridge(page))?.last ?? false, { timeout: SETTLE_TIMEOUT_MS }).toBe(true);
    await expect.poll(async () => (await bridge(page))?.running ?? true, { timeout: SETTLE_TIMEOUT_MS }).toBe(false);
    await expect(pose).toBeVisible();
  } finally {
    peer.close();
    await context.close();
    await server.close();
  }
});

test('a draw shows no victory pose', async ({ browser }) => {
  test.setTimeout(45_000);
  const { server, context, page, peer } = await startMatch(browser, 'Make');
  try {
    finishAtTime(server, [0, 0]);
    await expect(page.locator('#online-result-winner')).toHaveText('DRAW', { timeout: 10_000 });
    await expect(page.locator('#victory-pose')).toBeHidden();
    // No frames were loaded for the pose, and nothing runs.
    expect(await bridge(page)).toMatchObject({ frames: 0, running: false });
  } finally {
    peer.close();
    await context.close();
    await server.close();
  }
});

test('skipping the reveal shows the final pose at once', async ({ browser }) => {
  test.setTimeout(45_000);
  const { server, context, page, peer } = await startMatch(browser, 'Make');
  try {
    finishAtTime(server, [80, 10]);
    await expect(page.locator('#victory-pose')).toBeVisible({ timeout: 10_000 });
    await page.keyboard.press('a');
    await expect(page.locator('#online-result')).not.toHaveClass(/is-revealing/);
    await expect.poll(async () => (await bridge(page))?.last ?? false, { timeout: SETTLE_TIMEOUT_MS }).toBe(true);
    expect((await bridge(page))?.running).toBe(false);
  } finally {
    peer.close();
    await context.close();
    await server.close();
  }
});

test('reduced motion shows the victory pose as one frame with no timer', async ({ browser }) => {
  test.setTimeout(45_000);
  const { server, context, page, peer } = await startMatch(browser, 'Make', undefined, true);
  try {
    finishAtTime(server, [80, 10]);
    await expect(page.locator('#victory-pose')).toBeVisible({ timeout: 10_000 });
    expect(await bridge(page)).toMatchObject({ last: true, running: false });
  } finally {
    peer.close();
    await context.close();
    await server.close();
  }
});

for (const viewport of [
  { width: 320, height: 568 }, { width: 390, height: 844 }, { width: 640, height: 360 },
  { width: 844, height: 390 }, { width: 1280, height: 720 },
]) {
  test(`the victory pose never covers result text with a 12-letter winner at ${viewport.width}x${viewport.height}`, async ({ browser }) => {
    test.setTimeout(60_000);
    const { server, context, page, peer } = await startMatch(browser, 'WWWWWWWWWWWW', viewport);
    try {
      finishAtTime(server, [80, 10]);
      await expect(page.locator('#online-result-winner')).toHaveText('WWWWWWWWWWWW · P1', { timeout: 10_000 });
      await expect(page.locator('#victory-pose')).toBeVisible();
      await expect.poll(async () => (await bridge(page))?.last ?? false, { timeout: SETTLE_TIMEOUT_MS }).toBe(true);
      // The badge takes its size when its image loads: wait for the layout to settle.
      await expect.poll(async () => (await readCoverage(page)).covered, { timeout: SETTLE_TIMEOUT_MS }).toEqual([]);
      const layout = await readCoverage(page);
      expect(layout.covered).toEqual([]);
    } finally {
      peer.close();
      await context.close();
      await server.close();
    }
  });
}

// Twelve CJK characters (written as escapes).
const CJK_TWELVE = '\u4e00\u4e8c\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d\u5341\u767e\u5343';

/**
 * Refit: the name and the badge are laid out again when the card is shown after
 * the statistics view, at a new window size (ONLINE-VICTORY-POSE review finding).
 */
test('the pose stays clear of the name when the card is shown again after a resize with the stats open', async ({ browser }) => {
  test.setTimeout(90_000);
  const { server, context, page, peer } = await startMatch(browser, 'WWWWWWWWWWWW', { width: 1280, height: 720 });
  try {
    finishAtTime(server, [80, 10]);
    await expect(page.locator('#online-result-winner')).toHaveText('WWWWWWWWWWWW · P1', { timeout: 10_000 });
    await expect(page.locator('#victory-pose')).toBeVisible();
    await expect.poll(async () => (await bridge(page))?.last ?? false, { timeout: SETTLE_TIMEOUT_MS }).toBe(true);
    const toggle = page.locator('#online-result .stats-toggle');
    await expect(toggle).toBeVisible({ timeout: 20_000 });
    await toggle.click();
    await expect(page.locator('#online-result')).toHaveClass(/is-stats/);
    await recordResizeObserverErrors(page);
    await page.setViewportSize({ width: 844, height: 390 });
    await toggle.click();
    await expect(page.locator('#online-result')).not.toHaveClass(/is-stats/);
    await expect(page.locator('#online-result-winner')).toBeVisible();
    await expect.poll(async () => (await readCoverage(page)).covered, { timeout: SETTLE_TIMEOUT_MS }).toEqual([]);
    expect(await page.evaluate(() => (window as any).__resizeObserverErrors)).toEqual([]);
  } finally {
    peer.close();
    await context.close();
    await server.close();
  }
});

test('a 12-character CJK winner at 844x390 is not covered by the pose', async ({ browser }) => {
  test.setTimeout(60_000);
  const { server, context, page, peer } = await startMatch(browser, CJK_TWELVE, { width: 844, height: 390 });
  try {
    finishAtTime(server, [80, 10]);
    await expect(page.locator('#online-result-winner')).toHaveText(`${CJK_TWELVE} \u00b7 P1`, { timeout: 10_000 });
    await expect(page.locator('#victory-pose')).toBeVisible();
    await expect.poll(async () => (await bridge(page))?.last ?? false, { timeout: SETTLE_TIMEOUT_MS }).toBe(true);
    await expect.poll(async () => (await readCoverage(page)).covered, { timeout: SETTLE_TIMEOUT_MS }).toEqual([]);
  } finally {
    peer.close();
    await context.close();
    await server.close();
  }
});
