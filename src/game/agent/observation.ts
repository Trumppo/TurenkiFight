import type { OnlineMatchController } from '../networking/onlineMatchController';
import { knockdownTag, strikePose } from '../presentation/knockdownPose';
import { isSpecialMove } from '../simulation/specials';
import { TICK_RATE } from '../simulation/step';
import type { Fighter } from '../simulation/types';

/**
 * What an agent may read: a fresh plain object per call, so nothing in it leads
 * back to the controller or to the received state. Only what the page shows is
 * copied, but as exact numbers; `docs/AGENT_BROWSER_PLAY.md` lists what that
 * gives an agent over a person.
 */

/** The reads this module needs; the controller satisfies it. */
export type AgentSource = Pick<OnlineMatchController,
  'status' | 'playerId' | 'latestState' | 'lobbyState' | 'matchResult' | 'identities' | 'linkInfo'>;

const MAX_OBJECTS = 16;

/** The pose a viewer sees, never the frame counters behind it. */
function visibleAction(fighter: Fighter): string {
  if (fighter.eliminated || fighter.koTimer) return 'ko';
  const tag = knockdownTag(fighter);
  if (tag) return tag;
  if (fighter.hitstun > 0) return 'hit';
  if (isSpecialMove(fighter.attackMove)) return fighter.attackMove!;
  return strikePose(fighter.attackMove) ?? (fighter.z > 0 ? 'jump' : 'idle');
}

export function observeMatch(source: AgentSource) {
  const status = source.status;
  const state = source.latestState();
  const lobby = source.lobbyState;
  const link = source.linkInfo();
  const result = source.matchResult;
  const you = source.playerId || null;
  return {
    connection: status.state,
    message: status.message,
    you,
    snapshotAgeMs: link.lastSnapshotAgeMs === null ? null : Math.round(link.lastSnapshotAgeMs),
    stale: link.stale,
    tick: state?.tick ?? null,
    phase: state?.phase ?? null,
    countdownSeconds: state?.phase === 'countdown' ? Math.ceil(state.countdownTicks / TICK_RATE) : 0,
    remainingSeconds: state ? Math.ceil(state.remainingTicks / TICK_RATE) : null,
    mode: state ? state.mode ?? 'score-brawl' : lobby.mode,
    arena: state ? state.arena ?? 'station' : lobby.arena,
    lobby: {
      seats: [...lobby.requiredPlayerIds],
      joined: [...lobby.playerIds],
      ready: [...lobby.readyPlayerIds],
      bots: [...lobby.botPlayerIds],
      host: lobby.hostPlayerId,
    },
    fighters: (state?.fighters ?? []).map(fighter => {
      const identity = source.identities.get(fighter.id);
      return {
        id: fighter.id,
        you: fighter.id === you,
        name: identity?.name || null,
        look: identity?.look ?? null,
        x: fighter.x,
        y: fighter.y,
        z: fighter.z,
        facing: fighter.facing,
        health: fighter.health,
        score: fighter.score,
        frags: fighter.frags ?? null,
        deaths: fighter.deaths ?? null,
        eliminated: fighter.eliminated === true,
        action: visibleAction(fighter),
        protected: fighter.protection > 0,
        specialReady: fighter.special !== undefined && !fighter.specialCooldown,
        team: fighter.team ?? null,
        enemy: fighter.enemy ?? null,
      };
    }),
    objects: (state?.objects ?? []).slice(0, MAX_OBJECTS).map(item => ({
      id: item.id,
      kind: item.kind,
      state: item.state,
      x: item.x,
      y: item.y,
      z: item.z,
      holder: item.holder ?? null,
    })),
    wave: state?.wave ? { number: state.wave.index + 1, enemiesRemaining: state.wave.remaining } : null,
    result: status.state === 'ended' && result ? {
      winner: result.winner,
      reason: result.reason,
      ranking: result.ranking.map(entry => ({ id: entry.id, rank: entry.rank, metric: entry.metric })),
    } : null,
  };
}

export type AgentMatchView = ReturnType<typeof observeMatch>;
