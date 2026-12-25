import { expect } from 'vitest';

export interface Pixels {
  width: number;
  height: number;
  data: Uint8Array;
}

/**
 * Asserts that two RGBA images are the same, byte for byte. `toEqual` on the
 * 921 600 bytes of a backdrop takes seconds and pushed tests past their time
 * limit on CI; this takes milliseconds and says where the images differ.
 */
export function expectSamePixels(actual: Pixels, expected: Pixels): void {
  const { width, height } = expected;
  expect([actual.width, actual.height, actual.data.length]).toEqual([width, height, width * height * 4]);
  expect(expected.data.length).toBe(width * height * 4);
  let differing = 0;
  let first = '';
  for (let i = 0; i < expected.data.length; i++) {
    if (actual.data[i] === expected.data[i]) continue;
    if (!differing) {
      first = `x ${(i >> 2) % width}, y ${Math.floor(i / 4 / width)}, ${'rgba'[i % 4]}: ${actual.data[i]} instead of ${expected.data[i]}`;
    }
    differing++;
  }
  expect(differing, `${differing} bytes differ, the first at ${first}`).toBe(0);
}
