/**
 * Shell access to agent tabs in one shared Chromium, so that agents which can
 * only run commands can each play their own tab. Usage is in
 * `docs/AGENT_BROWSER_PLAY.md`. Node only; the game never imports this file.
 *
 * A call talks DevTools Protocol to its own tab alone. Attaching a whole
 * automation client to every tab of a running game took tens of seconds.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    agent: { type: 'string' },
    port: { type: 'string', default: '9333' },
    headless: { type: 'boolean', default: false },
    page: { type: 'string', default: 'http://127.0.0.1:5173/online.html' },
    server: { type: 'string', default: 'ws://127.0.0.1:8787' },
    player: { type: 'string' },
    room: { type: 'string' },
    players: { type: 'string', default: '2' },
    from: { type: 'string' },
    ticks: { type: 'string', default: '30' },
    'move-x': { type: 'string', default: '0' },
    'move-y': { type: 'string', default: '0' },
    jump: { type: 'boolean', default: false },
    punch: { type: 'boolean', default: false },
    kick: { type: 'boolean', default: false },
    jumpkick: { type: 'boolean', default: false },
  },
});

const command = positionals[0];
const print = value => console.log(JSON.stringify(value));
const debugUrl = `http://127.0.0.1:${values.port}`;
const CALL_TIMEOUT_MS = 30_000;

function fail(message) {
  console.error(message);
  process.exit(1);
}

/** The browser everyone shares; it runs until closed or interrupted. */
async function runBrowser() {
  const { chromium } = await import('@playwright/test');
  const profile = await mkdtemp(join(tmpdir(), 'turenki-agent-browser-'));
  const context = await chromium.launchPersistentContext(profile, {
    headless: values.headless,
    viewport: values.headless ? { width: 800, height: 600 } : null,
    args: [
      // Loopback only. Anything on this computer can drive the browser through it.
      `--remote-debugging-port=${values.port}`,
      // A tab behind another must keep playing.
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
    ],
  });
  print({ ready: true, cdp: debugUrl });
  const close = () => void context.close();
  process.once('SIGINT', close);
  process.once('SIGTERM', close);
  await new Promise(resolve => context.once('close', resolve));
  await rm(profile, { recursive: true, force: true }).catch(() => undefined);
}

async function tabsOf(agent) {
  const response = await fetch(`${debugUrl}/json/list`).catch(() => fail(`No shared browser at ${debugUrl}`));
  return (await response.json()).filter(target => target.type === 'page' &&
    new URL(target.url).searchParams.get('agent') === agent);
}

async function ownTab() {
  const tabs = await tabsOf(values.agent);
  if (tabs.length !== 1) fail(`Expected one tab for agent ${values.agent}, found ${tabs.length}`);
  return tabs[0];
}

/** Runs one expression in the tab and returns its value; promises are awaited. */
async function evaluate(tab, expression) {
  const socket = new WebSocket(tab.webSocketDebuggerUrl);
  try {
    return await new Promise((resolve, reject) => {
      setTimeout(() => reject(new Error('The tab did not answer')), CALL_TIMEOUT_MS).unref();
      socket.onerror = () => reject(new Error('Lost the tab'));
      socket.onclose = () => reject(new Error('The tab closed'));
      socket.onopen = () => socket.send(JSON.stringify({
        id: 1, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true },
      }));
      socket.onmessage = event => {
        const reply = JSON.parse(event.data);
        if (reply.id !== 1) return;
        const thrown = reply.error?.message ?? reply.result.exceptionDetails?.exception?.description;
        if (thrown) reject(new Error(thrown));
        else resolve(reply.result.result.value);
      };
    });
  } finally {
    socket.onclose = null;
    socket.close();
  }
}

/** Polls the tab until the expression is true. */
async function until(tab, expression) {
  const deadline = Date.now() + CALL_TIMEOUT_MS;
  while (!await evaluate(tab, expression).catch(() => false)) {
    if (Date.now() > deadline) fail(`Timed out waiting for: ${expression}`);
    await new Promise(resolve => setTimeout(resolve, 100));
  }
}

const call = async (method, ...args) => evaluate(await ownTab(),
  `window.__turenkiAgent.${method}(${args.map(arg => JSON.stringify(arg)).join(', ')})`);

const commands = {
  async open() {
    if ((await tabsOf(values.agent)).length) fail(`Agent ${values.agent} already has a tab`);
    const url = new URL(values.page);
    url.searchParams.set('agent', values.agent);
    url.searchParams.set('server', values.server);
    // With a slot the page joins at once; without one it shows the room form.
    if (values.player) url.searchParams.set('player', values.player);
    if (values.room) url.searchParams.set('room', values.room);
    const response = await fetch(`${debugUrl}/json/new?${encodeURIComponent(url.href)}`, { method: 'PUT' });
    if (!response.ok) fail(`Could not open a tab: ${response.status}`);
    const tab = await response.json();
    await until(tab, 'window.__turenkiAgent !== undefined');
    print({ ok: true, url: url.href });
  },
  async create() {
    const tab = await ownTab();
    await evaluate(tab, `{
      const players = document.querySelector('#room-player-count');
      players.value = ${JSON.stringify(values.players)};
      players.dispatchEvent(new Event('change', { bubbles: true }));
      document.querySelector('#online-connect').click();
    }`);
    await until(tab, `window.__turenkiAgent.observe(${JSON.stringify(values.agent)}).connection !== 'idle'`);
    print({ ok: true });
  },
  async observe() {
    print(await call('observe', values.agent));
  },
  async start() {
    print(await call('pressStart', values.agent));
  },
  async release() {
    print(await call('release', values.agent));
  },
  async act() {
    const [seq, match, basedOnTick] = (values.from ?? '').split(':').map(Number);
    if ([seq, match, basedOnTick].some(value => !Number.isInteger(value))) {
      fail('--from SEQ:MATCH:TICK is required: take seq, match and tick from observe');
    }
    const input = {
      moveX: Number(values['move-x']),
      moveY: Number(values['move-y']),
      jump: values.jump,
      punch: values.punch,
      kick: values.kick,
      jumpkick: values.jumpkick,
    };
    print(await call('act', values.agent, { seq, match, basedOnTick, ticks: Number(values.ticks), input }));
  },
};

if (command === 'browser') {
  await runBrowser();
} else {
  if (!Object.hasOwn(commands, command ?? '')) {
    fail(`Usage: agentTab.mjs browser|${Object.keys(commands).join('|')} --agent NAME`);
  }
  if (!values.agent) fail('--agent NAME is required');
  await commands[command]();
}
