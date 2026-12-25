/**
 * What players see of the wave mode's boss, shared by local and online matches:
 * the warning before its wave, its HUD bar and the banner over the arena.
 * Reads the state and never changes it.
 */
import type Phaser from 'phaser';
import { WAVE_RULES } from '../simulation/modes';
import type { GameState } from '../simulation/types';
import { bossFighter, ENEMY_KINDS, enemyMaxHealth, waveLineup } from '../simulation/waveEnemies';
import { VIEWPORT } from './viewport';

export type BossView =
  | { readonly kind: 'none' }
  /** The pause before the boss wave. */
  | { readonly kind: 'warning'; readonly name: string }
  | { readonly kind: 'fight'; readonly name: string; readonly health: number; readonly max: number };

type BossState = Pick<GameState, 'mode' | 'phase' | 'wave' | 'fighters'>;
const NONE: BossView = { kind: 'none' };

export function bossView(state: BossState | null | undefined): BossView {
  if (!state || state.mode !== 'wave' || !state.wave || state.phase === 'lobby' || state.phase === 'results') return NONE;
  const enemies = state.fighters.filter(fighter => fighter.team === 'enemies').length;
  const name = ENEMY_KINDS.boss.name;
  if (state.wave.countdownTicks > 0) {
    return waveLineup(WAVE_RULES, state.wave.index, enemies, state.wave.short).includes('boss') ? { kind: 'warning', name } : NONE;
  }
  const boss = bossFighter(state);
  if (!boss) return NONE;
  const max = enemyMaxHealth('boss', state.fighters.length - enemies, state.wave.short);
  return { kind: 'fight', name, health: Math.max(0, boss.health), max };
}

/** The wave HUD's countdown line. */
export function waveCountdownText(state: BossState | null | undefined, seconds: number): string {
  if (seconds <= 0) return '';
  return bossView(state).kind === 'warning' ? `WARNING: BOSS IN ${seconds}` : `NEXT WAVE IN ${seconds}`;
}

const setText = (node: Element | null, text: string): void => {
  if (node && node.textContent !== text) node.textContent = text;
};

/** Fills the boss's own element inside the wave HUD. */
export function presentBossHud(waveStatus: HTMLElement | undefined, state: BossState | null | undefined): void {
  const root = waveStatus?.querySelector<HTMLElement>('.wave-boss');
  if (!waveStatus || !root) return;
  const view = bossView(state);
  waveStatus.classList.toggle('is-boss-warning', view.kind === 'warning');
  root.hidden = view.kind !== 'fight';
  if (view.kind !== 'fight') return;
  setText(root.querySelector('.wave-boss-name'), view.name);
  setText(root.querySelector('.wave-boss-hp'), `${view.health}/${view.max}`);
  const bar = root.querySelector<HTMLElement>('.wave-boss-bar');
  if (!bar) return;
  bar.setAttribute('aria-valuemax', String(view.max));
  bar.setAttribute('aria-valuenow', String(view.health));
  const fill = bar.firstElementChild as HTMLElement | null;
  const width = `${Math.round(view.health / view.max * 100)}%`;
  if (fill && fill.style.width !== width) fill.style.width = width;
}

/** The banner over the arena while the boss is on its way. */
export class BossBanner {
  private text?: Phaser.GameObjects.Text;

  update(scene: Phaser.Scene, state: (BossState & Pick<GameState, 'tick'>) | null | undefined, reducedMotion: boolean): void {
    const view = bossView(state);
    if (view.kind !== 'warning') {
      // A restarted scene has already destroyed its objects.
      if (this.text?.scene) this.text.setVisible(false);
      return;
    }
    if (!this.text?.scene) {
      this.text = scene.add.text(VIEWPORT.logicalWidth / 2, Math.round(VIEWPORT.logicalHeight * 0.3), '', {
        fontFamily: 'monospace', fontSize: '16px', fontStyle: 'bold', align: 'center', color: '#ffe08a',
        backgroundColor: '#522c32', padding: { x: 10, y: 4 }, stroke: '#101820', strokeThickness: 4,
      }).setOrigin(0.5).setDepth(1_000_001).setName('boss-warning');
    }
    const words = `WARNING - BOSS INCOMING\n${view.name}`;
    if (this.text.text !== words) this.text.setText(words);
    this.text.setVisible(true)
      .setAlpha(reducedMotion || Math.floor(state!.tick / 15) % 2 === 0 ? 1 : 0.65);
  }
}
