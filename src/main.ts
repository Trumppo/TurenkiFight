import type Phaser from 'phaser';
import './style.css';
import './titleScreen.css';
import { mountTitleScreen } from './game/presentation/titleScreen';
import { VIEWPORT } from './game/presentation/viewport';
import { resolveArenaSelection } from './game/presentation/arenaVisuals';
import { audioControlsHost, createAudioPresentation } from './game/presentation/audio/audioControls';
import { MENU_RETURN_KEY } from './game/presentation/menuNav';

document.body.classList.add('onboarding-active');
const onboarding = document.getElementById('onboarding');
if (onboarding) mountTitleScreen(onboarding);
const mainMenu = document.querySelector<HTMLElement>('#main-menu')!;
const onlineMenu = document.querySelector<HTMLElement>('#online-menu')!;
const audioPresentation = createAudioPresentation(null);
let game: Phaser.Game | null = null;
let entered = false;

function items(): HTMLElement[] {
  return Array.from((mainMenu.hidden ? onlineMenu : mainMenu).querySelectorAll('[data-route]'));
}

function moveFocus(delta: number): void {
  const options = items();
  const index = options.indexOf(document.activeElement as HTMLElement);
  options[(index + delta + options.length) % options.length]?.focus();
}

function showMenu(online: boolean): void {
  mainMenu.hidden = online;
  onlineMenu.hidden = !online;
  if (onboarding) onboarding.dataset.screen = online ? 'online' : 'menu';
  (online ? items()[0] : mainMenu.querySelector<HTMLElement>('[data-route="online"]'))?.focus();
}

type GameModules = { Phaser: typeof Phaser; StationScene: typeof import('./game/presentation/StationScene').StationScene };
let gameModules: Promise<GameModules> | undefined;
/**
 * Phaser and the station scene are not needed to show the title screen, so they
 * are not loaded with it. They load once, in the background after the page has
 * loaded, or when a local match starts if that has not happened yet. A failed
 * load is not retried within the page: the browser keeps the failed module, so
 * the retry in the lobby reloads the page (see showGameLoad).
 */
function loadGameModules(): Promise<GameModules> {
  gameModules ??= Promise.all([import('phaser'), import('./game/presentation/StationScene')])
    .then(([phaser, scene]) => ({
      // The package's default export, as `import Phaser from 'phaser'` gives it.
      Phaser: (phaser as unknown as { default: typeof Phaser }).default,
      StationScene: scene.StationScene,
    }))
    .catch((error: unknown) => {
      gameModules = undefined;
      throw error;
    });
  return gameModules;
}
window.addEventListener('load', () => {
  const prefetch = (): void => { loadGameModules().catch(() => undefined); };
  if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(prefetch);
  else window.setTimeout(prefetch, 200);
}, { once: true });

const RETRY_LOCAL_KEY = 'turenki-retry-local';
const loadStatus = document.getElementById('game-load');
const loadMessage = document.getElementById('game-load-message');
const loadRetry = document.getElementById('game-load-retry') as HTMLButtonElement | null;
/**
 * Every lobby button that starts a match. None works before the game is loaded.
 * The station scene owns the disabled state of START MATCH and ALL BOTS from its
 * first frame; the others it never disables, so they are enabled again here.
 */
const MATCH_BUTTON_IDS = ['start-match', 'all-bots-match', 'practice-match', 'campaign-match', 'tournament-match'];
const matchButtons = MATCH_BUTTON_IDS
  .map(id => document.getElementById(id) as HTMLButtonElement | null)
  .filter((button): button is HTMLButtonElement => button !== null);
const sceneOwnedButtons = new Set<string>(['start-match', 'all-bots-match']);
let gameLoadFailed = false;

/**
 * While the game loads, the lobby's match buttons are disabled and the lobby says
 * so. A failed load keeps them disabled and moves focus to the retry.
 */
function showGameLoad(state: 'loading' | 'failed'): void {
  if (!loadStatus || !loadMessage || !loadRetry) return;
  gameLoadFailed = state === 'failed';
  loadStatus.hidden = false;
  for (const button of matchButtons) button.disabled = true;
  loadMessage.textContent = state === 'loading' ? 'Ladataan…' : 'Pelin lataaminen epäonnistui.';
  loadRetry.hidden = state !== 'failed';
  if (gameLoadFailed) loadRetry.focus();
}

function hideGameLoad(): void {
  gameLoadFailed = false;
  if (loadStatus) loadStatus.hidden = true;
  for (const button of matchButtons) {
    if (!sceneOwnedButtons.has(button.id)) button.disabled = false;
  }
}

let starting = false;
/** A failed load shows an error with a retry, rather than a silent reload. */
async function startLocalGame(): Promise<void> {
  if (game || starting) return;
  starting = true;
  showGameLoad('loading');
  try {
    const { Phaser: PhaserLib, StationScene } = await loadGameModules();
    game = new PhaserLib.Game({
      type: PhaserLib.AUTO,
      parent: 'game',
      width: VIEWPORT.renderWidth,
      height: VIEWPORT.renderHeight,
      backgroundColor: '#172536',
      pixelArt: true,
      antialias: false,
      scale: { mode: PhaserLib.Scale.FIT, autoCenter: PhaserLib.Scale.CENTER_BOTH },
      scene: [new StationScene(arenaSelection, 'score-brawl', audioPresentation)],
    });
    if (import.meta.env.DEV) (window as typeof window & { __turenkiGame?: Phaser.Game }).__turenkiGame = game;
    hideGameLoad();
  } catch (error) {
    starting = false;
    console.error('The local game could not be loaded.', error);
    showGameLoad('failed');
  }
}

// A module that failed to load stays failed for the life of the page, so the retry
// reloads the page and goes straight back into the local lobby.
loadRetry?.addEventListener('click', () => {
  try { window.sessionStorage.setItem(RETRY_LOCAL_KEY, '1'); } catch { /* Storage is optional. */ }
  window.location.reload();
});

function enterLocal(): void {
  if (entered || !onboarding) return;
  entered = true;
  onboarding.hidden = true;
  document.querySelector('main')?.removeAttribute('inert');
  document.body.classList.remove('onboarding-active');
  audioPresentation.mountControls(audioControlsHost());
  void startLocalGame();
}

onboarding?.addEventListener('click', event => {
  const choice = (event.target as Element).closest<HTMLElement>('[data-route]');
  if (entered || !choice || !items().includes(choice)) return;
  void audioPresentation.director.unlock();
  switch (choice.dataset.route) {
    case 'online': showMenu(true); break;
    case 'back': showMenu(false); break;
    case 'local':
      enterLocal();
      break;
    // Create and join are ordinary relative links, including on GitHub Pages.
  }
});

items()[0]?.focus({ preventScroll: true });
document.addEventListener('keydown', event => {
  if (entered) return;
  if (event.key.startsWith('Arrow')) {
    event.preventDefault();
    moveFocus(event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1);
  } else if (event.repeat && (event.key === 'Enter' || event.key === ' ')) {
    event.preventDefault();
  } else if (event.key === 'Escape' && !onlineMenu.hidden) {
    event.preventDefault();
    showMenu(false);
  }
  // Tab and Enter use native focus and activation.
});

let previousPadButtons = new Map<number, boolean>();
function pollGamepadActivation(): void {
  // The game reads the pad itself once it is running; until then this loop keeps
  // watching, because a failed load needs A or Start to reach its retry.
  if (game) return;
  const current = new Map<number, boolean>();
  let edge = -1;
  for (const pad of navigator.getGamepads?.() ?? []) {
    pad?.buttons.forEach((button, index) => {
      const key = pad.index * 32 + index;
      current.set(key, button.pressed);
      if (button.pressed && !previousPadButtons.get(key) && edge < 0) edge = index;
    });
  }
  previousPadButtons = current;
  if (gameLoadFailed) {
    // The error view has one action: its retry, on A or Start.
    if (edge === 0 || edge === 9) loadRetry?.click();
  } else if (!entered) {
    if (edge === 12 || edge === 14) moveFocus(-1);
    else if (edge === 13 || edge === 15) moveFocus(1);
    else if (edge === 1 && !onlineMenu.hidden) showMenu(false);
    else if (edge === 0 || edge === 9) {
      const choices = items();
      (choices.find(choice => choice === document.activeElement) ?? choices[0])?.click();
    }
  }
  requestAnimationFrame(pollGamepadActivation);
}
requestAnimationFrame(pollGamepadActivation);

const arenaSelection = resolveArenaSelection(window.location.search);
document.documentElement.dataset.visualStyle = arenaSelection.style;
const pageDescription = document.querySelector('.page-header p');
if (pageDescription) {
  if (arenaSelection.notice) pageDescription.textContent = arenaSelection.notice;
  else if (arenaSelection.manifest.id === 'kkauppa') pageDescription.textContent = 'K-kauppa · interior 2.5D arena prototype';
  else if (arenaSelection.manifest.id !== 'station') pageDescription.textContent = `${arenaSelection.manifest.displayName} · evening 2.5D arena prototype`;
}

const arenaSelect = document.getElementById('arena-select') as HTMLSelectElement | null;
if (arenaSelect) {
  arenaSelect.value = arenaSelection.manifest.id;
  arenaSelect.addEventListener('change', () => {
    const next = new URL(window.location.href);
    if (arenaSelect.value === 'station') next.searchParams.delete('arena');
    else next.searchParams.set('arena', arenaSelect.value);
    window.location.assign(next);
  });
}

const displayScale = new URLSearchParams(window.location.search).get('scale') === '2' ? '2' : 'fit';
if (displayScale === '2') document.body.classList.add('integer-scale-2');
const scaleSelect = document.getElementById('display-scale') as HTMLSelectElement | null;
if (scaleSelect) {
  scaleSelect.value = displayScale;
  scaleSelect.addEventListener('change', () => {
    const next = new URL(window.location.href);
    if (scaleSelect.value === '2') next.searchParams.set('scale', '2');
    else next.searchParams.delete('scale');
    window.location.assign(next);
  });
}

// An arena chosen with the arrows or a gamepad reloads the page: return to the lobby.
let returnTo: string | null = null;
try {
  returnTo = window.sessionStorage.getItem(MENU_RETURN_KEY);
  window.sessionStorage.removeItem(MENU_RETURN_KEY);
} catch { /* Storage is optional. */ }
if (returnTo) {
  const id = returnTo;
  enterLocal();
  const refocus = (): void => {
    if (document.querySelector('#player-hud .is-lobby-slot')) document.getElementById(id)?.focus();
    else requestAnimationFrame(refocus);
  };
  requestAnimationFrame(refocus);
}

// The retry of a failed game load comes back here: enter the local lobby again.
let retryLocal = false;
try {
  retryLocal = window.sessionStorage.getItem(RETRY_LOCAL_KEY) === '1';
  window.sessionStorage.removeItem(RETRY_LOCAL_KEY);
} catch { /* Storage is optional. */ }
if (retryLocal) enterLocal();
