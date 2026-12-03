/**
 * Upozornění: první běh bez záplavy, každá věc jednou, opakování faktury po splatnosti,
 * tiché hodiny a ranní shrnutí. Telegram je podvržený (fetch na api.telegram.org jen zapisujeme),
 * hodiny falešné (mock.timers – jen Date).
 */
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, mock, test } from 'node:test';
import { jsonOdpoved, nastavitFetch, pripravitTest, volaniFetch, zapsatData } from './pomocnik.ts';

pripravitTest('upozorneni');
// spárovaný bot (token jen zakódovaný, ne šifrovaný DPAPI – v testu se nic nešifruje)
zapsatData('telegram.json', { token: `b64:${Buffer.from('123456789:testovaci-token').toString('base64')}`, bot: 'test_bot', chatId: 42, komu: 'Test', kod: null });
// Bit při kontrole městečka ověřuje internet přes DNS – podvrh, ať test nesahá na síť
mock.module('node:dns/promises', { exports: { lookup: async () => ({ address: '192.0.2.1', family: 4 }) } });

const telegram: { text: string; tlacitka: string[] }[] = [];
nastavitFetch((url, init) => {
  if (!url.startsWith('https://api.telegram.org/')) return undefined;
  assert.match(url, /\/bot123456789:testovaci-token\/sendMessage$/);
  const b = JSON.parse(String(init?.body)) as { chat_id: number; text: string; reply_markup?: { inline_keyboard: { callback_data: string }[][] } };
  assert.equal(b.chat_id, 42);
  telegram.push({ text: b.text, tlacitka: b.reply_markup?.inline_keyboard.flat().map((x) => x.callback_data) ?? [] });
  return jsonOdpoved({ ok: true, result: {} });
});

const kasa = await import('../server/kasa.ts');
const up = await import('../server/upozorneni.ts');

/** Pražský čas → nastaví falešné hodiny (v prosinci je Praha UTC+1). */
const nastavitCas = (praha: string) => mock.timers.setTime(Date.parse(`${praha}+01:00`));
const nove = () => telegram.splice(0);

before(async () => {
  mock.method(console, 'warn', () => {});
  mock.method(console, 'log', () => {});
  mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-02T10:00:00+01:00') });
  // problémy městečka (Bit) do telefonu neposílat – v testu by hlásil chybějící API klíč apod.
  await up.nastavit({ kategorie: { posta: true, faktury: true, kalendar: true, mesto: false, platby: true } });
});
after(() => mock.reset());
beforeEach(() => {
  telegram.length = 0;
});

describe('upozornění', () => {
  const ids: Record<string, string> = {};

  test('první běh jen zapamatuje, co už existuje – žádná záplava', async () => {
    ids.alfa = (await kasa.addInvoice({ cislo: 'A-1', castka: 5000, splatnost: '2026-11-22', zakaznik: { nazev: 'Alfa' } })).id; // 10 dní po splatnosti
    ids.beta = (await kasa.addInvoice({ smer: 'prijata', cislo: 'B-1', castka: 800, splatnost: '2026-12-04', cisloUctu: '123/0100', vs: '77', zakaznik: { nazev: 'Beta' } })).id;
    await up.tick();
    assert.deepEqual(nove(), []);
    const s = await up.upozorneniStav();
    assert.equal(s.log.filter((u) => u.kat === 'faktury').length, 0);

    await up.tick();
    assert.deepEqual(nove(), [], 'ani podruhé');
  });

  test('nová věc přijde jednou – i s tlačítky; další běhy ji neopakují', async () => {
    ids.gama = (await kasa.addInvoice({ smer: 'prijata', cislo: 'G-1', castka: 1500, splatnost: '2026-12-02', cisloUctu: '999/0300', vs: '55', zakaznik: { nazev: 'Gama' } })).id;
    await up.tick();
    const [m, ...zbytek] = nove();
    assert.deepEqual(zbytek, []);
    assert.match(m.text, /^💳 Zaplatit: Gama 1\s500 Kč – je splatná dnes\.\nÚčet 999\/0300, VS 55$/);
    assert.deepEqual(m.tlacitka, [`zaplaceno:${ids.gama}`]);

    const s = await up.upozorneniStav();
    assert.equal(s.log[0].telefon, 'odeslano');
    assert.equal(s.log[0].precteno, false);
    assert.equal(s.neprectene, 1);

    await up.tick();
    await up.tick();
    assert.deepEqual(nove(), []);

    await kasa.addReview({ soubor: { file: 'nova-0000abcd.pdf', name: 'faktura.pdf', type: 'application/pdf' }, navrh: null, zdroj: 'test' });
    await up.tick();
    const k = nove();
    assert.equal(k.length, 1);
    assert.match(k[0].text, /^🧾 Pošťák přinesl fakturu ke kontrole: faktura\.pdf/);
  });

  test('vydaná faktura po splatnosti se připomene znovu po týdnu, mezitím ne', async () => {
    nastavitCas('2026-12-06T10:00:00'); // Alfa: 14 dní po splatnosti (dřív 10)
    await up.tick();
    const alfa = nove().filter((m) => m.text.includes('Alfa'));
    assert.equal(alfa.length, 1);
    assert.match(alfa[0].text, /^💰 Alfa ti dluží 5\s000 Kč – faktura A-1 je 14 dní po splatnosti\.$/);
    assert.deepEqual(alfa[0].tlacitka, [`upominka:${ids.alfa}`, `zaplaceno:${ids.alfa}`]);

    nastavitCas('2026-12-07T10:00:00'); // 15 dní – stejný týden, nic
    await up.tick();
    assert.equal(nove().filter((m) => m.text.includes('Alfa')).length, 0);

    nastavitCas('2026-12-13T10:00:00'); // 21 dní – další týden
    await up.tick();
    assert.match(nove().find((m) => m.text.includes('Alfa'))?.text ?? '', /21 dní po splatnosti/);
  });

  test('přijatá faktura po splatnosti se připomíná každé 3 dny', async () => {
    // Beta: splatnost 4. 12. – 13. 12. je 9 dní po (klíč 3); 14. 12. 10 dní (stále 3); 15. 12. 11 dní (stále 3); 16. 12. 12 dní (4)
    nastavitCas('2026-12-14T10:00:00');
    await up.tick();
    nastavitCas('2026-12-15T10:00:00');
    await up.tick();
    assert.equal(nove().filter((m) => m.text.includes('Beta')).length, 0);
    nastavitCas('2026-12-16T10:00:00');
    await up.tick();
    assert.match(nove().find((m) => m.text.includes('Beta'))?.text ?? '', /Zaplatit: Beta 800 Kč – je 12 dní po splatnosti/);
  });

  test('zaplacená faktura už nic nehlásí', async () => {
    await kasa.updateInvoice(ids.alfa, { stav: 'zaplaceno' });
    nastavitCas('2026-12-21T10:00:00'); // Alfa by byla 29 dní po splatnosti (nový týden)
    await up.tick();
    assert.equal(nove().filter((m) => m.text.includes('Alfa')).length, 0);
  });

  test('v tichých hodinách nic nepípne; ráno přijde jedno shrnutí', async () => {
    nastavitCas('2026-12-21T23:30:00');
    ids.delta = (await kasa.addInvoice({ smer: 'prijata', cislo: 'D-1', castka: 300, splatnost: '2026-12-23', zakaznik: { nazev: 'Delta' } })).id;
    await up.tick();
    assert.deepEqual(nove(), [], 'v noci nic na telefon');
    const s = await up.upozorneniStav();
    const delta = s.log.find((u) => u.text.includes('Delta'))!;
    assert.equal(delta.telefon, 'ticho');

    nastavitCas('2026-12-22T06:59:00');
    await up.tick();
    assert.deepEqual(nove(), [], 'ještě je ticho');

    nastavitCas('2026-12-22T07:00:00');
    await up.tick();
    const rano = nove().filter((m) => m.text.startsWith('🌅'));
    assert.equal(rano.length, 1);
    // v noci se nasbíraly dvě věci: nová faktura Delta a další připomínka Bety (18 dní po splatnosti)
    assert.match(rano[0].text, /^🌅 Během noci:\n• 💳 Zaplatit: Delta 300 Kč – je splatná za 2 dny\.\n• 💳 Zaplatit: Beta 800 Kč – je 18 dní po splatnosti\./);

    await up.tick();
    assert.equal(nove().filter((m) => m.text.startsWith('🌅')).length, 0, 'shrnutí jen jednou');
  });

  test('vypnutá kategorie se jen zapíše do městečka, na telefon nejde', async () => {
    await up.nastavit({ kategorie: { faktury: false } as never });
    await kasa.addInvoice({ smer: 'prijata', cislo: 'E-1', castka: 10, splatnost: '2026-12-22', zakaznik: { nazev: 'Epsilon' } });
    await up.tick();
    assert.deepEqual(nove(), []);
    const e = (await up.upozorneniStav()).log.find((u) => u.text.includes('Epsilon'))!;
    assert.equal(e.telefon, 'vypnuto');
    await up.nastavit({ kategorie: { faktury: true } as never });
  });

  test('tiché hodiny jdou nastavit i vypnout; špatný formát se ignoruje', async () => {
    assert.deepEqual((await up.nastavit({ ticho: { od: '23:00', do: '06:00' } })).ticho, { od: '23:00', do: '06:00' });
    assert.deepEqual((await up.nastavit({ ticho: { od: '23', do: '6' } })).ticho, { od: '23:00', do: '06:00' });
    assert.equal((await up.nastavit({ ticho: null })).ticho, null);

    nastavitCas('2026-12-22T03:00:00');
    await kasa.addInvoice({ smer: 'prijata', cislo: 'Z-1', castka: 10, splatnost: '2026-12-22', zakaznik: { nazev: 'Zeta' } });
    await up.tick();
    assert.equal(nove().filter((m) => m.text.includes('Zeta')).length, 1, 'bez ticha jde i ve 3 ráno');
  });
});

test('Telegram šel jen přes podvržený fetch', () => {
  // ostatní pokusy (Bit: počasí, aktualizace…) skončily na podvrženém „bez internetu“
  const uspesne = volaniFetch.filter((v) => v.url.startsWith('https://api.telegram.org/'));
  assert.ok(uspesne.length > 0);
});
