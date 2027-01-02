import type { GameEvent, GameState, ObjectKind, PlayerId, SpecialMove } from '../../simulation/types';
import { itemTransitions, rememberItems } from '../itemTransitions';
import { fighterCues } from './combatCues';
import type { ShoutKind } from './shoutBank';
import { Shouts } from './shouts';
import { snapshotTransitions } from '../snapshotTransitions';
import { bossView } from '../waveBoss';

export type AudioCue = 'hit' | 'kick' | 'jump' | 'land' | 'ko' | 'respawn' | 'join' |
  'match-start' | 'time-warning' | 'match-end' | 'victory' | 'confirm' |
  'call-start' | 'item-pickup' | 'item-throw' | 'item-break' | 'item-expire' | 'racket-hit' | 'shop-bell' | 'station-train' |
  'train-horn' | 'train-pass' | 'letka-call' | 'letka-stomp' | 'moped-buzz' | 'moped-pass' |
  'school-bell' | 'rush-feet' | 'shunt-whistle' | 'train-leave' | 'letka-leave' | 'moped-leave' | 'rush-leave' |
  'umbrella-hit' | 'broom-hit' | 'chair-crash' | 'crate-clatter' |
  'heavy-hit' | 'grab' | 'body-throw' | 'body-land' | 'knockdown' | 'guard' | 'block' | 'defeat' |
  `special-${SpecialMove}`;

/** By weight. A thrown item or a throw is heavy; an unknown move sounds like a punch. */
const hitCue = (move: GameEvent['move'] | null): AudioCue =>
  move === 'swing' ? 'racket-hit' : move === 'poke' ? 'umbrella-hit' : move === 'sweep' ? 'broom-hit' :
    move === 'jumpkick' || move === 'throw' || move === 'pounce' || move === 'quake' || move === 'staff' ||
    move === 'slide' || move === 'rush' ? 'heavy-hit' : move === 'kick' || move === 'spin' ? 'kick' : 'hit';
/** What a thrown item of each kind sounds like when it lands or hits. */
const BREAK_CUES: Readonly<Record<ObjectKind, AudioCue>> = {
  bottle: 'item-break', racket: 'racket-hit', umbrella: 'umbrella-hit', broom: 'broom-hit',
  chair: 'chair-crash', crate: 'crate-clatter',
};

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
  private readonly shouts: Shouts | null;

  /**
   * `sparseEvents` is for online snapshots, which skip most event ticks: combat
   * and match-start cues are then read from state changes instead of events.
   */
  constructor(private readonly emit: (cue: AudioCue) => void, private readonly announceInitialRoster = false,
    private readonly sparseEvents = false, shout?: (fighter: PlayerId, kind: ShoutKind) => void) {
    this.shouts = shout ? new Shouts(shout) : null;
  }

  /**
   * `delivered` is every event since the last call, from a server that sends
   * them. It then replaces both the state's events and the state-change reading.
   */
  observe(state: GameState, delivered: readonly GameEvent[] | null = null): void {
    const previous = this.previous;
    // The announcer calls the match as its countdown begins.
    if (state.phase === 'countdown' && previous?.phase !== 'countdown') this.emit('call-start');
    if (this.sparseEvents && previous && !delivered) {
      for (const transition of snapshotTransitions(previous, state)) {
        if (transition.type === 'hit') {
          this.emit(hitCue(transition.move));
        } else if (transition.type === 'knockout') this.emit('ko');
        else if (transition.type === 'respawn') this.emit('respawn');
        else this.emit('match-start');
      }
    }
    for (const event of delivered ?? state.events) {
      // `match-end` is emitted on a tick that is always sent.
      if (this.sparseEvents && !delivered && event.type !== 'MatchEnded') continue;
      const key = `${event.tick}:${event.type}:${event.attacker ?? ''}:${event.target ?? ''}:${event.move ?? ''}`;
      if (this.seenEvents.has(key)) continue;
      this.seenEvents.add(key);
      this.recentEventKeys.push(key);
      if (this.recentEventKeys.length > 256) this.seenEvents.delete(this.recentEventKeys.shift()!);
      const cue = cueForGameEvent(event);
      if (cue) this.emit(cue);
    }

    if (previous) {
      // Read from the items themselves, so one that was picked up, or thrown and
      // broken, between two observations is still heard.
      for (const item of itemTransitions(rememberItems(previous), state)) {
        if (item.type === 'break') this.emit(BREAK_CUES[item.kind]);
        else this.emit(`item-${item.type}`);
      }
      const known = new Set(previous.fighters.map(fighter => fighter.id));
      for (const fighter of state.fighters) if (!known.has(fighter.id)) this.emit('join');
      for (const cue of fighterCues(previous, state)) this.emit(cue);
      this.shouts?.observe(previous, state);
      if (previous.remainingTicks > 600 && state.remainingTicks <= 600 && state.remainingTicks > 0) this.emit('time-warning');
      if (previous.phase === 'results' && state.phase !== 'results') this.emit('confirm');
      // The boss wave is announced once, when its pause begins.
      if (bossView(state).kind === 'warning' && bossView(previous).kind !== 'warning') this.emit('time-warning');
    } else if (this.sparseEvents && !delivered && state.phase === 'fighting') {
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
    this.shouts?.reset();
  }
}
