import { readFile } from 'node:fs/promises';
import { expect, test, type Download, type Page } from '@playwright/test';
import { enterLocalGame } from './titleFlow';
import { readyRoster } from './readyRoster';

/** PLAYTEST-LOCAL-EXPORT: the opt-in JSON file of the local result card. */

const CARD = '#victory-reveal';
const NAME = 'Salainen';

const scene = <T>(page: Page, read: string): Promise<T> => page.evaluate(
  body => new Function('scene', body)((window as any).__turenkiGame.scene.getScene('StationScene')), read);

/** Starts a match and ends it at once; the reveal is still running when this returns. */
async function finishMatch(page: Page): Promise<void> {
  await scene(page, 'scene.state.countdownTicks = 1;');
  await expect.poll(() => scene(page, 'return scene.state.phase;'), { timeout: 30_000 }).toBe('fighting');
  await scene(page, 'scene.state.remainingTicks = 1;');
  await expect(page.locator(CARD)).toBeVisible({ timeout: 20_000 });
}

async function openResult(page: Page, path: string, bots = 7): Promise<void> {
  await page.setViewportSize({ width: 640, height: 360 });
  await enterLocalGame(page, path);
  await page.locator('[data-player="P1"] .hud-alias').fill(NAME);
  await page.selectOption('#player-count', String(bots + 1));
  await page.selectOption('#bot-count', String(bots));
  await page.selectOption('#match-series', '3');
  await readyRoster(page, bots + 1, 'P1');
  await page.click('#start-match');
  await finishMatch(page);
}

/** One standard-mapping pad whose buttons the test holds; its id is a would-be leak. */
async function fakePad(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const pressed = new Set<number>();
    (window as any).__pad = pressed;
    Object.defineProperty(navigator, 'getGamepads', {
      value: () => [{
        index: 0, id: 'Secret Pad 045e', connected: true, mapping: 'standard', axes: [0, 0],
        buttons: Array.from({ length: 16 }, (_, button) => ({ pressed: pressed.has(button) })),
      }],
    });
  });
}

async function holdButton(page: Page, button: number, down: boolean): Promise<void> {
  await page.evaluate(([index, on]) => {
    const pressed = (window as any).__pad as Set<number>;
    if (on) pressed.add(index as number); else pressed.delete(index as number);
  }, [button, down]);
  await frames(page);
}

/** Lets the frames and any would-be download happen. */
const frames = (page: Page) => page.evaluate(() => new Promise<void>(resolve => {
  let left = 10;
  const next = (): void => { if (--left) requestAnimationFrame(next); else resolve(); };
  requestAnimationFrame(next);
}));

const content = async (download: Download) => JSON.parse(await readFile(await download.path(), 'utf8'));
const revealed = (page: Page) => expect(page.locator(CARD)).not.toHaveClass(/is-revealing/);
/** Everything of the match that a save must leave alone. */
const match = (page: Page) =>
  scene<string>(page, 'return JSON.stringify([scene.state, scene.series, scene.matchStats, scene.seriesStats]);');

test('without ?playtest=1 the result card has no export and saves nothing', async ({ page }) => {
  test.setTimeout(90_000);
  const downloads: Download[] = [];
  page.on('download', download => downloads.push(download));
  await openResult(page, '/?playtest=0', 1);
  await page.keyboard.press('e');
  await revealed(page);
  await page.keyboard.press('3');
  await page.keyboard.press('e');
  await frames(page);
  await expect(page.locator('.playtest-export')).toHaveCount(0);
  expect(downloads).toEqual([]);
});

test('opt-in export: skipping saves nothing, a deliberate key writes only the listed fields', async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  const downloads: Download[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('download', download => downloads.push(download));
  await openResult(page, '/?playtest=1');

  // The controls come after the reveal, and the press that skips it does only that.
  await expect(page.locator(CARD)).toHaveClass(/is-revealing/);
  await expect(page.locator('.playtest-export')).toBeHidden();
  await page.keyboard.press('e');
  await revealed(page);
  await expect(page.locator('.playtest-export')).toBeVisible();
  await frames(page);
  expect(downloads).toEqual([]);

  // Eight fighters, a series and the controls fit the card at 640x360.
  const size = await page.locator(CARD).evaluate(card => ({
    overflow: card.scrollHeight - card.clientHeight,
    card: card.getBoundingClientRect(),
    row: card.querySelector('.playtest-export')!.getBoundingClientRect(),
  }));
  expect(size.overflow).toBeLessThanOrEqual(1);
  expect(size.row.top).toBeGreaterThanOrEqual(size.card.top);
  expect(size.row.bottom).toBeLessThanOrEqual(size.card.bottom);
  expect(size.card.bottom).toBeLessThanOrEqual(360);
  await page.screenshot({ path: info.outputPath('playtest-export-640x360.png') });

  const before = await match(page);
  const requests: string[] = [];
  page.on('request', request => { if (!/^(blob|data):/.test(request.url())) requests.push(request.url()); });

  await page.keyboard.press('4');
  await expect(page.locator('.playtest-rating')).toHaveValue('4');
  const [first] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('e')]);
  expect(first.suggestedFilename()).toBe('turenkifight-playtest.json');
  const data = await content(first);
  expect(Object.keys(data)).toEqual(['format', 'schemaVersion', 'rating', 'match', 'settings', 'series', 'fighters']);
  expect(data.rating).toBe(4);
  expect(data.match).toMatchObject({ mode: 'score-brawl', arena: 'station', endReason: 'time' });
  expect(data.match.fightSeconds).toEqual(expect.any(Number));
  expect(data.series).toEqual({ length: 3, match: 1 });
  expect(data.fighters).toHaveLength(8);
  expect(data.fighters.map((fighter: { control: string }) => fighter.control)).toEqual(['human', ...Array(7).fill('bot')]);
  expect(JSON.stringify(data)).not.toContain(NAME);

  // Tab reaches the button; Enter saves once and does not start the next match, even when held.
  await page.locator('.playtest-rating').focus();
  await page.keyboard.press('Tab');
  await expect(page.locator('.playtest-save')).toBeFocused();
  await page.keyboard.down('Enter');
  await page.keyboard.down('Enter');
  await frames(page);
  expect(downloads).toHaveLength(1);
  await Promise.all([page.waitForEvent('download'), page.keyboard.up('Enter')]);
  await frames(page);
  expect(downloads).toHaveLength(2);
  await expect(page.locator(CARD)).toBeVisible();

  // Space on the button and a click save too.
  await page.locator('.playtest-save').focus();
  await Promise.all([page.waitForEvent('download'), page.keyboard.press('Space')]);
  await Promise.all([page.waitForEvent('download'), page.locator('.playtest-save').click()]);

  // Behind the statistics the hot key does nothing.
  await page.keyboard.press('t');
  await expect(page.locator('.playtest-export')).toBeHidden();
  await page.keyboard.press('e');
  await frames(page);
  await page.keyboard.press('t');
  await page.keyboard.press('t');
  await expect(page.locator('.playtest-export')).toBeVisible();
  expect(downloads).toHaveLength(4);

  expect(await match(page)).toBe(before);
  expect(requests).toEqual([]);

  // With nothing focused Enter still starts the next match, and its card starts unrated.
  await page.keyboard.down('Enter');
  await expect(page.locator(CARD)).toBeHidden({ timeout: 20_000 });
  await page.keyboard.up('Enter');
  await finishMatch(page);
  await page.keyboard.press('Shift');
  await revealed(page);
  await expect(page.locator('.playtest-rating')).toHaveValue('');
  expect(downloads).toHaveLength(4);
  expect(errors).toEqual([]);
});

test('opt-in export with a gamepad: LB and RB rate, View saves', async ({ page }) => {
  test.setTimeout(90_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await fakePad(page);
  const downloads: Download[] = [];
  page.on('download', download => downloads.push(download));
  await openResult(page, '/?playtest=1', 1);
  await expect(page.locator('.playtest-export')).toBeVisible();

  const hold = (button: number, down: boolean) => holdButton(page, button, down);
  for (let i = 0; i < 2; i++) { await hold(5, true); await hold(5, false); }
  await expect(page.locator('.playtest-rating')).toHaveValue('2');
  // Punching on the result card saves nothing.
  await hold(2, true);
  await hold(2, false);
  expect(downloads).toEqual([]);
  const [download] = await Promise.all([page.waitForEvent('download'), hold(8, true)]);
  await frames(page);
  expect(downloads).toHaveLength(1);
  const data = await content(download);
  expect(data.rating).toBe(2);
  expect(JSON.stringify(data)).not.toContain('Secret Pad');
});

test('reduced motion: a View held into the results is not a press, and Start still only rematches', async ({ page }) => {
  test.setTimeout(120_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await fakePad(page);
  const downloads: Download[] = [];
  page.on('download', download => downloads.push(download));
  await page.setViewportSize({ width: 640, height: 360 });
  await enterLocalGame(page, '/?playtest=1');
  await page.selectOption('#player-count', '2');
  await page.selectOption('#bot-count', '1');
  await readyRoster(page, 2, 'P1');
  await page.click('#start-match');

  // View is already down when the match ends; there is no reveal to hide behind.
  await holdButton(page, 8, true);
  await finishMatch(page);
  await expect(page.locator(CARD)).not.toHaveClass(/is-revealing/);
  await expect(page.locator('.playtest-export')).toBeVisible();
  await frames(page);
  expect(downloads).toEqual([]);
  await holdButton(page, 8, false);
  await Promise.all([page.waitForEvent('download'), holdButton(page, 8, true)]);
  await holdButton(page, 8, false);

  // Start on the result card begins the rematch and saves no file.
  await holdButton(page, 9, true);
  await expect.poll(() => scene(page, 'return scene.state.phase;'), { timeout: 30_000 }).not.toBe('results');
  await expect(page.locator(CARD)).toBeHidden();
  await holdButton(page, 9, false);
  await frames(page);
  expect(downloads).toHaveLength(1);
});

test('a hot key that a player has remapped to fight neither saves nor is advertised; the button still works', async ({ page }) => {
  test.setTimeout(150_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const downloads: Download[] = [];
  page.on('download', download => downloads.push(download));
  const button = page.locator('.playtest-save');
  const rating = page.locator('.playtest-rating');
  const editKeys = async (edit: () => Promise<void>): Promise<void> => {
    await page.locator('#keyboard-editor > summary').click();
    await edit();
    await page.locator('#keyboard-editor > summary').click();
    // Back to the game surface, as a player who goes on to start the match.
    await page.locator(':focus').evaluateAll(elements => elements.forEach(el => (el as HTMLElement).blur()));
  };
  const play = async (): Promise<void> => {
    await readyRoster(page, 2, 'P1');
    await page.click('#start-match');
    await finishMatch(page);
    await expect(page.locator('.playtest-export')).toBeVisible();
  };
  const advertised = async (): Promise<void> => {
    await expect(button).toHaveText('TALLENNA JSON (E / VIEW)');
    await expect(button).toHaveAttribute('aria-keyshortcuts', 'E');
    await expect(rating).toHaveAccessibleName(/näppäimet 0–5, ohjain/);
  };
  const toLobby = async (): Promise<void> => {
    await page.keyboard.press('Escape');
    await expect(page.locator(CARD)).toBeHidden();
  };

  await enterLocalGame(page, '/?playtest=1');
  await page.selectOption('#player-count', '2');
  await page.selectOption('#bot-count', '1');
  await play();
  await advertised();
  await Promise.all([page.waitForEvent('download'), page.keyboard.press('e')]);

  // The same card after a remap: the guidance follows.
  await toLobby();
  await editKeys(async () => {
    await page.locator('#keyboard-slot').selectOption('P1');
    for (const [binding, key] of [['punch', 'e'], ['kick', '3']]) {
      await page.locator(`#keyboard-actions [data-key-binding="${binding}"]`).click();
      await page.keyboard.press(key!);
    }
    await expect(page.locator('#keyboard-actions [data-key-binding="punch"]')).toContainText('PUNCH E');
  });
  await play();
  await expect(button).toHaveText('TALLENNA JSON (VIEW)');
  await expect(button).toHaveAccessibleName('TALLENNA JSON (VIEW)');
  await expect(button).not.toHaveAttribute('aria-keyshortcuts');
  // The number pad's 3 is nobody's, so 3 is still a rating key.
  await expect(rating).toHaveAccessibleName(/näppäimet 0–5, ohjain/);

  await page.keyboard.press('3');
  await page.keyboard.press('e');
  await frames(page);
  await expect(rating).toHaveValue('');
  expect(downloads).toHaveLength(1);
  // A digit nobody fights with still rates; a click and Enter on the button save.
  await page.keyboard.press('5');
  const [clicked] = await Promise.all([page.waitForEvent('download'), button.click()]);
  expect((await content(clicked)).rating).toBe(5);
  await button.focus();
  await Promise.all([page.waitForEvent('download'), page.keyboard.press('Enter')]);
  await expect(page.locator(CARD)).toBeVisible();
  expect(downloads).toHaveLength(3);

  // Restored defaults are advertised again, and work.
  await toLobby();
  await editKeys(() => page.locator('#keyboard-reset-all').click());
  await play();
  await advertised();
  await Promise.all([page.waitForEvent('download'), page.keyboard.press('e')]);
  expect(downloads).toHaveLength(4);
});

/** The wave as the match has it: the enemies still standing and how far it got. */
const wave = (page: Page) => scene<{ phase: string; index: number; countdown: number; enemies: number; tick: number }>(page, `
  const { state } = scene;
  return { phase: state.phase, index: state.wave.index, countdown: state.wave.countdownTicks, tick: state.tick,
    enemies: state.fighters.filter(f => f.team === 'enemies' && !f.eliminated).length };`);

/**
 * Beats the wave that is on with real punches. Only the set-up is shortened: each
 * enemy is brought within reach with one health left. The hit, the knockout, the
 * wave progression and the result are the simulation's own.
 */
async function beatWave(page: Page, index: number): Promise<void> {
  await expect.poll(async () => {
    const now = await wave(page);
    return now.index === index && now.countdown === 0 && now.enemies > 0;
  }, { timeout: 30_000 }).toBe(true);
  await expect.poll(async () => {
    await scene(page, `
      const [me, ...others] = scene.state.fighters;
      Object.assign(me, { x: 150, y: 165, z: 0, facing: 1, health: 100, hitstun: 0 });
      delete me.downTicks; delete me.knockback;
      for (const enemy of others.filter(f => !f.eliminated)) {
        Object.assign(enemy, { x: 170, y: 165, z: 0, health: 1, protection: 0 });
      }`);
    const before = (await wave(page)).tick;
    await page.keyboard.down('f');
    await expect.poll(async () => {
      const now = await wave(page);
      return now.phase === 'results' || now.tick >= before + 3;
    }).toBe(true);
    await page.keyboard.up('f');
    const now = await wave(page);
    return now.phase === 'results' || now.index > index;
  }, { timeout: 60_000, intervals: [100] }).toBe(true);
}

test('a Wave match played to its cleared end exports the team result without touching it', async ({ page }, info) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  const downloads: Download[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('download', download => downloads.push(download));
  await page.setViewportSize({ width: 640, height: 360 });
  await enterLocalGame(page, '/?playtest=1');
  await page.locator('[data-player="P1"] .hud-alias').fill(NAME);
  await page.selectOption('#game-mode', 'wave');
  await page.selectOption('#player-count', '4');
  await page.selectOption('#bot-count', '3');
  await page.selectOption('#match-items', 'off');
  await readyRoster(page, 4, 'P1');
  await page.click('#start-match');
  await scene(page, 'scene.state.countdownTicks = 1;');

  for (let index = 0; index < 3; index++) await beatWave(page, index);

  await expect(page.locator(CARD)).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('#match-status')).toHaveAttribute('aria-label', /REASON: WAVES CLEARED/);
  await revealed(page);
  await expect(page.locator('.playtest-export')).toBeVisible();

  // The card with the Wave result and the controls fits the compact window.
  const size = await page.locator(CARD).evaluate(card => ({
    overflow: card.scrollHeight - card.clientHeight,
    card: card.getBoundingClientRect(),
    row: card.querySelector('.playtest-export')!.getBoundingClientRect(),
  }));
  expect(size.overflow).toBeLessThanOrEqual(1);
  expect(size.row.top).toBeGreaterThanOrEqual(size.card.top);
  expect(size.row.bottom).toBeLessThanOrEqual(size.card.bottom);
  expect(size.row.left).toBeGreaterThanOrEqual(size.card.left);
  expect(size.row.right).toBeLessThanOrEqual(size.card.right);
  expect(size.card.top).toBeGreaterThanOrEqual(0);
  expect(size.card.bottom).toBeLessThanOrEqual(360);
  await page.screenshot({ path: info.outputPath('playtest-export-wave-640x360.png') });

  const fingerprint = () => scene<string>(page, `return JSON.stringify([scene.state, scene.series, scene.matchStats,
    scene.seriesStats, scene.lastResult, scene.resultRanking, scene.matchEvents]);`);
  const before = await fingerprint();
  const requests: string[] = [];
  page.on('request', request => { if (!/^(blob|data):/.test(request.url())) requests.push(request.url()); });
  page.on('websocket', socket => requests.push(socket.url()));

  await page.keyboard.press('2');
  const [download] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('e')]);
  const data = await content(download);
  await frames(page);

  expect(Object.keys(data)).toEqual(['format', 'schemaVersion', 'rating', 'match', 'settings', 'series', 'fighters']);
  expect(data).toMatchObject({ format: 'turenkifight-playtest', schemaVersion: 1, rating: 2 });
  expect(data.match).toEqual({
    mode: 'wave', arena: 'station', endReason: 'waves-cleared', fightSeconds: expect.any(Number), winner: 'players',
  });
  expect(data.settings).toEqual({ durationMinutes: 2, botDifficulty: 'normal', items: false, hazards: true });
  expect(data.series).toEqual({ length: 1, match: 1 });
  expect(data.fighters.map((fighter: object) => Object.keys(fighter)))
    .toEqual(Array(4).fill(['slot', 'control', 'type', 'place', 'stats']));
  expect(data.fighters.map((fighter: { slot: string; control: string }) => [fighter.slot, fighter.control]))
    .toEqual([['P1', 'human'], ['P2', 'bot'], ['P3', 'bot'], ['P4', 'bot']]);
  // Only the player's side has figures; the wave enemies are not counted.
  const [player, ...enemies] = data.fighters;
  expect(Object.keys(player.stats)).toEqual(['hits', 'taken', 'damage', 'throws', 'specials', 'items', 'kos', 'blocks']);
  // One grunt, then two, then the boss and one more.
  expect(player.stats.kos).toBe(5);
  expect(player.stats.hits).toBeGreaterThanOrEqual(5);
  expect(player.place).toBe(1);
  expect(enemies.map((fighter: { stats: unknown }) => fighter.stats)).toEqual([null, null, null]);
  expect(JSON.stringify(data)).not.toContain(NAME);

  expect(await fingerprint()).toBe(before);
  expect(requests).toEqual([]);
  expect(downloads).toHaveLength(1);
  expect(errors).toEqual([]);
});
