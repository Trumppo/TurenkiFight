import { existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { outputSegments, writeReportFiles } from '../benchmarks/playtest/reportOutput';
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
    expect(report.coverage).toEqual({ matches: 2, finished: 2, modesNotRun: ['score-brawl', 'deathmatch'], arenasNotRun: ['mesku', 'tyovaentalo', 'koulu', 'sokeritehdas'] });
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

  it('adds up each seat at its own start place without losing a fighter', () => {
    const seats = Object.values(report.bySeat);
    expect(Object.keys(report.bySeat)).toEqual(LOOK_IDS);
    expect(new Set(seats.map(seat => `${seat.spawn.x},${seat.spawn.y}`)).size).toBe(LOOK_IDS.length);
    const { state } = reportState(reportSetups(SMALL)[0]!);
    for (const fighter of state.fighters) expect(report.bySeat[fighter.id as 'P1'].spawn.y).toBe(fighter.y);
    const keys = ['hits', 'blocks', 'guards', 'knockdowns', 'kos', 'unattributedDeaths', 'specialUses', 'specialHits'] as const;
    for (const key of keys) expect(seats.reduce((sum, seat) => sum + seat[key]!, 0), key).toBe(report.totals[key]);
    for (const seat of seats) {
      expect(seat.entries).toBe(2);
      expect(Object.values(seat.costumes).reduce((sum, times) => sum + times!, 0)).toBe(2);
      // One seed: a seat keeps one personality, so place and personality cannot be told apart.
      expect(Object.values(seat.personalities)).toEqual([2]);
    }
    expect(reportMarkdown(report)).toContain('## Istuimittain (aloituspaikka)');
    expect(reportMarkdown(report)).toContain('eivät kerro, että paikka olisi aiheuttanut ne');
  });

  it('gives a seat the figures of the fighter that sat in it', () => {
    const options: ReportOptions = { seeds: [3], modes: ['last-man-standing'], arenas: ['station'] };
    const setup = reportSetups(options)[0]!;
    const { state, ids } = reportState(setup);
    const { rows } = measureMatch(state, ids, setup.seed);
    const one = buildReport(options);
    ids.forEach((id, index) => {
      expect(one.bySeat[id as 'P1']).toMatchObject({ hits: rows[id]!.hits, taken: rows[id]!.taken, costumes: { [setup.looks[index]!]: 1 } });
    });
  });

  it('sets the game up with the costumes turning through the places', () => {
    const setups = reportSetups();
    expect(setups).toHaveLength(REPORT_MODES.length * REPORT_ARENAS.length);
    expect(new Set(setups.map(setup => setup.looks[0])).size).toBe(LOOK_IDS.length);
    const { state } = reportState(setups[0]!);
    expect(state.fighters.every(f => f.special)).toBe(true);
  });

  it('refuses settings that are unknown or too heavy', () => {
    expect(parseArguments(['--seeds=2,1', '--modes=deathmatch', '--arenas=koulu,station', '--out=artifacts\\playtest\\x\\']))
      .toEqual({ seeds: [1, 2], modes: ['deathmatch'], arenas: ['station', 'koulu'], out: 'artifacts/playtest/x' });
    expect(parseArguments([]).out).toBe('artifacts/playtest');
    for (const bad of ['--seeds=a', '--seeds=1,1', '--seeds=-1', `--seeds=${Array.from({ length: MAX_SEEDS + 1 }, (_, i) => i)}`,
      '--modes=wave', '--arenas=moon', '--players=4', '--seeds']) {
      expect(() => parseArguments([bad]), bad).toThrow();
    }
    expect(() => buildReport({ maxTicks: 0 })).toThrow();
    expect(() => buildReport({ seeds: [] })).toThrow();
  });
});

describe('bot report output', () => {
  const made: string[] = [];
  /** A stand-in project beside a directory that nothing may be written to. */
  const sandbox = () => {
    const base = mkdtempSync(join(tmpdir(), 'turenki-report-'));
    made.push(base);
    const project = join(base, 'project');
    const outside = join(base, 'outside');
    mkdirSync(project);
    mkdirSync(outside);
    return { base, project, outside };
  };
  // Removing a tree removes a link, not what it points to.
  afterAll(() => { for (const base of made) rmSync(base, { recursive: true, force: true }); });
  const FILES = { 'bot-report.json': '{}\n', 'bot-report.md': '# r\n' };
  const canLinkFiles = (() => {
    const { base, outside } = sandbox();
    try { symlinkSync(join(outside, 'x'), join(base, 'link'), 'file'); return true; } catch { return false; }
  })();

  it('refuses every path that is not artifacts/playtest or under it', () => {
    for (const out of ['../../bot-report-escape', '..', '.', 'artifacts', 'artifacts/other', 'artifacts/playtest-x', 'x',
      'artifacts/playtest/..', 'artifacts/playtest/../../x', 'artifacts\\playtest\\..\\..\\x', 'artifacts/playtest/./a',
      'artifacts//playtest', 'artifacts/playtest/.. ', 'artifacts/playtest/a.', 'artifacts/playtest/a:stream',
      'artifacts/playtest/NUL', 'artifacts/playtest/com1.txt', '/artifacts/playtest', '/tmp/x', 'C:\\temp\\x', 'C:x',
      'C:artifacts/playtest', '\\\\server\\share\\artifacts\\playtest', join(process.cwd(), 'artifacts', 'playtest')]) {
      expect(() => outputSegments(out), out).toThrow(/--out must be/);
      expect(() => parseArguments([`--out=${out}`]), out).toThrow();
    }
    for (const out of ['artifacts/playtest', 'artifacts/playtest/run-1/a.b', 'artifacts\\playtest\\run_2\\']) {
      expect(() => outputSegments(out), out).not.toThrow();
    }
  });

  it('writes under the project and replaces an earlier report', () => {
    const { base, project } = sandbox();
    writeReportFiles(project, 'artifacts/playtest/run', FILES);
    writeReportFiles(project, 'artifacts/playtest/run', { ...FILES, 'bot-report.md': '# again\n' });
    const directory = join(project, 'artifacts', 'playtest', 'run');
    expect(readdirSync(directory).sort()).toEqual(['bot-report.json', 'bot-report.md']);
    expect(readFileSync(join(directory, 'bot-report.md'), 'utf8')).toBe('# again\n');
    expect(() => writeReportFiles(project, '../outside', FILES)).toThrow(/--out must be/);
    expect(readdirSync(base).sort()).toEqual(['outside', 'project']);
  });

  it.each(['artifacts', 'artifacts/playtest', 'artifacts/playtest/run'])(
    'does not follow a link or junction at %s out of the project', linked => {
      const { project, outside } = sandbox();
      const parts = linked.split('/');
      mkdirSync(join(project, ...parts.slice(0, -1)), { recursive: true });
      // A junction on Windows needs no special rights; elsewhere this is a symbolic link.
      symlinkSync(outside, join(project, ...parts), 'junction');
      expect(() => writeReportFiles(project, 'artifacts/playtest/run', FILES)).toThrow(/link or a file/);
      expect(readdirSync(outside)).toEqual([]);
    });

  it('does not overwrite a hard link or a directory, and then writes neither file', () => {
    const { project, outside } = sandbox();
    const directory = join(project, 'artifacts', 'playtest');
    mkdirSync(directory, { recursive: true });
    const victim = join(outside, 'victim');
    writeFileSync(victim, 'keep');
    linkSync(victim, join(directory, 'bot-report.md'));
    expect(() => writeReportFiles(project, 'artifacts/playtest', FILES)).toThrow(/Will not overwrite bot-report.md/);
    expect(readFileSync(victim, 'utf8')).toBe('keep');
    expect(readdirSync(directory)).toEqual(['bot-report.md']);
    rmSync(join(directory, 'bot-report.md'));
    mkdirSync(join(directory, 'bot-report.json'));
    expect(() => writeReportFiles(project, 'artifacts/playtest', FILES)).toThrow(/Will not overwrite bot-report.json/);
    expect(readdirSync(directory)).toEqual(['bot-report.json']);
  });

  // Windows lets only some accounts create file links; CI on Linux always runs this.
  it.skipIf(!canLinkFiles)('does not write through a symbolic link to a file', () => {
    const { project, outside } = sandbox();
    const directory = join(project, 'artifacts', 'playtest');
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(outside, 'victim'), 'keep');
    for (const target of [join(outside, 'victim'), join(outside, 'missing')]) {
      symlinkSync(target, join(directory, 'bot-report.json'), 'file');
      expect(() => writeReportFiles(project, 'artifacts/playtest', FILES)).toThrow(/Will not overwrite/);
      rmSync(join(directory, 'bot-report.json'));
    }
    expect(readFileSync(join(outside, 'victim'), 'utf8')).toBe('keep');
    expect(existsSync(join(outside, 'missing'))).toBe(false);
  });
});
