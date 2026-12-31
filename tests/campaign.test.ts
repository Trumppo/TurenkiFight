import { describe, expect, it } from 'vitest';
import { botInputs, matchBotSeed } from '../src/game/input/botPolicy';
import {
  CAMPAIGN_STAGES, campaignCompleted, campaignMatch, newCampaign, recordCampaignMatch,
  type CampaignMatch, type CampaignStage, type CampaignState,
} from '../src/game/simulation/campaign';
import { COUNTDOWN_TICKS, MATCH_DURATION_MINUTES, createState, matchDurationTicks, step } from '../src/game/simulation/step';
import type { GameState } from '../src/game/simulation/types';

/** The match one tick before its clock runs out, so `step` itself ends and judges it. */
function lastTick(match: CampaignMatch): GameState {
  const state = createState({ ...match.setup, phase: 'fighting' });
  // As after the countdown and all but one tick of the fight.
  state.tick = COUNTDOWN_TICKS + state.remainingTicks - 1;
  state.remainingTicks = 1;
  return state;
}

/** A match set up differently from the token, played to the end of its own clock. */
const otherMatch = (match: CampaignMatch, change: Partial<CampaignMatch['setup']>): GameState =>
  result({ ...match, setup: { ...match.setup, ...change } }, 'win');

const end = (state: GameState): GameState => step(state, []);

/** A match of the current stage that the rules end as a win, a loss or a draw. */
function result(match: CampaignMatch, wanted: 'win' | 'loss' | 'draw'): GameState {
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

function record(campaign: CampaignState, wanted: 'win' | 'loss' | 'draw') {
  const match = campaignMatch(campaign)!;
  return recordCampaignMatch(campaign, match, result(match, wanted));
}

/** The campaign with the stages before `index` won. */
function atStage(index: number): CampaignState {
  let campaign = newCampaign();
  for (let i = 0; i < index; i++) campaign = record(campaign, 'win').campaign;
  return campaign;
}

describe('campaign stages', () => {
  it('proposes three matches on existing modes and arenas', () => {
    expect(CAMPAIGN_STAGES.map(s => [s.mode, s.arena ?? 'station', s.bots])).toEqual([
      ['score-brawl', 'station', 2], ['last-man-standing', 'mesku', 2], ['wave', 'koulu', 2],
    ]);
  });

  it('gives createState a playable setup for every stage', () => {
    for (let index = 0; index < CAMPAIGN_STAGES.length; index++) {
      const match = campaignMatch(atStage(index))!;
      expect(match.botIds).toEqual(['P2', 'P3']);
      expect(() => createState(match.setup)).not.toThrow();
    }
    const wave = createState(campaignMatch(atStage(2))!.setup);
    expect(wave.fighters.map(f => f.team)).toEqual(['players', 'enemies', 'enemies']);
    expect(wave.arena).toBe('koulu');
  });

  it('takes stages as data and refuses unplayable ones', () => {
    const only: CampaignStage = { id: 'a', mode: 'deathmatch', arena: 'kkauppa', bots: 1, botDifficulty: 'easy' };
    expect(campaignMatch(newCampaign([only]))!.setup).toMatchObject({ mode: 'deathmatch', arena: 'kkauppa', botDifficulty: 'easy' });
    expect(() => newCampaign([])).toThrow();
    expect(() => newCampaign([only, only])).toThrow();
    for (const bad of [{ bots: 0 }, { bots: 8 }, { bots: 1.5 }, { mode: 'tag' }, { arena: 'moon' }, { durationMinutes: 9 }]) {
      expect(() => newCampaign([{ ...only, ...bad } as CampaignStage]), JSON.stringify(bad)).toThrow();
    }
  });
});

describe('campaign progression', () => {
  it('advances only on a win, on every stage', () => {
    for (let index = 0; index < CAMPAIGN_STAGES.length; index++) {
      const campaign = atStage(index);
      const won = record(campaign, 'win');
      expect(won.outcome, `stage ${index}`).toBe('win');
      expect(won.campaign).toMatchObject({ stage: index + 1, retries: 0, played: index + 1 });
      const lost = record(atStage(index), 'loss');
      expect(lost.outcome, `stage ${index}`).toBe('loss');
      expect(lost.campaign).toMatchObject({ stage: index, retries: 1, played: index + 1 });
    }
  });

  it('retries the same stage after a draw and counts the retries', () => {
    for (const index of [0, 1]) {
      const first = record(atStage(index), 'draw');
      expect(first.outcome).toBe('draw');
      const second = record(first.campaign, 'draw').campaign;
      expect(second).toMatchObject({ stage: index, retries: 2 });
      expect(campaignMatch(second)!.setup).toEqual(campaignMatch(atStage(index))!.setup);
      expect(campaignMatch(second)!.number).toBe(index + 3);
      expect(record(second, 'win').campaign).toMatchObject({ stage: index + 1, retries: 0 });
    }
  });

  it('is decided by a won last stage', () => {
    const campaign = atStage(3);
    expect(campaignCompleted(campaign)).toBe(true);
    expect(campaignCompleted(atStage(2))).toBe(false);
    expect(campaignMatch(campaign)).toBeNull();
    const last = campaignMatch(atStage(2))!;
    expect(() => recordCampaignMatch(campaign, last, result(last, 'win'))).toThrow('already completed');
  });

  it('counts a wave that ran out of time as a loss, whatever the score', () => {
    const campaign = atStage(2);
    const match = campaignMatch(campaign)!;
    const state = lastTick(match);
    state.fighters[0]!.score = 9000;
    expect(recordCampaignMatch(campaign, match, end(state)).outcome).toBe('loss');
  });

  it('keeps the mode rule of a draw when the player is out and the bots tie on time', () => {
    const campaign = atStage(1);
    const match = campaignMatch(campaign)!;
    const state = lastTick(match);
    Object.assign(state.fighters[0]!, { eliminated: true, health: 0 });
    expect(recordCampaignMatch(campaign, match, end(state)).outcome).toBe('draw');
  });

  it('judges a finished match that has ticked on from the events collected', () => {
    const campaign = newCampaign();
    const match = campaignMatch(campaign)!;
    const finished = result(match, 'win');
    const later = step(finished, []);
    expect(later.events).toEqual([]);
    expect(() => recordCampaignMatch(campaign, match, later)).toThrow('not ended');
    expect(recordCampaignMatch(campaign, match, later, finished.events).outcome).toBe('win');
  });

  it('is deterministic and mutates nothing', () => {
    const run = () => {
      const campaign = atStage(1);
      const match = campaignMatch(campaign)!;
      const finished = result(match, 'win');
      const before = JSON.stringify([campaign, match, finished]);
      const recorded = recordCampaignMatch(campaign, match, finished);
      expect(JSON.stringify([campaign, match, finished])).toBe(before);
      return recorded;
    };
    expect(run()).toEqual(run());
  });
});

describe('campaign refuses results that are not its own', () => {
  it('records a match once', () => {
    for (const wanted of ['win', 'loss'] as const) {
      const campaign = newCampaign();
      const match = campaignMatch(campaign)!;
      const finished = result(match, 'win');
      const next = recordCampaignMatch(campaign, match, result(match, wanted)).campaign;
      expect(() => recordCampaignMatch(next, match, finished)).toThrow('current campaign match');
    }
  });

  it('refuses the same campaign, token and state reported again', () => {
    const campaign = newCampaign();
    const match = campaignMatch(campaign)!;
    const won = result(match, 'win');
    const current = recordCampaignMatch(campaign, match, won).campaign;
    expect(current.stage).toBe(1);
    for (const finished of [won, result(match, 'win'), result(match, 'loss')]) {
      expect(() => recordCampaignMatch(campaign, match, finished)).toThrow('already recorded');
    }
    // Asking for the old value's match again does not reopen it.
    expect(campaignMatch(campaign)).toBe(match);
    expect(() => recordCampaignMatch(campaign, campaignMatch(campaign)!, won)).toThrow('already recorded');
  });

  it('gives a late callback nothing to put over the current campaign', () => {
    let current = newCampaign();
    const old = current;
    const match = campaignMatch(old)!;
    const finished = result(match, 'loss');
    // What a UI callback holding these three would do, whenever it runs.
    const callback = () => { current = recordCampaignMatch(old, match, finished).campaign; };
    callback();
    current = record(current, 'win').campaign;
    current = record(current, 'win').campaign;
    const newest = current;
    expect(callback).toThrow('already recorded');
    expect(current).toBe(newest);
    expect(current).toMatchObject({ stage: 2, played: 3 });
    expect(record(current, 'win').campaign.stage).toBe(3);
  });

  it('cannot know that the caller abandoned a campaign that has no result yet', () => {
    const abandoned = newCampaign();
    const match = campaignMatch(abandoned)!;
    const current = newCampaign();
    // The caller has to compare: `abandoned !== current`, so this must not be applied.
    expect(recordCampaignMatch(abandoned, match, result(match, 'win')).campaign.stage).toBe(1);
    expect(current).toMatchObject({ stage: 0, played: 0 });
    expect(record(current, 'loss').campaign).toMatchObject({ stage: 0, played: 1 });
  });

  it('does not use the campaign value up on a refused report', () => {
    const campaign = newCampaign();
    const match = campaignMatch(campaign)!;
    expect(() => recordCampaignMatch(campaign, match, createState(match.setup))).toThrow('not ended');
    expect(() => recordCampaignMatch(campaign, { ...match }, result(match, 'win'))).toThrow('current campaign match');
    expect(() => recordCampaignMatch(campaign, match, otherMatch(match, { durationMinutes: 1 }))).toThrow('stage clock');
    expect(recordCampaignMatch(campaign, match, result(match, 'win')).campaign.stage).toBe(1);
  });

  it('refuses a match of another stage', () => {
    const later = campaignMatch(atStage(1))!;
    expect(() => recordCampaignMatch(newCampaign(), later, result(later, 'win'))).toThrow('current campaign match');
    const campaign = newCampaign();
    expect(() => recordCampaignMatch(campaign, campaignMatch(campaign)!, result(later, 'win'))).toThrow('does not fit');
  });

  it('refuses a match that has not ended', () => {
    const campaign = newCampaign();
    const match = campaignMatch(campaign)!;
    expect(() => recordCampaignMatch(campaign, match, createState(match.setup))).toThrow('not ended');
    expect(() => recordCampaignMatch(campaign, match, lastTick(match))).toThrow('not ended');
  });

  it('refuses a match set up differently from the stage', () => {
    const campaign = atStage(2);
    const match = campaignMatch(campaign)!;
    const changes: Partial<CampaignMatch['setup']>[] = [
      { ids: ['P1', 'P2'], teams: { P1: 'players', P2: 'enemies' } },
      { teams: { P1: 'players', P2: 'players', P3: 'enemies' } },
      { arena: 'mesku' }, { botDifficulty: 'easy' }, { items: false }, { hazards: false },
    ];
    for (const change of changes) {
      expect(() => recordCampaignMatch(campaign, match, otherMatch(match, change)), JSON.stringify(change))
        .toThrow('does not fit');
    }
  });

  it('refuses a match played with another length on every stage', () => {
    for (let index = 0; index < CAMPAIGN_STAGES.length; index++) {
      const campaign = atStage(index);
      const match = campaignMatch(campaign)!;
      for (const durationMinutes of [1, 3] as const) {
        expect(() => recordCampaignMatch(campaign, match, otherMatch(match, { durationMinutes })),
          `stage ${index}, ${durationMinutes} min`).toThrow('stage clock');
      }
      // Two minutes spelled out is the stage's own length.
      expect(recordCampaignMatch(campaign, match, otherMatch(match, { durationMinutes: 2 })).outcome).toBe('win');
    }
    const short = newCampaign([{ ...CAMPAIGN_STAGES[0]!, durationMinutes: 1 }]);
    const match = campaignMatch(short)!;
    expect(() => recordCampaignMatch(short, match, otherMatch(match, { durationMinutes: undefined })))
      .toThrow('stage clock');
    expect(recordCampaignMatch(short, match, result(match, 'win')).outcome).toBe('win');
  });

  it('refuses a match that skipped the countdown', () => {
    const campaign = newCampaign();
    const match = campaignMatch(campaign)!;
    const state = createState({ ...match.setup, phase: 'fighting' });
    state.remainingTicks = 1;
    state.fighters[0]!.score = 100;
    expect(() => recordCampaignMatch(campaign, match, end(state))).toThrow('stage clock');
  });

  it('accepts only the token it issued, not a copy or a rewritten one', () => {
    const campaign = newCampaign();
    const match = campaignMatch(campaign)!;
    expect(campaignMatch(campaign)).toBe(match);
    const rewritten = { ...match, setup: { ...match.setup, durationMinutes: 1 as const } };
    for (const forged of [{ ...match }, rewritten, structuredClone(match)]) {
      expect(() => recordCampaignMatch(campaign, forged, result(forged, 'win'))).toThrow('current campaign match');
    }
    expect(recordCampaignMatch(campaign, match, result(match, 'win')).outcome).toBe('win');
  });

  it('refuses the token of an earlier attempt and of another campaign', () => {
    const campaign = newCampaign();
    const first = campaignMatch(campaign)!;
    const retry = recordCampaignMatch(campaign, first, result(first, 'loss')).campaign;
    const second = campaignMatch(retry)!;
    expect(second).not.toBe(first);
    expect(() => recordCampaignMatch(retry, first, result(first, 'win'))).toThrow('current campaign match');
    // A campaign started again looks the same, but the abandoned one's match is not its own.
    const restarted = newCampaign();
    expect(campaignMatch(restarted)).toEqual(first);
    expect(() => recordCampaignMatch(restarted, first, result(first, 'win'))).toThrow('current campaign match');
    expect(recordCampaignMatch(retry, second, result(second, 'win')).campaign.stage).toBe(1);
  });
});

describe('campaign values cannot be changed', () => {
  const full = (): CampaignStage =>
    ({ id: 'a', mode: 'deathmatch', arena: 'kkauppa', bots: 1, durationMinutes: 1, botDifficulty: 'easy' });

  it('keeps its own copy of the stage definitions', () => {
    const stage = full();
    const source = [stage];
    const campaign = newCampaign(source);
    const before = structuredClone([campaign, campaignMatch(campaign)]);
    Object.assign(stage, { id: 'b', mode: 'wave', arena: 'mesku', bots: 7, durationMinutes: 3, botDifficulty: 'hard' });
    source.push(full());
    source.shift();
    expect([campaign, campaignMatch(campaign)]).toEqual(before);
    expect(campaign.stages).toEqual([full()]);
  });

  it('is frozen all the way down, the default stages included', () => {
    const campaign = atStage(2);
    const match = campaignMatch(campaign)!;
    const lost = record(campaign, 'loss').campaign;
    const values: object[] = [
      CAMPAIGN_STAGES, ...CAMPAIGN_STAGES, newCampaign([full()]).stages[0]!,
      newCampaign(), campaign, campaign.stages, ...campaign.stages, lost,
      match, match.setup, match.setup.ids!, match.setup.teams!, match.botIds,
    ];
    for (const value of values) expect(Object.isFrozen(value), JSON.stringify(value)).toBe(true);
    expect(() => Object.assign(campaign.stages[0]!, { mode: 'wave' })).toThrow(TypeError);
    expect(() => (CAMPAIGN_STAGES as CampaignStage[]).pop()).toThrow(TypeError);
    expect(() => match.setup.ids!.push('P4')).toThrow(TypeError);
  });

  it('drops fields it does not know and refuses values it could not check', () => {
    const extra = { ...full(), nested: { a: 1 } };
    expect(newCampaign([extra]).stages[0]).toEqual(full());
    for (const bad of [{ id: ['a'] }, { id: '' }, { arena: ['mesku'] }, { arena: '' }, { durationMinutes: 0 },
      { botDifficulty: 'normal' }, { botDifficulty: '' }]) {
      expect(() => newCampaign([{ ...full(), ...bad } as unknown as CampaignStage]), JSON.stringify(bad)).toThrow();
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
      state = step(state, botInputs(state, ids, matchBotSeed(seed, match.number)));
    }
    return state;
  }

  it('plays each of the three stages to a result that the campaign accepts', () => {
    for (let index = 0; index < CAMPAIGN_STAGES.length; index++) {
      const campaign = atStage(index);
      const match = campaignMatch(campaign)!;
      const finished = play(match, 1);
      expect(finished.phase, match.stageId).toBe('results');
      // The clock check holds for real matches: another length is refused.
      const short = play({ ...match, setup: { ...match.setup, durationMinutes: 1 } }, 1);
      expect(() => recordCampaignMatch(campaign, match, short), match.stageId).toThrow('stage clock');
      const recorded = recordCampaignMatch(campaign, match, finished);
      expect(recorded.campaign.stage, match.stageId).toBe(index + (recorded.outcome === 'win' ? 1 : 0));
      const again = atStage(index);
      expect(recordCampaignMatch(again, campaignMatch(again)!, play(match, 1))).toEqual(recorded);
    }
  }, 60_000);
});
