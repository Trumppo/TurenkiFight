import { describe, expect, it } from 'vitest';
import { victoryPoseWinner } from './victoryPose';

describe('victoryPoseWinner', () => {
  it('poses for the one winner of a decided match', () => {
    expect(victoryPoseWinner({ draw: false, winners: ['P3'] }, 'P3')).toBe('P3');
  });

  it('has no pose on a draw, even when the draw has a side', () => {
    expect(victoryPoseWinner({ draw: true, winners: ['P1', 'P2'] }, null)).toBeNull();
    expect(victoryPoseWinner({ draw: true, winners: ['P1'] }, 'P1')).toBeNull();
  });

  it('has no pose when the enemies win a wave', () => {
    expect(victoryPoseWinner({ draw: false, winners: ['P1'] }, 'enemies')).toBeNull();
  });

  it('has no pose without a series side or with more than one winner', () => {
    expect(victoryPoseWinner({ draw: false, winners: ['P1'] }, null)).toBeNull();
    expect(victoryPoseWinner({ draw: false, winners: ['P1', 'P2'] }, 'P1')).toBeNull();
    expect(victoryPoseWinner({ draw: false, winners: [] }, 'players')).toBeNull();
  });

  it('poses a wave the players clear', () => {
    expect(victoryPoseWinner({ draw: false, winners: ['P2'] }, 'players')).toBe('P2');
  });
});
