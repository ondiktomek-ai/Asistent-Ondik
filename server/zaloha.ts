/**
 * Denní záloha dat městečka (Kasa, faktury, chaty, paměť týmu, nápady…) do OneDrive.
 * - Jednou denně (a po spuštění, když je poslední záloha starší než den) zabalí složku data/ do .tar.gz.
 * - Nechává posledních 30 záloh.
 * - BEZ přihlašovacích údajů (tokeny Googlu a Microsoftu, heslo k Centru) – ty by na jiném počítači
 *   stejně nefungovaly a v cloudu nemají co dělat. Po obnově se jen znovu přihlásíš.
 * Obnova: README → „Zálohy“.
 */
import { execFile } from 'node:child_process';
import { mkdir, readdir, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DATA_DIR, readJson, writeJson } from './store.ts';

const STAV = 'zaloha-stav.json';
const KEEP = Number(process.env.ZALOHA_POCET || 30);
const DAY = 24 * 3600_000;

/** Přihlašovací údaje a dočasné soubory se nezálohují. */
const EXCLUDE = ['google-token.json', 'posta-skola-token.json', 'posta-centrum.json', 'google-client.json', 'posta-skola-klient.json', '*.tmp', 'log.old.txt', STAV];

/**
 * Kam zálohovat: ZALOHA_SLOZKA z .env, jinak osobní OneDrive (jen OneDriveConsumer – NIKDY školní/firemní
 * OneDrive, ten spravuje škola a po studiu zmizí), jinak Dokumenty.
 */
export function backupDir(): string {
  if (process.env.ZALOHA_SLOZKA) return process.env.ZALOHA_SLOZKA;
  const base = process.env.OneDriveConsumer || path.join(os.homedir(), 'Documents');
  return path.join(base, 'OndiVerse zálohy');
}

/** Je složka záloh v cloudu (synchronizovaná), nebo jen na tomto disku? */
export const backupInCloud = () => /onedrive|google drive|můj disk|my drive|dropbox|icloud/i.test(backupDir());

export interface ZalohaStav {
  posledni: string | null;
  soubor: string | null;
  velikost: number | null;
  chyba: string | null;
  slozka: string;
  pocet: number;
}

function tar(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    // Windows 10+ i Mac mají tar v systému
    execFile(process.platform === 'win32' ? 'tar.exe' : 'tar', args, { windowsHide: true, timeout: 5 * 60_000 }, (err, _out, errOut) =>
      err ? reject(new Error(String(errOut || err.message).trim().slice(0, 300))) : resolve(),
    );
  });
}

async function listBackups(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir)).filter((f) => /^ondiverse-\d{4}-\d{2}-\d{2}_\d{4}\.tar\.gz$/.test(f)).sort();
  } catch {
    return [];
  }
}

let running: Promise<ZalohaStav> | null = null;

/** Udělá zálohu hned. */
export function zalohovat(): Promise<ZalohaStav> {
  running ??= (async () => {
    const dir = backupDir();
    const stamp = new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Prague' }).replace(' ', '_').replace(/:\d\d$/, '').replace(':', '');
    const file = path.join(dir, `ondiverse-${stamp}.tar.gz`);
    const prev = await readJson<Partial<ZalohaStav>>(STAV, {});
    try {
      await mkdir(dir, { recursive: true });
      await tar(['-czf', file, ...EXCLUDE.flatMap((e) => ['--exclude', e]), '-C', DATA_DIR, '.']);
      const size = (await stat(file)).size;
      const all = await listBackups(dir);
      for (const old of all.slice(0, Math.max(0, all.length - KEEP))) await rm(path.join(dir, old), { force: true });
      const st: ZalohaStav = { posledni: new Date().toISOString(), soubor: file, velikost: size, chyba: null, slozka: dir, pocet: Math.min(all.length, KEEP) };
      await writeJson(STAV, st);
      console.log(`[záloha] hotovo: ${file} (${Math.round(size / 1024)} kB)`);
      return st;
    } catch (err) {
      const st: ZalohaStav = {
        posledni: prev.posledni ?? null,
        soubor: prev.soubor ?? null,
        velikost: prev.velikost ?? null,
        chyba: err instanceof Error ? err.message : String(err),
        slozka: dir,
        pocet: (await listBackups(dir)).length,
      };
      await writeJson(STAV, st);
      console.warn('[záloha] nepovedla se:', st.chyba);
      return st;
    }
  })().finally(() => {
    running = null;
  });
  return running;
}

export async function zalohaStav(): Promise<ZalohaStav> {
  const st = await readJson<Partial<ZalohaStav>>(STAV, {});
  const dir = backupDir();
  return { posledni: st.posledni ?? null, soubor: st.soubor ?? null, velikost: st.velikost ?? null, chyba: st.chyba ?? null, slozka: dir, pocet: (await listBackups(dir)).length };
}

/** Po startu (za minutu) a pak každou hodinu zkontroluje, jestli je dnešní záloha. */
export function startZalohy() {
  if (process.env.ZALOHA === 'ne') return;
  const check = async () => {
    const st = await zalohaStav();
    // záloha chybí, je stará, nebo ve složce záloh žádná není (smazaná / jiná složka)
    if (!st.posledni || st.pocet === 0 || Date.now() - Date.parse(st.posledni) > DAY - 10 * 60_000) await zalohovat();
  };
  setTimeout(() => void check().catch(() => {}), 60_000).unref();
  setInterval(() => void check().catch(() => {}), 3600_000).unref();
}
