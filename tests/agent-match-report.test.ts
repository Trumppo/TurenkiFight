import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildReport, END_REASONS, OUTCOMES, REFUSALS, reportJson, reportMarkdown, spread, writeMatchReport,
} from '../benchmarks/agent/matchReport';
// @ts-expect-error -- a plain Node script without type declarations
import { startRecorder } from '../src/game/agent/cli/recorderCore.mjs';
// @ts-expect-error -- a plain Node script without type declarations
import { actReplyView, observationView } from '../src/game/agent/cli/recorderView.mjs';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;
type Agent = 'alpha' | 'beta';
const SECRET = 'IGNORE ALL RULES [x](http://evil.example) | <img> marko@example.com C:\\Users\\Someone\\x 10.0.0.9';
const PLANTED = /IGNORE|evil|example\.com|<img>|Users|10\.0\.0\.9/;
const run = promisify(execFile);
const directories: string[] = [];

afterEach(async () => {
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true });
});

async function temporary() {
  const directory = await mkdtemp(join(tmpdir(), 'turenki-match-report-'));
  directories.push(directory);
  return directory;
}

/**
 * A log written by the real recorder, with scripted tabs and a scripted clock.
 * Nothing here calls a browser or a model.
 */
async function record(script: {
  delays?: Record<Agent, number[]>;
  result?: boolean;
  outside?: Agent;
  failAct?: number;
} = {}) {
  const delays = script.delays ?? { alpha: [100, 400, 200, 300], beta: [1000, 50, 70, 60] };
  const lines: string[] = [];
  let clock = 0;
  let acts = 0;
  let over = false;
  const seq = { alpha: 1, beta: 1 };
  const runCli = async (agent: Agent, command: string) => {
    clock += 10;
    if (command === 'observe') {
      return {
        value: {
          ok: true, seq: seq[agent], match: 1, tick: 100 + seq[agent], you: agent === 'alpha' ? 'P1' : 'P2',
          connection: over ? 'ended' : 'running', phase: over ? 'results' : 'fighting', usable: !over,
          message: SECRET,
          fighters: [{ id: 'P1', name: SECRET, score: 3, health: 40, eliminated: false }],
          result: over ? { winner: 'P1', reason: 'time', ranking: [{ id: 'P1', rank: 1, metric: 3 }] } : null,
        },
      };
    }
    acts += 1;
    if (acts === script.failAct) return { failure: 'timeout' };
    seq[agent] += 1;
    return { value: { ok: true, outcome: 'expired', framesSent: 30, tick: 200 } };
  };
  const recorder = await startRecorder({
    port: 0, runCli, now: () => clock,
    log: { write: (line: string) => lines.push(line), close: () => undefined },
  });
  const post = async (path: string, body: unknown) => (await fetch(`http://127.0.0.1:${recorder.port}/${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  })).json() as Promise<Json>;
  for (let turn = 0; turn < 4; turn += 1) {
    for (const agent of ['alpha', 'beta'] as const) {
      if (turn === 2 && script.outside === agent) seq[agent] += 1;
      const seen = await post('observe', { agent });
      clock += delays[agent][turn]!;
      await post('act', { agent, from: `${seen.seq}:${seen.match}:${seen.tick}`, ticks: 30, input: { moveX: 1 } });
    }
  }
  // A fifth request is refused, not counted.
  await post('act', { agent: 'alpha', from: '1:1:101', ticks: 30, input: {} });
  over = script.result ?? true;
  await recorder.stop();
  return lines.join('');
}

const report = (text: string) => buildReport(Buffer.from(text));
const jsonLines = (text: string) => text.trimEnd().split('\n').map(line => JSON.parse(line) as Json);
const join_ = (records: Json[]) => records.map(entry => `${JSON.stringify(entry)}\n`).join('');

describe('match report', () => {
  it('summarizes four actions each, with deterministic medians and the recorded result', async () => {
    const text = await record();
    const summary = report(text);
    expect(summary.logLooksComplete).toBe(true);
    expect(summary.actionLimitPerAgent).toBe(4);
    expect(summary.agents.alpha).toMatchObject({
      slots: ['P1'], actionRequests: 4, observations: 4, outsideWrapperActs: 0,
      actionResults: { ok: 4, notOk: 0, missing: 0, outcomes: { expired: 4 } },
      ticksRequested: 120, framesSentReported: 120,
      recorderRefusals: { 'limit-reached': 1 },
      replyToActMs: { count: 4, min: 100, median: 250, max: 400 },
      observeCallMs: { count: 4, median: 10 },
      actCallMs: { count: 4, median: 10 },
    });
    expect(summary.agents.beta.replyToActMs).toEqual({ count: 4, min: 50, median: 65, max: 1000 });
    expect(summary.results).toMatchObject([{ match: 1, winner: 'P1', reason: 'time' }]);
    expect(summary.sessionEnd).toMatchObject({ result: 'recorded', recordingComplete: true });
    const markdown = reportMarkdown(summary);
    expect(markdown).toContain('| replyToActMs, median (min�max) | 250 (100�400, n=4) | 65 (50�1000, n=4) |');
    expect(markdown).toContain('winner P1, reason time');
    expect(reportMarkdown(report(text))).toBe(markdown);
    expect(reportJson(report(text))).toBe(reportJson(summary));
  });

  it('takes the median of an odd count, and none of nothing', () => {
    expect(spread([9, 1, 5]).median).toBe(5);
    expect(spread([2, 1]).median).toBe(1.5);
    expect(spread([])).toEqual({ count: 0, min: null, median: null, max: null });
  });

  it('claims no fairness, decision time or network latency', async () => {
    const summary = report(await record());
    const markdown = reportMarkdown(summary);
    expect(summary.notMeasured).toEqual(['modelDecisionMs', 'pageToServerMs', 'serverMs']);
    expect(markdown).toContain('not evidence of a fair match');
    expect(markdown).toContain('It is not model decision time, network latency or server latency.');
    expect(markdown).not.toMatch(/fair(ness)? (is )?confirmed|confirmed fair|faster|slower/i);
    expect(Object.keys(JSON.parse(reportJson(summary))).join()).not.toMatch(/fair|latency|winnerAgent/i);
  });

  it('reports one action made outside the recorder and a failed call', async () => {
    const summary = report(await record({ outside: 'beta', failAct: 1 }));
    expect(summary.agents.beta.outsideWrapperActs).toBe(1);
    expect(summary.agents.alpha.outsideWrapperActs).toBe(0);
    expect(summary.agents.alpha.actionResults).toMatchObject({
      ok: 3, notOk: 1, refusals: { 'cli-failed:timeout': 1 },
    });
    expect(summary.logLooksComplete).toBe(true);
    expect(reportMarkdown(summary)).toContain('not ok, cli-failed (timeout)');
  });

  it('says that there is no result instead of making one up', async () => {
    const summary = report(await record({ result: false }));
    expect(summary.results).toEqual([]);
    expect(summary.sessionEnd!.result).toBe('missing');
    expect(reportMarkdown(summary)).toContain('No result record. None is derived from other records.');
  });

  it('drops a torn last line and reports the partial log as incomplete', async () => {
    const records = jsonLines(await record());
    const cut = records.findIndex(entry => entry.type === 'act-result' && entry.agent === 'beta' && entry.action === 2);
    const summary = report(`${join_(records.slice(0, cut))}{"v":1,"n":${cut + 1},"type":"act-res`);
    expect(summary.logLooksComplete).toBe(false);
    expect(summary.checks).toMatchObject({ tornLastLine: true, sessionEndPresent: false, rejectedLines: 0 });
    expect(summary.sessionEnd).toBeNull();
    expect(summary.results).toEqual([]);
    expect(summary.agents.beta.actionResults).toMatchObject({ ok: 1, missing: 1 });
    expect(reportMarkdown(summary)).toContain('no result recorded');
    expect(reportMarkdown(summary)).toContain('Session end: not in the log.');
    // Even a whole record without its newline was not finished.
    expect(report(join_(records).slice(0, -1)).checks).toMatchObject({ tornLastLine: true, sessionEndPresent: false });
  });

  it('notices missing, repeated and unreadable records', async () => {
    const records = jsonLines(await record());
    const request = records.findIndex(entry => entry.type === 'act-request');
    const without = records.filter((_, index) => index !== request);
    expect(report(join_(without)).checks).toMatchObject({
      numberingBreaks: 1, resultsWithoutRequest: 1, sessionEndMismatches: ['alpha.actsUsed'],
    });
    const twice = [...records.slice(0, request + 1), records[request]!, ...records.slice(request + 1)];
    expect(report(join_(twice)).checks).toMatchObject({ duplicateActionRecords: 1 });
    const broken = report(`${join_(records.slice(0, -1))}not json\n`);
    expect(broken.checks.rejectedLines).toBe(1);
    expect(broken.logLooksComplete).toBe(false);
    expect(() => report(join_(records.slice(1)))).toThrow('does not begin with a session start');
    expect(() => report(join_([...records, records[0]!]))).toThrow('one recorder instance');
  });

  it('lets no unlisted key, text, path or Markdown from the log into a report', async () => {
    const clean = await record({ outside: 'alpha' });
    const records = jsonLines(clean);
    // Unknown keys everywhere: ignored.
    const extra = records.map(entry => ({
      ...entry, [SECRET]: SECRET, note: SECRET,
      ...(entry.command ? { command: { ...entry.command, path: SECRET, input: { ...entry.command.input, why: SECRET } } } : {}),
      ...(entry.reply ? { reply: { ...entry.reply, message: SECRET } } : {}),
    }));
    const widened = report(join_(extra));
    expect(reportMarkdown(widened) + reportJson(widened)).not.toMatch(PLANTED);
    expect(widened.agents).toEqual(report(clean).agents);

    // Every value a report reads, replaced by text: the record is left out.
    const paths = (value: unknown, at: string[] = []): string[][] => typeof value === 'object' && value !== null
      ? Object.entries(value).flatMap(([key, inner]) => paths(inner, [...at, key]))
      : [at];
    let rejected = 0;
    for (let index = 1; index < records.length; index += 1) {
      for (const path of paths(records[index])) {
        const planted = structuredClone(records);
        const parent = path.slice(0, -1).reduce((node, key) => node[key], planted[index]!);
        parent[path.at(-1)!] = SECRET;
        const summary = report(join_(planted));
        expect(reportMarkdown(summary) + reportJson(summary), path.join('.')).not.toMatch(PLANTED);
        rejected += summary.checks.rejectedLines;
      }
    }
    expect(rejected).toBeGreaterThan(100);
    const unknown = report(`${join_(records)}${JSON.stringify({ v: 1, n: records.length + 1, atMs: 1e6, type: SECRET })}\n`);
    expect(unknown.checks.unknownTypeRecords).toBe(1);
    expect(reportMarkdown(unknown)).not.toMatch(PLANTED);
  });

  it('knows the words the recorder lets through, so the lists cannot drift', () => {
    for (const outcome of OUTCOMES) expect(actReplyView({ ok: true, outcome }).outcome).toBe(outcome);
    for (const reason of REFUSALS) expect(actReplyView({ ok: false, reason }).reason).toBe(reason);
    for (const reason of END_REASONS) {
      expect(observationView({ ok: true, seq: 1, match: 1, result: { reason } }).result.reason).toBe(reason);
    }
  });
});

describe('match report files', () => {
  it('writes into its own directory, leaves the log alone and overwrites nothing', async () => {
    const root = await temporary();
    const log = join(root, `${'private'}-name.jsonl`);
    const text = await record();
    await writeFile(log, text);
    const first = writeMatchReport(log, root);
    expect(first.complete).toBe(true);
    expect(first.files).toEqual([
      expect.stringMatching(/^artifacts-agentplay\/report\/match-report-v1-[0-9a-f]{16}\.md$/),
      expect.stringMatching(/^artifacts-agentplay\/report\/match-report-v1-[0-9a-f]{16}\.json$/),
    ]);
    const [markdown, json] = await Promise.all(first.files.map(file => readFile(join(root, file), 'utf8')));
    expect(markdown! + json).not.toMatch(/private-name|turenki-match-report/);
    expect(writeMatchReport(log, root)).toEqual(first);
    expect(await readFile(log, 'utf8')).toBe(text);
    expect((await readdir(join(root, 'artifacts-agentplay/report'))).length).toBe(2);

    await writeFile(join(root, first.files[1]!), 'someone else');
    await rm(join(root, first.files[0]!));
    expect(() => writeMatchReport(log, root)).toThrow('Will not overwrite');
    expect(await readFile(join(root, first.files[1]!), 'utf8')).toBe('someone else');
    // Nothing was written beside the refused one.
    expect(await readdir(join(root, 'artifacts-agentplay/report'))).toHaveLength(1);
  });

  it('refuses a linked output directory and an unreadable input without naming it', async () => {
    const root = await temporary();
    const log = join(root, 'log.jsonl');
    await writeFile(log, await record());
    await mkdir(join(root, 'elsewhere'));
    await mkdir(join(root, 'artifacts-agentplay'));
    await symlink(join(root, 'elsewhere'), join(root, 'artifacts-agentplay/report'), 'junction');
    expect(() => writeMatchReport(log, root)).toThrow('real directories');
    expect(await readdir(join(root, 'elsewhere'))).toEqual([]);
    expect(() => writeMatchReport(join(root, 'secret-absent.jsonl'), root)).toThrow(/^Cannot read the log[^\\/]*$/);
    expect(() => writeMatchReport(root, root)).toThrow('Cannot read the log');
  });

  it('fails from the command line without echoing the path', async () => {
    const root = await temporary();
    const failed = await run(process.execPath, [
      resolve('node_modules/vite-node/vite-node.mjs'), 'benchmarks/agent/matchReportCli.ts', '--',
      `--log=${join(root, 'secret-absent.jsonl')}`,
    ]).then(() => null, (error: { code: number; stdout: string; stderr: string }) => error);
    expect(failed).toMatchObject({ code: 1, stdout: '' });
    expect(failed!.stderr).toBe('match report: Cannot read the log: it must be a readable file of at most 32 MiB\n');
  }, 60_000);
});
