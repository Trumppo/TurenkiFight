import { expect, test, type Page } from '@playwright/test';
import { createState, step } from '../../src/game/simulation/step';
import type { GameState, PlayerInput } from '../../src/game/simulation/types';
import { shot } from './canvasShot';
import { enterLocalGame, pauseLocalScene } from './titleFlow';

/**
 * A guard and the standing throw that beats it, tick by tick, in both scenes:
 * P1 (PNG sheet) and P2 (code-drawn) take both parts in turn.
 */

const input = (playerId: string, buttons: Partial<PlayerInput> = {}): PlayerInput =>
  ({ playerId, moveX: 0, moveY: 0, jump: false, ...buttons });

function story(thrower: 'P1' | 'P2'): GameState[] {
  const guard = thrower === 'P1' ? 'P2' : 'P1';
  let state = createState(['P1', 'P2'], 'fighting');
  const at = (id: string) => state.fighters.find(fighter => fighter.id === id)!;
  Object.assign(at(thrower), { x: 170, y: 190, facing: 1 });
  Object.assign(at(guard), { x: 186, y: 190, facing: -1 });
  const states = [state];
  for (let tick = 0; tick < 60; tick++) {
    state = step(state, [
      input(thrower, tick === 4 ? { punch: true, kick: true } : {}),
      input(guard, tick === 0 ? { punch: true, jump: true } : {}),
    ]);
    states.push(state);
  }
  return states;
}

const present = (page: Page, hook: 'local' | 'online', states: GameState[]) => page.evaluate(([kind, list]) => {
  const scene = kind === 'local' ? (window as any).__turenkiGame.scene.getScene('StationScene')
    : (window as any).__turenkiOnlineScene;
  return list.map(next => {
    if (kind === 'local') {
      scene.state = next;
      scene.drawFighters();
    } else {
      (window as any).__turenkiOnline.controller.noteSnapshot({ version: 1, state: next });
      scene.update(performance.now(), 16);
      if (scene.lastPresentedTick !== next.tick) throw new Error(`tick ${next.tick} was not drawn`);
    }
    return ['P1', 'P2'].map(id => scene.fighterSprites.get(id).texture.key as string);
  });
}, [hook, states] as const) as Promise<string[][]>;

/** State index at which a picture is taken. */
const PICTURES: ReadonlyArray<readonly [number, string]> = [
  [4, '1-guard'], [9, '2-grip'], [22, '3-thrown'], [55, '4-landed'],
];

async function tellStory(page: Page, hook: 'local' | 'online', thrower: 'P1' | 'P2'): Promise<void> {
  const states = story(thrower);
  const who = thrower === 'P1' ? 0 : 1;
  const drawn: string[][] = [];
  for (const [index, name] of PICTURES) {
    drawn.push(...await present(page, hook, states.slice(drawn.length, index + 1)));
    await shot(page, hook, 'standing-throw', `${thrower.toLowerCase()}-${name}`);
  }
  drawn.push(...await present(page, hook, states.slice(drawn.length)));

  const shows = (fighter: number, tag: string) => drawn.some(keys => new RegExp(`-P${fighter + 1}-${tag}-\\d$`).test(keys[fighter]!));
  expect(shows(who, 'grab'), 'the grip').toBe(true);
  expect(shows(who, 'throw-body'), 'the follow-through').toBe(true);
  expect(shows(1 - who, 'guard'), 'the guard').toBe(true);
  // A sheet fighter has its own flying frames; the code-drawn one lies in them.
  expect(drawn.some(keys => /-(thrown|ko)-\d$/.test(keys[1 - who]!))).toBe(true);
}

for (const thrower of ['P1', 'P2'] as const) {
  test(`the local game draws the guard and ${thrower}'s standing throw`, async ({ page }) => {
    test.setTimeout(90_000);
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await enterLocalGame(page, '/');
    await page.waitForFunction(() => !!(window as any).__turenkiGame?.scene?.getScene('StationScene')?.sys?.isActive());
    await pauseLocalScene(page);
    await tellStory(page, 'local', thrower);
    expect(errors).toEqual([]);
  });

  test(`online snapshots draw the guard and ${thrower}'s standing throw`, async ({ page }) => {
    test.setTimeout(90_000);
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('/online.html');
    await page.waitForFunction(() => !!(window as any).__turenkiOnlineScene && !!(window as any).__turenkiOnline);
    await tellStory(page, 'online', thrower);
    expect(errors).toEqual([]);
  });
}
