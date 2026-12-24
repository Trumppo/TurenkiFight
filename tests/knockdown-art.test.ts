import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { baseTagFor } from '../src/game/presentation/fighterArt';
import { KNOCKDOWN_FALLBACK_POSE, knockdownProgress, knockdownTag } from '../src/game/presentation/knockdownPose';
import { parseSpriteSheet } from '../src/game/presentation/spriteSheet';
import { KNOCKDOWN_TICKS } from '../src/game/simulation/step';

const sheet = parseSpriteSheet(JSON.parse(readFileSync(new URL('../public/assets/fighters/p1.json', import.meta.url), 'utf8')));
const tags = ['knockdown', 'down', 'getup'] as const;

describe('knockdown art', () => {
  it('has P1 frames under the contract tags and a head for the stars', () => {
    for (const tag of tags) expect(sheet.tags.get(tag)?.length, tag).toBeGreaterThan(0);
    expect(sheet.slices.get('down-head')).toMatchObject({ x: 43, y: 93 });
  });

  it('falls back like the contract does when a sheet lacks the tags', () => {
    for (const tag of tags) expect(baseTagFor(tag), tag).toBe(KNOCKDOWN_FALLBACK_POSE[tag]);
  });

  it('runs the fall and the get-up from the state, and waits for the floor', () => {
    const at = (downTicks: number, z = 0) => ({ downTicks, z });
    // Still in the air: not on the floor yet, however long it takes.
    expect(knockdownProgress(at(KNOCKDOWN_TICKS, 20))).toBe(0);
    for (const tag of ['knockdown', 'getup'] as const) {
      const seen = Array.from({ length: KNOCKDOWN_TICKS }, (_, i) => at(KNOCKDOWN_TICKS - i))
        .filter(fighter => knockdownTag(fighter) === tag).map(knockdownProgress);
      expect(Math.min(...seen), tag).toBeGreaterThanOrEqual(0);
      expect(Math.max(...seen), tag).toBeLessThan(1);
      expect([...seen].sort((a, b) => a - b), tag).toEqual(seen);
    }
  });
});
