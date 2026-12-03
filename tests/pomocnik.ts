/**
 * Společná příprava testů.
 *
 * Každý testovací soubor běží ve vlastním procesu (node --test), takže stačí:
 *   1) zavolat pripravitTest() – nastaví dočasný DATA_DIR a odpojí síť,
 *   2) TEPRVE POTOM načíst moduly serveru přes `await import(...)`
 *      (store.ts si DATA_DIR přečte při načtení, statický import by proběhl dřív).
 *
 * Testy nikdy nesahají na skutečnou složku data/ ani na internet (Claude API, Gmail, Telegram, Yahoo…).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

export interface ZaznamFetch {
  url: string;
  method: string;
  body: string | null;
}

export type ObsluhaFetch = (url: string, init: RequestInit | undefined) => Response | Promise<Response> | undefined;

/** Všechna volání fetch během testu (i ta zamítnutá). */
export const volaniFetch: ZaznamFetch[] = [];
let obsluha: ObsluhaFetch | null = null;

/** Nastaví, co má podvržený fetch odpovídat. Vrátí-li obsluha undefined, volání selže jako „bez internetu“. */
export function nastavitFetch(fn: ObsluhaFetch | null) {
  obsluha = fn;
}

export const jsonOdpoved = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

export function pripravitTest(nazev: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), `ondiverse-test-${nazev}-`));
  process.env.DATA_DIR = dir;
  // žádné skutečné klíče ani zapnuté služby z prostředí
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_AUTH_TOKEN;
  delete process.env.MESTECKO_SMYCKA;
  delete process.env.PRISTUP;
  process.on('exit', () => rmSync(dir, { recursive: true, force: true }));

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
    const body = typeof init?.body === 'string' ? init.body : null;
    volaniFetch.push({ url, method, body });
    const res = await obsluha?.(url, init);
    if (res) return res;
    throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' }) });
  }) as typeof fetch;
  return dir;
}

/** Zapíše soubor do dočasného DATA_DIR (např. nastavení Telegramu před načtením modulu). */
export function zapsatData(name: string, value: unknown) {
  const dir = process.env.DATA_DIR!;
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, name), JSON.stringify(value), 'utf8');
}

/** Datum RRRR-MM-DD posunuté o `dni` od „dnes“ (pražský čas, stejně jako server). */
export function den(dni: number, od = new Date()): string {
  const dnes = od.toLocaleDateString('sv-SE', { timeZone: 'Europe/Prague' });
  const t = Date.parse(dnes) + dni * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

/** Nechá doběhnout rozpracované asynchronní kroky (promisy, I/O). */
export async function dobehnout(kolikrat = 5) {
  for (let i = 0; i < kolikrat; i++) await new Promise((r) => setImmediate(r));
}
