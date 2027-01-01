import { expect, test, type Page } from '@playwright/test';
import { enterLocalGame, pauseLocalScene, resumeLocalScene } from './titleFlow';

/**
 * TOURNAMENT-UI-LOCAL: the tournament card in the local lobby (docs/TOURNAMENT.md). A bout is an ordinary match
 * through the real scene; bot-only bouts are played by the scene's own bots to their result, and the bracket
 * is read from the card. Nothing is written into the clock or the result.
 */

const PANEL = '#tournament-panel';
const BRACKET = '#tournament-bracket-view';
const SETUP = '#tournament-setup';
const RESULT = '#victory-reveal';

const scene = <T>(page: Page, read: string): Promise<T> => page.evaluate(
  body => new Function('scene', body)((window as any).__turenkiGame.scene.getScene('StationScene')), read);
const phase = (page: Page) => scene<string>(page, 'return scene.state.phase;');
const fighters = (page: Page) => scene<string[]>(page, 'return scene.state.fighters.map(f => f.id);');

/** Runs the bout with the scene's own bots until its result. The Phaser loop is paused, the scene is stepped. */
async function playBotBout(page: Page): Promise<void> {
  await expect.poll(() => phase(page)).toMatch(/countdown|fighting/);
  await pauseLocalScene(page);
  await page.evaluate(async () => {
    const game = (window as any).__turenkiGame.scene.getScene('StationScene');
    for (let batch = 0; game.state.phase !== 'results'; batch++) {
      if (batch > 5000) throw new Error('the bout did not end');
      game.update(0, 250);
      if (batch % 20 === 19) await new Promise(resolve => requestAnimationFrame(resolve));
    }
  });
  await resumeLocalScene(page);
  await expect(page.locator(RESULT)).toBeVisible();
}

/** Enter on the result card: back to the bracket card. */
async function goOn(page: Page): Promise<void> {
  await page.keyboard.down('Enter');
  await expect(page.locator(PANEL)).toBeVisible();
  await page.keyboard.up('Enter');
}

/** The bracket and champion card are the whole lobby: the seat strip, the persona line and KEYS are not shown. */
async function expectLobbyHidden(page: Page): Promise<void> {
  await expect(page.locator('#player-hud')).toBeHidden();
  await expect(page.locator('#keyboard-editor')).toBeHidden();
  await expect(page.locator('.lobby-persona')).toBeHidden();
}

/** Fills the setup: four entrants, all bots, the names given. */
async function fourBots(page: Page, names: string[]): Promise<void> {
  for (const [index, name] of names.entries()) {
    const row = page.locator(`#tournament-entrants li:nth-child(${index + 1})`);
    await row.locator('input').fill(name);
    await row.locator('select').nth(0).selectOption('bot');
  }
}

test('eight entrants: the bracket has seven bouts in three rounds, and the first round is named', async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 360 });
  await enterLocalGame(page);
  await page.click('#tournament-match');
  await page.selectOption('#tournament-size', '8');
  await expect(page.locator('#tournament-entrants li:visible')).toHaveCount(8);
  await page.click('#tournament-begin');
  await expect(page.locator(BRACKET)).toBeVisible();
  await expect(page.locator('#tournament-rounds .tournament-round')).toHaveCount(3);
  await expectLobbyHidden(page);
  await expect(page.locator('#tournament-rounds .tournament-bout')).toHaveCount(7);
  await expect(page.locator('#tournament-play')).toHaveText('PELAA: NELJÄNNESVÄLIERÄ');
  await expect(page.locator('#tournament-status')).toContainText('Seuraava ottelu');
  await page.click('#tournament-leave');
  await expect(page.locator(PANEL)).toBeHidden();
});

test('four bots play the bracket to a champion; Esc keeps the bout; leaving returns to the lobby', async ({ page }) => {
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1280, height: 720 });
  await enterLocalGame(page);
  await page.locator('[data-player="P1"] .hud-alias').fill('Testaaja');

  await page.click('#tournament-match');
  await expect(page.locator(PANEL)).toBeVisible();
  await expect(page.locator(SETUP)).toBeVisible();
  await expect(page.locator(BRACKET)).toBeHidden();
  await expect(page.locator('#lobby-actions')).toBeHidden();
  await expect(page.locator('#display-scale')).toBeDisabled();
  // Four is the first size; the other four rows are hidden. A repeated name is refused and nothing starts.
  await expect(page.locator('#tournament-entrants li:visible')).toHaveCount(4);
  await page.locator('#tournament-entrants li:nth-child(2) input').fill('ada');
  await page.click('#tournament-begin');
  await expect(page.locator('#tournament-message')).toContainText('nimeä');
  await expect(page.locator(BRACKET)).toBeHidden();

  await fourBots(page, ['Ada', 'Bo', 'Cy', 'Dee']);
  await page.selectOption('#tournament-mode', 'score-brawl');
  await page.click('#tournament-begin');
  await expect(page.locator(SETUP)).toBeHidden();
  await expect(page.locator(BRACKET)).toBeVisible();
  await expectLobbyHidden(page);
  await expect(page.locator('#tournament-rounds .tournament-bout')).toHaveCount(3);
  await expect(page.locator('#tournament-rounds .tournament-bout[data-state="current"]')).toHaveCount(1);
  await expect(page.locator('#tournament-status')).toContainText('Seuraava ottelu');
  await expect(page.locator('#tournament-play')).toHaveText('PELAA: VÄLIERÄ');
  // A bracket card has no lobby under it: no joins, and the bots are the entrants'.
  expect(await fighters(page)).toEqual(['P1']);

  // Bout 1 by Enter on the card, left with Esc: the bracket comes back and the bout is still the next one.
  await page.keyboard.down('Enter');
  await expect(page.locator(PANEL)).toBeHidden();
  await page.keyboard.up('Enter');
  expect(await fighters(page)).toEqual(['P1', 'P2']);
  expect(await scene<string[]>(page, 'return [...scene.botSlots].sort();')).toEqual(['P1', 'P2']);
  await expect.poll(() => phase(page)).toMatch(/countdown|fighting/);
  // The intro card names the two entrants, not BOT, as the HUD does.
  const [first, second] = await scene<Array<string | undefined>>(page, "return [scene.aliases.get('P1'), scene.aliases.get('P2')];");
  expect(first && second).toBeTruthy();
  await expect(page.locator('#game .intro-card .intro-row').nth(0).locator('.intro-name')).toHaveText(`P1 ${first}`);
  await expect(page.locator('#game .intro-card .intro-row').nth(1).locator('.intro-name')).toHaveText(`P2 ${second}`);
  await expect(page.locator('#game .intro-card')).not.toContainText('BOT');
  await page.keyboard.down('Escape');
  await expect(page.locator(PANEL)).toBeVisible();
  await page.keyboard.up('Escape');
  await expect(page.locator('#tournament-rounds .tournament-bout[data-state="current"]')).toHaveCount(1);

  // Now the bouts, by the card's button and the bots, until the champion's card.
  for (let bout = 0; bout < 3; bout++) {
    await page.click('#tournament-play');
    await expect(page.locator(PANEL)).toBeHidden();
    await playBotBout(page);
    await goOn(page);
  }
  await expect(page.locator(PANEL)).toHaveClass(/is-champion/);
  await expect(page.locator('#tournament-champion')).toContainText('MESTARI');
  await expect(page.locator('#tournament-play')).toBeHidden();
  await expect(page.locator('#tournament-rounds .tournament-bout[data-state="played"]')).toHaveCount(3);
  await expectLobbyHidden(page);

  // Quit from the champion's card: the lobby comes back as it was, with its own player and no tournament.
  await page.click('#tournament-leave');
  await expect(page.locator(PANEL)).toBeHidden();
  await expect(page.locator('#lobby-actions')).toBeVisible();
  await expect(page.locator('#display-scale')).toBeEnabled();
  await expect(page.locator('#player-hud')).toBeVisible();
  await expect(page.locator('#keyboard-editor')).toBeVisible();
  await expect(page.locator('.lobby-persona')).toBeVisible();
  expect(await fighters(page)).toEqual(['P1']);
  await expect(page.locator('[data-player="P1"] .hud-alias')).toHaveValue('Testaaja');
  expect(errors).toEqual([]);
});

/** Four pads, none pressed. The test presses their buttons: 9 is Start, 0 is A. */
async function installPads(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const pads = Array.from({ length: 4 }, (_, index) => ({
      index, connected: true, id: 'QA pad ' + index, mapping: 'standard',
      axes: [0, 0, 0, 0], buttons: Array.from({ length: 16 }, () => ({ pressed: false, touched: false, value: 0 })),
      timestamp: 0,
    }));
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => pads.map(p => p.connected ? p : null) });
    (window as typeof window & { __qaPads?: typeof pads }).__qaPads = pads;
  });
}
/** Holds or releases a pad button. The scene reads it on a frame, so a press is released only after it was seen. */
const setPad = (page: Page, index: number, button: number, pressed: boolean) => page.evaluate(({ index, button, pressed }) => {
  (window as typeof window & { __qaPads?: { buttons: { pressed: boolean }[] }[] }).__qaPads![index]!.buttons[button]!.pressed = pressed;
}, { index, button, pressed });

test('letters type into the entrant names, and the names are the ones the bracket shows', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await enterLocalGame(page);
  await page.click('#tournament-match');
  const name = page.locator('#tournament-entrants li:nth-child(2) input');
  await name.click();
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Backspace');
  // Letters the fight uses as keys (F, G, H, K, L, J, U) and the lobby shortcuts (B, V, O).
  await name.pressSequentially('Fgh Vob');
  await expect(name).toHaveValue('Fgh Vob');
  // The shortcuts did nothing: no bot was added or removed, no bout started.
  expect(await scene<string[]>(page, 'return scene.state.fighters.map(f => f.id);')).toEqual(['P1']);
  expect(await phase(page)).toBe('lobby');
  await page.click('#tournament-begin');
  await expect(page.locator('#tournament-rounds')).toContainText('Fgh Vob');
});

test('the lobby names come back after the bouts; a bout is one match in the tournament mode', async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1280, height: 720 });
  await enterLocalGame(page);
  await page.locator('[data-player="P1"] .hud-alias').fill('Testaaja');
  await page.selectOption('#match-series', '3');
  const lobbyMode = await page.locator('#game-mode').inputValue();
  const lobbyNames = await scene<Record<string, string>>(page, 'return Object.fromEntries(scene.aliases);');

  await page.click('#tournament-match');
  await page.selectOption('#tournament-mode', 'last-man-standing');
  await page.click('#tournament-begin');
  await page.click('#tournament-play');
  await expect.poll(() => phase(page)).toMatch(/countdown|fighting/);
  // The bout's own names, mode and series; the HUD shows the bout's mode, not the lobby's.
  expect(['Ada', 'Bo', 'Cy', 'Dee']).toContain(await scene<string>(page, "return scene.aliases.get('P1');"));
  expect(await scene<string>(page, 'return scene.state.mode;')).toBe('last-man-standing');
  expect(await scene<number>(page, 'return scene.series.length;')).toBe(1);
  await expect(page.locator('#game-mode')).toHaveValue('last-man-standing');
  // Esc back to the bracket, then leave: the lobby's mode and names are what they were before.
  await page.keyboard.down('Escape');
  await expect(page.locator(PANEL)).toBeVisible();
  await page.keyboard.up('Escape');
  await expect(page.locator('#game-mode')).toHaveValue(lobbyMode);
  await page.click('#tournament-leave');
  await expect(page.locator(PANEL)).toBeHidden();
  expect(await scene<Record<string, string>>(page, 'return Object.fromEntries(scene.aliases);')).toEqual(lobbyNames);
  await expect(page.locator('#game-mode')).toHaveValue(lobbyMode);
  await expect(page.locator('#player-hud')).toBeVisible();
});

test('pads: the first pad takes P1, a second pad takes P2 with Start, a third pad cannot drive the card', async ({ page }) => {
  await installPads(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await enterLocalGame(page);
  await page.click('#tournament-match');
  // On the setup card: pad 0 claims P1 with Start, pad 1 claims P2 with Start. A Start here starts nothing.
  const slots = () => scene<Array<[number, string]>>(page, 'return [...scene.gamepadSlots.entries()];');
  await setPad(page, 0, 9, true);
  await expect.poll(slots).toEqual([[0, 'P1']]);
  await setPad(page, 0, 9, false);
  await setPad(page, 1, 9, true);
  await expect.poll(slots).toEqual([[0, 'P1'], [1, 'P2']]);
  await setPad(page, 1, 9, false);
  await page.click('#tournament-begin');
  await expect(page.locator('#tournament-controls')).toContainText('pad 1');
  await expect(page.locator('#tournament-controls')).toContainText('pad 2');
  await expect(page.locator('#tournament-pad-hint')).toContainText('P2');
  // A third pad's A press does nothing on the card: the panel stays and no bout starts. Nothing shows a
  // refusal, so the press is held over two frames for the scene to see it, and then checked.
  await setPad(page, 2, 0, true);
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await setPad(page, 2, 0, false);
  await expect(page.locator(PANEL)).toBeVisible();
  expect(await phase(page)).toBe('lobby');
  expect(await slots()).toEqual([[0, 'P1'], [1, 'P2']]);
  // The seat's pad plays: P1's Start starts the bout.
  await setPad(page, 0, 9, true);
  await expect.poll(() => phase(page)).toMatch(/countdown|fighting/);
  await setPad(page, 0, 9, false);
  await page.keyboard.down('Escape');
  await expect(page.locator(PANEL)).toBeVisible();
  await page.keyboard.up('Escape');
  await page.click('#tournament-leave');
  await expect(page.locator(PANEL)).toBeHidden();
  // The pads the player had before the tournament are the pads after it.
  expect(await scene<Array<[number, string]>>(page, 'return [...scene.gamepadSlots.entries()];')).toEqual([]);
});
