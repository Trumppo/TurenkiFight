/**
 * The statistics view of both result cards. One button steps through the places,
 * the match table and, in a series, the series table. Presentation only.
 */
import { STAT_KEYS, statAwards, type MatchStats, type StatKey } from '../simulation/matchStats';

export type ResultStats = { match: MatchStats; series: MatchStats | null };

/** Keyboard and gamepad (Y) both reach the button without a pointer. */
export const STATS_KEY = 'KeyT';
export const STATS_PAD_BUTTON = 3;

const COLUMNS: Record<StatKey, readonly [string, string]> = {
  hits: ['OSUI', 'Hits landed'],
  taken: ['OTTI', 'Hits taken'],
  damage: ['VAHINKO', 'Damage dealt'],
  throws: ['HEITOT', 'Throws'],
  specials: ['ERIK.', 'Special moves'],
  items: ['ESINEET', 'Items picked up'],
  kos: ['KO', 'Knockouts'],
  blocks: ['TORJ.', 'Blocks'],
};

type View = 'places' | 'match' | 'series';

export class StatsPanel {
  private view: View = 'places';
  private data: ResultStats | null = null;
  private label: (id: string) => string = id => id;
  private color: (id: string) => string = () => '';
  private rendered = '';
  private readonly button = document.createElement('button');
  private readonly body = document.createElement('div');

  /**
   * `before` is what the view goes above; the card's own children are hidden by
   * CSS. The button follows the view, or joins the card's own row of buttons.
   */
  constructor(private readonly card: HTMLElement, before: Element | null = null, buttons?: Element | null) {
    this.button.type = 'button';
    this.button.className = 'stats-toggle';
    this.button.hidden = true;
    this.body.className = 'match-stats';
    this.body.hidden = true;
    card.insertBefore(this.body, before);
    if (buttons) buttons.append(this.button);
    else card.insertBefore(this.button, before);
    this.button.addEventListener('click', () => {
      this.button.blur();
      this.next();
    });
  }

  /** The figures of the finished match; null when there are none to show. */
  update(data: ResultStats | null, label: (id: string) => string, color: (id: string) => string): void {
    this.data = data;
    this.label = label;
    this.color = color;
    if (data === null) this.view = 'places';
    this.render();
  }

  /** Back to the places, for the next result. */
  reset(): void {
    this.view = 'places';
    this.data = null;
    this.render();
  }

  next(): void {
    if (this.data === null) return;
    const views: View[] = this.data.series ? ['places', 'match', 'series'] : ['places', 'match'];
    this.view = views[(views.indexOf(this.view) + 1) % views.length]!;
    this.render();
  }

  private render(): void {
    const { data, view } = this;
    const table = data === null || view === 'places' ? null : view === 'series' ? data.series : data.match;
    const names = table === null ? [] : Object.keys(table).map(id => this.label(id));
    const key = JSON.stringify([view, data, names, data ? Object.keys(data.match).map(this.label) : []]);
    if (key === this.rendered) return;
    this.rendered = key;
    this.card.classList.toggle('is-stats', table !== null);
    this.button.hidden = data === null;
    if (data !== null) {
      const next = view === 'places' ? 'TILASTOT' : view === 'match' && data.series ? 'SARJAN TILASTOT' : 'SIJOITUKSET';
      this.button.textContent = `${next} (T / Y)`;
    }
    this.body.hidden = table === null;
    this.body.replaceChildren();
    if (table !== null) this.body.append(...this.content(table, view === 'series'));
  }

  private content(stats: MatchStats, series: boolean): HTMLElement[] {
    const heading = document.createElement('h3');
    heading.textContent = series ? 'SARJAN TILASTOT' : 'OTTELUN TILASTOT';
    const table = document.createElement('table');
    const head = table.createTHead().insertRow();
    for (const [text, title] of [['PELAAJA', 'Player'], ...STAT_KEYS.map(key => COLUMNS[key])]) {
      const cell = document.createElement('th');
      cell.scope = 'col';
      cell.textContent = text!;
      cell.title = title!;
      cell.setAttribute('aria-label', title!);
      head.append(cell);
    }
    const body = table.createTBody();
    for (const [id, entry] of Object.entries(stats)) {
      const row = body.insertRow();
      row.dataset.player = id;
      const name = document.createElement('th');
      name.scope = 'row';
      name.textContent = this.label(id);
      name.style.color = this.color(id);
      row.append(name);
      for (const key of STAT_KEYS) {
        const cell = row.insertCell();
        cell.dataset.stat = key;
        cell.textContent = String(entry[key]);
      }
    }
    const awards = document.createElement('ul');
    awards.className = 'stats-awards';
    for (const award of statAwards(stats)) {
      const item = document.createElement('li');
      const title = document.createElement('strong');
      title.textContent = award.title;
      item.append(title, ` ${award.playerIds.map(id => this.label(id)).join(' & ')} (${award.value})`);
      awards.append(item);
    }
    return [heading, table, awards];
  }
}
