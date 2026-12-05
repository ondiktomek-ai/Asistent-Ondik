/**
 * Denní záloha dat městečka (Kasa, faktury, chaty, paměť týmu, nápady…).
 * - Jednou denně (a po spuštění, když je poslední záloha starší než den) zabalí složku data/ do .tar.gz.
 * - Kopie zůstává na disku (Dokumenty\OndiVerse zálohy) a nahraje se na Google Disk do složky
 *   „OndiVerse zálohy“ (přes stejné přihlášení ke Googlu jako kalendář a Gmail; městečko vidí jen
 *   soubory, které samo vytvořilo). Na disku i na Google Disku zůstává posledních 30 záloh.
 * - BEZ přihlašovacích údajů (tokeny Googlu a Microsoftu, heslo k Centru) – ty by na jiném počítači
 *   stejně nefungovaly a v cloudu nemají co dělat. Po obnově se jen znovu přihlásíš.
 * Obnova: README → „Zálohy“.
 */
import { execFile } from 'node:child_process';
import { mkdir, readFile, readdir, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { googleApi, googleStatus } from './google.ts';
import { DATA_DIR, readJson, writeJson } from './store.ts';

const STAV = 'zaloha-stav.json';
const KEEP = Number(process.env.ZALOHA_POCET || 30);
const DAY = 24 * 3600_000;
const DISK_SLOZKA = 'OndiVerse zálohy';

/** Přihlašovací údaje, dočasné soubory a Archivářův rejstřík (kopie textů dokumentů, dá se znovu vytvořit) se nezálohují. */
const EXCLUDE = ['google-token.json', 'posta-skola-token.json', 'posta-centrum.json', 'google-client.json', 'posta-skola-klient.json', '*.tmp', 'log.old.txt', STAV, 'archiv-rejstrik.json', './jarvis-hudba', 'jarvis-uvod.bin'];

/**
 * Místní složka záloh: ZALOHA_SLOZKA z .env, jinak Dokumenty.
 * (Nikdy školní/firemní OneDrive – ten spravuje škola a po studiu zmizí.)
 */
export function backupDir(): string {
  if (process.env.ZALOHA_SLOZKA) return process.env.ZALOHA_SLOZKA;
  return path.join(os.homedir(), 'Documents', DISK_SLOZKA);
}

export interface DiskStav {
  /** přístup ke Google Disku je povolený */
  pripojeno: boolean;
  posledni: string | null;
  chyba: string | null;
  pocet: number | null;
}

export interface ZalohaStav {
  posledni: string | null;
  soubor: string | null;
  velikost: number | null;
  chyba: string | null;
  slozka: string;
  pocet: number;
  disk: DiskStav;
}

interface Ulozeno {
  posledni?: string | null;
  soubor?: string | null;
  velikost?: number | null;
  chyba?: string | null;
  disk?: { posledni?: string | null; chyba?: string | null; pocet?: number | null; slozkaId?: string | null };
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

// ---------------------------------------------------------------- Google Disk

const DRIVE = '/drive/v3/files';
const FOLDER_MIME = 'application/vnd.google-apps.folder';

async function driveFolder(saved: string | null | undefined): Promise<string> {
  if (saved) {
    try {
      const f = (await googleApi(`${DRIVE}/${saved}?fields=id,trashed`)) as { id?: string; trashed?: boolean };
      if (f.id && !f.trashed) return f.id;
    } catch {
      // složka zmizela – najdeme / založíme znovu
    }
  }
  const q = encodeURIComponent(`name='${DISK_SLOZKA}' and mimeType='${FOLDER_MIME}' and trashed=false`);
  const found = (await googleApi(`${DRIVE}?q=${q}&fields=files(id)&spaces=drive`)) as { files?: { id: string }[] };
  if (found.files?.[0]) return found.files[0].id;
  const created = (await googleApi(`${DRIVE}?fields=id`, { method: 'POST', body: { name: DISK_SLOZKA, mimeType: FOLDER_MIME } })) as { id: string };
  return created.id;
}

/** Nahraje zálohu na Google Disk a smaže tam staré (nechá KEEP posledních). Vrací počet záloh na Disku. */
async function uploadToDrive(file: string, folderId: string): Promise<number> {
  const name = path.basename(file);
  const boundary = `ondiverse-${Date.now().toString(36)}`;
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, parents: [folderId] })}\r\n--${boundary}\r\nContent-Type: application/gzip\r\n\r\n`),
    await readFile(file),
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  await googleApi('/upload/drive/v3/files?uploadType=multipart&fields=id', {
    method: 'POST',
    raw: { data: body, contentType: `multipart/related; boundary=${boundary}` },
    timeoutMs: 5 * 60_000,
  });
  const q = encodeURIComponent(`'${folderId}' in parents and trashed=false and name contains 'ondiverse-'`);
  const list = (await googleApi(`${DRIVE}?q=${q}&orderBy=createdTime&fields=files(id,name)&pageSize=200`)) as { files?: { id: string; name: string }[] };
  const files = list.files ?? [];
  for (const old of files.slice(0, Math.max(0, files.length - KEEP))) await googleApi(`${DRIVE}/${old.id}`, { method: 'DELETE' }).catch(() => {});
  return Math.min(files.length, KEEP);
}

// ---------------------------------------------------------------- záloha

let running: Promise<ZalohaStav> | null = null;

/** Udělá zálohu hned (na disk a – když je povolený – i na Google Disk). */
export function zalohovat(): Promise<ZalohaStav> {
  running ??= (async () => {
    const dir = backupDir();
    const stamp = new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Prague' }).replace(' ', '_').replace(/:\d\d$/, '').replace(':', '');
    const file = path.join(dir, `ondiverse-${stamp}.tar.gz`);
    const s = await readJson<Ulozeno>(STAV, {});
    s.disk ??= {};
    try {
      await mkdir(dir, { recursive: true });
      await tar(['-czf', file, ...EXCLUDE.flatMap((e) => ['--exclude', e]), '-C', DATA_DIR, '.']);
      const all = await listBackups(dir);
      for (const old of all.slice(0, Math.max(0, all.length - KEEP))) await rm(path.join(dir, old), { force: true });
      Object.assign(s, { posledni: new Date().toISOString(), soubor: file, velikost: (await stat(file)).size, chyba: null });
      console.log(`[záloha] hotovo: ${file} (${Math.round((s.velikost ?? 0) / 1024)} kB)`);
    } catch (err) {
      s.chyba = err instanceof Error ? err.message : String(err);
      console.warn('[záloha] nepovedla se:', s.chyba);
      await writeJson(STAV, s);
      return zalohaStav();
    }

    // Google Disk
    if ((await googleStatus().catch(() => null))?.drive) {
      try {
        s.disk.slozkaId = await driveFolder(s.disk.slozkaId);
        s.disk.pocet = await uploadToDrive(file, s.disk.slozkaId);
        s.disk.posledni = new Date().toISOString();
        s.disk.chyba = null;
        console.log(`[záloha] nahráno na Google Disk (${s.disk.pocet} záloh ve složce „${DISK_SLOZKA}“)`);
      } catch (err) {
        s.disk.chyba = err instanceof Error ? err.message : String(err);
        console.warn('[záloha] na Google Disk se nenahrála:', s.disk.chyba);
      }
    }
    await writeJson(STAV, s);
    return zalohaStav();
  })().finally(() => {
    running = null;
  });
  return running;
}

export async function zalohaStav(): Promise<ZalohaStav> {
  const s = await readJson<Ulozeno>(STAV, {});
  const dir = backupDir();
  const g = await googleStatus().catch(() => null);
  return {
    posledni: s.posledni ?? null,
    soubor: s.soubor ?? null,
    velikost: s.velikost ?? null,
    chyba: s.chyba ?? null,
    slozka: dir,
    pocet: (await listBackups(dir)).length,
    disk: { pripojeno: !!g?.drive, posledni: s.disk?.posledni ?? null, chyba: s.disk?.chyba ?? null, pocet: s.disk?.pocet ?? null },
  };
}

/** Po startu (za minutu) a pak každou hodinu zkontroluje, jestli je dnešní záloha (i na Google Disku). */
export function startZalohy() {
  if (process.env.ZALOHA === 'ne') return;
  const check = async () => {
    const st = await zalohaStav();
    const old = (iso: string | null) => !iso || Date.now() - Date.parse(iso) > DAY - 10 * 60_000;
    // záloha chybí / je stará / ve složce žádná není, nebo je nově povolený Google Disk a na něm ještě nic není
    if (old(st.posledni) || st.pocet === 0 || (st.disk.pripojeno && old(st.disk.posledni))) await zalohovat();
  };
  setTimeout(() => void check().catch(() => {}), 60_000).unref();
  setInterval(() => void check().catch(() => {}), 3600_000).unref();
}
