import { describe, expect, it } from 'vitest';
import { LOOK_IDS } from '../src/game/session/playerIdentity';
import {
  costumeCrowdSetups, costumeDuelSetups, measureCostumes, mergeCostumes, type CostumeBalance, type CostumeSetup,
} from './costumeBalance';

/**
 * Guard against a dominating costume (its type and its special move together),
 * on a sample small enough for CI. The full measurement is in
 * `docs/SPECIAL_MOVES.md`. Matches are deterministic, so this cannot flake.
 */
async function measure(setups: readonly CostumeSetup[]): Promise<CostumeBalance> {
  const parts: CostumeBalance[] = [];
  // Slices let the test worker answer the runner.
  for (let start = 0; start < setups.length; start += 8) {
    parts.push(measureCostumes(setups.slice(start, start + 8)));
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  return mergeCostumes(parts);
}

const share = (balance: CostumeBalance) =>
  LOOK_IDS.map(id => [id, balance.byLook[id].wins / balance.byLook[id].entries] as const);

describe('costume balance in bot matches', () => {
  it('lets no costume dominate a crowd of eight, and every special move lands', { timeout: 420_000 }, async () => {
    // Every mode on the station; an even share of wins is 12.5 %.
    const balance = await measure(costumeCrowdSetups(1, [undefined]));
    for (const [id, wins] of share(balance)) {
      expect(wins, id).toBeGreaterThan(0.04);
      expect(wins, id).toBeLessThan(0.25);
      expect(balance.byLook[id].specialHits, id).toBeGreaterThan(0);
    }
  });

  it('lets no costume dominate one against one', { timeout: 420_000 }, async () => {
    const balance = await measure(costumeDuelSetups(1, [undefined]));
    for (const [id, wins] of share(balance)) {
      expect(wins, id).toBeGreaterThan(0.28);
      expect(wins, id).toBeLessThan(0.72);
    }
  });
});
