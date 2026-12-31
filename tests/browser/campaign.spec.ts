import { expect, test, type Page } from '@playwright/test';
import { enterLocalGame, pauseLocalScene, resumeLocalScene } from './titleFlow';
import { readyRoster } from './readyRoster';

/**
 * CAMPAIGN-LOCAL-UI: the three-match campaign prototype in the local lobby.
 *
 * Matches run through the real scene, `step` and the campaign reducer: the
 * countdown and the clock are never written. To get a wanted result within the
 * test's time the harness only moves fighters, lowers health and holds bots
 * stunned (`HARNESS` below); hits, knockouts, waves and results are the rules'.
 */

const PANEL = '#campaign-panel';
const CARD = '#victory-reveal';
const LINE = '#victory-campaign';

const scene = <T>(page: Page, read: string): Promise<T> => page.evaluate(
  body => new Function('scene', body)((window as any).__turenkiGame.scene.getScene('StationScene')), read);

type Diagnostics = {
  active: boolean; arena: string; backdrop: string | null;
  campaign: null | { campaignId: string; generation: number; version: number; stage: number; retries: number; attempts: number;
    results: Array<{ stageId: string; outcome: string }> };
  ticket: null | { attempt: number };
};
const campaign = (page: Page) => scene<Diagnostics>(page, 'return scene.campaignDiagnostics();');
const phase = (page: Page) => scene<string>(page, 'return scene.state.phase;');
const lobbyOf = (page: Page) => scene<object>(page, `return {
  ids: scene.state.fighters.map(f => f.id), bots: [...scene.botSlots].sort(), mode: scene.selectedMode,
  players: scene.selectedPlayerCount, options: scene.matchOptions };`);

/**
 * HARNESS. Runs the scene's own fixed-step loop until the match is over.
 * `attack` puts every standing opponent within P1's reach at one health while
 * the punch key is held; otherwise every bot is held stunned and apart, so that
 * only the clock runs. `lead` gives a bot a score to lose a timed match by.
 */
async function playOut(page: Page, how: { attack?: boolean; lead?: string } = {}): Promise<void> {
  await expect.poll(() => phase(page)).toMatch(/countdown|fighting/);
  // The countdown is played, not written: the reducer checks the match clock.
  await page.evaluate(() => {
    const game = (window as any).__turenkiGame.scene.getScene('StationScene');
    while (game.state.phase === 'countdown') game.update(0, 250);
  });
  if (how.attack) await page.keyboard.down('f');
  await pauseLocalScene(page);
  await page.evaluate(async ({ attack, lead }) => {
    const game = (window as any).__turenkiGame.scene.getScene('StationScene');
    for (let batch = 0; game.state.phase !== 'results'; batch++) {
      if (batch > 2000) throw new Error('the match did not end');
      const [me, ...others] = game.state.fighters;
      if (attack) {
        Object.assign(me, { x: 150, y: 200, z: 0, facing: 1, health: 100, hitstun: 0 });
        delete me.downTicks; delete me.knockback;
        for (const other of others) {
          if (!other.eliminated) Object.assign(other, { x: 170, y: 200, z: 0, health: 1, protection: 0, hitstun: 30 });
        }
        // A punch needs a fresh press.
        game.pressedKeyboardCodes.delete('KeyF');
        game.update(0, 100);
        game.pressedKeyboardCodes.add('KeyF');
        game.update(0, 150);
      } else {
        others.forEach((other: any, index: number) => Object.assign(other, { x: 250 + index * 90, y: 200, hitstun: 1000 }));
        Object.assign(me, { x: 80, y: 200 });
        if (lead) game.state.fighters.find((f: any) => f.id === lead).score = 5;
        game.update(0, 250);
      }
      if (batch % 20 === 19) await new Promise(resolve => requestAnimationFrame(resolve));
    }
  }, how);
  if (how.attack) await page.keyboard.up('f');
  await resumeLocalScene(page);
  await expect(page.locator(CARD)).toBeVisible();
}

/** Wins the running match: one real punch for a score match, then the clock; knockouts decide the others. */
async function winStage(page: Page): Promise<void> {
  const mode = await scene<string>(page, "return scene.state.mode ?? 'score-brawl';");
  if (mode !== 'score-brawl') return playOut(page, { attack: true });
  await page.evaluate(() => {
    const game = (window as any).__turenkiGame.scene.getScene('StationScene');
    while (game.state.phase === 'countdown') game.update(0, 250);
    for (let tries = 0; game.state.fighters[0].score === 0; tries++) {
      if (tries > 100) throw new Error('the punch did not land');
      const [me, other] = game.state.fighters;
      Object.assign(me, { x: 150, y: 200, z: 0, facing: 1, hitstun: 0 });
      Object.assign(other, { x: 170, y: 200, z: 0, protection: 0, hitstun: 30 });
      game.pressedKeyboardCodes.delete('KeyF');
      game.update(0, 100);
      game.pressedKeyboardCodes.add('KeyF');
      game.update(0, 150);
    }
    game.pressedKeyboardCodes.delete('KeyF');
  });
  await playOut(page);
}

/** Enter on the result card: back to the campaign's card. */
async function goOn(page: Page): Promise<void> {
  await page.keyboard.down('Enter');
  await expect(page.locator(PANEL)).toBeVisible();
  await page.keyboard.up('Enter');
  await expect(page.locator(CARD)).toBeHidden();
}

/** Enter on the campaign card starts the stage. */
async function startStage(page: Page): Promise<void> {
  await page.keyboard.down('Enter');
  await expect(page.locator(PANEL)).toBeHidden();
  await page.keyboard.up('Enter');
  expect(await phase(page)).toBe('countdown');
}

const fitsTheGame = (page: Page, selector: string) => page.locator(selector).evaluate(card => {
  const box = card.getBoundingClientRect();
  const game = document.querySelector('#game')!.getBoundingClientRect();
  return box.top >= game.top && box.bottom <= Math.min(game.bottom, window.innerHeight) && box.left >= game.left
    && box.right <= game.right && card.scrollHeight - card.clientHeight <= 1;
});

test('three stages: loss and draw retry, wins advance, completion and back to the same lobby', async ({ page }, info) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 640, height: 360 });
  await enterLocalGame(page);
  await page.locator('[data-player="P1"] .hud-alias').fill('Testaaja');
  // A lobby unlike the campaign's: none of this may reach its matches, and all of it comes back.
  await page.selectOption('#player-count', '2');
  await page.selectOption('#bot-count', '1');
  await page.selectOption('#match-series', '3');
  await page.selectOption('#match-items', 'off');
  await page.selectOption('#bot-difficulty', 'hard');
  const lobby = await lobbyOf(page);

  await page.click('#campaign-match');
  await expect(page.locator(PANEL)).toBeVisible();
  await expect(page.locator(PANEL)).toContainText('KOKEILU');
  await expect(page.locator('#lobby-actions')).toBeHidden();
  await expect(page.locator('#display-scale')).toBeDisabled();
  await expect(page.locator('[data-player="P2"]')).toBeHidden();
  await expect(page.locator('[data-player="P1"] .hud-ready')).toBeHidden();
  await expect(page.locator('#campaign-stages li')).toHaveCount(3);
  await expect(page.locator('#campaign-play')).toHaveText('ALOITA VAIHE 1');
  expect(await fitsTheGame(page, PANEL)).toBe(true);
  await page.screenshot({ path: info.outputPath('campaign-card-640x360.png') });
  // Lobby shortcuts do nothing on the campaign's card.
  for (const key of ['b', 'v', 'o', 'Shift']) await page.keyboard.press(key, { delay: 80 });
  expect(await scene(page, 'return scene.state.fighters.map(f => f.id);')).toEqual(['P1']);

  // Stage 1, lost: a bot leads when time runs out.
  await startStage(page);
  expect(await scene(page, `return { ids: scene.state.fighters.map(f => f.id), mode: scene.state.mode ?? 'score-brawl',
    arena: scene.state.arena ?? 'station', items: scene.state.itemsOff ?? false, skill: scene.state.botDifficulty ?? 'normal',
    bots: [...scene.botSlots] };`)).toEqual(
    { ids: ['P1', 'P2', 'P3'], mode: 'score-brawl', arena: 'station', items: false, skill: 'normal', bots: ['P2', 'P3'] });
  await expect(page.locator('[data-player="P3"]')).toBeVisible();
  await playOut(page, { lead: 'P2' });
  await expect(page.locator(LINE)).toContainText('KOKEILU · TAPPIO · vaihe 1/3 uudelleen');
  await expect(page.locator(CARD)).not.toHaveClass(/is-revealing/);
  expect(await fitsTheGame(page, CARD)).toBe(true);
  await goOn(page);
  await expect(page.locator('#campaign-play')).toHaveText('YRITÄ UUDELLEEN (VAIHE 1)');
  expect((await campaign(page)).campaign).toMatchObject({ stage: 0, retries: 1, attempts: 1 });

  // Stage 1 again, drawn: nobody scores.
  await startStage(page);
  await playOut(page);
  await expect(page.locator(LINE)).toContainText('TASAPELI · vaihe 1/3 uudelleen');
  await goOn(page);
  expect((await campaign(page)).campaign).toMatchObject({ stage: 0, retries: 2, attempts: 2 });

  // Stage 1 won, and the arena changes to the next stage's.
  await startStage(page);
  await winStage(page);
  await expect(page.locator(LINE)).toContainText('VOITTO · seuraavaksi vaihe 2/3');
  await expect(page.locator(CARD)).not.toHaveClass(/is-revealing/);
  expect(await fitsTheGame(page, CARD)).toBe(true);
  await page.screenshot({ path: info.outputPath('campaign-result-640x360.png') });
  await goOn(page);
  await expect.poll(async () => (await campaign(page)).backdrop).toBe('arena-mesku-backdrop');
  await expect(page.locator('#campaign-stages li').nth(1)).toHaveAttribute('aria-current', 'step');
  await page.screenshot({ path: info.outputPath('campaign-mesku-640x360.png') });

  await startStage(page);
  expect(await scene(page, 'return [scene.state.mode, scene.state.arena];')).toEqual(['last-man-standing', 'mesku']);
  await page.screenshot({ path: info.outputPath('campaign-mesku-fight.png') });
  await winStage(page);
  await goOn(page);
  await expect.poll(async () => (await campaign(page)).backdrop).toBe('arena-koulu-backdrop');

  await startStage(page);
  expect(await scene(page, 'return [scene.state.mode, scene.state.arena, scene.state.fighters.map(f => f.team)];'))
    .toEqual(['wave', 'koulu', ['players', 'enemies', 'enemies']]);
  await page.screenshot({ path: info.outputPath('campaign-koulu-fight.png') });
  await winStage(page);
  await expect(page.locator(LINE)).toContainText('kampanja läpäisty');
  await goOn(page);
  await expect(page.locator('#campaign-play')).toBeHidden();
  await expect(page.locator('#campaign-status')).toContainText('läpäisty');
  const done = (await campaign(page)).campaign!;
  expect(done.stage).toBe(3);
  expect(done.results.map(result => [result.stageId, result.outcome])).toEqual(
    [['station', 'loss'], ['station', 'draw'], ['station', 'win'], ['mesku', 'win'], ['schoolyard', 'win']]);
  // The human's name is shown, never kept in the campaign.
  expect(JSON.stringify(done)).not.toContain('Testaaja');
  // Enter has nothing left to start.
  await page.keyboard.press('Enter', { delay: 80 });
  expect(await phase(page)).toBe('lobby');

  await page.click('#campaign-leave');
  await expect(page.locator(PANEL)).toBeHidden();
  await expect(page.locator('#lobby-actions')).toBeVisible();
  await expect(page.locator('#display-scale')).toBeEnabled();
  await expect.poll(async () => (await campaign(page)).backdrop).toBe('station-backdrop');
  expect((await campaign(page)).campaign).toBeNull();
  expect(await lobbyOf(page)).toEqual(lobby);
  expect(errors).toEqual([]);
});

test('leaving a match keeps the stage, leaving the card ends the campaign, a new one ignores the old result', async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await enterLocalGame(page, '/?arena=kkauppa');
  await page.click('#campaign-match');
  await expect.poll(async () => (await campaign(page)).backdrop).toBe('station-backdrop');
  await startStage(page);
  await scene(page, 'window.__old = { ticket: scene.campaignDiagnostics().ticket };');

  // Pause, then RESET in the match: the card again, nothing recorded.
  await page.keyboard.press('p');
  await expect(page.locator('#pause-match')).toHaveText('RESUME');
  await page.click('#reset-match');
  await expect(page.locator(PANEL)).toBeVisible();
  expect((await campaign(page)).campaign).toMatchObject({ stage: 0, attempts: 1, results: [] });
  await expect(page.locator('#pause-match')).toBeDisabled();
  await expect(page.locator('#reset-match')).toHaveAttribute('aria-label', /Leave the campaign/);

  // One press of Escape in a match goes back one level only, however long it is held.
  await startStage(page);
  await expect(page.locator('#reset-match')).toHaveAttribute('aria-label', /The stage stays/);
  await page.keyboard.down('Escape');
  await expect(page.locator(PANEL)).toBeVisible();
  await page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  await page.keyboard.up('Escape');
  expect((await campaign(page)).campaign).toMatchObject({ stage: 0, attempts: 2, results: [] });

  // Escape on the card: out to the lobby, in the arena the player had chosen.
  await page.keyboard.press('Escape');
  await expect(page.locator(PANEL)).toBeHidden();
  await expect(page.locator('#lobby-actions')).toBeVisible();
  await expect.poll(async () => (await campaign(page)).backdrop).toBe('arena-kkauppa-backdrop');
  expect((await campaign(page)).active).toBe(false);

  const first = 1;
  await page.click('#campaign-match');
  const fresh = (await campaign(page)).campaign!;
  expect(fresh).toMatchObject({ stage: 0, attempts: 0, results: [] });
  expect(fresh.generation).toBeGreaterThan(first);
  await startStage(page);
  // The first campaign's report, arriving now, changes nothing.
  const refused = await scene<{ applied: boolean; reason: string; same: boolean }>(page, `
    const before = scene.campaigns.campaign;
    const answer = scene.campaigns.record({ ticket: window.__old.ticket, finished: scene.state });
    return { applied: answer.applied, reason: answer.reason, same: scene.campaigns.campaign === before };`);
  expect(refused).toEqual({ applied: false, reason: 'wrong-campaign', same: true });

  await winStage(page);
  expect((await campaign(page)).campaign).toMatchObject({ stage: 1 });
  // RESET on the result card keeps the recorded win.
  await page.click('#reset-match');
  await expect(page.locator('#campaign-play')).toHaveText('ALOITA VAIHE 2');
  await page.click('#campaign-leave');

  // The other local modes work as before: a series match with its rematch, and practice.
  await page.selectOption('#player-count', '2');
  await page.selectOption('#bot-count', '1');
  await page.selectOption('#match-series', '3');
  await readyRoster(page, 2, 'P1');
  await page.click('#start-match');
  await expect(page.locator('#series-status')).toBeVisible();
  await playOut(page, { lead: 'P2' });
  await expect(page.locator(LINE)).toBeHidden();
  await page.keyboard.down('Enter');
  await expect.poll(() => phase(page)).toBe('countdown');
  await page.keyboard.up('Enter');
  expect(await scene(page, 'return [scene.series.played, scene.state.arena, scene.state.fighters.length];'))
    .toEqual([1, 'kkauppa', 2]);
  await page.keyboard.press('Escape');
  await expect(page.locator('#lobby-actions')).toBeVisible();
  await page.click('#practice-match');
  await expect(page.locator('#practice-panel')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#lobby-actions')).toBeVisible();
  expect(errors).toEqual([]);
});

test('a gamepad plays the campaign, and the playtest export tells the stage settings', async ({ page }) => {
  test.setTimeout(150_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    const held = new Set<number>();
    (window as any).__held = held;
    navigator.getGamepads = () => [{
      index: 0, id: 'test pad', connected: true, mapping: 'standard', axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 16 }, (_, button) => ({ pressed: held.has(button), value: held.has(button) ? 1 : 0 })),
    } as unknown as Gamepad];
  });
  const frames = () => page.evaluate(() => new Promise<void>(done => {
    requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => done())));
  }));
  const press = async (button: number): Promise<void> => {
    await frames();
    await page.evaluate(index => (window as any).__held.add(index), button);
    await frames();
    await page.evaluate(index => (window as any).__held.delete(index), button);
    await frames();
  };
  await enterLocalGame(page, '/?playtest=1');
  await page.selectOption('#match-items', 'off');
  await page.selectOption('#match-length', '1');
  await page.locator('#campaign-match').focus();
  await press(0);
  await expect(page.locator(PANEL)).toBeVisible();
  await press(13);
  await expect(page.locator('#campaign-play')).toBeFocused();
  await press(0);
  await expect(page.locator(PANEL)).toBeHidden();
  expect(await scene(page, 'return [scene.gamepadSlots.get(0), scene.state.phase, scene.state.remainingTicks];'))
    .toEqual(['P1', 'countdown', 7200]);

  // Start pauses and resumes, as in any local match.
  await press(9);
  await expect(page.locator('#pause-match')).toHaveText('RESUME');
  await press(9);
  await expect(page.locator('#pause-match')).toHaveText('PAUSE');

  await playOut(page, { lead: 'P2' });
  await expect(page.locator(LINE)).toContainText('TAPPIO');
  const [download] = await Promise.all([page.waitForEvent('download'), press(8)]);
  const data = JSON.parse(await (await import('node:fs/promises')).readFile(await download.path(), 'utf8'));
  expect(data.match).toMatchObject({ mode: 'score-brawl', arena: 'station' });
  expect(data.settings).toEqual({ durationMinutes: 2, botDifficulty: 'normal', items: true, hazards: true });
  expect(data.series).toEqual({ length: 1, match: 1 });

  // Start goes on to the card and from there into the retry.
  await press(9);
  await expect(page.locator(PANEL)).toBeVisible();
  await press(9);
  await expect(page.locator(PANEL)).toBeHidden();
  expect((await campaign(page)).campaign).toMatchObject({ stage: 0, retries: 1, attempts: 2 });
});
