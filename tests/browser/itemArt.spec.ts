import { mkdir, writeFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { createState, step } from '../../src/game/simulation/step';
import type { GameState, PlayerInput } from '../../src/game/simulation/types';
import { handOffset } from './handAnchor';
import { enterLocalGame } from './titleFlow';

/**
 * The same real-rules bottle story drawn by the local and the online scene:
 * P1 (PNG sheet) and P2 (code-drawn) pick up, hold in both directions, throw.
 */

const input = (playerId: string, over: Partial<PlayerInput> = {}): PlayerInput =>
  ({ playerId, moveX: 0, moveY: 0, jump: false, ...over });

function story() {
  let state = createState(['P1', 'P2'], 'fighting');
  Object.assign(state.fighters[0]!, { x: 160, y: 190, facing: 1 });
  Object.assign(state.fighters[1]!, { x: 224, y: 190, facing: -1 });
  state.objects = [
    { id: 'O1', kind: 'bottle', x: 168, y: 190, z: 0, state: 'ground' },
    { id: 'O2', kind: 'bottle', x: 216, y: 190, z: 0, state: 'ground' },
  ];
  const run = (ticks: number, p1: Partial<PlayerInput> = {}, p2: Partial<PlayerInput> = {}) => {
    for (let i = 0; i < ticks; i++) state = step(state, [input('P1', p1), input('P2', p2)]);
    return state;
  };
  const ground = state;
  const picked = run(1, { grab: true }, { grab: true });
  const held = run(20);
  run(1, { moveX: -1 }, { moveX: 1 });
  const turned = run(2);
  const settled = run(2);
  const thrown = run(1, { grab: true }, { grab: true });
  const flying = run(4);
  let broken = flying;
  while (broken.objects?.length) broken = run(1);
  return { ground, picked, held, turned, settled, thrown, flying, broken };
}

/** What the scene drew: sprites, items and break effects. */
const look = (page: Page, hook: 'local' | 'online', state: GameState) => page.evaluate(([kind, next]) => {
  const scene = kind === 'local' ? (window as any).__turenkiGame.scene.getScene('StationScene')
    : (window as any).__turenkiOnlineScene;
  const fighters = Object.fromEntries(Array.from(scene.fighterSprites as Map<string, any>, ([id, sprite]) =>
    [id, { texture: sprite.texture.key as string, x: sprite.x as number, y: sprite.y as number, flip: sprite.flipX as boolean }]));
  return {
    fighters,
    items: scene.debugObjects(next) as Array<{ id: string; state: string; screenX: number; screenY: number; texture: string }>,
    breaks: scene.children.list.filter((child: any) => child.name === 'item-break').length as number,
  };
}, [hook, state] as const);

type Look = Awaited<ReturnType<typeof look>>;

function expectInHand(drawn: Look, id: 'P1' | 'P2', facing: 1 | -1) {
  const fighter = drawn.fighters[id]!;
  const item = drawn.items[id === 'P1' ? 0 : 1]!;
  const hand = handOffset(fighter.texture, facing);
  expect(fighter.flip, id).toBe(facing < 0);
  expect(item.screenX, `${id} x`).toBeCloseTo(fighter.x + hand.x, 5);
  expect(item.screenY, `${id} y`).toBeCloseTo(fighter.y + hand.y, 5);
  // Leaning out in front of the fighter: 45 degrees forward, mirrored when facing left.
  expect(item.texture, id).toBe(`item-bottle-held-${facing > 0 ? 1 : 7}`);
}

/** The rendered backbuffer itself, so no overlay or page layout gets into the picture. */
async function shot(page: Page, hook: 'local' | 'online', name: string): Promise<void> {
  const data = await page.evaluate(kind => new Promise<string>(resolve => {
    const game = kind === 'local' ? (window as any).__turenkiGame : (window as any).__turenkiOnlineScene.game;
    game.renderer.snapshot((image: HTMLImageElement) => resolve(image.src));
  }), hook);
  await mkdir('artifacts/items', { recursive: true });
  await writeFile(`artifacts/items/${hook}-${name}.png`, Buffer.from(data.split(',')[1]!, 'base64'));
}

async function tellStory(page: Page, hook: 'local' | 'online', present: (state: GameState) => Promise<void>): Promise<void> {
  const s = story();
  const see = async (state: GameState, name?: string) => {
    await present(state);
    if (name) await shot(page, hook, name);
    return look(page, hook, state);
  };

  await see(s.ground, 'ground');
  const picked = await see(s.picked, 'pickup');
  expect(picked.fighters.P1!.texture).toMatch(/^sheet-fighter-P1-pickup-\d$/);
  expect(picked.items.map(item => item.state)).toEqual(['held', 'held']);

  // The pose is over; P1 (facing right) and P2 (facing left) stand holding.
  const held = await see(s.held, 'held');
  expect(held.fighters.P1!.texture).toMatch(/^sheet-fighter-P1-idle-\d$/);
  expectInHand(held, 'P1', 1);
  expectInHand(held, 'P2', -1);

  await see(s.turned);
  const turned = await see(s.settled, 'held-turned');
  expectInHand(turned, 'P1', -1);
  expectInHand(turned, 'P2', 1);

  const thrown = await see(s.thrown, 'throw');
  expect(thrown.fighters.P1!.texture).toMatch(/^sheet-fighter-P1-throw-\d$/);
  // Without action art the throw borrows the punch.
  expect(thrown.fighters.P2!.texture).toMatch(/^local-fighter-P2-punch-\d$/);
  expect(thrown.items[0]!.texture).toMatch(/^item-bottle-spin-\d$/);

  const flying = await see(s.flying, 'flight');
  expect(flying.items[0]!.texture).not.toBe(thrown.items[0]!.texture);
  expect(flying.breaks).toBe(0);

  const broken = await see(s.broken, 'break');
  expect(broken.items).toEqual([]);
  expect(broken.breaks).toBe(2);
}

test('the local game draws pickup, a bottle in the hand both ways, the throw and the break', async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await enterLocalGame(page);
  await page.waitForFunction(() => !!(window as any).__turenkiGame?.scene?.getScene('StationScene')?.sys?.isActive());
  // The supplied states are presented as they are; the scene must not step them.
  await page.evaluate(() => (window as any).__turenkiGame.scene.getScene('StationScene').scene.pause());

  await tellStory(page, 'local', state => page.evaluate(next => {
    const scene = (window as any).__turenkiGame.scene.getScene('StationScene');
    scene.state = next;
    scene.drawFighters();
  }, state));

  // The shatter plays once and removes itself.
  await page.evaluate(() => (window as any).__turenkiGame.scene.getScene('StationScene').scene.resume());
  await expect.poll(() => page.evaluate(() => (window as any).__turenkiGame.scene.getScene('StationScene')
    .children.list.filter((child: any) => child.name === 'item-break').length)).toBe(0);
  expect(errors).toEqual([]);
});

test('online snapshots draw the same pickup, hand, throw and break', async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/online.html');
  await page.waitForFunction(() => !!(window as any).__turenkiOnlineScene && !!(window as any).__turenkiOnline);

  await tellStory(page, 'online', async state => {
    await page.evaluate(next => (window as any).__turenkiOnline.controller.noteSnapshot({ version: 1, state: next }), state);
    await page.waitForFunction(tick => (window as any).__turenkiOnlineScene.lastPresentedTick === tick, state.tick);
  });
  expect(errors).toEqual([]);
});
