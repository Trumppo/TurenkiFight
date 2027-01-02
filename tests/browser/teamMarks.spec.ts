import { expect, test, type Page } from '@playwright/test';
import { startMatchServer } from '../../server/ws/matchServer';
import { TEAM_MARKS } from '../../src/game/presentation/fighterMarker';
import { ARENA_RULES, hazardActiveStart, hazardWarningStart } from '../../src/game/simulation/arenas';
import { createState, step } from '../../src/game/simulation/step';
import type { ArenaId, GameState, PlayerId, PlayerInput } from '../../src/game/simulation/types';
import { shot } from './canvasShot';
import { pauseLocalScene, enterLocalGame } from './titleFlow';

/** Team modes mark every fighter's side on the field; free-for-all modes draw no mark. */

type Mark = { id: string; team: string; letter: string; lying: boolean; visible: boolean };

/** `ArenaId` leaves the default station out. */
type Arena = ArenaId | 'station';
const ARENAS: readonly Arena[] = ['station', 'tyovaentalo', 'kkauppa', 'mesku', 'koulu', 'sokeritehdas'];

/** Draws one supplied state in the paused local scene and reads the marks back. */
const present = (page: Page, mode: 'wave' | 'score-brawl', arena: Arena = 'station',
  { enemiesAtBack = false, tick = 0 } = {}) => page.evaluate(async ({ mode, arena, enemiesAtBack, tick }) => {
  const moduleUrl = '/src/game/simulation/step.ts';
  const sim = await import(/* @vite-ignore */ moduleUrl);
  const scene = (window as any).__turenkiGame.scene.getScene('StationScene');
  const ids = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6'];
  const state = sim.createState({
    ids, phase: 'fighting', mode, arena,
    ...(mode === 'wave' ? {
      teams: { P1: 'players', P2: 'players', P3: 'players', P4: 'enemies', P5: 'enemies', P6: 'enemies' },
    } : {}),
  });
  // Both sides standing, knocked down and knocked out.
  state.fighters.forEach((fighter: any, index: number) => {
    Object.assign(fighter, { x: 70 + (index % 3) * 120, y: (index < 3) !== enemiesAtBack ? 138 : 192, z: 0, protection: 0, eliminated: false, koTimer: 0 });
    if (index % 3 === 1) fighter.downTicks = sim.KNOCKDOWN_TICKS - 20;
    if (index % 3 === 2) Object.assign(fighter, { eliminated: true, health: 0 });
  });
  state.tick = tick;
  scene.state = state;
  scene.drawFighters();
  return scene.debugTeamMarks() as Mark[];
}, { mode, arena, enemiesAtBack, tick });

const summary = (marks: Mark[]) => marks.map(m => [m.id, m.team, m.letter, m.lying, m.visible]);

const BOTH_SIDES_UP_DOWN_AND_OUT = [
  ['P1', 'players', 'A', false, true], ['P2', 'players', 'A', true, true], ['P3', 'players', 'A', true, true],
  ['P4', 'enemies', 'E', false, true], ['P5', 'enemies', 'E', true, true], ['P6', 'enemies', 'E', true, true],
];

test('a local team match marks both sides, also when down or out, and only there', async ({ page }) => {
  await enterLocalGame(page, '/');
  await pauseLocalScene(page);

  expect(summary(await present(page, 'wave'))).toEqual(BOTH_SIDES_UP_DOWN_AND_OUT);

  // The same scene without teams: the marks go and the numberplates turn cream again.
  expect(await present(page, 'score-brawl')).toEqual([]);
  await shot(page, 'local', 'team-marks', 'score-brawl');
});

// One picture per arena, to judge the marks against every floor.
for (const arena of ARENAS) {
  test(`both sides are marked at ${arena}, standing, down and out`, async ({ page }) => {
    await enterLocalGame(page, `/?arena=${arena}`);
    await pauseLocalScene(page);
    expect(summary(await present(page, 'wave', arena))).toEqual(BOTH_SIDES_UP_DOWN_AND_OUT);
    await shot(page, 'local', 'team-marks', `arena-${arena}`);
  });
}

// The shelf band covers the back row and turns amber, then red: the orange side on top of it.
test('the enemy marks stay on the K-kauppa shelf band while it warns and drops', async ({ page }) => {
  await enterLocalGame(page, '/?arena=kkauppa');
  await pauseLocalScene(page);
  const { hazard } = ARENA_RULES.kkauppa;
  for (const [phase, tick] of [['warning', hazardWarningStart(hazard!)], ['active', hazardActiveStart(hazard!)]] as const) {
    const marks = await present(page, 'wave', 'kkauppa', { enemiesAtBack: true, tick });
    expect(summary(marks)).toEqual(BOTH_SIDES_UP_DOWN_AND_OUT);
    await shot(page, 'local', 'team-marks', `arena-kkauppa-${phase}`);
  }
});

const input = (playerId: string, chord = false): PlayerInput =>
  ({ playerId, moveX: 0, moveY: 0, jump: false, punch: chord, kick: chord });

/** A real body throw in a wave match, up to the tick on which the body is overhead. */
function carryStory(thrower: PlayerId): GameState[] {
  const body = thrower === 'P1' ? 'P2' : 'P1';
  let state = createState({
    ids: ['P1', 'P2'], phase: 'fighting', mode: 'wave', teams: { P1: 'players', P2: 'enemies' },
  });
  const at = (id: string) => state.fighters.find(fighter => fighter.id === id)!;
  Object.assign(at(thrower), { x: 150, y: 190, facing: 1, protection: 0 });
  Object.assign(at(body), { x: 166, y: 190, facing: -1, protection: 0, downTicks: 55 });
  const states = [state];
  for (let tick = 0; tick < 36; tick++) {
    state = step(state, [input(thrower, tick === 0), input(body)]);
    states.push(state);
  }
  return states;
}

/** Feeds the states through the scene, then reads the marks and the team colour on each numberplate. */
const presentCarry = (page: Page, hook: 'local' | 'online', states: GameState[]) =>
  page.evaluate(async ({ hook, states, colours }) => {
    const scene = hook === 'local' ? (window as any).__turenkiGame.scene.getScene('StationScene')
      : (window as any).__turenkiOnlineScene;
    for (const next of states) {
      if (hook === 'local') {
        scene.state = next;
        scene.drawFighters();
      } else {
        (window as any).__turenkiOnline.controller.noteSnapshot({ version: 1, state: next });
        scene.update(performance.now(), 16);
      }
    }
    // Plates ease to their places on the game clock: read them once they stop moving, not mid-transit.
    const drawOnce = (): string => {
      if (hook === 'local') scene.drawFighters();
      else scene.update(performance.now(), 16);
      return (scene.debugPlayerMarkers() as Array<{ id: string; x: number; y: number }>)
        .map(plate => `${plate.id}:${plate.x},${plate.y}`).join('|');
    };
    let previous = '';
    for (let frame = 0; frame < 600; frame++) {
      const current = drawOnce();
      if (current === previous) break;
      previous = current;
      await new Promise(resolve => requestAnimationFrame(resolve));
    }
    const marks = scene.debugTeamMarks() as Mark[];
    const plates = scene.debugPlayerMarkers() as Array<{ id: string; visible: boolean; x: number; y: number }>;
    const image = await new Promise<HTMLImageElement>(resolve =>
      scene.game.renderer.snapshot((shot: HTMLImageElement) => resolve(shot)));
    await image.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    const scale = image.width / 384;
    /** Pixels of the team colour inside the 18x14 plate. */
    const painted = (x: number, y: number, colour: number) => {
      const data = context.getImageData((x - 9) * scale, (y - 7) * scale, 18 * scale, 14 * scale).data;
      let count = 0;
      for (let i = 0; i < data.length; i += 4) {
        const off = Math.abs(data[i]! - (colour >> 16)) + Math.abs(data[i + 1]! - ((colour >> 8) & 0xff)) +
          Math.abs(data[i + 2]! - (colour & 0xff));
        if (off <= 6) count++;
      }
      return count;
    };
    return {
      marks,
      plates: plates.map(plate => ({
        id: plate.id, visible: plate.visible,
        players: painted(plate.x, plate.y, colours.players), enemies: painted(plate.x, plate.y, colours.enemies),
      })),
    };
  }, { hook, states, colours: { players: TEAM_MARKS.players.colour, enemies: TEAM_MARKS.enemies.colour } });

for (const hook of ['local', 'online'] as const) for (const thrower of ['P1', 'P2'] as const) {
  const body = thrower === 'P1' ? 'P2' : 'P1';
  const side = body === 'P1' ? 'players' : 'enemies';
  const other = side === 'players' ? 'enemies' : 'players';
  test(`a carried body of the ${side} keeps its team numberplate (${hook})`, async ({ page }) => {
    if (hook === 'local') {
      await enterLocalGame(page, '/');
      await pauseLocalScene(page);
    } else {
      await page.goto('/online.html');
      await page.waitForFunction(() => !!(window as any).__turenkiOnlineScene);
    }
    const states = carryStory(thrower);
    expect(states.at(-1)!.fighters.find(f => f.id === body)!.carriedBy).toBe(thrower);
    const { marks, plates } = await presentCarry(page, hook, states);
    // No floor spot for the body, one for the thrower.
    expect(marks.find(m => m.id === body)!.visible).toBe(false);
    expect(marks.find(m => m.id === thrower)!.visible).toBe(true);
    const plate = plates.find(p => p.id === body)!;
    expect(plate.visible).toBe(true);
    expect(plate[side]).toBeGreaterThan(150);
    expect(plate[other]).toBe(0);
    await shot(page, hook, 'team-marks', `carried-${body.toLowerCase()}`);
  });
}

test('an online wave match marks the human and the bot enemy from server snapshots', async ({ page }) => {
  const server = await startMatchServer({
    host: '127.0.0.1', port: 0, playerIds: ['P1', 'P2'], mode: 'wave', startMode: 'manual',
    snapshotHz: 20, startDelayMs: 50, firstTickDelayMs: 50,
  });
  try {
    await page.goto(`/online.html?server=${encodeURIComponent(server.url!)}&player=P1`);
    await expect.poll(() => page.evaluate(() => (window as any).__turenkiOnline?.state)).toBe('joined');
    await expect.poll(() => server.start().started).toBe(true);
    await page.waitForFunction(() => !!(window as any).__turenkiOnlineScene);
    const read = () => page.evaluate(() =>
      (window as any).__turenkiOnlineScene.debugTeamMarks() as Mark[]);
    await expect.poll(async () => (await read()).map(m => [m.id, m.team, m.letter, m.visible])).toEqual([
      ['P1', 'players', 'A', true], ['P2', 'enemies', 'E', true],
    ]);
    await shot(page, 'online', 'team-marks', 'wave');
  } finally {
    await server.close();
  }
});
