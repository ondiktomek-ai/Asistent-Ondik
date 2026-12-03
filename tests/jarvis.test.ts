/** Jarvis: výslovnost pro hlas, rozpoznání skočení do řeči, plynulé kousky řeči a dokumenty s končící platností. */
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { pripravitTest } from './pomocnik.ts';

const DATA = pripravitTest('jarvis');
const { ctiCesky, isUserSpeech, chunks, jeOzvena } = await import('../src/jarvis/speech.ts');

describe('výslovnost (ctiCesky)', () => {
  test('koruny, procenta a stupně slovy ve správném tvaru', () => {
    assert.equal(ctiCesky('Faktura na 33 740 Kč.'), 'Faktura na 33 740 korun.');
    assert.equal(ctiCesky('1 Kč, 3 Kč, 2,50 Kč'), '1 koruna, 3 koruny, 2,50 koruny');
    assert.equal(ctiCesky('NVIDIA +2,5 %, zlato 1 %, S&P 12 %'), 'NVIDIA +2,5 procenta, zlato 1 procento, S&P 12 procent');
    assert.equal(ctiCesky('Venku je -3 °C, zítra 1 °C.'), 'Venku je minus 3 stupně, zítra 1 stupeň.');
  });

  test('zkratky, rozsahy a „tis. Kč“', () => {
    assert.equal(ctiCesky('např. cca 10–12 tis. Kč'), 'například zhruba 10 až 12 tisíc korun');
    assert.equal(ctiCesky('vítr 20 km/h, tj. slabý'), 'vítr 20 kilometrů za hodinu, to jest slabý');
  });

  test('obyčejný text a data nechá být', () => {
    assert.equal(ctiCesky('Schůzka 2026-12-03 v 8:30.'), 'Schůzka 2026-12-03 v 8:30.');
    assert.equal(ctiCesky('Kčs a Kčko'), 'Kčs a Kčko');
  });
});

describe('skočení do řeči (isUserSpeech)', () => {
  const jarvis = 'Dobrý den, pane. Venku jsou tři stupně a na účtu máte zhruba tři tisíce korun.';

  test('Jarvisův vlastní hlas z reproduktorů se nepočítá', () => {
    assert.equal(isUserSpeech('venku jsou tři stupně', jarvis), false);
    assert.equal(isUserSpeech('dobrý den pane', jarvis), false);
  });

  test('uživatel s jiným obsahem Jarvise přeruší', () => {
    assert.equal(isUserSpeech('počkej zapiš výdaj', jarvis), true);
    assert.equal(isUserSpeech('co mám zítra v kalendáři', jarvis), true);
  });

  test('jedno slovo jen jako jasný pokyn', () => {
    assert.equal(isUserSpeech('stop', jarvis), true);
    assert.equal(isUserSpeech('Počkej!', jarvis), true);
    assert.equal(isUserSpeech('kalendář', jarvis), false);
    assert.equal(isUserSpeech('', jarvis), false);
  });
});

describe('ozvěna z reproduktorů (jeOzvena)', () => {
  // skutečný případ: Jarvis slyšel sám sebe a „Bitem“ rozpoznal jako „bytem“
  const jarvis = 'Znovu jsem to s Bitem ověřil, pane, a přístup ke Claude Code zatím opravdu nemá. Může jen hlídat stav městečka a zapisovat nápady.';

  test('vlastní věta s chybami rozpoznávání je ozvěna', () => {
    assert.equal(jeOzvena('Znovu jsem to s bytem ověřil, pane a přístup ke klotkům zatím opravdu nemám.', jarvis), true);
    assert.equal(jeOzvena('Mikrofon zase zachytil moje slova pane.', 'Mikrofon zase zachytil moje slova, pane. Teď budu mlčet.'), true);
  });

  test('skutečná otázka ani krátká odpověď ozvěna nejsou', () => {
    assert.equal(jeOzvena('Tak ať Bit zadá do dílny hlasovky do Telegramu', jarvis), false);
    assert.equal(jeOzvena('Hotovo.', 'Ztlumte mi prosím reproduktor. Hotovo.'), false);
    assert.equal(jeOzvena('ano', jarvis), false);
  });
});

describe('kousky řeči (chunks)', () => {
  test('krátké věty spojí, dlouhé nechá zvlášť', () => {
    assert.deepEqual(chunks('Ahoj. Jak se máš? Dobře!'), ['Ahoj. Jak se máš? Dobře!']);
    const dlouha = `${'slovo '.repeat(40).trim()}.`;
    assert.deepEqual(chunks(`Krátká. ${dlouha} Konec.`), ['Krátká.', dlouha, 'Konec.']);
  });

  test('žádný kousek nepřesáhne limit, pokud ho nepřesahuje už sama věta', () => {
    const text = Array.from({ length: 20 }, (_, i) => `Věta číslo ${i + 1} je tady.`).join(' ');
    for (const c of chunks(text)) assert.ok(c.length <= 180, c);
  });
});

describe('dokumenty s končící platností (Archivář)', () => {
  const ymd = (dni: number) => {
    const d = new Date(Date.now() + dni * 86_400_000);
    return { d: d.getDate(), m: d.getMonth() + 1, y: d.getFullYear() };
  };
  const cesky = (dni: number) => {
    const { d, m, y } = ymd(dni);
    return `${d}. ${m}. ${y}`;
  };
  const dok = (id: string, nazev: string, druh: string, text: string) => ({
    id,
    nazev,
    cesta: nazev,
    plna: `C:\\x\\${nazev}`,
    koren: 0,
    typ: 'pdf',
    pripona: '.pdf',
    velikost: 1000,
    zmeneno: new Date().toISOString(),
    druh,
    text,
  });

  test('najde blízké konce platnosti, staré a vzdálené vynechá', async () => {
    writeFileSync(
      path.join(DATA, 'archiv-rejstrik.json'),
      JSON.stringify({
        indexovano: new Date().toISOString(),
        slozky: [],
        chyby: [],
        dokumenty: [
          dok('a', 'Pojištění auta.pdf', 'pojisteni', `Pojištění je sjednáno do ${cesky(10)}.`),
          dok('b', 'Nájemní smlouva.pdf', 'smlouva', `Smlouva končí dnem ${cesky(3)}, výpovědní lhůta…`),
          dok('c', 'Stará smlouva.pdf', 'smlouva', `Platnost do ${cesky(-60)}.`),
          dok('d', 'Pas.pdf', 'urad', `Platnost do ${cesky(400)}.`),
          dok('e', 'Faktura.pdf', 'faktura', `Splatnost do ${cesky(5)}.`),
        ],
      }),
    );
    const { koncici } = await import('../server/archivar.ts');
    const r = await koncici(30);
    assert.deepEqual(
      r.map((x) => [x.nazev, x.zbyva]),
      [
        ['Nájemní smlouva.pdf', 3],
        ['Pojištění auta.pdf', 10],
      ],
    );
  });
});
