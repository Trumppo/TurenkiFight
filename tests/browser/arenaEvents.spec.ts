/**
 * ARENA-EVENTS-N4: each event is announced in the picture and by sound, its art
 * crosses the arena, and the lobby option leaves all of it out. Writes screenshots
 * to artifacts/screenshots/n4-*.
 */
import { mkdir } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { ARENA_RULES, hazardActiveStart, hazardWarningStart, type ArenaRuleId } from '../../src/game/simulation/arenas';
import { createState } from '../../src/game/simulation/step';
import { enterLocalGame } from './titleFlow';

const EVENTS = [
  { arena: 'station', label: 'ARENA: TRACK EDGE · TRAIN 2S', active: 'ARENA: TRACK EDGE · ACTIVE', art: 'train', cues: ['train-horn', 'train-pass'] },
  { arena: 'tyovaentalo', label: 'ARENA: DANCE LANE · LETKA 2S', active: 'ARENA: DANCE LANE · ACTIVE', art: 'letka', cues: ['letka-call', 'letka-stomp'] },
  { arena: 'mesku', label: 'ARENA: STREET EDGE · MOPEDS 2S', active: 'ARENA: STREET EDGE · ACTIVE', art: 'mopeds', cues: ['moped-buzz', 'moped-pass'] },
  { arena: 'koulu', label: 'ARENA: YARD CROSSING · RECESS 2S', active: 'ARENA: YARD CROSSING · ACTIVE', art: 'rush', cues: ['school-bell', 'rush-feet'] },
] as const;

/** Four fighters: two in the event's lane, two clear of it. */
function fixture(arena: ArenaRuleId, tick: number, hazards = true) {
  const { band } = ARENA_RULES[arena].hazard!;
  const lane = (band.minY + band.maxY) / 2;
  const clear = band.maxY + 24 <= 204 ? band.maxY + 24 : band.minY - 24;
  const state = createState({
    ids: ['P1', 'P2', 'P3', 'P4'], phase: 'fighting', hazards, ...(arena === 'station' ? {} : { arena }),
  });
  state.tick = tick;
  state.fighters.forEach((fighter, i) => Object.assign(fighter, { x: 70 + i * 82, y: i % 2 ? clear : lane }));
  return state;
}

async function open(page: Page, path: string, arena: ArenaRuleId): Promise<void> {
  await enterLocalGame(page, path);
  await expect.poll(() => page.evaluate(() => {
    const scene = (window as any).__turenkiGame?.scene.getScene('StationScene');
    // The event art arrives after the scene is up.
    return !!scene?.sys.isActive() && !!scene.arenaTelegraph && scene.textures.exists('arena-event-rush-b');
  })).toBe(true);
  expect(await page.evaluate(() => (window as any).__turenkiGame.scene.getScene('StationScene').arenaSelection.manifest.id)).toBe(arena);
  // Music and effects only run after a gesture; the cue counter does not need it.
  await page.evaluate(() => (window as any).__turenkiGame.scene.getScene('StationScene').scene.pause());
}

async function draw(page: Page, state: ReturnType<typeof fixture>) {
  return page.evaluate((next) => {
    const scene = (window as any).__turenkiGame.scene.getScene('StationScene');
    scene.state = next;
    scene.previous.clear();
    scene.lastDrawTick = undefined;
    scene.drawFighters();
    scene.drawFighters();
    const telegraph = scene.arenaTelegraph;
    return {
      ...telegraph.diagnostics(),
      label: telegraph.label.visible ? telegraph.label.text : null,
      cueCounts: scene.audioDiagnostics().cueCounts,
      platformLights: scene.stationEvent?.diagnostics().active ?? false,
    };
  }, state);
}

async function shot(page: Page, name: string): Promise<void> {
  await mkdir('artifacts/screenshots', { recursive: true });
  // Two frames, so the paused scene has been rendered with the new objects.
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await page.locator('#game canvas').screenshot({ path: `artifacts/screenshots/n4-${name}.png` });
}

for (const event of EVENTS) {
  test(`${event.arena}: warned in picture and sound, then it crosses the arena`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await open(page, event.arena === 'station' ? '/' : `/?arena=${event.arena}`, event.arena);
    const hazard = ARENA_RULES[event.arena].hazard!;
    const warningStart = hazardWarningStart(hazard);
    const activeStart = hazardActiveStart(hazard);

    const idle = await draw(page, fixture(event.arena, warningStart - 1));
    expect(idle).toMatchObject({ phase: 'idle', bandVisible: false, label: null, art: null });

    const warning = await draw(page, fixture(event.arena, activeStart - 100));
    expect(warning).toMatchObject({ phase: 'warning', bandVisible: true, label: event.label, art: null });
    expect(warning.cueCounts[event.cues[0]]).toBe(1);
    expect(warning.cueCounts[event.cues[1]]).toBeUndefined();
    await shot(page, `${event.arena}-warning`);

    const active = await draw(page, fixture(event.arena, activeStart + Math.floor(hazard.activeTicks / 3)));
    expect(active).toMatchObject({ phase: 'active', bandVisible: true, label: event.active });
    expect(active.art?.startsWith(event.art)).toBe(true);
    expect(active.cueCounts[event.cues[0]]).toBe(1);
    expect(active.cueCounts[event.cues[1]]).toBe(1);
    await shot(page, `${event.arena}-active`);

    // Losing health in the lane also frames the whole picture in red.
    const hurt = await page.evaluate((tick) => {
      const scene = (window as any).__turenkiGame.scene.getScene('StationScene');
      scene.arenaTelegraph.notifyDamage(tick);
      scene.drawFighters();
      return scene.arenaTelegraph.diagnostics().damageFeedback;
    }, activeStart + Math.floor(hazard.activeTicks / 3));
    expect(hurt).toBe(true);
    await shot(page, `${event.arena}-damage`);

    const after = await draw(page, fixture(event.arena, hazard.periodTicks));
    expect(after).toMatchObject({ phase: 'idle', bandVisible: false, label: null, art: null });
  });

  test(`${event.arena}: switched off in the lobby, the match has no event`, async ({ page }) => {
    await open(page, event.arena === 'station' ? '/' : `/?arena=${event.arena}`, event.arena);
    await page.selectOption('#match-events', 'off');
    await expect(page.locator('#lobby-summary')).toContainText('EVENTS OFF');
    expect(await page.evaluate(() => (window as any).__turenkiGame.scene.getScene('StationScene').createLobbyState(['P1', 'P2']).hazards))
      .toBe(false);
    const hazard = ARENA_RULES[event.arena].hazard!;
    const active = await draw(page, fixture(event.arena, hazardActiveStart(hazard) + 30, false));
    expect(active).toMatchObject({ phase: 'idle', bandVisible: false, label: null, art: null, cueCount: 0 });
  });
}

test('online: the event follows the snapshot, and a switched-off room shows none', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/online.html');
  await expect.poll(() => page.evaluate(() => !!(window as any).__turenkiOnlineScene?.textures.exists('arena-event-rush-b'))).toBe(true);
  for (const event of EVENTS) {
    const hazard = ARENA_RULES[event.arena].hazard!;
    const tick = hazardActiveStart(hazard) + 40;
    const [on, off] = await page.evaluate((states) => states.map(state => {
      const api = (window as any).__turenkiOnline;
      api.renderHudSnapshotForTest(state);
      return api.arenaHazardDiagnostics();
    }), [fixture(event.arena, tick), fixture(event.arena, tick, false)]);
    expect(on).toMatchObject({ phase: 'active', bandVisible: true });
    expect(on!.art?.startsWith(event.art)).toBe(true);
    expect(off).toMatchObject({ phase: 'idle', bandVisible: false, art: null });
  }
});
