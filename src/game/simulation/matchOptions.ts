/**
 * The options a lobby chooses for a match besides mode, arena and roster
 * (stage N3). The defaults are left out of every state and message, so a match
 * with default options keeps the bytes it had before there were options.
 */
import type { MatchDurationMinutes } from './modes';

export const BOT_DIFFICULTY_IDS = ['easy', 'normal', 'hard'] as const;
export type BotDifficulty = (typeof BOT_DIFFICULTY_IDS)[number];
/** The levels that are written down; normal is the absent default. */
export type ChosenBotDifficulty = Exclude<BotDifficulty, 'normal'>;
export const isBotDifficulty = (value: unknown): value is BotDifficulty =>
  BOT_DIFFICULTY_IDS.includes(value as BotDifficulty);
export const isChosenBotDifficulty = (value: unknown): value is ChosenBotDifficulty =>
  isBotDifficulty(value) && value !== 'normal';
export const DEFAULT_MATCH_MINUTES: MatchDurationMinutes = 2;

export type MatchOptions = {
  readonly botDifficulty?: BotDifficulty;
  /** False turns arena items off. */
  readonly items?: boolean;
  /** False turns the arena's event off (see `arenas.ts`). */
  readonly hazards?: boolean;
};

/** Only what differs from the defaults, ready to spread into a match setup, message or room. */
export function matchOptionsSetup(options: MatchOptions): {
  botDifficulty?: ChosenBotDifficulty; items?: false; hazards?: false;
} {
  return {
    ...(isChosenBotDifficulty(options.botDifficulty) ? { botDifficulty: options.botDifficulty } : {}),
    ...(options.items === false ? { items: false as const } : {}),
    ...(options.hazards === false ? { hazards: false as const } : {}),
  };
}
