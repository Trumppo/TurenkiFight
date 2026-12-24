import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ACTION_TAGS, SHEET_TAGS, tagRun } from '../src/game/presentation/fighterArt';
import { itemTransitions, rememberItems } from '../src/game/presentation/itemTransitions';
import { localFighterHand } from '../src/game/presentation/localFighterArt';
import { ITEM_STATES } from '../src/game/presentation/objectPresentation';
import { parseSpriteSheet, type SpriteSheet } from '../src/game/presentation/spriteSheet';
import { ITEM_KINDS } from '../src/game/simulation/items';
import { createState, step } from '../src/game/simulation/step';
import type { GameState, PlayerInput, SimObject } from '../src/game/simulation/types';
// @ts-expect-error The art tools are plain JavaScript without declarations.
import { decodePng } from '../scripts/art/pixelkit.mjs';

const asset = (path: string) => readFileSync(new URL(`../public/assets/${path}`, import.meta.url));
const json = (path: string) => JSON.parse(asset(path).toString('utf8'));
const p1 = parseSpriteSheet(json('fighters/p1.json'));
const p1Image = decodePng(asset('fighters/p1.png'));
const items = parseSpriteSheet(json('items/items.json'));

const LOOKS = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8'];

describe.each(LOOKS)('%s sheet anchors', look => {
  const sheet = parseSpriteSheet(json(`fighters/${look.toLowerCase()}.json`));
  const image = decodePng(asset(`fighters/${look.toLowerCase()}.png`));

  it('has every required and action tag, each frame with a hand on a drawn pixel', () => {
    for (const tag of [...SHEET_TAGS, ...ACTION_TAGS]) {
      const run = sheet.tags.get(tag);
      expect(run?.length, tag).toBeGreaterThan(0);
      run!.forEach((frame, index) => {
        expect(frame.hand, `${tag} ${index}`).toBeDefined();
        const alpha = image.get(frame.x + frame.hand!.x, frame.y + frame.hand!.y)[3];
        expect(alpha, `${tag} ${index} hand`).toBeGreaterThan(0);
      });
    }
  });

  it('says where the other fighter goes on the frames that hold one', () => {
    const carrying = (tag: string) => sheet.tags.get(tag)!.map(frame => !!frame.carry);
    expect(carrying('grab')).toEqual([false, false, true]);
    expect(carrying('lift')).toEqual([true, true, true]);
    expect(carrying('throw-body')).toEqual([true, true, false, false]);
    for (const tag of ['carried', 'thrown']) expect(sheet.tags.get(tag)!.every(frame => !!frame.grip), tag).toBe(true);
    // Overhead means above the head, which is what the last lift frame shows:
    // the short looks are drawn lower, so the limit follows the standing height.
    const idle = sheet.tags.get('idle')![0]!;
    let top = 0;
    while (![...Array(idle.w).keys()].some(x => image.get(idle.x + x, idle.y + top)[3])) top++;
    expect(sheet.tags.get('lift')![2]!.carry!.y).toBeLessThan(top + 14);
  });
});

describe('fighter sheet anchors', () => {
  it('falls back to a required tag when a sheet has no action art', () => {
    const basic: SpriteSheet = {
      slices: p1.slices, tags: new Map([...p1.tags].filter(([name]) => (SHEET_TAGS as readonly string[]).includes(name))),
    };
    for (const tag of ACTION_TAGS) expect(tagRun(basic, tag)?.length, tag).toBeGreaterThan(0);
    expect(tagRun(basic, 'down')).toBe(basic.tags.get('ko'));
    expect(tagRun(basic, 'guard')).toBe(basic.tags.get('idle'));
    // Two steps: the body throw borrows the item throw, then the punch.
    expect(tagRun(basic, 'throw-body')).toBe(basic.tags.get('punch'));
    expect(tagRun(p1, 'throw-body')).toBe(p1.tags.get('throw-body'));
  });

  it('rejects a half-written anchor', () => {
    const data = json('fighters/p1.json');
    for (const broken of [{ hand: { x: 1, y: 2, angle: 0 } }, { carry: { x: -1, y: 2, angle: 0, front: true } }, { grip: { x: 1 } }]) {
      const frames = [{ ...data.frames[0], ...broken }, ...data.frames.slice(1)];
      expect(() => parseSpriteSheet({ ...data, frames })).toThrow(/invalid/);
    }
  });

  it('knows the hand of the code-drawn fighters, and that a knockout holds nothing', () => {
    expect(localFighterHand('idle', 0)).toEqual({ x: 62, y: 47, angle: 45, front: true });
    expect(localFighterHand('punch', 2)!.x).toBeGreaterThan(localFighterHand('punch', 0)!.x);
    expect(localFighterHand('ko', 0)).toBeUndefined();
  });
});

describe('item sheet', () => {
  it('has the puff of an item whose time ran out', () => {
    expect(items.tags.get('vanish')).toHaveLength(4);
  });

  it('has every state of every item with a grip inside the cell', () => {
    for (const kind of ITEM_KINDS) {
      for (const state of ITEM_STATES) expect(items.tags.get(`${kind}:${state}`)?.length, `${kind}:${state}`).toBeGreaterThan(0);
      expect(items.tags.get(`${kind}:held`)).toHaveLength(8);
      expect(items.tags.get(`${kind}:spin`)).toHaveLength(8);
    }
    for (const run of items.tags.values()) {
      for (const frame of run) {
        expect(frame.grip!.x).toBeLessThan(frame.w);
        expect(frame.grip!.y).toBeLessThan(frame.h);
      }
    }
  });
});

const press = (playerId: string, punch: boolean): PlayerInput => ({ playerId, moveX: 0, moveY: 0, jump: false, punch });
const bottle = (over: Partial<SimObject> = {}): SimObject => ({ id: 'O1', kind: 'bottle', x: 108, y: 190, z: 0, state: 'ground', ...over });

/** A fight with P1 standing over a bottle. */
function scene(): GameState {
  const state = createState(['P1', 'P2'], 'fighting');
  Object.assign(state.fighters[0]!, { x: 100, y: 190, facing: 1 });
  Object.assign(state.fighters[1]!, { x: 300, y: 190 });
  state.objects = [bottle()];
  return state;
}

/** Steps the real rules and reports what each observation of them says. */
function play(punches: boolean[], every: number) {
  let state = scene();
  let memory = rememberItems(state);
  const seen: string[] = [];
  punches.forEach((punch, index) => {
    state = step(state, [press('P1', punch), press('P2', false)]);
    if ((index + 1) % every) return;
    for (const event of itemTransitions(memory, state)) {
      seen.push('fighter' in event ? `${event.type}:${event.fighter}` : event.type);
    }
    memory = rememberItems(state);
  });
  return seen;
}

describe('item transitions', () => {
  // The first tick picks the bottle up by itself; the punch throws it.
  const pickThenThrow = [false, false, false, true, ...Array(120).fill(false)];

  it('reads pickup, throw and break from the real rules, every tick and at snapshot rate', () => {
    for (const every of [1, 3]) expect(play(pickThenThrow, every), `every ${every}`).toEqual(['pickup:P1', 'throw:P1', 'break']);
  });

  it('counts a point-blank throw that broke between two observations', () => {
    const before = rememberItems({ ...scene(), objects: [bottle({ state: 'held', holder: 'P1' })] });
    const after = { ...scene(), tick: 3, objects: undefined };
    expect(itemTransitions(before, after)).toEqual([
      { type: 'throw', fighter: 'P1' },
      { type: 'break', kind: 'bottle', x: 108, y: 190, z: 0 },
    ]);
  });

  it('stays quiet when nothing was seen happening', () => {
    const held = { ...scene(), tick: 500, objects: [bottle({ state: 'held', holder: 'P1' })] };
    const gone = { ...scene(), objects: undefined };
    expect(itemTransitions(null, held)).toEqual([]);
    // A rematch, the lobby and a long gap clear items without breaking them.
    expect(itemTransitions(rememberItems(held), { ...gone, tick: 0 })).toEqual([]);
    expect(itemTransitions(rememberItems(held), { ...gone, tick: 501, phase: 'lobby' })).toEqual([]);
    expect(itemTransitions(rememberItems(held), { ...gone, tick: 900 })).toEqual([]);
    // A knocked out holder drops the bottle: no throw.
    expect(itemTransitions(rememberItems(held), { ...held, tick: 501, objects: [bottle()] })).toEqual([]);
  });

  it('keeps its own copy, so mutating the observed state in place is still seen', () => {
    const state = scene();
    const memory = rememberItems(state);
    Object.assign(state.objects![0]!, { state: 'held', holder: 'P1' });
    expect(itemTransitions(memory, state)).toEqual([{ type: 'pickup', fighter: 'P1' }]);
  });
});
