/**
 * Bounded smoke run against one authoritative WebSocket match server.
 *
 * This is a client only, plus an in-process self-test server. It starts nothing
 * on another machine, runs no remote command and opens no tunnel. The socket,
 * input, timing and cleanup work is the existing headless bot client; this
 * module adds the loopback-only target rule and an auditable manifest.
 *
 * The target is a loopback address (a server on this machine, or the local end
 * of an SSH tunnel the operator opened) or, only with the `tailnet` route, an
 * IPv4 address in 100.64.0.0/10. The tool cannot verify what is behind either,
 * so the route is recorded as the operator's declaration.
 *
 * Importing this module has no side effects; `cli.ts` is the entry point.
 * See `docs/REMOTE_WS_SMOKE.md`.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { isRoomCode, normalizeRoomCode } from '../../src/game/session/sessionEnvelope';
import { generateRoomCode, startMatchServer } from '../../server/ws/matchServer';
import { BotClientError, runBotClient, type BotClientResult, type BotFailureReason } from '../bot/botClient';
import { WS_BENCHMARK_ROSTER } from '../ws/benchmarkSetup';
import { readWorkingTree } from '../local/provenance';

export const SMOKE_SCHEMA_VERSION = 1 as const;
export const SMOKE_KIND = 'remote-ws-smoke' as const;
export const SMOKE_AREA = 'ws-authority-smoke' as const;
export const NOT_MEASURED = 'NOT_MEASURED' as const;
export const NOT_SUPPLIED = 'NOT_SUPPLIED' as const;

/** What a passing run still says nothing about. Literal, so it cannot be dropped. */
export const SMOKE_NOT_COVERED = [
  'browser rendering and input-to-photon latency',
  'TLS, authentication and public exposure',
  'server load, capacity and resource use',
  'several machines or several human players',
  'WebRTC',
] as const;

export const SMOKE_ROUTES = ['in-process-self-test', 'loopback-direct', 'ssh-tunnel', 'tailnet'] as const;
export type SmokeRoute = (typeof SMOKE_ROUTES)[number];

export const SMOKE_CLAIMS: Record<SmokeRoute, string> = {
  'in-process-self-test': 'Server and client shared one process over loopback. Not network evidence.',
  'loopback-direct': 'Operator declared a server on the same machine. Not network evidence.',
  'ssh-tunnel':
    'Operator declared an SSH tunnel, which this tool cannot verify. Figures include the tunnel and ' +
    'describe one bounded run only; they are not a performance, capacity or link-quality result.',
  tailnet:
    'Operator declared a server reached over a Tailscale tailnet; this tool checks only the address range, ' +
    'not the path (direct or relayed). Figures describe one bounded run only; they are not a performance, ' +
    'capacity or link-quality result.',
};

export const SMOKE_LOOPBACK_HOSTS = ['127.0.0.1', '::1'] as const;
/** True for a plain dotted IPv4 address in 100.64.0.0/10, the range Tailscale assigns from. */
export function isTailnetAddress(host: string): boolean {
  const parts = host.split('.');
  if (parts.length !== 4 || !parts.every(part => /^(0|[1-9]\d{0,2})$/.test(part) && Number(part) <= 255)) return false;
  return parts[0] === '100' && Number(parts[1]) >= 64 && Number(parts[1]) <= 127;
}

export const DEFAULT_SMOKE_HOST = '127.0.0.1';
export const DEFAULT_SMOKE_PORT = 8787;
export const DEFAULT_SMOKE_PLAYERS: readonly string[] = ['P1', 'P2'];
export const MIN_SMOKE_TICKS = 60;
export const DEFAULT_SMOKE_TICKS = 600;
export const MAX_SMOKE_TICKS = 1800;
export const MIN_SMOKE_TIMEOUT_MS = 1000;
export const MAX_SMOKE_TIMEOUT_MS = 90_000;
export const ROOM_CODE_ENV = 'TF_SMOKE_ROOM_CODE';
const PING_INTERVAL_MS = 200;

const FAILURE_REASONS = [
  'invalid-options', 'connect-failed', 'join-denied', 'grant-mismatch', 'unexpected-match-config',
  'timeout', 'transport-closed', 'transport-error', 'protocol-error', 'server-denial', 'session-closed',
  'check-failed', 'unexpected',
] as const satisfies readonly (BotFailureReason | 'check-failed' | 'unexpected')[];
export type SmokeFailureReason = (typeof FAILURE_REASONS)[number];

const CHECK_NAMES = [
  'reachedTickBound', 'rttSampled', 'snapshotsSampled', 'noDisconnect', 'someInputNotDenied',
] as const;
export type SmokeChecks = Record<(typeof CHECK_NAMES)[number], boolean>;

export type SmokeDistribution = {
  readonly status: 'MEASURED';
  readonly unit: 'milliseconds';
  readonly sampleCount: number;
  readonly min: number;
  readonly p50: number;
  readonly p95: number;
  readonly max: number;
};

export type SmokeInputs = {
  readonly status: 'MEASURED';
  readonly submitted: number;
  readonly denied: number;
  readonly lateTicks: number;
};

export type SmokeManifest = {
  readonly schemaVersion: typeof SMOKE_SCHEMA_VERSION;
  readonly kind: typeof SMOKE_KIND;
  readonly runId: string;
  readonly recordedAt: string;
  readonly area: typeof SMOKE_AREA;
  readonly notCovered: readonly string[];
  readonly network: {
    readonly route: SmokeRoute;
    readonly routeSource: 'self-test' | 'operator-declared';
    readonly routeVerified: boolean;
    readonly clientTarget: 'loopback' | 'tailnet';
    readonly claim: string;
  };
  readonly roles: {
    readonly client: { readonly role: 'smoke-client'; readonly playerIds: readonly string[] };
    readonly authority: { readonly role: 'match-server'; readonly process: 'same-as-client' | 'external' };
  };
  readonly commits: {
    readonly client: string;
    readonly clientWorkingTreeDirty: boolean | typeof NOT_MEASURED;
    readonly server: string;
    readonly serverSource: 'same-checkout' | 'operator-declared' | 'not-supplied';
  };
  readonly environment: { readonly nodeVersion: string; readonly platform: string; readonly architecture: string };
  readonly limits: { readonly plannedTicks: number; readonly timeoutMs: number };
  readonly result: {
    readonly status: 'passed' | 'failed';
    readonly failureReason: SmokeFailureReason | null;
    readonly achievedTicks: number | typeof NOT_MEASURED;
  };
  readonly checks: SmokeChecks | typeof NOT_MEASURED;
  readonly metrics: {
    readonly rttMs: SmokeDistribution | typeof NOT_MEASURED;
    readonly snapshotInterArrivalMs: SmokeDistribution | typeof NOT_MEASURED;
    readonly inputs: SmokeInputs | typeof NOT_MEASURED;
  };
};

export type SmokeOptions = {
  readonly route: SmokeRoute;
  readonly host?: string;
  readonly port: number;
  readonly playerIds?: readonly string[];
  readonly ticks?: number;
  readonly timeoutMs?: number;
  readonly roomCode?: string;
  /** Operator-declared commit of an external server; the protocol does not report one. */
  readonly serverCommit?: string;
};

export type SmokeDeps = {
  readonly runClient?: typeof runBotClient;
  readonly clientCommit?: { readonly sha: string; readonly dirty: boolean | typeof NOT_MEASURED };
};

const COMMIT = /^[0-9a-f]{40}$/;
const RUN_ID = /^smoke-[A-Za-z0-9-]{1,80}$/;

export function defaultSmokeTimeoutMs(ticks: number): number {
  return Math.min(MAX_SMOKE_TIMEOUT_MS, Math.ceil(ticks / 60) * 1000 + 20_000);
}

function integerIn(value: number, minimum: number, maximum: number, label: string): number {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new Error(`${label} must be an integer ${minimum}..${maximum}`);
  }
  return value;
}

function isRoster(playerIds: unknown): playerIds is readonly string[] {
  return Array.isArray(playerIds) && playerIds.length >= 1 && playerIds.length <= WS_BENCHMARK_ROSTER.length &&
    new Set(playerIds).size === playerIds.length &&
    playerIds.every(id => typeof id === 'string' && WS_BENCHMARK_ROSTER.includes(id));
}

function clientCommit(): NonNullable<SmokeDeps['clientCommit']> {
  try {
    const tree = readWorkingTree();
    return { sha: tree.gitCommitSha, dirty: tree.workingTreeDirty };
  } catch {
    return { sha: NOT_MEASURED, dirty: NOT_MEASURED };
  }
}

function distribution(value: BotClientResult['manifest']['metrics']['rtt']): SmokeDistribution | typeof NOT_MEASURED {
  if (value.status !== 'MEASURED') return NOT_MEASURED;
  const { status, unit, sampleCount, min, p50, p95, max } = value;
  return { status, unit, sampleCount, min, p50, p95, max };
}

/**
 * Runs one smoke and always returns a validated manifest for a run that was
 * attempted; only unusable options throw. Error text from the socket or server
 * is never copied anywhere: a failure is recorded as its reason code.
 */
export async function runSmoke(options: SmokeOptions, deps: SmokeDeps = {}): Promise<SmokeManifest> {
  const { route } = options;
  if (!SMOKE_ROUTES.includes(route)) throw new Error(`Route must be one of ${SMOKE_ROUTES.join(', ')}`);
  const host = options.host ?? DEFAULT_SMOKE_HOST;
  if (route === 'tailnet') {
    if (!isTailnetAddress(host)) throw new Error('The tailnet route needs --host with an address in 100.64.0.0/10');
  } else if (!(SMOKE_LOOPBACK_HOSTS as readonly string[]).includes(host)) {
    throw new Error(`Host must be a loopback address (${SMOKE_LOOPBACK_HOSTS.join(' or ')}); use an SSH tunnel`);
  }
  const port = integerIn(options.port, 1, 65535, 'Port');
  const playerIds = [...(options.playerIds ?? DEFAULT_SMOKE_PLAYERS)];
  if (!isRoster(playerIds)) throw new Error(`Players must be unique slots from ${WS_BENCHMARK_ROSTER.join(', ')}`);
  const ticks = integerIn(options.ticks ?? DEFAULT_SMOKE_TICKS, MIN_SMOKE_TICKS, MAX_SMOKE_TICKS, 'Ticks');
  const timeoutMs = integerIn(
    options.timeoutMs ?? defaultSmokeTimeoutMs(ticks), MIN_SMOKE_TIMEOUT_MS, MAX_SMOKE_TIMEOUT_MS, 'Timeout');
  const roomCode = options.roomCode === undefined ? undefined : normalizeRoomCode(options.roomCode);
  // The rejected value is deliberately not echoed.
  if (roomCode !== undefined && !isRoomCode(roomCode)) throw new Error('Invalid room code');
  if (options.serverCommit !== undefined && !COMMIT.test(options.serverCommit)) {
    throw new Error('Server commit must be a full 40-character lowercase SHA');
  }

  const selfTest = route === 'in-process-self-test';
  const commit = deps.clientCommit ?? clientCommit();
  const recordedAt = new Date().toISOString();
  const runId = `smoke-${recordedAt.replace(/[-:.]/g, '')}-${randomBytes(3).toString('hex')}`;

  let checks: SmokeManifest['checks'] = NOT_MEASURED;
  let metrics: SmokeManifest['metrics'] = {
    rttMs: NOT_MEASURED, snapshotInterArrivalMs: NOT_MEASURED, inputs: NOT_MEASURED,
  };
  let achievedTicks: SmokeManifest['result']['achievedTicks'] = NOT_MEASURED;
  let failureReason: SmokeFailureReason | null = null;

  try {
    const { manifest } = await (deps.runClient ?? runBotClient)({
      url: `ws://${host.includes(':') ? `[${host}]` : host}:${port}`,
      playerIds,
      ...(roomCode === undefined ? {} : { roomCode }),
      pattern: 'fixture',
      ticks,
      timeoutMs,
      pingIntervalMs: PING_INTERVAL_MS,
      gitCommitSha: commit.sha,
      runId,
    });
    achievedTicks = manifest.result.finalTick;
    const { rtt, snapshotInterArrival, inputs, disconnects } = manifest.metrics;
    metrics = {
      rttMs: distribution(rtt),
      snapshotInterArrivalMs: distribution(snapshotInterArrival),
      inputs: { status: 'MEASURED', submitted: inputs.submitted, denied: inputs.denied, lateTicks: inputs.lateTicks },
    };
    checks = {
      reachedTickBound: achievedTicks >= ticks,
      rttSampled: metrics.rttMs !== NOT_MEASURED,
      snapshotsSampled: metrics.snapshotInterArrivalMs !== NOT_MEASURED,
      noDisconnect: disconnects.observed === 0 && disconnects.transportErrors === 0,
      someInputNotDenied: inputs.accepted > 0,
    };
    if (!Object.values(checks).every(Boolean)) failureReason = 'check-failed';
  } catch (error) {
    failureReason = error instanceof BotClientError ? error.reason : 'unexpected';
  }

  const serverCommit = selfTest ? commit.sha : options.serverCommit;
  const manifest: SmokeManifest = {
    schemaVersion: SMOKE_SCHEMA_VERSION,
    kind: SMOKE_KIND,
    runId,
    recordedAt,
    area: SMOKE_AREA,
    notCovered: [...SMOKE_NOT_COVERED],
    network: {
      route,
      routeSource: selfTest ? 'self-test' : 'operator-declared',
      routeVerified: selfTest,
      clientTarget: route === 'tailnet' ? 'tailnet' : 'loopback',
      claim: SMOKE_CLAIMS[route],
    },
    roles: {
      client: { role: 'smoke-client', playerIds },
      authority: { role: 'match-server', process: selfTest ? 'same-as-client' : 'external' },
    },
    commits: {
      client: commit.sha,
      clientWorkingTreeDirty: commit.dirty,
      server: serverCommit ?? NOT_SUPPLIED,
      serverSource: selfTest ? 'same-checkout' : serverCommit === undefined ? 'not-supplied' : 'operator-declared',
    },
    environment: { nodeVersion: process.version, platform: process.platform, architecture: process.arch },
    limits: { plannedTicks: ticks, timeoutMs },
    result: { status: failureReason === null ? 'passed' : 'failed', failureReason, achievedTicks },
    checks,
    metrics,
  };
  validateSmokeManifest(manifest);
  return manifest;
}

/** Starts a throwaway server on an ephemeral loopback port and smokes it. */
export async function runSelfTest(
  options: Pick<SmokeOptions, 'playerIds' | 'ticks' | 'timeoutMs'> = {},
  deps: SmokeDeps = {},
): Promise<SmokeManifest> {
  const playerIds = [...(options.playerIds ?? DEFAULT_SMOKE_PLAYERS)];
  const roomCode = generateRoomCode();
  const server = await startMatchServer({ host: DEFAULT_SMOKE_HOST, port: 0, playerIds, roomCode });
  try {
    return await runSmoke(
      { ...options, route: 'in-process-self-test', port: server.port, playerIds, roomCode }, deps);
  } finally {
    await server.close();
  }
}

type Json = Record<string, unknown>;

/** A plain object with exactly these keys, so no extra field can carry data out. */
function shape(value: unknown, keys: readonly string[]): value is Json {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function validDistribution(value: unknown): boolean {
  if (value === NOT_MEASURED) return true;
  if (!shape(value, ['status', 'unit', 'sampleCount', 'min', 'p50', 'p95', 'max'])) return false;
  const ordered = [value.min, value.p50, value.p95, value.max];
  return value.status === 'MEASURED' && value.unit === 'milliseconds' &&
    count(value.sampleCount) && value.sampleCount > 0 &&
    ordered.every((entry, index) => typeof entry === 'number' && Number.isFinite(entry) && entry >= 0 &&
      (index === 0 || entry >= (ordered[index - 1] as number)));
}

function validInputs(value: unknown): boolean {
  if (value === NOT_MEASURED) return true;
  return shape(value, ['status', 'submitted', 'denied', 'lateTicks']) && value.status === 'MEASURED' &&
    count(value.submitted) && count(value.denied) && count(value.lateTicks) &&
    value.denied <= value.submitted && value.lateTicks <= value.denied;
}

export function validateSmokeManifest(value: unknown): asserts value is SmokeManifest {
  const fail = (field: string): never => {
    throw new Error(`Invalid smoke manifest: ${field}`);
  };
  if (!shape(value, ['schemaVersion', 'kind', 'runId', 'recordedAt', 'area', 'notCovered', 'network', 'roles',
    'commits', 'environment', 'limits', 'result', 'checks', 'metrics'])) fail('top level');
  const root = value as Json;
  if (root.schemaVersion !== SMOKE_SCHEMA_VERSION || root.kind !== SMOKE_KIND) fail('schema');
  if (typeof root.runId !== 'string' || !RUN_ID.test(root.runId)) fail('runId');
  if (typeof root.recordedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(root.recordedAt)) {
    fail('recordedAt');
  }
  if (root.area !== SMOKE_AREA) fail('area');
  if (JSON.stringify(root.notCovered) !== JSON.stringify(SMOKE_NOT_COVERED)) fail('notCovered');

  const network = root.network as Json;
  if (!shape(network, ['route', 'routeSource', 'routeVerified', 'clientTarget', 'claim'])) fail('network');
  const route = network.route as SmokeRoute;
  if (!SMOKE_ROUTES.includes(route)) fail('network.route');
  const selfTest = route === 'in-process-self-test';
  if (network.routeSource !== (selfTest ? 'self-test' : 'operator-declared') ||
      network.routeVerified !== selfTest || network.clientTarget !== (route === 'tailnet' ? 'tailnet' : 'loopback') ||
      network.claim !== SMOKE_CLAIMS[route]) fail('network');

  const roles = root.roles as Json;
  if (!shape(roles, ['client', 'authority']) ||
      !shape(roles.client, ['role', 'playerIds']) || roles.client.role !== 'smoke-client' ||
      !isRoster(roles.client.playerIds) ||
      !shape(roles.authority, ['role', 'process']) || roles.authority.role !== 'match-server' ||
      roles.authority.process !== (selfTest ? 'same-as-client' : 'external')) fail('roles');

  const commits = root.commits as Json;
  const sha = (entry: unknown, missing: string): boolean =>
    entry === missing || (typeof entry === 'string' && COMMIT.test(entry));
  if (!shape(commits, ['client', 'clientWorkingTreeDirty', 'server', 'serverSource']) ||
      !sha(commits.client, NOT_MEASURED) ||
      !(typeof commits.clientWorkingTreeDirty === 'boolean' || commits.clientWorkingTreeDirty === NOT_MEASURED)) {
    fail('commits');
  }
  if (selfTest) {
    if (commits.serverSource !== 'same-checkout' || commits.server !== commits.client) fail('commits.server');
  } else if (commits.serverSource === 'not-supplied') {
    if (commits.server !== NOT_SUPPLIED) fail('commits.server');
  } else if (commits.serverSource !== 'operator-declared' ||
      typeof commits.server !== 'string' || !COMMIT.test(commits.server)) {
    fail('commits.server');
  }

  const environment = root.environment as Json;
  if (!shape(environment, ['nodeVersion', 'platform', 'architecture']) ||
      !Object.values(environment).every(entry => typeof entry === 'string' && /^[A-Za-z0-9._+-]{1,40}$/.test(entry))) {
    fail('environment');
  }
  const limits = root.limits as Json;
  if (!shape(limits, ['plannedTicks', 'timeoutMs']) || !count(limits.plannedTicks) ||
      limits.plannedTicks < MIN_SMOKE_TICKS || limits.plannedTicks > MAX_SMOKE_TICKS ||
      !count(limits.timeoutMs) || limits.timeoutMs < MIN_SMOKE_TIMEOUT_MS ||
      limits.timeoutMs > MAX_SMOKE_TIMEOUT_MS) fail('limits');

  const metrics = root.metrics as Json;
  if (!shape(metrics, ['rttMs', 'snapshotInterArrivalMs', 'inputs']) || !validDistribution(metrics.rttMs) ||
      !validDistribution(metrics.snapshotInterArrivalMs) || !validInputs(metrics.inputs)) fail('metrics');
  const checks = root.checks as Json | typeof NOT_MEASURED;
  if (checks !== NOT_MEASURED &&
      (!shape(checks, CHECK_NAMES) || !Object.values(checks).every(entry => typeof entry === 'boolean'))) {
    fail('checks');
  }

  const result = root.result as Json;
  if (!shape(result, ['status', 'failureReason', 'achievedTicks']) ||
      !(result.achievedTicks === NOT_MEASURED || count(result.achievedTicks))) fail('result');
  const allChecks = checks !== NOT_MEASURED && Object.values(checks).every(Boolean);
  if (result.status === 'passed') {
    // A pass needs measured evidence behind every check.
    if (result.failureReason !== null || !allChecks || metrics.rttMs === NOT_MEASURED ||
        metrics.snapshotInterArrivalMs === NOT_MEASURED || metrics.inputs === NOT_MEASURED ||
        !count(result.achievedTicks) || result.achievedTicks < (limits.plannedTicks as number)) fail('result.passed');
  } else if (result.status !== 'failed' || !FAILURE_REASONS.includes(result.failureReason as SmokeFailureReason) ||
      (result.failureReason === 'check-failed' ? checks === NOT_MEASURED || allChecks : checks !== NOT_MEASURED)) {
    fail('result.failed');
  }
}

/** Never overwrites: an earlier run's evidence stays as it was. */
export function writeSmokeManifest(path: string, manifest: SmokeManifest): string {
  validateSmokeManifest(manifest);
  const resolved = resolve(process.cwd(), path);
  mkdirSync(dirname(resolved), { recursive: true });
  writeFileSync(resolved, `${JSON.stringify(manifest, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
  return resolved;
}

export type SmokeCliOptions = {
  readonly help: boolean;
  readonly selfTest: boolean;
  readonly route?: Exclude<SmokeRoute, 'in-process-self-test'>;
  readonly host?: string;
  readonly port?: number;
  readonly playerIds?: readonly string[];
  readonly ticks?: number;
  readonly timeoutMs?: number;
  readonly serverCommit?: string;
  readonly outPath?: string;
};

export function parseSmokeArgs(argv: readonly string[]): SmokeCliOptions {
  const options: { -readonly [K in keyof SmokeCliOptions]: SmokeCliOptions[K] } = { help: false, selfTest: false };
  const number = (raw: string, label: string): number => {
    if (!/^\d{1,6}$/.test(raw)) throw new Error(`Invalid ${label}`);
    return Number(raw);
  };
  for (const arg of argv) {
    if (arg === '--help' || arg === '-h') { options.help = true; continue; }
    if (arg === '--self-test') { options.selfTest = true; continue; }
    const match = /^--([a-z-]+)=(.+)$/.exec(arg);
    // Arguments are never echoed: a mistyped one could hold the room code or an address.
    if (!match) throw new Error('Arguments must be --name=value (see --help)');
    const [, name, value] = match as unknown as [string, string, string];
    switch (name) {
      case 'route':
        if (value !== 'loopback-direct' && value !== 'ssh-tunnel' && value !== 'tailnet') {
          throw new Error('--route must be loopback-direct, ssh-tunnel or tailnet');
        }
        options.route = value;
        break;
      case 'host': options.host = value; break;
      case 'port': options.port = number(value, 'port'); break;
      case 'players': options.playerIds = value.split(','); break;
      case 'ticks': options.ticks = number(value, 'tick count'); break;
      case 'timeout-ms': options.timeoutMs = number(value, 'timeout'); break;
      case 'server-commit': options.serverCommit = value; break;
      case 'out': options.outPath = value; break;
      default: throw new Error('Unknown option (see --help)');
    }
  }
  if (options.help) return options;
  if (options.selfTest) {
    if (options.route !== undefined || options.host !== undefined || options.port !== undefined ||
        options.serverCommit !== undefined) {
      throw new Error('--self-test starts its own server; remove --route, --host, --port and --server-commit');
    }
  } else if (options.route === undefined) {
    throw new Error('--route=loopback-direct|ssh-tunnel|tailnet is required (or use --self-test)');
  }
  return options;
}

export function smokeUsage(): string {
  return [
    'Usage: npx vite-node benchmarks/remote/cli.ts --self-test',
    '       npx vite-node benchmarks/remote/cli.ts --route=ssh-tunnel|loopback-direct|tailnet [options]',
    '',
    `  --host=127.0.0.1|::1  Loopback only (default ${DEFAULT_SMOKE_HOST})`,
    '                        With --route=tailnet: required, an IPv4 address in 100.64.0.0/10',
    `  --port=<n>            Local server or tunnel port (default ${DEFAULT_SMOKE_PORT})`,
    `  --players=P1,P2       Slots to claim; must fill the server roster (default ${DEFAULT_SMOKE_PLAYERS.join(',')})`,
    `  --ticks=<n>           ${MIN_SMOKE_TICKS}..${MAX_SMOKE_TICKS} (default ${DEFAULT_SMOKE_TICKS}, 60 per second)`,
    `  --timeout-ms=<ms>     ${MIN_SMOKE_TIMEOUT_MS}..${MAX_SMOKE_TIMEOUT_MS}`,
    '  --server-commit=<sha> Commit the external server was started from (your declaration)',
    '  --out=<path>          Manifest path (default benchmarks/out/<runId>.json); never overwritten',
    '',
    `The room code is read from the ${ROOM_CODE_ENV} environment variable, not from an argument.`,
    'Exit codes: 0 passed, 1 failed, 2 invalid arguments.',
  ].join('\n');
}

export type SmokeCliIo = { readonly stdout: (line: string) => void; readonly stderr: (line: string) => void };

export async function runSmokeCli(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
  io: SmokeCliIo,
): Promise<number> {
  let manifest: SmokeManifest;
  let outPath: string | undefined;
  try {
    const options = parseSmokeArgs(argv);
    if (options.help) {
      io.stdout(smokeUsage());
      return 0;
    }
    outPath = options.outPath;
    // Checked first: `serve:match` holds one room per process, so do not spend it on an unwritable run.
    if (outPath !== undefined && existsSync(resolve(process.cwd(), outPath))) {
      throw new Error('--out already exists');
    }
    const shared = { playerIds: options.playerIds, ticks: options.ticks, timeoutMs: options.timeoutMs };
    manifest = options.selfTest
      ? await runSelfTest(shared)
      : await runSmoke({
          ...shared,
          route: options.route as SmokeRoute,
          host: options.host,
          port: options.port ?? DEFAULT_SMOKE_PORT,
          serverCommit: options.serverCommit,
          roomCode: env[ROOM_CODE_ENV] || undefined,
        });
  } catch (error) {
    io.stderr(`remote-ws-smoke: ${error instanceof Error ? error.message : 'invalid arguments'}`);
    return 2;
  }
  const text = JSON.stringify(manifest, null, 2);
  try {
    writeSmokeManifest(outPath ?? `benchmarks/out/${manifest.runId}.json`, manifest);
  } catch {
    // The run already happened: print its manifest so the evidence is not lost, and fail.
    io.stderr('remote-ws-smoke: could not write the manifest; printing it instead');
    io.stdout(text);
    return 1;
  }
  io.stdout(text);
  return manifest.result.status === 'passed' ? 0 : 1;
}
