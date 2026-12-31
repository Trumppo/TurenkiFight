import { describe, expect, it } from 'vitest';
import { COUNTDOWN_TICKS, createState, step } from '../src/game/simulation/step';
import type { CampaignMatch } from '../src/game/simulation/campaign';
import type { GameState } from '../src/game/simulation/types';
import { CampaignManager, newCampaignId, outcomeText } from '../src/game/presentation/campaignPanel';

/** The first stage's match ended by the rules on its last tick, won by P1's score. */
function won(match: CampaignMatch): GameState {
  const state = createState({ ...match.setup, phase: 'fighting' });
  state.tick = COUNTDOWN_TICKS + state.remainingTicks - 1;
  state.remainingTicks = 1;
  state.fighters[0]!.score = 100;
  return step(state, []);
}

const manager = () => {
  let drawn = 0;
  return new CampaignManager(() => `campaign-${++drawn}`);
};

describe('the local campaign manager', () => {
  it('records a result against the value it holds now, once', () => {
    const local = manager();
    local.begin();
    const match = local.start()!;
    const report = { ticket: match.ticket, finished: won(match) };
    expect(local.record(report)).toMatchObject({ applied: true, outcome: 'win' });
    const after = local.campaign!;
    expect(after.stage).toBe(1);
    // The same callback again: nothing is being played.
    expect(local.record(report)).toBeNull();
    expect(local.campaign).toBe(after);
    // And again while the next match runs: the reducer refuses it.
    local.start();
    const running = local.campaign;
    expect(local.record(report)).toMatchObject({ applied: false, reason: 'stale-version' });
    expect(local.campaign).toBe(running);
  });

  it('gives every campaign its own identity, so an old one cannot touch the new', () => {
    const local = manager();
    const first = local.begin();
    const old = local.start()!;
    const report = { ticket: old.ticket, finished: won(old) };
    local.end();
    expect(local.campaign).toBeNull();
    expect(local.start()).toBeNull();
    expect(local.record(report)).toBeNull();

    const second = local.begin();
    expect([second.campaignId, second.generation]).not.toEqual([first.campaignId, first.generation]);
    local.start();
    const running = local.campaign;
    expect(local.record(report)).toMatchObject({ applied: false, reason: 'wrong-campaign' });
    expect(local.campaign).toBe(running);
  });

  it('tells campaigns apart by generation even if an id repeats', () => {
    const local = new CampaignManager(() => 'same');
    local.begin();
    const old = local.start()!;
    local.begin();
    local.start();
    expect(local.record({ ticket: old.ticket, finished: won(old) }))
      .toMatchObject({ applied: false, reason: 'wrong-generation' });
  });

  it('takes no result for a match that was left, also before the next one starts', () => {
    const local = manager();
    local.begin();
    const left = local.start()!;
    local.abandon();
    const kept = local.campaign;
    expect(local.record({ ticket: left.ticket, finished: won(left) })).toBeNull();
    expect(local.campaign).toBe(kept);
    const next = local.start()!;
    expect(next.stageId).toBe('station');
    expect(local.record({ ticket: left.ticket, finished: won(left) })).toMatchObject({ applied: false });
    expect(local.record({ ticket: next.ticket, finished: won(next) })).toMatchObject({ applied: true });
  });

  it('draws a different id each time and words the outcomes', () => {
    expect(new Set(Array.from({ length: 50 }, newCampaignId)).size).toBe(50);
    const local = manager();
    expect(outcomeText(local.begin())).toBe('');
    const match = local.start()!;
    local.record({ ticket: match.ticket, finished: won(match) });
    expect(outcomeText(local.campaign!)).toBe('VOITTO · seuraavaksi vaihe 2/3');
  });
});
