# Arena events

Task `ARENA-EVENTS-N4` (stage N4): one telegraphed event for the station, the work hall and Mesku,
beside the K-kauppa shelf of [ADR 0006](adr/0006-arena-hazards.md). The school yard's was added by
[ARENA-SCHOOLYARD](ARENA_SCHOOLYARD.md); the measurements below were made before it.

## The events

| Arena | Event | Band (`y`, of 124-204) | Cycle | Warning | Danger | Damage | Events per 2 min |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Station | An express passes behind the platform | 124-146 (back) | 40 s | 4 s | 2 s | 2 HP / 12 ticks | 3 |
| Work hall | A dance line led by an accordion crosses the yard | 154-176 (middle) | 35 s | 3.5 s | 2.5 s | 2 HP / 15 ticks | 3 |
| Mesku | A moped convoy rides along the street | 182-204 (front) | 30 s | 3 s | 2 s | 2 HP / 12 ticks | 4 |
| School yard | The bell rings and the recess rush runs across | 160-184 (middle) | 37.5 s | 3.5 s | 2.5 s | 2 HP / 15 ticks | 3 |
| Sugar factory | A shunting engine pushes beet wagons along the back track | 124-150 (back) | 32.5 s | 4 s | 3 s | 2 HP / 18 ticks | 3 |
| K-kauppa | The shelf collapses (unchanged) | 124-156 (back) | 45 s | 3 s | 2 s | 1 HP / 6 ticks | 2 |

Times are match ticks at 60 Hz and include the 3 s countdown. The warning is the end of the calm part
of a cycle and the danger ends the cycle. A fighter who never leaves the band loses exactly 20 HP.

The rules are the shelf's: the values are rows of `ARENA_RULES` (`src/game/simulation/arenas.ts`), the
phase is a pure function of the match tick, a band never moves or shrinks (a shrinking field stays the
Deathmatch mode rule), a knocked down, protected, knocked out or eliminated fighter takes no damage,
and a knockout by an event credits nobody and counts as a death.

## Warning

- Picture: the band on the floor turns yellow and blinks with arrows in the direction of travel, and a
  label counts down (`ARENA: TRACK EDGE · TRAIN 4S`). While it is dangerous the band is red and a
  fighter losing health frames the picture in red.
- Sound: one call per event (horn, accordion, engines), then the pass (rails, stomping, mopeds) as the
  art drives in and the end of the pass as it drives out ([below](#sound)). All are synthesized here;
  the mute and volume controls apply.
- Reduced motion: no blinking or travelling; the art stands still, where it would otherwise stop, for
  exactly the dangerous time.

## Arrival and departure

Task `ARENA-EVENTS-ARRIVAL`, presentation only. The train, the dance line, the mopeds and the recess
rush behave the same way; K-kauppa's shelf has no moving art.

| Match ticks of the cycle | Art |
| --- | --- |
| Last 30 of the warning | Drives in from one side, slowing down (the band is still yellow) |
| First dangerous tick | In place |
| Danger until its last 30 ticks | Stands; the two-frame arts keep moving on the spot |
| Last 30 dangerous ticks | Drives out on the other side, speeding up |
| First tick after the danger | Gone |

- The direction alternates from cycle to cycle, the first one of a match being leftwards. The art is
  mirrored and the band's arrows turn to match.
- A short art stops centred. The train is longer than the screen and stops with the locomotive just
  inside the edge it is heading for.
- The dance line, the mopeds and the rush stand in front of part of their lane, so they are drawn at
  70 % opacity and the lane's two edges are drawn again over them.
- Everything is computed from the match tick (`eventArtX`), so the local and the online game draw the
  same picture at the same tick.

## Sound

Task `ARENA-PASS-SOUND`, presentation only. Sounds start on the same match ticks as the picture
(`eventSoundAt`), each at most once per event:

| Sound | May start on | Station, work hall, Mesku, school yard |
| --- | --- | --- |
| Call | First warning tick, until the art starts in | `train-horn`, `letka-call`, `moped-buzz`, `school-bell` |
| Pass | The tick the art starts in (30 before the danger), until it starts out | `train-pass`, `letka-stomp`, `moped-pass`, `rush-feet` |
| Leaving | The tick the art starts out, for the next 15 | `train-leave`, `letka-leave`, `moped-leave`, `rush-leave` |

- A leaving sound is not a new recording or tune: it is the last layers of its own pass, a little
  quieter and at most half a second long (`moped-leave` also keeps the road noise, cut short).
- Before this task the pass started on the first dangerous tick and the way out was silent.
- Each sound is over before the next one of the event may start. K-kauppa keeps its one bell.
- Someone who arrives in the middle of an event hears only what is still going on. A pass started late
  is not followed by the leaving sound while it is still playing. A call started on the last ticks
  before the art starts in can ring on under the pass.
- A part that went by unseen (a hidden page, a long stall) is not caught up on, and muted or hidden
  sounds are dropped, not queued.
- The boundaries are match ticks, so the local and the online game agree; online a snapshot can make a
  sound start a few ticks late. Reduced motion and the FX level do not change the sounds.

## Bots

Bots already treat a hazard band as ground to leave (`botDanger`), after their reaction time. Nor do they start a grab or a lift whose walk would end in or cross the band.
Whole bot matches are tested to lose under 2.5 HP per bot per event, against 20 HP for standing still.

Events do not make the bots measurably weaker. Measured on 2026-12-24 with the same script on `main`
(`988bb46`, no new events) and on this change with events on:

| Measure | Sample | `main` | Events on |
| --- | --- | --- | --- |
| Item pickups per 16 comparison matches | 20 sets of seeds | 371.6 | 373.0 (+0.4 % ± 0.6) |
| Hard bot score / normal bot score, 1 min duels | 240 seeds, 4 arenas, both sides | 1.194 ± 0.009 | 1.196 ± 0.009 |

Small samples scatter past the bounds of the older tests on `main` too: 11 of 20 sets of matches were
at or under the 373 pickups `bot-lively` asks for, and 10 of 40 sets of 24 duel seeds under the 1.15
`match-options` asks for. Those two tests therefore keep the conditions their numbers come from (the
new events off), and `tests/arena-events-bots.test.ts` checks the same things with events on over more
matches: the same 1.15 for the hard bot, and at least 97 % of the pickups of the same matches without
events.

## Tests

- `arena-events.test.ts`: rules, switch, wire and room (a change takes READY back and reaches everyone).
- `arena-events-matches.test.ts`: every mode on every arena, on and off: ends, repeats, replays.
- `arena-events-art.test.ts`: the arrival and departure ticks, both directions, reduced motion.
- `arenaTelegraph.test.ts`: the sounds' ticks at every tick and from 20 and 30 Hz snapshots, joining
  mid event; `sound-n6.test.ts`: the leaving sounds, one at a time, mute, hidden page, no nodes left.
- `browser/arenaEvents.spec.ts`: warning and art, local against online, screenshots.
  `browser/arenaEventsSwitch.spec.ts`: the lobby option changes the played match; the online change as
  a second player sees it.

## Switching events off

Both lobbies have an **Arena events** option beside **Items** (stage N3), on by default. It switches
every arena's event, K-kauppa's shelf included.

- Local: `ARENA EVENTS` in the lobby; kept in the browser with the other match options.
- Online: the room creator chooses it when creating the room or in the lobby. A change takes every
  READY back, and everyone sees `EVENTS ON/OFF`.
- In code: `createState({ hazards: false })`. State, room configuration and lobby message carry
  `hazards: false` only when off, so a match with default options keeps its bytes.

With events off the station shows its earlier harmless platform lights
([M12_STATION_EVENTS.md](M12_STATION_EVENTS.md)). K-kauppa's shelf is then off too.

**Compatibility.** The protocol version is unchanged. A client built before this task has no warning
for the new events and rejects `hazards: false`, so host and players need the same build (the LAN host
serves its own client).

## Art

`scripts/art/hazards.mjs` draws `public/assets/hazards/` (one texel per render pixel, CC0); a test checks
that the two match.

## Known limitations

- The whole band is dangerous for the whole danger time, also while the art is driving out and where a
  standing art does not reach (up to about 30 world units at an end of the band). The red band, not the
  art, shows where and how long it hurts.
- Under reduced motion the art appears and disappears at once.
- A fighter standing behind a front art is seen through it only faintly; their name tag stays on top.
- The arrival and departure have been checked as still pictures; no person has watched them move.
- Items can lie or appear in a band.
- Checked in headless Chromium only; the sounds have not been listened to and no person has play tested.
