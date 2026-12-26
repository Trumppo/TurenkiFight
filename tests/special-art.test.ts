import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cueForGameEvent } from '../src/game/presentation/audio/cueBridge';
import { fighterCues } from '../src/game/presentation/audio/combatCues';
import { CUE_SOUNDS } from '../src/game/presentation/audio/soundBank';
import { FIGHTER_SHEETS, SPECIAL_SHEETS } from '../src/game/presentation/fighterArt';
import { strikePose } from '../src/game/presentation/knockdownPose';
import { specialProgress, spinFacing } from '../src/game/presentation/specialEffects';
import { parseSpriteSheet } from '../src/game/presentation/spriteSheet';
import { LOOK_IDS, LOOK_SPECIALS } from '../src/game/session/playerIdentity';
import { SPECIAL_MOVES, SPECIALS } from '../src/game/simulation/specials';
import { createState, MOVES, step } from '../src/game/simulation/step';
// @ts-expect-error The art tools are plain JavaScript without declarations.
import { decodePng } from '../scripts/art/pixelkit.mjs';
// @ts-expect-error The art tools are plain JavaScript without declarations.
import { buildSpecialSheet } from '../scripts/art/specials.mjs';

const asset = (path: string) => readFileSync(new URL(`../public/${path}`, import.meta.url));

describe('special move art', () => {
  it('has a sheet for every costume', () => {
    expect(Object.keys(SPECIAL_SHEETS)).toEqual(Object.keys(FIGHTER_SHEETS));
  });

  it.each(LOOK_IDS)('%s is timed by its move and matches the generator', look => {
    const paths = SPECIAL_SHEETS[look]!;
    const json = JSON.parse(asset(paths.data).toString('utf8'));
    const sheet = parseSpriteSheet(json);
    const image = decodePng(asset(paths.image));
    const run = sheet.tags.get('special')!;
    const { startup, active, recovery } = SPECIALS[LOOK_SPECIALS[look]];
    expect(run.reduce((sum, frame) => sum + frame.duration, 0)).toBeCloseTo((startup + active + recovery) * 1000 / 60, 6);
    for (const frame of run) {
      expect(frame.x + frame.w).toBeLessThanOrEqual(image.width);
      expect(frame.y + frame.h).toBeLessThanOrEqual(image.height);
    }
    const built = buildSpecialSheet(look);
    expect(json).toEqual(JSON.parse(JSON.stringify(built.json)));
    expect(Buffer.from(image.data ?? []).equals(Buffer.from(built.sheet.data ?? []))).toBe(true);
  });

  it('shows the move running from the state alone', () => {
    let state = createState({ ids: ['P1', 'P2'], phase: 'fighting', specials: { P1: 'spin' } });
    state = step(state, [{ playerId: 'P1', moveX: 0, moveY: 0, jump: true, kick: true }]);
    expect(specialProgress(state.fighters[0]!)).toMatchObject({ move: 'spin', elapsed: 0, phase: 'windup' });
    const facings = new Set<number>();
    for (let tick = 0; tick < 30; tick++) {
      state = step(state, []);
      const facing = spinFacing(state.fighters[0]!);
      if (facing) facings.add(facing);
    }
    expect([...facings].sort()).toEqual([-1, 1]);
  });

  it('falls back to an ordinary strike pose and has a sound for every move', () => {
    for (const move of SPECIAL_MOVES) {
      expect(strikePose(move), move).toBeDefined();
      expect(CUE_SOUNDS[`special-${move}`], move).toBeDefined();
      expect(cueForGameEvent({ tick: 1, type: 'HitLanded', attacker: 'P1', target: 'P2', move }), move).not.toBeNull();
      expect(MOVES[move].damage).toBe(SPECIALS[move].damage);
    }
  });

  it('is heard once, when it starts, from two observed states', () => {
    const before = createState({ ids: ['P1', 'P2'], phase: 'fighting', specials: { P1: 'whistle' } });
    const started = step(before, [{ playerId: 'P1', moveX: 0, moveY: 0, jump: true, kick: true }]);
    expect(fighterCues(before, started)).toContain('special-whistle');
    expect(fighterCues(started, step(started, []))).not.toContain('special-whistle');
  });
});
