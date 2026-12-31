import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PLAYTEST_FILE_NAME, PlaytestPanel, buildPlaytestExport, playtestEnabled, type PlaytestSource,
} from '../src/game/presentation/playtestExport';
import { emptyStats, type MatchStats } from '../src/game/simulation/matchStats';

const source = (): PlaytestSource => ({
  mode: 'score-brawl',
  arena: 'station',
  endReason: 'time',
  fightTicks: 5430,
  tickRate: 60,
  winner: 'P1',
  durationMinutes: 2,
  botDifficulty: 'normal',
  items: true,
  hazards: false,
  seriesLength: 3,
  seriesMatch: 2,
  fighters: [
    { id: 'P1', archetype: 'heavy', bot: false, place: 1 },
    { id: 'P2', bot: true, place: 2 },
  ],
  stats: { P1: { ...emptyStats(), hits: 4 }, P2: { ...emptyStats(), taken: 4 } },
});

describe('playtest export data', () => {
  it('is opt-in with exactly ?playtest=1', () => {
    expect(playtestEnabled('?playtest=1')).toBe(true);
    expect(playtestEnabled('?arena=mesku&playtest=1')).toBe(true);
    for (const search of ['', '?playtest', '?playtest=0', '?playtest=true', '?playtest=11', '?playtests=1']) {
      expect(playtestEnabled(search), search).toBe(false);
    }
  });

  it('writes exactly the documented fields', () => {
    expect(buildPlaytestExport(source(), 4)).toEqual({
      format: 'turenkifight-playtest',
      schemaVersion: 1,
      rating: 4,
      match: { mode: 'score-brawl', arena: 'station', endReason: 'time', fightSeconds: 91, winner: 'P1' },
      settings: { durationMinutes: 2, botDifficulty: 'normal', items: true, hazards: false },
      series: { length: 3, match: 2 },
      fighters: [
        { slot: 'P1', control: 'human', type: 'heavy', place: 1, stats: { ...emptyStats(), hits: 4 } },
        { slot: 'P2', control: 'bot', type: 'balanced', place: 2, stats: { ...emptyStats(), taken: 4 } },
      ],
    });
  });

  it('copies nothing else, however much the input carries', () => {
    const secret = 'Matti Meikäläinen 192.168.1.20 https://example.test/?q Xbox Controller';
    const extra = { name: secret, alias: secret, userAgent: secret, gamepadId: secret, origin: secret };
    const input = {
      ...source(), ...extra,
      fighters: [
        { id: 'P1', archetype: secret, bot: false, place: 1, ...extra },
        { id: secret, bot: false, place: 2 },
      ],
      stats: { P1: { ...emptyStats(), hits: secret, nested: extra, ...extra }, [secret]: emptyStats() } as unknown as MatchStats,
    };
    const result = buildPlaytestExport(input, 3);
    expect(JSON.stringify(result)).not.toContain('Matti');
    expect(Object.keys(result)).toEqual(['format', 'schemaVersion', 'rating', 'match', 'settings', 'series', 'fighters']);
    expect(result.fighters).toEqual([{ slot: 'P1', control: 'human', type: 'balanced', place: 1, stats: emptyStats() }]);
  });

  it('replaces values outside the closed lists', () => {
    const text = 'some free text';
    const result = buildPlaytestExport({
      ...source(), mode: text, arena: text, endReason: text, winner: text, botDifficulty: text,
      fightTicks: Number.NaN, durationMinutes: 7, seriesLength: 4, seriesMatch: -1,
      items: text as unknown as boolean, stats: null,
    }, 6);
    expect(JSON.stringify(result)).not.toContain(text);
    expect(result.rating).toBeNull();
    expect(result.match).toEqual({ mode: null, arena: null, endReason: null, fightSeconds: null, winner: null });
    expect(result.settings).toEqual({ durationMinutes: null, botDifficulty: null, items: false, hazards: false });
    expect(result.series).toEqual({ length: null, match: null });
    expect(result.fighters.map(fighter => fighter.stats)).toEqual([null, null]);
    for (const rating of [null, 0, 2.5, Number.NaN]) expect(buildPlaytestExport(source(), rating).rating).toBeNull();
    expect(buildPlaytestExport({ ...source(), winner: 'enemies' }, null).match.winner).toBe('enemies');
  });

  it('does not change what it reads', () => {
    const input = source();
    const before = JSON.stringify(input);
    buildPlaytestExport(input, 5);
    expect(JSON.stringify(input)).toBe(before);
  });
});

/** Just enough of a DOM for the panel; the browser spec covers the real one. */
class FakeElement {
  children: FakeElement[] = [];
  listeners: Record<string, ((event: unknown) => void)[]> = {};
  classes = new Set<string>();
  classList = { contains: (name: string) => this.classes.has(name) };
  hidden = false;
  value = '';
  className = '';
  textContent = '';
  download = '';
  href = '';
  type = '';
  constructor(readonly tag: string) {}
  append(...nodes: (FakeElement | string)[]) { this.children.push(...nodes.filter(n => n instanceof FakeElement)); }
  insertBefore(node: FakeElement) { this.children.push(node); }
  attributes: Record<string, string> = {};
  setAttribute(name: string, value: string) { this.attributes[name] = value; }
  removeAttribute(name: string) { delete this.attributes[name]; }
  addEventListener(type: string, listener: (event: unknown) => void) { (this.listeners[type] ??= []).push(listener); }
  contains(node: FakeElement): boolean { return node === this || this.children.some(child => child.contains(node)); }
  click() {
    if (this.tag === 'a') saved.push(this.download);
    this.listeners.click?.forEach(listener => listener({}));
  }
  blur() {}
}

let saved: string[] = [];
let blobs: Blob[] = [];

describe('playtest export panel', () => {
  let card: FakeElement;
  let panel: PlaytestPanel;
  const find = (className: string, node: FakeElement = card): FakeElement | undefined =>
    node.className === className ? node : node.children.map(child => find(className, child)).find(Boolean);
  const press = (code: string, more: object = {}) => panel.key({ code, ...more } as KeyboardEvent);
  const pad = (...buttons: number[]) =>
    panel.pads([{ index: 0, buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: buttons.includes(i) })) }]);
  const last = async () => JSON.parse(await blobs.at(-1)!.text());

  beforeEach(() => {
    saved = [];
    blobs = [];
    vi.useFakeTimers();
    vi.stubGlobal('Node', FakeElement);
    vi.stubGlobal('Option', class extends FakeElement { constructor() { super('option'); } });
    vi.stubGlobal('document', { createElement: (tag: string) => new FakeElement(tag) });
    vi.spyOn(URL, 'createObjectURL').mockImplementation(blob => { blobs.push(blob as Blob); return 'blob:test'; });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    card = new FakeElement('section');
    panel = new PlaytestPanel(card as unknown as HTMLElement, null);
    panel.show(source());
  });
  afterEach(() => {
    vi.runAllTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('saves one file per deliberate key, with the chosen rating', async () => {
    expect(saved).toEqual([]);
    press('Digit4');
    expect(saved).toEqual([]);
    press('KeyE');
    press('KeyE', { repeat: true });
    press('KeyE', { ctrlKey: true });
    expect(saved).toEqual([PLAYTEST_FILE_NAME]);
    expect((await last()).rating).toBe(4);
    press('Digit0');
    press('KeyE');
    expect((await last()).rating).toBeNull();
  });

  it('saves nothing while the reveal runs, behind the statistics or without a result', () => {
    for (const state of ['is-revealing', 'is-stats']) {
      card.classes.add(state);
      press('KeyE');
      find('playtest-save')!.click();
      pad();
      pad(8);
      card.classes.delete(state);
    }
    panel.hide();
    press('KeyE');
    find('playtest-save')!.click();
    expect(saved).toEqual([]);
  });

  it('takes a pad press once, and not one that was held already', async () => {
    pad(8);
    pad(8);
    expect(saved).toEqual([]);
    pad();
    pad(5);
    pad();
    pad(5);
    pad();
    pad(4);
    pad();
    pad(8);
    pad(8);
    expect(saved).toEqual([PLAYTEST_FILE_NAME]);
    expect((await last()).rating).toBe(1);
  });

  it('names only the keys that work, and follows a remap', () => {
    const bound = new Set<string>();
    card = new FakeElement('section');
    panel = new PlaytestPanel(card as unknown as HTMLElement, null, code => bound.has(code));
    panel.show(source());
    const button = find('playtest-save')!;
    const rating = find('playtest-rating')!;
    expect(button.textContent).toBe('TALLENNA JSON (E / VIEW)');
    expect(button.attributes['aria-keyshortcuts']).toBe('E');
    expect(rating.attributes['aria-label']).toContain('näppäimet 0–5, ohjain LB / RB');
    for (const code of ['KeyE', 'Digit3', 'Numpad3', 'Digit4']) bound.add(code);
    panel.describeKeys();
    expect(button.textContent).toBe('TALLENNA JSON (VIEW)');
    expect(button.attributes).not.toHaveProperty('aria-keyshortcuts');
    // The number pad still reaches 4; nothing reaches 3.
    expect(rating.attributes['aria-label']).toContain('näppäimet 0 1 2 4 5, ohjain LB / RB');
    bound.clear();
    panel.describeKeys();
    expect(button.textContent).toBe('TALLENNA JSON (E / VIEW)');
    expect(button.attributes['aria-keyshortcuts']).toBe('E');
  });

  it('forgets the rating for the next result', async () => {
    press('Digit5');
    panel.show(source());
    find('playtest-rating')!.value = '';
    press('KeyE');
    expect((await last()).rating).toBeNull();
  });

  it('keeps only keys aimed at its own controls, and runs Enter and Space on release', () => {
    const button = find('playtest-save')!;
    const event = (target: FakeElement, code: string, repeat = false) =>
      ({ target, code, repeat, preventDefault: vi.fn() }) as unknown as KeyboardEvent;
    expect(panel.ownsKey(event(card, 'Enter'))).toBe(false);
    expect(panel.ownsKey(event(button, 'KeyE'))).toBe(false);
    expect(panel.ownsKey(event(button, 'Escape'))).toBe(false);
    const enter = event(button, 'Enter');
    expect(panel.ownsKey(enter)).toBe(true);
    expect(enter.preventDefault).toHaveBeenCalled();
    expect(panel.ownsKey(event(button, 'Enter', true))).toBe(true);
    expect(saved).toEqual([]);
    const release = (code: string) =>
      button.listeners.keyup!.forEach(listener => listener({ code, preventDefault: () => {} }));
    release('Enter');
    release('Enter');
    expect(saved).toEqual([PLAYTEST_FILE_NAME]);
    expect(panel.ownsKey(event(button, 'Space'))).toBe(true);
    release('Space');
    expect(saved).toHaveLength(2);
  });
});
