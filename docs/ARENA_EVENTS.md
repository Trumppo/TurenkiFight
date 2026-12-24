# Arena events

Task `ARENA-EVENTS-N4` (stage N4): one telegraphed event for the station, the work hall and Mesku,
beside the K-kauppa shelf of [ADR 0006](adr/0006-arena-hazards.md).

## The events

| Arena | Event | Band (`y`, of 124-204) | Cycle | Warning | Danger | Damage | Events per 2 min |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Station | An express passes behind the platform | 124-146 (back) | 40 s | 4 s | 2 s | 2 HP / 12 ticks | 3 |
| Work hall | A dance line led by an accordion crosses the yard | 154-176 (middle) | 35 s | 3.5 s | 2.5 s | 2 HP / 15 ticks | 3 |
| Mesku | A moped convoy rides along the street | 182-204 (front) | 30 s | 3 s | 2 s | 2 HP / 12 ticks | 4 |
| K-kauppa | The shelf collapses (unchanged) | 124-156 (back) | 45 s | 3 s | 2 s | 1 HP / 6 ticks | 2 |

Times are match ticks at 60 Hz and include the 3 s countdown. The warning is the end of the calm part
of a cycle and the danger ends the cycle. A fighter who never leaves the band loses exactly 20 HP.

The rules are the shelf's: the values are rows of `ARENA_RULES` (`src/game/simulation/arenas.ts`), the
phase is a pure function of the match tick, a band never moves or shrinks (a shrinking field stays the
Deathmatch mode rule), a knocked down, protected, knocked out or eliminated fighter takes no damage,
and a knockout by an event credits nobody and counts as a death.

## Warning

- Picture: the band on the floor turns yellow and blinks with arrows in the direction of travel, and a
  label counts down (`ARENA: TRACK EDGE · TRAIN 4S`). While it is dangerous the band is red, the art
  crosses the arena and a fighter losing health frames the picture in red.
- Sound: one call per event (horn, accordion, engines) and one as it passes (rails, stomping, mopeds).
  All are synthesized here; the mute and volume controls apply.
- Reduced motion: no blinking or travelling; the art stands still in the middle while it is dangerous.

## Bots

Bots already treat a hazard band as ground to leave (`botDanger`), after their reaction time. Measured
over 20 seeds of two-minute Score Brawl matches, a bot loses on average 0.00-0.13 HP per event, against
20 HP for standing still.

## Switching events off

`createState({ hazards: false })`. The state then carries `hazards: false`; on (the default) the field
is absent, so snapshot bytes are unchanged.

- Local: add `?hazards=off` to the address.
- Online: start the host with `--no-hazards` (`serve:match` and `serve:lan` / `host-lan.cmd`).
- A lobby setting needs no simulation change: pass the chosen value to `createState` in place of
  `localHazards` in `StationScene`, and assign `AuthoritativeWsSession.hazards` from the room
  configuration as the arena is.

With events off the station shows its earlier harmless platform lights
([M12_STATION_EVENTS.md](M12_STATION_EVENTS.md)) and a match is otherwise tick for tick what it was
before the events. K-kauppa's shelf is switched off with the rest.

**Compatibility.** The protocol version is unchanged. A client built before this task has no warning
for the new events and rejects a snapshot with `hazards: false`, so host and players need the same
build (the LAN host serves its own client).

## Art

`scripts/art/hazards.mjs` draws `public/assets/hazards/` (one texel per render pixel, CC0); a test checks
that the two match.

## Known limitations

- The whole band is dangerous for the whole danger time, also where the convoy has not yet arrived or
  has already left.
- Items can lie or appear in a band.
- The online lobby does not say whether events are on.
- Checked in headless Chromium only; the sounds have not been listened to and no person has play tested.
