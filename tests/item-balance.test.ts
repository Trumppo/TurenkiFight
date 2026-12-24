import { describe, expect, it } from 'vitest';
import { ITEM_KINDS } from '../src/game/simulation/items';
import type { ObjectKind } from '../src/game/simulation/types';
import { itemSetups, measureItem, type ItemStrength } from './itemBalance';

/**
 * Guard against a dominating item, on a sample small enough for CI. The full
 * measurement is in `docs/ITEM_RULES.md`. One side of each one-on-one bot match
 * always has the item and the other never does, far more than a match offers.
 * Matches are deterministic, so this cannot flake.
 */
describe('item strength in bot matches', () => {
  it('makes no item much stronger than the racket, and none hopeless to throw away', { timeout: 180_000 }, async () => {
    const share = new Map<ObjectKind, number>();
    for (const kind of ITEM_KINDS) {
      const setups = itemSetups(3);
      const total: ItemStrength = { matches: 0, wins: 0, losses: 0, dealt: 0, taken: 0 };
      // Slices let the test worker answer the runner.
      for (let start = 0; start < setups.length; start += 12) {
        const part = measureItem(kind, setups.slice(start, start + 12));
        for (const key of Object.keys(total) as (keyof ItemStrength)[]) total[key] += part[key];
        await new Promise(resolve => setTimeout(resolve, 0));
      }
      share.set(kind, total.wins / (total.wins + total.losses));
    }
    for (const kind of ITEM_KINDS) {
      expect(share.get(kind), kind).toBeLessThan(0.75);
      expect(share.get(kind), kind).toBeLessThanOrEqual(share.get('racket')! + 0.08);
    }
    // The bottle is the weakest thing to have for ever; no new item is worse.
    for (const kind of ['umbrella', 'broom', 'chair', 'crate'] as const) {
      expect(share.get(kind), kind).toBeGreaterThan(share.get('bottle')!);
    }
  });
});
