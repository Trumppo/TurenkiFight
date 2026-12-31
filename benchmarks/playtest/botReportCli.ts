/**
 * Script entry: `npx vite-node benchmarks/playtest/botReportCli.ts -- --seeds=1,2`.
 * Kept apart from `botReport.ts`, as in `benchmarks/bot`, so tests can import it
 * without running it.
 */
import { fileURLToPath } from 'node:url';
import { buildReport, parseArguments, reportJson, reportMarkdown } from './botReport';
import { writeReportFiles } from './reportOutput';

try {
  const { out, ...options } = parseArguments(process.argv.slice(2).filter(argument => argument !== '--'));
  const report = buildReport(options);
  writeReportFiles(fileURLToPath(new URL('../../', import.meta.url)), out, {
    'bot-report.json': reportJson(report),
    'bot-report.md': reportMarkdown(report),
  });
  process.stdout.write(`bot report: ${report.coverage.matches} matches, ${report.coverage.finished} finished, written to ${out}\n`);
} catch (error) {
  process.stderr.write(`bot report: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
