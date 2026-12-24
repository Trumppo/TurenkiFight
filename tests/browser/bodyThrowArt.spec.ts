import { expect, test, type Page } from '@playwright/test';
import { createState, step } from '../../src/game/simulation/step';
import type { GameState, PlayerInput } from '../../src/game/simulation/types';
import { shot } from './canvasShot';
import { enterLocalGame, pauseLocalScene } from './titleFlow';

/**
 * A real body throw, tick by tick, in both scenes: P1 throws P2 into P3, and P2
 * throws P1. The body has to sit in the hands, at the station and in the work
 * hall (photo backdrop), and once more with the code-drawn art.
 */

const input = (playerId: string, chord = false): PlayerInput =>
  ({ playerId, moveX: 0, moveY: 0, jump: false, punch: chord, kick: chord });

type Arena = 'tyovaentalo' | undefined;

function story(thrower: 'P1' | 'P2', arena: Arena): GameState[] {
  const body = thrower === 'P1' ? 'P2' : 'P1';
  let state = createState(['P1', 'P2', 'P3'], 'fighting', arena ? { arena } : {});
  const at = (id: string) => state.fighters.find(fighter => fighter.id === id)!;
  Object.assign(at(thrower), { x: 150, y: 190, facing: 1 });
  Object.assign(at(body), { x: 166, y: 190, facing: -1, downTicks: 55 });
  Object.assign(at('P3'), { x: 212, y: 190, facing: -1 });
  const states = [state];
  for (let tick = 0; tick < 90; tick++) {
    state = step(state, [input(thrower, tick === 0), input(body), input('P3')]);
    states.push(state);
  }
  return states;
}

type Sprite = { texture: string; x: number; y: number; depth: number };

const present = (page: Page, hook: 'local' | 'online', states: GameState[]) => page.evaluate(([kind, list]) => {
  const scene = kind === 'local' ? (window as any).__turenkiGame.scene.getScene('StationScene')
    : (window as any).__turenkiOnlineScene;
  return list.map(next => {
    if (kind === 'local') {
      scene.state = next;
      scene.drawFighters();
    } else {
      // The real client path: the snapshot enters the controller, the scene draws it.
      (window as any).__turenkiOnline.controller.noteSnapshot({ version: 1, state: next });
      scene.update(performance.now(), 16);
      if (scene.lastPresentedTick !== next.tick) throw new Error(`tick ${next.tick} was not drawn`);
    }
    return ['P1', 'P2', 'P3'].map(id => {
      const sprite = scene.fighterSprites.get(id);
      return { texture: sprite.texture.key as string, x: sprite.x as number, y: sprite.y as number, depth: sprite.depth as number };
    });
  });
}, [hook, states] as const) as Promise<Sprite[][]>;

const runs = <T>(values: T[]) => values.filter((value, index) => value !== values[index - 1]);

/** Ticks since the grab at which a picture is taken. */
const PICTURES: ReadonlyArray<readonly [number, string]> = [
  [6, '1-reach'], [18, '2-crouch'], [28, '3-rise'], [34, '4-overhead'], [39, '5-windup'], [48, '6-flight'], [66, '7-landed'],
];

async function tellStory(page: Page, hook: 'local' | 'online', thrower: 'P1' | 'P2', arena: Arena,
  classic = false): Promise<void> {
  const states = story(thrower, arena);
  const file = `${arena ? `${arena}-` : ''}${thrower.toLowerCase()}`;
  const who = thrower === 'P1' ? 0 : 1;
  const whom = 1 - who;
  const drawn: Sprite[][] = [];
  const presentUpTo = async (end: number) => {
    drawn.push(...await present(page, hook, states.slice(drawn.length, end)));
  };
  for (const [since, name] of PICTURES) {
    // State 1 is the tick of the grab.
    await presentUpTo(since + 2);
    if (!classic) await shot(page, hook, 'body-throw', `${file}-${name}`);
  }
  await presentUpTo(states.length);

  const prefix = `${classic ? 'local' : 'sheet'}-fighter-${thrower}`;
  const action = new RegExp(`^${prefix}-(grab|lift|throw-body)-(\\d)$`);
  const poses = drawn.map(fighters => action.exec(fighters[who]!.texture)?.slice(1).join('-')).filter(Boolean);
  expect(runs(poses)).toEqual([
    'grab-0', 'grab-1', 'grab-2', 'lift-0', 'lift-1', 'lift-2',
    'throw-body-0', 'throw-body-1', 'throw-body-2', 'throw-body-3',
  ]);

  let overhead = 0;
  states.forEach((state, index) => {
    if (!state.fighters[whom]!.carriedBy) return;
    const hands = drawn[index]![who]!;
    const body = drawn[index]![whom]!;
    expect(body.depth, body.texture).toBeLessThan(hands.depth);
    // In reach of the arms, and high over the head once the lift is complete.
    expect(Math.abs(body.x - hands.x), body.texture).toBeLessThan(30);
    if (drawn[index]![who]!.texture.endsWith('-lift-2')) {
      expect(hands.y - body.y).toBeGreaterThan(38);
      overhead++;
    }
  });
  expect(overhead).toBeGreaterThan(3);
  const flying = states.findIndex(state => state.fighters[whom]!.thrownBy);
  expect(drawn[flying]![whom]!.texture).toMatch(/-thrown-|-ko-/);
  // The flying body floored the bystander, and nobody is left hanging in the air.
  expect(states.some(state => state.fighters[2]!.downTicks)).toBe(true);
  expect(drawn.at(-1)![whom]!.y).toBe(Math.round(states.at(-1)!.fighters[whom]!.y));
}

for (const arena of [undefined, 'tyovaentalo'] as const) {
  const where = arena ? ' in the work hall' : '';
  const backdrop = `arena-${arena}-backdrop`;
  for (const thrower of ['P1', 'P2'] as const) {
    test(`the local game draws ${thrower} picking up and throwing a fighter${where}`, async ({ page }) => {
      test.setTimeout(90_000);
      const errors: string[] = [];
      page.on('pageerror', error => errors.push(error.message));
      await enterLocalGame(page, arena ? `/?arena=${arena}` : '/');
      await page.waitForFunction(() => !!(window as any).__turenkiGame?.scene?.getScene('StationScene')?.sys?.isActive());
      if (arena) {
        expect(await page.evaluate(key => (window as any).__turenkiGame.scene.getScene('StationScene')
          .textures.exists(key) as boolean, backdrop)).toBe(true);
      }
      await pauseLocalScene(page);
      // A third fighter joins the two of the local game only in the supplied states.
      await tellStory(page, 'local', thrower, arena);
      expect(errors).toEqual([]);
    });

    test(`online snapshots draw the same throw by ${thrower}${where}`, async ({ page }) => {
      test.setTimeout(90_000);
      const errors: string[] = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto('/online.html');
      await page.waitForFunction(() => !!(window as any).__turenkiOnlineScene && !!(window as any).__turenkiOnline);
      await tellStory(page, 'online', thrower, arena);
      if (arena) {
        expect(await page.evaluate(() => (window as any).__turenkiOnline.arenaBackdropTexture() as string)).toBe(backdrop);
      }
      expect(errors).toEqual([]);
    });
  }
}

test('the code-drawn art picks up and throws a fighter too', async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await enterLocalGame(page, '/?art=classic');
  await page.waitForFunction(() => !!(window as any).__turenkiGame?.scene?.getScene('StationScene')?.sys?.isActive());
  await pauseLocalScene(page);
  await tellStory(page, 'local', 'P2', undefined, true);
  expect(errors).toEqual([]);
});