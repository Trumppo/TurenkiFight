/**
 * Single-elimination tournament prototype (TOURNAMENT-RULES, docs/TOURNAMENT.md).
 * EHDOTUS / PROTOTYYPPI: the owner approved trying it, not its format or values.
 *
 * It only keeps the bracket. It plays no match and reads no `GameState`: the
 * caller runs each two-player bout and reports who won it. Pure data: no clock,
 * storage, UI or network, and nothing remembered outside the values themselves.
 * Every value is JSON data and every transition is a function of its arguments
 * alone. The draw is seeded by the caller; it is not cryptographic and nothing
 * here is secure against a hostile caller.
 */

/** A participant, not a fighter slot: the caller seats both of a bout itself. */
export type TournamentPlayerId = string;

export const TOURNAMENT_RULES = Object.freeze({
  minEntrants: 3,
  /**
   * The bracket is the smallest that holds the entrants. `byeOrder` names the
   * first-round bouts that get a bye, first one first, so byes fall on
   * different halves before they share one.
   */
  brackets: Object.freeze([
    Object.freeze({ size: 4, byeOrder: Object.freeze([0, 1]) }),
    Object.freeze({ size: 8, byeOrder: Object.freeze([0, 2, 1, 3]) }),
  ]),
  maxEntrants: 8,
});

export type TournamentBout = {
  /** Null is a place not yet decided, or the empty side of a bye. */
  readonly players: readonly [TournamentPlayerId | null, TournamentPlayerId | null];
  /** A first-round bout with one entrant, who advances without playing. */
  readonly bye: boolean;
  readonly winner: TournamentPlayerId | null;
};

/** Which bout, counted from 0: `round` 0 is the first, the last is the final. */
export type TournamentPosition = { readonly round: number; readonly match: number };

/** How a bout ended. A draw is played again. */
export type TournamentResult =
  | { readonly kind: 'win'; readonly winner: TournamentPlayerId }
  | { readonly kind: 'draw' };

/** A result that has been applied: its attempt is used up. */
export type TournamentRecordedResult = TournamentPosition & {
  readonly attempt: number;
  readonly result: TournamentResult;
};

/**
 * Which tournament a value belongs to. The caller chooses both, and must not
 * give the same pair to two tournaments whose reports could meet.
 */
export type TournamentIdentity = {
  readonly tournamentId: string;
  /** For instance raised each time the same tournament id is started over. */
  readonly generation: number;
};

export type TournamentState = TournamentIdentity & {
  /** Raised by every applied transition. */
  readonly version: number;
  /** The draw seed the bracket was made with. */
  readonly seed: number;
  readonly rounds: readonly (readonly TournamentBout[])[];
  /** The bout to play next, or null once there is a champion. */
  readonly current: TournamentPosition | null;
  /** Bouts started, abandoned and drawn ones included. */
  readonly attempts: number;
  /** The one attempt a result is accepted for, or null when none is running. */
  readonly activeAttempt: number | null;
  readonly results: readonly TournamentRecordedResult[];
  readonly champion: TournamentPlayerId | null;
};

/** What a result is reported against: the value the bout was read from. */
export type TournamentTicket = TournamentIdentity & TournamentPosition & {
  readonly version: number;
  readonly attempt: number;
};

/** The running bout. */
export type TournamentMatch = {
  readonly ticket: TournamentTicket;
  readonly players: readonly [TournamentPlayerId, TournamentPlayerId];
};

export type TournamentReport = {
  readonly ticket: TournamentTicket;
  readonly result: TournamentResult;
};

export type TournamentRejection =
  | 'wrong-tournament' | 'wrong-generation' | 'stale-version' | 'completed'
  | 'wrong-bout' | 'wrong-attempt' | 'invalid-result' | 'invalid-winner';

/** A refused transition returns the very value it was given. */
export type TournamentRefusal = {
  readonly applied: false;
  readonly tournament: TournamentState;
  readonly reason: TournamentRejection;
};
export type TournamentStep = { readonly applied: true; readonly tournament: TournamentState } | TournamentRefusal;

/** Mulberry32: 32-bit integer arithmetic only, so every engine draws the same. */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 0x100000000;
  };
}

/**
 * The order entrants take their places in. They are sorted by code unit first
 * (not by locale), so only who entered and the seed decide, not the order they
 * were listed in.
 */
function draw(entrants: readonly TournamentPlayerId[], seed: number): TournamentPlayerId[] {
  const order = [...entrants].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const next = random(seed);
  for (let index = order.length - 1; index > 0; index--) {
    const other = Math.floor(next() * (index + 1));
    [order[index], order[other]] = [order[other]!, order[index]!];
  }
  return order;
}

const copyResult = (result: TournamentResult): TournamentResult =>
  Object.freeze(result.kind === 'win' ? { kind: 'win', winner: result.winner } : { kind: 'draw' });

/** A frozen copy, so a value restored from JSON is as fixed as a new one afterwards. */
function seal(tournament: TournamentState): TournamentState {
  return Object.freeze({
    ...tournament,
    rounds: Object.freeze(tournament.rounds.map(round => Object.freeze(round.map(bout => Object.freeze({
      ...bout, players: Object.freeze([bout.players[0], bout.players[1]] as const),
    }))))),
    current: tournament.current === null ? null : Object.freeze({ ...tournament.current }),
    results: Object.freeze(tournament.results.map(entry => Object.freeze({ ...entry, result: copyResult(entry.result) }))),
  });
}

/** The first undecided bout, round by round. */
function nextBout(rounds: readonly (readonly TournamentBout[])[]): TournamentPosition | null {
  for (let round = 0; round < rounds.length; round++) {
    const match = rounds[round]!.findIndex(bout => bout.winner === null);
    if (match >= 0) return { round, match };
  }
  return null;
}

/** The bracket with a bout won and its winner moved on to the next round. */
function advance(
  rounds: readonly (readonly TournamentBout[])[], { round, match }: TournamentPosition, winner: TournamentPlayerId,
): TournamentBout[][] {
  const next = rounds.map(bouts => [...bouts]);
  next[round]![match] = { ...next[round]![match]!, winner };
  const following = next[round + 1];
  if (following) {
    const bout = following[match >> 1]!;
    const players: [TournamentPlayerId | null, TournamentPlayerId | null] = [bout.players[0], bout.players[1]];
    players[match % 2] = winner;
    following[match >> 1] = { ...bout, players };
  }
  return next;
}

/** The bracket before any match, byes already moved on. */
export function newTournament(
  { tournamentId, generation }: TournamentIdentity, entrants: readonly TournamentPlayerId[], seed: number,
): TournamentState {
  if (typeof tournamentId !== 'string' || !tournamentId) throw new Error('Invalid tournament id');
  if (!Number.isSafeInteger(generation) || generation < 0) throw new Error('Invalid tournament generation');
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error('Invalid tournament seed');
  const ids = Array.from(entrants);
  if (ids.length < TOURNAMENT_RULES.minEntrants || ids.length > TOURNAMENT_RULES.maxEntrants) {
    throw new Error('Invalid tournament entrant count');
  }
  if (ids.some(id => typeof id !== 'string' || !id)) throw new Error('Invalid tournament entrant id');
  if (new Set(ids).size !== ids.length) throw new Error('Tournament entrant ids must be unique');

  const { size, byeOrder } = TOURNAMENT_RULES.brackets.find(bracket => ids.length <= bracket.size)!;
  const byes = new Set(byeOrder.slice(0, size - ids.length));
  const order = draw(ids, seed);
  let taken = 0;
  let rounds: TournamentBout[][] = [Array.from({ length: size / 2 }, (_, match): TournamentBout => {
    const bye = byes.has(match);
    return { players: [order[taken++]!, bye ? null : order[taken++]!], bye, winner: null };
  })];
  for (let bouts = size / 4; bouts >= 1; bouts /= 2) {
    rounds.push(Array.from({ length: bouts }, (): TournamentBout => ({ players: [null, null], bye: false, winner: null })));
  }
  for (const match of byes) rounds = advance(rounds, { round: 0, match }, rounds[0]![match]!.players[0]!);

  return seal({
    tournamentId, generation, version: 0, seed, rounds, current: nextBout(rounds),
    attempts: 0, activeAttempt: null, results: [], champion: null,
  });
}

const refuse = (tournament: TournamentState, reason: TournamentRejection): TournamentRefusal =>
  Object.freeze({ applied: false, tournament, reason });

/** Compare-and-swap: the caller's view must be of this tournament as it is now. */
function mismatch(
  tournament: TournamentState, seen: TournamentIdentity & { readonly version: number },
): TournamentRejection | null {
  if (seen.tournamentId !== tournament.tournamentId) return 'wrong-tournament';
  if (seen.generation !== tournament.generation) return 'wrong-generation';
  return seen.version === tournament.version ? null : 'stale-version';
}

/**
 * Starts the next attempt at the current bout. `seen` is the value the players
 * acted on, so a repeated or late request is refused. Starting again while an
 * attempt is running abandons it: its result is no longer accepted.
 */
export function startTournamentMatch(
  tournament: TournamentState, seen: TournamentIdentity & { readonly version: number },
): TournamentStep {
  const reason = mismatch(tournament, seen) ?? (tournament.current === null ? 'completed' : null);
  if (reason) return refuse(tournament, reason);
  const attempt = tournament.attempts + 1;
  return Object.freeze({
    applied: true,
    tournament: seal({ ...tournament, version: tournament.version + 1, attempts: attempt, activeAttempt: attempt }),
  });
}

/** The running attempt's bout, or null when none is running. */
export function tournamentMatch(tournament: TournamentState): TournamentMatch | null {
  const { tournamentId, generation, version, current, activeAttempt: attempt } = tournament;
  if (current === null || attempt === null) return null;
  const [first, second] = tournament.rounds[current.round]![current.match]!.players;
  return Object.freeze({
    ticket: Object.freeze({
      tournamentId, generation, version, round: current.round, match: current.match, attempt,
    }),
    players: Object.freeze([first!, second!] as const),
  });
}

/**
 * The result reducer. A win moves the winner on, and winning the final makes a
 * champion; a draw leaves the same bout to be played again, without limit. A
 * refused report changes nothing.
 *
 * Being a pure function, it gives the same successor every time it gets the
 * same value and report. A caller therefore always passes the value it holds
 * now, never one captured earlier: against the successor, the same report is
 * stale.
 *
 * The checks catch a caller's mistakes, not a hostile caller: nothing proves
 * that the reported bout was played.
 */
export function recordTournamentMatch(tournament: TournamentState, report: TournamentReport): TournamentStep {
  const { ticket, result } = report;
  const stale = mismatch(tournament, ticket);
  if (stale) return refuse(tournament, stale);
  const { current } = tournament;
  if (current === null) return refuse(tournament, 'completed');
  if (ticket.round !== current.round || ticket.match !== current.match) return refuse(tournament, 'wrong-bout');
  if (ticket.attempt !== tournament.activeAttempt) return refuse(tournament, 'wrong-attempt');
  if (result?.kind !== 'win' && result?.kind !== 'draw') return refuse(tournament, 'invalid-result');
  let winner: TournamentPlayerId | null = null;
  if (result.kind === 'win') {
    const { players } = tournament.rounds[current.round]![current.match]!;
    // A string first: `includes` would also find the null of an empty place.
    if (typeof result.winner !== 'string' || !players.includes(result.winner)) {
      return refuse(tournament, 'invalid-winner');
    }
    winner = result.winner;
  }

  const rounds = winner === null ? tournament.rounds : advance(tournament.rounds, current, winner);
  const next = nextBout(rounds);
  return Object.freeze({
    applied: true,
    tournament: seal({
      ...tournament,
      version: tournament.version + 1,
      rounds,
      current: next,
      activeAttempt: null,
      results: [...tournament.results, { ...current, attempt: ticket.attempt, result }],
      champion: next === null ? winner : null,
    }),
  });
}
