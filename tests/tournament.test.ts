import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { matchWinnerSide } from '../src/game/simulation/series';
import { rankedWinner, rankMatch } from '../src/game/simulation/ranking';
import { COUNTDOWN_TICKS, createState, step } from '../src/game/simulation/step';
import {
  newTournament, recordTournamentMatch, startTournamentMatch, tournamentMatch,
  type TournamentMatch, type TournamentRejection, type TournamentReport, type TournamentResult, type TournamentState,
} from '../src/game/simulation/tournament';

const IDENTITY = { tournamentId: 'test', generation: 0 };
const FOUR = ['ada', 'bo', 'cy', 'dee'];
const EIGHT = [...FOUR, 'eli', 'fay', 'gus', 'hal'];
const fresh = (entrants: readonly string[] = FOUR, seed = 1): TournamentState => newTournament(IDENTITY, entrants, seed);
const roundTrip = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const firstRound = (tournament: TournamentState) => tournament.rounds[0]!.map(bout => [...bout.players]);

/** The tournament with a bout running, and that bout. */
function begin(tournament: TournamentState): { tournament: TournamentState; match: TournamentMatch } {
  const started = startTournamentMatch(tournament, tournament);
  expect(started.applied).toBe(true);
  return { tournament: started.tournament, match: tournamentMatch(started.tournament)! };
}

/** Starts and reports one bout; the result must be applied. */
function play(before: TournamentState, result?: TournamentResult): TournamentState {
  const { tournament, match } = begin(before);
  const recorded = recordTournamentMatch(tournament, {
    ticket: match.ticket, result: result ?? { kind: 'win', winner: match.players[0] },
  });
  if (!recorded.applied) throw new Error(`refused: ${recorded.reason}`);
  return recorded.tournament;
}

/** The report is refused for this reason and the very same value comes back. */
function expectRefused(tournament: TournamentState, sent: TournamentReport, reason: TournamentRejection): void {
  const before = JSON.stringify([tournament, sent]);
  const refused = recordTournamentMatch(tournament, sent);
  expect(refused).toEqual({ applied: false, tournament, reason });
  expect(refused.tournament).toBe(tournament);
  expect(JSON.stringify([tournament, sent])).toBe(before);
}

describe('tournament draw', () => {
  it('is pinned for a seed, so another process or version draws the same', () => {
    expect(firstRound(fresh(FOUR, 1))).toEqual([['dee', 'bo'], ['ada', 'cy']]);
    expect(firstRound(fresh(EIGHT, 2026))).toEqual([['gus', 'bo'], ['eli', 'ada'], ['fay', 'hal'], ['cy', 'dee']]);
    expect(firstRound(fresh(EIGHT, 0xffffffff))).toEqual([['ada', 'cy'], ['gus', 'dee'], ['fay', 'eli'], ['bo', 'hal']]);
  });

  it('depends on who entered and the seed, not on the order or locale they are listed in', () => {
    const entrants = ['Öljy', 'zeta', 'Ada', 'ada', 'P10', 'P2'];
    const drawn = fresh(entrants, 7);
    expect(fresh([...entrants].reverse(), 7)).toEqual(drawn);
    expect(fresh(entrants, 7)).toEqual(drawn);
    const draws = new Set(Array.from({ length: 50 }, (_, seed) => JSON.stringify(firstRound(fresh(EIGHT, seed)))));
    expect(draws.size).toBeGreaterThan(40);
  });

  it('uses no clock or randomness and leaves the entrant list alone', () => {
    const spy = vi.spyOn(Math, 'random').mockImplementation(() => { throw new Error('random'); });
    const now = vi.spyOn(Date, 'now').mockImplementation(() => { throw new Error('clock'); });
    const entrants = Object.freeze([...EIGHT].reverse());
    let tournament = fresh(entrants, 3);
    while (tournament.current) tournament = play(tournament);
    expect(entrants).toEqual([...EIGHT].reverse());
    spy.mockRestore();
    now.mockRestore();
  });

  it('refuses unplayable entries', () => {
    expect(() => fresh(['a', 'b'])).toThrow('count');
    expect(() => fresh([...EIGHT, 'ida'])).toThrow('count');
    expect(() => fresh(['a', 'b', 'c', 'a'])).toThrow('unique');
    for (const bad of ['', 7, null, undefined]) {
      expect(() => fresh(['a', 'b', 'c', bad as string]), String(bad)).toThrow('entrant id');
    }
    for (const seed of [-1, 0.5, NaN, 2 ** 32, '1']) {
      expect(() => fresh(FOUR, seed as number), String(seed)).toThrow('seed');
    }
    for (const bad of [{ tournamentId: '' }, { tournamentId: 7 }, { generation: -1 }, { generation: 0.5 }]) {
      expect(() => newTournament({ ...IDENTITY, ...bad } as typeof IDENTITY, FOUR, 1), JSON.stringify(bad)).toThrow();
    }
  });
});

describe('tournament bracket', () => {
  it.each([
    [3, 4, [true, false]],
    [4, 4, [false, false]],
    [5, 8, [true, true, true, false]],
    [6, 8, [true, false, true, false]],
    [7, 8, [true, false, false, false]],
    [8, 8, [false, false, false, false]],
  ])('seats %i entrants in a bracket of %i', (count, size, byes) => {
    for (let seed = 0; seed < 20; seed++) {
      const entrants = EIGHT.slice(0, count);
      const tournament = fresh(entrants, seed);
      expect(tournament.rounds.map(round => round.length)).toEqual(size === 4 ? [2, 1] : [4, 2, 1]);
      expect(tournament.rounds[0]!.map(bout => bout.bye)).toEqual(byes);
      expect(tournament.rounds[0]!.flatMap(bout => bout.players).filter(Boolean).sort()).toEqual([...entrants].sort());
      // A bye is already won and its entrant waits in the next round.
      tournament.rounds[0]!.forEach((bout, match) => {
        expect(bout.winner).toBe(bout.bye ? bout.players[0] : null);
        expect(bout.players[1] === null).toBe(bout.bye);
        expect(tournament.rounds[1]![match >> 1]!.players[match % 2]).toBe(bout.winner);
      });
      expect(tournament.current).toEqual({ round: 0, match: byes.indexOf(false) });
      expect(tournament.champion).toBeNull();
    }
  });

  it.each([3, 4, 5, 6, 7, 8])('plays %i entrants to one champion, one bout at a time', count => {
    let tournament = fresh(EIGHT.slice(0, count), 11);
    const played: string[] = [];
    while (tournament.current) {
      const { match } = begin(tournament);
      expect(match.players[0]).not.toBe(match.players[1]);
      played.push(`${match.ticket.round}.${match.ticket.match}`);
      // The second-listed one wins, so both sides of a bout get to move on.
      tournament = play(tournament, { kind: 'win', winner: match.players[1] });
    }
    // Every entrant but the champion loses exactly once.
    expect(played).toHaveLength(count - 1);
    expect(new Set(played).size).toBe(count - 1);
    expect(played).toEqual([...played].sort());
    const final = tournament.rounds.at(-1)![0]!;
    expect(tournament.champion).toBe(final.winner);
    expect(final.players).toContain(tournament.champion);
    const losers = tournament.results.map(entry => {
      const bout = tournament.rounds[entry.round]![entry.match]!;
      return bout.players.find(player => player !== bout.winner);
    });
    expect(new Set([...losers, tournament.champion]).size).toBe(count);
    expect(startTournamentMatch(tournament, tournament)).toEqual({ applied: false, tournament, reason: 'completed' });
    expect(tournamentMatch(tournament)).toBeNull();
  });
});

describe('tournament results', () => {
  it('replays a drawn bout until it is won', () => {
    let tournament = fresh();
    const first = begin(tournament).match;
    for (let draws = 1; draws <= 3; draws++) {
      tournament = play(tournament, { kind: 'draw' });
      expect(tournament.current).toEqual({ round: 0, match: 0 });
      expect(tournament.rounds[0]![0]!.winner).toBeNull();
      expect(tournament.results).toHaveLength(draws);
    }
    const replay = begin(tournament).match;
    expect(replay.players).toEqual(first.players);
    expect(replay.ticket.attempt).toBe(4);
    tournament = play(tournament);
    expect(tournament.current).toEqual({ round: 0, match: 1 });
    expect(tournament.results.map(entry => entry.result.kind)).toEqual(['draw', 'draw', 'draw', 'win']);
  });

  it('accepts one report per attempt: duplicate, late and abandoned ones are stale', () => {
    const { tournament, match } = begin(fresh());
    const sent: TournamentReport = { ticket: match.ticket, result: { kind: 'win', winner: match.players[0] } };
    const recorded = recordTournamentMatch(tournament, sent);
    expect(recorded.applied).toBe(true);
    expectRefused(recorded.tournament, sent, 'stale-version');
    // Also after the next bout has started.
    expectRefused(begin(recorded.tournament).tournament, sent, 'stale-version');
    // The same value and report give the same successor.
    expect(recordTournamentMatch(tournament, sent)).toEqual(recorded);

    const retried = begin(tournament).tournament;
    expectRefused(retried, sent, 'stale-version');
    expect(tournamentMatch(retried)!.ticket.attempt).toBe(2);
    // The second request made from the same view starts nothing more.
    expect(startTournamentMatch(retried, tournament)).toEqual({ applied: false, tournament: retried, reason: 'stale-version' });
  });

  it('checks every field of the ticket against the value', () => {
    const { tournament, match } = begin(fresh());
    const result: TournamentResult = { kind: 'win', winner: match.players[0] };
    const cases: [Partial<TournamentMatch['ticket']>, TournamentRejection][] = [
      [{ tournamentId: 'other' }, 'wrong-tournament'], [{ generation: 1 }, 'wrong-generation'],
      [{ version: 0 }, 'stale-version'], [{ round: 1 }, 'wrong-bout'], [{ match: 1 }, 'wrong-bout'],
      [{ attempt: 2 }, 'wrong-attempt'],
    ];
    for (const [change, reason] of cases) {
      expectRefused(tournament, { ticket: { ...match.ticket, ...change }, result }, reason);
    }
    // No bout running: nothing is accepted.
    const idle = fresh();
    expectRefused(idle, { ticket: { ...match.ticket, version: 0 }, result }, 'wrong-attempt');
  });

  it('refuses a result that names nobody in the bout', () => {
    const { tournament, match } = begin(fresh(EIGHT.slice(0, 5)));
    const outsider = EIGHT.slice(0, 5).find(id => !match.players.includes(id))!;
    for (const winner of [outsider, 'nobody', '', null, undefined]) {
      expectRefused(tournament, {
        ticket: match.ticket, result: { kind: 'win', winner: winner as string },
      }, 'invalid-winner');
    }
    for (const result of [{ kind: 'loss' }, {}, null, undefined]) {
      expectRefused(tournament, { ticket: match.ticket, result: result as TournamentResult }, 'invalid-result');
    }
  });

  it('refuses reports and starts once there is a champion', () => {
    let tournament = fresh();
    while (tournament.current) tournament = play(tournament);
    const ticket = { ...IDENTITY, version: tournament.version, round: 1, match: 0, attempt: tournament.attempts };
    expectRefused(tournament, { ticket, result: { kind: 'draw' } }, 'completed');
  });
});

describe('tournament values', () => {
  it('plays the same through JSON at every step and never changes an argument', () => {
    let direct = fresh(EIGHT.slice(0, 6), 5);
    let stored = roundTrip(direct);
    let bout = 0;
    while (direct.current) {
      const result: TournamentResult | undefined = bout++ === 1 ? { kind: 'draw' } : undefined;
      const before = JSON.stringify(stored);
      const next = play(stored, result);
      expect(JSON.stringify(stored)).toBe(before);
      direct = play(direct, result);
      stored = roundTrip(next);
      expect(stored).toStrictEqual(roundTrip(direct));
      expect(next).toStrictEqual(direct);
    }
    expect(stored.champion).not.toBeNull();
  });

  it('is frozen, also when it was restored from JSON and moved on', () => {
    const tournament = play(roundTrip(fresh()));
    const { match } = begin(tournament);
    for (const value of [
      tournament, tournament.rounds, tournament.rounds[0], tournament.rounds[0]![0], tournament.rounds[0]![0]!.players,
      tournament.current, tournament.results, tournament.results[0], tournament.results[0]!.result,
      match, match.ticket, match.players,
    ]) expect(Object.isFrozen(value)).toBe(true);
  });

  it('keeps only its own copy of a reported result', () => {
    const { tournament, match } = begin(fresh());
    const result = { kind: 'win' as const, winner: match.players[0], note: 'extra' };
    const recorded = recordTournamentMatch(tournament, { ticket: match.ticket, result });
    result.winner = match.players[1];
    expect(recorded.tournament.results[0]!.result).toStrictEqual({ kind: 'win', winner: match.players[0] });
  });

  it('stands apart from the simulation and the existing modes', () => {
    const source = readFileSync(new URL('../src/game/simulation/tournament.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/^\s*import\b|Math\.random|\bDate\b|performance\.|WeakMap|WeakRef|Symbol\(|crypto\./m);
  });
});

// The module takes an explicit result. This is the derivation docs/TOURNAMENT.md gives a caller, run on real matches.
describe('deriving a result from a two-fighter match', () => {
  const SEATS = ['P1', 'P2'];

  function outcome(mode: 'score-brawl' | 'last-man-standing', match: TournamentMatch, wanted: 0 | 1 | null): TournamentResult {
    const state = createState({ ids: SEATS, mode, phase: 'fighting' });
    state.tick = COUNTDOWN_TICKS + state.remainingTicks - 1;
    state.remainingTicks = 1;
    if (wanted !== null) {
      if (mode === 'score-brawl') state.fighters[wanted]!.score = 100;
      else Object.assign(state.fighters[1 - wanted]!, { eliminated: true, health: 0 });
    }
    const finished = step(state, []);
    expect(finished.phase).toBe('results');
    const side = matchWinnerSide(mode, 'time', rankedWinner(rankMatch(finished, finished.events), finished.events));
    return side === null ? { kind: 'draw' } : { kind: 'win', winner: match.players[SEATS.indexOf(side)]! };
  }

  it.each(['score-brawl', 'last-man-standing'] as const)('gives the winner or a draw in %s', mode => {
    let tournament = fresh();
    for (const wanted of [1, null, 0, 1] as const) {
      const { match } = begin(tournament);
      const result = outcome(mode, match, wanted);
      expect(result).toEqual(wanted === null ? { kind: 'draw' } : { kind: 'win', winner: match.players[wanted] });
      tournament = play(tournament, result);
    }
    expect(tournament.champion).not.toBeNull();
  });
});
