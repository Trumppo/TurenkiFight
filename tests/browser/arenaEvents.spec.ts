/**
 * ARENA-EVENTS-N4: each event is announced in the picture and by sound, and the
 * lobby option leaves all of it out. ARENA-EVENTS-ARRIVAL: its art drives in,
 * stands while it is dangerous and drives out again. Writes screenshots to
 * artifacts/screenshots/n4-* and arrival-*.
 */
import { mkdir } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { ARENA_RULES, hazardActiveStart, hazardWarningStart, type ArenaRuleId } from '../../src/game/simulation/arenas';
import { createState } from '../../src/game/simulation/step';
import { enterLocalGame } from './titleFlow';

/** As in the presentation, which pulls in Phaser and so cannot be imported here. */
const EVENT_ARRIVAL_TICKS = 30;
const EVENT_DEPARTURE_TICKS = 30;

const EVENTS = [
  { arena: 'station', label: 'ARENA: TRACK EDGE · TRAIN 2S', active: 'ARENA: TRACK EDGE · ACTIVE', art: 'train', cues: ['train-horn', 'train-pass'] },
  { arena: 'tyovaentalo', label: 'ARENA: DANCE LANE · LETKA 2S', active: 'ARENA: DANCE LANE · ACTIVE', art: 'letka', cues: ['letka-call', 'letka-stomp'] },
  { arena: 'mesku', label: 'ARENA: STREET EDGE · MOPEDS 2S', active: 'ARENA: STREET EDGE · ACTIVE', art: 'mopeds', cues: ['moped-buzz', 'moped-pass'] },
  { arena: 'koulu', label: 'ARENA: YARD CROSSING · RECESS 2S', active: 'ARENA: YARD CROSSING · ACTIVE', art: 'rush', cues: ['school-bell', 'rush-feet'] },
  { arena: 'sokeritehdas', label: 'ARENA: BEET SIDING · WAGONS 2S', active: 'ARENA: BEET SIDING · ACTIVE', art: 'beet-wagons', cues: ['shunt-whistle', 'train-pass'] },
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
    return !!scene?.sys.isActive() && !!scene.arenaTelegraph && scene.textures.exists('arena-event-beet-wagons');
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

async function shot(page: Page, name: string, prefix = 'n4'): Promise<void> {
  await mkdir('artifacts/screenshots', { recursive: true });
  // Two frames, so the paused scene has been rendered with the new objects.
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await page.locator('#game canvas').screenshot({ path: `artifacts/screenshots/${prefix}-${name}.png` });
}

for (const event of EVENTS) {
  test(`${event.arena}: warned in picture and sound, then it is in the arena`, async ({ page }) => {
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
    // Only the art standing in front of the lane needs the lane's edges over it.
    expect(active.laneEdge).toBe(event.arena !== 'station' && event.arena !== 'sokeritehdas');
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

for (const event of EVENTS) {
  test(`${event.arena}: drives in, stands through the danger and drives out, locally and online`, async ({ page }) => {
    test.slow();
    await page.setViewportSize({ width: 1280, height: 720 });
    await open(page, event.arena === 'station' ? '/' : `/?arena=${event.arena}`, event.arena);
    const hazard = ARENA_RULES[event.arena].hazard!;
    const activeStart = hazardActiveStart(hazard);
    const leave = hazard.periodTicks - EVENT_DEPARTURE_TICKS;
    /** What the local game drew, to be asked of the online one at the same match ticks. */
    const local = new Map<number, Record<string, unknown>>();
    const at = async (tick: number) => {
      const seen = await draw(page, fixture(event.arena, tick));
      const { phase, art, artX, artMirrored, laneEdge, direction } = seen;
      local.set(tick, { phase, art, artX, artMirrored, laneEdge, direction });
      return seen;
    };

    for (const [cycle, direction, side] of [[0, -1, 'from-right'], [1, 1, 'from-left']] as const) {
      const first = cycle * hazard.periodTicks;
      const before = await at(first + activeStart - EVENT_ARRIVAL_TICKS - 1);
      expect(before).toMatchObject({ phase: 'warning', art: null, direction });
      const arriving = await at(first + activeStart - 12);
      expect(arriving).toMatchObject({ phase: 'warning', artMirrored: direction > 0, laneEdge: false });
      await shot(page, `${event.arena}-${side}-1-arriving`, 'arrival');
      const arrived = await at(first + activeStart);
      expect(arrived).toMatchObject({ phase: 'active', artMirrored: direction > 0 });
      expect((arrived.artX! - arriving.artX!) * direction).toBeGreaterThan(0);
      const standing = await at(first + leave);
      expect(standing.artX).toBe(arrived.artX);
      await shot(page, `${event.arena}-${side}-2-standing`, 'arrival');
      // The lane stays red and labelled while the art is already on its way out.
      const leaving = await at(first + hazard.periodTicks - 8);
      expect(leaving).toMatchObject({ phase: 'active', bandVisible: true, label: event.active });
      expect((leaving.artX! - standing.artX!) * direction).toBeGreaterThan(0);
      await shot(page, `${event.arena}-${side}-3-leaving`, 'arrival');
      const gone = await at(first + hazard.periodTicks);
      expect(gone).toMatchObject({ phase: 'idle', art: null, artX: null, laneEdge: false, bandVisible: false });
    }

    // Reduced motion: nothing drives, the art only stands for the dangerous ticks.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const calm = (tick: number) => draw(page, fixture(event.arena, tick));
    expect(await calm(activeStart - 1)).toMatchObject({ phase: 'warning', art: null });
    const first = await calm(activeStart);
    expect(first.art).not.toBeNull();
    expect(await calm(hazard.periodTicks - 1)).toMatchObject({ phase: 'active', art: first.art, artX: first.artX });
    await shot(page, `${event.arena}-reduced-motion`, 'arrival');
    expect(await calm(hazard.periodTicks)).toMatchObject({ phase: 'idle', art: null });
    await page.emulateMedia({ reducedMotion: 'no-preference' });

    await page.goto('/online.html');
    await expect.poll(() => page.evaluate(() => !!(window as any).__turenkiOnlineScene?.textures.exists('arena-event-beet-wagons'))).toBe(true);
    for (const [tick, expected] of local) {
      // A later match of the same server: its ticks carry on, the event counts from the match start.
      const later = { ...fixture(event.arena, tick + 100_003), startTick: 100_003 };
      const [on, off] = await page.evaluate((states) => states.map(state => {
        const api = (window as any).__turenkiOnline;
        api.renderHudSnapshotForTest(state);
        return api.arenaHazardDiagnostics();
      }), [later, fixture(event.arena, tick, false)]);
      expect(on, `tick ${tick}`).toMatchObject(expected);
      expect(off, `tick ${tick}`).toMatchObject({ phase: 'idle', bandVisible: false, art: null });
    }
  });
}
