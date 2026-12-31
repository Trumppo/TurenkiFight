/**
 * `npx vite-node benchmarks/agent/matchReportCli.ts -- --log=<match log.jsonl>`
 *
 * Kept apart from `matchReport.ts`, as in `benchmarks/playtest`, so tests can
 * import it without running it. Opens no network connection.
 */
import { fileURLToPath } from 'node:url';
import { MatchLogError, writeMatchReport } from './matchReport';

try {
  const args = process.argv.slice(2).filter(argument => argument !== '--');
  if (args.length !== 1 || !args[0]!.startsWith('--log=')) throw new MatchLogError('Usage: --log=<match log.jsonl>');
  const { files, complete } = writeMatchReport(args[0]!.slice('--log='.length), fileURLToPath(new URL('../../', import.meta.url)));
  process.stdout.write(`match report: ${files.join(', ')}${complete ? '' : ' (the log is incomplete or inconsistent)'}\n`);
} catch (error) {
  // Anything unexpected may quote a path or the file, so only its kind is told.
  process.stderr.write(`match report: ${error instanceof MatchLogError ? error.message : 'failed'}\n`);
  process.exitCode = 1;
}
