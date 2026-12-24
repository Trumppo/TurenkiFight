# Pixel art: sheets, layers and how to edit them

Pilot scope (task `ART-PILOT-PIXEL`): fighter look **P1** and the **Turenki station** backdrop.
Everything else still uses the earlier code-drawn and SVG art. All of it is original and CC0
(`LICENSE-ASSETS`); no third-party images are used.

## Files

| File | What it is |
| --- | --- |
| `public/assets/fighters/p1.png` + `p1.json` | 1280x896 sheet of 160x112 cells, one row per animation, Aseprite JSON |
| `public/assets/station/pixel/{sky,clouds,far,station,platform}.png` | 640x360 layers, back to front |
| `scripts/art/fighterP1.mjs`, `stationBackground.mjs` | the generators that wrote those files (`pixelkit.mjs` is their toolkit) |

One texel is one pixel of the 640x360 backbuffer. Open `?art=classic` to see the previous art.

## Editing by hand

Both editors are free. In **LibreSprite** use *File > Import Sprite Sheet* with 160x112 cells, edit,
then *File > Export Sprite Sheet* back over `p1.png` with the same grid (no trim, no padding). In
**Pixelorama** import the PNG as a sprite sheet with 8 columns and 8 rows and export it the same way.
While the grid stays the same, `p1.json` needs no change. Layers are ordinary PNGs.

**After a hand edit, do not rerun the generator for that file: it overwrites it.**

```bash
node scripts/art/fighterP1.mjs          # rewrites p1.png and p1.json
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

## Adding the next fighter

Add its files and one line to `FIGHTER_SHEETS` in `src/game/presentation/fighterArt.ts`.

## Before and after

Real game renders, `?art=classic` against the new art.

![Match before and after](pilot-pixel/before-after-match.png)

P1 poses at 1x (top: before, bottom: after):

![P1 poses 1x](pilot-pixel/before-after-p1-1x.png)

At 4x:

![P1 poses 4x](pilot-pixel/before-after-p1-4x.png)
