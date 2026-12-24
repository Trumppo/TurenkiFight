// The eight fighter costumes. Colours, gear and names of parts follow the
// code-drawn wardrobe (localFighterArt.ts), so each slot stays recognisable.
// Proportions change the drawing only: reach and hitboxes belong to the rules.
//
//   sx, sy  width and height of the skeleton around the feet
//   bulk    thickness of torso and limbs

const INK = '#1a1022';

const channels = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
export const mix = (a, b, t) => '#' + channels(a).map((v, i) => Math.round(v + (channels(b)[i] - v) * t)
  .toString(16).padStart(2, '0')).join('');

/** Four tones, darkest first. Shadows lean purple, lights lean warm. */
const ramp = (base, lit = mix(base, '#fff1d8', 0.3)) => [mix(base, '#2a0f33', 0.55), mix(base, '#2a0f33', 0.28), base, lit];
const edge = base => mix(base, '#14091c', 0.62);

/** Pixel-map letters: hair h H j J, skin d S s l, headgear A B C, trim T U. */
function palette(hair, skin, gear, trim) {
  return {
    k: INK, h: hair[0], H: hair[1], j: hair[2], J: hair[3],
    d: skin[0], S: skin[1], s: skin[2], l: skin[3],
    A: gear[1], B: gear[2], C: gear[3], T: trim[2], U: trim[1],
    w: '#e4dcd2', v: '#fffaec', W: '#aaa0b6',
    e: '#fff6e6', p: '#180d1c', m: '#7c2f3c', t: '#fff1dc',
  };
}

const hairRamp = base => [mix(base, '#0e0814', 0.45), base, mix(base, '#c8906a', 0.25), mix(base, '#ffd9b0', 0.42)];

/** A wardrobe row: jacket, lit fabric, trousers, trim, skin, hair. */
function dressed(id, [coat, lit, pants, trim, skin, hair], extra) {
  const ramps = {
    gi: ramp(coat, lit), pants: ramp(pants), skin: ramp(skin, mix(skin, '#fff1d8', 0.45)),
    white: ramp(trim, mix(trim, '#ffffff', 0.55)), belt: ramp('#3a3148'), hair: hairRamp(hair), boot: ramp('#4a3b50', '#766170'),
  };
  return {
    id, sx: 1, sy: 1, bulk: 1, wraps: false, shoes: true, gloves: false, sleeves: true, tails: null, skirt: 0,
    ...extra,
    ramp: ramps,
    line: {
      gi: edge(coat), pants: edge(pants), skin: edge(skin), white: edge(mix(trim, '#463d5e', 0.5)),
      belt: '#08060c', hair: edge(hair), boot: '#140d1a',
    },
    palette: palette(ramps.hair, ramps.skin, ramp(extra.gear ?? coat, extra.gearLit), ramps.white),
  };
}

// ---------------------------------------------------------------- head tops
// Rows 0-9 above the face, 22 wide, facing right. The face starts on row 10.
const CAP = [ // billed cap, brim forward
  '', '', '.......kkkkkkk', '.....kkCCCCCCBkk', '....kBCCCCCCCCBBk', '...kBBCCCCCCCBBBBk',
  '...kBBBBBBBBBBBBBk', '..kTTTTTTTTTTTTTTk', '..khhhhhhkAAAAAAAAAAAk', '.khhhhhhhkkkkkkkkkkkk',
];
const SPIKES = [ // untamed hair
  '......k....k..k', '.....kJk..kJkkJk', '....kjJjkkjJjjJjk', '...kHjjJJjJJjJJjjk', '...kHHjjjjJJJJJJjk',
  '..kHHHHjjjjjjjjjjk', '..khHHHHHHHjjjjHHk', '..khhHHHHHHHHHHHHk', '..khhhhhhHHHHHHHHk', '.khhhhhhkssssllllsk',
];
const BERET = [ // soft, tilted back, with a pin
  '', '', '......kkkkkkkk', '...kkkCCCCCCCCkkk', '.kkBBCCCCCCCCCCCCk', 'kABBBBCCCCCCCCCCBBk',
  'kAABBBBBBBBBBBBBBBk', '.kAAAAAAAAAAAATTAk', '..khHHHHHHHkkkkkkk', '.khhhhHHkssssjjssk',
];
const HOOD = [ // pointed hood around the face
  '.....kkkk', '....kCCCCkkkk', '...kBCCCCCCCCkk', '..kBBCCCCCCCCCCk', '.kABBCCCCCCCCCCCk', '.kABBBBBBBCCCCCCCk',
  '.kABBBBAAAAAAABCCk', 'kABBBAAAAAAAAAABCk', 'kABBAAhhhhhhhhABCk', 'kABBAhhkssssllsABk',
];
const BEANIE = [ // knit cap with a pom
  '.........kkk', '........kvwwk', '........kwWwk', '......kkkkkkkk', '.....kBCCCCCCCBk', '....kBCCCCCCCCCBk',
  '...kBBBBBBBBBBBBBk', '..kTTTTTTTTTTTTTTk', '..kUTUTUTUTUTUTUTk', '.khhhhHhkssssllllsk',
];
const PONY = [ // swept back to a high tie
  '', '........kkkkk', '....kkkkkjJJJJkk', '...kTTTkjjJJJJJJk', '...kTTTHjjjjJJJJJk', '..khHHHHjjjjjJJJJjk',
  '..khHHHHHjjjjjjjJJk', '..khhHHHHHHHHjjjjjk', '..khhhhHHkkkkkHHjjk', '.khhhhHhkssssllkHk',
];
const FLAT_CAP = [ // wide and low, short peak
  '', '', '', '......kkkkkkkkkk', '....kkCCCCCCCCCCkk', '..kkBBCCCCCCCCCCCCk', '.kABBBBBBBBBBBBBBBBkk',
  '.kAATTTTTTTTTTTTTAAAAk', '..khhhhhhhhhhkkkkkkkk', '.khhhhhhkssssllllsk',
];

/** Beard: the lower face turns to hair, the mouth stays. */
const bearded = rows => rows.map((row, y) => (y < 5 ? row
  : [...row].map((c, x) => (x >= 8 && (c === 's' || c === 'S' || c === 'l' || c === 'd') ? (y > 7 ? 'h' : 'H') : c)).join('')));
/** Hood: the hair behind the face is the hood itself. */
const hooded = rows => rows.map(row => row.replace(/[hH]/g, c => (c === 'h' ? 'A' : 'B')));

export const LOOKS = {
  // P1 keeps the exact colours of the approved pilot.
  P1: {
    id: 'P1', sx: 1, sy: 1, bulk: 1, wraps: true, shoes: false, gloves: false, sleeves: true, tails: 'headband', skirt: 0,
    torso: 'gi', belt: 'knot', headTop: null,
    ramp: {
      gi: ['#561532', '#8c1f38', '#c9343a', '#f0644a'],
      pants: ['#45122f', '#701a34', '#a22a36', '#cc4640'],
      skin: ['#7c3b45', '#ad5f4e', '#dc956d', '#f8c795'],
      white: ['#6f6488', '#aaa0b6', '#e4dcd2', '#fffaec'],
      belt: ['#0e0b16', '#1d1929', '#322c42', '#4c4560'],
    },
    line: { gi: '#38091f', pants: '#2e071d', skin: '#54232f', white: '#463d5e', belt: '#08060c' },
    palette: palette(['#26131f', '#43222a', '#6d3a34', '#955140'], ['#7c3b45', '#ad5f4e', '#dc956d', '#f8c795'],
      ramp('#c9343a'), ['#6f6488', '#aaa0b6', '#e4dcd2', '#fffaec']),
  },
  // Athlete in a track jacket and billed cap.
  P2: dressed('P2', ['#315d99', '#548dc4', '#283653', '#ffcd57', '#b98268', '#312637'],
    { torso: 'jacket', belt: 'none', headTop: CAP, sy: 1.02, bulk: 0.95, stripe: true }),
  // Heavyweight in a boxing vest: bare arms and gloves.
  P3: dressed('P3', ['#a35137', '#df8651', '#433348', '#ffe1a0', '#ac7059', '#332737'],
    { torso: 'vest', belt: 'buckle', headTop: SPIKES, face: bearded, sx: 1.12, sy: 1.07, bulk: 1.28, sleeves: false, gloves: true }),
  // Tall and narrow, long coat and beret.
  P4: dressed('P4', ['#396a58', '#79a57b', '#313e46', '#ece0b2', '#e1b395', '#633f45'],
    { torso: 'longcoat', belt: 'buckle', headTop: BERET, gear: '#2f5a4c', gearLit: '#6f9c78', sx: 0.93, sy: 1.09, bulk: 0.86, skirt: 1, long: true, hem: true }),
  // Hood up, long teal scarf.
  P5: dressed('P5', ['#615085', '#a18cc1', '#373448', '#83dfcb', '#bd8164', '#342d46'],
    { torso: 'hoodie', belt: 'none', headTop: HOOD, face: hooded, tails: 'scarf', sx: 0.97, sy: 0.97, skirt: 0.35 }),
  // Short and stocky, knit cap and work coat.
  P6: dressed('P6', ['#9a5832', '#d99451', '#353c50', '#ffe6ab', '#e3ad8b', '#593c39'],
    { torso: 'workcoat', belt: 'buckle', headTop: BEANIE, gear: '#9a5832', gearLit: '#d99451', sx: 1.08, sy: 0.88, bulk: 1.22, skirt: 0.3 }),
  // Small and quick, high ponytail and tunic.
  P7: dressed('P7', ['#406577', '#79a5b0', '#323b50', '#ee8863', '#bd826e', '#483743'],
    { torso: 'tunic', belt: 'sash', headTop: PONY, tails: 'ponytail', sx: 0.9, sy: 0.89, bulk: 0.83, skirt: 0.62, hem: true }),
  // Broad commuter in a waistcoat and flat cap.
  P8: dressed('P8', ['#775060', '#b07887', '#3c3647', '#f4be67', '#e0a286', '#493340'],
    { torso: 'waistcoat', belt: 'buckle', headTop: FLAT_CAP, gear: '#5d4657', gearLit: '#9c7a86', sx: 1.1, sy: 1.0, bulk: 1.14 }),
};
