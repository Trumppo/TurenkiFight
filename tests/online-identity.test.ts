import { afterEach, describe, expect, it } from 'vitest';
import { OnlineMatchController } from '../src/game/networking/onlineMatchController';
import { decodeWsServerMessage, type WsPlayerIdentity, type WsServerMessage } from '../src/game/networking/wsMessages';
import { cleanDisplayName, type LookId } from '../src/game/session/playerIdentity';
import {
  decodeClientEnvelope,
  encodeClientEnvelope,
  type ClientSessionEnvelope,
  type RoomConfiguration,
} from '../src/game/session/sessionEnvelope';
import { AuthoritativeWsSession, type WsSessionOptions } from '../server/ws/authoritativeWsSession';
import { startMatchServer, type MatchServerHandle } from '../server/ws/matchServer';

/** Online names and costumes: server-validated presentation metadata only. */

const ROOM: RoomConfiguration = { mode: 'score-brawl', arena: 'station', playerCount: 2, durationMinutes: 1 };

function harness(options: WsSessionOptions = {}) {
  const messages: Array<{ target: string | null; message: WsServerMessage }> = [];
  let now = 0;
  const session = new AuthoritativeWsSession({
    playerIds: ['P1', 'P2', 'P3', 'P4'],
    now: () => now,
    onOutgoing: (target, message) => messages.push({ target, message }),
    ...options,
  });
  const sequences = new Map<string, number>();
  const send = (id: string, envelope: Record<string, unknown>) => {
    const sequence = (sequences.get(id) ?? 0) + 1;
    sequences.set(id, sequence);
    return session.handleMessage(id, encodeClientEnvelope(
      { version: 1, sequence, ...envelope } as unknown as ClientSessionEnvelope));
  };
  const join = (id: string, roomConfig?: RoomConfiguration, extra: Record<string, unknown> = {}) => {
    session.addConnection(id);
    send(id, {
      kind: 'join-request', playerIds: [], autoSlot: true, ...(roomConfig ? { roomConfig } : {}), ...extra,
    });
  };
  const identify = (id: string, playerId: string, name: string, look: LookId = playerId as LookId) =>
    send(id, { kind: 'identity-request', playerId, name, look });
  const last = <K extends WsServerMessage['kind']>(kind: K) => messages.map(entry => entry.message)
    .filter((message): message is Extract<WsServerMessage, { kind: K }> => message.kind === kind).at(-1);
  const players = (): WsPlayerIdentity[] | undefined => last('identities')?.players;
  const ready = () => last('lobby-state')!.readyPlayerIds;
  return { session, messages, send, join, identify, players, ready, last, advance: (ms: number) => { now += ms; } };
}

/** A two-player lobby with both seated: host is P1, guest is P2. */
function seated(options: WsSessionOptions = {}) {
  const room = harness(options);
  room.join('host', ROOM);
  room.join('guest');
  return room;
}

describe('identity envelope', () => {
  const wire = '{"version":1,"kind":"identity-request","sequence":2,"playerId":"P1","name":"Make","look":"P5"}';

  it('has one canonical form and rejects malformed data', () => {
    expect(encodeClientEnvelope(decodeClientEnvelope(wire))).toBe(wire);
    for (const bad of [
      wire.replace('"P5"', '"P9"'),
      wire.replace('"P5"', '5'),
      wire.replace('"Make"', '7'),
      wire.replace('"Make"', JSON.stringify('x'.repeat(65))),
      wire.replace(',"look":"P5"', ''),
      wire.replace('"playerId":"P1",', ''),
      wire.replace('}', ',"score":9}'),
    ]) {
      expect(() => decodeClientEnvelope(bad), bad).toThrow();
    }
  });

  it('cleans names to at most 12 code points without control or direction characters', () => {
    expect(cleanDisplayName('  Ma\u0000ke\n\u007f\u202e  ')).toBe('Make');
    expect(cleanDisplayName('🥊'.repeat(20))).toBe('🥊'.repeat(12));
    expect(cleanDisplayName('abcdefghijk lmn')).toBe('abcdefghijk');
    expect(cleanDisplayName('a\ud800b')).toBe('ab');
    expect(cleanDisplayName('<b>x</b>')).toBe('<b>x</b>');
  });

  it('rejects server identity messages that were not cleaned or are malformed', () => {
    const message = (players: unknown) => JSON.stringify({ version: 1, kind: 'identities', players });
    const entry = { playerId: 'P1', name: 'Make', look: 'P2' };
    expect(decodeWsServerMessage(message([entry]))).toMatchObject({ players: [entry] });
    for (const bad of [
      [{ ...entry, name: ' Make' }], [{ ...entry, name: 'x'.repeat(13) }], [{ ...entry, look: 'P9' }],
      [entry, entry], [{ ...entry, extra: 1 }], 'P1',
    ]) {
      expect(() => decodeWsServerMessage(message(bad))).toThrow();
    }
  });
});

describe('authoritative identity', () => {
  it('broadcasts the cleaned name and look and only lets a connection change its own slot', () => {
    const room = seated();
    room.identify('guest', 'P2', '  Liisa\u0007 of the north  ', 'P8');
    expect(room.players()).toEqual([{ playerId: 'P2', name: 'Liisa of the', look: 'P8' }]);
    expect(room.identify('guest', 'P1', 'Imposter')).toMatchObject({ accepted: false, code: 'unauthorized-player' });
    expect(room.identify('guest', 'P3', 'Imposter')).toMatchObject({ accepted: false, code: 'unauthorized-player' });
    expect(room.players()).toHaveLength(1);
    // A newcomer learns what was chosen before it arrived; duplicate names are allowed.
    room.identify('host', 'P1', 'Liisa of the');
    expect(room.players()!.map(player => player.name)).toEqual(['Liisa of the', 'Liisa of the']);
  });

  it('clears only the changed participant\'s READY and blocks host start until it is back', () => {
    const room = seated();
    room.send('host', { kind: 'ready-request' });
    room.send('guest', { kind: 'ready-request' });
    expect(room.ready()).toEqual(['P1', 'P2']);
    // Re-sending the default, or the same choice, changes nothing.
    room.identify('guest', 'P2', '');
    expect(room.ready()).toEqual(['P1', 'P2']);
    room.identify('guest', 'P2', 'Liisa');
    expect(room.ready()).toEqual(['P1']);
    room.send('host', { kind: 'start-request' });
    expect(room.last('error')!.code).toBe('not-all-ready');
    expect(room.session.phase).toBe('starting');
    room.send('guest', { kind: 'ready-request' });
    room.identify('guest', 'P2', 'Liisa');
    expect(room.ready()).toEqual(['P1', 'P2']);
    room.send('host', { kind: 'start-request' });
    expect(room.session.phase).toBe('running');
  });

  it('forgets a player who leaves the lobby and sends nothing when nobody chose anything', () => {
    const quiet = seated();
    quiet.identify('guest', 'P2', '');
    quiet.session.disconnect('guest');
    expect(quiet.messages.some(entry => entry.message.kind === 'identities')).toBe(false);

    const room = seated();
    room.identify('guest', 'P2', 'Liisa', 'P7');
    room.session.disconnect('guest');
    expect(room.players()).toEqual([]);
    room.join('next');
    expect(room.players()).toEqual([]);
  });

  it('keeps identity over a mid-match rejoin, results and rematch', () => {
    const mine = { rejoinToken: 'guest-browser-token-0001' };
    const room = harness({ rejoinWindowMs: 30_000, allowRematch: true });
    room.join('host', ROOM);
    room.join('guest', undefined, mine);
    room.identify('guest', 'P2', 'Liisa', 'P7');
    room.send('host', { kind: 'ready-request' });
    room.send('guest', { kind: 'ready-request' });
    room.send('host', { kind: 'start-request' });
    const kept = [{ playerId: 'P2', name: 'Liisa', look: 'P7' }];
    room.session.disconnect('guest');
    room.join('back', undefined, mine);
    expect(room.players()).toEqual(kept);
    while (room.session.phase === 'running') room.session.stepOnce();
    room.send('host', { kind: 'rematch' });
    expect(room.session.phase).toBe('running');
    // Even an expired reservation keeps the name of a fighter still in the match.
    room.session.disconnect('back');
    room.advance(30_001);
    room.session.stepOnce();
    expect(room.players()).toEqual(kept);
    // A different person taking a held slot sends their own choice, here none.
    const other = seated({ rejoinWindowMs: 30_000 });
    other.identify('guest', 'P2', 'Liisa', 'P7');
    other.send('host', { kind: 'ready-request' });
    other.send('guest', { kind: 'ready-request' });
    other.send('host', { kind: 'start-request' });
    other.session.disconnect('guest');
    other.session.addConnection('stranger');
    other.send('stranger', { kind: 'join-request', playerIds: ['P2'] });
    other.identify('stranger', 'P2', '');
    expect(other.players()).toEqual([]);
  });

  /** A whole one-minute match with these looks chosen for P1 and P2. */
  function play(looks: [LookId, LookId], names: [string, string], midMatch?: LookId) {
    const room = seated();
    room.identify('host', 'P1', names[0], looks[0]);
    room.identify('guest', 'P2', names[1], looks[1]);
    room.send('host', { kind: 'ready-request' });
    room.send('guest', { kind: 'ready-request' });
    room.send('host', { kind: 'start-request' });
    const trace: string[] = [];
    while (room.session.phase === 'running') {
      const tick = room.session.tick + 1;
      room.send('guest', {
        kind: 'input', targetTick: tick,
        frame: { version: 1, tick, inputs: [{ playerId: 'P2', moveX: -1, moveY: 0, jump: false, punch: tick % 20 === 0, kick: false, jumpkick: false }] },
      });
      room.session.stepOnce();
      if (tick === 600 && midMatch) room.identify('guest', 'P2', 'Changed', midMatch);
      trace.push(JSON.stringify(room.session.snapshot()));
    }
    return { trace, events: room.session.orderedEvents(), end: room.last('match-end') };
  }

  it('lets a name never, and a look only through its fighter type and special move, change the match', () => {
    expect(play(['P1', 'P3'], ['Make', 'Liisa'])).toEqual(play(['P1', 'P3'], ['', '']));
    // P6 and P3 are both heavy: the same type with another special move.
    expect(play(['P1', 'P6'], ['', '']).trace[0]).not.toBe(play(['P1', 'P3'], ['', '']).trace[0]);
    expect(play(['P5', 'P7'], ['', '']).trace[0]).not.toBe(play(['P1', 'P3'], ['', '']).trace[0]);
  });

  it('freezes the fighter types when the match starts', () => {
    expect(play(['P1', 'P2'], ['', ''], 'P3')).toEqual(play(['P1', 'P2'], ['', '']));
  });

  it('gives each fighter, bots too, the type of the costume everyone sees', () => {
    const room = harness({ allowRematch: true });
    const types = () => room.session.snapshot().state.fighters.map(fighter => fighter.archetype ?? 'balanced');
    const start = () => {
      room.send('host', { kind: 'ready-request' });
      room.send('guest', { kind: 'ready-request' });
      room.send('host', { kind: 'start-request' });
    };
    room.join('host', { ...ROOM, playerCount: 4, botCount: 2 });
    room.join('guest');
    room.identify('guest', 'P2', '', 'P8');
    start();
    // P1 and the bots in P3 and P4 wear their slot's own costume.
    expect(types()).toEqual(['reach', 'fast', 'heavy', 'balanced']);
    while (room.session.phase === 'running') room.session.stepOnce();
    room.identify('guest', 'P2', '', 'P6');
    room.send('host', { kind: 'rematch' });
    expect(types()).toEqual(['reach', 'heavy', 'heavy', 'balanced']);
  });
});

describe('online controllers', () => {
  let server: MatchServerHandle | null = null;
  const controllers: OnlineMatchController[] = [];

  afterEach(async () => {
    for (const controller of controllers.splice(0)) controller.disconnect();
    await server?.close();
    server = null;
  });

  async function waitFor(label: string, check: () => boolean): Promise<void> {
    const startedAt = Date.now();
    while (!check()) {
      if (Date.now() - startedAt > 5000) throw new Error(`Timed out waiting for ${label}`);
      await new Promise(resolve => setTimeout(resolve, 5));
    }
  }

  it('both see the same identities, sent on join and on change', async () => {
    server = await startMatchServer({ host: '127.0.0.1', port: 0, startMode: 'manual' });
    const url = server.url as string;
    const host = new OnlineMatchController();
    const guest = new OnlineMatchController();
    controllers.push(host, guest);
    host.setIdentity({ name: 'Make' });
    host.connect({ url, roomConfig: ROOM });
    await waitFor('host join', () => host.connectionState === 'joined');
    guest.setIdentity({ name: '', look: 'P4' });
    guest.connect({ url });
    await waitFor('both', () => host.identities.size === 2 && guest.identities.size === 2);
    expect([...guest.identities]).toEqual([...host.identities]);
    expect(host.identities.get('P1')).toEqual({ name: 'Make', look: 'P1' });
    expect(host.identities.get('P2')).toEqual({ name: '', look: 'P4' });
    guest.setIdentity({ name: 'Liisa' });
    await waitFor('change', () => host.identities.get('P2')?.name === 'Liisa');
    expect(host.identities.get('P2')!.look).toBe('P2');
    guest.disconnect();
    expect(guest.identities.size).toBe(0);
    await waitFor('forgotten', () => host.identities.size === 1);
  });
});
