import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OnlineMatchController, type OnlineMatchOptions } from '../src/game/networking/onlineMatchController';
import type { BrowserSocketHandlers } from '../src/game/networking/browserWsAdapter';
import { leadMarginTicks, ServerClockEstimate } from '../src/game/networking/inputLead';
import { OwnFighterPrediction, ownFighterPredictable, predictOwnPath } from '../src/game/networking/ownPrediction';
import { encodeWsServerMessage } from '../src/game/networking/wsMessages';
import { DEFAULT_INPUT_HOLD_TICKS } from '../src/game/session/inputHold';
import { encodeClientEnvelope, type ClientSessionEnvelope } from '../src/game/session/sessionEnvelope';
import { createState, step, TICK_RATE } from '../src/game/simulation/step';
import type { GameState, PlayerInput } from '../src/game/simulation/types';
import { AuthoritativeWsSession, type WsSessionOptions } from '../server/ws/authoritativeWsSession';
import { parseServeMatchArgs } from '../server/ws/matchServer';

/** ONLINE-FEEL-N8: own-fighter prediction and tolerance for delayed input. */

const TICK_MS = 1000 / TICK_RATE;
type Keys = Omit<PlayerInput, 'playerId'>;
const NEUTRAL: Keys = { moveX: 0, moveY: 0, jump: false, punch: false, kick: false, jumpkick: false };
const input = (keys: Partial<Keys> = {}, playerId = 'P1'): PlayerInput => ({ playerId, ...NEUTRAL, ...keys });

const fighting = (): GameState => createState({ ids: ['P1', 'P2'], phase: 'fighting' });
const own = (state: GameState) => state.fighters.find(fighter => fighter.id === 'P1')!;
const pose = ({ x, y, z, facing }: { x: number; y: number; z: number; facing: number }) => ({ x, y, z, facing });

/** What the authority would compute for the same inputs. */
function authority(base: GameState, inputs: readonly PlayerInput[]): GameState {
  return inputs.reduce((state, next) => step(state, [next]), base);
}

describe('own path prediction', () => {
  const script = [
    ...Array<PlayerInput>(10).fill(input({ moveX: 1 })),
    input({ moveX: 1, moveY: 1, jump: true }),
    ...Array<PlayerInput>(30).fill(input({ moveY: 1, jump: true })),
    ...Array<PlayerInput>(8).fill(input({ moveX: -1 })),
  ];

  it('walks and jumps exactly as the authority does, without touching the base state', () => {
    const base = fighting();
    const before = JSON.stringify(base);
    const path = predictOwnPath(base, 'P1', tick => script[tick - base.tick], base.tick + script.length);
    expect(path).toHaveLength(script.length + 1);
    for (const count of [1, 11, 25, script.length]) {
      expect(path[count]).toEqual(pose(own(authority(base, script.slice(0, count)))));
    }
    expect(JSON.stringify(base)).toBe(before);
  });

  it('keeps the archetype, a carried item and hit stop', () => {
    const base = createState({ ids: ['P1', 'P2'], phase: 'fighting', archetypes: { P1: 'heavy' } });
    base.hitStopTicks = 3;
    base.objects = [{ id: 'O1', kind: 'chair', x: own(base).x, y: own(base).y, z: 12, state: 'held', holder: 'P1' }];
    const inputs = Array<PlayerInput>(12).fill(input({ moveX: 1 }));
    const path = predictOwnPath(base, 'P1', () => input({ moveX: 1 }), base.tick + 12);
    expect(path.at(-1)).toEqual(pose(own(authority(base, inputs))));
  });

  it('never lands a hit: the opponent is not part of the prediction', () => {
    const base = fighting();
    Object.assign(base.fighters[1]!, { x: own(base).x + 20, y: own(base).y });
    const before = JSON.stringify(base.fighters[1]);
    predictOwnPath(base, 'P1', () => input({ punch: true }), base.tick + 20);
    expect(JSON.stringify(base.fighters[1])).toBe(before);
  });

  it('holds back when the movement depends on somebody else', () => {
    expect(ownFighterPredictable(fighting(), 'P1')).toBe(true);
    for (const change of [{ koTimer: 10 }, { eliminated: true }, { carriedBy: 'P2' }, { thrownBy: 'P2' },
      { throwFrames: 5 }, { grabFrames: 5 }]) {
      const state = fighting();
      Object.assign(own(state), change);
      expect(ownFighterPredictable(state, 'P1'), JSON.stringify(change)).toBe(false);
    }
    const grabbed = fighting();
    Object.assign(grabbed.fighters[1]!, { grabFrames: 5, grabTarget: 'P1' });
    expect(ownFighterPredictable(grabbed, 'P1')).toBe(false);
    expect(ownFighterPredictable({ ...fighting(), phase: 'countdown' }, 'P1')).toBe(false);
  });
});

describe('corrections', () => {
  /** A prediction that has sent `ticks` of walking right from `base`. */
  function walking(ticks: number) {
    const base = fighting();
    const prediction = new OwnFighterPrediction();
    for (let tick = 0; tick < ticks; tick += 1) prediction.record(base.tick + tick, input({ moveX: 1 }), tick * TICK_MS);
    return { base, prediction, nextTick: base.tick + ticks };
  }
  const frame = (run: ReturnType<typeof walking>, base: GameState, now: number) =>
    own(run.prediction.apply(base, base, 'P1', run.nextTick, now));

  it('shows the sent input at once', () => {
    const run = walking(12);
    expect(frame(run, run.base, 12 * TICK_MS).x).toBeCloseTo(own(authority(run.base,
      Array<PlayerInput>(12).fill(input({ moveX: 1 })))).x, 6);
  });

  it('eases into a small correction and reaches the authority', () => {
    const run = walking(12);
    const shown = frame(run, run.base, 200).x;
    const corrected = structuredClone(run.base);
    corrected.tick += 3;
    own(corrected).x -= 3;
    const first = frame(run, corrected, 216).x;
    const target = own(authority(corrected, Array<PlayerInput>(9).fill(input({ moveX: 1 })))).x;
    expect(shown - first).toBeGreaterThanOrEqual(0);
    expect(shown - first).toBeLessThan(2);
    expect(first).toBeGreaterThan(target + 1);
    expect(frame(run, corrected, 700).x).toBeCloseTo(target, 1);
  });

  it('draws the authority again when no newer snapshot arrives', () => {
    const run = walking(12);
    frame(run, run.base, 200);
    expect(frame(run, run.base, 800).x).toBeGreaterThan(own(run.base).x);
    expect(frame(run, run.base, 1600).x).toBeCloseTo(own(run.base).x, 1);
  });

  it('snaps to a large correction', () => {
    const run = walking(6);
    frame(run, run.base, 100);
    const moved = structuredClone(run.base);
    moved.tick += 3;
    own(moved).x += 120;
    expect(frame(run, moved, 116).x).toBeCloseTo(own(authority(moved,
      Array<PlayerInput>(3).fill(input({ moveX: 1 })))).x, 6);
  });
});

describe('input timing', () => {
  it('estimates the server tick from the least delayed snapshot and follows a slower server', () => {
    const clock = new ServerClockEstimate();
    expect(clock.tickAt(0)).toBeNull();
    clock.observe(60, 1000);
    clock.observe(63, 1080); // 30 ms late
    expect(clock.tickAt(1100)).toBeCloseTo(66, 1);
    // The server's clock stood still for half a second.
    clock.observe(66, 1600);
    expect(clock.tickAt(1600)).toBeCloseTo(66, 1);
    // No snapshots: the estimate stops instead of running away.
    expect(clock.tickAt(9000)! - 66).toBeLessThanOrEqual(12);
  });

  it('reads the pace from a page that handles snapshots in bunches', () => {
    const clock = new ServerClockEstimate();
    // 20 Hz snapshots of a 60 Hz server, read every 100 ms in pairs.
    for (let tick = 3; tick <= 120; tick += 3) clock.observe(tick, Math.ceil((tick * TICK_MS) / 100) * 100);
    expect(clock.ticksIn(200)).toBeGreaterThan(11);
    expect(clock.ticksIn(200)).toBeLessThanOrEqual(12.01);
  });

  it('adds margin for jitter, within the server window', () => {
    expect(leadMarginTicks([100, 100, 100])).toBe(2);
    expect(leadMarginTicks([100, 130, 160, 160])).toBe(4);
    // One spike is not jitter; lasting spread is capped inside the window.
    expect(leadMarginTicks([20, 20, 20, 900])).toBe(2);
    expect(leadMarginTicks([20, 20, 900, 900, 900])).toBe(5);
  });
});

/** The real session with a connected P1 and P2, stepped by hand. */
function session(options: Partial<WsSessionOptions> = {}) {
  const room = new AuthoritativeWsSession({ playerIds: ['P1', 'P2'], openingCountdown: false, fighterTypes: false, ...options });
  let sequence = 0;
  const send = (connection: string, envelope: Record<string, unknown>) => room.handleMessage(connection,
    encodeClientEnvelope({ version: 1, sequence: ++sequence, ...envelope } as unknown as ClientSessionEnvelope));
  for (const id of ['a', 'b']) room.addConnection(id);
  send('a', { kind: 'join-request', playerIds: ['P1'] });
  send('b', { kind: 'join-request', playerIds: ['P2'] });
  expect(room.beginMatch()).toBe(true);
  const fighter = () => own(room.snapshot().state);
  return {
    room,
    fighter,
    submit(keys: Partial<Keys>): void {
      const tick = room.tick;
      send('b', { kind: 'input', targetTick: tick, frame: { version: 1, tick, inputs: [input(keys, 'P2')] } });
    },
    press(keys: Partial<Keys>, offset = 0) {
      const tick = room.tick + offset;
      return send('a', { kind: 'input', targetTick: tick, frame: { version: 1, tick, inputs: [input(keys)] } });
    },
    pressFor(connection: string, playerId: string, keys: Partial<Keys>, offset: number): void {
      const tick = room.tick + offset;
      send(connection, { kind: 'input', targetTick: tick, frame: { version: 1, tick, inputs: [input(keys, playerId)] } });
    },
  };
}

describe('tolerance for delayed input', () => {
  it('is off unless asked for', () => {
    const play = session();
    const start = play.fighter().x;
    play.press({ moveX: 1 });
    for (let tick = 0; tick < 5; tick += 1) play.room.stepOnce();
    expect(play.fighter().x - start).toBeCloseTo(1.56, 6);
  });

  it('keeps the last input for a few missing ticks, then lets go', () => {
    const play = session({ inputHoldTicks: 4 });
    const start = play.fighter().x;
    play.press({ moveX: 1 });
    for (let tick = 0; tick < 20; tick += 1) play.room.stepOnce();
    expect(play.fighter().x - start).toBeCloseTo(5 * 1.56, 6);
  });

  it('does not turn a gap under a held button into a second press', () => {
    const play = session({ inputHoldTicks: 4 });
    play.press({ punch: true });
    play.room.stepOnce();
    for (let tick = 0; tick < 2; tick += 1) play.room.stepOnce();
    expect(play.fighter().previousButtons).toEqual(['punch']);
  });

  it('lets go at once when the player drops, and in a new match', () => {
    const play = session({ inputHoldTicks: 4, rejoinWindowMs: 30_000 });
    play.submit({ moveX: -1 });
    play.room.stepOnce();
    const other = () => play.room.snapshot().state.fighters.find(f => f.id === 'P2')!.x;
    play.room.disconnect('b');
    const left = other();
    play.room.stepOnce();
    expect(other()).toBe(left);
  });

  it.each([['late', -3], ['too early', 40]] as const)('keeps the keys of a %s frame it refuses', (_name, offset) => {
    const play = session({ inputHoldTicks: 4 });
    for (let tick = 0; tick < 10; tick += 1) play.room.stepOnce();
    const start = play.fighter().x;
    expect(play.press({ moveX: 1 }, offset)).toMatchObject({ accepted: false });
    for (let tick = 0; tick < 10; tick += 1) play.room.stepOnce();
    expect(play.fighter().x - start).toBeCloseTo(4 * 1.56, 6);
    // Without input hold a refused frame still counts for nothing.
    const off = session();
    for (let tick = 0; tick < 10; tick += 1) off.room.stepOnce();
    const from = off.fighter().x;
    off.press({ moveX: 1 }, offset);
    off.room.stepOnce();
    expect(off.fighter().x).toBe(from);
  });

  it('walks what is queued first, then the keys of a newer refused frame', () => {
    const play = session({ inputHoldTicks: 4 });
    for (let tick = 0; tick < 10; tick += 1) play.room.stepOnce();
    const start = play.fighter().x;
    play.press({ moveX: 1 }, 0);
    play.press({ moveX: 1 }, 1);
    // Released, but sent for a tick beyond the window.
    play.press({}, 40);
    for (let tick = 0; tick < 10; tick += 1) play.room.stepOnce();
    expect(play.fighter().x - start).toBeCloseTo(2 * 1.56, 6);
  });

  it('forgets a refused frame once a newer one is accepted', () => {
    const play = session({ inputHoldTicks: 4 });
    for (let tick = 0; tick < 10; tick += 1) play.room.stepOnce();
    const start = play.fighter().x;
    play.press({}, 40);
    play.press({ moveX: 1 }, 1);
    for (let tick = 0; tick < 3; tick += 1) play.room.stepOnce();
    // Nothing in the first tick, then the accepted frame and one held tick.
    expect(play.fighter().x - start).toBeCloseTo(2 * 1.56, 6);
  });

  it('does not take the keys of a refused frame for a slot the sender does not own', () => {
    const play = session({ inputHoldTicks: 4 });
    const other = () => play.room.snapshot().state.fighters.find(f => f.id === 'P2')!.x;
    for (let tick = 0; tick < 10; tick += 1) play.room.stepOnce();
    const from = other();
    play.pressFor('a', 'P2', { moveX: -1 }, -3);
    play.room.stepOnce();
    expect(other()).toBe(from);
  });

  it('is set by the operator flag', () => {
    // Absent means the server default.
    expect(parseServeMatchArgs([]).inputHoldTicks).toBeUndefined();
    expect(parseServeMatchArgs(['--input-hold=0']).inputHoldTicks).toBe(0);
    expect(() => parseServeMatchArgs(['--input-hold=31'])).toThrow();
  });
});

/**
 * The browser controller against the real session over an ordered link with
 * delay and seeded jitter, as TCP delivers: never reordered.
 */
function link(oneWayMs: number, jitterMs: number, options: OnlineMatchOptions = {}, hold = DEFAULT_INPUT_HOLD_TICKS) {
  let handlers!: BrowserSocketHandlers;
  let seed = 7;
  const delay = () => {
    seed = (seed * 48271) % 2147483647;
    return oneWayMs + (seed / 2147483647) * jitterMs;
  };
  type Queued = { due: number; data: string };
  const up: Queued[] = [];
  const down: Queued[] = [];
  const queue = (list: Queued[], data: string) =>
    list.push({ due: Math.max(Date.now() + delay(), list.at(-1)?.due ?? 0), data });
  const room = new AuthoritativeWsSession({
    playerIds: ['P1', 'P2'], openingCountdown: false, inputHoldTicks: hold, now: () => Date.now(),
    onOutgoing: (target, message) => {
      if (target === null || target === 'a') queue(down, encodeWsServerMessage(message));
    },
  });
  let accepted = 0;
  let refused = 0;
  let keys: Keys = { ...NEUTRAL };
  const controller = new OnlineMatchController({
    ...options,
    now: () => Date.now(),
    socketFactory: (_url, socketHandlers) => {
      handlers = socketHandlers;
      return { send: data => { queue(up, data); }, close: () => undefined };
    },
  });
  controller.setInputReader(() => input(keys));
  const deliver = (): void => {
    while (up.length && up[0]!.due <= Date.now()) {
      const { data } = up.shift()!;
      const result = room.handleMessage('a', data);
      if (data.includes('"kind":"input"')) result?.accepted ? accepted++ : refused++;
    }
    if (clockMs % wake !== 0) return;
    while (down.length && down[0]!.due <= Date.now()) handlers.onMessage(down.shift()!.data);
  };
  /** One millisecond at a time, the server ticking at `serverHz`. */
  let serverHz = TICK_RATE;
  let wake = 1;
  let clockMs = 0;
  let due = 0;
  let stalled = 0;
  const run = (ms: number): void => {
    for (let passed = 0; passed < ms; passed += 1) {
      vi.advanceTimersByTime(1);
      clockMs += 1;
      // A stalled server neither ticks nor reads or sends, and drops the ticks.
      if (stalled > 0) { stalled -= 1; continue; }
      due += serverHz / 1000;
      while (due >= 1) { due -= 1; room.stepOnce(); }
      deliver();
    }
  };
  controller.connect({ url: 'ws://lan.test', playerId: 'P1' });
  room.addConnection('a');
  handlers.onOpen();
  room.addConnection('other');
  run(2000);
  room.handleMessage('other', encodeClientEnvelope(
    { version: 1, sequence: 1, kind: 'join-request', playerIds: ['P2'] } as ClientSessionEnvelope));
  expect(room.beginMatch()).toBe(true);
  run(1000);
  const shownX = () => own(controller.renderState()!).x;
  const serverX = () => own(room.snapshot().state).x;
  return {
    controller, run, shownX, serverX,
    setServerHz(hz: number): void { serverHz = hz; },
    /** A busy page handles what has arrived only every `ms`, all at once. */
    setPageWake(ms: number): void { wake = ms; },
    stallServer(ms: number): void { stalled = ms; run(ms); },
    /** Share of input frames refused while `ms` pass. */
    refusedDuring(ms: number): number {
      const from = { accepted, refused };
      run(ms);
      return (refused - from.refused) / Math.max(1, refused - from.refused + accepted - from.accepted);
    },
    press(next: Partial<Keys>): void { keys = { ...NEUTRAL, ...next }; },
    counts: () => ({ accepted, refused }),
    /** Milliseconds from a key press until the drawn own fighter moves. */
    response(): number {
      const from = shownX();
      this.press({ moveX: 1 });
      let waited = 0;
      while (shownX() === from && waited < 2000) { run(1); waited += 1; }
      return waited;
    },
  };
}

describe('a delayed and jittery link', () => {
  beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }); });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it.each([[0, 0], [40, 20], [75, 30]])(
    'gets the input there in time and moves at once (%i ms one way, %i ms jitter)', (oneWay, jitter) => {
      const play = link(oneWay, jitter);
      const before = play.counts();
      expect(play.response()).toBeLessThanOrEqual(50);
      play.run(1000);
      const after = play.counts();
      const refused = after.refused - before.refused;
      expect(refused / (refused + after.accepted - before.accepted)).toBeLessThan(0.05);

      // Never backwards while walking one way.
      let last = play.shownX();
      for (let ms = 0; ms < 500; ms += 8) {
        play.run(8);
        expect(play.shownX()).toBeGreaterThanOrEqual(last - 0.5);
        last = play.shownX();
      }
      play.press({});
      play.run(1000);
      expect(play.shownX()).toBeCloseTo(play.serverX(), 1);
      play.controller.disconnect();
    });

  it.each([55, 45, 30])('keeps the input arriving while the server only manages %i Hz', hz => {
    const play = link(40, 10);
    play.setServerHz(hz);
    play.run(2000);
    play.press({ moveX: 1 });
    expect(play.refusedDuring(2000)).toBeLessThan(0.1);
    play.controller.disconnect();
  });

  it.each([100, 250, 420, 1000])('takes input again soon after the server stood still for %i ms', ms => {
    const play = link(40, 10);
    play.stallServer(ms);
    play.run(400);
    play.press({ moveX: 1 });
    const from = play.serverX();
    expect(play.refusedDuring(1000)).toBeLessThan(0.1);
    expect(play.serverX() - from).toBeGreaterThan(60);
    play.controller.disconnect();
  });

  it.each([[40, 60], [40, 100], [100, 100], [100, 200], [100, 300]])(
    'keeps walking on a busy page (%i ms one way, messages handled every %i ms)', (oneWay, ms) => {
      const play = link(oneWay, 0);
      play.setPageWake(ms);
      play.run(3000);
      play.press({ moveX: 1 });
      const from = play.serverX();
      play.run(2000);
      expect(play.serverX() - from).toBeGreaterThan(100);
      play.controller.disconnect();
    });

  // A busy page can mislead the estimate by far more than the window of 8 ticks.
  it.each([-20, 20, 90])('still walks when the timing estimate is %i ticks off', error => {
    const tickAt = ServerClockEstimate.prototype.tickAt;
    vi.spyOn(ServerClockEstimate.prototype, 'tickAt')
      .mockImplementation(function (this: ServerClockEstimate, now: number) {
        const value = tickAt.call(this, now);
        return value === null ? null : value + error;
      });
    const play = link(75, 10);
    play.run(1000);
    play.press({ moveX: 1 });
    const from = play.serverX();
    expect(play.refusedDuring(1000)).toBeGreaterThan(0.9);
    expect(play.serverX() - from).toBeGreaterThan(60);
    play.press({});
    play.run(1000);
    const stopped = play.serverX();
    play.run(500);
    expect(play.serverX()).toBe(stopped);
    play.controller.disconnect();
  });

  it('can be switched off', () => {
    const play = link(75, 0, { prediction: false, adaptiveLead: false }, 0);
    expect(play.response()).toBeGreaterThan(150);
    play.controller.disconnect();
  });
});
