import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import type { AddressInfo, Server } from 'node:net';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { AuthoritativeWsSession } from '../server/ws/authoritativeWsSession';
import { openNodeSession, type NodeSession } from '../server/ws/nodeWsClient';
import { startWsServer, type WsServerHandle } from '../server/ws/wsServer';
import { OnlineMatchController } from '../src/game/networking/onlineMatchController';
import type { BrowserSocketHandlers } from '../src/game/networking/browserWsAdapter';
import { decodeWsServerMessage, encodeWsServerMessage } from '../src/game/networking/wsMessages';
import { SessionClientCore } from '../src/game/networking/wsSessionClient';
import { CueBridge, type AudioCue } from '../src/game/presentation/audio/cueBridge';
import { botInput } from '../src/game/input/botPolicy';
import { createState, step } from '../src/game/simulation/step';
import type { GameEvent, GameState, PlayerInput, SimObject } from '../src/game/simulation/types';

/** Stage N1: a busy port is explained, and no game event is lost between snapshots. */

const listeners: Server[] = [];
const servers: WsServerHandle[] = [];
const clients: NodeSession[] = [];

afterEach(async () => {
  for (const client of clients.splice(0)) client.close();
  for (const server of servers.splice(0)) await server.close();
  for (const listener of listeners.splice(0)) await new Promise(resolve => listener.close(resolve));
});

async function busyPort(): Promise<number> {
  const listener = createServer();
  listeners.push(listener);
  await new Promise<void>(resolve => listener.listen(0, '127.0.0.1', resolve));
  return (listener.address() as AddressInfo).port;
}

function serveMatch(args: string[]): Promise<{ code: number | null; stdout: string; stderr: string }> {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const child = spawn(process.execPath, ['node_modules/vite-node/vite-node.mjs', 'server/ws/serveMatch.ts', '--', ...args],
    { cwd: root });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', data => { stdout += data; });
  child.stderr.on('data', data => { stderr += data; });
  // A server that wrongly starts is stopped, so the test fails instead of hanging.
  child.stdout.once('data', () => child.stdin.end('quit\n'));
  return new Promise(resolve => child.on('close', code => resolve({ code, stdout, stderr })));
}

describe('a busy port', () => {
  it.each(['127.0.0.1', '0.0.0.0'])('is explained by serve:match on %s', async host => {
    const port = await busyPort();
    const run = await serveMatch([`--host=${host}`, `--port=${port}`]);
    expect(run.code).toBe(1);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain(`Port ${port} is already in use`);
    expect(run.stderr).toContain('npm run serve:match -- --port=');
    expect(run.stderr).not.toMatch(/^\s+at /m);
  }, 30_000);

  it('rejects the start of a server that also serves pages, instead of crashing', async () => {
    const port = await busyPort();
    await expect(startWsServer({ port, httpHandler: (_request, response) => response.end() }))
      .rejects.toThrow(/EADDRINUSE/);
  });
});

const IDS = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8'];

/** A full room: one idle human and seven server bots. */
function joinEnvelope(sequence = 1): string {
  return JSON.stringify({
    version: 1, kind: 'join-request', sequence, playerIds: ['P1'],
    roomConfig: { mode: 'deathmatch', arena: 'station', playerCount: 8, durationMinutes: 1, botCount: 7 },
  });
}

describe.each([20, 10] as const)('game events at %i Hz snapshots', snapshotHz => {
  it('reach a client that asked for them exactly once, and nobody else', () => {
    const plain: string[] = [];
    const listening: string[] = [];
    const session = new AuthoritativeWsSession({
      playerIds: IDS, snapshotHz, allowRematch: true,
      onOutgoing: (target, message) => {
        const bytes = encodeWsServerMessage(message);
        if (target === null || target === 'listener') listening.push(bytes);
        if (target === null || target === 'plain') plain.push(bytes);
      },
    });
    session.addConnection('listener', { events: true });
    session.addConnection('plain');
    session.handleMessage('listener', joinEnvelope());
    expect(session.beginMatch()).toBe(true);
    for (let tick = 0; tick < 4000 && session.phase === 'running'; tick++) session.stepOnce();
    expect(session.phase).toBe('results');

    const delivered: GameEvent[] = [];
    const client = new SessionClientCore({ onEvents: events => delivered.push(...events) });
    for (const bytes of listening) client.receive(bytes);
    const truth = session.orderedEvents();
    expect(truth.filter(event => event.type === 'HitLanded').length).toBeGreaterThan(50);
    expect(delivered).toEqual(truth);

    // Only the event tick of each snapshot survives without the new message.
    const sampled = plain.map(bytes => decodeWsServerMessage(bytes))
      .flatMap(message => message.kind === 'snapshot' ? message.snapshot.state.events : []);
    expect(sampled.length).toBeLessThan(truth.length);
    expect(plain.some(bytes => decodeWsServerMessage(bytes).kind === 'events')).toBe(false);
  });
});

describe('the events message', () => {
  const message = { version: 1, kind: 'events', tick: 6, events: [{ tick: 4, type: 'Respawned', target: 'P1' }] };

  it('round-trips', () => {
    expect(decodeWsServerMessage(JSON.stringify(message))).toEqual(message);
  });

  it.each([
    { ...message, extra: 1 },
    { ...message, events: [{ tick: 7, type: 'Respawned', target: 'P1' }] },
    { ...message, events: [{ tick: -1, type: 'Respawned', target: 'P1' }] },
    { ...message, events: [{ tick: 4, type: 'Nonsense' }] },
    { ...message, events: Array.from({ length: 500 }, () => message.events[0]) },
  ])('is validated strictly (%#)', bad => {
    expect(() => decodeWsServerMessage(JSON.stringify(bad))).toThrow();
  });

  it('is asked for by the socket address, so an old client is never sent one', async () => {
    const server = await startWsServer({
      port: 0, tickMode: 'manual', playerIds: ['P1'], openingCountdown: false,
    });
    servers.push(server);
    const kinds = async (query: string, join: boolean): Promise<string[]> => {
      const seen: string[] = [];
      const session = await openNodeSession({
        url: `ws://127.0.0.1:${server.port}/${query}`,
        onWireMessage: () => undefined,
        handlers: {
          onJoinResult: () => seen.push('join-result'),
          onEvents: () => seen.push('events'),
          onSnapshot: () => seen.push('snapshot'),
          onProtocolError: detail => seen.push(detail),
        },
      });
      clients.push(session);
      if (join) session.client.join(['P1']);
      return seen;
    };
    const listening = await kinds('?events=1', true);
    await expect.poll(() => listening).toContain('join-result');
    server.room.beginMatch();
    for (let tick = 0; tick < 6; tick++) server.stepOnce();
    await expect.poll(() => listening.filter(kind => kind === 'snapshot').length).toBe(2);
    expect(listening).toEqual(['join-result', 'events', 'snapshot', 'events', 'snapshot']);
  });
});

/** The browser client against an in-process session, as the transport would wire it. */
function onlineClient(serverSendsEvents: boolean) {
  let handlers: BrowserSocketHandlers;
  let url = '';
  const session = new AuthoritativeWsSession({
    playerIds: IDS,
    onOutgoing: (target, message) => {
      if (target === null || target === 'c') handlers.onMessage(encodeWsServerMessage(message));
    },
  });
  const controller = new OnlineMatchController({
    socketFactory: (address, socketHandlers) => {
      url = address;
      handlers = socketHandlers;
      return { send: data => { session.handleMessage('c', data); }, close: () => undefined };
    },
  });
  controller.connect({
    url: 'ws://127.0.0.1:1', playerId: 'P1',
    roomConfig: { mode: 'deathmatch', arena: 'station', playerCount: 8, durationMinutes: 1, botCount: 7 },
  });
  session.addConnection('c', { events: serverSendsEvents });
  handlers!.onOpen();
  expect(session.beginMatch()).toBe(true);
  return { session, controller, url: () => url };
}

describe('the online client', () => {
  it('asks for events and hands each one over once', () => {
    const { session, controller, url } = onlineClient(true);
    expect(new URL(url()).searchParams.get('events')).toBe('1');
    const taken: GameEvent[] = [];
    for (let tick = 0; tick < 4000 && session.phase === 'running'; tick++) {
      session.stepOnce();
      // A slow frame rate: several snapshots arrive between two reads.
      // At the results (phase widened: TypeScript keeps the loop's narrowing).
      if (tick % 4 === 0 || (session.phase as string) === 'results') {
        taken.push(...controller.takeEvents() ?? []);
        expect(controller.takeEvents() ?? []).toEqual([]);
      }
    }
    expect(taken).toEqual(session.orderedEvents());
    controller.disconnect();
  });

  it('keeps reading state changes from a server that sends no events', () => {
    const { session, controller } = onlineClient(false);
    for (let tick = 0; tick < 300; tick++) session.stepOnce();
    expect(controller.takeEvents()).toBeNull();
    controller.disconnect();
  });

  it('does not save up old events while nothing is drawn', () => {
    const { session, controller } = onlineClient(true);
    for (let tick = 0; tick < 4000 && session.phase === 'running'; tick++) session.stepOnce();
    const taken = controller.takeEvents() ?? [];
    expect(taken.every(event => event.tick >= session.tick - 60)).toBe(true);
    controller.disconnect();
  });
});

const COMBAT: readonly AudioCue[] = ['hit', 'kick', 'heavy-hit', 'racket-hit', 'ko', 'respawn', 'match-start',
  'item-pickup', 'item-throw', 'item-break', 'item-expire'];

function botMatch(seed: number): GameState[] {
  let state = createState({ ids: IDS, phase: 'countdown', mode: 'deathmatch' });
  const states = [state];
  while (state.phase !== 'results') {
    state = step(state, IDS.map(id => botInput(state, id, seed)));
    states.push(state);
  }
  return states;
}

/** What a client at `interval` ticks per snapshot hears, fed the events in between. */
function heard(states: readonly GameState[], interval: number): Record<string, number> {
  const counts: Record<string, number> = {};
  const bridge = new CueBridge(cue => {
    if (COMBAT.includes(cue)) counts[cue] = (counts[cue] ?? 0) + 1;
  }, false, interval > 1);
  let pending: GameEvent[] = [];
  for (const state of states) {
    pending.push(...state.events);
    if (state.tick % interval !== 0 && state.phase !== 'results') continue;
    bridge.observe(state, interval > 1 ? pending : null);
    pending = [];
  }
  return counts;
}

describe('online sounds with delivered events', () => {
  it.each([1, 2, 3])('matches the local game in bot match %i', seed => {
    const states = botMatch(seed);
    const local = heard(states, 1);
    for (const interval of [3, 6]) {
      const online = heard(states, interval);
      for (const cue of ['hit', 'kick', 'heavy-hit', 'racket-hit', 'ko', 'respawn', 'match-start'] as const) {
        expect([cue, online[cue]]).toEqual([cue, local[cue]]);
      }
    }
  });

  it.each([3, 6])('sounds grips, throws and guards once beside delivered events (every %i ticks)', interval => {
    const fighters = (grip: PlayerInput[], guard: PlayerInput[] = []): GameState[] => {
      let state = createState(['P1', 'P2'], 'fighting');
      Object.assign(state.fighters[0]!, { x: 300, y: 150, facing: 1, protection: 0 });
      Object.assign(state.fighters[1]!, { x: 320, y: 150, facing: -1, protection: 0 });
      const states = [state];
      for (let tick = 0; tick < 90; tick++) {
        state = step(state, tick === 0 ? [...guard, ...(guard.length ? [] : grip)] : tick === 6 && guard.length ? grip : []);
        states.push(state);
      }
      return states;
    };
    const press = (playerId: string, extra: Partial<PlayerInput>): PlayerInput =>
      ({ playerId, moveX: 0, moveY: 0, jump: false, ...extra });

    const cues = (states: GameState[]): AudioCue[] => {
      const list: AudioCue[] = [];
      const bridge = new CueBridge(cue => list.push(cue), false, true);
      let pending: GameEvent[] = [];
      for (const state of states) {
        pending.push(...state.events);
        if (state.tick % interval !== 0) continue;
        bridge.observe(state, pending);
        pending = [];
      }
      return list;
    };
    expect(cues(fighters([press('P1', { punch: true, kick: true })])).sort())
      .toEqual(['body-land', 'body-throw', 'grab', 'heavy-hit']);
    expect(cues(fighters([press('P1', { punch: true })], [press('P2', { punch: true, jump: true })])).sort())
      .toEqual(['block', 'guard']);
  });

  const item = (extra: Partial<SimObject>): SimObject =>
    ({ id: 'O1', kind: 'bottle', x: 100, y: 200, z: 0, state: 'ground', expiresAt: 900, ...extra });
  const at = (tick: number, objects: SimObject[]): GameState =>
    ({ ...createState(['P1', 'P2'], 'fighting'), tick, objects });
  const sounds = (...states: GameState[]): AudioCue[] => {
    const cues: AudioCue[] = [];
    const bridge = new CueBridge(cue => cues.push(cue), false, true);
    for (const state of states) bridge.observe(state, []);
    return cues;
  };

  it('plays a throw that landed before the next snapshot', () => {
    expect(sounds(at(100, [item({ state: 'held', holder: 'P1' })]), at(103, []))).toEqual(['item-throw', 'item-break']);
  });

  it('plays the pickup of an item first seen in a hand', () => {
    expect(sounds(at(100, []), at(103, [item({ state: 'held', holder: 'P1' })]))).toEqual(['item-pickup']);
  });
});
