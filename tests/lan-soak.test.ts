import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { botInput } from '../src/game/input/botPolicy';
import type { BrowserSocketFactory } from '../src/game/networking/browserWsAdapter';
import { OnlineMatchController } from '../src/game/networking/onlineMatchController';
import { LOOK_IDS } from '../src/game/session/playerIdentity';
import { startDelayProxy, type DelayProxy } from './browser/delayProxy';
import type { RoomConfiguration } from '../src/game/session/sessionEnvelope';
import { TICK_RATE } from '../src/game/simulation/step';
import { parseServeLanArgs, startLanHost } from '../server/lan/lanHost';
import type { MatchServerHandle } from '../server/ws/matchServer';

/**
 * LAN party soak: eight production client controllers against the real LAN host
 * over real loopback WebSockets, with rematches, new rooms, leaves and drops.
 *
 * Only the clock is virtual. Server and client timers run on it, and the driver
 * moves it three ticks at a time, then waits until the sockets are quiet (a
 * WebSocket ping round trip per client). A one-minute match takes seconds and
 * the message order does not depend on the speed of the machine. How long a run
 * takes does, so a hang is caught where it happens (a socket that stops answering,
 * or sockets that never go quiet) and not by a limit on the whole run.
 *
 * `npm test` runs one pass of the scenario list; `npm run soak:lan` runs 50
 * matches. `SOAK_MATCHES` overrides either.
 *
 * `SOAK_IMPAIRED` adds a separate run on the real clock through an artificially
 * delayed local link (second suite below, `docs/LAN_SOAK_IMPAIRED.md`).
 */

const CLIENTS = 8;
const STEP_TICKS = 3;
const STEP_MS = (STEP_TICKS * 1000) / TICK_RATE;
/** Longer than any server or client deadline that a wait may depend on. */
const WAIT_LIMIT_MS = 45_000;
/** Real time one round of socket I/O may take before the run counts as hung. */
const STALL_LIMIT_MS = 10_000;

/** Whole stories of one evening; each plays at least one match. */
const SCENARIOS = [
  'plain',
  'lobby-churn',
  'drop-and-rejoin',
  'leave-mid-match',
  'host-leaves-mid-match',
  'leave-at-results',
  'drop-past-the-end',
  'host-drops-at-results',
  'vanished-in-lobby',
  'vanished-mid-match',
  'host-vanishes-in-lobby',
  'bots',
  'back-to-lobby',
] as const;
type Scenario = (typeof SCENARIOS)[number];

const ROOMS: readonly RoomConfiguration[] = [
  { mode: 'score-brawl', arena: 'station', playerCount: 8, durationMinutes: 1 },
  { mode: 'deathmatch', arena: 'mesku', playerCount: 8, durationMinutes: 1 },
  { mode: 'last-man-standing', arena: 'kkauppa', playerCount: 8, durationMinutes: 1 },
  { mode: 'wave', arena: 'station', playerCount: 8, durationMinutes: 1 },
  { mode: 'score-brawl', arena: 'kkauppa', playerCount: 4, durationMinutes: 1 },
];

const matchTarget = Number(process.env.SOAK_MATCHES ?? (import.meta.env.MODE === 'soak' ? 50 : 1));

/** `SOAK_IMPAIRED`: unset or 0 skips, `smoke` plays one match, `full` ten, a number that many. */
function impairedMatches(value: string | undefined): number {
  if (value === undefined || value === '' || value === '0') return 0;
  if (value === 'smoke') return 1;
  if (value === 'full') return 10;
  if (/^[1-9]\d{0,2}$/.test(value)) return Number(value);
  // A typo must not look like a passed run.
  throw new Error(`SOAK_IMPAIRED must be smoke, full or a match count, not "${value}"`);
}

const impairedTarget = impairedMatches(process.env.SOAK_IMPAIRED);

// Captured before the clock is faked: socket I/O still needs the real loop.
const yieldToIo = (): Promise<void> => new Promise(resolve => setImmediate(resolve));
const realNow = process.hrtime.bigint.bind(process.hrtime);
const realSetTimeout = setTimeout;
const realClearTimeout = clearTimeout;

setFlagsFromString('--expose-gc');
const collectGarbage = runInNewContext('gc') as () => void;

type Client = {
  readonly name: string;
  readonly controller: OnlineMatchController;
  socket: WebSocket | null;
};

class Evening {
  readonly clients: Client[] = [];
  private readonly sockets = new Set<WebSocket>();
  private sent = 0;
  private pendingUpgrades = 0;
  matches = 0;
  rooms = 0;
  snapshotChecks = 0;
  private roomConfig = ROOMS[0]!;
  /** Nobody presses anything, so no story is cut short by an early knockout. */
  private calm = false;

  constructor(readonly server: MatchServerHandle) {
    for (let index = 0; index < CLIENTS; index += 1) {
      const client: Client = {
        name: `Pelaaja ${index + 1}`,
        socket: null,
        controller: new OnlineMatchController({ socketFactory: this.factory(() => client) }),
      };
      client.controller.setInputReader(() => {
        const state = client.controller.latestState();
        const playerId = client.controller.playerId;
        return !this.calm && state?.fighters.some(fighter => fighter.id === playerId)
          ? botInput(state, playerId, 1000 + index)
          : { playerId, moveX: 0, moveY: 0, jump: false, punch: false, kick: false, jumpkick: false };
      });
      client.controller.setIdentity({ name: client.name, look: LOOK_IDS[(index + 3) % LOOK_IDS.length]! });
      this.clients.push(client);
    }
  }

  /** Cuts every client, so a failed run can still shut the server down. */
  abort(): void {
    for (const socket of this.sockets) socket.terminate();
  }

  get url(): string { return this.server.url as string; }
  get room() { return this.server.room; }

  private factory(owner: () => Client): BrowserSocketFactory {
    return (url, handlers) => {
      const socket = new WebSocket(url, { perMessageDeflate: false });
      owner().socket = socket;
      this.sockets.add(socket);
      this.pendingUpgrades += 1;
      let upgrading = true;
      const settled = () => {
        if (upgrading) this.pendingUpgrades -= 1;
        upgrading = false;
      };
      socket.on('open', () => { settled(); handlers.onOpen(); });
      socket.on('message', data => handlers.onMessage(String(data)));
      socket.on('close', () => { settled(); this.sockets.delete(socket); handlers.onClose(); });
      socket.on('error', () => handlers.onError());
      return {
        send: data => {
          if (socket.readyState !== WebSocket.OPEN) throw new Error('WebSocket is not open');
          // Input is never answered, so it does not ask for another round trip.
          if (!data.includes('"kind":"input"')) this.sent += 1;
          socket.send(data);
        },
        close: (code, reason) => socket.close(code, reason),
      };
    };
  }

  /** One ping round trip on every open socket: everything sent before it has landed. */
  private async roundTrip(): Promise<void> {
    let watchdog: ReturnType<typeof setTimeout> | undefined;
    const stalled = new Promise<never>((_, reject) => {
      watchdog = realSetTimeout(() => reject(new Error(`A socket stopped answering\n${this.describe()}`)), STALL_LIMIT_MS);
    });
    const answered = Promise.all([...this.sockets]
      .filter(socket => socket.readyState === WebSocket.OPEN && !socket.isPaused)
      .map(socket => new Promise<void>(resolve => {
        const done = () => {
          socket.off('pong', done);
          socket.off('close', done);
          resolve();
        };
        socket.on('pong', done);
        socket.on('close', done);
        socket.ping();
      })));
    try {
      await Promise.race([answered, stalled]);
    } finally {
      realClearTimeout(watchdog);
    }
  }

  async settle(): Promise<void> {
    const deadline = realNow() + BigInt(STALL_LIMIT_MS) * 1_000_000n;
    let quiet = 0;
    // Two quiet rounds: the first proves the server saw every client message,
    // the second that every client saw the server's answers to them.
    while (quiet < 2) {
      if (realNow() > deadline) throw new Error('Sockets never went quiet');
      // Closed handles are only released by the real loop.
      await yieldToIo();
      const before = this.sent;
      if (this.pendingUpgrades > 0 || [...this.sockets].some(s => s.readyState === WebSocket.CLOSING && !s.isPaused)) {
        quiet = 0;
        continue;
      }
      await this.roundTrip();
      quiet = this.sent === before ? quiet + 1 : 0;
    }
  }

  async advance(ms: number): Promise<void> {
    for (let elapsed = 0; elapsed < ms; elapsed += STEP_MS) {
      vi.advanceTimersByTime(STEP_MS);
      await this.settle();
    }
  }

  async until(label: string, check: () => boolean, limitMs = WAIT_LIMIT_MS): Promise<void> {
    await this.settle();
    for (let elapsed = 0; !check(); elapsed += STEP_MS) {
      if (elapsed > limitMs) throw new Error(`Stuck waiting for ${label}\n${this.describe()}`);
      await this.advance(STEP_MS);
    }
  }

  describe(): string {
    return [
      `match ${this.matches + 1}, room ${this.rooms} ${this.roomConfig.mode}; server ${this.room.phase} ` +
        `tick ${this.room.tick}, ${this.room.playerCount} players, ${this.room.connectionCount} sockets, ` +
        `${this.room.reservationCount} reserved`,
      ...this.clients.map(({ name, controller }) =>
        `  ${name}: ${controller.playerId || '-'} ${controller.connectionState} ` +
        `"${controller.status.message}" ${controller.status.detail ?? ''}`),
    ].join('\n');
  }

  async join(client: Client, create?: RoomConfiguration): Promise<void> {
    client.controller.connect({ url: this.url, ...(create ? { roomConfig: create } : {}) });
    await this.until(`${client.name} to get an answer`, () => client.controller.connectionState !== 'connecting');
  }

  async leave(client: Client): Promise<void> {
    client.controller.disconnect();
    client.socket = null;
    await this.settle();
    expect(client.controller.connectionState, `${client.name} after leaving`).toBe('closed');
    expect(client.controller.latestState()).toBeNull();
    expect(client.controller.matchResult).toBeNull();
  }

  /** The connection dies without a leave message. */
  async drop(client: Client): Promise<void> {
    client.socket!.terminate();
    await this.until(`${client.name} to notice the drop`, () => client.controller.connectionState === 'closed');
  }

  seated(): Client[] {
    return this.clients.filter(client => ['joined', 'running', 'ended'].includes(client.controller.connectionState));
  }

  private humanCapacity(config: RoomConfiguration): number {
    // Wave keeps one slot for the enemies.
    return Math.min(CLIENTS, config.mode === 'wave' ? config.playerCount - 1 : config.playerCount);
  }

  async openRoom(config: RoomConfiguration): Promise<void> {
    for (const client of this.clients) {
      // A refused client already holds no session.
      if (!['idle', 'closed', 'error'].includes(client.controller.connectionState)) await this.leave(client);
    }
    await this.until('an empty lobby', () => this.room.phase === 'lobby' && this.room.playerCount === 0);
    this.roomConfig = config;
    this.rooms += 1;
    // Everyone takes a turn at hosting.
    const order = this.clients.map((_, index) => this.clients[(index + this.rooms) % CLIENTS]!);
    await this.join(order[0]!, config);
    expect(order[0]!.controller.connectionState, this.describe()).toBe('joined');
    for (const client of order.slice(1)) await this.join(client);
    const capacity = this.humanCapacity(config);
    expect(this.seated(), this.describe()).toHaveLength(capacity);
    for (const client of order.slice(capacity)) {
      expect(client.controller.connectionState).toBe('error');
      expect(client.controller.status.message).toContain('room-full');
    }
  }

  private host(): Client {
    return this.seated().find(client => client.controller.lobbyState.hostPlayerId === client.controller.playerId)!;
  }

  guest(): Client {
    const host = this.host();
    const guests = this.seated().filter(client => client !== host);
    return guests[this.matches % guests.length]!;
  }

  private lobbyAgrees(): void {
    const [first, ...others] = this.seated();
    const lobby = first!.controller.lobbyState;
    for (const client of others) {
      expect(client.controller.lobbyState, `${client.name} lobby`).toEqual(lobby);
      expect([...client.controller.identities], `${client.name} identities`).toEqual([...first!.controller.identities]);
    }
    expect(first!.controller.identities.size).toBe(this.seated().length);
    for (const client of this.seated()) {
      expect(first!.controller.identities.get(client.controller.playerId)?.name).toBe(client.name);
    }
  }

  async startMatch(): Promise<void> {
    const host = this.host();
    for (const client of this.seated()) client.controller.requestReady();
    await this.until('everyone ready', () =>
      this.seated().every(client => client.controller.lobbyState.readyPlayerIds.length ===
        this.seated().length + client.controller.lobbyState.botPlayerIds.length));
    this.lobbyAgrees();
    host.controller.requestHostStart();
    await this.until('the match to start', () =>
      this.seated().every(client => client.controller.connectionState === 'running'));
  }

  /** The server holds one authoritative state; every client must hold the same. */
  private async checkSnapshots(): Promise<void> {
    // Snapshots go out every third tick; stand on one before comparing.
    while (this.room.phase === 'running' && this.room.tick % STEP_TICKS !== 0) {
      vi.advanceTimersByTime(1000 / TICK_RATE);
      await this.settle();
    }
    const truth = this.room.snapshot().state;
    if (truth.tick <= this.seated()[0]!.controller.matchStart!.startTick) return;
    for (const client of this.seated()) {
      const seen = client.controller.latestState();
      if (!seen || !isDeepStrictEqual(seen, truth)) {
        expect(seen, `${client.name} desync at tick ${truth.tick}\n${this.describe()}`).toEqual(truth);
      }
    }
    this.snapshotChecks += 1;
  }

  async playTicks(ticks: number): Promise<void> {
    for (let step = 0; step < ticks / STEP_TICKS && this.room.phase === 'running'; step += 1) {
      await this.advance(STEP_MS);
      if (step % 20 === 10) await this.checkSnapshots();
    }
  }

  /** Plays to the result and checks that everyone got the same one. */
  async finishMatch(): Promise<void> {
    const fromTick = this.room.tick;
    const from = performance.now();
    await this.playTicks(10 * TICK_RATE);
    // The server's own loop, not the driver, must keep the match at 60 Hz.
    const rate = (this.room.tick - fromTick) / ((performance.now() - from) / 1000);
    expect(rate, `server ticks per second\n${this.describe()}`).toBeGreaterThan(TICK_RATE * 0.9);
    expect(rate, `server ticks per second\n${this.describe()}`).toBeLessThan(TICK_RATE * 1.1);
    await this.playTicks(this.roomConfig.durationMinutes * 60 * TICK_RATE);
    await this.until('the results', () =>
      this.room.phase === 'results' && this.seated().every(client => client.controller.connectionState === 'ended'));
    await this.checkSnapshots();
    const [first, ...others] = this.seated();
    const result = first!.controller.matchResult;
    // A free-for-all started without someone has no fighter for their slot.
    expect(result?.ranking).toHaveLength(this.roomConfig.mode === 'wave'
      ? this.roomConfig.playerCount : this.room.snapshot().state.fighters.length);
    expect(this.room.snapshot().state.fighters.length).toBeGreaterThanOrEqual(this.seated().length);
    for (const client of others) expect(client.controller.matchResult).toEqual(result);
    this.matches += 1;
  }

  /** Takes a free slot on the results screen and gets the same result card. */
  async joinResults(client: Client): Promise<void> {
    await this.join(client);
    await this.until(`${client.name} to see the results`, () => client.controller.connectionState === 'ended');
    expect(client.controller.matchResult, this.describe()).toEqual(this.host().controller.matchResult);
  }

  async rematch(by: Client = this.guest()): Promise<void> {
    const before = this.room.matchIdValue;
    by.controller.requestRematch();
    await this.until('the rematch', () => this.room.matchIdValue === before + 1 &&
      this.seated().every(client => client.controller.connectionState === 'running' &&
        client.controller.matchStart?.matchId === before + 1 && client.controller.matchResult === null));
  }

  /** The host is gone; everyone else stays and agrees on who took over. */
  private async hostPassedOn(others: Client[]): Promise<void> {
    // The lowest seat left. A vanished host's page still believes it is the host.
    const next = others.map(client => client.controller.playerId).sort()[0];
    await this.until('the host role to pass on', () => others.every(client =>
      client.controller.lobbyState.hostPlayerId === next && client.controller.connectionState !== 'closed'));
  }

  /** Runs one story from a fresh room. */
  async play(scenario: Scenario): Promise<void> {
    switch (scenario) {
      case 'plain':
        await this.startMatch();
        await this.finishMatch();
        await this.rematch();
        await this.finishMatch();
        return;

      case 'lobby-churn': {
        const guest = this.guest();
        const slot = guest.controller.playerId;
        for (const client of this.seated()) client.controller.requestReady();
        await this.settle();
        await this.leave(guest);
        await this.until('the slot to open', () => this.host().controller.lobbyState.playerIds.length === this.seated().length);
        this.host().controller.requestHostStart();
        await this.settle();
        // A wave match may start short-handed, but never over someone's head.
        if (this.roomConfig.mode !== 'wave') {
          expect(this.room.phase).toBe('lobby');
          await this.join(guest);
          expect(guest.controller.playerId).toBe(slot);
          await this.startMatch();
        }
        await this.until('a running match', () => this.room.phase === 'running');
        await this.finishMatch();
        return;
      }

      case 'drop-and-rejoin': {
        this.calm = true;
        await this.startMatch();
        await this.playTicks(5 * TICK_RATE);
        const guest = this.guest();
        const second = this.seated().find(client => client !== guest && client !== this.host())!;
        const slot = guest.controller.playerId;
        const secondSlot = second.controller.playerId;
        await this.drop(guest);
        await this.drop(second);
        expect(this.room.reservationCount).toBe(2);
        await this.playTicks(3 * TICK_RATE);
        // Back in the other order, and each still gets their own fighter.
        await this.join(second);
        await this.join(guest);
        await this.until('the rejoin', () => guest.controller.connectionState === 'running' &&
          second.controller.connectionState === 'running');
        expect(guest.controller.playerId).toBe(slot);
        expect(second.controller.playerId).toBe(secondSlot);
        expect(this.room.reservationCount).toBe(0);
        this.calm = false;
        await this.finishMatch();
        await this.rematch();
        await this.finishMatch();
        return;
      }

      case 'leave-mid-match': {
        this.calm = true;
        await this.startMatch();
        await this.playTicks(5 * TICK_RATE);
        const guest = this.guest();
        await this.leave(guest);
        // A deliberate leave holds no seat, so there is no way back into this match.
        await this.join(guest);
        expect(guest.controller.status.message).toContain('match-started');
        this.calm = false;
        await this.finishMatch();
        await this.joinResults(guest);
        await this.rematch();
        await this.finishMatch();
        return;
      }

      case 'host-leaves-mid-match': {
        this.calm = true;
        await this.startMatch();
        await this.playTicks(5 * TICK_RATE);
        const host = this.host();
        const others = this.seated().filter(client => client !== host);
        await this.leave(host);
        await this.hostPassedOn(others);
        this.calm = false;
        // The same match goes on under the new host, and the old one joins its result.
        await this.finishMatch();
        await this.joinResults(host);
        await this.rematch();
        await this.finishMatch();
        return;
      }

      case 'leave-at-results': {
        await this.startMatch();
        await this.finishMatch();
        const guest = this.guest();
        const slot = guest.controller.playerId;
        await this.leave(guest);
        await this.refusedRematch();
        // Back in their own slot, and the rematch goes ahead.
        await this.joinResults(guest);
        expect(guest.controller.playerId).toBe(slot);
        await this.rematch();
        await this.finishMatch();
        const host = this.host();
        const others = this.seated().filter(client => client !== host);
        await this.leave(host);
        await this.hostPassedOn(others);
        return;
      }

      case 'drop-past-the-end': {
        this.calm = true;
        await this.startMatch();
        await this.playTicks((this.roomConfig.durationMinutes * 60 - 5) * TICK_RATE);
        const guest = this.guest();
        await this.drop(guest);
        this.calm = false;
        await this.finishMatch();
        // The held seat expires; the room must not stay half occupied.
        await this.until('the reservation to expire', () => this.room.reservationCount === 0);
        await this.refusedRematch();
        // They never come back: the host carries on, and they join a match later.
        await this.rematch(this.host());
        await this.finishMatch();
        await this.joinResults(guest);
        await this.rematch();
        await this.finishMatch();
        return;
      }

      case 'host-drops-at-results': {
        await this.startMatch();
        await this.finishMatch();
        const host = this.host();
        const others = this.seated().filter(client => client !== host);
        await this.drop(host);
        await this.hostPassedOn(others);
        return;
      }

      case 'vanished-in-lobby': {
        // A laptop lid closes: the socket stays open but nothing answers.
        const guest = this.guest();
        const silent = guest.socket!;
        silent.pause();
        await this.until('the silent player to lose the seat', () => this.room.playerCount === this.seated().length - 1);
        silent.terminate();
        await this.until('their page to notice', () => guest.controller.connectionState === 'closed');
        await this.join(guest);
        await this.startMatch();
        await this.finishMatch();
        return;
      }

      case 'vanished-mid-match': {
        this.calm = true;
        await this.startMatch();
        const guest = this.guest();
        const slot = guest.controller.playerId;
        const silent = guest.socket!;
        silent.pause();
        await this.until('the silent player\'s seat to be held', () => this.room.reservationCount === 1);
        silent.terminate();
        await this.until('their page to notice', () => guest.controller.connectionState === 'closed');
        await this.join(guest);
        await this.until('the rejoin', () => guest.controller.connectionState === 'running');
        expect(guest.controller.playerId).toBe(slot);
        this.calm = false;
        await this.finishMatch();
        return;
      }

      case 'host-vanishes-in-lobby': {
        const host = this.host();
        const others = this.seated().filter(client => client !== host);
        const silent = host.socket!;
        silent.pause();
        await this.hostPassedOn(others);
        silent.terminate();
        await this.until('their page to notice', () => host.controller.connectionState === 'closed');
        await this.join(host);
        await this.startMatch();
        await this.finishMatch();
        return;
      }

      case 'bots': {
        // The creator fills the room with bots; one late guest takes a seat from them.
        const config = this.roomConfig;
        const spare = config.mode === 'wave' ? 2 : 1;
        for (const client of this.seated()) await this.leave(client);
        await this.until('an empty lobby', () => this.room.phase === 'lobby' && this.room.playerCount === 0);
        const [host, guest] = [this.clients[0]!, this.clients[1]!];
        await this.join(host, { ...config, botCount: config.playerCount - spare });
        await this.join(guest);
        // Two humans, and in wave one seat still for an enemy.
        const bots = config.playerCount - (config.mode === 'wave' ? 3 : 2);
        await this.until('the bots to make room', () => host.controller.lobbyState.botPlayerIds.length === bots);
        this.calm = true;
        await this.startMatch();
        await this.playTicks(5 * TICK_RATE);
        const slot = guest.controller.playerId;
        await this.drop(guest);
        await this.join(guest);
        await this.until('the rejoin', () => guest.controller.connectionState === 'running');
        expect(guest.controller.playerId).toBe(slot);
        this.calm = false;
        await this.finishMatch();
        expect(host.controller.matchResult?.botPlayerIds).toHaveLength(bots);
        await this.rematch();
        await this.finishMatch();
        await this.leave(guest);
        // Alone with the bots.
        await this.rematch(host);
        await this.finishMatch();
        return;
      }

      case 'back-to-lobby': {
        await this.startMatch();
        await this.finishMatch();
        // Twice back to the lobby of the same room, each time with other rules.
        for (let round = 0; round < 2; round += 1) {
          const host = this.host();
          host.controller.requestLobby();
          await this.until('everyone back in the lobby', () => this.seated().every(client =>
            client.controller.connectionState === 'joined' && client.controller.matchResult === null));
          const mode = this.roomConfig.mode === 'deathmatch' ? 'score-brawl' : 'deathmatch';
          const botCount = this.roomConfig.playerCount - this.seated().length;
          this.roomConfig = { mode, arena: 'mesku', playerCount: this.roomConfig.playerCount, durationMinutes: 1 };
          host.controller.requestRoomConfig({ ...this.roomConfig, ...(botCount ? { botCount } : {}) });
          await this.until('the new rules', () => this.seated().every(client =>
            client.controller.lobbyState.mode === mode && client.controller.lobbyState.arena === 'mesku' &&
            client.controller.lobbyState.botPlayerIds.length === botCount));
          await this.startMatch();
          await this.finishMatch();
        }
        return;
      }
    }
  }

  private async refusedRematch(): Promise<void> {
    const client = this.guest();
    client.controller.requestRematch();
    await this.until('the refusal', () => client.controller.rematchRefusedCode !== null);
    expect(client.controller.rematchRefusedCode).toBe('roster-incomplete');
    expect(this.room.phase).toBe('results');
  }
}

/** TCP handles held by this process, client and server side. */
const openSockets = (): number =>
  process.getActiveResourcesInfo().filter(kind => kind === 'TCPSocketWrap').length;

const median = (values: number[]): number =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;

describe('LAN party soak', () => {
  let root = '';
  let server: MatchServerHandle | null = null;
  let abort = (): void => undefined;
  const failures: string[] = [];

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'turenkifight-soak-'));
    for (const page of ['index.html', 'online.html']) writeFileSync(join(root, page), '<head></head>');
    vi.useFakeTimers({
      now: 1_000_000,
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'],
    });
    // Encode failures and observer errors only ever reach stderr.
    vi.spyOn(process.stderr, 'write').mockImplementation(chunk => {
      failures.push(String(chunk));
      return true;
    });
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    abort();
    let closed = false;
    void server?.close().then(() => { closed = true; });
    // The server's shutdown waits run on the faked clock.
    for (let round = 0; server && !closed && round < 2000; round += 1) {
      vi.advanceTimersByTime(STEP_MS);
      await yieldToIo();
    }
    vi.useRealTimers();
    rmSync(root, { recursive: true, force: true });
  });

  it(`keeps ${CLIENTS} clients playing through every story and at least ${matchTarget} matches`, async () => {
    const options = parseServeLanArgs(['--host=127.0.0.1', '--port=0']);
    server = await startLanHost(root, {
      host: options.host,
      port: options.port,
      playerIds: options.playerIds,
      mode: options.mode,
      snapshotHz: options.snapshotHz,
      startMode: options.startMode,
    });
    const socketsBefore = openSockets();
    const evening = new Evening(server);
    abort = () => evening.abort();
    const heap: number[] = [];
    const idleTimers: number[] = [];
    const startedAt = realNow();

    // Every story runs at least once, however small the match target is.
    for (let story = 0; evening.matches < matchTarget || story < SCENARIOS.length; story += 1) {
      const scenario = SCENARIOS[story % SCENARIOS.length]!;
      const config = ROOMS[story % ROOMS.length]!;
      await evening.openRoom(config);
      // A full idle lobby is the same situation every time.
      await evening.advance(6000);
      if (config.playerCount === 8 && config.mode !== 'wave') {
        idleTimers.push(vi.getTimerCount());
        expect(openSockets() - socketsBefore, evening.describe()).toBe(CLIENTS * 2);
      }
      await evening.play(scenario);
      collectGarbage();
      await yieldToIo();
      heap.push(process.memoryUsage().heapUsed);
      expect(failures, `after ${scenario}\n${evening.describe()}`).toEqual([]);
    }

    for (const client of evening.clients) {
      if (client.controller.connectionState !== 'closed') client.controller.disconnect();
    }
    await evening.until('everything to close', () =>
      server!.room.connectionCount === 0 && openSockets() === socketsBefore);
    await evening.advance(31_000);
    // Only the server's own housekeeping may remain: no match, client or seat timer.
    expect(vi.getTimerCount()).toBeLessThanOrEqual(1);
    expect(new Set(idleTimers).size, `idle lobby timers ${idleTimers.join()}`).toBeLessThanOrEqual(1);

    const report = `${evening.matches} matches, ${evening.rooms} rooms, ${evening.snapshotChecks} state comparisons, ` +
      `${Math.round(Number(realNow() - startedAt) / 1e9)} s; heap MB ` +
      heap.map(bytes => (bytes / 1e6).toFixed(0)).join(' ');
    process.stdout.write(`LAN soak: ${report}\n`);
    // Skip the warm-up, then compare the ends of a long run.
    if (heap.length >= 12) {
      const settled = heap.slice(4);
      const window = Math.floor(settled.length / 3);
      const growth = median(settled.slice(-window)) - median(settled.slice(0, window));
      expect(growth, report).toBeLessThan(10e6);
    }
    expect(evening.matches).toBeGreaterThanOrEqual(matchTarget);
    // A backstop only: a loaded machine runs one pass several times slower than an idle one.
  }, Math.max(600_000, matchTarget * 30_000));
});

/** One way, both directions; made-up numbers, not a model of any real network. */
const LINK = { oneWayMs: 40, jitterMs: 30, stallMs: 250 } as const;
/** How long a running client may go without a new snapshot. */
const SNAPSHOT_GAP_LIMIT_MS = 10_000;
const IMPAIRED_ROOM: RoomConfiguration =
  { mode: 'score-brawl', arena: 'station', playerCount: CLIENTS, durationMinutes: 1 };

type Player = {
  readonly name: string;
  readonly controller: OnlineMatchController;
  readonly proxy: DelayProxy;
  /** Set while the player should stay connected: anything else is a failure. */
  online: boolean;
  snapshotTick: number;
  snapshotAt: number;
  /** Snapshots of this match found equal to the server's state at their tick. */
  compared: number;
};

/**
 * The same production controllers and LAN host, but on the real clock and each
 * through its own delay proxy. Every wait is for an observed state; while it
 * waits it keeps checking for a lost client, a silent one and a differing one.
 */
class ImpairedEvening {
  readonly players: Player[] = [];
  joins = 0;
  cuts = 0;
  rejoins = 0;
  matches = 0;
  comparisons = 0;
  /** The server's state by tick, while snapshots are being compared. */
  private readonly truth = new Map<number, unknown>();
  private comparing = false;

  constructor(readonly server: MatchServerHandle, private readonly stderr: readonly string[]) {}

  async add(): Promise<Player> {
    const index = this.players.length;
    const proxy = await startDelayProxy(
      this.server.port, LINK.oneWayMs, LINK.jitterMs, LINK.stallMs, 1000 + index * 101);
    const controller = new OnlineMatchController({
      socketFactory: (url, handlers) => {
        const socket = new WebSocket(url, { perMessageDeflate: false });
        socket.on('open', () => handlers.onOpen());
        socket.on('message', data => handlers.onMessage(String(data)));
        socket.on('close', () => handlers.onClose());
        socket.on('error', () => handlers.onError());
        return { send: data => socket.send(data), close: (code, reason) => socket.close(code, reason) };
      },
    });
    controller.setInputReader(() => {
      const state = controller.latestState();
      const playerId = controller.playerId;
      return state?.fighters.some(fighter => fighter.id === playerId)
        ? botInput(state, playerId, 1000 + index)
        : { playerId, moveX: 0, moveY: 0, jump: false, punch: false, kick: false, jumpkick: false };
    });
    const player: Player = {
      name: `Pelaaja ${index + 1}`, controller, proxy, online: false, snapshotTick: -1, snapshotAt: 0, compared: 0,
    };
    controller.setIdentity({ name: player.name, look: LOOK_IDS[index % LOOK_IDS.length]! });
    this.players.push(player);
    return player;
  }

  describe(): string {
    const { room } = this.server;
    return [
      `match ${this.matches + 1}; server ${room.phase} tick ${room.tick}, ${room.playerCount} players, ` +
        `${room.connectionCount} sockets, ${room.reservationCount} reserved`,
      ...this.players.map(({ name, controller, compared }) =>
        `  ${name}: ${controller.playerId || '-'} ${controller.connectionState} tick ${controller.latestTick}, ` +
        `${compared} compared "${controller.status.message}" ${controller.status.detail ?? ''}`),
    ].join('\n');
  }

  private check(): void {
    const { room } = this.server;
    if (this.stderr.length > 0) throw new Error(`Written to stderr: ${this.stderr.join('')}\n${this.describe()}`);
    if (this.comparing && !this.truth.has(room.tick)) this.truth.set(room.tick, room.snapshot().state);
    const now = performance.now();
    for (const player of this.players) {
      const { controller } = player;
      const connection = controller.connectionState;
      if (connection === 'error' || (player.online && (connection === 'closed' || connection === 'idle'))) {
        throw new Error(`Unexpected disconnect or refusal: ${player.name}\n${this.describe()}`);
      }
      const state = controller.latestState();
      if (!player.online || connection !== 'running' || room.phase !== 'running') player.snapshotAt = now;
      if (!state || state.tick === player.snapshotTick) {
        if (now - player.snapshotAt > SNAPSHOT_GAP_LIMIT_MS) {
          throw new Error(`No new snapshot for ${player.name}\n${this.describe()}`);
        }
        continue;
      }
      player.snapshotTick = state.tick;
      player.snapshotAt = now;
      const truth = this.truth.get(state.tick);
      if (!this.comparing || truth === undefined) continue;
      if (!isDeepStrictEqual(state, truth)) {
        expect(state, `${player.name} differs at tick ${state.tick}\n${this.describe()}`).toEqual(truth);
      }
      player.compared += 1;
      this.comparisons += 1;
    }
  }

  async until(label: string, done: () => boolean, limitMs = WAIT_LIMIT_MS): Promise<void> {
    const startedAt = performance.now();
    for (;;) {
      this.check();
      if (done()) return;
      if (performance.now() - startedAt > limitMs) throw new Error(`Stuck waiting for ${label}\n${this.describe()}`);
      // Only how often the state is looked at.
      await new Promise(resolve => setTimeout(resolve, 4));
    }
  }

  async join(player: Player, create?: RoomConfiguration): Promise<void> {
    const url = `ws://127.0.0.1:${player.proxy.port}`;
    player.controller.connect({ url, ...(create ? { roomConfig: create } : {}) });
    await this.until(`${player.name} to get in`,
      () => ['joined', 'running'].includes(player.controller.connectionState));
    expect(player.proxy.connections, `${player.name} goes through the proxy`).toBe(1);
    player.online = true;
    this.joins += 1;
  }

  private async start(): Promise<void> {
    const host = this.players[0]!;
    if (this.matches === 0) {
      await this.join(host, IMPAIRED_ROOM);
      for (const player of this.players.slice(1)) await this.join(player);
      for (const player of this.players) player.controller.requestReady();
      await this.until('everyone ready', () => host.controller.lobbyState.readyPlayerIds.length === CLIENTS);
      host.controller.requestHostStart();
    } else {
      this.players[1]!.controller.requestRematch();
    }
    const matchId = this.matches + 1;
    await this.until(`match ${matchId} to start`, () => this.players.every(({ controller }) =>
      controller.connectionState === 'running' && controller.matchStart?.matchId === matchId));
  }

  /** One match with one link broken and restored in the middle of it. */
  async playMatch(): Promise<void> {
    await this.start();
    const { room } = this.server;
    this.truth.clear();
    for (const player of this.players) player.compared = 0;
    this.comparing = true;
    const startTick = room.tick;
    await this.until('ten seconds of play', () => room.tick >= startTick + 10 * TICK_RATE);

    // Never the host, whose loss would close the room.
    const victim = this.players[1 + (this.matches % (CLIENTS - 1))]!;
    const slot = victim.controller.playerId;
    victim.online = false;
    victim.proxy.cut();
    this.cuts += 1;
    await this.until(`${victim.name} to drop and the seat to be held`,
      () => victim.controller.connectionState === 'closed' && room.reservationCount === 1);
    const cutTick = room.tick;
    await this.until('the others to play on', () => this.players.every(player =>
      player === victim || player.controller.latestTick >= cutTick + 3 * TICK_RATE));
    await this.join(victim);
    await this.until(`${victim.name} back in the match`,
      () => victim.controller.connectionState === 'running' && room.reservationCount === 0);
    expect(victim.controller.playerId, this.describe()).toBe(slot);
    this.rejoins += 1;

    await this.until('the results', () => room.phase === 'results' && this.players.every(player =>
      player.controller.connectionState === 'ended' && player.controller.latestTick === room.tick), 150_000);
    this.comparing = false;
    const final = room.snapshot().state;
    const result = this.players[0]!.controller.matchResult;
    expect(result?.ranking, this.describe()).toHaveLength(CLIENTS);
    for (const player of this.players) {
      expect(player.controller.matchResult, player.name).toEqual(result);
      expect(player.controller.latestState(), `${player.name} final state`).toEqual(final);
      expect(player.compared, this.describe()).toBeGreaterThan(20);
    }
    this.matches += 1;
  }

  /** Safe after a failure too. */
  async close(): Promise<void> {
    for (const player of this.players) {
      player.online = false;
      player.controller.disconnect();
    }
    await Promise.all(this.players.map(player => player.proxy.close()));
  }
}

/** Listening and connected TCP handles of this process. */
const tcpHandles = (): number =>
  process.getActiveResourcesInfo().filter(kind => kind === 'TCPSocketWrap' || kind === 'TCPServerWrap').length;

/** A LAN host and its players; closes all of it and checks that no handle stays behind. */
async function withImpairedEvening(run: (evening: ImpairedEvening) => Promise<void>): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'turenkifight-impaired-'));
  for (const page of ['index.html', 'online.html']) writeFileSync(join(root, page), '<head></head>');
  const stderr: string[] = [];
  const spy = vi.spyOn(process.stderr, 'write').mockImplementation(chunk => {
    stderr.push(String(chunk));
    return true;
  });
  const before = tcpHandles();
  let server: MatchServerHandle | null = null;
  let evening: ImpairedEvening | null = null;
  try {
    const options = parseServeLanArgs(['--host=127.0.0.1', '--port=0']);
    server = await startLanHost(root, {
      host: options.host,
      port: options.port,
      playerIds: options.playerIds,
      mode: options.mode,
      snapshotHz: options.snapshotHz,
      startMode: options.startMode,
    });
    evening = new ImpairedEvening(server, stderr);
    await run(evening);
  } finally {
    await evening?.close();
    await server?.close();
    spy.mockRestore();
    rmSync(root, { recursive: true, force: true });
  }
  // At most: a handle from an earlier test may still have been closing at the start.
  await expect.poll(tcpHandles, { timeout: 10_000 }).toBeLessThanOrEqual(before);
}

describe('LAN soak over an impaired local link', () => {
  it('skips unless asked and refuses a value it does not know', () => {
    expect([undefined, '', '0'].map(impairedMatches)).toEqual([0, 0, 0]);
    expect(['smoke', 'full', '3'].map(impairedMatches)).toEqual([1, 10, 3]);
    for (const value of ['yes', '-1', '1.5']) expect(() => impairedMatches(value)).toThrow(/SOAK_IMPAIRED/);
  });

  it('fails at once when a link drops that nobody cut on purpose', async () => {
    await withImpairedEvening(async evening => {
      const player = await evening.add();
      await evening.join(player, IMPAIRED_ROOM);
      player.proxy.cut();
      await expect(evening.until('something that never happens', () => false))
        .rejects.toThrow(/Unexpected disconnect/);
    });
  }, 30_000);

  it.skipIf(impairedTarget === 0)(
    `plays ${impairedTarget || 'no'} matches with a cut and a rejoin in each (SOAK_IMPAIRED)`,
    async () => {
      const startedAt = performance.now();
      let report = '';
      await withImpairedEvening(async evening => {
        for (let index = 0; index < CLIENTS; index += 1) await evening.add();
        while (evening.matches < impairedTarget) await evening.playMatch();
        // A round trip below twice the delay would mean the link was bypassed.
        for (const { controller } of evening.players) expect(controller.rttMs ?? 0).toBeGreaterThan(LINK.oneWayMs);
        report = `joins ${evening.joins}, matches finished ${evening.matches}/${impairedTarget}, ` +
          `cuts ${evening.cuts}, rejoins ${evening.rejoins}, unexpected disconnects 0, ` +
          `tick snapshots equal to the server ${evening.comparisons}`;
      });
      process.stdout.write(
        `LAN soak (impaired): one machine, loopback, ARTIFICIAL delay ${LINK.oneWayMs} ms + 0-${LINK.jitterMs} ms ` +
        `jitter, ${LINK.stallMs} ms stall every 1500 ms, each way. Network performance: NOT_MEASURED.\n` +
        `  ${report}, ${Math.round((performance.now() - startedAt) / 1000)} s\n`);
    },
    60_000 + impairedTarget * 180_000,
  );
});
