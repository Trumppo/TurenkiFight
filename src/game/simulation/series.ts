/**
 * A series of matches with a running score (WP3). It lives around the
 * simulation, never in it: a match plays the same whether or not it belongs to
 * a series. Pure data, used by the local scene and the match server alike.
 */
import type { EndReason, ModeId, PlayerId, Team } from './types';

export const SERIES_LENGTHS = [1, 3, 5] as const;
/** Best of how many; 1 is the single match and the default. */
export type SeriesLength = (typeof SERIES_LENGTHS)[number];
/** The lengths that are written down; a single match is the absent default. */
export type ChosenSeriesLength = Exclude<SeriesLength, 1>;
export const isSeriesLength = (value: unknown): value is SeriesLength =>
  SERIES_LENGTHS.includes(value as SeriesLength);
export const isChosenSeriesLength = (value: unknown): value is ChosenSeriesLength =>
  isSeriesLength(value) && value !== 1;

/** A free-for-all is won by a player, a wave match by a team. */
export type SeriesSide = PlayerId | Team;

export type SeriesState = {
  readonly length: SeriesLength;
  /** Matches finished, draws included. */
  readonly played: number;
  /** Sides with at least one win, most wins first. */
  readonly standings: ReadonlyArray<{ readonly id: SeriesSide; readonly wins: number }>;
  /** The side that has won the series, or null while it is open. */
  readonly winner: SeriesSide | null;
};

/** Wins that take the series: a majority of its matches. */
export const winsNeeded = (length: SeriesLength): number => (length + 1) / 2;

export const newSeries = (length: SeriesLength): SeriesState => ({ length, played: 0, standings: [], winner: null });

/** Who a finished match counts for; null for a draw. */
export function matchWinnerSide(mode: ModeId, reason: EndReason, winner: PlayerId | null): SeriesSide | null {
  if (mode === 'wave') return reason === 'waves-cleared' ? 'players' : 'enemies';
  return winner;
}

/**
 * The series after one more match. A draw gives nobody a win, so a series can
 * take more matches than its length. A decided series is over: the match then
 * opens a new one.
 */
export function recordMatch(series: SeriesState, side: SeriesSide | null): SeriesState {
  const from = series.winner === null ? series : newSeries(series.length);
  const wins = new Map(from.standings.map(entry => [entry.id, entry.wins]));
  if (side !== null) wins.set(side, (wins.get(side) ?? 0) + 1);
  const standings = [...wins].map(([id, count]) => ({ id, wins: count }))
    .sort((a, b) => b.wins - a.wins || a.id.localeCompare(b.id));
  const winner = side !== null && wins.get(side)! >= winsNeeded(from.length) ? side : null;
  return { length: from.length, played: from.played + 1, standings, winner };
}
