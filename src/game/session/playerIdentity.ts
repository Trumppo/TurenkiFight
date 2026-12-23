/**
 * Room-scoped presentation identity: a display name and a costume.
 *
 * It is never part of the simulation state, snapshots, events, results or
 * hashes. Slot IDs P1-P8 remain the only identity the simulation knows.
 */
export const DISPLAY_NAME_MAX_CODE_POINTS = 12;
/** Largest raw name accepted on the wire, in UTF-16 units, before cleaning. */
export const DISPLAY_NAME_MAX_WIRE_LENGTH = 64;

/** The eight existing fighter costumes, named after the slot that wears each by default. */
export const LOOK_IDS = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8'] as const;
export type LookId = (typeof LOOK_IDS)[number];
export const LOOK_NAMES: Record<LookId, string> = {
  P1: 'RED COAT', P2: 'BLUE JACKET', P3: 'RED HOOD', P4: 'GREEN COAT',
  P5: 'STATION MASTER', P6: 'KIOSK VENDOR', P7: 'HOODED STUDENT', P8: 'COMMUTER',
};
export const isLookId = (value: unknown): value is LookId => LOOK_IDS.includes(value as LookId);

export type PlayerIdentity = { readonly name: string; readonly look: LookId };

/** Control characters, line separators, bidirectional overrides and lone surrogates. */
const UNSAFE = /[\p{Cc}\p{Cs}\u2028\u2029\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu;

/** The one cleaning rule: strip unsafe characters, trim and keep 12 code points. */
export function cleanDisplayName(raw: string): string {
  const visible = raw.replace(UNSAFE, '').trim();
  return Array.from(visible).slice(0, DISPLAY_NAME_MAX_CODE_POINTS).join('').trimEnd();
}
