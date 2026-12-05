/**
 * Hudba na pozadí Jarvise: seznam skladeb uživatele (uložené jen na jeho počítači v data/jarvis-hudba/).
 * Dřívější jediná skladba (jarvis-uvod.bin) se při prvním použití sama přesune do seznamu.
 */
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR, readJson, writeJson } from './store.ts';

export const HUDBA_DIR = 'jarvis-hudba';
const META = 'jarvis-hudba.json';
const MAX_SIZE = 25 * 1024 * 1024;
const MAX_SKLADEB = 40;

export interface Skladba {
  id: string;
  name: string;
  size: number;
  type: string;
  added: string;
}

interface Meta {
  skladby: Skladba[];
}

const dir = () => path.join(DATA_DIR, HUDBA_DIR);
const fileOf = (id: string) => path.join(dir(), `${id}.bin`);

let migrated = false;

/** Přesun staré jediné skladby do seznamu (jednou). */
async function migrate(meta: Meta): Promise<Meta> {
  if (migrated) return meta;
  migrated = true;
  const old = path.join(DATA_DIR, 'jarvis-uvod.bin');
  try {
    const st = await stat(old);
    const info = await readJson<{ name?: string; type?: string } | null>('jarvis-uvod.json', null);
    const id = randomUUID().slice(0, 8);
    await mkdir(dir(), { recursive: true });
    await rename(old, fileOf(id));
    meta.skladby.unshift({ id, name: info?.name ?? 'hudba', size: st.size, type: info?.type ?? 'audio/mpeg', added: st.mtime.toISOString() });
    await writeJson(META, meta);
    await rm(path.join(DATA_DIR, 'jarvis-uvod.json'), { force: true });
    console.log('[jarvis] původní úvodní hudba přesunuta do seznamu skladeb');
  } catch {
    // žádná stará skladba
  }
  return meta;
}

export async function seznamSkladeb(): Promise<Skladba[]> {
  const meta = await migrate(await readJson<Meta>(META, { skladby: [] }));
  return meta.skladby;
}

export async function pridatSkladbu(name: string, type: string, body: AsyncIterable<Buffer | string>): Promise<Skladba> {
  if (!type.startsWith('audio/')) throw new Error('Nahraj prosím zvukový soubor (MP3, M4A, OGG…).');
  const skladby = await seznamSkladeb();
  if (skladby.length >= MAX_SKLADEB) throw new Error(`Skladeb je už ${MAX_SKLADEB} – nějakou nejdřív smaž.`);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of body) {
    const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += b.length;
    if (size > MAX_SIZE) throw new Error('Soubor je moc velký (nejvýš 25 MB).');
    chunks.push(b);
  }
  if (!size) throw new Error('Prázdný soubor.');
  const s: Skladba = { id: randomUUID().slice(0, 8), name: name.slice(0, 120) || 'hudba', size, type, added: new Date().toISOString() };
  await mkdir(dir(), { recursive: true });
  await writeFile(fileOf(s.id), Buffer.concat(chunks));
  await writeJson(META, { skladby: [...skladby, s] });
  return s;
}

export async function smazatSkladbu(id: string): Promise<void> {
  const skladby = await seznamSkladeb();
  if (!skladby.some((s) => s.id === id)) throw new Error('Taková skladba není.');
  await rm(fileOf(id), { force: true });
  await writeJson(META, { skladby: skladby.filter((s) => s.id !== id) });
}

export async function souborSkladby(id: string): Promise<{ data: Buffer; type: string }> {
  const s = (await seznamSkladeb()).find((x) => x.id === id);
  if (!s) throw new Error('Taková skladba není.');
  return { data: await readFile(fileOf(id)), type: s.type };
}
