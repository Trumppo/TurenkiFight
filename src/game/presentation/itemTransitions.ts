/**
 * What happened to items between two observed states. The simulation has no
 * pickup, throw or break events that reach the client, so they are read from the
 * objects themselves; this works for a local tick and a 20 Hz snapshot alike.
 * Read-only and pure: no Phaser, DOM or stepping.
 */
import type { GameState, PlayerId, SimObject } from '../simulation/types';

/** Ticks without an observation after which the old picture is meaningless. */
const STALE_TICKS = 60;

/** A copy: the local game and the test hooks may mutate their state in place. */
export type ItemMemory = {
  readonly tick: number;
  readonly phase: GameState['phase'];
  readonly objects: ReadonlyMap<string, Readonly<SimObject>>;
};

export type ItemEvent =
  | { readonly type: 'pickup'; readonly fighter: PlayerId }
  | { readonly type: 'throw'; readonly fighter: PlayerId }
  /** Last observed place of an item that shattered. */
  | { readonly type: 'break'; readonly kind: SimObject['kind']; readonly x: number; readonly y: number; readonly z: number };

export function rememberItems(state: GameState): ItemMemory {
  return {
    tick: state.tick,
    phase: state.phase,
    objects: new Map((state.objects ?? []).map(object => [object.id, { ...object }])),
  };
}

export function itemTransitions(previous: ItemMemory | null, state: GameState): ItemEvent[] {
  // The first look, a rematch and a long gap tell nothing about what happened.
  if (!previous || state.tick < previous.tick || state.tick - previous.tick > STALE_TICKS) return [];
  const events: ItemEvent[] = [];
  const present = new Set<string>();
  for (const object of state.objects ?? []) {
    present.add(object.id);
    const before = previous.objects.get(object.id);
    if (!object.holder) continue;
    if (object.state === 'held' && (before?.state !== 'held' || before.holder !== object.holder)) {
      events.push({ type: 'pickup', fighter: object.holder });
    } else if (object.state === 'airborne' && before?.state !== 'airborne') {
      events.push({ type: 'throw', fighter: object.holder });
    }
  }
  // Only a fight breaks items; a new match or a return to the lobby just clears them.
  if (previous.phase !== 'fighting' || (state.phase !== 'fighting' && state.phase !== 'results')) return events;
  for (const [id, before] of previous.objects) {
    // A knocked out holder drops the item (it stays), so only a hit or a landing removes one.
    if (present.has(id) || (before.state !== 'airborne' && before.state !== 'held')) continue;
    // A held item whose time ran out just goes.
    if (before.state === 'held' && before.expiresAt !== undefined && state.tick >= before.expiresAt) continue;
    // Thrown at point blank: held in one observation, already broken in the next.
    if (before.state === 'held' && before.holder) events.push({ type: 'throw', fighter: before.holder });
    events.push({ type: 'break', kind: before.kind, x: before.x, y: before.y, z: before.z });
  }
  return events;
}
