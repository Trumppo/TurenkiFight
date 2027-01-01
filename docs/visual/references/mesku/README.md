# Ravintola Mesku backdrop

`layout.tmj` renders `public/assets/mesku/backdrop.png`:

```bash
node scripts/art/arena/build.mjs docs/visual/references/mesku/layout.tmj public/assets/mesku
node scripts/art/arena/check.mjs public/assets/mesku/backdrop.png
```

This is a redraw, not a trace: no photograph was traced, copied or downsampled. Objects are hand-placed
render pixels (640x360) from the shared material kit, following the owner's description of the facade:

- two storeys: brown ribbed metal cladding along the top, a window row upstairs;
- the dark brick block in the centre, taller than the rest, with a grey plinth and a vertical red-and-white
  sign on its left edge;
- left of it, a white ribbed panel above the entrance, a small MESKU sign over the recessed dark double door,
  and red-and-white bollards either side of the door;
- right of it, the restaurant window: a small red RAVINTOLA above large blue MESKU, with curtains inside;
  a pair of bicycles in front;
- a terrace on the right edge with a light railing, a blue parasol and a small table.

The asphalt in front stays free for the fight and the mopeds. The name RAVINTOLA MESKU may be used
(owner statement, 2026-12-24). The window sign is one composition: a sign whose text is exactly
`RAVINTOLA MESKU`, split into one line per word (`wrap: words`), with a per-line scale and colour.

**Your own photos would improve this.** One straight-on shot of the facade with some ground, two angled
ones, and close-ups of the sign and entrance are enough to trace the real building with the pipeline's
usual method (see `docs/visual/ARENA_PIPELINE_PROPOSAL.md`).
