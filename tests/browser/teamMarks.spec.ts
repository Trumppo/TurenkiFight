import { expect, test, type Page } from '@playwright/test';
import { startMatchServer } from '../../server/ws/matchServer';
import { shot } from './canvasShot';
import { pauseLocalScene, enterLocalGame } from './titleFlow';

/** Team modes mark every fighter's side on the field; free-for-all modes draw no mark. */

type Mark = { id: string; team: string; letter: string; lying: boolean; visible: boolean };

/** Draws one supplied state in the paused local scene and reads the marks back. */
const present = (page: Page, mode: 'wave' | 'score-brawl') => page.evaluate(async mode => {
  const moduleUrl = '/src/game/simulation/step.ts';
  const sim = await import(/* @vite-ignore */ moduleUrl);
  const scene = (window as any).__turenkiGame.scene.getScene('StationScene');
  const ids = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6'];
  const state = sim.createState({
    ids, phase: 'fighting', mode,
    ...(mode === 'wave' ? {
      teams: { P1: 'players', P2: 'players', P3: 'players', P4: 'enemies', P5: 'enemies', P6: 'enemies' },
    } : {}),
  });
  // Both sides standing, knocked down and knocked out.
  state.fighters.forEach((fighter: any, index: number) => {
    Object.assign(fighter, { x: 70 + (index % 3) * 120, y: index < 3 ? 138 : 192, z: 0, protection: 0, eliminated: false, koTimer: 0 });
    if (index % 3 === 1) fighter.downTicks = sim.KNOCKDOWN_TICKS - 20;
    if (index % 3 === 2) Object.assign(fighter, { eliminated: true, health: 0 });
  });
  scene.state = state;
  scene.drawFighters();
  return scene.debugTeamMarks() as Mark[];
}, mode);

const summary = (marks: Mark[]) => marks.map(m => [m.id, m.team, m.letter, m.lying, m.visible]);

test('a local team match marks both sides, also when down or out, and only there', async ({ page }) => {
  await enterLocalGame(page, '/');
  await pauseLocalScene(page);

  expect(summary(await present(page, 'wave'))).toEqual([
    ['P1', 'players', 'A', false, true], ['P2', 'players', 'A', true, true], ['P3', 'players', 'A', true, true],
    ['P4', 'enemies', 'E', false, true], ['P5', 'enemies', 'E', true, true], ['P6', 'enemies', 'E', true, true],
  ]);
  await shot(page, 'local', 'team-marks', 'wave');

  // The same scene without teams: the marks go and the numberplates turn cream again.
  expect(await present(page, 'score-brawl')).toEqual([]);
  await shot(page, 'local', 'team-marks', 'score-brawl');
});

test('an online wave match marks the human and the bot enemy from server snapshots', async ({ page }) => {
  const server = await startMatchServer({
    host: '127.0.0.1', port: 0, playerIds: ['P1', 'P2'], mode: 'wave', startMode: 'manual',
    snapshotHz: 20, startDelayMs: 50, firstTickDelayMs: 50,
  });
  try {
    await page.goto(`/online.html?server=${encodeURIComponent(server.url!)}&player=P1`);
    await expect.poll(() => page.evaluate(() => (window as any).__turenkiOnline?.state)).toBe('joined');
    await expect.poll(() => server.start().started).toBe(true);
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
