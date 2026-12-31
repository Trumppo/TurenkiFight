/** What both result screens and HUDs say about a series (WP3). */
import { winsNeeded, type SeriesSide, type SeriesState } from '../simulation/series';
import type { GameState } from '../simulation/types';

/** How a player is named where the text is shown. */
export type PlayerLabel = (playerId: string) => string;

export const seriesTitle = (length: number): string => `BEST OF ${length}`;
const sideName = (side: SeriesSide, label: PlayerLabel): string =>
  side === 'players' || side === 'enemies' ? side.toUpperCase() : label(side);
const score = (series: SeriesState, label: PlayerLabel): string =>
  series.standings.map(entry => `${sideName(entry.id, label)} ${entry.wins}`).join(' · ') || 'NO WINS YET';

/** The sides of a match: the teams of a wave match, otherwise its fighters. */
export const playingSides = (state: Pick<GameState, 'mode' | 'fighters'>): SeriesSide[] => state.mode === 'wave'
  ? [...new Set(state.fighters.flatMap(fighter => fighter.team ?? []))]
  : state.fighters.map(fighter => fighter.id);

/**
 * The sides of this match that are one win short of the series (match point).
 * Read from the wins alone: draws raise the matches played but nobody's score.
 * None in a single match or a decided series, and no side that is not playing.
 */
export function matchPointSides(series: SeriesState, playing: readonly SeriesSide[]): SeriesSide[] {
  if (series.length === 1 || series.winner !== null) return [];
  const oneShort = winsNeeded(series.length) - 1;
  return series.standings.filter(entry => entry.wins === oneShort && playing.includes(entry.id)).map(entry => entry.id);
}

/** Empty when nobody is on match point. Many sides are counted, to keep the HUD short. */
export function matchPointText(sides: readonly SeriesSide[]): string {
  if (sides.length === 0) return '';
  const who = sides.length > 2 ? `${sides.length} SIDES` : sides.map(side => side.toUpperCase()).join(' & ');
  return `MATCH POINT: ${who}`;
}

/** The opening countdown's HUD line, with match point ahead of the mode name so it is not cut off. */
export function matchPointCountdown(
  countdown: { short: string; full: string },
  sides: readonly SeriesSide[],
): { short: string; full: string } {
  if (sides.length === 0) return countdown;
  return {
    short: `${countdown.short} · MATCH POINT`,
    full: `${countdown.short} · ${matchPointText(sides)}${countdown.full.slice(countdown.short.length)}`,
  };
}

/** Empty while the series is open. */
export function seriesChampionText(series: SeriesState, label: PlayerLabel): string {
  if (series.winner === null) return '';
  const team = series.winner === 'players' || series.winner === 'enemies';
  return `${sideName(series.winner, label)} ${team ? 'WIN' : 'WINS'} THE SERIES`;
}

/**
 * The one line of the match HUD. `finished` is true on the result screen.
 * `playing` are the sides that match point may be said of; none says nothing.
 */
export function seriesHudText(
  series: SeriesState, finished: boolean, label: PlayerLabel, playing: readonly SeriesSide[] = [],
): string {
  const where = series.winner !== null ? seriesChampionText(series, label)
    : finished ? `AFTER MATCH ${series.played}` : `MATCH ${series.played + 1}`;
  const point = matchPointText(matchPointSides(series, playing));
  return `${point ? `${point} · ` : ''}${seriesTitle(series.length)} · ${where} · ${score(series, label)}`;
}

/** The headline above a result: the wave enemies are not celebrated. */
export function seriesKicker(series: SeriesState): string {
  if (series.winner === null) return `MATCH ${series.played} · ${seriesTitle(series.length)}`;
  return series.winner === 'enemies' ? 'SERIES LOST' : 'SERIES CHAMPION';
}

export function seriesResultText(series: SeriesState, label: PlayerLabel): string {
  const head = series.winner === null
    ? `SERIES · FIRST TO ${winsNeeded(series.length)} WINS` : seriesChampionText(series, label);
  return `${head} · ${score(series, label)}`;
}
