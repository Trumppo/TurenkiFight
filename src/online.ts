import Phaser from 'phaser';
import './style.css';
import { AgentControl, agentNameFrom, exposeAgentControl } from './game/agent/agentControl';
import {
  createRejoinToken, OnlineMatchController, type OnlineConnectionState,
} from './game/networking/onlineMatchController';
import { clearResumeHint, loadResumeHint, saveResumeHint } from './game/networking/resumeHint';
import { defaultServerUrl, isPageHostServer, resolveServerUrl, sessionScheme } from './game/networking/wsEndpoint';
import { isRejoinToken, type RoomConfiguration } from './game/session/sessionEnvelope';
import { matchOptionsSetup, type BotDifficulty } from './game/simulation/matchOptions';
import { matchWinnerSide, type SeriesLength } from './game/simulation/series';
import { seriesKicker, seriesResultText } from './game/presentation/seriesText';
import { VICTORY_POSE_STEP_MS, VictoryPoseView, victoryPoseWinner } from './game/presentation/victoryPose';
import { OnlineScene } from './game/presentation/OnlineScene';
import { createNetOverlay } from './game/presentation/netOverlay';
import type { GameState } from './game/simulation/types';
import { KEYBOARD_LAYOUTS, keyboardPlayerInput } from './game/input/keyboardMapping';
import { GAMEPAD_BUTTONS, withGamepads } from './game/input/gamepadMapping';
import { VIEWPORT } from './game/presentation/viewport';
import { menuStep, PadMenuReader } from './game/presentation/menuNav';
import { StatsPanel, STATS_KEY, STATS_PAD_BUTTON } from './game/presentation/statsPanel';
import { playerColor } from './game/presentation/visualTheme';
import { arenaBackdropTextureKey, resolveArenaSelection } from './game/presentation/arenaVisuals';
import {
  cleanDisplayName, DISPLAY_NAME_MAX_CODE_POINTS, isLookId, LOOK_IDS, LOOK_NAMES, lookTypeLabel, lookTypeSummary,
} from './game/session/playerIdentity';

/**
 * Online entry page.
 *
 * `?server=ws://HOST:PORT&player=P1` connects immediately when the server is on
 * the page's own host. Without both parameters, or for a server elsewhere, the
 * in-page form is shown filled in instead. The page samples the same
 * keyboard layout as the local game, sends canonical `InputFrame`s through the
 * shared session client and renders interpolated snapshots. Only the own
 * fighter is drawn ahead from the input sent (`ownPrediction.ts`).
 *
 * F3 or `?diag=1` opens the network diagnostics view.
 *
 * Development switches: `?predict=off` draws the own fighter from snapshots
 * only, `?lead=fixed` sends input a fixed few ticks ahead, `?agent=NAME` hands
 * this tab's fighter to an external agent (`docs/AGENT_BROWSER_PLAY.md`).
 */

const STATE_LABEL: Record<OnlineConnectionState, string> = {
  idle: 'idle',
  connecting: 'connecting',
  joined: 'joined',
  running: 'running',
  ended: 'ended',
  closed: 'closed',
  error: 'error',
};

const params = new URLSearchParams(window.location.search);
const requestedRoomAction = params.get('action');
const arenaSelection = resolveArenaSelection(window.location.search);
// The LAN host marks the pages it serves: the match server is then this very
// origin. Vite dev and static hosting keep the local default.
const hostMeta = document.querySelector<HTMLMetaElement>('meta[name="turenkifight-match-host"]');
const pageServerUrl = hostMeta
  ? `${sessionScheme(window.location.protocol)}://${window.location.host}`
  : defaultServerUrl(window.location.protocol);
const pageDescription = document.querySelector('.page-header p');
if (pageDescription) {
  if (arenaSelection.notice) pageDescription.textContent = arenaSelection.notice;
  else if (arenaSelection.manifest.id !== 'station') pageDescription.textContent = `Remote authoritative match · arena: ${arenaSelection.manifest.displayName}`;
}
const serverParam = params.get('server')?.trim() ?? '';
const playerParam = (params.get('player')?.trim().toUpperCase() ?? '');
const roomParam = (params.get('room')?.trim().toUpperCase() ?? '');
const setup = document.getElementById('online-setup') as HTMLElement;
const form = document.getElementById('online-connect-form') as HTMLFormElement;
const serverInput = document.getElementById('server-url') as HTMLInputElement;
const roomInput = document.getElementById('room-code') as HTMLInputElement;
const playerSelect = document.getElementById('player-slot') as HTMLSelectElement;
const roomAction = document.getElementById('room-action') as HTMLSelectElement;
const roomMode = document.getElementById('room-mode') as HTMLSelectElement;
const roomArena = document.getElementById('room-arena') as HTMLSelectElement;
const roomPlayerCount = document.getElementById('room-player-count') as HTMLSelectElement;
const roomDuration = document.getElementById('room-duration') as HTMLSelectElement;
const roomBotCount = document.getElementById('room-bot-count') as HTMLSelectElement;
const roomBotDifficulty = document.getElementById('room-bot-difficulty') as HTMLSelectElement;
const roomItems = document.getElementById('room-items') as HTMLSelectElement;
const roomEvents = document.getElementById('room-events') as HTMLSelectElement;
const roomSeries = document.getElementById('room-series') as HTMLSelectElement;
const lobbyBots = document.getElementById('online-lobby-bots') as HTMLSelectElement;
const lobbyBotsRow = document.getElementById('online-lobby-bots-row') as HTMLElement;
// On the LAN host one computer is one player: the server picks the slot, and
// only the room choice is asked. An explicit ?server= link keeps every field.
const autoSlot = hostMeta !== null && !serverParam;
function hideField(control: HTMLElement): void {
  control.hidden = true;
  const label = document.querySelector<HTMLElement>(`label[for="${control.id}"]`);
  if (label) label.hidden = true;
}
if (autoSlot) {
  hideField(serverInput);
  hideField(playerSelect);
  if (hostMeta?.dataset.roomCode !== 'required') hideField(roomInput);
}
const errorBox = document.getElementById('online-error') as HTMLElement;
const statusEl = document.getElementById('online-status') as HTMLElement;
const metricsEl = document.getElementById('online-metrics') as HTMLElement;
const keysEl = document.getElementById('online-keys') as HTMLElement;
const leaveButton = document.getElementById('online-leave') as HTMLButtonElement | null;
const lobbyPanel = document.getElementById('online-lobby') as HTMLElement;
const lobbySummary = document.getElementById('online-lobby-summary') as HTMLElement;
const lobbyRoster = document.getElementById('online-lobby-roster') as HTMLElement;
const readyButton = document.getElementById('online-ready') as HTMLButtonElement;
const hostStartButton = document.getElementById('online-host-start') as HTMLButtonElement;
const fightHud = document.getElementById('fight-hud') as HTMLElement;
const resultCard = document.getElementById('online-result') as HTMLElement;
const resultWinner = document.getElementById('online-result-winner') as HTMLElement;
const resultReason = document.getElementById('online-result-reason') as HTMLElement;
const resultTies = document.getElementById('online-result-ties') as HTMLElement;
const resultPodium = document.getElementById('online-result-podium') as HTMLOListElement;
const resultRest = document.getElementById('online-result-rest') as HTMLElement;
const rematchStatus = document.getElementById('online-rematch-status') as HTMLElement;
const rematchButton = document.getElementById('online-rematch') as HTMLButtonElement;
const lobbyButton = document.getElementById('online-to-lobby') as HTMLButtonElement;
const resultNext = document.getElementById('online-result-next') as HTMLElement;
const resultKicker = document.getElementById('online-result-kicker') as HTMLElement;
const resultSeries = document.getElementById('online-result-series') as HTMLElement;
const resultChampion = document.getElementById('online-result-champion') as HTMLImageElement;
const lobbyWait = document.getElementById('online-lobby-wait') as HTMLElement;
const lobbyConfig = document.getElementById('online-lobby-config') as HTMLElement;
const lobbyMode = document.getElementById('lobby-mode') as HTMLSelectElement;
const lobbyArena = document.getElementById('lobby-arena') as HTMLSelectElement;
const lobbyPlayerCount = document.getElementById('lobby-player-count') as HTMLSelectElement;
const lobbyDuration = document.getElementById('lobby-duration') as HTMLSelectElement;
const lobbyBotDifficulty = document.getElementById('lobby-bot-difficulty') as HTMLSelectElement;
const lobbyItems = document.getElementById('lobby-items') as HTMLSelectElement;
const lobbyEvents = document.getElementById('lobby-events') as HTMLSelectElement;
const lobbySeries = document.getElementById('lobby-series') as HTMLSelectElement;
for (const [target, source] of [[lobbyMode, roomMode], [lobbyArena, roomArena], [lobbyDuration, roomDuration],
  [lobbyBotDifficulty, roomBotDifficulty], [lobbyItems, roomItems], [lobbyEvents, roomEvents], [lobbySeries, roomSeries]] as const) {
  for (const option of Array.from(source.options)) target.add(new Option(option.text, option.value));
}
/** The Back / Select / Share button of a standard pad. */
const PAD_BACK = 8;
let rematchWaiting = false;
let rematchMatchId: number | null = null;
let rematchRefusal = '';
let renderedResultKey = '';

const trackedCodes = new Set<string>();
for (const layout of Object.values(KEYBOARD_LAYOUTS)) {
  for (const code of [...layout.moveX, ...layout.moveY, layout.jump, layout.punch, layout.kick, layout.jumpkick]) {
    trackedCodes.add(code);
  }
}
const pressed = new Set<string>();

function typingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' ||
    target.tagName === 'SELECT' || target.tagName === 'BUTTON' || target.isContentEditable;
}

window.addEventListener('keydown', event => {
  if (!trackedCodes.has(event.code) || typingTarget(event.target)) return;
  // Arrows and Space would otherwise scroll the page while playing.
  event.preventDefault();
  pressed.add(event.code);
});
window.addEventListener('keyup', event => {
  if (!trackedCodes.has(event.code)) return;
  pressed.delete(event.code);
});
window.addEventListener('blur', () => {
  pressed.clear();
  // Ends a leased input only: an agent's autopilot plays on without focus.
  agent?.interrupt('blur');
});

// Always null in a production build, which drops the agent code with it.
const agentName = import.meta.env.DEV ? agentNameFrom(params.get('agent')) : null;
let agent: AgentControl | null = null;
// Agent tabs of one browser are separate clients: localStorage would give them
// one rejoin token and one name, so each keeps its own, per tab.
const clientStorage = (): Storage => agentName ? window.sessionStorage : window.localStorage;
const storageSuffix = agentName ? `.agent.${agentName}` : '';
const RESUME_KEY = `turenkifight.online.resume${storageSuffix}`;
const tabStorage = (): Storage => window.sessionStorage;
/** This session has reached a match, so the form should offer the way back. */
let wasInMatch = false;

const unstoredTokens = new Map<string, string>();

/**
 * Kept across reloads, so a dropped player gets their own seat back. One per
 * server address: a server never sees the token another one was given.
 */
function storedRejoinToken(server: string): string | undefined {
  try {
    const key = `turenkifight.online.rejoin${storageSuffix}:${server}`;
    const stored = clientStorage().getItem(key);
    if (isRejoinToken(stored)) return stored;
    const created = createRejoinToken();
    clientStorage().setItem(key, created);
    return created;
  } catch {
    // Storage is optional; the token then lasts as long as the page.
    let token = unstoredTokens.get(server);
    if (token === undefined) unstoredTokens.set(server, token = createRejoinToken());
    return token;
  }
}

const controller = new OnlineMatchController({
  rejoinTokenFor: storedRejoinToken,
  prediction: params.get('predict') !== 'off',
  adaptiveLead: params.get('lead') !== 'fixed',
  onStatus: () => {
    agent?.statusChanged();
    updatePanel();
  },
});
if (agentName) agent = new AgentControl(agentName, controller);
const gamepads = (): ReadonlyArray<Gamepad | null> => navigator.getGamepads?.() ?? [];

/** While a form field is in use the pads do nothing. A hidden field is not in use. */
function fieldActive(): boolean {
  const element = document.activeElement;
  return element instanceof HTMLElement && element.closest('[hidden]') === null &&
    (element.matches('input, textarea, select') || element.isContentEditable);
}

// An agent tab takes no keys or pads, so one device cannot drive two tabs.
controller.setInputReader(() => agent ? agent.input() : withGamepads(
  // Alone at a keyboard, every slot uses the P1 keys.
  keyboardPlayerInput(autoSlot ? 'P1' : controller.playerId || 'P1', code => pressed.has(code)),
  fieldActive() ? [] : gamepads()));

/** Presses the first of these that the player could click now. */
function press(...buttons: HTMLButtonElement[]): string | null {
  const target = buttons.find(button => !button.disabled && button.closest('[hidden]') === null);
  target?.click();
  return target?.id ?? null;
}

// Start presses the one button the lobby or the result card is waiting for,
// Back the way from the result card to the lobby.
let padStartHeld = false;
let padBackHeld = false;
let padStatsHeld = false;
// The D-pad and A fill in the join form and the room lobby; nothing during a match.
const padMenu = new PadMenuReader();
let padInMenu = false;
document.addEventListener('keydown', () => { padInMenu = false; }, true);
document.addEventListener('pointerdown', () => { padInMenu = false; });
function pollPadMenu(): void {
  const menu = !setup.hidden ? ['#online-setup', '#online-identity']
    : !lobbyPanel.hidden ? ['#online-lobby', '#online-identity'] : null;
  if (!menu) {
    padMenu.reset();
    return;
  }
  for (const { action } of padMenu.read(Array.from(gamepads()))) {
    if (action === 'previous-fighter' || action === 'next-fighter') continue;
    padInMenu = true;
    menuStep(menu, action);
  }
}
function pollGamepadButtons(): void {
  pollPadMenu();
  // Tracked even while a field is active, so leaving it with Start held is not a new press.
  const down = (index: number): boolean => Array.from(gamepads()).some(pad => pad?.buttons[index]?.pressed);
  const start = down(GAMEPAD_BUTTONS.start);
  const back = down(PAD_BACK);
  // A field the pad itself chose does not hold Start back.
  if (start && !padStartHeld && (padInMenu || !fieldActive())) press(readyButton, hostStartButton, rematchButton);
  if (back && !padBackHeld && !fieldActive()) press(lobbyButton);
  const stats = down(STATS_PAD_BUTTON);
  if (stats && !padStatsHeld && !resultCard.hidden && !fieldActive()) resultStats.next();
  padStatsHeld = stats;
  padStartHeld = start;
  padBackHeld = back;
}

// The result card from the keyboard. Neither key is a game key, so nobody who is
// still fighting when the match ends presses them by accident.
window.addEventListener('keydown', event => {
  if (event.repeat || resultCard.hidden || typingTarget(event.target)) return;
  if (event.code === 'Enter' || event.code === 'NumpadEnter') press(rematchButton);
  else if (event.code === 'Escape') press(lobbyButton);
  else if (event.code === STATS_KEY) resultStats.next();
});

// A clicked audio control must give the keyboard back: otherwise the game keys
// are ignored and Space presses the button again. Keyboard focus is left alone.
document.addEventListener('pointerup', event => {
  const control = (event.target as Element).closest<HTMLElement>('.audio-controls button, .audio-controls input');
  // After the click or change that this release produces.
  if (control) setTimeout(() => control.blur());
});

// The same for a dropdown choice made with the pointer, which would leave the pad
// and the game keys ignored. A choice made with the keyboard keeps its focus.
let pointerSelect: HTMLSelectElement | null = null;
document.addEventListener('pointerdown', event => {
  pointerSelect = event.target instanceof HTMLSelectElement ? event.target : null;
});
document.addEventListener('keydown', () => { pointerSelect = null; }, true);
document.addEventListener('change', event => {
  if (event.target === pointerSelect) pointerSelect?.blur();
  pointerSelect = null;
});

const identityPanel = document.getElementById('online-identity') as HTMLElement;
const identityName = document.getElementById('identity-name') as HTMLInputElement;
const identityLook = document.getElementById('identity-look') as HTMLSelectElement;
const IDENTITY_STORAGE_KEY = `turenkifight.online.identity${storageSuffix}`;
for (const look of LOOK_IDS) {
  const option = new Option(`${LOOK_NAMES[look]} · ${lookTypeLabel(look)}`, look);
  option.title = lookTypeSummary(look);
  identityLook.add(option);
}
try {
  const stored = JSON.parse(clientStorage().getItem(IDENTITY_STORAGE_KEY) ?? '{}') as { name?: unknown; look?: unknown };
  if (typeof stored.name === 'string') identityName.value = cleanDisplayName(stored.name);
  if (isLookId(stored.look)) identityLook.value = stored.look;
} catch { /* Storage is optional. */ }

/** Sends the choice to the server, which alone decides what everyone sees. */
function applyIdentity(): void {
  const choice = {
    name: cleanDisplayName(identityName.value),
    ...(isLookId(identityLook.value) ? { look: identityLook.value } : {}),
  };
  try { clientStorage().setItem(IDENTITY_STORAGE_KEY, JSON.stringify(choice)); } catch { /* Storage is optional. */ }
  controller.setIdentity(choice);
}

// The native maxlength counts UTF-16 units, so the field is trimmed here instead.
identityName.addEventListener('input', event => {
  if (!(event as InputEvent).isComposing && Array.from(identityName.value).length > DISPLAY_NAME_MAX_CODE_POINTS) {
    identityName.value = cleanDisplayName(identityName.value);
  }
});
identityName.addEventListener('change', () => {
  identityName.value = cleanDisplayName(identityName.value);
  applyIdentity();
});
identityLook.addEventListener('change', applyIdentity);
applyIdentity();

/** "Name · P1" where a name is alone, "Name (P1)" inside a list. */
function playerLabel(playerId: string, inList = false): string {
  if (controller.matchResult?.botPlayerIds?.includes(playerId)) return inList ? `${playerId} (BOT)` : `${playerId} BOT`;
  const name = controller.resultIdentities.get(playerId)?.name;
  if (!name) return playerId;
  return inList ? `${name} (${playerId})` : `${name} · ${playerId}`;
}

let renderedRosterKey = '';

function setText(element: HTMLElement, text: string): void {
  if (element.textContent !== text) element.textContent = text;
}

function setDataState(element: HTMLElement, state: string): void {
  if (element.dataset.state !== state) element.dataset.state = state;
}

function layoutText(playerId: string): string {
  if (autoSlot) {
    const keys = 'WASD move · Space jump · F punch/use item · G kick · H jump kick · F+G throw · F+Space guard · G+Space special';
    return playerId ? `You are ${playerId} · ${keys}` : keys;
  }
  if (playerId === 'P2') {
    return 'P2 layout: arrow keys move · K jump · L punch/use item · J kick · U jump kick · L+J throw · L+K guard · J+K special';
  }
  if (/^P[3-8]$/.test(playerId)) {
    return `${playerId} uses the P1 layout: WASD move · Space jump · F punch/use item · G kick · H jump kick · F+G throw · F+Space guard · G+Space special`;
  }
  return 'P1 layout: WASD move · Space jump · F punch/use item · G kick · H jump kick · F+G throw · F+Space guard · G+Space special';
}

function showError(message: string | null): void {
  errorBox.hidden = message === null;
  setText(errorBox, message ?? '');
}

function updateKeyHint(playerId: string): void {
  setText(keysEl, layoutText(playerId));
}

function ordinal(place: number): string {
  const suffix = place % 100 >= 11 && place % 100 <= 13
    ? 'TH'
    : ({ 1: 'ST', 2: 'ND', 3: 'RD' } as Record<number, string>)[place % 10] ?? 'TH';
  return `${place}${suffix}`;
}

function resultReasonLabel(reason: string): string {
  switch (reason) {
    case 'elimination': return 'ELIMINATION';
    case 'frag-limit': return 'FRAG LIMIT';
    case 'time': return 'TIME';
    case 'waves-cleared': return 'WAVES CLEARED';
    default: return reason;
  }
}

function rematchRefusalText(code: string): string {
  switch (code) {
    case 'rematch-disabled': return 'Rematch is disabled on this server.';
    case 'roster-incomplete': return 'Rematch refused: a player is missing. Only the host can start without them, with at least two players.';
    case 'not-in-results': return 'Rematch is only available after a finished match.';
    default: return `Rematch refused (${code}).`;
  }
}

function clearResultRows(): void {
  resultPodium.replaceChildren();
  resultTies.hidden = true;
  setText(resultTies, '');
  setText(resultRest, '');
  setText(resultKicker, 'MATCH COMPLETE');
  resultWinner.style.removeProperty('--player-color');
  resultSeries.hidden = true;
  setText(resultSeries, '');
  resultChampion.hidden = true;
  resultCard.classList.remove('is-champion');
}

function hideResultCard(): void {
  if (!resultCard.hidden) {
    resultCard.hidden = true;
    stopVictoryPose();
    victoryPose?.hide();
    victoryPoseShown = false;
    clearResultRows();
    setText(resultWinner, '');
    setText(resultReason, '');
    resultWinner.removeAttribute('aria-label');
    resultStats.reset();
  }
  if (fightHud.hidden) fightHud.hidden = false;
  renderedResultKey = '';
  finishReveal();
  revealedResult = '';
}

/** The same flourish as on the local result card, once per finished match. */
let revealedResult = '';
let revealTimer: number | undefined;
/** The victory pose of the finished match (VICTORY-POSE), as on the local card. */
let victoryPose: VictoryPoseView | undefined;
let victoryPoseTimer: number | undefined;
/** Whether the pose replaces the series portrait on this card. */
let victoryPoseShown = false;
function stopVictoryPose(): void {
  window.clearInterval(victoryPoseTimer);
  victoryPoseTimer = undefined;
}
/** Skipping the reveal, or its end, shows the final pose at once. */
function finishVictoryPose(): void {
  if (victoryPoseTimer === undefined) return;
  stopVictoryPose();
  victoryPose?.showLast();
}
function finishReveal(): void {
  window.clearTimeout(revealTimer);
  resultCard.classList.remove('is-revealing');
  finishVictoryPose();
}
function reveal(key: string, startPose: () => void): void {
  if (key === revealedResult) return;
  revealedResult = key;
  // On a short screen the card may lie below the fold.
  requestAnimationFrame(() => resultCard.scrollIntoView({ block: 'nearest' }));
  finishReveal();
  // Before the reduced-motion return: that case still shows the final pose, with no timer.
  startPose();
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  void resultCard.offsetWidth; // Restart the animation.
  resultCard.classList.add('is-revealing');
  revealTimer = window.setTimeout(finishReveal, 1800);
}
// A key or a click shows the finished card at once; the input still does its own job.
document.addEventListener('keydown', finishReveal);
document.addEventListener('click', finishReveal);

const resultStats = new StatsPanel(resultCard, document.getElementById('online-rematch-status'),
  resultCard.querySelector('.online-result-actions'));
const playerColorCss = (id: string): string => `#${playerColor(id).toString(16).padStart(6, '0')}`;

/**
 * The winner of a decided match strikes the victory pose, in place of the series
 * portrait. The same rules as the local card: no pose on a draw or a wave the
 * enemies win, and reduced motion shows the final pose only. Presentation only;
 * the winner comes from the server's result.
 */
function presentVictoryPose(result: NonNullable<OnlineMatchController['matchResult']>, mode: NonNullable<GameState['mode']>): void {
  stopVictoryPose();
  victoryPoseShown = false;
  const top = result.ranking.filter(entry => entry.rank === 1).map(entry => entry.id);
  const side = matchWinnerSide(mode, result.reason, result.winner);
  const winner = victoryPoseWinner({ draw: result.winner === null, winners: top }, side);
  const look = winner === null ? null : (controller.resultIdentities.get(winner)?.look ?? winner);
  const frames = look !== null && isLookId(look) ? onlineScene.victoryPoseUrls(look) : [];
  victoryPose ??= new VictoryPoseView(resultCard, resultWinner);
  if (frames.length === 0) {
    victoryPose.hide();
    return;
  }
  victoryPoseShown = true;
  victoryPose.show(frames);
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || frames.length < 2) {
    victoryPose.showLast();
    return;
  }
  victoryPoseTimer = window.setInterval(() => {
    victoryPose?.advance();
    if (victoryPose?.isLast) stopVictoryPose();
  }, VICTORY_POSE_STEP_MS);
}

/** Displays only server-authored match-end fields. No ranking is reconstructed here. */
function updateResultCard(): void {
  const status = controller.status;
  // `joined` again means the host took the room back to the lobby.
  if (status.state === 'closed' || status.state === 'error' || status.state === 'joined') {
    rematchWaiting = false;
    rematchRefusal = '';
  }
  const result = controller.matchResult;
  const hasResultScreen = status.state === 'ended' && result !== null;

  if (rematchWaiting && controller.rematchRefusedCode !== null) {
    rematchWaiting = false;
    rematchRefusal = rematchRefusalText(controller.rematchRefusedCode);
  }
  const matchId = controller.matchStart?.matchId ?? null;
  if (rematchWaiting && matchId !== null && rematchMatchId !== null && matchId !== rematchMatchId &&
      status.state === 'running') {
    rematchWaiting = false;
    rematchRefusal = '';
    hideResultCard();
    rematchButton.disabled = false;
    return;
  }
  if (!hasResultScreen) {
    if (!rematchWaiting) {
      hideResultCard();
    }
    return;
  }

  resultCard.hidden = false;
  fightHud.hidden = true;
  resultCard.classList.toggle('is-waiting', rematchWaiting);
  if (rematchButton.disabled !== rematchWaiting) rematchButton.disabled = rematchWaiting;
  // In a series the same button plays on, or opens a new series after the last match.
  const series = controller.series;
  const again = series === null ? 'PELAA UUDESTAAN' : series.winner === null ? 'SEURAAVA OTTELU' : 'UUSI SARJA';
  setText(rematchButton, rematchWaiting ? 'WAITING' : again);
  const creator = controller.lobbyState.hostPlayerId === controller.playerId;
  if (lobbyButton.hidden !== !creator) lobbyButton.hidden = !creator;
  setText(resultNext, creator
    ? `${again} (Enter / Start) keeps the rules. TAKAISIN AULAAN (Esc / Back) lets you change them` +
      `${series === null ? '.' : ' and ends the series.'}`
    : `Press ${again} (Enter / Start), or wait: the room creator can take everyone back to the lobby.`);
  const hideRematchStatus = !rematchWaiting && !rematchRefusal;
  if (rematchStatus.hidden !== hideRematchStatus) rematchStatus.hidden = hideRematchStatus;
  setText(rematchStatus, rematchWaiting ? 'Waiting for the others to start the rematch.' : rematchRefusal);

  const mode = controller.latestState()?.mode ?? 'score-brawl';
  const cardKey = JSON.stringify({ result, mode, rematchWaiting, rematchRefusal, series, identities: [...controller.resultIdentities] });
  if (result) reveal(JSON.stringify([controller.matchStart?.matchId ?? null, result]), () => presentVictoryPose(result, mode));
  resultStats.update(controller.matchStats, playerLabel, playerColorCss);
  if (renderedResultKey === cardKey) return;
  renderedResultKey = cardKey;
  clearResultRows();
  if (!result) {
    setText(resultWinner, 'RESULT UNAVAILABLE');
    setText(resultReason, 'The server did not send an authoritative result payload.');
    return;
  }
  const winner = result.winner === null ? null : playerLabel(result.winner);
  setText(resultWinner, winner ?? 'DRAW');
  if (result.winner !== null) resultWinner.style.setProperty('--player-color', playerColorCss(result.winner));
  resultWinner.setAttribute('aria-label', winner === null ? 'Draw' : `Winner: ${winner}`);
  setText(resultReason, `END REASON · ${resultReasonLabel(result.reason)}`);
  if (series !== null) presentSeries(series);

  if (result.winner === null) {
    const tiedEntries = result.ranking.filter(entry => entry.rank === 1);
    const tiedNames = tiedEntries.map(entry => playerLabel(entry.id, true)).join(' · ');
    if (tiedEntries.length > 1) {
      setText(resultTies, `TIED PLAYERS · ${tiedNames}`);
      resultTies.hidden = false;
    }
  }

  for (const entry of result.ranking) {
    if (entry.rank !== 2 && entry.rank !== 3) continue;
    const item = document.createElement('li');
    item.className = 'online-result-place';
    item.style.setProperty('--player-color', playerColorCss(entry.id));
    const place = document.createElement('span');
    place.className = 'online-result-place-number';
    place.textContent = ordinal(entry.rank);
    const name = document.createElement('strong');
    name.className = 'online-result-place-name';
    name.textContent = playerLabel(entry.id);
    const metric = document.createElement('span');
    metric.className = 'online-result-place-metric';
    const metricName = mode === 'deathmatch' ? 'FRAGS' : mode === 'last-man-standing' ? 'SURVIVAL' : 'SCORE';
    metric.textContent = `${metricName} ${entry.metric}`;
    item.setAttribute('aria-label', `${ordinal(entry.rank)} place, ${playerLabel(entry.id)}, ${metric.textContent}`);
    item.append(place, name, metric);
    resultPodium.append(item);
  }

  if (result.ranking.length > 3) {
    const laterPlaces = result.ranking.filter(entry => entry.rank >= 4 && entry.rank <= 8);
    if (laterPlaces.length) {
      setText(resultRest, `PLACES · ${laterPlaces.map(entry => `${ordinal(entry.rank)} ${playerLabel(entry.id, true)}`).join(' · ')}`);
    }
  }
}

/** The score of the series on the result card, and its champion with their fighter. */
function presentSeries(series: NonNullable<OnlineMatchController['series']>): void {
  const { winner } = series;
  setText(resultKicker, seriesKicker(series));
  setText(resultSeries, seriesResultText(series, playerLabel));
  resultSeries.hidden = false;
  resultCard.classList.toggle('is-champion', winner !== null && winner !== 'enemies');
  if (winner === null || winner === 'players' || winner === 'enemies') return;
  const look = controller.resultIdentities.get(winner)?.look ?? winner;
  if (!isLookId(look)) return;
  resultChampion.src = onlineScene.portraitUrl(look);
  // The pose takes the portrait's place on the deciding match.
  resultChampion.hidden = victoryPoseShown;
}

lobbyButton.addEventListener('click', () => {
  lobbyButton.blur();
  try {
    controller.requestLobby();
  } catch (error) {
    showError(error instanceof Error ? error.message : String(error));
  }
});

rematchButton.addEventListener('click', () => {
  if (rematchWaiting) return;
  rematchRefusal = '';
  rematchWaiting = true;
  rematchMatchId = controller.matchStart?.matchId ?? null;
  updateResultCard();
  try {
    controller.requestRematch();
  } catch (error) {
    rematchWaiting = false;
    rematchRefusal = `Could not request rematch: ${error instanceof Error ? error.message : String(error)}`;
    updateResultCard();
  }
});

/** Options 0..max; rebuilt only when the limit changes, so an open list stays put. */
function setBotOptions(select: HTMLSelectElement, max: number): void {
  if (select.options.length === max + 1) return;
  const chosen = Math.min(Number(select.value) || 0, max);
  select.replaceChildren(...Array.from({ length: max + 1 }, (_, count) => new Option(String(count))));
  select.value = String(chosen);
}

/** What the host last asked for, shown until the server says the same or refuses. */
type RoomChoice = Omit<RoomConfiguration, 'botDifficulty' | 'items' | 'hazards' | 'seriesLength'> &
  { botDifficulty: BotDifficulty; items: boolean; hazards: boolean; seriesLength: SeriesLength };
let configDraft: RoomChoice | null = null;
let renderedConfig = '';

function serverConfig(): RoomChoice {
  const lobby = controller.lobbyState;
  return {
    mode: lobby.mode as RoomConfiguration['mode'],
    arena: lobby.arena as RoomConfiguration['arena'],
    playerCount: lobby.requiredPlayerIds.length,
    durationMinutes: lobby.durationMinutes as RoomConfiguration['durationMinutes'],
    botCount: lobby.botPlayerIds.length,
    botDifficulty: lobby.botDifficulty,
    items: lobby.items,
    hazards: lobby.hazards,
    seriesLength: lobby.seriesLength,
  };
}

/** Highest seat a human is in: the room cannot be made smaller than that. */
function highestHumanSeat(): number {
  const lobby = controller.lobbyState;
  return Math.max(0, ...lobby.playerIds.filter(id => !lobby.botPlayerIds.includes(id))
    .map(id => lobby.requiredPlayerIds.indexOf(id) + 1));
}

function renderRoomConfig(): void {
  const server = serverConfig();
  const asked = configDraft;
  if (asked && (controller.status.detail || (Object.keys(server) as Array<keyof RoomChoice>)
    .every(key => asked[key] === server[key]))) {
    configDraft = null;
  }
  const shown = configDraft ?? server;
  const lobby = controller.lobbyState;
  const humans = lobby.playerIds.length - lobby.botPlayerIds.length;
  const smallest = Math.max(2, highestHumanSeat(), humans + (shown.mode === 'wave' ? 1 : 0));
  const key = JSON.stringify([shown, smallest, humans, controller.status.detail ?? '']);
  if (key === renderedConfig) return;
  renderedConfig = key;
  lobbyPlayerCount.replaceChildren(...Array.from({ length: 9 - smallest },
    (_, index) => new Option(String(smallest + index))));
  lobbyMode.value = shown.mode;
  lobbyArena.value = shown.arena;
  lobbyPlayerCount.value = String(shown.playerCount);
  lobbyDuration.value = String(shown.durationMinutes);
  lobbyBotDifficulty.value = shown.botDifficulty;
  lobbyItems.value = shown.items ? 'on' : 'off';
  lobbyEvents.value = shown.hazards ? 'on' : 'off';
  lobbySeries.value = String(shown.seriesLength);
  // As many as there are seats without a human; wave keeps one for the enemies.
  setBotOptions(lobbyBots, Math.max(shown.botCount ?? 0, shown.playerCount - humans - (shown.mode === 'wave' ? 1 : 0)));
  lobbyBots.value = String(shown.botCount ?? 0);
}

function changeRoom(): void {
  const lobby = controller.lobbyState;
  const humans = lobby.playerIds.length - lobby.botPlayerIds.length;
  const mode = lobbyMode.value as RoomConfiguration['mode'];
  const playerCount = Number(lobbyPlayerCount.value);
  // Bots give way, so a smaller room or wave is not refused for their sake.
  const botCount = Math.max(0, Math.min(Number(lobbyBots.value), playerCount - humans - (mode === 'wave' ? 1 : 0)));
  configDraft = {
    mode,
    arena: lobbyArena.value as RoomConfiguration['arena'],
    playerCount,
    durationMinutes: Number(lobbyDuration.value) as RoomConfiguration['durationMinutes'],
    botCount,
    botDifficulty: lobbyBotDifficulty.value as BotDifficulty,
    items: lobbyItems.value !== 'off',
    hazards: lobbyEvents.value !== 'off',
    seriesLength: Number(lobbySeries.value) as SeriesLength,
  };
  try {
    // Defaults are left out of the message.
    const { botCount: _, botDifficulty, items, hazards, seriesLength, ...rest } = configDraft;
    controller.requestRoomConfig({
      ...rest, ...(botCount ? { botCount } : {}), ...matchOptionsSetup({ botDifficulty, items, hazards }),
      ...(seriesLength === 1 ? {} : { seriesLength }),
    });
  } catch (error) {
    configDraft = null;
    showError(error instanceof Error ? error.message : String(error));
  }
}
for (const control of [lobbyMode, lobbyArena, lobbyPlayerCount, lobbyDuration, lobbyBotDifficulty, lobbyItems, lobbyEvents, lobbySeries]) {
  control.addEventListener('change', changeRoom);
}

lobbyBots.addEventListener('change', () => {
  if (configDraft) configDraft = { ...configDraft, botCount: Number(lobbyBots.value) };
  try {
    controller.requestBotCount(Number(lobbyBots.value));
  } catch (error) {
    showError(error instanceof Error ? error.message : String(error));
  }
});

readyButton.addEventListener('click', () => {
  try {
    controller.requestReady();
    readyButton.disabled = true;
  } catch (error) {
    showError(error instanceof Error ? error.message : String(error));
  }
});

hostStartButton.addEventListener('click', () => {
  try {
    controller.requestHostStart();
    hostStartButton.disabled = true;
  } catch (error) {
    showError(error instanceof Error ? error.message : String(error));
  }
});

/** Remembers the running match for a reload of this tab, and forgets it in a lobby. */
function noteResume(state: OnlineConnectionState): void {
  if (state === 'running' || state === 'ended') {
    if (wasInMatch) return;
    wasInMatch = true;
    saveResumeHint(tabStorage, RESUME_KEY, {
      server: controller.url, roomCode: controller.roomCode, slot: autoSlot ? '' : controller.playerId,
    });
  } else if (state === 'joined') {
    wasInMatch = false;
    clearResumeHint(tabStorage, RESUME_KEY);
  }
}

/** One press of the form's button then rejoins; creating would be refused. */
function preselectJoin(): void {
  roomAction.value = 'join';
  syncRoomAction();
}

function updatePanel(): void {
  updateResultCard();
  const info = controller.linkInfo();
  noteResume(info.state);
  const label = STATE_LABEL[info.state];
  setDataState(statusEl, info.state);
  const stale = info.stale && info.lastSnapshotAgeMs !== null
    ? ` · NO SNAPSHOTS FOR ${Math.round(info.lastSnapshotAgeMs)} ms`
    : '';
  const detail = info.state === 'error' && info.detail ? ` (${info.detail})` : '';
  setText(statusEl, `${info.message}${detail}${stale}`);
  statusEl.title = info.detail ?? info.message;
  const rtt = info.rttMs === null ? '—' : `${Math.round(info.rttMs)} ms`;
  const age = info.lastSnapshotAgeMs === null ? '—' : `${Math.round(info.lastSnapshotAgeMs)} ms`;
  setText(metricsEl,
    `LINK ${label} · RTT ${rtt} · SNAP ${info.snapshotCount} · TICK ${info.tick} · AGE ${age}`);
  if (autoSlot) {
    const seated = info.state === 'joined' || info.state === 'running' || info.state === 'ended';
    updateKeyHint(seated ? controller.playerId : '');
  }
  // Name and fighter are chosen before and in the lobby, not over a match.
  const playing = info.state === 'running' || info.state === 'ended';
  if (identityPanel.hidden !== playing) {
    if (playing && identityPanel.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    identityPanel.hidden = playing;
  }
  const lobby = controller.lobbyState;
  const inLobby = info.state === 'joined' && lobby.requiredPlayerIds.length > 0;
  lobbyPanel.hidden = !inLobby;
  if (inLobby) {
    const isHost = lobby.hostPlayerId === controller.playerId;
    const readySet = new Set(lobby.readyPlayerIds);
    const connectedSet = new Set(lobby.playerIds);
    const botSet = new Set(lobby.botPlayerIds);
    const hostCanStart = lobby.mode === 'wave'
      ? lobby.playerIds.length > botSet.size && lobby.playerIds.length < lobby.requiredPlayerIds.length &&
        lobby.playerIds.every(playerId => readySet.has(playerId))
      : lobby.requiredPlayerIds.every(playerId => connectedSet.has(playerId) && readySet.has(playerId));
    const rosterRows = lobby.requiredPlayerIds.map(playerId => {
      const identity = controller.identities.get(playerId);
      const status = !connectedSet.has(playerId) ? 'OPEN'
        : readySet.has(playerId) ? 'READY' : 'WAITING';
      const you = autoSlot && playerId === controller.playerId ? ' (YOU)' : '';
      const name = identity?.name ? `${identity.name} · ` : '';
      const look = identity?.look ?? (isLookId(playerId) ? playerId : null);
      const fighter = connectedSet.has(playerId) && look ? ` · ${LOOK_NAMES[look]} (${lookTypeLabel(look)})` : '';
      return `${name}${playerId}${botSet.has(playerId) ? ' BOT' : ''}${you} ${status}${playerId === lobby.hostPlayerId ? ' · HOST' : ''}${fighter}`;
    });
    setText(lobbySummary, `${lobby.mode.toUpperCase()} · ${lobby.arena.toUpperCase()} · ${lobby.durationMinutes} MIN · ${lobby.playerIds.length}/${lobby.requiredPlayerIds.length} JOINED · ${lobby.readyPlayerIds.length} READY` +
      (botSet.size ? ` · ${botSet.size} BOT${botSet.size === 1 ? '' : 'S'}` : '') +
      ` · BOT LEVEL ${lobby.botDifficulty.toUpperCase()} · ITEMS ${lobby.items ? 'ON' : 'OFF'}` +
      ` · EVENTS ${lobby.hazards ? 'ON' : 'OFF'}` +
      (lobby.seriesLength === 1 ? '' : ` · BEST OF ${lobby.seriesLength}`));
    // Rebuilt only on change; names are inserted as text, never as markup.
    const rosterKey = JSON.stringify(rosterRows);
    if (rosterKey !== renderedRosterKey) {
      renderedRosterKey = rosterKey;
      lobbyRoster.replaceChildren(...rosterRows.map(row => {
        const line = document.createElement('span');
        line.textContent = row;
        return line;
      }));
    }
    readyButton.disabled = info.state !== 'joined' || !connectedSet.has(controller.playerId) || readySet.has(controller.playerId);
    readyButton.textContent = readySet.has(controller.playerId) ? 'READY ✓' : 'READY';
    lobbyBotsRow.hidden = !isHost;
    lobbyConfig.hidden = !isHost;
    if (isHost) renderRoomConfig();
    const waiting = lobby.playerIds.length - readySet.size;
    setText(lobbyWait, !readySet.has(controller.playerId) ? 'Your turn: press READY (Start on a gamepad).'
      : waiting > 0 ? `Waiting for ${waiting} player${waiting === 1 ? '' : 's'} to press READY.`
        : !hostCanStart ? (isHost ? 'Seats are open: wait for players, add bots or lower Players.'
          : 'Waiting for more players to join.')
          : isHost ? 'Everyone is ready: press HOST START.' : 'Waiting for the room creator to press HOST START.');
    hostStartButton.hidden = !isHost;
    hostStartButton.disabled = !isHost || !hostCanStart;
  }
  // A failed or closed session reopens the form, so no reload is needed. A
  // running or ended match keeps it hidden to leave the arena unobstructed.
  if ((info.state === 'error' || info.state === 'closed') && setup.hidden) {
    setup.hidden = false;
    if (wasInMatch) preselectJoin();
  }
  // LEAVE only means something while a session exists or its match is final.
  if (leaveButton) {
    const leaveDisabled = !(info.state === 'connecting' || info.state === 'joined' ||
      info.state === 'running' || info.state === 'ended');
    if (leaveButton.disabled !== leaveDisabled) leaveButton.disabled = leaveDisabled;
  }
}

function start(url: string, requestedPlayer: string, requestedRoom: string, action = roomAction.value): void {
  showError(null);
  const playerId = requestedPlayer.trim().toUpperCase();
  const anySlot = autoSlot && playerId === '';
  if (!anySlot && !/^P[1-8]$/.test(playerId)) {
    showError('Choose a slot between P1 and P8.');
    return;
  }
  const playerCount = Number(roomPlayerCount.value);
  if (action === 'create' && !anySlot && Number(playerId.slice(1)) > playerCount) {
    showError('Host slot must be within the selected room player count.');
    return;
  }
  const resolvedUrl = resolveServerUrl(url.trim() || pageServerUrl, window.location.protocol);
  if (resolvedUrl.length === 0) {
    showError('Enter the match server URL, for example ws://127.0.0.1:8787.');
    return;
  }
  const roomCode = requestedRoom.trim().toUpperCase();
  serverInput.value = resolvedUrl;
  roomInput.value = roomCode;
  if (!anySlot) {
    playerSelect.value = playerId;
    updateKeyHint(playerId);
  }
  try {
    controller.connect({
      url: resolvedUrl,
      ...(anySlot ? {} : { playerId }),
      ...(roomCode.length === 0 ? {} : { roomCode }),
      ...(action === 'create' ? { roomConfig: {
        mode: roomMode.value as 'score-brawl' | 'last-man-standing' | 'deathmatch' | 'wave',
        arena: roomArena.value as RoomConfiguration['arena'],
        playerCount,
        durationMinutes: Number(roomDuration.value) as 1 | 2 | 3,
        ...(Number(roomBotCount.value) ? { botCount: Number(roomBotCount.value) } : {}),
        ...matchOptionsSetup({
          botDifficulty: roomBotDifficulty.value as BotDifficulty,
          items: roomItems.value !== 'off', hazards: roomEvents.value !== 'off',
        }),
        ...(roomSeries.value === '1' ? {} : { seriesLength: Number(roomSeries.value) as 3 | 5 }),
      } } : {}),
    });
    setup.hidden = true;
  } catch (error) {
    showError(error instanceof Error ? error.message : String(error));
  }
}

form.addEventListener('submit', event => {
  event.preventDefault();
  start(serverInput.value, autoSlot ? '' : playerSelect.value, roomInput.value, roomAction.value);
});
function syncRoomAction(): void {
  const creating = roomAction.value === 'create';
  for (const control of [roomMode, roomArena, roomPlayerCount, roomBotCount, roomDuration, roomBotDifficulty, roomItems, roomEvents, roomSeries]) {
    control.disabled = !creating;
  }
  document.getElementById('online-connect')!.textContent = creating ? 'Create room' : 'Join room';
}
roomAction.addEventListener('change', syncRoomAction);
/** One seat is the creator's, and in wave one more is an enemy's. */
function syncBotLimit(): void {
  setBotOptions(roomBotCount, Math.max(0, Number(roomPlayerCount.value) - (roomMode.value === 'wave' ? 2 : 1)));
}
roomPlayerCount.addEventListener('change', syncBotLimit);
roomMode.addEventListener('change', syncBotLimit);
syncBotLimit();
playerSelect.addEventListener('change', () => updateKeyHint(playerSelect.value));
if (autoSlot) updateKeyHint('');

/**
 * Close the session and return to the join form without reloading the page.
 * The controller both closes the socket and drops the received snapshots, so
 * the online HUD falls back to its honest defaults instead of keeping the
 * departed match's mode, timer or scores. This does not set the `left` unload
 * guard: a session started again from the form must still close on pagehide.
 */
function leaveMatch(): void {
  rematchWaiting = false;
  rematchMatchId = null;
  rematchRefusal = '';
  // LEAVE gives the seat up. If others stay, the room does too: offer to join it.
  const { playerIds, botPlayerIds } = controller.lobbyState;
  const othersStay = playerIds.some(id => id !== controller.playerId && !botPlayerIds.includes(id));
  wasInMatch = false;
  clearResumeHint(tabStorage, RESUME_KEY);
  controller.disconnect();
  showError(null);
  setup.hidden = false;
  if (othersStay) preselectJoin();
  pressed.clear();
  updatePanel();
  leaveButton?.blur();
}
leaveButton?.addEventListener('click', leaveMatch);

const netOverlay = createNetOverlay(controller.diagnostics, params.get('diag') === '1');
const onlineScene = new OnlineScene(controller, now => {
  netOverlay.frame(now);
  updatePanel();
  pollGamepadButtons();
}, arenaSelection);
const game = new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game',
  width: VIEWPORT.renderWidth,
  height: VIEWPORT.renderHeight,
  backgroundColor: '#172536',
  pixelArt: true,
  antialias: false,
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
  scene: [onlineScene],
});

// FIT sizes the picture from the height of its container, and the picture itself
// sets that height, so a window that shrank keeps the picture small. The container
// is given the height its width implies: the picture then fills the width, and
// the 16 px cover the container's border (8 px) and the centring margin (8 px),
// so the height does not creep on every refresh. `getParentBounds` re-measures
// before `refresh`, which otherwise applies the size measured before the resize.
// Runs after Phaser's own resize listener, which was registered first.
const gameFrame = document.getElementById('game') as HTMLElement;
const refit = (): void => {
  const picture = gameFrame.getBoundingClientRect().width * VIEWPORT.renderHeight / VIEWPORT.renderWidth;
  gameFrame.style.minHeight = `${Math.round(picture) + 16}px`;
  game.scale.getParentBounds();
  game.scale.refresh();
};
window.addEventListener('resize', refit);
refit();

let left = false;
const leave = (): void => {
  if (left) return;
  left = true;
  // A reload is not LEAVE: the server holds a mid-match seat for the return.
  controller.disconnect({ keepSeat: true });
};
window.addEventListener('pagehide', leave);
window.addEventListener('beforeunload', leave);

updateKeyHint(autoSlot ? '' : playerSelect.value);
updatePanel();

// Server + player deep links always join; creating a room requires the setup form.
// A link to a server on another host waits for a click.
const deepLink = Boolean(serverParam && playerParam);
// An agent tab (development builds only) is opened by its operator's own command.
const autoJoin = deepLink && (agentName !== null ||
  isPageHostServer(resolveServerUrl(serverParam, window.location.protocol), window.location.hostname));
roomAction.value = deepLink || requestedRoomAction === 'join' ? 'join' : 'create';
syncRoomAction();
serverInput.value = serverParam || pageServerUrl;
// An `?arena=` link preselects the room arena, as it picks the local one.
roomArena.value = arenaSelection.manifest.id;
// Do not wipe a code typed before this script finished loading.
if (roomParam) roomInput.value = roomParam;
if (/^P[1-8]$/.test(playerParam)) {
  playerSelect.value = playerParam;
  updateKeyHint(playerParam);
}
// Only a reload or a return to this page, not a fresh visit from the menu.
const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
const resume = navigation?.type === 'reload' || navigation?.type === 'back_forward'
  ? loadResumeHint(tabStorage, RESUME_KEY) : null;
if (autoJoin) start(serverParam, playerParam, roomParam || (resume?.roomCode ?? ''));
else {
  setup.hidden = false;
  if (resume) {
    preselectJoin();
    serverInput.value = resume.server;
    roomInput.value = resume.roomCode;
    if (resume.slot) {
      playerSelect.value = resume.slot;
      updateKeyHint(resume.slot);
    }
    document.getElementById('online-connect')!.focus();
  }
}

if (agent) {
  document.title = `TurenkiFight · agent ${agent.name}`;
  exposeAgentControl(window, agent, () => press(readyButton, hostStartButton, rematchButton));
}

// Development-only browser test hook; omitted from production bundles. It hands
// out the controller, so an agent tab does not get it.
if (import.meta.env.DEV && !agentName) {
  (window as typeof window & { __turenkiOnline?: unknown }).__turenkiOnline = {
    controller,
    arenaId(): string { return onlineScene.debugArenaId(); },
    arenaBackdropTexture(): string | null { return onlineScene.debugArenaBackdropTexture(); },
    song(): string | null { return onlineScene.audioDiagnostics().song; },
    get state(): OnlineConnectionState { return controller.connectionState; },
    get snapshotCount(): number { return controller.snapshotCount; },
    get rttMs(): number | null { return controller.rttMs; },
    get tick(): number { return controller.latestTick; },
    latestSnapshot(): {
      mode?: GameState['mode'];
      tick: number;
      phase: GameState['phase'];
      remainingTicks: number;
      fighters: Array<{
        id: string; x: number; y: number; facing: number; health: number; score: number;
        frags?: number; deaths?: number; eliminated?: boolean;
      }>;
    } | null {
      const state = controller.latestState();
      if (!state) return null;
      return {
        ...(state.mode === undefined ? {} : { mode: state.mode }),
        tick: state.tick,
        phase: state.phase,
        remainingTicks: state.remainingTicks,
        fighters: state.fighters.map(fighter => ({
          id: fighter.id,
          x: fighter.x,
          y: fighter.y,
          facing: fighter.facing,
          health: fighter.health,
          score: fighter.score,
          ...(fighter.frags === undefined ? {} : { frags: fighter.frags }),
          ...(fighter.deaths === undefined ? {} : { deaths: fighter.deaths }),
          ...(fighter.eliminated === true ? { eliminated: true } : {}),
        })),
      };
    },
    resultPayload() { return controller.matchResult; },
    victoryPoseState(): { frames: number; last: boolean; running: boolean } | null {
      if (!victoryPose) return null;
      return { frames: victoryPose.frameCount, last: victoryPose.isLast, running: victoryPoseTimer !== undefined };
    },
    renderedFighters(): Array<{ id: string; x: number; y: number; pose: string; alpha: number }> {
      const scene = game.scene.getScene('OnlineScene') as OnlineScene | null;
      return (scene?.debugFighters() ?? []).map(fighter => ({
        id: fighter.id,
        x: fighter.x,
        y: fighter.y,
        pose: fighter.pose,
        alpha: fighter.alpha,
      }));
    },
    statusText(): string { return statusEl.textContent ?? ''; },
    metricsText(): string { return metricsEl.textContent ?? ''; },
    renderHudSnapshotForTest(state: GameState | null): void {
      const scene = game.scene.getScene('OnlineScene') as OnlineScene | null;
      scene?.debugRenderSnapshot(state);
    },
    zoneGraphicsVisible(): boolean {
      const scene = game.scene.getScene('OnlineScene') as OnlineScene | null;
      return scene?.debugZoneVisible() ?? false;
    },
    stationEventDiagnostics() {
      const scene = game.scene.getScene('OnlineScene') as OnlineScene | null;
      return scene?.debugStationEvent() ?? { active: false, phase: null, cycle: null, cueCount: 0 };
    },
    arenaHazardDiagnostics() {
      const scene = game.scene.getScene('OnlineScene') as OnlineScene | null;
      return scene?.debugArenaHazard() ?? {
        active: false, phase: 'idle', bandVisible: false, warningStart: 0, cueCount: 0, damageFeedback: false, art: null,
      };
    },
    hudFontSize(): string {
      const card = document.querySelector<HTMLElement>('.hud-player');
      return card ? window.getComputedStyle(card).fontSize : '';
    },
    audioDiagnostics(): ReturnType<OnlineScene['audioDiagnostics']> {
      const scene = game.scene.getScene('OnlineScene') as OnlineScene | null;
      return scene?.audioDiagnostics() ?? { state: 'not-ready', song: null, muted: false, volume: 0.55, cueCounts: {} };
    },
    arenaTextureExists(): boolean {
      const scene = game.scene.getScene('OnlineScene');
      return !!scene?.textures.exists(arenaBackdropTextureKey(arenaSelection.manifest.id));
    },
  };
}
