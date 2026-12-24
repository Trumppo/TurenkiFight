import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FighterArt, FIGHTER_SHEETS, TAG_FALLBACK } from '../src/game/presentation/fighterArt';
import { knockdownProgress, knockdownTag, progressFrame } from '../src/game/presentation/knockdownPose';
import {
  localFighterMarkerPosition, localThrowCarry, LOCAL_FIGHTER_SCALE, LOCAL_THROW_FRAMES, type LocalThrowTag,
} from '../src/game/presentation/localFighterArt';
import { parseSpriteSheet } from '../src/game/presentation/spriteSheet';
import { BODY_CARRY_TICKS, BODY_PICKUP_TICKS, CARRY_Z } from '../src/game/simulation/bodyThrow';
import { createState, step } from '../src/game/simulation/step';
import type { Fighter, GameState, PlayerInput } from '../src/game/simulation/types';

const THROWER_TAGS = ['grab', 'lift', 'throw-body'] as const;
const sheets = Object.entries(FIGHTER_SHEETS).map(([look, paths]) =>
  [look, parseSpriteSheet(JSON.parse(readFileSync(`public/${paths.data}`, 'utf8')))] as const);

const idle = (playerId: string): PlayerInput => ({ playerId, moveX: 0, moveY: 0, jump: false });

function start(facing: -1 | 1 = 1): GameState {
  const state = createState(['P1', 'P2'], 'fighting');
  Object.assign(state.fighters[0]!, { x: 200, y: 150, facing });
  Object.assign(state.fighters[1]!, { x: 200 + 14 * facing, y: 150, facing: -facing, downTicks: 60 });
  return state;
}

/** Every tick of one whole throw, from the chord until the body has landed. */
function story(facing: -1 | 1 = 1, turnTo?: -1 | 1): GameState[] {
  const states = [step(start(facing), [{ ...idle('P1'), punch: true, kick: true }])];
  for (let tick = 0; tick < 100; tick++) {
    const carrying = !!states.at(-1)!.fighters[1]!.carriedBy;
    states.push(step(states.at(-1)!, [{ ...idle('P1'), moveX: carrying && turnTo ? turnTo : 0 }]));
  }
  return states;
}

const thrower = (state: GameState): Fighter => state.fighters[0]!;
const body = (state: GameState): Fighter => state.fighters[1]!;
const runs = <T>(values: T[]) => values.filter((value, index) => value !== values[index - 1]);

describe('body throw animation timing', () => {
  const states = story();

  it('plays grab, lift and the body throw in order, then lets go of the pose', () => {
    const tags = states.map(state => knockdownTag(thrower(state)));
    expect(runs(tags)).toEqual(['grab', 'lift', 'throw-body', undefined]);
    // Lands lying: a thrown body does not stand up to play the fall again.
    expect(runs(states.map(state => knockdownTag(body(state))))).toEqual(['down', 'carried', 'thrown', 'down']);
  });

  it('advances each of them from the state, never backwards', () => {
    for (const tag of THROWER_TAGS) {
      const progress = states.filter(state => knockdownTag(thrower(state)) === tag)
        .map(state => knockdownProgress(thrower(state)));
      expect(progress[0], tag).toBe(0);
      expect(progress, tag).toEqual([...progress].sort((a, b) => a - b));
      expect(progress.at(-1), tag).toBeGreaterThan(0.75);
      expect(progress.at(-1), tag).toBeLessThan(1);
    }
  });

  it.each(sheets)('shows every frame of %s, and hands under the body for as long as it is held', (_look, sheet) => {
    for (const tag of THROWER_TAGS) {
      const run = sheet.tags.get(tag)!;
      const shown = states.filter(state => knockdownTag(thrower(state)) === tag)
        .map(state => progressFrame(knockdownProgress(thrower(state)), run.length));
      expect(runs(shown), tag).toEqual(run.map((_, index) => index));
    }
    for (const state of states.filter(state => body(state).carriedBy)) {
      const tag = knockdownTag(thrower(state))!;
      const run = sheet.tags.get(tag)!;
      const frame = run[progressFrame(knockdownProgress(thrower(state)), run.length)]!;
      expect(frame.carry, `${tag} carries`).toBeDefined();
    }
    for (const tag of ['carried', 'thrown']) {
      expect(sheet.tags.get(tag)!.every(frame => !!frame.grip), tag).toBe(true);
    }
  });

  it.each(sheets)('has %s guard frames of its own for the whole guard', (_look, sheet) => {
    const guarding = sheet.tags.get('guard')!;
    expect(guarding).toHaveLength(2);
    expect(guarding.every(frame => !!frame.hand)).toBe(true);
  });

  it('gives the code-drawn fighters hands under the body too', () => {
    for (const state of states.filter(state => body(state).carriedBy)) {
      const tag = knockdownTag(thrower(state)) as LocalThrowTag;
      const frame = progressFrame(knockdownProgress(thrower(state)), LOCAL_THROW_FRAMES[tag]);
      expect(localThrowCarry(tag, frame), `${tag}-${frame}`).toBeDefined();
    }
    // Overhead means above the head of the 88x112 cel.
    expect(localThrowCarry('lift', 2)!.y).toBeLessThan(20);
    expect(localThrowCarry('lift', 0)!.y).toBeGreaterThan(70);
  });

  it('draws the body facing as its thrower does, from the lift until it is up', () => {
    for (const [facing, turnTo] of [[1, undefined], [-1, undefined], [1, -1]] as const) {
      const art = new FighterArt({ textures: {} } as never);
      const run = story(facing, turnTo);
      while (run.at(-1)!.fighters[1]!.downTicks) run.push(step(run.at(-1)!, []));
      let flown: -1 | 1 | undefined;
      for (const state of run) {
        const drawn = art.oriented(body(state), state.fighters);
        if (body(state).carriedBy) expect(drawn.facing).toBe(thrower(state).facing);
        if (body(state).thrownBy) flown = drawn.facing;
        else if (flown && body(state).downTicks) expect(drawn.facing).toBe(flown);
      }
      expect(flown).toBe(turnTo ?? facing);
      // Up again: its own facing, and nothing in the state was touched.
      expect(art.oriented(body(run.at(-1)!), run.at(-1)!.fighters)).toBe(body(run.at(-1)!));
    }
  });
  it('keeps the sheet fallbacks ending in required tags', () => {
    expect([TAG_FALLBACK.grab, TAG_FALLBACK.lift, TAG_FALLBACK['throw-body']]).toEqual(['punch', 'idle', 'throw']);
  });
});

function fakeSprite() {
  const sprite = {
    x: 0, y: 0, depth: 0, angle: 0, originX: 0.5, originY: 1, key: '',
    setTexture(key: string) { sprite.key = key; return sprite; },
    setOrigin(x: number, y: number) { sprite.originX = x; sprite.originY = y; return sprite; },
    setScale() { return sprite; },
    setAngle(angle: number) { sprite.angle = angle; return sprite; },
    setPosition(x: number, y: number) { sprite.x = x; sprite.y = y; return sprite; },
    setDepth(depth: number) { sprite.depth = depth; return sprite; },
  };
  return sprite;
}

describe('the carrier\'s slot tag', () => {
  it('steps back while the body is overhead, and only then', () => {
    for (const facing of [1, -1] as const) {
      const states = story(facing);
      const tagAt = (state: GameState) => localFighterMarkerPosition(thrower(state)).x;
      const standing = tagAt(states[0]!);
      expect((tagAt(states[BODY_PICKUP_TICKS + 10]!) - standing) * facing).toBe(-34);
      expect(tagAt(states[5]!)).toBe(standing);
      expect(tagAt(states.at(-1)!)).toBe(standing);
    }
  });
});

describe('a carried code-drawn body', () => {
  /** What a scene does for one state: apply, place by the simulation, then settle carried bodies. */
  function draw(art: FighterArt, sprites: ReturnType<typeof fakeSprite>[], state: GameState): void {
    state.fighters.forEach((fighter, index) => {
      const sprite = sprites[index]!;
      art.apply(sprite as never, art.oriented(fighter, state.fighters), 'P2', 'idle', state.tick);
      sprite.setPosition(fighter.x, fighter.y - fighter.z).setDepth(fighter.y);
    });
    art.placeCarried(state.fighters);
  }
  const states = story();
  const at = (ticksAfterGrab: number) => states[ticksAfterGrab]!;

  it('sits in the thrower\'s hands, behind them, for both directions', () => {
    for (const facing of [1, -1] as const) {
      const state = story(facing)[BODY_PICKUP_TICKS + 10]!;
      expect(body(state).carriedBy).toBe('P1');
      const art = new FighterArt({ textures: {} } as never);
      const sprites = [fakeSprite(), fakeSprite()];
      draw(art, sprites, state);
      const tag = knockdownTag(thrower(state)) as LocalThrowTag;
      const frame = progressFrame(knockdownProgress(thrower(state)), LOCAL_THROW_FRAMES[tag]);
      const hands = localThrowCarry(tag, frame)!;
      expect(sprites[0]!.key).toBe(`local-fighter-P2-${tag}-${frame}`);
      expect(sprites[1]!.x).toBeCloseTo(thrower(state).x + (hands.x - 44) * LOCAL_FIGHTER_SCALE * facing);
      expect(sprites[1]!.y).toBeCloseTo(thrower(state).y + (hands.y - 112) * LOCAL_FIGHTER_SCALE);
      expect(sprites[1]!.depth).toBeLessThan(sprites[0]!.depth);
      expect(sprites[1]!.key).toBe('local-fighter-P2-ko-3');
    }
  });

  it('is let go again: no leftover turn or anchor once thrown', () => {
    const art = new FighterArt({ textures: {} } as never);
    const sprites = [fakeSprite(), fakeSprite()];
    for (const state of states) draw(art, sprites, state);
    const released = at(BODY_PICKUP_TICKS + BODY_CARRY_TICKS + 2);
    expect(body(released).thrownBy).toBe('P1');
    draw(art, sprites, at(BODY_PICKUP_TICKS + BODY_CARRY_TICKS - 1));
    draw(art, sprites, released);
    expect(sprites[1]!.angle).toBe(0);
    expect([sprites[1]!.x, sprites[1]!.y]).toEqual([body(released).x, body(released).y - body(released).z]);
    // Drawn above its feet point while flying, not lying on it.
    expect(sprites[1]!.originY).toBeGreaterThan(1);
    expect(body(at(BODY_PICKUP_TICKS + 1)).z).toBe(CARRY_Z);
  });
});
