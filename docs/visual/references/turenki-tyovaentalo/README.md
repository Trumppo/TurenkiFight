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

No photograph is traced in this layout. The earlier trace (summer view, CC BY-SA 4.0) was replaced.

## Open licence question (for the owner)

`photo.jpg` in this folder is a copy of the earlier photograph by Vihruli (CC BY-SA 4.0). The art no longer
derives from it, but this change keeps the file and the credit line `KUVA: VIHRULI  CC BY-SA 4.0  MUOKATTU`,
because `tests/arena-tyovaentalo.test.ts` and `tests/browser/tyovaentaloArena.spec.ts` pin the credit. The
owner should decide whether to remove `photo.jpg` and the credit (and change those tests), or keep them.
The 1956 archive photo is not used: it is no-derivatives.

## Editing

Coordinates are 640x360 render pixels. Edit `layout.tmj` in [Tiled](https://www.mapeditor.org/) or with a
script, then rebuild with the commands above.
