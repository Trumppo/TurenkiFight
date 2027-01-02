import { expect, test, type Page } from '@playwright/test';
import { enterLocalGame } from './titleFlow';
import { coveredTextLines, recordResizeObserverErrors } from './victoryPoseLayout';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

const EIGHT = Array.from({ length: 8 }, (_, index) => `P${index + 1}`);

async function installResults(page: Page, mode: string, ids = EIGHT, draw = false, alias = '', stats = false): Promise<void> {
  await page.evaluate(async ({ mode, ids, draw, alias, stats }) => {
    const moduleUrl = '/src/game/simulation/step.ts';
    const simulation = await import(/* @vite-ignore */ moduleUrl);
    const scene = (window as any).__turenkiGame.scene.getScene('StationScene');
    if (alias) scene.aliases.set('P1', alias);
    scene.selectedMode = mode;
    const state = simulation.createState({ ids, phase: 'results', mode });
    if (mode === 'score-brawl') {
      state.fighters.forEach((fighter: any, index: number) => {
        fighter.score = draw ? 12 : (ids.length - index) * 10;
        fighter.koCount = ids.length - index;
        fighter.hitsReceived = index;
      });
    } else if (mode === 'deathmatch') {
      state.fighters.forEach((fighter: any, index: number) => {
        fighter.frags = ids.length - index;
        fighter.deaths = index;
        fighter.damageDealt = (ids.length - index) * 20;
      });
    } else {
      state.fighters.forEach((fighter: any, index: number) => {
        fighter.eliminated = index !== ids.length - 1;
        fighter.health = index === ids.length - 1 ? 100 : 0;
        fighter.koCount = ids.length - index;
        fighter.damageDealt = (ids.length - index) * 10;
      });
    }
    if (draw) {
      state.fighters.forEach((fighter: any) => { fighter.score = 12; fighter.koCount = 0; fighter.hitsReceived = 0; });
    }
    const events: any[] = [];
    if (mode === 'last-man-standing') {
      ids.slice(0, -1).forEach((id, index) => events.push({ tick: index + 10, type: 'Knockout', target: id }));
    }
    events.push({ tick: 7200, type: 'MatchEnded', reason: 'time', winner: draw ? null : ids[0] });
    state.tick = 7200;
    state.remainingTicks = 0;
    state.events = events;
    scene.state = state;
    scene.matchEvents = [];
    scene.resultPresentationReady = false;
    scene.update(0, 0);
    // The statistics toggle shows only for a match that had figures: give this one some, on the card.
    if (stats) {
      const moduleUrl = '/src/game/simulation/matchStats.ts';
      const match = (await import(/* @vite-ignore */ moduleUrl)).createMatchStats(state);
      scene.matchStats = match;
      scene.statsPanel.update({ match, series: null }, (id: string) => id, () => '');
    }
  }, { mode, ids, draw, alias, stats });
  await expect(page.locator('#victory-reveal')).toBeVisible();
}

// Twelve CJK characters (written as escapes).
const CJK_TWELVE = '\u4e00\u4e8c\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d\u5341\u767e\u5343';

/**
 * Refit: the name and the badge are laid out again when the card is shown after
 * the statistics view, at a new window size. Before the fix, the name kept the
 * size it had when the card was hidden and reached the badge.
 */
test('the pose stays clear of the name when the card is shown again after a resize with the stats open', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 640, height: 360 });
  await enterLocalGame(page, '/');
  await expect(page.locator('#game canvas')).toBeVisible();
  await installResults(page, 'score-brawl', ['P1', 'P2', 'P3'], false, 'WWWWWWWWWWWW', true);
  await expect(page.locator('#victory-pose')).toBeVisible();
  await expect.poll(() => page.evaluate(() =>
    (window as any).__turenkiGame.scene.getScene('StationScene').victoryPose?.isLast)).toBe(true);
  const toggle = page.locator('#victory-reveal .stats-toggle');
  await toggle.click();
  await expect(page.locator('#victory-reveal')).toHaveClass(/is-stats/);
  await recordResizeObserverErrors(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await toggle.click();
  await expect(page.locator('#victory-reveal')).not.toHaveClass(/is-stats/);
  await expect(page.locator('#victory-title')).toHaveText('WWWWWWWWWWWW \u00b7 P1');
  await expect.poll(async () => (await coveredTextLines(page, 'victory-reveal')).covered, { timeout: SETTLE_TIMEOUT_MS }).toEqual([]);
  expect(await page.evaluate(() => (window as any).__resizeObserverErrors)).toEqual([]);
});

test('a 12-character CJK winner at 844x390 is not covered by the pose', async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 844, height: 390 });
  await enterLocalGame(page, '/');
  await expect(page.locator('#game canvas')).toBeVisible();
  await installResults(page, 'score-brawl', ['P1', 'P2', 'P3'], false, CJK_TWELVE);
  await expect(page.locator('#victory-title')).toHaveText(`${CJK_TWELVE} \u00b7 P1`);
  await expect(page.locator('#victory-pose')).toBeVisible();
  await expect.poll(() => page.evaluate(() =>
    (window as any).__turenkiGame.scene.getScene('StationScene').victoryPose?.isLast)).toBe(true);
  await expect.poll(async () => (await coveredTextLines(page, 'victory-reveal')).covered, { timeout: SETTLE_TIMEOUT_MS }).toEqual([]);
});

/**
 * Scene time (Phaser's clock, which drives the pose and the reveal) runs slower
 * than the wall clock on a loaded machine, so waits on it get more than the
 * default 5 s. The wait still ends on the observed state, never on a set time.
 */
const SETTLE_TIMEOUT_MS = 20_000;

/**
 * Waits until the reveal has laid out its podium and places: their entrance
 * animations (CSS time) have finished, and the reveal is still running, so the
 * skip hint is on screen. The wait is on this state, not on a set time.
 */
async function revealSettled(page: Page): Promise<void> {
  // Checked inside the page on every animation frame: the state holds only for a
  // short window, and a test-side poll with a round trip per check can miss it.
  await page.waitForFunction(() => {
    const panel = document.getElementById('victory-reveal');
    if (!panel) return false;
    const animations = Array.from(panel.querySelectorAll<HTMLElement>('.victory-podium, .victory-rest'))
      .flatMap(element => element.getAnimations());
    return panel.classList.contains('is-revealing') && animations.length > 0
      && animations.every(animation => animation.playState === 'finished');
  }, undefined, { polling: 'raf', timeout: SETTLE_TIMEOUT_MS });
}

for (const viewport of [
  { width: 320, height: 568 }, { width: 390, height: 844 }, { width: 640, height: 360 },
  { width: 844, height: 390 }, { width: 1280, height: 720 },
]) {
  test(`the victory pose never covers result text with a 12-letter winner at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize(viewport);
    await enterLocalGame(page, '/');
    await expect(page.locator('#game canvas')).toBeVisible();
    await installResults(page, 'score-brawl', EIGHT, false, 'WWWWWWWWWWWW');
    const pose = page.locator('#victory-pose');
    await expect(pose).toBeVisible();
    await expect.poll(() => page.evaluate(() =>
      (window as any).__turenkiGame.scene.getScene('StationScene').victoryPose?.isLast),
    { message: 'pose reached its last frame', timeout: SETTLE_TIMEOUT_MS }).toBe(true);
    const readLayout = () => page.evaluate(() => {
      const panel = document.getElementById('victory-reveal')!;
      const poseBox = document.getElementById('victory-pose')!.getBoundingClientRect();
      // Every text line in the card, except the pose itself, as a rectangle.
      const walker = document.createTreeWalker(panel, NodeFilter.SHOW_TEXT);
      const covered: string[] = [];
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.textContent?.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const line of Array.from(range.getClientRects())) {
          const overlapX = Math.min(line.right, poseBox.right) - Math.max(line.left, poseBox.left);
          const overlapY = Math.min(line.bottom, poseBox.bottom) - Math.max(line.top, poseBox.top);
          if (overlapX > 1 && overlapY > 1) covered.push(node.textContent.trim());
        }
      }
      return { covered, overflowY: panel.scrollHeight - panel.clientHeight };
    });
    // The badge takes its size when its image loads, and the name is fitted beside it then: wait for the layout to settle.
    await expect.poll(async () => (await readLayout()).covered, { timeout: SETTLE_TIMEOUT_MS }).toEqual([]);
    const layout = await readLayout();
    expect(layout.covered).toEqual([]);
    expect(layout.overflowY).toBeLessThanOrEqual(1);
  });
}

test('Score Brawl, Deathmatch and Last Man Standing reveal their ranked podium metrics', async ({ page }) => {
  await enterLocalGame(page, '/?visual=retro');
  await expect(page.locator('#game canvas')).toBeVisible();

  await installResults(page, 'score-brawl');
  await expect(page.locator('#victory-title')).toHaveText('P1');
  await expect(page.locator('#victory-podium li').nth(0)).toHaveAttribute('aria-label', '2ND place, P2, 70 SCORE');
  await expect(page.locator('#victory-podium li').nth(1)).toHaveAttribute('aria-label', '3RD place, P3, 60 SCORE');
  await expect(page.locator('#victory-rest')).toContainText('4TH P4');
  await expect(page.locator('#victory-rest')).toContainText('8TH P8');

  // Drive the next synthetic results states through the real scene update,
  // just as a state transition from fighting would be prepared.
  await page.evaluate(async () => {
    const moduleUrl = '/src/game/simulation/step.ts';
    const simulation = await import(/* @vite-ignore */ moduleUrl);
    const scene = (window as any).__turenkiGame.scene.getScene('StationScene');
    const state = simulation.createState({ ids: ['P1', 'P2', 'P3'], phase: 'results', mode: 'deathmatch' });
    state.fighters[0].frags = 2; state.fighters[0].deaths = 1;
    state.fighters[1].frags = 8; state.fighters[1].deaths = 0;
    state.fighters[2].frags = 4; state.fighters[2].deaths = 2;
    state.events = [{ tick: 7200, type: 'MatchEnded', reason: 'frag-limit', winner: 'P2' }];
    scene.state = state; scene.resultPresentationReady = false; scene.matchEvents = [];
    scene.update(0, 0);
  });
  await expect(page.locator('#victory-title')).toHaveText('P2');
  await expect(page.locator('#victory-podium li').nth(0)).toHaveAttribute('aria-label', '2ND place, P3, 4 FRAGS');
  await expect(page.locator('#victory-podium li').nth(1)).toHaveAttribute('aria-label', '3RD place, P1, 2 FRAGS');

  await page.evaluate(async () => {
    const moduleUrl = '/src/game/simulation/step.ts';
    const simulation = await import(/* @vite-ignore */ moduleUrl);
    const scene = (window as any).__turenkiGame.scene.getScene('StationScene');
    const ids = ['P1', 'P2', 'P3', 'P4', 'P5'];
    const state = simulation.createState({ ids, phase: 'results', mode: 'last-man-standing' });
    state.fighters.forEach((fighter: any, index: number) => { fighter.eliminated = index !== 4; fighter.health = index === 4 ? 100 : 0; });
    state.events = [
      { tick: 100, type: 'Knockout', target: 'P1' },
      { tick: 200, type: 'Knockout', target: 'P2' },
      { tick: 300, type: 'Knockout', target: 'P3' },
      { tick: 400, type: 'Knockout', target: 'P4' },
      { tick: 500, type: 'MatchEnded', reason: 'elimination', winner: 'P5' },
    ];
    scene.state = state; scene.resultPresentationReady = false; scene.matchEvents = [];
    scene.update(0, 0);
  });
  await expect(page.locator('#victory-title')).toHaveText('P5');
  await expect(page.locator('#victory-podium li').nth(0)).toHaveAttribute('aria-label', '2ND place, P4, SURVIVAL PLACE 2ND');
  await expect(page.locator('#victory-podium li').nth(1)).toHaveAttribute('aria-label', '3RD place, P3, SURVIVAL PLACE 3RD');
  const fivePlayerRest = await page.locator('#victory-rest').evaluate(element => ({
    text: element.textContent,
    fontSize: Number.parseFloat(getComputedStyle(element).fontSize),
    overflow: element.scrollWidth > element.clientWidth + 1,
  }));
  expect(fivePlayerRest.text).toMatch(/^PLACES: .*4TH .*5TH /);
  expect(fivePlayerRest.text).not.toContain('8TH');
  expect(fivePlayerRest.fontSize).toBeGreaterThanOrEqual(14);
  expect(fivePlayerRest.overflow).toBe(false);
});

test('draw names all tied players without announcing a winner', async ({ page }) => {
  await enterLocalGame(page, '/');
  await expect(page.locator('#game canvas')).toBeVisible();
  await installResults(page, 'score-brawl', ['P1', 'P2', 'P3'], true);
  await expect(page.locator('#victory-title')).toHaveText('DRAW');
  await expect(page.locator('#victory-ties')).toHaveText('TIED PLAYERS: P1 · P2 · P3');
  await expect(page.locator('#victory-title')).toHaveAttribute('aria-label', 'Draw. Tied players: P1, P2, P3');
  await expect(page.locator('#victory-reveal')).not.toContainText('WINNER:');
  const cueCounts = () => page.evaluate(() => {
    const scene = (window as any).__turenkiGame.scene.getScene('StationScene');
    return scene.audioDiagnostics().cueCounts as Record<string, number>;
  });
  expect(await cueCounts()).toMatchObject({ victory: 1, 'match-end': 1 });
  await page.evaluate(() => {
    const scene = (window as any).__turenkiGame.scene.getScene('StationScene');
    scene.update(0, 0);
  });
  expect(await cueCounts()).toMatchObject({ victory: 1, 'match-end': 1 });
});

test('victory cue is emitted once for a match end and is not replayed by skip, reset or rematch start', async ({ page }) => {
  await enterLocalGame(page, '/');
  await expect(page.locator('#game canvas')).toBeVisible();
  await installResults(page, 'score-brawl', ['P1', 'P2', 'P3']);
  const cueCounts = () => page.evaluate(() => {
    const scene = (window as any).__turenkiGame.scene.getScene('StationScene');
    return scene.audioDiagnostics().cueCounts as Record<string, number>;
  });
  await expect.poll(async () => (await cueCounts()).victory).toBe(1);
  expect(await cueCounts()).toMatchObject({ victory: 1, 'match-end': 1 });

  await page.keyboard.press('a');
  await expect(page.locator('#victory-reveal')).not.toHaveClass(/is-revealing/);
  await page.evaluate(() => {
    const scene = (window as any).__turenkiGame.scene.getScene('StationScene');
    scene.update(0, 0); // repeated presentation update of the same match end
  });
  expect(await cueCounts()).toMatchObject({ victory: 1, 'match-end': 1 });

  await page.locator('#reset-match').click();
  await expect(page.locator('#victory-reveal')).toBeHidden();
  await page.keyboard.press('Enter'); // start a rematch; its new end has not happened
  expect(await cueCounts()).toMatchObject({ victory: 1, 'match-end': 1 });
});

test('Last Man Standing carries knockout events across match ticks into the podium ranking', async ({ page }) => {
  await enterLocalGame(page, '/');
  await expect(page.locator('#game canvas')).toBeVisible();
  await page.evaluate(async () => {
    const moduleUrl = '/src/game/simulation/step.ts';
    const simulation = await import(/* @vite-ignore */ moduleUrl);
    const scene = (window as any).__turenkiGame.scene.getScene('StationScene');
    scene.selectedMode = 'last-man-standing';
    const state = simulation.createState({ ids: ['P1', 'P2', 'P3', 'P4'], phase: 'fighting', mode: 'last-man-standing' });
    const [p1, p2, p3, p4] = state.fighters;
    for (const fighter of state.fighters) { fighter.y = 160; fighter.health = 10; }
    Object.assign(p4, { x: 100, facing: 1, attackMove: 'punch', attackFrames: 17 });
    Object.assign(p1, { x: 120 });
    Object.assign(p3, { x: 200 });
    Object.assign(p2, { x: 220 });
    scene.state = state;
    scene.matchEvents = [];
    scene.resultPresentationReady = false;
    scene.elapsedMs = 0;
    scene.update(0, 17);
    Object.assign(scene.state.fighters.find((fighter: any) => fighter.id === 'P3'), { attackMove: 'punch', attackFrames: 17 });
    scene.update(0, 17);
    const observed = scene.matchEvents.filter((event: any) => event.type === 'Knockout').map((event: any) => event.target);
    if (observed.join(',') !== 'P1,P2') throw new Error(`Unexpected observed KO sequence: ${observed.join(',')}`);
    const ended = scene.state;
    ended.phase = 'results';
    ended.fighters.find((fighter: any) => fighter.id === 'P3').eliminated = true;
    ended.events = [{ tick: ended.tick, type: 'MatchEnded', reason: 'elimination', winner: 'P4' }];
    scene.state = ended;
    scene.update(0, 0);
  });
  await expect(page.locator('#victory-title')).toHaveText('P4');
  await expect(page.locator('#victory-podium li').nth(0)).toHaveAttribute('aria-label', '2ND place, P2, SURVIVAL PLACE 2ND');
  await expect(page.locator('#victory-podium li').nth(1)).toHaveAttribute('aria-label', '3RD place, P1, SURVIVAL PLACE 3RD');
});

test('keyboard or pointer skips the flourish but keeps the static podium', async ({ page }) => {
  await enterLocalGame(page, '/');
  await expect(page.locator('#game canvas')).toBeVisible();
  await installResults(page, 'score-brawl', ['P1', 'P2', 'P3']);
  await expect(page.locator('#victory-reveal')).toHaveClass(/is-revealing/);
  await page.keyboard.press('a');
  await expect(page.locator('#victory-reveal')).not.toHaveClass(/is-revealing/);
  await expect(page.locator('#victory-title')).toHaveText('P1');

  // Reinstall results to restart the reveal, then an unrelated click skips it.
  await installResults(page, 'score-brawl', ['P1', 'P2', 'P3']);
  await page.locator('main h1').click({ force: true });
  await expect(page.locator('#victory-reveal')).not.toHaveClass(/is-revealing/);
});

test('reduced motion starts with a static podium and no reveal timer', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await enterLocalGame(page, '/');
  await expect(page.locator('#game canvas')).toBeVisible();
  await installResults(page, 'deathmatch', ['P1', 'P2', 'P3']);
  await expect(page.locator('#victory-reveal')).not.toHaveClass(/is-revealing/);
  await expect(page.locator('#victory-title')).toHaveText('P1');
  const state = await page.evaluate(() => {
    const scene = (window as any).__turenkiGame.scene.getScene('StationScene');
    return { timer: scene.revealTimer ?? null, motion: matchMedia('(prefers-reduced-motion: reduce)').matches };
  });
  expect(state).toEqual({ timer: null, motion: true });
});

test('RESET button and Esc return to the lobby during reveal and clear timers', async ({ page }) => {
  await enterLocalGame(page, '/');
  await expect(page.locator('#game canvas')).toBeVisible();
  await installResults(page, 'score-brawl', ['P1', 'P2', 'P3']);
  await page.locator('#reset-match').click();
  await expect(page.locator('#victory-reveal')).toBeHidden();
  await expect(page.locator('#match-status')).toHaveAttribute('aria-label', /LOBBY/);
  expect(await page.evaluate(() => (window as any).__turenkiGame.scene.getScene('StationScene').revealTimer ?? null)).toBeNull();

  await installResults(page, 'score-brawl', ['P1', 'P2', 'P3']);
  await page.keyboard.press('Escape');
  await expect(page.locator('#victory-reveal')).toBeHidden();
  await expect(page.locator('#match-status')).toHaveAttribute('aria-label', /LOBBY/);
});

test('the single winner strikes a pose that moves, and skipping shows its final frame', async ({ page }) => {
  await enterLocalGame(page, '/');
  await expect(page.locator('#game canvas')).toBeVisible();
  await installResults(page, 'score-brawl', ['P1', 'P2', 'P3']);
  const pose = page.locator('#victory-pose');
  await expect(pose).toBeVisible();
  await expect(pose).toHaveAttribute('src', /^data:image\//);
  const firstFrame = await pose.getAttribute('src');
  // The frames change while the reveal runs: observed, not timed.
  await expect.poll(() => pose.getAttribute('src')).not.toBe(firstFrame);
  await page.keyboard.press('a');
  await expect(page.locator('#victory-reveal')).not.toHaveClass(/is-revealing/);
  await expect.poll(() => page.evaluate(() =>
    (window as any).__turenkiGame.scene.getScene('StationScene').victoryPose?.isLast)).toBe(true);
  await expect(pose).toBeVisible();
  await expect(page.locator('#victory-title')).toHaveText('P1');
});

test('a draw and a wave the enemies win show no pose', async ({ page }) => {
  await enterLocalGame(page, '/');
  await expect(page.locator('#game canvas')).toBeVisible();
  await installResults(page, 'score-brawl', ['P1', 'P2', 'P3'], true);
  await expect(page.locator('#victory-title')).toHaveText('DRAW');
  await expect(page.locator('#victory-pose')).toBeHidden();
  await page.keyboard.press('a');
  await page.evaluate(async () => {
    const moduleUrl = '/src/game/simulation/step.ts';
    const simulation = await import(/* @vite-ignore */ moduleUrl);
    const scene = (window as any).__turenkiGame.scene.getScene('StationScene');
    // A wave match ended by the enemies' win: the reason is not `waves-cleared`.
    const state = simulation.createState({ ids: ['P1', 'P2', 'P3'], phase: 'results', mode: 'score-brawl' });
    state.mode = 'wave';
    state.events = [{ tick: 7200, type: 'MatchEnded', reason: 'time', winner: null }];
    state.tick = 7200;
    state.remainingTicks = 0;
    scene.state = state; scene.resultPresentationReady = false; scene.matchEvents = [];
    scene.update(0, 0);
  });
  await expect(page.locator('#victory-reveal')).toBeVisible();
  await expect(page.locator('#victory-pose')).toBeHidden();
});

test('reduced motion shows the victory pose as one frame with no timer', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await enterLocalGame(page, '/');
  await expect(page.locator('#game canvas')).toBeVisible();
  await installResults(page, 'deathmatch', ['P1', 'P2', 'P3']);
  await expect(page.locator('#victory-pose')).toBeVisible();
  const state = await page.evaluate(() => {
    const scene = (window as any).__turenkiGame.scene.getScene('StationScene');
    return { timer: scene.victoryPoseTimer ?? null, last: scene.victoryPose?.isLast ?? null };
  });
  expect(state).toEqual({ timer: null, last: true });
});

test('results screenshots fit all requested viewports with readable, non-clipped labels', async ({ page }) => {
  // Four viewports, each waiting for its reveal to settle.
  test.setTimeout(90_000);
  const outputDirectory = path.join(process.cwd(), 'artifacts', 'm9-victory-viewports');
  await mkdir(outputDirectory, { recursive: true });
  await enterLocalGame(page, '/?visual=retro');
  await expect(page.locator('#game canvas')).toBeVisible();
  for (const viewport of [
    { width: 640, height: 360, label: '640x360' },
    { width: 1280, height: 720, label: '1280x720' },
    { width: 1920, height: 1080, label: '1920x1080' },
    { width: 390, height: 844, label: '390x844' },
  ]) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await installResults(page, 'score-brawl');
    await revealSettled(page);
    await page.screenshot({ path: path.join(outputDirectory, `${viewport.label}.png`) });
    const layout = await page.evaluate(() => {
      const panel = document.getElementById('victory-reveal')!;
      const canvas = document.querySelector<HTMLCanvasElement>('#game canvas')!;
      const text = Array.from(panel.querySelectorAll<HTMLElement>('.victory-kicker, .victory-title, .victory-ties, .victory-place, .victory-rest, .victory-skip'));
      const rect = panel.getBoundingClientRect();
      const canvasRect = canvas.getBoundingClientRect();
      const coveredHeight = Math.max(0, Math.min(rect.bottom, canvasRect.bottom) - Math.max(rect.top, canvasRect.top));
      return {
        panel: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom },
        sizes: text.map(element => Number.parseFloat(getComputedStyle(element).fontSize)),
        overflow: Array.from(panel.querySelectorAll<HTMLElement>('*'))
          .filter(element => !element.classList.contains('victory-burst') && element.scrollWidth > element.clientWidth + 1)
          .map(element => ({ className: element.className, scrollWidth: element.scrollWidth, clientWidth: element.clientWidth })),
        verticalOverflow: panel.scrollHeight > panel.clientHeight + 1,
        viewportHeight: window.innerHeight,
        visibleArenaRatio: (canvasRect.height - coveredHeight) / canvasRect.height,
        title: document.getElementById('victory-title')?.textContent,
        rest: document.getElementById('victory-rest')?.textContent,
        requiredText: Array.from(panel.querySelectorAll<HTMLElement>('.victory-kicker, .victory-title, .victory-podium, .victory-rest, .victory-skip'))
          .filter(element => getComputedStyle(element).display !== 'none' && element.getClientRects().length > 0)
          .map(element => element.textContent?.trim() ?? ''),
      };
    });
    expect(layout.sizes.every(size => size >= 14)).toBe(true);
    expect(layout.overflow).toEqual([]);
    expect(layout.verticalOverflow).toBe(false);
    if (viewport.height <= 420) {
      expect(layout.visibleArenaRatio, 'visibleArenaRatio must stay at or above 0.6 (base layout 0.57, compact layout 0.65)')
        .toBeGreaterThanOrEqual(0.6);
    }
    expect(layout.panel.bottom).toBeLessThanOrEqual(layout.viewportHeight);
    expect(layout.title).toBe('P1');
    expect(layout.rest).toContain('8TH P8');
    expect(layout.requiredText[0]).toBe('FINAL PLACES');
    expect(layout.requiredText).toContain('P1');
    expect(layout.requiredText.some(text => text.includes('P2') && text.includes('P3'))).toBe(true);
    expect(layout.requiredText.some(text => text.includes('PLACES:') && text.includes('8TH P8'))).toBe(true);
    expect(layout.requiredText.some(text => text.includes('PRESS ANY KEY'))).toBe(true);
    if (viewport.height <= 420) console.log(`M9_RESULT_VISIBLE_ARENA_RATIO ${viewport.width}x${viewport.height}: ${layout.visibleArenaRatio}`);
  }
  await page.setViewportSize({ width: 640, height: 360 });
  await installResults(page, 'score-brawl');
  await revealSettled(page);
  await page.screenshot({ path: path.join(outputDirectory, '640x360-native-capture.png') });
});
