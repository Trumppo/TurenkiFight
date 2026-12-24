/**
 * ARENA-EVENTS-N4: whole matches in every mode on every arena, with events on
 * and off. Each one ends, comes out the same when played again, and its recorded
 * inputs replay to the same checksums.
 */
import { describe, expect, it } from 'vitest';
import { botInputs } from '../src/game/input/botPolicy';
import { stateSnapshotFingerprint } from '../src/game/protocol/fingerprint';
import type { InputFrame } from '../src/game/protocol/inputFrame';
import { verifyReplay, type ReplayRecord } from '../src/game/protocol/replay';
import { decodeStateSnapshot, encodeStateSnapshot } from '../src/game/protocol/stateSnapshot';
import {
  ARENA_RULES, ARENA_RULE_IDS, hazardActiveStart, hazardWarningStart, type ArenaRuleId,
} from '../src/game/simulation/arenas';
import { MODE_IDS } from '../src/game/simulation/modes';
import { createState, step } from '../src/game/simulation/step';
import type { GameState, ModeId } from '../src/game/simulation/types';

const IDS = ['P1', 'P2', 'P3', 'P4'];
const SEED = 4242;
/** A match that runs this long has not ended. */
const LIMIT = 40_000;
/** Ticks in one replay record; a whole match is more than a record holds. */
const SEGMENT = 3600;
/** A late start's ticks before the warning: the countdown and two seconds of fighting. */
const LEAD = 300;

const snapshot = (state: GameState) => ({ version: 1 as const, state });
const checksum = (state: GameState): string => stateSnapshotFingerprint(snapshot(state));

function open(mode: ModeId, arena: ArenaRuleId, hazards: boolean): GameState {
  return createState({
    ids: IDS, phase: 'countdown', mode, hazards, ...(arena === 'station' ? {} : { arena }),
    ...(mode === 'wave' ? { teams: { P1: 'players', P2: 'players', P3: 'enemies', P4: 'enemies' } } : {}),
  });
}

/** Plays bots to the end, keeping what a replay needs. */
function play(initial: GameState): { final: GameState; records: ReplayRecord[] } {
  const records: ReplayRecord[] = [];
  let state = initial;
  let frames: InputFrame[] = [];
  let checkpoints: ReplayRecord['checkpoints'] = [];
  let start = initial;
  const cut = () => {
    records.push({ version: 1, initial: snapshot(start), frames, checkpoints });
    start = state;
    frames = [];
    checkpoints = [];
  };
  for (let ticks = 0; ticks < LIMIT && state.phase !== 'results'; ticks++) {
    const frame: InputFrame = { version: 1, tick: state.tick, inputs: botInputs(state, IDS, SEED) };
    frames.push(frame);
    state = step(state, frame.inputs);
    if (frames.length % 600 === 0 || state.phase === 'results') {
      checkpoints.push({ tick: state.tick, fingerprint: checksum(state) });
    }
    if (frames.length === SEGMENT) cut();
  }
  if (frames.length) cut();
  return { final: state, records };
}

/** Lets the test runner's worker answer between long synchronous matches. */
const yieldTurn = () => new Promise<void>(resolve => setTimeout(resolve, 0));

const CASES = MODE_IDS.flatMap(mode => ARENA_RULE_IDS.map(arena => ({ mode, arena })));

/** Plays one match, again, and from its recording; returns how it ended. */
function checked(initial: GameState): GameState {
  const first = play(initial);
  expect(first.final.phase).toBe('results');
  expect(first.final.hazards).toBe(initial.hazards);
  // The same match again, from the start.
  expect(checksum(play(initial).final)).toBe(checksum(first.final));
  // The recorded inputs, checked segment by segment; each continues from a decoded snapshot.
  let replayed = initial;
  for (const record of first.records) {
    const restored = decodeStateSnapshot(encodeStateSnapshot(record.initial));
    expect(checksum(restored.state)).toBe(checksum(replayed));
    const result = verifyReplay({ ...record, initial: restored });
    expect(result.checked).toBe(record.checkpoints.length);
    replayed = result.final.state;
  }
  expect(checksum(replayed)).toBe(checksum(first.final));
  return first.final;
}

describe('whole matches with arena events on and off', () => {
  it('covers every mode and arena', () => {
    expect(CASES).toHaveLength(16);
    expect([...MODE_IDS].sort()).toEqual(['deathmatch', 'last-man-standing', 'score-brawl', 'wave']);
  });

  it.each(CASES)('$mode on $arena ends, repeats and replays both ways', async ({ mode, arena }) => {
    const eventAt = hazardActiveStart(ARENA_RULES[arena].hazard!);
    const finals: GameState[] = [];
    for (const hazards of [true, false]) {
      await yieldTurn();
      finals.push(checked(open(mode, arena, hazards)));
      expect(finals.at(-1)!.hazards).toBe(hazards ? undefined : false);
    }
    // Bots can finish a last man standing before the first event: then the mode is also played from
    // shortly before the warning, so that the event falls inside it.
    if (finals[0]!.tick <= eventAt) {
      expect(mode).toBe('last-man-standing');
      for (const hazards of [true, false]) {
        await yieldTurn();
        const late = { ...open(mode, arena, hazards), tick: hazardWarningStart(ARENA_RULES[arena].hazard!) - LEAD };
        expect(checked(late).tick).toBeGreaterThan(eventAt);
      }
    }
    // Waves can be over without anyone having stood near the band; a score brawl on every arena is not.
    if (mode === 'score-brawl') {
      const { hazards: _, ...off } = finals[1]!;
      expect(JSON.stringify(finals[0])).not.toBe(JSON.stringify(off));
    }
  }, 120_000);
});
