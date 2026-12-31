/**
 * Shell entry of the match recorder; usage is in `docs/AGENT_BROWSER_PLAY.md`.
 *
 * `serve` starts it. The other commands only ask a running recorder: without
 * one they fail, and never drive a tab themselves.
 */
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { DEFAULT_ACT_LIMIT, startRecorder } from './recorderCore.mjs';

const REPLY_TIMEOUT_MS = 90_000;
const LOG_DIRECTORY = 'artifacts-agentplay';
const print = value => console.log(JSON.stringify(value));

function fail(value) {
  print(value);
  process.exit(1);
}

let parsed;
try {
  parsed = parseArgs({
    allowPositionals: true,
    options: {
      agent: { type: 'string' },
      port: { type: 'string', default: '9334' },
      'browser-port': { type: 'string', default: '9333' },
      limit: { type: 'string', default: String(DEFAULT_ACT_LIMIT) },
      from: { type: 'string' },
      ticks: { type: 'string', default: '30' },
      'move-x': { type: 'string', default: '0' },
      'move-y': { type: 'string', default: '0' },
      jump: { type: 'boolean', default: false },
      punch: { type: 'boolean', default: false },
      kick: { type: 'boolean', default: false },
      jumpkick: { type: 'boolean', default: false },
      intent: { type: 'string' },
      'valid-ticks': { type: 'string' },
    },
  });
} catch {
  fail({ ok: false, reason: 'invalid' });
}
const { positionals, values } = parsed;
const command = positionals[0];
const port = Number(values.port);
if (positionals.length !== 1 || !['serve', 'observe', 'act', 'auto', 'status', 'stop'].includes(command) ||
    !Number.isInteger(port) || port < 1 || port > 65_535) {
  fail({ ok: false, reason: 'invalid' });
}

async function serve() {
  const browserPort = Number(values['browser-port']);
  if (!Number.isInteger(browserPort) || browserPort < 1 || browserPort > 65_535) fail({ ok: false, reason: 'invalid' });
  let recorder;
  try {
    recorder = await startRecorder({
      port, browserPort, limit: Number(values.limit), outDir: join(process.cwd(), LOG_DIRECTORY),
    });
  } catch (error) {
    console.error(`The recorder did not start: ${error.message}`);
    process.exit(1);
  }
  const interrupt = () => void recorder.stop();
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', interrupt);
  print({ ready: true, port: recorder.port, limit: Number(values.limit), log: `${LOG_DIRECTORY}/${recorder.file}` });
  const final = await recorder.done;
  print({ stopped: true, ...final });
  process.exitCode = final.recordingComplete ? 0 : 1;
}

async function ask() {
  const body = {};
  if (command === 'observe' || command === 'act' || command === 'auto') body.agent = values.agent;
  if (command === 'act') {
    body.from = values.from;
    body.ticks = Number(values.ticks);
    body.input = {
      moveX: Number(values['move-x']),
      moveY: Number(values['move-y']),
      jump: values.jump,
      punch: values.punch,
      kick: values.kick,
      jumpkick: values.jumpkick,
    };
  }
  if (command === 'auto') {
    body.from = values.from;
    // Left out when not given: the page then applies its own default.
    if (values.intent !== undefined) body.intent = values.intent;
    if (values['valid-ticks'] !== undefined) body.validTicks = Number(values['valid-ticks']);
  }
  try {
    const response = await fetch(`http://127.0.0.1:${port}/${command}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REPLY_TIMEOUT_MS),
    });
    print(await response.json());
  } catch (error) {
    // A request that was sent but not answered may have been counted.
    print({ ok: false, reason: error?.cause?.code === 'ECONNREFUSED' ? 'recorder-unavailable' : 'no-reply' });
    // Not \process.exit\: on Windows it can abort while a socket is closing.
    process.exitCode = 1;
  }
}

await (command === 'serve' ? serve() : ask());
