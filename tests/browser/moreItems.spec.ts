import { expect, test, type Page } from '@playwright/test';
import { ITEM_RULES } from '../../src/game/simulation/items';
import { createState, step } from '../../src/game/simulation/step';
import type { GameState, ObjectKind, PlayerInput } from '../../src/game/simulation/types';
import { shot } from './canvasShot';
import { enterLocalGame, pauseLocalScene } from './titleFlow';

/**
 * The umbrella, broom, chair and milk crate on the floor, in the hand, in use
 * and in flight, drawn and heard by the local and the online scene from real
 * states.
 */

const KINDS = ['umbrella', 'broom', 'chair', 'crate'] as const satisfies readonly ObjectKind[];
const IDS = ['P1', 'P2', 'P3', 'P4'];
const input = (playerId: string, over: Partial<PlayerInput> = {}): PlayerInput =>
  ({ playerId, moveX: 0, moveY: 0, jump: false, ...over });

/** Four fighters in a row, each facing right with room in front. */
function row(): GameState {
  const state = createState(IDS, 'fighting');
  state.fighters.forEach((fighter, i) => Object.assign(fighter, { x: 50 + i * 88, y: 170, facing: 1 }));
  return state;
}

/** The same state later: the online scene only draws ticks that move forward. */
const at = (state: GameState, base: number): GameState => ({
  ...state, tick: state.tick + base,
  events: state.events.map(event => ({ ...event, tick: event.tick + base })),
  ...(state.objects ? { objects: state.objects.map(object =>
    object.expiresAt === undefined ? object : { ...object, expiresAt: object.expiresAt + base }) } : {}),
});

function story() {
  const floor = row();
  floor.objects = KINDS.map((kind, i) => ({ id: `O${i + 1}`, kind, x: 72 + i * 80, y: 198, z: 0, state: 'ground' as const }));
  const lying = step(floor, []);

  let held = row();
  held.objects = KINDS.map((kind, i) => ({
    id: `O${i + 1}`, kind, x: held.fighters[i]!.x, y: 170, z: 12, state: 'held' as const, holder: IDS[i]!, expiresAt: 900,
  }));
  held = step(held, []);

  // Everyone uses theirs: a poke, a sweep, a heave and a thrown crate.
  let used = step(held, IDS.map(id => input(id, { punch: true })));
  const moves = used.fighters.map(fighter => fighter.attackMove);
  for (let tick = 0; tick < 8; tick++) used = step(used, []);
  let flying = used;
  for (let tick = 0; tick < 11; tick++) flying = step(flying, []);

  // P1 pokes P2 with the umbrella, then P1 sweeps P2 with the broom.
  const landed = (kind: ObjectKind) => {
    let state = createState(['P1', 'P2'], 'fighting');
    Object.assign(state.fighters[0]!, { x: 150, y: 180, facing: 1 });
    Object.assign(state.fighters[1]!, { x: 195, y: 180, facing: -1 });
    state.objects = [{ id: 'O1', kind, x: 150, y: 180, z: 12, state: 'held', holder: 'P1', expiresAt: 900 }];
    state = step(state, [input('P1', { punch: true })]);
    let before = state;
    while (!state.events.some(event => event.type === 'HitLanded')) {
      before = state;
      state = step(state, []);
      if (state.tick > 60) throw new Error(`the ${kind} never landed`);
    }
    return { before, hit: state };
  };
  const poke = landed('umbrella');
  const sweep = landed('broom');
  return {
    lying, held: at(held, 100), moves, used: at(used, 200), flying: at(flying, 300),
    poke: { before: at(poke.before, 400), hit: at(poke.hit, 400) },
    sweep: { before: at(sweep.before, 500), hit: at(sweep.hit, 500) },
  };
}

const present = (page: Page, hook: 'local' | 'online', state: GameState) => page.evaluate(([kind, next]) => {
  const scene = kind === 'local' ? (window as any).__turenkiGame.scene.getScene('StationScene')
    : (window as any).__turenkiOnlineScene;
  if (kind === 'local') {
    scene.state = next;
    scene.drawFighters();
    scene.observeAudio(next);
  } else {
    (window as any).__turenkiOnline.controller.noteSnapshot({ version: 1, state: next });
    scene.update(performance.now(), 16);
    if (scene.lastPresentedTick !== next.tick) throw new Error(`tick ${next.tick} was not drawn`);
  }
  return {
    items: scene.debugObjects(next) as Array<{ visible: boolean; texture: string }>,
    cues: { ...(scene.audioDiagnostics().cueCounts as Record<string, number>) },
  };
}, [hook, state] as const);

async function tellStory(page: Page, hook: 'local' | 'online'): Promise<void> {
  const s = story();
  expect(s.moves).toEqual(KINDS.map(kind => ITEM_RULES[kind].move));

  const lying = await present(page, hook, s.lying);
  expect(lying.items.map(item => [item.texture, item.visible]))
    .toEqual(KINDS.map(kind => [`item-${kind}-ground-0`, true]));
  await shot(page, hook, 'more-items', 'floor');

  const held = await present(page, hook, s.held);
  held.items.forEach((item, i) => expect(item.texture).toMatch(new RegExp(`^item-${KINDS[i]}-held-\\d$`)));
  await shot(page, hook, 'more-items', 'held');

  const used = await present(page, hook, s.used);
  // The umbrella points straight ahead while it pokes.
  expect(used.items[0]!.texture).toBe('item-umbrella-held-2');
  await shot(page, hook, 'more-items', 'in-use');

  const flying = await present(page, hook, s.flying);
  expect(flying.items.filter(item => item.texture.includes('-spin-')).length).toBeGreaterThan(0);
  await shot(page, hook, 'more-items', 'flying');

  for (const [name, cue, strike] of [['poke', 'umbrella-hit', s.poke], ['sweep', 'broom-hit', s.sweep]] as const) {
    const before = await present(page, hook, strike.before);
    const hit = await present(page, hook, strike.hit);
    expect((hit.cues[cue] ?? 0) - (before.cues[cue] ?? 0), cue).toBe(1);
    await shot(page, hook, 'more-items', name);
  }
}

test('the local game draws and sounds the new items', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await enterLocalGame(page);
  await page.waitForFunction(() => !!(window as any).__turenkiGame?.scene?.getScene('StationScene')?.sys?.isActive());
  await pauseLocalScene(page);
  await tellStory(page, 'local');
  expect(errors).toEqual([]);
});

test('online snapshots draw and sound the same', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/online.html');
  await page.waitForFunction(() => !!(window as any).__turenkiOnlineScene && !!(window as any).__turenkiOnline);
  await tellStory(page, 'online');
  expect(errors).toEqual([]);
});
