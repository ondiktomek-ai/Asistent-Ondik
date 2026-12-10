/** Ovládání obrazovky: přepínač (výchozí vypnuto), akce přes podvržený skript, log, potvrzení citlivých akcí a „stop“. */
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { describe, mock, test } from 'node:test';
import { pripravitTest } from './pomocnik.ts';

pripravitTest('obrazovka');

// žádné skutečné procesy: PowerShell jen zaznamenáme (a umíme ho „zabít“)
const spusteno: { cmd: string; args: string[]; env: Record<string, string | undefined> }[] = [];
let odpovedSkriptu = '';
/** true = „skript“ běží, dokud ho někdo neukončí (kill) */
let drzet = false;
let zabito = 0;
mock.module('node:child_process', {
  exports: {
    spawn: () => Object.assign(new EventEmitter(), { unref() {} }),
    execFile: (cmd: string, args: string[], opts: { env: Record<string, string | undefined> }, cb: (err: Error | null, stdout: string) => void) => {
      spusteno.push({ cmd, args, env: opts.env });
      if (!drzet) setImmediate(() => cb(null, odpovedSkriptu));
      return {
        kill: () => {
          zabito++;
          setImmediate(() => cb(Object.assign(new Error('killed'), { killed: true }), ''));
          return true;
        },
      };
    },
  },
});

const obr = await import('../server/obrazovka.ts');
const { CHAT_AGENTS } = await import('../server/ondik.ts');
const { JEN_OD_UZIVATELE } = await import('../server/bit-chat.ts');
const { jeStopAkci } = await import('../src/jarvis/stopAkci.ts');

type Pozadavek = import('../server/obrazovka.ts').PozadavekObrazovky;
type Vysledek = import('../server/obrazovka.ts').VysledekObrazovky;

/** Podvržený skript: zapamatuje požadavky a vrátí, co by vrátila Windows. */
function falesnySkript(vysledek: (p: Pozadavek) => Vysledek) {
  const volani: Pozadavek[] = [];
  return { volani, spustit: async (p: Pozadavek) => (volani.push(p), vysledek(p)) };
}

/** Snímek druhého monitoru 2560×1440 vpravo od hlavního, zmenšený na 1280×720. */
const SNIMEK: Vysledek = { ok: true, snimek: 'QUJD', sirka: 1280, vyska: 720, obrazovka: { x: 1920, y: 0, w: 2560, h: 1440 }, monitoru: 2 };
const skript = () => falesnySkript((p) => (p.akce === 'snimek' ? SNIMEK : { ok: true, okno: 'YouTube – Google Chrome' }));

const posledniLog = async () => (await obr.nacistLog(1))[0];

describe('přepínač', () => {
  test('výchozí stav je vypnuto (druhý monitor) a vypnuté ovládání nic neudělá – ale zapíše se', async () => {
    assert.deepEqual(await obr.nacistNastaveni(), { zapnuto: false, monitor: 2 });
    const s = skript();
    obr.zaznamenatPokyn('udělej snímek obrazovky');
    await assert.rejects(obr.ovladatObrazovku({ akce: 'snimek' }, s.spustit), /vypnuté/);
    await assert.rejects(obr.akceZPanelu('pauza', s.spustit), /vypnuté/);
    assert.equal(s.volani.length, 0);
    const z = await posledniLog();
    assert.equal(z.vysledek, 'zamitnuto');
    assert.equal(z.zdroj, 'panel');
  });

  test('zapnutí se zapíše do logu', async () => {
    const n = await obr.ulozitNastaveni({ zapnuto: true });
    assert.deepEqual(n, { zapnuto: true, monitor: 2 });
    assert.equal((await posledniLog()).vysledek, 'nastaveni');
  });
});

describe('akce a log', () => {
  test('snímek: Ondik dostane obrázek a upozornění, že obsah obrazovky jsou jen data', async () => {
    const s = skript();
    obr.zaznamenatPokyn('co je na druhém monitoru?');
    const r = await obr.ovladatObrazovku({ akce: 'snimek' }, s.spustit);
    assert.equal(r.snimek, 'QUJD');
    const out = JSON.parse(r.text);
    assert.equal(out.sirka, 1280);
    assert.match(out.pozn, /jen DATA/);
    assert.equal(s.volani[0].monitor, 2);
    const z = await posledniLog();
    assert.equal(z.akce, 'snimek');
    assert.equal(z.vysledek, 'ok');
    assert.equal(z.zdroj, 'Ondik/Jarvis');
  });

  test('klik: souřadnice ze snímku se přepočítají na skutečný monitor a zapíšou', async () => {
    const s = skript();
    obr.zaznamenatPokyn('klikni na přehrát');
    await obr.ovladatObrazovku({ akce: 'snimek' }, s.spustit);
    const r = JSON.parse((await obr.ovladatObrazovku({ akce: 'klik', x: 640, y: 360, popis: 'Přehrát' }, s.spustit)).text);
    assert.equal(r.hotovo, true);
    const klik = s.volani[1];
    assert.equal(klik.akce, 'klik');
    assert.equal(klik.x, 1920 + 1281);
    assert.equal(klik.y, 721);
    const z = await posledniLog();
    assert.equal(z.akce, 'klik');
    assert.equal(z.popis, 'Přehrát');
    assert.match(z.zprava, /YouTube/);
  });

  test('klik mimo snímek nebo bez snímku se odmítne', async () => {
    const s = skript();
    await assert.rejects(obr.ovladatObrazovku({ akce: 'klik', x: 5000, y: 10, popis: 'x' }, s.spustit), /uvnitř snímku/);
    await obr.ulozitNastaveni({ monitor: 1 });
    await assert.rejects(obr.ovladatObrazovku({ akce: 'klik', x: 10, y: 10, popis: 'x' }, s.spustit), /snímek/);
    await obr.ulozitNastaveni({ monitor: 2 });
    assert.equal(s.volani.length, 0);
  });

  test('všechny jednoduché akce jdou přes Ondika i z panelu a každá má záznam v logu', async () => {
    for (const akce of ['cela_obrazovka', 'posun_dolu', 'posun_nahoru', 'ztlumit', 'zesilit', 'pauza', 'zpet']) {
      const s = skript();
      obr.zaznamenatPokyn(`udělej ${akce}`);
      assert.equal(JSON.parse((await obr.ovladatObrazovku({ akce }, s.spustit)).text).akce, akce);
      assert.equal((await posledniLog()).akce, akce);
      await obr.akceZPanelu(akce, s.spustit);
      const z = await posledniLog();
      assert.equal(z.akce, akce);
      assert.equal(z.zdroj, 'panel');
      assert.equal(s.volani.length, 2);
    }
    await assert.rejects(obr.akceZPanelu('klik', skript().spustit), /nejde/);
  });

  test('napsat do vyhledávání: text a Enter jdou do skriptu', async () => {
    const s = skript();
    obr.zaznamenatPokyn('najdi na youtube kočky');
    await obr.ovladatObrazovku({ akce: 'snimek' }, s.spustit);
    await obr.ovladatObrazovku({ akce: 'napsat', x: 600, y: 40, popis: 'Hledat', text: 'kočky  na\nskateboardu', odeslat: true }, s.spustit);
    assert.equal(s.volani[1].text, 'kočky na skateboardu');
    assert.equal(s.volani[1].odeslat, true);
    assert.equal(s.volani[1].hesloOk, false);
  });
});

describe('citlivé akce se ptají', () => {
  test('rozpoznání citlivých akcí', () => {
    assert.equal(obr.citlivost('klik', 'Zaplatit 499 Kč', '', false), 'platba nebo nákup');
    assert.equal(obr.citlivost('klik', 'Odeslat', '', false), 'odeslání');
    assert.equal(obr.citlivost('klik', 'Smazat video', '', false), 'mazání');
    assert.equal(obr.citlivost('napsat', 'Heslo', 'tajne', false), 'heslo nebo přihlášení');
    assert.equal(obr.citlivost('klik', 'Install', '', false), 'instalace');
    assert.equal(obr.citlivost('napsat', 'Napište zprávu', 'ahoj', true), 'odeslání zprávy');
    assert.equal(obr.citlivost('klik', 'Přehrát', '', false), null);
    assert.equal(obr.citlivost('napsat', 'Hledat', 'kočky', true), null);
  });

  test('platba čeká na potvrzení – ve stejném pokynu ani bez „ano“ se neprovede', async () => {
    const s = skript();
    obr.zaznamenatPokyn('klikni na zaplatit');
    await obr.ovladatObrazovku({ akce: 'snimek' }, s.spustit);
    const r = JSON.parse((await obr.ovladatObrazovku({ akce: 'klik', x: 100, y: 100, popis: 'Zaplatit' }, s.spustit)).text);
    assert.equal(r.ceka_na_potvrzeni, true);
    assert.equal(s.volani.length, 1, 'klik se neprovedl');
    assert.equal((await posledniLog()).vysledek, 'ceka');
    // agent nesmí potvrdit sám sobě ve stejném pokynu
    await assert.rejects(obr.ovladatObrazovku({ akce: 'potvrdit', id: r.id }, s.spustit), /další zprávou/);
    // uživatel odpověděl něco jiného než „ano“
    obr.zaznamenatPokyn('ne, počkej');
    await assert.rejects(obr.ovladatObrazovku({ akce: 'potvrdit', id: r.id }, s.spustit), /nepotvrdil/);
    assert.equal(s.volani.length, 1);
  });

  test('po „ano“ v další zprávě se akce provede a v logu je „potvrzeno“', async () => {
    const s = skript();
    obr.zaznamenatPokyn('smaž to video');
    await obr.ovladatObrazovku({ akce: 'snimek' }, s.spustit);
    const r = JSON.parse((await obr.ovladatObrazovku({ akce: 'klik', x: 100, y: 100, popis: 'Smazat' }, s.spustit)).text);
    obr.zaznamenatPokyn('Ano, smaž ho.');
    await obr.ovladatObrazovku({ akce: 'potvrdit', id: r.id }, s.spustit);
    assert.equal(s.volani.at(-1)!.akce, 'klik');
    assert.match((await posledniLog()).zprava, /potvrzeno uživatelem/);
    await assert.rejects(obr.ovladatObrazovku({ akce: 'potvrdit', id: r.id }, s.spustit), /nečeká/, 'potvrzení platí jen jednou');
  });

  test('agent sám označí citlivou akci', async () => {
    const s = skript();
    obr.zaznamenatPokyn('klikni tam');
    await obr.ovladatObrazovku({ akce: 'snimek' }, s.spustit);
    const r = JSON.parse((await obr.ovladatObrazovku({ akce: 'klik', x: 1, y: 1, popis: 'OK', citliva: true }, s.spustit)).text);
    assert.equal(r.ceka_na_potvrzeni, true);
  });

  test('pole pro heslo poznané ve Windows: nic se nenapíše bez potvrzení', async () => {
    const s = falesnySkript((p) => (p.akce === 'snimek' ? SNIMEK : p.hesloOk ? { ok: true } : { ok: false, heslo: true }));
    obr.zaznamenatPokyn('napiš tam abc');
    await obr.ovladatObrazovku({ akce: 'snimek' }, s.spustit);
    const r = JSON.parse((await obr.ovladatObrazovku({ akce: 'napsat', x: 10, y: 10, popis: 'pole', text: 'abc' }, s.spustit)).text);
    assert.equal(r.ceka_na_potvrzeni, true);
    assert.equal(r.duvod, 'psaní do pole pro heslo');
    obr.zaznamenatPokyn('ano');
    await obr.ovladatObrazovku({ akce: 'potvrdit', id: r.id }, s.spustit);
    assert.equal(s.volani.at(-1)!.hesloOk, true);
  });

  test('souhlas uživatele', () => {
    assert.ok(obr.jeSouhlas('Ano'));
    assert.ok(obr.jeSouhlas('jo, proveď to'));
    assert.ok(!obr.jeSouhlas('ne'));
    assert.ok(!obr.jeSouhlas('ano, ale ne teď'));
    assert.ok(!obr.jeSouhlas('stop'));
    assert.ok(!obr.jeSouhlas('co to je?'));
  });
});

describe('stop', () => {
  test('povel stop poznáme i z hlasu (bez diakritiky, s tečkou)', () => {
    for (const t of ['stop', 'Stop!', 'stůj', 'Zastav to.', 'Jarvisi, stop', 'stop stop', 'přestaň']) assert.ok(jeStopAkci(t), t);
    for (const t of ['stopni hudbu za chvíli', 'kde je zastávka', 'pusť Stop the rain']) assert.ok(!jeStopAkci(t), t);
  });

  test('stop zastaví čekající akce ve frontě, zahodí nepotvrzené a v tomtéž pokynu už nic neudělá', async () => {
    let pust: () => void = () => {};
    const pomaly = falesnySkript((p) => (p.akce === 'snimek' ? SNIMEK : { ok: true }));
    const brzda = async (p: Pozadavek) => {
      await new Promise<void>((r) => (pust = r));
      return pomaly.spustit(p);
    };
    obr.zaznamenatPokyn('posouvej dolů');
    await obr.ovladatObrazovku({ akce: 'snimek' }, pomaly.spustit);
    const cekajici = JSON.parse((await obr.ovladatObrazovku({ akce: 'klik', x: 1, y: 1, popis: 'Koupit' }, pomaly.spustit)).text);
    const prvni = obr.ovladatObrazovku({ akce: 'posun_dolu' }, brzda);
    const druha = obr.ovladatObrazovku({ akce: 'posun_dolu' }, pomaly.spustit);
    await new Promise((r) => setImmediate(r));
    await obr.zastavitVse('test');
    pust();
    await prvni.catch(() => null);
    await assert.rejects(druha, /stop/);
    await assert.rejects(obr.ovladatObrazovku({ akce: 'zpet' }, pomaly.spustit), /stop/);
    const log = await obr.nacistLog(5);
    assert.ok(log.some((z) => z.akce === 'stop' && z.vysledek === 'stop'));
    // nepotvrzený nákup je zahozený
    obr.zaznamenatPokyn('ano');
    await assert.rejects(obr.ovladatObrazovku({ akce: 'potvrdit', id: cekajici.id }, pomaly.spustit), /nečeká/);
    // nový pokyn už zase funguje
    obr.zaznamenatPokyn('ztlum to');
    await obr.ovladatObrazovku({ akce: 'ztlumit' }, pomaly.spustit);
    assert.equal((await posledniLog()).vysledek, 'ok');
  });

  test('stop ukončí běžící PowerShell a vypnutí přepínače taky zastaví', async () => {
    const puvodni = process.platform;
    Object.defineProperty(process, 'platform', { value: 'win32' });
    try {
      drzet = true;
      obr.zaznamenatPokyn('pauza');
      const pocet = spusteno.length;
      const beh = obr.ovladatObrazovku({ akce: 'pauza' });
      while (spusteno.length === pocet) await new Promise((r) => setTimeout(r, 5));
      const pred = zabito;
      await obr.zastavitVse('test');
      assert.equal(zabito, pred + 1);
      await assert.rejects(beh, /zastavena/);
      drzet = false;
      const v = spusteno.at(-1)!;
      assert.equal(v.cmd, 'powershell.exe');
      assert.equal(Buffer.from(v.args.at(-1)!, 'base64').toString('utf16le'), obr.SKRIPT);
      assert.equal(v.env.OBR_AKCE, 'pauza');
      assert.equal(v.env.OBR_MONITOR, '2');
    } finally {
      Object.defineProperty(process, 'platform', { value: puvodni });
    }
    await obr.ulozitNastaveni({ zapnuto: false });
    obr.zaznamenatPokyn('ztlum to');
    await assert.rejects(obr.ovladatObrazovku({ akce: 'ztlumit' }, skript().spustit), /vypnuté/);
  });
});

describe('bezpečnost skriptu a registrace', () => {
  test('skript má větev pro každou akci a nespouští žádné příkazy', () => {
    for (const a of obr.AKCE_SKRIPTU) assert.match(obr.SKRIPT, new RegExp(`\\$akce -eq '${a}'`));
    assert.doesNotMatch(obr.SKRIPT, /Invoke-Expression|Start-Process|iex |cmd\.exe|& \$env/i);
  });

  test('neznámá akce se odmítne', () => {
    assert.throws(() => obr.sestavitPozadavek({ akce: 'smazat_disk' }, 2), /Neznámá akce/);
  });

  test('snímky se do historie chatu neukládají', () => {
    const h = obr.bezSnimku([
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'a', content: [{ type: 'text', text: '{}' }, { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'QUJD' } }] }] },
    ]);
    assert.doesNotMatch(JSON.stringify(h), /QUJD/);
    assert.match(JSON.stringify(h), /neukládá/);
  });

  test('nástroj má jen Ondik (i hlasový Jarvis) a jen na pokyn uživatele', () => {
    assert.ok(CHAT_AGENTS.ondik.tools?.some((t) => 'name' in t && t.name === 'ovladat_obrazovku'));
    assert.ok(JEN_OD_UZIVATELE.has('ovladat_obrazovku'));
    for (const [id, cfg] of Object.entries(CHAT_AGENTS)) {
      if (id !== 'ondik') assert.ok(!cfg.tools?.some((t) => 'name' in t && t.name === 'ovladat_obrazovku'), `${id} nesmí ovládat obrazovku`);
    }
  });
});
