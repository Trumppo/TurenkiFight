import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  DiagnosticsInputError,
  parseDiagnostics,
  renderDiagnosticsReport,
  type Role,
} from '../benchmarks/lan/diagnosticsReport';
import { NetDiagnostics } from '../src/game/networking/netDiagnostics';

/** LAN-DIAG-REPORT. Every number here is made up; the files say so with `fixture: true`. */

const spread = (value: number) => ({ samples: 3, min: value, avg: value, p50: value, p95: value, max: value });

function fakeMatch(role: Role, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    result: 'ended', startedAt: '2000-01-01T00:00:00.000Z', durationSec: 111, slot: role === 'host' ? 'P1' : 'P2',
    host: role === 'host', mode: 'score-brawl', arena: 'station', players: 2, bots: 0, snapshotHz: 20,
    tickRate: 60, prediction: true, adaptiveLead: true, rttMs: spread(role === 'host' ? 1111 : 2222),
    jitterMs: 0, snapshotIntervalMs: spread(50), snapshotGapsOver200ms: 0, serverTickHz: { avg: 60, min: 59 },
    inputLeadTicks: spread(-1), inputs: { sent: 9, late: 0, early: 0, otherRefused: 0, skippedTicks: 0 },
    corrections: { count: 0, avgPx: 0, maxPx: 0, snaps: 0 },
    frames: { avgFps: 60, minFps: 55, slowOver50ms: 0, gapsOver1s: 0 },
    ...extra,
  };
}

function fakeFile(role: Role, matches = [fakeMatch(role)], extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    fixture: true, schema: 'turenkifight-net-diagnostics', version: 1, savedAt: '2000-01-01T00:10:00.000Z',
    matches, ...extra,
  });
}

const report = (hostText: string, guestText: string, declaredRecorded = false): string =>
  renderDiagnosticsReport(parseDiagnostics(hostText, 'host'), parseDiagnostics(guestText, 'guest'), { declaredRecorded });

const row = (markdown: string, field: string): string | undefined =>
  markdown.split('\n').find(line => line.startsWith(`| ${field} |`));

/** The same files without the fixture mark, as the game would write them. */
const unmarked = (text: string): string => {
  const { fixture: _fixture, ...rest } = JSON.parse(text) as Record<string, unknown>;
  return JSON.stringify(rest);
};

describe('report', () => {
  it('puts the host and the guest side by side', () => {
    const markdown = report(fakeFile('host'), fakeFile('guest'));
    expect(row(markdown, 'rttMs.p95')).toBe('| rttMs.p95 | 1111 | 2222 |');
    expect(row(markdown, 'host')).toBe('| host | kyllä | ei |');
    expect(row(markdown, 'jitterMs')).toBe('| jitterMs | 0 | 0 |');
    expect(row(markdown, 'inputLeadTicks.min')).toBe('| inputLeadTicks.min | -1 | -1 |');
    expect(markdown).not.toContain('missing |');
    expect(markdown).not.toContain('invalid |');
    expect(markdown).not.toContain('**Huom:**');
  });

  it('shows what is absent or null as missing, never as zero', () => {
    const guest = fakeMatch('guest', { rttMs: null, corrections: null, serverTickHz: { avg: 60 } });
    delete guest.jitterMs;
    const markdown = report(fakeFile('host'), fakeFile('guest', [guest]));
    expect(row(markdown, 'rttMs.avg')).toBe('| rttMs.avg | 1111 | missing |');
    expect(row(markdown, 'jitterMs')).toBe('| jitterMs | 0 | missing |');
    expect(row(markdown, 'corrections.count')).toBe('| corrections.count | 0 | missing |');
    expect(row(markdown, 'serverTickHz.min')).toBe('| serverTickHz.min | 59 | missing |');
  });

  it('copies no unknown key and no unknown text', () => {
    const secrets = {
      name: 'SECRET-NAME', address: '192.168.77.88', roomCode: 'SECRET-ROOM', token: 'SECRET-TOKEN',
    };
    const hostile = fakeMatch('guest', {
      ...secrets,
      result: 'SECRET-RESULT', startedAt: '2000-01-01 SECRET-TIME', slot: 'SECRET-SLOT', mode: 'secretmode',
      arena: 'secretarena', players: '192.168.77.88', durationSec: -1, snapshotGapsOver200ms: 1.5,
      host: 'SECRET-HOST', frames: 'SECRET-FRAMES', inputs: { sent: 'SECRET-SENT', extra: 'SECRET-EXTRA' },
      rttMs: { ...spread(5), note: 'SECRET-NOTE' },
    });
    const markdown = report(
      fakeFile('host', [fakeMatch('host')], secrets),
      fakeFile('guest', [hostile], { savedAt: 'SECRET-SAVED', ...secrets }),
    );
    expect(markdown).not.toMatch(/secret|192\.168/i);
    for (const field of ['result', 'startedAt', 'slot', 'mode', 'arena', 'players', 'durationSec', 'host',
      'snapshotGapsOver200ms', 'frames.avgFps', 'inputs.sent']) {
      expect(row(markdown, field), field).toMatch(/\| invalid \|$/);
    }
    expect(row(markdown, 'savedAt')).toBe('| savedAt | 2000-01-01T00:10:00.000Z | invalid |');
    expect(row(markdown, 'inputs.late')).toBe('| inputs.late | 0 | missing |');
  });

  it('warns when the rows may not be the same match', () => {
    const markdown = report(
      fakeFile('host', [fakeMatch('host'), fakeMatch('host')]),
      fakeFile('guest', [fakeMatch('guest', { bots: 6 })]),
    );
    expect(markdown).toContain('otteluiden määrä eroaa');
    expect(markdown).toContain('asetukset eroavat (bots)');
    expect(markdown).toContain('## Ottelu 2');
    expect(markdown.split('## Ottelu 2')[1]).toContain('| rttMs.avg | 1111 | missing |');
  });

  it('flags a match whose host flag belongs to the other file', () => {
    const markdown = report(
      fakeFile('host'),
      fakeFile('guest', [fakeMatch('guest'), fakeMatch('guest', { host: true })]),
    );
    expect(markdown).toContain('Vieras-tiedoston tässä ottelussa host = kyllä');
  });

  it('handles files with no matches', () => {
    expect(report(fakeFile('host', []), fakeFile('guest', []))).toContain('ei ole otteluita');
  });

  it('gives the same text for the same files', () => {
    expect(report(fakeFile('host'), fakeFile('guest'))).toBe(report(fakeFile('host'), fakeFile('guest')));
  });

  it('knows every field the game exports', () => {
    const diagnostics = new NetDiagnostics(() => '2000-01-01T00:00:00.000Z');
    const record = (host: boolean): string => {
      diagnostics.start({
        slot: 'P1', host, mode: 'wave', arena: 'koulu', players: 2, bots: 6,
        snapshotHz: 20, tickRate: 60, prediction: true, adaptiveLead: false,
      }, 0);
      for (let index = 0; index <= 60; index += 1) diagnostics.snapshot(3 * index, 50 * index);
      for (const at of [100, 200]) {
        diagnostics.rtt(10, at);
        diagnostics.inputSent(4, at);
      }
      diagnostics.correction(2, false);
      for (let frame = 1; frame <= 120; frame += 1) diagnostics.frame(frame * 16);
      diagnostics.end('ended', 3000);
      return JSON.stringify(diagnostics.export(3000));
    };
    const hostText = record(true);
    const markdown = report(hostText, hostText.replace('"host":true', '"host":false'));
    expect(markdown).not.toMatch(/\| (missing|invalid) \|/);
    const leaves = (value: unknown, path: string): string[] => typeof value === 'object' && value !== null
      ? Object.entries(value).flatMap(([key, inner]) => leaves(inner, path ? `${path}.${key}` : key))
      : [path];
    for (const field of leaves((JSON.parse(hostText) as { matches: unknown[] }).matches[0], '')) {
      expect(row(markdown, field), field).toBeDefined();
    }
  });
});

describe('origin', () => {
  it('names made-up data from the title on', () => {
    for (const markdown of [
      report(fakeFile('host'), unmarked(fakeFile('guest'))),
      report(unmarked(fakeFile('host')), fakeFile('guest')),
    ]) {
      expect(markdown.split('\n')[0]).toBe('# LAN-diagnostiikan vertailu – KEKSITTY TESTIAINEISTO');
      expect(markdown).toContain('Luvut eivät ole mittaustuloksia');
    }
  });

  it('calls unmarked files unverified, also when the user says they were recorded', () => {
    const [host, guest] = [unmarked(fakeFile('host')), unmarked(fakeFile('guest'))];
    expect(report(host, guest)).toContain('Työkalu ei voi todentaa, mistä tiedostot ovat peräisin');
    expect(report(host, guest, true)).toContain('Käyttäjän ilmoitus');
    expect(report(host, guest, true)).toContain('Työkalu ei voi todentaa tätä');
    expect(report(host, guest)).not.toContain('KEKSITTY');
  });

  it('does not let made-up data be declared as recorded', () => {
    expect(() => report(fakeFile('host'), unmarked(fakeFile('guest')), true)).toThrow(DiagnosticsInputError);
  });
});

describe('validation', () => {
  const problem = (text: string, role: Role = 'host'): string => {
    try {
      parseDiagnostics(text, role);
    } catch (error) {
      expect(error).toBeInstanceOf(DiagnosticsInputError);
      return (error as Error).message;
    }
    throw new Error('accepted');
  };

  it.each([
    ['not JSON', 'SECRET{', 'JSONia'],
    ['an array', '[]', 'JSON-objekti'],
    ['another schema', fakeFile('host', [], { schema: 'SECRET' }), 'schema'],
    ['no schema', '{"version":1,"matches":[]}', 'schema'],
    ['a later version', fakeFile('host', [], { version: 2 }), 'version'],
    ['a version as text', fakeFile('host', [], { version: '1' }), 'version'],
    ['no matches', fakeFile('host', [], { matches: undefined }), 'matches'],
    ['a match that is no object', fakeFile('host', [], { matches: ['SECRET'] }), 'matches'],
  ])('refuses %s without quoting it', (_label, text, rule) => {
    const message = problem(text);
    expect(message).toContain(rule);
    expect(message).toMatch(/^Isäntä: /);
    expect(message).not.toContain('SECRET');
  });

  it('refuses files given in the wrong order', () => {
    expect(problem(fakeFile('guest'), 'host')).toContain('vaihdettu');
    expect(problem(fakeFile('host'), 'guest')).toContain('vaihdettu');
  });

  it('accepts a file saved with a byte order mark', () => {
    expect(parseDiagnostics(`\uFEFF${fakeFile('host')}`, 'host').matches).toHaveLength(1);
  });
});

describe('command line', () => {
  const folder = mkdtempSync(join(tmpdir(), 'lan-diag-report-'));
  afterAll(() => rmSync(folder, { recursive: true, force: true }));
  const run = (...args: string[]) => spawnSync(process.execPath, [
    resolve('node_modules/vite-node/vite-node.mjs'), 'benchmarks/lan/diagnosticsReportCli.ts', ...args,
  ], { encoding: 'utf8' });

  it('writes a new report and leaves the inputs and existing files alone', () => {
    const [host, guest, out] = ['SECRET-PERSON.json', 'vieras.json', 'raportti.md'].map(name => join(folder, name)) as
      [string, string, string];
    writeFileSync(host, fakeFile('host'));
    writeFileSync(guest, fakeFile('guest'));

    const first = run('--host', host, '--guest', guest, '--out', out);
    expect(first.stderr).toBe('');
    expect(first.status).toBe(0);
    const written = readFileSync(out, 'utf8');
    expect(written).toBe(report(fakeFile('host'), fakeFile('guest')));
    expect(written).not.toContain('SECRET-PERSON');

    for (const target of [out, host]) {
      expect(run('--host', host, '--guest', guest, '--out', target).status).toBe(1);
    }
    expect(readFileSync(out, 'utf8')).toBe(written);
    expect(readFileSync(host, 'utf8')).toBe(fakeFile('host'));
    expect(readFileSync(guest, 'utf8')).toBe(fakeFile('guest'));

    const missing = run('--host', join(folder, 'ei-ole.json'), '--guest', guest, '--out', join(folder, 'x.md'));
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain('Isäntä: tiedostoa ei voi lukea');
    expect(existsSync(join(folder, 'x.md'))).toBe(false);
  }, 120_000);
});
