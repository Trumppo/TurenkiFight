# Arena pipeline proposal

Task `ART-ARENA-PIPELINE`, 2026-12-24.

**Approved by the owner on 2026-12-24:** the traced-photo method and the pilot look; Turengin työväentalo
as a fourth playable arena; CC BY-SA 4.0 art with a visible credit.

**Owner decision later the same day:** K-kauppa and Ravintola Mesku may be used. Both arenas keep their
names, K-kauppa also its id and shelf hazard; their backgrounds are to be improved with the same materials.
There are no free photos of either, so that improvement starts from the current compositions, and the
owner's own photos would update them later.

The implementation is separate work (`ARENA-TYOVAENTALO`, `ARENA-KKAUPPA-MESKU`); this document and its
pull request wire nothing into the game.

## Tiivistelmä (omistajalle)

**Suositus: jäljitä oikea valokuva, älä keksi taidetta.** Vapaasti lisensoidusta (tai omasta) valokuvasta
piirretään ääriviivat Tiled-muotoiseen tiedostoon, ja yhteinen materiaalikirjasto renderöi ne
pikselitaiteeksi. Muodot ja mittasuhteet tulevat kuvasta, ulkoasu on kaikilla kentillä sama, ja
luettavuus tarkistetaan koneellisesti. Kaikki on ilmaista.

Nämä kysymykset on ratkaistu yllä olevan hyväksynnän mukaisesti:

1. Hyväksytäänkö menetelmä ja pilotin ilme?
2. Otetaanko työväentalo pelattavaksi kentäksi?
3. Käykö CC BY-SA -lisenssi näille kuville (maininta tekijästä pakollinen), vai otatko omat valokuvat?
4. K-kauppa ja Mesku: omistaja on ilmoittanut, että nimiä saa käyttää. Ne säilyvät.

## Before and after

Real game renders with eight fighters. The pilot was shown by swapping the Mesku image for the capture
only; there is no free photo of Mesku or the K-shop, so it is a different place, not a redraw of either.

![Before and after](arena-pipeline/before-after-ingame.png)

Photo and trace:

![Trace over photo](arena-pipeline/trace-over-photo.jpg)

Why not simply convert the photo:

![Method comparison](arena-pipeline/method-comparison.png)

## Options compared

| Method | Turenki likeness | Consistent look | Cost here | Verdict |
| --- | --- | --- | --- | --- |
| Model writes SVG or drawing code from imagination (Mesku, K-kauppa today) | Low | Low | none | Stop using for buildings |
| Automatic photo to pixel art (downscale, quantise) | High | Low: every photo's light differs | none | Tested, rejected: fails all four readability limits |
| **Photo traced to a layout, rendered by a material kit** | High | High | none | **Recommended, tested** |
| Blender or 3D blockout rendered to pixels | High if modelled from photos | High | Blender not installed (a few hundred MB, GPL), much more work per arena | Only if arenas need several camera angles or 3D animation |
| Tile or prop kit assembled on a grid | Low: real buildings do not fit a grid | High | none | Use Tiled for tracing instead |
| Local open image model | Uncertain | Uncertain | several GB download | Not tried; optional experiment |
| CC0 asset packs ([Kenney](https://kenney.nl/support)) | None | Clashes with our style and scale | none | Small generic props at most |
| Hand pixel editing ([Pixelorama](https://github.com/Orama-Interactive/Pixelorama), MIT; [LibreSprite](https://github.com/LibreSprite/LibreSprite)) | Depends on the artist | Depends on the artist | human time | Final polish, through `overrides.png` |

Measured on the automatic conversion (limit in brackets): floor busyness 3.5 (3), near-white or
near-black behind fighters 19.1 % (4), vivid 23.3 % (2), team-colour lookalikes 27 % (3). The pilot
measures 0.85, 0.1 %, 0 %, 0 %.

### Local image models on this machine

Checked, not installed: RTX 2080 with 8 GB (about 3.7 GB was already in use by desktop applications),
32 GB RAM, Python with PyTorch 2.10 and working CUDA. `diffusers` and `accelerate` are missing and no
image model is downloaded. SDXL with a pixel-art LoRA such as
[`nerijs/pixel-art-xl`](https://huggingface.co/nerijs/pixel-art-xl) (CreativeML OpenRAIL-M) should fit
with CPU offload, at roughly 7 GB of download; SDXL itself is under
[OpenRAIL++-M](https://huggingface.co/stabilityai/stable-diffusion-xl-base-1.0/blob/main/LICENSE.md),
which claims no rights in outputs but restricts some uses. FLUX was not checked (its model page needs a
login). I expect, but have not verified, that such a model would give an attractive picture that does
not match the real building, the pixel grid or the other arenas. Image-to-image from a CC BY-SA photo
would still be a CC BY-SA adaptation. Worth an experiment for skies or distant scenery if you want one.

## The recommended pipeline

```
photo (licence checked) -> layout.tmj (trace) -> kit.mjs (materials, light, palette)
    -> layer PNGs + backdrop -> check.mjs (readability) -> overrides.png (hand polish) -> owner review
```

What the model or a person still does: choose the photo and place outline points, then compare them
against the photo. What it no longer does: invent proportions, window rhythm or colours. The textures
(boards, roof seams, leaves) are still code, written once; improving one improves every arena.

| Script | Purpose |
| --- | --- |
| `scripts/art/arena/kit.mjs` | Materials: `wall`, `roof`, `trim`, `window`, `door`, `chimney`, `step`, `sign`, `birch`, `grass`, `crack`, `rail`, `base` |
| `scripts/art/arena/build.mjs` | Layout to `backdrop.png`; `--debug` adds layer PNGs and `trace-check.svg` |
| `scripts/art/arena/check.mjs` | Readability limits, exits non-zero on failure |

Sky and clouds are reused from the approved station generator. No new dependencies.

### Adding an arena

1. **Pick the photo.** Daylight, building in full, little in front of it, ground visible. Record author,
   URL and licence in `docs/visual/references/<id>/README.md`. Accept own photos, CC0, public domain,
   CC BY, or CC BY-SA. Reject NC, ND, "copyright undetermined" and "in copyright".
2. **Trace** it into `layout.tmj` (in [Tiled](https://www.mapeditor.org/), or by hand in the JSON). Set
   `xMap` and `yMap`: width first, then walls generous and roof compressed so doors suit the fighters.
3. **Build** with `--debug` into a scratch directory and compare `trace-check.svg` with the photo, then
   build without it into `public/assets/<id>/`.
4. **Check** with `check.mjs`, then look at it in game with eight fighters.
5. **Polish** (optional) in `overrides.png` next to the layout, a transparent 640x360 layer the build never
   overwrites.
6. **Wire in** (see `docs/ARENA_TYOVAENTALO.md` for the first one) and get owner review.

For an agent, steps 1-4 are roughly 5-10 minutes of work per arena from a suitable photo.

## Arena style guide

**Canvas.** 640x360, one texel per render pixel, nearest-neighbour. PNG.

**Layers**, back to front: `sky`, `clouds` (drifts one texel per 20 ticks), `far` (forest and distant
trees), `ground`, `building`, `front` (only above row 110 or at the edges), `overrides`. In game,
composite them into one texture, as the station does, for frame rate.

**Composition.**

| Zone | Rows | Rule |
| --- | --- | --- |
| Covered by the eight-player HUD | 0-72 | Sky, roofs, foliage only; no sign or landmark detail |
| Landmark band | 75-200 | The building, its name, the one or two details that identify it |
| Ground line | 175-212 | Building base; yard or platform starts at or above row 206 |
| Walkable (fighters' feet) | 207-340 | Flat and quiet: faint grain, a few cracks or puddles |
| Foreground framing | 340-360 | Darkened edge |

**Palette and light.** Use `PALETTE` in `kit.mjs`. Evening dusk: mid-valued and desaturated, never pure
white or black behind fighters. Light from the right (vary wall `light` between gables). One or two
warm lit windows. Fighters, with their ink outlines, must stay the most saturated things on screen.

**Limits** (`check.mjs`): floor busyness at most 3; near-white or near-black at most 4 %; vivid at most
2 %; team-colour lookalikes at most 3 %. The station scores 0.93, 1.3 %, 0 %, 0 %. These catch
mistakes; they do not show that something looks good (today's plain Mesku and K-kauppa pass too).

**Hazard readability.** Amber and red-orange are reserved for the hazard telegraph. The hazard band
(for the K-kauppa shelf, world y 124-156, render rows about 207-260) stays plain: no cracks, puddles,
grass or props, and nothing behind it that could be mistaken for the warning.

**Scale.** A door of at least 55 px reads well next to the fighters (station 65 px). The pilot's doors
are about 45-50 px: slightly small.

**Content.** A real company name only with permission the owner has confirmed (today: K-kauppa and
Ravintola Mesku). No logos or advertising copied from photos, no recognisable people, no number plates.

## Licences and risks

**Freely licensed Turenki material that exists** (licence as stated by the host on 2026-12-24):

| Subject | Source | Licence |
| --- | --- | --- |
| Turengin työväentalo (pilot) | [Commons, Vihruli](https://commons.wikimedia.org/wiki/File:Turengin_ty%C3%B6v%C3%A4entalo.jpg) | CC BY-SA 4.0 |
| Viralan työväentalo, red with a porch | [Commons, Vihruli](https://commons.wikimedia.org/wiki/File:Viralan_ty%C3%B6v%C3%A4entalo.jpg) | CC BY-SA 4.0 |
| Main library, red and blue canopies | [Commons, Kotivalo](https://commons.wikimedia.org/wiki/File:Janakkala_main_library_main_entrance.jpg) | CC BY-SA 4.0 |
| Railway station, several views | [Commons, Abc10](https://commons.wikimedia.org/wiki/File:Janakkala,_Turenki,_railway_station_1,_June_2014.JPG) | CC BY-SA 3.0 |
| 1952 village shop, Sekatavaraliike V. Hermunen, outside and inside | [Commons](https://commons.wikimedia.org/wiki/File:General_store_V_Hermunen_in_the_countryside_in_Turenki,_Finland_in_1952_(JOKAUAS2_1282-1).tif), also Finna/Museovirasto | CC BY 4.0 (per Finna) |
| Fire station | [Commons, VynedJ](https://commons.wikimedia.org/wiki/File:Janakkala_fire_station_190634.jpg) | CC BY 4.0 |
| Municipal hall, station 2008-2009 | Finna, Museovirasto | CC BY 4.0 |

* **Share-alike.** The pilot art is CC BY-SA 4.0: if shipped, the game needs a visible credit, and the
  image stays reusable by others on the same terms. Own photos avoid this.
* **Finna is mixed.** Many Turenki hits are `CC BY-NC-SA` (Railway Museum), `CNE` or `InC`. Do not use them.
* **Buildings** may be freely photographed and depicted in Finland
  ([Commons summary](https://commons.wikimedia.org/wiki/Commons:Copyright_rules_by_territory/Finland)).
  That does not extend to artworks such as statues: leave them out or ask. This is not legal advice.
* **K-kauppa and Ravintola Mesku** are real business names (K-kauppa is Kesko's brand). The owner stated on
  2026-12-24 that both may be used. No written permission is recorded in this repository.
* The station photos show a restaurant's advertising banner: do not trace it.

## What wiring in takes

Done for the work hall in `ARENA-TYOVAENTALO`, with one PNG per arena instead of layered loading.
The list as written before that:

* The arena manifest and its test assume 320x180 SVG; generalise it to layered PNG, and turn
  `stationLayers.ts` into a manifest-driven arena layer loader (GRAPHICS).
* A new arena id also touches the simulation's arena table and the protocol, so it needs a LOGIC task,
  coordinated with the current simulation work. Replacing the art of an existing arena does not.
* Credit line in the game for CC BY or CC BY-SA sources.

## Known limitations of the pilot

* It keeps the photo's three-quarter view, so the building base slopes and the yard has no perspective.
* Foliage is the weakest material: leaf clumps are blobby.
* The yard is plain compared with the station platform.
* The name is on an added sign board and is partly covered by player tags in the lobby.
* Checked in headless Chromium captures of the lobby only: no fight in motion, real monitor or play test.
* The station still has its own generator and has not been moved to the kit.

## What would improve the result most

1. **Your own photos** of places that mean something to you (school, sugar factory, church, shop,
   kiosk, sports field, Mesku). You keep the rights and can give the art as CC0.
2. How to take them: daylight, preferably overcast or low sun; step back until the whole building and
   some ground fit; hold the phone level at chest or head height; take one straight-on shot (best for a
   side-view game) plus two angled ones; add close-ups of signs, doors and odd details; full resolution;
   avoid people and cars.
3. Which five or six places should become arenas, in order.
4. What makes each one recognisable to a local (a sign, a clock, a fence, the factory chimney).
5. Permission from owners where a real name is to be shown.
6. Optionally, twenty minutes in Pixelorama on `overrides.png` for the details only you know.
