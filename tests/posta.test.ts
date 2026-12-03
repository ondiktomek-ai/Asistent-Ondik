/**
 * Pošťák: sestavení odpovědi a upomínky (MIME přes nodemailer → zpět přes mailparser),
 * faktury z e-mailu (Claude podvržený přes fetch) a třídění pošty bez AI.
 * Schránka Gmail je nahrazená falešnou (přepsané metody objektu `gmail`), nic se nikam neposílá.
 */
import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';
import { simpleParser } from 'mailparser';
import MailComposer from 'nodemailer/lib/mail-composer/index.js';
import { den, jsonOdpoved, nastavitFetch, pripravitTest, volaniFetch } from './pomocnik.ts';

pripravitTest('posta');
process.env.ANTHROPIC_API_KEY = 'test-klic-neni-skutecny';

const posta = await import('../server/posta.ts');
const { gmail } = await import('../server/posta-gmail.ts');
const kasa = await import('../server/kasa.ts');
const dulezitost = await import('../server/posta-dulezitost.ts');
type Zprava = import('../server/posta-typy.ts').Zprava;

// ---------------------------------------------------------------- falešná schránka Gmail

const schranka = new Map<string, Buffer>();
const koncepty: Buffer[] = [];
gmail.pripojeno = async () => true;
gmail.email = async () => 'ja@example.cz';
gmail.neprectene = async () => 0;
gmail.surova = async (id) => {
  const raw = schranka.get(id);
  if (!raw) throw new Error(`zpráva ${id} neexistuje`);
  return raw;
};
gmail.ulozitKoncept = async (mime) => {
  koncepty.push(mime);
  return `koncept-${koncepty.length}`;
};
gmail.smazatKoncept = async () => {};
gmail.odeslat = async () => {
  throw new Error('Test nesmí nic odeslat.');
};

const sestavit = (o: ConstructorParameters<typeof MailComposer>[0]) => new MailComposer(o).compile().build();

/** volání mimo (podvržené) Claude API – musí zůstat prázdné */
const mimoClaude: string[] = [];
const zapsatMimo = () => mimoClaude.push(...volaniFetch.filter((v) => !v.url.startsWith('https://api.anthropic.com/')).map((v) => v.url));

beforeEach(() => {
  zapsatMimo();
  koncepty.length = 0;
  volaniFetch.length = 0;
  nastavitFetch(null);
});

// ---------------------------------------------------------------- odpověď

describe('odpověď na e-mail', () => {
  test('Re:, In-Reply-To, References, citace a čeština přežijí cestu tam i zpět', async () => {
    schranka.set(
      'puvodni-1',
      await sestavit({
        from: 'Jan Novák <jan@example.cz>',
        to: 'ja@example.cz',
        subject: 'Dotaz – žluťoučký kůň úpěl ďábelské ódy',
        messageId: '<puvodni-1@example.cz>',
        references: '<starsi@example.cz>',
        date: new Date('2026-11-30T09:15:00Z'),
        text: 'Dobrý den,\nmůžete mi poslat fakturu?\nDíky, Jan',
      }),
    );

    const o = await posta.pripravitOdpoved({ naZpravu: 'gmail:puvodni-1', text: 'Dobrý den, posílám ji v příloze. Šťastný Ondřej', pripravil: 'uzivatel' });
    assert.equal(o.komu, 'jan@example.cz');
    assert.equal(o.predmet, 'Re: Dotaz – žluťoučký kůň úpěl ďábelské ódy');
    assert.equal(o.inReplyTo, '<puvodni-1@example.cz>');
    assert.equal(o.konceptId, 'koncept-1');
    assert.deepEqual((await posta.seznamOdpovedi()).map((x) => x.id), [o.id]);

    assert.equal(koncepty.length, 1);
    const mail = await simpleParser(koncepty[0]);
    assert.equal(mail.subject, 'Re: Dotaz – žluťoučký kůň úpěl ďábelské ódy');
    assert.equal(mail.inReplyTo, '<puvodni-1@example.cz>');
    assert.deepEqual(mail.references, ['<starsi@example.cz>', '<puvodni-1@example.cz>']);
    assert.equal(mail.from?.value[0].address, 'ja@example.cz');
    assert.equal((Array.isArray(mail.to) ? mail.to[0] : mail.to)?.value[0].address, 'jan@example.cz');
    const text = mail.text ?? '';
    assert.match(text, /^Dobrý den, posílám ji v příloze\. Šťastný Ondřej/);
    assert.match(text, /Jan Novák napsal\(a\):/);
    assert.match(text, /^> můžete mi poslat fakturu\?$/m);
    assert.match(text, /^> Díky, Jan$/m);
  });

  test('předmět, který už odpovědí je (Re:/Odp:/AW:), nedostane další Re:; citovat lze vypnout', async () => {
    schranka.set('puvodni-2', await sestavit({ from: 'Eva <eva@example.cz>', to: 'ja@example.cz', subject: 'Odp: schůzka', text: 'Hodí se úterý?' }));
    const o = await posta.pripravitOdpoved({ naZpravu: 'gmail:puvodni-2', text: 'Úterý ano.', citovat: false, pripravil: 'postak' });
    assert.equal(o.predmet, 'Odp: schůzka');
    assert.equal(o.text, 'Úterý ano.');
  });

  test('Reply-To má přednost před From; špatná adresa se odmítne', async () => {
    schranka.set('puvodni-3', await sestavit({ from: 'Shop <noreply@shop.cz>', replyTo: 'podpora@shop.cz', to: 'ja@example.cz', subject: 'Objednávka', text: 'x' }));
    const o = await posta.pripravitOdpoved({ naZpravu: 'gmail:puvodni-3', text: 'Dobrý den', pripravil: 'uzivatel' });
    assert.equal(o.komu, 'podpora@shop.cz');

    await assert.rejects(posta.pripravitOdpoved({ naZpravu: 'gmail:puvodni-3', komu: 'nekdo@', text: 'x', pripravil: 'uzivatel' }), /není platná e-mailová adresa/);
    await assert.rejects(posta.pripravitOdpoved({ naZpravu: 'gmail:puvodni-3', text: '   ', pripravil: 'uzivatel' }), /Chybí text/);
  });
});

describe('upomínka k faktuře (příloha)', () => {
  test('upomínka po splatnosti má fakturu v příloze, české texty a jde jen ke koncepu', async () => {
    const pdf = Buffer.from('%PDF-1.4\n% faktura pro Žluťoučkého koně\n');
    const soubor = await kasa.saveUpload(pdf, 'application/pdf', 'Faktura 2026-042.pdf');
    const f = await kasa.addInvoice({
      cislo: '2026-042',
      castka: 15_000,
      vs: '2026042',
      splatnost: den(-3),
      soubor,
      zakaznik: { nazev: 'Žluťoučký kůň s.r.o.', email: 'ucetni@kun.cz' },
    });

    const o = await posta.pripravitUpominku(f.id);
    assert.equal(o.ucet, 'gmail');
    assert.equal(o.komu, 'ucetni@kun.cz');
    assert.equal(o.pripravil, 'kasa');
    assert.deepEqual(o.prilohy, [{ nazev: 'Faktura 2026-042.pdf', typ: 'application/pdf', fakturaId: f.id }]);

    const mail = await simpleParser(koncepty.at(-1)!);
    assert.equal(mail.subject, 'Upomínka – faktura č. 2026-042');
    assert.match(mail.text ?? '', /fakturu č\. 2026-042 na částku 15\s000 Kč/);
    assert.match(mail.text ?? '', /\(3 dny po splatnosti\)/);
    assert.match(mail.text ?? '', /Variabilní symbol: 2026042/);
    assert.equal(mail.attachments.length, 1);
    assert.equal(mail.attachments[0].filename, 'Faktura 2026-042.pdf');
    assert.equal(mail.attachments[0].contentType, 'application/pdf');
    assert.deepEqual(mail.attachments[0].content, pdf);
  });

  test('upomínka jen k nezaplacené vydané faktuře a zákazníkovi s e-mailem', async () => {
    const bezEmailu = await kasa.addInvoice({ cislo: 'U2', castka: 1, splatnost: den(-1), zakaznik: { nazev: 'Bez e-mailu' } });
    await assert.rejects(posta.pripravitUpominku(bezEmailu.id), /nemá v Kase e-mail/);
    const prijata = await kasa.addInvoice({ smer: 'prijata', cislo: 'U3', castka: 1, splatnost: den(-1), zakaznik: { nazev: 'Dodavatel', email: 'd@d.cz' } });
    await assert.rejects(posta.pripravitUpominku(prijata.id), /jen k faktuře, kterou jsi vystavil/);
    const zaplacena = await kasa.addInvoice({ cislo: 'U4', castka: 1, splatnost: den(-1), stav: 'zaplaceno', zakaznik: { nazev: 'Platič', email: 'p@p.cz' } });
    await assert.rejects(posta.pripravitUpominku(zaplacena.id), /upomínka není potřeba/);
  });
});

// ---------------------------------------------------------------- faktury z e-mailu

const NAVRH = {
  dodavatel: { nazev: 'Elektro s.r.o.', ico: '87654321', dic: '', ulice: '', mesto: 'Brno', psc: '', zeme: 'Česko', email: '', telefon: '' },
  odberatel: { nazev: 'Já', ico: '', dic: '', ulice: '', mesto: '', psc: '', zeme: '', email: '', telefon: '' },
  smer: 'prijata',
  cislo: 'FV-2026-15',
  vystaveno: '2026-11-28',
  splatnost: '2026-12-12',
  castka: 2420,
  mena: 'CZK',
  vs: '202615',
  popis: 'Elektroinstalace',
  cislo_uctu: '123456789/0100',
};

/** Falešné Claude API: na čtení faktury vrátí NAVRH. */
function falesnyClaude() {
  nastavitFetch((url) => {
    if (!url.startsWith('https://api.anthropic.com/')) return undefined;
    return jsonOdpoved({
      id: 'msg_test',
      type: 'message',
      role: 'assistant',
      model: 'claude-opus-5-5',
      content: [{ type: 'text', text: JSON.stringify(NAVRH) }],
      stop_reason: 'end_turn',
      stop_sequence: null,
      usage: { input_tokens: 10, output_tokens: 10 },
    });
  });
}

async function eMail(id: string, subject: string, priloha: { filename: string; contentType: string } | null): Promise<Zprava> {
  schranka.set(
    id,
    await sestavit({
      from: 'Elektro <fakturace@elektro.cz>',
      to: 'ja@example.cz',
      subject,
      text: 'V příloze posíláme doklad.',
      ...(priloha ? { attachments: [{ ...priloha, content: Buffer.from('%PDF-1.4 x') }] } : {}),
    }),
  );
  return {
    id: `gmail:${id}`,
    ucet: 'gmail',
    od: 'Elektro',
    odEmail: 'fakturace@elektro.cz',
    komu: 'ja@example.cz',
    predmet: subject,
    datum: new Date().toISOString(),
    ukazka: '',
    neprectena: true,
    prilohy: !!priloha,
  };
}

const pdf = (filename: string) => ({ filename, contentType: 'application/pdf' });
const anthropicVolani = () => volaniFetch.filter((v) => v.url.startsWith('https://api.anthropic.com/')).length;

describe('faktury z e-mailu', () => {
  const pripady: [string, string, { filename: string; contentType: string } | null, boolean][] = [
    ['predmet-faktura', 'Faktura za listopad', pdf('doklad.pdf'), true],
    ['nazev-invoice', 'Your order', pdf('Invoice_2026_15.pdf'), true],
    ['danovy-doklad', 'Daňový doklad č. 15', pdf('15.pdf'), true],
    ['vyuctovani', 'Vyúčtování služeb', pdf('x.pdf'), true],
    ['uctenka-bez-diakritiky', 'Uctenka z obchodu', { filename: 'foto.jpg', contentType: 'image/jpeg' }, true],
    ['proforma', 'Zálohová faktura', pdf('proforma.pdf'), true],
    ['bez-fakturniho-slova', 'Fotky z výletu', pdf('vylet.pdf'), false],
    ['faktura-v-docx', 'Faktura', { filename: 'faktura.docx', contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }, false],
    ['faktura-bez-prilohy', 'Faktura', null, false],
  ];

  for (const [id, predmet, priloha, ocekavam] of pripady) {
    test(`${ocekavam ? 'POZNÁ' : 'nepozná'}: „${predmet}“ + ${priloha?.filename ?? 'bez přílohy'}`, async () => {
      falesnyClaude();
      const pred = (await kasa.kasaView()).keKontrole.length;
      await posta.hlidatFaktury([await eMail(id, predmet, priloha)]);
      const po = (await kasa.kasaView()).keKontrole;
      assert.equal(po.length - pred, ocekavam ? 1 : 0);
      assert.equal(anthropicVolani(), ocekavam ? 1 : 0, 'Claude se volá jen u faktur');
      if (ocekavam) {
        const r = po.find((x) => x.zdroj.includes(predmet))!;
        assert.equal(r.navrh?.smer, 'prijata');
        assert.equal(r.navrh?.cislo, 'FV-2026-15');
        assert.equal(r.navrh?.zakaznik.nazev, 'Elektro s.r.o.');
        assert.equal(r.navrh?.castka, 2420);
        // Claude dostal i nápovědu, že faktura přišla e-mailem
        const body = volaniFetch.find((v) => v.url.startsWith('https://api.anthropic.com/'))!.body ?? '';
        assert.match(body, /přišla e-mailem od Elektro <fakturace@elektro.cz>/);
      }
    });
  }

  test('každou zprávu zpracuje jen jednou; staré zprávy (> 7 dní) přeskočí', async () => {
    falesnyClaude();
    const z = await eMail('jednou', 'Faktura 99', pdf('f.pdf'));
    await posta.hlidatFaktury([z]);
    await posta.hlidatFaktury([z]);
    assert.equal(anthropicVolani(), 1);

    const stara = { ...(await eMail('stara', 'Faktura stará', pdf('f.pdf'))), datum: new Date(Date.now() - 8 * 86_400_000).toISOString() };
    await posta.hlidatFaktury([stara]);
    assert.equal(anthropicVolani(), 1);
  });

  test('nejvýš 3 faktury najednou', async () => {
    falesnyClaude();
    const zpravy = await Promise.all([1, 2, 3, 4, 5].map((i) => eMail(`davka-${i}`, `Faktura ${i}`, pdf('f.pdf'))));
    await posta.hlidatFaktury(zpravy);
    assert.equal(anthropicVolani(), 3);
  });

  test('když Claude selže, faktura stejně čeká ke kontrole (s chybou)', async () => {
    nastavitFetch((url) => (url.startsWith('https://api.anthropic.com/') ? jsonOdpoved({ type: 'error', error: { type: 'invalid_request_error', message: 'nope' } }, 400) : undefined));
    await posta.hlidatFaktury([await eMail('claude-chyba', 'Faktura chyba', pdf('f.pdf'))]);
    const r = (await kasa.kasaView()).keKontrole.find((x) => x.zdroj.includes('Faktura chyba'))!;
    assert.equal(r.navrh, null);
    assert.match(r.chyba ?? '', /vyplň údaje ručně/);
  });
});

// ---------------------------------------------------------------- třídění bez AI

const zprava = (id: string, odEmail: string, extra: Partial<Zprava> = {}): Zprava => ({
  id,
  ucet: 'gmail',
  od: odEmail,
  odEmail,
  komu: 'ja@example.cz',
  predmet: 'Předmět',
  datum: new Date().toISOString(),
  ukazka: '',
  neprectena: true,
  prilohy: false,
  ...extra,
});

describe('třídění pošty bez AI', () => {
  test('kategorie Gmailu (reklamy, sociální sítě, fóra) = ostatní, bez volání Claude', async () => {
    const list = [
      zprava('gmail:t1', 'akce@shop.cz', { kategorie: 'promotions' }),
      zprava('gmail:t2', 'notify@social.com', { kategorie: 'social' }),
      zprava('gmail:t3', 'list@forum.org', { kategorie: 'forums' }),
    ];
    await dulezitost.roztridit(list);
    assert.deepEqual(
      list.map((z) => [z.dulezitost, z.duvod]),
      [
        ['ostatni', 'reklama / hromadná zpráva'],
        ['ostatni', 'sociální sítě'],
        ['ostatni', 'reklama / hromadná zpráva'],
      ],
    );
    assert.equal(anthropicVolani(), 0);
  });

  test('ruční pravidlo odesílatele platí i pro další zprávy (bez ohledu na velikost písmen) a má přednost před kategorií', async () => {
    await dulezitost.nastavitDulezitost({ id: 'gmail:r1', odEmail: 'Skola@UTB.cz' }, 'mega');
    const dalsi = [zprava('gmail:r2', 'skola@utb.cz', { kategorie: 'promotions' }), zprava('gmail:r1', 'skola@utb.cz')];
    await dulezitost.roztridit(dalsi);
    assert.deepEqual(dalsi[0].dulezitost, 'mega');
    assert.equal(dalsi[0].duvod, 'podle tvého nastavení odesílatele');
    assert.equal(dalsi[1].dulezitost, 'mega');
    assert.equal(dalsi[1].duvod, 'nastavil(a) jsi ručně');
    assert.equal(anthropicVolani(), 0);

    // jen pro jednu zprávu: odesílatel se nepamatuje
    await dulezitost.nastavitDulezitost({ id: 'gmail:r3', odEmail: 'jiny@x.cz' }, 'ostatni', false);
    const jiny = [zprava('gmail:r4', 'jiny@x.cz', { kategorie: 'social' })];
    await dulezitost.roztridit(jiny);
    assert.equal(jiny[0].duvod, 'sociální sítě');

    await assert.rejects(dulezitost.nastavitDulezitost({ id: 'gmail:r5', odEmail: 'a@b.cz' }, 'hodne' as never), /Neznámá úroveň/);
  });

  test('ostatní zprávy jdou Claude (Haiku) a výsledek se pamatuje – podruhé se už neptá', async () => {
    nastavitFetch((url) =>
      url.startsWith('https://api.anthropic.com/')
        ? jsonOdpoved({
            id: 'msg_t',
            type: 'message',
            role: 'assistant',
            model: 'claude-haiku-5-5',
            content: [{ type: 'text', text: JSON.stringify({ zpravy: [{ i: 0, u: 'dulezite', d: 'oznámení školy' }] }) }],
            stop_reason: 'end_turn',
            stop_sequence: null,
            usage: { input_tokens: 1, output_tokens: 1 },
          })
        : undefined,
    );
    const a = [zprava('gmail:ai1', 'studijni@utb.cz')];
    await dulezitost.roztridit(a);
    assert.equal(a[0].dulezitost, 'dulezite');
    assert.equal(anthropicVolani(), 1);
    const b = [zprava('gmail:ai1', 'studijni@utb.cz')];
    await dulezitost.roztridit(b);
    assert.equal(b[0].duvod, 'oznámení školy');
    assert.equal(anthropicVolani(), 1);
  });
});

test('mimo podvržené Claude API nešlo nic na internet', () => {
  assert.deepEqual(mimoClaude, []);
});
