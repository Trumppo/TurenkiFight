import { afterEach, describe, expect, it, type TestContext } from 'vitest';
import { decodeInputFrame } from '../src/game/protocol/inputFrame';
import { encodeStateSnapshot } from '../src/game/protocol/stateSnapshot';
import type { PlayerInput } from '../src/game/simulation/types';
import type { SessionClientHandlers } from '../src/game/networking/wsSessionClient';
import { startWsServer, type WsServerHandle } from '../server/ws/wsServer';
import { openNodeSession, type NodeSession } from '../server/ws/nodeWsClient';
import { InMemoryBenchmarkAdapter } from '../benchmarks/inMemory';
import { createRoster, generateFixture, sha256 } from '../benchmarks/scenarios';
import { driveManualTicks } from '../benchmarks/ws/manualTickDriver';
import { createWsPrototypeManifest, validateWsPrototypeManifest } from '../benchmarks/ws/wsManifest';

/**
 * Full-length correctness coverage for the loopback WebSocket benchmark.
 *
 * Both tests pin the same 7200-tick (120 s) BASE-4 result. The in-memory test
 * guards the deterministic fingerprints without sockets; the socket test drives
 * the real manual tick mode end to end (four sockets, pong barriers, real
 * `stepOnce`) because that run takes only a few seconds on loopback. The
 * shorter bounded socket test in `ws-integration.test.ts` stays unchanged.
 *
 * Nothing here measures latency, bandwidth, CPU or tick pacing.
 */

const PLAYERS = createRoster(4);
const FULL_TICKS = 7200;
const SOCKET_TICKS = FULL_TICKS;

// Independently recorded fingerprints for the BASE-4-60-20 fixture, seed 12345.
// The fixture hash covers inputs only and is unchanged by M11. The event hash is
// also unchanged by M12 items: no fixture input sets `grab`, so bottles spawn
// but never move. The final state hash changed with the object layer because the
// state now carries up to three ground bottles:
//   M11/pre-M12 state 160db4542beeff43e4a44c4ddca9123bfefc9ca7a423b243f6d941b7d8541732
//   events            b74691a838f7548b132b9b9eb9e8d418efbef005bf8aaae3268e9f15741232b6
const FIXTURE_SHA256 = '7fddf007fc1910d9944d409864fad101e70d0956d864f60a700135f6205b1790';
// Knockdown (2026-12-24): before it the final state and events were
//   4f5a81d3ab8cd87e4baf710305e030840680865d114623ee198435ceaf795aba
//   b74691a838f7548b132b9b9eb9e8d418efbef005bf8aaae3268e9f15741232b6
// Standing throw and guard (2026-12-24): the fixture's random buttons now form
// guards and standing throws. Before:
//   20fec6d5ece19281e87107a01edcca7cfee827510db8cf2a26daba9fcdb6d15e
//   da9978ac286c429d8d1b3845075427e105ffba8bafd3b08b9a6d8b699e2ee34d
// Item rules (2026-12-24): items alternate between bottle and racket and a
// ground item is removed after 30 s. State before:
//   9274db62d5d6e026ec4aa2f1d6fc514bc76356992639cafd82e1e76409035412
//   6ff3fcf4899aaeb9e3dfe9514b20396b984232ae8f56b637cdad34c642486846 (events)
// More items (N5): the third timed item at the station is an umbrella, not a
// bottle. Arena events (N4): the express also takes health from the fixture's
// fighters on the back edge. State before either:
//   f0798f665c08396323a79589912bce5537062d53d2d5dc2e5358a45220435d80
// With items only (main): 55ea458b03cb97715231f163b9ba27bc013bef3b2c2366da2d76970428219b90
// With events only: 216c632765bf45b0af087e588848afe51c2bebf79f41a499055fbbc500c2709c
const FULL_FINAL_STATE_SHA256 = 'c5f92ded589009a2b7423dc0147d6ba36c21ecf600801333269a7b7f701f6da3';
// Events before either:
//   89f69d592d5707990c55404328552d0cd6c3edecb5197e94bdc26488a4618ef5
// With items only (main): cb019bb623f36a62a860b36d3d41c7f48a90942fba42e9493f04ac84753dd604
// With events only: c4018caff3e00979bd2a19d1ddd77109941900ccf1c84ac9ffc4ac7c24c2cb56
const FULL_ORDERED_EVENTS_SHA256 = 'd7b5faa5b262a7cf2eb3ba6cda1002ff5d33981d267e6ff18c0c5f4ad095e598';
const EMPTY_EVENTS_SHA256 = sha256('[]');

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: Error) => void;
};

function deferred<T>(): Deferred<T> {
  let resolveFn: (value: T) => void = () => undefined;
  let rejectFn: (error: Error) => void = () => undefined;
  const promise = new Promise<T>((resolve, reject) => {
    resolveFn = resolve;
    rejectFn = reject;
  });
  return { promise, resolve: resolveFn, reject: rejectFn };
}

function bindingFailure(error: unknown): string | null {
  const code = (error as { code?: string } | null)?.code;
  if (code && ['EACCES', 'EPERM', 'EADDRINUSE', 'EADDRNOTAVAIL', 'ENOTFOUND', 'EAI_AGAIN'].includes(code)) {
    return code;
  }
  return null;
}

function scheduleFor(ticks: number): PlayerInput[][] {
  const fixture = generateFixture('BASE-4-60-20');
  const schedule: PlayerInput[][] = [];
  for (let tick = 0; tick < ticks; tick++) {
    const tickFrames = fixture.framesByTick[tick];
    if (tickFrames.length !== 1) throw new Error('Invalid BASE-4 fixture framing');
    schedule.push(decodeInputFrame(tickFrames[0]).inputs);
  }
  return schedule;
}

function referenceHashes(ticks: number): { state: string; events: string } {
  const fixture = generateFixture('BASE-4-60-20');
  const adapter = new InMemoryBenchmarkAdapter();
  adapter.connect({ scenarioId: 'BASE-4-60-20' });
  adapter.join(PLAYERS);
  for (let tick = 0; tick < ticks; tick++) adapter.sendInput(fixture.framesByTick[tick][0]);
  const state = sha256(encodeStateSnapshot(adapter.observeSnapshot()));
  const events = sha256(JSON.stringify(adapter.observeEvents()));
  adapter.close();
  return { state, events };
}

const openServers: WsServerHandle[] = [];
const openClients: NodeSession[] = [];

afterEach(async () => {
  for (const client of openClients.splice(0)) {
    try {
      client.close();
    } catch {
      // Already closed by the session.
    }
  }
  for (const server of openServers.splice(0)) {
    await server.close();
  }
});

describe('manual tick driver contract', () => {
  const client = (submitted: number[], pong: () => number) => ({
    submitInput: (tick: number) => submitted.push(tick),
    ping: () => 1,
    lastPongSequence: pong,
  });

  it('submits every tick exactly once and steps the authority in order', async () => {
    let tick = 0;
    const submittedA: number[] = [];
    const submittedB: number[] = [];
    await driveManualTicks({
      ticks: 20,
      nextTick: () => tick,
      stepOnce: () => {
        tick += 1;
        return { stepped: true, tick, snapshotSent: false, complete: tick === 20 };
      },
      clients: [client(submittedA, () => 1), client(submittedB, () => 1)],
      windowTicks: 8,
    });
    const expected = Array.from({ length: 20 }, (_, index) => index);
    expect(submittedA).toEqual(expected);
    expect(submittedB).toEqual(expected);
    expect(tick).toBe(20);
  });

  it('fails instead of silently consuming a tick when the authority does not advance', async () => {
    let tick = 0;
    await expect(driveManualTicks({
      ticks: 3,
      nextTick: () => tick,
      stepOnce: () => ({ stepped: false, tick, snapshotSent: false, complete: false }),
      clients: [client([], () => 1)],
      windowTicks: 3,
    })).rejects.toThrow(/did not advance deterministically/);
  });

  it('fails on a missing pong barrier instead of stepping without fixture input', async () => {
    let tick = 0;
    let clockCalls = 0;
    await expect(driveManualTicks({
      ticks: 1,
      nextTick: () => tick,
      stepOnce: () => {
        tick += 1;
        return { stepped: true, tick, snapshotSent: false, complete: true };
      },
      clients: [client([], () => 0)],
      barrierTimeoutMs: 10,
      // First read is the barrier start, later reads exceed the guard.
      now: () => (clockCalls++ === 0 ? 0 : 1000),
      yieldTurn: () => Promise.resolve(),
    })).rejects.toThrow(/barrier timed out/);
  });

  it('stops promptly with the original failure when the run already failed fatally', async () => {
    let tick = 0;
    await expect(driveManualTicks({
      ticks: 5,
      nextTick: () => tick,
      stepOnce: () => {
        tick += 1;
        return { stepped: true, tick, snapshotSent: false, complete: false };
      },
      clients: [client([], () => 1)],
      abortReason: () => new Error('run already failed'),
    })).rejects.toThrow(/run already failed/);
  });
});

describe('M2 full-length WebSocket benchmark correctness', () => {
  it('pins the 7200-tick in-memory fingerprints with a non-empty ordered event stream', () => {
    const fixture = generateFixture('BASE-4-60-20');
    expect(fixture.fixtureSha256).toBe(FIXTURE_SHA256);

    const adapter = new InMemoryBenchmarkAdapter();
    adapter.connect({ scenarioId: 'BASE-4-60-20' });
    adapter.join(PLAYERS);
    for (let tick = 0; tick < FULL_TICKS; tick++) adapter.sendInput(fixture.framesByTick[tick][0]);

    const state = adapter.observeState();
    const events = adapter.observeEvents();
    const finalStateSha256 = sha256(encodeStateSnapshot(adapter.observeSnapshot()));
    const orderedEventsSha256 = sha256(JSON.stringify(events));
    adapter.close();

    expect(state.tick).toBe(FULL_TICKS);
    expect(events.length).toBeGreaterThan(0);
    expect(finalStateSha256).toBe(FULL_FINAL_STATE_SHA256);
    expect(orderedEventsSha256).toBe(FULL_ORDERED_EVENTS_SHA256);
    // A correctness pass must not be an empty event stream in disguise.
    expect(orderedEventsSha256).not.toBe(EMPTY_EVENTS_SHA256);
    // The same fingerprints the WebRTC prototype run reports for this fixture.
    expect(referenceHashes(FULL_TICKS)).toEqual({
      state: FULL_FINAL_STATE_SHA256,
      events: FULL_ORDERED_EVENTS_SHA256,
    });
  });

  it('drives a full-length manual-pacing socket run to the pinned in-memory reference', async (ctx: TestContext) => {
    let server: WsServerHandle;
    try {
      server = await startWsServer({
        openingCountdown: false,
        // The pinned reference is a match without fighter types.
        fighterTypes: false,
        port: 0,
        host: '127.0.0.1',
        tickMode: 'manual',
        snapshotHz: 20,
        maxLead: 8,
        maxTicks: SOCKET_TICKS,
        startDelayMs: 0,
        firstTickDelayMs: 0,
      });
      openServers.push(server);
    } catch (error) {
      const code = bindingFailure(error);
      ctx.skip(code === null
        ? `Local WebSocket server could not start: ${error instanceof Error ? error.message : String(error)}`
        : `Local WebSocket binding unavailable (${code})`);
      return;
    }

    const fixture = generateFixture('BASE-4-60-20');
    const schedule = scheduleFor(SOCKET_TICKS);
    const runComplete = deferred<number>();
    const denials: string[] = [];
    const protocolErrors: string[] = [];
    const closeReasons: string[] = [];
    const pongs = new Map<string, number>();
    const joins = PLAYERS.map(() => deferred<void>());
    const runtimes: { playerId: string; session: NodeSession }[] = [];

    const url = `ws://127.0.0.1:${server.port}`;
    for (let index = 0; index < PLAYERS.length; index++) {
      const playerId = PLAYERS[index];
      const handlers: SessionClientHandlers = {
        onJoinResult: result => result.accepted
          ? joins[index].resolve()
          : joins[index].reject(new Error(`Join for ${playerId} denied: ${result.code ?? 'unknown'}`)),
        onPong: sequence => {
          const current = pongs.get(playerId) ?? 0;
          if (sequence > current) pongs.set(playerId, sequence);
        },
        onError: error => denials.push(error.code),
        onProtocolError: message => protocolErrors.push(message),
        onRunComplete: tick => runComplete.resolve(tick),
        onSessionClosed: reason => closeReasons.push(reason),
      };
      const session = await openNodeSession({ url, handlers });
      openClients.push(session);
      runtimes.push({ playerId, session });
      session.client.join([playerId]);
    }

    await Promise.all(joins.map(join => join.promise));
    expect(server.room.beginMatch()).toBe(true);

    await driveManualTicks({
      ticks: SOCKET_TICKS,
      nextTick: () => server.room.tick,
      stepOnce: () => server.stepOnce(),
      clients: runtimes.map(runtime => ({
        submitInput: (tick: number) => {
          const input = schedule[tick].find(candidate => candidate.playerId === runtime.playerId);
          if (!input) throw new Error('Fixture lost a player input');
          runtime.session.client.submitInput(tick, [input]);
        },
        ping: () => runtime.session.client.ping(),
        lastPongSequence: () => pongs.get(runtime.playerId) ?? 0,
      })),
    });

    // `run-complete` is delivered over the socket after the last stepped tick.
    expect(await runComplete.promise).toBe(SOCKET_TICKS);
    expect(server.room.tick).toBe(SOCKET_TICKS);
    expect(server.room.isRunComplete).toBe(true);
    expect(denials).toEqual([]);
    expect(protocolErrors).toEqual([]);
    expect(closeReasons).toEqual([]);

    const finalStateSha256 = sha256(encodeStateSnapshot(server.room.snapshot()));
    const orderedEventsSha256 = sha256(JSON.stringify(server.room.orderedEvents()));
    const reference = referenceHashes(SOCKET_TICKS);
    expect(finalStateSha256).toBe(reference.state);
    expect(orderedEventsSha256).toBe(reference.events);
    // Cross-check the pinned full-length fingerprints, not only the reference.
    expect(finalStateSha256).toBe(FULL_FINAL_STATE_SHA256);
    expect(orderedEventsSha256).toBe(FULL_ORDERED_EVENTS_SHA256);
    expect(server.room.orderedEvents().length).toBeGreaterThan(0);
    expect(orderedEventsSha256).not.toBe(EMPTY_EVENTS_SHA256);

    const manifest = createWsPrototypeManifest({
      runId: 'ws-base4-manual-test',
      commitSha: 'd'.repeat(40),
      fixtureSha256: fixture.fixtureSha256,
      seed: fixture.seed,
      snapshotHz: 20,
      maxLeadTicks: 8,
      boundedTicks: SOCKET_TICKS,
      tickMode: 'manual',
      correctness: {
        finalTick: server.room.tick,
        matchesInMemoryReference:
          finalStateSha256 === reference.state && orderedEventsSha256 === reference.events,
        finalStateSha256,
        referenceFinalStateSha256: reference.state,
        orderedEventsSha256,
        referenceOrderedEventsSha256: reference.events,
        lateTicks: 0,
        deniedMessages: denials.length,
      },
    });
    validateWsPrototypeManifest(manifest);
    expect(manifest.tickMode).toBe('manual');
    expect(manifest.pacing).toBe('unsynchronized-correctness');
    expect(manifest.result).toBe('NOT_MEASURED');
    expect(manifest.measurements.tickPacing).toBe('NOT_MEASURED');
  }, 120000);
});
