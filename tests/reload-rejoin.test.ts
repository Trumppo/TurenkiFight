import { afterEach, describe, expect, it } from 'vitest';
import { startMatchServer, type MatchServerHandle } from '../server/ws/matchServer';
import { OnlineMatchController } from '../src/game/networking/onlineMatchController';
import { createRejoinToken } from '../src/game/networking/onlineMatchController';
import { clearResumeHint, loadResumeHint, saveResumeHint } from '../src/game/networking/resumeHint';

/** RECONNECT-TAKEOVER: a reload keeps the seat, LEAVE gives it up. */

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

const page = (rejoinToken: string): OnlineMatchController => {
  const controller = new OnlineMatchController({ rejoinToken });
  controllers.push(controller);
  return controller;
};

async function running() {
  server = await startMatchServer({ host: '127.0.0.1', port: 0, startMode: 'manual' });
  const url = server.url as string;
  const tokens = [createRejoinToken(), createRejoinToken()] as const;
  const host = page(tokens[0]);
  const guest = page(tokens[1]);
  host.connect({ url, roomConfig: { mode: 'score-brawl', arena: 'station', playerCount: 2, durationMinutes: 1 } });
  await waitFor('host join', () => host.connectionState === 'joined');
  guest.connect({ url });
  await waitFor('lobby', () => host.lobbyState.playerIds.length === 2 && guest.connectionState === 'joined');
  host.requestReady();
  guest.requestReady();
  await waitFor('ready', () => host.lobbyState.readyPlayerIds.length === 2);
  host.requestHostStart();
  await waitFor('running', () => guest.connectionState === 'running');
  return { url, tokens, host, guest };
}

describe('reload and LEAVE mid-match', () => {
  it('holds the seat of a reloading page, which gets it back', async () => {
    const { url, tokens, host, guest } = await running();
    guest.disconnect({ keepSeat: true });
    await waitFor('held seat', () => server!.room.reservationCount === 1);
    const reloaded = page(tokens[1]);
    reloaded.connect({ url });
    await waitFor('back in the match', () => reloaded.connectionState === 'running');
    expect(reloaded.playerId).toBe('P2');
    expect(host.connectionState).toBe('running');
  });

  it('gives a reloading host the seat back as a player', async () => {
    const { url, tokens, host, guest } = await running();
    host.disconnect({ keepSeat: true });
    await waitFor('handover', () => guest.lobbyState.hostPlayerId === 'P2');
    const reloaded = page(tokens[0]);
    reloaded.connect({ url });
    await waitFor('back in the match', () => reloaded.connectionState === 'running');
    expect(reloaded.playerId).toBe('P1');
    await waitFor('lobby state', () => reloaded.lobbyState.hostPlayerId === 'P2');
  });

  it('frees the seat on LEAVE', async () => {
    const { url, tokens, host, guest } = await running();
    guest.disconnect();
    await waitFor('freed seat', () => server!.room.playerCount === 1);
    expect(server!.room.reservationCount).toBe(0);
    const again = page(tokens[1]);
    again.connect({ url });
    await waitFor('refusal', () => again.connectionState === 'error');
    expect(again.status.message).toContain('match-started');
    expect(host.connectionState).toBe('running');
  });

  it('tells the result screen about a new host', async () => {
    await server?.close();
    const { host, guest } = await running();
    const room = server!.room;
    while (room.phase === 'running') room.stepOnce();
    await waitFor('results', () => guest.connectionState === 'ended');
    host.disconnect();
    await waitFor('new host', () => guest.lobbyState.hostPlayerId === guest.playerId);
    expect(guest.connectionState).toBe('ended');
  });
});

describe('resume hint', () => {
  const memory = (): Storage => {
    const values = new Map<string, string>();
    return {
      getItem: key => values.get(key) ?? null,
      setItem: (key, value) => { values.set(key, value); },
      removeItem: key => { values.delete(key); },
    } as Storage;
  };

  it('round-trips, clears and ignores junk or unavailable storage', () => {
    const storage = memory();
    const hint = { server: 'ws://192.168.1.2:8787', roomCode: 'ABCDE', slot: '' };
    saveResumeHint(() => storage, 'key', hint);
    expect(loadResumeHint(() => storage, 'key')).toEqual(hint);
    clearResumeHint(() => storage, 'key');
    expect(loadResumeHint(() => storage, 'key')).toBeNull();
    storage.setItem('key', '{"server":1}');
    expect(loadResumeHint(() => storage, 'key')).toBeNull();
    storage.setItem('key', 'not json');
    expect(loadResumeHint(() => storage, 'key')).toBeNull();
    const blocked = (): Storage => { throw new Error('blocked'); };
    saveResumeHint(blocked, 'key', hint);
    expect(loadResumeHint(blocked, 'key')).toBeNull();
  });
});
