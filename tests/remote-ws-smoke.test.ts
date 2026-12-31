import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo, type Socket } from 'node:net';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { startMatchServer, type MatchServerHandle } from '../server/ws/matchServer';
import { BotClientError, type BotClientResult, type runBotClient } from '../benchmarks/bot/botClient';
import {
  NOT_MEASURED,
  ROOM_CODE_ENV,
  parseSmokeArgs,
  runSelfTest,
  runSmoke,
  runSmokeCli,
  validateSmokeManifest,
  writeSmokeManifest,
  type SmokeManifest,
} from '../benchmarks/remote/wsSmoke';

const ROOM = 'QZXWV7';
const SHA = 'a'.repeat(40);
const commit = { sha: SHA, dirty: false } as const;

const servers: MatchServerHandle[] = [];
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) await server.close();
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

async function matchServer(players = ['P1', 'P2']): Promise<MatchServerHandle> {
  const server = await startMatchServer({ host: '127.0.0.1', port: 0, playerIds: players, roomCode: ROOM });
  servers.push(server);
  return server;
}

function tempDir(): string {
  const directory = mkdtempSync(join(tmpdir(), 'tf-smoke-'));
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

async function waitFor(label: string, check: () => boolean, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}`);
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

/**
 * A raw loopback peer that completes the WebSocket handshake and then stays
 * silent: no frame and no close frame ever comes back. `ended` counts the
 * sockets the client has closed, as seen from this side.
 */
async function silentUpgradePeer(): Promise<{ port: number; ended: () => number }> {
  const sockets: Socket[] = [];
  let ended = 0;
  const peer = createServer(socket => {
    sockets.push(socket);
    socket.on('error', () => undefined);
    socket.on('close', () => { ended += 1; });
    let head = '';
    let upgraded = false;
    socket.on('data', (chunk: Buffer) => {
      if (upgraded) return; // read and discard: the peer never answers
      head += chunk.toString('latin1');
      if (!head.includes('\r\n\r\n')) return;
      upgraded = true;
      const key = /Sec-WebSocket-Key: (.+)\r\n/i.exec(head)?.[1]?.trim() ?? '';
      const accept = createHash('sha1').update(key + WS_GUID).digest('base64');
      socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`);
    });
  });
  cleanups.push(() => new Promise<void>(resolve => {
    for (const socket of sockets) socket.destroy();
    peer.close(() => resolve());
  }));
  await new Promise<void>(resolve => peer.listen(0, '127.0.0.1', resolve));
  return { port: (peer.address() as AddressInfo).port, ended: () => ended };
}

/** A canned client result: the offline fixture, no socket involved. */
function fixtureClient(overrides: { finalTick?: number; rtt?: boolean } = {}): typeof runBotClient {
  const sample = {
    status: 'MEASURED', unit: 'milliseconds', sampleCount: 4, min: 1, mean: 2, p50: 2, p95: 3, p99: 3, max: 3,
  };
  return async () => ({
    manifest: {
      result: { status: 'tick-bound', finalTick: overrides.finalTick ?? 120 },
      metrics: {
        rtt: overrides.rtt === false ? { status: 'NOT_MEASURED', reason: 'none' } : sample,
        snapshotInterArrival: { ...sample, maxGapMs: 3 },
        inputs: { submitted: 100, accepted: 98, denied: 2, lateTicks: 2 },
        disconnects: { observed: 0, transportErrors: 0 },
      },
    },
  }) as unknown as BotClientResult;
}

function offline(overrides: Parameters<typeof fixtureClient>[0] = {}): Promise<SmokeManifest> {
  return runSmoke(
    { route: 'ssh-tunnel', port: 8787, ticks: 120, serverCommit: SHA },
    { runClient: fixtureClient(overrides), clientCommit: commit },
  );
}

function expectNothingPrivate(text: string, port: number): void {
  for (const secret of [ROOM, '127.0.0.1', `:${port}`, 'ws://', process.cwd(), hostname()]) {
    expect(text).not.toContain(secret);
  }
}

describe('remote WS smoke: offline fixture and manifest schema', () => {
  it('records route, roles, commits and area with only client-measured figures', async () => {
    const manifest = await offline();
    expect(manifest.result).toEqual({ status: 'passed', failureReason: null, achievedTicks: 120 });
    expect(manifest.area).toBe('ws-authority-smoke');
    expect(manifest.network).toMatchObject({ route: 'ssh-tunnel', routeSource: 'operator-declared', routeVerified: false });
    expect(manifest.roles.authority.process).toBe('external');
    expect(manifest.commits).toMatchObject({ client: SHA, server: SHA, serverSource: 'operator-declared' });
    expect(manifest.metrics.rttMs).toMatchObject({ sampleCount: 4, p50: 2 });
    validateSmokeManifest(JSON.parse(JSON.stringify(manifest)));
  });

  it('fails a completed run that has no RTT sample instead of inventing one', async () => {
    const manifest = await offline({ rtt: false });
    expect(manifest.result).toMatchObject({ status: 'failed', failureReason: 'check-failed' });
    expect(manifest.metrics.rttMs).toBe(NOT_MEASURED);
    expect(manifest.checks).toMatchObject({ rttSampled: false });
  });

  it('records a client failure as a reason code only', async () => {
    const manifest = await runSmoke({ route: 'loopback-direct', port: 8787 }, {
      clientCommit: commit,
      runClient: async () => { throw new BotClientError('join-denied', `secret ${ROOM} ws://127.0.0.1:8787`); },
    });
    expect(manifest.result).toEqual({ status: 'failed', failureReason: 'join-denied', achievedTicks: NOT_MEASURED });
    expect(manifest.metrics).toEqual({ rttMs: NOT_MEASURED, snapshotInterArrivalMs: NOT_MEASURED, inputs: NOT_MEASURED });
    expect(manifest.commits).toMatchObject({ server: 'NOT_SUPPLIED', serverSource: 'not-supplied' });
    expectNothingPrivate(JSON.stringify(manifest), 8787);
  });

  it.each<[string, (manifest: any) => void]>([
    ['an extra field', m => { m.serverAddress = 'example.invalid'; }],
    ['a nested extra field', m => { m.network.host = 'example.invalid'; }],
    ['another schema version', m => { m.schemaVersion = 2; }],
    ['a missing block', m => { delete m.roles; }],
    ['a verified tunnel claim', m => { m.network.routeVerified = true; }],
    ['a rewritten network claim', m => { m.network.claim = 'Measured over the internet'; }],
    ['a tailnet route that claims a loopback target', m => { m.network.route = 'tailnet'; }],
    ['a self-test that names an external server', m => { m.network.route = 'in-process-self-test'; }],
    ['a free-text failure reason', m => { m.result = { status: 'failed', failureReason: 'host x', achievedTicks: 1 }; }],
    ['a pass without RTT', m => { m.metrics.rttMs = NOT_MEASURED; }],
    ['a pass with a failed check', m => { m.checks.noDisconnect = false; }],
    ['a pass short of the tick bound', m => { m.result.achievedTicks = 1; }],
    ['unordered percentiles', m => { m.metrics.rttMs.p50 = 99; }],
    ['a zero-sample measurement', m => { m.metrics.rttMs.sampleCount = 0; }],
    ['more late ticks than denials', m => { m.metrics.inputs.lateTicks = 3; }],
    ['a short commit', m => { m.commits.client = 'abc'; }],
    ['a dropped limitation', m => { m.notCovered = []; }],
  ])('rejects %s', async (_label, mutate) => {
    const manifest = JSON.parse(JSON.stringify(await offline()));
    mutate(manifest);
    expect(() => validateSmokeManifest(manifest)).toThrow('Invalid smoke manifest');
  });

  it('never overwrites an existing manifest', async () => {
    const path = join(tempDir(), 'run.json');
    writeFileSync(path, 'earlier');
    const manifest = await offline();
    expect(() => writeSmokeManifest(path, manifest)).toThrow();
    expect(readFileSync(path, 'utf8')).toBe('earlier');
  });

  it('refuses a non-loopback target and unbounded values before connecting', async () => {
    let called = false;
    const runClient: typeof runBotClient = async () => { called = true; throw new Error('unreachable'); };
    for (const host of ['0.0.0.0', 'localhost', 'example.invalid', '192.0.2.1', '127.0.0.1;whoami', '::']) {
      await expect(runSmoke({ route: 'ssh-tunnel', port: 8787, host }, { runClient })).rejects.toThrow('loopback');
    }
    await expect(runSmoke({ route: 'ssh-tunnel', port: 8787, ticks: 7200 }, { runClient })).rejects.toThrow('Ticks');
    await expect(runSmoke({ route: 'ssh-tunnel', port: 8787, timeoutMs: 600_000 }, { runClient }))
      .rejects.toThrow('Timeout');
    await expect(runSmoke({ route: 'ssh-tunnel', port: 0 }, { runClient })).rejects.toThrow('Port');
    await expect(runSmoke({ route: 'ssh-tunnel', port: 8787, roomCode: 'bad code!' }, { runClient }))
      .rejects.toThrow(/^Invalid room code$/);
    expect(called).toBe(false);
  });

  it('reaches only 100.64.0.0/10, and only with the tailnet route', async () => {
    const urls: string[] = [];
    const runClient: typeof runBotClient = async options => {
      urls.push(options.url);
      return fixtureClient()(options);
    };
    for (const host of ['100.64.0.0', '100.100.20.3', '100.127.255.255']) {
      const manifest = await runSmoke({ route: 'tailnet', port: 8787, host, ticks: 120 }, { runClient, clientCommit: commit });
      expect(manifest.network).toMatchObject({ route: 'tailnet', clientTarget: 'tailnet', routeVerified: false });
      expect(JSON.stringify(manifest)).not.toContain(host);
      await expect(runSmoke({ route: 'ssh-tunnel', port: 8787, host }, { runClient })).rejects.toThrow('loopback');
      await expect(runSmoke({ route: 'loopback-direct', port: 8787, host }, { runClient })).rejects.toThrow('loopback');
    }
    expect(urls).toEqual(['ws://100.64.0.0:8787', 'ws://100.100.20.3:8787', 'ws://100.127.255.255:8787']);
    for (const host of [undefined, '127.0.0.1', '100.63.255.255', '100.128.0.0', '10.0.0.1', '192.168.1.2',
      '100.64.0.256', '100.064.0.1', '100.64.0', '100.64.0.1.example.invalid', 'name.example.invalid', 'fd7a::1']) {
      await expect(runSmoke({ route: 'tailnet', port: 8787, host }, { runClient })).rejects.toThrow('100.64.0.0/10');
    }
    expect(urls).toHaveLength(3);
    expect(parseSmokeArgs(['--route=tailnet', '--host=100.64.0.1']).route).toBe('tailnet');
  });

  it('requires an explicit route and never echoes an argument', () => {
    expect(() => parseSmokeArgs([])).toThrow('--route');
    expect(() => parseSmokeArgs(['--self-test', '--port=8787'])).toThrow('--self-test');
    for (const arg of [`--room=${ROOM}`, ROOM, `--url=ws://${ROOM}`]) {
      expect(() => parseSmokeArgs([arg])).toThrow(expect.objectContaining({
        message: expect.not.stringContaining(ROOM),
      }));
    }
  });

  it('prints usage and reports bad arguments with exit code 2', async () => {
    const out: string[] = [];
    const io = { stdout: (line: string) => out.push(line), stderr: (line: string) => out.push(line) };
    expect(await runSmokeCli(['--help'], {}, io)).toBe(0);
    expect(await runSmokeCli(['--route=internet'], {}, io)).toBe(2);
    expect(out.join('\n')).toContain(ROOM_CODE_ENV);
  });
});

describe('remote WS smoke: real loopback WebSocket', () => {
  it('passes against an ephemeral authority and releases its own server', async () => {
    const manifest = await runSelfTest({ ticks: 90 }, { clientCommit: commit });
    expect(manifest.result).toMatchObject({ status: 'passed', failureReason: null });
    expect(manifest.network).toMatchObject({ route: 'in-process-self-test', routeVerified: true });
    expect(manifest.commits.serverSource).toBe('same-checkout');
    expect(manifest.metrics.rttMs).not.toBe(NOT_MEASURED);
  }, 60_000);

  it('runs the CLI against an external server, writes one manifest and leaves no connection', async () => {
    const server = await matchServer();
    const path = join(tempDir(), 'run.json');
    const lines: string[] = [];
    const io = { stdout: (line: string) => lines.push(line), stderr: (line: string) => lines.push(line) };
    const code = await runSmokeCli(
      ['--route=loopback-direct', `--port=${server.port}`, '--ticks=90', `--out=${path}`],
      { [ROOM_CODE_ENV]: ROOM.toLowerCase() },
      io,
    );
    expect(code).toBe(0);
    const text = readFileSync(path, 'utf8');
    validateSmokeManifest(JSON.parse(text));
    expectNothingPrivate(text + lines.join('\n'), server.port);
    await waitFor('the server to drop the smoke client', () => server.room.connectionCount === 0);
  }, 60_000);

  it('records join-denied for a wrong room code without leaking either code', async () => {
    const server = await matchServer();
    const manifest = await runSmoke(
      { route: 'loopback-direct', port: server.port, ticks: 60, roomCode: 'WRONG7' }, { clientCommit: commit });
    expect(manifest.result.failureReason).toBe('join-denied');
    expect(JSON.stringify(manifest)).not.toContain('WRONG7');
    await waitFor('the server to drop the denied client', () => server.room.connectionCount === 0);
  }, 30_000);

  it('times out on a roster that never fills and closes its socket', async () => {
    const server = await matchServer(['P1', 'P2', 'P3']);
    const manifest = await runSmoke(
      { route: 'loopback-direct', port: server.port, ticks: 60, timeoutMs: 1500, roomCode: ROOM },
      { clientCommit: commit });
    expect(manifest.result).toMatchObject({ status: 'failed', failureReason: 'timeout' });
    await waitFor('the server to drop the timed-out client', () => server.room.connectionCount === 0);
  }, 30_000);

  it('gives up on a port that accepts TCP but never upgrades, and drops the socket', async () => {
    const sockets: Socket[] = [];
    let ended = 0;
    const silent = createServer(socket => {
      sockets.push(socket);
      socket.on('error', () => undefined);
      socket.on('close', () => { ended += 1; });
      socket.resume();
    });
    cleanups.push(() => new Promise<void>(resolve => {
      for (const socket of sockets) socket.destroy();
      silent.close(() => resolve());
    }));
    await new Promise<void>(resolve => silent.listen(0, '127.0.0.1', resolve));
    const manifest = await runSmoke(
      { route: 'ssh-tunnel', port: (silent.address() as AddressInfo).port, ticks: 60, timeoutMs: 1000 },
      { clientCommit: commit });
    expect(manifest.result.failureReason).toBe('connect-failed');
    await waitFor('the client socket to close', () => ended === 1);
  }, 30_000);

  it('does not spend a server room when the output file already exists', async () => {
    const server = await matchServer();
    const path = join(tempDir(), 'run.json');
    writeFileSync(path, 'earlier');
    const code = await runSmokeCli(
      ['--route=loopback-direct', `--port=${server.port}`, `--out=${path}`],
      { [ROOM_CODE_ENV]: ROOM },
      { stdout: () => undefined, stderr: () => undefined },
    );
    expect(code).toBe(2);
    expect(server.room.playerCount).toBe(0);
    expect(existsSync(path)).toBe(true);
  });

  it('destroys the socket of a peer that upgrades and then never answers', async () => {
    // Without the forced close, the client waits for the library's 30 s close timer.
    const peer = await silentUpgradePeer();
    const manifest = await runSmoke(
      { route: 'ssh-tunnel', port: peer.port, ticks: 60, timeoutMs: 1000 },
      { clientCommit: commit });
    expect(manifest.result).toMatchObject({ status: 'failed', failureReason: 'timeout' });
    await waitFor('the peer to see the client socket closed', () => peer.ended() === 1, 8000);
  }, 20_000);

  it('prints the manifest and exits 1 when the output file cannot be written', async () => {
    // A regular file where the output directory should be: nothing can be created under it.
    const blocker = join(tempDir(), 'blocker');
    writeFileSync(blocker, 'not a directory');
    const stdout: string[] = [];
    const stderr: string[] = [];
    const code = await runSmokeCli(
      ['--self-test', '--ticks=60', `--out=${join(blocker, 'run.json')}`],
      {},
      { stdout: line => stdout.push(line), stderr: line => stderr.push(line) },
    );
    expect(code).toBe(1);
    expect(stderr.join('\n')).toContain('could not write the manifest');
    expect(stdout).toHaveLength(1);
    const printed: unknown = JSON.parse(stdout[0] as string);
    validateSmokeManifest(printed);
    expect(printed.limits.plannedTicks).toBe(60);
    expect(existsSync(join(blocker, 'run.json'))).toBe(false);
  }, 60_000);
});
