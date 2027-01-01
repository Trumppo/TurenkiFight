import { describe, expect, it } from 'vitest';
import { encodeClientEnvelope, type ClientSessionEnvelope } from '../src/game/session/sessionEnvelope';
import type { WsServerMessage } from '../src/game/networking/wsMessages';
import { AuthoritativeWsSession, type WsSessionOptions } from '../server/ws/authoritativeWsSession';

/** RECONNECT-TAKEOVER: the host role passes on and the room and match go on. */

const TOKENS = ['a', 'b', 'c'].map(letter => letter.repeat(32));

function room(options: WsSessionOptions = {}) {
  let now = 0;
  const sent: WsServerMessage[] = [];
  const session = new AuthoritativeWsSession({
    playerIds: ['P1', 'P2', 'P3'],
    openingCountdown: false,
    rejoinWindowMs: 30_000,
    hostSuccession: true,
    now: () => now,
    onOutgoing: (_target, message) => sent.push(message),
    ...options,
  });
  const sequences = new Map<string, number>();
  const send = (id: string, body: Record<string, unknown>) => {
    const sequence = (sequences.get(id) ?? 0) + 1;
    sequences.set(id, sequence);
    return session.handleMessage(id, encodeClientEnvelope({ version: 1, sequence, ...body } as ClientSessionEnvelope));
  };
  const join = (id: string, slot: number) => {
    session.addConnection(id);
    return send(id, { kind: 'join-request', rejoinToken: TOKENS[slot - 1], playerIds: [`P${slot}`] });
  };
  const lobby = () => sent.filter(message => message.kind === 'lobby-state').at(-1) as
    Extract<WsServerMessage, { kind: 'lobby-state' }>;
  return { session, sent, send, join, lobby, advance: (ms: number) => { now += ms; session.expireReservations(); } };
}

function running(options: WsSessionOptions = {}) {
  const match = room(options);
  match.join('one', 1);
  match.join('two', 2);
  match.join('three', 3);
  match.session.beginMatch();
  match.session.stepOnce();
  return match;
}

describe('host handover', () => {
  it('passes the role on when the host drops mid-match; the match goes on and the old host returns as a player', () => {
    const { session, join, lobby } = running();
    expect(session.disconnect('one')).toEqual(['P1']);
    expect(session.phase).toBe('running');
    expect(session.stepOnce().stepped).toBe(true);
    expect(session.hostConnectionId).toBe('two');
    expect(lobby().hostPlayerId).toBe('P2');
    expect(session.reservedPlayerIds).toEqual(['P1']);
    expect(join('again', 1)?.accepted).toBe(true);
    expect(session.hostConnectionId).toBe('two');
  });

  it('passes the role on when the host leaves mid-match, and holds no seat for a leaver', () => {
    const { session, send, lobby } = running();
    send('one', { kind: 'leave-request' });
    expect(session.phase).toBe('running');
    expect(session.hostConnectionId).toBe('two');
    expect(lobby()).toMatchObject({ hostPlayerId: 'P2', playerIds: ['P2', 'P3'] });
    expect(session.reservationCount).toBe(0);
  });

  it('passes the role on in the lobby, and the new host can start', () => {
    const { session, send, join } = room();
    join('one', 1);
    join('two', 2);
    join('three', 3);
    session.disconnect('one');
    expect(session.hostConnectionId).toBe('two');
    expect(session.phase).toBe('lobby');
    join('one-again', 1);
    for (const id of ['two', 'three', 'one-again']) send(id, { kind: 'ready-request' });
    send('two', { kind: 'start-request' });
    expect(session.phase).toBe('running');
  });

  it('passes the role on on the result screen, and the new host can return to the lobby', () => {
    const { session, send } = running({ allowRematch: true });
    for (let tick = 0; tick < 7300 && session.phase === 'running'; tick++) session.stepOnce();
    expect(session.phase).toBe('results');
    session.disconnect('one');
    expect(session.hostConnectionId).toBe('two');
    send('two', { kind: 'lobby-request' });
    expect(session.phase).toBe('lobby');
  });

  it('keeps a room whose only player reloads mid-match, until the seat expires', () => {
    const match = room({ playerIds: ['P1', 'P2'] });
    match.join('one', 1);
    match.join('two', 2);
    match.session.beginMatch();
    match.session.disconnect('two');
    match.session.disconnect('one');
    expect(match.session.phase).toBe('running');
    expect(match.session.hostConnectionId).toBeNull();
    // Whoever returns first is the host.
    match.join('two-again', 2);
    expect(match.session.hostConnectionId).toBe('two-again');
    match.session.disconnect('two-again');
    match.advance(29_999);
    expect(match.session.phase).toBe('running');
    match.advance(1);
    expect(match.session.phase).toBe('closed');
  });

  it('closes a lobby that the only player leaves', () => {
    const { session, join } = room();
    join('one', 1);
    session.disconnect('one');
    expect(session.phase).toBe('closed');
  });

  it('still closes on host loss without succession', () => {
    const { session, sent } = running({ hostSuccession: false });
    session.disconnect('one');
    expect(session.phase).toBe('closed');
    expect(sent.at(-1)).toMatchObject({ kind: 'session-closed', reason: 'host-lost' });
  });
});
