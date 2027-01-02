/**
 * Adds up the `STRESS-JSON` lines of saved runs and prints their tables.
 *
 * `npx vite-node benchmarks/stress/botStressReport.ts -- run1.txt run2.txt`
 */
import { readFileSync } from 'node:fs';
import { LOOK_ARCHETYPES, LOOK_NAMES, type LookId } from '../../src/game/session/playerIdentity';
import { TICK_RATE } from '../../src/game/simulation/step';
import { merge, type Aggregate } from './botStress';

const PREFIX = 'STRESS-JSON ';
type Node = Record<string, any>;

const table = (head: readonly (string | number)[], rows: readonly (readonly (string | number)[])[]): string =>
  [head, head.map(() => '---'), ...rows].map(row => `| ${row.join(' | ')} |`).join('\n');
const percent = (part: number, whole: number): string => (whole ? `${(100 * part / whole).toFixed(1)} %` : '-');
const keys = (node: Node | undefined): string[] => Object.keys(node ?? {}).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));

/** Wins against what an equal chance in every match would have given, with its z-score. */
function strength(row: Node): [string, string, string] {
  const z = row.variance ? (row.wins - row.expected) / Math.sqrt(row.variance) : 0;
  return [percent(row.wins, row.entries), row.expected ? (row.wins / row.expected).toFixed(2) : '-', z.toFixed(1)];
}

const label = (key: string): string => (key in LOOK_NAMES ? `${LOOK_NAMES[key as LookId]} (${LOOK_ARCHETYPES[key as LookId]})` : key);

function strengthTable(groups: Node, names: readonly string[], kind: 'look' | 'type'): string {
  const rows = keys(groups[names[0]!]?.[kind]);
  return table(
    [kind === 'look' ? 'Costume' : 'Type', ...names.flatMap(name => [`${name} win`, `${name} x`, `${name} z`, `${name} n`])],
    rows.map(key => [label(key), ...names.flatMap(name => {
      const row = groups[name]?.[kind]?.[key];
      return row ? [...strength(row), row.entries] : ['-', '-', '-', 0];
    })]),
  );
}

export function renderReport(total: Node): string {
  const out: string[] = [];
  const section = (title: string, body: string) => out.push(`### ${title}\n\n${body}`);
  section('Totals', table(['Inputs', 'Matches', 'Finished', 'Ticks', 'Hits', 'With findings', 'Late start tick'],
    keys(total.totals).map(name => {
      const t = total.totals[name];
      return [name, t.matches, t.finished, t.ticks, t.hits, t.withFindings, t.lateStart];
    })));
  section('Coverage (matches)', keys(total.coverage).map(inputs => {
    const c = total.coverage[inputs];
    return [`**${inputs}**: ${keys(c.cells).length} of 560 mode x arena x fighters x items x events cells`,
      ...['mode', 'arena', 'fighters', 'items', 'events', 'difficulty', 'minutes']
        .map(dim => `- ${dim}: ${keys(c[dim]).map(key => `${key} ${c[dim][key].matches}`).join(', ')}`)].join('\n');
  }).join('\n\n'));
  section('Findings', keys(total.findings).length ? table(['Kind', 'Matches', 'Examples (inputs:index@tick)'],
    keys(total.findings).map(kind => [kind, total.findings[kind].count,
      total.findings[kind].examples.map((e: Node) => `${e.inputs}:${e.index}@${e.tick}`).join(', ')])) : 'None.');
  section('Observations', keys(total.observations).length ? table(['Observation', 'Matches', 'Longest (s)', 'Examples (index)'],
    keys(total.observations).map(name => {
      const o = total.observations[name];
      return [name, o.count, o.maxTicks ? (o.maxTicks / TICK_RATE).toFixed(1) : '-', o.examples.map((e: Node) => e.index).join(', ')];
    })) : 'None.');
  section('Outcomes by mode and fighter count', table(
    ['Mode', 'Fighters', 'Matches', 'Mean fight (s)', 'Draws', 'elimination', 'frag-limit', 'time', 'score-time', 'waves-cleared'],
    keys(total.outcomes).flatMap(mode => keys(total.outcomes[mode]).map(count => {
      const o = total.outcomes[mode][count];
      return [mode, count, o.matches, (o.fightingTicks / o.matches / TICK_RATE).toFixed(1), percent(o.draws, o.matches),
        o.elimination ?? 0, o['frag-limit'] ?? 0, o.time ?? 0, o['score-time'] ?? 0, o['waves-cleared'] ?? 0];
    }))));
  const balance = total.balance ?? {};
  const modes = ['score-brawl', 'last-man-standing', 'deathmatch', 'all', 'duel'].filter(mode => balance[mode]);
  section('Win rate by costume (free-for-all modes)', strengthTable(balance, modes, 'look'));
  section('Win rate by fighter type', strengthTable(balance, modes.filter(mode => mode !== 'duel'), 'type'));
  section('Win rate by costume and bot level (all free-for-all modes)', strengthTable(
    Object.fromEntries(keys(balance.difficulty).map(level => [level, { look: balance.difficulty[level] }])),
    keys(balance.difficulty), 'look'));
  const seats = balance.all?.seat ?? {};
  section('Win rate by seat (start place)', table(['Fighters-seat', 'Entries', 'Win', 'x equal chance', 'z'],
    keys(seats).map(key => [key, seats[key].entries, ...strength(seats[key])])));
  const wave = total.wave ?? {};
  for (const group of ['roster', 'difficulty', 'minutes']) {
    section(`Wave clear rate by ${group}`, table([group, 'Matches', 'Cleared'],
      keys(wave[group]).map(key => [key, wave[group][key].matches, percent(wave[group][key].cleared, wave[group][key].matches)])));
  }
  for (const group of ['look', 'type']) {
    section(`Wave clear rate with this ${group} on the players' side`, table([group, 'Entries', 'Cleared'],
      keys(wave[group]).map(key => [label(key), wave[group][key].entries, percent(wave[group][key].wins, wave[group][key].entries)])));
  }
  return `${out.join('\n\n')}\n`;
}

export function readRuns(paths: readonly string[]): Aggregate {
  return paths.reduce((total, path) => {
    const lines = readFileSync(path, 'utf8').split('\n').filter(line => line.startsWith(PREFIX));
    if (!lines.length) throw new Error(`No ${PREFIX.trim()} line in ${path}`);
    return lines.reduce((into, line) => merge(into, JSON.parse(line.slice(PREFIX.length)) as Aggregate), total);
  }, {} as Aggregate);
}

const FLAG = '--report';
if (process.argv.includes(FLAG)) {
  const paths = process.argv.slice(2).filter(a => a !== '--' && a !== FLAG && !a.endsWith('botStressReport.ts'));
  process.stdout.write(renderReport(readRuns(paths) as Node));
}
