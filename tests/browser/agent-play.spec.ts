import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { chromium, expect, test, type Browser, type Page } from '@playwright/test';
import { startLanHost } from '../../server/lan/lanHost';
import { startMatchServer, type MatchServerHandle } from '../../server/ws/matchServer';
import { ONLINE_CONNECT_TIMEOUT_MS } from '../../src/game/networking/onlineMatchController';
import type { GameState } from '../../src/game/simulation/types';
import { endCountdown, endMatch } from './serverClock';

/**
 * Two agents as two separate processes, each in its own tab of one Chromium,
 * in one match on the real server. The processes here follow fixed scripts:
 * this checks the interface they would use, not that a model can play.
 */

const CLI = 'src/game/agent/cli/agentTab.mjs';
const LINK = { timeout: ONLINE_CONNECT_TIMEOUT_MS };
const run = promisify(execFile);

type Seen = {
  ok: boolean; seq: number; match: number; tick: number; you: string; connection: string; phase: string;
  fighters: Array<{ id: string; x: number; you: boolean }>;
};
type Acted = { ok: boolean; reason?: string; outcome?: string; framesSent?: number };
type Api = {
  observe(agent: string): Seen;
  act(agent: string, command: unknown): Promise<Acted>;
  release(agent: string): { ok: boolean };
};
type AgentWindow = Window & { __turenkiAgent?: Api; __turenkiOnline?: unknown };

const observe = (page: Page, agent: string) =>
  page.evaluate(name => (window as AgentWindow).__turenkiAgent!.observe(name), agent);

/**
 * Observe and act in one step, as `agent` in that page. `then` happens to the
 * page in the same step, so a slow machine cannot let the lease run out first.
 */
const act = (page: Page, agent: string, input: object, ticks: number, then?: 'blur' | 'leave') =>
  page.evaluate(([name, held, count, next]) => {
    const api = (window as AgentWindow).__turenkiAgent!;
    const seen = api.observe(name as string);
    const done = api.act(name as string, {
      seq: seen.seq, match: seen.match, basedOnTick: seen.tick, ticks: count, input: held,
    });
    if (next === 'blur') window.dispatchEvent(new Event('blur'));
    if (next === 'leave') document.querySelector<HTMLButtonElement>('#online-leave')!.click();
    return done;
  }, [agent, input, ticks, then] as const);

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
  const child = spawn(process.execPath, [CLI, 'browser', '--headless', '--port', String(port)],
    { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise<void>((resolve, reject) => {
    child.stdout!.once('data', () => resolve());
    child.once('exit', code => reject(new Error(`the shared browser exited with ${code}`)));
  });
  return child;
}

test('two agent processes play their own tabs of one browser in one real match', async ({ baseURL }) => {
  test.setTimeout(150_000);
  const server = await startMatchServer({ host: '127.0.0.1', port: 0, playerIds: ['P1', 'P2'], startMode: 'manual' });
  const port = await freePort();
  let shared: ChildProcess | null = null;
  let watcher: Browser | null = null;
  try {
    shared = await sharedBrowser(port);
    const where = ['--page', `${baseURL}/online.html`, '--server', server.url!];
    await cli(port, 'alpha', 'open', ...where);
    await cli(port, 'alpha', 'create', '--players', '2');
    await cli(port, 'beta', 'open', ...where, '--player', 'P2');

    // The watcher stands for the person looking at the browser.
    watcher = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    const tabs = watcher.contexts().flatMap(context => context.pages());
    const tab = (agent: string) => tabs.find(page => page.url().includes(`agent=${agent}`))!;
    const alpha = tab('alpha');
    const beta = tab('beta');
    const errors: string[] = [];
    for (const page of [alpha, beta]) page.on('pageerror', error => errors.push(error.message));

    await expect.poll(async () => (await observe(beta, 'beta')).connection, LINK).toBe('joined');
    await cli(port, 'beta', 'start');
    await cli(port, 'alpha', 'start'); // READY
    await expect(alpha.locator('#online-host-start')).toBeEnabled(LINK);
    await cli(port, 'alpha', 'start'); // HOST START
    for (const [page, name] of [[alpha, 'alpha'], [beta, 'beta']] as const) {
      await expect.poll(async () => (await observe(page, name)).connection, LINK).toBe('running');
    }
    endCountdown(server);
    for (const [page, name] of [[alpha, 'alpha'], [beta, 'beta']] as const) {
      await expect.poll(async () => (await observe(page, name)).phase, LINK).toBe('fighting');
      await expect(page.locator('#game canvas')).toBeVisible();
    }

    // Separate namespaces: own slot, own rejoin token, no controller handle.
    expect((await observe(alpha, 'alpha')).you).toBe('P1');
    expect((await observe(beta, 'beta')).you).toBe('P2');
    const token = (page: Page, name: string) => page.evaluate(agent =>
      window.sessionStorage.getItem(`turenkifight.online.rejoin.agent.${agent}`), name);
    expect(await token(alpha, 'alpha')).toBeTruthy();
    expect(await token(alpha, 'alpha')).not.toBe(await token(beta, 'beta'));
    expect(await alpha.evaluate(() => typeof (window as AgentWindow).__turenkiOnline)).toBe('undefined');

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
    await Promise.all([act(alpha, 'alpha', { moveX: -1 }, 60), act(beta, 'beta', { moveX: 1 }, 60)]);
    await expect.poll(() => together).toBeGreaterThan(10);
    delete (room as { stepOnce?: unknown }).stepOnce;

    // One agent's name opens nothing in the other's tab.
    await ticks(server, 30);
    const untouched = x(server, 'P1');
    expect(await act(alpha, 'alpha', { playerId: 'P2', moveX: 1 }, 10)).toEqual({ ok: false, reason: 'invalid' });
    expect(await alpha.evaluate(() => (window as AgentWindow).__turenkiAgent!.observe('beta')))
      .toEqual({ ok: false, reason: 'wrong-agent' });
    expect(await alpha.evaluate(() => (window as AgentWindow).__turenkiAgent!.act('beta', {})))
      .toEqual({ ok: false, reason: 'wrong-agent' });
    // Keys do nothing in an agent tab.
    await alpha.keyboard.down('d');
    await ticks(server, 30);
    await alpha.keyboard.up('d');
    expect(x(server, 'P1')).toBe(untouched);

    // Blur ends a running lease.
    expect(await act(alpha, 'alpha', { moveY: 1 }, 120, 'blur')).toMatchObject({ outcome: 'blur' });

    // A server that stops ticking: the lease times out instead of hanging.
    room.stepOnce = () => ({ stepped: false, tick: room.tick, snapshotSent: false, complete: false });
    expect(await act(beta, 'beta', { moveY: -1 }, 120)).toMatchObject({ outcome: 'timeout' });
    delete (room as { stepOnce?: unknown }).stepOnce;
    await ticks(server, 10);

    // Leaving ends the lease and the agent's control.
    expect(await act(beta, 'beta', { moveY: 1 }, 120, 'leave')).toMatchObject({ outcome: 'disconnected' });
    expect(await act(beta, 'beta', { moveX: 1 }, 10)).toEqual({ ok: false, reason: 'not-fighting' });

    // The end of the match ends the lease and shows the result.
    const y = () => live(server).fighters.find(f => f.id === 'P1')!.y;
    const depth = y();
    const last = act(alpha, 'alpha', { moveY: depth > 100 ? -1 : 1 }, 120);
    await expect.poll(() => y() !== depth, { intervals: [20] }).toBe(true);
    endMatch(server);
    expect(await last).toMatchObject({ outcome: 'match-over' });
    expect(await observe(alpha, 'alpha')).toMatchObject({ connection: 'ended', result: { reason: 'time' } });
    await expect(alpha.locator('#online-result')).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await watcher?.close();
    shared?.kill();
    await server.close();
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
    for (const script of scripts) expect(script).not.toMatch(/__turenkiAgent|duplicate-seq|rejoin\.agent/);

    server = await startLanHost(output, { host: '127.0.0.1', port: 0 });
    await page.goto(`http://127.0.0.1:${server.port}/online.html?agent=alpha`);
    await expect(page.locator('#online-setup')).toBeVisible({ timeout: 30_000 });
    expect(await page.evaluate(() => (window as AgentWindow).__turenkiAgent)).toBeUndefined();
  } finally {
    await server?.close();
    await rm(output, { recursive: true, force: true });
  }
});
