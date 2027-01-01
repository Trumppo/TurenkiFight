import { describe, expect, it } from 'vitest';
import { introLines, introRow } from './introCard';

describe('introRow', () => {
  it('names a costume and its fighter type from the look', () => {
    const row = introRow('P3', 'Mikko', 'P3', '#c33');
    expect(row).toMatchObject({ slot: 'P3', name: 'Mikko', costume: 'RED HOOD', type: 'HEAVY', color: '#c33' });
  });

  it('keeps the look id and no type for an unknown look', () => {
    expect(introRow('P9', '', 'P9', '#fff')).toMatchObject({ costume: 'P9', type: '' });
  });
});

describe('introLines', () => {
  it('shows slot and name, then costume and type', () => {
    expect(introLines(introRow('P5', 'BOT', 'P5', '#fff'))).toEqual({
      title: 'P5 BOT', detail: 'STATION MASTER · REACH',
    });
  });

  it('shows the slot alone without a name, and the costume alone for an unknown look', () => {
    expect(introLines(introRow('P1', '', 'P1', '#fff'))).toEqual({ title: 'P1', detail: 'RED COAT · REACH' });
    expect(introLines(introRow('P2', '', 'custom', '#fff'))).toEqual({ title: 'P2', detail: 'custom' });
  });
});
