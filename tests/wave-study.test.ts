/**
 * WAVE-LINEUP-STUDY: the wave measurement counts what the matches did, the same
 * way every time, and shows what it could not measure as missing.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  buildWaveStudy, MAX_MATCHES, MAX_SEEDS, parseArguments, playMatch, runCli, studyJson, studyMarkdown, studyState,
  summariseMatches, type MatchRecord, type StudySetup,
} from '../benchmarks/playtest/waveStudy';
import { MAX_PLAYERS } from '../src/game/protocol/players';
import { WAVE_RULES } from '../src/game/simulation/modes';
import { waveLineup } from '../src/game/simulation/waveEnemies';
import { playSolo } from './waveBalance';

const setup = (over: Partial<StudySetup> = {}): StudySetup => ({
  players: 1, enemies: 3, minutes: 1, seed: 1, difficulty: 'normal', arena: 'station', items: true, events: true, ...over,
});

describe('a measured match', () => {
  it.each([
    setup(),
    setup({ seed: 2, minutes: 2 }),
    setup({ players: 3, enemies: 5, difficulty: 'hard', arena: 'mesku', seed: 4 }),
    setup({ enemies: 1, items: false, events: false, seed: 3 }),
  ])('agrees with tests/waveBalance.ts: %o', match => {
    const record = playMatch(match);
    const reference = playSolo({
      seed: match.seed, enemies: match.enemies, allies: match.players - 1, difficulty: match.difficulty,
      minutes: match.minutes, items: match.items, hazards: match.events,
      ...(match.arena === 'station' ? {} : { arena: match.arena }),
    });
    expect(record).toMatchObject({
      finished: true, cleared: reference.cleared, wavesCleared: reference.waves, clockSeconds: Math.round(reference.seconds * 100) / 100,
    });
    expect(record.players.P1!.falls).toBe(reference.falls);
  });

  it('fields the rules lineup of each wave that arrived and credits no more KOs than enemies went down', () => {
    for (const match of [setup({ minutes: 2, enemies: 1 }), setup({ minutes: 2, enemies: 3, players: 2 }), setup({ seed: 2 })]) {
      const record = playMatch(match);
      expect(record.waves.length).toBeGreaterThan(0);
      for (const wave of record.waves) {
        const expected: Record<string, number> = {};
        for (const kind of waveLineup(WAVE_RULES, wave.wave - 1, match.enemies, match.minutes === 1)) {
          expected[kind] = (expected[kind] ?? 0) + 1;
        }
        expect(wave.fielded).toEqual(expected);
      }
      expect(record.waves.filter(wave => wave.clearSeconds !== null)).toHaveLength(record.wavesCleared);
      const down = record.waves.flatMap(wave => Object.values(wave.down)).reduce((sum, count) => sum + count, 0);
      const kos = Object.values(record.players).reduce((sum, player) => sum + player.kos, 0);
      expect(kos).toBeLessThanOrEqual(down);
    }
  });

  it('has a seat for every player of every roster size and none for anyone else', () => {
    for (let players = 1; players < MAX_PLAYERS; players++) {
      const enemies = MAX_PLAYERS - players;
      const { state, ids } = studyState(setup({ players, enemies }));
      expect(ids).toHaveLength(MAX_PLAYERS);
      expect(state.fighters.filter(f => f.team === 'players').map(f => f.id)).toEqual(ids.slice(0, players));
      expect(Object.keys(playMatch(setup({ players, enemies }), 1).players)).toEqual(ids.slice(0, players));
    }
  });

  it('is unfinished, without a result or a time, when it is cut short', () => {
    const record = playMatch(setup(), 30);
    expect(record).toMatchObject({ finished: false, cleared: null, clockSeconds: null, endReason: null });
    expect(record.waves).toEqual([{ wave: 1, clearSeconds: null, fielded: { grunt: 1 }, down: {} }]);
  });
});

describe('the summary', () => {
  // Invented records: they check the arithmetic and say nothing about the game.
  const invented = (seed: number, clockSeconds: number, cleared: boolean, falls: number): MatchRecord => ({
    seed, finished: true, cleared, endReason: cleared ? 'waves-cleared' : 'time', wavesCleared: cleared ? 3 : 1, clockSeconds,
    players: { P1: { falls, kos: 2 } },
    waves: [{ wave: 1, clearSeconds: 10 + seed, fielded: { grunt: 1 }, down: { grunt: 1 } }],
  });
  const cut: MatchRecord = {
    seed: 9, finished: false, cleared: null, endReason: null, wavesCleared: 0, clockSeconds: null,
    players: { P1: { falls: 50, kos: 50 } }, waves: [{ wave: 1, clearSeconds: null, fielded: { grunt: 1 }, down: {} }],
  };

  it('counts finished matches only', () => {
    const summary = summariseMatches([invented(1, 40, true, 1), invented(2, 60, false, 4), invented(3, 30, true, 2), cut]);
    expect(summary).toMatchObject({
      matches: 4, finished: 3, cleared: 2, clearedPct: 66.7, meanWavesCleared: 2.33,
      clearSeconds: { median: 35, min: 30, max: 40 }, clockSeconds: { median: 40, min: 30, max: 60 },
      players: { P1: { entries: 3, meanFalls: 2.33, meanKos: 2 } },
    });
    expect(summary.waves[0]).toEqual({
      wave: 1, reached: 3, cleared: 3, clearSeconds: { median: 12, min: 11, max: 13 }, fielded: { grunt: 3 }, down: { grunt: 3 },
    });
    expect(summary.waves[1]).toEqual({ wave: 2, reached: 0, cleared: 0, clearSeconds: null, fielded: null, down: null });
  });

  it('is empty, not zero, when no match finished', () => {
    const summary = summariseMatches([cut]);
    expect(summary).toMatchObject({
      finished: 0, cleared: null, clearedPct: null, meanWavesCleared: null, clearSeconds: null, clockSeconds: null, players: {},
    });
    expect(summary.waves.every(wave => wave.fielded === null && wave.clearSeconds === null)).toBe(true);
  });
});

describe('the study', () => {
  const options = { seeds: [2, 1], players: [2, 1], enemies: [1], minutes: [1] };

  it('gives the same bytes for the same settings in any order, without clocks or randomness', () => {
    const random = vi.spyOn(Math, 'random');
    const now = vi.spyOn(Date, 'now');
    const first = buildWaveStudy(options);
    const second = buildWaveStudy({ ...options, seeds: [1, 2], players: [1, 2] });
    expect(studyJson(second)).toBe(studyJson(first));
    expect(studyMarkdown(second)).toBe(studyMarkdown(first));
    expect(random).not.toHaveBeenCalled();
    expect(now).not.toHaveBeenCalled();
    vi.restoreAllMocks();
    expect(first.coverage).toEqual({ matches: 4, finished: 4 });
    expect(first.groups.map(group => [group.players, group.enemies, group.minutes])).toEqual([[1, 1, 1], [2, 1, 1]]);
    expect(first.groups[0]!.matches[0]).toEqual(playMatch(setup({ enemies: 1 })));
  });

  it('marks unmeasured values as missing in the Markdown', () => {
    const study = buildWaveStudy({ seeds: [1], players: [1], enemies: [1], minutes: [1], maxTicks: 30 });
    const markdown = studyMarkdown(study);
    expect(markdown).toContain('| 1 | 1 | 1 | 1 | 0 | puuttuu | puuttuu | puuttuu | puuttuu | puuttuu |');
    expect(markdown).toContain('| 1 | 1 | 1 | puuttuu | 0 | puuttuu | puuttuu |');
  });

  it('says a wave has at most two enemies only while that is true', () => {
    for (const plan of [WAVE_RULES.plan, WAVE_RULES.shortMatch.plan]) {
      expect(Math.max(...plan.map(wave => wave.length))).toBeLessThanOrEqual(2);
    }
  });

  it.each([
    [{ seeds: [] }], [{ seeds: [1, 1] }], [{ seeds: [-1] }], [{ seeds: [1.5] }],
    [{ seeds: Array.from({ length: MAX_SEEDS + 1 }, (_, index) => index) }],
    [{ players: [0] }], [{ players: [MAX_PLAYERS] }], [{ enemies: [0] }], [{ players: [5], enemies: [4] }],
    [{ minutes: [4] }], [{ difficulty: 'brutal' as never }], [{ arena: 'moon' as never }], [{ maxTicks: 0 }],
  ])('refuses %o', bad => {
    expect(() => buildWaveStudy(bad)).toThrow();
  });

  it('refuses a run over the match limit before playing it', () => {
    const wide = { seeds: Array.from({ length: MAX_SEEDS }, (_, i) => i), players: [1, 2, 3, 4], enemies: [1, 2, 3], minutes: [1] };
    expect(() => buildWaveStudy(wide)).toThrow(`one run is at most ${MAX_MATCHES}`);
  });
});

describe('the command line', () => {
  const small = ['--seeds=1', '--players=1', '--enemies=1', '--minutes=1'];
  const run = (argv: string[]) => {
    const output = { print: vi.fn<(text: string) => void>(), write: vi.fn<(out: string, files: Readonly<Record<string, string>>) => void>() };
    runCli(argv, output);
    return output;
  };

  it('only prints unless a directory is named', () => {
    const output = run(small);
    expect(output.write).not.toHaveBeenCalled();
    expect(output.print.mock.calls[0]![0]).toMatch(/^# TurenkiFight-aaltomittaus/);
    expect(JSON.parse(run([...small, '--format=json']).print.mock.calls[0]![0]).schemaVersion).toBe(1);
  });

  it('hands both forms to the writer for --out', () => {
    const output = run([...small, '--out=artifacts/playtest/wave']);
    expect(output.write).toHaveBeenCalledOnce();
    const [out, files] = output.write.mock.calls[0]!;
    expect(out).toBe('artifacts/playtest/wave');
    expect(Object.keys(files)).toEqual(['wave-study.json', 'wave-study.md']);
  });

  it.each([
    '--out=../elsewhere', '--out=artifacts/elsewhere', '--out=C:/temp', '--seeds=a', '--seeds=1,', '--items=yes', '--format=csv',
    '--lineup=boss', '--players=8', 'seeds=1',
  ])('refuses %s', argument => {
    expect(() => parseArguments([argument])).toThrow();
  });

  it('refuses an option given twice', () => {
    expect(() => parseArguments(['--seeds=1', '--seeds=2'])).toThrow(/twice/);
  });
});
