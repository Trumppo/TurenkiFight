import Phaser from 'phaser';
import { StationScene } from './game/presentation/StationScene';
import './style.css';
import './titleVariants.css';
import { mountTitleVariant, resolveTitleVariant } from './game/presentation/titleVariant';
import { VIEWPORT } from './game/presentation/viewport';
import { resolveArenaSelection } from './game/presentation/arenaVisuals';
import { audioControlsHost, createAudioPresentation } from './game/presentation/audio/audioControls';
import { MENU_RETURN_KEY } from './game/presentation/menuNav';

document.body.classList.add('onboarding-active');
const onboarding = document.getElementById('onboarding');
if (onboarding) mountTitleVariant(onboarding, resolveTitleVariant(window.location.search));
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

function startLocalGame(): void {
  if (game) return;
  game = new Phaser.Game({
    type: Phaser.AUTO,
    parent: 'game',
    width: VIEWPORT.renderWidth,
    height: VIEWPORT.renderHeight,
    backgroundColor: '#172536',
    pixelArt: true,
    antialias: false,
    scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
    scene: [new StationScene(arenaSelection, 'score-brawl', audioPresentation)],
  });
  if (import.meta.env.DEV) (window as typeof window & { __turenkiGame?: Phaser.Game }).__turenkiGame = game;
}

function enterLocal(): void {
  if (entered || !onboarding) return;
  entered = true;
  onboarding.hidden = true;
  document.querySelector('main')?.removeAttribute('inert');
  document.body.classList.remove('onboarding-active');
  audioPresentation.mountControls(audioControlsHost());
  startLocalGame();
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
  if (entered) return;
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
  if (edge === 12 || edge === 14) moveFocus(-1);
  else if (edge === 13 || edge === 15) moveFocus(1);
  else if (edge === 1 && !onlineMenu.hidden) showMenu(false);
  else if (edge === 0 || edge === 9) {
    const choices = items();
    (choices.find(choice => choice === document.activeElement) ?? choices[0])?.click();
  }
  if (!entered) requestAnimationFrame(pollGamepadActivation);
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
