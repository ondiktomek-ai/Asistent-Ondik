/** Okna na počítači: kontrola pokynů, všechny akce (přes podvržený skript), chyby pro uživatele a registrace u Ondika/Jarvise. */
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { describe, mock, test } from 'node:test';
import { pripravitTest } from './pomocnik.ts';

pripravitTest('okna');

// žádné skutečné procesy: otevření odkazu i PowerShell jen zaznamenáme
const spusteno: { cmd: string; args: string[]; env: Record<string, string | undefined> }[] = [];
let odpovedSkriptu = '';
mock.module('node:child_process', {
  exports: {
    spawn: () => Object.assign(new EventEmitter(), { unref() {} }),
    execFile: (cmd: string, args: string[], opts: { env: Record<string, string | undefined> }, cb: (err: Error | null, stdout: string) => void) => {
      spusteno.push({ cmd, args, env: opts.env });
      setImmediate(() => cb(null, odpovedSkriptu));
    },
  },
});

const okna = await import('../server/okna.ts');
const { openOnPc } = await import('../server/klik.ts');
const { CHAT_AGENTS } = await import('../server/ondik.ts');
const { JEN_OD_UZIVATELE } = await import('../server/bit-chat.ts');

type Pozadavek = import('../server/okna.ts').PozadavekOkna;
type Vysledek = import('../server/okna.ts').VysledekOkna;

/** Podvržený skript: zapamatuje požadavek a vrátí, co by vrátila Windows. */
function falesnySkript(vysledek: Vysledek) {
  const volani: Pozadavek[] = [];
  return { volani, spustit: async (p: Pozadavek) => (volani.push(p), vysledek) };
}

describe('akce s okny', () => {
  const pripady: [Record<string, unknown>, Vysledek['stav']][] = [
    [{ akce: 'na_monitor', monitor: 2, titulek: 'Spotify' }, { monitor: 2 }],
    [{ akce: 'na_monitor', monitor: 1, titulek: 'Spotify' }, { monitor: 1 }],
    [{ akce: 'maximalizovat', titulek: 'Word' }, { maximalizovane: true }],
    [{ akce: 'cela_obrazovka', titulek: 'TV Nova' }, { cela_obrazovka: true }],
    [{ akce: 'minimalizovat', titulek: 'Word' }, { minimalizovane: true }],
    [{ akce: 'zavrit', titulek: 'Poznámkový blok' }, { zavreno: true }],
  ];
  for (const [vstup, stav] of pripady) {
    test(`${String(vstup.akce)}${vstup.monitor ? ` ${String(vstup.monitor)}` : ''} – vrátí ověřený stav okna`, async () => {
      const s = falesnySkript({ ok: true, titulek: `${String(vstup.titulek)} – okno`, proces: 'app', stav, dalsi: [] });
      const out = JSON.parse(await okna.ovladatOkno(vstup, s.spustit));
      assert.equal(out.hotovo, true);
      assert.equal(out.akce, vstup.akce);
      assert.deepEqual(out.stav, stav);
      assert.equal(s.volani[0].akce, vstup.akce);
      assert.equal(s.volani[0].monitor, vstup.monitor ?? 0);
      assert.equal(s.volani[0].rezim, 'titulek');
    });
  }

  test('titulek se hledá bez diakritiky a malými písmeny', () => {
    assert.deepEqual(okna.sestavitPozadavek({ akce: 'zavrit', titulek: '  Poznámkový   BLOK ' }).slova, ['poznamkovy blok']);
  });

  test('skript má větev pro každou akci a nic jiného nespouští', () => {
    for (const a of okna.AKCE_OKNA) assert.match(okna.SKRIPT, new RegExp(`\\$akce -eq '${a}'`));
    assert.doesNotMatch(okna.SKRIPT, /Invoke-Expression|Start-Process|iex /i);
    assert.doesNotMatch(okna.CS, /mouse_event|SendInput|SetCursorPos/);
  });
});

describe('srozumitelné chyby', () => {
  const nic = falesnySkript({ ok: true });

  test('špatný nebo neúplný pokyn', async () => {
    await assert.rejects(okna.ovladatOkno({ akce: 'smazat_disk', titulek: 'x' }, nic.spustit), /Neznámá akce/);
    await assert.rejects(okna.ovladatOkno({ akce: 'na_monitor', monitor: 3, titulek: 'Word' }, nic.spustit), /Na který monitor/);
    await assert.rejects(okna.ovladatOkno({ akce: 'maximalizovat' }, nic.spustit), /Které okno/);
    assert.equal(nic.volani.length, 0, 'při špatném pokynu se skript vůbec nespustí');
  });

  test('chyba z Windows (okno nenalezeno) se předá Ondikovi', async () => {
    const s = falesnySkript({ chyba: 'Okno s názvem „excel“ jsem nenašel. Je ten program otevřený?' });
    await assert.rejects(okna.ovladatOkno({ akce: 'maximalizovat', titulek: 'Excel' }, s.spustit), /nenašel/);
    await assert.rejects(okna.ovladatOkno({ akce: 'maximalizovat', titulek: 'Excel' }, falesnySkript({}).spustit), /nepovedla/);
  });

  test('zavření, které program pozdrží (ptá se na uložení), se nehlásí jako hotové zavření', async () => {
    const s = falesnySkript({ ok: true, titulek: 'Dokument – Word', stav: { zavreno: false }, pozn: 'Okno je pořád otevřené' });
    const out = JSON.parse(await okna.ovladatOkno({ akce: 'zavrit', titulek: 'Word' }, s.spustit));
    assert.equal(out.stav.zavreno, false);
    assert.match(out.pozn, /pořád otevřené/);
  });
});

describe('naposledy otevřený odkaz', () => {
  test('bez otevřeného odkazu poradí zadat název okna', async () => {
    await assert.rejects(okna.ovladatOkno({ akce: 'cela_obrazovka', naposledy_otevreny: true }, falesnySkript({ ok: true }).spustit), /naposledy otevřel/);
  });

  test('po otevření Novy hledá prohlížeč podle názvu i adresy', async () => {
    openOnPc('https://tv.nova.cz/sledujte-zive/1-nova', 'TV Nova živě');
    const s = falesnySkript({ ok: true, titulek: 'Nova živě – Google Chrome', proces: 'chrome', stav: { monitor: 2 } });
    await okna.ovladatOkno({ akce: 'na_monitor', monitor: 2, naposledy_otevreny: true }, s.spustit);
    assert.equal(s.volani[0].rezim, 'odkaz');
    assert.ok(s.volani[0].slova.includes('nova'));
    assert.ok(s.volani[0].slova.includes('zive'));
    assert.ok(!s.volani[0].slova.includes('www'));
  });
});

describe('spuštění na Windows', () => {
  test('pevný skript dostane pokyn jen v proměnných prostředí', async () => {
    const puvodni = process.platform;
    Object.defineProperty(process, 'platform', { value: 'win32' });
    try {
      odpovedSkriptu = 'nějaký výpis\r\n{"ok":true,"titulek":"Spotify","proces":"spotify","stav":{"maximalizovane":true}}\r\n';
      const out = JSON.parse(await okna.ovladatOkno({ akce: 'maximalizovat', titulek: 'Spotify' }));
      assert.equal(out.stav.maximalizovane, true);
      const v = spusteno.at(-1)!;
      assert.equal(v.cmd, 'powershell.exe');
      assert.equal(Buffer.from(v.args.at(-1)!, 'base64').toString('utf16le'), okna.SKRIPT);
      assert.equal(v.env.OKNO_AKCE, 'maximalizovat');
      assert.equal(v.env.OKNO_SLOVA, 'spotify');

      odpovedSkriptu = 'nesmysl';
      await assert.rejects(okna.ovladatOkno({ akce: 'minimalizovat', titulek: 'Spotify' }), /nepodařilo spustit/);
    } finally {
      Object.defineProperty(process, 'platform', { value: puvodni });
    }
  });
});

describe('registrace u Ondika a Jarvise', () => {
  test('Ondik (i hlasový Jarvis) má nástroj ovladat_okno', () => {
    assert.ok(CHAT_AGENTS.ondik.tools?.some((t) => 'name' in t && t.name === 'ovladat_okno'));
  });

  test('jen na pokyn uživatele – kolega ani úkol od jiného agenta ho nedostane', () => {
    assert.ok(JEN_OD_UZIVATELE.has('ovladat_okno'));
    for (const [id, cfg] of Object.entries(CHAT_AGENTS)) {
      if (id !== 'ondik') assert.ok(!cfg.tools?.some((t) => 'name' in t && t.name === 'ovladat_okno'), `${id} nesmí ovládat okna`);
    }
  });
});
