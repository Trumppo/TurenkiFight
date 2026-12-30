/**
 * `npx vite-node benchmarks/lan/diagnosticsReportCli.ts --host <file> --guest <file> [--out <file.md>] [--recorded]`
 *
 * Reads the two files the user names and writes Markdown to standard output, or
 * to a new file. Opens no network connection and never changes an existing file.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DiagnosticsInputError, parseDiagnostics, renderDiagnosticsReport, type Role } from './diagnosticsReport';

const USAGE = 'Käyttö: --host <isäntä.json> --guest <vieras.json> [--out <raportti.md>] [--recorded]';

function main(args: readonly string[]): void {
  const paths: { host?: string; guest?: string; out?: string } = {};
  let declaredRecorded = false;
  for (let index = 0; index < args.length; index += 1) {
    const name = args[index];
    if (name === '--recorded') {
      declaredRecorded = true;
      continue;
    }
    const value = args[index + 1];
    const key = name === '--host' ? 'host' : name === '--guest' ? 'guest' : name === '--out' ? 'out' : null;
    if (key === null || value === undefined || value.startsWith('--') || paths[key] !== undefined) {
      throw new DiagnosticsInputError(USAGE);
    }
    paths[key] = value;
    index += 1;
  }
  const { host, guest, out } = paths;
  if (host === undefined || guest === undefined) throw new DiagnosticsInputError(USAGE);

  const read = (path: string, role: Role) => {
    let text: string;
    try {
      text = readFileSync(resolve(path), 'utf8');
    } catch {
      throw new DiagnosticsInputError(`${role === 'host' ? 'Isäntä' : 'Vieras'}: tiedostoa ei voi lukea`);
    }
    return parseDiagnostics(text, role);
  };
  const report = renderDiagnosticsReport(read(host, 'host'), read(guest, 'guest'), { declaredRecorded });
  if (out === undefined) {
    process.stdout.write(report);
    return;
  }
  try {
    // `wx` refuses an existing file, so neither input can be overwritten.
    writeFileSync(resolve(out), report, { encoding: 'utf8', flag: 'wx' });
  } catch {
    throw new DiagnosticsInputError('Raporttia ei voi kirjoittaa: tiedosto on jo olemassa tai kansio puuttuu');
  }
}

try {
  main(process.argv.slice(2));
} catch (error) {
  if (!(error instanceof DiagnosticsInputError)) throw error;
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
}
