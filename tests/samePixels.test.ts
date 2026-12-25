import { describe, expect, it } from 'vitest';
import { expectSamePixels, type Pixels } from './samePixels';

const image = (width = 3, height = 2): Pixels => ({
  width, height, data: new Uint8Array(width * height * 4).map((_, i) => i),
});

describe('expectSamePixels', () => {
  it('accepts identical images', () => {
    expectSamePixels(image(), image());
  });

  it('rejects a single changed byte anywhere and says where it is', () => {
    for (let i = 0; i < image().data.length; i++) {
      const changed = image();
      changed.data[i]! ^= 1;
      expect(() => expectSamePixels(changed, image()), `byte ${i}`).toThrow();
    }
    const changed = image();
    changed.data[4 * 3 + 6] = 200;
    expect(() => expectSamePixels(changed, image())).toThrow(/x 1, y 1, b: 200 instead of 18/);
  });

  it('rejects another size, even with the same bytes', () => {
    expect(() => expectSamePixels(image(2, 3), image(3, 2))).toThrow();
    expect(() => expectSamePixels({ ...image(), data: image().data.slice(4) }, image())).toThrow();
    expect(() => expectSamePixels(image(), { ...image(), data: image().data.slice(4) })).toThrow();
  });
});
