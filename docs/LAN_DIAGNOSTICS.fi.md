# Testi kahdella koneella

Ensimmäinen oikea verkkotesti. Tavoite on saada kahdelta koneelta samasta pelisessiosta luvut ja pelaajien havainnot. Varaa noin puoli tuntia.

## Tarvikkeet

- Kaksi konetta samassa luotetussa lähiverkossa: **isäntä** (Windows, ajaa palvelimen ja pelaa) ja **vieras**.
- Sama pelin versio: vieras ei asenna mitään, vaan avaa sivun isännältä.
- Näppäimistö molemmissa (diagnostiikka avataan **F3**-näppäimellä).

## Näin testi tehdään

1. Isäntä käynnistää pelin `host-lan.cmd`:llä ([lähiverkko-ohje](LAN_PARTY_GUIDE.fi.md)). Kirjaa versio: paketin `VERSION.txt` tai lähdekoodista `git rev-parse HEAD`.
2. **Molemmat** avaavat isännän antaman osoitteen ja lisäävät perään `online.html?diag=1`, esim. `http://192.168.1.20:8787/online.html?diag=1`. Vaihtoehtoisesti avaa peli tavalliseen tapaan ja paina **F3** verkkopelisivulla (F3 avaa ja sulkee näkymän).
3. Isäntä luo huoneen, vieras liittyy, molemmat painavat **READY**, isäntä **HOST START**.
4. Pelatkaa alla olevat ottelut. Pitäkää peli-ikkuna **näkyvissä ja etualalla**: taustalle jäänyt välilehti vääristää lukuja.
5. Lopuksi **molemmat** painavat **Tallenna JSON** (tai **Kopioi**) **ennen sivun lataamista uudelleen tai sulkemista**. Yhdessä tiedostossa ovat kaikki sivun latauksen jälkeen pelatut ottelut (enintään 20).
6. Nimetkää tiedostot roolin mukaan, esim. `isanta.json` ja `vieras.json`.

| # | Ottelu | Mitä tehdään |
| --- | --- | --- |
| 1 | 2 pelaajaa, ei botteja, 2 min | Liikkukaa jatkuvasti ja lyökää toisianne. Perustaso. |
| 2 | 8 taistelijaa (2 ihmistä + 6 bottia), 2 min | Kuormitus. |
| 3 | Kuten 1, mutta vieras eri yhteydellä (kaapeli ↔ Wi-Fi) | Vain jos mahdollista. |
| 4 | Kuten 1; vieras katkaisee verkkonsa noin 5 sekunniksi, kytkee takaisin ja painaa **Join room** | Toipuminen. Voi kestää jopa 30 s ennen kuin paikka vapautuu takaisin liittyjälle. |

## Mitä näkymä näyttää

| Kohta | Merkitys |
| --- | --- |
| RTT / jitter | Edestakainen viive palvelimelle ja sen vaihtelu peräkkäisten mittausten välillä. |
| Snapshot-väli | Kuinka usein palvelimen tila saapuu; 20 Hz:llä noin 50 ms. |
| Palvelimen tickit | Palvelimen tahti, tavoite 60 Hz. |
| Input lead | Kuinka monta tickiä uusimman tilan edelle syötteet lähetetään. |
| Syötteet | Lähetetyt; palvelimen hylkäämät (myöhässä, liian aikaisin, muu) ja tickit, joille ei ehditty lähettää mitään. |
| Ennakoinnin korjaukset | Kuinka usein oman hahmon ennakoitu paikka poikkesi palvelimen paikasta; hyppy = yli 48 px:n kertasiirto. |
| FPS | Piirtonopeus. |

JSON sisältää samat luvut ottelukohtaisesti (keskiarvo, p50, p95, max), ottelun asetukset (muoto, areena, pelaaja- ja bottimäärä, paikka P1–P8) ja aikaleimat. Siinä **ei ole nimiä, IP-osoitteita, palvelimen osoitetta eikä huonekoodia**. `gapsOver1s` kertoo, että piirto pysähtyi yli sekunniksi (yleensä välilehti oli taustalla).

## Mitä kirjataan käsin

Täyttäkää molemmat koneet erikseen. Älkää kirjoittako nimiä tai IP-osoitteita.

| Tieto | Isäntä | Vieras |
| --- | --- | --- |
| Päivä ja pelin versio (commit) | | |
| Kone ja käyttöjärjestelmä (yleisellä tasolla) | | |
| Selain ja versio | | |
| Yhteys: kaapeli / Wi-Fi 2,4 / Wi-Fi 5 tai 6 | | |
| Näppäimistö vai peliohjain | | |
| Oman hahmon liike: viive, nykiminen, kumilangalla vetäminen (ottelu #) | | |
| Toisen hahmon liike: tasainen / hyppivä | | |
| Iskut: menivätkö ohi, vaikka näytti osuvan? Torjunta ja heitot? | | |
| Ääni: ajoitus, puuttuvat äänet | | |
| Katkot, virheilmoitukset, `NO SNAPSHOTS` | | |
| Tuntuma 1–5 (5 = kuin samalla koneella) | | |

## Tiedostojen vertailu

Kun molemmat JSON-tiedostot ovat samalla koneella, työkalu tekee niistä rinnakkaisen Markdown-taulukon. Se ajetaan pelin lähdekoodista (`npm ci` tehtynä), ei LAN-paketista:

```
npx vite-node benchmarks/lan/diagnosticsReportCli.ts --host isanta.json --guest vieras.json --out vertailu.md --recorded
```

| Valinta | Merkitys |
| --- | --- |
| `--host`, `--guest` | Isännän ja vieraan tiedosto. Pakolliset. |
| `--out` | Uusi raporttitiedosto. Olemassa olevaa ei korvata. Ilman tätä raportti tulostuu ruudulle. |
| `--recorded` | Oma ilmoituksesi, että tiedostot on tallennettu oikeasta testistä. Työkalu ei voi todentaa sitä, ja raportti sanoo niin. Jätä pois, jos et tiedä. |

- **Vain luettu:** syötteitä ei muuteta, eikä mitään lähetetä verkkoon.
- **Vain tunnetut kentät:** raporttiin pääsevät diagnostiikan luvut, kyllä/ei-arvot, aikaleimat ja pelin tuntemat tunnisteet (muoto, areena, paikka, lopputulos). Muita avaimia, muuta tekstiä ja tiedostonimiä ei kopioida.
- `missing` = arvoa ei ole tai se on `null` (esimerkiksi korjaukset, kun ennakointi on pois). `invalid` = arvo on, mutta väärää muotoa, eikä sitä näytetä. Kumpikaan ei ole nolla.
- Väärä `schema` tai `version` hylätään, samoin tiedostot, joiden `host`-liput osoittavat, että ne on annettu väärin päin.
- Ottelut paritetaan **vain järjestysnumeron mukaan**. Raportti huomauttaa, jos otteluiden määrä tai asetukset eroavat; tarkista pari silloin `startedAt`-ajoista (koneiden kellot voivat erota).
- Kehityksen testisyötteissä on `"fixture": true`. Sellainen raportti on otsikkoa myöten merkitty keksityksi, eikä `--recorded` käy sille. Peli ei kirjoita tätä kenttää.

Raportti ei arvioi lukuja eikä aseta rajoja. Käsin kirjattavat havainnot (yllä) eivät tule mukaan.

## Miten lukuja luetaan

Rajoja ei ole vielä mitattu, joten näitä ei pidetä hyväksymisrajoina, vaan vihjeinä siitä, mistä etsiä.

| Havainto | Todennäköinen suunta |
| --- | --- |
| Palvelimen tickit selvästi alle 60 molemmilla | Isäntäkone on kuormittunut. |
| Suuri jitter tai snapshot-välin max vain vieraalla | Vieraan verkko (usein Wi-Fi). |
| Matala FPS ja suuri jitter samalla koneella | Kyseinen kone ei ehdi piirtää; viive ei ehkä ole verkon. |
| Paljon "myöhässä" | Syötteet eivät ehdi ajoissa: viive, jitter tai hidas sivu. Muutama ottelun alussa on normaalia. |
| Paljon korjauksia tai hyppyjä | Ennakointi ja palvelin ovat eri mieltä; kirjaa mitä hahmo teki. |

## Rajoitukset

- Luvut ovat **tämän sivun näkemiä**. RTT sisältää myös selaimen ja palvelimen käsittelyajan, ja tickitaajuus päätellään snapshotien saapumisajoista.
- Isäntäkoneen oma yhteys ei kulje verkon yli, joten sen RTT on lähes nolla.
- Näkymä peittää osan kuvasta; sulje se F3:lla, kun et tarvitse sitä. Luvut kertyvät myös näkymän ollessa kiinni.
- Yksi testi kertoo yhdestä verkosta ja kahdesta koneesta, ei yleisestä suorituskyvystä.
