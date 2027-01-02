/**
 * Room-scoped identity: a display name and a costume.
 *
 * The name is presentation only. The costume decides one match setting, the
 * fighter type (LOOK_ARCHETYPES), fixed when the match is created. Neither the
 * name nor the costume id is part of the simulation state, and slot IDs P1-P8
 * remain the only identity the simulation knows.
 */
import { ARCHETYPES, type ArchetypeId } from '../simulation/archetypes';
import { SPECIALS } from '../simulation/specials';
import type { SpecialMove } from '../simulation/types';

export const DISPLAY_NAME_MAX_CODE_POINTS = 12;
/** Largest raw name accepted on the wire, in UTF-16 units, before cleaning. */
export const DISPLAY_NAME_MAX_WIRE_LENGTH = 64;

/** The eight existing fighter costumes, named after the slot that wears each by default. */
export const LOOK_IDS = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8'] as const;
export type LookId = (typeof LOOK_IDS)[number];
export const LOOK_NAMES: Record<LookId, string> = {
  P1: 'RED COAT', P2: 'SUGAR SHIFT', P3: 'RED HOOD', P4: 'GREEN COAT',
  P5: 'STATION MASTER', P6: 'KIOSK VENDOR', P7: 'SAUNA REGULAR', P8: 'MOPED YOUTH',
};
export const isLookId = (value: unknown): value is LookId => LOOK_IDS.includes(value as LookId);

/** The fighter type of each costume, chosen to suit how the fighter looks. */
export const LOOK_ARCHETYPES: Record<LookId, ArchetypeId> = {
  P1: 'reach', // RED COAT: tall duellist with long legs
  P2: 'balanced', // SUGAR SHIFT: sturdy all-rounder
  P3: 'heavy', // RED HOOD: hulk with huge arms
  P4: 'balanced', // GREEN COAT: steady old hand
  P5: 'reach', // STATION MASTER: the tallest
  P6: 'heavy', // KIOSK VENDOR: short, round and hard to push
  P7: 'fast', // SAUNA REGULAR: light and quick in slippers
  P8: 'fast', // MOPED YOUTH: lanky, long brisk steps
};

/** The special move of each costume (owner decision 2026-12-26). */
export const LOOK_SPECIALS: Record<LookId, SpecialMove> = {
  P1: 'spin', P2: 'pounce', P3: 'quake', P4: 'staff', P5: 'whistle', P6: 'handbag', P7: 'slide', P8: 'rush',
};

/** How the fighter choice names the type of a costume. */
export const lookTypeLabel = (look: LookId): string => LOOK_ARCHETYPES[look].toUpperCase();

/** What the type does, read from its data. */
export function lookTypeSummary(look: LookId): string {
  const { speedPct, damagePct, knockbackPct, reachPx } = ARCHETYPES[LOOK_ARCHETYPES[look]];
  return `speed ${speedPct}%, damage ${damagePct}%, pushed ${knockbackPct}%, reach ${reachPx < 0 ? '' : '+'}${reachPx} px; ` +
    `special (kick+jump): ${SPECIALS[LOOK_SPECIALS[look]].name}`;
}

/** Match configuration for the costumes each player wears. */
export const lookArchetypes = (
  playerIds: readonly string[], lookOf: (playerId: string) => string,
): Record<string, ArchetypeId> => Object.fromEntries(playerIds.map(playerId => {
  const look = lookOf(playerId);
  return [playerId, isLookId(look) ? LOOK_ARCHETYPES[look] : 'balanced'];
}));

/** Match configuration for the special moves of the costumes worn; an unknown look has none. */
export const lookSpecials = (
  playerIds: readonly string[], lookOf: (playerId: string) => string,
): Record<string, SpecialMove> => Object.fromEntries(playerIds.flatMap(playerId => {
  const look = lookOf(playerId);
  return isLookId(look) ? [[playerId, LOOK_SPECIALS[look]]] : [];
}));

export type PlayerIdentity = { readonly name: string; readonly look: LookId };

/** Control characters, line separators, bidirectional overrides and lone surrogates. */
const UNSAFE = /[\p{Cc}\p{Cs}\u2028\u2029\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu;

/** The one cleaning rule: strip unsafe characters, trim and keep 12 code points. */
export function cleanDisplayName(raw: string): string {
  const visible = raw.replace(UNSAFE, '').trim();
  return Array.from(visible).slice(0, DISPLAY_NAME_MAX_CODE_POINTS).join('').trimEnd();
}
