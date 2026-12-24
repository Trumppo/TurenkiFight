import { describe, expect, it } from 'vitest';
import { ARCHETYPE_IDS } from '../src/game/simulation/archetypes';
import { crowdSetups, duelSetups, freeForAllSetups, measureBalance, type Balance, type BalanceSetup } from './archetypeBalance';

/**
 * Guard against a dominating fighter type, on a sample small enough for CI. The
 * full measurement is in `docs/FIGHTER_ARCHETYPES.md`; the bounds here are wide
 * because the sample is small. Matches are deterministic, so this cannot flake.
 */
describe('fighter type balance in bot matches', () => {
  /** Runs in slices so the test worker can still answer the runner. */
  async function measure(setups: readonly BalanceSetup[]): Promise<Balance[]> {
    const parts: Balance[] = [];
    for (let start = 0; start < setups.length; start += 12) {
      parts.push(measureBalance(setups.slice(start, start + 12)));
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    return parts;
  }
  const wins = (parts: readonly Balance[], id: (typeof ARCHETYPE_IDS)[number]) =>
    parts.reduce((sum, part) => sum + part.byType[id].wins, 0);

  it('gives no type much more or less than a quarter of four-player wins', { timeout: 180_000 }, async () => {
    const setups = freeForAllSetups(1, [undefined, 'kkauppa']);
    const parts = await measure(setups);
    for (const id of ARCHETYPE_IDS) {
      const share = wins(parts, id) / setups.length;
      expect(share, `${id} ${share}`).toBeGreaterThan(0.17);
      expect(share, `${id} ${share}`).toBeLessThan(0.33);
    }
  });

  it('gives no type much more or less than a quarter of eight-player wins', { timeout: 180_000 }, async () => {
    const setups = crowdSetups(1, [undefined, 'kkauppa']);
    const parts = await measure(setups);
    for (const id of ARCHETYPE_IDS) {
      const share = wins(parts, id) / setups.length;
      expect(share, `${id} ${share}`).toBeGreaterThan(0.15);
      expect(share, `${id} ${share}`).toBeLessThan(0.35);
    }
  });

  it('keeps every type near even in one-on-one matches', { timeout: 180_000 }, async () => {
    const won = new Map(ARCHETYPE_IDS.map(id => [id, 0]));
    const played = new Map(ARCHETYPE_IDS.map(id => [id, 0]));
    for (const [index, a] of ARCHETYPE_IDS.entries()) {
      for (const b of ARCHETYPE_IDS.slice(index + 1)) {
        const parts = await measure(duelSetups(a, b, 1));
        for (const id of [a, b]) {
          won.set(id, won.get(id)! + wins(parts, id));
          played.set(id, played.get(id)! + wins(parts, a) + wins(parts, b));
        }
      }
    }
    for (const id of ARCHETYPE_IDS) {
      const share = won.get(id)! / played.get(id)!;
      expect(share, `${id} ${share}`).toBeGreaterThan(0.38);
      expect(share, `${id} ${share}`).toBeLessThan(0.62);
    }
  });
});
