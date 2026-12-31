# Ihmispelitestin paikallinen JSON-vienti (PLAYTEST-LOCAL-EXPORT)

Osoitteella `?playtest=1` paikallisen ottelun tuloskortilta voi tallentaa ottelun tiedot tiedostoon. Ilman
lippua (myös `playtest=0` tai `playtest=true`) kortti on ennallaan eikä mitään tallenneta. Verkkopelissä vientiä
ei ole.

Mitään ei lähetetä verkkoon. Tiedosto syntyy vain pelaajan omasta painalluksesta, ja pelaaja päättää, antaako
sen eteenpäin.

## Käyttö

Säätimet tulevat näkyviin tuloskortin animaation jälkeen. Animaation ohittava painallus vain ohittaa.

| Toiminto | Hiiri | Näppäimistö | Ohjain |
| --- | --- | --- | --- |
| Tuntuma 1–5 (valinnainen) | valikko | `1`–`5`, `0` poistaa | `RB` nostaa, `LB` laskee |
| Tallenna | `TALLENNA JSON` | `E`, tai Tab nappiin ja Enter/Space | `View` (nappi 8) |

- Jos `1`–`5`, `0` tai `E` on jonkun pelaajan pelinäppäin, se näppäin ei toimi pikanäppäimenä; Tab toimii aina.
  Napin teksti ja säätimien saavutettavat nimet mainitsevat vain toimivat näppäimet.
- Enter ja Space valitulla säätimellä eivät aloita uusintaottelua; nappi toimii näppäimen vapautuessa.
- Tilastonäkymässä (`T` / `Y`) säätimet ja pikanäppäimet ovat pois.
- Jokainen uusi tulos alkaa ilman arviota. Arviota ei säilytetä eikä selaimen tallennustilaan kirjoiteta mitään.

## Skeema, versio 1

Tiedoston nimi on aina `turenkifight-playtest.json`. Kentät kootaan yksitellen
(`src/game/presentation/playtestExport.ts`); luettelon ulkopuolinen arvo korvataan arvolla `null`, ellei alla
toisin sanota. Muita kenttiä ei ole.

| Kenttä | Arvot |
| --- | --- |
| `format` | `"turenkifight-playtest"` |
| `schemaVersion` | `1` |
| `rating` | `1`–`5` tai `null` (ei arviota) |
| `match.mode` | `score-brawl`, `last-man-standing`, `deathmatch`, `wave` |
| `match.arena` | `station`, `kkauppa`, `mesku`, `tyovaentalo`, `koulu` |
| `match.endReason` | `elimination`, `frag-limit`, `time`, `waves-cleared` |
| `match.fightSeconds` | kokonaisluku: `MatchStarted`–`MatchEnded`, lähtölaskenta ei mukana |
| `match.winner` | `P1`–`P8`, `players`, `enemies`; `null` = tasapeli |
| `settings.durationMinutes` | `1`, `2`, `3` |
| `settings.botDifficulty` | `easy`, `normal`, `hard` |
| `settings.items`, `settings.hazards` | `true` / `false` |
| `series.length` | `1`, `3`, `5` |
| `series.match` | monesko sarjan ottelu, yksittäisessä `1` |
| `fighters[].slot` | `P1`–`P8` |
| `fighters[].control` | `human` tai `bot` |
| `fighters[].type` | taistelijatyyppi (`FIGHTER_ARCHETYPES.md`), oletus `balanced` |
| `fighters[].place` | sijoitus tuloskortilla, jaettu sija toistuu |
| `fighters[].stats` | `null` (Wave-viholliset) tai kokonaisluvut `hits`, `taken`, `damage`, `throws`, `specials`, `items`, `kos`, `blocks` ([MATCH_STATS.md](MATCH_STATS.md)) |

Tilastot ovat yhden ottelun luvut, eivät sarjan summa.

## Mitä tiedostossa ei ole

Pelaajien nimiä tai muuta vapaata tekstiä, puku- tai hahmovalintaa, ohjaimen tunnistetta tai indeksiä,
näppäinasettelua, IP-osoitetta, selain- tai käyttöjärjestelmätietoja, sivun osoitetta, kellonaikaa, bottien
siementä eikä tapahtumalokia. Selain tai käyttöjärjestelmä voi silti liittää ladattuun tiedostoon omia
metatietojaan (kuten tallennusajan tai lähdeosoitteen); peli ei hallitse niitä.

## Vaikutus peliin

Vienti vain lukee. Se ei muuta simulaation tilaa, sarjan pisteitä, tilastoja eikä toistettavuutta.

## Todentamatta

Fyysistä ohjainta ja muita selaimia kuin Chromium ei ole kokeiltu. Viennin luvut eivät yksin kerro, oliko peli
hauska.
