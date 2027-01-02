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
/** Plugs a pad in or pulls it out; the scene sees the change on its next frame. */
const setPadConnected = (page: Page, index: number, connected: boolean) => page.evaluate(({ index, connected }) => {
  (window as typeof window & { __qaPads?: { connected: boolean }[] }).__qaPads![index]!.connected = connected;
}, { index, connected });
/** The pads that hold a seat, as the scene has them, by pad index: the order a pad was bound in is not the point. */
const padSlots = (page: Page) => scene<Array<[number, string]>>(page,
  'return [...scene.gamepadSlots.entries()].sort((a, b) => a[0] - b[0]);');
/**
 * On the open setup card: all four entrants are human, so whichever two the seeded draw pairs for the first bout
 * sit in human seats. Pad 0 takes P1 and pad 1 takes P2 with Start.
 */
async function twoHumanPads(page: Page): Promise<void> {
  for (const index of [1, 2, 3, 4]) {
    const row = page.locator(`#tournament-entrants li:nth-child(${index})`);
    await row.locator('select').nth(0).selectOption('human');
  }
  await setPad(page, 0, 9, true);
  await expect.poll(() => padSlots(page)).toEqual([[0, 'P1']]);
  await setPad(page, 0, 9, false);
  await setPad(page, 1, 9, true);
  await expect.poll(() => padSlots(page)).toEqual([[0, 'P1'], [1, 'P2']]);
  await setPad(page, 1, 9, false);
}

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

test('A: a pad unplugged during the tournament does not stay reserved in the lobby after it', async ({ page }) => {
  await installPads(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await enterLocalGame(page);
  await page.click('#tournament-match');
  await twoHumanPads(page);
  await page.click('#tournament-begin');
  await expect(page.locator('#tournament-controls')).toContainText('pad 2');
  // Pad 1 (P2) is pulled out on the card: P2 waits to be reclaimed, and the card no longer names its pad.
  await setPadConnected(page, 1, false);
  await expect.poll(() => scene<string[]>(page, 'return [...scene.reclaimableGamepadSlots];')).toEqual(['P2']);
  await expect.poll(() => padSlots(page)).toEqual([[0, 'P1']]);
  await expect(page.locator('#tournament-controls')).not.toContainText('pad 2');
  await page.click('#tournament-leave');
  await expect(page.locator(PANEL)).toBeHidden();
  // The lobby is as it was before the tournament: nothing is reserved, no pad holds a seat.
  expect(await scene<string[]>(page, 'return [...scene.reclaimableGamepadSlots];')).toEqual([]);
  expect(await padSlots(page)).toEqual([]);
});

test('B: the card\'s seat lines follow the pads as they are plugged in and pulled out', async ({ page }) => {
  await installPads(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await enterLocalGame(page);
  await page.click('#tournament-match');
  await twoHumanPads(page);
  await page.click('#tournament-begin');
  const controls = page.locator('#tournament-controls');
  await expect(controls).toContainText(/P1 \S+ \(ihminen\): pad 1/);
  await expect(controls).toContainText(/P2 \S+ \(ihminen\): pad 2/);
  // Pad 0 (P1) is pulled out: the line says P1 is on its keys, without leaving the card.
  await setPadConnected(page, 0, false);
  await expect(controls).toContainText(/P1 \S+ \(ihminen\): näppäimet/);
  await expect(controls).not.toContainText('pad 1');
  // Plugged back in: the same pad takes P1 again, and the line names it.
  await setPadConnected(page, 0, true);
  await expect(controls).toContainText(/P1 \S+ \(ihminen\): pad 1/);
  await expect.poll(() => padSlots(page)).toEqual([[0, 'P1'], [1, 'P2']]);
  await expect(page.locator(PANEL)).toBeVisible();
});

test('C: a pad that held another seat in the lobby is released for the tournament and back on leave', async ({ page }) => {
  await installPads(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await enterLocalGame(page);
  // A pad on P3 in the lobby, as a lobby join leaves it. Nothing else in the lobby changes.
  await page.evaluate(() => {
    const scene = (window as any).__turenkiGame.scene.getScene('StationScene');
    scene.gamepadSlots.set(2, 'P3');
    scene.rememberedGamepadSlots.set(2, { id: 'QA pad 2', slot: 'P3' });
  });
  expect(await padSlots(page)).toEqual([[2, 'P3']]);
  await page.click('#tournament-match');
  // The tournament takes the P1 and P2 seats only: the P3 pad is released.
  await expect.poll(() => padSlots(page)).toEqual([]);
  // Two other pads take P1 and P2 first, since a free P1 would be taken by the first A or Start of any pad.
  await twoHumanPads(page);
  // Begin the tournament: the bracket card has the leave button, and the released pad is checked there.
  await page.click('#tournament-begin');
  await expect(page.locator(BRACKET)).toBeVisible();
  // The released pad cannot drive the card: its Start and A presses take no seat and change nothing.
  for (const button of [9, 0]) {
    await setPad(page, 2, button, true);
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await setPad(page, 2, button, false);
  }
  expect(await padSlots(page)).toEqual([[0, 'P1'], [1, 'P2']]);
  await expect(page.locator(PANEL)).toBeVisible();
  expect(await phase(page)).toBe('lobby');
  // Leaving gives the P3 pad its seat back, as before the tournament.
  await page.click('#tournament-leave');
  await expect(page.locator(PANEL)).toBeHidden();
  expect(await padSlots(page)).toEqual([[2, 'P3']]);
});

test('a name typed in the HUD during the tournament setup stays after the tournament is left', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await enterLocalGame(page);
  await page.click('#tournament-match');
  await page.locator('[data-player="P1"] .hud-alias').fill('Kalle');
  await page.click('#tournament-begin');
  await expect(page.locator(BRACKET)).toBeVisible();
  await page.click('#tournament-leave');
  await expect(page.locator(PANEL)).toBeHidden();
  await expect(page.locator('[data-player="P1"] .hud-alias')).toHaveValue('Kalle');
  expect(await scene<string>(page, "return scene.aliases.get('P1');")).toBe('Kalle');
});
