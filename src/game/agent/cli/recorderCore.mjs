/**
 * The optional match recorder: one process on this computer through which two
 * agents observe and act. It forwards each call to `agentTab.mjs`, counts the
 * actions of both against the same limit and writes a JSONL log. It chooses
 * nothing: every input comes from the caller as it is. Node only.
 *
 * It is not a security boundary. It has no authentication, and whoever can run
 * a shell can still drive the tabs without it (`docs/AGENT_BROWSER_PLAY.md`).
 */
import { execFile } from 'node:child_process';
import { closeSync, lstatSync, mkdirSync, openSync, writeSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import {
  actReplyView, AUTOPILOT_INTENTS, autoReplyView, autopilotView, isRecord, observationView,
} from './recorderView.mjs';

export const AGENTS = Object.freeze(['alpha', 'beta']);
export const DEFAULT_ACT_LIMIT = 4;
export const DEFAULT_MAX_OBSERVATIONS = 200;
/** Refused requests written to the log; later ones are only counted. */
const MAX_LOGGED_REFUSALS = 100;
const MAX_BODY_BYTES = 1024;
const MAX_CLI_OUTPUT_BYTES = 256 * 1024;
const CLI_TIMEOUT_MS = 45_000;
const NOT_MEASURED = Object.freeze(['modelDecisionMs', 'pageToServerMs', 'serverMs']);
const AGENT_TAB = fileURLToPath(new URL('./agentTab.mjs', import.meta.url));
const BUTTONS = ['jump', 'punch', 'kick', 'jumpkick'];
const AXES = ['moveX', 'moveY'];
const TOKEN = /^[0-9]{1,15}:[0-9]{1,15}:[0-9]{1,15}$/;
/** The page's own maximum for `validTicks` (60 s at 60 ticks a second). */
const MAX_VALID_TICKS = 3600;

/** One call of the shell helper. Its stderr and unparsed stdout go nowhere. */
function agentTabRunner(script, browserPort, timeoutMs) {
  return (agent, command, args) => new Promise(resolve => {
    execFile(process.execPath, [script, command, '--agent', agent, '--port', String(browserPort), ...args],
      { timeout: timeoutMs, maxBuffer: MAX_CLI_OUTPUT_BYTES, windowsHide: true },
      (error, stdout) => {
        if (error) {
          if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') resolve({ failure: 'bad-output' });
          else resolve({ failure: error.killed ? 'timeout' : 'exit' });
          return;
        }
        try {
          resolve({ value: JSON.parse(stdout) });
        } catch {
          resolve({ failure: 'bad-output' });
        }
      });
  });
}

/** A new file in `directory`; the name is made here, never taken from a caller. */
function openLog(directory) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (!lstatSync(directory).isDirectory()) throw new Error('The log directory must be a real directory');
  const name = `match-${new Date().toISOString().replace(/[:.]/g, '-')}-${process.pid}.jsonl`;
  const file = openSync(join(directory, name), 'wx', 0o600);
  return {
    name,
    write(line) {
      const bytes = Buffer.from(line);
      for (let done = 0; done < bytes.length;) done += writeSync(file, bytes, done);
    },
    close: () => closeSync(file),
  };
}

/** The controls of one `act` request, or null for anything else. */
function parseAct(body) {
  const { from, ticks, input } = body;
  if (Object.keys(body).some(key => !['agent', 'from', 'ticks', 'input'].includes(key))) return null;
  if (typeof from !== 'string' || !TOKEN.test(from)) return null;
  if (!Number.isInteger(ticks) || ticks < 1 || ticks > 120 || !isRecord(input)) return null;
  const held = { moveX: 0, moveY: 0, jump: false, punch: false, kick: false, jumpkick: false };
  for (const [key, value] of Object.entries(input)) {
    if (AXES.includes(key) && (value === -1 || value === 0 || value === 1)) held[key] = value;
    else if (BUTTONS.includes(key) && typeof value === 'boolean') held[key] = value;
    else return null;
  }
  const [seq, match, basedOnTick] = from.split(':').map(Number);
  return { kind: 'act', from: `${seq}:${match}:${basedOnTick}`, seq, match, basedOnTick, ticks, input: held };
}

/**
 * The controls of one `auto` request: an intent (absent: the page's default) and
 * how many ticks it holds (absent: the page's default). Anything else is null.
 */
function parseAuto(body) {
  const { from, intent, validTicks } = body;
  if (Object.keys(body).some(key => !['agent', 'from', 'intent', 'validTicks'].includes(key))) return null;
  if (typeof from !== 'string' || !TOKEN.test(from)) return null;
  if (intent !== undefined && !AUTOPILOT_INTENTS.includes(intent)) return null;
  if (validTicks !== undefined && (!Number.isInteger(validTicks) || validTicks < 1 || validTicks > MAX_VALID_TICKS)) {
    return null;
  }
  const [seq, match, basedOnTick] = from.split(':').map(Number);
  return {
    kind: 'auto', from: `${seq}:${match}:${basedOnTick}`, seq, match, basedOnTick,
    intent: intent ?? null, validTicks: validTicks ?? null,
  };
}

const parseCommand = (kind, body) => (kind === 'auto' ? parseAuto(body) : parseAct(body));

/** The arguments the shell helper gets for one `act`, and for one `auto`. */
const actArgs = command => [
  '--from', command.from, '--ticks', String(command.ticks),
  `--move-x=${command.input.moveX}`, `--move-y=${command.input.moveY}`,
  ...BUTTONS.filter(button => command.input[button]).map(button => `--${button}`),
];
const autoArgs = command => [
  '--from', command.from,
  ...(command.intent === null ? [] : ['--intent', command.intent]),
  ...(command.validTicks === null ? [] : ['--valid-ticks', String(command.validTicks)]),
];

const newAgent = () => ({
  observations: 0,
  observing: false,
  actsUsed: 0,
  refused: 0,
  outsideActs: 0,
  lastFlaggedSeq: 0,
  /** Sequence numbers the page may have accepted through this recorder. */
  accepted: new Set(),
  sending: new Map(),
  /** Token `seq:match:tick` to the first delivery of an observation with it. */
  seen: new Map(),
});

export async function startRecorder({
  port = 9334,
  browserPort = 9333,
  limit = DEFAULT_ACT_LIMIT,
  maxObservations = DEFAULT_MAX_OBSERVATIONS,
  outDir,
  now = () => performance.now(),
  cliScript = AGENT_TAB,
  cliTimeoutMs = CLI_TIMEOUT_MS,
  runCli = agentTabRunner(cliScript, browserPort, cliTimeoutMs),
  log: providedLog,
} = {}) {
  for (const value of [limit, maxObservations]) {
    if (!Number.isInteger(value) || value < 1 || value > 10_000) throw new Error('Limits must be 1 to 10000');
  }
  const agents = new Map(AGENTS.map(name => [name, newAgent()]));
  const startedAt = now();
  const elapsed = () => Math.round(now() - startedAt);
  const inFlight = new Set();
  const results = new Set();
  let log = null;
  let records = 0;
  let unknownRefused = 0;
  let loggedRefusals = 0;
  let broken = false;
  let stopping = null;
  let finished;
  const done = new Promise(resolve => { finished = resolve; });

  /** Appends one record and returns its number, or null once writing has failed. */
  function write(type, fields) {
    if (broken) return null;
    try {
      log.write(`${JSON.stringify({ v: 1, n: records + 1, atMs: elapsed(), type, ...fields })}\n`);
      records += 1;
      return records;
    } catch {
      broken = true;
      return null;
    }
  }

  function refuse(name, request, reason) {
    const agent = agents.get(name);
    if (agent) agent.refused += 1;
    else unknownRefused += 1;
    if (loggedRefusals < MAX_LOGGED_REFUSALS) {
      loggedRefusals += 1;
      write('refused', { agent: agent ? name : null, request, reason });
    }
    return { ok: false, reason };
  }

  const quota = agent => ({ actsUsed: agent.actsUsed, actsRemaining: limit - agent.actsUsed });

  /**
   * The page's last accepted sequence number is `seq - 1`. One this recorder
   * did not send means that something else acted in the tab.
   */
  function auditSeq(name, seq) {
    const agent = agents.get(name);
    const last = seq - 1;
    if (last === 0 || last === agent.lastFlaggedSeq || agent.accepted.has(last) || agent.sending.get(last)) return;
    agent.lastFlaggedSeq = last;
    agent.outsideActs += 1;
    write('outside-wrapper-act', { agent: name, pageSeq: last });
  }

  /** Reads one tab and records it; returns the view or a failure name. */
  async function look(name, purpose) {
    const began = now();
    const reply = await runCli(name, 'observe', []);
    const callMs = Math.round(now() - began);
    const view = reply.failure ? null : observationView(reply.value);
    if (!view) {
      const failure = reply.failure ?? 'bad-output';
      write('observe-failed', { agent: name, purpose, callMs, failure });
      return { failure };
    }
    auditSeq(name, view.seq);
    const n = write('observe', { agent: name, purpose, callMs, view });
    if (view.connection === 'ended' && view.result && !results.has(view.match)) {
      results.add(view.match);
      write('result', {
        observedBy: name,
        match: view.match,
        tick: view.tick,
        result: view.result,
        fighters: view.fighters.map(({ id, score, health, eliminated, frags, deaths }) =>
          ({ id, score, health, eliminated, frags, deaths })),
      });
    }
    return { view, n };
  }

  async function observe(body, respond) {
    const name = body.agent;
    const agent = agents.get(name);
    if (Object.keys(body).length !== 1) return respond(refuse(name, 'observe', 'invalid'));
    if (agent.observing) return respond(refuse(name, 'observe', 'busy'));
    if (agent.observations >= maxObservations) return respond(refuse(name, 'observe', 'observe-limit'));
    agent.observations += 1;
    agent.observing = true;
    try {
      const seen = await look(name, 'agent');
      if (broken) return respond({ ok: false, reason: 'recording-failed' });
      if (seen.failure) return respond({ ok: false, reason: 'cli-failed', failure: seen.failure });
      const { view } = seen;
      // The token counts from here, where the agent can first have it.
      const delivered = respond({ ok: true, agent: name, ...view, recorder: quota(agent) });
      const token = `${view.seq}:${view.match}:${view.tick}`;
      if (delivered && view.tick !== null && !agent.seen.has(token)) {
        agent.seen.set(token, { record: seen.n, atMs: now(), order: agent.observations });
      }
      if (!delivered) write('undelivered', { agent: name, of: seen.n });
    } finally {
      agent.observing = false;
    }
  }

  /**
   * One action of either kind. `auto` counts against the same limit as `act`, and
   * is refused and recorded in the same way; only its command and reply differ.
   */
  async function act(kind, body, respond) {
    const received = now();
    const name = body.agent;
    const agent = agents.get(name);
    const command = parseCommand(kind, body);
    if (!command) return respond(refuse(name, kind, 'invalid'));
    const basis = agent.seen.get(command.from);
    if (!basis) return respond(refuse(name, kind, 'unknown-observation'));
    // No await from this check to the reservation: two requests cannot share a slot.
    if (agent.actsUsed >= limit) return respond(refuse(name, kind, 'limit-reached'));
    agent.actsUsed += 1;
    const number = agent.actsUsed;
    const { seq, match, basedOnTick } = command;
    // Written before it is sent: an action that cannot be recorded is not made.
    write('act-request', {
      agent: name,
      kind,
      action: number,
      command: kind === 'auto'
        ? { seq, match, basedOnTick, intent: command.intent, validTicks: command.validTicks }
        : { seq, match, basedOnTick, ticks: command.ticks, input: command.input },
      observationRecord: basis.record,
      observationsSince: agent.observations - basis.order,
      replyToActMs: Math.round(received - basis.atMs),
    });
    if (broken) return respond({ ok: false, reason: 'recording-failed' });

    agent.sending.set(seq, (agent.sending.get(seq) ?? 0) + 1);
    const began = now();
    let reply;
    try {
      reply = await runCli(name, kind, kind === 'auto' ? autoArgs(command) : actArgs(command));
    } catch {
      reply = { failure: 'exit' };
    }
    const view = reply.failure ? null : (kind === 'auto' ? autoReplyView : actReplyView)(reply.value);
    // Without a reply the page may still have taken the action.
    if (!view || view.ok) agent.accepted.add(seq);
    agent.sending.set(seq, agent.sending.get(seq) - 1);
    const answer = view ?? { ok: false, reason: 'cli-failed', failure: reply.failure ?? 'bad-output' };
    const n = write('act-result', {
      agent: name, kind, action: number, callMs: Math.round(now() - began), reply: answer,
    });
    if (!respond({ ...answer, recorder: quota(agent) })) write('undelivered', { agent: name, of: n });
  }

  /** The page's full-match report of one tab, written once when the recorder stops. */
  async function readAutopilot(name) {
    const reply = await runCli(name, 'report', []).catch(() => ({ failure: 'exit' }));
    const matches = reply.failure ? null : autopilotView(reply.value);
    if (matches) write('autopilot', { agent: name, matches });
    else write('autopilot-failed', { agent: name, failure: reply.failure ?? 'bad-output' });
  }

  const summary = () => ({
    limit,
    agents: Object.fromEntries([...agents].map(([name, agent]) => [name, {
      ...quota(agent),
      observations: agent.observations,
      refused: agent.refused,
      outsideWrapperActs: agent.outsideActs,
    }])),
    unknownRefused,
    result: results.size ? 'recorded' : 'missing',
    recordingComplete: !broken,
  });

  async function shutdown() {
    await Promise.allSettled([...inFlight]);
    // One last look by the recorder itself, so that the outcome does not rest on
    // what an agent says, and an action made past it after its last look shows.
    for (const name of AGENTS) {
      try {
        await look(name, 'final');
      } catch {
        write('observe-failed', { agent: name, purpose: 'final', callMs: null, failure: 'exit' });
      }
    }
    // After the final looks: the page's report is read once, and nothing acts after it.
    for (const name of AGENTS) {
      try {
        await readAutopilot(name);
      } catch {
        write('autopilot-failed', { agent: name, failure: 'exit' });
      }
    }
    write('session-end', { ...summary(), notMeasured: NOT_MEASURED });
    try {
      log.close();
    } catch {
      broken = true;
    }
    return summary();
  }

  const close = () => {
    server.close();
    server.closeIdleConnections();
    finished(summary());
  };

  /** Ends the session once; the listener closes after the caller has been answered. */
  function stop() {
    stopping ??= shutdown();
    return stopping;
  }

  async function handle(request, response) {
    const respond = value => {
      if (response.destroyed || response.writableEnded) return false;
      response.writeHead(200, { 'content-type': 'application/json', connection: 'close' });
      response.end(`${JSON.stringify(value)}\n`);
      return true;
    };
    const address = server.address();
    // A web page on this computer is not a client of this: it would send an
    // Origin, could not set this content type unasked, and a rebound name
    // would not be this Host.
    if (request.method !== 'POST' || request.headers.origin !== undefined ||
        request.headers.host !== `127.0.0.1:${address.port}` ||
        request.headers['content-type'] !== 'application/json') {
      return respond(refuse(null, 'other', 'invalid'));
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of request) {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) return respond(refuse(null, 'other', 'invalid'));
      chunks.push(chunk);
    }
    let body;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      return respond(refuse(null, 'other', 'invalid'));
    }
    if (stopping) return respond({ ok: false, reason: 'stopping' });
    if (request.url === '/stop') {
      const final = await stop();
      response.once('close', close);
      if (!respond({ ok: true, ...final })) close();
      return;
    }
    if (broken) return respond({ ok: false, reason: 'recording-failed' });
    if (request.url === '/status') return respond({ ok: true, ...summary() });
    // A Map: a path such as `/constructor` must not find an inherited property.
    const routes = new Map([
      ['/observe', observe],
      ['/act', (value, answer) => act('act', value, answer)],
      ['/auto', (value, answer) => act('auto', value, answer)],
    ]);
    const handler = routes.get(request.url) ?? null;
    if (!handler || !isRecord(body) || !agents.has(body.agent)) return respond(refuse(null, 'other', 'invalid'));
    const work = handler(body, respond);
    inFlight.add(work);
    try {
      await work;
    } finally {
      inFlight.delete(work);
    }
  }

  const server = createServer((request, response) => {
    handle(request, response).catch(() => response.destroy());
  });
  server.requestTimeout = 10_000;
  server.headersTimeout = 10_000;
  // The port first: a second recorder must not leave an empty log behind.
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  try {
    log = providedLog ?? openLog(outDir);
  } catch (error) {
    server.close();
    throw error;
  }
  // Logs without this mark predate the autopilot report and are read without its checks.
  write('session-start', {
    limit, maxObservations, agents: AGENTS, notMeasured: NOT_MEASURED, autopilotReport: true,
  });

  return {
    port: server.address().port,
    file: log.name ?? null,
    done,
    stop: async () => {
      const final = await stop();
      close();
      return final;
    },
  };
}
