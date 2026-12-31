import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  BATCH_ROOT, createSignalHandler, parseBatchArguments, readCheckout, REPEATED_SIGNAL_MS, runBatch, type BatchDependencies,
} from '../benchmarks/remote/botBatch';

const COMMIT = 'a'.repeat(40);
/** Short matches: the countdown and a few seconds of fighting. */
const ARGS = ['--seeds=7', '--matches=2', '--max-ticks=600', `--commit=${COMMIT}`];
const run = (name: string, extra: string[] = []) => ['--run', ...ARGS, `--out=${name}`, ...extra];

const roots: string[] = [];
const newRoot = (): string => {
  const root = mkdtempSync(join(tmpdir(), 'bot-batch-'));
  roots.push(root);
  return root;
};
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function setup(overrides: Partial<BatchDependencies> = {}) {
  const output: string[] = [];
  let clock = 0;
  const dependencies: BatchDependencies = {
    projectRoot: newRoot(),
    now: () => (clock += 10),
    stopRequested: () => false,
    checkout: () => null,
    pause: async () => {},
    print: text => { output.push(text); },
    lowPriority: false,
    ...overrides,
  };
  const directory = (name: string) => join(dependencies.projectRoot, ...BATCH_ROOT.split('/'), name);
  const read = (name: string, file: string) => readFileSync(join(directory(name), file), 'utf8');
  return { dependencies, output, directory, read };
}

describe('remote bot batch', () => {
  it('rejects values outside its bounds and names that are paths', () => {
    const base = ['--seeds=1', '--matches=1'];
    for (const bad of [
      [], ['--seeds=1'], ['--matches=1'],
      ['--seeds=1', '--matches=0'], ['--seeds=1', '--matches=76'], ['--seeds=1,2,3,4,5,6', '--matches=1'],
      ['--seeds=-1', '--matches=1'], ['--seeds=1,1', '--matches=1'],
      [...base, '--max-seconds=0'], [...base, '--max-seconds=901'], [...base, '--max-ticks=0'], [...base, '--max-ticks=1000000'],
      [...base, '--modes=wave'], [...base, '--arenas=moon'], [...base, '--commit=abc'],
      [...base, '--out=..'], [...base, '--out=../x'], [...base, '--out=a/b'], [...base, '--out=a\\b'], [...base, '--out=CON'],
      [...base, '--out=C:x'], [...base, '--workers=4'], [...base, '--matches=1'], [...base, '--run=yes'],
      [...base, '--run'], [...base, '--run', '--out=x'], [...base, '--run', `--commit=${COMMIT}`],
    ]) expect(() => parseBatchArguments(bad), bad.join(' ')).toThrow();
    expect(parseBatchArguments([...base, '--max-seconds=900']).maxSeconds).toBe(900);
  });

  it('plays and writes nothing without --run', async () => {
    const { dependencies, output } = setup({
      checkout: () => { throw new Error('not asked'); },
      pause: async () => { throw new Error('no match may start'); },
    });
    expect(await runBatch(ARGS, dependencies)).toBe(0);
    expect(output.join('')).toContain('dry run: 2 matches');
    expect(readdirSync(dependencies.projectRoot)).toEqual([]);
  });

  it('repeats the same results byte for byte on another clock, without machine or user names', async () => {
    const first = setup();
    let clock = 0;
    const second = setup({ now: () => (clock += 977) });
    expect(await runBatch(run('a'), first.dependencies)).toBe(0);
    expect(await runBatch(run('a'), second.dependencies)).toBe(0);
    const results = first.read('a', 'bot-batch.json');
    expect(second.read('a', 'bot-batch.json')).toBe(results);

    const parsed = JSON.parse(results);
    expect(parsed.coverage).toEqual({ planned: 2, played: 2, finished: 0 });
    expect(parsed.matches.every((match: { fightingTicks: number }) => match.fightingTicks > 0)).toBe(true);
    expect(parsed.provenance).toMatchObject({ commit: COMMIT, commitVerifiedByGit: false, workingTreeClean: null });
    expect(parsed.notMeasured).toMatchObject({ humanFun: 'NOT_MEASURED', actualNetwork: 'NOT_MEASURED' });

    const written = results + first.read('a', 'bot-batch-run.json') + first.output.join('');
    for (const secret of [first.dependencies.projectRoot, tmpdir(), hostname(), userInfo().username]) {
      expect(written.toLowerCase()).not.toContain(secret.toLowerCase());
    }
  });

  it('stops on request before the next match and keeps what was played', async () => {
    let turns = 0;
    const { dependencies, read } = setup({ pause: async () => { turns++; }, stopRequested: () => turns > 1 });
    expect(await runBatch(run('stopped'), dependencies)).toBe(2);
    expect(JSON.parse(read('stopped', 'bot-batch.json')).coverage).toMatchObject({ planned: 2, played: 1 });
    expect(JSON.parse(read('stopped', 'bot-batch-run.json')).stopReason).toBe('stop-requested');
  });

  it('stops when the STOP file appears in the run directory', async () => {
    const context = setup();
    let turns = 0;
    context.dependencies.pause = async () => {
      if (++turns === 2) writeFileSync(join(context.directory('file'), 'STOP'), '');
    };
    expect(await runBatch(run('file'), context.dependencies)).toBe(2);
    expect(JSON.parse(context.read('file', 'bot-batch.json')).coverage.played).toBe(1);
  });

  it('starts no match after the time limit and reports no rate for no matches', async () => {
    let calls = 0;
    const { dependencies, read } = setup({ now: () => (calls++ ? 5000 : 0) });
    expect(await runBatch(run('late', ['--max-seconds=5']), dependencies)).toBe(2);
    expect(JSON.parse(read('late', 'bot-batch-run.json')))
      .toMatchObject({ stopReason: 'time-limit', played: 0, fightingTicksPerSecond: null });
  });

  it('never writes over an earlier run', async () => {
    const { dependencies, directory } = setup();
    mkdirSync(directory('taken'), { recursive: true });
    writeFileSync(join(directory('taken'), 'bot-batch.json'), 'earlier');
    await expect(runBatch(run('taken'), dependencies)).rejects.toThrow('exists already');
    expect(readFileSync(join(directory('taken'), 'bot-batch.json'), 'utf8')).toBe('earlier');
  });

  it('refuses a link on the way to the output', async () => {
    const { dependencies } = setup();
    const elsewhere = newRoot();
    // A junction on Windows, which needs no extra rights; an ordinary symbolic link elsewhere.
    symlinkSync(elsewhere, join(dependencies.projectRoot, 'artifacts'), 'junction');
    await expect(runBatch(run('linked'), dependencies)).rejects.toThrow('link');
    expect(existsSync(join(elsewhere, 'playtest'))).toBe(false);
  });

  it('refuses a commit that is not the checked out one and records a verified one', async () => {
    const wrong = setup({ checkout: () => ({ head: 'b'.repeat(40), clean: true }) });
    await expect(runBatch(run('x'), wrong.dependencies)).rejects.toThrow('not the checked out commit');
    expect(readdirSync(wrong.dependencies.projectRoot)).toEqual([]);

    const dirty = setup({ checkout: () => ({ head: COMMIT, clean: false }) });
    await runBatch(run('y'), dirty.dependencies);
    expect(JSON.parse(dirty.read('y', 'bot-batch.json')).provenance)
      .toMatchObject({ commitVerifiedByGit: true, workingTreeClean: false });
  });

  it('refuses a .git that git does not answer for, before creating anything', async () => {
    const { dependencies } = setup({ checkout: readCheckout });
    // An empty directory is not a repository; git must not borrow one from further up.
    mkdirSync(join(dependencies.projectRoot, '.git'));
    await expect(runBatch(run('broken'), dependencies)).rejects.toThrow('cannot be checked');
    expect(readdirSync(dependencies.projectRoot)).toEqual(['.git']);
  });

  it('reads HEAD and cleanliness from a real checkout', () => {
    const root = newRoot();
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid',
      '-c', 'commit.gpgsign=false', ...args], { cwd: root, stdio: 'ignore' });
    git('init', '-q');
    git('commit', '--allow-empty', '-q', '-m', 'test');
    const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
    expect(readCheckout(root)).toEqual({ head, clean: true });
    writeFileSync(join(root, 'changed.txt'), 'x');
    expect(readCheckout(root)).toEqual({ head, clean: false });
  });

  it('writes the seeds in order, so the order on the command line changes nothing', async () => {
    const args = (seeds: string, out: string) => ['--run', `--seeds=${seeds}`, '--matches=2', '--max-ticks=600', `--commit=${COMMIT}`, `--out=${out}`];
    const forward = setup();
    const backward = setup();
    expect(await runBatch(args('1,2', 'forward'), forward.dependencies)).toBe(0);
    expect(await runBatch(args('2,1', 'backward'), backward.dependencies)).toBe(0);
    expect(backward.read('backward', 'bot-batch.json')).toBe(forward.read('forward', 'bot-batch.json'));
    expect(JSON.parse(forward.read('forward', 'bot-batch.json')).config.seeds).toEqual([1, 2]);
  });

  it('treats a repeat within a second of the first signal as the same press, a later one as a forced exit', () => {
    let at = 0;
    const handler = createSignalHandler(() => at);
    expect(handler.stopRequested()).toBe(false);
    expect(handler.receive()).toBe('stop');
    expect(handler.stopRequested()).toBe(true);
    at = 40;
    expect(handler.receive()).toBe('ignore');
    at = REPEATED_SIGNAL_MS - 1;
    expect(handler.receive()).toBe('ignore');
    at = REPEATED_SIGNAL_MS;
    expect(handler.receive()).toBe('exit');
  });
});
