import { describe, expect, it } from 'vitest';
import {
  buildReport, countTick, MAX_SEEDS, measureMatch, parseArguments, REPORT_ARENAS, REPORT_MODES,
  reportJson, reportMarkdown, reportSetups, reportState, type FighterRow, type ReportOptions, type ReportSetup,
} from '../benchmarks/playtest/botReport';
import { botInputs } from '../src/game/input/botPolicy';
import { LOOK_IDS } from '../src/game/session/playerIdentity';
import { SPECIAL_COOLDOWN_TICKS } from '../src/game/simulation/specials';
import { COUNTDOWN_TICKS, step } from '../src/game/simulation/step';
import type { GameState } from '../src/game/simulation/types';
import { botMatchState, measureBots, type BotMatchSetup } from './botMetrics';
import { measureCostumes } from './costumeBalance';

/** Elimination matches end in seconds of game time, so the sample stays light. */
const SMALL: ReportOptions = { seeds: [3], modes: ['last-man-standing'], arenas: ['station', 'kkauppa'] };
const report = buildReport(SMALL);

/** Specials that spent their charge and were hit before the tick ended. */
function specialsStoppedAtStart(setups: readonly ReportSetup[]): Record<string, number> {
  const stopped: Record<string, number> = {};
  for (const setup of setups) {
    const match = reportState(setup);
    let state = match.state;
    while (state.phase !== 'results') {
      const next = step(state, botInputs(state, match.ids, setup.seed));
      next.fighters.forEach((after, index) => {
        const charged = after.specialCooldown === SPECIAL_COOLDOWN_TICKS && state.fighters[index]!.specialCooldown !== SPECIAL_COOLDOWN_TICKS;
        if (charged && after.attackMove === null && next.events.some(e => e.type === 'HitLanded' && e.target === after.id)) {
          stopped[setup.looks[index]!] = (stopped[setup.looks[index]!] ?? 0) + 1;
        }
      });
      state = next;
    }
  }
  return stopped;
}

describe('bot report', () => {
  it('gives the same bytes for the same settings, in whatever order they are asked', () => {
    const again = buildReport({ seeds: [3], modes: ['last-man-standing'], arenas: ['kkauppa', 'station'] });
    expect(reportJson(again)).toBe(reportJson(report));
    expect(reportMarkdown(again)).toBe(reportMarkdown(report));
  });

  it('repeats a match of a larger run when only that one is asked for', () => {
    const alone = buildReport({ seeds: [3], modes: ['last-man-standing'], arenas: ['kkauppa'] });
    expect(alone.matches[0]).toEqual(report.matches.find(match => match.arena === 'kkauppa'));
  });

  it('says it is bots against bots and carries no time or path of the run', () => {
    expect(report.title).toContain('botit vastaan botit');
    expect(reportMarkdown(report)).toContain('eivät mittaa hauskuutta eivätkä ihmisten pelaamista');
    const text = reportJson(report) + reportMarkdown(report);
    expect(text).not.toContain(process.cwd());
    expect(text).not.toContain(process.cwd().replace(/\\/g, '/'));
    expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });

  it('measures the small sample and says what it did not run', () => {
    expect(report.coverage).toEqual({ matches: 2, finished: 2, modesNotRun: ['score-brawl', 'deathmatch'], arenasNotRun: ['mesku', 'tyovaentalo', 'koulu'] });
    expect(report.totals.hits).toBeGreaterThan(0);
    expect(report.totals.kos! + report.totals.unattributedDeaths!).toBe(14);
    expect(report.totals.firstHitSeconds!.min).toBeGreaterThan(0);
    expect(report.totals.durationSeconds!.max).toBeLessThan(120);
    for (const look of LOOK_IDS) expect(report.byCostume[look].entries).toBe(2);
    expect(report.byArena.mesku).toMatchObject({ matches: 0, hits: null, kos: null, crowdedPct: null, durationSeconds: null });
    expect(report.byMode.deathmatch.specialUses).toBeNull();
    expect(reportMarkdown(report)).toContain('| mesku | 0 | 0 | puuttuu | puuttuu | puuttuu | puuttuu |');
  });

  it('leaves what a cut match never reached missing instead of zero', () => {
    const cut = buildReport({ modes: ['deathmatch'], arenas: ['station'], maxTicks: COUNTDOWN_TICKS + 2 });
    expect(cut.coverage).toMatchObject({ matches: 1, finished: 0 });
    expect(cut.totals).toMatchObject({ durationSeconds: null, firstHitSeconds: null, matchesWithoutHit: 1, hits: 0 });
    expect(cut.matches[0]!.endReason).toBeNull();
    expect(reportMarkdown(cut)).toContain('| deathmatch | station | 1 | puuttuu | puuttuu | puuttuu | 0 | 0 |');
  });

  it('agrees with the costume measurement on the same matches', () => {
    const options: ReportOptions = { seeds: [3], modes: ['last-man-standing', 'deathmatch'], arenas: ['station'] };
    const setups = reportSetups(options);
    const expected = measureCostumes(setups);
    const actual = buildReport(options);
    // A special stopped by a hit on the very tick it starts has spent its charge:
    // the match statistics count it, the costume measurement never sees the move.
    const stopped = specialsStoppedAtStart(setups);
    for (const look of LOOK_IDS) {
      const { uses, specialHits, hits, entries } = expected.byLook[look];
      expect(actual.byCostume[look]).toMatchObject({ specialUses: uses + (stopped[look] ?? 0), specialHits, hits, entries });
    }
    expect(actual.totals.specialUses).toBeGreaterThan(0);
  });

  it('agrees with the bot measurement on hits, knockouts and crowding', () => {
    const setup: BotMatchSetup = { mode: 'deathmatch', arena: 'kkauppa', players: 8, seed: 5 };
    const expected = measureBots([setup]);
    const { state, ids } = botMatchState(setup);
    const match = measureMatch(state, ids, setup.seed);
    const rows = Object.values(match.rows);
    const total = (key: keyof FighterRow) => rows.reduce((sum, row) => sum + row[key], 0);
    expect(match.fightingTicks).toBe(expected.ticks);
    expect(total('hits')).toBe(expected.hits);
    expect(total('kos')).toBe(expected.knockouts);
    expect(total('guards')).toBe(expected.guards);
    expect(Math.round(1000 * total('crowdedTicks') / total('activeTicks')) / 10).toBe(expected.crowdedPct);
  });

  it('counts a fall once and a knockout without its event as unattributed', () => {
    const { state } = reportState(reportSetups({ modes: ['deathmatch'], arenas: ['station'] })[0]!);
    const previous: GameState = { ...state, phase: 'fighting' };
    const rows = measureMatch(state, previous.fighters.map(f => f.id), 1, 1).rows;
    const change = (from: GameState, id: string, fields: object, events: GameState['events'] = []): GameState =>
      ({ ...from, events, fighters: from.fighters.map(f => (f.id === id ? { ...f, ...fields } : f)) });
    const down = change(previous, 'P1', { downTicks: 72 });
    countTick(rows, previous, down);
    countTick(rows, down, change(down, 'P1', { downTicks: 71 }));
    countTick(rows, previous, change(previous, 'P2', { koTimer: 180 }));
    countTick(rows, previous, change(previous, 'P3', { koTimer: 180 }, [{ tick: 1, type: 'Knockout', attacker: 'P1', target: 'P3' }]));
    expect(rows.P1!.knockdowns).toBe(1);
    expect(rows.P2!.unattributedDeaths).toBe(1);
    expect(rows.P3!.unattributedDeaths).toBe(0);
  });

  it('sets the game up with the costumes turning through the places', () => {
    const setups = reportSetups();
    expect(setups).toHaveLength(REPORT_MODES.length * REPORT_ARENAS.length);
    expect(new Set(setups.map(setup => setup.looks[0])).size).toBe(LOOK_IDS.length);
    const { state } = reportState(setups[0]!);
    expect(state.fighters.every(f => f.special)).toBe(true);
  });

  it('refuses settings that are unknown or too heavy', () => {
    expect(parseArguments(['--seeds=2,1', '--modes=deathmatch', '--arenas=koulu,station', '--out=x']))
      .toEqual({ seeds: [1, 2], modes: ['deathmatch'], arenas: ['station', 'koulu'], out: 'x' });
    expect(parseArguments([]).out).toBe('artifacts/playtest');
    for (const bad of ['--seeds=a', '--seeds=1,1', '--seeds=-1', `--seeds=${Array.from({ length: MAX_SEEDS + 1 }, (_, i) => i)}`,
      '--modes=wave', '--arenas=moon', '--players=4', '--seeds']) {
      expect(() => parseArguments([bad]), bad).toThrow();
    }
    expect(() => buildReport({ maxTicks: 0 })).toThrow();
    expect(() => buildReport({ seeds: [] })).toThrow();
  });
});
