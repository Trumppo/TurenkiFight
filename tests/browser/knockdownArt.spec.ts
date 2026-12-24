import { expect, test, type Page } from '@playwright/test';
import { createState, step } from '../../src/game/simulation/step';
import type { GameState, PlayerInput } from '../../src/game/simulation/types';
import { shot } from './canvasShot';
import { enterLocalGame, pauseLocalScene } from './titleFlow';

/**
 * A real knockdown, tick by tick, in both scenes: P1 and P2 throw bottles at
 * each other, fall, lie seeing stars, get up. Once more with `?art=classic`, so
 * the code-drawn stand-in stays covered.
 */

const input = (playerId: string, punch = false): PlayerInput => ({ playerId, moveX: 0, moveY: 0, jump: false, punch });

function story(): GameState[] {
  let state = createState(['P1', 'P2'], 'fighting');
  Object.assign(state.fighters[0]!, { x: 165, y: 190, facing: 1 });
  Object.assign(state.fighters[1]!, { x: 210, y: 190, facing: -1 });
  state.objects = [
    { id: 'O1', kind: 'bottle', x: 173, y: 190, z: 0, state: 'ground' },
    { id: 'O2', kind: 'bottle', x: 202, y: 190, z: 0, state: 'ground' },
  ];
  const states = [state];
  const run = (punch = false) => {
    state = step(state, [input('P1', punch), input('P2', punch)]);
    states.push(state);
  };
  // The first tick picks the bottles up by itself; the punch throws them.
  run();
  run(true);
  for (let i = 0; i < 40 && !state.fighters.every(f => f.downTicks); i++) run();
  if (!state.fighters.every(f => f.downTicks)) throw new Error('the throws did not knock both down');
  while (state.fighters.some(f => f.downTicks)) run();
  run();
  return states;
}

type Drawn = Array<{ texture: string; stars: number }>;

/**
 * Presents states one after another inside the page and reads what was drawn for
 * each. One call per run of states keeps a tick-by-tick story fast enough for a
 * software-rendered CI runner.
 */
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
    return ['P1', 'P2'].map(id => ({
      texture: scene.fighterSprites.get(id).texture.key as string,
      stars: scene.children.list.filter((child: any) => child.name === `knockdown-star-${id}`).length as number,
    }));
  });
}, [hook, states] as const) as Promise<Drawn[]>;

/** The order in which values appeared, without repeats. */
const runs = (values: string[]) => values.filter((value, index) => value !== values[index - 1]);

/** Ticks left on the ground at which a picture is taken. */
const PICTURES = new Map([[68, '1-fall'], [40, '2-down'], [9, '3-getup']]);

async function tellStory(page: Page, hook: 'local' | 'online', classic = false): Promise<void> {
  const states = story();
  const drawn: Drawn[] = [];
  let next = 0;
  const presentUpTo = async (end: number) => {
    drawn.push(...await present(page, hook, states.slice(next, end)));
    next = end;
  };
  for (const [left, name] of PICTURES) {
    // The first tick with that many left; hit stop holds it for a few states.
    await presentUpTo(states.findIndex(state => state.fighters[0]!.downTicks === left) + 1);
    if (!classic) await shot(page, hook, 'knockdown', name);
  }
  await presentUpTo(states.length);
  if (!classic) await shot(page, hook, 'knockdown', '4-up');

  const downed: Drawn[] = [];
  states.forEach((state, index) => {
    const [p1, p2] = state.fighters;
    if (!p1!.downTicks) return;
    expect(p2!.downTicks).toBe(p1!.downTicks);
    const now = drawn[index]!;
    downed.push(now);
    // Stars exactly while lying: not while falling or getting up.
    const lying = now[0]!.texture.includes(classic ? '-ko-' : '-down-');
    expect(now.map(fighter => fighter.stars), now[0]!.texture).toEqual(lying ? [3, 3] : [0, 0]);
  });

  // The whole sequence, in order, with no hit flash or KO pose cutting in.
  for (const [index, id] of ['P1', 'P2'].entries()) {
    const textures = downed.map(fighters => fighters[index]!.texture);
    if (classic) {
      // The code-drawn fighter falls and rises on the hit frames and lies on the KO one.
      const poses = textures.map(texture => new RegExp(`^local-fighter-${id}-(hit|ko)-\\d$`).exec(texture));
      expect(poses.every(Boolean), textures.join()).toBe(true);
      expect(runs(poses.map(match => match![1]!))).toEqual(['hit', 'ko', 'hit']);
      continue;
    }
    const poses = textures.map(texture => new RegExp(`^sheet-fighter-${id}-(knockdown|down|getup)-(\\d)$`).exec(texture));
    expect(poses.every(Boolean), textures.join()).toBe(true);
    expect(runs(poses.map(match => match![1]!))).toEqual(['knockdown', 'down', 'getup']);
    for (const [tag, frames] of [['knockdown', '0123'], ['down', '01'], ['getup', '012']] as const) {
      expect([...new Set(poses.filter(match => match![1] === tag).map(match => match![2]))].sort().join(''), `${id} ${tag}`)
        .toBe(frames);
    }
  }

  const drawnBy = classic ? 'local' : 'sheet';
  const standing = drawn.at(-1)!;
  expect(standing[0]!.texture).toMatch(new RegExp(`^${drawnBy}-fighter-P1-(idle|respawn)-\\d$`));
  expect(standing.map(fighter => fighter.stars)).toEqual([0, 0]);
  // A knockout looks different: the same lying fighters, no stars.
  const last = states.at(-1)!;
  const ko = (after: number): GameState => ({
    ...last, tick: last.tick + after,
    fighters: last.fighters.map(fighter => ({ ...fighter, health: 0, koTimer: 90, protection: 0 })),
  });
  // Half a second later, so the knockout animation has settled on the floor.
  const [, knockedOut] = await present(page, hook, [ko(1), ko(40)]);
  expect(knockedOut![0]!.texture).toMatch(new RegExp(`^${drawnBy}-fighter-P1-ko-`));
  expect(knockedOut![1]!.texture).toMatch(new RegExp(`^${drawnBy}-fighter-P2-ko-`));
  expect(knockedOut!.map(fighter => fighter.stars)).toEqual([0, 0]);
  if (!classic) await shot(page, hook, 'knockdown', '5-ko');
}

test('the local game shows the whole knockdown with stars, unlike a knockout', async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await enterLocalGame(page);
  await page.waitForFunction(() => !!(window as any).__turenkiGame?.scene?.getScene('StationScene')?.sys?.isActive());
  // The supplied states are presented as they are; the scene must not step them.
  await pauseLocalScene(page);
  await tellStory(page, 'local');
  expect(errors).toEqual([]);
});

test('online snapshots show the same knockdown', async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/online.html');
  await page.waitForFunction(() => !!(window as any).__turenkiOnlineScene && !!(window as any).__turenkiOnline);
  await tellStory(page, 'online');
  expect(errors).toEqual([]);
});

test('the code-drawn stand-in shows the knockdown with stars too', async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await enterLocalGame(page, '/?art=classic');
  await page.waitForFunction(() => !!(window as any).__turenkiGame?.scene?.getScene('StationScene')?.sys?.isActive());
  await page.evaluate(() => (window as any).__turenkiGame.scene.getScene('StationScene').scene.pause());
  await tellStory(page, 'local', true);
  expect(errors).toEqual([]);
});