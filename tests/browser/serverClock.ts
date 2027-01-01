import { expect } from '@playwright/test';
import { InputHold } from '../../src/game/session/inputHold';
import type { MatchServerHandle } from '../../server/ws/matchServer';
import type { GameState } from '../../src/game/simulation/types';
import { TICK_RATE } from '../../src/game/simulation/step';

/**
 * Drives a real match server's clock from a test. The countdown and the match
 * are counted in ticks, and a loaded machine runs far fewer than 60 a second, so
 * nothing here waits for a length of time.
 */
const live = (server: MatchServerHandle): GameState => (server.room as unknown as { state: GameState }).state;

/** The countdown ends on the next tick. Does nothing once the fight is on. */
export function endCountdown(server: MatchServerHandle): void {
  if (live(server).phase === 'countdown') live(server).countdownTicks = 1;
}

/** The match reaches its results within two ticks. */
export function endMatch(server: MatchServerHandle): void {
  endCountdown(server);
  live(server).remainingTicks = 1;
}

/**
 * Lets the clock run until `arrived` holds and stops it there. The check is made
 * before every tick, so the server cannot run past that point however slowly the
 * page or the test reacts. Returns the function that starts the clock again.
 */
function stopClockWhen(server: MatchServerHandle, arrived: () => boolean): () => void {
  const room = server.room;
  const tick = room.stepOnce.bind(room);
  room.stepOnce = () => arrived()
    ? { stepped: false, tick: room.tick, snapshotSent: false, complete: false }
    : tick();
  return () => { delete (room as { stepOnce?: unknown }).stepOnce; };
}

/** Lets the clock run on from a held countdown number, or ends the hold with `null` to run to the fight. */
export type CountdownHold = { next(seconds: number | null): void };

/**
 * Holds the clock on the START number `seconds`: it runs until one snapshot has
 * gone out that shows this number, then stops. A client that renders slowly
 * still receives and shows every number, because the clock waits for the
 * snapshot, not for time. Call `next` with the following number, or with `null`
 * to let the fight start, once the pages have shown this one.
 */
export function holdCountdownAt(server: MatchServerHandle, seconds: number): CountdownHold {
  const room = server.room;
  const tick = room.stepOnce.bind(room);
  let hold: number | null = seconds;
  let sent = false;
  const onHold = (): boolean => {
    const state = live(server) as GameState | undefined;
    return hold !== null && state?.phase === 'countdown' && Math.ceil(state.countdownTicks / TICK_RATE) === hold;
  };
  room.stepOnce = () => {
    if (onHold() && sent) return { stepped: false, tick: room.tick, snapshotSent: false, complete: false };
    const result = tick();
    if (result.snapshotSent && onHold()) sent = true;
    return result;
  };
  return {
    next(next) {
      hold = next;
      sent = false;
      if (next === null) delete (room as { stepOnce?: unknown }).stepOnce;
    },
  };
}

/** Holds the movement input in one direction; `(0, 0)` lets go. */
export type Steer = (x: -1 | 0 | 1, y: -1 | 0 | 1) => Promise<unknown>;

/**
 * Walks P1 with real input into `reach` pixels left of the target: first to its
 * depth, then towards it, each leg in one direction only. When a leg arrives the
 * clock is stopped while the input is let go, so the only movement left is in the
 * frames already queued, at most `maxLeadTicks` of them (under 13 px). P1 ends
 * between `reach - 13` and `reach`, never past the target.
 */
export async function walkIntoReach(
  server: MatchServerHandle,
  targetId: string,
  reach: number,
  steer: Steer,
): Promise<void> {
  // Input hold repeats the last keys over ticks no frame arrived for, which would
  // carry P1 on after they are let go: off while positioning, on again after.
  const room = server.room as unknown as { inputHold: InputHold };
  const hold = room.inputHold;
  room.inputHold = new InputHold(0);
  const fighter = (id: string) => live(server).fighters.find(candidate => candidate.id === id)!;
  const dx = () => fighter(targetId).x - fighter('P1').x;
  const dy = () => fighter(targetId).y - fighter('P1').y;
  const walk = async (x: -1 | 0 | 1, y: -1 | 0 | 1, arrived: () => boolean): Promise<void> => {
    const resume = stopClockWhen(server, arrived);
    try {
      await steer(x, y);
      await expect.poll(arrived, { message: 'P1 walked there', intervals: [20], timeout: 0 }).toBe(true);
      await steer(0, 0);
    } finally {
      resume();
    }
    const stopped = server.room.tick;
    await expect.poll(() => server.room.tick, { intervals: [20], timeout: 0 })
      .toBeGreaterThan(stopped + server.room.maxLeadTicks);
  };
  try {
    if (Math.abs(dy()) > 6) await walk(0, dy() > 0 ? 1 : -1, () => Math.abs(dy()) <= 6);
    if (dx() > reach) await walk(1, 0, () => dx() <= reach);
  } finally {
    hold.clear();
    room.inputHold = hold;
  }
  expect(dx(), 'P1 stands left of the target, within reach').toBeGreaterThan(0);
  expect(dx()).toBeLessThanOrEqual(reach);
  expect(Math.abs(dy())).toBeLessThanOrEqual(13);
}
