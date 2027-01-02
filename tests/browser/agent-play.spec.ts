import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve as resolvePath } from 'node:path';
import { promisify } from 'node:util';
import { expect, test } from '@playwright/test';
import { startLanHost } from '../../server/lan/lanHost';
import { startMatchServer, type MatchServerHandle } from '../../server/ws/matchServer';
import { serverAddressKey } from '../../src/game/networking/wsEndpoint';
import { ONLINE_CONNECT_TIMEOUT_MS } from '../../src/game/networking/onlineMatchController';
import type { GameState } from '../../src/game/simulation/types';
import { endCountdown, endMatch } from './serverClock';

/**
 * Two agents as two separate processes, each in its own tab of one Chromium,
 * in one match on the real server. The processes here follow fixed scripts:
 * this checks the interface they would use, not that a model can play.
 *
 * Nothing but DevTools Protocol calls to single tabs is attached to that
 * browser: an attached Playwright emulates focus in every tab, and then no tab
 * is ever blurred or behind.
 */

const CLI = 'src/game/agent/cli/agentTab.mjs';
const RECORDER = resolvePath('src/game/agent/cli/matchRecorder.mjs');
const LINK = { timeout: ONLINE_CONNECT_TIMEOUT_MS };
const run = promisify(execFile);

type Seen = {
  ok: boolean; seq: number; match: number; tick: number; you: string; connection: string; phase: string;
  action: unknown; result: { reason: string } | null;
};
type Acted = { ok: boolean; reason?: string; outcome?: string; framesSent?: number };
type AgentWindow = Window & { __turenkiAgent?: unknown };

const live = (server: MatchServerHandle): GameState => (server.room as unknown as { state: GameState }).state;
const x = (server: MatchServerHandle, id: string): number => live(server).fighters.find(f => f.id === id)!.x;

/** Waits for the server to have run this many more ticks. */
async function ticks(server: MatchServerHandle, count: number): Promise<void> {
  const target = server.room.tick + count;
  await expect.poll(() => server.room.tick, { timeout: 20_000 }).toBeGreaterThanOrEqual(target);
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });
}

/** One agent's shell call. */
async function cli<T = { ok: boolean }>(port: number, agent: string, command: string, ...args: string[]): Promise<T> {
  const { stdout } = await run(process.execPath,
    [CLI, command, '--agent', agent, '--port', String(port), ...args], { timeout: 45_000 });
  return JSON.parse(stdout.trim()) as T;
}

async function sharedBrowser(port: number): Promise<ChildProcess> {
  // `AGENT_HEADED=1` runs the same checks with a window on the screen. The
  // Linux CI runner offers no sandbox to a browser started directly.
  const child = spawn(process.execPath, [CLI, 'browser', '--port', String(port),
    ...(process.env.AGENT_HEADED ? [] : ['--headless']),
    ...(process.platform === 'linux' ? ['--no-sandbox'] : [])],
  { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise<void>((resolve, reject) => {
    child.stdout!.once('data', () => resolve());
    child.once('exit', code => reject(new Error(`the shared browser exited with ${code}`)));
  });
  return child;
}

async function closeBrowser(port: number, child: ChildProcess | null): Promise<void> {
  if (!child || child.exitCode !== null) return;
  const exited = new Promise(resolve => child.once('exit', resolve));
  await cli(port, 'none', 'close').catch(() => child.kill());
  await exited;
}

/** One tab over DevTools Protocol, as the shell helper reaches it. */
async function rawTab(port: number, agent: string) {
  const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json() as
    Array<{ id: string; url: string; webSocketDebuggerUrl: string }>;
  const tab = list.find(target => target.url.includes(`agent=${agent}`))!;
  const evaluate = <T>(expression: string): Promise<T> => new Promise((resolve, reject) => {
    const socket = new WebSocket(tab.webSocketDebuggerUrl);
    socket.onerror = () => reject(new Error(`lost the tab of ${agent}`));
    socket.onopen = () => socket.send(JSON.stringify({
      id: 1, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true },
    }));
    socket.onmessage = event => {
      const reply = JSON.parse(String(event.data)) as { result: { result: { value: T }; exceptionDetails?: unknown } };
      socket.close();
      if (reply.result.exceptionDetails) reject(new Error(JSON.stringify(reply.result.exceptionDetails)));
      else resolve(reply.result.result.value);
    };
  });
  /**
   * Observes and acts in one step. `then` happens to the page in the same step,
   * so a slow machine cannot let the lease run out first.
   */
  const actExpression = (input: object, leased: number, then?: 'blur' | 'leave') => `(() => {
    const api = window.__turenkiAgent, seen = api.observe('${agent}');
    const done = api.act('${agent}', { seq: seen.seq, match: seen.match, basedOnTick: seen.tick,
      ticks: ${leased}, input: ${JSON.stringify(input)} });
    ${then === 'blur' ? "window.dispatchEvent(new Event('blur'));" : ''}
    ${then === 'leave' ? "document.querySelector('#online-leave').click();" : ''}
    return done;
  })()`;
  return {
    evaluate,
    observe: () => evaluate<Seen>(`window.__turenkiAgent.observe('${agent}')`),
    act: (input: object, leased: number, then?: 'blur' | 'leave') => evaluate<Acted>(actExpression(input, leased, then)),
    /** Starts a lease and returns; `outcome` waits for its end. */
    startAct: (input: object, leased: number) =>
      evaluate<boolean>(`(window.__acted = ${actExpression(input, leased)}, true)`),
    outcome: () => evaluate<Acted>('window.__acted'),
    /** What clicking the tab does. */
    activate: () => fetch(`http://127.0.0.1:${port}/json/activate/${tab.id}`),
    focus: () => evaluate<{ focused: boolean; visibility: string }>(
      '({ focused: document.hasFocus(), visibility: document.visibilityState })'),
  };
}

type Tab = Awaited<ReturnType<typeof rawTab>>;

/**
 * A two seat match with alpha as P1 and host and beta as P2, both fighting.
 * Every step an agent takes is a separate process of the shell helper.
 */
async function startFight(server: MatchServerHandle, port: number, page: string): Promise<{ alpha: Tab; beta: Tab }> {
  const where = ['--page', page, '--server', server.url!];
  await cli(port, 'alpha', 'open', ...where);
  await cli(port, 'alpha', 'create', '--players', '2');
  await cli(port, 'beta', 'open', ...where, '--player', 'P2');
  const alpha = await rawTab(port, 'alpha');
  const beta = await rawTab(port, 'beta');

  await expect.poll(async () => (await beta.observe()).connection, LINK).toBe('joined');
  await cli(port, 'beta', 'start'); // READY
  await cli(port, 'alpha', 'start'); // READY
  await expect.poll(() => alpha.evaluate(`!document.querySelector('#online-host-start').disabled`), LINK).toBe(true);
  await cli(port, 'alpha', 'start'); // HOST START
  for (const tab of [alpha, beta]) await expect.poll(async () => (await tab.observe()).connection, LINK).toBe('running');
  endCountdown(server);
  for (const tab of [alpha, beta]) await expect.poll(async () => (await tab.observe()).phase, LINK).toBe('fighting');
  return { alpha, beta };
}

const match = () => startMatchServer({ host: '127.0.0.1', port: 0, playerIds: ['P1', 'P2'], startMode: 'manual' });

test('two agent processes play their own tabs of one browser in one real match', async ({ baseURL }) => {
  test.setTimeout(150_000);
  const server = await match();
  const port = await freePort();
  let shared: ChildProcess | null = null;
  try {
    shared = await sharedBrowser(port);
    const { alpha, beta } = await startFight(server, port, `${baseURL}/online.html`);
    for (const tab of [alpha, beta]) {
      await tab.evaluate(`(window.__errors = [], addEventListener('error', e => __errors.push(e.message)),
        addEventListener('unhandledrejection', e => __errors.push(String(e.reason))), true)`);
      expect(await tab.evaluate(`document.querySelector('#game canvas') !== null`)).toBe(true);
    }

    // Separate namespaces: own slot, own rejoin token, no controller handle.
    expect((await alpha.observe()).you).toBe('P1');
    expect((await beta.observe()).you).toBe('P2');
    const token = (tab: Tab, name: string) =>
      tab.evaluate<string>(
      `sessionStorage.getItem('turenkifight.online.rejoin.agent.${name}:${serverAddressKey(server.url!)}')`);
    expect(await token(alpha, 'alpha')).toBeTruthy();
    expect(await token(alpha, 'alpha')).not.toBe(await token(beta, 'beta'));
    expect(await alpha.evaluate('typeof window.__turenkiOnline')).toBe('undefined');

    // Both agents act through their own processes; the server sees both.
    const start = { P1: x(server, 'P1'), P2: x(server, 'P2') };
    const results = await Promise.all((['alpha', 'beta'] as const).map(async (agent, index) => {
      const seen = await cli<Seen>(port, agent, 'observe');
      return cli<Acted>(port, agent, 'act', '--from', `${seen.seq}:${seen.match}:${seen.tick}`,
        '--ticks', '40', `--move-x=${index === 0 ? 1 : -1}`);
    }));
    // The other process attaching or leaving must not end a lease.
    expect(results).toEqual([0, 1].map(() => expect.objectContaining({ ok: true, outcome: 'expired', framesSent: 40 })));
    await expect.poll(() => x(server, 'P1')).toBeGreaterThan(start.P1 + 20);
    await expect.poll(() => x(server, 'P2')).toBeLessThan(start.P2 - 20);

    // An expired lease leaves the fighter standing.
    await ticks(server, 30);
    const rest = { P1: x(server, 'P1'), P2: x(server, 'P2') };
    await ticks(server, 30);
    expect({ P1: x(server, 'P1'), P2: x(server, 'P2') }).toEqual(rest);

    // Both on the same authoritative tick.
    const room = server.room;
    const step = room.stepOnce.bind(room);
    let together = 0;
    room.stepOnce = () => {
      const before = [x(server, 'P1'), x(server, 'P2')] as const;
      const result = step();
      if (x(server, 'P1') < before[0] && x(server, 'P2') > before[1]) together += 1;
      return result;
    };
    await Promise.all([alpha.act({ moveX: -1 }, 60), beta.act({ moveX: 1 }, 60)]);
    await expect.poll(() => together).toBeGreaterThan(10);
    delete (room as { stepOnce?: unknown }).stepOnce;

    // One agent's name opens nothing in the other's tab.
    await ticks(server, 30);
    const untouched = x(server, 'P1');
    expect(await alpha.act({ playerId: 'P2', moveX: 1 }, 10)).toEqual({ ok: false, reason: 'invalid' });
    expect(await alpha.evaluate(`window.__turenkiAgent.observe('beta')`)).toEqual({ ok: false, reason: 'wrong-agent' });
    expect(await alpha.evaluate(`window.__turenkiAgent.act('beta', {})`)).toEqual({ ok: false, reason: 'wrong-agent' });
    // Keys do nothing in an agent tab.
    await alpha.evaluate(`(window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyD' })), true)`);
    await ticks(server, 30);
    expect(x(server, 'P1')).toBe(untouched);

    // The handler of a blur, with the event made by script; a real one is below.
    expect(await alpha.act({ moveY: 1 }, 120, 'blur')).toMatchObject({ outcome: 'blur' });

    // A server that stops ticking: the lease times out instead of hanging.
    room.stepOnce = () => ({ stepped: false, tick: room.tick, snapshotSent: false, complete: false });
    expect(await beta.act({ moveY: -1 }, 120)).toMatchObject({ outcome: 'timeout' });
    delete (room as { stepOnce?: unknown }).stepOnce;
    await ticks(server, 10);

    // Leaving ends the lease and the agent's control.
    expect(await beta.act({ moveY: 1 }, 120, 'leave')).toMatchObject({ outcome: 'disconnected' });
    expect(await beta.act({ moveX: 1 }, 10)).toEqual({ ok: false, reason: 'not-fighting' });

    // The end of the match ends the lease and shows the result.
    const y = () => live(server).fighters.find(f => f.id === 'P1')!.y;
    const depth = y();
    await alpha.startAct({ moveY: depth > 100 ? -1 : 1 }, 120);
    await expect.poll(() => y() !== depth, { intervals: [20] }).toBe(true);
    endMatch(server);
    expect(await alpha.outcome()).toMatchObject({ outcome: 'match-over' });
    expect(await alpha.observe()).toMatchObject({ connection: 'ended', result: { reason: 'time' } });
    expect(await alpha.evaluate(`document.querySelector('#online-result').hidden`)).toBe(false);
    for (const tab of [alpha, beta]) expect(await tab.evaluate('window.__errors')).toEqual([]);
  } finally {
    await closeBrowser(port, shared);
    await server.close();
  }
});

test('a real tab switch ends the lease of the tab left behind, which can still act', async ({ baseURL }) => {
  test.setTimeout(150_000);
  const server = await match();
  const port = await freePort();
  let shared: ChildProcess | null = null;
  try {
    shared = await sharedBrowser(port);
    const { alpha, beta } = await startFight(server, port, `${baseURL}/online.html`);
    for (const tab of [alpha, beta]) {
      await tab.evaluate(`(window.__blurs = [], addEventListener('blur', e => __blurs.push(e.isTrusted)), true)`);
    }

    // First see that the browser really moves the focus between the two tabs.
    await alpha.activate();
    await expect.poll(alpha.focus).toEqual({ focused: true, visibility: 'visible' });
    expect(await beta.focus()).toEqual({ focused: false, visibility: 'hidden' });

    // Leaving a tab ends its running lease.
    await alpha.startAct({ moveX: 1 }, 120);
    await beta.activate();
    const cut = await alpha.outcome();
    expect(cut).toMatchObject({ ok: true, outcome: 'blur' });
    expect(cut.framesSent).toBeLessThan(120);
    expect(await alpha.evaluate('window.__blurs'), 'a blur from the browser, not from a script').toEqual([true]);
    await expect.poll(beta.focus).toEqual({ focused: true, visibility: 'visible' });
    expect(await alpha.focus()).toEqual({ focused: false, visibility: 'hidden' });

    // Ten seconds with nobody touching the tab behind: it must not fall behind,
    // or its agent would decide from an old match and its input would not leave.
    await alpha.evaluate(`(window.__ages = [], setInterval(() =>
      __ages.push(window.__turenkiAgent.observe('alpha').snapshotAgeMs), 100), true)`);
    await ticks(server, 600);
    const ages = await alpha.evaluate<number[]>('window.__ages');
    expect(ages.length).toBeGreaterThan(20);
    expect(Math.max(...ages), 'oldest state seen in the tab behind, ms').toBeLessThan(3000);

    // The tab now behind starts a new lease, and the server gets both inputs.
    const before = { P1: x(server, 'P1'), P2: x(server, 'P2') };
    const both = await Promise.all([alpha.act({ moveX: 1 }, 40), beta.act({ moveX: -1 }, 40)]);
    expect(both).toEqual([0, 1].map(() => expect.objectContaining({ ok: true, outcome: 'expired', framesSent: 40 })));
    await expect.poll(() => x(server, 'P1')).toBeGreaterThan(before.P1 + 20);
    await expect.poll(() => x(server, 'P2')).toBeLessThan(before.P2 - 20);
    expect(await alpha.focus(), 'alpha stayed behind all along').toEqual({ focused: false, visibility: 'hidden' });

    // And the other way round.
    await beta.startAct({ moveX: -1 }, 120);
    await alpha.activate();
    expect(await beta.outcome()).toMatchObject({ ok: true, outcome: 'blur' });
    await expect.poll(alpha.focus).toEqual({ focused: true, visibility: 'visible' });
    expect(await beta.focus()).toEqual({ focused: false, visibility: 'hidden' });
  } finally {
    await closeBrowser(port, shared);
    await server.close();
  }
});

test('the autopilot plays on in the tab left behind, until the match ends', async ({ baseURL }) => {
  test.setTimeout(150_000);
  const server = await match();
  const port = await freePort();
  let shared: ChildProcess | null = null;
  try {
    shared = await sharedBrowser(port);
    const { alpha, beta } = await startFight(server, port, `${baseURL}/online.html`);
    await alpha.activate();
    await expect.poll(alpha.focus).toEqual({ focused: true, visibility: 'visible' });

    expect(await alpha.evaluate(`(() => {
      const api = window.__turenkiAgent, seen = api.observe('alpha');
      return api.auto('alpha', { seq: seen.seq, match: seen.match, basedOnTick: seen.tick, intent: 'attack' });
    })()`)).toMatchObject({ ok: true, intent: 'attack', source: 'model' });
    await beta.activate();
    await expect.poll(async () => (await alpha.focus()).focused).toBe(false);

    type Report = { matches: Array<{ sent: number; frames: Record<string, number>; errors: number;
      changes: Array<{ kind: string; reason?: string }> }> };
    const report = async () => (await alpha.evaluate<Report>(`window.__turenkiAgent.report('alpha')`)).matches[0]!;
    const before = await report();
    const start = x(server, 'P1');
    await expect.poll(() => x(server, 'P1')).not.toBe(start);
    // Past the validity of the intent: the default takes over.
    await ticks(server, 620);
    await expect.poll(async () => (await report()).frames['policy-default']).toBeGreaterThan(0);
    expect((await report()).frames['policy-model-intent']).toBeGreaterThan(before.frames['policy-model-intent']!);

    endMatch(server);
    await expect.poll(async () => (await alpha.observe()).connection, LINK).toBe('ended');
    const last = await report();
    expect(last.errors).toBe(0);
    expect(Object.values(last.frames).reduce((a, b) => a + b)).toBe(last.sent);
    expect(last.changes.map(change => change.kind)).toEqual(['on', 'expired', 'off']);
    expect(last.changes.at(-1)).toMatchObject({ reason: 'match-over' });
  } finally {
    await closeBrowser(port, shared);
    await server.close();
  }
});

test('a guest whose server goes away mid-fight is told its observation is frozen', async ({ baseURL }) => {
  test.setTimeout(150_000);
  const server = await match();
  const port = await freePort();
  let shared: ChildProcess | null = null;
  try {
    shared = await sharedBrowser(port);
    const { alpha, beta } = await startFight(server, port, `${baseURL}/online.html`);
    expect(await cli<Seen>(port, 'beta', 'observe'))
      .toMatchObject({ connection: 'running', observationStatus: 'live', usable: true });

    // A leaving host hands the room over and the fight stays live for the guest.
    await alpha.evaluate(`(document.querySelector('#online-leave').click(), true)`);
    expect(await cli<Seen>(port, 'beta', 'observe')).toMatchObject({ connection: 'running', usable: true });
    await server.close();
    await expect.poll(async () => (await beta.observe()).connection, LINK).toBe('closed');

    // The last fight is still there, and the controller's `stale` stays false.
    const seen = await cli<Seen>(port, 'beta', 'observe');
    expect(seen).toMatchObject({
      connection: 'closed', stale: false, phase: 'fighting', observationStatus: 'frozen', usable: false,
    });
    expect(await cli<Acted>(port, 'beta', 'act', '--from', `${seen.seq}:${seen.match}:${seen.tick}`, '--move-x=1'))
      .toEqual({ ok: false, reason: 'not-fighting' });
    // The one who left dropped its data.
    expect(await cli<Seen>(port, 'alpha', 'observe'))
      .toMatchObject({ connection: 'closed', tick: null, observationStatus: 'none', usable: false });
  } finally {
    await closeBrowser(port, shared);
    await server.close();
  }
});

test('the match recorder drives real tabs, holds the limit and records the result', async ({ baseURL }) => {
  test.setTimeout(150_000);
  const server = await match();
  const port = await freePort();
  const recorderPort = await freePort();
  const directory = await mkdtemp(join(tmpdir(), 'turenki-recorder-'));
  let shared: ChildProcess | null = null;
  let recorder: ChildProcess | null = null;
  /** One agent's call of the recorder. */
  const ask = async <T>(...args: string[]): Promise<T> => {
    const { stdout } = await run(process.execPath, [RECORDER, ...args, '--port', String(recorderPort)],
      { timeout: 45_000 });
    return JSON.parse(stdout) as T;
  };
  try {
    shared = await sharedBrowser(port);
    await startFight(server, port, `${baseURL}/online.html`);
    recorder = spawn(process.execPath,
      [RECORDER, 'serve', '--port', String(recorderPort), '--browser-port', String(port), '--limit', '1'],
      { cwd: directory, stdio: ['ignore', 'pipe', 'inherit'] });
    await new Promise(resolve => recorder!.stdout!.once('data', resolve));

    const start = x(server, 'P1');
    const seen = await ask<Seen>('observe', '--agent', 'alpha');
    const from = `${seen.seq}:${seen.match}:${seen.tick}`;
    expect(await ask<Acted>('act', '--agent', 'alpha', '--from', from, '--ticks', '40', '--move-x=1'))
      .toMatchObject({ ok: true, outcome: 'expired', framesSent: 40 });
    await expect.poll(() => x(server, 'P1')).toBeGreaterThan(start + 20);
    expect(await ask<Acted>('act', '--agent', 'alpha', '--from', from, '--move-x=1'))
      .toMatchObject({ ok: false, reason: 'limit-reached' });

    endMatch(server);
    await expect.poll(async () => (await ask<Seen>('observe', '--agent', 'beta')).connection, LINK).toBe('ended');
    expect(await ask('stop')).toMatchObject({ result: 'recorded', recordingComplete: true });
    const logs = join(directory, 'artifacts-agentplay');
    const text = await readFile(join(logs, (await readdir(logs))[0]!), 'utf8');
    // Every word a real page sends is one the recorder knows.
    expect(text).not.toMatch(/unrecognized|outside-wrapper-act|observe-failed/);
  } finally {
    recorder?.kill();
    await closeBrowser(port, shared);
    await server.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('the agent interface is off without ?agent and absent from a production build', async ({ page }) => {
  test.setTimeout(150_000);
  await page.goto('/online.html');
  await expect(page.locator('#online-setup')).toBeVisible();
  expect(await page.evaluate(() => (window as AgentWindow).__turenkiAgent)).toBeUndefined();

  const output = await mkdtemp(join(tmpdir(), 'turenki-agent-dist-'));
  let server: MatchServerHandle | null = null;
  try {
    execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--outDir', output, '--emptyOutDir'],
      { stdio: 'pipe' });
    const assets = await readdir(join(output, 'assets'));
    const scripts = await Promise.all(assets.filter(name => name.endsWith('.js'))
      .map(name => readFile(join(output, 'assets', name), 'utf8')));
    expect(scripts.length).toBeGreaterThan(0);
    for (const script of scripts) expect(script).not.toMatch(/__turenkiAgent|duplicate-seq|rejoin\.agent|policy-model-intent|neutral-failsafe/);

    server = await startLanHost(output, { host: '127.0.0.1', port: 0 });
    await page.goto(`http://127.0.0.1:${server.port}/online.html?agent=alpha`);
    await expect(page.locator('#online-setup')).toBeVisible({ timeout: 30_000 });
    expect(await page.evaluate(() => (window as AgentWindow).__turenkiAgent)).toBeUndefined();
  } finally {
    await server?.close();
    await rm(output, { recursive: true, force: true });
  }
});
