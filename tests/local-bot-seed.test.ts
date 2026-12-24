import { describe, expect, it } from 'vitest';
import { botPersonality } from '../src/game/input/botPolicy';
import { localBotSeed } from '../src/game/presentation/localBotSeed';
import { createState } from '../src/game/simulation/step';

describe('local bot seed', () => {
  it('is drawn anew for every match', () => {
    const draws = [0, 0.5, 0.999999];
    let next = 0;
    const seeds = draws.map(() => localBotSeed('', () => draws[next++]!));
    expect(seeds).toEqual([0, 0x80000000, 4294963001]);
    for (const seed of seeds) expect(Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff).toBe(true);
  });

  it('can be pinned with ?botSeed= for tests and for replaying a match', () => {
    const never = (): number => { throw new Error('a pinned seed must not be drawn'); };
    expect(localBotSeed('?botSeed=24301', never)).toBe(24301);
    expect(localBotSeed('?arena=mesku&botSeed=0', never)).toBe(0);
    expect(localBotSeed('?botSeed=4294967295', never)).toBe(0xffffffff);
  });

  it('draws when the pinned value is not a 32-bit unsigned integer', () => {
    for (const value of ['', 'x', '-1', '1.5', '4294967296', '1e3']) {
      expect(localBotSeed(`?botSeed=${value}`, () => 0.5), value).toBe(0x80000000);
    }
  });

  it('gives the only bot of a two-player match every personality over matches', () => {
    const state = createState(['P1', 'P2'], 'fighting');
    let next = 0;
    const seen = new Set(Array.from({ length: 50 }, () =>
      botPersonality(state, 'P2', localBotSeed('', () => (++next * 0.618034) % 1))));
    expect(seen.size).toBe(5);
  });
});
