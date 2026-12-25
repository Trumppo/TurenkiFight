import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OnlineMatchController, type OnlineMatchOptions } from '../src/game/networking/onlineMatchController';
import type { BrowserSocketHandlers } from '../src/game/networking/browserWsAdapter';
import { diagnosticsLines, NetDiagnostics, type MatchMeta } from '../src/game/networking/netDiagnostics';
import { ServerClockEstimate } from '../src/game/networking/inputLead';
import { OwnFighterPrediction } from '../src/game/networking/ownPrediction';
import { encodeWsServerMessage } from '../src/game/networking/wsMessages';
import { DEFAULT_INPUT_HOLD_TICKS } from '../src/game/session/inputHold';
import { encodeClientEnvelope, type ClientSessionEnvelope } from '../src/game/session/sessionEnvelope';
import { createState, TICK_RATE } from '../src/game/simulation/step';
import type { PlayerInput } from '../src/game/simulation/types';
import { AuthoritativeWsSession } from '../server/ws/authoritativeWsSession';

/** LAN-DIAGNOSTICS: what a two-computer test records, and what it must not. */

const META: MatchMeta = {
  slot: 'P1', host: true, mode: 'score-brawl', arena: 'station', players: 2, bots: 0,
  snapshotHz: 20, tickRate: 60, prediction: true, adaptiveLead: true,
};
const input = (keys: Partial<PlayerInput> = {}): PlayerInput =>
  ({ playerId: 'P1', moveX: 0, moveY: 0, jump: false, punch: false, kick: false, jumpkick: false, ...keys });

describe('collector', () => {
  it('has nothing to say before a match', () => {
    const diagnostics = new NetDiagnostics();
    expect(diagnostics.export(0).matches).toEqual([]);
    expect(diagnostics.live(0)).toMatchObject({ rttMs: null, serverTickHz: null, snapshotIntervalMs: null, fps: null });
    expect(diagnosticsLines(diagnostics.live(0)).join('\n')).toContain('—');
  });

  it('does not read the server pace from a moment', () => {
    const diagnostics = new NetDiagnostics();
    diagnostics.start(META, 0);
    // Two snapshots a busy page reads back to back.
    diagnostics.snapshot(3, 100);
    diagnostics.snapshot(6, 101);
    expect(diagnostics.live(101).serverTickHz).toBeNull();
    for (let index = 2; index <= 24; index += 1) diagnostics.snapshot(3 * index + 3, 101 + 50 * index);
    expect(diagnostics.live(1301).serverTickHz).toBeCloseTo(60, 0);
  });

  it('summarises round trips, snapshot gaps, tick rate, inputs, corrections and frames', () => {
    const diagnostics = new NetDiagnostics(() => '2026-12-25T12:00:00.000Z');
    diagnostics.start(META, 1000);
    for (const rtt of [10, 14, 10, 30]) diagnostics.rtt(rtt, 1100);
    // Snapshots every 50 ms, three ticks each; once the server stands still for 300 ms.
    for (let index = 0; index <= 60; index += 1) diagnostics.snapshot(3 * index, 1000 + 50 * index);
    for (let index = 0; index <= 40; index += 1) diagnostics.snapshot(183 + 3 * index, 4300 + 50 * index);
    for (const lead of [4, 5, 6]) diagnostics.inputSent(lead, 1200);
    for (const code of ['late-tick', 'late-tick', 'future-tick', 'duplicate-input']) diagnostics.refused(code);
    diagnostics.skipped(7);
    diagnostics.correction(2, false);
    diagnostics.correction(60, true);
    // 60 frames a second for two seconds, one slow frame, one hidden tab.
    let at = 1000;
    for (let frame = 0; frame < 120; frame += 1) diagnostics.frame(at += 1000 / 60);
    diagnostics.frame(at += 80);
    diagnostics.frame(at += 5000);
    diagnostics.end('ended', 11_000);

    const [match] = diagnostics.export(20_000).matches;
    expect(match).toMatchObject({
      result: 'ended', slot: 'P1', host: true, mode: 'score-brawl', arena: 'station', players: 2, bots: 0,
      snapshotHz: 20, tickRate: 60, prediction: true, adaptiveLead: true,
      startedAt: '2026-12-25T12:00:00.000Z', durationSec: 10,
      rttMs: { samples: 4, min: 10, avg: 16, p50: 10, p95: 30, max: 30 },
      // (4 + 4 + 20) / 3
      jitterMs: 9.3,
      snapshotIntervalMs: { samples: 101, p50: 50, p95: 50, max: 300 },
      snapshotGapsOver200ms: 1,
      inputLeadTicks: { samples: 3, avg: 5, max: 6 },
      inputs: { sent: 3, late: 2, early: 1, otherRefused: 1, skippedTicks: 7 },
      corrections: { count: 2, avgPx: 31, maxPx: 60, snaps: 1 },
      frames: { slowOver50ms: 1, gapsOver1s: 1 },
    });
    // The 2 s window that holds the hole is slower than the whole match.
    expect(match!.serverTickHz!.avg).toBeCloseTo(57.2, 1);
    expect(match!.serverTickHz!.min).toBeLessThan(58);
    expect(match!.frames.avgFps).toBeGreaterThan(55);
  });

  it('keeps earlier matches and reports the running one as ongoing', () => {
    const diagnostics = new NetDiagnostics();
    for (const tick of [0, 1]) {
      diagnostics.start(META, tick * 1000);
      diagnostics.snapshot(3, tick * 1000);
      diagnostics.snapshot(6, tick * 1000 + 50);
      if (tick === 0) diagnostics.end('ended', 500);
    }
    expect(diagnostics.export(3000).matches.map(match => match.result)).toEqual(['ended', 'ongoing']);
    // A second export does not change the first.
    expect(diagnostics.export(3000).matches).toHaveLength(2);
    diagnostics.end('left', 4000);
    diagnostics.end('connection-lost', 5000);
    expect(diagnostics.export(6000).matches.map(match => match.result)).toEqual(['ended', 'left']);
  });

  it('drops a match it only saw the end of', () => {
    const diagnostics = new NetDiagnostics();
    diagnostics.start(META, 0);
    diagnostics.snapshot(900, 0);
    diagnostics.end('ended', 1);
    expect(diagnostics.export(2).matches).toEqual([]);
  });

  it('refuses free text where only a slot or an id belongs', () => {
    const diagnostics = new NetDiagnostics();
    diagnostics.start({ ...META, slot: 'Matti', mode: 'ws://10.0.0.1', arena: 'Matti M' }, 0);
    diagnostics.snapshot(3, 0);
    diagnostics.snapshot(6, 50);
    expect(diagnostics.export(1).matches[0]).toMatchObject({ slot: null, mode: null, arena: null });
  });
});

describe('prediction corrections', () => {
  it('reports a disagreement with the server, and a snap', () => {
    const seen: Array<{ px: number; snapped: boolean }> = [];
    const prediction = new OwnFighterPrediction((px, snapped) => seen.push({ px, snapped }));
    const base = createState({ ids: ['P1', 'P2'], phase: 'fighting' });
    for (let tick = 0; tick < 12; tick += 1) prediction.record(base.tick + tick, input({ moveX: 1 }), tick);
    const draw = (state: typeof base, now: number) => prediction.apply(state, state, 'P1', base.tick + 12, now);
    draw(base, 200);
    const agreed = structuredClone(base);
    agreed.tick += 3;
    agreed.fighters[0]!.x += 3 * 1.56;
    draw(agreed, 216);
    expect(seen).toEqual([]);
    const off = structuredClone(agreed);
    off.tick += 3;
    off.fighters[0]!.x += 3 * 1.56 - 6;
    draw(off, 232);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.px).toBeCloseTo(6, 0);
    expect(seen[0]!.snapped).toBe(false);
    const far = structuredClone(off);
    far.tick += 3;
    far.fighters[0]!.x += 200;
    draw(far, 248);
    expect(seen.at(-1)!.snapped).toBe(true);
  });
});

/** The controller against the real session over a delayed ordered link. */
function link(oneWayMs: number, options: OnlineMatchOptions = {}, guest = false) {
  let handlers!: BrowserSocketHandlers;
  const up: { due: number; data: string }[] = [];
  const down: { due: number; data: string }[] = [];
  let connection = 'a';
  const room = new AuthoritativeWsSession({
    playerIds: ['P1', 'P2'], roomCode: 'SECRET1', openingCountdown: false, rejoinWindowMs: 30_000,
    inputHoldTicks: DEFAULT_INPUT_HOLD_TICKS, now: () => Date.now(),
    onOutgoing: (target, message) => {
      if (target === null || target === connection) down.push({ due: Date.now() + oneWayMs, data: encodeWsServerMessage(message) });
    },
  });
  const controller = new OnlineMatchController({
    ...options,
    rejoinToken: 'f'.repeat(32),
    now: () => Date.now(),
    socketFactory: (_url, socketHandlers) => {
      handlers = socketHandlers;
      return { send: data => { up.push({ due: Date.now() + oneWayMs, data }); }, close: () => undefined };
    },
  });
  controller.setIdentity({ name: 'Salanimi' });
  controller.setInputReader(() => input({ moveX: 1 }));
  let serverHz = TICK_RATE;
  let due = 0;
  const run = (ms: number): void => {
    for (let passed = 0; passed < ms; passed += 1) {
      vi.advanceTimersByTime(1);
      due += serverHz / 1000;
      while (due >= 1) { due -= 1; room.stepOnce(); }
      while (up.length && up[0]!.due <= Date.now()) room.handleMessage(connection, up.shift()!.data);
      while (down.length && down[0]!.due <= Date.now()) handlers.onMessage(down.shift()!.data);
      if (passed % 16 === 0) controller.renderState();
    }
  };
  const joinOther = (): void => {
    room.addConnection('other');
    room.handleMessage('other', encodeClientEnvelope(
      { version: 1, sequence: 1, kind: 'join-request', playerIds: ['P2'], roomCode: 'SECRET1' } as ClientSessionEnvelope));
  };
  // Whoever joins first is the host, and a host who drops takes the room along.
  if (guest) joinOther();
  controller.connect({ url: 'ws://192.168.77.66:8787', playerId: 'P1', roomCode: 'SECRET1' });
  room.addConnection('a');
  handlers.onOpen();
  run(1000);
  if (!guest) joinOther();
  expect(room.beginMatch()).toBe(true);
  return {
    controller, room, run,
    setServerHz(hz: number): void { serverHz = hz; },
    last: () => controller.diagnostics.export(Date.now()).matches.at(-1)!,
    close: () => handlers.onClose(),
    /** The connection drops and the same page joins again mid-match. */
    rejoin(): void {
      handlers.onClose();
      room.disconnect(connection);
      up.length = 0;
      down.length = 0;
      connection = 'a2';
      controller.connect({ url: 'ws://192.168.77.66:8787', playerId: 'P1', roomCode: 'SECRET1' });
      room.addConnection(connection);
      handlers.onOpen();
    },
  };
}

describe('the online controller', () => {
  beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }); });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('measures the link it plays over', () => {
    const play = link(40);
    play.run(4000);
    const match = play.last();
    expect(match).toMatchObject({
      result: 'ongoing', slot: 'P1', host: true, mode: 'score-brawl', arena: 'station', players: 2, bots: 0,
      snapshotHz: 20, prediction: true, adaptiveLead: true,
    });
    expect(match.rttMs!.p50).toBeGreaterThanOrEqual(80);
    expect(match.rttMs!.p50).toBeLessThanOrEqual(85);
    expect(match.jitterMs).toBeLessThan(3);
    expect(match.snapshotIntervalMs!.p50).toBeCloseTo(50, -1);
    expect(match.serverTickHz!.avg).toBeCloseTo(60, 0);
    expect(match.inputs.sent).toBeGreaterThan(200);
    // Only the frames sent before the first snapshot of the match may miss their tick.
    expect(match.inputs.late + match.inputs.early).toBeLessThan(10);
    // Far enough ahead of the latest snapshot to cross an 80 ms round trip.
    expect(match.inputLeadTicks!.avg).toBeGreaterThan(5);
    const live = play.controller.diagnostics.live(Date.now());
    expect(live.rttMs).toBeGreaterThanOrEqual(80);
    expect(live.serverTickHz).toBeCloseTo(60, 0);
    expect(live.sent).toBe(match.inputs.sent);
    play.controller.disconnect();
  });

  it('notices a server that ticks slowly', () => {
    const play = link(5);
    play.setServerHz(30);
    play.run(4000);
    expect(play.last().serverTickHz!.avg).toBeCloseTo(30, 0);
    play.controller.disconnect();
  });

  it.each([[-30, 'late'], [60, 'early']] as const)('counts refused input when the timing is %i ticks off', (error, kind) => {
    const tickAt = ServerClockEstimate.prototype.tickAt;
    vi.spyOn(ServerClockEstimate.prototype, 'tickAt')
      .mockImplementation(function (this: ServerClockEstimate, now: number) {
        const value = tickAt.call(this, now);
        return value === null ? null : value + error;
      });
    const play = link(40);
    play.run(3000);
    expect(play.last().inputs[kind]).toBeGreaterThan(50);
    play.controller.disconnect();
  });

  it('keeps the summary after leaving and after a lost connection', () => {
    const left = link(5);
    left.run(2000);
    left.controller.disconnect();
    expect(left.last()).toMatchObject({ result: 'left' });
    expect(left.last().rttMs!.samples).toBeGreaterThan(3);

    const lost = link(5);
    lost.run(2000);
    lost.close();
    expect(lost.last()).toMatchObject({ result: 'connection-lost' });
    lost.controller.disconnect();
  });

  it('starts a new record after a rejoin, without counting the missed match as skipped', () => {
    const play = link(40, {}, true);
    play.run(5000);
    play.rejoin();
    play.run(2000);
    const matches = play.controller.diagnostics.export(Date.now()).matches;
    expect(matches.map(match => match.result)).toEqual(['connection-lost', 'ongoing']);
    expect(matches.map(match => match.host)).toEqual([false, false]);
    expect(matches[1]!.inputs.sent).toBeGreaterThan(50);
    expect(matches[1]!.inputs.skippedTicks).toBeLessThan(15);
    play.controller.disconnect();
  });

  it('exports no name, address, room code or token', () => {
    const play = link(5);
    play.run(2000);
    play.controller.disconnect();
    const json = JSON.stringify(play.controller.diagnostics.export(Date.now()));
    for (const secret of ['Salanimi', '192.168', '8787', 'ws://', 'SECRET1', 'ffffffff', 'Connect']) {
      expect(json).not.toContain(secret);
    }
    expect(JSON.parse(json)).toMatchObject({ schema: 'turenkifight-net-diagnostics', version: 1 });
  });
});
