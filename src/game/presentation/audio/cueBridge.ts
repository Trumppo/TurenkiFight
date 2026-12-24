import type { GameEvent, GameState } from '../../simulation/types';
import { itemTransitions, rememberItems } from '../itemTransitions';
import { fighterCues } from './combatCues';
import { snapshotTransitions } from '../snapshotTransitions';

export type AudioCue = 'hit' | 'kick' | 'jump' | 'land' | 'ko' | 'respawn' | 'join' |
  'match-start' | 'time-warning' | 'match-end' | 'victory' | 'confirm' |
  'item-pickup' | 'item-throw' | 'item-break' | 'item-expire' | 'racket-hit' | 'shop-bell' | 'station-train' |
  'heavy-hit' | 'grab' | 'body-throw' | 'body-land' | 'knockdown' | 'guard' | 'block' | 'defeat';

/** By weight. A thrown item or a throw is heavy; an unknown move sounds like a punch. */
const hitCue = (move: GameEvent['move'] | null): AudioCue =>
  move === 'swing' ? 'racket-hit' : move === 'jumpkick' || move === 'throw' ? 'heavy-hit' : move === 'kick' ? 'kick' : 'hit';
/** What a thrown item of each kind sounds like when it lands or hits. */
const BREAK_CUES = { bottle: 'item-break', racket: 'racket-hit' } as const;

export function cueForGameEvent(event: GameEvent): AudioCue | null {
  switch (event.type) {
    case 'HitLanded': return hitCue(event.move);
    case 'Knockout': return 'ko';
    case 'Respawned': return 'respawn';
    case 'MatchStarted': return 'match-start';
    case 'MatchEnded': return 'match-end';
  }
}

/** Read-only adapter: observes authoritative states/events and emits presentation cues once. */
export class CueBridge {
  private previous: GameState | null = null;
  private readonly seenEvents = new Set<string>();
  private readonly recentEventKeys: string[] = [];

  /**
   * `sparseEvents` is for online snapshots, which skip most event ticks: combat
   * and match-start cues are then read from state changes instead of events.
   */
  constructor(private readonly emit: (cue: AudioCue) => void, private readonly announceInitialRoster = false,
    private readonly sparseEvents = false) {}

  observe(state: GameState): void {
    const previous = this.previous;
    if (this.sparseEvents && previous) {
      for (const transition of snapshotTransitions(previous, state)) {
        if (transition.type === 'hit') {
          this.emit(hitCue(transition.move));
        } else if (transition.type === 'knockout') this.emit('ko');
        else if (transition.type === 'respawn') this.emit('respawn');
        else this.emit('match-start');
      }
    }
    for (const event of state.events) {
      // `match-end` is emitted on a tick that is always sent.
      if (this.sparseEvents && event.type !== 'MatchEnded') continue;
      const key = `${event.tick}:${event.type}:${event.attacker ?? ''}:${event.target ?? ''}:${event.move ?? ''}`;
      if (this.seenEvents.has(key)) continue;
      this.seenEvents.add(key);
      this.recentEventKeys.push(key);
      if (this.recentEventKeys.length > 256) this.seenEvents.delete(this.recentEventKeys.shift()!);
      const cue = cueForGameEvent(event);
      if (cue) this.emit(cue);
    }

    if (previous) {
      const oldObjects = new Map((previous.objects ?? []).map(object => [object.id, object]));
      const currentObjects = new Map((state.objects ?? []).map(object => [object.id, object]));
      for (const object of currentObjects.values()) {
        const old = oldObjects.get(object.id);
        if (old?.state === 'ground' && object.state === 'held') this.emit('item-pickup');
        else if (old?.state === 'held' && object.state === 'airborne') this.emit('item-throw');
      }
      // Broken objects are removed during same-tick simulation cleanup. A
      // missing previously-airborne id is therefore the presentation signal;
      // only advance-time removals during a match count, not an initial/reset frame.
      if (state.tick > previous.tick && state.phase !== 'lobby' && previous.phase !== 'results') {
        for (const object of oldObjects.values()) {
          if (object.state === 'airborne' && !currentObjects.has(object.id)) this.emit(BREAK_CUES[object.kind]);
        }
      }
      for (const item of itemTransitions(rememberItems(previous), state)) {
        if (item.type === 'expire') this.emit('item-expire');
      }
      const known = new Set(previous.fighters.map(fighter => fighter.id));
      for (const fighter of state.fighters) if (!known.has(fighter.id)) this.emit('join');
      for (const cue of fighterCues(previous, state)) this.emit(cue);
      if (previous.remainingTicks > 600 && state.remainingTicks <= 600 && state.remainingTicks > 0) this.emit('time-warning');
      if (previous.phase === 'results' && state.phase !== 'results') this.emit('confirm');
    } else if (this.sparseEvents && state.phase === 'fighting') {
      // The server's first match starts straight in `fighting`, with no countdown to observe.
      this.emit('match-start');
    } else if (this.announceInitialRoster && state.fighters.length > 0) {
      this.emit('join');
    }
    this.previous = state;
  }

  reset(): void {
    this.previous = null;
    this.seenEvents.clear();
    this.recentEventKeys.length = 0;
  }
}
