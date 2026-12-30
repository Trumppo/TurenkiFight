import { describe, expect, it } from 'vitest';
import { GAMEPAD_DPAD, gamepadPlayerInput, withGamepads, type GamepadLike } from '../src/game/input/gamepadMapping';
import type { PlayerInput } from '../src/game/simulation/types';

const { up, down, left, right } = GAMEPAD_DPAD;

const idle: PlayerInput = {
  playerId: 'P1', moveX: 0, moveY: 0, jump: false, punch: false, kick: false, jumpkick: false,
};

function pad(buttons: number[] = [], axes: number[] = [0, 0], length = 17): GamepadLike {
  return { axes, buttons: Array.from({ length }, (_, index) => ({ pressed: buttons.includes(index) })) };
}

const movement = (gamepad: GamepadLike) => {
  const { moveX, moveY } = gamepadPlayerInput('P1', gamepad);
  return [moveX, moveY];
};

describe('gamepad D-pad', () => {
  it('uses the standard mapping indices', () => {
    expect(GAMEPAD_DPAD).toEqual({ up: 12, down: 13, left: 14, right: 15 });
  });

  it.each([
    ['up', [up], [0, -1]],
    ['down', [down], [0, 1]],
    ['left', [left], [-1, 0]],
    ['right', [right], [1, 0]],
    ['up left', [up, left], [-1, -1]],
    ['up right', [up, right], [1, -1]],
    ['down left', [down, left], [-1, 1]],
    ['down right', [down, right], [1, 1]],
  ])('moves %s and presses nothing else', (_name, buttons, [moveX, moveY]) => {
    expect(gamepadPlayerInput('P1', pad(buttons))).toEqual({ ...idle, moveX, moveY });
  });

  it('cancels opposite directions, keeping the other axis', () => {
    expect(movement(pad([left, right]))).toEqual([0, 0]);
    expect(movement(pad([up, down]))).toEqual([0, 0]);
    expect(movement(pad([left, right, up]))).toEqual([0, -1]);
    expect(movement(pad([up, down, right]))).toEqual([1, 0]);
    expect(movement(pad([up, down, left, right]))).toEqual([0, 0]);
  });

  it('leaves the stick working while an opposite pair is held', () => {
    expect(movement(pad([left, right, up, down], [1, -1]))).toEqual([1, -1]);
  });

  it('never exceeds one when the stick and the D-pad agree', () => {
    expect(movement(pad([right, down], [1, 1]))).toEqual([1, 1]);
    expect(movement(pad([left, up], [-1, -1]))).toEqual([-1, -1]);
  });

  it('cancels a stick and a D-pad pointing apart', () => {
    expect(movement(pad([left, up], [1, 1]))).toEqual([0, 0]);
    expect(movement(pad([right], [-1, 0]))).toEqual([0, 0]);
  });

  it('combines the two on different axes', () => {
    expect(movement(pad([up], [1, 0]))).toEqual([1, -1]);
    expect(movement(pad([left], [0, 1]))).toEqual([-1, 1]);
  });

  it('is not held back by a stick resting inside the dead zone', () => {
    expect(movement(pad([left, down], [0.3, -0.3]))).toEqual([-1, 1]);
  });
});

describe('gamepads that report less than the standard layout', () => {
  it('reads no direction from a pad without the D-pad buttons', () => {
    for (const length of [0, 4, 12]) expect(movement(pad([], [0, 0], length))).toEqual([0, 0]);
    expect(movement(pad([], [1, 0], 0))).toEqual([1, 0]);
  });

  it('reads the buttons a short list does have', () => {
    expect(movement(pad([up], [0, 0], 13))).toEqual([0, -1]);
  });

  it('treats a missing entry, a missing flag and missing axes as not held', () => {
    const buttons: GamepadLike['buttons'][number][] = [];
    buttons[left] = undefined;
    buttons[right] = {};
    expect(gamepadPlayerInput('P1', { axes: [], buttons })).toEqual(idle);
  });
});

describe('D-pad beside the keyboard and other pads', () => {
  it('drives the fighter when no key is held', () => {
    expect(withGamepads(idle, [null, pad([right, up])])).toEqual({ ...idle, moveX: 1, moveY: -1 });
  });

  it('leaves a held key in charge of its axis only', () => {
    expect(withGamepads({ ...idle, moveX: -1 }, [pad([right, down])])).toEqual({ ...idle, moveX: -1, moveY: 1 });
  });

  it('skips a connected pad that says nothing', () => {
    expect(withGamepads(idle, [pad([left, right]), pad([left])])).toEqual({ ...idle, moveX: -1 });
  });
});
