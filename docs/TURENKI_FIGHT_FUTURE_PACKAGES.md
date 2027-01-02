# TurenkiFight: tulevat työpaketit

**Päivätty:** 2026-12-30. **Perustuu:** `main` @ `e4e4441` (PR #276). **Tehtävä:** `FUTURE-WORK-PACKAGES`.

Tämä on suunnitelma, ei toteutusväite eikä virstanpylvään hyväksyntä. Sen voi lukea yöllä ajava kehitysautomaatio
ilman ihmistä. Aloita kohdista [1](#1-kolme-eri-tilaa), [2](#2-yöajon-säännöt) ja [3](#3-yön-työjono).

## 1. Kolme eri tilaa

| Tila | Merkitys | Lähde |
| --- | --- | --- |
| **Toteutettu** | Koodi on `main`-haarassa. Ei tarkoita omistajan hyväksymää eikä mitattua | Koodi, [ROADMAP](ROADMAP.md), tehtäväspeksit |
| **Suunta hyväksytty** | Omistaja hyväksyi 2026-12-30 tämän suunnitelman aihepiirit (vaiheet 1-6) ja valtuutti ideat toteutukseen, itsenäisesti myös yön aikana. PR:t saa yhdistää ilman hänen erillistä lupaansa, kun vaaditut CI-tarkistukset ja riippumaton katselmointi ovat läpi; tuloksia hän katsoo seuraavalla pelitestillä. Tieto on välitetty suunnittelusessiosta; [päätöskirjassa](GAME_DESIGN_DECISIONS.md) sitä ei vielä ole | Omistajan ohje tälle tehtävälle |
| **Ei toteutettu eikä yksityiskohdiltaan hyväksytty** | Kaikki alla olevat paketit. Arvot, tekstit, ulkoasu, äänet ja hyväksyntätestit ovat **suunnittelijan ehdotuksia** | Tämä dokumentti |

### Mitä `main`-haarassa on jo (älä rakenna uudelleen)

| Alue | Nykytila | Koodi |
| --- | --- | --- |
| Taistelu | Lyönti, potku, hyppy; kaatuminen, heitot, torjunta, esineet; hit stop ja tönäisy | `src/game/simulation/step.ts`, `src/game/simulation/closeCombat.ts`, `src/game/simulation/bodyThrow.ts`, `src/game/simulation/items.ts` |
| Erikoisliikkeet | Yksi per puku, potku+hyppy, 8 s lataus, omat ruudut, efektit ja äänet ([speksi](SPECIAL_MOVES.md)) | `src/game/simulation/specials.ts`, `src/game/presentation/specialEffects.ts` |
| Hahmot | 8 pukua, 4 tyyppiä, nimet 12 merkkiä ([tyypit](FIGHTER_ARCHETYPES.md)) | `src/game/session/playerIdentity.ts` |
| Areenat | 5 areenaa, jokaisessa yksi ennakoitu tapahtuma, pois kytkettävä ([speksi](ARENA_EVENTS.md)); hiljaiset taustaäänet | `src/game/simulation/arenas.ts`, `src/game/presentation/arenaTelegraph.ts`, `src/game/presentation/audio/ambience.ts` |
| Palaute | Iskuefektit, FX-tasot, reduced motion, torjunta- ja heittoäänet ([speksi](IMPACT_EFFECTS.md)) | `src/game/presentation/combatFeedback.ts`, `src/game/presentation/impactEffects.ts` |
| Tilat | Score Brawl, Last Man Standing, Deathmatch, Wave (3 aaltoa, boss); sarja best of 3/5; harjoittelu | `src/game/simulation/modes.ts`, `src/game/simulation/series.ts`, `src/game/simulation/practice.ts` |
| Tulokset | Juhlinta, tilastot ja palkinnot, sarjan summat ([speksi](MATCH_STATS.md)) | `src/game/simulation/matchStats.ts`, `src/game/presentation/statsPanel.ts` |
| Ohjaus | Näppäimet uudelleen määriteltävissä (P1-P4), gamepad, valikko-ohjaus | `src/game/input/keyboardMapping.ts`, `src/game/input/gamepadMapping.ts`, `src/game/presentation/menuNav.ts` |
| Verkko | Auktoritatiivinen WebSocket ([ADR 0001](adr/0001-network-topology.md)), ennakointi, diagnostiikka, LAN-paketti | `server/ws/authoritativeWsSession.ts`, `src/game/networking/netDiagnostics.ts` |

**Verkon suorituskyky on `NOT_MEASURED`.** Kahden koneen testiä ei ole kirjattu.

### Huomio kolmesta napista

Päätös on kolme toimintonappia: lyönti, potku, hyppy. Nykyisessä koodissa on lisäksi erillinen
**hyppypotkunäppäin** (`jumpkick`: H, U, gamepad Y), ja ilmassa painettu potku ei tee mitään
(`src/game/simulation/step.ts`). Paketit eivät **lisää eivätkä poista** nappeja. Ristiriidan ratkaisu on omistajan
päätös ([kohta 11](#11-omistajan-avoimet-päätökset)).

### Keskeneräiset työt, joita paketit väistävät (tarkistettu 2026-12-30)

| Työ | Sen tiedostot | Vaikutus tähän |
| --- | --- | --- |
| [PR #277](https://github.com/Trumppo/TurenkiFight/pull/277) tilan dokumentointi | `README.md`, `docs/ROADMAP.md`, `docs/DEVELOPMENT_PLAN_SHORT_MID_TERM.md`, `docs/GATE_G_ONBOARDING_FLOW.md`, uusi tilasivu | Paketit eivät muokkaa näitä ennen sen yhdistämistä |
| [PR #278](https://github.com/Trumppo/TurenkiFight/pull/278) tapahtumakuvan saapuminen ja poistuminen | `src/game/presentation/arenaTelegraph.ts`, `docs/ARENA_EVENTS.md`, `tests/arena-events-art.test.ts`, `tests/browser/arenaEvents.spec.ts` | Paketit eivät koske näihin. `ARENA-PASS-SOUND` odottaa sitä |
| [PR #279](https://github.com/Trumppo/TurenkiFight/pull/279) agenttiroolit | `.opencode/agents/`, mallidokumentti | Ei päällekkäisyyttä |
| `AGENT-BROWSER-PLAY` (paikallinen haara, ei vielä PR:ää) | `src/online.ts`, `src/game/agent/` (uusi), `tests/agent-control.test.ts` (uusi), `tests/browser/agent-play.spec.ts` (uusi), sen dokumentti | Paketit eivät koske `src/online.ts`-tiedostoon ennen sen yhdistämistä. Agenttipelin mittarointia ei tehdä toiseen kertaan |

Tarkista tilanne uudelleen (`gh pr list`, `git worktree list`) ennen jokaista pakettia.

## 2. Yöajon säännöt

### Portit

| Portti | Saako aloittaa yöllä | Saako yhdistää yöllä |
| --- | --- | --- |
| **A** | Kyllä | Kyllä, kun vaaditut CI-tarkistukset ja riippumaton `tester`-katselmointi ovat läpi eikä tunnettua estettä ole |
| **B** | Kyllä | Kyllä, **samoin ehdoin kuin A**. Omistajan visuaalinen, äänellinen tai pelillinen hyväksyntä annetaan erikseen jälkikäteen |
| **C** | **Ei** | Ei. Laajasti avoin designpäätös tai riippuvuus fyysisestä testistä, maksusta tai todisteesta, jota automaatio ei voi tuottaa |

### Yhdistäminen ei ole hyväksyntä

- Yhdistäminen, vihreä CI, `tester`-katselmointi, `done`-tila tai omistajan vaikeneminen eivät ole omistajan
  hyväksyntä. Niiden perusteella ei merkitä ominaisuutta, porttia eikä virstanpylvästä hyväksytyksi.
- B-paketin PR-kuvaus ja `.github/AGENT_TASKS.yaml`-rivin `notes` sanovat: "Omistajan hyväksyntä: odottaa", mitä
  pelitestissä pitää katsoa, kuunnella tai pelata ja miten muutos kytketään pois tai perutaan.
- Seuraavan pelitestin palaute koskee vain sitä, mitä omistaja siinä mainitsee. Muu jää odottamaan; korjaus tai
  peruutus tehdään omana pakettinaan.

### Työtapa per paketti

1. Yksi paketti = yksi työpuu tuoreesta `origin/main`-haarasta = yksi haara = yksi PR. Ei koontipullareita.
2. Otsikko alkaa `LOGIC: `, `GRAPHICS: `, `TESTER: ` tai `DESIGNER: `; kuvauksessa rivi `Task: <ID>`.
3. Toteutus `coder`-agentille, katselmointi `tester`-agentille (ei sama tekijä).
4. Paketti lisää oman rivinsä `.github/AGENT_TASKS.yaml`-jonoon samassa PR:ssä. Koska kaikki lisäävät samaan
   kohtaan, PR:t yhdistetään yksi kerrallaan ja seuraava päivitetään `main`-haaran päälle.
5. Paikallisesti vain muutetun alueen testit (`npx vitest run <tiedosto>`, `npx playwright test <spec>` omalla
   `PLAYWRIGHT_PORT`-portilla) ja `npm run build`. Koko sarja ajetaan CI:ssä. Ei self-hosted runnereita.
6. Enintään kaksi toteuttajaa ja yksi testaaja yhtä aikaa (neliytiminen kehityskone).

### Kaistat (samaa kaistaa ei työstetä rinnan)

| Kaista | Tiedostot |
| --- | --- |
| `SCENE` | `src/game/presentation/StationScene.ts`, `src/game/presentation/OnlineScene.ts`, `src/style.css` |
| `HTML` | `index.html`, `online.html` |
| `FX` | `src/game/presentation/combatFeedback.ts`, `src/game/presentation/impactEffects.ts`, `src/game/presentation/specialEffects.ts` |
| `SIM` | `src/game/simulation/`, `src/game/protocol/`, `server/ws/` |
| `ERILLINEN` | Vain uusia tiedostoja tai testejä; saa ajaa rinnan |

### Pysäytysehdot

- Kaksi korjauskierrosta samaan virheeseen: PR jää draftiksi, syy kirjataan kuvaukseen, siirry seuraavaan.
- Testiä ei heikennetä, ohiteta eikä kiinnitettyä odotusarvoa päivitetä vain jotta se menisi läpi.
- Jos paketti vaatisi muutoksen protokollaan, snapshot-muotoon, siirtokerrokseen tai pelisääntöarvoihin, jota sen
  rajaus ei salli: pysäytä paketti ja kirjaa kysymys.
- Ei uusia nappeja, ei uutta pelityyliä retron rinnalle, ei mobiilitukea, ei näyteäänitiedostoja ilman kirjattua
  lisenssiä, ei maksullisia palveluja, ei suojattujen asetusten muutoksia, ei force pushia.
- Ei keksittyjä tuloksia: verkko, ääni, ohjain ja "onko hauska" jäävät merkintään "ei testattu".

### Jokaisen paketin yhteiset hyväksyntäehdot (ehdotus)

- `npm run build` ja vaaditut CI-tarkistukset läpi.
- Simulaatio pysyy headlessina ja deterministisenä: ei Phaseria, DOMia, seinäkelloa eikä `Math.random`-kutsua
  `src/game/simulation/`-hakemistossa. Esitystason paketissa sama syöte antaa saman tilasormenjäljen kuin ennen.
- Uusi liike tai vilkunta kunnioittaa `prefers-reduced-motion`-asetusta ja FX-tasoa.
- Kahdeksan taistelijaa ja 640x360 eivät leikkaannu, jos paketti näyttää jotain ruudulla.
- PR kertoo ajetut komennot, tulokset ja mitä ei todennettu.

## 3. Yön työjono

Järjestys on suositus. Valmista aamuun mennessä ei luvata; keskeneräinen paketti jää omaan haaraansa.

| # | Paketti | Portti | Kaista | Odottaa |
| --- | --- | --- | --- | --- |
| 1 | [`FEEL-BLOCK-FEEDBACK`](#feel-block-feedback) | A | FX | - |
| 1 | [`CONTROLS-DPAD`](#controls-dpad) | A | ERILLINEN + HTML | - |
| 1 | [`LAN-DIAG-REPORT`](#lan-diag-report) | A | ERILLINEN | - |
| 2 | [`PLAYTEST-BOT-REPORT`](#playtest-bot-report) | A | ERILLINEN | - |
| 3 | [`CONTROLS-PAD-PAUSE`](#controls-pad-pause) | A | SCENE + HTML | `CONTROLS-DPAD` |
| 4 | [`PLAYTEST-LOCAL-EXPORT`](#playtest-local-export) | A | SCENE | `CONTROLS-PAD-PAUSE` |
| 5 | [`SPECIAL-CALLOUT`](#special-callout) | A | SCENE + FX | `FEEL-BLOCK-FEEDBACK` |
| 6 | [`SERIES-MATCH-POINT`](#series-match-point) | A | SCENE | `SPECIAL-CALLOUT` |
| 7 | [`LAN-SOAK-IMPAIRED`](#lan-soak-impaired) | A | SIM | - |
| 8 | [`ARENA-WEATHER`](#arena-weather) | A (oletus pois) | SCENE + HTML | jono yllä tyhjä |
| 9 | [`ARENA-LIFE-STATION`](#arena-life-station) | B | SCENE | - |
| 9 | [`CAMPAIGN-CORE`](#campaign-core) | B | ERILLINEN | - |
| 10 | Muut B-paketit | B | paketin mukaan | paketin omat riippuvuudet |

## 4. Vaihe 1: taistelutuntuma, luettavuus, mittarointi ja ohjaimet

### FEEL-BLOCK-FEEDBACK

- **PR:** `GRAPHICS: näkyvä palaute onnistuneesta torjunnasta` · haara `graphics/feel-block-feedback` · **Portti A**
- **Tavoite:** onnistunut torjunta näkyy pienenä, iskusta selvästi erottuvana merkkinä paikallisesti ja verkossa.
- **Perustelu:** torjunnalla on jo ääni, mutta [iskuefektien speksin](IMPACT_EFFECTS.md) rajoitusten mukaan ei
  omaa näkyvää efektiä. Torjunta ei myöskään tuota simulaatiotapahtumaa.
- **Riippuvuudet:** ei.
- **Tiedostot:** `src/game/presentation/combatFeedback.ts`, `src/game/presentation/impactEffects.ts`,
  `src/game/presentation/audio/combatCues.ts` (torjunnan tunnistus jaettavaksi, ei äänimuutosta),
  `tests/impact-effects.test.ts`, `src/game/presentation/combatFeedback.test.ts`,
  `tests/browser/impact-effects.spec.ts`, `docs/IMPACT_EFFECTS.md`.
- **Rajaus pois:** torjunta-arvot, tönäisy, uudet tapahtumat, snapshot, ruudun tärinä ja välähdys.
- **Testit (ehdotus):** torjuttu lyönti ja torjuttu heitetty esine tuottavat yhden merkin; ohi mennyt isku ja
  areenan reunaan nojaava torjuja ilman iskua eivät tuota; ei toistoa samasta iskusta; FX OFF ja reduced motion
  näyttävät paikallaan pysyvän merkin; merkkien määrä on rajattu.
- **Riskit:** harvat verkkosnapshotit voivat jättää torjunnan huomaamatta; kirjaa havaittu rajoitus.

### CONTROLS-DPAD

- **PR:** `LOGIC: gamepadin ristiohjain liikuttaa hahmoa` · haara `logic/controls-dpad` · **Portti A**
- **Tavoite:** ristiohjain (napit 12-15) liikuttaa kuten vasen sauva.
- **Perustelu:** `gamepadPlayerInput` lukee vain sauvan akselit, vaikka valikot käyttävät jo ristiohjainta.
- **Tiedostot:** `src/game/input/gamepadMapping.ts`, `tests/gamepad-mapping.test.ts` (uusi),
  `tests/online-parity.test.ts`, `index.html`, `online.html` (ohjetaulukon rivi).
- **Rajaus pois:** nappien uudelleenmäärittely, kuolleen alueen arvo (0,3), uudet toiminnot.
- **Testit (ehdotus):** jokainen suunta erikseen ja viistot; vastakkaiset suunnat kumoutuvat; sauva ja ristiohjain
  yhdessä eivät anna arvoa yli ±1; `withGamepads` yhdistää näppäimistön kuten ennen.
- **Riskit:** epästandardi ohjain voi numeroida ristiohjaimen toisin. Fyysistä ohjainta ei testata.

### CONTROLS-PAD-PAUSE

- **PR:** `GRAPHICS: tauko gamepadin Start-napilla` · haara `graphics/controls-pad-pause` · **Portti A**
- **Tavoite:** P1-isännän Start keskeyttää ja jatkaa paikallista ottelua lähtölaskennan ja taistelun aikana.
- **Perustelu:** tauko on nyt vain näppäin P tai HUD-painike.
- **Riippuvuudet:** `CONTROLS-DPAD` (sama ohjetaulukko).
- **Tiedostot:** `src/game/presentation/StationScene.ts`, `index.html`, `tests/browser/p1-gamepad-start.spec.ts`,
  `tests/browser/m15-local-comfort.spec.ts`.
- **Rajaus pois:** verkkopeli, harjoittelun Start (aloittaa alusta nykyiseen tapaan), aulan ja tulosten Start.
- **Testit (ehdotus):** yksi painallus = yksi tilanvaihto, pohjassa pitäminen ei välky; muu kuin P1-ohjain ei
  keskeytä; ottelun tikit eivät etene tauolla; aulan aloitus ja uusintaottelu toimivat ennallaan.
- **Riskit:** jatkaminen voi laukaista pohjassa olevan napin; testaa reuna.

### PLAYTEST-BOT-REPORT

- **PR:** `TESTER: toistettava bottipeliraportti taistelutuntuman mittareille` · haara `tester/playtest-bot-report` ·
  **Portti A**
- **Tavoite:** siemenillä toistettava raportti (JSON ja Markdown, `artifacts/`-hakemistoon): ottelun kesto,
  aika ensimmäiseen osumaan, osumat ja torjunnat, kaatumiset, KO:t, erikoisliikkeet, ruuhka-aste areenoittain ja
  puvuittain.
- **Perustelu:** arvomuutoksia ei pidä ehdottaa ilman vertailukohtaa. Mittarikoodia on jo testeissä.
- **Tiedostot:** `benchmarks/playtest/botReport.ts` (uusi), `tests/playtest-report.test.ts` (uusi); käyttää
  muuttamatta `tests/botMetrics.ts`, `tests/costumeBalance.ts`, `src/game/simulation/matchStats.ts`.
- **Rajaus pois:** bottien tai pelin arvot, CI-työnkulut, väitteet ihmispelaajista.
- **Testit (ehdotus):** sama siemen ja asetukset antavat tavulleen saman raportin; pieni otos pysyy sekunneissa;
  raportin otsikko sanoo "botit vastaan botit".
- **Riskit:** bottiluvut eivät kerro hauskuudesta; hidas ajo jaetulla koneella.

### PLAYTEST-LOCAL-EXPORT

- **PR:** `GRAPHICS: ihmispelitestin paikallinen JSON-vienti` · haara `graphics/playtest-local-export` · **Portti A**
- **Tavoite:** osoitteella `?playtest=1` tuloskortilla on nappi, joka tallentaa ottelun tilastot ja asetukset
  tiedostoon sekä 1-5-tuntuma-arvion, jos pelaaja antaa sen.
- **Perustelu:** ihmispelitestistä jää nyt vain muistikuva. Malli on verkkodiagnostiikan nimetön vienti.
- **Riippuvuudet:** `CONTROLS-PAD-PAUSE` (sama scene).
- **Tiedostot:** `src/game/presentation/playtestExport.ts` (uusi), `src/game/presentation/StationScene.ts`,
  `src/style.css`, `tests/playtest-export.test.ts` (uusi), `tests/browser/playtest-export.spec.ts` (uusi),
  `docs/PLAYTEST_EXPORT.md` (uusi).
- **Rajaus pois:** mitään ei lähetetä verkkoon; ei nimiä, ohjaimen tunnisteita eikä selaimen tietoja; verkkopelin
  vienti (odottaa `AGENT-BROWSER-PLAY`-työn yhdistämistä, jos tehdään).
- **Testit (ehdotus):** viety rakenne koostetaan kenttä kerrallaan eikä syötetty nimi esiinny siinä; ilman
  lippua nappia ei ole; vienti ei muuta ottelun tilaa; tuloskortin ohitus näppäimellä ei tallenna vahingossa.
- **Riskit:** tuloskortin tila 640x360-ikkunassa.

### Vaiheen 1 ei-autonomiset (portti C)

- **FEEL-TUNING:** hit stopin, tönäisyn, kestojen tai vahinkojen muutos. Vaatii ihmispelitestin havainnon tai
  omistajan päätöksen; botti-raportti yksin ei riitä.
- **FEEL-AIR-KICK:** ilmapotku potkunapista (kolmen napin päätöksen mukaiseksi). Sääntömuutos, joka koskee myös
  erikoisliikkeen sointua, botteja ja toistettavuuskiinnityksiä.
- **CONTROLS-RUMBLE:** tärinä. Ei voi todentaa ilman fyysistä ohjainta.
- **AGENT-PLAY-RUNS:** kahden mallin ohjaama ottelu on jo `AGENT-BROWSER-PLAY`-suunnitelman seuraava siivu.
  Vaatii sen yhdistämisen ja mallikutsuja, joiden hintaa ja käyttöoikeutta ei ole todennettu.

## 5. Vaihe 2: areenojen tunnelma, tapahtumat ja kosmeettinen sää

Areenan vaara-alueet, ajoitukset ja vahinko pysyvät ennallaan. Sää on **vain kosmeettinen**.

### ARENA-WEATHER

- **PR:** `GRAPHICS: kosmeettinen sää ulkoareenoille, oletuksena pois` · haara `graphics/arena-weather` ·
  **Portti A** vain, jos oletus on pois; muuten B
- **Tavoite:** valinta "Weather: off / rain / snow" asemalla, Meskussa, työväentalolla ja koulun pihalla.
  K-kauppa on sisätila eikä saa säätä.
- **Riippuvuudet:** jono 1-7 tyhjä (suuri scene-kosketus). Valinta tehdään paikallisaulassa ja tallennetaan
  selaimeen; verkkopelin `OnlineScene.ts` lukee saman asetuksen. Verkkoaulan oma valitsin vaatisi
  `src/online.ts`-muutoksen, joten se jää pois, kunnes `AGENT-BROWSER-PLAY` on yhdistetty.
- **Tiedostot:** `src/game/presentation/weather.ts` (uusi), `src/game/presentation/StationScene.ts`,
  `src/game/presentation/OnlineScene.ts`, `index.html`, `tests/weather.test.ts` (uusi),
  `tests/browser/weather.spec.ts` (uusi).
- **Rajaus pois:** vaikutus liikkeeseen, näkyvyyssumu, salamat, äänet, synkronointi pelaajien välillä,
  protokolla ja huoneasetukset.
- **Testit (ehdotus):** tilasormenjälki sama sään kanssa ja ilman; sää piirtyy hahmojen, vaaranauhan ja merkkien
  taakse tai niin ettei nauha himmene; reduced motion ja FX OFF eivät näytä liikkuvia hiukkasia; hiukkasmäärä
  rajattu; K-kaupassa ei mitään.
- **Riskit:** luettavuus kahdeksalla ja piirtonopeus ohjelmistorenderöinnillä.

### ARENA-LIFE-STATION

- **PR:** `GRAPHICS: aseman pienet taustaelämän animaatiot` · haara `graphics/arena-life-station` · **Portti B**
- **Tavoite:** yksi tai kaksi harvaa, hiljaista yksityiskohtaa (esim. pulu katolla) taistelualueen ulkopuolella.
  Muut areenat ovat erillisiä jatkopaketteja `ARENA-LIFE-<areena>`, kun tämä on yhdistetty; saatu omistajan
  palaute huomioidaan.
- **Tiedostot:** `src/game/presentation/arenaLife.ts` (uusi), `scripts/art/arenaLife.mjs` (uusi),
  `public/assets/station/pixel/`, `src/game/presentation/StationScene.ts`,
  `src/game/presentation/OnlineScene.ts`, `tests/arena-life.test.ts` (uusi), `LICENSE-ASSETS`.
- **Rajaus pois:** törmäykset, vuorovaikutus, valokuvat, oikeiden ihmisten esittäminen, logot.
- **Testit (ehdotus):** generaattorin tuotos vastaa tiedostoja; puuttuva kuva ei riko areenaa; reduced motion
  pysäyttää; vaihe lasketaan ottelun tikistä; kuvat ennen ja jälkeen PR:ään.
- **Riskit:** maku; päällekkäisyys tapahtumakuvan kanssa (sijoita vaaranauhan ulkopuolelle).

### ARENA-PASS-SOUND

- **PR:** `GRAPHICS: tapahtuman ohitusääni seuraa saapumista ja poistumista` · haara `graphics/arena-pass-sound` ·
  **Portti B** (kuunteluhyväksyntä jälkikäteen)
- **Riippuvuudet:** **PR #278 yhdistetty.** Sen kuvaus toteaa äänten pysyneen ennallaan, vaikka kuva nyt pysähtyy.
- **Tiedostot:** `src/game/presentation/arenaTelegraph.ts`, `src/game/presentation/audio/soundBank.ts`,
  `tests/sound-n6.test.ts`, `src/game/presentation/arenaTelegraph.test.ts`.
- **Rajaus pois:** tapahtumien ajoitus, simulaatio, uudet näytteet.
- **Testit (ehdotus):** ääni kerran per kierros; mykistys ja piilotettu sivu kuten ennen.
- **Riskit:** kuuntelematon ääni; #278 voi vielä muuttua.

## 6. Vaihe 3: persoonat, intro ja voitto, erikoisliikkeet, asut

Puvun tunniste (`P1`-`P8`) määrää tyypin ja erikoisliikkeen. Mikään tämän vaiheen paketti ei muuta sitä kytkentää.
Hahmot ovat keksittyjä; oikeita henkilöitä tai muiden pelien hahmoja ei tehdä.

### SPECIAL-CALLOUT

- **PR:** `GRAPHICS: erikoisliikkeen nimi näkyy hetken käyttäjän yläpuolella` · haara `graphics/special-callout` ·
  **Portti A**
- **Tavoite:** näytä liikkeen jo hyväksytty suomenkielinen nimi `SPECIALS`-taulusta aloitushetkellä.
- **Perustelu:** nimet näkyvät nyt vain ohjeissa ja harjoittelussa.
- **Riippuvuudet:** `FEEL-BLOCK-FEEDBACK` (kaista FX).
- **Tiedostot:** `src/game/presentation/specialEffects.ts`, `src/game/presentation/StationScene.ts`,
  `src/game/presentation/OnlineScene.ts`, `tests/special-art.test.ts`, `tests/browser/specialMoves.spec.ts`,
  `docs/SPECIAL_MOVES.md`.
- **Rajaus pois:** uudet nimet, liikkeiden arvot ja ruudut, äänet, huudot.
- **Testit (ehdotus):** yksi näyttö per käyttö, myös verkon harvoista tiloista; FX OFF piilottaa; kahdeksan
  yhtäaikaista pysyy ruudulla eikä peitä HUDia.
- **Riskit:** tekstiruuhka; jos luettavuus kärsii, näytä vain FX FULL -tasolla ja kerro se.

### FIGHTER-PERSONAS

- **PR:** `GRAPHICS: hahmojen lyhyet esittelyt hahmovalinnassa` · haara `graphics/fighter-personas` · **Portti B**
  (tekstien hyväksyntä jälkikäteen)
- **Tiedostot:** `src/game/presentation/personas.ts` (uusi), `src/game/presentation/StationScene.ts`,
  `tests/personas.test.ts` (uusi), `tests/browser/lobbyCharacterSelect.spec.ts`.
- **Rajaus pois:** `src/game/session/playerIdentity.ts`, puhesynteesi, taustatarinat oikeista ihmisistä tai
  yrityksistä.
- **Testit (ehdotus):** jokaisella kahdeksalla puvulla yksi enintään 60 merkin rivi; 640x360 ei leikkaannu.
- **Riskit:** huumori ja paikallisviittaukset ovat makuasia.

### MATCH-INTRO

- **PR:** `GRAPHICS: taistelijaesittely nykyisen lähtölaskennan aikana` · haara `graphics/match-intro` · **Portti B**
- **Tavoite:** nimet, puvut ja tyypit näkyvät nykyisen 3 s laskennan ajan; laskennan pituus ei muutu.
- **Tiedostot:** `src/game/presentation/introCard.ts` (uusi), `src/game/presentation/StationScene.ts`,
  `src/game/presentation/OnlineScene.ts`, `src/style.css`, `tests/browser/match-intro.spec.ts` (uusi).
- **Testit (ehdotus):** katoaa taistelun alkaessa; ei estä syötettä; 8 taistelijaa mahtuu; reduced motion
  still-kuvana. **Riskit:** peittää areenan juuri, kun pelaaja etsii itseään.

### VICTORY-POSE

- **PR:** `GRAPHICS: voittajan poseeraus tuloskortilla nykyisistä ruuduista` · haara `graphics/victory-pose` ·
  **Portti B**
- **Tavoite:** yksittäisen ottelun voittajalle lyhyt animaatio olemassa olevista ruuduista (nyt muotokuva on vain
  sarjamestarilla).
- **Tiedostot:** `src/game/presentation/victoryPose.ts` (uusi), `src/game/presentation/StationScene.ts`,
  `src/style.css`, `tests/browser/victory-celebration.spec.ts`. Verkko (`src/online.ts`) erillisenä paketina
  `AGENT-BROWSER-PLAY`-yhdistämisen jälkeen.
- **Testit (ehdotus):** tasapelissä ei posea; aallon vihollisvoitossa ei juhlintaa; ohitus toimii kuten ennen;
  reduced motion näyttää yhden ruudun. **Riskit:** kortin korkeus matalassa ikkunassa.

### COSTUME-VARIANTS-LOCAL

- **PR:** `GRAPHICS: kosmeettinen toinen väri puvuille paikallispelissä` · haara `graphics/costume-variants` ·
  **Portti B**
- **Tavoite:** väri erillisenä valintana, joka ei muuta puvun tunnistetta, tyyppiä eikä erikoisliikettä. Ensin vain
  yksi puku todisteeksi.
- **Tiedostot:** `scripts/art/looks.mjs`, `scripts/art/fighters.mjs`, `scripts/art/specials.mjs`,
  `public/assets/fighters/`, `public/assets/specials/`, `src/game/presentation/fighterArt.ts`,
  `src/game/presentation/StationScene.ts`, `tests/fighter-roster-art.test.ts`, `tests/special-art.test.ts`,
  `LICENSE-ASSETS`.
- **Rajaus pois:** verkkosynkronointi (protokollamuutos, portti C), avattavat palkinnot, maksulliset asut.
- **Testit (ehdotus):** tilasormenjälki sama molemmilla väreillä; kaikki ruudut ja erikoisliike vaihtavat väriä
  yhdessä; pelaajamerkki erottuu. **Riskit:** kaksi samannäköistä taistelijaa; asset-koko kasvaa.

## 7. Vaihe 4: sarjojen viimeistely ja ehdotetut uudet pelimuodot

Turnauksen muoto (4 tai 8 osallistujaa, pudotuspeli, tasapeli uusitaan) on omistajan hyväksymä 2027-01-01; sen sääntöjä ja paikallisia näyttöjä koskee kohta TOURNAMENT-RULES. Aaltoyhteistyön laajennus ja päivän haaste ovat **ehdotuksia**; niiden sääntöjä ei ole päätetty.

### SERIES-MATCH-POINT

- **PR:** `GRAPHICS: MATCH POINT -merkintä sarjan ratkaisevaan otteluun` · haara `graphics/series-match-point` ·
  **Portti A**
- **Tavoite:** lähtölaskennassa ja sarjarivillä näkyy, kun jollakin puolella on yksi voitto matkaa.
- **Riippuvuudet:** `SPECIAL-CALLOUT` (kaista SCENE).
- **Tiedostot:** `src/game/presentation/seriesText.ts`, `src/game/presentation/StationScene.ts`,
  `src/game/presentation/OnlineScene.ts`, `tests/match-series.test.ts`, `tests/browser/match-series.spec.ts`,
  `docs/MATCH_SERIES.md`.
- **Rajaus pois:** `src/game/simulation/series.ts`-säännöt, palvelin, protokolla, uusi fanfaari.
- **Testit (ehdotus):** 2/3 ja 3/5 rajat; tasapeli ei muuta; yksittäisessä ottelussa ei merkintää; aaltosarja
  toimii joukkueittain. **Riskit:** verkkoasiakkaalla voi ensimmäisellä ruudulla olla vanha sarjatila.

### TOURNAMENT-RULES

- **PR:** `LOGIC: turnauskaavion säännöt ilman käyttöliittymää (ehdotus)` · haara `logic/tournament-rules` ·
  **Portti B**
- **Ehdotettu muoto:** 4 tai 8 osallistujan pudotuspeli, ottelu kerrallaan, tasapeli uusitaan.
- **Tiedostot:** `src/game/simulation/tournament.ts` (uusi), `tests/tournament.test.ts` (uusi),
  `docs/TOURNAMENT.md` (uusi).
- **Rajaus pois:** UI, verkko, tallennus, `step.ts`. **Testit:** deterministinen kaavio siemenestä; jokainen
  päättyy yhteen voittajaan; vapaakierrokset. **Riskit:** muoto ei vastaa omistajan ajatusta.
- **TOURNAMENT-UI-LOCAL:** muoto ja paikalliset näytöt hyväksytty omistajan toimesta 2027-01-01 (ei milestone-hyväksyntä);
  PR odottaa katselmointia, ei ole yhdistetty.

### WAVE-LINEUP-STUDY

- **PR:** `TESTER: vaihtoehtoisten aaltokokoonpanojen mittaus` · haara `tester/wave-lineup-study` · **Portti A**
  (vain mittaus; `WAVE_RULES` ei muutu)
- **Tiedostot:** `benchmarks/playtest/waveStudy.ts` (uusi), `tests/wave-study.test.ts` (uusi); käyttää
  muuttamatta `tests/waveBalance.ts`, `src/game/simulation/waveEnemies.ts`.
- **Testit (ehdotus):** toistettava siemenillä; läpäisy-% per pituus ja pelaajamäärä nykyisistä vihollistyypeistä.
- **Riskit:** `waveBalance.ts` voi vaatia kokoonpanon syöttämisen parametrina; jos se vaatisi simulaation
  muutoksen, pysäytä. **WAVE-COOP-CHANGE** (sääntömuutos): portti C.

### DAILY-CHALLENGE-CORE

- **PR:** `LOGIC: päivän haasteen deterministinen muodostus (ehdotus)` · haara `logic/daily-challenge` · **Portti B**
- **Tavoite:** funktio, joka saa päivämäärämerkkijonon **parametrina** ja palauttaa tilan, areenan, asetukset ja
  bottisiemenen olemassa olevista vaihtoehdoista.
- **Tiedostot:** `src/game/simulation/dailyChallenge.ts` (uusi), `tests/daily-challenge.test.ts` (uusi),
  `docs/DAILY_CHALLENGE.md` (uusi).
- **Rajaus pois:** kello simulaatiossa, pistetaulu, palvelin, UI.
- **Testit (ehdotus):** sama päivä antaa saman haasteen; 365 päivää tuottaa vain `createState`-kutsun
  hyväksymiä asetuksia. **Riskit:** myöhempi sisältölisäys muuttaa menneiden päivien haasteet; versioi.

## 8. Vaihe 5: LAN-mittaus ja verkon luotettavuus

Kahden koneen [testiohje](LAN_DIAGNOSTICS.fi.md) on valmis. **Automaatio ei voi ajaa sitä eikä saa keksiä tai
johtaa sen tuloksia** yhden koneen ajoista. Siirtoratkaisu ei muutu.

### LAN-DIAG-REPORT

- **PR:** `TESTER: kahden diagnostiikkatiedoston vertailuraportti` · haara `tester/lan-diag-report` · **Portti A**
- **Tavoite:** työkalu lukee käyttäjän antamat isäntä- ja vieras-JSONit ja kirjoittaa vertailun Markdownina.
- **Tiedostot:** `benchmarks/lan/diagnosticsReport.ts` (uusi), `tests/lan-diag-report.test.ts` (uusi),
  `docs/LAN_DIAGNOSTICS.fi.md`; käyttää muuttamatta `src/game/networking/netDiagnostics.ts`.
- **Rajaus pois:** hyväksymisrajat, tulosten lataaminen mihinkään, `benchmarks/results/`.
- **Testit (ehdotus):** selvästi keksityiksi merkityt testisyötteet; väärä skeema tai versio hylätään;
  puuttuva arvo näkyy puuttuvana eikä nollana; tuloste ei sisällä syötteen tuntemattomia kenttiä.
- **Riskit:** keksitty testiraportti sekoittuu oikeaan; merkitse testisyöte otsikkoon asti.

### LAN-SOAK-IMPAIRED

- **PR:** `LOGIC: soak-testi keinotekoisella viiveellä ja katkoilla` · haara `logic/lan-soak-impaired` ·
  **Portti A**
- **Tavoite:** nykyinen kahdeksan asiakkaan soak ajettavaksi myös viive-, huojunta- ja pysähdysproxyn läpi.
- **Tiedostot:** `tests/lan-soak.test.ts`, `tests/browser/delayProxy.ts`, `tests/delay-proxy.test.ts`. Löydetty
  vika korjataan **omana** pakettinaan `LAN-FIX-<aihe>` (tyypillisesti `server/ws/authoritativeWsSession.ts` tai
  `src/game/networking/onlineMatchController.ts`).
- **Rajaus pois:** protokolla, snapshot-muoto, autentikointi, host-migraatio, verkkoväitteet.
- **Testit (ehdotus):** oletus-`npm test` ei hidastu olennaisesti (häiriöajo ympäristömuuttujan takana); ei
  jumittunutta aulaa, kaatumista tai tilaeroa; raportti sanoo "yksi kone, keinotekoinen viive".
- **Riskit:** kuormitetun koneen satunnaiset aikakatkaisut; odota havaittua tilaa, älä aikaa.

### LAN-TWO-MACHINE-TEST (portti C)

Vaatii kaksi konetta, ihmisen ja luotetun lähiverkon. Vasta sen luvut korvaavat `NOT_MEASURED`-merkinnät.
Myös Windowsin palomuurikysely, fyysinen ohjain ja kuultava ääni ovat ihmisen tarkistettavia.

## 9. Vaihe 6: pieni kolmen ottelun kampanjaprototyyppi

### CAMPAIGN-CORE

- **PR:** `LOGIC: kolmen ottelun kampanjan säännöt (prototyyppi)` · haara `logic/campaign-core` · **Portti B**
- **Ehdotus:** kolme ottelua nykyisillä tiloilla, areenoilla ja vihollisilla, esim. asema (Score Brawl, botit),
  Mesku (Last Man Standing), koulun piha (Wave ja boss). Voitto avaa seuraavan, häviö antaa uusia saman. Järjestys
  ja tilat ovat dataa.
- **Tiedostot:** `src/game/simulation/campaign.ts` (uusi), `tests/campaign.test.ts` (uusi),
  `docs/CAMPAIGN_PROTOTYPE.md` (uusi). Malli: `src/game/simulation/series.ts`.
- **Rajaus pois:** UI, tarina, välianimaatiot, tallennus, verkko, uudet viholliset, `step.ts`.
- **Testit (ehdotus):** eteneminen voitosta, häviöstä ja tasapelistä; jokainen vaihe tuottaa `createState`-kutsun
  hyväksymän asetuksen; bottiajo pelaa kaikki kolme loppuun siemenillä.
- **Riskit:** Wave vaatii joukkuejaon; vaikeustasoa ei tiedetä ihmisillä.

### CAMPAIGN-LOCAL-UI

- **PR:** `GRAPHICS: kolmen ottelun kampanjaprototyyppi paikallisaulaan` · haara `graphics/campaign-local-ui` ·
  **Portti B** (vaiheet, tekstit ja pelattavuus hyväksytään jälkikäteen)
- **Riippuvuudet:** `CAMPAIGN-CORE` yhdistetty; kaista SCENE vapaa.
- **Tiedostot:** `src/game/presentation/campaignPanel.ts` (uusi), `src/game/presentation/StationScene.ts`,
  `index.html`, `src/style.css`, `tests/browser/campaign.spec.ts` (uusi).
- **Rajaus pois:** tarina, välianimaatiot, tallennus, verkko.
- **Testit (ehdotus):** aloitus aulasta, eteneminen, uusinta häviön jälkeen ja paluu aulaan; tavallinen ottelu ja
  sarja toimivat ennallaan.
- **Riskit:** prototyyppiä luullaan valmiiksi sisällöksi; merkitse se käyttöliittymässä kokeiluksi.

## 10. Mitä yöajo ei tee eikä väitä

| Raja | Esimerkit |
| --- | --- |
| Laitteisto | Kahden koneen verkkotesti, fyysinen gamepad, palomuuri, kuunteleminen kaiuttimista |
| Ihminen | Ei väitä, että peli on hauska tai tuntuu hyvältä, varoitukseen ehtii tai kuvat, äänet ja tekstit on hyväksytty |
| Maksulliset palvelut | Mallikutsut peliagenteiksi, ostetut äänet tai kuvat, palvelimet |
| Avoin designpäätös | Arvotasapaino, nykyisten pelimuotojen sääntömuutokset, turnauksen käyttöliittymä ennen muodon päätöstä, internet-peli, WebRTC, julkaisu |

## 11. Omistajan avoimet päätökset

1. Ilmapotku potkunapista ja erillisen hyppypotkunäppäimen kohtalo?
2. Turnauksen muoto ja päivän haasteen tarkoitus (paikallinen ennätys vai pelkkä asetelma)?
3. Jäävätkö kampanjaprototyypin kolme paikkaa, ja mikä on sen sävy?
4. Milloin kahden koneen testi ajetaan?

## 12. Faktojen tarkistus ja rajoitukset

- Nykytilaa koskevat väitteet perustuvat luettuun koodiin ja dokumentteihin versiossa `e4e4441`. Peliä ei ajettu
  eikä pelattu tätä suunnitelmaa varten.
- Merkinnällä (uusi) varustettua polkua ei ole; muiden polkujen olemassaolo on tarkistettu samasta versiosta.
  Ainoat poikkeukset ovat keskeneräisten töiden tiedostot [kohdan 1](#1-kolme-eri-tilaa) taulukossa.
- [Kehityssuunnitelman](DEVELOPMENT_PLAN_SHORT_MID_TERM.md) vaiheet N1-N8 on yhdistetty; tämä dokumentti ei toista
  niitä. [Pitkän aikavälin suunnitelman](LONG_TERM_PLAN.md) rajaukset (ei vieritystä, ei tilejä, ei
  fysiikkamoottoria, ei rollbackia) pätevät edelleen.
- Työmääräarvioita ei anneta.

## 13. Omistajan työlista (lisätty 2026-12-31)

Omistajan toiveet talteen. Ei aloitettu, ei aikataulua; tarkempi sisältö ja hyväksyntäkriteerit sovitaan ennen
toteutusta.

### TITLE-SCREEN-POLISH

- Alkuruutu visuaalisemmaksi ja siistimmäksi.
- Mukaan liikettä, esimerkiksi animaatioita.
- Ehdotus (ei hyväksytty): aluksi 2-3 luonnosvaihtoehtoa omistajan valittavaksi ennen toteutusta.

### TURENKI-LOCALIZATION

- Nykyiset kuvat ja hahmot ovat melko geneerisiä; myöhemmin peliä viedään lähemmäs Turenkia.
- Koskee muun muassa areenoita, hahmoja ja alkuruutua.
- Avoinna omistajalle: mitkä paikat, maamerkit, hahmot ja sisäpiirijutut otetaan mukaan, ja mistä
  viitekuvat saadaan.