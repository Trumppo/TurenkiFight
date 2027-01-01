# Ravintola Mesku backdrop

`layout.tmj` renders `public/assets/mesku/backdrop.png`:

```bash
node scripts/art/arena/build.mjs docs/visual/references/mesku/layout.tmj public/assets/mesku
node scripts/art/arena/check.mjs public/assets/mesku/backdrop.png
```

This is a redraw (TURENKI-ARENAS-1), not a trace: no photograph was traced, copied or downsampled. The
front follows the composition the owner asked for: a recessed dark double door on the left, a wide
brown brick wall with a grey plinth in the middle, the restaurant window with large blue MESKU letters
on the right, and a terrace with a light railing and a blue parasol on the right edge. The asphalt in
front is kept free for the fight and the mopeds. Coordinates are hand-placed render pixels (640x360)
using the shared material kit.

The name RAVINTOLA MESKU may be used (owner statement, 2026-12-24). It is shown on a fascia above the
window and as the large MESKU board. Neither is a logo copy.

**Your own photos would improve this.** One straight-on shot of the facade with some ground, two angled
ones, and close-ups of the sign and entrance are enough to trace the real building with the pipeline's
usual method (see `docs/visual/ARENA_PIPELINE_PROPOSAL.md`).
