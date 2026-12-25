import { describe, expect, it } from 'vitest';
import { PadMenuReader } from '../src/game/presentation/menuNav';

const pad = (pressed: number[] = [], axes: [number, number] = [0, 0], index = 0) => ({
  index, axes, buttons: Array.from({ length: 16 }, (_, button) => ({ pressed: pressed.includes(button) })),
});

describe('gamepad menu presses', () => {
  it('reports a press once, from the D-pad, the stick and the buttons', () => {
    const reader = new PadMenuReader();
    reader.read([pad()]);
    expect(reader.read([pad([13])])).toEqual([{ pad: 0, action: 'down' }]);
    expect(reader.read([pad([13])])).toEqual([]);
    reader.read([pad()]);
    expect(reader.read([pad([], [0.9, 0])])).toEqual([{ pad: 0, action: 'right' }]);
    expect(reader.read([pad([0, 4])])).toEqual([{ pad: 0, action: 'press' }, { pad: 0, action: 'previous-fighter' }]);
    expect(reader.read([pad([1, 5])])).toEqual([{ pad: 0, action: 'back' }, { pad: 0, action: 'next-fighter' }]);
  });

  it('ignores a resting stick and what was held when the menu opened', () => {
    const reader = new PadMenuReader();
    expect(reader.read([pad([0])])).toEqual([]);
    expect(reader.read([pad([0], [0.4, -0.4])])).toEqual([]);
    reader.reset();
    expect(reader.read([pad([14])])).toEqual([]);
    expect(reader.read([pad([14])])).toEqual([]);
  });

  it('keeps the pads apart and forgets a pad that left', () => {
    const reader = new PadMenuReader();
    reader.read([pad(), null, pad([], [0, 0], 2)]);
    expect(reader.read([pad(), pad([15], [0, 0], 2)])).toEqual([{ pad: 2, action: 'right' }]);
    reader.read([pad()]);
    expect(reader.read([pad(), pad([15], [0, 0], 2)])).toEqual([]);
  });
});
