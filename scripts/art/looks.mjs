// The eight fighters, each matching its character name (LOOK_NAMES). Every look
// has its own build, head, costume, gear, colour and way of standing and walking.
// All original characters; no real people and nobody from another game.
//
// Proportions change the drawing only: reach and hitboxes belong to the rules.
//
// body: legs, torso, arm = length factors; width = spread of the stance;
//   shoulder = half width of the shoulder line; chest, waist, hips, belly = radii;
//   sleeve = [shoulder, elbow, cuff]; forearm = [start, wrist]; thigh = [hip, knee, hem];
//   hunch = how far the shoulders and head sit forward (negative: chest out).

const channels = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
export const mix = (a, b, t) => '#' + channels(a).map((v, i) => Math.round(v + (channels(b)[i] - v) * t)
  .toString(16).padStart(2, '0')).join('');

/** Four tones, darkest first. Shadows lean purple, lights lean warm. */
const ramp = (base, lit = mix(base, '#fff1d8', 0.3)) => [mix(base, '#2a0f33', 0.55), mix(base, '#2a0f33', 0.28), base, lit];
const edge = base => mix(base, '#14091c', 0.62);

/**
 * `colours` names the materials. Pixel-map letters: hair h H j J, skin d S s l,
 * headgear A B C, white W w v, gold Y y, red R r, dark n N, teal q Q.
 */
export function fighter(id, colours, spec) {
  const materials = {
    gi: colours.coat, pants: colours.pants, skin: colours.skin, white: colours.trim,
    belt: colours.belt ?? '#3a3148', hair: colours.hair, boot: colours.boot,
    accent: colours.accent ?? colours.trim, extra: colours.extra ?? colours.trim,
  };
  const ramps = Object.fromEntries(Object.entries(materials).map(([name, base]) => [name, ramp(base)]));
  ramps.skin = ramp(colours.skin, mix(colours.skin, '#fff1d8', 0.45));
  ramps.hair = [mix(colours.hair, '#0e0814', 0.45), colours.hair, mix(colours.hair, '#fff1d8', 0.22), mix(colours.hair, '#fff1d8', 0.45)];
  const lines = Object.fromEntries(Object.entries(materials).map(([name, base]) => [name, edge(base)]));
  const gear = ramp(colours.gear ?? colours.coat);
  const [h, H, j, J] = ramps.hair, [d, S, s, l] = ramps.skin;
  return {
    id, colours, ramp: ramps, line: lines, ...spec,
    palette: {
      k: '#1a1022', h, H, j, J, d, S, s, l, A: gear[1], B: gear[2], C: gear[3],
      W: '#aaa0b6', w: '#e4dcd2', v: '#fffaec', Y: '#c8922c', y: '#ffd95c', R: '#c8342c', r: '#8c1f30',
      n: '#2a2434', N: '#4a4258', q: '#1f7d84', Q: '#53c2bd', T: ramps.white[2], U: ramps.white[1],
      e: '#fff6e6', p: '#180d1c', m: '#7c2f3c', t: '#fff1dc', g: '#bfe6ee',
    },
  };
}

// ---------------------------------------------------------------- mannerisms
const by = (point, [x, y]) => [point[0] + x, point[1] + y];
const hand = (arm, delta, extra = {}) => ({ ...arm, hand: by(arm.hand, delta), ...extra });
const foot = (leg, delta) => ({ ...leg, ankle: by(leg.ankle, delta) });
/** Moves the upper body; the head goes with it. */
const lift = (s, x, y) => ({ ...s, chest: by(s.chest, [x, y]), neck: by(s.neck, [x, y]) });
const shiftArms = (s, x, y) => ({
  ...s,
  near: { ...s.near, shoulder: by(s.near.shoulder, [x, y]), hand: by(s.near.hand, [x, y]) },
  far: { ...s.far, shoulder: by(s.far.shoulder, [x, y]), hand: by(s.far.hand, [x, y]) },
});
/** Widens or narrows the walking stride around the middle of the stance. */
const stride = (s, factor, liftFactor = 1) => {
  const step = (leg, centre) => ({ ...leg, ankle: [centre + (leg.ankle[0] - centre) * factor, 104 - (104 - leg.ankle[1]) * liftFactor] });
  return { ...s, nearLeg: step(s.nearLeg, 74), farLeg: step(s.farLeg, 83) };
};

// ---------------------------------------------------------------- shared head pieces
/** Turns the lower face into facial hair; the mouth stays. */
const beard = (fromRow, chars = ['H', 'h']) => rows => rows.map((row, y) => (y < fromRow ? row
  : [...row].map((c, x) => (x >= 8 && 'sSld'.includes(c) ? chars[y > fromRow + 1 ? 1 : 0] : c)).join('')));

// ---------------------------------------------------------------- the eight
// Face rows start at head row 10; the eyes are on row 12, the mouth on row 16.

// P1 RED COAT: tall duellist, platinum ponytail, high collar, long flaring coat.
const P1 = fighter('P1', {
  coat: '#c02434', pants: '#2b2536', trim: '#f3e6c8', skin: '#dfa37d', hair: '#e9d9a4', boot: '#31222e',
  accent: '#7e1630', gear: '#c02434',
}, {
  body: {
    legs: 1.1, torso: 1, arm: 1.04, width: 0.94, shoulder: 6, chest: 8.8, waist: 6.4, hips: 7.6,
    sleeve: [5.6, 4.4, 4.2], forearm: [3.8, 2.8], thigh: [6.8, 5, 4], hunch: -1,
  },
  legwear: 'trousers', footwear: 'tallboots',
  head: {
    hat: [0, 0, [
      '', '', '',
      '.......kkkkkkkk',
      '.....kkJJJJJJJJkk',
      '....kjJJJJJJJJJJJk',
      '...kjjjjJJJJJJJJJJk',
      '..kHjjjjjjJJJJJJJJk',
      '.kRRHHjjjjjjjjJJJJJk',
      '.kRRrHHHHjjjkkkkjJJk',
      '..kkHHHHHkkssssllkJJk',
      '.................kjJk',
      '.................kjk',
      '..................k',
    ]],
    features: [],
  },
  trail: { material: 'hair', from: [3, 7], strands: [[0.4, 8, 3.1, 3.4, 1.1]], taper: true },
  coat: { bottom: 31, flare: 1, tail: true, split: true },
  behind(d) {
    // Stand-up collar rising behind the neck to the ears.
    d.part('accent', [d.cap(d.add(d.pose.neck, -5, 3), d.add(d.pose.neck, -10, -7), 4, 2.4),
      d.cap(d.add(d.pose.neck, -4, 3), d.add(d.pose.neck, 2, 2), 4)]);
  },
  torso({ line, put }, d) {
    line(...d.at(d.pose.chest, 2, 9), ...d.at(d.waist, 3, 0), d.L.ramp.white[3]);
    line(...d.at(d.pose.chest, 3, 9), ...d.at(d.waist, 4, 1), d.L.ramp.white[2]);
    line(...d.at(d.pose.chest, -2, 9), ...d.at(d.waist, 2, -2), d.L.ramp.accent[0]);
    line(...d.at(d.waist, 3, 0), ...d.at(d.pose.pelvis, 4, -20), d.L.line.gi);
    for (const rise of [2, -3, -8]) {
      const b = d.at(d.pose.chest, 6, rise);
      put(Math.floor(b[0]), Math.floor(b[1]), '#ffd95c');
    }
    line(...d.at(d.waist, -7, -1), ...d.at(d.waist, 7, -1), '#1d1726');
    line(...d.at(d.waist, -7, -2), ...d.at(d.waist, 7, -2), '#1d1726');
    line(...d.at(d.waist, 3, -1), ...d.at(d.waist, 5, -2), '#ffd95c');
  },
  motion: {
    // Side on, lead hand low and open, rear fist drawn back to the hip.
    idle: (s, f) => ({ ...s, near: hand(s.near, [-11, 9]), far: hand(s.far, [5, 10], { fist: 'open' }) }),
    walk: s => ({ ...stride(s, 1.2), near: hand(s.near, [-9, 9]), far: hand(s.far, [2, 9], { fist: 'open' }) }),
  },
});

// P2 BLUE JACKET: athlete in shorts, backwards cap, broad shoulders, bouncing.
const P2 = fighter('P2', {
  coat: '#2467d6', pants: '#232a4a', trim: '#f4f1e8', skin: '#a86b4c', hair: '#2e2028', boot: '#e8e4da', gear: '#2467d6',
}, {
  body: {
    legs: 1.02, torso: 1, arm: 1, width: 1, shoulder: 10, chest: 11.4, waist: 6.6, hips: 7.4,
    sleeve: [6.8, 5.2, 4.6], forearm: [4.6, 3], thigh: [7.8, 5.4, 3.8], hunch: 1, neck: 4,
  },
  legwear: 'shorts', footwear: 'sneakers',
  head: {
    hat: [-3, 0, [
      '', '', '',
      '...........kkkkkk',
      '.........kkCCCCCCkk',
      '........kBCCCCCCCCCk',
      '.......kBBCCCCCCCCCCk',
      '.......kBBBBBBBBBBBBBk',
      '.....kkkBBBBBBBkkkkBBk',
      'kkkkkkkkAAAAAAAkssskAk',
      'kTTTTTTTkhhhhkssssllk',
      'kkkkkkkk',
    ]],
    features: [],
  },
  torso({ line }, d) {
    for (const shift of [0, 1]) {
      line(...d.at(d.pose.chest, -11, 4 + shift), ...d.at(d.pose.chest, 12, 4 + shift), d.L.ramp.white[3 - shift]);
    }
    line(...d.at(d.pose.chest, 3, 9), ...d.at(d.waist, 3, -4), d.L.ramp.gi[0]);
    line(...d.at(d.pose.chest, -3, 10), ...d.at(d.pose.chest, 8, 10), d.L.ramp.white[2]);
    line(...d.at(d.pose.pelvis, -9, -4), ...d.at(d.pose.pelvis, 9, -4), d.L.ramp.white[1]);
  },
  sleeveStripe: true,
  motion: {
    // Up on the toes, bouncing, fists high.
    idle: (s, f) => {
      const b = [0, -2, -4, -2, 0, 0][f];
      const up = shiftArms(lift(s, 0, b), 0, b);
      return {
        ...up, pelvis: by(up.pelvis, [0, b]), near: hand(up.near, [5, -5]), far: hand(up.far, [-3, -5]),
        nearLeg: foot(up.nearLeg, [3, Math.min(0, b + 1)]), farLeg: foot(up.farLeg, [-2, Math.min(0, b + 1)]),
      };
    },
    // A jog: high knees and pumping arms.
    walk: (s, f) => {
      const swing = Math.sin(f / 8 * Math.PI * 2) * 9;
      const up = stride(s, 1.05, 1.9);
      return { ...up, near: hand(up.near, [-6 + swing, 3 - Math.abs(swing) / 3]), far: hand(up.far, [-8 - swing, 5]) };
    },
  },
});

// P3 RED HOOD: a hunched hulk in charcoal with a red pointed hood and cape.
const P3 = fighter('P3', {
  coat: '#3a3442', pants: '#4a4452', trim: '#d9d0c4', skin: '#8d5a44', hair: '#241a22', boot: '#2e2630',
  accent: '#d63a26', gear: '#d63a26', belt: '#6b3a2a',
}, {
  body: {
    legs: 0.84, torso: 1.1, arm: 1.16, width: 1.16, shoulder: 9, chest: 13.2, waist: 10, hips: 9.4,
    sleeve: [9, 7, 6.2], forearm: [7.4, 5], thigh: [10, 8, 6.8], hunch: 9, head: [3, 4],
  },
  legwear: 'trousers', footwear: 'boots', bareArms: true, wraps: true, fists: 'big',
  head: {
    hat: [-6, -3, [
      '................kkkkkk',
      '.............kkkCCCCCCkk',
      '...........kkBCCCCCCCCCCk',
      '.........kkBBCCCCCCCCCCCCk',
      '.......kkBBBCCCCCCCCCCCCCCk',
      '......kBBBBBBBBCCCCCCCCCCCk',
      '....kkBBBBBBBBBAAAAAAAACCCk',
      '...kBBkABBBBBAAkkkkkkkkACCk',
      '..kBBk.kABBBAAkHHHHHHHkkACk',
      '.kBAk..kABBBAkHHHkkkkk..kk',
      '.kBk...kABBBBAkk',
      'kBAk...kABBBBAAk',
      'kBk....kABBBBAAk',
      'kAk.....kABBBAAk',
      '.k......kABBBBAAkk',
      '........kABBBBBAAAk',
      '.........kkABBBBBBAk',
      '...........kkkABBBk',
      '..............kkkk',
    ]],
    features: [],
    face: rows => rows.map((row, y) => (y >= 6 ? row.replace(/[sl]/g, 'S') : row)),
  },
  behind(d) {
    // The hump of a fighter who spends life leaning in.
    d.part('gi', [d.cap(d.at(d.pose.chest, -9, 2), d.at(d.pose.chest, -6, 9), 9, 7)]);
    // The cape hangs down the back; a body on the floor lies on it.
    if (d.lying || d.up[1] > -0.8) return;
    d.part('accent', [
      d.cap(d.at(d.pose.chest, -9, 9), d.at(d.waist, -15, 0), 8, 6),
      d.cap(d.at(d.waist, -15, 0), d.at(d.pose.pelvis, -19, -8), 6, 1.5),
    ]);
  },
  torso({ line }, d) {
    line(...d.at(d.waist, -7, 4), ...d.at(d.waist, 9, 4), d.L.ramp.gi[0]);
    line(...d.at(d.waist, -7, 4), ...d.at(d.waist, -10, -4), d.L.ramp.gi[0]);
    line(...d.at(d.pose.pelvis, -11, 0), ...d.at(d.pose.pelvis, 11, 0), d.L.ramp.belt[2]);
    line(...d.at(d.pose.pelvis, -11, 1), ...d.at(d.pose.pelvis, 11, 1), d.L.ramp.belt[1]);
  },
  front(d) {
    // Short red cape over the shoulders, ending in two points.
    d.part('accent', [
      d.cap(d.at(d.pose.chest, -9, 8), d.at(d.pose.chest, 7, 8), 6.4, 5.4),
      d.cap(d.at(d.pose.chest, -9, 6), d.at(d.pose.chest, -13, -8), 6, 1.2),
      d.cap(d.at(d.pose.chest, 4, 7), d.at(d.pose.chest, 6, -3), 4.5, 1.2),
    ]);
  },
  motion: {
    // Arms hang wide and low; the weight rolls from side to side.
    idle: (s, f) => {
      const x = [0, 1, 3, 4, 3, 1][f];
      const up = shiftArms(lift(s, x - 2, 0), x - 2, 0);
      return { ...up, near: hand(up.near, [-7, 16]), far: hand(up.far, [-6, 15]), nearLeg: foot(up.nearLeg, [-4, 0]), farLeg: foot(up.farLeg, [0, 0]) };
    },
    walk: (s, f) => {
      const swing = Math.sin(f / 8 * Math.PI * 2) * 8;
      const up = stride(s, 0.95);
      return { ...up, near: hand(up.near, [-6 + swing, 18]), far: hand(up.far, [2 - swing, 17]) };
    },
  },
});

// P4 GREEN COAT: an old timer with a tall fur hat, a long white beard and a greatcoat.
const P4 = fighter('P4', {
  coat: '#35a870', pants: '#5a4636', trim: '#f1ead8', skin: '#d99c82', hair: '#d8d4cc', boot: '#4a3a30',
  gear: '#7a5236', extra: '#a8794e', belt: '#6a4a30',
}, {
  body: {
    legs: 0.92, torso: 1, arm: 0.98, width: 0.96, shoulder: 7, chest: 10.6, waist: 10.4, hips: 11,
    sleeve: [6.6, 5.8, 6], forearm: [4.6, 3.4], thigh: [7.6, 6.2, 5.8], hunch: 5, head: [1, 2],
  },
  legwear: 'trousers', footwear: 'feltboots',
  head: {
    hat: [0, -1, [
      '......kkkkkkkkkk',
      '....kkCCBCCCCBCCkk',
      '...kBCBBCCBCCCBCCCk',
      '..kABBCBCCBBCCBCCCCk',
      '..kABBBBCBBCCBBCBCCk',
      '..kAABBBBBBBBBBBBBCk',
      '..kAAABBBBBBBBBBBAAk',
      '..kAAAABBBBBBBBBBAAk',
      '.kkkkkkkkkkkkkkkkkkkk',
      '.kAACCBBCCBBCCBBCCBBk',
      '.kABBBBkkkkkkkkkkkkkk',
      '.kABBCBk',
      '.kABBBBk',
      '.kABCBBk',
      '.kABBBBk',
      '.kAABBAk',
      '..kAAAk',
      '...kkk',
    ]],
    features: [
      // Red nose.
      [19, 13, ['RR', 'RRk']],
      // Moustache and the beard down over the chest.
      [8, 15, [
        '.....kkkkkkkk',
        '....kvvvvvvvvk',
        '...kvvvkkkkvwk',
        '..kwvvvvvvvvvk',
        '..kwvvvvvvvwk',
        '..kWwvvvvvvwk',
        '...kWwvvvvwk',
        '...kWwwvvwk',
        '....kWwvwk',
        '.....kWwk',
        '......kk',
      ]],
    ],
  },
  coat: { bottom: 30, flare: 0.75 },
  torso({ line, put }, d) {
    line(...d.at(d.pose.chest, 4, 6), ...d.at(d.pose.pelvis, 5, -22), d.L.line.gi);
    for (const rise of [0, -6]) {
      for (const side of [0, 7]) {
        const b = d.at(d.pose.chest, side, rise - 2);
        put(Math.floor(b[0]), Math.floor(b[1]), '#ffd95c');
        put(Math.floor(b[0]) + 1, Math.floor(b[1]), '#c8922c');
      }
    }
    for (const lift of [0, 1]) line(...d.at(d.waist, -11, lift), ...d.at(d.waist, 11, lift), d.L.ramp.belt[2 - lift]);
  },
  front(d) {
    d.part('extra', [d.cap(d.at(d.pose.chest, -8, 8), d.at(d.pose.chest, 1, 8), 4.2, 3.6)]);
  },
  motion: {
    // Slow, heavy sway with the fists held low.
    idle: (s, f) => {
      const x = [0, 0, 1, 1, 1, 0][f];
      const up = shiftArms(lift(s, x, 0), x, 0);
      return { ...up, near: hand(up.near, [1, 9]), far: hand(up.far, [-6, 8]) };
    },
    // Short careful steps.
    walk: s => {
      const up = stride(s, 0.6, 0.6);
      return { ...up, near: hand(up.near, [0, 9]), far: hand(up.far, [-6, 8]) };
    },
  },
});

// P5 STATION MASTER: the tallest, ramrod straight, red-crowned cap and walrus moustache.
const P5 = fighter('P5', {
  coat: '#e8e2cc', pants: '#232c52', trim: '#c8342c', skin: '#e6b294', hair: '#6a5a58', boot: '#1d1a26',
  accent: '#232c52', gear: '#c8342c', belt: '#1d1a26', extra: '#c8922c',
}, {
  body: {
    legs: 1.1, torso: 1.1, arm: 1.04, width: 0.98, shoulder: 8, chest: 11.6, waist: 9.6, hips: 8.6, belly: 8.4,
    sleeve: [6.4, 5, 4.6], forearm: [4.2, 3.2], thigh: [7.8, 6, 4.8], hunch: -3, head: [0, 0], neck: 3.6,
  },
  legwear: 'trousers', footwear: 'tallboots', stripe: true,
  head: {
    hat: [0, 0, [
      '.....kkkkkkkkkkkkkkk',
      '...kkRRRRRRRRRRRRRRRk',
      '..krRRRRRRRRRRRRRRRRk',
      '..krrRRRRRRRRRRRRRRk',
      '...krrRRRRRRRRRRRRk',
      '....kyyyyyyyyyyyyk',
      '....knnnnnnnnnyynk',
      '....knnnnnnnnnYynk',
      '....knnnnnnnnnnnnk',
      '....kkkkkkkkkkkkkkkkkkk',
      '...............knnnNNNNk',
      '................kkkkkkk',
    ]],
    features: [
      // Walrus moustache, wider than the chin.
      [11, 15, [
        '..kkkkkkkk',
        '.kjjJJJJjjk',
        'kHjjjkkjJJjk',
        'kHHk....kHHk',
        '.kk......kk',
      ]],
    ],
  },
  torso({ line, put }, d) {
    for (const side of [1, 7]) {
      for (const rise of [4, -1, -6, -11]) {
        const b = d.at(d.pose.chest, side, rise);
        put(Math.floor(b[0]), Math.floor(b[1]), '#c8922c');
        put(Math.floor(b[0]), Math.floor(b[1]) - 1, '#ffd95c');
      }
    }
    for (const lift of [0, 1, 2]) line(...d.at(d.pose.chest, -3, 8 + lift), ...d.at(d.pose.chest, 8, 8 + lift), d.L.ramp.accent[2]);
    line(...d.at(d.pose.chest, 6, 10), ...d.at(d.pose.chest, 8, 8), d.L.ramp.white[3]);
    for (const lift of [0, 1, 2]) line(...d.at(d.pose.pelvis, -10, 2 + lift), ...d.at(d.pose.pelvis, 12, 2 + lift), d.L.ramp.belt[lift === 2 ? 3 : 2]);
    line(...d.at(d.pose.pelvis, 5, 2), ...d.at(d.pose.pelvis, 7, 4), '#ffd95c');
  },
  front(d) {
    // Brass epaulette.
    d.part('extra', [d.cap(d.at(d.pose.chest, -9, 7), d.at(d.pose.chest, -3, 9), 2.6)]);
  },
  motion: {
    // Chest out, one hand behind the back, the other forward.
    idle: s => ({ ...s, near: hand(s.near, [-22, 12], { bend: -1, fist: 'open' }), far: hand(s.far, [-3, 2]) }),
    // Stiff-legged march.
    walk: s => ({ ...stride(s, 1.1, 1.4), near: hand(s.near, [-22, 11], { bend: -1, fist: 'open' }), far: hand(s.far, [-3, 2]) }),
  },
});

// P6 KIOSK VENDOR: short and round, grey bun, round glasses, yellow cardigan and apron.
const P6 = fighter('P6', {
  coat: '#ffd232', pants: '#6b4a5a', trim: '#fbf5e4', skin: '#eab392', hair: '#b9b4c0', boot: '#b8303c',
  accent: '#c8342c', gear: '#ffd232',
}, {
  body: {
    legs: 0.68, torso: 0.86, arm: 0.86, width: 0.98, shoulder: 7, chest: 10.8, waist: 11.8, hips: 11.6, belly: 9,
    sleeve: [6.6, 5.4, 4.8], forearm: [4.2, 3], thigh: [6.4, 4.6, 3.6], hunch: 3, head: [1, 1], neck: 3.6,
  },
  legwear: 'skirt', footwear: 'slippers',
  head: {
    hat: [-1, 0, [
      '.....kkkkk',
      '...kkJJJJJkk',
      '..kjJJJJJJJJk',
      '..kjjJJJJJJJk',
      '..kHjjjJJJJjk',
      '...kkRRRRRkkkkkk',
      '....kkjjJJJJJJJJkk',
      '...kjjjJJJJJJJJJJJk',
      '..kjjJJjJJJJjJJJJJJk',
      '.kHjjJjjJJjjJJJjJJJk',
      '.kHHjjjjjjjjkkkkjJJk',
      '.kHjjjk',
      '..kHjk',
      '...kk',
    ]],
    features: [
      // Round glasses and a rosy cheek.
      [11, 10, [
        '.kkkk..kkk',
        'kg..gkkg..k',
        'k....kk...k',
        'k....kk...k',
        '.kkkk..kkk',
      ]],
      [15, 15, ['mm']],
    ],
  },
  skirt: { bottom: 14, spread: 1.15 },
  torso({ line, put }, d) {
    line(...d.at(d.pose.chest, 3, 9), ...d.at(d.waist, 4, 2), d.L.ramp.gi[0]);
    line(...d.at(d.pose.chest, -2, 10), ...d.at(d.pose.chest, 3, 5), d.L.ramp.white[2]);
    line(...d.at(d.pose.chest, 8, 10), ...d.at(d.pose.chest, 3, 5), d.L.ramp.white[2]);
    for (const rise of [2, -3]) {
      const b = d.at(d.pose.chest, 5, rise);
      put(Math.floor(b[0]), Math.floor(b[1]), d.L.ramp.accent[2]);
    }
  },
  front(d) {
    // White apron with red stripes, from the waist to below the knee.
    const top = d.at(d.waist, 4, 2), low = d.add(d.pose.pelvis, d.lying ? 9 : 6, d.lying ? -1 : 9 * d.L.body.legs);
    d.part('white', [d.cap(top, low, 6.4, 8.2)], {
      details: ({ line }) => {
        for (const shift of [-4, 2]) line(top[0] + shift, top[1], low[0] + shift, low[1] + 8, d.L.ramp.accent[2]);
        line(top[0] - 8, top[1] + 1, top[0] + 8, top[1] + 1, d.L.ramp.accent[1]);
      },
    });
  },
  motion: {
    // Palms open, as if asking what it will be.
    idle: s => ({ ...s, near: hand(s.near, [-3, 6], { fist: 'open' }), far: hand(s.far, [-5, 7], { fist: 'open' }) }),
    // A waddle.
    walk: (s, f) => {
      const x = Math.sin(f / 8 * Math.PI * 2) * 3.5;
      const up = stride(shiftArms(lift(s, x, 0), x, 0), 0.75, 0.8);
      return { ...up, pelvis: by(up.pelvis, [x * 0.6, 0]), near: hand(up.near, [-3, 7], { fist: 'open' }), far: hand(up.far, [-6, 7], { fist: 'open' }) };
    },
  },
});

// P7 HOODED STUDENT: thin and slouched, purple hood, headphones and a big backpack.
const P7 = fighter('P7', {
  coat: '#c29af0', pants: '#26222e', trim: '#f4f1e8', skin: '#c98f70', hair: '#1c1620', boot: '#eae6dc',
  accent: '#2a8a8e', gear: '#c29af0',
}, {
  body: {
    legs: 0.98, torso: 0.9, arm: 1.02, width: 0.86, shoulder: 5, chest: 9.4, waist: 9, hips: 8.4,
    sleeve: [5.6, 5, 5.4], forearm: [3.4, 2.4], thigh: [5.2, 3.8, 3], hunch: 6, head: [3, 2], neck: 3,
  },
  legwear: 'trousers', footwear: 'chunky',
  head: {
    hat: [-1, -2, [
      '.........kkkkkk',
      '......kkkCCCCCCkkk',
      '....kkBCCCCCCCCCCCkk',
      '...kBBCCCCCCCCCCCCCCk',
      '..kABBCCCCCCCCCCCCCCk',
      '..kABBBBCCCCCCCCCCCCCk',
      '..kABBBBBBBCCCCCCCCCCk',
      '..kABBBBBAAAAAAAAACCCk',
      '..kABBBBAkkkkkkkkkACCk',
      '..kABBBAkhhhhhhhhhkACk',
      '..kABBBAkhhhhhHHHhhkkk',
      '..kABBBAkhhkkhhkkHHk',
      '..kABBBAk..k..k..kk',
      '..kABBBBAk',
      '..kAABBBAk',
      '..kAABBBBAk',
      '...kAABBBBAk',
      '....kkABBBBAk',
      '......kkAAAAk',
      '........kkkk',
    ]],
    features: [
      // Headphones over the hood: band and cup.
      [3, -1, [
        '.....kkkkkk',
        '...kkvvvvvvkk',
        '..kvvkkkkkkvvk',
        '.kvvk......kvk',
        '.kvk........k',
        '.kvk',
        '.kvk',
        '.kvk',
      ]],
      [3, 8, [
        '.kkkkk',
        'kvvvvWk',
        'kvQQqWk',
        'kvQQqWk',
        'kvQqqWk',
        'kvvvWWk',
        '.kkkkk',
      ]],
    ],
  },
  coat: { bottom: 9, flare: 0.35 },
  behind(d) {
    // Backpack, strapped high.
    d.part('accent', [d.cap(d.at(d.pose.chest, -12, 3), d.at(d.waist, -13, 0), 7.4, 8.2)], {
      details: ({ line }) => {
        line(...d.at(d.pose.chest, -20, -1), ...d.at(d.pose.chest, -10, -2), d.L.ramp.accent[0]);
        line(...d.at(d.waist, -20, 0), ...d.at(d.waist, -12, 0), d.L.ramp.accent[3]);
      },
    });
  },
  torso({ line }, d) {
    line(...d.at(d.pose.chest, -6, 9), ...d.at(d.waist, -5, 3), d.L.ramp.accent[1]);
    line(...d.at(d.pose.chest, -5, 9), ...d.at(d.waist, -4, 3), d.L.ramp.accent[2]);
    line(...d.at(d.waist, -5, 2), ...d.at(d.waist, 9, 2), d.L.ramp.gi[0]);
    line(...d.at(d.waist, -5, 2), ...d.at(d.waist, -8, -4), d.L.ramp.gi[0]);
    line(...d.at(d.pose.chest, 2, 7), ...d.at(d.pose.chest, 3, -3), d.L.ramp.white[2]);
    line(...d.at(d.pose.chest, 7, 7), ...d.at(d.pose.chest, 8, -1), d.L.ramp.white[2]);
  },
  motion: {
    // Slouched with the hands hanging loose.
    idle: (s, f) => ({ ...s, near: hand(s.near, [-1, 13], { fist: 'open' }), far: hand(s.far, [-9, 17], { fist: 'open' }) }),
    // Feet barely leave the ground.
    walk: (s, f) => {
      const swing = Math.sin(f / 8 * Math.PI * 2) * 6;
      const up = stride(s, 0.8, 0.35);
      return { ...up, near: hand(up.near, [-4 + swing, 14], { fist: 'open' }), far: hand(up.far, [-10 - swing, 15], { fist: 'open' }) };
    },
  },
});

// P8 COMMUTER: lanky cyclist in an orange rain jacket, helmet and messenger bag.
const P8 = fighter('P8', {
  coat: '#e86a0c', pants: '#1f222e', trim: '#dfe8ee', skin: '#f0c2a0', hair: '#8a4a26', boot: '#2a2a36',
  accent: '#41513f', gear: '#e8eef0',
}, {
  body: {
    legs: 1.12, torso: 0.94, arm: 1.08, width: 0.92, shoulder: 6, chest: 9.2, waist: 7.2, hips: 7,
    sleeve: [5.6, 4.6, 4.2], forearm: [3.6, 2.6], thigh: [6, 4.4, 3.2], hunch: 3, head: [1, 0], neck: 3.2,
  },
  legwear: 'trousers', footwear: 'shoes', ankleBands: true,
  head: {
    hat: [-5, 0, [
      '...........kkkkkkkkk',
      '........kkkvvvvvvvvvkk',
      '......kkvvvvqqvvvqqvvvk',
      '....kkvvvvqqvvvqqvvvvvvk',
      '..kkwwvvqqvvvqqvvvqqvvvvk',
      'kkWwwwwvvvvvvvvvvvvvvvvvk',
      '..kkWwwwwwwwwwwwwwwwwwwwwk',
      '....kkkWWWWWWWWWWWWWWWWWk',
      '........kkkkkkkkkkkkkkkk',
      '........khhhhhHHHk',
      '......khhhhHhknk',
      '...............nk',
      '...............nk',
      '................nk',
      '................nk',
      '.................nk',
      '.................nk',
      '..................nk',
      '...................nn',
    ]],
    features: [],
    face: beard(7, ['H', 'h']),
  },
  torso({ line }, d) {
    line(...d.at(d.pose.chest, 3, 10), ...d.at(d.waist, 3, -4), d.L.line.gi);
    for (const [rise, tone] of [[1, 3], [0, 2], [-1, 1]]) {
      line(...d.at(d.pose.chest, -10, rise - 3), ...d.at(d.pose.chest, 11, rise - 3), d.L.ramp.white[tone]);
    }
    line(...d.at(d.pose.pelvis, -9, 0), ...d.at(d.pose.pelvis, 9, 0), d.L.ramp.white[2]);
    // Bag strap across the chest.
    line(...d.at(d.pose.chest, 7, 9), ...d.at(d.waist, -7, 0), d.L.ramp.accent[1]);
    line(...d.at(d.pose.chest, 6, 9), ...d.at(d.waist, -8, 0), d.L.ramp.accent[0]);
  },
  front(d) {
    // Messenger bag on the hip.
    d.part('accent', [d.cap(d.at(d.pose.pelvis, -10, 2), d.at(d.pose.pelvis, -6, -4), 7, 6.4)], {
      details: ({ line }) => {
        line(...d.at(d.pose.pelvis, -17, 2), ...d.at(d.pose.pelvis, -2, 2), d.L.ramp.accent[0]);
        line(...d.at(d.pose.pelvis, -11, 2), ...d.at(d.pose.pelvis, -8, 2), '#ffd95c');
      },
    });
  },
  motion: {
    // Lead palm out to stop you, the other hand on the strap.
    idle: (s, f) => ({ ...s, near: hand(s.near, [4, 2]), far: hand(s.far, [6, -2], { fist: 'open' }) }),
    // Brisk, long steps.
    walk: (s, f) => {
      const swing = Math.sin(f / 8 * Math.PI * 2) * 11;
      const up = stride(s, 1.35, 1.1);
      return { ...up, near: hand(up.near, [-4 + swing, 10]), far: hand(up.far, [-12 - swing, 9]) };
    },
  },
});

export const LOOKS = { P1, P2, P3, P4, P5, P6, P7, P8 };
