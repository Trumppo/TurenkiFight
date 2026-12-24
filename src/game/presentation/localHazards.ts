/**
 * Arena events in local matches: on unless the address says `?hazards=off`.
 * A lobby setting can replace this; the simulation only takes the boolean.
 */
export function localHazards(search: string): boolean {
  return new URLSearchParams(search).get('hazards') !== 'off';
}
