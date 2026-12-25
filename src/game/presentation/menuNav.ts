/**
 * Couch navigation of the lobby forms: one focused control at a time, moved and
 * changed with the arrow keys or a gamepad. Presentation only.
 */
export type MenuAction = 'up' | 'down' | 'left' | 'right' | 'press' | 'back';
export type PadMenuAction = MenuAction | 'previous-fighter' | 'next-fighter';

/** Set before a choice that reloads the page, so the lobby comes back with its focus. */
export const MENU_RETURN_KEY = 'turenkifight.menu-return';

type PadLike = {
  readonly index: number;
  readonly axes: ArrayLike<number>;
  readonly buttons: ReadonlyArray<{ readonly pressed?: boolean } | undefined>;
};

// Standard mapping: A, B, LB, RB and the D-pad.
const BUTTONS: ReadonlyArray<readonly [number, PadMenuAction]> = [
  [0, 'press'], [1, 'back'], [4, 'previous-fighter'], [5, 'next-fighter'],
  [12, 'up'], [13, 'down'], [14, 'left'], [15, 'right'],
];
const STICK = 0.6;

function heldActions(pad: PadLike): Set<PadMenuAction> {
  const held = new Set<PadMenuAction>();
  for (const [index, action] of BUTTONS) if (pad.buttons[index]?.pressed) held.add(action);
  const x = pad.axes[0] ?? 0;
  const y = pad.axes[1] ?? 0;
  if (x < -STICK) held.add('left');
  if (x > STICK) held.add('right');
  if (y < -STICK) held.add('up');
  if (y > STICK) held.add('down');
  return held;
}

/** Turns held buttons into single presses. What is held on first sight is not a press. */
export class PadMenuReader {
  private held = new Map<number, Set<PadMenuAction>>();

  read(pads: ReadonlyArray<PadLike | null>): Array<{ pad: number; action: PadMenuAction }> {
    const actions: Array<{ pad: number; action: PadMenuAction }> = [];
    const next = new Map<number, Set<PadMenuAction>>();
    for (const pad of pads) {
      if (!pad) continue;
      const now = heldActions(pad);
      const before = this.held.get(pad.index);
      if (before) for (const action of now) if (!before.has(action)) actions.push({ pad: pad.index, action });
      next.set(pad.index, now);
    }
    this.held = next;
    return actions;
  }

  /** Call while no menu is shown: buttons then held do not act on the next one. */
  reset(): void { this.held.clear(); }
}

/** The controls of the given containers that can be used now, in the order given. */
export function menuControls(roots: readonly string[]): HTMLElement[] {
  return roots.flatMap(root => Array.from(document.querySelectorAll<HTMLElement>(
    `${root} :is(select, button, input)`)))
    .filter(element => !element.matches(':disabled') && element.closest('[hidden]') === null &&
      element.getClientRects().length > 0);
}

function focusControl(element: HTMLElement | undefined): void {
  if (!element) return;
  element.focus({ preventScroll: true, focusVisible: true } as FocusOptions);
  element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function changeSelect(select: HTMLSelectElement, delta: number): void {
  const count = select.options.length;
  if (count < 2) return;
  if (select.dataset.menuReturn !== undefined) {
    try { window.sessionStorage.setItem(MENU_RETURN_KEY, select.id); } catch { /* Storage is optional. */ }
  }
  select.selectedIndex = (select.selectedIndex + delta + count) % count;
  select.dispatchEvent(new Event('input', { bubbles: true }));
  select.dispatchEvent(new Event('change', { bubbles: true }));
  // A change handler may hand the keyboard back to the game; the menu keeps it.
  focusControl(select);
}

/** One step of the menu. Without a focused control, anything but `back` enters it. */
export function menuStep(roots: readonly string[], action: MenuAction): void {
  const controls = menuControls(roots);
  const current = document.activeElement as HTMLElement | null;
  const index = current ? controls.indexOf(current) : -1;
  if (action === 'back') {
    if (index >= 0) current?.blur();
    return;
  }
  if (index < 0) {
    focusControl(controls[0]);
    return;
  }
  const move = (delta: number): void => focusControl(controls[(index + delta + controls.length) % controls.length]);
  if (action === 'up') move(-1);
  else if (action === 'down') move(1);
  else if (current instanceof HTMLSelectElement) changeSelect(current, action === 'left' ? -1 : 1);
  else if (action === 'press') current?.click();
  else move(action === 'left' ? -1 : 1);
}

/**
 * Arrow keys, Enter, Space and Esc while a control of the menu is in use.
 * Returns true when the key belongs to the menu and not to the game.
 */
export function menuKey(event: KeyboardEvent, roots: readonly string[]): boolean {
  const target = event.target as HTMLElement | null;
  const inMenu = !!target && menuControls(roots).includes(target);
  // ↑/↓ on the game surface enter the menu.
  if (!inMenu) {
    const onGame = target === document.body || target instanceof HTMLCanvasElement;
    if (!onGame || (event.code !== 'ArrowUp' && event.code !== 'ArrowDown')) return false;
    event.preventDefault();
    menuStep(roots, 'down');
    return true;
  }
  const textField = target instanceof HTMLInputElement;
  switch (event.code) {
    case 'ArrowUp': menuStep(roots, 'up'); break;
    case 'ArrowDown': menuStep(roots, 'down'); break;
    case 'ArrowLeft': case 'ArrowRight':
      if (textField) return true; // Move the caret.
      menuStep(roots, event.code === 'ArrowLeft' ? 'left' : 'right');
      break;
    case 'Escape': menuStep(roots, 'back'); break;
    case 'Enter': case 'NumpadEnter': case 'Space':
      if (!(target instanceof HTMLSelectElement)) return true; // Native typing and activation.
      menuStep(roots, 'press');
      break;
    default: return false;
  }
  event.preventDefault();
  return true;
}

/**
 * A control used with the pointer gives the keyboard back, so that Enter still
 * starts the match and Space does not press the same button again.
 */
export function releasePointerFocus(roots: readonly string[]): () => void {
  const selector = roots.map(root => `${root} :is(select, button)`).join(', ');
  let pointed: HTMLElement | null = null;
  const down = (event: Event): void => {
    pointed = (event.target as Element).closest<HTMLElement>(selector);
  };
  const up = (): void => {
    const control = pointed;
    // After the click that this release produces. A select is still open here.
    if (control && !(control instanceof HTMLSelectElement)) setTimeout(() => { pointed = null; control.blur(); });
  };
  const change = (event: Event): void => {
    if (event.target === pointed) { pointed?.blur(); pointed = null; }
  };
  const key = (): void => { pointed = null; };
  document.addEventListener('pointerdown', down);
  document.addEventListener('pointerup', up);
  document.addEventListener('change', change);
  document.addEventListener('keydown', key, true);
  return () => {
    document.removeEventListener('pointerdown', down);
    document.removeEventListener('pointerup', up);
    document.removeEventListener('change', change);
    document.removeEventListener('keydown', key, true);
  };
}
