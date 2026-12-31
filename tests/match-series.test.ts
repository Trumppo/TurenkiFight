import { describe, expect, it } from 'vitest';
import { localMatchSetup, matchOptionsSummary } from '../src/game/presentation/localMatchOptions';
import { decodeWsServerMessage, encodeWsServerMessage, type WsServerMessage } from '../src/game/networking/wsMessages';
import {
  decodeClientEnvelope,
  encodeClientEnvelope,
  type ClientSessionEnvelope,
  type RoomConfiguration,
} from '../src/game/session/sessionEnvelope';
import { matchWinnerSide, newSeries, recordMatch, winsNeeded, type SeriesState } from '../src/game/simulation/series';
import {
  matchPointCountdown, matchPointSides, matchPointText, playingSides,
  seriesChampionText, seriesHudText, seriesKicker, seriesResultText,
} from '../src/game/presentation/seriesText';
import type { GameState } from '../src/game/simulation/types';
import { AuthoritativeWsSession } from '../server/ws/authoritativeWsSession';

/** WP3: a series of matches with a running score. The simulation knows nothing of it. */

describe('series rules', () => {
  it('is a single match by default and needs a majority of wins otherwise', () => {
    expect([1, 3, 5].map(length => winsNeeded(length as 1 | 3 | 5))).toEqual([1, 2, 3]);
    expect(newSeries(1)).toEqual({ length: 1, played: 0, standings: [], winner: null });
  });

  it('counts wins, gives a draw to nobody and ends when a side has enough', () => {
    let series = recordMatch(newSeries(3), 'P2');
    series = recordMatch(series, null);
    expect(series).toEqual({ length: 3, played: 2, standings: [{ id: 'P2', wins: 1 }], winner: null });
    series = recordMatch(series, 'P1');
    expect(series.winner).toBeNull();
    series = recordMatch(series, 'P1');
    // Most wins first.
    expect(series).toEqual({
      length: 3, played: 4, standings: [{ id: 'P1', wins: 2 }, { id: 'P2', wins: 1 }], winner: 'P1',
    });
  });

  it('starts a new series after a decided one', () => {
    let series: SeriesState = newSeries(3);
    for (const side of ['P1', 'P1']) series = recordMatch(series, side);
    expect(recordMatch(series, 'P3')).toEqual({ length: 3, played: 1, standings: [{ id: 'P3', wins: 1 }], winner: null });
  });

  it('gives a free-for-all win to the winner and a wave win to a team', () => {
    expect(matchWinnerSide('score-brawl', 'time', 'P4')).toBe('P4');
    expect(matchWinnerSide('deathmatch', 'frag-limit', null)).toBeNull();
    expect(matchWinnerSide('last-man-standing', 'elimination', 'P2')).toBe('P2');
    // Wave is co-op: clearing the waves is the players' win, whoever scored most.
    expect(matchWinnerSide('wave', 'waves-cleared', null)).toBe('players');
    expect(matchWinnerSide('wave', 'time', 'P1')).toBe('enemies');
  });
});

const ROOM: RoomConfiguration = { mode: 'score-brawl', arena: 'station', playerCount: 3, durationMinutes: 1 };
const BEST_OF_3: RoomConfiguration = { ...ROOM, seriesLength: 3 };

describe('series on the wire', () => {
  const join = (config: string) => '{"version":1,"kind":"join-request","sequence":1,"playerIds":[],"autoSlot":true,' +
    `"roomConfig":{"mode":"score-brawl","arena":"station","playerCount":4,"durationMinutes":1${config}}}`;

  it('adds an optional series length to the room, omitted for a single match', () => {
    for (const extra of ['', ',"seriesLength":3', ',"items":false,"seriesLength":5']) {
      expect(encodeClientEnvelope(decodeClientEnvelope(join(extra))), extra).toBe(join(extra));
    }
    for (const bad of [',"seriesLength":1', ',"seriesLength":2', ',"seriesLength":"3"', ',"seriesLength":7']) {
      expect(() => decodeClientEnvelope(join(bad)), bad).toThrow();
    }
  });

  it('shows the length in the lobby and sends the running score', () => {
    const decode = (value: object) => decodeWsServerMessage(JSON.stringify(value));
    const lobby = {
      version: 1, kind: 'lobby-state', requiredPlayerIds: ['P1', 'P2'], playerIds: ['P1'], readyPlayerIds: [],
      hostPlayerId: 'P1', mode: 'score-brawl', arena: 'station', durationMinutes: 1,
    };
    expect(decode({ ...lobby, seriesLength: 5 })).toEqual({ ...lobby, seriesLength: 5 });
    for (const bad of [1, 2, '3', null]) expect(() => decode({ ...lobby, seriesLength: bad })).toThrow();

    const series = {
      version: 1, kind: 'series', length: 3, played: 3,
      standings: [{ id: 'P1', wins: 2 }, { id: 'P2', wins: 1 }], winner: 'P1',
    };
    expect(decode(series)).toEqual(series);
    const open = { ...series, standings: [{ id: 'players', wins: 1 }], played: 1, winner: null };
    expect(decode(open)).toEqual(open);
    for (const bad of [
      { length: 1 }, { length: 4 }, { played: -1 }, { played: 2 }, { winner: 'P2' }, { winner: 'P3' }, { winner: null },
      { standings: [{ id: 'P1', wins: 3 }] }, { standings: [{ id: 'P1', wins: 0 }] },
      { standings: [{ id: 'P1', wins: 1 }, { id: 'P1', wins: 1 }] }, { standings: [{ id: 'P1' }] },
      { extra: true },
    ]) {
      expect(() => decode({ ...series, ...bad }), JSON.stringify(bad)).toThrow();
    }
  });
});

function harness(options: { rejoinWindowMs?: number } = {}) {
  const messages: Array<{ target: string | null; message: WsServerMessage }> = [];
  const session = new AuthoritativeWsSession({
    playerIds: ['P1', 'P2', 'P3', 'P4'],
    allowRematch: true,
    ...options,
    onOutgoing: (target, message) => messages.push({ target, message: decodeWsServerMessage(encodeWsServerMessage(message)) }),
  });
  const sequences = new Map<string, number>();
  const send = (id: string, envelope: Record<string, unknown>) => {
    const sequence = (sequences.get(id) ?? 0) + 1;
    sequences.set(id, sequence);
    return session.handleMessage(id, encodeClientEnvelope(
      { version: 1, sequence, ...envelope } as unknown as ClientSessionEnvelope));
  };
  const join = (id: string, roomConfig?: RoomConfiguration, rejoinToken?: string) => {
    session.addConnection(id);
    send(id, {
      kind: 'join-request', playerIds: [], autoSlot: true,
      ...(roomConfig ? { roomConfig } : {}), ...(rejoinToken ? { rejoinToken } : {}),
    });
  };
  const last = <K extends WsServerMessage['kind']>(kind: K, target?: string) =>
    [...messages].reverse().find(m => m.message.kind === kind && (target === undefined || m.target === target))
      ?.message as Extract<WsServerMessage, { kind: K }> | undefined;
  const score = () => {
    const series = last('series');
    return series && Object.fromEntries(series.standings.map(entry => [entry.id, entry.wins]));
  };
  const ready = (...ids: string[]) => { for (const id of ids) send(id, { kind: 'ready-request' }); };
  const start = (...ids: string[]) => { ready(...ids); send(ids[0] as string, { kind: 'start-request' }); };
  const state = () => (session as unknown as { state: GameState }).state;
  /** Ends the running match; `winner` is the only fighter with a score, or nobody. */
  const finish = (winner: string | null) => {
    for (const fighter of state().fighters) fighter.score = fighter.id === winner ? 5 : 0;
    state().countdownTicks = 1;
    state().remainingTicks = 1;
    for (let tick = 0; tick < 600 && session.phase === 'running'; tick += 1) session.stepOnce();
    expect(session.phase).toBe('results');
  };
  const configure = (config: RoomConfiguration, id = 'host') => send(id, { kind: 'room-config-request', roomConfig: config });
  const rematch = (id = 'host') => send(id, { kind: 'rematch' });
  return { session, messages, send, join, last, score, ready, start, state, finish, configure, rematch };
}

describe('series in a room', () => {
  it('sends nothing about series in a single-match room', () => {
    const room = harness();
    room.join('host', ROOM);
    room.join('guest');
    room.start('host', 'guest', 'guest');
    room.configure(ROOM);
    expect(room.messages.some(({ message }) => message.kind === 'series')).toBe(false);
    expect(room.last('lobby-state')!.seriesLength).toBeUndefined();
  });

  it('keeps the score over matches, names the winner and then starts afresh', () => {
    const room = harness();
    room.join('host', { ...BEST_OF_3, botCount: 1 });
    room.join('guest');
    expect(room.last('lobby-state')!.seriesLength).toBe(3);
    room.start('host', 'guest');
    expect(room.last('series')).toMatchObject({ length: 3, played: 0, standings: [], winner: null });

    room.finish('P1');
    expect(room.score()).toEqual({ P1: 1 });
    // The score reaches the clients before the result that shows it.
    const kinds = room.messages.map(({ message }) => message.kind);
    expect(kinds.lastIndexOf('series')).toBeLessThan(kinds.lastIndexOf('match-end'));

    room.rematch('guest');
    expect(room.last('series')).toMatchObject({ played: 1, standings: [{ id: 'P1', wins: 1 }] });
    room.finish(null);
    expect(room.last('series')).toMatchObject({ played: 2, winner: null });
    room.rematch();
    room.finish('P1');
    expect(room.last('series')).toMatchObject({ played: 3, standings: [{ id: 'P1', wins: 2 }], winner: 'P1' });

    room.rematch();
    expect(room.last('series')).toMatchObject({ played: 0, standings: [], winner: null });
  });

  it('leaves the simulation exactly as a single match', () => {
    const [single, series] = [harness(), harness()];
    for (const [room, config] of [[single, ROOM], [series, BEST_OF_3]] as const) {
      room.join('host', { ...config, botCount: 2 });
      room.start('host');
      for (let tick = 0; tick < 900; tick += 1) room.session.stepOnce();
    }
    expect(series.state()).toEqual(single.state());
  });

  it('is reset by a return to the lobby and by a new length', () => {
    const room = harness();
    room.join('host', BEST_OF_3);
    room.join('guest');
    room.join('third');
    room.start('host', 'guest', 'third');
    room.finish('P2');
    room.send('host', { kind: 'lobby-request' });
    expect(room.last('lobby-state')!.seriesLength).toBe(3);
    room.configure({ ...ROOM, seriesLength: 5 });
    expect(room.last('lobby-state')!.seriesLength).toBe(5);
    expect(room.last('lobby-state')!.readyPlayerIds).toEqual([]);
    room.start('host', 'guest', 'third');
    expect(room.last('series')).toMatchObject({ length: 5, played: 0, standings: [] });
  });

  it('lets only the host choose the length', () => {
    const room = harness();
    room.join('host', ROOM);
    room.join('guest');
    room.configure(BEST_OF_3, 'guest');
    expect(room.last('error', 'guest')!.code).toBe('host-only');
    expect(room.last('lobby-state')!.seriesLength).toBeUndefined();
  });

  it('does not hand a leaver\'s wins to whoever takes the seat', () => {
    const room = harness();
    room.join('host', BEST_OF_3);
    room.join('guest');
    room.join('third');
    room.start('host', 'guest', 'third');
    room.finish('P2');
    room.session.disconnect('guest');
    room.join('newcomer');
    expect(room.last('join-result', 'newcomer')!.playerIds).toEqual(['P2']);
    // Everyone, the newcomer included, is told the seat starts from nothing.
    expect(room.last('series')!.standings).toEqual([]);
    room.rematch();
    expect(room.score()).toEqual({});
  });

  it('keeps the wins of a player who comes back with the same token', () => {
    const room = harness();
    room.join('host', BEST_OF_3, 'host-token-0000000001');
    room.join('guest', undefined, 'guest-token-000000001');
    room.join('third', undefined, 'third-token-000000001');
    room.start('host', 'guest', 'third');
    room.finish('P2');
    room.session.disconnect('guest');
    room.join('guest-again', undefined, 'guest-token-000000001');
    expect(room.last('series', 'guest-again')!.standings).toEqual([{ id: 'P2', wins: 1 }]);
    room.rematch();
    expect(room.score()).toEqual({ P2: 1 });
  });

  it('tells a player who rejoins a running match the score', () => {
    const room = harness({ rejoinWindowMs: 30_000 });
    room.join('host', BEST_OF_3, 'host-token-0000000001');
    room.join('guest', undefined, 'guest-token-000000001');
    room.join('third', undefined, 'third-token-000000001');
    room.start('host', 'guest', 'third');
    room.finish('P2');
    room.rematch();
    room.session.disconnect('guest');
    room.join('guest-again', undefined, 'guest-token-000000001');
    expect(room.last('series', 'guest-again')).toMatchObject({ played: 1, standings: [{ id: 'P2', wins: 1 }] });
  });

  it('scores a wave series by team', () => {
    const room = harness();
    room.join('host', { ...BEST_OF_3, mode: 'wave' });
    room.start('host');
    room.finish(null);
    expect(room.score()).toEqual({ enemies: 1 });
    room.rematch();
    room.finish(null);
    expect(room.last('series')).toMatchObject({ winner: 'enemies', standings: [{ id: 'enemies', wins: 2 }] });
  });
});

describe('series in the local lobby', () => {
  it('is named in the summary and never reaches the simulation', () => {
    const options = { botDifficulty: 'normal', items: true, hazards: true, durationMinutes: 2, seriesLength: 5 } as const;
    expect(localMatchSetup(options)).toEqual({});
    expect(matchOptionsSummary(options)).toBe(' · BEST OF 5');
    expect(matchOptionsSummary({ ...options, seriesLength: 1 })).toBe('');
  });
});

describe('series texts', () => {
  const label = (id: string) => `Aino · ${id}`;
  const open: SeriesState = { length: 3, played: 1, standings: [{ id: 'P2', wins: 1 }], winner: null };
  const won: SeriesState = {
    length: 3, played: 3, standings: [{ id: 'P2', wins: 2 }, { id: 'P1', wins: 1 }], winner: 'P2',
  };

  it('shows which match is being played and the score', () => {
    expect(seriesHudText({ ...open, played: 0, standings: [] }, false, label)).toBe('BEST OF 3 · MATCH 1 · NO WINS YET');
    expect(seriesHudText(open, false, label)).toBe('BEST OF 3 · MATCH 2 · Aino · P2 1');
    expect(seriesHudText(open, true, label)).toBe('BEST OF 3 · AFTER MATCH 1 · Aino · P2 1');
    expect(seriesHudText(won, true, label)).toBe('BEST OF 3 · Aino · P2 WINS THE SERIES · Aino · P2 2 · Aino · P1 1');
  });

  it('says on the result card whether the series goes on or who took it', () => {
    expect(seriesKicker(open)).toBe('MATCH 1 · BEST OF 3');
    expect(seriesKicker(won)).toBe('SERIES CHAMPION');
    expect(seriesResultText(open, label)).toBe('SERIES · FIRST TO 2 WINS · Aino · P2 1');
    expect(seriesResultText(won, label)).toBe('Aino · P2 WINS THE SERIES · Aino · P2 2 · Aino · P1 1');
    const team: SeriesState = { length: 5, played: 3, standings: [{ id: 'enemies', wins: 3 }], winner: 'enemies' };
    expect(seriesChampionText(team, label)).toBe('ENEMIES WIN THE SERIES');
    expect(seriesKicker(team)).toBe('SERIES LOST');
  });
});

describe('series match point', () => {
  const label = (id: string) => `Aino · ${id}`;
  const everyone = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8'];
  const after = (length: 1 | 3 | 5, ...sides: Array<string | null>) =>
    sides.reduce<SeriesState>((series, side) => recordMatch(series, side as SeriesState['winner']), newSeries(length));

  it('is one win short of 2 of 3 and of 3 of 5', () => {
    expect(matchPointSides(newSeries(3), everyone)).toEqual([]);
    expect(matchPointSides(after(3, 'P2'), everyone)).toEqual(['P2']);
    expect(matchPointSides(after(5, 'P2'), everyone)).toEqual([]);
    expect(matchPointSides(after(5, 'P2', 'P2'), everyone)).toEqual(['P2']);
    expect(matchPointSides(after(3, 'P2', 'P1'), everyone)).toEqual(['P1', 'P2']);
    // Only the sides on two wins, not the one still on one.
    expect(matchPointSides(after(5, 'P2', 'P2', 'P1'), everyone)).toEqual(['P2']);
  });

  it('adds no win for a draw, however many matches were played', () => {
    expect(matchPointSides(after(3, null, null, null), everyone)).toEqual([]);
    expect(matchPointSides(after(5, 'P2', null, null, null), everyone)).toEqual([]);
    expect(matchPointSides(after(3, 'P2', null, null), everyone)).toEqual(['P2']);
  });

  it('is never said of a single match, a decided series or a side that is not playing', () => {
    expect(matchPointSides(newSeries(1), everyone)).toEqual([]);
    // A single match has no wins to be short of, even with a score handed to it.
    expect(matchPointSides({ length: 1, played: 0, standings: [{ id: 'P1', wins: 0 }], winner: null }, everyone)).toEqual([]);
    expect(matchPointSides(after(3, 'P2', 'P1', 'P2'), everyone)).toEqual([]);
    expect(matchPointSides(after(3, 'P2'), ['P1', 'P3'])).toEqual([]);
    // A new series after a decided one starts without it.
    expect(matchPointSides(after(3, 'P2', 'P2', null), everyone)).toEqual([]);
  });

  it('goes by team in a wave series', () => {
    const fighters = [{ id: 'P1', team: 'players' }, { id: 'P2', team: 'enemies' }, { id: 'P3', team: 'enemies' }];
    const wave = playingSides({ mode: 'wave', fighters } as unknown as GameState);
    expect(wave).toEqual(['players', 'enemies']);
    expect(playingSides({ mode: 'score-brawl', fighters } as unknown as GameState)).toEqual(['P1', 'P2', 'P3']);
    expect(matchPointSides(after(3, 'enemies'), wave)).toEqual(['enemies']);
    expect(matchPointText(matchPointSides(after(5, 'players', 'enemies', 'players', 'enemies'), wave)))
      .toBe('MATCH POINT: ENEMIES & PLAYERS');
  });

  it('marks the HUD line and the countdown once, and counts many sides', () => {
    const series = after(3, 'P2');
    expect(seriesHudText(series, false, label, everyone))
      .toBe('MATCH POINT: P2 · BEST OF 3 · MATCH 2 · Aino · P2 1');
    expect(seriesHudText(series, true, label, everyone))
      .toBe('MATCH POINT: P2 · BEST OF 3 · AFTER MATCH 1 · Aino · P2 1');
    expect(seriesHudText(series, false, label)).not.toContain('MATCH POINT');
    expect(matchPointText(matchPointSides(after(3, ...everyone), everyone))).toBe('MATCH POINT: 8 SIDES');

    const countdown = { short: 'START 3', full: 'START 3 · SCORE BRAWL' };
    expect(matchPointCountdown(countdown, [])).toEqual(countdown);
    expect(matchPointCountdown(countdown, ['P2'])).toEqual({
      short: 'START 3 · MATCH POINT', full: 'START 3 · MATCH POINT: P2 · SCORE BRAWL',
    });
  });
});
