/**
 * A bounded bot measurement that is started by hand on a test machine
 * (REMOTE-BOT-BATCH), see `docs/REMOTE_BOT_BATCH.md`. The matches are the ones of
 * `benchmarks/playtest/botReport.ts`; this file only bounds them, stops them and
 * records what was measured. Nothing runs without `--run`.
 *
 * `bot-batch.json` holds what the simulation did and repeats byte for byte for
 * the same commit and matches. `bot-batch-run.json` holds what depends on the
 * machine and the clock. The clock only decides whether another match starts.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import {
  DEFAULT_MAX_TICKS, MAX_SEEDS, measureMatch, REPORT_ARENAS, REPORT_MODES, reportSetups, reportState,
  type MatchMeasurement, type ReportOptions, type ReportSetup,
} from '../playtest/botReport';
import { OUTPUT_ROOT, outputSegments, writeReportFiles } from '../playtest/reportOutput';

export const BATCH_ROOT = `${OUTPUT_ROOT}/remote-batch`;
/** Every seed, mode and arena once. */
export const MAX_BATCH_MATCHES = MAX_SEEDS * REPORT_MODES.length * REPORT_ARENAS.length;
export const DEFAULT_MAX_SECONDS = 120;
export const MAX_SECONDS = 900;
/** A file of this name in the run directory stops the batch before its next match. */
export const STOP_FILE = 'STOP';

export type BatchArguments = {
  run: boolean;
  report: ReportOptions;
  matches: number;
  maxSeconds: number;
  maxTicks: number;
  out: string | null;
  commit: string | null;
};

const whole = (name: string, value: string, min: number, max: number): number => {
  const number = /^\d+$/.test(value) ? Number(value) : Number.NaN;
  if (!Number.isSafeInteger(number) || number < min || number > max) throw new Error(`--${name} is a whole number ${min}-${max}`);
  return number;
};

/** The run directory under `BATCH_ROOT`: one plain name, never a path. */
function runDirectory(name: string): string {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(name)) throw new Error('--out is one name of 1-64 letters, digits, _ or -');
  return outputSegments(`${BATCH_ROOT}/${name}`).join('/');
}

export function parseBatchArguments(argv: readonly string[]): BatchArguments {
  const parsed: BatchArguments = {
    run: false, report: {}, matches: 0, maxSeconds: DEFAULT_MAX_SECONDS, maxTicks: DEFAULT_MAX_TICKS, out: null, commit: null,
  };
  const seen = new Set<string>();
  for (const argument of argv) {
    const [, name, value] = /^--([a-z-]+)(?:=(.*))?$/.exec(argument) ?? [];
    if (!name) throw new Error('Arguments are --run or --name=value');
    if (seen.has(name)) throw new Error(`--${name} given twice`);
    seen.add(name);
    if (name === 'run' && value === undefined) parsed.run = true;
    else if (!value) throw new Error(`Unknown or empty argument: --${name}`);
    // Sorted, so the written config does not depend on the order given; the plan sorts them the same way.
    else if (name === 'seeds') parsed.report.seeds = value.split(',').map(seed => whole('seeds', seed, 0, 0xffffffff)).sort((a, b) => a - b);
    else if (name === 'modes') parsed.report.modes = value.split(',') as ReportOptions['modes'];
    else if (name === 'arenas') parsed.report.arenas = value.split(',') as ReportOptions['arenas'];
    else if (name === 'matches') parsed.matches = whole(name, value, 1, MAX_BATCH_MATCHES);
    else if (name === 'max-seconds') parsed.maxSeconds = whole(name, value, 1, MAX_SECONDS);
    else if (name === 'max-ticks') parsed.maxTicks = whole(name, value, 1, DEFAULT_MAX_TICKS);
    else if (name === 'out') parsed.out = value;
    else if (name === 'commit') {
      if (!/^[0-9a-f]{40}$/.test(value)) throw new Error('--commit is the full 40-character commit id in lower case');
      parsed.commit = value;
    } else throw new Error(`Unknown argument: --${name}`);
  }
  if (!parsed.report.seeds || !parsed.matches) throw new Error('--seeds and --matches are required');
  if (parsed.out !== null) runDirectory(parsed.out);
  if (parsed.run && (parsed.out === null || parsed.commit === null)) throw new Error('--run also needs --out and --commit');
  // Checks the seeds, modes and arenas now, before anything is created.
  reportSetups(parsed.report);
  return parsed;
}

/** What git says about the checkout; null where there is no `.git` to ask. */
export type Checkout = { head: string; clean: boolean };

export function readCheckout(projectRoot: string): Checkout | null {
  // Without its own `.git`, git would answer for a repository further up, so none is asked.
  const gitDir = join(projectRoot, '.git');
  if (!existsSync(gitDir)) return null;
  // An explicit `--git-dir` stops git from searching upwards too: a broken `.git` gets no borrowed answer.
  const git = (...args: string[]) => execFileSync('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', `--git-dir=${gitDir}`, ...args],
    { cwd: projectRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000 }).trim();
  try {
    return { head: git('rev-parse', 'HEAD'), clean: git('status', '--porcelain') === '' };
  } catch {
    // Refused rather than recorded unverified: a `--commit` taken on trust is what the provenance must not hide.
    throw new Error('.git is present but git gives no answer for it; the commit cannot be checked');
  }
}

/** A Ctrl+C that npm passes on as well reaches this process twice at once; repeats this soon after the first are the same press. */
export const REPEATED_SIGNAL_MS = 1000;

/**
 * What a signal means. The first asks for a stop after the match in progress.
 * A repeat within `REPEATED_SIGNAL_MS` of the first changes nothing. A later one
 * forces the exit, and the results not yet written are lost.
 */
export function createSignalHandler(now: () => number): { receive: () => 'stop' | 'ignore' | 'exit'; stopRequested: () => boolean } {
  let first: number | null = null;
  return {
    receive: () => {
      const at = now();
      if (first === null) {
        first = at;
        return 'stop';
      }
      return at - first < REPEATED_SIGNAL_MS ? 'ignore' : 'exit';
    },
    stopRequested: () => first !== null,
  };
}

export type BatchDependencies = {
  projectRoot: string;
  /** Milliseconds from any fixed point; for the time limit and the timing only. */
  now: () => number;
  /** A stop asked for from outside, such as Ctrl+C. */
  stopRequested: () => boolean;
  checkout: (projectRoot: string) => Checkout | null;
  /** Lets the process receive signals between matches. */
  pause: () => Promise<void>;
  print: (text: string) => void;
  lowPriority: boolean;
};

export type StopReason = 'completed' | 'time-limit' | 'stop-requested';
export type BatchMatch = ReportSetup & MatchMeasurement;

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

/** Without `--run` it only says what would be played. Returns the exit code: 2 for a batch stopped early. */
export async function runBatch(argv: readonly string[], dependencies: BatchDependencies): Promise<number> {
  const args = parseBatchArguments(argv);
  const { projectRoot, now, print } = dependencies;
  const planned = reportSetups(args.report).slice(0, args.matches);
  if (!args.run) {
    print(`dry run: ${planned.length} matches, at most ${planned.length * args.maxTicks} ticks, `
      + `time limit ${args.maxSeconds} s; nothing was played or written. Add --run to play.\n`);
    return 0;
  }

  const checkout = dependencies.checkout(projectRoot);
  if (checkout && checkout.head !== args.commit) throw new Error(`--commit is not the checked out commit ${checkout.head}`);
  const version = (JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string }).version;

  // Refuses links on the way; then the run directory itself must be new, so no earlier result is touched.
  const out = runDirectory(args.out!);
  writeReportFiles(projectRoot, BATCH_ROOT, {});
  const directory = join(realpathSync(projectRoot), ...out.split('/'));
  try {
    mkdirSync(directory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    throw new Error(`${out} exists already; give a new --out name`);
  }

  const matches: BatchMatch[] = [];
  const started = now();
  let stopReason: StopReason = 'completed';
  for (const setup of planned) {
    await dependencies.pause();
    if (dependencies.stopRequested() || existsSync(join(directory, STOP_FILE))) stopReason = 'stop-requested';
    else if (now() - started >= args.maxSeconds * 1000) stopReason = 'time-limit';
    if (stopReason !== 'completed') break;
    const { state, ids } = reportState(setup);
    matches.push({ ...setup, ...measureMatch(state, ids, setup.seed, args.maxTicks) });
  }
  const wallSeconds = (now() - started) / 1000;
  const fightingTicks = matches.reduce((total, match) => total + match.fightingTicks, 0);
  const finished = matches.filter(match => match.finished).length;

  writeReportFiles(projectRoot, out, {
    'bot-batch.json': json({
      schemaVersion: 1,
      title: 'TurenkiFight bot batch: bots against bots, headless',
      provenance: {
        commit: args.commit,
        commitVerifiedByGit: checkout !== null,
        workingTreeClean: checkout?.clean ?? null,
        packageVersion: version,
      },
      config: { ...args.report, plannedMatches: planned.length, maxTicks: args.maxTicks },
      coverage: { planned: planned.length, played: matches.length, finished },
      matches,
      notMeasured: { humanFun: 'NOT_MEASURED', actualNetwork: 'NOT_MEASURED', serverCapacity: 'NOT_MEASURED' },
    }),
    'bot-batch-run.json': json({
      schemaVersion: 1,
      commit: args.commit,
      stopReason,
      played: matches.length,
      planned: planned.length,
      maxSeconds: args.maxSeconds,
      wallSeconds,
      fightingTicks,
      fightingTicksPerSecond: matches.length && wallSeconds > 0 ? Math.round(fightingTicks / wallSeconds) : null,
      lowPriority: dependencies.lowPriority,
      node: process.version,
      platform: `${process.platform}-${process.arch}`,
    }),
  });
  print(`bot batch: ${matches.length}/${planned.length} matches played, ${finished} finished, ${stopReason}, written to ${out}\n`);
  return stopReason === 'completed' ? 0 : 2;
}
