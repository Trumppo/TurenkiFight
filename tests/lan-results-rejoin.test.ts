import { afterEach, describe, expect, it } from 'vitest';
import { OnlineMatchController } from '../src/game/networking/onlineMatchController';
import type { WsServerMessage } from '../src/game/networking/wsMessages';
import {
  encodeClientEnvelope,
  type ClientSessionEnvelope,
  type RoomConfiguration,
} from '../src/game/session/sessionEnvelope';
import { createState } from '../src/game/simulation/step';
import { AuthoritativeWsSession, type WsSessionOptions } from '../server/ws/authoritativeWsSession';
import { startMatchServer, type MatchServerHandle } from '../server/ws/matchServer';

/** Joining on the results screen, and a rematch without the player who is gone. */

const ROOM: RoomConfiguration = { mode: 'score-brawl', arena: 'station', playerCount: 3, durationMinutes: 1 };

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
    room.join('a');
    room.join('b');
    for (const id of ['host', 'a', 'b']) room.send(id, { kind: 'ready-request' });
    room.send('host', { kind: 'start-request' });
    room.session.disconnect('a');
    room.finish();
    expect(room.session.reservationCount).toBe(1);

    expect(room.join('back')).toBe('P2');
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
    const expected = createState({ ids: ['P1', 'P2'], phase: 'countdown', durationMinutes: 1 });
    expected.tick = tick;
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
