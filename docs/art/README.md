# Pixel art: sheets, layers and how to edit them

Scope so far (tasks `ART-PILOT-PIXEL`, `ART-ITEMS-I1-I2`, `ART-FIGHTERS-P2-P8`): all eight fighter looks
**P1-P8**, the **bottle** and the **Turenki station** backdrop. Everything else still uses the earlier
code-drawn and SVG art. All of it is original and CC0
(`LICENSE-ASSETS`); no third-party images are used.

## Files

| File | What it is |
| --- | --- |
| `public/assets/fighters/p1.png`…`p8.png` + `.json` | 1280x1008 sheets of 160x112 cells, 72 frames in 8 columns, Aseprite JSON |
| `public/assets/items/items.png` + `items.json` | 384x192 sheet of 48x48 cells, one row per `<item>:<state>` |
| `public/assets/station/pixel/{sky,clouds,far,station,platform}.png` | 640x360 layers, back to front |
| `scripts/art/fighters.mjs` + `looks.mjs`, `items.mjs`, `stationBackground.mjs` | the generators that wrote those files (`pixelkit.mjs` is their toolkit) |

One texel is one pixel of the 640x360 backbuffer. Open `?art=classic` to see the previous art.

## Editing by hand

Both editors are free. In **LibreSprite** use *File > Import Sprite Sheet* with 160x112 cells, edit,
then *File > Export Sprite Sheet* back over the PNG with the same grid (no trim, no padding). In
**Pixelorama** import the PNG as a sprite sheet with 8 columns and 9 rows and export it the same way.
While the grid stays the same, the JSON needs no change. Layers are ordinary PNGs.

**Keep the committed JSON.** A JSON re-exported by an editor lacks the `hand`, `carry` and `grip`
fields below: held items then fall back to a fixed spot in front of the chest.

**After a hand edit, do not rerun the generator for that file: it overwrites it.**

```bash
node scripts/art/fighters.mjs           # rewrites all eight sheets
node scripts/art/fighters.mjs P3 P7     # or only the ones named
node scripts/art/items.mjs              # rewrites items.png and items.json
node scripts/art/stationBackground.mjs  # rewrites the five layers
```

## Sheet format

* Tags (required): `idle`, `walk`, `jump`, `punch`, `kick`, `jumpkick`, `hit`, `ko`.
  Depth walking reuses `walk`; respawn protection reuses `idle`.
* Any number of frames per tag; all cells one size; export without trim or rotation.
  Array and hash JSON layouts both work.
* Slices: `pivot` (feet), `portrait` (lobby preview crop), `ko-marker` (numberplate over a KO).
* Durations set the pace of `idle`, `walk`, `hit` and `ko`. For attacks they set only the
  *proportions*: each attack is stretched over the simulation's own startup, active and recovery
  ticks. Keep the durations in step with those (`MOVES` in `step.ts`) so the extended frame lands
  on the active ticks; `tests/fighter-sheet.test.ts` checks it.
* A sheet that fails to load or parse is skipped with a console warning and the built-in art is used.

## Items, hands and fighter throws

Fighter frames carry their own fields next to Aseprite's:

| Field | On | Meaning |
| --- | --- | --- |
| `hand: {x, y, angle, front}` | every frame | cell pixel of the holding fist; item direction in degrees (0 = up, clockwise, facing right); `front` draws the item over the fighter |
| `carry: {x, y, angle, front}` | frames that hold another fighter | where the carried body goes; `angle` turns its frame |
| `grip: {x, y}` | `carried`, `thrown`, and every item frame | the point of this frame that is placed on an anchor |

A held item is drawn at the hand, mirrored with the fighter, and the 5-texel circle around the hand
is redrawn over it, so fingers wrap the neck. Code-drawn fighters use `localFighterHand()` instead.

Item tags: `held` (one frame per 45 degrees around the grip), `spin` (the same turns around the
middle), `ground`, `break`. A new item needs the same four tags under its own name.

Optional fighter tags and what shows when a sheet lacks one:

| Tag | Use | Fallback |
| --- | --- | --- |
| `pickup`, `throw` | **in use**: played when an item's state changes, locally and online | `idle` (nothing), `punch` |
| `knockdown`, `down`, `getup` | **in use**: follow `knockdownTag()`, fall and get-up stretched over the state's own ticks | `hit`, `ko`, `hit` |
| `swing` | melee items, drawn only | `punch` |
| `grab`, `lift`, `throw-body` | **in use**: picking up and throwing a downed fighter ([BODY_THROW.md](../BODY_THROW.md)) | `punch`, `idle`, `throw` |
| `carried`, `thrown` | **in use**: the fighter being thrown; `carried` hangs from `grip` on the thrower's `carry` | `ko` |
| `guard` | **in use**: the standing guard ([STANDING_THROW_GUARD.md](../STANDING_THROW_GUARD.md)) | `idle` |

A knocked down fighter has three stars circling its head while lying, which a knocked out one never does;
this works for the code-drawn art too. The `down-head` slice says where a sheet's downed head is.

"Drawn only" means no rule triggers it yet. Items are planned to last by time and blink in their
last seconds; that is rules work and nothing here counts hits.

## The eight looks

One skeleton and one set of actions (`fighters.mjs`); `looks.mjs` gives every fighter its own build,
head, costume, gear, colour and way of standing and walking, matching the name in `LOOK_NAMES`. Size
and posture are drawing only: reach and hitboxes belong to the rules and are the same for everyone.

| Look | Who | Build and head | Costume and gear | Stands and walks |
| --- | --- | --- | --- | --- |
| P1 | red coat | tall, long legs, platinum ponytail | long flaring red coat, high collar, tall boots | side on, low open lead hand |
| P2 | sugar shift | sturdy, bow-legged, tweed flat cap | blue work smock, trousers, boots | square stance, fists low, short swinging steps |
| P3 | red hood | hunched hulk, huge bare arms, pointed hood | charcoal vest, red cape, hand wraps, big fists | arms hang low, rolls side to side |
| P4 | green coat | stooped, fur hat, long white beard | green greatcoat, felt boots | slow sway, short steps |
| P5 | station master | tallest, chest out, walrus moustache | red-crowned cap, cream tunic, navy striped trousers | hand behind back, stiff march |
| P6 | kiosk vendor | shortest and round, grey bun, glasses | yellow cardigan, striped apron, red slippers | open palms, waddles |
| P7 | sauna regular | round-shouldered, towel turban | pale bathrobe, towel over the shoulder, slippers | hands hang loose, slow saunter |
| P8 | moped youth | lanky, spiky dyed-blue hair | pink windbreaker, white sneakers, helmet in hand | arms out on the handlebars, bouncy steps |

Costume swap of TURENKI-FIGHTER-SKETCHES (P2, P7, P8; before and after, 4x, nearest neighbour, rows in pairs, columns idle, walk, punch):

![P2, P7 and P8 before and after](fighters/turenki-looks-2027-01.png)

![All eight looks](fighters/roster.png)

![Poses of all eight](fighters/roster-poses.png)

The redesign against the earlier sheets (top: before, bottom: after), in colour and as silhouettes at
game pixel size:

![Before and after](fighters/redesign-before-after.png)

![Silhouettes before and after](fighters/redesign-silhouettes.png)

The main coat colours were chosen so that no two come closer than CIE76 17 under simulated protan,
deutan or tritan vision (Machado 2009); the closest red-green pair is 25. Costumes never show the
team: in Wave mode that is in the HUD and the lobby only.

To change a look, edit its entry in `looks.mjs` and rerun the generator for that look only. Sheets are
listed in `FIGHTER_SHEETS` in `src/game/presentation/fighterArt.ts`.

In the game, all eight and a knockdown of P1 and P2 (falling, down with stars, getting up, up again,
knocked out):

![Eight fighters online](fighters/in-game-online.png)

![Knockdown of two sheet fighters](fighters/knockdown-in-game.png)

### Cost

The eight sheets are about 700 KB of PNG and 250 KB of JSON (15 KB gzipped). All are loaded at the
start, about 39 MB of decoded pixels. A frame becomes a texture of its own only the first time it is
shown, so the lobby has 6 frame textures and 8 portraits instead of several hundred.

## The pilot: before and after

Real game renders from the pilot, `?art=classic` against the first P1 sheet (P1 has since been redrawn).

![Match before and after](pilot-pixel/before-after-match.png)

P1 poses at 1x (top: before, bottom: after):

![P1 poses 1x](pilot-pixel/before-after-p1-1x.png)

At 4x:

![P1 poses 4x](pilot-pixel/before-after-p1-4x.png)

## Knockdown in the game

Online snapshots from the real rules, left to right and top to bottom: falling, down, getting up, up
again and, for comparison, knocked out.

![Knockdown](items/knockdown-in-game.png)

## Items in the game

Real renders, bottom to top of the story: pickup, holding right and left, throw, flight, shatter.
These pictures predate the P2-P8 sheets: P1 is a sheet, P2 the code-drawn art.

![Local game](items/in-game-local.png)

Online snapshots, same scenario:

![Online](items/in-game-online.png)

P1's item poses with the bottle on the anchor, and the item sheet:

![Item poses](items/item-poses.png)

Knockdown, down, get-up, grab, lift, body throw, carried, thrown and guard (the carried fighter is
composed on the `carry` anchor by the preview; the game's own render is in [BODY_THROW.md](../BODY_THROW.md)):

![Fighter throw and guard poses](items/throw-guard-poses.png)
