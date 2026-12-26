import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createRejoinToken, OnlineMatchController } from '../src/game/networking/onlineMatchController';
import type { WsServerMessage } from '../src/game/networking/wsMessages';
import {
  encodeClientEnvelope,
  type ClientSessionEnvelope,
  type RoomConfiguration,
} from '../src/game/session/sessionEnvelope';
import { createState } from '../src/game/simulation/step';
import { lookArchetypes, lookSpecials } from '../src/game/session/playerIdentity';
import { AuthoritativeWsSession, type WsSessionOptions } from '../server/ws/authoritativeWsSession';
import { startMatchServer, type MatchServerHandle } from '../server/ws/matchServer';

/** Joining on the results screen, and a rematch without the player who is gone. */

const ROOM: RoomConfiguration = { mode: 'score-brawl', arena: 'station', playerCount: 3, durationMinutes: 1 };
/** What a browser keeps for itself: the only proof of who held a seat. */
const token = (name: string) => ({ rejoinToken: `token-of-${name}`.padEnd(32, '0') });

function harness(options: WsSessionOptions = {}) {
  const messages: Array<{ target: string | null; message: WsServerMessage }> = [];
  const session = new AuthoritativeWsSession({
    playerIds: ['P1', 'P2', 'P3', 'P4'],
    allowRematch: true,
    onOutgoing: (target, message) => messages.push({ target, message }),
    ...options,
  });
  const sequences = new Map<string, number>();
  const send = (id: string, envelope: Record<string, unknown>) => {
    const sequence = (sequences.get(id) ?? 0) + 1;
    sequences.set(id, sequence);
    const from = messages.length;
    session.handleMessage(id, encodeClientEnvelope(
      { version: 1, sequence, ...envelope } as unknown as ClientSessionEnvelope));
    return messages.slice(from);
  };
  const errorCode = (sent: typeof messages, id: string): string | null => {
    for (const { target, message } of sent) {
      if (target === id && message.kind === 'error') return message.code;
    }
    return null;
  };
  /** Connects, asks for any slot and returns the granted slot or the error code. */
  const join = (id: string, extra: Record<string, unknown> = {}): string => {
    session.addConnection(id);
    const sent = send(id, { kind: 'join-request', playerIds: [], autoSlot: true, ...extra });
    for (const { target, message } of sent) {
      if (target === id && message.kind === 'join-result') return message.playerIds.join();
    }
    return errorCode(sent, id) as string;
  };
  const sentTo = (id: string) => messages.filter(entry => entry.target === id).map(entry => entry.message);
  const rematch = (id: string): string | null => errorCode(send(id, { kind: 'rematch' }), id);
  const finish = () => {
    while (session.phase === 'running') session.stepOnce();
    expect(session.phase).toBe('results');
  };
  /** Creates the room, seats everyone and plays one match to its result. */
  const playedMatch = (config: RoomConfiguration, ids: string[]) => {
    ids.forEach((id, index) => join(id, index === 0 ? { roomConfig: config } : {}));
    for (const id of ids) send(id, { kind: 'ready-request' });
    send(ids[0] as string, { kind: 'start-request' });
    expect(session.phase).toBe('running');
    finish();
  };
  const fighterIds = () => session.snapshot().state.fighters.map(fighter => fighter.id);
  return { session, messages, send, join, sentTo, rematch, finish, playedMatch, fighterIds };
}

const matchEnds = (messages: WsServerMessage[]) => messages.filter(message => message.kind === 'match-end');

describe('joining on the results screen', () => {
  it('seats a newcomer in the free slot and shows the finished match before the rematch', () => {
    const room = harness();
    room.playedMatch(ROOM, ['host', 'a', 'b']);
    const [ended] = matchEnds(room.messages.map(entry => entry.message));
    room.session.disconnect('b');

    expect(room.join('new')).toBe('P3');
    const kinds = room.sentTo('new').map(message => message.kind);
    expect(kinds.slice(-3)).toEqual(['match-start', 'snapshot', 'match-end']);
    expect(matchEnds(room.sentTo('new'))).toEqual([ended]);
    expect(room.session.phase).toBe('results');

    // The roster is whole again, so anyone may ask.
    expect(room.rematch('a')).toBeNull();
    expect(room.session.matchIdValue).toBe(2);
    expect(room.fighterIds()).toEqual(['P1', 'P2', 'P3']);
  });

  it('returns a player who dropped before the end to the held slot', () => {
    const room = harness({ rejoinWindowMs: 30_000 });
    room.join('host', { roomConfig: ROOM });
    room.join('a', token('a'));
    room.join('b');
    for (const id of ['host', 'a', 'b']) room.send(id, { kind: 'ready-request' });
    room.send('host', { kind: 'start-request' });
    room.session.disconnect('a');
    room.finish();
    expect(room.session.reservationCount).toBe(1);

    expect(room.join('back', token('a'))).toBe('P2');
    expect(room.session.reservationCount).toBe(0);
    expect(matchEnds(room.sentTo('back'))).toHaveLength(1);
    expect(room.rematch('b')).toBeNull();
    expect(room.fighterIds()).toEqual(['P1', 'P2', 'P3']);
  });

  it('still requires the room code, and stays closed without rematch', () => {
    const coded = harness({ roomCode: 'ABCDE' });
    const code = { roomCode: 'ABCDE' };
    coded.join('host', { roomConfig: ROOM, ...code });
    coded.join('a', code);
    coded.join('b', code);
    for (const id of ['host', 'a', 'b']) coded.send(id, { kind: 'ready-request' });
    coded.send('host', { kind: 'start-request' });
    coded.finish();
    coded.session.disconnect('b');
    expect(coded.join('none')).toBe('room-code-required');
    expect(coded.join('wrong', { roomCode: 'ZZZZZ' })).toBe('room-code-mismatch');
    expect(coded.join('right', code)).toBe('P3');
    expect(coded.join('extra', code)).toBe('room-full');

    const once = harness({ allowRematch: false });
    once.playedMatch(ROOM, ['host', 'a', 'b']);
    once.session.disconnect('b');
    expect(once.join('late')).toBe('match-complete');
  });

  it('does not hand a departed player\'s name to the newcomer', () => {
    const room = harness();
    room.join('host', { roomConfig: ROOM });
    room.join('a');
    room.join('b');
    room.send('b', { kind: 'identity-request', playerId: 'P3', name: 'Lähtijä', look: 'P3' });
    for (const id of ['host', 'a', 'b']) room.send(id, { kind: 'ready-request' });
    room.send('host', { kind: 'start-request' });
    room.finish();
    room.session.disconnect('b');
    room.join('new');

    // The newcomer's card is of the finished match; the name goes right after it.
    const end = room.messages.findIndex(entry => entry.target === 'new' && entry.message.kind === 'match-end');
    const later = room.messages.slice(end + 1).map(entry => entry.message)
      .filter(message => message.kind === 'identities');
    expect(end).toBeGreaterThan(-1);
    expect(later.map(message => message.players)).toEqual([[]]);
  });
});

describe('rematch without a missing player', () => {
  it('lets only the host start without them, and frees their slot', () => {
    const room = harness();
    room.playedMatch(ROOM, ['host', 'a', 'b']);
    room.session.disconnect('b');

    expect(room.rematch('a')).toBe('roster-incomplete');
    expect(room.session.phase).toBe('results');

    const tick = room.session.tick;
    expect(room.rematch('host')).toBeNull();
    expect(room.session.phase).toBe('running');
    expect(room.session.reservationCount).toBe(0);
    // Exactly the state a two-fighter match would start from: no idle dummy.
    const expected = createState({
      ids: ['P1', 'P2'], phase: 'countdown', durationMinutes: 1, startTick: tick,
      archetypes: lookArchetypes(['P1', 'P2'], id => id), specials: lookSpecials(['P1', 'P2'], id => id),
    });
    expect(room.session.snapshot().state).toEqual(expected);
    // Nobody slips into the running match.
    expect(room.join('during')).toBe('match-started');

    // On the next results screen the slot is open again, and counts again.
    room.finish();
    expect(room.join('next')).toBe('P3');
    expect(room.rematch('a')).toBeNull();
    expect(room.fighterIds()).toEqual(['P1', 'P2', 'P3']);
  });

  it('releases a held seat when the host starts without its owner', () => {
    const room = harness({ rejoinWindowMs: 30_000 });
    room.join('host', { roomConfig: ROOM });
    room.join('a');
    room.join('b');
    for (const id of ['host', 'a', 'b']) room.send(id, { kind: 'ready-request' });
    room.send('host', { kind: 'start-request' });
    room.session.disconnect('b');
    room.finish();

    expect(room.rematch('host')).toBeNull();
    expect(room.session.reservationCount).toBe(0);
    expect(room.session.playerCount).toBe(2);
    expect(room.fighterIds()).toEqual(['P1', 'P2']);
  });

  it('needs two players for a free-for-all', () => {
    const room = harness();
    room.playedMatch(ROOM, ['host', 'a', 'b']);
    room.session.disconnect('a');
    room.session.disconnect('b');
    expect(room.rematch('host')).toBe('roster-incomplete');
    expect(room.session.phase).toBe('results');
  });

  it('turns a vacated wave slot into a bot and keeps one enemy slot free', () => {
    const room = harness();
    room.playedMatch({ ...ROOM, mode: 'wave' }, ['host', 'a']);
    room.session.disconnect('a');
    expect(room.rematch('host')).toBeNull();
    expect(room.session.snapshot().state.fighters.map(fighter => fighter.team))
      .toEqual(['players', 'enemies', 'enemies']);

    room.finish();
    expect(room.join('b')).toBe('P2');
    expect(room.join('c')).toBe('room-full');
    expect(room.rematch('b')).toBeNull();
    expect(room.session.snapshot().state.fighters.map(fighter => fighter.team))
      .toEqual(['players', 'players', 'enemies']);
  });
});

describe('a seat held for a dropped player', () => {
  /** Three players mid-match, each with their own browser. */
  function running(options: WsSessionOptions = {}) {
    let now = 0;
    const room = harness({ rejoinWindowMs: 30_000, now: () => now, ...options });
    room.join('host', { roomConfig: ROOM, ...token('host') });
    room.join('a', token('a'));
    room.join('b', token('b'));
    for (const id of ['host', 'a', 'b']) room.send(id, { kind: 'ready-request' });
    room.send('host', { kind: 'start-request' });
    return { ...room, advance: (ms: number) => { now += ms; } };
  }

  it.each(['the match', 'the results screen'])('is never given to anyone else during %s', phase => {
    const room = running();
    room.session.disconnect('a');
    if (phase === 'the results screen') room.finish();
    const refused = phase === 'the match' ? 'match-started' : 'room-full';

    expect(room.join('newcomer', token('newcomer'))).toBe(refused);
    expect(room.join('old-client')).toBe(refused);
    // Naming the slot is no way around it, with or without the room code's blessing.
    for (const extra of [token('newcomer'), {}]) {
      const id = `claim-${Object.keys(extra).length}`;
      room.session.addConnection(id);
      const sent = room.send(id, { kind: 'join-request', playerIds: ['P2'], ...extra });
      expect(sent.some(entry => entry.message.kind === 'join-result')).toBe(false);
    }
    expect(room.session.reservedPlayerIds).toEqual(['P2']);
    expect(room.join('a-again', token('a'))).toBe('P2');
  });

  it('gives a newcomer the free slot and leaves the held one alone', () => {
    const room = running();
    room.session.disconnect('a');
    room.finish();
    room.session.disconnect('b');
    expect(room.join('newcomer', token('newcomer'))).toBe('P3');
    expect(room.join('a-again', token('a'))).toBe('P2');
  });

  it('gives two players who dropped together their own slots back, in either order', () => {
    const room = running();
    room.session.disconnect('a');
    room.session.disconnect('b');
    expect(room.join('b-again', token('b'))).toBe('P3');
    expect(room.join('a-again', token('a'))).toBe('P2');

    // The token follows the player to the next drop as well.
    room.session.disconnect('a-again');
    expect(room.join('a-third', token('a'))).toBe('P2');
  });

  it('frees the slot when the window expires', () => {
    const room = running();
    room.session.disconnect('a');
    room.finish();
    expect(room.join('early', token('newcomer'))).toBe('room-full');
    room.advance(30_001);
    expect(room.join('late', token('newcomer'))).toBe('P2');
    expect(room.session.reservationCount).toBe(0);
    expect(room.join('a-too-late', token('a'))).toBe('room-full');
  });

  it('is gone once the host has started without its owner', () => {
    const room = running();
    room.session.disconnect('a');
    room.finish();
    expect(room.rematch('host')).toBeNull();
    expect(room.join('a-again', token('a'))).toBe('match-started');
    expect(room.fighterIds()).toEqual(['P1', 'P3']);
    room.finish();
    expect(room.join('a-next', token('a'))).toBe('P2');
  });

  it('counts its owner in when they return before the host\'s rematch', () => {
    const room = running();
    room.session.disconnect('a');
    room.finish();
    expect(room.join('a-again', token('a'))).toBe('P2');
    expect(room.rematch('host')).toBeNull();
    expect(room.fighterIds()).toEqual(['P1', 'P2', 'P3']);
  });

  it('never repeats a token to anyone', () => {
    const room = running();
    room.session.disconnect('a');
    room.join('newcomer', token('newcomer'));
    room.join('a-again', token('a'));
    room.finish();
    expect(JSON.stringify(room.messages)).not.toContain('token-of-');
  });
});

describe('results screen with real clients', () => {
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

  it('keeps a dropped player\'s seat for the same browser, also after a reload', async () => {
    const log: string[] = [];
    server = await startMatchServer({
      host: '127.0.0.1', port: 0, startMode: 'manual', allowRematch: true, log: line => log.push(line),
    });
    const url = server.url as string;
    const kept = createRejoinToken();
    const host = new OnlineMatchController();
    let socket: WebSocket | null = null;
    const guest = new OnlineMatchController({
      rejoinToken: kept,
      socketFactory: (target, handlers) => {
        const opened = new WebSocket(target);
        socket = opened;
        opened.on('open', () => handlers.onOpen());
        opened.on('message', data => handlers.onMessage(String(data)));
        opened.on('close', () => handlers.onClose());
        opened.on('error', () => handlers.onError());
        return { send: data => opened.send(data), close: (code, reason) => opened.close(code, reason) };
      },
    });
    const stranger = new OnlineMatchController();
    // The same browser after a reload: a new controller with the stored token.
    const reloaded = new OnlineMatchController({ rejoinToken: kept });
    controllers.push(host, guest, stranger, reloaded);

    host.connect({ url, roomConfig: { ...ROOM, playerCount: 2 } });
    await waitFor('host join', () => host.connectionState === 'joined');
    guest.connect({ url });
    await waitFor('guest join', () => guest.connectionState === 'joined');
    host.requestReady();
    guest.requestReady();
    await waitFor('ready', () => host.lobbyState.readyPlayerIds.length === 2);
    host.requestHostStart();
    await waitFor('running', () => guest.connectionState === 'running');

    socket!.terminate();
    await waitFor('held seat', () => server!.room.reservationCount === 1);
    stranger.connect({ url });
    await waitFor('refusal', () => stranger.connectionState === 'error');
    expect(stranger.status.message).toContain('match-started');
    reloaded.connect({ url });
    await waitFor('return', () => reloaded.connectionState === 'running');
    expect(reloaded.playerId).toBe('P2');
    expect(log.join('\n')).not.toContain(kept);
  });

  it('puts a newcomer on the result card, keeps its names and plays the rematch', async () => {
    server = await startMatchServer({ host: '127.0.0.1', port: 0, startMode: 'manual', allowRematch: true });
    const url = server.url as string;
    const [host, leaver, newcomer] = [0, 1, 2].map(() => new OnlineMatchController()) as
      [OnlineMatchController, OnlineMatchController, OnlineMatchController];
    controllers.push(host, leaver, newcomer);
    host.setIdentity({ name: 'Isäntä' });
    leaver.setIdentity({ name: 'Lähtijä' });
    newcomer.setIdentity({ name: 'Uusi' });

    host.connect({ url, roomConfig: { ...ROOM, playerCount: 2 } });
    await waitFor('host join', () => host.connectionState === 'joined');
    leaver.connect({ url });
    await waitFor('lobby', () => host.identities.size === 2);
    host.requestReady();
    leaver.requestReady();
    await waitFor('ready', () => host.lobbyState.readyPlayerIds.length === 2);
    host.requestHostStart();
    await waitFor('running', () => leaver.connectionState === 'running');
    while (server.room.phase === 'running') server.room.stepOnce();
    await waitFor('results', () => host.connectionState === 'ended');

    leaver.disconnect();
    newcomer.connect({ url });
    await waitFor('newcomer results', () => newcomer.connectionState === 'ended');
    await waitFor('new name', () => host.identities.get('P2')?.name === 'Uusi');
    expect(newcomer.matchResult).toEqual(host.matchResult);
    // Both cards still name the player who played the match.
    expect(host.resultIdentities.get('P2')?.name).toBe('Lähtijä');
    expect(newcomer.resultIdentities.get('P2')?.name).toBe('Lähtijä');

    newcomer.requestRematch();
    await waitFor('rematch', () =>
      host.connectionState === 'running' && newcomer.connectionState === 'running');
    expect(newcomer.matchStart?.matchId).toBe(2);
    expect(newcomer.identities.get('P2')?.name).toBe('Uusi');
  });
});
