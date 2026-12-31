/**
 * Daily challenge composition (DAILY-CHALLENGE-CORE, docs/DAILY_CHALLENGE.md).
 * A pure function of a calendar date and a version, both given by the caller:
 * no clock, time zone, randomness, storage, UI or network. It only picks from
 * what the game already supports and adds no rules.
 *
 * A published version never changes. Its tables are written out here instead of
 * being read from `MODE_IDS` or `ARENA_RULE_IDS`, so content added later does
 * not move the challenge of any date. New content needs a new version.
 */
import type { MatchSetup } from './step';
import type { ArenaId, ModeId, PlayerId, Team } from './types';

export const DAILY_CHALLENGE_PLAYER: PlayerId = 'P1';

type VersionTables = {
  readonly modes: readonly { readonly mode: ModeId; readonly botCounts: readonly number[] }[];
  /** `null` is the station, which a match setup names by leaving the arena out. */
  readonly arenas: readonly (ArenaId | null)[];
};

/** Append a new version; never edit, reorder or remove a published one. */
const VERSIONS = {
  1: {
    modes: [
      { mode: 'score-brawl', botCounts: [1, 2, 3] },
      { mode: 'last-man-standing', botCounts: [1, 2, 3] },
      { mode: 'deathmatch', botCounts: [1, 2, 3] },
      // Two enemy slots field both fighters of the second and the boss wave.
      { mode: 'wave', botCounts: [2] },
    ],
    arenas: [null, 'mesku', 'kkauppa', 'tyovaentalo', 'koulu'],
  },
} as const satisfies Record<number, VersionTables>;

export type DailyChallengeVersion = keyof typeof VERSIONS;

export type DailyChallenge = {
  readonly version: DailyChallengeVersion;
  /** The date that was asked for, `YYYY-MM-DD`. */
  readonly date: string;
  /** Unique per version and date. */
  readonly id: string;
  /** Unsigned 32-bit bot seed for `botInput`, the same for the whole match. */
  readonly seed: number;
  readonly playerId: PlayerId;
  readonly botIds: readonly PlayerId[];
  /** Ready for `createState`; the caller may add costumes (`archetypes`, `specials`). */
  readonly setup: Readonly<MatchSetup>;
};

function isLeapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

/** A real day of the (proleptic) Gregorian calendar, years 0001 to 9999. */
function isCalendarDate(date: unknown): date is string {
  if (typeof date !== 'string') return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (year < 1 || month < 1 || month > 12) return false;
  const days = [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]!;
  return day >= 1 && day <= days;
}

/** FNV-1a with a final avalanche, so neighbouring dates do not give neighbouring draws. */
function hash32(text: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
  }
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  return (hash ^ (hash >>> 16)) >>> 0;
}

export function dailyChallenge(date: string, version: DailyChallengeVersion): DailyChallenge {
  if (typeof version !== 'number' || !Object.hasOwn(VERSIONS, version)) {
    throw new Error(`Unsupported daily challenge version: ${String(version)}`);
  }
  if (!isCalendarDate(date)) throw new Error(`Invalid daily challenge date: ${String(date)}`);
  const tables: VersionTables = VERSIONS[version];
  const id = `daily-v${version}-${date}`;
  const pick = <T>(options: readonly T[], what: string): T => options[hash32(`${id}:${what}`) % options.length]!;

  const { mode, botCounts } = pick(tables.modes, 'mode');
  const arena = pick(tables.arenas, 'arena');
  const botIds = Array.from({ length: pick(botCounts, 'bots') }, (_, index) => `P${index + 2}`);
  const ids = [DAILY_CHALLENGE_PLAYER, ...botIds];
  const teams = mode === 'wave'
    ? Object.fromEntries(ids.map(fighter => [fighter, fighter === DAILY_CHALLENGE_PLAYER ? 'players' : 'enemies'])) as Record<PlayerId, Team>
    : undefined;
  const setup: MatchSetup = {
    ids,
    mode,
    ...(arena === null ? {} : { arena }),
    ...(teams ? { teams: Object.freeze(teams) } : {}),
  };
  Object.freeze(ids);
  return Object.freeze({
    version, date, id,
    seed: hash32(id),
    playerId: DAILY_CHALLENGE_PLAYER,
    botIds: Object.freeze(botIds),
    setup: Object.freeze(setup),
  });
}
