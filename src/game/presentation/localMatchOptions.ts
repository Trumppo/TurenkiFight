/**
 * The match options of the local lobby. They are kept in the browser, so that
 * they survive a return to the lobby and the reload an arena change needs.
 */
import {
  DEFAULT_MATCH_MINUTES, isBotDifficulty, matchOptionsSetup, type BotDifficulty,
} from '../simulation/matchOptions';
import { isSeriesLength, type SeriesLength } from '../simulation/series';
import { seriesTitle } from './seriesText';
import { MATCH_DURATION_MINUTES, type MatchDurationMinutes } from '../simulation/modes';

export type LocalMatchOptions = {
  botDifficulty: BotDifficulty;
  items: boolean;
  hazards: boolean;
  durationMinutes: MatchDurationMinutes;
  /** Best of how many matches; not part of a match's own setup. */
  seriesLength: SeriesLength;
};

const STORAGE_KEY = 'turenkifight.match-options';

export function loadMatchOptions(): LocalMatchOptions {
  let stored: Record<string, unknown> = {};
  try { stored = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '{}') ?? {}; } catch { /* Storage is optional. */ }
  const minutes = stored.durationMinutes as MatchDurationMinutes;
  return {
    botDifficulty: isBotDifficulty(stored.botDifficulty) ? stored.botDifficulty : 'normal',
    items: stored.items !== false,
    hazards: stored.hazards !== false,
    durationMinutes: MATCH_DURATION_MINUTES.includes(minutes) ? minutes : DEFAULT_MATCH_MINUTES,
    seriesLength: isSeriesLength(stored.seriesLength) ? stored.seriesLength : 1,
  };
}

export function saveMatchOptions(options: LocalMatchOptions): void {
  try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(options)); } catch { /* Storage is optional. */ }
}

/** Only what differs from the defaults, for `createState`. */
export function localMatchSetup(options: LocalMatchOptions) {
  return {
    ...matchOptionsSetup(options),
    ...(options.durationMinutes === DEFAULT_MATCH_MINUTES ? {} : { durationMinutes: options.durationMinutes }),
  };
}

/** The part of the lobby summary about options that are not at their defaults. */
export function matchOptionsSummary(options: LocalMatchOptions): string {
  return [
    options.botDifficulty === 'normal' ? '' : ` · BOT LEVEL ${options.botDifficulty.toUpperCase()}`,
    options.items ? '' : ' · ITEMS OFF',
    options.hazards ? '' : ' · EVENTS OFF',
    options.durationMinutes === DEFAULT_MATCH_MINUTES ? '' : ` · ${options.durationMinutes} MIN`,
    options.seriesLength === 1 ? '' : ` · ${seriesTitle(options.seriesLength)}`,
  ].join('');
}
