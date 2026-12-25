import type Phaser from 'phaser';
import { throwPhase } from '../simulation/bodyThrow';
import type { Fighter } from '../simulation/types';
import { fighterMarkerOffset } from './fighterMarker';
import { FRAMES_PER_POSE, POSES, type FighterPose } from './fighterSprites';
import { VIEWPORT } from './viewport';

// Art is authored facing right. (44,112) is the world foot anchor.
// Slot ownership and combat reach never depend on these display dimensions.
export const LOCAL_FIGHTER_SCALE = 0.5;
export const localFighterKey = (id: string, pose: FighterPose, frame: number) =>
  `local-fighter-${id}-${pose}-${frame % FRAMES_PER_POSE}`;

/** KO and hit tints shared by local and online matches. `hitActive` must be false under reduced motion. */
export function applyLocalFighterTint(
  sprite: Phaser.GameObjects.Image, fighter: Fighter, hitActive: boolean, tick: number,
): void {
  if (fighter.eliminated) {
    // Multiply tint darkens a KO without hiding its outline, gear or uniform.
    sprite.setTint(0x8995a0).setAlpha(0.92);
  } else if (hitActive) {
    // Keep one strong retro hit-pop frame in each six-tick cycle, then show the
    // character's pixels on the remaining flash frames so the silhouette persists.
    if (tick % 6 === 0) sprite.setTintFill(0xffe3a0).setAlpha(1);
    else sprite.setTint(0xffe3a0).setAlpha(1);
  } else {
    sprite.clearTint();
    sprite.setAlpha(1);
  }
}

/** Slot tag anchor: follows the fallen head on KO, otherwise fans out above the fighter. */
export function localFighterMarkerPosition(
  fighter: Fighter, _look: string = fighter.id, koAnchor?: { x: number; y: number },
): { x: number; y: number } {
  const x = Math.round(fighter.x), y = Math.round(fighter.y) - Math.round(fighter.z);
  if (fighter.eliminated || fighter.koTimer > 0) {
    if (koAnchor) return { x: x + koAnchor.x * (fighter.facing < 0 ? -1 : 1), y: y + koAnchor.y };
    // Code-drawn KO pose: high enough to clear the widest lying costume.
    return { x: x + 10 * (fighter.facing < 0 ? -1 : 1), y: y - 30 };
  }
  const offset = fighterMarkerOffset(fighter.id);
  // A body overhead fills the tag's spot: the carrier's tag steps back.
  const aside = throwPhase(fighter) === 'carry' ? -34 * (fighter.facing < 0 ? -1 : 1) : 0;
  const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
  return {
    x: clamp(x + offset.x + aside, 14, VIEWPORT.logicalWidth - 14),
    // The boss stands taller than the fighters the offsets were drawn for.
    y: clamp(y + offset.y - (fighter.enemy === 'boss' ? 8 : 0), 12, VIEWPORT.logicalHeight - 12),
  };
}

type Costume = readonly [string, string, string, string, string, string, number];
// jacket, lit fabric, trousers, signature trim, skin, hair, shoulder width
const wardrobe: readonly Costume[] = [
  ['#ad404e','#eb7065','#34405a','#ffe2a0','#dfa37d','#452d3a',23], // tied headband / wrapped gi
  ['#315d99','#548dc4','#283653','#ffcd57','#b98268','#312637',24], // billed cap / track jacket
  ['#a35137','#df8651','#433348','#ffe1a0','#ac7059','#332737',30], // heavyweight / boxing vest
  ['#396a58','#79a57b','#313e46','#ece0b2','#e1b395','#633f45',21], // beret / long coat
  ['#615085','#a18cc1','#373448','#83dfcb','#bd8164','#342d46',23], // hood / scarf
  ['#9a5832','#d99451','#353c50','#ffe6ab','#e3ad8b','#593c39',26], // knit cap / work coat
  ['#406577','#79a5b0','#323b50','#ee8863','#bd826e','#483743',20], // high ponytail / tunic
  ['#775060','#b07887','#3c3647','#f4be67','#e0a286','#493340',28], // flat cap / waistcoat
];
type Pt = [number,number];

// Shared by the drawing and the item anchor, so a held item cannot drift off the hand.
const bobOf = (pose: FighterPose, f: number) =>
  pose==='jump'||pose==='jumpkick' ? -[2,5,8,4][f] : pose==='walk'||pose==='depth' ? [0,-2,0,-2][f] : [0,-1,-2,-1][f];
const leanOf = (pose: FighterPose, f: number) =>
  pose==='hit' ? [-4,-7,-4,-1][f] : pose==='punch' ? [0,4,7,2][f] : pose==='kick'||pose==='jumpkick' ? -3 : 0;
/** Front hand relative to the chest. */
const frontHandOf = (pose: FighterPose, f: number): Pt =>
  pose==='punch' ? ([[21,4],[28,2],[34,-1],[24,3]] as Pt[])[f] : pose==='hit' ? [25,-3] : [22,4];
const chestOf = (pose: FighterPose, f: number): Pt => [40+leanOf(pose,f), 43+bobOf(pose,f)];

/**
 * Where a held item sits in a code-drawn frame: pixel of the 88x112 texture,
 * item direction and drawing order. A knocked out fighter holds nothing.
 */
export function localFighterHand(pose: FighterPose, frame: number):
  { x: number; y: number; angle: number; front: boolean } | undefined {
  if (pose === 'ko') return undefined;
  const f = frame % FRAMES_PER_POSE;
  const chest = chestOf(pose, f), hand = frontHandOf(pose, f);
  const angle = pose==='jump'||pose==='hit'||(pose==='punch'&&f===0) ? 0 : 45;
  return { x: chest[0]+hand[0], y: chest[1]+hand[1], angle, front: true };
}

/** The thrower's stages and the guard; the code-drawn art poses both arms for them. */
export type LocalThrowTag = 'grab' | 'lift' | 'throw-body' | 'guard';
/** Hands and elbows relative to the chest, plus how far the body crouches and leans. */
type ThrowArms = { bob: number; lean: number; fh: Pt; fe: Pt; rh: Pt; re: Pt; angle: number; holds: boolean };
const arms = (bob: number, lean: number, fh: Pt, fe: Pt, rh: Pt, re: Pt, holds = false, angle = 0): ThrowArms =>
  ({ bob, lean, fh, fe, rh, re, angle, holds });
const THROW_ARMS: Readonly<Record<LocalThrowTag, readonly ThrowArms[]>> = {
  grab: [
    arms(0, 2, [24, 6], [17, 12], [10, 8], [-10, 16]),
    arms(5, 6, [28, 14], [20, 13], [18, 16], [-4, 18]),
    arms(10, 7, [27, 22], [20, 17], [18, 24], [0, 21]),
  ],
  // Crouched with a hold, up to the chest, overhead.
  lift: [
    arms(14, 8, [27, 30], [21, 18], [15, 30], [-3, 22], true),
    arms(6, 3, [24, 2], [21, 14], [8, 4], [-12, 16], true),
    arms(0, 0, [14, -34], [21, -12], [-14, -34], [-21, -12], true),
  ],
  // Two frames with the body, two after letting go.
  'throw-body': [
    arms(0, -4, [10, -34], [20, -14], [-16, -32], [-22, -10], true, 350),
    arms(2, 4, [22, -28], [23, -8], [4, -32], [-16, -14], true, 20),
    arms(4, 8, [31, 4], [23, 3], [20, 8], [-2, 12]),
    arms(2, 3, [24, 8], [18, 14], [-10, 8], [-16, 14]),
  ],
  // Forearms up in front of the face, then braced.
  guard: [
    arms(3, -2, [15, -10], [21, 8], [8, -2], [-4, 16]),
    arms(5, -3, [16, -16], [22, 4], [11, -8], [0, 14]),
  ],
};
export const LOCAL_THROW_FRAMES: Readonly<Record<LocalThrowTag, number>> = {
  grab: THROW_ARMS.grab.length, lift: THROW_ARMS.lift.length, 'throw-body': THROW_ARMS['throw-body'].length,
  guard: THROW_ARMS.guard.length,
};
export const isLocalThrowTag = (tag: string): tag is LocalThrowTag => tag in THROW_ARMS;
export const localThrowKey = (id: string, tag: LocalThrowTag, frame: number) => `local-fighter-${id}-${tag}-${frame}`;

/** Where the carried body goes in a code-drawn frame: pixel of the 88x112 texture and its turn. */
export function localThrowCarry(tag: LocalThrowTag, frame: number): { x: number; y: number; angle: number } | undefined {
  const pose = THROW_ARMS[tag][frame];
  if (!pose?.holds) return undefined;
  return {
    x: 40 + pose.lean + (pose.fh[0] + pose.rh[0]) / 2,
    y: 43 + pose.bob + (pose.fh[1] + pose.rh[1]) / 2,
    angle: pose.angle,
  };
}

export function createLocalFighterArt(scene: Phaser.Scene): void {
  wardrobe.forEach((colors,i) => {
    for (const pose of POSES) for (let frame=0; frame<FRAMES_PER_POSE; frame++) {
      const key = localFighterKey('P'+(i+1),pose,frame);
      if (scene.textures.exists(key)) continue;
      const tex = scene.textures.createCanvas(key,88,112);
      if (!tex) throw new Error('Cannot create '+key);
      drawLocalFighter(tex.context,i,colors,pose,frame);
      tex.refresh();
    }
    for (const tag of Object.keys(THROW_ARMS) as LocalThrowTag[]) THROW_ARMS[tag].forEach((arms, frame) => {
      const key = localThrowKey('P'+(i+1), tag, frame);
      if (scene.textures.exists(key)) return;
      const tex = scene.textures.createCanvas(key,88,112);
      if (!tex) throw new Error('Cannot create '+key);
      drawLocalFighter(tex.context,i,colors,'idle',0,arms);
      tex.refresh();
    });
  });
}

function drawLocalFighter(g: CanvasRenderingContext2D,i:number,colors:Costume,pose:FighterPose,f:number,thrown?:ThrowArms) {
  const [coat,lit,pants,trim,skin,hair,width] = colors;
  const ink='#242133',far='#444052',boot='#373044', leather='#766170',light='#ffe0b0';
  const poly=(c:string,...v:number[])=>{g.fillStyle=c;g.beginPath();g.moveTo(v[0],v[1]);for(let k=2;k<v.length;k+=2)g.lineTo(v[k],v[k+1]);g.closePath();g.fill();};
  const box=(c:string,x:number,y:number,w:number,h:number)=>{g.fillStyle=c;g.fillRect(x,y,w,h);};
  const line=(c:string,w:number,...pts:Pt[])=>{g.strokeStyle=c;g.lineWidth=w;g.lineJoin='round';g.lineCap='round';g.beginPath();g.moveTo(...pts[0]);pts.slice(1).forEach(p=>g.lineTo(...p));g.stroke();};
  const walk=pose==='walk'||pose==='depth', leap=pose==='jump'||pose==='jumpkick', kick=pose==='kick'||pose==='jumpkick';
  const hit=pose==='hit', punch=pose==='punch', stride=walk?[0,7,0,-7][f]:0;
  g.save();
  if(pose==='ko'){ // Rotate the complete costume around its hips, then fit the fallen pose inside the cel.
    g.translate(45,99-[3,1,0,0][f]);g.scale(.73,.73);g.rotate(1.48);g.translate(-40,-63);
  }
  const bob=thrown ? thrown.bob : bobOf(pose,f);
  const lean=thrown ? thrown.lean : leanOf(pose,f);
  const hip:Pt=[39,69+bob], chest:Pt=thrown ? [40+lean,43+bob] : chestOf(pose,f);
  const leg=(rear:boolean)=>{
    const x=hip[0]+(rear?-6:5);
    let knee:Pt=rear?[30-stride,84+bob]:[52+stride,83+bob];
    let foot:Pt=rear?[21-stride,103]:[59+stride,103];
    if(kick&&!rear){knee=[[49,77],[59,68],[62,65],[51,72]][f] as Pt;foot=[[52,89],[67,74],[79,57],[58,84]][f] as Pt;}
    if(leap&&(rear||!kick)){knee=rear?[22,77+bob]:[55,72+bob];foot=rear?[18,88+bob]:[63,86+bob];}
    line(ink,14,[x,hip[1]],knee,foot);line(rear?far:pants,10,[x,hip[1]],knee,foot);
    line(rear?'#595063':lit,2,[x+2,hip[1]+4],[knee[0]+2,knee[1]-1]);
    const [a,b]=foot;poly(ink,a-6,b-4,a+3,b-5,a+6,b,a+9,b+1,a+9,b+5,a-7,b+5);
    box(boot,a-5,b-3,8,6);box(leather,a-5,b+2,12,2);
  };
  leg(true);leg(false);
  g.save();g.translate(chest[0],chest[1]);
  const arm=(rear:boolean)=>{
    const sh:Pt=rear?[-width/2+2,3]:[width/2-2,4];
    let elbow:Pt=rear?[-17,14]:[17,17], hand:Pt=rear?[-15,0]:frontHandOf(pose,f);
    if(punch&&!rear)elbow=[[15,14],[21,9],[21,3],[16,11]][f] as Pt;
    if(hit){elbow=rear?[-19,10]:[20,8];if(rear)hand=[-23,-1];}
    if(walk&&rear){elbow=[-14-stride/2,15];hand=[-12-stride/2,4];}
    if(thrown){elbow=rear?thrown.re:thrown.fe;hand=rear?thrown.rh:thrown.fh;}
    line(ink,10,sh,elbow,hand);line(rear?far:coat,7,sh,elbow);line(rear?'#a87868':skin,6,elbow,hand);
    const [x,y]=hand;box(ink,x-4,y-4,9,8);box(i===2?coat:skin,x-3,y-3,7,6);box(i===2?lit:light,x-2,y-3,5,2);
    box(trim,x-3,y+3,6,2);
  };
  arm(true);
  const w=width/2, hem=i===3?34:i===6?30:25;
  poly(ink,-w-2,1,-7,-5,6,-5,w+2,0,w,10,w-4,22,w-1,hem,-w+1,hem,-w+3,16);
  poly(coat,-w,2,-6,-3,6,-3,w,2,w-2,10,w-6,21,w-3,hem-2,-w+3,hem-2,-w+5,14);
  poly(lit,-w+1,2,-6,-3,-1,-3,-5,4,-w+5,8);
  if(i===0||i===3){poly(trim,-6,-3,1,4,7,-4,9,-2,1,10,-8,-1);line(ink,2,[1,10],[-3,20]);}
  else if(i===2||i===7){poly(trim,-5,-3,5,-3,2,12,-2,12);poly(lit,-w,3,-7,0,-3,15,-8,12);}
  else if(i===5){box(trim,-w+2,7,width-4,4);box(ink,-6,15,7,4);}
  else {poly(trim,-w+1,3,-w,6,w-5,19,w-4,15);box(lit,2,5,5,2);}
  box(ink,-w+3,21,width-6,4);box(trim,1,21,5,3);
  // Separate the face from the shoulders with a neck, a jaw shadow and one eye.
  box(ink,-4,-11,11,10);box(skin,-2,-10,7,8);
  poly(ink,-10,-21,-7,-29,3,-31,10,-27,11,-20,14,-16,11,-14,10,-8,4,-5,-4,-7,-9,-13);
  poly(skin,-7,-21,-5,-26,4,-28,8,-25,9,-19,12,-16,9,-15,8,-10,3,-7,-4,-10);
  box(light,6,-22,3,3);box(ink,7,-20,3,2);box('#965e53',4,-12,5,2);
  poly(hair,-9,-12,-12,-21,-9,-29,-3,-33,6,-32,11,-27,8,-24,0,-25,-4,-20,-5,-13);
  if(i===0){box(trim,-10,-24,20,3);poly(trim,-9,-22,-17,-17,-19,-19,-11,-25);}
  if(i===1||i===7){poly(ink,-12,-23,-10,-30,-3,-34,6,-33,11,-26,17,-25,17,-22);poly(i===1?lit:trim,-10,-25,-8,-30,0,-32,7,-30,10,-25);box(i===1?trim:coat,-9,-25,24,2);}
  if(i===2){poly(hair,-8,-29,-7,-34,-2,-32,0,-36,3,-33,6,-35,9,-29);box(hair,-3,-11,6,4);}
  if(i===3){poly(ink,-13,-25,-11,-31,-2,-34,8,-32,12,-29,9,-25);poly(lit,-11,-27,-9,-30,-1,-32,8,-30,9,-28);box(trim,6,-29,3,2);}
  if(i===4){poly(ink,-12,-9,-15,-19,-12,-30,-5,-35,5,-35,12,-27,9,-24,1,-27,-5,-22,-5,-15,0,-7);poly(lit,-12,-17,-11,-28,-4,-33,4,-33,9,-28,0,-30,-8,-24);poly(trim,-9,-8,-3,-5,8,-8,9,-4,1,1,-8,-3);}
  if(i===5){poly(coat,-11,-24,-10,-30,-5,-34,3,-35,8,-32,10,-25);box(trim,-11,-26,22,4);box(lit,-5,-34,8,3);}
  if(i===6){poly(hair,-7,-28,-15,-32,-21,-28,-23,-19,-18,-9,-13,-7,-16,-19,-13,-25,-7,-24);box(trim,-13,-29,4,6);}
  arm(false);g.restore();g.restore();
}
