# Hahmojen lyhyet esittelyt (FIGHTER-PERSONAS)

Jokaisella kahdeksalla puvulla on yksi enintään 60 merkin humoristinen rivi. Data on
[`personas.ts`](../src/game/presentation/personas.ts)-tiedostossa; tuntematon tunniste saa varatekstin.

**Tekstit ovat ehdotus. Omistajan hyväksyntä: odottaa** (arvioidaan pelitestissä).

## Näkyminen

- Paikallisaulassa areenan alareunassa näkyy yksi rivi: `P3 RED HOOD: ...`. Se seuraa sitä pelaajakorttia, jota
  viimeksi käytettiin (hiiri, näppäimistö, gamepad LB/RB), ja palaa P1:een, jos paikka poistetaan.
- Kortteihin ei lisätty riviä: 640x360-ikkunassa kahdeksan korttia täyttää jo yli puolet korkeudesta.
- Jokaisen hahmovalitsimen ruudunlukijakuvaus (`aria-describedby`) on sen oman hahmon rivi.
- Kun KEYS-paneeli on auki (yli 600 px leveys), rivi rivittyy sen vasemmalle puolelle; sulkeminen palauttaa sen.
- Ottelun, harjoittelun ja tulosten aikana riviä ei näy.

Vain esitystapa: puvun tunniste, nimi, tyyppi, erikoisliike, tallennettu valinta, simulaatio ja protokolla eivät
muutu. Verkkoaula (`online.html`) ei näytä rivejä.

## Pelitestissä katsottavaa

Ovatko tekstit hauskoja ja sopivia, huomaako rivin, ja peittääkö se jotain olennaista.
