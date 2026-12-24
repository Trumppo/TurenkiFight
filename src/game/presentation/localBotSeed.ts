/**
 * Seed of one local match's bots, drawn anew for each match so that a slot does
 * not keep one personality. The simulation only ever sees it through the bot
 * inputs. `?botSeed=N` pins it, for tests and for replaying a reported match.
 */
export function localBotSeed(search: string, draw: () => number = Math.random): number {
  const pinned = new URLSearchParams(search).get('botSeed') ?? '';
  if (/^\d{1,10}$/.test(pinned) && Number(pinned) <= 0xffffffff) return Number(pinned);
  return Math.floor(draw() * 0x100000000) >>> 0;
}
