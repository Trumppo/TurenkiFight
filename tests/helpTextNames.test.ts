import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LOOK_IDS, LOOK_NAMES } from '../src/game/session/playerIdentity';

/**
 * The help pages list every costume with its special move. Each list must name the costumes in slot order, using
 * the current names from LOOK_NAMES, and must not mention a name that has been retired.
 */
const HELP_LISTS: ReadonlyArray<{ file: string; marker: string }> = [
  { file: 'index.html', marker: 'Erikoisliikkeet:' },
  { file: 'online.html', marker: 'Special moves:' },
];
const RETIRED_NAMES = ['BLUE JACKET', 'HOODED STUDENT', 'COMMUTER'];

/** The text of one help list: from its marker to the end of that paragraph. */
function helpList(file: string, marker: string): string {
  const html = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
  const start = html.indexOf(marker);
  expect(start, `${file} has the "${marker}" list`).toBeGreaterThanOrEqual(0);
  return html.slice(start, html.indexOf('</p>', start));
}

describe.each(HELP_LISTS)('special-move help in $file', ({ file, marker }) => {
  it('names every costume from LOOK_NAMES, once each, in slot order', () => {
    const list = helpList(file, marker);
    const positions = LOOK_IDS.map(look => {
      const name = LOOK_NAMES[look];
      expect(list.split(name).length - 1, `${name} appears once`).toBe(1);
      return list.indexOf(name);
    });
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });

  it('mentions no retired costume name', () => {
    const list = helpList(file, marker);
    for (const retired of RETIRED_NAMES) expect(list, retired).not.toContain(retired);
  });
});
