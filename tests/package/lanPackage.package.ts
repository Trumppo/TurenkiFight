import { execFileSync, spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openNodeSession } from '../../server/ws/nodeWsClient';

/**
 * Starts the downloadable package the way a host does: the ZIP is extracted into
 * a new folder outside the repository and `host-lan.cmd` runs with nothing but
 * Windows on the PATH, so no installed Node, npm or git can help it.
 */

const ZIP = resolve(process.env.LAN_PACKAGE_ZIP ??
  fileURLToPath(new URL('../../artifacts/lan-package/TurenkiFight-LAN-win-x64.zip', import.meta.url)));
const system32 = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');
const cleanEnv: NodeJS.ProcessEnv = {
  SystemRoot: process.env.SystemRoot,
  ComSpec: join(system32, 'cmd.exe'),
  PATH: system32,
  PATHEXT: '.COM;.EXE;.BAT;.CMD',
  TEMP: process.env.TEMP,
  TMP: process.env.TMP,
};

let folder: string;
let game: string;
let host: ChildProcessWithoutNullStreams;
let port: number;
let stdout = '';
let stderr = '';

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>(done => probe.listen(0, '127.0.0.1', done));
  const found = (probe.address() as AddressInfo).port;
  await new Promise(done => probe.close(done));
  return found;
}

async function waitFor(label: string, check: () => boolean, timeoutMs = 30_000): Promise<void> {
  const startedAt = Date.now();
  while (!check()) {
    if (host.exitCode !== null || Date.now() - startedAt > timeoutMs) {
      throw new Error(`Waiting for ${label} failed.\nstdout:\n${stdout}\nstderr:\n${stderr}`);
    }
    await new Promise(done => setTimeout(done, 20));
  }
}

async function files(directory: string, prefix = ''): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const name = `${prefix}${entry.name}`;
    if (entry.isDirectory()) found.push(...await files(join(directory, entry.name), `${name}/`));
    else found.push(name);
  }
  return found;
}

beforeAll(async () => {
  if (!existsSync(ZIP)) throw new Error(`No package at ${ZIP}. Run "npm run package:lan" first.`);
  // A space and a non-ASCII letter, as in many real download folders.
  folder = await mkdtemp(join(tmpdir(), 'turenki peli ä '));
  execFileSync(join(system32, 'tar.exe'), ['-xf', ZIP, '-C', folder]);
  game = join(folder, 'TurenkiFight-LAN-win-x64');
  port = await freePort();
  // As a double click does it: cmd runs the script from some other directory.
  // Loopback only, so that a test run does not raise a firewall question.
  host = spawn(join(system32, 'cmd.exe'),
    ['/d', '/s', '/c', `""${join(game, 'host-lan.cmd')}" --host=127.0.0.1 --port=${port}"`],
    { cwd: folder, env: cleanEnv, windowsVerbatimArguments: true });
  host.stdout.setEncoding('utf8').on('data', (chunk: string) => { stdout += chunk; });
  host.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr += chunk; });
  // The first start of a freshly extracted node.exe can be slow on a loaded machine
  // (virus scanning), so this wait is longer than the others.
  await waitFor('the ready line', () => stdout.includes('match-server-ready') && stderr.includes('is running'), 90_000);
});

afterAll(async () => {
  if (host !== undefined && host.exitCode === null) {
    spawnSync(join(system32, 'taskkill.exe'), ['/pid', String(host.pid), '/t', '/f']);
  }
  if (folder !== undefined) await rm(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

describe('the Windows LAN package', () => {
  it('brings its own runtime and licenses and needs no installation', async () => {
    expect(spawnSync(join(system32, 'where.exe'), ['node'], { env: cleanEnv, cwd: folder }).status).not.toBe(0);
    const content = await files(game);
    expect(content).toEqual(expect.arrayContaining([
      'host-lan.cmd', 'LUE-MINUT.txt', 'READ-ME.txt', 'VERSION.txt', 'runtime/node.exe',
      'app/server/lan/serveLan.mjs', 'app/dist/index.html', 'app/dist/online.html',
      'docs/LAN_PARTY_GUIDE.fi.md', 'docs/LAN_PARTY_GUIDE.en.md', 'docs/LAN_DIAGNOSTICS.fi.md',
      'licenses/NODE-LICENSE.txt', 'licenses/ws-LICENSE.txt', 'licenses/phaser-LICENSE.txt',
      'licenses/TurenkiFight-LICENSE.txt', 'licenses/TurenkiFight-LICENSE-ASSETS.txt', 'licenses/ATTRIBUTION.md',
    ]));
    expect(await readFile(join(game, 'host-lan.cmd'), 'utf8')).not.toMatch(/(?<!\r)\n/);
    expect(content.filter(name => name.includes('node_modules') || name.endsWith('package.json'))).toEqual([]);
    const server = await readFile(join(game, 'app', 'server', 'lan', 'serveLan.mjs'), 'utf8');
    const imports = [...server.matchAll(/^import\s[^'"]*["']([^"']+)["']/gm)].map(match => match[1]);
    const { builtinModules } = await import('node:module');
    expect(imports.filter(name => !builtinModules.includes(name!.replace(/^node:/, '')))).toEqual([]);
  });

  it('serves the game pages and every file of the built client', async () => {
    const base = `http://127.0.0.1:${port}`;
    for (const page of ['/', '/online.html']) {
      const response = await fetch(base + page);
      expect(response.status, page).toBe(200);
      expect(await response.text(), page).toContain('turenkifight-match-host');
    }
    const client = (await files(join(game, 'app', 'dist'))).filter(name => !name.endsWith('.html'));
    expect(client.some(name => name.endsWith('.js'))).toBe(true);
    for (const name of client) {
      const response = await fetch(`${base}/${name.split('/').map(encodeURIComponent).join('/')}`);
      expect(response.status, name).toBe(200);
      expect((await response.arrayBuffer()).byteLength, name).toBe((await stat(join(game, 'app', 'dist', name))).size);
    }
  });

  it('plays a match against a bot over WebSocket', async () => {
    let playing = false;
    let botMoved = false;
    let botX: number | undefined;
    const errors: string[] = [];
    let seated = false;
    const session = await openNodeSession({
      url: `ws://127.0.0.1:${port}`,
      handlers: {
        onJoinResult: result => { seated = result.accepted; },
        onError: error => errors.push(error.code),
        onSnapshot: snapshot => {
          if (snapshot.state.phase !== 'fighting') return;
          playing = true;
          const bot = snapshot.state.fighters.find(fighter => fighter.id === 'P2');
          botX ??= bot?.x;
          if (bot !== undefined && bot.x !== botX) botMoved = true;
        },
      },
    });
    try {
      session.client.joinAnySlot(undefined,
        { mode: 'score-brawl', arena: 'station', playerCount: 2, durationMinutes: 1, botCount: 1 });
      await waitFor('a seat', () => seated);
      session.client.ready();
      session.client.startMatch();
      await waitFor('the fight and a moving bot', () => playing && botMoved);
      expect(errors).toEqual([]);
    } finally {
      session.close();
    }
  });

  it('stops on "quit" and leaves the port free', async () => {
    const exited = new Promise<number | null>(done => host.once('exit', done));
    host.stdin.write('quit\r\n');
    await waitFor('the server to close', () => stderr.includes('lan host: closed'));
    host.stdin.end(); // answers the closing `pause`
    expect(await exited).toBe(0);
    await expect(fetch(`http://127.0.0.1:${port}/`)).rejects.toThrow();
  });
});
