/**
 * ARENA-SOKERITEHDAS: the sugar factory's rules and its shunting wagons.
 * The art is a hand-placed redraw; its own checks are in arena-sokeritehdas-art.test.ts.
 * See docs/ARENA_SOKERITEHDAS.md.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { EVENT_SKINS } from '../src/game/presentation/arenaTelegraph';
import { resolveArenaSelection } from '../src/game/presentation/arenaVisuals';
import { decodeStateSnapshot, encodeStateSnapshot } from '../src/game/protocol/stateSnapshot';
import { arenaRules } from '../src/game/simulation/arenas';
import { dailyChallenge } from '../src/game/simulation/dailyChallenge';
import { createState } from '../src/game/simulation/step';

describe('Turenki sugar factory arena', () => {
  it('is selectable and survives a snapshot', () => {
    expect(resolveArenaSelection('?arena=sokeritehdas'))
      .toMatchObject({ notice: null, backdropPath: 'assets/sokeritehdas/backdrop.png' });
    const state = createState({ ids: ['P1', 'P2'], phase: 'fighting', arena: 'sokeritehdas' });
    expect(decodeStateSnapshot(encodeStateSnapshot({ version: 1, state })).state.arena).toBe('sokeritehdas');
    for (const file of ['index.html', 'online.html']) {
      expect(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'), file)
        .toContain('<option value="sokeritehdas">Turengin sokeritehdas</option>');
    }
  });

  it('shunts wagons along the back, with everything lying clear of the track', () => {
    const rules = arenaRules('sokeritehdas');
    expect(rules.hazard).toEqual({
      periodTicks: 1950, warningTicks: 240, activeTicks: 180, band: { minY: 124, maxY: 150 },
      damagePerTick: 2, damageEveryTicks: 18,
    });
    for (const { y } of [...rules.spawnPoints, ...rules.stageItems]) expect(y).toBeGreaterThan(rules.hazard!.band.maxY);
    expect(EVENT_SKINS.sokeritehdas).toMatchObject({ place: 'BEET SIDING', coming: 'WAGONS', warningCue: 'shunt-whistle' });
  });

  it('is not part of the frozen version 1 daily challenge', () => {
    for (let day = 1; day <= 31; day++) {
      expect(dailyChallenge(`2027-01-${String(day).padStart(2, '0')}`, 1).setup.arena).not.toBe('sokeritehdas');
    }
  });
});
