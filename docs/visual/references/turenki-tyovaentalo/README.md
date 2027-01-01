# Turengin työväentalo (Turenki Workers' House), winter

`layout.tmj` renders `public/assets/tyovaentalo/backdrop.png`:

```bash
node scripts/art/arena/build.mjs docs/visual/references/turenki-tyovaentalo/layout.tmj public/assets/tyovaentalo
node scripts/art/arena/check.mjs public/assets/tyovaentalo/backdrop.png
```

## What the art shows (TURENKI-ARENAS-2)

The house is a hand-placed winter redraw, following the owner's winter photo of the red wooden house:

- red horizontal boarding, with two steep gables in sequence: the left wing with the name lettering on its
  face, and the right wing with its attic window;
- white verges, corner boards and window frames; three-pane window on the left, two-by-two windows on the right;
- a lower middle section with a snowy porch roof and brown double doors;
- snow on all the roofs, on the sills, and on the yard, with a cleared path to the door;
- a grey overcast sky and snow-laden spruces behind.

The name `TURENGIN TYÖVÄENTALO` is plain lettering painted on the wall, not a logo.

## Licence

No photograph is in this folder or in the art, and the game shows no photo credit. The earlier photo copy
and its credit were removed with the owner's approval (2027-01-01). These files are still based on that
earlier photograph and stay CC BY-SA 4.0, credited to Vihruli (see `docs/visual/arena-pipeline/ATTRIBUTION.md`):

- `docs/visual/arena-pipeline/trace-over-photo.jpg`, `method-comparison.png`, `before-after-ingame.png`;
- the in-game captures `docs/screenshots/team-marks/local-arena-tyovaentalo.png` and
  `docs/art/body-throw/in-game-tyovaentalo.png`.

## Editing

Coordinates are 640x360 render pixels. Edit `layout.tmj` in [Tiled](https://www.mapeditor.org/) or with a
script, then rebuild with the commands above.
