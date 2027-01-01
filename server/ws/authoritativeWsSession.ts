import { createState, step, TICK_RATE } from '../../src/game/simulation/step';
import { MODE_IDS, matchDurationTicks, type MatchDurationMinutes } from '../../src/game/simulation/modes';
import { ARENA_RULE_IDS, type ArenaRuleId } from '../../src/game/simulation/arenas';
import { botInput, matchBotSeed } from '../../src/game/input/botPolicy';
import { matchOptionsSetup, type BotDifficulty } from '../../src/game/simulation/matchOptions';
import { matchWinnerSide, newSeries, recordMatch, type SeriesLength, type SeriesState } from '../../src/game/simulation/series';
import { cleanDisplayName, lookArchetypes, lookSpecials, type PlayerIdentity } from '../../src/game/session/playerIdentity';
import { MAX_PLAYERS, MIN_PLAYERS } from '../../src/game/protocol/players';
import type { GameEvent, GameState, ModeId, PlayerInput, Team } from '../../src/game/simulation/types';
import { DEFAULT_MAX_INPUT_LEAD_TICKS } from '../../src/game/session/sessionInputBuffer';
import { InputHold } from '../../src/game/session/inputHold';
import type { StateSnapshot } from '../../src/game/protocol/stateSnapshot';
import {
  isRoomCode,
  isSessionIdentifier,
  normalizeRoomCode,
  parseClientEnvelopeHeader,
  decodeClientEnvelope,
  type ClientSessionEnvelope,
  type ClientEnvelopeHeader,
  type RoomConfiguration,
} from '../../src/game/session/sessionEnvelope';
import {
  SessionEnvelopeGateway,
  type SessionEnvelopeResult,
  type TrustedSessionBinding,
} from '../../src/game/session/sessionEnvelopeGateway';
import {
  SUPPORTED_SNAPSHOT_HZ,
  type SessionClosedReason,
  type SnapshotHz,
  type WsServerMessage,
} from '../../src/game/networking/wsMessages';
import { computeMatchResult } from './matchResult';
import { addMatchStats, createMatchStats, recordTick, type MatchStats } from '../../src/game/simulation/matchStats';

/**
 * Authoritative in-process session for the architecture-A WebSocket prototype.
 *
 * Transport-neutral on purpose: `server/ws/wsServer.ts` supplies a trusted
 * connection ID per socket and delivers bytes here. This file never imports a
 * socket library, so unit tests can inject an outgoing channel and drive ticks
 * manually.
 *
 * Prototype policy, deliberately narrower than the approved M2 contract:
 * - the match starts automatically once every configured slot is claimed
 *   (there is no host-only start envelope in the v1 client schema yet; wave:
 *   as soon as at least one human is present and at least one slot is
 *   unclaimed, with the unclaimed slots filled by seeded bot enemies);
 * - the roster is frozen from `starting` onwards (wave: from `running` onwards,
 *   so additional humans can join the short lobby window);
 * - with rematch enabled, free slots open again on the results screen. The next
 *   match needs every player of the last one, or the host, who may start without
 *   the missing ones: their slots get no fighter (wave: a bot enemy) and stay
 *   free for the following results screen;
 * - a host disconnect or leave terminates the session with
 *   `session-closed: host-lost`, unless `hostSuccession` is on (the WebSocket
 *   match server): then the host role passes to the connected player in the
 *   lowest seat, and the room closes only when no player is connected or held;
 * - a non-host disconnect during `running` keeps that player's slot reserved
 *   for the configured rejoin window (the operator-facing WebSocket transport
 *   defaults to {@link DEFAULT_REJOIN_WINDOW_MS}); only a new connection with
 *   the same room code and the dropped player's rejoin token may reattach, and
 *   an expired reservation releases the slot without stopping the match. A
 *   client that sent no token can reattach only by naming its player id;
 * - `maxTicks` is a benchmark-only bound that stops the run explicitly.
 *
 * Room bots (LAN-ONLINE-BOTS): the room creator asks for a number of bots, and
 * the host may change it in the lobby. Bots are not connections: they are the
 * highest seats that no human claims or holds, up to that number, so a late
 * human takes a free seat first and otherwise a bot's seat, and the bot returns
 * when a seat frees. They are always ready. The set is frozen for each match,
 * including a rematch, and driven by the deterministic `botInput` policy. In
 * wave mode room bots are the humans' allies and one seat always stays enemy.
 *
 * Back to the lobby (LAN-RETURN-TO-LOBBY): on the results screen of a rematch
 * enabled session the host may return the room to its lobby. Seats, names and
 * costumes stay, nobody is ready, and the host may change the rules there. The
 * tick keeps counting and the next match gets the next match id. A seat held
 * for a dropped player stays held in the lobby until they return or it expires.
 *
 * A connection can hang without a close frame and keep its seat. A join with
 * the same rejoin token may then take that seat over (`resumeHolders`); the
 * transport allows it only for a holder that no longer answers, because two
 * pages of one browser share a token.
 *
 * Rejoin is not authentication: the server stays authoritative, and the rejoin
 * token only ties a held seat to the browser that had it. A returning former
 * host is an ordinary player if the role has already passed on. It travels unencrypted unless the server uses TLS.
 *
 * No client prediction, rollback, authentication or production security is
 * implemented here.
 */
export type WsSessionPhase = 'lobby' | 'starting' | 'running' | 'results' | 'closed';

/** Slots stay reserved this long after a mid-match drop by default. */
export const DEFAULT_REJOIN_WINDOW_MS = 30_000;
/** Upper bound so a misconfiguration cannot pin a slot indefinitely. */
export const MAX_REJOIN_WINDOW_MS = 10 * 60_000;
/**
 * Base seed for the deterministic bots, both wave enemies and room bots. Each
 * match of a room derives its own from this (`matchBotSeed`), so the same
 * roster, match number and accepted human inputs produce the same outcomes.
 */
export const DEFAULT_WAVE_BOT_SEED = 20261107;

/**
 * Why a match cannot start. `roster-incomplete` is the historical free-for-all
 * rule; the wave reasons are eligibility failures specific to the co-op mode.
 */
export type MatchStartRefusalReason =
  | 'roster-incomplete'
  | 'wave-needs-humans'
  | 'wave-needs-enemies';

type RejoinReservation = {
  /** Trusted connection that dropped; its sequence domain is already revoked. */
  readonly connectionId: string;
  readonly playerIds: readonly string[];
  /** Only this token may reattach; absent for a client that sent none. */
  readonly rejoinToken: string | undefined;
  /** Monotonic clock value at which the slot is released. */
  readonly expiresAt: number;
};

export type WsSessionOptions = {
  roomId?: string;
  /**
   * Optional admission code. When set, a join (including a rejoin) must carry
   * the matching code or it is denied before a slot is allocated.
   */
  roomCode?: string;
  /**
   * How long a non-host player's slot stays reserved after a mid-match drop.
   * This low-level session defaults to `0` (immediate revocation); the
   * operator-facing WebSocket transport supplies `DEFAULT_REJOIN_WINDOW_MS`.
   */
  rejoinWindowMs?: number;
  /**
   * Pass the host role on instead of closing the room when the host goes. Off by
   * default: a host that runs the session in its own page cannot be replaced.
   */
  hostSuccession?: boolean;
  /** Clock used only for reservation expiry; injectable for deterministic tests. */
  now?: () => number;
  /** Simulation roster; the default is the historical P1..P4, up to MAX_PLAYERS. */
  playerIds?: readonly string[];
  /** Match rules chosen at creation. Defaults to Score Brawl. */
  mode?: ModeId;
  snapshotHz?: SnapshotHz;
  maxLead?: number;
  /** Benchmark-only bound. Stops after this many authoritative ticks. */
  maxTicks?: number;
  /**
   * For benchmarks and transport tests: false starts a lobby match already
   * fighting, as their pinned tick references do. Default true.
   */
  openingCountdown?: boolean;
  /**
   * For benchmarks: false plays every fighter as balanced and without a
   * special move, as their pinned references do. Default true: the costume
   * decides both.
   */
  fighterTypes?: boolean;
  /**
   * Opt-in repeatable session. When false (the default), a `rematch` is denied
   * with `rematch-disabled` and the historical one-match lifecycle is intact.
   */
  allowRematch?: boolean;
  /** Ticks a missing input is replaced by the slot's last one; default 0. */
  inputHoldTicks?: number;
  onOutgoing?: (targetConnectionId: string | null, message: WsServerMessage) => void;
  onPhaseChange?: (phase: WsSessionPhase) => void;
  /**
   * Benchmark-only observation of room-level denials that are decided before
   * the gateway sees the envelope (`session-closed`, `match-started`,
   * `match-complete`, `unknown-player`, `not-started`). Gateway-level denials are
   * returned from `handleMessage` instead. This hook cannot accept, rewrite or
   * reorder anything; it exists so a coordinator can audit every denial.
   */
  onRoomDenial?: (connectionId: string, code: string) => void;
};

export type WsStepResult = {
  readonly stepped: boolean;
  readonly tick: number;
  readonly snapshotSent: boolean;
  readonly complete: boolean;
};

export const DEFAULT_WS_ROOM_ID = 'ws-prototype';
export const DEFAULT_WS_PLAYER_IDS = ['P1', 'P2', 'P3', 'P4'] as const;

const cloneState = (state: GameState): GameState => JSON.parse(JSON.stringify(state)) as GameState;

/**
 * The session's `snapshot()` is the wire value. Last Man Standing stores
 * `eliminated: false` internally, but the canonical protocol form omits the
 * alive marker, so the snapshot is normalised before it is encoded.
 */
const wireState = (state: GameState): GameState => {
  const clone = cloneState(state);
  if (clone.mode === 'last-man-standing') {
    for (const fighter of clone.fighters) {
      if (fighter.eliminated === false) delete fighter.eliminated;
    }
  }
  return clone;
};

const statsRows = (stats: MatchStats) => Object.entries(stats).map(([playerId, entry]) => ({ playerId, ...entry }));

export class AuthoritativeWsSession {
  private readonly gateway: SessionEnvelopeGateway;
  private readonly roomId: string;
  private readonly roomCode: string | null;
  /** Every seat the server has; a room may use fewer. */
  private readonly seatIds: readonly string[];
  private playerIds: readonly string[];
  private playerIdSet: ReadonlySet<string>;
  private mode: ModeId;
  private arena: ArenaRuleId = 'station';
  private durationMinutes: MatchDurationMinutes = 2;
  private botDifficulty: BotDifficulty = 'normal';
  private items = true;
  private hazards = true;
  private seriesLength: SeriesLength = 1;
  /** The running score; reset in the lobby. */
  private series: SeriesState = newSeries(1);
  /** Who sat on a seat when it last won, so that no one else inherits its wins. */
  private readonly seriesOwners = new Map<string, string>();
  /** Counted tick by tick; the sum is kept per seat for as long as its owner sits there. */
  private matchStats: MatchStats = {};
  private seriesStats: MatchStats = {};
  private readonly statsOwners = new Map<string, string>();
  private lastMatchStats: WsServerMessage | null = null;
  private readonly statsListeners = new Set<string>();
  private readonly snapshotInterval: number;
  private readonly snapshotHz: SnapshotHz;
  private readonly maxLead: number;
  private readonly inputHold: InputHold;
  private readonly maxTicks: number | null;
  private readonly openingPhase: 'countdown' | 'fighting';
  private readonly allowRematch: boolean;
  private readonly rejoinWindowMs: number;
  private readonly hostSuccession: boolean;
  private readonly clock: () => number;
  private readonly onOutgoing: (targetConnectionId: string | null, message: WsServerMessage) => void;
  private readonly onPhaseChange: (phase: WsSessionPhase) => void;
  private readonly onRoomDenial: (connectionId: string, code: string) => void;

  private readonly connections = new Set<string>();
  /** Connections that asked for the events of every tick between snapshots. */
  private readonly eventListeners = new Set<string>();
  /** Events since the last broadcast snapshot, its own tick included. */
  private unsentEvents: GameEvent[] = [];
  private readonly ownership = new Map<string, string[]>();
  private readonly reservations = new Map<string, RejoinReservation>();
  /** Secret per joined connection. Never emitted, logged or exposed. */
  private readonly rejoinTokens = new Map<string, string>();
  private readonly readys = new Set<string>(); // ready connections for room contract (Gate D)
  /** Presentation only, by slot; never read by the simulation or the result. */
  private readonly identities = new Map<string, PlayerIdentity>();
  private readonly fighterTypes: boolean;
  private identitiesAnnounced = false;
  private readonly eventLog: GameEvent[] = [];
  private state: GameState;
  /** Team split frozen when a wave match starts; null for every other mode. */
  private waveTeams: Readonly<Record<string, Team>> | null = null;
  /** Bots the room asked for; fewer are seated when humans take the room. */
  private botCount = 0;
  /** Set once the host has taken the room back to the lobby after a match. */
  private lobbyAgain = false;
  /** Seats the server plays in the current or last match. */
  private matchBots: readonly string[] = [];
  private phaseValue: WsSessionPhase = 'lobby';
  private host: string | null = null;
  private runComplete = false;
  /** Monotonic across matches in this process; echoed by `match-start`. */
  private matchId = 1;
  /** Start tick of the current match, replayed to a rejoining connection. */
  private matchStartTick = 0;
  /** The last `match-end`, replayed to a connection that joins on the results screen. */
  private lastMatchEnd: WsServerMessage | null = null;
  /** True between an accepted rematch and the first tick of the new match. */
  private rematchInProgress = false;

  constructor(options: WsSessionOptions = {}) {
    const roomId = options.roomId ?? DEFAULT_WS_ROOM_ID;
    if (!isSessionIdentifier(roomId)) throw new Error('Invalid room binding');
    let roomCode: string | null = null;
    if (options.roomCode !== undefined) {
      const normalized = normalizeRoomCode(options.roomCode);
      if (!isRoomCode(normalized)) throw new Error('Invalid room code');
      roomCode = normalized;
    }
    const playerIds = options.playerIds ?? DEFAULT_WS_PLAYER_IDS;
    if (!Array.isArray(playerIds) || playerIds.length < 1 || playerIds.length > MAX_PLAYERS ||
        new Set(playerIds).size !== playerIds.length || !playerIds.every(isSessionIdentifier)) {
      throw new Error('Invalid session roster');
    }
    const snapshotHz = options.snapshotHz ?? 20;
    if (!SUPPORTED_SNAPSHOT_HZ.includes(snapshotHz)) throw new Error('Unsupported snapshot rate');
    const mode = options.mode ?? 'score-brawl';
    if (!MODE_IDS.includes(mode)) throw new Error(`Unsupported match mode: ${String(options.mode)}`);
    if (!Number.isSafeInteger(TICK_RATE) || TICK_RATE % snapshotHz !== 0) {
      throw new Error('Snapshot rate must divide the simulation tick rate');
    }
    if (options.maxTicks !== undefined &&
        (!Number.isSafeInteger(options.maxTicks) || options.maxTicks < 1 || options.maxTicks > 7200)) {
      throw new Error('Invalid bounded tick count');
    }

    this.roomId = roomId;
    this.roomCode = roomCode;
    this.seatIds = [...playerIds];
    this.playerIds = [...playerIds];
    this.playerIdSet = new Set(playerIds);
    this.mode = mode;
    this.snapshotHz = snapshotHz;
    this.snapshotInterval = TICK_RATE / snapshotHz;
    this.maxLead = options.maxLead ?? DEFAULT_MAX_INPUT_LEAD_TICKS;
    this.maxTicks = options.maxTicks ?? null;
    this.inputHold = new InputHold(options.inputHoldTicks);
    this.openingPhase = options.openingCountdown === false ? 'fighting' : 'countdown';
    this.allowRematch = options.allowRematch === true;
    this.fighterTypes = options.fighterTypes !== false;
    const rejoinWindowMs = options.rejoinWindowMs ?? 0;
    if (!Number.isSafeInteger(rejoinWindowMs) || rejoinWindowMs < 0 || rejoinWindowMs > MAX_REJOIN_WINDOW_MS) {
      throw new Error('Invalid rejoin window');
    }
    this.rejoinWindowMs = rejoinWindowMs;
    this.hostSuccession = options.hostSuccession === true;
    const clock = options.now ?? (() => Date.now());
    if (typeof clock !== 'function') throw new Error('Invalid clock');
    this.clock = clock;
    this.onOutgoing = options.onOutgoing ?? (() => undefined);
    this.onPhaseChange = options.onPhaseChange ?? (() => undefined);
    this.onRoomDenial = options.onRoomDenial ?? (() => undefined);
    this.gateway = new SessionEnvelopeGateway({
      roomId,
      ...(roomCode === null ? {} : { roomCode }),
      ...(options.maxLead === undefined ? {} : { maxLead: options.maxLead }),
      maxPlayers: this.playerIds.length,
    });
    // The prototype begins in `fighting` like the deterministic benchmark
    // adapter; no gameplay rule or timing constant is changed. Score Brawl
    // still omits `mode` from the state, so its wire bytes stay identical.
    //
    // A wave match cannot exist before its teams are known, so the wave
    // session starts with a neutral placeholder that is replaced atomically in
    // `beginMatch` once the human claims are frozen. Every match replaces this
    // placeholder and opens with the countdown.
    this.state = mode === 'wave'
      ? createState({ ids: [...this.playerIds], phase: 'lobby' })
      : createState({ ids: [...this.playerIds], phase: 'fighting', mode });
  }

  get roomIdValue(): string { return this.roomId; }
  /** Admission code this session enforces, or null when no code is configured. */
  get roomCodeValue(): string | null { return this.roomCode; }
  get modeValue(): ModeId { return this.mode; }
  get phase(): WsSessionPhase { return this.phaseValue; }
  get tick(): number { return this.state.tick; }
  get snapshotRate(): SnapshotHz { return this.snapshotHz; }
  get maxLeadTicks(): number { return this.maxLead; }
  get hostConnectionId(): string | null { return this.host; }
  get playerCount(): number { return this.gateway.playerCount; }
  get bufferedTicks(): number { return this.gateway.bufferedTicks; }
  get connectionCount(): number { return this.connections.size; }
  get isRunComplete(): boolean { return this.runComplete; }
  get configuredPlayerIds(): readonly string[] { return [...this.playerIds]; }
  /** Identifier of the current match; starts at 1 and increases on rematch. */
  get matchIdValue(): number { return this.matchId; }
  /** Whether this session accepts `rematch` in `results`. */
  get rematchAllowed(): boolean { return this.allowRematch; }
  /** Whether this room has been back in its lobby after a match. */
  get returnedToLobby(): boolean { return this.lobbyAgain; }
  /** Configured rejoin window in milliseconds; `0` disables reservations. */
  get rejoinWindowMsValue(): number { return this.rejoinWindowMs; }
  /** Connections whose slots are currently held open for a rejoin. */
  get reservationCount(): number { return this.reservations.size; }
  /** Player ids currently reserved for a rejoin, in canonical order. */
  get reservedPlayerIds(): string[] {
    return [...this.reservations.values()].flatMap(reservation => [...reservation.playerIds]).sort();
  }

  isJoined(connectionId: string): boolean {
    return this.ownership.has(connectionId);
  }

  /** Registers transport-accepted socket identity. The client never supplies this ID. */
  addConnection(connectionId: string, options: { events?: boolean; stats?: boolean } = {}): void {
    if (!isSessionIdentifier(connectionId)) throw new Error('Invalid trusted connection ID');
    if (this.connections.has(connectionId)) throw new Error('Connection already registered');
    // Expiry runs first: releasing the last held seat of an empty room closes it,
    // and a connection must not be registered into a room that has just closed.
    this.expireReservations();
    if (this.phaseValue === 'closed') throw new Error('Session is closed');
    this.connections.add(connectionId);
    if (options.events === true) this.eventListeners.add(connectionId);
    if (options.stats === true) this.statsListeners.add(connectionId);
    this.emit(connectionId, {
      version: 1,
      kind: 'welcome',
      connectionId,
      roomId: this.roomId,
    });
  }

  /**
   * Live connections whose seat this join may take over: it carries their
   * rejoin token and the room code, and asks for any seat or exactly theirs.
   * Empty for every other message.
   */
  resumeHolders(connectionId: string, data: string | Uint8Array): string[] {
    if (!this.connections.has(connectionId) || this.ownership.has(connectionId) || this.phaseValue === 'closed' ||
        (this.phaseValue === 'results' && !this.resultsOpen())) return [];
    let join: ClientSessionEnvelope;
    try {
      join = decodeClientEnvelope(data);
    } catch {
      return [];
    }
    // Creating a room over an existing one stays refused. A join addressed to
    // another room never takes a seat: nothing here may detach the old socket
    // before the gateway has refused the join.
    if (join.kind !== 'join-request' || join.rejoinToken === undefined || join.roomConfig !== undefined ||
        join.sequence >= Number.MAX_SAFE_INTEGER ||
        (join.roomId !== undefined && join.roomId !== this.roomId) ||
        (this.roomCode !== null && join.roomCode !== this.roomCode)) return [];
    // A seat already held for this token is claimed first, by the ordinary rejoin.
    if ([...this.reservations.values()].some(held => held.rejoinToken === join.rejoinToken)) return [];
    const claim = join.autoSlot ? null : [...join.playerIds].sort().join();
    return [...this.ownership]
      .filter(([holder, slots]) => this.rejoinTokens.get(holder) === join.rejoinToken &&
        (claim === null || claim === [...slots].sort().join()))
      .map(([holder]) => holder);
  }

  /**
   * Handles one client envelope from a trusted, already-registered socket.
   * `takeoverFrom` names one of `resumeHolders` to be replaced by this join;
   * that connection is then forgotten and the transport must close it.
   */
  handleMessage(
    connectionId: string,
    data: string | Uint8Array,
    takeoverFrom?: string,
  ): SessionEnvelopeResult | null {
    if (!this.connections.has(connectionId)) return null;
    this.expireReservations();

    let header: ClientEnvelopeHeader | null = null;
    try {
      header = parseClientEnvelopeHeader(data);
    } catch {
      // The gateway produces the authoritative denial with a stable code.
    }

    if (this.phaseValue === 'closed') {
      return this.denyRoom(connectionId, 'session-closed', 'Session is closed', header);
    }

    if (header?.kind === 'join-request' && this.roomCode !== null) {
      // Admission precedes phase and roster checks: a peer without the code
      // learns nothing about the match state and can never reach slot allocation.
      if (header.roomCode === undefined) {
        return this.denyRoom(connectionId, 'room-code-required', 'Join requires the server room code', header);
      }
      if (header.roomCode !== this.roomCode) {
        return this.denyRoom(connectionId, 'room-code-mismatch', 'Join room code does not match this server', header);
      }
    }

    // A mid-match rejoin is the only join allowed after the lobby. It must
    // claim the complete reserved slot set; every other claim follows the
    // ordinary frozen-roster path below. For an `autoSlot` join the session
    // chooses the claim itself.
    let rejoin: RejoinReservation | null = null;
    let claim: readonly string[] = header?.kind === 'join-request' ? header.playerIds ?? [] : [];
    let assigned: readonly string[] | null = null;
    const replaced = takeoverFrom !== undefined && this.resumeHolders(connectionId, data).includes(takeoverFrom)
      ? takeoverFrom : null;
    if (header?.kind === 'join-request') {
      if (replaced !== null) {
        const playerIds = [...this.ownership.get(replaced) as string[]];
        // Lives only until the gateway call below: never held or expired.
        rejoin = { connectionId: replaced, playerIds, rejoinToken: header.rejoinToken, expiresAt: 0 };
        claim = playerIds;
        if (header.autoSlot) assigned = playerIds;
      // An already joined connection is left for the gateway to deny.
      } else if (header.autoSlot && !this.ownership.has(connectionId)) {
        const choice = this.chooseSlot(header.roomConfig, header.rejoinToken);
        if ('code' in choice) return this.denyRoom(connectionId, choice.code, choice.message, header);
        ({ rejoin } = choice);
        claim = assigned = choice.playerIds;
      } else {
        rejoin = this.rejoinReservationFor(claim, header.rejoinToken);
      }
    }

    if (header?.kind === 'join-request' && rejoin === null) {
      // Wave accepts humans until the first authoritative tick: unclaimed
      // slots are only classified as enemies when the match starts. Every
      // other mode keeps the historical freeze at `starting`.
      const waveStarting = this.mode === 'wave' && this.phaseValue === 'starting';
      // A full lobby with bots still has seats that a human may take over.
      const botSeat = this.phaseValue === 'starting' && this.plannedBots().length > 0;
      if (this.phaseValue !== 'lobby' && !waveStarting && !botSeat && !this.resultsOpen()) {
        const inUse = this.phaseValue === 'running' ? this.seatInUse(header.rejoinToken) : null;
        return this.denyRoom(
          connectionId,
          inUse?.code ?? (this.phaseValue === 'results' ? 'match-complete' : 'match-started'),
          inUse?.message ?? 'Roster is frozen after the match has started',
          header,
        );
      }
      // A configured session never accepts an arbitrary slot name.
      if ((header.playerIds ?? []).some(playerId => !this.playerIdSet.has(playerId))) {
        return this.denyRoom(
          connectionId,
          'unknown-player',
          'Join claims a player outside the configured roster',
          header,
        );
      }
      // A rematch could never start with no slot left for the wave enemies.
      if (this.resultsOpen() && this.mode === 'wave' &&
          this.claimedPlayerIds().length + this.reservedPlayerIds.length + claim.length >= this.playerIds.length) {
        return this.denyRoom(connectionId, 'room-full', 'Every player slot in this room is taken', header);
      }
    }

    if (header?.kind === 'input' && this.phaseValue !== 'running') {
      return this.denyRoom(
        connectionId,
        this.phaseValue === 'results' ? 'match-complete' : 'not-started',
        'Authoritative match has not started',
        header,
      );
    }

    if (header?.kind === 'rematch') {
      if (!this.allowRematch) {
        return this.denyRoom(
          connectionId,
          'rematch-disabled',
          'This session serves one match; restart the server to play again',
          header,
        );
      }
      if (this.phaseValue !== 'results' && !this.rematchInProgress) {
        return this.denyRoom(
          connectionId,
          'not-in-results',
          'Rematch is accepted only after a finished match',
          header,
        );
      }
      if (this.phaseValue === 'results') {
        if (this.runComplete) {
          return this.denyRoom(
            connectionId,
            'not-in-results',
            'A bounded benchmark run cannot be rematched',
            header,
          );
        }
        const refusal = this.rematchRefusal(connectionId);
        if (refusal !== null) return this.denyRoom(connectionId, 'roster-incomplete', refusal, header);
      }
    }

    if (header?.kind === 'join-request' && header.roomConfig !== undefined) {
      const slots = claim;
      const selectedRoster = this.playerIds.slice(0, header.roomConfig.playerCount);
      if (this.host !== null || this.phaseValue !== 'lobby' || this.gateway.playerCount !== 0 ||
          slots.some(id => !this.playerIdSet.has(id) || !selectedRoster.includes(id)) ||
          header.roomConfig.playerCount < slots.length || header.roomConfig.playerCount > this.playerIds.length ||
          (header.roomConfig.botCount ?? 0) > header.roomConfig.playerCount - slots.length -
            (header.roomConfig.mode === 'wave' ? 1 : 0)) {
        return this.denyRoom(connectionId, 'room-config-refused', 'A room already exists (choose JOIN ROOM), or the room does not fit the server capacity', header);
      }
    }

    // Detached only now, when nothing above can refuse the join any more. This
    // drops the old connection's queued input and its sequence domain.
    if (replaced !== null) this.gateway.reserve(replaced);

    const result = this.gateway.handle(this.binding(connectionId), data, {
      ...(rejoin === null ? {} : { rejoinPlayerIds: rejoin.playerIds }),
      ...(assigned === null ? {} : { assignedPlayerIds: assigned }),
    });
    if (!result.accepted) {
      if (result.code === 'late-tick' || result.code === 'future-tick') this.holdOffTickInput(connectionId, data);
      this.emitError(connectionId, result.code, result.message, header);
      return result;
    }

    if (result.envelope.kind === 'input') {
      for (const input of result.envelope.frame.inputs) this.inputHold.queued(input.playerId);
    }

    if (header?.kind === 'join-request') {
      const slots = result.envelope.kind === 'join-request' ? [...result.envelope.playerIds] : [];
      const requestedConfig = result.envelope.kind === 'join-request' ? result.envelope.roomConfig : undefined;
      if (requestedConfig !== undefined) {
        this.applyRoomConfiguration(requestedConfig);
      }
      if (rejoin !== null) {
        // The reservation is consumed only after the reattach was accepted.
        this.reservations.delete(rejoin.connectionId);
      }
      if (replaced !== null) this.forgetReplaced(replaced, connectionId);
      this.ownership.set(connectionId, slots);
      if (header.rejoinToken !== undefined) this.rejoinTokens.set(connectionId, header.rejoinToken);
      if (this.host === null) this.host = connectionId;
      this.emit(connectionId, { version: 1, kind: 'join-result', accepted: true, playerIds: slots });
      this.emitRoster();
      if (this.phaseValue === 'results') {
        this.showResults(connectionId, slots);
        return result;
      }
      if (rejoin !== null && this.phaseValue === 'running') {
        // Fresh snapshot stream: the rejoining peer gets the current authority
        // immediately and then joins the ordinary broadcast cadence. No
        // duplicate fighter or roster entry exists because the same slots were
        // transferred, not reallocated.
        this.emit(connectionId, this.matchStartMessage());
        this.emitSeries(connectionId);
        this.emit(connectionId, { version: 1, kind: 'snapshot', snapshot: this.snapshot() });
        return result;
      }
      if (this.phaseValue === 'lobby' && this.canAutoStart()) {
        this.setPhase('starting');
      }
      return result;
    }

    if (result.envelope.kind === 'identity-request') {
      const { playerId, look } = result.envelope;
      const name = cleanDisplayName(result.envelope.name);
      const current = this.identities.get(playerId) ?? { name: '', look: playerId };
      if (current.name !== name || current.look !== look) {
        // The slot's own costume without a name is the default: nothing to keep.
        if (name === '' && look === playerId) this.identities.delete(playerId);
        else this.identities.set(playerId, { name, look });
        // Only the participant who changed has to confirm READY again.
        this.readys.delete(connectionId);
        this.emitRoster();
      }
      return result;
    }

    if (header?.kind === 'ready-request') {
      this.readys.add(connectionId);
      this.emitRoster();
      return result;
    }

    if (result.envelope.kind === 'bots-request') {
      if (connectionId !== this.host) {
        return this.denyRoom(connectionId, 'host-only', 'Only the room host can change the number of bots', header);
      }
      if (this.phaseValue !== 'lobby' && this.phaseValue !== 'starting') {
        return this.denyRoom(connectionId, 'not-in-lobby', 'Bots can be changed only in the lobby', header);
      }
      const seats = this.playerIds.length - this.claimedPlayerIds().length - (this.mode === 'wave' ? 1 : 0);
      if (result.envelope.botCount > seats) {
        return this.denyRoom(connectionId, 'invalid-bot-count', 'Not that many free seats for bots', header);
      }
      // Everyone agreed to a different match.
      if (result.envelope.botCount !== this.botCount) this.readys.clear();
      this.botCount = result.envelope.botCount;
      this.refreshLobby();
      return result;
    }

    if (result.envelope.kind === 'lobby-request') {
      if (connectionId !== this.host) {
        return this.denyRoom(connectionId, 'host-only', 'Only the room host can return the room to the lobby', header);
      }
      if (!this.allowRematch) {
        return this.denyRoom(connectionId, 'rematch-disabled',
          'This session serves one match; restart the server to play again', header);
      }
      if (this.phaseValue !== 'results' || this.runComplete) {
        return this.denyRoom(connectionId, 'not-in-results', 'The lobby opens again only after a finished match', header);
      }
      this.returnToLobby();
      return result;
    }

    if (result.envelope.kind === 'room-config-request') {
      if (connectionId !== this.host) {
        return this.denyRoom(connectionId, 'host-only', 'Only the room host can change the room', header);
      }
      if (this.phaseValue !== 'lobby' && this.phaseValue !== 'starting') {
        return this.denyRoom(connectionId, 'not-in-lobby', 'The room can be changed only in the lobby', header);
      }
      const config = result.envelope.roomConfig;
      const seats = this.seatIds.slice(0, config.playerCount);
      const taken = [...this.claimedPlayerIds(), ...this.reservedPlayerIds];
      const needed = taken.length + (config.botCount ?? 0) + (config.mode === 'wave' ? 1 : 0);
      if (config.playerCount > this.seatIds.length || needed > config.playerCount ||
          taken.some(playerId => !seats.includes(playerId))) {
        return this.denyRoom(connectionId, 'invalid-room-config',
          'The players already in the room and the bots do not fit those seats', header);
      }
      if (config.mode !== this.mode || config.arena !== this.arena ||
          (config.botDifficulty ?? 'normal') !== this.botDifficulty || (config.items ?? true) !== this.items ||
          (config.hazards ?? true) !== this.hazards ||
          (config.seriesLength ?? 1) !== this.seriesLength ||
          config.durationMinutes !== this.durationMinutes || config.playerCount !== this.playerIds.length ||
          (config.botCount ?? 0) !== this.botCount) {
        // Everyone agreed to a different match.
        this.readys.clear();
        this.applyRoomConfiguration(config);
        this.refreshLobby();
      }
      return result;
    }

    if (header?.kind === 'start-request') {
      if (connectionId !== this.host) {
        return this.denyRoom(connectionId, 'host-only', 'Only the room host can start the match', header);
      }
      if (this.playerIds.length < MIN_PLAYERS + 1) {
        return this.denyRoom(connectionId, 'minimum-players', 'A room needs at least two player slots', header);
      }
      if (this.phaseValue !== 'starting') {
        return this.denyRoom(connectionId, 'roster-incomplete', 'The room is not ready to start', header);
      }
      // Bots are always ready, so only the humans are waited for.
      const claimed = this.claimedPlayerIds();
      const ready = new Set(this.readyPlayerIds());
      if (claimed.length === 0 || claimed.some(playerId => !ready.has(playerId))) {
        return this.denyRoom(connectionId, 'not-all-ready', 'Every joined player must be ready before the host starts', header);
      }
      const refusal = this.matchStartRefusal();
      if (refusal !== null || !this.beginMatch()) {
        return this.denyRoom(connectionId, refusal ?? 'start-refused', 'The room cannot start in its current state', header);
      }
      return result;
    }

    if (header?.kind === 'leave-request') {
      this.rejoinTokens.delete(connectionId);
      this.ownership.delete(connectionId);
      this.readys.delete(connectionId);
      if (connectionId === this.host) this.passHost();
      if (this.phase !== 'closed') this.refreshLobby();
      return result;
    }

    if (header?.kind === 'ping') {
      this.emit(connectionId, { version: 1, kind: 'pong', sequence: header.sequence });
      return result;
    }

    if (header?.kind === 'rematch') {
      if (this.phaseValue === 'results') {
        this.beginRematch();
      }
      // A duplicate request while the accepted rematch is still starting is a
      // no-op: the sequence is valid, but no second match is created.
      return result;
    }

    // Accepted input needs no direct acknowledgement; it is consumed on tick.
    return result;
  }

  /** The seat has moved on; the old connection can neither act nor release it. */
  private forgetReplaced(replaced: string, successor: string): void {
    this.connections.delete(replaced);
    this.eventListeners.delete(replaced);
    this.statsListeners.delete(replaced);
    this.readys.delete(replaced);
    this.rejoinTokens.delete(replaced);
    this.ownership.delete(replaced);
    // The same player is still the host: authority does not move to anyone else.
    if (this.host === replaced) this.host = successor;
  }

  /**
   * Transport calls this once the start delay has elapsed. Returns false when
   * the roster is not eligible or the session is not in `starting`.
   *
   * Free-for-all modes keep the historical full-roster rule. A wave match
   * freezes its team split here: every claimed slot is `players`, every
   * unclaimed slot becomes a bot-driven `enemies` slot.
   */
  beginMatch(): boolean {
    if (this.phaseValue !== 'starting') return false;
    const refusal = this.matchStartRefusal();
    if (refusal === null) this.matchBots = this.plannedBots();
    if (refusal !== null) {
      // A wave start that became impossible (for example every slot became a
      // human) returns to the lobby instead of hanging in `starting`.
      if (this.mode === 'wave') this.setPhase('lobby');
      return false;
    }
    // Only a wave match can start over a held seat, which then turns enemy.
    this.releaseReservations();
    this.inputHold.clear();
    this.eventLog.length = 0;
    this.unsentEvents = [];
    if (this.lobbyAgain) this.matchId += 1;
    this.resetSeries();
    // Inputs are addressed to ticks, so a later match carries on from the last.
    const startTick = this.gateway.nextTick;
    if (this.mode === 'wave') {
      const teams = this.waveTeamAssignment();
      if (teams === null) {
        this.setPhase('lobby');
        return false;
      }
      this.waveTeams = teams;
      this.state = createState({
        ids: [...this.playerIds], phase: this.openingPhase, mode: 'wave', teams, startTick,
        ...this.costumeRules(this.playerIds),
        ...(this.arena === 'station' ? {} : { arena: this.arena }), durationMinutes: this.durationMinutes,
        ...this.matchOptions(),
      });
    } else {
      this.state = createState({
        ids: [...this.playerIds], phase: this.openingPhase, mode: this.mode, startTick,
        ...this.costumeRules(this.playerIds),
        ...(this.arena === 'station' ? {} : { arena: this.arena }), durationMinutes: this.durationMinutes,
        ...this.matchOptions(),
      });
    }
    this.beginStats();
    this.setPhase('running');
    this.emitMatchStart();
    this.emitSeries(null);
    return true;
  }

  /**
   * Typed eligibility check for a start request. It is the single place that
   * defines "the roster is full" so `serve:match` can report a readable reason
   * instead of silently refusing an unwinnable wave match.
   */
  matchStartRefusal(): MatchStartRefusalReason | null {
    if (this.mode === 'wave') {
      const humans = this.claimedPlayerIds().length;
      if (humans === 0) return 'wave-needs-humans';
      if (humans + this.plannedBots().length >= this.playerIds.length) return 'wave-needs-enemies';
      return null;
    }
    return this.rosterFull() ? null : 'roster-incomplete';
  }

  /**
   * Starts another match in the same mode after an accepted `rematch`, with the
   * slots claimed now. Counters that define a match reset; the absolute tick and
   * every connection keep moving forward so client input targets stay valid and
   * a late snapshot from the previous match is never mistaken for this one.
   */
  private beginRematch(): void {
    const startTick = this.gateway.nextTick;
    this.matchId += 1;
    this.eventLog.length = 0;
    this.unsentEvents = [];
    this.gateway.discardPendingInputs();
    this.inputHold.clear();
    // Chosen while held seats are still held, so no bot takes one.
    this.matchBots = this.plannedBots();
    // A decided series is over: the rematch opens a new one.
    if (this.series.winner !== null) this.resetSeries();
    else {
      this.pruneSeries();
      this.pruneStats();
    }
    // A seat still held for someone absent is freed: the match starts without them.
    this.releaseReservations();
    const claimed = this.claimedPlayerIds();
    for (const playerId of this.identities.keys()) {
      if (!claimed.includes(playerId)) this.identities.delete(playerId);
    }
    const playing = this.playerIds.filter(id => claimed.includes(id) || this.matchBots.includes(id));
    if (this.mode === 'wave') this.waveTeams = this.waveTeamAssignment();
    const teams = this.mode === 'wave' ? this.waveTeams : null;
    const ids = this.mode === 'wave' ? [...this.playerIds] : playing;
    this.state = createState({
      // Wave keeps every slot, so a vacated one turns into a bot enemy.
      ids,
      ...this.costumeRules(ids),
      phase: 'countdown',
      mode: this.mode,
      ...(teams === null ? {} : { teams }),
      ...(this.arena === 'station' ? {} : { arena: this.arena }),
      durationMinutes: this.durationMinutes,
      ...this.matchOptions(),
      startTick,
    });
    this.rematchInProgress = true;
    this.beginStats();
    this.setPhase('running');
    this.emitMatchStart();
    this.emitSeries(null);
    // Clients ignore roster changes on the results screen, so repeat it here.
    this.emitRoster();
  }

  /** The results screen is left for the lobby of the same room. */
  private returnToLobby(): void {
    this.lobbyAgain = true;
    this.rematchInProgress = false;
    this.gateway.discardPendingInputs();
    this.matchBots = [];
    this.waveTeams = null;
    this.lastMatchEnd = null;
    this.lastMatchStats = null;
    this.readys.clear();
    this.resetSeries();
    this.state = this.createLobbyState();
    this.state.tick = this.gateway.nextTick;
    this.setPhase('lobby');
    this.emit(null, { version: 1, kind: 'lobby-return' });
    this.refreshLobby();
  }

  private releaseReservations(): void {
    for (const connectionId of this.reservations.keys()) this.gateway.releaseReserved(connectionId);
    this.reservations.clear();
  }

  /**
   * Catches a connection that joined on the results screen up on the finished
   * match, using the messages it would have received by playing it. A name left
   * on its slot is dropped only afterwards, so its result card still shows who
   * played.
   */
  private showResults(connectionId: string, slots: readonly string[]): void {
    this.emit(connectionId, this.matchStartMessage());
    this.emit(connectionId, { version: 1, kind: 'snapshot', snapshot: this.snapshot() });
    // A newcomer on a seat must not find the previous player's wins on it.
    if (this.pruneSeries()) this.emitSeries(null);
    else this.emitSeries(connectionId);
    if (this.series.winner === null && this.pruneStats()) this.emitStats(null);
    else this.emitStats(connectionId);
    if (this.lastMatchEnd !== null) this.emit(connectionId, this.lastMatchEnd);
    let renamed = false;
    for (const playerId of slots) renamed = this.identities.delete(playerId) || renamed;
    if (renamed) this.emitRoster();
  }

  private resultsOpen(): boolean {
    return this.phaseValue === 'results' && this.allowRematch && !this.runComplete;
  }

  private emitMatchStart(): void {
    this.matchStartTick = this.gateway.nextTick;
    this.emit(null, this.matchStartMessage());
  }

  private matchStartMessage(): WsServerMessage {
    return {
      version: 1,
      kind: 'match-start',
      startTick: this.matchStartTick,
      tickRate: TICK_RATE,
      snapshotHz: this.snapshotHz,
      matchId: this.matchId,
    };
  }

  /** Advances exactly one authoritative tick; no-op outside `running`. */
  stepOnce(): WsStepResult {
    this.expireReservations();
    if (this.phaseValue !== 'running' || this.runComplete) {
      return { stepped: false, tick: this.state.tick, snapshotSent: false, complete: this.runComplete };
    }
    const frame = this.gateway.consume();
    const connected = new Set([...this.ownership.values()].flat());
    const previous = this.state;
    this.state = step(previous, this.tickInputs(this.inputHold.fill(frame.inputs, connected)));
    recordTick(this.matchStats, previous, this.state);
    // The rematch idempotency window closes once the new match actually ticks.
    this.rematchInProgress = false;
    this.eventLog.push(...this.state.events);
    this.unsentEvents.push(...this.state.events);

    let snapshotSent = false;
    if (this.state.tick % this.snapshotInterval === 0) {
      this.emitSnapshot();
      snapshotSent = true;
    }

    if (this.state.phase === 'results') {
      if (!snapshotSent) {
        this.emitSnapshot();
        snapshotSent = true;
      }
      this.setPhase('results');
      const outcome = computeMatchResult(this.state, this.eventLog);
      // The score goes first, so the result card never shows the old one.
      this.recordSeriesMatch(outcome.reason, outcome.winner);
      this.recordStats();
      this.lastMatchEnd = {
        version: 1,
        kind: 'match-end',
        tick: this.state.tick,
        result: {
          ...outcome,
          ...(this.matchBots.length === 0 ? {} : { botPlayerIds: [...this.matchBots] }),
        },
      };
      this.emit(null, this.lastMatchEnd);
    }

    if (this.maxTicks !== null && this.state.tick >= this.maxTicks) {
      if (!snapshotSent) {
        this.emitSnapshot();
        snapshotSent = true;
      }
      this.runComplete = true;
      this.emit(null, { version: 1, kind: 'run-complete', tick: this.state.tick, reason: 'bounded' });
    }

    return { stepped: true, tick: this.state.tick, snapshotSent, complete: this.runComplete };
  }

  /**
   * Trusted socket close. A mid-match drop keeps its slots reserved for the
   * rejoin window (the host's only with `hostSuccession`); every other
   * disconnection revokes immediately.
   *
   * `reserve: false` is used for policy closures (rate limit, oversized
   * message, bad room code) so an abusive peer cannot come back to a held slot.
   */
  disconnect(connectionId: string, options: { reserve?: boolean } = {}): string[] {
    this.expireReservations();
    if (!this.connections.delete(connectionId)) return [];
    this.eventListeners.delete(connectionId);
    this.statsListeners.delete(connectionId);
    this.readys.delete(connectionId);
    const rejoinToken = this.rejoinTokens.get(connectionId);
    this.rejoinTokens.delete(connectionId);
    const wasHost = connectionId === this.host;
    if (wasHost && !this.hostSuccession) {
      const revoked = this.gateway.disconnect(connectionId);
      this.ownership.delete(connectionId);
      this.close('host-lost');
      return revoked;
    }
    if (options.reserve !== false && this.rejoinWindowMs > 0 &&
        this.phaseValue === 'running' && this.ownership.has(connectionId)) {
      const reserved = this.gateway.reserve(connectionId);
      this.ownership.delete(connectionId);
      if (reserved.length > 0) {
        this.reservations.set(connectionId, {
          connectionId,
          playerIds: reserved,
          rejoinToken,
          expiresAt: this.clock() + this.rejoinWindowMs,
        });
        if (wasHost) this.passHost();
        // The roster is unchanged: the player is still claimed, just idle.
        this.emitRoster();
        return reserved;
      }
    }
    const revoked = this.gateway.disconnect(connectionId);
    this.ownership.delete(connectionId);
    if (wasHost) this.passHost();
    if (this.phaseValue !== 'closed') this.refreshLobby();
    return revoked;
  }

  /**
   * The host is gone. The connected player in the lowest seat takes over. With
   * only held seats left the role stays open for whoever returns first, and with
   * nobody left the room closes.
   */
  private passHost(): void {
    if (!this.hostSuccession) {
      this.close('host-lost');
      return;
    }
    this.host = null;
    for (const playerId of this.playerIds) {
      const owner = [...this.ownership].find(([, slots]) => slots.includes(playerId));
      if (owner) {
        this.host = owner[0];
        return;
      }
    }
    if (this.reservations.size === 0) this.close('host-lost');
  }

  /**
   * After seats or bots changed. A roster that can no longer start returns to
   * the lobby rather than staying stuck in `starting`, and one that now can
   * moves on.
   */
  private refreshLobby(): void {
    if (this.phaseValue === 'starting' && !this.canAutoStart()) this.setPhase('lobby');
    this.emitRoster();
    if (this.phaseValue === 'lobby' && this.canAutoStart()) this.setPhase('starting');
  }

  /** Every seat is taken by a human (held seats included) or a bot. */
  private rosterFull(): boolean {
    const humans = this.claimedPlayerIds().length;
    return humans > 0 && humans + this.plannedBots().length === this.playerIds.length;
  }

  /**
   * Bot seats for the next match: the highest seats no human claims or holds,
   * so guests, who get the lowest, meet a bot only when nothing else is free.
   */
  private plannedBots(): string[] {
    const taken = new Set([...this.claimedPlayerIds(), ...this.reservedPlayerIds]);
    const free = this.playerIds.filter(playerId => !taken.has(playerId));
    // A wave match keeps one seat for the enemies.
    const count = Math.max(0, Math.min(this.botCount, free.length - (this.mode === 'wave' ? 1 : 0)));
    return free.slice(free.length - count);
  }

  /**
   * Releases every reservation whose window has elapsed. Called from message,
   * connection, disconnect and tick paths, and directly by the transport's
   * expiry timer. Returns the player ids released by this call.
   */
  expireReservations(now: number = this.clock()): string[] {
    if (this.reservations.size === 0) return [];
    const released: string[] = [];
    for (const [connectionId, reservation] of [...this.reservations]) {
      if (reservation.expiresAt > now) continue;
      this.reservations.delete(connectionId);
      released.push(...this.gateway.releaseReserved(connectionId));
    }
    if (released.length > 0) {
      // The last held seat of a room with nobody in it.
      if (this.host === null && this.ownership.size === 0 && this.reservations.size === 0) {
        this.close('host-lost');
      } else if (this.phaseValue === 'lobby' || this.phaseValue === 'starting') this.refreshLobby();
      else this.emitRoster();
    }
    return released;
  }

  /** Terminates the session and revokes every remaining slot. No host migration. */
  close(reason: SessionClosedReason): void {
    if (this.phaseValue === 'closed') return;
    for (const connectionId of [...this.connections]) this.gateway.disconnect(connectionId);
    for (const connectionId of [...this.reservations.keys()]) this.gateway.releaseReserved(connectionId);
    this.reservations.clear();
    this.rejoinTokens.clear();
    this.connections.clear();
    this.eventListeners.clear();
    this.statsListeners.clear();
    this.ownership.clear();
    this.phaseValue = 'closed';
    this.emit(null, { version: 1, kind: 'session-closed', reason });
    this.onPhaseChange('closed');
  }

  snapshot(): StateSnapshot {
    return { version: 1, state: wireState(this.state) };
  }

  orderedEvents(): GameEvent[] {
    return this.eventLog.map(event => ({ ...event }));
  }

  /**
   * A frame for a consumed or too distant tick is still refused, but with input
   * hold on its keys count as what the player holds now. Without this a client
   * whose timing is off by more than the window does not move at all.
   */
  private holdOffTickInput(connectionId: string, data: string | Uint8Array): void {
    let envelope: ClientSessionEnvelope;
    try {
      envelope = decodeClientEnvelope(data);
    } catch {
      return;
    }
    if (envelope.kind !== 'input') return;
    // The tick was refused before ownership was looked at.
    const owned = this.ownership.get(connectionId) ?? [];
    if (!envelope.frame.inputs.every(input => owned.includes(input.playerId))) return;
    for (const input of envelope.frame.inputs) this.inputHold.note(input);
  }

  private binding(connectionId: string): TrustedSessionBinding {
    return { connectionId, roomId: this.roomId };
  }

  /**
   * Slot choice for an `autoSlot` join. The holder of a token gets the seat
   * kept for it. Anyone else gets a free slot in the lobby or on the results
   * screen, never a held one, and nothing while a match is running.
   */
  private chooseSlot(roomConfig: RoomConfiguration | undefined, rejoinToken: string | undefined):
    | { playerIds: readonly string[]; rejoin: RejoinReservation | null }
    | { code: string; message: string } {
    // A seat can be held while a match runs, on its results and back in the lobby.
    if (this.phaseValue !== 'results' || this.resultsOpen()) {
      const reservation = [...this.reservations.values()]
        .find(held => rejoinToken !== undefined && held.rejoinToken === rejoinToken);
      if (reservation) return { playerIds: reservation.playerIds, rejoin: reservation };
    }
    if (this.phaseValue === 'running') {
      return this.seatInUse(rejoinToken) ??
        { code: 'match-started', message: 'The match is already running; join before the next one starts' };
    }
    if (this.phaseValue === 'results' && !this.resultsOpen()) {
      return { code: 'match-complete', message: 'The match has finished; wait for the host to open a new room' };
    }
    // Without this a guest who joins first would silently become the host.
    if (this.host === null && this.playerCount === 0 && roomConfig === undefined) {
      return { code: 'no-room-yet', message: 'No room has been created yet; ask the host to create one, then join' };
    }
    const roster = roomConfig === undefined ? this.playerIds : this.playerIds.slice(0, roomConfig.playerCount);
    const claimed = new Set(this.claimedPlayerIds());
    const held = new Set(this.reservedPlayerIds);
    const free = roster.filter(playerId => !claimed.has(playerId) && !held.has(playerId));
    // A wave match cannot start without at least one slot left for the enemies.
    if (free.length === 0 || (roomConfig === undefined && this.mode === 'wave' && free.length === 1)) {
      return { code: 'room-full', message: held.size > 0
        ? 'Every free slot is taken and a seat is held for a dropped player; try again shortly'
        : 'Every player slot in this room is taken' };
    }
    return { playerIds: [free[0] as string], rejoin: null };
  }

  /** Why a running match refuses someone whose seat is still connected elsewhere. */
  private seatInUse(rejoinToken: string | undefined): { code: string; message: string } | null {
    if (rejoinToken === undefined || ![...this.rejoinTokens.values()].includes(rejoinToken)) return null;
    return { code: 'seat-in-use',
      message: 'Your seat is still connected, perhaps in another tab; close that one and join again' };
  }

  /**
   * The reservation a join claim may reattach, or null when this is an ordinary
   * join. Rejoin is allowed only while the match is running or its results are
   * open, only for the complete reserved slot set, and only with the token the
   * seat was held for, if it had one.
   */
  private rejoinReservationFor(
    playerIds: readonly string[],
    rejoinToken: string | undefined,
  ): RejoinReservation | null {
    if (this.rejoinWindowMs === 0 || (this.phaseValue === 'results' && !this.resultsOpen())) return null;
    const claim = [...playerIds].sort();
    for (const reservation of this.reservations.values()) {
      const reserved = [...reservation.playerIds].sort();
      if (reserved.length !== claim.length) continue;
      if (reservation.rejoinToken !== undefined && reservation.rejoinToken !== rejoinToken) continue;
      if (reserved.every((playerId, index) => playerId === claim[index])) return reservation;
    }
    return null;
  }

  /** Roster slots currently owned by a connected human, in stable order. */
  private claimedPlayerIds(): string[] {
    const claimed = new Set<string>();
    for (const slots of this.ownership.values()) {
      for (const playerId of slots) claimed.add(playerId);
    }
    return this.playerIds.filter(playerId => claimed.has(playerId));
  }

  /**
   * Auto-start trigger. Free-for-all modes wait for the full roster. A wave
   * match starts as soon as at least one human is present, leaving every
   * unclaimed slot to the enemy bots; joining humans may still claim free slots
   * until the first tick.
   */
  private canAutoStart(): boolean {
    if (this.mode === 'wave') {
      const humans = this.claimedPlayerIds().length;
      return humans >= 1 && humans + this.plannedBots().length < this.playerIds.length;
    }
    return this.rosterFull();
  }

  /**
   * Team split frozen at match start: claimed slots are players, unclaimed
   * slots are enemies. Returns null when either side would be empty.
   */
  private waveTeamAssignment(): Record<string, Team> | null {
    const humans = new Set(this.claimedPlayerIds());
    const teams: Record<string, Team> = {};
    let players = 0;
    let enemies = 0;
    for (const playerId of this.playerIds) {
      if (humans.has(playerId) || this.matchBots.includes(playerId)) {
        teams[playerId] = 'players';
        players += 1;
      } else {
        teams[playerId] = 'enemies';
        enemies += 1;
      }
    }
    return players === 0 || enemies === 0 ? null : teams;
  }

  /**
   * Why this connection may not start a rematch, or null. Anyone may while every
   * player of the last match is still connected (wave enemies are bots and need
   * nobody); leaving someone behind is the host's decision.
   */
  private rematchRefusal(connectionId: string): string | null {
    const claimed = new Set(this.claimedPlayerIds());
    const missing = this.state.fighters.some(fighter =>
      (this.mode !== 'wave' || fighter.team === 'players') && !this.matchBots.includes(fighter.id) &&
      !claimed.has(fighter.id));
    if (!missing) return null;
    if (connectionId !== this.host) return 'A player is missing; only the host can start without them';
    if (this.mode !== 'wave' && claimed.size + this.plannedBots().length < 2) return 'A rematch needs at least two players';
    return null;
  }

  /**
   * Builds the authoritative input frame for one tick. In wave mode the enemy
   * slots are always driven here by the seeded bot policy; client input for an
   * enemy slot is filtered out even if it ever reached this method, so a peer
   * can never steer an enemy.
   */
  private tickInputs(humanInputs: readonly PlayerInput[]): PlayerInput[] {
    const teams = this.mode === 'wave' ? this.waveTeams : null;
    const driven = new Set(this.playerIds.filter(playerId =>
      this.matchBots.includes(playerId) || teams?.[playerId] === 'enemies'));
    if (driven.size === 0) return [...humanInputs];
    const seed = matchBotSeed(DEFAULT_WAVE_BOT_SEED, this.matchId);
    return [
      ...humanInputs.filter(input => !driven.has(input.playerId)),
      ...[...driven].map(playerId => botInput(this.state, playerId, seed)),
    ];
  }

  private emitSnapshot(): void {
    // Sent ahead of the snapshot, so a client has both when it draws the state.
    // Empty ones tell it that this server delivers events at all.
    for (const connectionId of this.eventListeners) {
      if (!this.ownership.has(connectionId)) continue;
      this.emit(connectionId, { version: 1, kind: 'events', tick: this.state.tick, events: this.unsentEvents });
    }
    this.unsentEvents = [];
    this.emit(null, { version: 1, kind: 'snapshot', snapshot: this.snapshot() });
  }

  private emitRoster(): void {
    // A reserved player is still claimed, so the roster keeps its entry and a
    // rejoin never creates a duplicate.
    const owned = new Set([...this.ownership.values()].flat());
    for (const reservation of this.reservations.values()) {
      for (const playerId of reservation.playerIds) owned.add(playerId);
    }
    // While a match runs its bots are fixed; otherwise these are the next one's.
    const bots = this.phaseValue === 'running' ? [...this.matchBots] : this.plannedBots();
    const playerIds = this.playerIds.filter(playerId => owned.has(playerId) || bots.includes(playerId));
    this.emit(null, {
      version: 1,
      kind: 'roster',
      playerIds,
    });
    const readyPlayerIds = this.playerIds.filter(playerId =>
      bots.includes(playerId) || this.readyPlayerIds().includes(playerId));
    const hostPlayerId = this.host === null ? null : this.ownership.get(this.host)?.[0] ?? null;
    this.emit(null, {
      version: 1,
      kind: 'lobby-state',
      requiredPlayerIds: [...this.playerIds],
      playerIds,
      readyPlayerIds,
      hostPlayerId,
      mode: this.mode,
      durationMinutes: this.durationMinutes,
      arena: this.arena,
      ...(bots.length === 0 ? {} : { botPlayerIds: bots }),
      ...this.matchOptions(),
      ...(this.seriesLength === 1 ? {} : { seriesLength: this.seriesLength }),
    });
    this.emitIdentities(owned);
  }

  /** Fighter types and special moves for a new match, from the costumes everyone is shown. */
  private costumeRules(playerIds: readonly string[]) {
    if (!this.fighterTypes) return {};
    const lookOf = (playerId: string) => this.identities.get(playerId)?.look ?? playerId;
    return { archetypes: lookArchetypes(playerIds, lookOf), specials: lookSpecials(playerIds, lookOf) };
  }

  private emitIdentities(claimed: ReadonlySet<string>): void {
    // A slot freed before the match forgets its player. Once running, the name
    // stays on the fighter and on the result card.
    if (this.phaseValue === 'lobby' || this.phaseValue === 'starting') {
      for (const playerId of this.identities.keys()) {
        if (!claimed.has(playerId)) this.identities.delete(playerId);
      }
    }
    // Rooms where nobody chose anything keep the historical message stream.
    if (this.identities.size === 0 && !this.identitiesAnnounced) return;
    this.identitiesAnnounced = this.identities.size > 0;
    this.emit(null, {
      version: 1,
      kind: 'identities',
      players: this.playerIds.flatMap(playerId => {
        const identity = this.identities.get(playerId);
        return identity ? [{ playerId, ...identity }] : [];
      }),
    });
  }

  private applyRoomConfiguration(config: RoomConfiguration): void {
    if (!ARENA_RULE_IDS.includes(config.arena)) throw new Error('Unsupported room arena');
    matchDurationTicks(config.durationMinutes);
    this.playerIds = this.seatIds.slice(0, config.playerCount);
    this.playerIdSet = new Set(this.playerIds);
    this.mode = config.mode;
    this.arena = config.arena;
    this.durationMinutes = config.durationMinutes;
    this.botCount = config.botCount ?? 0;
    this.botDifficulty = config.botDifficulty ?? 'normal';
    this.items = config.items ?? true;
    this.hazards = config.hazards ?? true;
    this.seriesLength = config.seriesLength ?? 1;
    this.resetSeries();
    this.state = this.createLobbyState();
  }

  private createLobbyState(): GameState {
    return createState({
      ids: [...this.playerIds],
      phase: 'lobby',
      ...(this.mode === 'wave' ? {} : { mode: this.mode }),
      ...(this.arena === 'station' ? {} : { arena: this.arena }),
      durationMinutes: this.durationMinutes,
      ...this.matchOptions(),
    });
  }

  /** The room's options that differ from the defaults, for a new state or the lobby. */
  private matchOptions() {
    return matchOptionsSetup({ botDifficulty: this.botDifficulty, items: this.items, hazards: this.hazards });
  }

  private resetSeries(): void {
    this.series = newSeries(this.seriesLength);
    this.seriesOwners.clear();
    this.seriesStats = {};
    this.statsOwners.clear();
  }

  private recordSeriesMatch(reason: GameEvent['reason'] & string, winner: string | null): void {
    if (this.series.length === 1) return;
    const side = matchWinnerSide(this.mode, reason, winner);
    this.series = recordMatch(this.series, side);
    const owner = side === null || this.mode === 'wave' ? null : this.seatOwner(side);
    if (owner !== null) this.seriesOwners.set(side as string, owner);
    this.emitSeries(null);
  }

  /** Who is on a seat now: the bot, or the human's rejoin token or connection; null when empty. */
  private seatOwner(playerId: string): string | null {
    if (this.matchBots.includes(playerId)) return 'bot';
    for (const [connectionId, slots] of this.ownership) {
      if (slots.includes(playerId)) return this.rejoinTokens.get(connectionId) ?? connectionId;
    }
    return null;
  }

  /** Drops the wins of every seat that someone else has taken. True when any were. */
  private pruneSeries(): boolean {
    if (this.series.winner !== null) return false;
    const standings = this.series.standings.filter(({ id }) => {
      const owner = this.seriesOwners.get(id);
      const now = owner === undefined ? null : this.seatOwner(id);
      return now === null || now === owner;
    });
    if (standings.length === this.series.standings.length) return false;
    for (const { id } of this.series.standings) {
      if (!standings.some(entry => entry.id === id)) this.seriesOwners.delete(id);
    }
    this.series = { ...this.series, standings };
    return true;
  }

  private emitSeries(target: string | null): void {
    const { length, ...score } = this.series;
    if (length === 1) return;
    this.emit(target, { version: 1, kind: 'series', length, ...score });
  }

  /** A new match: an empty table, and a note of who sits where. */
  private beginStats(): void {
    this.matchStats = createMatchStats(this.state);
    this.lastMatchStats = null;
    for (const id of Object.keys(this.matchStats)) {
      const owner = this.seatOwner(id);
      // Someone new on a seat starts from nothing, also after a decided series.
      if (owner !== null && this.statsOwners.has(id) && this.statsOwners.get(id) !== owner) delete this.seriesStats[id];
      if (owner !== null) this.statsOwners.set(id, owner);
    }
  }

  /** Drops the totals of every seat that someone else has taken. True when any were. */
  private pruneStats(): boolean {
    const taken = Object.keys(this.seriesStats).filter(id => {
      const owner = this.statsOwners.get(id);
      const now = this.seatOwner(id);
      return owner !== undefined && now !== null && now !== owner;
    });
    for (const id of taken) {
      delete this.seriesStats[id];
      this.statsOwners.delete(id);
    }
    return taken.length > 0;
  }

  private recordStats(): void {
    if (this.series.length > 1) this.seriesStats = addMatchStats(this.seriesStats, this.matchStats);
    this.lastMatchStats = { version: 1, kind: 'match-stats', match: statsRows(this.matchStats) };
    this.emitStats(null);
  }

  /** The finished match's figures, with the totals as they stand now. */
  private emitStats(target: string | null): void {
    if (this.lastMatchStats === null || this.lastMatchStats.kind !== 'match-stats') return;
    const series = statsRows(this.seriesStats);
    const message: WsServerMessage = { ...this.lastMatchStats, ...(series.length ? { series } : {}) };
    for (const connectionId of target === null ? this.statsListeners : [target]) {
      if (this.statsListeners.has(connectionId)) this.emit(connectionId, message);
    }
  }

  private readyPlayerIds(): string[] {
    const ready = new Set<string>();
    for (const [connectionId, playerIds] of this.ownership) {
      if (!this.readys.has(connectionId)) continue;
      for (const playerId of playerIds) ready.add(playerId);
    }
    return this.playerIds.filter(playerId => ready.has(playerId));
  }

  private emitError(
    connectionId: string,
    code: string,
    message: string,
    header: ClientEnvelopeHeader | null,
  ): void {
    this.emit(connectionId, {
      version: 1,
      kind: 'error',
      code,
      message: message.slice(0, 200),
      ...(header?.targetTick === undefined ? {} : { targetTick: header.targetTick }),
    });
  }

  private emit(targetConnectionId: string | null, message: WsServerMessage): void {
    this.onOutgoing(targetConnectionId, message);
  }

  /**
   * Emits a room-level denial and reports it to the benchmark observer. The
   * client-visible error message and the `null` return are unchanged; the
   * observer runs afterwards and can never alter the decision.
   */
  private denyRoom(
    connectionId: string,
    code: string,
    message: string,
    header: ClientEnvelopeHeader | null,
  ): null {
    this.emitError(connectionId, code, message, header);
    try {
      this.onRoomDenial(connectionId, code);
    } catch {
      // Observation must never affect authority.
    }
    return null;
  }

  private setPhase(phase: WsSessionPhase): void {
    if (this.phaseValue === phase) return;
    this.phaseValue = phase;
    this.onPhaseChange(phase);
  }
}
