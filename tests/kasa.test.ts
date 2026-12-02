/** Kasa: zůstatky, faktury vydané/přijaté, hlídání splatnosti, kontakty, faktury ke kontrole. */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { beforeEach, describe, test } from 'node:test';
import { den, pripravitTest, volaniFetch } from './pomocnik.ts';

const DATA = pripravitTest('kasa');
const kasa = await import('../server/kasa.ts');

const ucet = async (id: 'osobni' | 'firemni') => (await kasa.kasaView()).ucty.find((u) => u.id === id)!;
const faktura = async (id: string) => (await kasa.kasaView()).faktury.find((f) => f.id === id)!;
const pohybyFaktury = async (id: string) => (await kasa.kasaView()).pohyby.filter((p) => p.fakturaId === id);

beforeEach(async () => {
  await kasa.kasaView(); // počkat na rozepsané zápisy
  await rm(path.join(DATA, 'kasa.json'), { force: true });
});

describe('zůstatky a měsíční součty', () => {
  test('zůstatek = příjmy − výdaje, každý účet zvlášť', async () => {
    await kasa.addPohyb({ ucet: 'osobni', typ: 'prijem', castka: 10_000, popis: 'Výplata' });
    await kasa.addPohyb({ ucet: 'osobni', typ: 'vydaj', castka: '1 250,50 Kč', popis: 'Nákup' });
    await kasa.addPohyb({ ucet: 'firemni', typ: 'prijem', castka: 500 });
    assert.equal((await ucet('osobni')).zustatek, 8749.5);
    assert.equal((await ucet('firemni')).zustatek, 500);
  });

  test('do měsíce se počítá jen tento měsíc, starší pohyby jen do zůstatku', async () => {
    await kasa.addPohyb({ ucet: 'osobni', typ: 'prijem', castka: 1000, datum: den(-70) });
    await kasa.addPohyb({ ucet: 'osobni', typ: 'prijem', castka: 300 });
    await kasa.addPohyb({ ucet: 'osobni', typ: 'vydaj', castka: 100 });
    const u = await ucet('osobni');
    assert.equal(u.zustatek, 1200);
    assert.deepEqual(u.mesic, { prijmy: 300, vydaje: 100 });
  });

  test('neplatné vstupy se odmítnou', async () => {
    await assert.rejects(kasa.addPohyb({ ucet: 'osobni', typ: 'prijem', castka: 0 }), /větší než nula/);
    await assert.rejects(kasa.addPohyb({ ucet: 'osobni', typ: 'prijem', castka: -5 }), /větší než nula/);
    await assert.rejects(kasa.addPohyb({ ucet: 'jiny', typ: 'prijem', castka: 5 }), /Účet/);
    await assert.rejects(kasa.addPohyb({ ucet: 'osobni', typ: 'dar', castka: 5 }), /Typ/);
    await assert.rejects(kasa.addPohyb({ ucet: 'osobni', typ: 'prijem', castka: 5, datum: '1. 1. 2026' }), /RRRR-MM-DD/);
  });

  test('měsíční součty desetinných částek jsou zaokrouhlené', { todo: 'mesic.prijmy/vydaje se nezaokrouhlují (0,1 + 0,2 = 0,30000000000000004); zůstatek ano' }, async () => {
    await kasa.addPohyb({ ucet: 'osobni', typ: 'prijem', castka: 0.1 });
    await kasa.addPohyb({ ucet: 'osobni', typ: 'prijem', castka: 0.2 });
    assert.equal((await ucet('osobni')).mesic.prijmy, 0.3);
  });
});

describe('srovnání zůstatku', () => {
  test('první srovnání = počáteční zůstatek, další = úprava rozdílu; do měsíce se nepočítá', async () => {
    const p1 = await kasa.setBalance({ ucet: 'firemni', castka: 20_000 });
    assert.equal(p1?.popis, 'Počáteční zůstatek');
    assert.equal(p1?.typ, 'prijem');
    assert.equal(p1?.uprava, true);

    await kasa.addPohyb({ ucet: 'firemni', typ: 'vydaj', castka: 1000 });
    const p2 = await kasa.setBalance({ ucet: 'firemni', castka: 18_500 });
    assert.equal(p2?.popis, 'Úprava zůstatku');
    assert.equal(p2?.typ, 'vydaj');
    assert.equal(p2?.castka, 500);

    const u = await ucet('firemni');
    assert.equal(u.zustatek, 18_500);
    assert.deepEqual(u.mesic, { prijmy: 0, vydaje: 1000 }, 'úpravy zůstatku nejsou příjem ani výdaj měsíce');
  });

  test('stejný zůstatek nic nezapíše; nula je povolená', async () => {
    await kasa.setBalance({ ucet: 'osobni', castka: 100 });
    assert.equal(await kasa.setBalance({ ucet: 'osobni', castka: 100 }), null);
    const p = await kasa.setBalance({ ucet: 'osobni', castka: 0 });
    assert.equal(p?.castka, 100);
    assert.equal((await ucet('osobni')).zustatek, 0);
  });
});

describe('zaplacení faktury ↔ pohyb na účtu', () => {
  test('vydaná faktura: zaplaceno → příjem na FIREMNÍ účet, zpět na „čeká“ → příjem zmizí', async () => {
    const f = await kasa.addInvoice({ cislo: '2026-001', castka: 12_100, splatnost: den(14), zakaznik: { nazev: 'Alfa s.r.o.' } });
    assert.equal(kasa.smerOf(f), 'vydana');
    assert.equal((await pohybyFaktury(f.id)).length, 0);

    await kasa.updateInvoice(f.id, { stav: 'zaplaceno' });
    const [p] = await pohybyFaktury(f.id);
    assert.equal(p.ucet, 'firemni');
    assert.equal(p.typ, 'prijem');
    assert.equal(p.castka, 12_100);
    assert.match(p.popis, /2026-001.*Alfa/);
    assert.equal((await ucet('firemni')).zustatek, 12_100);
    assert.equal((await faktura(f.id)).zaplacenoDne, kasa.today());

    // opakované uložení „zaplaceno“ nezdvojí příjem
    await kasa.updateInvoice(f.id, { stav: 'zaplaceno', popis: 'oprava popisu' });
    assert.equal((await pohybyFaktury(f.id)).length, 1);

    // příjem k faktuře nejde smazat ručně
    await assert.rejects(kasa.deletePohyb((await pohybyFaktury(f.id))[0].id), /zaplacené faktuře/);

    await kasa.updateInvoice(f.id, { stav: 'ceka' });
    assert.equal((await pohybyFaktury(f.id)).length, 0);
    assert.equal((await ucet('firemni')).zustatek, 0);
    assert.equal((await faktura(f.id)).zaplacenoDne, undefined);
  });

  test('přijatá faktura: zaplaceno → VÝDAJ ze zvoleného účtu (osobní)', async () => {
    const f = await kasa.addInvoice({ smer: 'prijata', ucet: 'osobni', cislo: 'FV-77', castka: 999, splatnost: den(3), zakaznik: { nazev: 'E-shop a.s.' } });
    await kasa.updateInvoice(f.id, { stav: 'zaplaceno', zaplacenoDne: den(-1) });
    const [p] = await pohybyFaktury(f.id);
    assert.equal(p.ucet, 'osobni');
    assert.equal(p.typ, 'vydaj');
    assert.equal(p.datum, den(-1));
    assert.equal((await ucet('osobni')).zustatek, -999);
    assert.equal((await ucet('firemni')).zustatek, 0);

    await kasa.updateInvoice(f.id, { stav: 'ceka' });
    assert.equal((await pohybyFaktury(f.id)).length, 0);
  });

  test('přijatá faktura bez účtu se platí z firemního; uložená rovnou jako zaplacená', async () => {
    const f = await kasa.addInvoice({ smer: 'prijata', cislo: 'X1', castka: 50, splatnost: den(0), stav: 'zaplaceno', zakaznik: { nazev: 'Dodavatel' } });
    const [p] = await pohybyFaktury(f.id);
    assert.equal(p.ucet, 'firemni');
    assert.equal(p.typ, 'vydaj');
  });

  test('faktura v cizí měně pohyb nevytvoří; smazání faktury smaže i pohyb', async () => {
    const eur = await kasa.addInvoice({ cislo: 'E1', castka: 100, mena: 'eur', splatnost: den(5), stav: 'zaplaceno', zakaznik: { nazev: 'Foreign GmbH' } });
    assert.equal(eur.mena, 'EUR');
    assert.equal((await pohybyFaktury(eur.id)).length, 0);

    const f = await kasa.addInvoice({ cislo: 'C1', castka: 100, splatnost: den(5), stav: 'zaplaceno', zakaznik: { nazev: 'Česká firma' } });
    assert.equal((await pohybyFaktury(f.id)).length, 1);
    await kasa.deleteInvoice(f.id);
    assert.equal((await pohybyFaktury(f.id)).length, 0);
  });
});

describe('hlídání splatnosti', () => {
  test('po splatnosti / dnes / brzy (do 3 dnů) / čeká a souhrny pro vydané i přijaté', async () => {
    const z = { zakaznik: { nazev: 'Hlídaný' } };
    const po = await kasa.addInvoice({ ...z, cislo: 'H1', castka: 100, splatnost: den(-2) });
    const dnes = await kasa.addInvoice({ ...z, cislo: 'H2', castka: 200, splatnost: den(0) });
    const brzy = await kasa.addInvoice({ ...z, cislo: 'H3', castka: 300, splatnost: den(kasa.DUE_SOON_DAYS) });
    const ceka = await kasa.addInvoice({ ...z, cislo: 'H4', castka: 400, splatnost: den(kasa.DUE_SOON_DAYS + 1) });
    const zapl = await kasa.addInvoice({ ...z, cislo: 'H5', castka: 500, splatnost: den(-30), stav: 'zaplaceno' });
    await kasa.addInvoice({ smer: 'prijata', zakaznik: { nazev: 'Dodavatel' }, cislo: 'P1', castka: 50, splatnost: den(-1) });

    const v = await kasa.kasaView();
    const h = (id: string) => v.faktury.find((f) => f.id === id)!;
    assert.deepEqual([h(po.id).hlidani, h(po.id).dni], ['po_splatnosti', -2]);
    assert.deepEqual([h(dnes.id).hlidani, h(dnes.id).dni], ['dnes', 0]);
    assert.deepEqual([h(brzy.id).hlidani, h(brzy.id).dni], ['brzy', 3]);
    assert.deepEqual([h(ceka.id).hlidani, h(ceka.id).dni], ['ceka', 4]);
    assert.deepEqual([h(zapl.id).hlidani, h(zapl.id).dni], ['zaplaceno', null]);

    // pořadí: nejdřív to nejnaléhavější
    assert.deepEqual(
      v.faktury.map((f) => f.cislo),
      ['H1', 'P1', 'H2', 'H3', 'H4', 'H5'],
    );
    assert.equal(v.faktury.at(-1)!.cislo, 'H5');

    assert.deepEqual(v.hlidani, { poSplatnosti: 1, poSplatnostiCastka: 100, brzy: 2, ceka: 4, cekaCastka: 1000 });
    assert.deepEqual(v.kZaplaceni, { poSplatnosti: 1, poSplatnostiCastka: 50, brzy: 0, ceka: 1, cekaCastka: 50 });

    const hlidany = v.zakaznici.find((x) => x.nazev === 'Hlídaný')!;
    assert.equal(hlidany.dluzi, 1000);
    assert.equal(hlidany.faktur, 5);
    assert.equal(v.zakaznici.find((x) => x.nazev === 'Dodavatel')!.platim, 50);
    assert.match(kasa.kasaHead(v), /po splatnosti 1/);
  });

  test('faktura bez splatnosti se uložit nedá', async () => {
    await assert.rejects(kasa.addInvoice({ cislo: 'N1', castka: 1, zakaznik: { nazev: 'X' } }), /splatnosti/);
  });
});

describe('kontakty a duplicitní faktury', () => {
  test('párování podle IČO (i s mezerami) a podle názvu bez diakritiky a velikosti písmen; chybějící údaje se doplní', async () => {
    const z = await kasa.addCustomer({ nazev: 'Žluťoučký kůň s.r.o.', ico: '12345678' });
    const podleNazvu = await kasa.addCustomer({ nazev: 'ZLUTOUCKY KUN, s. r. o.', email: 'kun@example.cz' });
    assert.equal(podleNazvu.id, z.id);
    const podleIco = await kasa.addCustomer({ nazev: 'Úplně jiný název', ico: '123 456 78', mesto: 'Zlín' });
    assert.equal(podleIco.id, z.id);

    const v = await kasa.kasaView();
    assert.equal(v.zakaznici.length, 1);
    const ulozeny = v.zakaznici[0];
    assert.equal(ulozeny.nazev, 'Žluťoučký kůň s.r.o.', 'název se nepřepíše');
    assert.equal(ulozeny.email, 'kun@example.cz');
    assert.equal(ulozeny.mesto, 'Zlín');

    const f = await kasa.addInvoice({ cislo: 'K1', castka: 1, splatnost: den(1), zakaznik: { nazev: 'žluťoučký Kůň S.R.O.' } });
    assert.equal(f.zakaznikId, z.id);

    const jiny = await kasa.addCustomer({ nazev: 'Kůň Žluťoučký' });
    assert.notEqual(jiny.id, z.id);
  });

  test('stejné číslo faktury u stejného kontaktu = chyba, u jiného kontaktu je v pořádku', async () => {
    await kasa.addInvoice({ cislo: '2026-010', castka: 1, splatnost: den(1), zakaznik: { nazev: 'Beta' } });
    await assert.rejects(kasa.addInvoice({ cislo: '2026-010', castka: 2, splatnost: den(1), zakaznik: { nazev: 'BETA' } }), /už v kase je/);
    await assert.rejects(
      kasa.addInvoice({ smer: 'prijata', cislo: '2026-010', castka: 2, splatnost: den(1), zakaznik: { nazev: 'Beta' } }),
      /2026-010 od Beta už v kase je/,
    );
    await kasa.addInvoice({ cislo: '2026-010', castka: 1, splatnost: den(1), zakaznik: { nazev: 'Gama' } });
    assert.equal((await kasa.kasaView()).faktury.length, 2);
  });

  test('kontakt s fakturami nejde smazat', async () => {
    const f = await kasa.addInvoice({ cislo: 'D1', castka: 1, splatnost: den(1), zakaznik: { nazev: 'Delta' } });
    await assert.rejects(kasa.deleteCustomer(f.zakaznikId), /má faktury/);
  });
});

describe('faktury ke kontrole (od Pošťáka)', () => {
  test('uložená faktura z kontroly zmizí, soubor se přiřadí k faktuře', async () => {
    const soubor = await kasa.saveUpload(Buffer.from('%PDF-1.4 test'), 'application/pdf', 'faktura.pdf');
    assert.match(soubor.file, /^nova-[a-f0-9]{8}\.pdf$/);
    const r = await kasa.addReview({ soubor, navrh: null, zdroj: 'Gmail: test' });
    assert.equal((await kasa.kasaView()).keKontrole.length, 1);

    const f = await kasa.addInvoice({ cislo: 'R1', castka: 10, splatnost: den(5), zakaznik: { nazev: 'Epsilon' }, soubor, keKontroleId: r.id });
    assert.equal((await kasa.kasaView()).keKontrole.length, 0);
    assert.match(f.soubor!.file, /^f-[a-f0-9]{8}\.pdf$/);
    assert.equal(existsSync(path.join(DATA, 'faktury', soubor.file)), false, 'dočasný soubor je pryč');
    assert.equal((await kasa.invoiceFile(f.id)).data.toString(), '%PDF-1.4 test');
  });

  test('zahozená faktura ke kontrole smaže i nahraný soubor', async () => {
    const soubor = await kasa.saveUpload(Buffer.from('x'), 'image/png', 'foto.png');
    const r = await kasa.addReview({ soubor, navrh: null, chyba: 'nešlo přečíst', zdroj: 'test' });
    await kasa.discardReview(r.id);
    assert.equal((await kasa.kasaView()).keKontrole.length, 0);
    assert.equal(existsSync(path.join(DATA, 'faktury', soubor.file)), false);
  });

  test('nepovolený typ souboru se odmítne', async () => {
    await assert.rejects(kasa.saveUpload(Buffer.from('x'), 'image/heic', 'a.heic'), /PDF nebo obrázek/);
  });
});

test('Kasa během testů nesáhla na síť', () => {
  assert.deepEqual(volaniFetch, []);
});

test('smazaný nebo poškozený kasa.json = prázdná kasa (staré údaje se z paměti nevrátí)', async () => {
  await kasa.addPohyb({ ucet: 'osobni', typ: 'prijem', castka: 1 });
  await kasa.kasaView();
  await rm(path.join(DATA, 'kasa.json'), { force: true });
  const v = await kasa.kasaView();
  assert.equal(v.pohyby.length, 0);
  assert.equal(v.ucty[0].zustatek, 0);
});
