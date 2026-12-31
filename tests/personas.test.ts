import { describe, expect, it } from 'vitest';

import { PERSONAS, PERSONA_MAX_LENGTH, UNKNOWN_PERSONA, personaFor } from '../src/game/presentation/personas';
import { LOOK_IDS } from '../src/game/session/playerIdentity';

describe('fighter personas', () => {
  it('has its own short line for each of the eight costumes', () => {
    expect(Object.keys(PERSONAS)).toEqual([...LOOK_IDS]);
    expect(new Set(Object.values(PERSONAS)).size).toBe(8);
    for (const look of LOOK_IDS) expect(personaFor(look)).toBe(PERSONAS[look]);
  });

  it('keeps every line, the fallback included, to one plain line of at most 60 characters', () => {
    expect(PERSONA_MAX_LENGTH).toBe(60);
    for (const line of [...Object.values(PERSONAS), UNKNOWN_PERSONA]) {
      expect(line.trim()).toBe(line);
      expect(line.length).toBeGreaterThan(0);
      expect(Array.from(line).length).toBeLessThanOrEqual(PERSONA_MAX_LENGTH);
      expect(line).not.toMatch(/[<>&\p{Cc}]/u);
    }
  });

  it('gives an unknown id the fallback, object member names included', () => {
    for (const id of ['', 'P9', 'p1', '__proto__', 'constructor', 'toString', '<img src=x>']) {
      expect(personaFor(id)).toBe(UNKNOWN_PERSONA);
    }
  });
});
