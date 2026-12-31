/**
 * CAMPAIGN-LOCAL-UI: the local side of the three-match campaign prototype
 * (`docs/CAMPAIGN_PROTOTYPE.md`). `CampaignManager` holds the one current
 * campaign value of the page and `CampaignPanel` shows it between matches.
 * The rules are the reducer's (`simulation/campaign.ts`); nothing here is
 * saved, sent anywhere or read by the simulation.
 */
import {
  campaignCompleted, campaignMatch, newCampaign, recordCampaignMatch, startCampaignMatch,
  type CampaignMatch, type CampaignOutcome, type CampaignRecord, type CampaignReport, type CampaignStage,
  type CampaignState,
} from '../simulation/campaign';
import type { ModeId } from '../simulation/types';
import { ARENA_MANIFESTS } from './arenaVisuals';

/**
 * A new id for every campaign of every page. Drawn here, outside the
 * simulation; `randomUUID` is missing on a plain http LAN address.
 */
export function newCampaignId(): string {
  return Array.from(crypto.getRandomValues(new Uint32Array(4)), part => part.toString(36)).join('-');
}

/**
 * The only holder of the campaign value. Every transition reads the current
 * value and stores its successor in the same synchronous step, so a report that
 * arrives twice or late meets the value as it is now and is refused.
 */
export class CampaignManager {
  private current: CampaignState | null = null;
  private generation = 0;
  /** False once the running match has been left: its result is not wanted any more. */
  private playing = false;

  constructor(private readonly newId: () => string = newCampaignId) {}

  get campaign(): CampaignState | null { return this.current; }

  /** A campaign at its first stage, replacing any earlier one. */
  begin(): CampaignState {
    this.playing = false;
    this.current = newCampaign({ campaignId: this.newId(), generation: ++this.generation });
    return this.current;
  }

  end(): void {
    this.playing = false;
    this.current = null;
  }

  /** The next attempt's match, or null without a campaign or once it is completed. */
  start(): CampaignMatch | null {
    if (!this.current) return null;
    const started = startCampaignMatch(this.current, this.current);
    if (!started.applied) return null;
    this.current = started.campaign;
    this.playing = true;
    return campaignMatch(this.current);
  }

  /** The player left the match: nothing is recorded and the stage stays. */
  abandon(): void {
    this.playing = false;
  }

  /** Null when no match is being played; otherwise the reducer's answer. */
  record(report: CampaignReport): CampaignRecord | null {
    if (!this.current || !this.playing) return null;
    const record = recordCampaignMatch(this.current, report);
    this.current = record.campaign;
    if (record.applied) this.playing = false;
    return record;
  }
}

const MODE_LABELS: Record<ModeId, string> = {
  'score-brawl': 'Score Brawl',
  'last-man-standing': 'Last Man Standing',
  deathmatch: 'Deathmatch',
  wave: 'Wave + pomo',
};

const OUTCOME_LABELS: Record<CampaignOutcome, string> = { win: 'VOITTO', loss: 'TAPPIO', draw: 'TASAPELI' };

export const stageArenaId = (stage: CampaignStage): string => stage.arena ?? 'station';

export function stageLabel(stage: CampaignStage): string {
  const arena = (ARENA_MANIFESTS as Record<string, { displayName: string }>)[stageArenaId(stage)]!.displayName;
  return `${arena} · ${MODE_LABELS[stage.mode]} · ${stage.bots} bottia`;
}

/** The stage the player is on or, once all are won, the last one. */
export function currentStage(campaign: CampaignState): CampaignStage {
  return campaign.stages[Math.min(campaign.stage, campaign.stages.length - 1)]!;
}

/** What the player is told after the latest recorded match; empty before the first. */
export function outcomeText(campaign: CampaignState): string {
  const last = campaign.results[campaign.results.length - 1];
  if (!last) return '';
  if (campaignCompleted(campaign)) return 'VOITTO · kampanja läpäisty!';
  const next = `vaihe ${campaign.stage + 1}/${campaign.stages.length}`;
  return last.outcome === 'win' ? `VOITTO · seuraavaksi ${next}`
    : `${OUTCOME_LABELS[last.outcome]} · ${next} uudelleen`;
}

/** The card between matches: the three stages, the latest outcome and the two choices. */
export class CampaignPanel {
  private readonly list: HTMLElement;
  private readonly status: HTMLElement;
  private readonly play: HTMLButtonElement;

  private constructor(private readonly root: HTMLElement, actions: { play(): void; leave(): void }) {
    this.list = root.querySelector<HTMLElement>('#campaign-stages')!;
    this.status = root.querySelector<HTMLElement>('#campaign-status')!;
    this.play = root.querySelector<HTMLButtonElement>('#campaign-play')!;
    const leave = root.querySelector<HTMLButtonElement>('#campaign-leave')!;
    // Assigned, not added: a later scene of the same page replaces the handlers.
    this.play.onclick = () => { this.play.blur(); actions.play(); };
    leave.onclick = () => { leave.blur(); actions.leave(); };
  }

  static find(actions: { play(): void; leave(): void }): CampaignPanel | undefined {
    const root = document.getElementById('campaign-panel');
    return root ? new CampaignPanel(root, actions) : undefined;
  }

  show(campaign: CampaignState): void {
    const completed = campaignCompleted(campaign);
    if (this.list.childElementCount !== campaign.stages.length) {
      this.list.replaceChildren(...campaign.stages.map(() => document.createElement('li')));
    }
    campaign.stages.forEach((stage, index) => {
      const item = this.list.children[index] as HTMLElement;
      const state = index < campaign.stage ? 'won' : index === campaign.stage ? 'current' : 'locked';
      const mark = state === 'won' ? '✓' : state === 'current' ? '▶' : '·';
      const retries = state === 'current' && campaign.retries ? ` · yrityksiä ${campaign.retries}` : '';
      const text = `${mark} ${index + 1}. ${stageLabel(stage)}${retries}`;
      if (item.textContent !== text) item.textContent = text;
      item.dataset.state = state;
      if (state === 'current') item.setAttribute('aria-current', 'step');
      else item.removeAttribute('aria-current');
    });
    const status = outcomeText(campaign) || 'Voita ottelu päästäksesi eteenpäin.';
    if (this.status.textContent !== status) this.status.textContent = status;
    this.play.hidden = completed;
    const label = campaign.retries ? `YRITÄ UUDELLEEN (VAIHE ${campaign.stage + 1})`
      : `ALOITA VAIHE ${campaign.stage + 1}`;
    if (!completed && this.play.textContent !== label) this.play.textContent = label;
    this.root.hidden = false;
  }

  hide(): void {
    this.root.hidden = true;
  }
}
