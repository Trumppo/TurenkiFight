/**
 * Runs the bot stress matches (BOT-STRESS).
 *
 * `npx vite-node benchmarks/stress/botStressCli.ts -- --bot-stress [options]`
 *
 * - `--from=0 --count=100`: the match numbers to play.
 * - `--workers=N`: split them over N processes.
 * - `--max-seconds=S`: start no new match after S seconds.
 * - `--inputs=bot|mash`: bots, or random button presses.
 * - `--index=N`: replay one match and print its setup, result and findings.
 *
 * Prints one line, `STRESS-JSON <aggregate>`; lines of several runs add up with
 * `merge`.
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { matchAggregate, merge, playStressMatch, stressSetup, type Aggregate, type InputPolicy } from './botStress';

const FLAG = '--bot-stress';
export const PREFIX = 'STRESS-JSON ';
/** Matches whose digests are printed, to compare runs and machines. */
const DIGEST_BELOW = 48;

type Arguments = {
  from: number; count: number; workers: number; shard: number; shards: number;
  maxSeconds: number; inputs: InputPolicy; index: number | null;
};

export function parseArguments(argv: readonly string[]): Arguments {
  const parsed: Arguments = { from: 0, count: 100, workers: 1, shard: 0, shards: 1, maxSeconds: 600, inputs: 'bot', index: null };
  for (const argument of argv) {
    const [, name, value] = /^--([a-z-]+)=(.+)$/.exec(argument) ?? [];
    const number = Number(value);
    const whole = () => {
      if (!Number.isSafeInteger(number) || number < 0) throw new Error(`--${name} takes a whole number`);
      return number;
    };
    if (name === 'from') parsed.from = whole();
    else if (name === 'count') parsed.count = whole();
    else if (name === 'workers') parsed.workers = Math.max(1, whole());
    else if (name === 'max-seconds') parsed.maxSeconds = whole();
    else if (name === 'index') parsed.index = whole();
    else if (name === 'inputs' && (value === 'bot' || value === 'mash')) parsed.inputs = value;
    else if (name === 'shard' && /^\d+\/\d+$/.test(value!)) [parsed.shard, parsed.shards] = value!.split('/').map(Number) as [number, number];
    else throw new Error(`Unknown argument: ${argument}`);
  }
  return parsed;
}

/** Rotates by one each round, so that no shard gets only the long (or only the short) modes. */
export const shardOf = (offset: number, shards: number): number => (offset + Math.floor(offset / shards)) % shards;

function playShard(args: Arguments): Aggregate {
  const total: Aggregate = {};
  const started = Date.now();
  for (let index = args.from; index < args.from + args.count; index++) {
    if (shardOf(index - args.from, args.shards) !== args.shard) continue;
    if (Date.now() - started >= args.maxSeconds * 1000) {
      merge(total, { stoppedByTime: 1 });
      break;
    }
    const result = playStressMatch(stressSetup(index, args.inputs));
    merge(total, matchAggregate(result));
    if (index < DIGEST_BELOW) merge(total, { digests: { [`${args.inputs}-${index}`]: result.digest } });
  }
  return total;
}

function runWorkers(args: Arguments, argv: readonly string[]): Promise<Aggregate> {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const started = Date.now();
  const parts = Array.from({ length: args.workers }, (_, shard) => new Promise<Aggregate>((resolve, reject) => {
    const child = spawn(process.execPath, [
      'node_modules/vite-node/vite-node.mjs', 'benchmarks/stress/botStressCli.ts', '--', FLAG,
      ...argv.filter(a => !a.startsWith('--workers=')), `--shard=${shard}/${args.workers}`,
    ], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] });
    let output = '';
    child.stdout.on('data', chunk => { output += String(chunk); });
    child.on('error', reject);
    child.on('close', code => {
      const line = output.split('\n').find(l => l.startsWith(PREFIX));
      if (code !== 0 || !line) reject(new Error(`shard ${shard} exited with ${code}: ${output.slice(-2000)}`));
      else resolve(JSON.parse(line.slice(PREFIX.length)) as Aggregate);
    });
  }));
  return Promise.all(parts).then(results => {
    const total = results.reduce((into, part) => merge(into, part), {} as Aggregate);
    return merge(total, { maxWallSeconds: (Date.now() - started) / 1000 });
  });
}

// vite-node does not put the script in `argv`, so the run has to be asked for.
if (process.argv.includes(FLAG)) {
  const argv = process.argv.slice(2).filter(a => a !== '--' && a !== FLAG && !a.endsWith('botStressCli.ts'));
  const args = parseArguments(argv);
  if (args.index !== null) {
    const result = playStressMatch(stressSetup(args.index, args.inputs));
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    process.exitCode = result.findings.length ? 2 : 0;
  } else {
    const total = args.workers > 1 ? await runWorkers(args, argv) : playShard(args);
    process.stdout.write(`${PREFIX}${JSON.stringify(total)}\n`);
  }
}
