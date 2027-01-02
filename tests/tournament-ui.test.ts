import { describe, expect, it } from 'vitest';
import { botInputs } from '../src/game/input/botPolicy';
import { KEYBOARD_LAYOUTS } from '../src/game/input/keyboardMapping';
import {
  bracketView, controlLine, keysText, normalizeName, normalizedEntrants, PAD_HINT, resultNote, roundLabel,
  setupProblem, statusLine, TournamentManager, type EntrantSetup, type TournamentSetup,
} from '../src/game/presentation/tournamentPanel';
import { rankedWinner, rankMatch } from '../src/game/simulation/ranking';
import { matchWinnerSide } from '../src/game/simulation/series';
import { createState, step } from '../src/game/simulation/step';
import type { ArenaId, EndReason, GameEvent, GameState, ModeId } from '../src/game/simulation/types';
import { newTournament } from '../src/game/simulation/tournament';

/** TOURNAMENT-UI-LOCAL: the form, the bracket card and the bout results, on the rules' own reducer. */

const LOOKS = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8'] as const;
const entrant = (name: string, kind: 'human' | 'bot', index: number): EntrantSetup =>
  ({ name, kind, look: LOOKS[index]! });
const setupOf = (names: string[], kinds: Array<'human' | 'bot'>, mode: TournamentSetup['mode'] = 'score-brawl'): TournamentSetup => ({
  size: names.length as 4 | 8,
  mode,
  entrants: names.map((name, index) => entrant(name, kinds[index] ?? 'bot', index)),
});

describe('normalizeName', () => {
  it('trims, collapses spaces and keeps at most 12 characters', () => {
    expect(normalizeName('  Ada   Lovelace  ')).toBe('Ada Lovelace');
    expect(normalizeName('abcdefghijklmnop')).toBe('abcdefghijkl');
    expect(normalizeName('   ')).toBe('');
  });
});

describe('setupProblem', () => {
  it('accepts 4 and 8 distinct entrants with distinct costumes', () => {
    expect(setupProblem(setupOf(['Ada', 'Bo', 'Cy', 'Dee'], ['human']))).toBeNull();
    expect(setupProblem(setupOf(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'], []))).toBeNull();
  });

  it('refuses an empty name, and names that differ only by case or spacing', () => {
    expect(setupProblem(setupOf(['Ada', ' ', 'Cy', 'Dee'], []))).toMatch(/nimi/);
    expect(setupProblem(setupOf(['Ada', 'ada', 'Cy', 'Dee'], []))).toMatch(/nimeä/);
    expect(setupProblem(setupOf(['Ada', '  ada  ', 'Cy', 'Dee'], []))).toMatch(/nimeä/);
  });

  it('refuses two entrants with the same costume and a size other than 4 or 8', () => {
    const same = setupOf(['Ada', 'Bo', 'Cy', 'Dee'], []);
    expect(setupProblem({ ...same, entrants: same.entrants.map(e => ({ ...e, look: 'P1' as const })) })).toMatch(/hahmoa/);
    expect(setupProblem({ ...same, size: 5 as 4 })).toMatch(/4 tai 8/);
    expect(setupProblem({ ...same, entrants: same.entrants.slice(0, 3) })).toMatch(/Täytä/);
  });
});

describe('TournamentManager', () => {
  const manager = () => new TournamentManager(() => 'test-id', () => 7);

  it('plays a four-entrant bracket from the first bout to a champion, with a draw replayed', () => {
    const m = manager();
    m.begin(setupOf(['Ada', 'Bo', 'Cy', 'Dee'], ['human']));
    expect(m.roster.map(e => e.name)).toEqual(['Ada', 'Bo', 'Cy', 'Dee']);

    const first = m.start()!;
    expect(first.seats.map(seat => seat.id)).toEqual(['P1', 'P2']);
    expect(m.running).toBe(first);
    // A draw leaves the same bout to be played again.
    const drawn = m.record(null)!;
    expect(drawn).toMatchObject({ applied: true, draw: true, winner: null, champion: null });
    expect(resultNote(drawn)).toMatch(/uudelleen/);
    const replay = m.start()!;
    expect(replay.ticket.round).toBe(first.ticket.round);
    expect(replay.ticket.match).toBe(first.ticket.match);
    expect(replay.ticket.attempt).toBeGreaterThan(first.ticket.attempt);

    // P2 wins this one.
    expect(m.record('P2')).toMatchObject({ applied: true, winner: replay.seats[1].entrant.name, draw: false });
    // Two more bouts: the last is the final, and winning it makes the champion.
    for (let bout = 0; bout < 2; bout++) {
      const next = m.start()!;
      expect(next).not.toBeNull();
      m.record('P1');
    }
    const t = m.tournament!;
    expect(t.champion).not.toBeNull();
    expect(t.current).toBeNull();
    expect(m.start()).toBeNull();
    expect(m.record('P1')).toBeNull();
  });

  it('refuses a result that is not for the running bout, and abandoning keeps the bout', () => {
    const m = manager();
    m.begin(setupOf(['Ada', 'Bo', 'Cy', 'Dee'], []));
    m.start();
    m.abandon();
    expect(m.record('P1')).toBeNull();
    // The bout is still the one to play: it starts again, with a new attempt.
    const again = m.start()!;
    expect(again.ticket.round).toBe(0);
    expect(again.ticket.match).toBe(0);
    expect(m.record('P1')).toMatchObject({ applied: true });
  });

  it('keeps a fresh identity for each tournament begun', () => {
    let id = 0;
    const counting = new TournamentManager(() => `t${++id}`, () => 1);
    const first = counting.begin(setupOf(['Ada', 'Bo', 'Cy', 'Dee'], []));
    const second = counting.begin(setupOf(['Ada', 'Bo', 'Cy', 'Dee'], []));
    expect(first.tournamentId).not.toBe(second.tournamentId);
    expect(second.generation).toBe(first.generation + 1);
  });

  it('seats the entrants as listed and names the bot seats', () => {
    const m = manager();
    m.begin(setupOf(['Ada', 'Bo', 'Cy', 'Dee'], ['human', 'bot', 'human', 'bot']));
    const bout = m.start()!;
    const [first, second] = m.tournament!.rounds[0]![0]!.players;
    expect(bout.seats.map(seat => seat.entrant.name)).toEqual([first, second]);
    const kinds = new Map([['Ada', 'human'], ['Bo', 'bot'], ['Cy', 'human'], ['Dee', 'bot']]);
    expect(bout.seats.map(seat => kinds.get(seat.entrant.name))).toEqual([kinds.get(first!), kinds.get(second!)]);
    expect(m.botSeats(bout)).toEqual(bout.seats.filter(seat => seat.entrant.kind === 'bot').map(seat => seat.id));
  });
});

describe('bracket text', () => {
  it('names the rounds from the final back', () => {
    expect(roundLabel(1, 2)).toBe('Finaali');
    expect(roundLabel(0, 2)).toBe('Välierä');
    expect(roundLabel(0, 3)).toBe('Neljännesvälierä');
  });

  it('shows the bouts as played, current and locked, with draws counted', () => {
    const roster = ['Ada', 'Bo', 'Cy', 'Dee'].map((name, index) => entrant(name, index === 0 ? 'human' : 'bot', index));
    let t = newTournament({ tournamentId: 'x', generation: 0 }, roster.map(e => e.name), 3);
    t = { ...t, current: { round: 0, match: 0 } };
    const before = bracketView(t, roster);
    expect(before[0]![0]!.state).toBe('current');
    expect(before[0]![1]!.state).toBe('locked');
    expect(before[1]![0]!.state).toBe('locked');
    expect(before[0]![0]!.players[0]!.kind).toMatch(/human|bot/);

    const text = statusLine(t, roster);
    expect(text).toMatch(/^Seuraava ottelu: /);
    expect(text).toMatch(/\(ihminen\)|\(botti\)/);
  });

  it('shows the champion instead of a next bout', () => {
    const roster = ['Ada', 'Bo', 'Cy', 'Dee'].map((name, index) => entrant(name, 'bot', index));
    const t = { ...newTournament({ tournamentId: 'x', generation: 0 }, roster.map(e => e.name), 3), champion: 'Ada', current: null };
    expect(statusLine(t, roster)).toBe('MESTARI: Ada');
  });

  it('normalizes the entrants in the roster, in the order given', () => {
    const setup = setupOf(['  Ada  ', 'Bo', 'Cy', 'Dee'], []);
    expect(normalizedEntrants(setup).map(e => e.name)).toEqual(['Ada', 'Bo', 'Cy', 'Dee']);
  });
});

describe('seat controls on the bracket card', () => {
  it('names the keys of a layout as the player reads them', () => {
    expect(keysText(KEYBOARD_LAYOUTS.P1)).toBe('A D W S · SPACE F G H');
    expect(keysText(KEYBOARD_LAYOUTS.P2)).toBe('LEFT RIGHT UP DOWN · K L J U');
  });

  it('says whether a human seat is driven by a pad or by its keys, and a bot seat ignores both', () => {
    const base = { seat: 'P1' as const, name: 'Ada', keys: 'A D W S · SPACE F G H', pad: undefined };
    expect(controlLine({ ...base, kind: 'human' })).toBe('P1 Ada (ihminen): näppäimet A D W S · SPACE F G H');
    expect(controlLine({ ...base, kind: 'human', pad: 1 })).toBe('P1 Ada (ihminen): pad 2');
    expect(controlLine({ ...base, kind: 'bot' })).toBe('P1 Ada (botti)');
    expect(controlLine({ ...base, kind: 'bot', pad: 0 })).toBe('P1 Ada (botti) · pad 1 ei käytössä');
  });

  it('tells the player how each pad gets a seat', () => {
    expect(PAD_HINT).toMatch(/P1/);
    expect(PAD_HINT).toMatch(/P2/);
  });
});

describe('bot-only bouts finish and reach a champion', () => {
  const MODES: ModeId[] = ['score-brawl', 'last-man-standing'];
  const ARENAS: Array<ArenaId | undefined> = [undefined, 'mesku', 'kkauppa', 'tyovaentalo', 'koulu', 'sokeritehdas'];

  /** One bout as the scene plays it: bots in both seats, a result read as the scene reads it. */
  function playBotBout(mode: ModeId, arena: ArenaId | undefined, seed: number): { state: GameState; side: string | null } {
    const ids = ['P1', 'P2'];
    let state = createState({ ids, mode, ...(arena ? { arena } : {}) });
    const events: GameEvent[] = [];
    for (let tick = 0; state.phase !== 'results'; tick++) {
      if (tick > 20_000) throw new Error(`${mode} on ${arena ?? 'station'} did not finish`);
      state = step(state, botInputs(state, ids, seed));
      events.push(...state.events);
    }
    const ended = [...events].reverse().find(event => event.type === 'MatchEnded');
    const reason = (ended?.reason ?? 'time') as EndReason;
    const side = matchWinnerSide(mode, reason, rankedWinner(rankMatch(state, events), events));
    return { state, side };
  }

  it('every mode on every arena ends with a result for a bot-only pair', () => {
    for (const mode of MODES) {
      for (const arena of ARENAS) {
        const { state } = playBotBout(mode, arena, 11);
        expect(state.phase, `${mode} on ${arena ?? 'station'}`).toBe('results');
      }
    }
  }, 120_000);

  it('a four-entrant all-bot tournament, played to the end, has a champion', () => {
    const m = new TournamentManager(() => 'bots', () => 99);
    const setup = setupOf(['Ada', 'Bo', 'Cy', 'Dee'], []);
    m.begin(setup);
    let bouts = 0;
    while (m.tournament!.champion === null) {
      const bout = m.start();
      expect(bout, 'a bout to play').not.toBeNull();
      const side = playBotBout('score-brawl', undefined, bout!.ticket.attempt * 7 + 1).side;
      const outcome = m.record(side);
      expect(outcome?.applied).toBe(true);
      bouts += 1;
      if (bouts > 12) throw new Error('the tournament did not end');
    }
    expect(bouts).toBeGreaterThanOrEqual(3);
    expect(setup.entrants.map(e => e.name)).toContain(m.tournament!.champion!);
  }, 120_000);
});
