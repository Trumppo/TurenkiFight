import Phaser from 'phaser';
import type { GameEvent, GameState, Fighter, ModeId } from '../simulation/types';
import { matchTick } from '../simulation/matchTick';
import { countdownStatus } from './countdownStatus';
import { IntroCard, introRow, type IntroRow } from './introCard';
import { playerColor } from './visualTheme';
import { BossBanner, bossView, presentBossHud, waveCountdownText } from './waveBoss';
import { TICK_RATE, WAVE_RULES } from '../simulation/step';
import type { OnlineMatchController } from '../networking/onlineMatchController';
import { publicAssetUrl } from './visualAssets';
import { VIEWPORT, cameraScale } from './viewport';
import { type FighterPose } from './fighterSprites';
import { KNOCKDOWN_FALLBACK_POSE, knockdownTag, strikePose } from './knockdownPose';
import {
  applyLocalFighterTint, createLocalFighterArt, localFighterKey, localFighterMarkerPosition, LOCAL_FIGHTER_SCALE,
} from './localFighterArt';
import { createFighterSheets, FighterArt, fighterPortraitKey, preloadFighterSheets, sheetKoAnchor, victoryPoseKeys } from './fighterArt';
import { matchPointCountdown, matchPointSides, playingSides, seriesHudText } from './seriesText';
import { preloadStationLayers, StationLayers } from './stationLayers';
import { ArenaLifePresentation } from './arenaLife';
import { audioControlsHost, createAudioPresentation, type AudioPresentation } from './audio/audioControls';
import { CueBridge, type AudioCue } from './audio/cueBridge';
import { resultCue } from './audio/resultCue';
import { snapshotTransitions } from './snapshotTransitions';
import { ARENA_MANIFESTS, arenaBackdropTextureKey, loadArenaBackdrop, resolveArenaSelection, resolveArenaVisual, type ArenaSelection } from './arenaVisuals';
import { ArenaWeather, loadWeather, type WeatherKind } from './weather';
import { drawZoneGraphics, zonePresentation, zoneSummaryText } from './zonePresentation';
import { ObjectPresentation, preloadItemSheet } from './objectPresentation';
import { ArenaTelegraphPresentation, hazardDamagePreemptedByKnockout, observedHazardDamage } from './arenaTelegraph';
import { StationEventPresentation } from './stationEvent';
import { createFighterMarker, fighterMarkerDiagnostics, fighterPlateDepth, type FighterMarker } from './fighterMarker';
import { fighterLyingOnFloor, TeamFieldMarks } from './teamMarker';
import { CrowdPlateFader, fighterBodyBox, plateBox, type CrowdPlateEntry, type CrowdPlateReading } from './crowdPlates';
import { CombatFeedbackState } from './combatFeedback';
import { effectsLevel } from './effectsSettings';
import { drawSpecials, SpecialCalloutPresentation, type CalloutShown, type SpecialDrawn } from './specialEffects';
import { applyShake, shakeFor, type ShakePlan } from './impactEffects';
import { isLookId, type PlayerIdentity } from '../session/playerIdentity';

type HudCard = { root: HTMLElement; name: HTMLElement; score: HTMLElement; health: HTMLElement };

/** Cards shown before the server has said which slots the match has. */
const UNCONFIGURED_SLOTS: readonly string[] = ['P1', 'P2', 'P3', 'P4'];

/** Narrow cards show `data-short` through CSS; the full text stays in the DOM. */
function setCardText(node: HTMLElement, text: string, short: string): void {
  if (node.textContent !== text) node.textContent = text;
  if (node.dataset.short !== short) node.dataset.short = short;
  if (node.title !== text) node.title = text;
}

const MODE_NAMES: Record<ModeId, string> = {
  'score-brawl': 'Score Brawl',
  'last-man-standing': 'Last Man Standing',
  deathmatch: 'Deathmatch',
  // Can label an externally supplied wave snapshot; server mode validation still excludes wave.
  wave: 'Wave',
};

/**
 * Presentation-only scene for a remote authoritative match.
 *
 * It never calls `step()` and never mutates simulation state. Positions come
 * from `OnlineMatchController.renderState()`, which interpolates the last two
 * authoritative snapshots. The DOM HUD shows the latest authoritative scores,
 * timer and health; connection state, RTT and the snapshot counter live in the
 * online status panel rendered by `src/online.ts`.
 */
export class OnlineScene extends Phaser.Scene {
  private readonly controller: OnlineMatchController;
  private readonly onFrame?: (now: number) => void;
  private fighterSprites = new Map<string, Phaser.GameObjects.Image>();
  private fighterMarkers = new Map<string, FighterMarker>();
  private readonly teamMarks = new TeamFieldMarks(this);
  private readonly crowdPlates = new CrowdPlateFader();
  private shadows = new Map<string, Phaser.GameObjects.Ellipse>();
  private nameTags = new Map<string, Phaser.GameObjects.Text>();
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
  private poses = new Map<string, FighterPose>();
  private previous = new Map<string, { x: number; y: number; z: number }>();
  private lastHealth = new Map<string, number>();
  private lastPresentedTick = -1;
  private lastHazardFeedbackTick = -1;
  private hitUntil = new Map<string, number>();
  private readonly combatFeedback = new CombatFeedbackState();
  private combatFeedbackGraphics?: Phaser.GameObjects.Graphics;
  /** MATCH-INTRO: the fighters of the opening countdown, in the game frame. */
  private introCard?: IntroCard;
  private readonly specialCallouts = new SpecialCalloutPresentation();
  private domHud?: {
    timer: HTMLElement;
    status: HTMLElement;
    mode: HTMLElement;
    zoneStatus?: HTMLElement;
    zoneSummary?: HTMLElement;
    zoneDanger?: HTMLElement;
    waveStatus?: HTMLElement;
    waveNumber?: HTMLElement;
    waveEnemies?: HTMLElement;
    waveCountdown?: HTMLElement;
    playerList: HTMLElement;
    players: Map<string, HudCard>;
  };
  private audio?: AudioPresentation;
  private audioBridge?: CueBridge;
  private readonly audioCueCounts: Partial<Record<AudioCue, number>> = {};
  private readonly bossBanner = new BossBanner();
  private previousState: GameState | null = null;
  private fanfareResult: unknown = null;
  private readonly arenaSelection: ArenaSelection;
  private arenaBackdrop?: Phaser.GameObjects.Image;
  private weather?: ArenaWeather;
  private weatherKind: WeatherKind = 'off';
  private arenaArtError?: Phaser.GameObjects.Text;
  private activeArenaId: string;

  constructor(controller: OnlineMatchController, onFrame?: (now: number) => void,
    arenaSelection = resolveArenaSelection(window.location.search)) {
    super('OnlineScene');
    this.controller = controller;
    this.onFrame = onFrame;
    this.arenaSelection = arenaSelection;
    this.activeArenaId = arenaSelection.manifest.id;
  }

  preload(): void {
    preloadFighterSheets(this);
    preloadItemSheet(this);
    preloadStationLayers(this);
    const failures = new Map<string, { name: string; path: string }>();
    for (const arenaId of Object.keys(ARENA_MANIFESTS)) {
      const selection = resolveArenaVisual(arenaId);
      const key = arenaBackdropTextureKey(arenaId);
      loadArenaBackdrop(this.load, key, publicAssetUrl(import.meta.env.BASE_URL, selection.backdropPath));
      failures.set(key, { name: selection.manifest.displayName, path: selection.backdropPath });
    }
    this.load.on('loaderror', (file: Phaser.Loader.File) => {
      const failed = failures.get(file.key);
      if (!failed) return;
      const message = `Could not load ${failed.name} arena art: ${failed.path}`;
      console.error(message);
      const description = document.getElementById('arena-description');
      if (description) description.textContent = message;
    });
  }

  create(): void {
    this.cameras.main.setZoom(cameraScale(this.scale.width, this.scale.height));
    this.cameras.main.centerOn(VIEWPORT.logicalWidth / 2, VIEWPORT.logicalHeight / 2);
    createLocalFighterArt(this);
    createFighterSheets(this);
    this.stationLayers = new StationLayers(this);
    if (this.stationLayers.present) this.arenaLife = new ArenaLifePresentation(this);
    this.weather = new ArenaWeather(this);
    this.weatherKind = loadWeather();
    this.setArenaBackdrop(this.arenaSelection.manifest.id);
    this.zoneGraphics = this.add.graphics().setDepth(122).setVisible(false);
    this.combatFeedbackGraphics = this.add.graphics().setDepth(500_000);
    this.itemPresentation = new ObjectPresentation(this, this.fighterArt);
    this.initDomHud();
    this.audio = createAudioPresentation(audioControlsHost());
    this.audioBridge = new CueBridge(cue => this.playAudioCue(cue), true, true, (id, kind) => {
      const look = this.controller.identities.get(id)?.look ?? id;
      if (isLookId(look)) this.audio?.director.playShout(look, kind);
    });
    const status = document.getElementById('station-event-status');
    if (status) this.stationEvent = new StationEventPresentation(this, status, cue => this.playAudioCue(cue), true);
    this.arenaTelegraph = new ArenaTelegraphPresentation(this, cue => this.playAudioCue(cue));
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.weather?.destroy();
      this.weather = undefined;
      this.introCard?.destroy();
      this.introCard = undefined;
      this.audioBridge?.reset();
      this.audio?.dispose();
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
    this.renderHud(null);
    // Development-only read hook for browser checks of the drawn sprites.
    if (import.meta.env.DEV) (window as typeof window & { __turenkiOnlineScene?: OnlineScene }).__turenkiOnlineScene = this;
  }

  update(_time: number, delta: number): void {
    const now = this.controller.now();
    this.weather?.update(window.matchMedia('(prefers-reduced-motion: reduce)').matches, delta, false);
    const state = this.controller.renderState(now);
    this.arenaTelegraph?.update(state ? matchTick(state) : 0, state?.phase === 'fighting', state?.arena, state?.hazards);
    const lobby = this.controller.lobbyState;
    const hasAuthoritativeLobby = lobby.requiredPlayerIds.length > 0;
    const authoritativeArena = state !== null ? state.arena ?? 'station'
      : hasAuthoritativeLobby ? lobby.arena : this.activeArenaId;
    if (state !== null || hasAuthoritativeLobby) this.setArenaBackdrop(authoritativeArena);
    this.stationEvent?.update(state ? matchTick(state) : 0,
      state?.phase === 'fighting' && authoritativeArena === 'station' && state.hazards === false);
    this.updateArenaLife(state, authoritativeArena);
    // Null with a server that sends none; effects then follow state changes.
    const events = this.controller.takeEvents();
    // A missing snapshot ends the observed match; the next one starts fresh.
    // Sounds read the snapshot as received: in the drawn state a push is spread
    // over several frames, and each of them would sound like another block.
    const received = this.controller.latestState();
    if (received) this.audioBridge?.observe(received, events);
    else this.audioBridge?.reset();
    // No snapshot means the form or the room lobby, including after LEAVE.
    this.audio?.director.setMusicScene(
      state?.phase === 'results' ? 'results' : !state || state.phase === 'lobby' ? 'lobby' : 'fight',
      bossView(state).kind !== 'none');
    // The arena is heard once there is a match; the form and the room lobby stay quiet.
    this.audio?.director.setAmbience(state ? this.activeArenaId : null);
    // After the music scene: leaving `results` cancels a queued fanfare.
    const result = this.controller.matchResult;
    if (state?.phase === 'results' && result && result !== this.fanfareResult) {
      this.fanfareResult = result;
      // As locally: a winner or a shared first place is celebrated.
      if (result.winner !== null || result.ranking.filter(entry => entry.rank === 1).length > 1) {
        this.playAudioCue(resultCue(state.mode, result.reason));
      }
    }
    this.combatFeedback.advance(delta);
    this.drawFighters(state, now, events);
    const connectionState = this.controller.connectionState;
    const modeState = connectionState === 'closed' || connectionState === 'error' ? null : state;
    this.drawZone(modeState);
    this.renderHud(state, modeState);
    this.updateIntroCard(modeState);
    this.onFrame?.(now);
  }

  /** Current visual arena, sourced from the latest authoritative snapshot after joining. */
  debugArenaId(): string { return this.activeArenaId; }
  debugArenaBackdropTexture(): string | null { return this.arenaBackdrop?.texture.key ?? null; }

  private setArenaBackdrop(arenaId: string): void {
    const visual = resolveArenaVisual(arenaId);
    const key = arenaBackdropTextureKey(arenaId);
    this.activeArenaId = arenaId;
    // The room's arena can change while the scene runs; weather follows it.
    this.weather?.configure(this.weatherKind, visual.manifest.outdoor);
    this.stationLayers?.setVisible(arenaId === 'station');
    if (!this.textures.exists(key)) {
      if (!this.arenaArtError) {
        this.arenaArtError = this.add.text(12, 42,
          `ARENA ART ERROR\n${visual.manifest.displayName}\n${visual.backdropPath}`, {
            color: '#fff1b7', backgroundColor: '#172536', fontFamily: 'monospace', fontSize: '14px', padding: { x: 8, y: 6 },
          }).setDepth(1000);
      }
      return;
    }
    this.arenaArtError?.destroy();
    this.arenaArtError = undefined;
    const depth = visual.layers.find(layer => layer.id === 'architecture')?.depth ?? -100;
    if (!this.arenaBackdrop) {
      this.arenaBackdrop = this.add.image(0, 0, key).setOrigin(0, 0)
        .setDisplaySize(VIEWPORT.logicalWidth, VIEWPORT.logicalHeight).setDepth(depth);
    } else if (this.arenaBackdrop.texture.key !== key) {
      this.arenaBackdrop.setTexture(key).setDepth(depth);
    }
    this.arenaBackdrop.setVisible(!(arenaId === 'station' && this.stationLayers?.present));
  }

  /** A fighter's portrait for the result card. */
  portraitUrl(look: string): string {
    return this.textures.getBase64(fighterPortraitKey(this, look));
  }

  /** A fighter's victory pose frames for the result card, in the order to show them. */
  victoryPoseUrls(look: string): string[] {
    return victoryPoseKeys(this, look).map(key => this.textures.getBase64(key));
  }

  /** Read-only audio diagnostics used by browser QA; no simulation state is exposed. */
  audioDiagnostics(): { state: string; song: string | null; muted: boolean; volume: number; cueCounts: Partial<Record<AudioCue, number>> } {
    const settings = this.audio?.director.settings;
    return {
      state: this.audio?.director.contextState ?? 'not-created', song: this.audio?.director.musicSong ?? null,
      muted: settings?.muted ?? false,
      volume: settings?.volume ?? 0.55, cueCounts: { ...this.audioCueCounts },
    };
  }

  private playAudioCue(cue: AudioCue): void {
    this.audioCueCounts[cue] = (this.audioCueCounts[cue] ?? 0) + 1;
    this.audio?.director.playCue(cue);
  }

  /**
   * The local camera punch. Delivered events ask for it themselves; a server
   * without them leaves it, and the knockout ring, to state changes.
   */
  private observeImpacts(state: GameState | null, reducedMotion: boolean, events: GameEvent[] | null): void {
    const previous = this.previousState;
    this.previousState = state;
    if (!state) return;
    if (!events && previous) {
      for (const transition of snapshotTransitions(previous, state)) {
        if (transition.type === 'knockout') this.combatFeedback.observeKnockout(transition.target);
        else if (transition.type === 'hit') this.combatFeedback.observeAttackHit(transition.target, transition.move);
      }
    }
    const punch = this.combatFeedback.takePunch();
    if (punch) this.shakeCamera(punch, reducedMotion);
  }

  /** Honours reduced motion and the effects level. */
  private shakeCamera(wanted: ShakePlan, reducedMotion: boolean): void {
    const plan = shakeFor(wanted, effectsLevel(), reducedMotion);
    if (plan) applyShake(this.cameras.main, plan);
  }

  /** Development harness hook for rendering a supplied authoritative snapshot without stepping it. */
  debugRenderSnapshot(state: GameState | null): void {
    if (state) this.setArenaBackdrop(state.arena ?? 'station');
    this.arenaTelegraph?.update(state ? matchTick(state) : 0, state?.phase === 'fighting', state?.arena, state?.hazards);
    this.stationEvent?.update(state ? matchTick(state) : 0,
      state?.phase === 'fighting' && (state.arena ?? 'station') === 'station' && state.hazards === false);
    this.updateArenaLife(state, state?.arena ?? 'station');
    this.drawZone(state);
    this.itemPresentation?.draw(state);
    this.renderHud(state);
  }

  private updateArenaLife(state: GameState | null, arenaId: string): void {
    this.arenaLife?.update(state ? matchTick(state) : 0,
      arenaId === 'station' && (state?.phase === 'countdown' || state?.phase === 'fighting'),
      !window.matchMedia('(prefers-reduced-motion: reduce)').matches && effectsLevel() !== 'off');
  }

  /** Read-only pigeon diagnostics for browser checks. */
  debugArenaLife(): ReturnType<ArenaLifePresentation['diagnostics']> {
    return this.arenaLife?.diagnostics() ?? null;
  }

  /** Read-only item draw diagnostics for browser visual QA. */
  debugObjects(state: GameState | null = this.controller.renderState()): ReturnType<ObjectPresentation['diagnostics']> {
    return this.itemPresentation?.diagnostics(state) ?? [];
  }

  /** Read-only team mark diagnostics for browser checks; empty outside team modes. */
  debugTeamMarks(): ReturnType<TeamFieldMarks['diagnostics']> {
    return this.teamMarks.diagnostics();
  }

  /** Read-only player marker diagnostics for semantic visual QA. */
  debugPlayerMarkers(): ReturnType<typeof fighterMarkerDiagnostics> {
    return fighterMarkerDiagnostics(this.fighterMarkers);
  }

  /** Read-only crowd fade diagnostics for browser checks. */
  debugCrowdPlates(): CrowdPlateReading[] {
    return this.crowdPlates.diagnostics();
  }

  /**
   * Fades crowded numberplates and their name tags. The viewer's own plate stays
   * opaque and on top. Presentation only: the fader decides the alpha.
   */
  private applyCrowdPlates(entries: CrowdPlateEntry[], reducedMotion: boolean): void {
    for (const reading of this.crowdPlates.update(this.game.loop.now, entries, reducedMotion)) {
      const marker = this.fighterMarkers.get(reading.id);
      if (marker) {
        marker.face.setPosition(reading.x, reading.y).setAlpha(reading.alpha);
        marker.label.setPosition(reading.x, reading.y).setAlpha(reading.alpha);
        const depth = fighterPlateDepth(reading);
        if (marker.face.depth !== depth.face) marker.face.setDepth(depth.face);
        if (marker.label.depth !== depth.label) marker.label.setDepth(depth.label);
      }
      const nameTag = this.nameTags.get(reading.id);
      if (nameTag) {
        // Above its own plate, kept inside the arena at its edges.
        const half = nameTag.width / 2;
        nameTag.setPosition(
          Math.round(Math.min(VIEWPORT.logicalWidth - half, Math.max(half, reading.x))),
          Math.max(8, reading.y - 14));
        nameTag.setAlpha(reading.alpha);
      }
    }
  }

  /** Read-only impact-effect counters used by semantic browser checks. */
  combatFeedbackDiagnostics(): ReturnType<CombatFeedbackState['diagnostics']> {
    return this.combatFeedback.diagnostics();
  }

  /** Read-only dev diagnostic used by the browser zone parity test. */
  debugZoneVisible(): boolean {
    return this.zoneGraphics?.visible ?? false;
  }

  /** Read-only tick/arena-derived hazard state for browser parity QA. */
  debugArenaHazard(): ReturnType<ArenaTelegraphPresentation['diagnostics']> {
    return this.arenaTelegraph?.diagnostics() ?? {
      active: false, phase: 'idle', bandVisible: false, warningStart: 0, cueCount: 0, damageFeedback: false, art: null,
    };
  }

  /** Read-only event diagnostics for browser parity tests. */
  debugStationEvent(): ReturnType<StationEventPresentation['diagnostics']> {
    return this.stationEvent?.diagnostics() ?? { active: false, phase: null, cycle: null, cueCount: 0 };
  }

  /** Test/debug hook; returns the interpolated positions and pose actually drawn. */
  debugFighters(): Array<{ id: string; x: number; y: number; z: number; facing: number; pose: string; alpha: number }> {
    return Array.from(this.poses.entries()).map(([id, pose]) => {
      const sprite = this.fighterSprites.get(id);
      return {
        id,
        x: sprite?.x ?? 0,
        y: sprite?.y ?? 0,
        z: 0,
        facing: sprite?.flipX ? -1 : 1,
        pose,
        alpha: sprite?.alpha ?? 1,
      };
    });
  }

  private drawFighters(state: GameState | null, _now: number, events: GameEvent[] | null): void {
    if (state) {
      // Blocks are read from the snapshot as received: it has the items, and no
      // smoothed or predicted positions.
      this.combatFeedback.observe(events ? { tick: state.tick, fighters: state.fighters, events } : state,
        this.controller.latestState() ?? undefined);
    } else {
      this.combatFeedback.forgetGuards();
    }
    this.itemPresentation?.observe(state);
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const ids = new Set<string>();
    const plateEntries: CrowdPlateEntry[] = [];
    if (state) {
      for (const fighter of state.fighters) {
        ids.add(fighter.id);
        // Presentation only: the chosen costume and name never reach the state.
        const identity: PlayerIdentity | undefined = this.controller.identities.get(fighter.id);
        const look = identity?.look ?? fighter.id;
        if (!this.fighterSprites.has(fighter.id)) {
          this.shadows.set(fighter.id, this.add.ellipse(0, 0, 22, 7, 0x283640, 0.55));
          this.fighterSprites.set(fighter.id, this.add.image(0, 0, localFighterKey(look, 'idle', 0))
            .setOrigin(0.5, 1).setScale(LOCAL_FIGHTER_SCALE));
          this.fighterMarkers.set(fighter.id, createFighterMarker(this, fighter.id));
          this.nameTags.set(fighter.id, this.add.text(0, 0, '', {
            fontFamily: 'monospace', fontSize: '12px', fontStyle: 'bold', color: '#fff1b7',
            stroke: '#101820', strokeThickness: 3,
          }).setOrigin(0.5).setName(`fighter-name-${fighter.id}`).setDepth(999_998));
        }
        const previous = this.previous.get(fighter.id);
        const lastHealth = this.lastHealth.get(fighter.id);
        // A health drop is a presentation cue only; the authoritative value
        // itself is always the snapshot's value.
        if (lastHealth !== undefined && fighter.health < lastHealth) {
          this.hitUntil.set(fighter.id, state.tick + 12);
          if (!events && !state.events.some(event => event.type === 'HitLanded' && event.target === fighter.id)) {
            this.combatFeedback.observeHealthDrop(fighter, lastHealth - fighter.health);
          }
          const previousPosition = this.previous.get(fighter.id);
          if (this.lastHazardFeedbackTick !== state.tick && previousPosition && !hazardDamagePreemptedByKnockout(state, fighter) && observedHazardDamage(
            this.lastPresentedTick, matchTick(state), state.arena, state.phase === 'fighting',
            lastHealth, fighter.health, previousPosition.y, fighter.y, state.hazards,
          )) {
            this.lastHazardFeedbackTick = state.tick;
            this.arenaTelegraph?.notifyDamage(matchTick(state));
            this.shakeCamera({ duration: 70, intensity: 0.002 }, reducedMotion);
          }
        }
        if (lastHealth !== undefined && fighter.health > lastHealth) {
          this.hitUntil.delete(fighter.id);
        }
        this.lastHealth.set(fighter.id, fighter.health);
        const pose = this.pose(fighter, previous, state.tick);
        this.poses.set(fighter.id, pose);
        const x = Math.round(fighter.x);
        const y = Math.round(fighter.y);
        const shadow = this.shadows.get(fighter.id)!;
        shadow.setPosition(x, y).setDepth(y - 0.2).setVisible(fighter.koTimer === 0);
        const sprite = this.fighterSprites.get(fighter.id)!;
        const drawn = this.fighterArt.oriented(fighter, state.fighters);
        this.fighterArt.apply(sprite, drawn, look, pose, state.tick,
          !!previous && (fighter.x - previous.x) * fighter.facing < 0);
        sprite.setPosition(x, y - Math.round(fighter.z))
          .setFlipX(drawn.facing < 0)
          .setDepth(y);
        const markerPosition = localFighterMarkerPosition(fighter, look, sheetKoAnchor(this, look));
        // Where the plate is drawn is decided once every fighter is known: applyCrowdPlates.
        const marker = this.fighterMarkers.get(fighter.id)!;
        this.teamMarks.update(fighter, marker);
        plateEntries.push({
          id: fighter.id,
          plate: plateBox(markerPosition.x, markerPosition.y),
          body: fighterBodyBox({ x, y: y - Math.round(fighter.z) }, fighterLyingOnFloor(fighter)),
          bot: this.controller.botPlayerIds.includes(fighter.id),
          own: fighter.id === this.controller.playerId,
          team: !!fighter.team,
          out: fighter.health <= 0 || fighter.koTimer > 0 || !!fighter.eliminated,
          lying: fighterLyingOnFloor(fighter),
        });
        const nameTag = this.nameTags.get(fighter.id)!;
        const name = this.controller.botPlayerIds.includes(fighter.id) ? 'BOT' : identity?.name ?? '';
        if (nameTag.text !== name) nameTag.setText(name);
        applyLocalFighterTint(sprite, fighter,
          !reducedMotion && (this.hitUntil.get(fighter.id) ?? 0) > state.tick, state.tick);
        this.previous.set(fighter.id, { x: fighter.x, y: fighter.y, z: fighter.z });
      }
    }
    if (state) {
      this.lastPresentedTick = matchTick(state);
      this.stationLayers?.update(matchTick(state), reducedMotion);
      this.arenaTelegraph?.update(matchTick(state), state.phase === 'fighting', state.arena, state.hazards);
    }
    this.bossBanner.update(this, state, reducedMotion);
    this.observeImpacts(state, reducedMotion, events);
    this.combatFeedback.draw(this.combatFeedbackGraphics!, reducedMotion, effectsLevel());
    // The server roster is fixed for a match; this only removes stale sprites if
    // a new match with a smaller roster ever reuses the scene.
    for (const [id, sprite] of this.fighterSprites) {
      if (ids.has(id)) continue;
      sprite.destroy();
      this.shadows.get(id)?.destroy();
      this.fighterSprites.delete(id);
      this.shadows.delete(id);
      const marker = this.fighterMarkers.get(id);
      marker?.face.destroy();
      marker?.label.destroy();
      this.fighterMarkers.delete(id);
      this.teamMarks.forget(id);
      this.crowdPlates.forget(id);
      this.nameTags.get(id)?.destroy();
      this.nameTags.delete(id);
      this.poses.delete(id);
      this.previous.delete(id);
      this.lastHealth.delete(id);
      this.hitUntil.delete(id);
      this.fighterArt.forget(id);
    }
    this.applyCrowdPlates(plateEntries, reducedMotion);
    if (state) this.fighterArt.placeCarried(state.fighters);
    this.fighterArt.drawStars(state?.tick ?? 0, reducedMotion);
    this.specialGround ??= this.add.graphics().setDepth(120);
    this.specialAir ??= this.add.graphics().setDepth(999_000);
    this.specialDrawn = drawSpecials(this.specialGround, this.specialAir, state,
      fighter => localFighterMarkerPosition(fighter, fighter.id,
        sheetKoAnchor(this, this.controller.identities.get(fighter.id)?.look ?? fighter.id)),
      reducedMotion, effectsLevel());
    // Seen from the snapshot as received, like the move's sound: a predicted
    // start that the server refuses names nothing.
    this.specialCallouts.observe(this.controller.latestState());
    this.specialCallouts.draw(this, state?.fighters ?? [], {
      tagOf: fighter => localFighterMarkerPosition(fighter, this.controller.identities.get(fighter.id)?.look ?? fighter.id,
        sheetKoAnchor(this, this.controller.identities.get(fighter.id)?.look ?? fighter.id)),
      nameOf: fighter => {
        const tag = this.nameTags.get(fighter.id);
        return tag?.text ? { x: tag.x, y: tag.y, width: tag.width, height: tag.height } : undefined;
      },
      own: id => id === this.controller.playerId,
    }, effectsLevel());
    this.itemPresentation?.draw(state);
  }

  /** Read-only special move name diagnostics for browser checks. */
  debugSpecialCallouts(): CalloutShown[] {
    return this.specialCallouts.shown();
  }

  /** Read-only special move draw diagnostics for browser checks. */
  debugSpecials(): SpecialDrawn {
    return this.specialDrawn;
  }

  private drawZone(state: GameState | null): void {
    if (!this.zoneGraphics) return;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    drawZoneGraphics(this.zoneGraphics, zonePresentation(state, reducedMotion), state?.tick ?? 0);
  }

  private pose(fighter: Fighter, previous?: { x: number; y: number; z: number }, tick = 0): FighterPose {
    if (fighter.eliminated) return 'ko';
    if (fighter.koTimer) return 'ko';
    const down = knockdownTag(fighter);
    if (down) return KNOCKDOWN_FALLBACK_POSE[down];
    if (fighter.protection > 0) return 'respawn';
    if ((this.hitUntil.get(fighter.id) ?? 0) > tick) return 'hit';
    // Item swings and throws are posed by `knockdownTag` above.
    const strike = strikePose(fighter.attackMove);
    if (strike) return strike;
    if (fighter.z > 0.01) return 'jump';
    if (previous && Math.abs(previous.x - fighter.x) > 0.05) return 'walk';
    if (previous && Math.abs(previous.y - fighter.y) > 0.05) return 'depth';
    return 'idle';
  }

  private initDomHud(): void {
    const timer = document.getElementById('match-timer');
    const status = document.getElementById('match-status');
    const mode = document.getElementById('match-mode');
    const zoneStatus = document.getElementById('zone-status');
    const zoneSummary = document.getElementById('zone-summary');
    const zoneDanger = document.getElementById('zone-danger');
    const waveStatus = document.getElementById('wave-status');
    const waveNumber = document.getElementById('wave-number');
    const waveEnemies = document.getElementById('wave-enemies');
    const waveCountdown = document.getElementById('wave-countdown');
    const playerList = document.getElementById('player-hud');
    if (!timer || !status || !mode || !playerList) return;
    const players = new Map<string, HudCard>();
    for (const node of Array.from(document.querySelectorAll('.hud-player[data-player]'))) {
      const root = node as HTMLElement;
      const id = root.dataset.player;
      const name = root.querySelector('.hud-name') as HTMLElement | null;
      const score = root.querySelector('.hud-score') as HTMLElement | null;
      const health = root.querySelector('.hud-health') as HTMLElement | null;
      if (id && name && score && health) players.set(id, { root, name, score, health });
    }
    this.domHud = {
      timer, status, mode, zoneStatus: zoneStatus ?? undefined, zoneSummary: zoneSummary ?? undefined,
      zoneDanger: zoneDanger ?? undefined,
      waveStatus: waveStatus ?? undefined, waveNumber: waveNumber ?? undefined,
      waveEnemies: waveEnemies ?? undefined, waveCountdown: waveCountdown ?? undefined,
      playerList, players,
    };
  }

  /** The fighters of the opening countdown, named as the server's roster names them. */
  private updateIntroCard(state: GameState | null): void {
    const host = document.getElementById('game');
    if (!host) return;
    this.introCard ??= new IntroCard(host, document.getElementById('fight-hud'));
    const bots = new Set(this.controller.botPlayerIds);
    const rows: IntroRow[] | null = state?.phase === 'countdown'
      ? state.fighters.filter(f => !f.enemy && f.team !== 'enemies').map(f => {
        const identity = this.controller.identities.get(f.id);
        return introRow(
          f.id,
          bots.has(f.id) ? 'BOT' : identity?.name ?? '',
          identity?.look ?? f.id,
          `#${playerColor(f.id).toString(16).padStart(6, '0')}`,
        );
      })
      : null;
    this.introCard.update(rows, look => this.textures.getBase64(fighterPortraitKey(this, look)));
  }

  private renderHud(state: GameState | null, modeState: GameState | null = state): void {
    const hud = this.domHud;
    if (!hud) return;
    const modeId = modeState?.mode;
    const modeText = modeId
      ? `ONLINE MODE · ${MODE_NAMES[modeId].toUpperCase()}`
      : 'ONLINE MODE · SCORE BRAWL (SERVER DEFAULT)';
    if (hud.mode.textContent !== modeText) hud.mode.textContent = modeText;
    hud.playerList.classList.toggle('mode-specific', modeId === 'last-man-standing' || modeId === 'deathmatch');
    const zone = zonePresentation(modeState, window.matchMedia('(prefers-reduced-motion: reduce)').matches);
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
    const seriesStatus = document.getElementById('series-status');
    if (seriesStatus) {
      const series = state && state.phase !== 'lobby' ? this.controller.series : null;
      seriesStatus.hidden = series === null;
      const finished = state?.phase === 'results';
      // The server sends the score before the first snapshot of a match and before
      // its end. A result snapshot can arrive ahead of both, with the score still
      // the one from before the match: match point waits for the end message.
      const current = !finished || this.controller.matchResult !== null;
      const text = series === null ? '' : seriesHudText(series, finished, id => {
        const name = this.controller.identities.get(id)?.name;
        return name ? `${name} · ${id}` : id;
      }, current ? playingSides(state!) : []);
      if (seriesStatus.textContent !== text) seriesStatus.textContent = text;
    }
    // Wave HUD is a pure projection of the authoritative snapshot: the wave
    // number, live enemy count and inter-wave countdown all come from the
    // server. The online page has no mode selector, so a wave match can only
    // be chosen by the server's --mode flag.
    const wave = modeState?.mode === 'wave' ? modeState.wave : undefined;
    if (hud.waveStatus) hud.waveStatus.hidden = !wave;
    presentBossHud(hud.waveStatus, modeState);
    if (wave) {
      const waveCount = WAVE_RULES.count;
      const shownWave = Math.max(1, Math.min(waveCount, wave.index + 1));
      if (hud.waveNumber) hud.waveNumber.textContent = `WAVE ${shownWave}/${waveCount}`;
      if (hud.waveEnemies) hud.waveEnemies.textContent = `ENEMIES ${wave.remaining}`;
      const countdownSeconds = Math.ceil(wave.countdownTicks / TICK_RATE);
      if (hud.waveCountdown) {
        hud.waveCountdown.hidden = countdownSeconds <= 0;
        hud.waveCountdown.textContent = waveCountdownText(modeState, countdownSeconds);
      }
      hud.waveStatus?.setAttribute('aria-label',
        `Wave ${shownWave} of ${waveCount}, ${wave.remaining} enemies remaining` +
        `${countdownSeconds > 0 ? `, next wave in ${countdownSeconds} seconds` : ''}`);
    }
    if (state) {
      const seconds = Math.ceil(state.remainingTicks / 60);
      const timerText = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:` +
        `${String(seconds % 60).padStart(2, '0')}`;
      if (hud.timer.textContent !== timerText) hud.timer.textContent = timerText;
    } else if (hud.timer.textContent !== '--:--') {
      hud.timer.textContent = '--:--';
    }
    const connection = this.controller.connectionState;
    const seated = connection === 'joined' || connection === 'running' || connection === 'ended';
    const localId = seated ? this.controller.playerId : '';
    const lobbySlots = this.controller.lobbyState.requiredPlayerIds;
    const slots = state ? state.fighters.map(f => f.id) : lobbySlots.length ? lobbySlots : UNCONFIGURED_SLOTS;
    for (const [id, nodes] of hud.players) {
      nodes.root.hidden = !slots.includes(id);
      const local = id === localId;
      nodes.root.classList.toggle('is-local', local);
      const bot = this.controller.botPlayerIds.includes(id);
      nodes.root.classList.toggle('is-bot', bot);
      // Slot first, so a shortened name never hides which player the card is.
      const alias = this.controller.identities.get(id)?.name ?? '';
      nodes.root.classList.toggle('has-alias', alias !== '');
      const fighter = state?.fighters.find(f => f.id === id);
      // Wave: the unclaimed slots are bot enemies, marked as in local play.
      const enemy = state?.mode === 'wave' && fighter?.team === 'enemies';
      const nameText = alias ? `${id} ${alias}` : enemy ? `${id} ENEMY` : local ? `${id} YOU` : id;
      if (nodes.name.textContent !== nameText) nodes.name.textContent = nameText;
      if (nodes.name.title !== nameText) nodes.name.title = nameText;
      nodes.root.classList.toggle('is-empty', !fighter);
      nodes.root.classList.toggle('is-eliminated', !!fighter?.eliminated);
      const outsideZone = !!fighter && zone.dangerIds.includes(id);
      nodes.root.classList.toggle('is-zone-danger', outsideZone);
      let scoreText: string;
      let healthText: string;
      let scoreShort: string | undefined;
      let healthShort: string | undefined;
      let label: string;
      if (!fighter) {
        scoreText = '—';
        healthText = 'HP —';
        label = `${id}, not joined`;
      } else if (state?.mode === 'last-man-standing') {
        const stocks = fighter.eliminated ? 0 : 1;
        const status = fighter.eliminated ? 'ELIMINATED' : 'ALIVE';
        scoreText = `STOCK ${stocks}`;
        healthText = status;
        scoreShort = `S${stocks}`;
        healthShort = fighter.eliminated ? 'OUT' : status;
        label = `${id}, stock ${stocks}, ${status.toLowerCase()}`;
      } else if (state?.mode === 'deathmatch') {
        // Deathmatch always carries frags/deaths on the wire. If a snapshot is
        // missing one (a non-conforming producer), say so instead of inventing
        // a zero the server never measured.
        const frags = fighter.frags;
        const deaths = fighter.deaths;
        scoreText = frags === undefined ? 'FRAGS —' : `FRAGS ${frags}`;
        healthText = deaths === undefined ? 'DEATHS —' : `DEATHS ${deaths}`;
        scoreShort = `F${frags ?? '—'}`;
        healthShort = `D${deaths ?? '—'}`;
        const fragsLabel = frags === undefined ? 'frags not measured' : `${frags} frags`;
        const deathsLabel = deaths === undefined ? 'deaths not measured' : `${deaths} deaths`;
        label = `${id}, ${fragsLabel}, ${deathsLabel}, health ${Math.max(0, fighter.health)}`;
      } else {
        scoreText = String(fighter.score);
        healthText = `HP ${Math.max(0, fighter.health)}`;
        label = `${id}, score ${fighter.score}, health ${Math.max(0, fighter.health)}`;
        // A named card needs the room: narrow ones drop the "HP" prefix.
        if (alias) healthShort = String(Math.max(0, fighter.health));
      }
      setCardText(nodes.score, scoreText, scoreShort ?? scoreText);
      setCardText(nodes.health, healthText, healthShort ?? healthText);
      if (alias) label = `${alias}, ${label}`;
      if (enemy) label = `${label}, enemy`;
      if (bot) label = `${label}, bot`;
      if (local) label = `${label}, you`;
      const accessibleLabel = outsideZone ? `${label}, outside the safe zone` : label;
      if (nodes.root.getAttribute('aria-label') !== accessibleLabel) nodes.root.setAttribute('aria-label', accessibleLabel);
    }
    const status = this.controller.status;
    // An error or a closed link is written in full on the page's status line,
    // which the join form shows whenever one of these states holds. Repeating it
    // here showed the same message twice, so the HUD names only the state.
    let text = status.state === 'error' || status.state === 'closed'
      ? `ONLINE · ${status.state === 'error' ? 'ERROR' : 'CLOSED'}`
      : status.detail ? `${status.message} · ${status.detail}` : status.message;
    let label = text;
    // The opening countdown, worded as in local play, short on a low desktop window.
    if (modeState?.phase === 'countdown') {
      const series = this.controller.series;
      const countdown = matchPointCountdown(
        countdownStatus(modeState, modeState.mode && MODE_NAMES[modeState.mode]),
        series ? matchPointSides(series, playingSides(modeState)) : []);
      label = countdown.full;
      text = window.innerWidth >= 601 && window.innerHeight <= 540 ? countdown.short : countdown.full;
    }
    if (hud.status.textContent !== text) hud.status.textContent = text;
    if (hud.status.getAttribute('aria-label') !== label) hud.status.setAttribute('aria-label', label);
    if (hud.status.title !== label) hud.status.title = label;
  }
}
