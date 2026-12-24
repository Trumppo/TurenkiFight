import { expect, test, type Page } from '@playwright/test';
import { createState, step } from '../../src/game/simulation/step';
import type { GameState, PlayerInput } from '../../src/game/simulation/types';
import { shot } from './canvasShot';
import { enterLocalGame, pauseLocalScene, resumeLocalScene } from './titleFlow';

/**
 * The stage's own item in the countdown, an item running out and the racket's
 * sound, drawn and heard by the local and the online scene from real states.
 */

const input = (playerId: string, over: Partial<PlayerInput> = {}): PlayerInput =>
  ({ playerId, moveX: 0, moveY: 0, jump: false, ...over });

function story() {
  const countdown = createState(['P1', 'P2'], 'countdown', { arena: 'mesku' });

  // Two ticks before a lying racket's time is up.
  let state = createState(['P1', 'P2'], 'fighting');
  state.objects = [{ id: 'O1', kind: 'racket', x: 192, y: 176, z: 0, state: 'ground', expiresAt: 2 }];
  state = step(state, []);
  const lying = state;
  const expired = step(state, []);

  // P1 swings a held racket into P2.
  let fight: GameState = createState(['P1', 'P2'], 'fighting');
  Object.assign(fight.fighters[0]!, { x: 170, y: 190, facing: 1 });
  Object.assign(fight.fighters[1]!, { x: 208, y: 190, facing: -1 });
  fight.objects = [{ id: 'O1', kind: 'racket', x: 170, y: 190, z: 12, state: 'held', holder: 'P1', expiresAt: 900 }];
  fight = step(fight, [input('P1', { punch: true })]);
  let before = fight;
  while (!fight.events.some(event => event.type === 'HitLanded')) {
    before = fight;
    fight = step(fight, []);
    if (fight.tick > 60) throw new Error('the swing never landed');
  }
  return { countdown, lying, expired, before, hit: fight };
}

/** Presents states to a scene the way its own loop does, then reads what it did. */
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
  const cues = scene.audioDiagnostics().cueCounts as Record<string, number>;
  return {
    items: scene.debugObjects(next) as Array<{ visible: boolean; texture: string; screenX: number }>,
    puffs: scene.children.list.filter((child: any) => child.name === 'item-expire').length as number,
    expireCues: cues['item-expire'] ?? 0,
    racketCues: cues['racket-hit'] ?? 0,
  };
}, [hook, state] as const);

async function tellStory(page: Page, hook: 'local' | 'online'): Promise<void> {
  const s = story();
  const countdown = await present(page, hook, s.countdown);
  expect(countdown.items.map(item => [item.texture, item.visible])).toEqual(
    [['item-bottle-ground-0', true], ['item-bottle-ground-0', true]]);
  await shot(page, hook, 'item-stage', 'countdown');

  const lying = await present(page, hook, s.lying);
  expect(lying.puffs).toBe(0);
  const expired = await present(page, hook, s.expired);
  expect(expired.items).toEqual([]);
  expect(expired.puffs).toBe(1);
  expect(expired.expireCues).toBe(1);
  await shot(page, hook, 'item-stage', 'expired');

  const before = await present(page, hook, s.before);
  const hit = await present(page, hook, s.hit);
  expect(hit.racketCues - before.racketCues).toBe(1);
  await shot(page, hook, 'item-stage', 'swing-hit');
}

test('the local game shows the stage items, the puff of an expired item and sounds the racket', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await enterLocalGame(page);
  await page.waitForFunction(() => !!(window as any).__turenkiGame?.scene?.getScene('StationScene')?.sys?.isActive());
  await pauseLocalScene(page);
  await tellStory(page, 'local');
  // The puff plays once and removes itself.
  await resumeLocalScene(page);
  await expect.poll(() => page.evaluate(() => (window as any).__turenkiGame.scene.getScene('StationScene')
    .children.list.filter((child: any) => child.name === 'item-expire').length)).toBe(0);
  expect(errors).toEqual([]);
});

test('online snapshots show and sound the same', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/online.html');
  await page.waitForFunction(() => !!(window as any).__turenkiOnlineScene && !!(window as any).__turenkiOnline);
  await tellStory(page, 'online');
  expect(errors).toEqual([]);
});
