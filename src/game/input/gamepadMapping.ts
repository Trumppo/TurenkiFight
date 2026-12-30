import type { PlayerInput } from '../simulation/types';
import { axis } from './keyboardMapping';

/**
 * Standard-mapping gamepad buttons (browser Gamepad API indices). Physical
 * labels vary by controller, so the guide names both the index and the common
 * Xbox-style label.
 *
 * The four face buttons 0-3 carry jump and the three attacks, and 8/9 are
 * join/start. Items need no button of their own.
 */
export const GAMEPAD_BUTTONS = {
  jump: 0,
  kick: 1,
  punch: 2,
  jumpkick: 3,
  join: 8,
  start: 9,
} as const;

/** The D-pad in the standard mapping. It moves the fighter beside the left stick. */
export const GAMEPAD_DPAD = { up: 12, down: 13, left: 14, right: 15 } as const;

/** How far the left stick must leave the centre to count as a direction. */
const DEADZONE = 0.3;

/**
 * Minimal structural shape of a browser `Gamepad` so the mapping can be tested
 * headlessly without a controller or a DOM. `Gamepad` itself is assignable.
 */
export type GamepadLike = {
  readonly axes: ArrayLike<number>;
  readonly buttons: ReadonlyArray<{ readonly pressed?: boolean } | undefined>;
};

const down = (pad: GamepadLike, button: number): boolean => !!pad.buttons[button]?.pressed;

/**
 * One player per computer (online): the keyboard and every connected pad drive
 * the same fighter. A held direction or button on either one counts.
 */
export function withGamepads(base: PlayerInput, pads: ReadonlyArray<GamepadLike | null>): PlayerInput {
  return pads.reduce<PlayerInput>((input, pad) => {
    if (!pad) return input;
    const next = gamepadPlayerInput(input.playerId, pad);
    return {
      playerId: input.playerId,
      moveX: input.moveX || next.moveX,
      moveY: input.moveY || next.moveY,
      jump: input.jump || next.jump,
      punch: input.punch || next.punch,
      kick: input.kick || next.kick,
      jumpkick: input.jumpkick || next.jumpkick,
    };
  }, base);
}

/**
 * One direction from a stick axis and the matching D-pad pair. Opposite D-pad
 * buttons held together say nothing, so the stick still counts; a stick and a
 * D-pad pointing apart cancel out, as two opposite keys do.
 */
function move(stick: number, negative: boolean, positive: boolean): -1 | 0 | 1 {
  const dpad = axis(negative, positive);
  return axis(stick < -DEADZONE || dpad < 0, stick > DEADZONE || dpad > 0);
}

/** Normalize one physical pad into the shared logical input contract. */
export function gamepadPlayerInput(playerId: string, pad: GamepadLike): PlayerInput {
  return {
    playerId,
    moveX: move(pad.axes[0] ?? 0, down(pad, GAMEPAD_DPAD.left), down(pad, GAMEPAD_DPAD.right)),
    moveY: move(pad.axes[1] ?? 0, down(pad, GAMEPAD_DPAD.up), down(pad, GAMEPAD_DPAD.down)),
    jump: down(pad, GAMEPAD_BUTTONS.jump),
    punch: down(pad, GAMEPAD_BUTTONS.punch),
    kick: down(pad, GAMEPAD_BUTTONS.kick),
    jumpkick: down(pad, GAMEPAD_BUTTONS.jumpkick),
  };
}
