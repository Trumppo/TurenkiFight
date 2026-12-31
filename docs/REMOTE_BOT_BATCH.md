# Käsin käynnistettävä headless-bottimittaus (REMOTE-BOT-BATCH)

Rajattu erä botit vastaan botit -otteluita testikoneella ajettavaksi. Ottelut ovat samat kuin
[bottiraportissa](BOT_REPORT.md) (`benchmarks/playtest/botReport.ts`); tässä lisätään vain rajat, pysäytys ja
alkuperätiedot. Mikään ei käynnisty itsestään: ei CI:ssä, ei `npm test`issä eikä ilman `--run`-lippua.

**Testipalvelimella ei ajeta mitään ennen kuin sen kapasiteettitiedot on tarkastettu.** Tämä ohje ei ole lupa
kuormittaa mitään konetta.

## Käyttökohteet

| Kysymys | Miten | Mitä se ei kerro |
| --- | --- | --- |
| Antaako sama commit toisella koneella samat ottelut? | Sama komento kummallakin, vertaa `bot-batch.json`-tiedostoja tavuittain | Selaimen tai verkon toimintaa |
| Kuinka nopeasti yksi säie simuloi tällä koneella? | `fightingTicksPerSecond` tiedostossa `bot-batch-run.json` | Palvelimen kapasiteettia tai montako huonetta se kantaa |
| Muuttiko jokin commit bottiotteluiden kulkua? | Samat siemenet ja rajat kahdesta commitista, vertaa `matches`-rivejä | Onko muutos hyvä tai hauska |

## Käynnistys

Vaatimukset: Node (CI käyttää versiota 22) ja projektin lukitut riippuvuudet valmiiksi asennettuina
(`npm ci`, erillinen vaihe). Työkalu ei asenna mitään, ei avaa verkkoyhteyksiä, ei tarvitse ylläpito-oikeuksia
eikä muuta koneen asetuksia. Komennot ajetaan projektin juuressa.

Ensin kuivaharjoitus, joka ei pelaa eikä kirjoita mitään:

```
npx --no-install vite-node benchmarks/remote/botBatchCli.ts -- --seeds=1 --matches=3
```

Varsinainen ajo (`git rev-parse HEAD` antaa commitin):

```
npx --no-install vite-node benchmarks/remote/botBatchCli.ts -- --run --seeds=1 --matches=3 --out=kone-a-1 --commit=<40 merkin commit>
```

| Valinta | Arvot | Oletus |
| --- | --- | --- |
| `--seeds` | 1-5 eri kokonaislukua 0-4294967295, pilkuin | pakollinen |
| `--matches` | 1-75; suunnitelman ensimmäiset N ottelua | pakollinen |
| `--modes` | `score-brawl`, `last-man-standing`, `deathmatch` | kaikki |
| `--arenas` | pelin areenatunnisteet | kaikki |
| `--max-seconds` | 1-900, koko erä | 120 |
| `--max-ticks` | 1-7390 ottelua kohti, lähtölaskenta mukana | 7390 (koko ottelu) |
| `--out` | yksi nimi: 1-64 merkkiä `A-Z a-z 0-9 _ -` | pakollinen ajossa |
| `--commit` | koko commit-tunniste pienillä kirjaimilla | pakollinen ajossa |

Suunnitelman järjestys on siemen, tila, areena. Jos `--matches` on suunnitelmaa suurempi, ajetaan koko suunnitelma.

## Kuorma ja pysäytys

- Ottelut ajetaan yksi kerrallaan yhdessä säikeessä, ilman työsäikeitä. Noden roskienkeruu ja `vite-node`n
  käynnistyksen aikainen käännös (`esbuild`) voivat hetkellisesti käyttää muitakin ytimiä.
- Prosessi laskee oman prioriteettinsa (`lowPriority` kertoo, onnistuiko). Muihin prosesseihin ei kosketa.
- Aikaraja ja pysäytys tarkistetaan **otteluiden välissä**. Kesken oleva ottelu pelataan loppuun, joten raja voi
  ylittyä yhden ottelun verran. Yksi koko ottelu kesti kehityskoneella noin 0,6 s; muita koneita ei ole mitattu.
- Siisti pysäytys ilman päätettä: luo tyhjä tiedosto `STOP` ajon hakemistoon
  (`artifacts/playtest/remote-batch/<nimi>/STOP`). `Ctrl+C` ja `SIGTERM` tekevät saman; toinen signaali lopettaa
  heti eikä silloin kirjoiteta tuloksia. Signaalipolkua ei ole testattu oikealla signaalilla.
- Ehdoton ulkoinen katto tarvittaessa ajokohtaisesti, esimerkiksi Linuxissa `timeout 300 <komento>`.

Paluukoodi: `0` koko pyydetty erä ajettu (tai kuivaharjoitus), `2` pysäytetty tai aikaraja (osatulokset
kirjoitettu), `1` virhe, `130` pakotettu lopetus.

## Tulokset

Vain hakemistoon `artifacts/playtest/remote-batch/<nimi>/`, joka on versionhallinnan ulkopuolella. Hakemiston
on oltava uusi: aiempaa ajoa ei kirjoiteta yli. Linkki (symbolinen tai junction) polulla hylätään. Suojaus ei
kata sitä, että joku toinen prosessi vaihtaisi hakemiston kesken kirjoituksen.

- `bot-batch.json`: commit, pakettiversio, asetukset ja ottelukohtaiset luvut. Sama commit ja samat pelatut
  ottelut antavat samat tavut. Toisto on todennettu kahdella prosessilla yhdellä Windows-koneella; muita
  käyttöjärjestelmiä tai Node-versioita ei ole verrattu.
- `bot-batch-run.json`: lopetussyy, kesto, tikit sekunnissa, Node-versio ja alusta. Vaihtelee ajosta toiseen.

Tiedostoihin ei kirjoiteta koneen nimeä, käyttäjänimeä, polkuja eikä aikaleimoja.

**Alkuperä.** `--commit` on ajajan ilmoitus. Jos projektin juuressa on `.git`, sen täytyy vastata
checkoutia (`commitVerifiedByGit: true`), ja `workingTreeClean` kertoo, oliko muutoksia. Ilman `.git`iä arvot ovat
`false` ja `null`: tunnistetta ei silloin ole todennettu.

## Mitä ei mitata

Ihmisten pelaaminen ja hauskuus (`humanFun`), oikea verkko ja viive (`actualNetwork`) sekä palvelimen kapasiteetti
(`serverCapacity`) ovat tiedostossa `NOT_MEASURED`. Aaltotila, harjoittelu, selaimen piirto, ääni ja ohjaimet
jäävät pois. Ottelumäärä on pieni, eikä tilastollista merkitsevyyttä arvioida.
