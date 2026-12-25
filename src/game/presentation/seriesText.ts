/** What both result screens and HUDs say about a series (WP3). */
import { winsNeeded, type SeriesSide, type SeriesState } from '../simulation/series';

/** How a player is named where the text is shown. */
export type PlayerLabel = (playerId: string) => string;

export const seriesTitle = (length: number): string => `BEST OF ${length}`;
const sideName = (side: SeriesSide, label: PlayerLabel): string =>
  side === 'players' || side === 'enemies' ? side.toUpperCase() : label(side);
const score = (series: SeriesState, label: PlayerLabel): string =>
  series.standings.map(entry => `${sideName(entry.id, label)} ${entry.wins}`).join(' · ') || 'NO WINS YET';

/** Empty while the series is open. */
export function seriesChampionText(series: SeriesState, label: PlayerLabel): string {
  if (series.winner === null) return '';
  const team = series.winner === 'players' || series.winner === 'enemies';
  return `${sideName(series.winner, label)} ${team ? 'WIN' : 'WINS'} THE SERIES`;
}

/** The one line of the match HUD. `finished` is true on the result screen. */
export function seriesHudText(series: SeriesState, finished: boolean, label: PlayerLabel): string {
  const where = series.winner !== null ? seriesChampionText(series, label)
    : finished ? `AFTER MATCH ${series.played}` : `MATCH ${series.played + 1}`;
  return `${seriesTitle(series.length)} · ${where} · ${score(series, label)}`;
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
