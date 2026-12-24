# Turengin työväentalo (Turenki Workers' House)

Arena pipeline pilot, task `ART-ARENA-PIPELINE`. Proposal only: not a selectable arena.

| File | What it is |
| --- | --- |
| `photo.jpg` | 1280 px copy of the reference photograph |
| `layout.tmj` | Tiled map: the photo as an image layer, traced outlines as objects |

## Source and licence

"[Turengin työväentalo.jpg](https://commons.wikimedia.org/wiki/File:Turengin_ty%C3%B6v%C3%A4entalo.jpg)"
by **Vihruli**, 2022-08-30, Wikimedia Commons,
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). `photo.jpg` is downscaled, otherwise unchanged.

The traced layout and the rendered images made from it are adaptations of that photograph and are
also **CC BY-SA 4.0**, not CC0 like the rest of the project's art.

## Observations

* Falu-red horizontal boarding, black sheet roof, white verges, corner boards and window frames.
* Three gables: a recessed left wing with its own porch, a middle gable and a right gable.
* Name lettering `TURENGIN TYÖVÄENTALO` on the left wing. In the art it is enlarged into a sign board
  so that it can be read at 640x360.
* The asphalt yard in front is a natural walkable area.

## Editing the trace

Open `layout.tmj` in [Tiled](https://www.mapeditor.org/) (free). Move or add objects; an object's
**Class/Type** picks the material. Map properties `xMap` and `yMap` are `photo:art` control points.
Then:

```bash
node scripts/art/arena/build.mjs docs/visual/references/turenki-tyovaentalo/layout.tmj docs/visual/arena-pipeline/tyovaentalo
node scripts/art/arena/check.mjs docs/visual/arena-pipeline/tyovaentalo/backdrop.png
```

The layout follows Tiled's JSON format but has not yet been opened in the Tiled application itself
(Tiled is not installed on the machine that made it).
