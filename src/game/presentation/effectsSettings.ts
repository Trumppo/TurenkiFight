/** The player's choice of impact effects, kept in this browser only. */
export type EffectsLevel = 'full' | 'light' | 'off';

export const EFFECTS_STORAGE_KEY = 'turenkifight.effects';

const LEVELS: readonly EffectsLevel[] = ['full', 'light', 'off'];
const LABELS: Readonly<Record<EffectsLevel, { short: string; long: string }>> = {
  full: { short: 'FX FULL', long: 'full: bursts, dust, screen shake and flash' },
  light: { short: 'FX LOW', long: 'low: smaller bursts and shake, no flash' },
  off: { short: 'FX OFF', long: 'off: still hit markers only' },
};

type Store = Pick<Storage, 'getItem' | 'setItem'>;

const browserStorage = (): Store | undefined => {
  try { return window.localStorage; } catch { return undefined; }
};

export function loadEffectsLevel(storage: Store | undefined = browserStorage()): EffectsLevel {
  try {
    const raw = storage?.getItem(EFFECTS_STORAGE_KEY);
    return LEVELS.find(level => level === raw) ?? 'full';
  } catch {
    return 'full';
  }
}

export function saveEffectsLevel(level: EffectsLevel, storage: Store | undefined = browserStorage()): void {
  try { storage?.setItem(EFFECTS_STORAGE_KEY, level); } catch { /* Storage is optional. */ }
}

export const nextEffectsLevel = (level: EffectsLevel): EffectsLevel => LEVELS[(LEVELS.indexOf(level) + 1) % LEVELS.length]!;

let current: EffectsLevel | undefined;

/** The level in use; read every frame, so it is loaded once. */
export const effectsLevel = (): EffectsLevel => current ??= loadEffectsLevel();

/** A button that steps through the levels, shown with the audio controls. */
export function createEffectsButton(): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.id = 'effects-level';
  const render = (): void => {
    const level = effectsLevel();
    button.textContent = LABELS[level].short;
    button.dataset.level = level;
    button.title = `Impact effects ${LABELS[level].long}`;
    button.setAttribute('aria-label', `Impact effects ${LABELS[level].long}. Press to change.`);
  };
  button.addEventListener('click', event => {
    current = nextEffectsLevel(effectsLevel());
    saveEffectsLevel(current);
    render();
    // A pointer click gives the keyboard back to the game; a key press keeps the focus.
    if (event.detail > 0) button.blur();
  });
  // The game captures Enter and Space on the window; on this button they press it.
  const keepKey = (event: KeyboardEvent): void => {
    if (event.code === 'Enter' || event.code === 'NumpadEnter' || event.code === 'Space') event.stopPropagation();
  };
  button.addEventListener('keydown', keepKey);
  button.addEventListener('keyup', keepKey);
  render();
  return button;
}
