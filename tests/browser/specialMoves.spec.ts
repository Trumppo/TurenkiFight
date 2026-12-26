import { expect, test, type Page } from '@playwright/test';
import { LOOK_IDS, lookArchetypes, lookSpecials, LOOK_SPECIALS } from '../../src/game/session/playerIdentity';
import { DAZE_IMMUNITY_TICKS, SPECIALS } from '../../src/game/simulation/specials';
import { createState, step } from '../../src/game/simulation/step';
import type { GameState } from '../../src/game/simulation/types';
import { shot } from './canvasShot';
import { enterLocalGame, pauseLocalScene } from './titleFlow';

/**
 * All eight special moves, the ready star and the whistle daze, drawn and heard
 * by the local and the online scene from real states.
 */

const IDS = [...LOOK_IDS];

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

type Drawn = { textures: string[]; ready: string[]; dazed: string[]; moves: string[]; cues: Record<string, number> };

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
      if (scene.lastPresentedTick !== next.tick) throw new Error(`tick ${next.tick} was not drawn`);
    }
    return {
      textures: next.fighters.map(f => scene.fighterSprites.get(f.id).texture.key as string),
      ...scene.debugSpecials(),
      cues: { ...scene.audioDiagnostics().cueCounts },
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
