import Phaser from 'phaser';
import { createState, step, standings, TICK_RATE, WAVE_RULES } from '../simulation/step';
import type { ArenaId, EndReason, GameEvent, GameState, ModeId, PlayerInput, Fighter, Team } from '../simulation/types';
import { publicAssetUrl } from './visualAssets';
import { VIEWPORT, cameraScale } from './viewport';
import {
  applyLocalFighterTint, createLocalFighterArt, localFighterKey, localFighterMarkerPosition, LOCAL_FIGHTER_SCALE,
} from './localFighterArt';
import { createFighterSheets, FighterArt, fighterPortraitKey, preloadFighterSheets, sheetKoAnchor, victoryPoseKeys } from './fighterArt';
import { IntroCard, introRow, type IntroRow } from './introCard';
import { VICTORY_POSE_STEP_MS, VictoryPoseView, victoryPoseWinner } from './victoryPose';
import { preloadStationLayers, StationLayers } from './stationLayers';
import { ArenaLifePresentation } from './arenaLife';
import { matchTick } from '../simulation/matchTick';
import { isLookId, LOOK_IDS, lookArchetypes, lookSpecials, LOOK_NAMES, lookTypeLabel, lookTypeSummary } from '../session/playerIdentity';
import { type FighterPose } from './fighterSprites';
import { personaFor } from './personas';
import { KNOCKDOWN_FALLBACK_POSE, knockdownTag, strikePose } from './knockdownPose';
import { createRetroP1Textures } from './retroPrototype';
import { createRetroP2Textures } from './retroP2';
import { createRetroExtraTextures } from './retroExtras';
import { createRetroP5P8Textures } from './retroP5P8';
import {
  KEYBOARD_BINDINGS, KEYBOARD_SLOTS, KeyboardMappingStore, bindingLabel, displayKey,
  keyboardPlayerInput, type KeyboardBinding, type KeyboardSlot,
} from '../input/keyboardMapping';
import { GAMEPAD_BUTTONS, gamepadPlayerInput, withGamepads } from '../input/gamepadMapping';
import {
  PRACTICE_BEHAVIOURS, PRACTICE_OPPONENT, PRACTICE_PLAYER, createPracticeSession, setPracticeBehaviour, setPracticeItem,
  stepPractice, type PracticeBehaviour, type PracticeSession,
} from '../simulation/practice';
import { ITEM_KINDS } from '../simulation/items';
import { PRACTICE_BEHAVIOUR_NAMES, PracticePanel } from './practicePanel';
import { botInput, matchBotSeed } from '../input/botPolicy';
import { campaignCompleted, type CampaignStage, type CampaignTicket } from '../simulation/campaign';
import { CampaignManager, CampaignPanel, currentStage, outcomeText, stageArenaId } from './campaignPanel';
import {
  keysText, resultNote, TournamentManager, TournamentPanel, type BoutControl, type TournamentSetup,
} from './tournamentPanel';
import type { TournamentState } from '../simulation/tournament';
import { localBotSeed } from './localBotSeed';
import {
  loadMatchOptions, localMatchSetup, matchOptionsSummary, saveMatchOptions, type LocalMatchOptions,
} from './localMatchOptions';
import { rankedWinner, rankMatch } from '../simulation/ranking';
import { DEFAULT_MATCH_MINUTES } from '../simulation/matchOptions';
import { matchWinnerSide, newSeries, recordMatch, type SeriesState } from '../simulation/series';
import {
  matchPointCountdown, matchPointSides, playingSides, seriesHudText, seriesKicker, seriesResultText,
} from './seriesText';
import { addMatchStats, createMatchStats, recordTick, type MatchStats } from '../simulation/matchStats';
import { StatsPanel, STATS_KEY, STATS_PAD_BUTTON } from './statsPanel';
import { PlaytestPanel, playtestEnabled } from './playtestExport';
import type { MatchRanking, RankedEntry } from '../simulation/ranking';
import { playerColor } from './visualTheme';
import { createFighterMarker, fighterMarkerDiagnostics, fighterPlateDepth, type FighterMarker } from './fighterMarker';
import { fighterLyingOnFloor, TeamFieldMarks } from './teamMarker';
import { CrowdPlateFader, fighterBodyBox, plateBox, type CrowdPlateEntry, type CrowdPlateReading } from './crowdPlates';
import { FootRings } from './fighterFootRing';
import { audioControlsHost, createAudioPresentation, type AudioPresentation } from './audio/audioControls';
import { CueBridge, type AudioCue } from './audio/cueBridge';
import { resultCue } from './audio/resultCue';
import { menuKey, menuStep, PadMenuReader, releasePointerFocus } from './menuNav';
import { arenaBackdropTextureKey, loadArenaBackdrop, resolveArenaSelection, type ArenaSelection } from './arenaVisuals';
import { ArenaWeather, loadWeather, parseWeather, saveWeather, type WeatherDiagnostics, type WeatherKind } from './weather';
import { MAX_PLAYERS } from '../protocol/players';
import { drawZoneGraphics, zonePresentation, zoneSummaryText } from './zonePresentation';
import { countdownStatus } from './countdownStatus';
import { BossBanner, bossView, presentBossHud, waveCountdownText } from './waveBoss';
import { ObjectPresentation, preloadItemSheet } from './objectPresentation';
import { ArenaTelegraphPresentation, hazardDamagePreemptedByKnockout, observedHazardDamage } from './arenaTelegraph';
import { StationEventPresentation } from './stationEvent';
import { CombatFeedbackState } from './combatFeedback';
import { effectsLevel } from './effectsSettings';
import { drawSpecials, SpecialCalloutPresentation, type CalloutShown, type SpecialDrawn } from './specialEffects';
import { applyShake, shakeFor, type PunchReason, type ShakePlan } from './impactEffects';

const PLAYER_IDS = Array.from({ length: MAX_PLAYERS }, (_, index) => `P${index + 1}`);
const ALIAS_MAX_CODE_POINTS = 12;
const PLAYER_COUNT_STORAGE_KEY = 'turenkifight.playerCount';
const CHARACTER_SELECTION_STORAGE_KEY = 'turenkifight.characterSelections';
const CHARACTER_NAMES: Record<string, string> = LOOK_NAMES;

const MODE_NAMES: Record<ModeId, string> = {
  'score-brawl': 'Score Brawl',
  'last-man-standing': 'Last Man Standing',
  deathmatch: 'Deathmatch',
  wave: 'Wave (Asemahalli)',
};

const RESULT_REASON_LABELS: Partial<Record<EndReason, string>> = { 'waves-cleared': 'WAVES CLEARED' };

/**
 * The reset control has two deliberately different outcomes, so the accessible
 * label states both instead of only naming the button.
 */
const RESET_LABEL = 'Reset (Esc). In a match, countdown or results: return to the lobby and keep the '
  + 'players and mode. In the lobby: remove bots and joined players, leaving only P1. The mode is kept.';
const ALL_BOT_RESET_LABEL = 'Reset (Esc). In the all-bot match, return to the lobby with a human P1 and no bots. '
  + 'Use ALL BOTS again to start another all-bot match.';

const CAMPAIGN_CARD_RESET_LABEL = 'Reset (Esc). Leave the campaign for the lobby. Its progress is not saved.';
const CAMPAIGN_MATCH_RESET_LABEL = 'Reset (Esc). Leave this match for the campaign card. The stage stays.';
const TOURNAMENT_CARD_RESET_LABEL = 'Reset (Esc). Leave the tournament for the lobby. Nothing is saved.';
const TOURNAMENT_MATCH_RESET_LABEL = 'Reset (Esc). Leave this bout for the bracket. The bout is played again.';

function resultReason(state: GameState): EndReason {
  const event = [...state.events].reverse().find(item => item.type === 'MatchEnded');
  if (event?.reason) return event.reason;
  if (state.mode === 'last-man-standing' || state.mode === 'deathmatch') return 'time';
  return 'time';
}

function resultWinner(state: GameState): string | null {
  const event = [...state.events].reverse().find(item => item.type === 'MatchEnded');
  if (event && event.winner !== undefined) return event.winner;
  if (!state.fighters.length) return null;
  const top = standings(state).filter(item => item.rank === 1);
  return top.length === 1 ? top[0].id : null;
}

/** Lists the costumes under their fighter type; the closed field stays narrow. */
function groupByType(select: HTMLSelectElement): void {
  const options = new Map(Array.from(select.options, option => [option.value, option]));
  const groups = new Map<string, HTMLOptGroupElement>();
  for (const look of LOOK_IDS) {
    const option = options.get(look);
    if (!option) continue;
    const label = lookTypeLabel(look);
    let group = groups.get(label);
    if (!group) {
      group = document.createElement('optgroup');
      group.label = label;
      groups.set(label, group);
      select.add(group);
    }
    option.title = lookTypeSummary(look);
    group.append(option);
  }
}

/** What the arrow keys and a gamepad can move between in the lobby. */
const LOBBY_MENU = ['#campaign-panel', '#tournament-panel', '#lobby-actions', '#player-hud'];

export class StationScene extends Phaser.Scene {
  /** The arena the player chose; a campaign stage shows its own without changing it. */
  private readonly arenaSelection: ArenaSelection;
  private shownArena: ArenaSelection;
  private backdrop?: Phaser.GameObjects.Image | Phaser.GameObjects.Text;
  private state!: GameState;
  private selectedMode: ModeId = 'score-brawl';
  private selectedPlayerCount = MAX_PLAYERS;
  private readonly readyHumans = new Set<string>();
  private readonly aliases = new Map<string, string>();
  private displayIdentity(id: string): string {
    const alias = this.aliases.get(id);
    return alias ? `${alias} · ${id}` : id;
  }
  private cleanAlias(raw: string): string {
    // The limit counts code points, so an astral character (emoji) is one, not two.
    const visible = Array.from(raw).filter(c => c >= ' ' && !(c >= '\u007f' && c <= '\u009f')).join('').trim();
    return Array.from(visible).slice(0, ALIAS_MAX_CODE_POINTS).join('').trimEnd();
  }

  private characterSelections = new Map<string, string>();
  /** Whose fighter line the lobby shows. */
  private personaSlot = 'P1';
  private elapsedMs = 0;
  private cursors!: Phaser.Types.Input.Keyboard.CursorKeys;
  private keys!: Record<string, Phaser.Input.Keyboard.Key>;
  private keyboardStore!: KeyboardMappingStore;
  private readonly pressedKeyboardCodes = new Set<string>();
  private keyboardCapture?: { slot: KeyboardSlot; binding: KeyboardBinding };
  private keyboardCaptureMessage = '';
  private keyboardKeyDownHandler?: (event: KeyboardEvent) => void;
  private readonly padMenu = new PadMenuReader();
  private keyboardKeyUpHandler?: (event: KeyboardEvent) => void;
  private keyboardBlurHandler?: () => void;
  private fighterSprites = new Map<string, Phaser.GameObjects.Image>();
  private shadows = new Map<string, Phaser.GameObjects.Ellipse>();
  private zoneGraphics?: Phaser.GameObjects.Graphics;
  private readonly fighterArt = new FighterArt(this);
  private specialGround?: Phaser.GameObjects.Graphics;
  private specialAir?: Phaser.GameObjects.Graphics;
  private specialDrawn: SpecialDrawn = { ready: [], dazed: [], moves: [] };
  private stationLayers?: StationLayers;
  private arenaLife?: ArenaLifePresentation;
  private itemPresentation?: ObjectPresentation;
  private arenaTelegraph?: ArenaTelegraphPresentation;
  private stationEvent?: StationEventPresentation;
  private fighterMarkers = new Map<string, FighterMarker>();
  /** The type of each fighter, written under its feet while choosing in the lobby. */
  private typeTags = new Map<string, Phaser.GameObjects.Text>();
  private readonly teamMarks = new TeamFieldMarks(this);
  private readonly footRings = new FootRings(this);
  private readonly crowdPlates = new CrowdPlateFader();
  /** Kept as the existing presentation diagnostic interface; now always visible. */
  private koMarkers = new Map<string, Phaser.GameObjects.Text>();
  private readonly bossBanner = new BossBanner();
  private domHud?: {
    timer: HTMLElement;
    status: HTMLElement;
    modeSelect: HTMLSelectElement;
    playerCountSelect: HTMLSelectElement;
    botCountSelect?: HTMLSelectElement;
    optionSelects: Array<{ select: HTMLSelectElement; value: () => string }>;
    waveStatus?: HTMLElement;
    waveNumber?: HTMLElement;
    waveEnemies?: HTMLElement;
    waveCountdown?: HTMLElement;
    startButton?: HTMLButtonElement;
    allBotsButton?: HTMLButtonElement;
    zoneStatus?: HTMLElement;
    zoneSummary?: HTMLElement;
    zoneDanger?: HTMLElement;
    resetButton?: HTMLButtonElement;
    pauseButton?: HTMLButtonElement;
    allBotsPanel?: HTMLElement;
    lobbySummary?: HTMLElement;
    seriesStatus?: HTMLElement;
    waveHelp?: HTMLElement;
    playerList: HTMLElement;
    players: Map<string, { root: HTMLElement; score: HTMLElement; health: HTMLElement; name: HTMLElement; character: HTMLSelectElement; action: HTMLButtonElement; alias: HTMLInputElement; ready: HTMLButtonElement; preview: HTMLImageElement; persona: HTMLElement }>;
    personaLine: HTMLElement;
  };
  private previous = new Map<string, { x: number; y: number; health: number }>();
  private hitFlash = new Map<string, number>();
  private gamepadSlots = new Map<number, string>();
  private reclaimableGamepadSlots = new Set<string>();
  /** Restore an explicit pairing after reconnect when index and device id survive. */
  private rememberedGamepadSlots = new Map<number, { id: string; slot: string }>();
  private connectedGamepadIndices: number[] = [];
  /** Slots in this set are driven by the pure seeded bot policy. */
  private botSlots = new Set<string>();
  /** All-bot matches reset to the normal human P1 lobby, unlike ordinary rematches. */
  private allBotMatch = false;
  /** Seed of the current match's bots (localBotSeed). */
  private botSeed = 0;
  /** Bot skill, items and length of the next match (stage N3). */
  private matchOptions: LocalMatchOptions = loadMatchOptions();
  /** Running score of the current series (WP3); a lobby always starts a new one. */
  private series: SeriesState = newSeries(1);
  /** Counted tick by tick from the start of a match; null outside one. */
  private matchStats: MatchStats | null = null;
  private seriesStats: MatchStats = {};
  private statsPanel?: StatsPanel;
  private lastStatsButton = false;
  /** Opt-in with `?playtest=1`; without it the result card has no such controls. */
  private readonly playtestOptIn = playtestEnabled(window.location.search);
  private playtest?: PlaytestPanel;
  private readonly campaigns = new CampaignManager();
  private campaignPanel?: CampaignPanel;
  /** The lobby to come back to; present exactly while the campaign is on. */
  private campaignLobby?: { ids: string[]; bots: Set<string>; mode: ModeId; description: string };
  /** The running or just ended campaign match: its stage and what its result is reported with. */
  private campaignMatchOn?: { stage: CampaignStage; ticket: CampaignTicket };
  /** TOURNAMENT-UI-LOCAL: the lobby to come back to while a tournament is on; its bouts play as matches. */
  private tournamentLobby?: { ids: string[]; bots: Set<string>; mode: ModeId; description: string };
  private tournamentPanel?: TournamentPanel;
  private readonly tournaments = new TournamentManager();
  /** The entrants' names shown on the HUD for the two seats; the player's own aliases are put back after. */
  /** The names of the two seats just before a bout wrote its entrants' names over them; put back after the bout. */
  private boutAliases?: Map<string, string>;
  /** The pads, their seats and the seats they were waiting to reclaim, as the lobby had them. */
  private tournamentPads?: {
    slots: Map<number, string>;
    remembered: Map<number, { id: string; slot: string }>;
    reclaimable: Set<string>;
  };
  /** What the last bout's result said on the bracket card. */
  private tournamentNote = '';
  /** A practice match while one is on; state is then its state. */
  private practice?: PracticeSession;
  /** The lobby seats to come back to. */
  private practiceReturnIds: string[] = [];
  private practicePanel?: PracticePanel;
  private readonly practicePad = new PadMenuReader();
  private lastBotAdd = false;
  private lastBotRemove = false;
  private lastAllBots = false;
  private lastResetKey = false;
  private paused = false;
  private lastStart = false;
  private lastPadStart = new Map<number, boolean>();
  /** Pads that dropped out: a Start already down when one returns is not a pause press. */
  private readonly returnedPadStarts = new Set<number>();
  private lastKeyboardJoin = false;
  private lastJoinButtons = new Map<number, boolean>();
  private lastResult?: { mode: ModeId; reason: EndReason; winner: string | null };
  /** Full event stream observed by this local scene; state.events is only one tick. */
  private matchEvents: GameEvent[] = [];
  private resultRanking?: MatchRanking;
  private resultPresentationReady = false;
  private revealTimer?: Phaser.Time.TimerEvent;
  /** MATCH-INTRO: the fighters of the opening countdown, in the game frame. */
  private introCard?: IntroCard;
  /** VICTORY-POSE: the winner's frames on the result card, and the timer that plays them. */
  private victoryPose?: VictoryPoseView;
  private victoryPoseTimer?: Phaser.Time.TimerEvent;
  private revealKeyHandler?: (event: KeyboardEvent) => void;
  private revealClickHandler?: () => void;
  private audio?: AudioPresentation;
  private audioBridge?: CueBridge;
  private readonly audioCueCounts: Partial<Record<AudioCue, number>> = {};
  private victoryCueEndKey?: string;
  private reducedMotionQuery?: MediaQueryList;
  private reducedMotionListener?: (event: MediaQueryListEvent) => void;
  private cameraShakeCount = 0;
  private lastCameraShake?: { reason: PunchReason; duration: number; intensity: number };
  private lastDrawTick?: number;
  private lastHazardFeedbackTick = -1;
  private readonly combatFeedback = new CombatFeedbackState();
  private combatFeedbackGraphics?: Phaser.GameObjects.Graphics;
  private readonly specialCallouts = new SpecialCalloutPresentation();
  private weather?: ArenaWeather;
  private weatherKind: WeatherKind = 'off';
  private weatherRow: HTMLElement | null = null;

  constructor(arenaSelection = resolveArenaSelection(window.location.search), mode: ModeId = 'score-brawl',
    audioPresentation?: AudioPresentation) {
    super('StationScene');
    this.arenaSelection = arenaSelection;
    this.shownArena = arenaSelection;
    this.selectedMode = mode;
    this.audio = audioPresentation;
    // Gate B technical: load persisted player count and character selections early
    // (presentation only per locked recommendation in GATE_PLANS.md).
    this.selectedPlayerCount = this.readPlayerCount();
    this.state = this.createLobbyState(['P1']);
  }

  preload(): void {
    const key = arenaBackdropTextureKey(this.arenaSelection.manifest.id);
    const path = this.arenaSelection.backdropPath;
    loadArenaBackdrop(this.load, key, publicAssetUrl(import.meta.env.BASE_URL, path));
    preloadFighterSheets(this);
    preloadItemSheet(this);
    if (this.arenaSelection.manifest.id === 'station') preloadStationLayers(this);
    this.load.on('loaderror', (file: Phaser.Loader.File) => {
      if (file.key !== key) return;
      const message = `Could not load ${this.arenaSelection.manifest.displayName} arena art: ${path}`;
      console.error(message);
      const description = document.getElementById('arena-description');
      if (description) description.textContent = message;
    });
  }

  create(): void {
    // Keep Phaser's existing host/join shortcuts ready before the DOM editor is
    // built; the deterministic browser harness also sets these polled keys.
    this.cursors = this.input.keyboard!.createCursorKeys();
    this.keys = this.input.keyboard!.addKeys('W,A,S,D,F,G,H,T,L,K,J,U,I,B,V,O,SPACE,ENTER,SHIFT,ESC') as Record<string, Phaser.Input.Keyboard.Key>;
    this.cameras.main.setZoom(cameraScale(this.scale.width, this.scale.height));
    this.cameras.main.centerOn(VIEWPORT.logicalWidth / 2, VIEWPORT.logicalHeight / 2);
    createRetroP1Textures(this);
    createRetroP2Textures(this);
    createRetroExtraTextures(this);
    createRetroP5P8Textures(this);
    createLocalFighterArt(this);
    createFighterSheets(this);
    this.drawArena();
    this.weather = new ArenaWeather(this);
    this.bindWeatherControl();
    this.zoneGraphics = this.add.graphics().setDepth(122).setVisible(false);
    this.combatFeedbackGraphics = this.add.graphics().setDepth(500_000);
    this.itemPresentation = new ObjectPresentation(this, this.fighterArt);
    let storage: Storage | undefined;
    try { storage = window.localStorage; } catch { /* Private browsing may disable storage. */ }
    this.keyboardStore = new KeyboardMappingStore(storage);
    this.loadCharacterSelections(storage);
    for (const id of PLAYER_IDS) {
      try { this.aliases.set(id, this.cleanAlias(storage?.getItem('turenkifight.alias.' + id) ?? '')); } catch { /* Optional storage. */ }
    }
    const persistedKeyboardSlots = (['P3', 'P4'] as const).filter(slot => this.keyboardStore.hasKeyboardBindings(slot));
    if (persistedKeyboardSlots.length) {
      this.state = this.createLobbyState([...this.state.fighters.map(fighter => fighter.id), ...persistedKeyboardSlots]);
    }
    // Scores, player labels and match status are rendered in the responsive
    // DOM HUD. It occupies the reserved scoreboard band on desktop and moves
    // above the playfield on narrow screens.
    this.initDomHud();
    this.campaignPanel = CampaignPanel.find({
      play: () => this.startCampaignStage(),
      leave: () => this.leaveCampaign(),
    });
    this.tournamentPanel = TournamentPanel.find({
      begin: setup => this.beginTournament(setup),
      play: () => this.startTournamentBout(),
      leave: () => this.leaveTournament(),
    });
    this.audio ??= createAudioPresentation(audioControlsHost());
    this.audioBridge = new CueBridge(cue => this.playAudioCue(cue), false, false,
      (id, kind) => {
        const look = this.characterFor(id);
        if (isLookId(look)) this.audio?.director.playShout(look, kind);
      });
    this.audio.director.setAmbience(this.arenaSelection.manifest.id);
    this.createStationEvent();
    this.arenaTelegraph = new ArenaTelegraphPresentation(this, cue => this.playAudioCue(cue));
    this.audioBridge.observe(this.state);
    this.reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.reducedMotionListener = event => {
      if (event.matches) this.cameras.main.shakeEffect.reset();
    };
    this.reducedMotionQuery.addEventListener('change', this.reducedMotionListener);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.clearRevealState();
      this.introCard?.destroy();
      this.introCard = undefined;
      this.victoryPose?.destroy();
      this.victoryPose = undefined;
      if (this.revealKeyHandler) document.removeEventListener('keydown', this.revealKeyHandler);
      if (this.revealClickHandler) document.removeEventListener('click', this.revealClickHandler);
      if (this.keyboardKeyDownHandler) window.removeEventListener('keydown', this.keyboardKeyDownHandler, true);
      if (this.keyboardKeyUpHandler) window.removeEventListener('keyup', this.keyboardKeyUpHandler, true);
      if (this.keyboardBlurHandler) window.removeEventListener('blur', this.keyboardBlurHandler);
      this.pressedKeyboardCodes.clear();
      if (this.reducedMotionQuery && this.reducedMotionListener) {
        this.reducedMotionQuery.removeEventListener('change', this.reducedMotionListener);
      }
      this.reducedMotionQuery = undefined;
      this.reducedMotionListener = undefined;
      this.practicePanel?.destroy();
      this.practicePanel = undefined;
      this.practice = undefined;
      this.campaignPanel?.hide();
      this.campaignPanel = undefined;
      this.campaigns.end();
      this.campaignLobby = undefined;
      this.campaignMatchOn = undefined;
      this.tournamentPanel?.hide();
      this.tournamentPanel = undefined;
      this.tournaments.end();
      this.tournamentLobby = undefined;
      this.boutAliases = undefined;
      this.tournamentPads = undefined;
      document.body.classList.remove('tournament-bracket');
      this.backdrop = undefined;
      this.stationLayers = undefined;
      document.body.classList.remove('campaign-active');
      this.audioBridge?.reset();
      this.audio?.dispose();
      this.weather?.destroy();
      this.weather = undefined;
      this.combatFeedbackGraphics?.destroy();
      this.combatFeedbackGraphics = undefined;
      this.combatFeedback.reset();
      this.specialCallouts.reset();
      this.itemPresentation?.destroy();
      this.itemPresentation = undefined;
      this.arenaTelegraph?.destroy();
      this.arenaTelegraph = undefined;
      this.stationEvent?.destroy();
      this.stationEvent = undefined;
      this.arenaLife?.destroy();
      this.arenaLife = undefined;
      this.audioBridge = undefined;
      this.audio = undefined;
    });
    const releaseFocus = releasePointerFocus(LOBBY_MENU);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, releaseFocus);
    this.keyboardKeyDownHandler = event => {
      if (this.playtest?.ownsKey(event)) {
        event.stopImmediatePropagation(); // Enter on the save button is not a rematch.
        return;
      }
      if (this.state.phase === 'lobby' && !this.keyboardCapture && menuKey(event, LOBBY_MENU)) {
        event.stopImmediatePropagation(); // The menu has the key; Phaser shortcuts stay idle.
        return;
      }
      // Any field of the tournament card takes its letters: Phaser's shortcut keys would otherwise eat them.
      const typing = event.target instanceof HTMLElement && !!event.target.closest('#tournament-panel')
        && ['INPUT', 'SELECT', 'TEXTAREA'].includes(event.target.tagName);
      if (event.target instanceof HTMLElement && (typing || event.target.matches('.hud-alias') || (event.target.matches('.hud-ready') && ['Enter','Space'].includes(event.code)))) {
        event.stopImmediatePropagation(); // Preserve native editing/button activation; keep Phaser shortcuts idle.
        return;
      }
      this.pressedKeyboardCodes.add(event.code);
      if (!this.keyboardCapture) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.repeat) return;
      if (event.code === 'Escape') {
        this.keyboardCapture = undefined;
        this.pressedKeyboardCodes.delete(event.code);
        this.keyboardCaptureMessage = 'Capture cancelled.';
        this.renderKeyboardEditor();
        return;
      }
      const { slot, binding } = this.keyboardCapture;
      const result = this.keyboardStore.setBinding(slot, binding, event.code);
      this.pressedKeyboardCodes.delete(event.code);
      if (!result.ok) {
        this.keyboardCaptureMessage = result.conflict;
        this.renderKeyboardEditor();
        return;
      }
      this.keyboardCapture = undefined;
      this.keyboardCaptureMessage = `${slot} ${bindingLabel(binding)} set to ${displayKey(event.code)}.`;
      if (slot === 'P3' || slot === 'P4') this.ensureKeyboardSlotJoined(slot);
      this.renderKeyboardEditor();
      this.updateKeyboardGuide();
      this.drawFighters();
    };
    this.keyboardKeyUpHandler = event => { this.pressedKeyboardCodes.delete(event.code); };
    this.keyboardBlurHandler = () => this.pressedKeyboardCodes.clear();
    window.addEventListener('keydown', this.keyboardKeyDownHandler, true);
    window.addEventListener('keyup', this.keyboardKeyUpHandler, true);
    window.addEventListener('blur', this.keyboardBlurHandler);
    this.revealKeyHandler = event => {
      if (event.code === 'KeyP') {
        if (!event.repeat) {
          if (this.canPauseLocal()) {
            event.preventDefault();
            this.togglePause();
          } else this.finishReveal();
        }
        return;
      }
      if (event.key === 'Escape') {
        // Handle Esc on keydown as well as through Phaser's polled key state.
        // This keeps a quick press from being lost between scene frames.
        if (this.canResetLocal()) {
          event.preventDefault();
          this.resetLocal();
          this.lastResetKey = true;
        }
        return;
      }
      const revealing = document.getElementById('victory-reveal')?.classList.contains('is-revealing');
      this.finishReveal();
      if (event.code === STATS_KEY && !event.repeat && this.state.phase === 'results') this.statsPanel?.next();
      // The press that skips the reveal does nothing else, and a key some player fights with is not a hot key.
      if (!revealing && this.state.phase === 'results' && !this.keyboardBinds(event.code)) this.playtest?.key(event);
    };
    this.revealClickHandler = () => this.finishReveal();
    document.addEventListener('keydown', this.revealKeyHandler);
    document.addEventListener('click', this.revealClickHandler);
    this.drawFighters();
  }

  update(_time: number, delta: number): void {
    this.combatFeedback.advance(delta);
    this.weather?.update(this.reducedMotionQuery?.matches ?? false, delta, this.paused);
    const pads = navigator.getGamepads ? Array.from(navigator.getGamepads()).filter((p): p is Gamepad => p !== null) : [];
    this.connectedGamepadIndices = pads.map(pad => pad.index).sort((a, b) => a - b);
    // Release missing gamepads and their button-edge state. The roster remains
    // stable; an absent controller contributes no input until explicitly rejoined.
    const connected = new Set(pads.map(pad => pad.index));
    for (const [index, id] of this.gamepadSlots) {
      if (!connected.has(index)) {
        this.readyHumans.delete(id);
        if (id !== 'P1') this.reclaimableGamepadSlots.add(id);
        const remembered = this.rememberedGamepadSlots.get(index);
        if (remembered) remembered.slot = id;
        this.gamepadSlots.delete(index);
      }
    }
    // Browsers commonly preserve both Gamepad.index and Gamepad.id on a
    // reconnect. Rebind only when both match, never just because an index was
    // recycled for a different controller.
    for (const pad of pads) {
      const remembered = this.rememberedGamepadSlots.get(pad.index);
      if (!remembered || !pad.id || pad.id !== remembered.id || this.gamepadSlots.has(pad.index)) continue;
      if ([...this.gamepadSlots.values()].includes(remembered.slot)) continue;
      // In the tournament only the P1 and P2 seats can be bound, whatever the lobby had: a pad back from
      // the unplugged must not drive the card through another seat. The seats exist before their bouts.
      const seated = this.tournamentLobby
        ? remembered.slot === 'P1' || remembered.slot === 'P2'
        : this.state.fighters.some(fighter => fighter.id === remembered.slot);
      if (!seated) continue;
      this.gamepadSlots.set(pad.index, remembered.slot);
      this.reclaimableGamepadSlots.delete(remembered.slot);
    }
    for (const index of this.lastPadStart.keys()) {
      if (connected.has(index)) continue;
      this.lastPadStart.delete(index);
      this.returnedPadStarts.add(index);
    }
    for (const index of this.lastJoinButtons.keys()) if (!connected.has(index)) this.lastJoinButtons.delete(index);
    this.refreshTournamentControls();
    this.readPadMenu(pads);
    // Explicit reset (Esc / HUD button). It runs before the other edge-triggered
    // actions and re-arms their "already handled" flags, so a held Start, Join
    // or bot key cannot immediately re-apply the action the reset just undid.
    if (this.practice) this.readPracticePads(pads);
    const resetKey = this.keys.ESC.isDown;
    if (resetKey && !this.lastResetKey) this.resetLocal();
    this.lastResetKey = resetKey;
    // The host occupies P1; every additional player must explicitly join.
    const keyboardJoin = this.keys.SHIFT.isDown;
    if (this.state.phase === 'lobby' && !this.lobbyLocked && keyboardJoin && !this.lastKeyboardJoin && !this.state.fighters.some(f => f.id === 'P2') && ![...this.gamepadSlots.values()].includes('P2')) {
      this.state = this.createLobbyState([...this.state.fighters.map(f => f.id), 'P2']);
    }
    this.lastKeyboardJoin = keyboardJoin;
    // B/V remain keyboard shortcuts for filling/removing bot slots.
    const addBot = this.keys.B.isDown;
    if (addBot && !this.lastBotAdd) {
      if (this.practice) this.cyclePracticeBehaviour();
      else this.addBotSlot();
    }
    this.lastBotAdd = addBot;
    const removeBot = this.keys.V.isDown;
    if (removeBot && !this.lastBotRemove) {
      if (this.practice) this.cyclePracticeItem();
      else this.removeBotSlot();
    }
    this.lastBotRemove = removeBot;
    const allBots = this.keys.O.isDown;
    if (allBots && !this.lastAllBots) this.startAllBotMatch();
    this.lastAllBots = allBots;
    // Only a deliberate Start press by the host begins, pauses or resumes a match.
    // Gamepad button 9 is Start; button 8 is the dedicated Join button.
    if (this.state.phase === 'lobby' && !this.lobbyLocked) {
      for (const pad of pads) {
        const join = !!pad.buttons[GAMEPAD_BUTTONS.join]?.pressed;
        if (join && !this.lastJoinButtons.get(pad.index) && !this.gamepadSlots.has(pad.index)) {
          const assigned = new Set(this.gamepadSlots.values());
          const joinableSlots = this.activePlayerIds().slice(1);
          const id = joinableSlots.find(candidate => this.reclaimableGamepadSlots.has(candidate) && this.state.fighters.some(f => f.id === candidate) && !assigned.has(candidate))
            ?? joinableSlots.find(candidate => !this.state.fighters.some(f => f.id === candidate));
          if (!id) continue;
          this.gamepadSlots.set(pad.index, id);
          if (pad.id) this.rememberedGamepadSlots.set(pad.index, { id: pad.id, slot: id });
          this.reclaimableGamepadSlots.delete(id);
          if (!this.state.fighters.some(f => f.id === id)) this.state = this.createLobbyState([...this.state.fighters.map(f => f.id), id]);
        }
      }
    }
    for (const pad of pads) this.lastJoinButtons.set(pad.index, !!pad.buttons[GAMEPAD_BUTTONS.join]?.pressed);
    // P1 is initially keyboard-hosted. An unassigned controller may explicitly
    // claim P1 with Start; controllers assigned to another slot cannot start.
    // Never auto-claim merely because a controller is connected.
    let padHostStart = false;
    let padHostPause = false;
    for (const p of pads) {
      const pressed = !!p.buttons[GAMEPAD_BUTTONS.start]?.pressed;
      const fresh = pressed && !this.lastPadStart.get(p.index);
      if (fresh && (this.state.fighters.length >= 2 || this.lobbyLocked) && !this.gamepadSlots.has(p.index) && ![...this.gamepadSlots.values()].includes('P1')) {
        this.gamepadSlots.set(p.index, 'P1');
        if (p.id) this.rememberedGamepadSlots.set(p.index, { id: p.id, slot: 'P1' });
      }
      // A tournament's second pad joins as P2 with Start; it never starts a bout.
      if (fresh && this.tournamentLobby && this.state.phase === 'lobby' && !this.gamepadSlots.has(p.index)
        && this.gamepadSlotFor('P1') !== undefined && this.gamepadSlotFor('P2') === undefined) {
        this.bindPad(p.index, 'P2', pads);
      }
      if (fresh && this.gamepadSlots.get(p.index) === 'P1') {
        padHostStart = true;
        if (!this.returnedPadStarts.has(p.index)) padHostPause = true;
      }
      if (!pressed) this.returnedPadStarts.delete(p.index);
      this.lastPadStart.set(p.index, pressed);
    }
    const start = this.keys.ENTER.isDown;
    if (this.practice && start && !this.lastStart) this.restartPractice();
    const startPressed = (start && !this.lastStart) || padHostStart;
    // In a campaign Start goes on: from the result to the card, from the card to the match.
    if (this.campaignLobby && startPressed && this.state.phase === 'results') this.showCampaignStage();
    else if (this.campaignLobby && startPressed && this.state.phase === 'lobby') this.startCampaignStage();
    else if (this.tournamentLobby && startPressed && this.state.phase === 'results') this.showTournamentCard();
    else if (this.tournamentLobby && startPressed && this.state.phase === 'lobby') this.startTournamentBout();
    else if (startPressed && (this.state.phase === 'results' || this.canStartLocalMatch())) this.startLocalMatch();
    // One press does one thing: the Start that began this match does not also pause it.
    else if (padHostPause && !this.practice) this.togglePause();
    this.lastStart = start;
    // A finished match is terminal for the presentation loop. `step` keeps its
    // existing results early-out, which still advances `tick` and clears
    // `events`; calling it here therefore reported ticks beyond the recorded
    // MatchEnded tick (QA finding F2). Countdown and fighting keep the exact
    // fixed-step accumulator below; results does not step at all.
    if (this.state.phase === 'results') {
      if (!this.resultPresentationReady) this.prepareResultsPresentation();
      const statsButton = pads.some(pad => pad.buttons[STATS_PAD_BUTTON]?.pressed);
      if (statsButton && !this.lastStatsButton) this.statsPanel?.next();
      this.lastStatsButton = statsButton;
      this.playtest?.pads(pads);
      // Do not bank wall time while the results screen is open: a rematch must
      // start from an empty accumulator rather than a catch-up burst.
      this.elapsedMs = 0;
    } else if (this.paused) {
      // Freeze locally without calling the simulation or accumulating wall time.
      this.elapsedMs = 0;
    } else {
      this.elapsedMs = Math.min(this.elapsedMs + delta, 250);
      const interval = 1000 / TICK_RATE;
      while (this.elapsedMs >= interval) {
        const previousPhase = this.state.phase;
        if (this.practice) {
          this.practice = stepPractice(this.practice, this.readPracticeInputs(pads));
          this.state = this.practice.state;
        } else {
          const before = this.state;
          this.state = step(before, this.readInputs(pads));
          if (this.matchStats) recordTick(this.matchStats, before, this.state);
        }
        this.combatFeedback.observe(this.state);
        this.specialCallouts.observe(this.state);
        // Practice has no results and no end, so it keeps no history.
        if (!this.practice && (previousPhase === 'fighting' || this.state.phase === 'fighting' || this.state.phase === 'results')) {
          this.matchEvents.push(...this.state.events);
        }
        this.observeAudio(this.state);
        this.elapsedMs -= interval;
        // The step that ends the match is the last one: stop before the next
        // tick so `state.tick` equals the MatchEnded event tick.
        if (this.state.phase === 'results') {
          this.prepareResultsPresentation();
          this.elapsedMs = 0;
          break;
        }
      }
    }
    this.observeAudio(this.state);
    this.drawFighters();
  }

  /** A campaign or a tournament owns the lobby: no joins, bots, ready marks or mode changes. */
  private get lobbyLocked(): boolean {
    return !!this.campaignLobby || !!this.tournamentLobby;
  }

  /**
   * True when reset would change something: every non-lobby phase, and a lobby
   * that has more than the host in it. The HUD button is disabled otherwise.
   */
  private canResetLocal(): boolean {
    return !!this.lobbyLocked || this.state.phase !== 'lobby' || this.state.fighters.length > 1;
  }

  private canPauseLocal(): boolean {
    return this.state.phase === 'countdown' || this.state.phase === 'fighting';
  }

  private togglePause(): void {
    if (!this.canPauseLocal()) return; // Results and lobby remain terminal/unambiguous.
    this.paused = !this.paused;
    this.elapsedMs = 0;
    this.drawFighters();
  }

  /**
   * Return to the lobby without reloading the page.
   *
   * - From a normal match, the roster and selected mode are kept. From an
   *   all-bot match, RESET deliberately restores a human P1-only lobby.
   * - In either case the match state is recreated: tick, timer, scores, health,
   *   events and the results summary all start fresh.
   * - In the lobby, bots and joined non-host slots are cleared, leaving a
   *   P1-only lobby; the selected mode stays.
   *
   * Presentation state is reset with the simulation state so a finished match
   * cannot animate, flash or report scores into the new lobby.
   */
  private resetLocal(): void {
    if (!this.canResetLocal()) return;
    if (this.practice) {
      this.leavePractice();
      return;
    }
    if (this.campaignLobby) {
      // From a match back to the card, the stage kept; from the card out of the campaign.
      if (this.state.phase === 'lobby') this.leaveCampaign();
      else this.showCampaignStage();
      return;
    }
    if (this.tournamentLobby) {
      // From a bout back to the bracket, which stays to be played; from the bracket out of the tournament.
      if (this.state.phase === 'lobby') this.leaveTournament();
      else this.showTournamentCard();
      return;
    }
    const clearingLobby = this.state.phase === 'lobby';
    const clearingAllBotMatch = this.allBotMatch && !clearingLobby;
    const ids = clearingLobby || clearingAllBotMatch ? ['P1'] : this.state.fighters.map(fighter => fighter.id);
    if (clearingLobby || clearingAllBotMatch) {
      this.botSlots.clear();
      this.gamepadSlots.clear();
      this.reclaimableGamepadSlots.clear();
      this.rememberedGamepadSlots.clear();
      this.lastPadStart.clear();
      this.lastJoinButtons.clear();
    }
    this.allBotMatch = false;
    this.state = this.createLobbyState(ids);
    this.clearMatch();
  }

  /** Forget the match that was on, after `state` has become a lobby again. */
  private clearMatch(): void {
    this.paused = false;
    this.series = newSeries(this.matchOptions.seriesLength);
    this.matchStats = null;
    this.seriesStats = {};
    this.lastResult = undefined;
    this.matchEvents = [];
    this.resultRanking = undefined;
    this.resultPresentationReady = false;
    this.victoryCueEndKey = undefined;
    this.clearRevealState();
    this.elapsedMs = 0;
    this.previous.clear();
    this.hitFlash.clear();
    this.combatFeedback.reset();
    this.specialCallouts.reset();
    this.lastDrawTick = undefined;
    this.lastHazardFeedbackTick = -1;
    // Clear the cue bridge's seen events and previous frame: the results cue
    // and the results music level must not carry over into the fresh lobby.
    this.audioBridge?.reset();
    this.audio?.director.setMusicScene('lobby');
    // Consume whatever is physically held right now, so the reset does not
    // hand a held key to the lobby action it was just used for.
    const down = (key: string): boolean => this.keys?.[key]?.isDown ?? false;
    this.lastStart = down('ENTER');
    this.lastKeyboardJoin = down('SHIFT');
    this.lastBotAdd = down('B');
    this.lastBotRemove = down('V');
    this.lastAllBots = down('O');
    this.drawFighters();
  }

  /** Start a normal match or rematch without repeating its presentation reset. */
  private startLocalMatch(): void {
    if (this.lobbyLocked || (this.state.phase === 'lobby' && !this.canStartLocalMatch())) return;
    const ids = this.state.fighters.map(f => f.id);
    // A rematch carries the score on; a match from the lobby or after a decided series opens a new one.
    if (this.state.phase === 'lobby' || this.series.winner !== null) {
      this.series = newSeries(this.matchOptions.seriesLength);
      this.seriesStats = {};
    }
    this.botSeed = localBotSeed(window.location.search);
    this.beginMatch(createState(ids, 'countdown', {
      mode: this.selectedMode,
      // The costume decides the fighter type and special move for the whole match.
      archetypes: lookArchetypes(ids, id => this.characterFor(id)),
      specials: lookSpecials(ids, id => this.characterFor(id)),
      ...(this.simulationArenaId() ? { arena: this.simulationArenaId() } : {}),
      ...localMatchSetup(this.matchOptions),
      ...(this.selectedMode === 'wave' ? { teams: this.waveTeams(ids) } : {}),
    }));
  }

  /** The presentation side of a new match, the same for every kind of local match. */
  private beginMatch(state: GameState): void {
    this.state = state;
    this.matchStats = createMatchStats(this.state);
    // A button still held from the fight is not a press on the result card.
    this.lastStatsButton = true;
    this.paused = false;
    this.elapsedMs = 0;
    this.lastResult = undefined;
    this.matchEvents = [];
    this.resultRanking = undefined;
    this.resultPresentationReady = false;
    this.victoryCueEndKey = undefined;
    this.clearRevealState();
    this.audioBridge?.reset();
    this.previous.clear();
    this.hitFlash.clear();
    this.combatFeedback.reset();
    this.specialCallouts.reset();
    this.lastDrawTick = undefined;
    this.lastHazardFeedbackTick = -1;
  }

  /** From the lobby to the first stage of a new campaign; the lobby is remembered. */
  private beginCampaign(): void {
    if (this.state.phase !== 'lobby' || this.lobbyLocked || this.practice) return;
    this.campaignLobby = {
      ids: this.state.fighters.map(fighter => fighter.id),
      bots: new Set(this.botSlots),
      mode: this.selectedMode,
      description: document.querySelector('.page-header p')?.textContent ?? '',
    };
    this.campaigns.begin();
    this.setScaleLocked(true);
    this.showCampaignStage();
  }

  /** The card between matches: the next stage's arena, P1 alone, play or leave. */
  private showCampaignStage(): void {
    const campaign = this.campaigns.campaign;
    if (!campaign) return;
    const stage = currentStage(campaign);
    this.campaigns.abandon();
    this.campaignMatchOn = undefined;
    this.botSlots.clear();
    this.selectedMode = stage.mode;
    this.state = createState({ ids: ['P1'], phase: 'lobby', ...(stage.arena ? { arena: stage.arena } : {}) });
    this.clearMatch();
    // A campaign match is one match, whatever the lobby's series option says.
    this.series = newSeries(1);
    this.useArena(stageArenaId(stage));
    this.describePage(`KAMPANJA · KOKEILU · ${this.shownArena.manifest.displayName}`);
    this.campaignPanel?.show(campaign);
    this.drawFighters();
  }

  /** The stage's match exactly as the campaign defines it; only the costumes are the player's. */
  private startCampaignStage(): void {
    if (!this.campaignLobby || this.state.phase !== 'lobby') return;
    const match = this.campaigns.start();
    if (!match) return;
    const ids = [...match.setup.ids!];
    this.botSlots = new Set(match.botIds);
    this.campaignMatchOn = { stage: currentStage(this.campaigns.campaign!), ticket: match.ticket };
    this.botSeed = matchBotSeed(localBotSeed(window.location.search), match.ticket.attempt);
    this.campaignPanel?.hide();
    this.beginMatch(createState({
      ...match.setup,
      ids,
      archetypes: lookArchetypes(ids, id => this.characterFor(id)),
      specials: lookSpecials(ids, id => this.characterFor(id)),
    }));
    this.drawFighters();
  }

  private leaveCampaign(): void {
    const lobby = this.campaignLobby;
    if (!lobby) return;
    this.campaignLobby = undefined;
    this.campaignMatchOn = undefined;
    this.campaigns.end();
    this.campaignPanel?.hide();
    this.setScaleLocked(false);
    this.describePage(lobby.description);
    this.selectedMode = lobby.mode;
    this.botSlots = lobby.bots;
    this.useArena(this.arenaSelection.manifest.id);
    this.state = this.createLobbyState(lobby.ids);
    this.clearMatch();
  }

  /** TOURNAMENT-UI-LOCAL: from the lobby to the setup card; the lobby and the names it had are remembered. */
  private openTournament(): void {
    if (!this.tournamentPanel || this.state.phase !== 'lobby' || this.lobbyLocked || this.practice) return;
    this.tournamentLobby = {
      ids: this.state.fighters.map(fighter => fighter.id),
      bots: new Set(this.botSlots),
      mode: this.selectedMode,
      description: document.querySelector('.page-header p')?.textContent ?? '',
    };
    // The tournament takes the P1 and P2 seats, so only pads on those seats stay bound; the others come back on leave.
    this.tournamentPads = {
      slots: new Map(this.gamepadSlots),
      remembered: new Map(this.rememberedGamepadSlots),
      reclaimable: new Set(this.reclaimableGamepadSlots),
    };
    for (const [index, slot] of [...this.gamepadSlots]) if (slot !== 'P1' && slot !== 'P2') this.gamepadSlots.delete(index);
    this.reclaimableGamepadSlots = new Set([...this.reclaimableGamepadSlots].filter(slot => slot === 'P1' || slot === 'P2'));
    this.tournamentNote = '';
    this.tournaments.end();
    this.setScaleLocked(true);
    this.describePage(`TURNAUS · KOKEILU · ${this.shownArena.manifest.displayName}`);
    this.botSlots.clear();
    this.state = this.createLobbyState(['P1']);
    this.clearMatch();
    this.tournamentPanel.showSetup();
    this.drawFighters();
    this.syncTournamentCardClass();
  }

  /** The setup card's Begin: a new tournament at its first bout, and its bracket on the card. */
  private beginTournament(setup: TournamentSetup): void {
    if (!this.tournamentLobby || this.state.phase !== 'lobby') return;
    this.tournaments.begin(setup);
    // The Enter that may have pressed Begin is not also a press that starts a bout.
    this.lastStart = true;
    this.showTournamentCard();
  }

  /** The bracket card between bouts, or the champion's card; the lobby stays a one-player lobby under it. */
  private showTournamentCard(): void {
    const lobby = this.tournamentLobby;
    if (!lobby || !this.tournamentPanel) return;
    const tournament = this.tournaments.tournament;
    if (!tournament) { this.tournamentPanel.showSetup(); return; }
    this.tournaments.abandon();
    this.botSlots.clear();
    this.restoreAliases();
    // The lobby's own mode comes back: the bout's mode was only for the bout.
    this.selectedMode = lobby.mode;
    this.state = this.createLobbyState(['P1']);
    this.clearMatch();
    this.tournamentPanel.showBracket(tournament, this.tournaments.roster, this.tournamentNote,
      this.tournaments.chosenMode, this.boutControls(tournament));
    this.drawFighters();
    this.syncTournamentCardClass();
  }

  /**
   * The bracket and champion cards hide the lobby's seat strip, persona line and KEYS control: the card is the
   * whole of the lobby. Set wherever the card or its phase changes, and cleared when the scene shuts down.
   */
  private syncTournamentCardClass(): void {
    const open = !!this.tournamentLobby && this.state.phase === 'lobby' && this.tournaments.tournament !== null;
    document.body.classList.toggle('tournament-bracket', open);
  }

  /** Plays the next bout as a match: the two seats, the bot seats as bots, each fighter in its entrant's costume. */
  private startTournamentBout(): void {
    if (!this.tournamentLobby || this.state.phase !== 'lobby') return;
    const bout = this.tournaments.start();
    if (!bout) return;
    const ids = bout.seats.map(seat => seat.id);
    const looks: Record<string, string> = Object.fromEntries(bout.seats.map(seat => [seat.id, seat.entrant.look]));
    this.botSlots = new Set(this.tournaments.botSeats(bout));
    this.botSeed = matchBotSeed(localBotSeed(window.location.search), bout.ticket.attempt);
    this.restoreAliases();
    this.boutAliases = new Map(bout.seats.map((seat): [string, string] => [seat.id, this.aliases.get(seat.id) ?? '']));
    for (const seat of bout.seats) this.aliases.set(seat.id, seat.entrant.name);
    this.tournamentNote = '';
    this.tournamentPanel?.hide();
    // A bout is one match in the tournament's mode, not a series of the lobby's, as a campaign stage is.
    this.selectedMode = this.tournaments.chosenMode;
    this.series = newSeries(1);
    this.beginMatch(createState({
      ids,
      mode: this.tournaments.chosenMode,
      archetypes: lookArchetypes(ids, id => looks[id]!),
      specials: lookSpecials(ids, id => looks[id]!),
      ...(this.simulationArenaId() ? { arena: this.simulationArenaId() } : {}),
    }));
    this.drawFighters();
    this.syncTournamentCardClass();
  }

  /** Ends the bout: its result is recorded against the tournament as it is now and its note goes on the card. */
  private recordTournamentResult(events: readonly GameEvent[]): void {
    if (!this.tournamentLobby || !this.tournaments.running || !this.lastResult || !this.resultRanking) return;
    const side = matchWinnerSide(this.lastResult.mode, this.lastResult.reason, rankedWinner(this.resultRanking, events));
    const outcome = this.tournaments.record(side);
    if (!outcome) return;
    this.tournamentNote = resultNote(outcome);
    const line = document.getElementById('victory-campaign');
    if (!line) return;
    line.textContent = `TURNAUS · KOKEILU · ${this.tournamentNote} · ENTER / START: JATKA`;
    line.hidden = false;
  }

  /** Leaves the tournament for the lobby it was begun from. Nothing is kept. */
  private leaveTournament(): void {
    const lobby = this.tournamentLobby;
    if (!lobby) return;
    this.tournamentLobby = undefined;
    this.tournaments.end();
    this.tournamentNote = '';
    this.tournamentPanel?.hide();
    this.restoreAliases();
    if (this.tournamentPads) {
      this.gamepadSlots = new Map(this.tournamentPads.slots);
      this.rememberedGamepadSlots = new Map(this.tournamentPads.remembered);
      this.reclaimableGamepadSlots = new Set(this.tournamentPads.reclaimable);
      this.tournamentPads = undefined;
    }
    this.setScaleLocked(false);
    this.describePage(lobby.description);
    this.botSlots = lobby.bots;
    this.state = this.createLobbyState(lobby.ids);
    this.clearMatch();
    this.drawFighters();
    this.syncTournamentCardClass();
  }

  /**
   * The names the two seats had before the bout are back on the HUD; the entrants' names are only for the bout.
   * Only those two seats are written back, so a name the player typed during the setup stays.
   */
  private restoreAliases(): void {
    if (!this.boutAliases) return;
    for (const [id, name] of this.boutAliases) this.aliases.set(id, name);
    this.boutAliases = undefined;
  }

  /** A pad gets a seat and is remembered for a reconnect, as the lobby does it. */
  private bindPad(index: number, slot: 'P1' | 'P2', pads: readonly Gamepad[]): void {
    this.gamepadSlots.set(index, slot);
    const id = pads.find(candidate => candidate.index === index)?.id;
    if (id) this.rememberedGamepadSlots.set(index, { id, slot });
  }

  /** The bracket's seat lines follow the pads as they join and leave; the card is shown only on the bracket. */
  private refreshTournamentControls(): void {
    const tournament = this.tournaments.tournament;
    if (!this.tournamentLobby || this.state.phase !== 'lobby' || !tournament || !this.tournamentPanel) return;
    this.tournamentPanel.showControls(this.boutControls(tournament), tournament.champion !== null);
  }

  /** Each seat of the next bout with its keys or pad: the player sees where the controls go before the bout. */
  private boutControls(tournament: TournamentState): BoutControl[] {
    const position = tournament.current;
    if (!position) return [];
    const bout = tournament.rounds[position.round]![position.match]!;
    return (['P1', 'P2'] as const).map((seat, index): BoutControl => {
      const name = bout.players[index] ?? null;
      const entrant = this.tournaments.roster.find(candidate => candidate.name === name) ?? null;
      return {
        seat, name, kind: entrant?.kind ?? null,
        keys: keysText(this.keyboardStore.layoutFor(seat)),
        pad: this.gamepadSlotFor(seat),
      };
    });
  }

  /** Changing the scale reloads the page, which would lose the unsaved campaign. */
  private setScaleLocked(locked: boolean): void {
    const select = document.getElementById('display-scale') as HTMLSelectElement | null;
    if (select) select.disabled = locked;
  }

  private describePage(text: string): void {
    const description = document.querySelector('.page-header p');
    if (description) description.textContent = text;
  }

  /** Reports the ended match against the campaign as it is now and says what came of it. */
  private recordCampaignResult(events: readonly GameEvent[]): void {
    if (!this.campaignMatchOn) return;
    const record = this.campaigns.record({ ticket: this.campaignMatchOn.ticket, finished: this.state, events });
    const line = document.getElementById('victory-campaign');
    if (!line) return;
    const campaign = this.campaigns.campaign;
    const told = record?.applied && campaign ? outcomeText(campaign) : 'tulosta ei kirjattu';
    line.textContent = `KAMPANJA · KOKEILU · ${told} · ENTER / START: JATKA`;
    line.hidden = false;
  }

  /**
   * Swaps the backdrop and the arena's own decorations. The rules get their
   * arena from the match setup, not from here.
   */
  private useArena(id: string): void {
    if (id === this.shownArena.manifest.id) return;
    const arena = id === this.arenaSelection.manifest.id ? this.arenaSelection : resolveArenaSelection(`?arena=${id}`);
    this.shownArena = arena;
    this.syncWeather();
    this.backdrop?.destroy();
    this.backdrop = undefined;
    this.stationLayers?.setVisible(false);
    this.arenaLife?.destroy();
    this.arenaLife = undefined;
    this.stationEvent?.destroy();
    this.stationEvent = undefined;
    this.createStationEvent();
    this.audio?.director.setAmbience(arena.manifest.id);
    const key = arenaBackdropTextureKey(arena.manifest.id);
    if (this.textures.exists(key)) {
      this.drawArena();
      return;
    }
    loadArenaBackdrop(this.load, key, publicAssetUrl(import.meta.env.BASE_URL, arena.backdropPath));
    if (arena.manifest.id === 'station') preloadStationLayers(this);
    this.load.once(Phaser.Loader.Events.COMPLETE, () => {
      // Another arena may have been chosen while this one was on its way.
      if (this.shownArena === arena && !this.backdrop) this.drawArena();
    });
    this.load.start();
  }

  private drawArena(): void {
    const arena = this.shownArena;
    const textureKey = arenaBackdropTextureKey(arena.manifest.id);
    if (!this.textures.exists(textureKey)) {
      this.backdrop = this.add.text(12, 42, `ARENA ART ERROR\n${arena.manifest.displayName}\n${arena.backdropPath}`, {
        color: '#fff1b7', backgroundColor: '#172536', fontFamily: 'monospace', fontSize: '14px', padding: { x: 8, y: 6 },
      }).setDepth(1000);
      return;
    }
    const depth = arena.layers.find(layer => layer.id === 'architecture')?.depth ?? -100;
    const backdrop = this.add.image(0, 0, textureKey).setOrigin(0, 0)
      .setDisplaySize(VIEWPORT.logicalWidth, VIEWPORT.logicalHeight).setDepth(depth);
    this.backdrop = backdrop;
    if (arena.manifest.id !== 'station') return;
    if (this.stationLayers?.present) this.stationLayers.setVisible(true);
    else this.stationLayers = new StationLayers(this);
    backdrop.setVisible(!this.stationLayers.present);
    // Its perch belongs to the pixel station, not to the fallback backdrop.
    if (this.stationLayers.present) this.arenaLife = new ArenaLifePresentation(this);
  }

  private createStationEvent(): void {
    if (this.shownArena.manifest.id !== 'station') return;
    const status = document.getElementById('station-event-status');
    if (status) this.stationEvent = new StationEventPresentation(this, status, cue => this.playAudioCue(cue), true);
  }

  /** The lobby's WEATHER choice: kept in this browser, and offered only over an outdoor arena. */
  private bindWeatherControl(): void {
    this.weatherRow = document.getElementById('weather-control');
    const select = document.getElementById('weather-select') as HTMLSelectElement | null;
    this.weatherKind = loadWeather();
    if (select) {
      select.value = this.weatherKind;
      select.addEventListener('change', () => {
        this.weatherKind = parseWeather(select.value);
        saveWeather(this.weatherKind);
        this.syncWeather();
        select.blur();
      });
    }
    this.syncWeather();
  }

  /** The WEATHER row shows only over an outdoor arena; the weather follows the arena on show. */
  private syncWeather(): void {
    const outdoor = this.shownArena.manifest.outdoor;
    if (this.weatherRow) this.weatherRow.style.display = outdoor ? '' : 'none';
    this.weather?.configure(this.weatherKind, outdoor);
  }

  /** Read-only, for browser checks: the weather drawn over the arena now. */
  weatherDiagnostics(): WeatherDiagnostics | null {
    return this.weather?.diagnostics() ?? null;
  }

  /** Read-only, for browser checks: what is shown and where the campaign is. */
  campaignDiagnostics() {
    const backdrop = this.backdrop;
    return {
      active: !!this.campaignLobby,
      campaign: this.campaigns.campaign,
      ticket: this.campaignMatchOn?.ticket ?? null,
      arena: this.shownArena.manifest.id,
      backdrop: backdrop && 'texture' in backdrop && backdrop.type === 'Image' ? backdrop.texture.key : null,
    };
  }

  /** From the lobby: the host against one opponent, with the fighters chosen for P1 and P2. */
  private startPractice(behaviour: PracticeBehaviour = 'stand'): void {
    if (this.state.phase !== 'lobby' || this.lobbyLocked) return;
    this.practiceReturnIds = this.state.fighters.map(fighter => fighter.id);
    this.botSeed = localBotSeed(window.location.search);
    this.practice = createPracticeSession(this.practiceSetup(), behaviour);
    this.presentPracticeStart();
  }

  private practiceSetup() {
    const { botDifficulty, hazards } = this.matchOptions;
    const arena = this.simulationArenaId();
    return {
      archetypes: lookArchetypes([PRACTICE_PLAYER, PRACTICE_OPPONENT], id => this.characterFor(id)),
      specials: lookSpecials([PRACTICE_PLAYER, PRACTICE_OPPONENT], id => this.characterFor(id)),
      ...(arena ? { arena } : {}),
      botDifficulty, hazards,
    };
  }

  /** Both back to their marks, with the same opponent and item. */
  private restartPractice(): void {
    if (!this.practice) return;
    this.practice = createPracticeSession(this.practiceSetup(), this.practice.behaviour, this.practice.item);
    this.presentPracticeStart();
  }

  private presentPracticeStart(): void {
    this.state = this.practice!.state;
    this.paused = false;
    this.elapsedMs = 0;
    this.audioBridge?.reset();
    this.previous.clear();
    this.hitFlash.clear();
    this.combatFeedback.reset();
    this.specialCallouts.reset();
    this.lastDrawTick = undefined;
    this.lastHazardFeedbackTick = -1;
    // What is held now started the practice; it does not act in it.
    this.lastStart = this.keys?.ENTER?.isDown ?? false;
    this.drawFighters();
    this.fitCanvas();
  }

  private leavePractice(): void {
    this.practice = undefined;
    this.practicePanel?.hide();
    this.practicePad.reset();
    this.paused = false;
    this.elapsedMs = 0;
    this.state = this.createLobbyState(this.practiceReturnIds);
    this.previous.clear();
    this.hitFlash.clear();
    this.combatFeedback.reset();
    this.specialCallouts.reset();
    this.lastDrawTick = undefined;
    this.lastHazardFeedbackTick = -1;
    this.audioBridge?.reset();
    this.audio?.director.setMusicScene('lobby');
    this.lastStart = this.keys?.ENTER?.isDown ?? false;
    this.drawFighters();
    this.fitCanvas();
  }

  /**
   * The practice panel takes room under the match. The new size is read first:
   * `refresh` alone scales to the old one and then stores the new as seen.
   */
  private fitCanvas(): void {
    this.scale.getParentBounds();
    this.scale.refresh();
  }

  private cyclePracticeBehaviour(): void {
    if (!this.practice) return;
    const next = PRACTICE_BEHAVIOURS[(PRACTICE_BEHAVIOURS.indexOf(this.practice.behaviour) + 1) % PRACTICE_BEHAVIOURS.length]!;
    this.practice = setPracticeBehaviour(this.practice, next);
    this.drawFighters();
  }

  private cyclePracticeItem(): void {
    if (!this.practice) return;
    const items = [null, ...ITEM_KINDS];
    this.choosePracticeItem(items[(items.indexOf(this.practice.item) + 1) % items.length]!);
  }

  private choosePracticeItem(item: PracticeSession['item']): void {
    if (!this.practice) return;
    this.practice = setPracticeItem(this.practice, item);
    this.state = this.practice.state;
    this.drawFighters();
  }

  /** LB and RB change the opponent and the item, Start restarts and View leaves. */
  private readPracticePads(pads: readonly Gamepad[]): void {
    for (const { action } of this.practicePad.read(pads)) {
      if (action === 'previous-fighter') this.cyclePracticeBehaviour();
      else if (action === 'next-fighter') this.cyclePracticeItem();
    }
    for (const pad of pads) {
      const view = !!pad.buttons[GAMEPAD_BUTTONS.join]?.pressed;
      const start = !!pad.buttons[GAMEPAD_BUTTONS.start]?.pressed;
      const freshView = view && !this.lastJoinButtons.get(pad.index);
      const freshStart = start && !this.lastPadStart.get(pad.index);
      // Recorded here, so that the lobby does not read the same press again.
      this.lastJoinButtons.set(pad.index, view);
      this.lastPadStart.set(pad.index, start);
      if (freshView) this.resetLocal();
      else if (freshStart) this.restartPractice();
    }
  }

  /** The keyboard player and every pad drive the player; the bot drives the opponent. */
  private readPracticeInputs(pads: Gamepad[]): PlayerInput[] {
    const keyboard = keyboardPlayerInput(PRACTICE_PLAYER, code => this.isKeyboardCodeDown(code),
      this.keyboardStore.layoutFor(PRACTICE_PLAYER));
    const inputs = [withGamepads(keyboard, pads)];
    if (this.practice?.behaviour === 'bot') inputs.push(botInput(this.state, PRACTICE_OPPONENT, this.botSeed));
    return inputs;
  }

  /** Fill P1-P8 with bots and immediately begin the countdown. */
  private startAllBotMatch(): void {
    if (this.state.phase !== 'lobby' || this.lobbyLocked || this.selectedMode === 'wave') return;
    const ids = this.activePlayerIds();
    this.botSlots = new Set(ids);
    this.gamepadSlots.clear();
    this.reclaimableGamepadSlots.clear();
    this.rememberedGamepadSlots.clear();
    this.lastPadStart.clear();
    this.lastJoinButtons.clear();
    this.allBotMatch = true;
    this.state = this.createLobbyState(ids);
    this.startLocalMatch();
    this.drawFighters();
  }

  /**
   * Fill the requested (or next free) non-host slot with a bot.
   */
  private addBotSlot(requestedId?: string): string | null {
    if (this.state.phase !== 'lobby' || this.lobbyLocked) return null;
    const id = requestedId
      ? this.activePlayerIds().slice(1).includes(requestedId) && !this.state.fighters.some(fighter => fighter.id === requestedId) ? requestedId : undefined
      : this.activePlayerIds().slice(1).find(candidate => !this.state.fighters.some(fighter => fighter.id === candidate));
    if (!id) return null;
    this.botSlots.add(id);
    this.state = this.createLobbyState([...this.state.fighters.map(fighter => fighter.id), id]);
    return id;
  }

  /** Removes the requested bot, or highest-numbered bot; never touches humans. */
  private removeBotSlot(requestedId?: string): string | null {
    if (this.state.phase !== 'lobby' || this.lobbyLocked) return null;
    const id = requestedId
      ? this.botSlots.has(requestedId) ? requestedId : undefined
      : [...this.activePlayerIds()].reverse().find(candidate => this.botSlots.has(candidate));
    if (!id) return null;
    this.botSlots.delete(id);
    const ids = this.state.fighters.map(fighter => fighter.id).filter(candidate => candidate !== id);
    this.state = this.createLobbyState(ids);
    return id;
  }

  /** Adds or removes bots until there are this many; the humans keep their slots. */
  private setBotCount(count: number): void {
    if (this.state.phase !== 'lobby' || this.lobbyLocked) return;
    const bots = () => this.state.fighters.map(fighter => fighter.id).filter(id => this.botSlots.has(id)).sort();
    while (bots().length < count) {
      // The highest free slot, as online, so P2 and the pads keep theirs.
      const free = [...this.activePlayerIds()].reverse()
        .find(id => id !== 'P1' && !this.state.fighters.some(fighter => fighter.id === id));
      if (!free || !this.addBotSlot(free)) break;
    }
    while (bots().length > count) {
      if (!this.removeBotSlot(bots()[0])) break;
    }
    this.state = this.createLobbyState(this.state.fighters.map(fighter => fighter.id).sort());
    this.drawFighters();
  }

  /** A changed option is a different match: the humans confirm READY again. */
  private setMatchOptions(change: Partial<LocalMatchOptions>): void {
    if (this.state.phase !== 'lobby' || this.lobbyLocked) return;
    this.matchOptions = { ...this.matchOptions, ...change };
    saveMatchOptions(this.matchOptions);
    this.state = this.createLobbyState(this.state.fighters.map(fighter => fighter.id));
    this.drawFighters();
  }

  /** Rebuild a lobby using its selected local rules; an incomplete wave roster stays a neutral lobby. */
  private createLobbyState(ids: string[]): GameState {
    this.readyHumans.clear();
    const allowed = new Set(this.activePlayerIds());
    const roster = Array.from(new Set(ids)).filter(id => allowed.has(id));
    if (!roster.includes('P1')) roster.unshift('P1');
    const arena = this.simulationArenaId();
    const arenaSetup = { ...(arena ? { arena } : {}), ...localMatchSetup(this.matchOptions) };
    // Roster uses stable P1-P8 IDs only. The chosen costumes reach the simulation
    // at match start, as fighter types (see startLocalMatch).
    if (this.selectedMode !== 'wave') return createState({ ids: roster, phase: 'lobby', mode: this.selectedMode, ...arenaSetup });
    if (!this.waveRosterReady(roster)) return createState({ ids: roster, phase: 'lobby', ...arenaSetup });
    return createState({ ids: roster, phase: 'lobby', mode: 'wave', teams: this.waveTeams(roster), ...arenaSetup });
  }

  private activePlayerIds(): string[] {
    return PLAYER_IDS.slice(0, this.selectedPlayerCount);
  }

  private readPlayerCount(): number {
    let raw: string | null = null;
    try { raw = window.localStorage.getItem(PLAYER_COUNT_STORAGE_KEY); } catch { /* Storage is optional. */ }
    const parsed = raw ? Number(raw) : NaN;
    return Number.isInteger(parsed) && parsed >= 1 && parsed <= MAX_PLAYERS ? parsed : MAX_PLAYERS;
  }

  private loadCharacterSelections(storage?: Storage): void {
    this.characterSelections = new Map(PLAYER_IDS.map(id => [id, id]));
    let raw: string | null = null;
    try { raw = storage?.getItem(CHARACTER_SELECTION_STORAGE_KEY) ?? null; } catch { /* Storage is optional. */ }
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      for (const id of PLAYER_IDS) {
        const value = parsed[id];
        if (typeof value === 'string' && PLAYER_IDS.includes(value)) this.characterSelections.set(id, value);
      }
    } catch { /* Invalid persisted choices fall back to identity. */ }
  }

  // The character id never enters the simulation state; its fighter type does,
  // once, when a match starts (stage N2).

  private characterFor(slotId: string): string {
    return this.characterSelections.get(slotId) ?? slotId;
  }

  /** The line of the fighter choice last touched, and each choice's description. */
  private renderPersona(hud: NonNullable<StationScene['domHud']>): void {
    const slot = hud.players.get(this.personaSlot)?.root.hidden === false ? this.personaSlot : 'P1';
    const set = (node: HTMLElement, text: string) => { if (node.textContent !== text) node.textContent = text; };
    for (const [id, nodes] of hud.players) set(nodes.persona, personaFor(this.characterFor(id)));
    const look = this.characterFor(slot);
    set(hud.personaLine, `${slot} ${this.characterName(look)}: ${personaFor(look)}`);
    hud.personaLine.hidden = this.state.phase !== 'lobby' || !!this.practice;
  }

  private characterName(characterId: string): string {
    return CHARACTER_NAMES[characterId] ?? characterId;
  }

  private setCharacterSelection(slotId: string, characterId: string): void {
    if (this.state.phase !== 'lobby' || !PLAYER_IDS.includes(slotId) || !PLAYER_IDS.includes(characterId)) return;
    if (this.characterFor(slotId) !== characterId) this.readyHumans.delete(slotId);
    this.characterSelections.set(slotId, characterId);
    this.personaSlot = slotId;
    try {
      window.localStorage.setItem(CHARACTER_SELECTION_STORAGE_KEY, JSON.stringify(Object.fromEntries(this.characterSelections)));
    } catch { /* Storage is optional. */ }
    this.drawFighters();
  }

  /** Gamepads in the lobby: the D-pad and A use the menu, LB and RB change the own fighter. */
  private readPadMenu(pads: readonly Gamepad[]): void {
    if (this.state.phase !== 'lobby') {
      this.padMenu.reset();
      return;
    }
    for (const { pad, action } of this.padMenu.read(pads)) {
      // A tournament card is driven by the pads with a seat only. The first A press claims P1 when it is free.
      if (this.tournamentLobby && !this.gamepadSlots.has(pad)) {
        if (action === 'press' && this.gamepadSlotFor('P1') === undefined) this.bindPad(pad, 'P1', pads);
        continue;
      }
      // The campaign is for one player: the pad that chooses on its card plays P1.
      if (this.lobbyLocked && action === 'press' && this.gamepadSlotFor('P1') === undefined
        && !this.gamepadSlots.has(pad)) {
        this.gamepadSlots.set(pad, 'P1');
        const id = pads.find(candidate => candidate.index === pad)?.id;
        if (id) this.rememberedGamepadSlots.set(pad, { id, slot: 'P1' });
      }
      if (action !== 'previous-fighter' && action !== 'next-fighter') {
        menuStep(LOBBY_MENU, action);
        continue;
      }
      // A pad without a seat speaks for the host, unless another pad is the host.
      const slot = this.gamepadSlots.get(pad) ?? (this.gamepadSlotFor('P1') === undefined ? 'P1' : undefined);
      if (!slot || !this.state.fighters.some(fighter => fighter.id === slot)) continue;
      const step = action === 'next-fighter' ? 1 : -1;
      const index = PLAYER_IDS.indexOf(this.characterFor(slot));
      this.setCharacterSelection(slot, PLAYER_IDS[(index + step + PLAYER_IDS.length) % PLAYER_IDS.length]!);
    }
  }

  private setPlayerCount(count: number): void {
    if (this.state.phase !== 'lobby' || this.lobbyLocked) return;
    const next = Math.max(1, Math.min(MAX_PLAYERS, Math.trunc(count)));
    this.selectedPlayerCount = next;
    const allowed = new Set(this.activePlayerIds());
    for (const [index, slot] of this.gamepadSlots) {
      if (!allowed.has(slot)) this.gamepadSlots.delete(index);
    }
    this.reclaimableGamepadSlots = new Set([...this.reclaimableGamepadSlots].filter(slot => allowed.has(slot)));
    for (const [index, remembered] of this.rememberedGamepadSlots) {
      if (!allowed.has(remembered.slot)) this.rememberedGamepadSlots.delete(index);
    }
    this.botSlots = new Set([...this.botSlots].filter(slot => allowed.has(slot)));
    this.state = this.createLobbyState(this.state.fighters.map(fighter => fighter.id));
    try { window.localStorage.setItem(PLAYER_COUNT_STORAGE_KEY, String(next)); } catch { /* Storage is optional. */ }
    this.drawFighters();
  }

  /** Presentation arena choice becomes simulation data only when non-station. */
  private simulationArenaId(): ArenaId | undefined {
    const id = this.arenaSelection.manifest.id;
    return id === 'station' ? undefined : id as ArenaId;
  }

  private waveTeams(ids: string[]): Record<string, Team> {
    return Object.fromEntries(ids.map(id => [id, this.botSlots.has(id) ? 'enemies' : 'players'])) as Record<string, Team>;
  }

  private waveRosterReady(ids = this.state.fighters.map(fighter => fighter.id)): boolean {
    const humans = ids.filter(id => !this.botSlots.has(id)).length;
    const bots = ids.filter(id => this.botSlots.has(id)).length;
    return humans > 0 && bots > 0;
  }

  /** Lobby Start requires two fighters normally, and both control sides in Wave. */
  private canStartLocalMatch(): boolean {
    if (this.state.phase !== 'lobby' || this.lobbyLocked) return false;
    if (!this.activePlayerIds().every(id => this.state.fighters.some(f => f.id === id) && (this.botSlots.has(id) || (this.readyHumans.has(id) && !this.reclaimableGamepadSlots.has(id))))) return false;
    return this.selectedMode === 'wave'
      ? this.waveRosterReady()
      : this.state.fighters.length >= (this.selectedPlayerCount === 1 ? 1 : 2);
  }

  /** Read-only series score for browser checks. */
  seriesDiagnostics(): SeriesState {
    return this.series;
  }

  /** Read-only audio diagnostics used by browser QA; no simulation state is exposed. */
  audioDiagnostics(): { state: string; muted: boolean; volume: number; cueCounts: Partial<Record<AudioCue, number>> } {
    const settings = this.audio?.director.settings;
    return {
      state: this.audio?.director.contextState ?? 'not-created',
      muted: settings?.muted ?? false,
      volume: settings?.volume ?? 0.55,
      cueCounts: { ...this.audioCueCounts },
    };
  }

  /** Minimal presentation-only camera diagnostics for browser QA. */
  cameraPunchDiagnostics(): {
    shakeCount: number;
    lastShake: { reason: PunchReason; duration: number; intensity: number } | null;
    isShaking: boolean;
    reducedMotion: boolean;
  } {
    return {
      shakeCount: this.cameraShakeCount,
      lastShake: this.lastCameraShake ?? null,
      isShaking: this.cameras.main.shakeEffect.isRunning,
      reducedMotion: this.reducedMotionQuery?.matches ?? window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    };
  }

  /** Read-only impact-effect counters used by semantic browser checks. */
  combatFeedbackDiagnostics(): ReturnType<CombatFeedbackState['diagnostics']> {
    return this.combatFeedback.diagnostics();
  }

  /** The shake of the strongest impact observed since the last frame. */
  private applyPunch(reducedMotion: boolean): void {
    const punch = this.combatFeedback.takePunch();
    const plan = punch && this.shakeCamera(punch, reducedMotion);
    if (!punch || !plan) return;
    this.cameraShakeCount++;
    this.lastCameraShake = { reason: punch.reason, ...plan };
  }

  /** Honours reduced motion and the effects level; returns the shake that started. */
  private shakeCamera(wanted: ShakePlan, reducedMotion: boolean): ShakePlan | null {
    const plan = shakeFor(wanted, effectsLevel(), reducedMotion);
    return plan && applyShake(this.cameras.main, plan) ? plan : null;
  }

  private playAudioCue(cue: AudioCue): void {
    this.audioCueCounts[cue] = (this.audioCueCounts[cue] ?? 0) + 1;
    this.audio?.director.playCue(cue);
  }

  private observeAudio(state: GameState): void {
    this.audioBridge?.observe(state);
    this.audio?.director.setMusicScene(
      state.phase === 'results' ? 'results' : state.phase === 'lobby' ? 'lobby' : 'fight',
      bossView(state).kind !== 'none');
  }

  private readInputs(pads: Gamepad[]): PlayerInput[] {
    // Every locally assigned layout is sampled once. The DOM pressed set adds
    // support for arbitrary codes; Phaser is retained as a compatibility
    // fallback for the original/default keys and deterministic scene harnesses.
    const inputs: PlayerInput[] = [];
    for (const id of KEYBOARD_SLOTS) {
      if (this.state.fighters.some(fighter => fighter.id === id)
        && !this.botSlots.has(id)
        && this.keyboardStore.hasKeyboardBindings(id)) {
        inputs.push(keyboardPlayerInput(id, code => this.isKeyboardCodeDown(code), this.keyboardStore.layoutFor(id)));
      }
    }
    for (const [index, id] of this.gamepadSlots) {
      if (this.botSlots.has(id)) continue;
      const pad = pads.find(p => p.index === index);
      if (!pad) continue;
      const input = gamepadPlayerInput(id, pad);
      const existing = inputs.findIndex(i => i.playerId === id);
      if (existing >= 0) inputs[existing] = input;
      else inputs.push(input);
    }
    for (const id of this.botSlots) {
      if (!this.state.fighters.some(fighter => fighter.id === id)) continue;
      inputs.push(botInput(this.state, id, this.botSeed));
    }
    return inputs;
  }

  private isKeyboardCodeDown(code: string): boolean {
    if (this.keyboardCapture) return false;
    if (this.pressedKeyboardCodes.has(code)) return true;
    // Phaser remains the compatibility source for the original layouts and
    // deterministic scene harnesses. This is a boolean fallback, not a second
    // PlayerInput: each slot is emitted exactly once by readInputs().
    if (code === 'ArrowLeft') return this.cursors?.left.isDown ?? false;
    if (code === 'ArrowRight') return this.cursors?.right.isDown ?? false;
    if (code === 'ArrowUp') return this.cursors?.up.isDown ?? false;
    if (code === 'ArrowDown') return this.cursors?.down.isDown ?? false;
    const key = code === 'Space' ? 'SPACE' : code.startsWith('Key') ? code.slice(3) : code;
    return this.keys?.[key]?.isDown ?? false;
  }

  private keyboardBinds(code: string): boolean {
    return KEYBOARD_SLOTS.some(slot => {
      const layout = this.keyboardStore.layoutFor(slot);
      return [...layout.moveX, ...layout.moveY, layout.jump, layout.punch, layout.kick, layout.jumpkick].includes(code);
    });
  }

  private ensureKeyboardSlotJoined(slot: KeyboardSlot): void {
    if (this.state.phase !== 'lobby' || this.lobbyLocked) return;
    if (this.botSlots.has(slot)) this.removeBotSlot(slot);
    if (!this.state.fighters.some(fighter => fighter.id === slot)) {
      this.state = this.createLobbyState([...this.state.fighters.map(fighter => fighter.id), slot]);
    }
  }

  private drawFighters(): void {
    this.combatFeedback.observe(this.state);
    this.itemPresentation?.observe(this.state);
    const reducedMotion = this.reducedMotionQuery?.matches ?? window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const arena = this.state.arena;
    this.arenaTelegraph?.update(this.state.tick, this.state.phase === 'fighting', arena, this.state.hazards);
    // With events off the station keeps its harmless platform lights.
    this.stationEvent?.update(this.state.tick, this.state.phase === 'fighting' && this.state.hazards === false);
    drawZoneGraphics(this.zoneGraphics!, zonePresentation(this.state, reducedMotion), this.state.tick);
    const liveIds = new Set(this.state.fighters.map(fighter => fighter.id));
    const plateEntries: CrowdPlateEntry[] = [];
    for (const [id, sprite] of this.fighterSprites) {
      if (liveIds.has(id)) continue;
      sprite.destroy();
      this.fighterSprites.delete(id);
      this.shadows.get(id)?.destroy();
      this.shadows.delete(id);
      const marker = this.fighterMarkers.get(id);
      marker?.face.destroy();
      marker?.label.destroy();
      this.fighterMarkers.delete(id);
      this.typeTags.get(id)?.destroy();
      this.typeTags.delete(id);
      this.teamMarks.forget(id);
      this.footRings.forget(id);
      this.crowdPlates.forget(id);
      this.koMarkers.delete(id);
      this.fighterArt.forget(id);
      this.previous.delete(id);
      this.hitFlash.delete(id);
    }
    for (const f of this.state.fighters) {
      if (!this.fighterSprites.has(f.id)) {
        this.shadows.set(f.id, this.add.ellipse(0, 0, 22, 7, 0x283640, 0.55));
        this.fighterSprites.set(f.id, this.add.image(0, 0, localFighterKey(this.characterFor(f.id), 'idle', 0)).setOrigin(0.5, 1).setScale(LOCAL_FIGHTER_SCALE));
        const marker = createFighterMarker(this, f.id);
        this.fighterMarkers.set(f.id, marker);
        this.koMarkers.set(f.id, marker.label);
        this.typeTags.set(f.id, this.add.text(0, 0, '', {
          fontFamily: 'monospace', fontSize: '9px', fontStyle: 'bold', color: '#fff1b7',
          stroke: '#101820', strokeThickness: 3,
        }).setOrigin(0.5, 0).setDepth(999_997));
      }
      const prev = this.previous.get(f.id);
      if (prev && f.health < prev.health) this.hitFlash.set(f.id, this.state.tick + 12);
      if (prev && this.lastHazardFeedbackTick !== this.state.tick && !hazardDamagePreemptedByKnockout(this.state, f) && observedHazardDamage(
        this.lastDrawTick ?? this.state.tick - 1, this.state.tick, arena, this.state.phase === 'fighting',
        prev.health, f.health, prev.y, f.y, this.state.hazards,
      )) {
        this.lastHazardFeedbackTick = this.state.tick;
        this.arenaTelegraph?.notifyDamage(this.state.tick);
        this.shakeCamera({ duration: 70, intensity: 0.002 }, reducedMotion);
      }
      const pose = this.pose(f, prev);
      const x = Math.round(f.x), y = Math.round(f.y);
      this.shadows.get(f.id)!.setPosition(x, y).setDepth(y - 0.2).setVisible(f.koTimer === 0);
      const sprite = this.fighterSprites.get(f.id)!;
      const look = this.characterFor(f.id);
      const drawn = this.fighterArt.oriented(f, this.state.fighters);
      this.fighterArt.apply(sprite, drawn, look, pose, this.state.tick, !!prev && (f.x - prev.x) * f.facing < 0);
      sprite.setPosition(x, y - Math.round(f.z)).setFlipX(drawn.facing < 0).setDepth(y);
      applyLocalFighterTint(sprite, f, !reducedMotion && (this.hitFlash.get(f.id) ?? 0) > this.state.tick, this.state.tick);
      // Keep the slot tag visible in every pose, including KO and respawn.
      // Per-ID offsets fan the tags out when several fighters crowd together.
      const markerPosition = localFighterMarkerPosition(f, f.id, sheetKoAnchor(this, look));
      // Where the plate is drawn is decided once every fighter is known: applyCrowdPlates.
      const marker = this.fighterMarkers.get(f.id)!;
      this.teamMarks.update(f, marker);
      this.footRings.update(f);
      plateEntries.push({
        id: f.id,
        plate: plateBox(markerPosition.x, markerPosition.y),
        body: fighterBodyBox({ x, y: y - Math.round(f.z) }, fighterLyingOnFloor(f)),
        bot: this.botSlots.has(f.id),
        own: false,
        team: !!f.team,
        out: f.health <= 0 || f.koTimer > 0 || !!f.eliminated,
        lying: fighterLyingOnFloor(f),
      });
      const typeTag = this.typeTags.get(f.id)!.setVisible(this.state.phase === 'lobby' && isLookId(look));
      if (typeTag.visible && isLookId(look)) typeTag.setText(lookTypeLabel(look)).setPosition(x, y + 2);
      this.previous.set(f.id, { x: f.x, y: f.y, health: f.health });
    }
    this.applyCrowdPlates(plateEntries, reducedMotion);
    this.fighterArt.placeCarried(this.state.fighters);
    this.fighterArt.drawStars(this.state.tick, reducedMotion);
    this.drawSpecialEffects(reducedMotion);
    this.bossBanner.update(this, this.state, reducedMotion);
    this.lastDrawTick = this.state.tick;
    this.stationLayers?.update(this.state.tick, reducedMotion);
    this.arenaLife?.update(matchTick(this.state), this.state.phase === 'countdown' || this.state.phase === 'fighting',
      !reducedMotion && effectsLevel() !== 'off');
    this.arenaTelegraph?.update(this.state.tick, this.state.phase === 'fighting', arena, this.state.hazards);
    this.itemPresentation?.draw(this.state);
    this.applyPunch(reducedMotion);
    this.combatFeedback.draw(this.combatFeedbackGraphics!, reducedMotion, effectsLevel());
    this.renderDomHud();
  }

  /**
   * Places, fades and layers the numberplates. Presentation only: the fader decides
   * where each plate is drawn and how opaque it is, nothing else.
   */
  private applyCrowdPlates(entries: CrowdPlateEntry[], reducedMotion: boolean): void {
    for (const reading of this.crowdPlates.update(this.game.loop.now, entries, reducedMotion)) {
      const marker = this.fighterMarkers.get(reading.id);
      if (!marker) continue;
      marker.face.setPosition(reading.x, reading.y).setAlpha(reading.alpha);
      marker.label.setPosition(reading.x, reading.y).setAlpha(reading.alpha);
      const depth = fighterPlateDepth(reading);
      if (marker.face.depth !== depth.face) marker.face.setDepth(depth.face);
      if (marker.label.depth !== depth.label) marker.label.setDepth(depth.label);
    }
  }

  /** Read-only crowd fade diagnostics for browser checks. */
  debugCrowdPlates(): CrowdPlateReading[] {
    return this.crowdPlates.diagnostics();
  }

  private drawSpecialEffects(reducedMotion: boolean): void {
    // Under the fighters and above them; both belong to the scene that made them.
    this.specialGround ??= this.add.graphics().setDepth(120);
    this.specialAir ??= this.add.graphics().setDepth(999_000);
    this.specialDrawn = drawSpecials(this.specialGround, this.specialAir, this.state,
      fighter => localFighterMarkerPosition(fighter, fighter.id, sheetKoAnchor(this, this.characterFor(fighter.id))),
      reducedMotion, effectsLevel());
    this.specialCallouts.observe(this.state);
    this.specialCallouts.draw(this, this.state.fighters, {
      tagOf: fighter => localFighterMarkerPosition(fighter, fighter.id, sheetKoAnchor(this, this.characterFor(fighter.id))),
      own: id => !this.botSlots.has(id),
    }, effectsLevel());
  }

  /** Read-only special move name diagnostics for browser checks. */
  debugSpecialCallouts(): CalloutShown[] {
    return this.specialCallouts.shown();
  }

  /** Read-only special move draw diagnostics for browser checks. */
  debugSpecials(): SpecialDrawn {
    return this.specialDrawn;
  }

  /** Read-only item draw diagnostics for browser visual QA. */
  debugObjects(): ReturnType<ObjectPresentation['diagnostics']> {
    return this.itemPresentation?.diagnostics(this.state) ?? [];
  }

  /** Read-only team mark diagnostics for browser checks; empty outside team modes. */
  debugTeamMarks(): ReturnType<TeamFieldMarks['diagnostics']> {
    return this.teamMarks.diagnostics();
  }

  /** Read-only player marker diagnostics for semantic visual QA. */
  debugPlayerMarkers(): ReturnType<typeof fighterMarkerDiagnostics> {
    return fighterMarkerDiagnostics(this.fighterMarkers);
  }

  private initDomHud(): void {
    const timer = document.getElementById('match-timer');
    const status = document.getElementById('match-status');
    const modeSelect = document.getElementById('game-mode') as HTMLSelectElement | null;
    const playerCountSelect = document.getElementById('player-count') as HTMLSelectElement | null;
    const waveStatus = document.getElementById('wave-status');
    const waveNumber = document.getElementById('wave-number');
    const waveEnemies = document.getElementById('wave-enemies');
    const waveCountdown = document.getElementById('wave-countdown');
    const zoneStatus = document.getElementById('zone-status');
    const zoneSummary = document.getElementById('zone-summary');
    const zoneDanger = document.getElementById('zone-danger');
    const resetButton = document.getElementById('reset-match') as HTMLButtonElement | null;
    const pauseButton = document.getElementById('pause-match') as HTMLButtonElement | null;
    const allBotsButton = document.getElementById('all-bots-match') as HTMLButtonElement | null;
    const startButton = document.getElementById('start-match') as HTMLButtonElement | null;
    const allBotsPanel = document.getElementById('lobby-actions');
    const lobbySummary = document.getElementById('lobby-summary');
    const waveHelp = document.getElementById('wave-lobby-help');
    const playerList = document.getElementById('player-hud');
    const keyboardEditor = document.getElementById('keyboard-editor') as HTMLDetailsElement | null;
    const keyboardSlotSelect = document.getElementById('keyboard-slot') as HTMLSelectElement | null;
    const keyboardActions = document.getElementById('keyboard-actions');
    const keyboardMessage = document.getElementById('keyboard-message');
    const resetKeyboardSlot = document.getElementById('keyboard-reset-slot') as HTMLButtonElement | null;
    const resetAllKeyboard = document.getElementById('keyboard-reset-all') as HTMLButtonElement | null;
    if (!timer || !status || !modeSelect || !playerCountSelect || !playerList) return;
    const players: NonNullable<StationScene['domHud']>['players'] = new Map();
    // The fighter lines live beside the HUD: the player cards have no spare row.
    const stage = document.getElementById('game')!;
    const element = (tag: string, id: string): HTMLElement => {
      const node = document.getElementById(id) ?? stage.appendChild(document.createElement(tag));
      node.id = id;
      return node;
    };
    const personaLine = element('p', 'lobby-persona');
    personaLine.className = 'lobby-persona';
    // Each fighter choice carries its own description instead.
    personaLine.setAttribute('aria-hidden', 'true');
    for (const node of Array.from(document.querySelectorAll('.hud-player[data-player]'))) {
      const root = node as HTMLElement;
      const id = root.dataset.player;
      const score = root.querySelector('.hud-score') as HTMLElement | null;
      const health = root.querySelector('.hud-health') as HTMLElement | null;
      const name = root.querySelector('.hud-name') as HTMLElement | null;
      const character = root.querySelector('.hud-character-select') as HTMLSelectElement | null;
      const action = root.querySelector('.hud-slot-action') as HTMLButtonElement | null;
      const alias = root.querySelector<HTMLInputElement>('.hud-alias');
      const ready = root.querySelector<HTMLButtonElement>('.hud-ready');
      if (id && score && health && name && character && action && alias && ready) {
        const preview = document.createElement('img');
        preview.className = 'hud-costume';
        preview.alt = '';
        root.prepend(preview);
        alias.value = this.aliases.get(id) ?? '';
        alias.addEventListener('input', event => {
          const value = this.cleanAlias(alias.value);
          if (value !== (this.aliases.get(id) ?? '')) this.readyHumans.delete(id);
          this.aliases.set(id, value);
          // The native maxlength counts UTF-16 units, so the field is trimmed here instead.
          if (!(event as InputEvent).isComposing && Array.from(alias.value).length > ALIAS_MAX_CODE_POINTS) alias.value = value;
          try { localStorage.setItem('turenkifight.alias.' + id, value); } catch { /* Optional storage. */ }
          this.drawFighters();
        });
        alias.addEventListener('blur', () => { alias.value = this.aliases.get(id) ?? ''; });
        ready.addEventListener('click', () => {
          if (this.state.phase !== 'lobby' || ready.disabled) return;
          if (!this.readyHumans.delete(id)) this.readyHumans.add(id);
          this.drawFighters();
        });
        const persona = element('span', `persona-${id}`);
        persona.hidden = true;
        character.setAttribute('aria-describedby', persona.id);
        for (const type of ['focusin', 'pointerover']) root.addEventListener(type, () => { this.personaSlot = id; });
        groupByType(character);
        character.addEventListener('change', () => this.setCharacterSelection(id, character.value));
        action.addEventListener('click', () => {
          if (this.botSlots.has(id)) this.removeBotSlot(id);
          else this.addBotSlot(id);
          this.drawFighters();
        });
        players.set(id, { root, score, health, name, character, action, alias, ready, preview, persona });
      }
    }
    modeSelect.value = this.selectedMode;
    modeSelect.addEventListener('change', () => {
      if (this.state.phase !== 'lobby') return;
      this.selectedMode = modeSelect.value as ModeId;
      this.state = this.createLobbyState(this.state.fighters.map(f => f.id));
      this.drawFighters();
    });
    const botCountSelect = document.getElementById('bot-count') as HTMLSelectElement | null;
    botCountSelect?.addEventListener('change', () => {
      this.setBotCount(Number(botCountSelect.value));
      botCountSelect.blur();
    });
    const optionSelects: Array<{ select: HTMLSelectElement; value: () => string }> = [];
    const bindOption = (id: string, value: () => string, parse: (chosen: string) => Partial<LocalMatchOptions>): void => {
      const select = document.getElementById(id) as HTMLSelectElement | null;
      if (!select) return;
      select.value = value();
      select.addEventListener('change', () => {
        this.setMatchOptions(parse(select.value));
        select.blur();
      });
      optionSelects.push({ select, value });
    };
    bindOption('bot-difficulty', () => this.matchOptions.botDifficulty,
      chosen => ({ botDifficulty: chosen as LocalMatchOptions['botDifficulty'] }));
    bindOption('match-items', () => this.matchOptions.items ? 'on' : 'off', chosen => ({ items: chosen !== 'off' }));
    bindOption('match-events', () => this.matchOptions.hazards ? 'on' : 'off', chosen => ({ hazards: chosen !== 'off' }));
    bindOption('match-series', () => String(this.matchOptions.seriesLength),
      chosen => ({ seriesLength: Number(chosen) as LocalMatchOptions['seriesLength'] }));
    bindOption('match-length', () => String(this.matchOptions.durationMinutes),
      chosen => ({ durationMinutes: Number(chosen) as LocalMatchOptions['durationMinutes'] }));
    this.selectedPlayerCount = this.readPlayerCount();
    this.state = this.createLobbyState(this.state.fighters.map(fighter => fighter.id));
    playerCountSelect.value = String(this.selectedPlayerCount);
    playerCountSelect.addEventListener('change', () => {
      this.setPlayerCount(Number(playerCountSelect.value));
      playerCountSelect.blur();
    });
    keyboardSlotSelect?.addEventListener('change', () => {
      this.keyboardCapture = undefined;
      this.keyboardCaptureMessage = '';
      this.renderKeyboardEditor();
    });
    keyboardActions?.addEventListener('click', event => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-key-binding]');
      const binding = button?.dataset.keyBinding as KeyboardBinding | undefined;
      if (!button || !binding || !KEYBOARD_BINDINGS.includes(binding)) return;
      const slot = keyboardSlotSelect?.value as KeyboardSlot | undefined;
      if (!slot || !KEYBOARD_SLOTS.includes(slot)) return;
      this.keyboardCapture = { slot, binding };
      this.keyboardCaptureMessage = `Press a key for ${slot} ${bindingLabel(binding)}. Escape cancels.`;
      this.renderKeyboardEditor();
    });
    resetKeyboardSlot?.addEventListener('click', () => {
      const slot = (keyboardSlotSelect?.value ?? 'P1') as KeyboardSlot;
      this.keyboardStore.resetSlot(slot);
      this.keyboardCapture = undefined;
      this.keyboardCaptureMessage = `${slot} restored to its defaults.`;
      if ((slot === 'P3' || slot === 'P4') && this.gamepadSlotFor(slot) === undefined && !this.botSlots.has(slot)) {
        this.removeKeyboardOnlySlot(slot);
      }
      this.renderKeyboardEditor();
      this.updateKeyboardGuide();
      this.drawFighters();
    });
    resetAllKeyboard?.addEventListener('click', () => {
      this.keyboardStore.resetAll();
      this.keyboardCapture = undefined;
      this.keyboardCaptureMessage = 'All keyboard bindings restored to defaults.';
      for (const slot of ['P4', 'P3'] as const) {
        if (this.gamepadSlotFor(slot) === undefined && !this.botSlots.has(slot)) this.removeKeyboardOnlySlot(slot);
      }
      this.renderKeyboardEditor();
      this.updateKeyboardGuide();
      this.drawFighters();
    });
    if (resetButton) {
      // The label spells out both behaviours so the lobby case is not a surprise.
      resetButton.setAttribute('aria-label', RESET_LABEL);
      resetButton.title = RESET_LABEL;
      resetButton.addEventListener('click', () => {
        this.resetLocal();
        // Hand focus back to the page: otherwise Enter/Space would keep
        // activating this button instead of the lobby's next action.
        resetButton.blur();
      });
    }
    pauseButton?.addEventListener('click', () => {
      this.togglePause();
      pauseButton.blur();
    });
    this.practicePanel = new PracticePanel({
      behaviour: behaviour => {
        if (this.practice) this.practice = setPracticeBehaviour(this.practice, behaviour);
        this.drawFighters();
      },
      item: item => this.choosePracticeItem(item),
      reset: () => this.restartPractice(),
      leave: () => this.resetLocal(),
    });
    const practiceButton = document.getElementById('practice-match') as HTMLButtonElement | null;
    practiceButton?.addEventListener('click', () => {
      practiceButton.blur();
      this.startPractice();
    });
    const campaignButton = document.getElementById('campaign-match') as HTMLButtonElement | null;
    campaignButton?.addEventListener('click', () => {
      campaignButton.blur();
      this.beginCampaign();
    });
    const tournamentButton = document.getElementById('tournament-match') as HTMLButtonElement | null;
    tournamentButton?.addEventListener('click', () => {
      tournamentButton.blur();
      this.openTournament();
    });
    allBotsButton?.addEventListener('click', () => {
      this.startAllBotMatch();
      allBotsButton.blur();
    });
    startButton?.addEventListener('click', () => {
      this.startLocalMatch();
      startButton.blur();
    });
    this.domHud = {
      timer, status, modeSelect, playerCountSelect,
      botCountSelect: botCountSelect ?? undefined, optionSelects,
      waveStatus: waveStatus ?? undefined, waveNumber: waveNumber ?? undefined,
      waveEnemies: waveEnemies ?? undefined, waveCountdown: waveCountdown ?? undefined,
      startButton: startButton ?? undefined, allBotsButton: allBotsButton ?? undefined,
      waveHelp: waveHelp ?? undefined,
      lobbySummary: lobbySummary ?? undefined,
      seriesStatus: document.getElementById('series-status') ?? undefined,
      zoneStatus: zoneStatus ?? undefined, zoneSummary: zoneSummary ?? undefined,
      zoneDanger: zoneDanger ?? undefined, resetButton: resetButton ?? undefined,
      pauseButton: pauseButton ?? undefined,
      allBotsPanel: allBotsPanel ?? undefined, playerList, players, personaLine,
    };
    if (keyboardEditor) keyboardEditor.hidden = false;
    this.renderKeyboardEditor();
    this.updateKeyboardGuide();
    this.renderDomHud();
  }

  /** The mode is chosen with the other match settings; during a match the HUD shows it. */
  private placeModeControl(): void {
    const control = document.querySelector('.mode-control');
    const slot = document.getElementById('lobby-mode-slot');
    const actions = document.querySelector('.hud-actions');
    if (!control || !slot || !actions) return;
    if (this.state.phase === 'lobby') {
      if (control.parentElement !== slot) slot.append(control);
    } else if (control.parentElement === slot) actions.prepend(control);
  }

  private renderKeyboardEditor(): void {
    const editor = document.getElementById('keyboard-editor');
    const slotSelect = document.getElementById('keyboard-slot') as HTMLSelectElement | null;
    const actions = document.getElementById('keyboard-actions');
    const message = document.getElementById('keyboard-message');
    if (!editor || !slotSelect || !actions || !message || !this.keyboardStore) return;
    const slot = KEYBOARD_SLOTS.includes(slotSelect.value as KeyboardSlot) ? slotSelect.value as KeyboardSlot : 'P1';
    const layout = this.keyboardStore.layoutFor(slot);
    const current = new Map<KeyboardBinding, string>([
      ['moveXNegative', layout.moveX[0]], ['moveXPositive', layout.moveX[1]],
      ['moveYNegative', layout.moveY[0]], ['moveYPositive', layout.moveY[1]],
      ['jump', layout.jump], ['punch', layout.punch], ['kick', layout.kick],
      ['jumpkick', layout.jumpkick],
    ]);
    const compactLabel: Record<KeyboardBinding, string> = {
      moveXNegative: 'LEFT', moveXPositive: 'RIGHT', moveYNegative: 'UP', moveYPositive: 'DOWN',
      jump: 'JUMP', punch: 'PUNCH', kick: 'KICK', jumpkick: 'J.KICK',
    };
    const fragment = document.createDocumentFragment();
    for (const binding of KEYBOARD_BINDINGS) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'keyboard-binding';
      button.dataset.keyBinding = binding;
      const isCapturing = this.keyboardCapture?.slot === slot && this.keyboardCapture.binding === binding;
      button.textContent = isCapturing ? 'PRESS KEY · ESC' : `${compactLabel[binding]} ${displayKey(current.get(binding) ?? '') || '—'}`;
      button.setAttribute('aria-label', `${slot} ${bindingLabel(binding)}: ${current.get(binding) ? displayKey(current.get(binding)!) : 'unassigned'}. Press to change.`);
      button.title = `Change ${slot} ${bindingLabel(binding)}`;
      fragment.append(button);
    }
    actions.replaceChildren(fragment);
    message.textContent = this.keyboardCaptureMessage || (slot === 'P3' || slot === 'P4'
      ? 'P3/P4 use keyboard only after keys are assigned; otherwise use a gamepad.'
      : 'Select an action, press a key; Escape cancels.');
    editor.hidden = this.state.phase !== 'lobby';
  }

  private updateKeyboardGuide(): void {
    if (!this.keyboardStore) return;
    this.playtest?.describeKeys();
    const guide = document.querySelector<HTMLDetailsElement>('details.controls');
    const table = guide?.querySelector('table');
    const header = table?.tHead?.rows[0];
    if (guide && table && header && !table.dataset.liveKeyboardColumns) {
      header.cells[3]!.textContent = 'Gamepad';
      for (const slot of ['P3', 'P4'] as const) {
        const cell = document.createElement('th');
        cell.textContent = slot;
        header.insertBefore(cell, header.cells[3] ?? null);
      }
      const rows = Array.from(table.tBodies[0]?.rows ?? []);
      // The key rows and the three chord rows have a column per keyboard player.
      for (const row of rows.slice(0, 8)) {
        row.insertCell(3);
        row.insertCell(4);
      }
      table.dataset.liveKeyboardColumns = 'true';
      const summary = guide.querySelector('summary');
      if (summary) summary.textContent = 'Keyboard P1-P4 · P3/P4 keyboard after assignment · gamepad P1-P8';
      const note = guide.querySelector<HTMLElement>('.controls-note');
      if (note) note.textContent = 'P3/P4 remain gamepad slots until keys are assigned in the lobby KEYS panel; assigning a key joins that keyboard player. This table updates to current persisted bindings. Gamepad buttons apply to all pad-controlled slots. Pause: P, HUD button or the P1 host pad Start. Walk over an item to pick it up.';
    }
    const rows = Array.from(table?.tBodies[0]?.rows ?? []);
    for (const slot of KEYBOARD_SLOTS) {
      const layout = this.keyboardStore.layoutFor(slot);
      const column = slot === 'P1' ? 1 : slot === 'P2' ? 2 : slot === 'P3' ? 3 : 4;
      const chord = (a: string, b: string) => a && b ? `${displayKey(a)} + ${displayKey(b)}` : '—';
      const values = [
        [layout.moveY[0], layout.moveX[0], layout.moveY[1], layout.moveX[1]].filter(Boolean).map(displayKey).join(' / ') || '—',
        displayKey(layout.jump) || '—', displayKey(layout.punch) || '—', displayKey(layout.kick) || '—',
        displayKey(layout.jumpkick) || '—', chord(layout.punch, layout.kick), chord(layout.punch, layout.jump),
        chord(layout.kick, layout.jump),
      ];
      values.forEach((value, index) => {
        const cell = rows[index]?.cells[column];
        if (cell) cell.textContent = value;
      });
    }
  }

  private removeKeyboardOnlySlot(slot: 'P3' | 'P4'): void {
    if (this.state.phase !== 'lobby' || this.lobbyLocked || !this.state.fighters.some(fighter => fighter.id === slot)) return;
    this.state = this.createLobbyState(this.state.fighters.map(fighter => fighter.id).filter(id => id !== slot));
  }

  private renderDomHud(): void {
    const hud = this.domHud;
    if (!hud) return;
    this.updateIntroCard();
    const keyboardEditor = document.getElementById('keyboard-editor');
    if (keyboardEditor) keyboardEditor.hidden = this.state.phase !== 'lobby';
    if (this.state.phase !== 'lobby') this.keyboardCapture = undefined;
    if (this.state.phase !== 'results' && !document.getElementById('victory-reveal')?.hidden) this.hideVictoryReveal();
    if (this.practice) {
      this.renderPracticeHud(hud);
      return;
    }
    const seconds = Math.ceil(this.state.remainingTicks / TICK_RATE);
    const timerText = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
    if (hud.timer.textContent !== timerText) hud.timer.textContent = timerText;
    hud.modeSelect.value = this.selectedMode;
    hud.modeSelect.disabled = this.state.phase !== 'lobby';
    hud.playerCountSelect.value = String(this.selectedPlayerCount);
    hud.playerCountSelect.disabled = this.state.phase !== 'lobby';
    for (const { select, value } of hud.optionSelects) select.value = value();
    if (hud.botCountSelect) {
      const bots = this.state.fighters.filter(fighter => this.botSlots.has(fighter.id)).length;
      // Every slot without a human may be a bot's.
      const most = this.selectedPlayerCount - (this.state.fighters.length - bots);
      const options = hud.botCountSelect.options;
      if (options.length !== Math.max(most, 0) + 1) {
        hud.botCountSelect.replaceChildren(...Array.from({ length: Math.max(most, 0) + 1 },
          (_, count) => new Option(String(count))));
      }
      hud.botCountSelect.value = String(bots);
    }
    if (hud.seriesStatus) {
      const shown = this.series.length > 1 && this.state.phase !== 'lobby';
      hud.seriesStatus.hidden = !shown;
      const text = shown
        ? seriesHudText(this.series, this.state.phase === 'results', id => this.displayIdentity(id), playingSides(this.state))
        : '';
      if (hud.seriesStatus.textContent !== text) hud.seriesStatus.textContent = text;
    }
    const wave = this.state.mode === 'wave' ? this.state.wave : undefined;
    if (hud.waveStatus) hud.waveStatus.hidden = !wave || this.state.phase === 'lobby';
    if (wave && hud.waveNumber && hud.waveEnemies && hud.waveCountdown) {
      const waveCount = this.state.mode === 'wave' ? WAVE_RULES.count : 0;
      const shownWave = Math.max(1, Math.min(waveCount, wave.index + 1));
      hud.waveNumber.textContent = `WAVE ${shownWave}/${waveCount}`;
      hud.waveEnemies.textContent = `ENEMIES ${wave.remaining}`;
      const countdownSeconds = Math.ceil(wave.countdownTicks / TICK_RATE);
      hud.waveCountdown.hidden = countdownSeconds <= 0;
      hud.waveCountdown.textContent = waveCountdownText(this.state, countdownSeconds);
      hud.waveStatus?.setAttribute('aria-label', `Wave ${shownWave} of ${waveCount}, ${wave.remaining} enemies remaining${countdownSeconds > 0 ? `, next wave in ${countdownSeconds} seconds` : ''}`);
    }
    presentBossHud(hud.waveStatus, this.state);
    const reducedMotion = this.reducedMotionQuery?.matches ?? window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const zone = zonePresentation(this.state, reducedMotion);
    if (hud.zoneStatus) {
      hud.zoneStatus.hidden = !zone.active;
      hud.zoneStatus.classList.toggle('is-warning', zone.warning);
      hud.zoneStatus.classList.toggle('is-warning-flash', zone.warningFlash);
    }
    if (hud.zoneSummary) hud.zoneSummary.textContent = zoneSummaryText(zone);
    if (hud.zoneDanger) {
      hud.zoneDanger.hidden = zone.dangerIds.length === 0;
      hud.zoneDanger.textContent = zone.dangerIds.length
        ? `DANGER OUTSIDE SAFE AREA · ${zone.dangerIds.join(' · ')}`
        : '';
    }
    if (hud.resetButton) {
      const resetEnabled = this.canResetLocal();
      if (hud.resetButton.disabled !== !resetEnabled) hud.resetButton.disabled = !resetEnabled;
      const resetLabel = this.campaignLobby
        ? this.state.phase === 'lobby' ? CAMPAIGN_CARD_RESET_LABEL : CAMPAIGN_MATCH_RESET_LABEL
        : this.tournamentLobby
          ? this.state.phase === 'lobby' ? TOURNAMENT_CARD_RESET_LABEL : TOURNAMENT_MATCH_RESET_LABEL
          : this.allBotMatch ? ALL_BOT_RESET_LABEL : RESET_LABEL;
      if (hud.resetButton.title !== resetLabel) hud.resetButton.title = resetLabel;
      if (hud.resetButton.getAttribute('aria-label') !== resetLabel) hud.resetButton.setAttribute('aria-label', resetLabel);
    }
    if (hud.pauseButton) {
      const enabled = this.canPauseLocal();
      hud.pauseButton.disabled = !enabled;
      hud.pauseButton.textContent = this.paused ? 'RESUME' : 'PAUSE';
      hud.pauseButton.setAttribute('aria-label', this.paused
        ? 'Resume local match (P)'
        : 'Pause local match (P). Disabled during lobby and results.');
      hud.pauseButton.title = this.paused ? 'Resume the local match (P)' : 'Pause the local match (P)';
      hud.pauseButton.setAttribute('aria-pressed', String(this.paused));
    }
    const campaign = this.campaignLobby ? this.campaigns.campaign : null;
    document.body.classList.toggle('campaign-active', !!campaign);
    if (hud.allBotsPanel) hud.allBotsPanel.hidden = this.state.phase !== 'lobby' || this.lobbyLocked;
    this.placeModeControl();
    if (hud.lobbySummary) {
      hud.lobbySummary.hidden = this.state.phase !== 'lobby' || this.lobbyLocked;
      const humans = this.state.fighters.filter(fighter => !this.botSlots.has(fighter.id)).length;
      const bots = this.state.fighters.filter(fighter => this.botSlots.has(fighter.id)).length;
      hud.lobbySummary.textContent = `ARENA ${this.arenaSelection.manifest.displayName.toUpperCase()} · MODE ${MODE_NAMES[this.selectedMode].toUpperCase()} · PLAYERS ${this.selectedPlayerCount} · HUMANS ${humans} · BOTS ${bots}${matchOptionsSummary(this.matchOptions)}`;
      hud.lobbySummary.setAttribute('aria-label', `Arena ${this.arenaSelection.manifest.displayName}, mode ${MODE_NAMES[this.selectedMode]}, ${this.selectedPlayerCount} player slots, ${humans} humans, ${bots} bots`);
    }
    if (hud.waveHelp) {
      hud.waveHelp.hidden = this.selectedMode !== 'wave' || this.state.phase !== 'lobby' || this.lobbyLocked;
      hud.waveHelp.textContent = this.selectedPlayerCount === 1
        ? 'Wave needs at least 2 active slots: one human player and one bot enemy.'
        : 'Wave requires at least one human and one bot. Humans are allies; bots are enemies.';
    }
    if (hud.startButton) hud.startButton.disabled = !this.canStartLocalMatch();
    if (hud.allBotsButton) {
      hud.allBotsButton.disabled = this.selectedMode === 'wave';
      hud.allBotsButton.title = this.selectedMode === 'wave'
        ? 'Wave requires at least one human player; all-bot matches cannot start.'
        : `Fill all ${this.selectedPlayerCount} active slots with bots and start. P1 is bot-driven.`;
    }
    hud.playerList.classList.toggle('mode-specific', this.state.mode === 'last-man-standing' || this.state.mode === 'deathmatch');
    // Aliases are much wider than slot IDs, so match and result cards need a roomier layout.
    hud.playerList.classList.toggle('has-alias', this.state.phase !== 'lobby'
      && this.state.fighters.some(fighter => !!this.aliases.get(fighter.id)));
    for (const [id, nodes] of hud.players) {
      const fighter = this.state.fighters.find(f => f.id === id);
      // A campaign brings its own roster, whatever the lobby's player count is.
      const slotActive = this.lobbyLocked ? !!fighter : Number(id.slice(1)) <= this.selectedPlayerCount;
      const characterId = this.characterFor(id);
      const isBot = this.botSlots.has(id) && !!fighter;
      nodes.root.classList.toggle('is-empty', !fighter);
      nodes.root.classList.toggle('is-eliminated', !!fighter?.eliminated);
      const outsideZone = !!fighter && zone.dangerIds.includes(id);
      nodes.root.classList.toggle('is-zone-danger', outsideZone);
      nodes.root.classList.toggle('is-bot', isBot);
      nodes.root.classList.toggle('is-lobby-slot', this.state.phase === 'lobby');
      nodes.root.hidden = !slotActive || (this.state.phase !== 'lobby' && !fighter);
      if (nodes.preview.dataset.costume !== characterId) {
        nodes.preview.src = this.textures.getBase64(fighterPortraitKey(this, characterId));
        nodes.preview.dataset.costume = characterId;
      }
      nodes.preview.hidden = this.state.phase !== 'lobby';
      nodes.character.value = characterId;
      const characterChoice = nodes.character.parentElement as HTMLElement | null;
      if (characterChoice) characterChoice.hidden = this.state.phase !== 'lobby' || !slotActive;
      nodes.character.disabled = this.state.phase !== 'lobby' || !slotActive;
      const typed = isLookId(characterId) ? `, ${lookTypeLabel(characterId)} type` : '';
      nodes.character.title = isLookId(characterId)
        ? `${this.characterName(characterId)}: ${lookTypeSummary(characterId)}` : this.characterName(characterId);
      nodes.character.setAttribute('aria-label', `${id} character: ${this.characterName(characterId)}${typed}`);
      for (const option of Array.from(nodes.character.options)) {
        option.textContent = option.value;
      }
      const slotNumber = Number(id.slice(1));
      nodes.name.textContent = this.state.phase === 'lobby'
        ? this.selectedMode === 'wave' && fighter ? `${id} ${isBot ? 'ENEMY' : 'PLAYER'}`
          : id === 'P1' ? (this.gamepadSlotFor(id) !== undefined ? `${id} PAD ${this.gamepadSlotFor(id)}` : 'P1 HOST / KEY')
            : isBot ? id
              : fighter && this.gamepadSlotFor(id) !== undefined ? `${id} PAD ${this.gamepadSlotFor(id)}`
                : fighter && id === 'P2' ? `${id} KEYBOARD`
                : fighter ? `${id} NO PAD` : slotNumber === 2 ? `${id} KEY/PAD` : slotNumber <= 4 ? `${id} PAD` : `${id} PAD/BOT`
        : id;
      if (this.state.phase !== 'lobby') nodes.name.textContent = this.displayIdentity(id);
      const waiting = this.state.phase === 'lobby';
      nodes.alias.hidden = !waiting;
      nodes.alias.disabled = !fighter;
      nodes.ready.hidden = !waiting || this.lobbyLocked;
      nodes.ready.disabled = !fighter || isBot || this.reclaimableGamepadSlots.has(id);
      const confirmed = isBot || this.readyHumans.has(id);
      nodes.ready.textContent = isBot ? 'AUTO READY' : confirmed ? 'READY ✓' : fighter ? 'READY?' : 'EMPTY';
      nodes.ready.setAttribute('aria-pressed', String(confirmed));
      const canEditBot = !this.lobbyLocked && this.state.phase === 'lobby' && id !== 'P1' && (!fighter || isBot);
      nodes.action.hidden = !canEditBot;
      nodes.action.textContent = isBot ? '−BOT' : 'BOT';
      nodes.action.setAttribute('aria-label', `${isBot ? 'Remove bot from' : 'Add bot to'} ${id}`);
      if (isBot) nodes.root.dataset.bot = 'true';
      else delete nodes.root.dataset.bot;
      const botTag = isBot ? ', bot' : '';
      let scoreText: string;
      let healthText: string;
      let scoreTitle: string;
      let healthTitle: string;
      let label: string;
      if (!fighter) {
        scoreText = '—';
        healthText = 'HP —';
        scoreTitle = 'No score';
        healthTitle = 'No fighter joined';
        label = `${id}, not joined`;
      } else if (this.state.mode === 'last-man-standing') {
        const status = fighter.eliminated ? 'ELIMINATED' : 'ALIVE';
        scoreText = `S${fighter.eliminated ? 0 : 1}`;
        healthText = fighter.eliminated ? 'OUT' : 'ALIVE';
        scoreTitle = `STOCK ${fighter.eliminated ? 0 : 1}`;
        healthTitle = status;
        label = `${id}${botTag}, stock ${fighter.eliminated ? 0 : 1}, ${status.toLowerCase()}`;
      } else if (this.state.mode === 'deathmatch') {
        const frags = fighter.frags ?? 0;
        const deaths = fighter.deaths ?? 0;
        scoreText = `F${frags}`;
        healthText = `D${deaths}`;
        scoreTitle = `FRAGS ${frags}`;
        healthTitle = `DEATHS ${deaths}`;
        label = `${id}${botTag}, ${frags} frags, ${deaths} deaths, health ${Math.max(0, fighter.health)}`;
      } else {
        scoreText = String(fighter.score);
        healthText = `H${Math.max(0, fighter.health)}`;
        scoreTitle = `SCORE ${fighter.score}`;
        healthTitle = `HP ${Math.max(0, fighter.health)}`;
        label = `${id}${botTag}, score ${fighter.score}, health ${Math.max(0, fighter.health)}`;
      }
      if (nodes.score.textContent !== scoreText) nodes.score.textContent = scoreText;
      if (nodes.health.textContent !== healthText) nodes.health.textContent = healthText;
      nodes.score.title = scoreTitle;
      nodes.health.title = healthTitle;
      const accessibleLabel = outsideZone ? `${label}, outside the safe zone` : label;
      if (nodes.root.getAttribute('aria-label') !== accessibleLabel) nodes.root.setAttribute('aria-label', accessibleLabel);
    }
    this.renderPersona(hud);
    const compactDesktopHud = window.innerWidth >= 601 && window.innerHeight <= 540;
    let statusText: string;
    let fullStatusText: string;
    if (this.state.phase === 'lobby') {
      const padStatus = this.connectedGamepadIndices.map(index => {
        const slot = this.gamepadSlots.get(index);
        return `PAD ${index} ${slot ? `→ ${slot}` : 'READY · PRESS VIEW'}`;
      }).join(' · ');
      const pairing = padStatus ? ` · ${padStatus}` : '';
      fullStatusText = `LOBBY · P1 HOST · P2 KEYBOARD/GAMEPAD · P3–P4 GAMEPAD · P5–P8 GAMEPAD OR BOT · B/V BOT SHORTCUTS · O: ALL BOTS (P1 BOT-DRIVEN) · ENTER/PAD START${pairing}`;
      if (this.selectedMode === 'wave') {
        const hasBot = this.state.fighters.some(fighter => this.botSlots.has(fighter.id));
        const ready = this.canStartLocalMatch();
        fullStatusText += ' · WAVE RULE: AT LEAST ONE HUMAN AND ONE BOT; HUMANS ARE PLAYERS, BOTS ARE ENEMIES.';
        statusText = ready
          ? compactDesktopHud ? 'WAVE READY' : `WAVE READY · HUMANS=PLAYERS · BOTS=ENEMIES · ENTER TO START${pairing}`
          : compactDesktopHud ? `WAVE NEEDS HUMAN + BOT${hasBot ? '' : ' · ADD BOT'}`
            : `WAVE NEEDS HUMAN + BOT${hasBot ? '' : ' · ADD BOT'} · HUMANS=PLAYERS, BOTS=ENEMIES${pairing}`;
      } else {
        statusText = compactDesktopHud ? 'SHIFT/PAD JOIN · START'
          : window.innerHeight <= 540 ? `SHIFT/PAD JOIN${pairing} · START` : `SHIFT/PAD JOIN${pairing} · ENTER`;
      }
      if (!this.canStartLocalMatch() && (this.selectedMode !== 'wave' || this.waveRosterReady())) {
        const filled = this.state.fighters.length;
        statusText = filled < this.selectedPlayerCount ? `FILL SLOTS ${filled}/${this.selectedPlayerCount}${compactDesktopHud || window.innerWidth < 601 ? '' : ' · OR REDUCE PLAYERS'}` : compactDesktopHud ? 'WAITING FOR READY' : 'WAITING FOR HUMAN READY';
        if (!compactDesktopHud) statusText += pairing;
      }
      fullStatusText += ' · Fill every selected slot, then READY each human.';
      if (campaign) {
        statusText = campaignCompleted(campaign) ? 'KAMPANJA · KOKEILU · LÄPÄISTY'
          : `KAMPANJA · KOKEILU · VAIHE ${campaign.stage + 1}/${campaign.stages.length}`;
        fullStatusText = `${statusText} · ENTER / PAD START: ALOITA · ESC: AULAAN`;
      } else if (this.tournamentLobby) {
        const tournament = this.tournaments.tournament;
        statusText = !tournament ? 'TURNAUS · KOKEILU · ASETUKSET'
          : tournament.champion ? 'TURNAUS · KOKEILU · MESTARI' : 'TURNAUS · KOKEILU · LOHKO';
        fullStatusText = `${statusText} · ESC: AULAAN`;
      }
    }
    else if (this.paused && this.canPauseLocal()) {
      fullStatusText = 'PAUSED · LOCAL MATCH FROZEN · PRESS P, P1 START OR RESUME';
      statusText = compactDesktopHud ? 'PAUSED · P / START / RESUME' : fullStatusText;
    }
    else if (this.state.phase === 'results') {
      const again = campaign ? 'ENTER: JATKA KAMPANJAA' : this.tournamentLobby ? 'ENTER: JATKA TURNAUSTA' : this.series.length === 1 ? 'ENTER: REMATCH'
        : this.series.winner === null ? 'ENTER: NEXT MATCH' : 'ENTER: NEW SERIES';
      const winner = this.lastResult?.mode === (this.state.mode ?? 'score-brawl') ? this.lastResult.winner : resultWinner(this.state);
      const reason = this.lastResult?.mode === (this.state.mode ?? 'score-brawl') ? this.lastResult.reason : resultReason(this.state);
      const compactResult = compactDesktopHud
        ? `RESULTS · ${winner ? `WINNER: ${this.displayIdentity(winner)}` : 'DRAW'}`
        : undefined;
      if (this.state.mode === 'last-man-standing') {
        const roster = this.state.fighters.map(f => `${f.id} ${f.eliminated ? 'OUT' : 'STOCK 1'}`).join(' · ');
        const reasonLabel = RESULT_REASON_LABELS[reason] ?? reason;
        fullStatusText = `RESULTS · ${winner ? `WINNER: ${this.displayIdentity(winner)}` : 'DRAW'} · REASON: ${reasonLabel} · ${roster} · ${again}`;
        statusText = compactResult ?? `RESULTS · ${winner ? `WINNER: ${this.displayIdentity(winner)}` : 'DRAW'} · REASON: ${reasonLabel} · ${again}`;
      } else if (this.state.mode === 'deathmatch') {
        const reasonLabel = RESULT_REASON_LABELS[reason] ?? reason;
        const roster = this.state.fighters.map(f => `${f.id} ${f.frags ?? 0}F/${f.deaths ?? 0}D`).join(' · ');
        fullStatusText = `RESULTS · ${winner ? `WINNER: ${this.displayIdentity(winner)}` : 'DRAW'} · REASON: ${reasonLabel} · ${roster} · ${again}`;
        statusText = compactResult ?? `RESULTS · ${winner ? `WINNER: ${this.displayIdentity(winner)}` : 'DRAW'} · REASON: ${reasonLabel} · ${again}`;
      } else {
        const reasonLabel = RESULT_REASON_LABELS[reason] ?? reason;
        const scoreTable = standings(this.state).map(s => `#${s.rank} ${s.id}: ${s.score}`).join(' · ');
        fullStatusText = `RESULTS · ${winner ? `WINNER: ${this.displayIdentity(winner)}` : 'DRAW'} · REASON: ${reasonLabel} · ${scoreTable} · ${again}`;
        statusText = compactResult ?? `RESULTS · ${winner ? `WINNER: ${this.displayIdentity(winner)}` : 'DRAW'} · REASON: ${reasonLabel} · ${again}`;
      }
    }
    else if (this.state.phase === 'countdown') {
      const countdown = matchPointCountdown(
        countdownStatus(this.state, this.state.mode && MODE_NAMES[this.state.mode]),
        matchPointSides(this.series, playingSides(this.state)));
      fullStatusText = countdown.full;
      statusText = compactDesktopHud ? countdown.short : countdown.full;
    }
    else {
      const fightStatus = this.state.fighters.filter(f => f.koTimer > 0).map(f => `${f.id} KO`).join(' · ') || 'FIGHT';
      fullStatusText = this.state.mode ? `${fightStatus} · ${MODE_NAMES[this.state.mode].toUpperCase()}` : fightStatus;
      statusText = compactDesktopHud ? (fightStatus === 'FIGHT' ? 'FIGHT' : 'KO') : fullStatusText;
    }
    if (hud.status.textContent !== statusText) hud.status.textContent = statusText;
    hud.status.classList.toggle('is-wave-lobby', this.state.phase === 'lobby' && this.selectedMode === 'wave');
    hud.status.classList.toggle('is-results', this.state.phase === 'results');
    hud.status.classList.toggle('is-paused', this.paused && this.canPauseLocal());
    if (hud.status.getAttribute('aria-label') !== fullStatusText) hud.status.setAttribute('aria-label', fullStatusText);
    if (hud.status.title !== fullStatusText) hud.status.title = fullStatusText;
  }

  /** No clock and no score: two cards with health, and the practice panel. */
  private renderPracticeHud(hud: NonNullable<StationScene['domHud']>): void {
    const practice = this.practice!;
    this.practicePanel?.show(practice.behaviour, practice.item, this.keyboardStore.layoutFor(PRACTICE_PLAYER),
      this.characterFor(PRACTICE_PLAYER));
    const set = (node: HTMLElement, text: string) => { if (node.textContent !== text) node.textContent = text; };
    set(hud.timer, '∞');
    const paused = this.paused;
    const full = paused ? 'PRACTICE PAUSED · PRESS P OR RESUME'
      : 'PRACTICE · ESC / VIEW: LOBBY · ENTER / START: RESTART · B / LB: OPPONENT · V / RB: ITEM';
    set(hud.status, paused ? 'PRACTICE PAUSED' : 'PRACTICE');
    hud.status.classList.remove('is-wave-lobby', 'is-results');
    hud.status.classList.toggle('is-paused', paused);
    hud.status.setAttribute('aria-label', full);
    hud.status.title = full;
    for (const panel of [hud.allBotsPanel, hud.lobbySummary, hud.seriesStatus, hud.waveStatus, hud.waveHelp, hud.zoneStatus]) {
      if (panel) panel.hidden = true;
    }
    if (hud.resetButton) {
      hud.resetButton.disabled = false;
      hud.resetButton.title = 'Back to the lobby (Esc)';
      hud.resetButton.setAttribute('aria-label', hud.resetButton.title);
    }
    if (hud.pauseButton) {
      hud.pauseButton.disabled = false;
      hud.pauseButton.textContent = paused ? 'RESUME' : 'PAUSE';
      hud.pauseButton.setAttribute('aria-pressed', String(paused));
    }
    hud.playerList.classList.remove('mode-specific', 'has-alias');
    hud.personaLine.hidden = true;
    for (const [id, nodes] of hud.players) {
      const fighter = this.state.fighters.find(f => f.id === id);
      nodes.root.hidden = !fighter;
      nodes.root.classList.remove('is-empty', 'is-eliminated', 'is-zone-danger', 'is-lobby-slot', 'is-bot');
      delete nodes.root.dataset.bot;
      for (const control of [nodes.preview, nodes.alias, nodes.ready, nodes.action, nodes.character.parentElement!]) {
        control.hidden = true;
      }
      if (!fighter) continue;
      const name = id === PRACTICE_PLAYER ? this.displayIdentity(id)
        : `${id} ${PRACTICE_BEHAVIOUR_NAMES[practice.behaviour].toUpperCase()}`;
      set(nodes.name, name);
      set(nodes.health, `HP ${fighter.health}`);
      nodes.health.title = `HP ${fighter.health}`;
      nodes.root.setAttribute('aria-label', `${name}, health ${fighter.health}`);
    }
  }

  private gamepadSlotFor(id: string): number | undefined {
    return [...this.gamepadSlots.entries()].find(([, slot]) => slot === id)?.[0];
  }

  /** Compute the authoritative podium once, when results begin, not while formatting HUD text. */
  private prepareResultsPresentation(): void {
    if (this.resultPresentationReady || this.state.phase !== 'results') return;
    const events = this.matchEvents.length > 0 ? this.matchEvents : this.state.events;
    const end = [...events].reverse().find(event => event.type === 'MatchEnded');
    this.lastResult = {
      mode: this.state.mode ?? 'score-brawl',
      reason: end?.reason ?? resultReason(this.state),
      winner: end?.winner !== undefined ? end.winner ?? null : resultWinner(this.state),
    };
    this.resultRanking = rankMatch(this.state, events);
    this.resultPresentationReady = true;
    if (this.series.length > 1) {
      this.series = recordMatch(this.series, matchWinnerSide(
        this.lastResult.mode, this.lastResult.reason, rankedWinner(this.resultRanking, events)));
      if (this.matchStats) this.seriesStats = addMatchStats(this.seriesStats, this.matchStats);
    }
    this.populateVictoryReveal(this.resultRanking, end);
    this.recordCampaignResult(events);
    this.recordTournamentResult(events);
    if (this.playtestOptIn) this.presentPlaytest(this.resultRanking, events);
  }

  /** Hands the export the few facts it may write; no name or device goes with them. */
  private presentPlaytest(ranking: MatchRanking, events: readonly GameEvent[]): void {
    const card = document.getElementById('victory-reveal');
    if (!card) return;
    const started = events.find(event => event.type === 'MatchStarted');
    const ended = [...events].reverse().find(event => event.type === 'MatchEnded');
    const { mode, reason } = this.lastResult!;
    this.playtest ??= new PlaytestPanel(card, card.querySelector('.victory-skip'), code => this.keyboardBinds(code));
    // A campaign match plays by its stage, not by the lobby's options.
    const stage = this.campaignMatchOn?.stage;
    const settings = stage ? {
      durationMinutes: stage.durationMinutes ?? DEFAULT_MATCH_MINUTES,
      botDifficulty: stage.botDifficulty ?? 'normal',
      items: true,
      hazards: true,
    } : this.matchOptions;
    this.playtest.show({
      mode,
      arena: this.shownArena.manifest.id,
      endReason: reason,
      fightTicks: started && ended ? ended.tick - started.tick : null,
      tickRate: TICK_RATE,
      winner: matchWinnerSide(mode, reason, rankedWinner(ranking, events)),
      durationMinutes: settings.durationMinutes,
      botDifficulty: settings.botDifficulty,
      items: settings.items,
      hazards: settings.hazards,
      seriesLength: this.series.length,
      seriesMatch: this.series.length > 1 ? this.series.played : 1,
      fighters: this.state.fighters.map(fighter => ({
        id: fighter.id,
        archetype: fighter.archetype,
        bot: this.botSlots.has(fighter.id),
        place: ranking.order.find(entry => entry.id === fighter.id)?.rank ?? null,
      })),
      stats: this.matchStats,
    });
  }

  private populateVictoryReveal(ranking: MatchRanking, end?: GameEvent): void {
    const panel = document.getElementById('victory-reveal');
    const title = document.getElementById('victory-title');
    const ties = document.getElementById('victory-ties');
    const podium = document.getElementById('victory-podium');
    const rest = document.getElementById('victory-rest');
    if (!(panel && title && ties && podium && rest)) return;
    if (end?.type === 'MatchEnded' && (ranking.draw || ranking.winners.length > 0)) {
      const endKey = `${end.tick}:${end.reason ?? ''}:${end.winner ?? ''}`;
      if (this.victoryCueEndKey !== endKey) {
        this.victoryCueEndKey = endKey;
        this.playAudioCue(resultCue(this.state.mode, this.lastResult?.reason));
      }
    }
    this.presentSeries(panel);
    this.statsPanel ??= new StatsPanel(panel, panel.querySelector('.victory-skip'));
    this.statsPanel.update(this.matchStats === null ? null
      : { match: this.matchStats, series: this.series.length > 1 ? this.seriesStats : null },
    id => this.displayIdentity(id), id => this.playerColorCss(id));
    this.presentVictoryPose(panel, ranking);
    panel.hidden = false;
    panel.classList.remove('is-revealing');
    panel.classList.add('is-results');
    const entries = ranking.order;
    const winner = ranking.winners[0];
    const color = winner ? this.playerColorCss(winner) : '#fff1b7';
    title.style.setProperty('--player-color', color);
    title.textContent = ranking.draw ? 'DRAW' : (winner ? this.displayIdentity(winner) : 'DRAW');
    ties.textContent = '';
    if (ranking.draw) {
      const tied = document.createElement('span');
      tied.className = 'victory-tie-names';
      tied.textContent = `TIED PLAYERS: ${ranking.winners.map(id => this.displayIdentity(id)).join(' · ')}`;
      ties.append(tied);
      title.setAttribute('aria-label', `Draw. Tied players: ${ranking.winners.map(id => this.displayIdentity(id)).join(', ')}`);
    } else {
      title.setAttribute('aria-label', `Winner: ${winner ? this.displayIdentity(winner) : ''}`);
    }
    podium.replaceChildren();
    const remainingTop = ranking.draw ? entries.filter(entry => entry.rank > 1 && entry.rank <= 3) : entries.filter(entry => entry.rank === 2 || entry.rank === 3);
    for (const entry of remainingTop) {
      podium.append(this.makePodiumEntry(entry, ranking.mode));
    }
    rest.textContent = '';
    const laterPlaces = entries.slice(3);
    if (this.state.fighters.length > 3 && laterPlaces.length) {
      rest.textContent = `PLACES: ${laterPlaces.map(entry => `${this.ordinal(entry.rank)} ${this.displayIdentity(entry.id)}`).join('  ·  ')}`;
    }
    // The card is visible and the name is set: keep the name clear of the pose badge now.
    this.victoryPose?.fitTitle();
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!reducedMotion) {
      panel.classList.add('is-revealing');
      this.revealTimer?.remove(false);
      this.revealTimer = this.time.delayedCall(1800, () => this.finishReveal());
    } else {
      this.clearRevealTimer();
    }
  }

  /** The score of the series on the result card, and its champion with their fighter. */
  private presentSeries(panel: HTMLElement): void {
    const kicker = document.getElementById('victory-kicker');
    const line = document.getElementById('victory-series');
    const portrait = document.getElementById('victory-champion') as HTMLImageElement | null;
    const { length, winner } = this.series;
    const series = length > 1;
    if (kicker) kicker.textContent = series ? seriesKicker(this.series) : 'FINAL PLACES';
    if (line) {
      line.hidden = !series;
      line.textContent = series ? seriesResultText(this.series, id => this.displayIdentity(id)) : '';
    }
    panel.classList.toggle('is-champion', series && winner !== null && winner !== 'enemies');
    if (portrait) {
      const player = series && winner !== null && winner !== 'players' && winner !== 'enemies' ? winner : null;
      portrait.hidden = player === null;
      if (player !== null) portrait.src = this.textures.getBase64(fighterPortraitKey(this, this.characterFor(player)));
    }
  }

  private makePodiumEntry(entry: RankedEntry, mode: ModeId): HTMLLIElement {
    const item = document.createElement('li');
    item.className = 'victory-place';
    item.style.setProperty('--player-color', this.playerColorCss(entry.id));
    const label = document.createElement('span');
    label.className = 'victory-place-number';
    label.textContent = this.ordinal(entry.rank);
    const name = document.createElement('strong');
    name.className = 'victory-place-name';
    name.textContent = this.displayIdentity(entry.id);
    const metric = document.createElement('span');
    metric.className = 'victory-place-metric';
    metric.textContent = this.metricLabel(entry, mode);
    item.setAttribute('aria-label', `${this.ordinal(entry.rank)} place, ${this.displayIdentity(entry.id)}, ${metric.textContent}`);
    item.append(label, name, metric);
    return item;
  }

  private metricLabel(entry: RankedEntry, mode: ModeId): string {
    if (mode === 'last-man-standing') return `SURVIVAL PLACE ${this.ordinal(entry.rank)}`;
    return mode === 'deathmatch' ? `${entry.metric} FRAGS` : `${entry.metric} SCORE`;
  }

  private ordinal(place: number): string {
    const suffix = place % 100 >= 11 && place % 100 <= 13 ? 'TH' : ({ 1: 'ST', 2: 'ND', 3: 'RD' } as Record<number, string>)[place % 10] ?? 'TH';
    return `${place}${suffix}`;
  }

  private playerColorCss(id: string): string {
    return `#${playerColor(id).toString(16).padStart(6, '0')}`;
  }

  private finishReveal(): void {
    this.finishVictoryPose();
    const panel = document.getElementById('victory-reveal');
    if (!panel || panel.hidden || !panel.classList.contains('is-revealing')) return;
    panel.classList.remove('is-revealing');
    this.clearRevealTimer();
  }

  /**
   * The winner of a decided match strikes a short pose from the frames of the
   * costume, in the place of the series portrait. No pose on a draw, on a wave
   * the enemies win, or for an enemy; reduced motion shows the final pose only.
   */
  private presentVictoryPose(panel: HTMLElement, ranking: MatchRanking): void {
    this.stopVictoryPose();
    const mode = this.lastResult?.mode ?? this.state.mode ?? 'score-brawl';
    const reason = this.lastResult?.reason ?? resultReason(this.state);
    const winner = victoryPoseWinner(ranking, matchWinnerSide(mode, reason, ranking.winners[0] ?? null));
    const fighter = winner ? this.state.fighters.find(f => f.id === winner) : undefined;
    this.victoryPose ??= new VictoryPoseView(panel, panel.querySelector<HTMLElement>('.victory-title'));
    const frames = winner && fighter && !fighter.enemy && fighter.team !== 'enemies'
      ? victoryPoseKeys(this, this.characterFor(winner)).map(key => this.textures.getBase64(key))
      : [];
    if (frames.length === 0) {
      this.victoryPose.hide();
      return;
    }
    const portrait = document.getElementById('victory-champion');
    if (portrait) portrait.hidden = true;
    this.victoryPose.show(frames);
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion || frames.length < 2) {
      this.victoryPose.showLast();
      return;
    }
    this.victoryPoseTimer = this.time.addEvent({
      delay: VICTORY_POSE_STEP_MS,
      repeat: frames.length - 2,
      callback: () => this.victoryPose?.advance(),
    });
  }

  private stopVictoryPose(): void {
    this.victoryPoseTimer?.remove(false);
    this.victoryPoseTimer = undefined;
  }

  /** Skipping the reveal, or its end, shows the final pose at once. */
  private finishVictoryPose(): void {
    if (!this.victoryPoseTimer) return;
    this.stopVictoryPose();
    this.victoryPose?.showLast();
  }

  /** The fighters of the opening countdown, in slot order; none outside it and none in practice. */
  private updateIntroCard(): void {
    const host = document.getElementById('game');
    if (!host) return;
    this.introCard ??= new IntroCard(host, document.getElementById('fight-hud'));
    const rows: IntroRow[] | null = this.state.phase === 'countdown' && !this.practice
      ? this.state.fighters.filter(f => !f.enemy && f.team !== 'enemies').map(f => introRow(
        f.id,
        // A tournament bout names its bots by their entrant, as the HUD does; other bots are BOT.
        this.botSlots.has(f.id) && !this.tournamentLobby ? 'BOT' : (this.aliases.get(f.id) ?? ''),
        this.characterFor(f.id),
        this.playerColorCss(f.id),
      ))
      : null;
    this.introCard.update(rows, look => this.textures.getBase64(fighterPortraitKey(this, look)));
  }

  private hideVictoryReveal(): void {
    this.clearRevealTimer();
    this.stopVictoryPose();
    this.victoryPose?.hide();
    const panel = document.getElementById('victory-reveal');
    panel?.classList.remove('is-revealing', 'is-results', 'is-champion');
    const campaignLine = document.getElementById('victory-campaign');
    if (campaignLine) campaignLine.hidden = true;
    this.statsPanel?.reset();
    this.playtest?.hide();
    if (panel) panel.hidden = true;
  }

  private clearRevealTimer(): void {
    this.revealTimer?.remove(false);
    this.revealTimer = undefined;
  }

  private clearRevealState(): void {
    this.clearRevealTimer();
    this.hideVictoryReveal();
  }

  private pose(f: Fighter, prev?: { x: number; y: number; health: number }): FighterPose {
    if (f.eliminated) return 'ko';
    if (f.koTimer) return 'ko';
    const down = knockdownTag(f);
    if (down) return KNOCKDOWN_FALLBACK_POSE[down];
    if (f.protection > 0) return 'respawn';
    if ((this.hitFlash.get(f.id) ?? 0) > this.state.tick) return 'hit';
    // Item swings and throws are posed by `knockdownTag` above.
    const strike = strikePose(f.attackMove);
    if (strike) return strike;
    if (f.z > 0) return 'jump';
    if (prev && Math.abs(prev.x - f.x) > 0.05) return 'walk';
    if (prev && Math.abs(prev.y - f.y) > 0.05) return 'depth';
    return 'idle';
  }
}
