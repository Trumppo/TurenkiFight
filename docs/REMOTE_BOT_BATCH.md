# Käsin käynnistettävä headless-bottimittaus (REMOTE-BOT-BATCH)

Rajattu erä bottien ja bottien välisiä otteluita testikoneella ajettavaksi. Ottelut ovat samat kuin
[bottiraportissa](BOT_REPORT.md) (`benchmarks/playtest/botReport.ts`); tässä lisätään vain rajat, pysäytys ja
alkuperätiedot. Mikään ei käynnisty itsestään: ei CI:ssä, ei `npm test`issä eikä ilman `--run`-lippua.

**Testipalvelimella ei ajeta mitään ennen kuin sen kapasiteettitiedot on tarkastettu.** Tämä ohje ei ole lupa
kuormittaa mitään konetta.

## Käyttökohteet

| Kysymys | Miten | Mitä se ei kerro |
| --- | --- | --- |
| Antaako sama commit toisella koneella samat ottelut? | Sama komento kummallakin, vertaa `bot-batch.json`-tiedostoja tavuittain | Selaimen tai verkon toimintaa |
| Kuinka nopeasti yksi prosessi simuloi tällä koneella? | `fightingTicksPerSecond` tiedostossa `bot-batch-run.json` | Palvelimen kapasiteettia tai montako huonetta se kantaa |
| Muuttiko jokin commit bottiotteluiden kulkua? | Samat siemenet, tilat ja areenat kahdesta commitista. Vertaa `matches`-taulukon rivejä kenttä kerrallaan | Onko muutos hyvä tai hauska |

Tiedostojen tavuvertailu ei kelpaa eri commiteille: `provenance`-kenttä eroaa jo silloin. Vertaa siksi `matches`-rivejä.

## Käynnistys

Vaatimukset: Node (CI käyttää versiota 22; tätä ohjetta on kokeiltu Node 26.5.1:llä Windowsissa) ja projektin lukitut
riippuvuudet asennettuina (`npm ci`, erillinen vaihe). Työkalu ei asenna mitään, ei avaa verkkoyhteyksiä, ei tarvitse
ylläpito-oikeuksia eikä muuta koneen asetuksia. Komennot ajetaan projektin juuressa.

Käynnistys tehdään suoraan Nodella ilman npm:ää tai välissä olevaa shellia. Silloin Ctrl+C ja `kill` osuvat Node-prosessiin
itseensä. `npx`:n tai npm:n pidin kautta käynnistetty prosessi voi jättää Noden jälkeensä eloon (ei testattu tällä koneella).

Ajo on rajattu yhteen Node-säikeeseen lipulla `--single-threaded`, koska jaetulla palvelimella ajo ei saa vallata
kahta ydintä (ks. alla). Lippu ei ole Noden dokumentoitujen valintojen joukossa 26.x-versiossa, ja sen toimintaa on
kokeiltu vain Node 26.5.1:llä. CI:n Node 22:ta ei ole kokeiltu.

Ensin kuivaharjoitus, joka ei pelaa eikä kirjoita mitään:

```
node --single-threaded node_modules/vite-node/vite-node.mjs benchmarks/remote/botBatchCli.ts -- --seeds=1 --matches=3
```

Varsinainen ajo (`git rev-parse HEAD` antaa commitin):

```
node --single-threaded node_modules/vite-node/vite-node.mjs benchmarks/remote/botBatchCli.ts -- --run --seeds=1 --matches=3 --out=kone-a-1 --commit=<40 merkin commit>
```

| Valinta | Arvot | Oletus |
| --- | --- | --- |
| `--seeds` | 1-5 eri kokonaislukua 0-4294967295, pilkuin; tallennetaan kasvavassa järjestyksessä | pakollinen |
| `--matches` | 1-90; suunnitelman ensimmäiset N ottelua | pakollinen |
| `--modes` | `score-brawl`, `last-man-standing`, `deathmatch` | kaikki |
| `--arenas` | pelin areenatunnisteet | kaikki |
| `--max-seconds` | 1-900, koko erä | 120 |
| `--max-ticks` | 1-7390 ottelua kohti, lähtölaskenta mukana | 7390 (koko ottelu) |
| `--out` | yksi nimi: 1-64 merkkiä `A-Z a-z 0-9 _ -` | pakollinen ajossa |
| `--commit` | koko commit-tunniste pienillä kirjaimilla | pakollinen ajossa |

Suunnitelman järjestys on siemen, tila, areena. Jos `--matches` on suunnitelmaa suurempi, ajetaan koko suunnitelma.

## Kuorma ja pysäytys

- Ottelut ajetaan yksi kerrallaan. Ajo ei ole yhden ytimen työ: arvioijan mittauksessa (sama erä ilman
  `--single-threaded`) prosessi käytti noin 199 % eli lähes kahta ydintä. Lipulla `--single-threaded` käyttö on noin
  100 %, mutta kesto on arvioijan mukaan noin kolminkertainen. Syytä ei ole eritelty. Muistia kului arvioijan mukaan
  noin 330 MB huippuna koko prosessipuulle. Nämä ovat yhden mittauksen arvioita, eivät muiden koneiden lukuja.
- Kolminkertainen kesto tarkoittaa, että `--max-seconds` (oletus 120 s) katkaisee ajon herkemmin. Nosta rajaa tai
  pienennä erää, muuten ajo päättyy aikarajaan ja paluukoodi on `2`.
- Prosessi laskee oman prioriteettinsa (`lowPriority` kertoo, onnistuiko). Muihin prosesseihin ei kosketa.
- Aikaraja ja pysäytys tarkistetaan **otteluiden välissä**. Kesken oleva ottelu pelataan loppuun, joten raja voi
  ylittyä yhden ottelun verran. Yksi koko ottelu kesti kehityskoneella noin 0,6 s; muita koneita ei ole mitattu.
- Siisti pysäytys ilman päätettä: luo tyhjä tiedosto `STOP` ajon hakemistoon
  (`artifacts/playtest/remote-batch/<nimi>/STOP`). Ensimmäinen signaali (Ctrl+C tai, Linuxissa, `kill <node-pid>`
  eli SIGTERM) pyytää pysäytystä nykyisen ottelun jälkeen. Windowsissa käyttöjärjestelmä ei lähetä SIGTERMiä.
- Saman painalluksen toistot sekunnin sisällä ensimmäisestä ohitetaan. Npm voi välittää Ctrl+C:n kahteen kertaan.
  Signaalit käsitellään vasta otteluiden välissä, joten toinen signaali ei keskeytä jumiin jäänyttä ottelua; siihen
  auttaa vain `kill -9`, jolloin tuloksia ei kirjoiteta.
- SSH-yhteyden katkeaminen (SIGHUP) lopettaa ajon ja hävittää tulokset. Pidä etäajo esimerkiksi `tmux`-istunnossa
  (ei testattu).
- Signaalit on kokeiltu WSL:n Linuxissa (Node 20 ja 22), ei kohdepalvelimella eikä Windowsin Ctrl+C:llä.
- Ehdoton ulkoinen katto (vain Linux, **ei ajettu**): `timeout -k 10 300 node --single-threaded node_modules/vite-node/vite-node.mjs benchmarks/remote/botBatchCli.ts -- --run ...`.
  `timeout` lähettää Node-prosessille SIGTERMin ja `-k 10` SIGKILLin, jos prosessi ei ole kuollut 10 sekunnissa.
  SIGKILL ei kirjoita tuloksia.

Paluukoodi: `0` koko pyydetty erä ajettu (tai kuivaharjoitus), `2` pysäytetty tai aikaraja (osatulokset
kirjoitettu), `1` virhe (myös `.git`, jota git ei lue), `130` pakotettu lopetus (tulokset menetetty).

## Tulokset

Vain hakemistoon `artifacts/playtest/remote-batch/<nimi>/`, joka on versionhallinnan ulkopuolella. Hakemiston
on oltava uusi: aiempaa ajoa ei kirjoiteta yli. Linkki (symbolinen tai junction) polulla hylätään. Suojaus ei
kata sitä, että joku toinen prosessi vaihtaisi hakemiston kesken kirjoituksen.

- `bot-batch.json`: commit, pakettiversio, asetukset ja ottelukohtaiset luvut. Sama commit, samat asetukset ja samat
  pelatut ottelut antavat samat tavut. Testi (`tests/remote-bot-batch.test.ts`) ajaa saman erän kahdella eri kellolla
  samassa prosessissa ja vertaa tavuja. Kahta eri konetta tai käyttöjärjestelmää ei ole vertailtu.
- `bot-batch-run.json`: lopetussyy, kesto, tikit sekunnissa, Node-versio ja alusta. Vaihtelee ajosta toiseen.

Tiedostoihin ei kirjoiteta koneen nimeä, käyttäjänimeä, polkuja eikä aikaleimoja.

**Alkuperä.** `--commit` on ajajan ilmoitus. Jos projektin juuressa on `.git`, git on luettava ja sen HEADin täytyy
vastata `--commit`ia (`commitVerifiedByGit: true`); muuten ajo hylätään ennen kuin mitään luodaan. `workingTreeClean`
kertoo, oliko muutoksia. Ilman `.git`-hakemistoa arvot ovat `false` ja `null`: tunnistetta ei silloin ole todennettu.

## Mitä ei mitata

Ihmisten pelaaminen ja hauskuus (`humanFun`), oikea verkko ja viive (`actualNetwork`) sekä palvelimen kapasiteetti
(`serverCapacity`) ovat tiedostossa `NOT_MEASURED`. Aaltotila, harjoittelu, selaimen piirto, ääni ja ohjaimet
jäävät pois. Ottelumäärä on pieni, eikä tilastollista merkitsevyyttä arvioida.
