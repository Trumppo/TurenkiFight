# Turengin sokeritehdas: sugar factory

`layout.tmj` renders `public/assets/sokeritehdas/backdrop.png`:

```bash
node scripts/art/arena/build.mjs docs/visual/references/turenki-sokeritehdas/layout.tmj public/assets/sokeritehdas
node scripts/art/arena/check.mjs public/assets/sokeritehdas/backdrop.png
```

The beet wagons are a separate sprite, drawn by `renderBeetWagons()` in `scripts/art/hazards.mjs`
(`public/assets/hazards/beet-wagons.png`); `node scripts/art/hazards.mjs` rewrites all the hazard sprites.

This is a redraw, not a trace. The owner's photographs of the plant were only looked at for their shape:

- a tall brick chimney with three white bands, left of centre, rising well above the roof;
- a pale, multi-part plant: a tower with the name board, a long main block with two rows of windows, a
  taller-roofed right block and a corrugated hall;
- round silos and a low shed at the left, and a lattice beet hopper with a chute at the right;
- railway tracks along the back edge of the fighting area, where the shunting wagons run.

The name board reads `TURENGIN SOKERI` in plain lettering. The art has no image layer and no photo credit,
because nothing is taken from a photograph. Coordinates are hand-placed 640x360 art pixels. The logical world is 384 wide, so art pixels scale by 0.6:
the rails sit on art rows 210 and 215 (world 126 and 131), the wagon wheels stand on the upper rail, and the
fighting lane (world rows 124-150, art rows 207-250) is the yard in front of it.

The reference photographs are not committed and may not be traced. `kuvaus.md` in the owner's reference folder
lists the sources and says the usage licence is unknown.
