import { expect, test, type Page } from '@playwright/test';
import { LOOK_IDS, lookArchetypes, lookSpecials, LOOK_SPECIALS } from '../../src/game/session/playerIdentity';
import { DAZE_IMMUNITY_TICKS, SPECIALS } from '../../src/game/simulation/specials';
import { createState, step } from '../../src/game/simulation/step';
import type { GameState } from '../../src/game/simulation/types';
import { mkdir } from 'node:fs/promises';
import { shot } from './canvasShot';
import { enterLocalGame, pauseLocalScene } from './titleFlow';

/**
 * All eight special moves, the ready star and the whistle daze, drawn and heard
 * by the local and the online scene from real states.
 */

const IDS = [...LOOK_IDS];

// The presentation's own limits; its module reads Vite's environment, which the runner lacks.
const VIEWPORT = { logicalWidth: 384, logicalHeight: 216 };
const CALLOUT_MIN_Y = 40, CALLOUT_TICKS = 60, MAX_SPECIAL_CALLOUTS = 4;

/** Every fighter starts their move on the same tick, far enough apart to not hit each other. */
function story(): { waiting: GameState; ticks: GameState[] } {
  let state = createState({
    ids: IDS, phase: 'fighting', items: false,
    archetypes: lookArchetypes(IDS, id => id), specials: lookSpecials(IDS, id => id),
  });
  state.fighters.forEach((fighter, i) => Object.assign(fighter, {
    x: 40 + (i % 4) * 92, y: i < 4 ? 138 : 196, facing: 1,
  }));
  const waiting = state;
  state = step(state, IDS.map(playerId => ({ playerId, moveX: 0 as const, moveY: 0 as const, jump: true, kick: true })));
  const ticks = [state];
  for (let tick = 0; tick < 60; tick++) {
    state = step(state, []);
    ticks.push(state);
  }
  return { waiting, ticks };
}

type Name = { id: string; text: string; x: number; y: number; width: number; height: number };
type Drawn = {
  textures: string[]; ready: string[]; dazed: string[]; moves: string[]; cues: Record<string, number>; names: Name[];
};

const present = (page: Page, hook: 'local' | 'online', states: GameState[]) => page.evaluate(([kind, list]) => {
  const scene = kind === 'local' ? (window as any).__turenkiGame.scene.getScene('StationScene')
    : (window as any).__turenkiOnlineScene;
  return list.map(next => {
    if (kind === 'local') {
      scene.state = next;
      scene.drawFighters();
      scene.observeAudio(next);
    } else {
      (window as any).__turenkiOnline.controller.noteSnapshot({ version: 1, state: next });
      scene.update(performance.now(), 16);
      // An older snapshot is refused by the controller; anything else must be drawn.
      if (scene.lastPresentedTick < next.tick) throw new Error(`tick ${next.tick} was not drawn`);
    }
    return {
      textures: next.fighters.map(f => scene.fighterSprites.get(f.id).texture.key as string),
      ...scene.debugSpecials(),
      cues: { ...scene.audioDiagnostics().cueCounts },
      names: scene.debugSpecialCallouts(),
    };
  });
}, [hook, states] as const) as Promise<Drawn[]>;

async function tellStory(page: Page, hook: 'local' | 'online'): Promise<void> {
  const { waiting, ticks } = story();
  const [charged] = await present(page, hook, [waiting]);
  expect(charged!.ready).toEqual(IDS);
  expect(charged!.moves).toEqual([]);
  await shot(page, hook, 'special-moves', 'ready');

  // Up to the moment most moves are in their active phase.
  const early = await present(page, hook, ticks.slice(0, 12));
  expect(early[0]!.ready).toEqual([]);
  expect(early[0]!.moves).toEqual(IDS.map(id => LOOK_SPECIALS[id]));
  await shot(page, hook, 'special-moves', 'early');
  const middle = await present(page, hook, ticks.slice(12, 21));
  await shot(page, hook, 'special-moves', 'middle');
  const late = await present(page, hook, ticks.slice(21));
  const all = [...early, ...middle, ...late];
  IDS.forEach((id, i) => {
    const move = LOOK_SPECIALS[id];
    const rule = SPECIALS[move];
    const own = all.map(drawn => drawn.textures[i]!).filter(texture => texture.startsWith(`sheet-fighter-${id}-${move}-`));
    expect(new Set(own).size, id).toBeGreaterThanOrEqual(2);
    expect(own.length, id).toBeGreaterThanOrEqual(Math.min(rule.startup + rule.active, 20));
  });
  const heard = all.at(-1)!.cues;
  for (const id of IDS) expect(heard[`special-${LOOK_SPECIALS[id]}`], id).toBe(1);
  // Spent, so no star until the charge is back.
  expect(all.at(-1)!.ready).toEqual([]);

  const dazed = structuredClone(ticks.at(-1)!);
  dazed.tick += 1;
  dazed.events = [];
  Object.assign(dazed.fighters[1]!, { dazeFrames: DAZE_IMMUNITY_TICKS + 20, attackMove: null, attackFrames: 0 });
  const [marked] = await present(page, hook, [dazed]);
  expect(marked!.dazed).toEqual(['P2']);
  await shot(page, hook, 'special-moves', 'dazed');
}

test('the local game shows all eight special moves and their charge', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await enterLocalGame(page);
  await page.waitForFunction(() => !!(window as any).__turenkiGame?.scene?.getScene('StationScene')?.sys?.isActive());
  await pauseLocalScene(page);
  await tellStory(page, 'local');
  expect(errors).toEqual([]);
});

test('online snapshots show and sound the special moves the same way', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/online.html');
  await page.waitForFunction(() => !!(window as any).__turenkiOnlineScene && !!(window as any).__turenkiOnline);
  await tellStory(page, 'online');
  expect(errors).toEqual([]);
});

/** Names that are up: the right words, inside the view and clear of each other. */
function expectReadable(names: Name[]): void {
  expect(names.length).toBeLessThanOrEqual(MAX_SPECIAL_CALLOUTS);
  expect(new Set(names.map(name => name.id)).size).toBe(names.length);
  for (const name of names) {
    expect(name.text).toBe(SPECIALS[LOOK_SPECIALS[name.id as (typeof IDS)[number]]].name);
    expect(name.x - name.width / 2).toBeGreaterThanOrEqual(0);
    expect(name.x + name.width / 2).toBeLessThanOrEqual(VIEWPORT.logicalWidth);
    expect(name.y).toBeGreaterThanOrEqual(CALLOUT_MIN_Y);
    for (const other of names) {
      if (other === name) continue;
      expect(Math.abs(name.x - other.x) * 2 >= name.width + other.width ||
        Math.abs(name.y - other.y) * 2 >= name.height + other.height, `${name.id} ${other.id}`).toBe(true);
    }
  }
}

/** The DOM HUD over the top of the canvas must not cover a name. */
async function expectBelowHud(page: Page, names: Name[]): Promise<void> {
  const [hud, canvas] = await Promise.all(['#fight-hud', '#game canvas'].map(at => page.locator(at).first().boundingBox()));
  if (!hud || !canvas) return;
  const bottom = (hud.y + hud.height - canvas.y) * VIEWPORT.logicalHeight / canvas.height;
  for (const name of names) expect(name.y - name.height / 2, name.id).toBeGreaterThanOrEqual(bottom);
}

async function tellNames(page: Page, hook: 'local' | 'online', size: string): Promise<void> {
  const { waiting, ticks } = story();
  const [before, first] = await present(page, hook, [waiting, ticks[0]!]);
  expect(before!.names).toEqual([]);
  expect(first!.names.length).toBeGreaterThanOrEqual(2);
  expectReadable(first!.names);
  await mkdir('artifacts/special-callout', { recursive: true });
  const [eight] = (await present(page, hook, ticks.slice(1, 13))).slice(-1);
  expectReadable(eight!.names);
  await expectBelowHud(page, eight!.names);
  await shot(page, hook, 'special-callout', `eight-${size}`);
  // The canvas with the DOM HUD over it.
  await page.locator('#game').first().screenshot({ path: `artifacts/special-callout/${hook}-page-${size}.png` });
  // The same state again and an older one first, then the rest. Neither renews a
  // name: all go when their time from the first sighting is up.
  const rest = await present(page, hook, [ticks[12]!, ticks[3]!, ...ticks.slice(13)]);
  rest.forEach(drawn => expectReadable(drawn.names));
  expect(ticks.at(-1)!.tick - ticks[0]!.tick).toBe(CALLOUT_TICKS);
  expect(rest.at(-2)!.names.length).toBeGreaterThan(0);
  expect(rest.at(-1)!.names).toEqual([]);
  console.log(`${hook} ${size}: ${first!.names.length} names on the first tick, ${eight!.names.length} on the thirteenth`);
}

for (const hook of ['local', 'online'] as const) {
  for (const [width, height] of [[640, 360], [1280, 720]] as const) {
    test(`${hook} names eight special moves at once readably at ${width}x${height}`, async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.setViewportSize({ width, height });
      if (hook === 'local') {
        await enterLocalGame(page);
        await page.waitForFunction(() => !!(window as any).__turenkiGame?.scene?.getScene('StationScene')?.sys?.isActive());
        await pauseLocalScene(page);
      } else {
        await page.goto('/online.html');
        await page.waitForFunction(() => !!(window as any).__turenkiOnlineScene && !!(window as any).__turenkiOnline);
      }
      await tellNames(page, hook, `${width}x${height}`);
      expect(errors).toEqual([]);
    });
  }

  test(`${hook}: effects off hides the move names and reduced motion keeps them still`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    if (hook === 'local') {
      await enterLocalGame(page);
      await page.waitForFunction(() => !!(window as any).__turenkiGame?.scene?.getScene('StationScene')?.sys?.isActive());
      await pauseLocalScene(page);
    } else {
      await page.goto('/online.html');
      await page.waitForFunction(() => !!(window as any).__turenkiOnlineScene && !!(window as any).__turenkiOnline);
    }
    const { ticks } = story();
    const [first, second] = await present(page, hook, [ticks[0]!, ticks[1]!]);
    expect(first!.names.length).toBeGreaterThan(0);
    expect(second!.names).toEqual(first!.names);
    const button = page.locator('#effects-level');
    await button.click();
    await button.click();
    await expect(button).toHaveAttribute('data-level', 'off');
    const [off] = await present(page, hook, [ticks[2]!]);
    expect(off!.names).toEqual([]);
  });
}
