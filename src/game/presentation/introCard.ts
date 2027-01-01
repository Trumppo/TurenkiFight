/**
 * The match intro: who is fighting, in what costume and of which type, shown
 * over the arena for the opening countdown only. Presentation only; the card
 * never takes a pointer, and it is removed from view before the first fight tick.
 *
 * The rows are built from the same identity the HUD uses (slot, name, costume,
 * fighter type), so a name or costume shown here is the one that fights.
 */
import { isLookId, LOOK_NAMES, lookTypeLabel } from '../session/playerIdentity';

export type IntroRow = {
  readonly slot: string;
  /** The typed name, `BOT` for a bot, or empty when the slot has none. */
  readonly name: string;
  readonly look: string;
  /** The costume's name, or the look id for an unknown look. */
  readonly costume: string;
  /** The fighter type in capitals, or empty for an unknown look. */
  readonly type: string;
  /** CSS colour of the slot. */
  readonly color: string;
};

/** The row of one fighter; an unknown look keeps its id and has no type. */
export function introRow(slot: string, name: string, look: string, color: string): IntroRow {
  const known = isLookId(look);
  return {
    slot, name, look, color,
    costume: known ? LOOK_NAMES[look] : look,
    type: known ? lookTypeLabel(look) : '',
  };
}

/** The text of a row, as read by the eye: slot and name, then costume and type. */
export function introLines(row: IntroRow): { title: string; detail: string } {
  const title = row.name ? `${row.slot} ${row.name}` : row.slot;
  const detail = row.type ? `${row.costume} · ${row.type}` : row.costume;
  return { title, detail };
}

/**
 * The intro card inside the game frame. Hidden unless rows are given. It opens
 * just below the HUD strip, which sits over the top of the canvas, so that no
 * row is covered by the scoreboard.
 */
export class IntroCard {
  private readonly root: HTMLElement;
  private readonly host: HTMLElement;
  private readonly hud: HTMLElement | null;
  private shown = '';

  constructor(host: HTMLElement, hud: HTMLElement | null = null) {
    this.host = host;
    this.hud = hud;
    this.root = document.createElement('div');
    this.root.className = 'intro-card';
    this.root.setAttribute('aria-hidden', 'true');
    this.root.hidden = true;
    host.append(this.root);
  }

  /**
   * Shows one row per fighter, rebuilding only when they change. `null` or no
   * rows hides the card. `portraitOf` gives each costume's portrait as a URL.
   */
  update(rows: readonly IntroRow[] | null, portraitOf: (look: string) => string): void {
    if (!rows || rows.length === 0) {
      this.root.hidden = true;
      this.shown = '';
      return;
    }
    const key = rows.map(row => [row.slot, row.name, row.look, row.costume, row.type, row.color].join('|')).join(';');
    if (key !== this.shown) {
      this.shown = key;
      this.root.replaceChildren(...rows.map(row => this.cell(row, portraitOf(row.look))));
    }
    // Placed on every frame it is shown: the HUD changes height when the lobby gives
    // way to the countdown, so a position taken once would sit over the fighters.
    this.place();
    this.root.hidden = false;
  }

  /** Top edge of the card: just under the HUD, measured from the frame's padding edge. */
  private place(): void {
    const frame = this.host.getBoundingClientRect();
    const hudBottom = this.hud ? this.hud.getBoundingClientRect().bottom : frame.top;
    const top = `${Math.round(Math.max(0, hudBottom - frame.top - this.host.clientTop) + 4)}px`;
    if (this.root.style.top !== top) this.root.style.top = top;
  }

  destroy(): void {
    this.root.remove();
    this.shown = '';
  }

  private cell(row: IntroRow, portrait: string): HTMLElement {
    const item = document.createElement('div');
    item.className = 'intro-row';
    const image = document.createElement('img');
    image.className = 'intro-portrait';
    image.alt = '';
    if (portrait) image.src = portrait;
    const text = document.createElement('div');
    text.className = 'intro-text';
    const lines = introLines(row);
    const title = document.createElement('span');
    title.className = 'intro-name';
    title.style.setProperty('--player-color', row.color);
    title.textContent = lines.title;
    // The type sits in its own span so that a narrow screen can leave it out; the text is the same.
    const detail = document.createElement('span');
    detail.className = 'intro-kind';
    detail.append(row.costume);
    if (row.type) {
      const type = document.createElement('span');
      type.className = 'intro-type';
      type.textContent = ` · ${row.type}`;
      detail.append(type);
    }
    text.append(title, detail);
    item.append(image, text);
    return item;
  }
}
