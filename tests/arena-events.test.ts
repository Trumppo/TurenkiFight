/**
 * ARENA-EVENTS-N4: one telegraphed event for the station (train), the work hall
 * (dance line) and Mesku (moped convoy), beside the K-kauppa shelf of ADR 0006.
 * See docs/ARENA_EVENTS.md.
 */
import { describe, expect, it } from 'vitest';
import { botInputs } from '../src/game/input/botPolicy';
import { botDanger, botProfile } from '../src/game/input/botSense';
import { decodeWsServerMessage } from '../src/game/networking/wsMessages';
import { decodeStateSnapshot, encodeStateSnapshot, parseStateSnapshot } from '../src/game/protocol/stateSnapshot';
import {
  ARENA_RULES, ARENA_RULE_IDS, activeHazard, hazardActiveStart, hazardWarningStart, isHazardDamageTick,
  isInsideHazardBand, type ArenaHazard, type ArenaRuleId,
} from '../src/game/simulation/arenas';
import { ARENA_BOUNDS, FIGHTER_SPEED, createState, step, type MatchSetup } from '../src/game/simulation/step';
import { decodeClientEnvelope, encodeClientEnvelope } from '../src/game/session/sessionEnvelope';
import { matchOptionsSetup } from '../src/game/simulation/matchOptions';
import type { ArenaId, GameState } from '../src/game/simulation/types';
import { AuthoritativeWsSession } from '../server/ws/authoritativeWsSession';

const EVENT_ARENAS = ['station', 'tyovaentalo', 'mesku', 'koulu', 'sokeritehdas'] as const;
const arenaSetup = (arena: ArenaRuleId): { arena?: ArenaId } => arena === 'station' ? {} : { arena };
const hazardOf = (arena: ArenaRuleId): ArenaHazard => ARENA_RULES[arena].hazard!;
const middle = (hazard: ArenaHazard): number => (hazard.band.minY + hazard.band.maxY) / 2;
/** A depth that is clearly outside the band. */
const safeY = (hazard: ArenaHazard): number =>
  hazard.band.maxY + 16 <= ARENA_BOUNDS.maxY ? hazard.band.maxY + 16 : hazard.band.minY - 16;

/** Two fighters just before the warning: P1 in the band, P2 outside it, far apart. */
function fixture(arena: ArenaRuleId, setup: MatchSetup = {}): GameState {
  const hazard = hazardOf(arena);
  const state = createState({ ids: ['P1', 'P2'], phase: 'fighting', ...arenaSetup(arena), ...setup });
  state.tick = hazardWarningStart(hazard) - 1;
  Object.assign(state.fighters[0]!, { x: 40, y: middle(hazard) });
  Object.assign(state.fighters[1]!, { x: 340, y: safeY(hazard) });
  return state;
}

function run(state: GameState, ticks: number): GameState {
  for (let tick = 0; tick < ticks; tick++) state = step(state, []);
  return state;
}

const health = (state: GameState): number[] => state.fighters.map(fighter => fighter.health);

describe('arena event table', () => {
  it('gives every arena one fixed, well formed event', () => {
    for (const arena of ARENA_RULE_IDS) expect(ARENA_RULES[arena].hazard, arena).not.toBeNull();
  });

  it('keeps the K-kauppa shelf exactly as ADR 0006 set it', () => {
    expect(ARENA_RULES.kkauppa.hazard).toEqual({
      periodTicks: 2700, warningTicks: 180, activeTicks: 120, band: { minY: 124, maxY: 156 },
      damagePerTick: 1, damageEveryTicks: 6,
    });
  });

  it('puts the train at the back, the dance line in the middle and the mopeds at the front', () => {
    expect(ARENA_RULES.station.hazard!.band).toEqual({ minY: 124, maxY: 146 });
    expect(ARENA_RULES.tyovaentalo.hazard!.band).toEqual({ minY: 154, maxY: 176 });
    expect(ARENA_RULES.mesku.hazard!.band).toEqual({ minY: 182, maxY: 204 });
    expect(ARENA_RULES.koulu.hazard!.band).toEqual({ minY: 160, maxY: 184 });
  });

  it.each(EVENT_ARENAS)('%s warns for at least three seconds, leaves room and happens in a two-minute match', arena => {
    const hazard = hazardOf(arena);
    expect(hazard.warningTicks).toBeGreaterThanOrEqual(180);
    // Walking straight out takes a fraction of the warning.
    expect((hazard.band.maxY - hazard.band.minY) / (FIGHTER_SPEED * 0.8)).toBeLessThan(hazard.warningTicks / 4);
    expect(hazard.band.maxY - hazard.band.minY).toBeLessThan((ARENA_BOUNDS.maxY - ARENA_BOUNDS.minY) / 2);
    expect(Math.floor(7200 / hazard.periodTicks)).toBeGreaterThanOrEqual(2);
  });
});

describe.each(EVENT_ARENAS)('%s event damage', arena => {
  const hazard = hazardOf(arena);
  const warningStart = hazardWarningStart(hazard);
  const activeStart = hazardActiveStart(hazard);

  it('never hurts during the warning, then costs a fighter who stays exactly 20 HP', () => {
    const warned = run(fixture(arena), activeStart - warningStart);
    expect(warned.tick).toBe(activeStart - 1);
    expect(health(warned)).toEqual([100, 100]);
    const after = run(warned, hazard.activeTicks);
    expect(health(after)).toEqual([80, 100]);
    expect(health(run(after, 200))).toEqual([80, 100]);
    expect(after.events).toEqual([]);
  });

  it('spares a knocked down fighter and a protected one', () => {
    for (const spared of [{ downTicks: 1000 }, { protection: 1000 }]) {
      const state = fixture(arena);
      Object.assign(state.fighters[0]!, spared);
      state.tick = activeStart - 1;
      expect(health(run(state, hazard.activeTicks))).toEqual([100, 100]);
    }
  });

  it('can knock out, credits nobody and counts the death', () => {
    const state = fixture(arena, { mode: 'deathmatch' });
    state.tick = activeStart - 1;
    // Inside the Deathmatch zone, so only the event can do it.
    Object.assign(state.fighters[0]!, { x: 192, health: 1 });
    const next = step(state, []);
    expect(next.fighters[0]).toMatchObject({ health: 0, koTimer: 180, deaths: 1 });
    expect(next.fighters[1]!.frags).toBe(0);
    expect(next.events).toEqual([]);
  });

  it('continues a restored snapshot exactly like the original', () => {
    const state = fixture(arena);
    const restored = decodeStateSnapshot(encodeStateSnapshot({ version: 1, state })).state;
    const ticks = hazard.warningTicks + hazard.activeTicks + 5;
    expect(run(restored, ticks)).toEqual(run(state, ticks));
  });

  it('can be switched off, and then costs nothing', () => {
    const state = fixture(arena, { hazards: false });
    expect(state.hazards).toBe(false);
    expect(activeHazard(state)).toBeNull();
    expect(health(run(state, hazard.warningTicks + hazard.activeTicks))).toEqual([100, 100]);
  });
});

describe('switching arena events off', () => {
  it('stores only the switched-off value', () => {
    expect('hazards' in createState()).toBe(false);
    expect('hazards' in createState({ hazards: true })).toBe(false);
    expect(createState({ hazards: false }).hazards).toBe(false);
    expect(step(createState({ hazards: false }), []).hazards).toBe(false);
    expect(activeHazard(createState())).toEqual(ARENA_RULES.station.hazard);
  });

  it('crosses the wire only as false', () => {
    const state = createState({ ids: ['P1', 'P2'], phase: 'fighting', arena: 'kkauppa', hazards: false });
    const encoded = encodeStateSnapshot({ version: 1, state });
    expect(encoded).toContain('"hazards":false');
    expect(decodeStateSnapshot(encoded).state).toEqual(state);
    expect(encodeStateSnapshot({ version: 1, state: { ...state, hazards: undefined } })).not.toContain('hazards');
    for (const hazards of [true, null, 0, 'off']) {
      expect(() => parseStateSnapshot({ version: 1, state: { ...state, hazards } })).toThrow(/Malformed/);
    }
  });

  const join = (extra: string) => '{"version":1,"kind":"join-request","sequence":1,"playerIds":[],"autoSlot":true,' +
    `"roomConfig":{"mode":"score-brawl","arena":"mesku","playerCount":4,"durationMinutes":1,"botCount":2${extra}}}`;

  it('is a match option like items: written only when off, in the room and in the lobby', () => {
    expect(matchOptionsSetup({ hazards: true })).toEqual({});
    expect(matchOptionsSetup({ hazards: false })).toEqual({ hazards: false });
    for (const extra of ['', ',"hazards":false', ',"items":false,"hazards":false']) {
      expect(encodeClientEnvelope(decodeClientEnvelope(join(extra))), extra).toBe(join(extra));
    }
    for (const bad of [',"hazards":true', ',"hazards":0', ',"hazards":"off"']) {
      expect(() => decodeClientEnvelope(join(bad)), bad).toThrow();
    }
    const lobby = {
      version: 1, kind: 'lobby-state', requiredPlayerIds: ['P1', 'P2'], playerIds: ['P1'], readyPlayerIds: [],
      hostPlayerId: 'P1', mode: 'score-brawl', arena: 'mesku', durationMinutes: 1,
    };
    const decode = (value: object) => decodeWsServerMessage(JSON.stringify(value));
    expect(decode({ ...lobby, hazards: false })).toEqual({ ...lobby, hazards: false });
    for (const hazards of [true, null]) expect(() => decode({ ...lobby, hazards })).toThrow();
  });

  it('takes every READY back when the host changes it, and shows everyone the new value', () => {
    const session = new AuthoritativeWsSession({
      openingCountdown: false,
      onOutgoing: (target, message) => sent.push({ target, message: decodeWsServerMessage(JSON.stringify(message)) }),
    });
    const sent: Array<{ target: string | null; message: ReturnType<typeof decodeWsServerMessage> }> = [];
    const sequences = new Map<string, number>();
    const send = (id: string, body: object) => {
      sequences.set(id, (sequences.get(id) ?? 0) + 1);
      session.handleMessage(id, encodeClientEnvelope(
        { version: 1, sequence: sequences.get(id), ...body } as unknown as Parameters<typeof encodeClientEnvelope>[0]));
    };
    // Two of the four seats are bots: a room that the humans fill would start by itself.
    const room = { mode: 'score-brawl', arena: 'mesku', playerCount: 4, durationMinutes: 1, botCount: 2 };
    for (const id of ['host', 'guest']) session.addConnection(id);
    send('host', { kind: 'join-request', playerIds: [], autoSlot: true, roomConfig: room });
    send('guest', { kind: 'join-request', playerIds: [], autoSlot: true });
    /** What a connection last saw of the lobby: its own messages and the broadcasts. */
    const seen = (id: string) => [...sent].reverse()
      .find(({ target, message }) => message.kind === 'lobby-state' && (target === null || target === id))!
      .message as { readyPlayerIds: string[]; hazards?: false };
    const ready = () => { for (const id of ['host', 'guest']) send(id, { kind: 'ready-request' }); };
    const configure = (id: string, extra: object) =>
      send(id, { kind: 'room-config-request', roomConfig: { ...room, ...extra } });

    for (const [extra, hazards] of [[{ hazards: false }, false], [{}, undefined]] as const) {
      ready();
      for (const id of ['host', 'guest']) expect(seen(id).readyPlayerIds).toEqual(['P1', 'P2', 'P3', 'P4']);
      configure('host', extra);
      for (const id of ['host', 'guest']) {
        // Only the bots, who are always ready.
        expect(seen(id).readyPlayerIds, id).toEqual(['P3', 'P4']);
        expect(seen(id).hazards, id).toBe(hazards);
      }
      expect(session.snapshot().state.hazards).toBe(hazards);
    }
    // Asking for what is already chosen keeps READY, and only the host may change it.
    ready();
    configure('host', {});
    configure('guest', { hazards: false });
    expect(seen('guest').readyPlayerIds).toEqual(['P1', 'P2', 'P3', 'P4']);
    expect(seen('guest').hazards).toBeUndefined();
    expect(session.snapshot().state.hazards).toBeUndefined();
  });

  it('is chosen by the room host and taken into the match', () => {
    for (const extra of ['', ',"hazards":false']) {
      const session = new AuthoritativeWsSession({ openingCountdown: false });
      session.addConnection('host');
      session.handleMessage('host', join(extra));
      const off = extra !== '';
      expect(session.snapshot().state.hazards).toBe(off ? false : undefined);
      session.handleMessage('host', '{"version":1,"kind":"ready-request","sequence":2}');
      session.addConnection('guest');
      session.handleMessage('guest', '{"version":1,"kind":"join-request","sequence":1,"playerIds":[],"autoSlot":true}');
      session.handleMessage('guest', '{"version":1,"kind":"ready-request","sequence":2}');
      expect(session.phase).not.toBe('running');
      session.handleMessage('host', '{"version":1,"kind":"start-request","sequence":3}');
      expect(session.phase).toBe('running');
      expect(session.snapshot().state.arena).toBe('mesku');
      expect(session.snapshot().state.hazards).toBe(off ? false : undefined);
    }
  });
});

describe('bots and arena events', () => {
  const ids = ['P1', 'P2', 'P3', 'P4'];
  const seeds = [1, 7, 42, 1234, 99];

  it.each(EVENT_ARENAS)('%s: every bot is out of the band before it hurts', arena => {
    const hazard = hazardOf(arena);
    for (const seed of seeds) {
      let state = createState({ ids, phase: 'fighting', ...arenaSetup(arena) });
      state.tick = hazardWarningStart(hazard);
      // All of them start in the middle of the band.
      state.fighters.forEach((fighter, i) => Object.assign(fighter, { x: 60 + i * 80, y: middle(hazard) }));
      while (state.tick < hazardActiveStart(hazard)) state = step(state, botInputs(state, ids, seed));
      for (const fighter of state.fighters) {
        if (fighter.downTicks || fighter.koTimer) continue;
        expect(isInsideHazardBand(fighter.y, hazard.band), `seed ${seed} ${fighter.id} at ${fighter.y}`).toBe(false);
      }
    }
  });

  it.each(EVENT_ARENAS)('%s: bots ignore the band when events are off', arena => {
    const state = createState({ ids, phase: 'fighting', ...arenaSetup(arena), hazards: false });
    state.tick = hazardActiveStart(hazardOf(arena));
    expect(botDanger(state, botProfile(state, 'P1', 1)).band).toBeUndefined();
  });

  it.each(EVENT_ARENAS)('%s: whole bot matches lose little health to the event', arena => {
    const hazard = hazardOf(arena);
    let damage = 0;
    let exposures = 0;
    for (const seed of seeds) {
      let state = createState({ ids, phase: 'fighting', ...arenaSetup(arena) });
      while (state.phase === 'fighting') {
        const before = state;
        state = step(state, botInputs(state, ids, seed));
        const now = state.tick;
        if (now % hazard.periodTicks === hazardActiveStart(hazard)) exposures += ids.length;
        if (!isHazardDamageTick(now, hazard)) continue;
        state.fighters.forEach((fighter, i) => {
          if (fighter.protection || fighter.downTicks || before.fighters[i]!.koTimer) return;
          if (isInsideHazardBand(fighter.y, hazard.band)) damage += hazard.damagePerTick;
        });
      }
    }
    expect(exposures).toBeGreaterThan(0);
    // Standing still costs 20 HP per event; bots lose under an eighth of that.
    expect(damage / exposures).toBeLessThan(2.5);
  });
});
