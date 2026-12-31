import type { TransportClose } from './wsSessionClient';

/**
 * The match server closes a join with this code and reason while the join
 * queue is full after repeated wrong room codes (see `server/ws/joinThrottle.ts`).
 * The browser must tell it apart from a connection that never worked.
 *
 * Kept here, not in `server/`, so the browser bundle does not import server
 * code; `server/ws/clientMessageLimits.ts` takes the reason from this file.
 * Code 1013 is shared with the message-rate close, so both are checked.
 */
export const JOIN_BUSY_CLOSE_CODE = 1013;
export const JOIN_BUSY_CLOSE_REASON = 'too many join attempts; try again shortly';

export function isJoinBusyClose(close: TransportClose | undefined): boolean {
  return close !== undefined && close.code === JOIN_BUSY_CLOSE_CODE && close.reason === JOIN_BUSY_CLOSE_REASON;
}
