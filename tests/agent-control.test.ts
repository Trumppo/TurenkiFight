import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AGENT_MAX_TICKS, AGENT_TIMEOUT_SLACK_MS, AUTOPILOT_DEFAULT_VALID_TICKS, AUTOPILOT_MAX_SNAPSHOT_AGE_MS,
  AUTOPILOT_MAX_VALID_TICKS, AgentControl, agentNameFrom, exposeAgentControl, type AgentMatchReport,
} from '../src/game/agent/agentControl';
import * as autopilot from '../src/game/agent/autopilot';
import type { AgentSource } from '../src/game/agent/observation';
import type { BrowserSocketHandlers } from '../src/game/networking/browserWsAdapter';
import { OnlineMatchController } from '../src/game/networking/onlineMatchController';
import { encodeWsServerMessage } from '../src/game/networking/wsMessages';
import { createState } from '../src/game/simulation/step';
import type { GameState } from '../src/game/simulation/types';
import { AuthoritativeWsSession } from '../server/ws/authoritativeWsSession';

function setup() {
  const state: GameState = createState(['P1', 'P2']);
  state.phase = 'fighting';
  state.tick = 1000;
  const link = { state: 'running', stale: false, age: 12.4 as number | null | undefined };
  const source = {
    get status() { return { state: link.state, message: 'm' }; },
    playerId: 'P1',
    latestState: () => state,
    lobbyState: {
      requiredPlayerIds: ['P1', 'P2'], playerIds: ['P1', 'P2'], readyPlayerIds: [], hostPlayerId: 'P1',
      mode: 'score-brawl', arena: 'station', durationMinutes: 2, botPlayerIds: [], botDifficulty: 'normal',
      items: true, hazards: true, seriesLength: 1,
    },
    matchResult: null,
    identities: new Map([['P2', { name: 'Beta', look: 'P2' }]]),
    linkInfo: () => ({ lastSnapshotAgeMs: link.age, stale: link.stale }),
  } as unknown as AgentSource;
  const control = new AgentControl('alpha', source, () => Date.now());
  control.statusChanged();
  const command = (input: object, more: object = {}) => {
    const seen = control.observe('alpha');
    if (!seen.ok) throw new Error('observe refused');
    return { seq: seen.seq, match: seen.match, basedOnTick: seen.tick!, ticks: 3, input, ...more };
  };
  const frames = (count: number) => Array.from({ length: count }, () => control.input());
  return { state, link, control, command, frames };
}

const neutral = { playerId: 'P1', moveX: 0, moveY: 0, jump: false, punch: false, kick: false, jumpkick: false };

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('agent input lease', () => {
  it('sends the input for exactly the leased number of frames, then neutral', async () => {
    const { control, command, frames } = setup();
    const done = control.act('alpha', command({ moveX: 1, kick: true }));
    expect(frames(5)).toEqual([
      ...Array(3).fill({ ...neutral, moveX: 1, kick: true }), neutral, neutral,
    ]);
    await expect(done).resolves.toEqual({ ok: true, outcome: 'expired', framesSent: 3, tick: 1000 });
  });

  it('keeps one lease only: a newer command replaces the running one', async () => {
    const { control, command, frames } = setup();
    const first = control.act('alpha', command({ moveX: 1 }, { ticks: 60 }));
    frames(1);
    void control.act('alpha', command({ moveY: -1 }));
    expect(frames(4).map(frame => [frame.moveX, frame.moveY])).toEqual([[0, -1], [0, -1], [0, -1], [0, 0]]);
    await expect(first).resolves.toMatchObject({ outcome: 'replaced', framesSent: 1 });
  });

  it('releases a button for one frame before pressing it again', () => {
    const { control, command, frames } = setup();
    void control.act('alpha', command({ punch: true }, { ticks: 2 }));
    frames(2);
    void control.act('alpha', command({ punch: true }, { ticks: 1 }));
    expect(frames(3).map(frame => frame.punch)).toEqual([false, true, false]);
  });

  it('drops a lease that is not sampled in time', async () => {
    const { control, command, frames } = setup();
    const done = control.act('alpha', command({ moveX: 1 }, { ticks: 60 }));
    await vi.advanceTimersByTimeAsync(1000 + AGENT_TIMEOUT_SLACK_MS);
    await expect(done).resolves.toMatchObject({ outcome: 'timeout', framesSent: 0 });
    expect(frames(1)).toEqual([neutral]);
  });

  it.each(['released', 'blur'] as const)('neutralizes on %s', async outcome => {
    const { control, command, frames } = setup();
    const done = control.act('alpha', command({ moveX: 1 }, { ticks: 60 }));
    if (outcome === 'released') control.release('alpha');
    else control.interrupt('blur');
    await expect(done).resolves.toMatchObject({ outcome });
    expect(frames(1)).toEqual([neutral]);
  });

  it.each([['ended', 'match-over'], ['closed', 'disconnected']])('neutralizes when the match is %s', async (state, outcome) => {
    const { control, link, command } = setup();
    const done = control.act('alpha', command({ moveX: 1 }, { ticks: 60 }));
    link.state = state!;
    control.statusChanged();
    await expect(done).resolves.toMatchObject({ outcome });
  });
});

describe('agent command checks', () => {
  it.each([
    ['another player', { input: { playerId: 'P2' } }],
    ['the legacy attack flag', { input: { attack: true } }],
    ['an unknown control', { input: { grab: true } }],
    ['an axis out of range', { input: { moveX: 2 } }],
    ['a truthy non-boolean', { input: { kick: 1 } }],
    ['an unknown command key', { playerId: 'P2' }],
    ['a lease too long', { ticks: AGENT_MAX_TICKS + 1 }],
    ['an empty lease', { ticks: 0 }],
    ['a tick from the future', { basedOnTick: 1001 }],
    ['an unbounded age', { maxAgeTicks: 1e9 }],
  ])('refuses %s', async (_name, more) => {
    const { control, command, frames } = setup();
    await expect(control.act('alpha', command({}, more))).resolves.toEqual({ ok: false, reason: 'invalid' });
    expect(frames(1)).toEqual([neutral]);
  });

  it('refuses another agent name on every call', async () => {
    const { control, command } = setup();
    const running = control.act('alpha', command({ moveX: 1 }));
    expect(control.observe('beta')).toEqual({ ok: false, reason: 'wrong-agent' });
    await expect(control.act('beta', command({ moveX: -1 }))).resolves.toEqual({ ok: false, reason: 'wrong-agent' });
    expect(control.release('beta')).toEqual({ ok: false, reason: 'wrong-agent' });
    expect(control.input().moveX).toBe(1);
    control.interrupt('released');
    await running;
  });

  it('refuses a repeated, stale, foreign-match or untimely command', async () => {
    const { control, command, state, link } = setup();
    const first = command({});
    void control.act('alpha', first);
    await expect(control.act('alpha', first)).resolves.toEqual({ ok: false, reason: 'duplicate-seq' });
    const old = command({});
    state.tick += 601;
    await expect(control.act('alpha', old)).resolves.toEqual({ ok: false, reason: 'stale' });
    await expect(control.act('alpha', command({}, { match: 2 }))).resolves.toEqual({ ok: false, reason: 'wrong-match' });
    link.stale = true;
    await expect(control.act('alpha', command({}))).resolves.toEqual({ ok: false, reason: 'link-stale' });
    link.stale = false;
    state.phase = 'countdown';
    await expect(control.act('alpha', command({}))).resolves.toEqual({ ok: false, reason: 'not-fighting' });
  });

  it('counts a rematch as a new match', () => {
    const { control, link } = setup();
    for (const state of ['ended', 'running']) {
      link.state = state;
      control.statusChanged();
    }
    expect(control.observe('alpha')).toMatchObject({ match: 2 });
  });
});

describe('agent observation', () => {
  it('is a copy of what the page shows, without internal counters', () => {
    const { control, state } = setup();
    Object.assign(state.fighters[1]!, { hitstun: 5, attackCooldown: 7, previousButtons: ['punch'] });
    state.objects = [{ id: 'O1', kind: 'bottle', x: 1, y: 2, z: 0, state: 'ground', expiresAt: 99, vx: 3 }];
    const seen = control.observe('alpha');
    if (!seen.ok) throw new Error('observe refused');
    expect(seen).toMatchObject({ you: 'P1', tick: 1000, snapshotAgeMs: 12, remainingSeconds: expect.any(Number) });
    expect(seen.fighters[1]).toMatchObject({ id: 'P2', name: 'Beta', you: false, action: 'hit' });
    expect(Object.keys(seen.objects[0]!)).toEqual(['id', 'kind', 'state', 'x', 'y', 'z', 'holder']);
    for (const key of ['hitstun', 'attackCooldown', 'attackFrames', 'previousButtons', 'koTimer', 'vz']) {
      expect(seen.fighters[1]).not.toHaveProperty(key);
    }
    const before = structuredClone(state);
    seen.fighters[0]!.x = -999;
    seen.lobby.seats.push('P9');
    seen.objects.length = 0;
    expect(state).toEqual(before);
    expect(control.observe('alpha')).toMatchObject({ lobby: { seats: ['P1', 'P2'] } });
  });

  it.each([
    // connection, snapshot received, age ms, controller stale -> status, usable
    ['idle', false, null, false, 'none', false],
    ['connecting', false, null, false, 'none', false],
    ['joined', false, null, false, 'none', false],
    ['running', false, 100, false, 'none', false],
    ['running', false, 3001, true, 'none', false],
    ['running', true, 100, false, 'live', true],
    ['running', true, 3001, true, 'delayed', false],
    ['ended', true, 100, false, 'frozen', false],
    ['closed', true, 52_000, false, 'frozen', false],
    ['error', true, 100, false, 'frozen', false],
    ['closed', false, null, false, 'none', false],
  ] as const)('says how far to trust it: %s, snapshot %s, age %s',
    (connection, received, age, stale, observationStatus, usable) => {
      const state: GameState = createState(['P1', 'P2']);
      state.phase = 'fighting';
      const source = {
        status: { state: connection, message: 'm' },
        playerId: 'P1',
        latestState: () => received ? state : null,
        lobbyState: {
          requiredPlayerIds: [], playerIds: [], readyPlayerIds: [], botPlayerIds: [], hostPlayerId: null,
          mode: 'score-brawl', arena: 'station',
        },
        matchResult: null,
        identities: new Map(),
        linkInfo: () => ({ lastSnapshotAgeMs: age, stale }),
      } as unknown as AgentSource;
      const seen = new AgentControl('alpha', source).observe('alpha');
      // As the shell helper receives it.
      const printed = JSON.parse(JSON.stringify(seen)) as Record<string, unknown>;
      expect(printed).toMatchObject({
        observationStatus, usable, connection, stale, snapshotAgeMs: age,
        phase: received ? 'fighting' : null,
      });
    });

  it.each([
    ['closed', false, 'frozen', 'not-fighting'],
    ['error', false, 'frozen', 'not-fighting'],
    ['ended', false, 'frozen', 'not-fighting'],
    ['running', true, 'delayed', 'link-stale'],
  ])('refuses a command built from unusable data: %s', async (state, stale, observationStatus, reason) => {
    const { control, link, command, frames } = setup();
    link.state = state;
    link.stale = stale;
    control.statusChanged();
    expect(control.observe('alpha')).toMatchObject({ observationStatus, usable: false, phase: 'fighting' });
    await expect(control.act('alpha', command({ moveX: 1 }))).resolves.toEqual({ ok: false, reason });
    expect(frames(1)).toEqual([neutral]);
  });

  it.each([NaN, null, undefined, Infinity, -Infinity, -1])(
    'trusts no held snapshot of age %s, and takes no command from it', async age => {
      const { control, link, command, frames } = setup();
      link.age = age;
      // `stale` stays whatever the controller says.
      for (const stale of [false, true]) {
        link.stale = stale;
        expect(control.observe('alpha')).toMatchObject(
          { observationStatus: 'invalid', usable: false, snapshotAgeMs: null, stale });
        await expect(control.act('alpha', command({ moveX: 1 }))).resolves.toEqual({ ok: false, reason: 'link-stale' });
      }
      expect(frames(1)).toEqual([neutral]);
      link.state = 'closed';
      control.statusChanged();
      expect(control.observe('alpha')).toMatchObject({ observationStatus: 'frozen', usable: false });
    });

  it('stays honest through a real controller: broken clock, result, rematch, leave and rejoin', async () => {
    let clock = 1000;
    let deliver = true;
    let handlers!: BrowserSocketHandlers;
    let server!: AuthoritativeWsSession;
    let agent: AgentControl | null = null;
    const held: string[] = [];
    const controller = new OnlineMatchController({
      now: () => clock,
      onStatus: () => agent?.statusChanged(),
      socketFactory: (_address, socketHandlers) => {
        handlers = socketHandlers;
        server = new AuthoritativeWsSession({
          playerIds: ['P1', 'P2'], allowRematch: true,
          onOutgoing: (_target, message) => {
            const data = encodeWsServerMessage(message);
            if (!deliver && message.kind === 'snapshot') held.push(data);
            else handlers.onMessage(data);
          },
        });
        return { send: data => { server.handleMessage('c', data); }, close: () => undefined };
      },
    });
    agent = new AgentControl('alpha', controller);
    const seen = () => {
      const reply = agent!.observe('alpha');
      if (!reply.ok) throw new Error('observe refused');
      return reply;
    };
    const join = () => {
      controller.connect({
        url: 'ws://127.0.0.1:1', playerId: 'P1',
        roomConfig: { mode: 'score-brawl', arena: 'station', playerCount: 2, durationMinutes: 1, botCount: 1 },
      });
      server.addConnection('c', { events: true });
      handlers.onOpen();
    };
    const nothing = { observationStatus: 'none', usable: false, tick: null, snapshotAgeMs: null, result: null };

    join();
    expect(seen()).toMatchObject({ connection: 'joined', ...nothing });
    expect(server.beginMatch()).toBe(true);
    while (seen().phase !== 'fighting') server.stepOnce();
    expect(seen()).toMatchObject({ observationStatus: 'live', usable: true, snapshotAgeMs: 0 });

    clock = NaN;
    const broken = seen();
    expect(broken).toMatchObject(
      { observationStatus: 'invalid', usable: false, snapshotAgeMs: null, stale: false });
    await expect(agent.act('alpha', {
      seq: broken.seq, match: broken.match, basedOnTick: broken.tick, ticks: 3, input: { moveX: 1 },
    })).resolves.toEqual({ ok: false, reason: 'link-stale' });
    clock = Infinity;
    expect(seen()).toMatchObject({ observationStatus: 'invalid', usable: false, stale: true });
    clock = 5000;
    expect(seen()).toMatchObject({ observationStatus: 'delayed', usable: false, snapshotAgeMs: 4000, stale: true });

    while (server.phase === 'running') server.stepOnce();
    expect(seen()).toMatchObject(
      { connection: 'ended', observationStatus: 'frozen', usable: false, result: { reason: 'time' } });

    deliver = false;
    controller.requestRematch();
    // Before the first snapshot the age counts from the match start.
    expect(seen()).toMatchObject({ connection: 'running', ...nothing, snapshotAgeMs: 0 });
    deliver = true;
    for (const data of held.splice(0)) handlers.onMessage(data);
    for (let tick = 0; tick < 60 && seen().tick === null; tick += 1) server.stepOnce();
    expect(seen()).toMatchObject({ observationStatus: 'live', usable: true, result: null });

    controller.disconnect();
    expect(seen()).toMatchObject({ connection: 'closed', ...nothing });
    join();
    expect(seen()).toMatchObject({ connection: 'joined', ...nothing });
    controller.disconnect();
  });

  it('exposes functions only', () => {
    const { control } = setup();
    const target: { __turenkiAgent?: Record<string, unknown> } = {};
    exposeAgentControl(target, control, () => 'online-ready');
    const api = target.__turenkiAgent!;
    expect(Object.isFrozen(api)).toBe(true);
    expect(Object.keys(api)).toEqual(['version', 'observe', 'act', 'auto', 'report', 'release', 'pressStart']);
    expect((api.pressStart as (agent: string) => unknown)('beta')).toEqual({ ok: false, reason: 'wrong-agent' });
    expect((api.pressStart as (agent: string) => unknown)('alpha')).toEqual({ ok: true, pressed: 'online-ready' });
  });

  it('accepts short plain agent names only', () => {
    expect(agentNameFrom('alpha-1')).toBe('alpha-1');
    for (const name of [null, '', 'a b', 'x'.repeat(33)]) expect(agentNameFrom(name)).toBeNull();
  });
});

describe('agent autopilot', () => {
  function pilot(intent?: string, more: object = {}) {
    const made = setup();
    const start = () => {
      const seen = made.control.observe('alpha');
      if (!seen.ok) throw new Error('observe refused');
      return made.control.auto('alpha',
        { seq: seen.seq, match: seen.match, basedOnTick: seen.tick, ...(intent ? { intent } : {}), ...more });
    };
    const report = (): AgentMatchReport => {
      const reply = made.control.reportFor('alpha');
      if (!reply.ok) throw new Error('report refused');
      const last = reply.matches[reply.matches.length - 1]!;
      expect(Object.values(last.frames).reduce((a, b) => a + b)).toBe(last.sent);
      expect(Object.values(last.neutral).reduce((a, b) => a + b)).toBe(last.frames['neutral-failsafe']);
      return last;
    };
    return { ...made, start, report };
  }
  const acting = (frame: object) => Object.values(frame).some(value => value === true || value === 1 || value === -1);

  it('plays from one start, under the intent until it expires and then as the default', () => {
    const { state, start, frames, report } = pilot('attack');
    expect(start()).toEqual({
      ok: true, intent: 'attack', source: 'model', tick: 1000, expiresAtTick: 1000 + AUTOPILOT_DEFAULT_VALID_TICKS,
    });
    expect(frames(30).some(acting)).toBe(true);
    state.tick += AUTOPILOT_DEFAULT_VALID_TICKS - 1;
    frames(1);
    state.tick += 1;
    frames(4);
    expect(report()).toMatchObject({ sent: 35, frames: { 'policy-model-intent': 31, 'policy-default': 4 }, errors: 0 });
    expect(report().changes).toEqual([
      { tick: 1000, kind: 'on', intent: 'attack', source: 'model' },
      { tick: 1600, kind: 'expired', intent: 'balanced', source: 'default' },
    ]);
  });

  it('is the default without an intent, and a new intent replaces the old', () => {
    const { control, start, frames, report } = pilot();
    expect(start()).toMatchObject({ ok: true, intent: 'balanced', source: 'default', expiresAtTick: null });
    frames(2);
    const seen = control.observe('alpha');
    if (!seen.ok) throw new Error('observe refused');
    expect(control.auto('alpha', { seq: seen.seq, match: 1, basedOnTick: 1000, intent: 'evade', validTicks: 60 }))
      .toMatchObject({ ok: true, expiresAtTick: 1060 });
    expect(control.observe('alpha')).toMatchObject({ autopilot: { intent: 'evade', source: 'model' } });
    frames(3);
    expect(report()).toMatchObject({ frames: { 'policy-default': 2, 'policy-model-intent': 3 } });
    expect(report().changes.map(change => change.kind)).toEqual(['on', 'intent']);
  });

  it('yields to a lease and takes over again after it, also after a blur', async () => {
    const { control, command, start, frames, report } = pilot('attack');
    start();
    frames(2);
    void control.act('alpha', command({ moveY: -1 }));
    expect(frames(3)).toEqual(Array(3).fill({ ...neutral, moveY: -1 }));
    frames(2);
    const cut = control.act('alpha', command({ moveY: 1 }, { ticks: 60 }));
    frames(1);
    control.interrupt('blur');
    await expect(cut).resolves.toMatchObject({ outcome: 'blur' });
    frames(2);
    expect(report()).toMatchObject({ frames: { 'model-act': 4, 'policy-model-intent': 6, 'neutral-failsafe': 0 } });
    expect(control.observe('alpha')).toMatchObject({ autopilot: { intent: 'attack' } });
  });

  it('releases a held button before the policy presses it again, and tells the policy what was sent', () => {
    const { control, command, start, frames } = pilot('attack');
    const spy = vi.spyOn(autopilot, 'autopilotInput').mockReturnValue({
      ok: true, seed: 1, personality: 'brawler', input: { playerId: 'P1', moveX: 1, moveY: 0, jump: false, punch: true },
    });
    void control.act('alpha', command({ punch: true }, { ticks: 1 }));
    start();
    expect(frames(4).map(frame => [frame.moveX, frame.punch])).toEqual([[0, true], [1, false], [1, true], [1, false]]);
    expect(spy.mock.calls.map(([request]) => request.sentButtons)).toEqual([['punch'], [], ['punch']]);
    spy.mockRestore();
  });

  it.each([
    ['a snapshot too old', 'stale-snapshot', (made: ReturnType<typeof setup>) => { made.link.age = AUTOPILOT_MAX_SNAPSHOT_AGE_MS + 1; }],
    ['an unmeasured age', 'stale-snapshot', (made: ReturnType<typeof setup>) => { made.link.age = null; }],
    ['an age that is no number', 'stale-snapshot', (made: ReturnType<typeof setup>) => { made.link.age = NaN; }],
    ['a countdown', 'not-fighting', (made: ReturnType<typeof setup>) => { made.state.phase = 'countdown'; }],
    ['results', 'not-fighting', (made: ReturnType<typeof setup>) => { made.state.phase = 'results'; }],
  ] as const)('sends neutral on %s, and plays on afterwards', (_name, reason, spoil) => {
    const made = pilot('attack');
    made.start();
    spoil(made);
    expect(made.frames(3)).toEqual(Array(3).fill(neutral));
    expect(made.report()).toMatchObject({ frames: { 'neutral-failsafe': 3 }, neutral: { [reason]: 3 } });
    made.link.age = AUTOPILOT_MAX_SNAPSHOT_AGE_MS;
    made.state.phase = 'fighting';
    made.frames(1);
    expect(made.report().frames['policy-model-intent']).toBe(1);
  });

  it('sends neutral and counts an exception of the policy, or a slot it cannot play', () => {
    const made = pilot('attack');
    made.start();
    const spy = vi.spyOn(autopilot, 'autopilotInput').mockImplementation(() => { throw new Error('boom'); });
    expect(made.frames(2)).toEqual([neutral, neutral]);
    spy.mockReturnValue({ ok: false, reason: 'no-seed' });
    expect(made.frames(1)).toEqual([neutral]);
    spy.mockRestore();
    expect(made.report()).toMatchObject({ errors: 2, neutral: { error: 2, 'policy-refused': 1 } });
  });

  it.each([['ended', 'match-over'], ['closed', 'disconnected'], ['joined', 'disconnected'], [null, 'released']])(
    'turns off on %s and needs a new start for the next match', (status, reason) => {
      const { control, link, start, frames, report } = pilot('attack');
      start();
      frames(2);
      if (status === null) control.release('alpha');
      else {
        link.state = status;
        control.statusChanged();
      }
      expect(control.observe('alpha')).toMatchObject({ autopilot: null });
      expect(report().changes.at(-1)).toMatchObject({ kind: 'off', reason, tick: 1000 });
      if (status !== null) {
        link.state = 'running';
        control.statusChanged();
      }
      expect(frames(2)).toEqual([neutral, neutral]);
      expect(report().neutral.idle).toBe(2);
    });

  it.each([
    ['another agent', 'wrong-agent', {}],
    ['an unknown intent', 'invalid', { intent: 'win' }],
    ['an unknown key', 'invalid', { input: { punch: true } }],
    ['a validity too long', 'invalid', { validTicks: AUTOPILOT_MAX_VALID_TICKS + 1 }],
    ['a used sequence number', 'duplicate-seq', { seq: 0.5 + 0.5 }],
    ['another match', 'wrong-match', { match: 2 }],
  ])('refuses %s', (name, reason, more) => {
    const { control, command } = pilot();
    void control.act('alpha', command({}));
    const { input: _input, ticks: _ticks, ...header } = command({});
    expect(control.auto(name === 'another agent' ? 'beta' : 'alpha', { ...header, ...more })).toEqual({ ok: false, reason });
    expect(control.observe('alpha')).toMatchObject({ autopilot: null });
    control.interrupt('released');
  });

  it('plays a real match from one start to its end, counting every frame the controller sends', () => {
    let clock = 1000;
    let handlers!: BrowserSocketHandlers;
    let server!: AuthoritativeWsSession;
    let agent: AgentControl | null = null;
    let inputs = 0;
    // A pong must arrive after the ping call returns, as over a socket, or it answers nothing.
    const pongs: string[] = [];
    const controller = new OnlineMatchController({
      now: () => clock,
      onStatus: () => agent?.statusChanged(),
      socketFactory: (_address, socketHandlers) => {
        handlers = socketHandlers;
        server = new AuthoritativeWsSession({
          playerIds: ['P1', 'P2'],
          onOutgoing: (_target, message) => {
            const data = encodeWsServerMessage(message);
            if (message.kind === 'pong') pongs.push(data);
            else handlers.onMessage(data);
          },
        });
        return {
          send: data => {
            if ((JSON.parse(data) as { kind?: string }).kind === 'input') inputs += 1;
            server.handleMessage('c', data);
          },
          close: () => undefined,
        };
      },
    });
    agent = new AgentControl('alpha', controller);
    controller.setInputReader(() => agent!.input());
    controller.connect({
      url: 'ws://127.0.0.1:1', playerId: 'P1',
      roomConfig: { mode: 'score-brawl', arena: 'station', playerCount: 2, durationMinutes: 1, botCount: 1 },
    });
    server.addConnection('c', { events: true });
    handlers.onOpen();
    expect(server.beginMatch()).toBe(true);
    const step = () => {
      clock += 1000 / 60;
      // The ping and input timers: without answered pings the controller stops at its input window.
      vi.advanceTimersByTime(1000 / 60);
      server.stepOnce();
      for (const data of pongs.splice(0)) handlers.onMessage(data);
    };
    const seen = () => {
      const reply = agent!.observe('alpha');
      if (!reply.ok) throw new Error('observe refused');
      return reply;
    };
    while (seen().tick === null) step();
    expect(agent.auto('alpha', { seq: seen().seq, match: seen().match, basedOnTick: seen().tick }))
      .toMatchObject({ ok: true });
    while (server.phase === 'running') step();
    const reply = agent.reportFor('alpha');
    if (!reply.ok) throw new Error('report refused');
    const [report] = reply.matches;
    expect(reply.matches).toHaveLength(1);
    expect(report!.sent).toBe(inputs);
    expect(Object.values(report!.frames).reduce((a, b) => a + b)).toBe(inputs);
    expect(report!.frames['policy-default']).toBeGreaterThan(3000);
    expect(report!.errors).toBe(0);
    expect(report!.changes.map(change => change.kind)).toEqual(['on', 'off']);
    controller.disconnect();
  });
});
