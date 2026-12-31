import { describe, expect, it, vi } from 'vitest';
import { botInputs, matchBotSeed } from '../src/game/input/botPolicy';
import {
  CAMPAIGN_STAGES, campaignCompleted, campaignMatch, newCampaign, recordCampaignMatch, startCampaignMatch,
  type CampaignMatch, type CampaignRejection, type CampaignReport, type CampaignStage, type CampaignState,
} from '../src/game/simulation/campaign';
import { COUNTDOWN_TICKS, MATCH_DURATION_MINUTES, createState, matchDurationTicks, step } from '../src/game/simulation/step';
import type { GameState } from '../src/game/simulation/types';

type Wanted = 'win' | 'loss' | 'draw';

const IDENTITY = { campaignId: 'test', generation: 0 };
const fresh = (stages?: readonly CampaignStage[]): CampaignState => newCampaign(IDENTITY, stages);
const roundTrip = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** The campaign with a match running, and that match. */
function begin(campaign: CampaignState): { campaign: CampaignState; match: CampaignMatch } {
  const started = startCampaignMatch(campaign, campaign);
  expect(started.applied).toBe(true);
  return { campaign: started.campaign, match: campaignMatch(started.campaign)! };
}

/** The match one tick before its clock runs out, so `step` itself ends and judges it. */
function lastTick(match: CampaignMatch): GameState {
  const state = createState({ ...match.setup, phase: 'fighting' });
  // As after the countdown and all but one tick of the fight.
  state.tick = COUNTDOWN_TICKS + state.remainingTicks - 1;
  state.remainingTicks = 1;
  return state;
}

const end = (state: GameState): GameState => step(state, []);

/** A match that the rules end as a win, a loss or a draw. */
function result(match: CampaignMatch, wanted: Wanted): GameState {
  const state = lastTick(match);
  const [player, first] = state.fighters;
  switch (match.setup.mode) {
    case 'wave':
      if (wanted === 'win') {
        state.wave!.index = 2;
        for (const enemy of state.fighters.slice(1)) Object.assign(enemy, { eliminated: true, health: 0 });
      }
      break;
    case 'last-man-standing':
      if (wanted === 'win') for (const bot of state.fighters.slice(1)) Object.assign(bot, { eliminated: true, health: 0 });
      if (wanted === 'loss') {
        Object.assign(player!, { eliminated: true, health: 0 });
        first!.health = 40;
      }
      break;
    default:
      if (wanted === 'win') player!.score = 100;
      if (wanted === 'loss') first!.score = 100;
  }
  return end(state);
}

const report = (match: CampaignMatch, finished: GameState): CampaignReport => ({ ticket: match.ticket, finished });

/** A match set up differently from the stage, played to the end of its own clock. */
const otherMatch = (match: CampaignMatch, change: Partial<CampaignMatch['setup']>): GameState =>
  result({ ...match, setup: { ...match.setup, ...change } }, 'win');

/** Starts and finishes one match; the result must be applied. */
function record(before: CampaignState, wanted: Wanted) {
  const { campaign, match } = begin(before);
  const recorded = recordCampaignMatch(campaign, report(match, result(match, wanted)));
  if (!recorded.applied) throw new Error(`refused: ${recorded.reason}`);
  return recorded;
}

/** The campaign with the stages before `index` won. */
function atStage(index: number): CampaignState {
  let campaign = fresh();
  for (let i = 0; i < index; i++) campaign = record(campaign, 'win').campaign;
  return campaign;
}

/** The report is refused for this reason and the very same campaign value comes back. */
function expectRefused(campaign: CampaignState, sent: CampaignReport, reason: CampaignRejection, label?: string): void {
  const before = JSON.stringify([campaign, sent]);
  const refused = recordCampaignMatch(campaign, sent);
  expect(refused, label).toEqual({ applied: false, campaign, reason });
  expect(refused.campaign).toBe(campaign);
  expect(JSON.stringify([campaign, sent])).toBe(before);
}

describe('campaign stages', () => {
  it('proposes three matches on existing modes and arenas', () => {
    expect(CAMPAIGN_STAGES.map(s => [s.mode, s.arena ?? 'station', s.bots])).toEqual([
      ['score-brawl', 'station', 2], ['last-man-standing', 'mesku', 2], ['wave', 'koulu', 2],
    ]);
  });

  it('gives createState a playable setup for every stage', () => {
    for (let index = 0; index < CAMPAIGN_STAGES.length; index++) {
      const { match } = begin(atStage(index));
      expect(match.botIds).toEqual(['P2', 'P3']);
      expect(() => createState(match.setup)).not.toThrow();
    }
    const wave = createState(begin(atStage(2)).match.setup);
    expect(wave.fighters.map(f => f.team)).toEqual(['players', 'enemies', 'enemies']);
    expect(wave.arena).toBe('koulu');
  });

  it('takes stages as data and refuses unplayable ones', () => {
    const only: CampaignStage = { id: 'a', mode: 'deathmatch', arena: 'kkauppa', bots: 1, botDifficulty: 'easy' };
    expect(begin(fresh([only])).match.setup).toMatchObject({ mode: 'deathmatch', arena: 'kkauppa', botDifficulty: 'easy' });
    expect(() => fresh([])).toThrow();
    expect(() => fresh([only, only])).toThrow();
    for (const bad of [{ bots: 0 }, { bots: 8 }, { bots: 1.5 }, { mode: 'tag' }, { arena: 'moon' }, { durationMinutes: 9 }]) {
      expect(() => fresh([{ ...only, ...bad } as CampaignStage]), JSON.stringify(bad)).toThrow();
    }
  });

  it('needs an identity from the caller', () => {
    expect(fresh()).toMatchObject({ campaignId: 'test', generation: 0, version: 0, attempts: 0, activeAttempt: null });
    for (const bad of [{ campaignId: '' }, { campaignId: 7 }, { generation: -1 }, { generation: 0.5 }, { generation: NaN }]) {
      expect(() => newCampaign({ ...IDENTITY, ...bad } as typeof IDENTITY), JSON.stringify(bad)).toThrow();
    }
  });
});

describe('campaign progression', () => {
  it('advances only on a win, on every stage', () => {
    for (let index = 0; index < CAMPAIGN_STAGES.length; index++) {
      const won = record(atStage(index), 'win');
      expect(won.outcome, `stage ${index}`).toBe('win');
      expect(won.campaign).toMatchObject({ stage: index + 1, retries: 0, activeAttempt: null });
      const lost = record(atStage(index), 'loss');
      expect(lost.outcome, `stage ${index}`).toBe('loss');
      expect(lost.campaign).toMatchObject({ stage: index, retries: 1, activeAttempt: null });
      expect(lost.campaign.results.at(-1))
        .toEqual({ attempt: index + 1, stageId: CAMPAIGN_STAGES[index]!.id, outcome: 'loss' });
      expect(lost.campaign.version).toBe(2 * (index + 1));
    }
  });

  it('retries the same stage after a draw and counts the retries', () => {
    for (const index of [0, 1]) {
      const first = record(atStage(index), 'draw');
      expect(first.outcome).toBe('draw');
      const second = record(first.campaign, 'draw').campaign;
      expect(second).toMatchObject({ stage: index, retries: 2, attempts: index + 2 });
      const retry = begin(second).match;
      expect(retry.setup).toEqual(begin(atStage(index)).match.setup);
      expect(retry.ticket.attempt).toBe(index + 3);
      expect(record(second, 'win').campaign).toMatchObject({ stage: index + 1, retries: 0 });
    }
  });

  it('is decided by a won last stage', () => {
    const campaign = atStage(3);
    expect(campaignCompleted(campaign)).toBe(true);
    expect(campaignCompleted(atStage(2))).toBe(false);
    expect(campaignMatch(campaign)).toBeNull();
    expect(startCampaignMatch(campaign, campaign)).toEqual({ applied: false, campaign, reason: 'completed' });
    const last = begin(atStage(2)).match;
    expectRefused(campaign, report(last, result(last, 'win')), 'stale-version');
    const forged = { ...last.ticket, version: campaign.version };
    expectRefused(campaign, { ticket: forged, finished: result(last, 'win') }, 'wrong-attempt');
  });

  it('counts a wave that ran out of time as a loss, whatever the score', () => {
    const { campaign, match } = begin(atStage(2));
    const state = lastTick(match);
    state.fighters[0]!.score = 9000;
    expect(recordCampaignMatch(campaign, report(match, end(state)))).toMatchObject({ applied: true, outcome: 'loss' });
  });

  it('wins a wave cleared long before the clock runs out', () => {
    const { campaign, match } = begin(atStage(2));
    let state = createState(match.setup);
    for (let i = 0; i < COUNTDOWN_TICKS + 600; i++) state = step(state, []);
    state.wave!.index = 2;
    for (const enemy of state.fighters.slice(1)) Object.assign(enemy, { eliminated: true, health: 0 });
    const finished = end(state);
    expect(finished.remainingTicks).toBeGreaterThan(6000);
    expect(recordCampaignMatch(campaign, report(match, finished))).toMatchObject({ applied: true, outcome: 'win' });
  });

  it('keeps the mode rule of a draw when the player is out and the bots tie on time', () => {
    const { campaign, match } = begin(atStage(1));
    const state = lastTick(match);
    Object.assign(state.fighters[0]!, { eliminated: true, health: 0 });
    expect(recordCampaignMatch(campaign, report(match, end(state)))).toMatchObject({ applied: true, outcome: 'draw' });
  });

  it('judges a finished match that has ticked on from the events collected', () => {
    const { campaign, match } = begin(fresh());
    const finished = result(match, 'win');
    const later = step(finished, []);
    expect(later.events).toEqual([]);
    expectRefused(campaign, report(match, later), 'not-ended');
    expect(recordCampaignMatch(campaign, { ...report(match, later), events: finished.events }))
      .toMatchObject({ applied: true, outcome: 'win' });
  });
});

describe('campaign reducer is a pure function of its arguments', () => {
  it('gives the same successor for the same value and report, however often', () => {
    const { campaign, match } = begin(atStage(1));
    const sent = report(match, result(match, 'win'));
    const before = JSON.stringify([campaign, sent]);
    const first = recordCampaignMatch(campaign, sent);
    const again = recordCampaignMatch(campaign, sent);
    expect(first).toMatchObject({ applied: true, outcome: 'win' });
    expect(again).toEqual(first);
    expect(JSON.stringify([campaign, sent])).toBe(before);
    expect(startCampaignMatch(atStage(1), atStage(1))).toEqual(startCampaignMatch(atStage(1), atStage(1)));
    expect(campaignMatch(campaign)).toEqual(match);
  });

  it('works the same on values that went through JSON', () => {
    let direct = fresh();
    let restored = roundTrip(direct);
    expect(restored).toEqual(direct);
    for (const wanted of ['loss', 'win', 'win', 'win'] as const) {
      const a = begin(direct);
      const b = begin(roundTrip(restored));
      expect(b).toEqual(a);
      const sent = report(a.match, result(a.match, wanted));
      const next = recordCampaignMatch(a.campaign, sent);
      expect(recordCampaignMatch(roundTrip(b.campaign), roundTrip(sent))).toEqual(next);
      direct = next.campaign;
      restored = roundTrip(next.campaign);
      expect(restored).toEqual(direct);
    }
    expect(campaignCompleted(restored)).toBe(true);
  });

  it('needs nothing remembered in the module that started the match', async () => {
    const { campaign, match } = begin(fresh());
    const sent = report(match, result(match, 'win'));
    const stored = JSON.stringify({ campaign, sent });
    vi.resetModules();
    const other = await import('../src/game/simulation/campaign');
    expect(other.recordCampaignMatch).not.toBe(recordCampaignMatch);
    const loaded = JSON.parse(stored) as { campaign: CampaignState; sent: CampaignReport };
    expect(other.recordCampaignMatch(loaded.campaign, loaded.sent)).toEqual(recordCampaignMatch(campaign, sent));
    expect(other.campaignMatch(loaded.campaign)).toEqual(match);
  });
});

describe('campaign refuses results that are not for its running attempt', () => {
  it('refuses the same report against the campaign it has been applied to', () => {
    const { campaign, match } = begin(fresh());
    const won = result(match, 'win');
    const current = recordCampaignMatch(campaign, report(match, won)).campaign;
    expect(current.stage).toBe(1);
    for (const finished of [won, result(match, 'win'), result(match, 'loss')]) {
      expectRefused(current, report(match, finished), 'stale-version');
    }
  });

  it('keeps the current campaign when a late callback reports against it', () => {
    let current = fresh();
    const played = begin(current);
    const sent = report(played.match, result(played.match, 'loss'));
    current = played.campaign;
    // The callback takes the campaign held when it runs, not one it captured.
    const callback = () => {
      const recorded = recordCampaignMatch(current, sent);
      current = recorded.campaign;
      return recorded.applied;
    };
    expect(callback()).toBe(true);
    current = record(current, 'win').campaign;
    current = record(current, 'win').campaign;
    const newest = current;
    expect(callback()).toBe(false);
    expect(current).toBe(newest);
    expect(current).toMatchObject({ stage: 2, retries: 0, attempts: 3 });
    expect(record(current, 'win').campaign.stage).toBe(3);
  });

  it('refuses the result of an abandoned attempt, in either order', () => {
    const first = begin(fresh());
    const second = begin(first.campaign);
    const old = report(first.match, result(first.match, 'win'));
    expectRefused(second.campaign, old, 'stale-version');
    const forged = { ...old, ticket: { ...first.match.ticket, version: second.campaign.version } };
    expectRefused(second.campaign, forged, 'wrong-attempt');
    const next = recordCampaignMatch(second.campaign, report(second.match, result(second.match, 'loss'))).campaign;
    expect(next).toMatchObject({ stage: 0, attempts: 2 });
    expectRefused(next, old, 'stale-version');
    // A report that runs ahead of the campaign held is no better.
    expectRefused(first.campaign, report(second.match, result(second.match, 'win')), 'stale-version');
  });

  it('refuses a start that is repeated or for another campaign', () => {
    const campaign = fresh();
    const started = startCampaignMatch(campaign, campaign).campaign;
    for (const [seen, reason] of [
      [campaign, 'stale-version'],
      [{ ...started, campaignId: 'other' }, 'wrong-campaign'],
      [{ ...started, generation: 1 }, 'wrong-generation'],
    ] as const) {
      const refused = startCampaignMatch(started, seen);
      expect(refused).toEqual({ applied: false, campaign: started, reason });
      expect(refused.campaign).toBe(started);
    }
  });

  it('keeps campaigns with different identities apart', () => {
    const one = begin(newCampaign({ campaignId: 'one', generation: 0 }));
    const two = begin(newCampaign({ campaignId: 'two', generation: 0 }));
    const restarted = begin(newCampaign({ campaignId: 'one', generation: 1 }));
    const sent = report(one.match, result(one.match, 'win'));
    expectRefused(two.campaign, sent, 'wrong-campaign');
    expectRefused(restarted.campaign, sent, 'wrong-generation');
    expect(recordCampaignMatch(one.campaign, sent).applied).toBe(true);
  });

  it('cannot tell apart two campaigns that the caller gave the same identity', () => {
    const one = begin(fresh());
    const two = begin(fresh());
    expect(recordCampaignMatch(two.campaign, report(one.match, result(one.match, 'win'))).applied).toBe(true);
  });

  it('refuses a match of another stage', () => {
    const later = begin(atStage(1)).match;
    const { campaign, match } = begin(fresh());
    expectRefused(campaign, report(later, result(later, 'win')), 'stale-version');
    expectRefused(campaign, report(match, result(later, 'win')), 'setup-mismatch');
  });

  it('refuses a match that has not ended, and can still record it afterwards', () => {
    const { campaign, match } = begin(fresh());
    expectRefused(campaign, report(match, createState(match.setup)), 'not-ended');
    expectRefused(campaign, report(match, lastTick(match)), 'not-ended');
    expect(recordCampaignMatch(campaign, report(match, result(match, 'win'))).applied).toBe(true);
  });

  it('refuses a match set up differently from the stage', () => {
    const { campaign, match } = begin(atStage(2));
    const changes: Partial<CampaignMatch['setup']>[] = [
      { ids: ['P1', 'P2'], teams: { P1: 'players', P2: 'enemies' } },
      { teams: { P1: 'players', P2: 'players', P3: 'enemies' } },
      { arena: 'mesku' }, { botDifficulty: 'easy' }, { items: false }, { hazards: false },
    ];
    for (const change of changes) {
      expectRefused(campaign, report(match, otherMatch(match, change)), 'setup-mismatch', JSON.stringify(change));
    }
  });

  it('refuses a match played with another length on every stage', () => {
    for (let index = 0; index < CAMPAIGN_STAGES.length; index++) {
      const { campaign, match } = begin(atStage(index));
      for (const durationMinutes of [1, 3] as const) {
        expectRefused(campaign, report(match, otherMatch(match, { durationMinutes })), 'clock-mismatch',
          `stage ${index}, ${durationMinutes} min`);
      }
      // Two minutes spelled out is the stage's own length.
      expect(recordCampaignMatch(campaign, report(match, otherMatch(match, { durationMinutes: 2 }))))
        .toMatchObject({ applied: true, outcome: 'win' });
    }
    const { campaign, match } = begin(fresh([{ ...CAMPAIGN_STAGES[0]!, durationMinutes: 1 }]));
    expectRefused(campaign, report(match, otherMatch(match, { durationMinutes: undefined })), 'clock-mismatch');
    expect(recordCampaignMatch(campaign, report(match, result(match, 'win'))).applied).toBe(true);
  });

  it('refuses a match that skipped the countdown', () => {
    const { campaign, match } = begin(fresh());
    const state = createState({ ...match.setup, phase: 'fighting' });
    state.remainingTicks = 1;
    state.fighters[0]!.score = 100;
    expectRefused(campaign, report(match, end(state)), 'clock-mismatch');
  });

  it('refuses a ticket with any field rewritten', () => {
    const { campaign, match } = begin(fresh());
    const finished = result(match, 'win');
    for (const [change, reason] of [
      [{ campaignId: 'other' }, 'wrong-campaign'], [{ generation: 1 }, 'wrong-generation'],
      [{ version: 0 }, 'stale-version'], [{ version: 2 }, 'stale-version'], [{ attempt: 2 }, 'wrong-attempt'],
    ] as const) {
      expectRefused(campaign, { ticket: { ...match.ticket, ...change }, finished }, reason, JSON.stringify(change));
    }
  });
});

describe('campaign values cannot be changed', () => {
  const full = (): CampaignStage =>
    ({ id: 'a', mode: 'deathmatch', arena: 'kkauppa', bots: 1, durationMinutes: 1, botDifficulty: 'easy' });

  it('keeps its own copy of the stage definitions', () => {
    const stage = full();
    const source = [stage];
    const { campaign, match } = begin(fresh(source));
    const before = structuredClone([campaign, match]);
    Object.assign(stage, { id: 'b', mode: 'wave', arena: 'mesku', bots: 7, durationMinutes: 3, botDifficulty: 'hard' });
    source.push(full());
    source.shift();
    expect([campaign, campaignMatch(campaign)]).toEqual(before);
    expect(campaign.stages).toEqual([full()]);
  });

  it('is frozen all the way down, the default stages and restored values included', () => {
    const { campaign, match } = begin(atStage(2));
    const lost = record(campaign, 'loss').campaign;
    const restored = begin(roundTrip(lost)).campaign;
    const values: object[] = [
      CAMPAIGN_STAGES, ...CAMPAIGN_STAGES, fresh([full()]).stages[0]!,
      fresh(), campaign, campaign.stages, ...campaign.stages, campaign.results, ...campaign.results,
      lost, restored, restored.stages, ...restored.stages, restored.results, ...restored.results,
      match, match.ticket, match.setup, match.setup.ids!, match.setup.teams!, match.botIds,
    ];
    for (const value of values) expect(Object.isFrozen(value), JSON.stringify(value)).toBe(true);
    expect(() => Object.assign(campaign.stages[0]!, { mode: 'wave' })).toThrow(TypeError);
    expect(() => (CAMPAIGN_STAGES as CampaignStage[]).pop()).toThrow(TypeError);
    expect(() => match.setup.ids!.push('P4')).toThrow(TypeError);
  });

  it('drops fields it does not know and refuses values it could not check', () => {
    const extra = { ...full(), nested: { a: 1 } };
    expect(fresh([extra]).stages[0]).toEqual(full());
    for (const bad of [{ id: ['a'] }, { id: '' }, { arena: ['mesku'] }, { arena: '' }, { durationMinutes: 0 },
      { botDifficulty: 'normal' }, { botDifficulty: '' }]) {
      expect(() => fresh([{ ...full(), ...bad } as unknown as CampaignStage]), JSON.stringify(bad)).toThrow();
    }
  });
});

describe('campaign played by bots', () => {
  const LIMIT = COUNTDOWN_TICKS + matchDurationTicks(Math.max(...MATCH_DURATION_MINUTES));

  /** The whole match with a bot in the player's slot too, standing in for a human. */
  function play(match: CampaignMatch, seed: number): GameState {
    const ids = match.setup.ids!;
    let state = createState(match.setup);
    for (let tick = 0; tick < LIMIT && state.phase !== 'results'; tick++) {
      state = step(state, botInputs(state, ids, matchBotSeed(seed, match.ticket.attempt)));
    }
    return state;
  }

  it('plays each of the three stages to a result that the campaign accepts', () => {
    for (let index = 0; index < CAMPAIGN_STAGES.length; index++) {
      const { campaign, match } = begin(atStage(index));
      const finished = play(match, 1);
      expect(finished.phase, match.stageId).toBe('results');
      const recorded = recordCampaignMatch(campaign, report(match, finished));
      expect(recorded.applied, match.stageId).toBe(true);
      if (recorded.applied) {
        expect(recorded.campaign.stage, match.stageId).toBe(index + (recorded.outcome === 'win' ? 1 : 0));
      }
      expect(recordCampaignMatch(roundTrip(campaign), roundTrip(report(match, play(match, 1))))).toEqual(recorded);
      // The clock check holds for real matches: another length is refused.
      const short = play({ ...match, setup: { ...match.setup, durationMinutes: 1 } }, 1);
      expectRefused(campaign, report(match, short), 'clock-mismatch', match.stageId);
    }
  }, 60_000);
});
