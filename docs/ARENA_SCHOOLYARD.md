# Turengin koulun piha arena

Task `ARENA-SCHOOLYARD` (work package WP4 of [the long-term plan](LONG_TERM_PLAN.md)). Fifth selectable
arena, id `koulu`; pick it in the local lobby, in the online room settings, or with `?arena=koulu`.

## The art is invented, not the real school

**No freely licensed photograph of the school yard was found**, so the picture is an own composition: a
made-up school building with a name sign. It does not claim to look like the real one. Searched on
2026-12-25:

- Wikimedia Commons (file search for Turenki, Janakkala and the school's names): no school in Turenki.
- Finna: one freely licensed Turenki school picture, "Ylikylän koulu Turengissa", 1960, CC BY 4.0. It is a
  different school and was not used.
- Openverse: nothing for the school.

The owner's own photo would replace it: trace it into the layout as in
[the arena pipeline](visual/ARENA_PIPELINE_PROPOSAL.md).

`public/assets/koulu/backdrop.png` is rendered from `docs/visual/references/turenki-koulu/layout.tmj`
(drawn directly in 640x360 art coordinates); a test checks that the two match.

```bash
node scripts/art/arena/build.mjs docs/visual/references/turenki-koulu/layout.tmj public/assets/koulu
node scripts/art/arena/check.mjs public/assets/koulu/backdrop.png
```

The art and the runners are original work, CC0 like the rest of the project's art. There are no real
people in either: the pupils of the event are faceless cartoon figures.

Eight fighters, fight / warning / rush (headless Chromium, staged positions):

![Fight](screenshots/arena-schoolyard-fight.png)
![Warning](screenshots/arena-schoolyard-warning.png)
![Rush](screenshots/arena-schoolyard-rush.png)

## Rules

No mode rule of its own.

- **Items:** tennis racket, classroom chair and broom, all existing kinds; no new item was made. A racket
  and a chair lie out at the start ([ITEM_RULES.md](ITEM_RULES.md)).
- **Event:** the recess rush. The school bell rings, then a crowd of pupils runs across the yard from the
  right. Band `y` 160-184, cycle 37.5 s, warning 3.5 s, danger 2.5 s, 2 HP every 15 ticks, so 20 HP for a
  fighter who never leaves. It follows the rules and the lobby switch of
  [the other events](ARENA_EVENTS.md).

**Compatibility.** The id is a new value of the existing `arena` field; the protocol version is unchanged.
A client or server built before this arena rejects a room or snapshot that names it, so host and players
need the same build (the LAN host serves its own client).

## Known limitations

- It is not a likeness of the real school.
- The building is seen straight on and is plainer than the traced work hall.
- The whole band is dangerous for the whole danger time, also where the runners are not.
- Checked in headless Chromium only; the sounds have not been listened to and no person has play tested it.
