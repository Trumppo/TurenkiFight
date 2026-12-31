import { describe, expect, it } from 'vitest';
import { resolveTitleVariant } from '../src/game/presentation/titleVariant';

describe('resolveTitleVariant', () => {
  it('keeps the default title unless ?title is a, b or c', () => {
    expect(resolveTitleVariant('')).toBe('default');
    expect(resolveTitleVariant('?arena=mesku')).toBe('default');
    expect(resolveTitleVariant('?title=')).toBe('default');
    expect(resolveTitleVariant('?title=d')).toBe('default');
    expect(resolveTitleVariant('?title=ab')).toBe('default');
  });

  it('selects one of the three prototypes, alongside other parameters', () => {
    expect(resolveTitleVariant('?title=a')).toBe('a');
    expect(resolveTitleVariant('?title=b')).toBe('b');
    expect(resolveTitleVariant('?arena=mesku&title=c')).toBe('c');
    expect(resolveTitleVariant('?title=C')).toBe('c');
  });
});
