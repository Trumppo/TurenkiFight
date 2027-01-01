# Turengin työväentalo arena

Task `ARENA-TYOVAENTALO`. Fourth selectable arena, approved by the owner on 2026-12-24. Arena id
`tyovaentalo`; pick it in the local lobby, in the online room settings, or with `?arena=tyovaentalo`.

## Rules

No mode rule of its own. It has the station's item places with its own selection ([ITEM_RULES.md](ITEM_RULES.md)); its event is the dance line in the middle of the
yard ([ARENA_EVENTS.md](ARENA_EVENTS.md)). With events and items off a match there plays exactly like one at the
station, in every mode, with bots, locally and online.

**Compatibility.** The id is a new value of the existing `arena` field; the protocol version is unchanged.
A client or server built before this arena rejects a room or snapshot that names it, so host and players
need the same build (the LAN host serves its own client, so they have it).

## Art and licence

`public/assets/tyovaentalo/backdrop.png` is rendered from
`docs/visual/references/turenki-tyovaentalo/layout.tmj`; a test checks that the two match.

```bash
node scripts/art/arena/build.mjs docs/visual/references/turenki-tyovaentalo/layout.tmj public/assets/tyovaentalo
```

Hand edits go in `overrides.png` next to the layout, never directly into `backdrop.png`.

The art is a hand-placed winter redraw (TURENKI-ARENAS-2). No photograph is traced or kept in the layout,
and the game shows no photo credit. The illustrations in `docs/visual/arena-pipeline/` and the in-game captures
`docs/screenshots/team-marks/local-arena-tyovaentalo.png` and `docs/art/body-throw/in-game-tyovaentalo.png`
are still based on an earlier photograph and stay CC BY-SA 4.0 (see `docs/visual/arena-pipeline/ATTRIBUTION.md`).

## Known limitations

* The building is a hand-placed winter view; its gables and windows are simplified.
* The yard is plain compared with the station platform.
* Checked in headless Chromium only; no play test by a person and no real-monitor check.
