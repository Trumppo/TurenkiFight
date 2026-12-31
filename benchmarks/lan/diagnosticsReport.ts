/**
 * Puts the host's and the guest's network diagnostics exports
 * (`src/game/networking/netDiagnostics.ts`) side by side in Markdown.
 *
 * It only reports what the two files say: no thresholds, verdicts or derived
 * numbers. The output is built from a fixed list of fields. A value is printed
 * only when it is a number, a flag, a timestamp or an id the game knows, so
 * other keys, other text and file names never reach the report.
 */
import type { DiagnosticsExport, MatchSummary } from '../../src/game/networking/netDiagnostics';
import { ARENA_RULE_IDS } from '../../src/game/simulation/arenas';
import { MODE_IDS } from '../../src/game/simulation/modes';

export const DIAGNOSTICS_SCHEMA: DiagnosticsExport['schema'] = 'turenkifight-net-diagnostics';
export const DIAGNOSTICS_VERSION: DiagnosticsExport['version'] = 1;

export type Role = 'host' | 'guest';

/** `unverified` and `declared-recorded` differ only in what the user said; neither is checked. */
export type Origin = 'fixture' | 'declared-recorded' | 'unverified';

/** A file as it was read: nothing in a match is trusted yet. */
export type DiagnosticsInput = {
  /** The file marks itself as made-up test data. The game never writes that. */
  readonly fixture: boolean;
  readonly savedAt: unknown;
  readonly matches: readonly Record<string, unknown>[];
};

/** The message names the role and the rule, never anything read from the file. */
export class DiagnosticsInputError extends Error {}

const LABEL: Record<Role, string> = { host: 'Isäntä', guest: 'Vieras' };

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export function parseDiagnostics(text: string, role: Role): DiagnosticsInput {
  const fail = (rule: string): never => {
    throw new DiagnosticsInputError(`${LABEL[role]}: ${rule}`);
  };
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    // The parser's own message quotes the file, so it is not passed on.
    return fail('tiedosto ei ole kelvollista JSONia');
  }
  if (!isObject(data)) return fail('juuren pitää olla JSON-objekti');
  if (data.schema !== DIAGNOSTICS_SCHEMA) return fail(`schema puuttuu tai ei ole ${DIAGNOSTICS_SCHEMA}`);
  if (data.version !== DIAGNOSTICS_VERSION) {
    return fail(`version puuttuu tai ei ole tuettu (tuettu: ${DIAGNOSTICS_VERSION})`);
  }
  const matches = data.matches;
  if (!Array.isArray(matches) || !matches.every(isObject)) return fail('matches pitää olla lista objekteja');
  const flags = matches.map(match => match.host).filter(flag => typeof flag === 'boolean');
  if (flags.length > 0 && flags.every(flag => flag !== (role === 'host'))) {
    return fail('tiedoston kaikki host-liput ovat toisen roolin; tarkista, ettei tiedostoja ole vaihdettu keskenään');
  }
  return {
    fixture: data.fixture !== undefined && data.fixture !== false,
    savedAt: data.savedAt,
    matches,
  };
}

/** Turns a value into its cell, or null when it is not what the field holds. */
type Format = (value: unknown) => string | null;

const amount: Format = value =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? String(value) : null;
/** Input lead is a difference of ticks, so it may be below zero. */
const signed: Format = value => typeof value === 'number' && Number.isFinite(value) ? String(value) : null;
const count: Format = value => Number.isSafeInteger(value) ? amount(value) : null;
const flag: Format = value => typeof value === 'boolean' ? (value ? 'kyllä' : 'ei') : null;
const oneOf = (allowed: readonly string[]): Format => value =>
  typeof value === 'string' && allowed.includes(value) ? value : null;
const timestamp: Format = value =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(value)
    && !Number.isNaN(Date.parse(value)) ? value : null;

const RESULTS: readonly MatchSummary['result'][] = ['ongoing', 'ended', 'left', 'connection-lost'];
const SLOTS = Array.from({ length: 8 }, (_, index) => `P${index + 1}`);

type Field = readonly [path: string, format: Format];

const group = (name: string, keys: readonly string[], format: Format): Field[] =>
  keys.map(key => [`${name}.${key}`, format]);
const spreadFields = (name: string, format: Format): Field[] => [
  [`${name}.samples`, count],
  ...group(name, ['min', 'avg', 'p50', 'p95', 'max'], format),
];

/** What tells whether two records can be the same match. */
const SETTINGS: readonly Field[] = [
  ['mode', oneOf(MODE_IDS)],
  ['arena', oneOf(ARENA_RULE_IDS)],
  ['players', count],
  ['bots', count],
  ['snapshotHz', amount],
  ['tickRate', amount],
];

/** The whole whitelist, in report order. */
const FIELDS: readonly Field[] = [
  ['result', oneOf(RESULTS)],
  ['startedAt', timestamp],
  ['durationSec', amount],
  ['slot', oneOf(SLOTS)],
  ['host', flag],
  ...SETTINGS,
  ['prediction', flag],
  ['adaptiveLead', flag],
  ...spreadFields('rttMs', amount),
  ['jitterMs', amount],
  ...spreadFields('snapshotIntervalMs', amount),
  ['snapshotGapsOver200ms', count],
  ...group('serverTickHz', ['avg', 'min'], amount),
  ...spreadFields('inputLeadTicks', signed),
  ...group('inputs', ['sent', 'late', 'early', 'otherRefused', 'skippedTicks'], count),
  ['corrections.count', count],
  ['corrections.avgPx', amount],
  ['corrections.maxPx', amount],
  ['corrections.snaps', count],
  ['frames.avgFps', amount],
  ['frames.minFps', amount],
  ['frames.slowOver50ms', count],
  ['frames.gapsOver1s', count],
];

/** `missing`: not in the file, or null. `invalid`: there, but not shown because it is not that field's kind. */
function cell(match: Record<string, unknown> | undefined, [path, format]: Field): string {
  let value: unknown = match;
  for (const key of path.split('.')) {
    if (value === undefined || value === null) return 'missing';
    if (!isObject(value)) return 'invalid';
    value = value[key];
  }
  if (value === undefined || value === null) return 'missing';
  return format(value) ?? 'invalid';
}

const ORIGIN_LINES: Record<Origin, string> = {
  fixture: '**KEKSITTY TESTIAINEISTO (fixture). Luvut eivät ole mittaustuloksia.**',
  'declared-recorded':
    'Käyttäjän ilmoitus: aineisto on tallennettu oikeasta testistä. Työkalu ei voi todentaa tätä.',
  unverified: 'Ei merkitty testiaineistoksi. Työkalu ei voi todentaa, mistä tiedostot ovat peräisin.',
};

export type ReportOptions = {
  /** The user's word that the files were recorded in a real test. */
  readonly declaredRecorded?: boolean;
};

export function reportOrigin(host: DiagnosticsInput, guest: DiagnosticsInput, options: ReportOptions = {}): Origin {
  if (host.fixture || guest.fixture) {
    if (options.declaredRecorded) {
      throw new DiagnosticsInputError('testiaineistoksi merkittyä tiedostoa ei voi ilmoittaa oikeasta testistä tallennetuksi');
    }
    return 'fixture';
  }
  return options.declaredRecorded ? 'declared-recorded' : 'unverified';
}

export function renderDiagnosticsReport(
  host: DiagnosticsInput,
  guest: DiagnosticsInput,
  options: ReportOptions = {},
): string {
  const origin = reportOrigin(host, guest, options);
  const header = [`| Kenttä | ${LABEL.host} | ${LABEL.guest} |`, '| --- | --- | --- |'];
  const lines = [
    `# LAN-diagnostiikan vertailu${origin === 'fixture' ? ' – KEKSITTY TESTIAINEISTO' : ''}`,
    '',
    ORIGIN_LINES[origin],
    '',
    `Lähdemuoto: ${DIAGNOSTICS_SCHEMA}, versio ${DIAGNOSTICS_VERSION}. Luvut ovat kummankin sivun näkemiä; `
      + 'raportissa ei ole hyväksymisrajoja eikä arviota verkon suorituskyvystä.',
    '',
    '`missing` = arvoa ei ole tiedostossa tai se on null. `invalid` = arvo on, mutta se ei ole kentän muotoinen, '
      + 'eikä sitä näytetä. Kumpikaan ei tarkoita nollaa.',
    '',
    ...header,
    `| savedAt | ${cell({ savedAt: host.savedAt }, ['savedAt', timestamp])} `
      + `| ${cell({ savedAt: guest.savedAt }, ['savedAt', timestamp])} |`,
    `| otteluita | ${host.matches.length} | ${guest.matches.length} |`,
    '',
    'Ottelut on paritettu vain järjestysnumeron mukaan. Työkalu ei tiedä, ovatko parin rivit sama ottelu.',
  ];
  if (host.matches.length !== guest.matches.length) {
    lines.push('', '**Huom:** otteluiden määrä eroaa, joten järjestysnumerot voivat olla siirtyneet.');
  }
  const total = Math.max(host.matches.length, guest.matches.length);
  if (total === 0) lines.push('', 'Kummassakaan tiedostossa ei ole otteluita.');
  for (let index = 0; index < total; index += 1) {
    const pair = [host.matches[index], guest.matches[index]] as const;
    lines.push('', `## Ottelu ${index + 1}`);
    if (pair[0] && pair[1]) {
      const differing = SETTINGS
        .filter(field => cell(pair[0], field) !== cell(pair[1], field))
        .map(([path]) => path);
      if (differing.length > 0) {
        lines.push('', `**Huom:** asetukset eroavat (${differing.join(', ')}); rivit eivät välttämättä ole sama ottelu.`);
      }
    }
    if (pair[0]?.host === false) lines.push('', `**Huom:** ${LABEL.host}-tiedoston tässä ottelussa host = ei.`);
    if (pair[1]?.host === true) lines.push('', `**Huom:** ${LABEL.guest}-tiedoston tässä ottelussa host = kyllä.`);
    lines.push('', ...header);
    for (const field of FIELDS) lines.push(`| ${field[0]} | ${cell(pair[0], field)} | ${cell(pair[1], field)} |`);
  }
  return `${lines.join('\n')}\n`;
}
