import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error untyped build script
import { composite, renderArena } from '../scripts/art/arena/kit.mjs';
// @ts-expect-error untyped build script
import { decodePng } from '../scripts/art/pixelkit.mjs';
import { ARENA_MANIFESTS, resolveArenaSelection } from '../src/game/presentation/arenaVisuals';
import { botInputs } from '../src/game/input/botPolicy';
import { decodeStateSnapshot, encodeStateSnapshot } from '../src/game/protocol/stateSnapshot';
import { ARENA_RULE_IDS, arenaRules } from '../src/game/simulation/arenas';
import { createState, step } from '../src/game/simulation/step';
import type { GameState, ModeId } from '../src/game/simulation/types';
import { expectSamePixels } from './samePixels';

const IDS = ['P1', 'P2', 'P3', 'P4'] as const;
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url));

/**
 * Items and events off: the hall has its own selection (N5) and event (N4), and otherwise plays like the
 * station.
 */
function botMatch(mode: ModeId, arena: 'tyovaentalo' | undefined, ticks: number): GameState {
  let state = createState({
    ids: [...IDS], phase: 'fighting', mode, items: false, hazards: false, ...(arena ? { arena } : {}),
    ...(mode === 'wave' ? { teams: { P1: 'players', P2: 'enemies', P3: 'enemies', P4: 'enemies' } } : {}),
  });
  for (let i = 0; i < ticks && state.phase === 'fighting'; i++) state = step(state, botInputs(state, [...IDS], 7));
  return state;
}

describe('Turengin työväentalo arena', { timeout: 30_000 }, () => {
  it('is a selectable arena with an event of its own', () => {
    expect(ARENA_RULE_IDS).toContain('tyovaentalo');
    expect(arenaRules('tyovaentalo').hazard).not.toEqual(arenaRules().hazard);
    expect(resolveArenaSelection('?arena=tyovaentalo')).toMatchObject({ notice: null, backdropPath: 'assets/tyovaentalo/backdrop.png' });
  });

  it('uses the station item places with a selection of its own', () => {
    const hall = arenaRules('tyovaentalo');
    expect(hall.spawnPoints).toEqual(arenaRules(undefined).spawnPoints);
    expect(hall.items).toEqual(['chair', 'bottle', 'broom']);
    expect(hall.stageItems).toEqual([{ kind: 'chair', x: 192, y: 166 }]);
  });

  it.each(['score-brawl', 'last-man-standing', 'deathmatch', 'wave'] as const)(
    'plays %s with bots, no items and events off exactly like the station, and keeps its id on the wire', mode => {
      const here = botMatch(mode, 'tyovaentalo', 600);
      const { arena, ...rest } = here;
      expect(arena).toBe('tyovaentalo');
      expect(rest).toEqual(botMatch(mode, undefined, 600));
      expect(decodeStateSnapshot(encodeStateSnapshot({ version: 1, state: here })).state.arena).toBe('tyovaentalo');
    });

  it('ships exactly what its layout renders, drawn without any photograph', () => {
    const layout = JSON.parse(read('docs/visual/references/turenki-tyovaentalo/layout.tmj').toString('utf8'));
    expect(layout.layers.filter((l: { type: string }) => l.type === 'imagelayer')).toEqual([]);
    expect(layout.properties.find((p: { name: string }) => p.name === 'credit')).toBeUndefined();
    expect(existsSync(new URL('../docs/visual/references/turenki-tyovaentalo/photo.jpg', import.meta.url))).toBe(false);
    const shipped = decodePng(read(`public/${ARENA_MANIFESTS.tyovaentalo.variants.retro.backdropPath}`));
    expectSamePixels(shipped, composite(renderArena(layout)));
  });

  it('names no photographer on the pages and keeps the option on both', () => {
    for (const file of ['index.html', 'online.html']) {
      const text = read(file).toString('utf8');
      expect(text, file).not.toContain('Vihruli');
      expect(text, file).toContain('<option value="tyovaentalo">');
    }
    // The licence still covers the docs illustrations, but not the shipped backdrop.
    expect(read('LICENSE-ASSETS').toString('utf8')).not.toContain('public/assets/tyovaentalo/backdrop.png');
  });
});
