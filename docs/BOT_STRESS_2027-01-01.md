# Bottien rasitusajo 2027-01-01 (BOT-STRESS)

Päättömiä bottiotteluita deterministisellä simulaatiolla. **Kaikki voittoprosentit ovat botteja botteja
vastaan. Ne eivät mittaa ihmisten pelaamista, hauskuutta eivätkä tasapainoa**, eikä niiden perusteella ole
muutettu mitään peliarvoa, sääntöä tai protokollaa.

## Tulos

**Läpi rajoituksin.** Yksi vähäinen vika (BS-1). Kaatumisia, päättymättömiä otteluita, NaN-arvoja, kentän
ulkopuolisia hahmoja, negatiivista terveyttä, koodekin hylkäämiä tiloja tai determinismieroja ei löytynyt.

| | |
| --- | --- |
| Pelikoodi | `main` @ `d7848c2` (harness lisättynä, commit `c7bc2bd`) |
| Ympäristö | Linux CI -työkone ([CI_WORKER.md](CI_WORKER.md)), ajot enintään 15 min kukin |
| Bottiottelut | 5731, kaikki päättyivät |
| Näppäinmäiskintäottelut | 1093, kaikki päättyivät (satunnaiset painallukset; ei mukana voittoluvuissa) |
| Simuloidut tikit | 34,5 miljoonaa |
| Kattavuus | kumpikin ajotyyppi: 560/560 yhdistelmää (4 tilaa × 5 areenaa × 2–8 hahmoa × esineet × areenatapahtumat) |

Lisäksi vaihtelivat botin taso (helppo, normaali, vaikea), kesto (1, 2, 3 min), puvut tyyppeineen ja
erikoisliikkeineen (kukin puku enintään kerran ottelussa), siemen, ja noin joka kymmenennessä ottelussa
aloitustikki oli muu kuin 0. Aaltotilassa pelaajien ja vihollisten määrä arvottiin.

Ensimmäinen kokeiluajo (795 ottelua) jätettiin luvuista pois: silloinen työnjako pelasi osan tiloista paljon
muita useammin. Siinä näkyi vain BS-1.

## Mitä tarkistettiin

| Tarkistus | Milloin | Tulos |
| --- | --- | --- |
| Kaatuminen (poikkeus) | joka tikki | 0 |
| Aiemman tilan muuttaminen (tilat jäädytetty) | joka tikki | 0 |
| NaN / ääretön / `undefined` tilassa | joka tikki | 0 |
| Hahmo tai esine kentän ulkopuolella tai mahdottomalla korkeudella | joka tikki | 0 |
| Terveys alueella 0..maksimi, KO ja terveys 0 yhdessä, ajastimet ≥ 0, laskurit eivät pienene | joka tikki | 0 |
| Esineitä enintään 3, yksi kädessä, haltija pystyssä | joka tikki | **BS-1** |
| `encodeStateSnapshot` hyväksyy tilan | joka 4. tikki ja jokainen tapahtumatikki | 0 |
| Ottelukello ja päättymissyy johdonmukaisia, tulostila ei muutu | joka tikki / lopussa | 0 |
| Ottelu päättyy kellon puitteissa | ottelu | 0 jumiin jäänyttä |
| Samat syötteet käänteisessä järjestyksessä → sama tila joka tikillä | ottelu | 0 eroa |
| Puolivälin snapshotista palautettu ottelu: samat bottisyötteet ja sama tila | ottelu (tila 30 tikin välein) | 0 eroa |
| Myöhemmällä tikillä luotu ottelu etenee kuin tikillä 0 luotu | ottelut, joissa aloitustikki ≠ 0 (649) | 0 eroa |
| Windows vs. Linux: koko ottelun tiivisteet | 48 botti- ja 12 mäiskintäottelua | 60/60 samaa |

Yhdessäkään bottiottelussa ei ollut yli 10 s paikalleen jäänyttä pystyssä olevaa hahmoa, yli 30 s osumatonta
jaksoa eikä kokonaan osumatonta ottelua.

## BS-1: kaatunut tai tyrmätty pitää esineen vielä hetken

**Korjattu tehtävässä BOT-ITEM-DROP:** esine putoaa samalla tikillä kuin haltija kaatuu tai tyrmätään. Alla on
alkuperäinen löydös. Toistonumerot viittaavat viiden areenan harnessiin (`d7848c2`); sokeritehtaan lisääminen
muutti numerointia, joten tapaukset 356 ja 5390 on kiinnitetty testiin `tests/item-drop-on-fall.test.ts`.

**Vakavuus: vähäinen.** Tila on ohimenevä (pisimmillään 6 tikkiä = 0,1 s), se korjautuu itsestään, koodekki
hyväksyy sen eikä toisto eroa. Vaikutusta pelin kulkuun ei havaittu. Näkyykö se ruudulla, ei tarkistettu.

Esine pysyy tilassa `held`, vaikka haltija on maassa (`downTicks`) tai ulkona (`koTimer` / `eliminated`).
Esiintyi 46/5731 bottiottelussa ja 40/1093 mäiskintäottelussa.

| Tapaus | Syy (`src/game/simulation/step.ts`) |
| --- | --- |
| Osuma hit stopin aikana kaataa tai tyrmää haltijan | Osumatarkistus ajetaan myös jäädytettynä, mutta `dropInvalidHeld()` vain kun `!frozen` |
| Kutistuva alue tai areenatapahtuma tyrmää haltijan | Alue- ja tapahtumavaihe ajetaan esinevaiheen jälkeen; pudotus siirtyy hit stopin yli |

Jälkimmäisessä tilanteessa snapshot näyttää tyrmätyn pitävän esinettä, vaikka `step.ts`:n kommentti esineen
siivouksen kohdalla sanoo, ettei näin käy. 33 tarkistetussa bottiottelussa esine ei jäänyt käteen tulostilaan.

Toisto (paluuarvo 2, kun löydöksiä on):

```
npx vite-node benchmarks/stress/botStressCli.ts -- --bot-stress --index=356                 # hit stop, score-brawl
npx vite-node benchmarks/stress/botStressCli.ts -- --bot-stress --index=643                 # hit stop, wave
npx vite-node benchmarks/stress/botStressCli.ts -- --bot-stress --index=5390                # alue, areenatapahtumat pois
npx vite-node benchmarks/stress/botStressCli.ts -- --bot-stress --index=34 --inputs=mash
```

- `--index=356`: ottelun tikillä 6236 `P3`:n hyppypotku kaataa `P2`:n hit stopin aikana; maila `O5` pysyy `P2`:lla
  neljä tikkiä. Samanlaisia: 380, 643, 666, 690, 876, 900.
- Tyrmäys ilman KO-tapahtumaa: 2338, 5390, 7282, 7654 (kaikki Deathmatch).

Ehdotus gameplay-omistajalle: pudota esine samassa kohdassa, jossa haltija kaadetaan tai tyrmätään
(`knockDown` / `knockOut`), tai aja `dropInvalidHeld()` myös jäädytettynä ja vielä alue- ja tapahtumavaiheen
jälkeen. Muutos muuttaa toistojen tarkistussummia.

## Voitot puvuittain (botit vastaan botit)

Sarakkeet: voitto-% ja suluissa suhde tasaiseen mahdollisuuteen (1,00 = keskimääräinen; 1/hahmomäärä per
ottelu). Tasapeli ei ole kenenkään voitto. Noin 870–920 osallistumista per puku ja tila.

| Puku (tyyppi) | Score Brawl | Last Man Standing | Deathmatch | Kaikki kolme | Vain 1 v 1 |
| --- | --- | --- | --- | --- | --- |
| RED COAT (reach) | **27,1 (1,33)** | 17,9 (0,88) | 21,5 (1,08) | 22,1 (1,09) | 45,7 (0,91) |
| BLUE JACKET (balanced) | 19,1 (0,92) | 19,7 (0,96) | 19,9 (0,98) | 19,6 (0,95) | 56,1 (1,12) |
| RED HOOD (heavy) | 19,7 (0,97) | 22,8 (1,12) | 20,9 (1,01) | 21,2 (1,03) | 55,2 (1,10) |
| GREEN COAT (balanced) | 19,9 (0,99) | 22,5 (1,10) | 19,3 (0,97) | 20,6 (1,02) | 42,5 (0,85) |
| STATION MASTER (reach) | 21,7 (1,08) | 21,2 (1,05) | 20,8 (1,04) | 21,2 (1,05) | 52,8 (1,06) |
| KIOSK VENDOR (heavy) | 17,1 (0,86) | 20,3 (1,01) | 18,6 (0,90) | 18,7 (0,92) | 44,7 (0,89) |
| HOODED STUDENT (fast) | 16,9 (0,85) | 18,7 (0,94) | 21,6 (1,07) | 19,1 (0,95) | 48,7 (0,97) |
| COMMUTER (fast) | 20,2 (1,00) | 18,6 (0,94) | 19,2 (0,95) | 19,3 (0,96) | 52,4 (1,05) |

| Tyyppi | Score Brawl | Last Man Standing | Deathmatch | Kaikki kolme |
| --- | --- | --- | --- | --- |
| balanced | 19,5 (0,95) | 21,1 (1,03) | 19,6 (0,97) | 20,1 (0,99) |
| fast | 18,5 (0,92) | 18,7 (0,94) | 20,4 (1,01) | 19,2 (0,96) |
| heavy | 18,4 (0,92) | 21,6 (1,07) | 19,8 (0,96) | 19,9 (0,98) |
| reach | **24,3 (1,20)** | 19,5 (0,96) | 21,2 (1,06) | 21,7 (1,07) |

- Ainoa selvästi satunnaisvaihtelua suurempi poikkeama on **RED COAT Score Brawlissa** (z = 5,2; tyyppi
  `reach` z = 4,5). RED COATin kokonaisluvun (z = 2,5) lisäksi muissa puku- ja tilaruuduissa |z| ≤ 2,3; näin monessa vertailussa sellaisia syntyy
  sattumaltakin. 1 v 1 -otos on pieni (143–180 per puku).
- Botin tasoittain poikkeamat vaihtavat paikkaa (esim. GREEN COAT helpolla 1,24, normaalilla 0,95), joten
  pienistä eroista ei voi päätellä mitään.

## Aloituspaikka

Suurimmat poikkeamat (P = aloituspaikka, x = suhde tasaiseen mahdollisuuteen): 8 hahmoa P1 1,30 (z = 2,8),
7 hahmoa P1 1,25 (z = 2,5), 6 hahmoa P4 0,71 (z = −3,2) ja P6 1,18 (z = 2,0), 4 hahmoa P4 1,17 (z = 2,4).
Kahden ja kolmen hahmon otteluissa ei eroja. Rivejä on 35, joten yksittäinen |z| ≈ 3 ei ole näyttö;
reunapaikkojen P1 ja viimeisen paikan etu isoissa kentissä kannattaa tarvittaessa mitata erikseen.

## Ottelujen päättyminen

| Tila | Otteluita | Keskim. taisteluaika | Päättyminen |
| --- | --- | --- | --- |
| Score Brawl | 1426 | 117–123 s | aina aika |
| Deathmatch | 1444 | 113–125 s | aika; 20 fragia 57 kertaa (4–8 hahmoa) |
| Last Man Standing | 1442 | **12–15 s** hahmomäärästä ja valitusta kestosta riippumatta | aina viimeinen pystyssä |
| Wave | 1419 | 35–61 s | aallot läpäisty 1387, aika 32 |

Aaltotilassa kaksi tai useampi bottipelaaja läpäisi kaikki 897 ottelua, yksi pelaaja 490/522 (93,9 %).
Aallossa on enintään kaksi vihollista, joten vihollispaikkojen lisääminen ei juuri vaikeuta
([WAVE_STUDY.md](WAVE_STUDY.md)). Bottipelaaja ei edusta ihmistä; tässä kaikki ottelun botit olivat samalla tasolla.

## Ajaminen

```
npx vite-node benchmarks/stress/botStressCli.ts -- --bot-stress --from=0 --count=2240 --workers=6 --max-seconds=720 > bot1.txt
npx vite-node benchmarks/stress/botStressCli.ts -- --bot-stress --inputs=mash --count=1120 --workers=6 > mash1.txt
npx vite-node benchmarks/stress/botStressReport.ts -- --report bot1.txt mash1.txt
```

Ottelun numero määrää koko ottelun, joten löydös toistuu numerolla niin kauan kuin peli ja harness ovat samat.
Nyt ajetut numerot: botit `--from=0, 2240, 4480, 6720` (aikaraja katkaisi kunkin osan ennen loppua),
mäiskintä `--from=0 --count=1120` (1093 ehdittiin).

## Ei testattu

- Ihmispelaaminen, tuntuma, kuva, ääni, ohjaimet, mobiili.
- Selain ja piirtäminen; verkkopeli, palvelin ja uusintaottelut.
- Sarjat, turnaus, kampanja, päivän haaste ja harjoittelu omina virtoinaan.
- Joukkueet muissa kuin aaltotilassa, sama puku kahdella, erikoisliikkeet pois.
- Koodekin hylkäämä tila, joka kestää vain tapahtumattomia tikkejä välillä 1–3, voi jäädä huomaamatta.
