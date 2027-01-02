import { afterEach, describe, expect, it, vi } from 'vitest';
import { soundTelegraph } from '../../../tests/fakeTelegraphScene';
import {
  ARENA_RULES, ARENA_RULE_IDS, arenaRules, hazardActiveStart, hazardPhaseAt, hazardWarningStart, type ArenaRuleId,
} from '../simulation/arenas';
import {
  EVENT_ARRIVAL_TICKS, EVENT_DEPARTURE_TICKS, EVENT_SKINS, eventSoundAt, hazardDamagePreemptedByKnockout,
  observedHazardDamage,
} from './arenaTelegraph';
import type { AudioCue } from './audio/cueBridge';
import { cueSeconds } from './audio/voiceLimiter';
import { matchTick } from '../simulation/matchTick';
import { TICK_RATE, createState } from '../simulation/step';

const hazard = arenaRules('kkauppa').hazard;

describe('K-kauppa simulation-tick telegraph', () => {
  it('shares the rules table warning and active boundaries on the global tick', () => {
    expect(hazard).not.toBeNull();
    expect(hazardWarningStart(hazard!)).toBe(2400);
    expect(hazardPhaseAt(2399, hazard)).toBe('idle');
    expect(hazardPhaseAt(2400, hazard)).toBe('warning');
    expect(hazardPhaseAt(2579, hazard)).toBe('warning');
    expect(hazardPhaseAt(2580, hazard)).toBe('active');
    expect(hazardPhaseAt(2699, hazard)).toBe('active');
    expect(hazardPhaseAt(2700, hazard)).toBe('idle');
    // The 180-tick countdown is included: the first warning appears at 40 s
    // global, i.e. after 37 s of fighting. Damage begins at 43 s global.
    expect(hazardPhaseAt(180 + 2220, hazard)).toBe('warning');
    expect(hazardPhaseAt(180 + 2400, hazard)).toBe('active');
  });

  it('recognizes observed damage only on the active cadence and inside the band', () => {
    expect(observedHazardDamage(2579, 2580, 'kkauppa', true, 100, 99, 140, 140)).toBe(true);
    expect(observedHazardDamage(2579, 2580, 'kkauppa', true, 100, 99, 157, 157)).toBe(false);
    expect(observedHazardDamage(2579, 2580, undefined, true, 100, 99, 140, 140)).toBe(false);
    expect(observedHazardDamage(2399, 2400, 'kkauppa', true, 100, 99, 140, 140)).toBe(false);
  });

  it('does not mislabel a combat or Deathmatch-zone knockout as shelf damage', () => {
    const state = createState({ ids: ['P1', 'P2'], phase: 'fighting', mode: 'deathmatch', arena: 'kkauppa' });
    const fighter = state.fighters[0]!;
    state.tick = 2580;
    fighter.x = 16;
    fighter.y = 140;
    fighter.health = 0;
    fighter.koTimer = 180;
    expect(hazardDamagePreemptedByKnockout(state, fighter)).toBe(true);

    fighter.x = 100;
    state.events = [{ tick: 2580, type: 'Knockout', attacker: 'P2', target: 'P1' }];
    expect(hazardDamagePreemptedByKnockout(state, fighter)).toBe(true);
  });
});

/** Arenas whose event drives in and out; the shelf has no art and only its bell. */
const MOVING = ['station', 'tyovaentalo', 'mesku', 'koulu', 'sokeritehdas'] as const;
type Heard = [number, AudioCue];

/** A telegraph of one arena that notes the match tick of every sound. */
function listener(arena: ArenaRuleId) {
  const heard: Heard[] = [];
  let now = 0;
  const telegraph = soundTelegraph(cue => heard.push([now, cue]));
  const id = arena === 'station' ? undefined : arena;
  const at = (tick: number, fighting = true, hazards?: false): void => {
    now = tick;
    // The scenes update more than once for one tick.
    telegraph.update(tick, fighting, id, hazards);
    telegraph.update(tick, fighting, id, hazards);
  };
  return { heard, telegraph, at };
}

/** Every `step`th tick of [from, to). */
function play(arena: ArenaRuleId, from: number, to: number, step = 1): Heard[] {
  const { heard, at } = listener(arena);
  for (let tick = from; tick < to; tick += step) at(tick);
  return heard;
}

const boundaries = (arena: typeof MOVING[number], cycle = 0) => {
  const hazard = ARENA_RULES[arena].hazard!;
  const first = cycle * hazard.periodTicks;
  return {
    hazard,
    warning: first + hazardWarningStart(hazard),
    arrival: first + hazardActiveStart(hazard) - EVENT_ARRIVAL_TICKS,
    danger: first + hazardActiveStart(hazard),
    departure: first + hazard.periodTicks - EVENT_DEPARTURE_TICKS,
    end: first + hazard.periodTicks,
  };
};

const expected = (arena: typeof MOVING[number], cycle: number): Heard[] => {
  const skin = EVENT_SKINS[arena];
  const { warning, arrival, departure } = boundaries(arena, cycle);
  return [[warning, skin.warningCue], [arrival, skin.activeCue!], [departure, skin.leaveCue!]];
};

describe('arena event sounds on the match tick', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('has a part of the cycle for the call, the art coming in and the art leaving', () => {
    for (const arena of MOVING) {
      const { hazard, warning, arrival, departure, end } = boundaries(arena);
      const at = (tick: number) => eventSoundAt(tick, hazard, true);
      expect([at(warning - 1), at(warning), at(arrival - 1), at(arrival), at(departure - 1), at(departure)], arena)
        .toEqual([null, 'warning', 'warning', 'pass', 'pass', 'leave']);
      const half = EVENT_DEPARTURE_TICKS / 2;
      expect([at(departure + half - 1), at(departure + half), at(end - 1), at(end)], arena)
        .toEqual(['leave', null, null, null]);
    }
  });

  it.each(MOVING)('%s: sounds three times in each cycle, on the ticks of the picture', arena => {
    const { hazard } = boundaries(arena);
    expect(play(arena, 0, 3 * hazard.periodTicks))
      .toEqual([0, 1, 2].flatMap(cycle => expected(arena, cycle)));
  });

  it('rings the shelf bell once a cycle and nothing else', () => {
    const shelf = ARENA_RULES.kkauppa.hazard!;
    expect(play('kkauppa', 0, 2 * shelf.periodTicks))
      .toEqual([[2400, 'shop-bell'], [2400 + shelf.periodTicks, 'shop-bell']]);
    // Joining late in the warning still rings it, as before.
    expect(play('kkauppa', 2579, 2700)).toEqual([[2579, 'shop-bell']]);
  });

  it.each([2, 3])('sounds the same from snapshots every %i ticks, late by less than one of them', step => {
    for (const arena of MOVING) {
      for (let offset = 0; offset < step; offset++) {
        const heard = play(arena, offset, 2 * boundaries(arena).hazard.periodTicks, step);
        const exact = [0, 1].flatMap(cycle => expected(arena, cycle));
        expect(heard.map(([, cue]) => cue), `${arena}+${offset}`).toEqual(exact.map(([, cue]) => cue));
        heard.forEach(([tick], i) => {
          expect(tick - exact[i]![0]).toBeGreaterThanOrEqual(0);
          expect(tick - exact[i]![0]).toBeLessThan(step);
        });
      }
    }
  });

  it('gives someone who joins mid event only what is still going on', () => {
    for (const arena of MOVING) {
      const skin = EVENT_SKINS[arena];
      const { warning, arrival, danger, departure, end } = boundaries(arena);
      const joined = (tick: number): AudioCue[] => play(arena, tick, end).map(([, cue]) => cue);
      const all = [skin.warningCue, skin.activeCue, skin.leaveCue];
      expect(joined(warning + 60), arena).toEqual(all);
      expect(joined(arrival), arena).toEqual(all.slice(1));
      // A pass joined in the danger that is still sounding when the art leaves has nothing put on top of it;
      // in the longer danger of the sugar factory it is over by then.
      const stillSounding = danger + 40 + Math.ceil(cueSeconds(skin.activeCue!) * TICK_RATE) > departure;
      expect(stillSounding, arena).toBe(arena !== 'sokeritehdas');
      expect(joined(danger + 40), arena).toEqual(stillSounding ? [skin.activeCue] : [skin.activeCue, skin.leaveCue]);
      expect(joined(departure + 5), arena).toEqual([skin.leaveCue]);
      expect(joined(departure + EVENT_DEPARTURE_TICKS / 2), arena).toEqual([]);
    }
  });

  it('does not catch up on an event that went by unseen', () => {
    const { heard, at } = listener('station');
    const first = boundaries('station', 0);
    at(first.warning - 1);
    at(first.end + 10);
    expect(heard).toEqual([]);
    at(boundaries('station', 1).warning);
    expect(heard.map(([, cue]) => cue)).toEqual(['train-horn']);
  });

  it('does not repeat a sound when the drawn tick steps back', () => {
    const { heard, at } = listener('mesku');
    const { warning, arrival, departure } = boundaries('mesku');
    for (const tick of [warning, arrival, arrival - 2, arrival + 1, departure, departure - 3, departure + 2]) at(tick);
    expect(heard.map(([, cue]) => cue)).toEqual(['moped-buzz', 'moped-pass', 'moped-leave']);
  });

  it('starts over in a new match and stays silent outside the fight and with events off', () => {
    const { heard, telegraph, at } = listener('koulu');
    const { arrival, departure } = boundaries('koulu');
    at(arrival);
    at(0, false);
    at(departure);
    // The pass of the earlier match does not hold back this one.
    expect(heard.map(([, cue]) => cue)).toEqual(['rush-feet', 'rush-leave']);
    at(arrival, false);
    at(departure, true, false);
    expect(heard).toHaveLength(2);
    expect(telegraph.diagnostics().cueCount).toBe(2);
    telegraph.destroy();
    expect(telegraph.diagnostics().cueCount).toBe(0);
  });

  it('counts from the start of the match, whatever tick the server is at', () => {
    const { heard, at } = listener('station');
    const startTick = 100_003;
    const { warning, end } = boundaries('station');
    for (let tick = warning - 1; tick < end; tick++) at(matchTick({ tick: startTick + tick, startTick }));
    expect(heard).toEqual(expected('station', 0));
  });

  it('keeps the same sounds under reduced motion', () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: true }) });
    for (const arena of MOVING) {
      expect(play(arena, 0, boundaries(arena).hazard.periodTicks), arena).toEqual(expected(arena, 0));
    }
  });

  it('gives every arena with moving art a leaving sound and no other', () => {
    for (const id of ARENA_RULE_IDS) expect(!!EVENT_SKINS[id].leaveCue, id).toBe(!!EVENT_SKINS[id].art);
  });
});