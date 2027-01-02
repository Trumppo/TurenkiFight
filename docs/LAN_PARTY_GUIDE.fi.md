# TurenkiFight lähiverkkopeleihin

[In English](LAN_PARTY_GUIDE.en.md)

## Isäntä (Windows-kone)

**Ladattava paketti (helpoin).** Tarvitset vain 64-bittisen Windows 10:n tai uudemman: ei Nodea, gitiä eikä asennusta, eikä pelatessa internetyhteyttä.

- Lataa: pelin GitHub-sivulla **Actions** → **LAN package** → uusin vihreä `main`-ajo → **Artifacts** → `TurenkiFight-LAN-win-x64`. Lataus vaatii GitHub-tilin, ja paketti säilyy siellä 30 päivää. ZIP-tiedoston voi antaa eteenpäin esimerkiksi USB-tikulla.
- **Pura koko ZIP** (hiiren oikea → *Pura kaikki*) ennen käynnistystä.

**Tai lähdekoodista.** Tarvitset [Node.js](https://nodejs.org/) 22 tai uudemman (LTS), pelin tiedostot (`git clone` tai GitHubin ZIP, **purettuna kokonaan**) ja internetyhteyden ensimmäiseen käynnistykseen.

1. Kaksoisnapsauta `host-lan.cmd`. Jos Windows varoittaa tuntemattomasta julkaisijasta, valitse **Lisätietoja** ja **Suorita silti** (tai **Suorita**). Lähdekoodista ajettaessa ensimmäinen kerta lataa kirjastot, ja joka kerta peli rakennetaan ennen käynnistystä.
2. Kun Windowsin palomuuri kysyy Node.js:stä, salli se **yksityisissä** verkoissa. Verkon tulee olla Windowsissa tyyppiä *Yksityinen*.
3. Ikkunaan tulostuu osoite, esim. `http://192.168.1.20:8787/`. Anna se muille. Jos se ei toimi, kokeile listan muita osoitteita.
4. Pidä ikkuna auki ja estä koneen nukahtaminen. Älä maalaa ikkunan tekstiä: se voi pysäyttää palvelimen (paina Esc). Lopetus: kirjoita `quit` + Enter.

Liikenne on salaamatonta eikä käyttäjiä tunnisteta: käytä vain luotettua verkkoa äläkä avaa porttia internetiin.

## Pelaajat (myös isäntä)

Yksi pelaaja per kone, samassa verkossa, ajantasainen selain (Chrome, Edge tai Firefox).

1. Avaa isännän antama osoite, paina jotain näppäintä ja valitse **ONLINE**.
2. Yksi (huoneen luoja) valitsee **CREATE ROOM**, asettaa **Players**-kohtaan taistelijoiden määrän (2-8, ihmiset ja botit yhteensä) ja **Bots**-kohtaan bottien määrän, valitsee pelimuodon, areenan ja keston ja painaa **Create room**. Ilman botteja Players on koneiden määrä.
3. Kun huone on luotu, muut valitsevat **JOIN ROOM** ja painavat **Join room**.
4. Kirjoita nimi (enintään 12 merkkiä) ja valitse hahmo. Muutos poistaa READY-tilan.
5. Kaikki painavat **READY**, huoneen luoja **HOST START**.

**Botit** (merkitty **BOT**) ovat palvelimen pelaamia ja aina valmiita, joten yksikin ihminen voi pelata. Luoja voi muuttaa niiden määrää aulassa. Myöhässä tuleva saa vapaan paikan tai, jos sellaista ei ole, botin paikan; botti palaa, kun paikka vapautuu. Wave-muodossa botit ovat liittolaisia, ja paikat, joilla ei ole ihmistä eikä bottia, ovat vihollisia (vähintään yksi): aseta Players suuremmaksi kuin ihmiset ja botit yhteensä.

| Toiminto | Näppäimistö (kaikilla samat) | Peliohjain (Xbox / PlayStation) |
| --- | --- | --- |
| Liiku | W A S D | vasen sauva tai ristiohjain |
| Hyppy | Välilyönti | A / risti |
| Lyönti; esine kädessä: käytä sitä (maila, sateenvarjo ja harja lyövät; pullo, tuoli ja maitokori lentävät) | F | X / neliö |
| Potku | G | B / ympyrä |
| Hyppypotku | H | Y / kolmio |
| Poimi esine | kävele sen yli | kävele sen yli |
| Heitä esine kädestä; vapain käsin heitä lähellä edessä oleva vastustaja (kaatunut nostetaan) | F + G yhtä aikaa | X + B / neliö + ympyrä |
| Torjunta: lyhyt, suojaa joka suunnasta iskuilta ja esineiltä, ei heitoilta | F + välilyönti yhtä aikaa | X + A / neliö + risti |
| Erikoisliike: hahmon oma, latautuu 8 s (sininen tähti nimilapun vieressä = valmis) | G + välilyönti yhtä aikaa | B + A / ympyrä + risti |
| READY, HOST START, PELAA UUDESTAAN | hiirellä (PELAA UUDESTAAN myös Enter) | Start / Options |
| TAKAISIN AULAAN (huoneen luoja) | hiirellä tai Esc | Back / Share |

Selain huomaa ohjaimen vasta, kun painat siitä jotain nappia peli-ikkunassa. Ohjain ei toimi, kun nimikenttä tai valikko on valittuna. Huoneeseen liitytään hiirellä tai näppäimistöllä.

**Erikoisliikkeet** tulevat puvun mukaan:

| Puku | Liike |
| --- | --- |
| RED COAT | Takinpyörähdys: osuu ympärillä |
| SUGAR SHIFT | Pomppupotku: pitkä loikka ja potku alas, kaataa |
| RED HOOD | Maanjäristys: isku maahan, lähellä olevat kaatuvat (hyppää yli) |
| GREEN COAT | Kepinheilautus: pitkä kaari, työntää kauas |
| STATION MASTER | Pillin vihellys: lähellä olevat pysähtyvät hetkeksi |
| KIOSK VENDOR | Käsilaukkumylly: pyörii eteenpäin, monta osumaa |
| SAUNA REGULAR | Liukutaklaus: nopea liuku, kaataa (hyppää yli) |
| MOPED YOUTH | Ajopuskuri: pitkä suora syöksy |

Torjunta pysäyttää erikoisliikkeen, kaatunutta se ei satuta, joukkuetoveriin se ei osu eikä pomo kaadu tai pysähdy. Osuma ennen loppua katkaisee liikkeen, ja lataus kuluu silti.

**Areenan vaarat:** asemalla ohittaa juna, työväentalon pihan poikki tanssii letka, Meskun kadulla ajaa mopoletka, koulun pihan poikki ryntää välitunnille lähtevä porukka, sokeritehtaalla vaihdetaan juurikasvaunuja takaraiteella ja K-kaupassa hylly romahtaa. Lattiaan syttyy varoituskaista ennen kuin vaara satuttaa: siirry pois siitä. Vaarat saa pois huoneen asetuksesta **Arena events**: Off.

## Verkon diagnostiikka

**F3** verkkopelisivulla (tai osoite `…/online.html?diag=1`) näyttää viiveen, jitterin, palvelimen tahdin ja FPS:n, ja **Tallenna JSON** tallentaa yhteenvedon ilman nimiä tai osoitteita. [Kahden koneen testin ohje](LAN_DIAGNOSTICS.fi.md).

## Seuraava ottelu

**Sivua ei tarvitse ladata uudelleen.** Tulosruudussa on kaksi nappia:

- **PELAA UUDESTAAN**: sama ottelu heti uudelleen.
- **Ottelusarja:** luoja voi valita **Series**-kohdasta paras kolmesta tai paras viidestä. Silloin nappi on **SEURAAVA OTTELU** ja sarjan ratkettua **UUSI SARJA**, ja tilanne näkyy pelin aikana ja tulosruudussa. Paluu aulaan nollaa sarjan.
- **TAKAISIN AULAAN** (näkyy huoneen luojalle): kaikki palaavat saman huoneen aulaan. Paikat, nimet ja hahmot säilyvät. Luoja voi vaihtaa muodon, areenan, keston sekä pelaaja- ja bottimäärän, minkä jälkeen kaikki painavat taas **READY** ja luoja **HOST START**. Aulan tila kertoo, mitä odotetaan.

**PELAA UUDESTAAN** käy keneltä tahansa, kun kaikki ovat paikalla. Jos joku puuttuu, hän tai uusi pelaaja voi liittyä vapaalle paikalle **JOIN ROOM** -valinnalla (kesken pelin katkenneen paikka on ensin 30 sekuntia varattu hänen selaimelleen). Muuten vain huoneen luoja voi aloittaa ilman puuttuvaa (vähintään 2 pelaajaa; Wavessa paikka muuttuu viholliseksi).

## Kun jokin katkeaa

| Tilanne | Toimi näin |
| --- | --- |
| Sivu ei aukea | Sama verkko (ei vierasverkko, joka estää koneiden välisen liikenteen)? Osoite oikein, `http://`? Salli Node.js: Windowsin suojaus → Palomuuri → Salli sovellus → *Node.js*, Yksityinen. |
| Yhteys katkeaa kesken ottelun | Paina **Join room** 30 sekunnin kuluessa **samalla selaimella**, niin saat saman hahmon. Muuten pääset mukaan tulosruudussa. |
| Kuva jähmettyy, tilarivillä `NO SNAPSHOTS` | **LEAVE**, odota hetki, **Join room**. Jos peli ilmoittaa ottelun jo alkaneen, yritä tulosruudun aikaan. |
| Painoit **LEAVE** | Paikkasi vapautuu. Paina **Join room**; kesken ottelun pääset mukaan tulosruudussa. Jos olit yksin, huone sulkeutui: valitse **CREATE ROOM**. |
| Latasit sivun uudelleen | Lomakkeessa on valmiina **JOIN ROOM**: paina **Join room** 30 sekunnin kuluessa, niin saat hahmosi takaisin. |
| Huoneen luoja katoaa tai poistuu | Peli jatkuu. Alimmalla paikalla oleva yhteydessä oleva pelaaja saa luojan roolin (aulassa **HOST**) ja luojan napit. Vanha luoja voi palata **Join room** -napilla tavallisena pelaajana. Huone sulkeutuu vasta, kun ketään ei ole jäljellä. |
| Palvelinikkuna sulkeutui | Käynnistä `host-lan.cmd` uudelleen. Sivuja ei tarvitse ladata: luoja valitsee **CREATE ROOM** ja painaa **Create room**, sitten muut valitsevat **JOIN ROOM** ja painavat **Join room**. |
| `Port 8787 is already in use` | Peli on ehkä jo auki toisessa ikkunassa. Muuten aja kansiossa `.\host-lan.cmd --port=9000`. |

Sivun lataus uudelleen tai välilehden sulkeminen kesken ottelun on yhteyden katkeaminen, ei **LEAVE**: paikka pidetään samalle selaimelle 30 sekuntia. Aulassa ja tulosruudussa paikkaa ei varata; liity uudelleen **Join room** -napilla.
