# TurenkiFight LAN party guide

[Suomeksi](LAN_PARTY_GUIDE.fi.md)

## Host (a Windows PC)

**The downloadable package (easiest).** You only need 64-bit Windows 10 or newer: no Node, git or installation, and no internet connection while playing.

- Download: on the game's GitHub page **Actions** → **LAN package** → the latest green `main` run → **Artifacts** → `TurenkiFight-LAN-win-x64`. Downloading needs a GitHub account, and the package is kept there for 30 days. The ZIP can be passed on, for example on a USB stick.
- **Extract the whole ZIP** (right-click → *Extract All*) before starting.

**Or from the source.** You need [Node.js](https://nodejs.org/) 22 or newer (LTS), the game files (`git clone` or the GitHub ZIP, **fully extracted**) and an internet connection for the first start.

1. Double-click `host-lan.cmd`. If Windows warns about an unknown publisher, choose **More info** and **Run anyway** (or **Run**). From the source, the first run downloads the libraries and every run builds the game before starting.
2. When Windows Firewall asks about Node.js, allow it on **private** networks. The network must be set to *Private* in Windows.
3. The window prints an address such as `http://192.168.1.20:8787/`. Give it to the others. If it does not work, try the other addresses listed.
4. Keep the window open and do not let the PC sleep. Do not select text in the window: that can pause the server (press Esc). To stop, type `quit` + Enter.

Traffic is unencrypted and nobody is authenticated: use a network you trust and do not forward the port to the internet.

## Players (the host too)

One player per computer, on the same network, with a current browser (Chrome, Edge or Firefox).

1. Open the host's address, press any key and choose **ONLINE**.
2. One player (the room creator) chooses **CREATE ROOM**, sets **Players** to the number of fighters (2-8, humans and bots together) and **Bots** to the number of bots, picks mode, arena and duration and presses **Create room**. Without bots, Players is the number of computers.
3. Once the room exists, the others choose **JOIN ROOM** and press **Join room**.
4. Type a name (up to 12 characters) and pick a fighter. A change clears your READY.
5. Everyone presses **READY**; the room creator presses **HOST START**.

**Bots** (marked **BOT**) are played by the server and always ready, so even one person can play. The creator can change their number in the lobby. A late player gets a free seat or, if there is none, a bot's seat; the bot comes back when a seat frees. In Wave the bots are your allies and the seats with neither a human nor a bot are the enemies (at least one): set Players higher than humans and bots together.

| Action | Keyboard (same for everyone) | Gamepad (Xbox / PlayStation) |
| --- | --- | --- |
| Move | W A S D | left stick or D-pad |
| Jump | Space | A / Cross |
| Punch; with an item: use it (racket, umbrella and broom strike; bottle, chair and milk crate fly) | F | X / Square |
| Kick | G | B / Circle |
| Jump kick | H | Y / Triangle |
| Pick up an item | walk over it | walk over it |
| Throw your item; with free hands, throw a close opponent in front (a downed one is lifted) | F + G together | X + B / Square + Circle |
| Guard: short, stops strikes and items from every side, not throws | F + Space together | X + A / Square + Cross |
| Special move: the costume's own, 8 s charge (blue star by the name tag = ready) | G + Space together | B + A / Circle + Cross |
| READY, HOST START, PELAA UUDESTAAN (play again) | mouse (Enter also plays again) | Start / Options |
| TAKAISIN AULAAN (back to lobby, room creator) | mouse or Esc | Back / Share |

The browser only notices a gamepad after you press a button on it in the game window. The pad does nothing while the name field or a dropdown is selected. Join the room with the mouse or keyboard.

**Special moves** come with the costume:

| Costume | Move |
| --- | --- |
| RED COAT | Coat spin: hits all around |
| SUGAR SHIFT | Pounce kick: a long leap and a kick down, knocks down |
| RED HOOD | Ground quake: a slam that floors those nearby (jump over it) |
| GREEN COAT | Stick swing: a wide arc that shoves far |
| STATION MASTER | Whistle: those nearby stop for a moment |
| KIOSK VENDOR | Handbag whirl: spins forward, several hits |
| SAUNA REGULAR | Slide tackle: a fast slide that knocks down (jump over it) |
| MOPED YOUTH | Bumper charge: a long straight rush |

A guard stops a special move, it does not hurt a downed fighter or a teammate, and the boss is neither floored nor stopped. A hit before the move ends cancels it, and the charge is spent.

**Arena hazards:** a train passes at the station, a dance line crosses the work hall yard, mopeds ride past Mesku, the recess rush runs across the school yard, beet wagons are shunted across the back of the sugar factory yard and the K-kauppa shelf collapses. A warning band lights up on the floor before it hurts: step out of it. To play without them, set the room option **Arena events** to Off.

## The next match

**Nobody needs to reload the page.** The result screen has two buttons:

- **PELAA UUDESTAAN** (play again): the same match again at once.
- **Series:** the creator can choose best of 3 or best of 5 under **Series**. The button then reads **SEURAAVA OTTELU** (next match) and **UUSI SARJA** (new series) once it is decided; the score shows during play and on the result card. Returning to the lobby resets the series.
- **TAKAISIN AULAAN** (back to lobby, shown to the room creator): everyone returns to the lobby of the same room. Seats, names and fighters stay. The creator can change mode, arena, duration and the number of players and bots; then everyone presses **READY** again and the creator **HOST START**. The lobby says what it is waiting for.

Anyone can press **PELAA UUDESTAAN** while everyone is present. If someone is missing, they or a new player can take the free slot with **JOIN ROOM** (a seat dropped mid-match is first held for that browser for 30 seconds). Otherwise only the room creator can start without them (at least 2 players; in Wave the slot becomes an enemy).

## When something drops

| Situation | What to do |
| --- | --- |
| The page does not open | Same network (not a guest Wi-Fi that isolates computers)? Correct address, `http://`? Allow Node.js: Windows Security → Firewall → Allow an app → *Node.js*, Private. |
| Your connection drops mid-match | Press **Join room** within 30 seconds **in the same browser** to get the same fighter back. Otherwise join on the result screen. |
| The picture freezes, status says `NO SNAPSHOTS` | **LEAVE**, wait a moment, **Join room**. If it says the match has already started, try again on the result screen. |
| You pressed **LEAVE** | Your seat is given up. Press **Join room**; during a match you get in on the result screen. If you were alone, the room closed: choose **CREATE ROOM**. |
| You reloaded the page | The form already says **JOIN ROOM**: press **Join room** within 30 seconds to get your fighter back. |
| The room creator disappears or leaves | The game goes on. The connected player in the lowest seat becomes the creator (marked **HOST** in the lobby) and gets the creator's buttons. The old creator can come back with **Join room** as an ordinary player. The room closes only when nobody is left in it. |
| The server window was closed | Start `host-lan.cmd` again. No page needs reloading: the creator chooses **CREATE ROOM** and presses **Create room**, then the others choose **JOIN ROOM** and press **Join room**. |
| `Port 8787 is already in use` | The game may already be running in another window. Otherwise run `.\host-lan.cmd --port=9000` in the folder. |

Reloading the page or closing the tab during a match is a dropped connection, not **LEAVE**: the seat is held for 30 seconds for the same browser. In the lobby and on the result screen no seat is held; join again with **Join room**.

## Network diagnostics

**F3** on the online page (or `…/online.html?diag=1`) shows delay, jitter, server tick rate and FPS. **Tallenna JSON** saves a summary with no names or addresses. [Two-computer test (in Finnish)](LAN_DIAGNOSTICS.fi.md).
