import type { BotDifficulty } from '../simulation/matchOptions';
import type { SeriesLength, SeriesState } from '../simulation/series';
import type { StateSnapshot } from '../protocol/stateSnapshot';
import { isRejoinToken, isRoomCode, normalizeRoomCode, type RoomConfiguration } from '../session/sessionEnvelope';
import { serverAddressKey } from './wsEndpoint';
import { cleanDisplayName, isLookId, type LookId, type PlayerIdentity } from '../session/playerIdentity';
import { TICK_RATE } from '../simulation/step';
import type { GameEvent, GameState, PlayerInput } from '../simulation/types';
import {
  openBrowserSession,
  type BrowserSession,
  type BrowserSocketFactory,
} from './browserWsAdapter';
import { isJoinBusyClose } from './joinBusy';
import { interpolateTimedSnapshots, type TimedSnapshot } from './snapshotInterpolation';
import { baseRtt, leadMarginTicks, MAX_AHEAD_TICKS, ServerClockEstimate } from './inputLead';
import { OwnFighterPrediction } from './ownPrediction';
import { NetDiagnostics } from './netDiagnostics';
import type { SessionClientHandlers } from './wsSessionClient';
import { EVENTS_QUERY, STATS_QUERY, type SnapshotHz, type WsMatchResult, type WsStatsRow } from './wsMessages';
import type { MatchStats } from '../simulation/matchStats';

/**
 * Browser online match client: one authoritative WebSocket session. The only
 * local simulation is the drawn pose of the own fighter (`ownPrediction.ts`).
 *
 * Responsibilities:
 * - join exactly one requested slot and verify the grant;
 * - sample the caller's input at 60 Hz and submit canonical input frames far
 *   enough ahead to cross the link in time (`inputLead.ts`);
 * - keep the last two snapshots for interpolation and the latest authoritative
 *   state for HUD values;
 * - measure RTT with the existing ping/pong messages;
 * - turn every lifecycle outcome (connect failure, roster denial, session
 *   close, transport loss) into an explicit status instead of a silent freeze.
 *
 * It never claims authority: hits, health, scores and everybody else are drawn
 * only as the server sent them.
 */
export const ONLINE_INPUT_LEAD_TICKS = 3;
export const ONLINE_PING_INTERVAL_MS = 250;
export const ONLINE_CONNECT_TIMEOUT_MS = 10_000;
export const ONLINE_STALE_SNAPSHOT_MS = 3_000;
export const ONLINE_SNAPSHOT_HISTORY = 3;
/** Events older than this when read are dropped, not played all at once. */
export const ONLINE_EVENT_MAX_AGE_TICKS = TICK_RATE;
const MAX_INPUT_LEAD = 8;
/** Input frames the client may send back to back after a quiet spell. */
export const ONLINE_INPUT_BURST = MAX_INPUT_LEAD + 1;
/**
 * Input frames that may be sent beyond the last answered ping. This bounds what
 * a stall can deliver at once: these frames, the unanswered pings and one second
 * of resumed input stay under the server's 240 messages per second. Latency
 * alone does not fill the window up to a round trip of about two seconds.
 */
export const ONLINE_INPUT_WINDOW = 150;
export const ONLINE_MAX_UNANSWERED_PINGS = 12;

export type OnlineConnectionState =
  | 'idle'
  | 'connecting'
  | 'joined'
  | 'running'
  | 'ended'
  | 'closed'
  | 'error';

export type OnlineStatus = {
  readonly state: OnlineConnectionState;
  readonly message: string;
  /** Last non-fatal denial/protocol detail, kept visible but not alarming. */
  readonly detail?: string;
};

export type OnlineLinkInfo = {
  readonly state: OnlineConnectionState;
  readonly message: string;
  readonly rttMs: number | null;
  readonly snapshotCount: number;
  readonly tick: number;
  readonly lastSnapshotAgeMs: number | null;
  readonly stale: boolean;
  readonly detail?: string;
};

export type OnlineMatchOptions = {
  readonly socketFactory?: BrowserSocketFactory;
  readonly now?: () => number;
  readonly pingIntervalMs?: number;
  readonly connectTimeoutMs?: number;
  readonly onStatus?: (status: OnlineStatus) => void;
  /** The token this browser stored earlier; a new one is made otherwise. */
  readonly rejoinToken?: string;
  /**
   * The token for one server address (`serverAddressKey`), so that no server
   * learns another's. Takes precedence over `rejoinToken`.
   */
  readonly rejoinTokenFor?: (server: string) => string | undefined;
  /** Draw the own fighter where the sent input puts it. Default true. */
  readonly prediction?: boolean;
  /** Send input further ahead on a slower link. Default true. */
  readonly adaptiveLead?: boolean;
};

/** 128 random bits. `getRandomValues` also works on a plain-http LAN page. */
export function createRejoinToken(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
}

export type OnlineJoinOptions = {
  readonly url: string;
  /** Omit to let the server pick a free slot. */
  readonly playerId?: string;
  /**
   * Server admission code. Optional so a code-less server still works; when
   * present it is normalized to uppercase and sent with the join.
   */
  readonly roomCode?: string;
  /** Present when this browser is creating the one room hosted by the process. */
  readonly roomConfig?: RoomConfiguration;
};

type MatchStartInfo = {
  readonly startTick: number;
  readonly tickRate: number;
  readonly snapshotHz: SnapshotHz;
  readonly matchId?: number;
};

export type OnlineLobbyState = {
  readonly requiredPlayerIds: readonly string[];
  readonly playerIds: readonly string[];
  readonly readyPlayerIds: readonly string[];
  readonly hostPlayerId: string | null;
  readonly mode: string;
  readonly arena: string;
  readonly durationMinutes: number;
  /** Seats the server plays itself; also listed in `playerIds`. */
  readonly botPlayerIds: readonly string[];
  readonly botDifficulty: BotDifficulty;
  readonly items: boolean;
  readonly hazards: boolean;
  readonly seriesLength: SeriesLength;
};

const ROOM_ID = 'match';
const PLAYER_ID = /^[A-Za-z0-9_-]{1,64}$/;

function neutralInput(playerId: string): PlayerInput {
  return { playerId, moveX: 0, moveY: 0, jump: false, punch: false, kick: false, jumpkick: false };
}

function validateRoomCode(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const value = raw.trim();
  if (value.length === 0) return undefined;
  const normalized = normalizeRoomCode(value);
  if (!isRoomCode(normalized)) throw new Error('Room code must be 4-12 letters or digits');
  return normalized;
}

function validateJoin(options: OnlineJoinOptions): URL {
  if (typeof options?.url !== 'string' || options.url.trim().length === 0) {
    throw new Error('Server URL is required, for example ws://127.0.0.1:8787');
  }
  let parsed: URL;
  try {
    parsed = new URL(options.url.trim());
  } catch {
    throw new Error('Server URL must look like ws://HOST:PORT');
  }
  if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') {
    throw new Error('Server URL must use ws:// or wss://');
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('Server URL must not contain credentials, a query or a fragment');
  }
  if (options.playerId !== undefined && !PLAYER_ID.test(options.playerId)) {
    throw new Error('Player slot must be a short identifier such as P1');
  }
  return parsed;
}

export class OnlineMatchController {
  private readonly onStatus: (status: OnlineStatus) => void;
  private readonly socketFactory: BrowserSocketFactory | undefined;
  private readonly clock: () => number;
  private readonly pingIntervalMs: number;
  private readonly connectTimeoutMs: number;
  private readonly rejoinToken: string;
  private readonly rejoinTokenFor: (server: string) => string | undefined;
  private readonly adaptiveLead: boolean;
  private readonly prediction: OwnFighterPrediction | null;
  /** What this page saw of each match; it observes and changes nothing. */
  readonly diagnostics = new NetDiagnostics();
  private readonly serverClock = new ServerClockEstimate();

  private session: BrowserSession | null = null;
  private inputReader: (() => PlayerInput) | null = null;
  private playerIdValue = '';
  private roomCodeValue = '';
  private urlValue = '';
  private lobbyStateValue: OnlineLobbyState = { requiredPlayerIds: [], playerIds: [], readyPlayerIds: [], hostPlayerId: null, mode: 'score-brawl', arena: 'station', durationMinutes: 2, botPlayerIds: [], botDifficulty: 'normal', items: true, hazards: true, seriesLength: 1 };

  private statusValue: OnlineStatus = { state: 'idle', message: 'Not connected.' };
  private snapshots: TimedSnapshot[] = [];
  /** Events whose snapshot has not arrived yet, then those not yet read. */
  private arrivingEvents: GameEvent[] = [];
  private unreadEvents: GameEvent[] = [];
  /** An older server sends none; presentation then reads state changes. */
  private eventsDelivered = false;
  private snapshotCountValue = 0;
  private lastSnapshotAt: number | null = null;
  private rttSamples: number[] = [];
  /** Unanswered pings, with the number of input frames sent before each. */
  private pingSends = new Map<number, { sentAt: number; inputsBefore: number }>();
  private inputsSent = 0;
  private inputsAnswered = 0;
  /** A frame of this match has been timed from a snapshot; for diagnostics. */
  private timedSend = false;
  private lastDetail: string | undefined;
  private identityChoice: { name: string; look?: LookId } | null = null;
  private identityMap: ReadonlyMap<string, PlayerIdentity> = new Map();
  private resultIdentityMap: ReadonlyMap<string, PlayerIdentity> = new Map();

  private matchStartValue: MatchStartInfo | null = null;
  private matchStartedAt: number | null = null;
  private matchResultValue: WsMatchResult | null = null;
  private matchStatsValue: { match: MatchStats; series: MatchStats | null } | null = null;
  private seriesValue: SeriesState | null = null;
  private rematchRefusedCodeValue: string | null = null;
  private nextTick = 0;
  private inputBudget = ONLINE_INPUT_BURST;
  private inputBudgetAt = 0;
  private joined = false;
  private running = false;
  private terminal = false;
  private disconnecting = false;
  private attemptToken = 0;

  private inputTimer: ReturnType<typeof setInterval> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: OnlineMatchOptions = {}) {
    this.onStatus = options.onStatus ?? (() => undefined);
    this.adaptiveLead = options.adaptiveLead !== false;
    this.prediction = options.prediction === false ? null
      : new OwnFighterPrediction((px, snapped) => this.diagnostics.correction(px, snapped));
    this.socketFactory = options.socketFactory;
    this.rejoinToken = isRejoinToken(options.rejoinToken) ? options.rejoinToken : createRejoinToken();
    this.rejoinTokenFor = options.rejoinTokenFor ?? (() => undefined);
    this.clock = options.now ?? (() => performance.now());
    this.pingIntervalMs = options.pingIntervalMs ?? ONLINE_PING_INTERVAL_MS;
    this.connectTimeoutMs = options.connectTimeoutMs ?? ONLINE_CONNECT_TIMEOUT_MS;
  }

  get status(): OnlineStatus { return this.statusValue; }
  get connectionState(): OnlineConnectionState { return this.statusValue.state; }
  get playerId(): string { return this.playerIdValue; }
  get roomCode(): string { return this.roomCodeValue; }
  get lobbyState(): OnlineLobbyState { return this.lobbyStateValue; }
  /** Bots of the match being shown: after it ends, as the server ranked them. */
  get botPlayerIds(): readonly string[] {
    return this.matchResultValue !== null
      ? this.matchResultValue.botPlayerIds ?? []
      : this.lobbyStateValue.botPlayerIds;
  }
  get url(): string { return this.urlValue; }
  get snapshotCount(): number { return this.snapshotCountValue; }
  get latestTick(): number {
    return this.snapshots[this.snapshots.length - 1]?.snapshot.state.tick ?? this.matchStartValue?.startTick ?? 0;
  }
  get rttMs(): number | null {
    return this.rttSamples.length > 0 ? this.rttSamples[this.rttSamples.length - 1]! : null;
  }
  get matchStart(): MatchStartInfo | null { return this.matchStartValue; }
  /** Server-authored result of the last finished match; the client never ranks. */
  get matchResult(): WsMatchResult | null { return this.matchResultValue; }
  /** What the server counted in the finished match; null with an older server. */
  get matchStats(): { match: MatchStats; series: MatchStats | null } | null { return this.matchStatsValue; }
  /** Running score of the room's series; null in a single-match room. */
  get series(): SeriesState | null { return this.seriesValue; }
  /** Typed server denial for the most recent rematch request, if refused. */
  get rematchRefusedCode(): string | null { return this.rematchRefusedCodeValue; }
  /** Server-authored names and costumes by slot; a missing slot wears its default. */
  get identities(): ReadonlyMap<string, PlayerIdentity> { return this.identityMap; }
  /** Names as the last match ended; its slots may have changed hands since. */
  get resultIdentities(): ReadonlyMap<string, PlayerIdentity> { return this.resultIdentityMap; }

  /** This player's own choice, sent now if seated and again after every join. */
  setIdentity(choice: { name: string; look?: LookId }): void {
    this.identityChoice = { ...choice };
    this.sendIdentity();
  }

  private sendIdentity(): void {
    const choice = this.identityChoice;
    const look = choice?.look ?? (isLookId(this.playerIdValue) ? this.playerIdValue : undefined);
    if (choice === null || look === undefined || this.session?.client.sessionState !== 'joined') return;
    try {
      this.session.client.identify(this.playerIdValue, cleanDisplayName(choice.name), look);
    } catch {
      // A closed transport is reported by its own handler.
    }
  }

  get ownedPlayerIds(): readonly string[] { return this.session?.client.ownedPlayerIds ?? []; }
  get isRunning(): boolean { return this.running; }

  /**
   * Latest authoritative state exactly as received; null before the first
   * snapshot. This is a read-only diagnostics view: `renderState()` remains the
   * presentation path, and no caller may step or mutate this state.
   */
  latestState(): GameState | null {
    return this.snapshots[this.snapshots.length - 1]?.snapshot.state ?? null;
  }

  now(): number {
    return this.clock();
  }

  /**
   * The events received since the last call, each exactly once; null when the
   * server does not send them.
   */
  takeEvents(): GameEvent[] | null {
    if (!this.eventsDelivered) return null;
    const oldest = (this.latestState()?.tick ?? 0) - ONLINE_EVENT_MAX_AGE_TICKS;
    const events = this.unreadEvents.filter(event => event.tick >= oldest);
    this.unreadEvents = [];
    return events;
  }

  private clearEvents(): void {
    this.arrivingEvents = [];
    this.unreadEvents = [];
  }

  /** The input source is read at 60 Hz and at most a few ticks ahead. */
  setInputReader(reader: (() => PlayerInput) | null): void {
    this.inputReader = reader;
  }

  connect(options: OnlineJoinOptions): void {
    if (this.session !== null) throw new Error('A session is already open; reload the page to reconnect');
    if (this.statusValue.state === 'connecting') throw new Error('A connection attempt is already in progress');
    const parsed = validateJoin(options);
    const roomCode = validateRoomCode(options.roomCode);
    this.reset();
    const requestedPlayerId = options.playerId;
    this.playerIdValue = requestedPlayerId ?? '';
    this.roomCodeValue = roomCode ?? '';
    this.urlValue = parsed.href.replace(/\/$/, '');
    this.setStatus('connecting', `Connecting to ${this.urlValue} as ${this.playerIdValue || 'a free slot'}…`);

    // Every handler belongs to one connection attempt. A late event from a
    // closed or superseded socket must not overwrite the current status.
    const attempt = ++this.attemptToken;

    this.connectTimer = setTimeout(() => {
      this.connectTimer = null;
      if (!this.joined && !this.terminal) {
        this.fail(`No join response from ${this.urlValue} within ${this.connectTimeoutMs} ms.`);
      }
    }, this.connectTimeoutMs);

    const handlers: SessionClientHandlers = {
      onWelcome: info => {
        if (attempt !== this.attemptToken || this.terminal) return;
        this.setStatus('connecting', `Connected to room ${info.roomId}; joining ${this.playerIdValue || 'a free slot'}…`);
      },
      onJoinResult: result => {
        if (attempt !== this.attemptToken || this.terminal) return;
        if (!result.accepted) {
          this.fail(`Join denied${result.code ? ` (${result.code})` : ''}. ` +
            'The server may be full, or the match may already have started.');
          return;
        }
        const [granted, ...extra] = result.playerIds;
        if (granted === undefined || extra.length > 0 ||
            (requestedPlayerId !== undefined && granted !== requestedPlayerId)) {
          this.fail(`Server granted [${result.playerIds.join(', ')}] but this page requested ` +
            `[${requestedPlayerId ?? 'one free slot'}].`);
          return;
        }
        this.playerIdValue = granted;
        this.joined = true;
        this.clearConnectTimer();
        this.setStatus('joined', `Joined ${this.playerIdValue}. Waiting for every configured slot…`);
        this.startPingTimer();
        this.sendIdentity();
      },
      onIdentities: players => {
        if (attempt !== this.attemptToken) return;
        this.identityMap = new Map(players.map(({ playerId, name, look }) => [playerId, { name, look }]));
        this.emitStatus();
      },
      onRoster: playerIds => {
        if (attempt !== this.attemptToken || this.terminal || !this.joined ||
            this.statusValue.state === 'running') return;
        this.setStatus('joined', `Roster: ${playerIds.join(', ') || 'empty'}. ` +
          'Waiting for every configured slot…');
      },
      onLobbyState: state => {
        // Also on the result screen, where the host role can pass to this player.
        if (attempt !== this.attemptToken || (this.terminal && this.statusValue.state !== 'ended')) return;
        this.lobbyStateValue = {
          requiredPlayerIds: [...state.requiredPlayerIds],
          playerIds: [...state.playerIds],
          readyPlayerIds: [...state.readyPlayerIds],
          hostPlayerId: state.hostPlayerId,
          mode: state.mode,
          arena: state.arena,
          durationMinutes: state.durationMinutes,
          botPlayerIds: [...state.botPlayerIds],
          botDifficulty: state.botDifficulty,
          items: state.items,
          hazards: state.hazards,
          seriesLength: state.seriesLength,
        };
        this.emitStatus();
      },
      onSeries: series => {
        if (attempt !== this.attemptToken) return;
        this.seriesValue = series;
        this.emitStatus();
      },
      onMatchStart: info => {
        if (attempt !== this.attemptToken || !this.joined) return;
        const previousMatchId = this.matchStartValue?.matchId;
        const rematch = info.matchId !== undefined && previousMatchId !== undefined &&
          info.matchId !== previousMatchId;
        if (this.terminal && !rematch) return;
        if (rematch) {
          // A higher match identifier means the previous match's snapshots and
          // interpolation history are stale. Drop them before the new countdown.
          this.terminal = false;
          this.snapshots = [];
          this.clearEvents();
          this.snapshotCountValue = 0;
          this.lastSnapshotAt = null;
          this.matchResultValue = null;
        }
        this.forgetTiming();
        this.matchStatsValue = null;
        this.rematchRefusedCodeValue = null;
        this.matchStartValue = { ...info };
        this.matchStartedAt = this.clock();
        this.nextTick = info.startTick;
        this.timedSend = false;
        this.startDiagnostics(info);
        this.running = true;
        this.clearConnectTimer();
        this.setStatus('running', `Match started at tick ${info.startTick} · ` +
          `${info.snapshotHz} Hz snapshots · ${info.tickRate} Hz ticks`);
        this.startInputTimer();
        // A finished match stopped the pings; a rematch needs them again.
        if (this.pingTimer === null) this.startPingTimer();
      },
      onMatchStats: (match, series) => {
        if (attempt !== this.attemptToken) return;
        const table = (rows: readonly WsStatsRow[]): MatchStats =>
          Object.fromEntries(rows.map(({ playerId, ...stats }) => [playerId, stats]));
        this.matchStatsValue = { match: table(match), series: series === null ? null : table(series) };
        this.emitStatus();
      },
      onEvents: events => {
        if (attempt !== this.attemptToken) return;
        this.eventsDelivered = true;
        this.arrivingEvents.push(...events);
      },
      onSnapshot: snapshot => {
        if (attempt !== this.attemptToken) return;
        this.noteSnapshot(snapshot);
      },
      onError: error => {
        if (attempt !== this.attemptToken) return;
        // A results-phase rematch refusal is an expected, recoverable reply.
        // Preserve the finished match and surface the typed denial to the page;
        // all other errors after a terminal state remain ignored as before.
        if (this.terminal) {
          if (['rematch-disabled', 'roster-incomplete', 'not-in-results'].includes(error.code)) {
            this.rematchRefusedCodeValue = error.code;
            this.setStatus('ended', 'Rematch refused.', `${error.code}: ${error.message}`);
          }
          return;
        }
        const text = `${error.code}: ${error.message}`;
        // Only an input frame is addressed to a tick.
        if (error.targetTick !== undefined) this.diagnostics.refused(error.code);
        if (!this.joined) {
          // The refusal is already the status message; repeating it as the detail showed it twice.
          this.lastDetail = undefined;
          this.fail(`Join denied (${error.code}): ${error.message}`);
          return;
        }
        // A late or early input is a timing race. The diagnostics above count it;
        // it never becomes the status detail, which would stay until the match ends.
        if (error.code === 'late-tick' || error.code === 'future-tick') {
          this.emitStatus();
          return;
        }
        this.lastDetail = text;
        // A match completing under our feet is an expected race, not a reason to tear down a healthy link.
        if (error.code === 'match-complete' || error.code === 'not-started') {
          this.emitStatus();
          return;
        }
        this.setStatus(this.statusValue.state, this.statusValue.message, text);
      },
      onPong: sequence => {
        if (attempt !== this.attemptToken) return;
        this.notePong(sequence);
      },
      onMatchEnd: (tick, result) => {
        if (attempt !== this.attemptToken || this.terminal) return;
        this.matchResultValue = result ?? null;
        this.diagnostics.end('ended', this.clock());
        this.resultIdentityMap = this.identityMap;
        this.rematchRefusedCodeValue = null;
        this.terminal = true;
        this.running = false;
        this.stopTimers();
        this.setStatus('ended', `Match ended at tick ${tick}. Scores are final.`);
      },
      onRunComplete: tick => {
        if (attempt !== this.attemptToken || this.terminal) return;
        this.diagnostics.end('ended', this.clock());
        this.terminal = true;
        this.running = false;
        this.stopTimers();
        this.setStatus('ended', `Server ended its bounded run at tick ${tick}.`);
      },
      onLobbyReturn: () => {
        if (attempt !== this.attemptToken || !this.joined || this.disconnecting) return;
        this.terminal = false;
        this.running = false;
        this.stopInputTimer();
        this.snapshots = [];
        this.clearEvents();
        this.forgetTiming();
        this.snapshotCountValue = 0;
        this.lastSnapshotAt = null;
        this.matchStartedAt = null;
        this.matchResultValue = null;
        this.matchStatsValue = null;
        this.seriesValue = null;
        this.rematchRefusedCodeValue = null;
        this.lastDetail = undefined;
        this.setStatus('joined', 'Back in the room lobby.');
        // A finished match stopped the pings.
        if (this.pingTimer === null) this.startPingTimer();
      },
      onSessionClosed: reason => {
        // A host who leaves from the results screen still ends this session.
        const afterMatch = this.statusValue.state === 'ended' && reason === 'host-lost';
        if (attempt !== this.attemptToken || (this.terminal && !afterMatch)) return;
        this.diagnostics.end('connection-lost', this.clock());
        this.terminal = true;
        this.running = false;
        this.joined = false;
        this.stopTimers();
        this.releaseSession();
        this.setStatus('closed', reason === 'host-lost'
          ? 'Session closed: the host disconnected. Create or join a new room.'
          : 'Session closed: the match is complete.');
      },
      onProtocolError: message => {
        if (attempt !== this.attemptToken || this.terminal) return;
        this.lastDetail = `protocol: ${message}`;
        this.emitStatus();
      },
      onTransportClosed: close => {
        // A finished match keeps its link for a rematch, so losing it counts.
        if (attempt !== this.attemptToken || this.disconnecting ||
            (this.terminal && this.statusValue.state !== 'ended') ||
            this.statusValue.state === 'error' || this.statusValue.state === 'closed') return;
        this.stopTimers();
        this.running = false;
        this.joined = false;
        if (this.statusValue.state === 'connecting' || this.statusValue.state === 'idle') {
          // The server is up and answering; it only refused this join while its
          // queue of paced room-code checks is full. Say so, not "cannot connect".
          if (isJoinBusyClose(close)) {
            // One message only: the close reason says the same thing again.
            this.lastDetail = undefined;
            this.fail('The match server is busy checking room codes after repeated wrong ones. ' +
              'Wait a few seconds and try again.');
            return;
          }
          this.fail(`Could not connect to ${this.urlValue}. Check the URL and that the match ` +
            'server is running.');
          return;
        }
        this.terminal = true;
        this.diagnostics.end('connection-lost', this.clock());
        this.releaseSession();
        this.setStatus('closed', 'Connection closed by the server or the network.');
      },
      onTransportError: message => {
        if (attempt !== this.attemptToken || this.disconnecting || this.terminal) return;
        if (!this.joined) {
          // The failure text already carries the socket's message.
          this.lastDetail = undefined;
          this.fail(`Connection failed for ${this.urlValue}: ${message}. Check the URL and ` +
            'that the match server is running.');
          return;
        }
        this.lastDetail = message;
        this.terminal = true;
        this.running = false;
        this.stopTimers();
        this.diagnostics.end('connection-lost', this.clock());
        this.setStatus('error', `Connection error after joining: ${message}`);
        const session = this.session;
        this.session = null;
        if (session !== null) {
          try {
            session.close(1000, 'client transport error');
          } catch {
            // Already closed.
          }
        }
      },
    };

    const rejoinToken = this.rejoinTokenFor(serverAddressKey(this.urlValue)) ?? this.rejoinToken;
    const open = (): void => {
      try {
        const session = openBrowserSession({
          url: `${this.urlValue}${parsed.pathname === '/' ? '/' : ''}?${EVENTS_QUERY}=1&${STATS_QUERY}=1`,
          roomId: ROOM_ID,
          handlers,
          ...(this.socketFactory === undefined ? {} : { socketFactory: this.socketFactory }),
        });
        this.session = session;
        // The adapter queues this until the WebSocket handshake completes.
        if (requestedPlayerId === undefined) {
          session.client.joinAnySlot(roomCode, options.roomConfig, rejoinToken);
        } else {
          session.client.join([requestedPlayerId], roomCode, options.roomConfig, rejoinToken);
        }
      } catch (error) {
        this.fail(`Could not open the connection: ${error instanceof Error ? error.message : String(error)}`);
      }
    };
    open();
    if (this.terminal) return;

    // One retry, halfway to the same deadline, and only while the handshake is
    // still unanswered: nothing was sent, so no join can happen twice.
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      const stale = this.session;
      if (this.terminal || stale === null || stale.opened()) return;
      stale.abandon();
      this.setStatus('connecting', `No connection to ${this.urlValue} yet; trying once more.`);
      open();
    }, this.connectTimeoutMs / 2);
  }

  /**
   * Last two snapshots, interpolated at `now`; null until the first snapshot.
   * The own fighter is drawn ahead, from the input already sent.
   */
  renderState(now = this.now()): GameState | null {
    const current = this.snapshots[this.snapshots.length - 1];
    if (!current) return null;
    const previous = this.snapshots.length >= 2 ? this.snapshots[this.snapshots.length - 2]! : null;
    const intervalMs = this.matchStartValue === null
      ? undefined
      : 1000 / this.matchStartValue.snapshotHz;
    const drawn = interpolateTimedSnapshots(previous, current, now, intervalMs);
    if (this.prediction === null || !this.running) return drawn;
    return this.prediction.apply(drawn, current.snapshot.state, this.playerIdValue, this.nextTick, now);
  }

  /** A new record per match, from the lobby's enums and numbers only. */
  private startDiagnostics(info: MatchStartInfo): void {
    const lobby = this.lobbyStateValue;
    this.diagnostics.start({
      slot: this.playerIdValue,
      host: lobby.hostPlayerId === this.playerIdValue,
      mode: lobby.mode,
      arena: lobby.arena,
      players: lobby.requiredPlayerIds.length,
      bots: lobby.botPlayerIds.length,
      snapshotHz: info.snapshotHz,
      tickRate: info.tickRate,
      prediction: this.prediction !== null,
      adaptiveLead: this.adaptiveLead,
    }, this.clock());
  }

  private forgetTiming(): void {
    this.serverClock.reset();
    this.prediction?.reset();
  }

  linkInfo(now = this.now()): OnlineLinkInfo {
    // Before the first snapshot, age is measured from match-start so a link
    // that accepts input but never delivers state is visibly stalled.
    const since = this.lastSnapshotAt ?? this.matchStartedAt;
    const age = since === null ? null : Math.max(0, now - since);
    return {
      state: this.statusValue.state,
      message: this.statusValue.message,
      rttMs: this.rttMs,
      snapshotCount: this.snapshotCountValue,
      tick: this.latestTick,
      lastSnapshotAgeMs: age,
      stale: this.running && age !== null && age > ONLINE_STALE_SNAPSHOT_MS,
      ...(this.lastDetail === undefined ? {} : { detail: this.lastDetail }),
    };
  }

  /**
   * Asks the authoritative session for another match with the same roster.
   * The server accepts only in `results` with every player still connected.
   */
  requestRematch(): number {
    if (this.session === null) throw new Error('No open session to rematch');
    // Do not let a prior refusal masquerade as the response to a new request.
    this.lastDetail = undefined;
    this.rematchRefusedCodeValue = null;
    this.setStatus(this.statusValue.state, this.statusValue.message);
    return this.session.client.rematch();
  }

  requestReady(): number {
    if (this.session === null) throw new Error('No open session to ready up');
    return this.session.client.ready();
  }

  requestLobby(): number {
    if (this.session === null) throw new Error('No open session to return to a lobby in');
    this.lastDetail = undefined;
    return this.session.client.returnToLobby();
  }

  requestRoomConfig(config: RoomConfiguration): number {
    if (this.session === null) throw new Error('No open session to change a room in');
    // An earlier refusal must not be read as the answer to this request.
    this.lastDetail = undefined;
    this.emitStatus();
    return this.session.client.configureRoom(config);
  }

  requestBotCount(botCount: number): number {
    if (this.session === null) throw new Error('No open session to change bots in');
    return this.session.client.setBots(botCount);
  }

  requestHostStart(): number {
    if (this.session === null) throw new Error('No open session to start');
    return this.session.client.startMatch();
  }

  /**
   * Closes the socket. Idempotent. By default this first says goodbye, which
   * gives the seat up. With `keepSeat` (a page being reloaded or closed) the
   * server sees a dropped connection and holds a mid-match seat for a rejoin.
   */
  disconnect({ keepSeat = false }: { keepSeat?: boolean } = {}): void {
    const hadSession = this.session !== null;
    this.diagnostics.end('left', this.clock());
    this.disconnecting = true;
    // Supersede every pending handler before closing: a late join result,
    // snapshot or pong from the closing socket must not revive a client the
    // user has explicitly left.
    this.attemptToken += 1;
    this.terminal = true;
    this.stopTimers();
    this.running = false;
    this.joined = false;
    if (this.session !== null) {
      const session = this.session;
      this.session = null;
      try {
        if (!keepSeat && session.client.sessionState === 'joined') session.client.leave();
      } catch {
        // The socket may already be closed.
      }
      try {
        session.close(1000, 'client leave');
      } catch {
        // The socket may already be closed.
      }
    }
    // Leaving also drops the received view: nothing may keep presenting the
    // departed match's mode, timer, scores or RTT as if the link were live.
    this.snapshots = [];
    this.clearEvents();
    this.forgetTiming();
    this.snapshotCountValue = 0;
    this.lastSnapshotAt = null;
    this.rttSamples = [];
    this.pingSends.clear();
    this.matchStartValue = null;
    this.matchStartedAt = null;
    this.matchResultValue = null;
    this.matchStatsValue = null;
    this.seriesValue = null;
    this.identityMap = new Map();
    this.lobbyStateValue = { requiredPlayerIds: [], playerIds: [], readyPlayerIds: [], hostPlayerId: null, mode: 'score-brawl', arena: 'station', durationMinutes: 2, botPlayerIds: [], botDifficulty: 'normal', items: true, hazards: true, seriesLength: 1 };
    this.rematchRefusedCodeValue = null;
    this.nextTick = 0;
    this.roomCodeValue = '';
    if (hadSession && this.statusValue.state !== 'error') {
      this.setStatus('closed', 'Disconnected from the match server.');
    }
  }

  private noteSnapshot(snapshot: StateSnapshot): void {
    if (this.statusValue.state === 'error' || this.statusValue.state === 'closed') return;
    const receivedAt = this.clock();
    this.snapshotCountValue += 1;
    this.lastSnapshotAt = receivedAt;
    const latest = this.snapshots[this.snapshots.length - 1];
    // TCP preserves order, but an out-of-order or duplicate snapshot must not
    // rewind the rendered state.
    if (!latest || snapshot.state.tick > latest.snapshot.state.tick) {
      this.snapshots.push({ snapshot, receivedAt });
      this.serverClock.observe(snapshot.state.tick, receivedAt);
      this.diagnostics.snapshot(snapshot.state.tick, receivedAt);
      if (this.snapshots.length > ONLINE_SNAPSHOT_HISTORY) this.snapshots.shift();
      // Bounded even while nothing reads them, as in a hidden tab.
      const oldest = snapshot.state.tick - ONLINE_EVENT_MAX_AGE_TICKS;
      this.unreadEvents = [...this.unreadEvents, ...this.arrivingEvents].filter(event => event.tick >= oldest);
      this.arrivingEvents = [];
    }
    if (this.joined && !this.running && !this.terminal) {
      this.running = true;
      this.setStatus('running', `Receiving snapshots at tick ${snapshot.state.tick}.`);
    }
    if (this.running) this.pumpInput();
  }

  private notePong(sequence: number): void {
    const ping = this.pingSends.get(sequence);
    if (ping === undefined) return;
    // Frames sent before this ping have arrived, so they leave the window.
    this.inputsAnswered = Math.max(this.inputsAnswered, ping.inputsBefore);
    // The link keeps order, so an answer also settles every earlier ping.
    for (const earlier of this.pingSends.keys()) {
      if (earlier <= sequence) this.pingSends.delete(earlier);
    }
    // A delayed pong still measures this link honestly; keep a bounded window.
    this.rttSamples.push(Math.max(0, this.clock() - ping.sentAt));
    this.diagnostics.rtt(this.rttSamples[this.rttSamples.length - 1]!, this.clock());
    if (this.rttSamples.length > 16) this.rttSamples.shift();
  }

  private startInputTimer(): void {
    this.stopInputTimer();
    this.pumpInput();
    this.inputTimer = setInterval(() => this.pumpInput(), 1000 / TICK_RATE);
  }

  private startPingTimer(): void {
    this.stopPingTimer();
    this.pingTimer = setInterval(() => {
      if (this.session === null || this.terminal) return;
      // A stall must not pile up pings either.
      if (this.pingSends.size >= ONLINE_MAX_UNANSWERED_PINGS) return;
      try {
        const sequence = this.session.client.ping();
        this.pingSends.set(sequence, { sentAt: this.clock(), inputsBefore: this.inputsSent });
      } catch {
        // A closed transport is reported by its own handler.
      }
    }, this.pingIntervalMs);
  }

  /**
   * Submits the next authoritative ticks, timed to reach the server inside its
   * bounded look-ahead window: from the ticks of the snapshots and the round
   * trip, or a few ticks past the latest snapshot without adaptive lead.
   *
   * A stall must not turn into a flood that the server disconnects for. Queued
   * snapshots arrive all at once, so sending is budgeted by the local clock at
   * one frame per tick. If only the outgoing direction stalls, frames would
   * pile up on the way, so only a limited window may be sent beyond what an
   * answered ping has confirmed. Answers keep coming on a slow link, which
   * tells latency apart from a stall.
   */
  private pumpInput(): void {
    if (!this.running || this.terminal || !this.joined || this.session === null) return;
    const client = this.session.client;
    const now = this.clock();
    this.inputBudget = Math.min(
      ONLINE_INPUT_BURST,
      this.inputBudget + (Math.max(0, now - this.inputBudgetAt) * TICK_RATE) / 1000,
    );
    this.inputBudgetAt = now;
    const serverTick = client.serverTick;
    let earliest = serverTick + 1;
    let lead = serverTick + ONLINE_INPUT_LEAD_TICKS;
    const estimate = this.adaptiveLead && this.rttSamples.length > 0 ? this.serverClock.tickAt(now) : null;
    if (estimate !== null) {
      // The tick the server will be at when a frame sent now gets there.
      const arrival = Math.floor(estimate + this.serverClock.ticksIn(baseRtt(this.rttSamples)));
      earliest = Math.max(earliest, Math.min(arrival, serverTick + MAX_AHEAD_TICKS - MAX_INPUT_LEAD));
      lead = Math.max(earliest, arrival + leadMarginTicks(this.rttSamples));
    }
    // If a stall put the local schedule behind the authoritative tick, do not
    // flood the server with already-consumed ticks. The next input can only
    // affect ticks that have not been consumed yet.
    if (this.snapshots.length > 0 && this.nextTick < earliest) {
      // Not before the first snapshot of a match or a rejoin, which is behind by design.
      if (this.timedSend) this.diagnostics.skipped(earliest - this.nextTick);
      this.nextTick = earliest;
    }
    // Timed frames stop at the lead, so the client cannot creep ahead of the
    // window; without timing one frame per pump goes out up to the fixed cap.
    const target = estimate === null
      ? Math.min(Math.max(this.nextTick, lead), serverTick + MAX_INPUT_LEAD)
      : Math.min(lead, serverTick + MAX_AHEAD_TICKS);
    while (this.nextTick <= target && this.inputBudget >= 1 &&
        this.inputsSent - this.inputsAnswered < ONLINE_INPUT_WINDOW) {
      this.inputBudget -= 1;
      let input: PlayerInput;
      try {
        input = this.inputReader?.() ?? neutralInput(this.playerIdValue);
      } catch {
        input = neutralInput(this.playerIdValue);
      }
      try {
        client.submitInput(this.nextTick, [{ ...input, playerId: this.playerIdValue }]);
        this.prediction?.record(this.nextTick, { ...input, playerId: this.playerIdValue }, now);
        this.diagnostics.inputSent(this.nextTick - serverTick, now);
        if (this.snapshots.length > 0) this.timedSend = true;
        this.nextTick += 1;
        this.inputsSent += 1;
      } catch (error) {
        this.lastDetail = `input: ${error instanceof Error ? error.message : String(error)}`;
        this.emitStatus();
        return;
      }
    }
  }

  private reset(): void {
    this.stopTimers();
    this.session = null;
    this.snapshots = [];
    this.clearEvents();
    this.forgetTiming();
    this.snapshotCountValue = 0;
    this.lastSnapshotAt = null;
    this.rttSamples = [];
    this.pingSends.clear();
    this.lastDetail = undefined;
    this.matchStartValue = null;
    this.matchStartedAt = null;
    this.matchResultValue = null;
    this.matchStatsValue = null;
    this.seriesValue = null;
    this.rematchRefusedCodeValue = null;
    this.eventsDelivered = false;
    this.nextTick = 0;
    this.inputBudget = ONLINE_INPUT_BURST;
    this.inputBudgetAt = 0;
    this.inputsSent = 0;
    this.inputsAnswered = 0;
    this.joined = false;
    this.running = false;
    this.terminal = false;
    this.disconnecting = false;
    this.roomCodeValue = '';
    this.seriesValue = null;
    this.identityMap = new Map();
    this.lobbyStateValue = { requiredPlayerIds: [], playerIds: [], readyPlayerIds: [], hostPlayerId: null, mode: 'score-brawl', arena: 'station', durationMinutes: 2, botPlayerIds: [], botDifficulty: 'normal', items: true, hazards: true, seriesLength: 1 };
  }

  /** Drops a finished socket so this page can connect again without a reload. */
  private releaseSession(): void {
    const session = this.session;
    this.session = null;
    try {
      session?.close(1000, 'session closed');
    } catch {
      // Already closed.
    }
  }

  private fail(message: string): void {
    if (this.terminal && this.statusValue.state === 'error') return;
    this.terminal = true;
    this.running = false;
    this.joined = false;
    this.stopTimers();
    this.setStatus('error', message);
    const session = this.session;
    this.session = null;
    if (session !== null) {
      try {
        session.close(1000, 'client error');
      } catch {
        // Already closed.
      }
    }
  }

  private setStatus(
    state: OnlineConnectionState,
    message: string,
    detail?: string,
  ): void {
    if (detail !== undefined) this.lastDetail = detail;
    const next: OnlineStatus = {
      state,
      message,
      ...(this.lastDetail === undefined ? {} : { detail: this.lastDetail }),
    };
    if (next.state === this.statusValue.state && next.message === this.statusValue.message &&
        next.detail === this.statusValue.detail) return;
    this.statusValue = next;
    this.onStatus(next);
  }

  /** Re-emits the same state with the current detail so the UI updates. */
  private emitStatus(): void {
    this.statusValue = {
      state: this.statusValue.state,
      message: this.statusValue.message,
      ...(this.lastDetail === undefined ? {} : { detail: this.lastDetail }),
    };
    this.onStatus(this.statusValue);
  }

  private stopInputTimer(): void {
    if (this.inputTimer !== null) clearInterval(this.inputTimer);
    this.inputTimer = null;
  }

  private stopPingTimer(): void {
    if (this.pingTimer !== null) clearInterval(this.pingTimer);
    this.pingTimer = null;
  }

  private clearConnectTimer(): void {
    if (this.connectTimer !== null) clearTimeout(this.connectTimer);
    this.connectTimer = null;
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  private stopTimers(): void {
    this.stopInputTimer();
    this.stopPingTimer();
    this.clearConnectTimer();
  }
}
