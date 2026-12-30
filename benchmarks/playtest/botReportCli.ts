/**
 * Script entry: `npx vite-node benchmarks/playtest/botReportCli.ts -- --seeds=1,2`.
 * Kept apart from `botReport.ts`, as in `benchmarks/bot`, so tests can import it
 * without running it.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildReport, parseArguments, reportJson, reportMarkdown } from './botReport';

try {
  const { out, ...options } = parseArguments(process.argv.slice(2).filter(argument => argument !== '--'));
  const report = buildReport(options);
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'bot-report.json'), reportJson(report));
  writeFileSync(join(out, 'bot-report.md'), reportMarkdown(report));
  process.stdout.write(`bot report: ${report.coverage.matches} matches, ${report.coverage.finished} finished, written to ${out}\n`);
} catch (error) {
  process.stderr.write(`bot report: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
