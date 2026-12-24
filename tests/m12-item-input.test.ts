import { describe, expect, it } from 'vitest';
import { KEYBOARD_LAYOUTS, keyboardPlayerInput } from '../src/game/input/keyboardMapping';
import { GAMEPAD_BUTTONS, gamepadPlayerInput, type GamepadLike } from '../src/game/input/gamepadMapping';

/**
 * Items are picked up by walking over them and used with the attack buttons, so
 * the pickup button of M12 (T, I, left shoulder) no longer does anything.
 */
function pressed(...codes: string[]): (code: string) => boolean {
  const set = new Set(codes);
  return code => set.has(code);
}

function pad(buttons: number[] = [], axes: [number, number] = [0, 0]): GamepadLike {
  const pressedButtons = new Set(buttons);
  return {
    axes,
    buttons: Array.from({ length: 17 }, (_, index) => ({ pressed: pressedButtons.has(index) })),
  };
}

const idle = { moveX: 0, moveY: 0, jump: false, punch: false, kick: false, jumpkick: false };

describe('keyboard mapping without a pickup button', () => {
  it('keeps the P1 and P2 bindings and has no other', () => {
    expect(KEYBOARD_LAYOUTS.P1).toEqual({
      moveX: ['KeyA', 'KeyD'], moveY: ['KeyW', 'KeyS'],
      jump: 'Space', punch: 'KeyF', kick: 'KeyG', jumpkick: 'KeyH',
    });
    expect(KEYBOARD_LAYOUTS.P2).toEqual({
      moveX: ['ArrowLeft', 'ArrowRight'], moveY: ['ArrowUp', 'ArrowDown'],
      jump: 'KeyK', punch: 'KeyL', kick: 'KeyJ', jumpkick: 'KeyU',
    });
  });

  it('ignores the old T and I keys', () => {
    for (const id of ['P1', 'P2', 'P3']) {
      expect(keyboardPlayerInput(id, pressed('KeyT', 'KeyI'))).toEqual({ playerId: id, ...idle });
    }
  });
});

describe('gamepad mapping without a pickup button', () => {
  it('ignores the left shoulder', () => {
    expect(GAMEPAD_BUTTONS).not.toHaveProperty('grab');
    expect(gamepadPlayerInput('P2', pad([4]))).toEqual({ playerId: 'P2', ...idle });
  });

  it('keeps the existing gamepad face-button bindings unchanged', () => {
    expect(gamepadPlayerInput('P2', pad([0]))).toEqual({ playerId: 'P2', ...idle, jump: true });
    expect(gamepadPlayerInput('P2', pad([1]))).toEqual({ playerId: 'P2', ...idle, kick: true });
    expect(gamepadPlayerInput('P2', pad([2]))).toEqual({ playerId: 'P2', ...idle, punch: true });
    expect(gamepadPlayerInput('P2', pad([3]))).toEqual({ playerId: 'P2', ...idle, jumpkick: true });
  });

  it('maps the left stick with the same thresholds as the existing scene code', () => {
    expect(gamepadPlayerInput('P1', pad([], [-0.31, 0.31]))).toMatchObject({ moveX: -1, moveY: 1 });
    expect(gamepadPlayerInput('P1', pad([], [-0.3, 0.3]))).toMatchObject({ moveX: 0, moveY: 0 });
  });
});
