/**
 * Burzovní tabule: zlato, Amundi S&P 500 a NVIDIA.
 * Zdroj: Yahoo Finance (veřejné rozhraní webu, bez účtu a klíče, zpoždění ~15 min).
 * Posíláme jen symboly – nic o uživateli. Ceny se obnovují nejvýš jednou za 10 minut.
 */
import { serviceFailed, serviceOk } from './net.ts';

export interface Titul {
  id: string;
  nazev: string;
  /** krátký popis pod názvem */
  popis: string;
  symbol: string;
  cena: number;
  mena: string;
  /** změna proti předchozímu obchodnímu dni (%) */
  zmenaDen: number | null;
  /** změna za měsíc (%) */
  zmenaMesic: number | null;
  /** přepočet do Kč (u zlata za gram) */
  cenaCzk: number | null;
  czkPopis: string;
  /** denní závěrečné ceny za poslední měsíc (pro graf) */
  historie: { t: string; c: number }[];
  /** kdy byla cena naposledy obchodovaná (ISO) */
  cas: string | null;
  /** trh je teď otevřený */
  otevreno: boolean;
}

export interface Trh {
  tituly: Titul[];
  aktualizovano: string;
  chyba: string | null;
}

const TITULY = [
  { id: 'zlato', nazev: 'Zlato', popis: 'unce · futures COMEX', symbol: 'GC=F' },
  { id: 'amundi', nazev: 'Amundi S&P 500', popis: 'ETF · Euronext Paris', symbol: '500.PA' },
  { id: 'nvidia', nazev: 'NVIDIA', popis: 'akcie · Nasdaq', symbol: 'NVDA' },
];
const KURZY = { USD: 'USDCZK=X', EUR: 'EURCZK=X' } as const;
const OZ_GRAM = 31.1034768;

interface Chart {
  meta: { regularMarketPrice: number; currency: string; regularMarketTime?: number; currentTradingPeriod?: { regular?: { start: number; end: number } } };
  timestamp?: number[];
  indicators: { quote: { close: (number | null)[] }[] };
}

async function chart(symbol: string): Promise<Chart> {
  const res = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=1mo&interval=1d`, {
    headers: { 'User-Agent': 'Mozilla/5.0 (OndiVerse)' },
    signal: AbortSignal.timeout(12_000),
  });
  const j = (await res.json().catch(() => ({}))) as { chart?: { result?: Chart[]; error?: { description?: string } } };
  const r = j.chart?.result?.[0];
  if (!res.ok || !r) throw new Error(`Yahoo Finance: ${j.chart?.error?.description ?? `HTTP ${res.status}`} (${symbol})`);
  return r;
}

const pct = (now: number, before: number | undefined) => (before ? Math.round(((now - before) / before) * 10000) / 100 : null);

let cache: { at: number; data: Trh } | null = null;
let loading: Promise<Trh> | null = null;

export function getTrh(force = false): Promise<Trh> {
  if (!force && cache && Date.now() - cache.at < 10 * 60_000) return Promise.resolve(cache.data);
  loading ??= (async () => {
    try {
      const [usd, eur, ...charts] = await Promise.all([chart(KURZY.USD), chart(KURZY.EUR), ...TITULY.map((t) => chart(t.symbol))]);
      const kurz: Record<string, number> = { USD: usd.meta.regularMarketPrice, EUR: eur.meta.regularMarketPrice, CZK: 1 };
      const tituly = TITULY.map((t, i): Titul => {
        const c = charts[i];
        const closes = (c.indicators.quote[0]?.close ?? []).map((v, k) => ({ v, t: c.timestamp?.[k] })).filter((x): x is { v: number; t: number } => typeof x.v === 'number' && !!x.t);
        const cena = c.meta.regularMarketPrice;
        const mena = c.meta.currency;
        const toCzk = kurz[mena] ?? null;
        const now = Date.now() / 1000;
        const p = c.meta.currentTradingPeriod?.regular;
        return {
          ...t,
          cena,
          mena,
          // poslední denní svíčka patří k aktuální ceně → porovnáváme s tou předposlední
          zmenaDen: pct(cena, closes.at(-2)?.v),
          zmenaMesic: pct(cena, closes[0]?.v),
          cenaCzk: toCzk ? Math.round((t.id === 'zlato' ? (cena * toCzk) / OZ_GRAM : cena * toCzk) * 100) / 100 : null,
          czkPopis: t.id === 'zlato' ? 'Kč za gram' : 'Kč',
          historie: closes.map((x) => ({ t: new Date(x.t * 1000).toISOString().slice(0, 10), c: Math.round(x.v * 100) / 100 })),
          cas: c.meta.regularMarketTime ? new Date(c.meta.regularMarketTime * 1000).toISOString() : null,
          otevreno: !!p && now >= p.start && now <= p.end,
        };
      });
      cache = { at: Date.now(), data: { tituly, aktualizovano: new Date().toISOString(), chyba: null } };
      serviceOk('trh', 'Burzovní tabule (Yahoo Finance)');
      return cache.data;
    } catch (err) {
      const chyba = err instanceof Error ? err.message : String(err);
      serviceFailed('trh', 'Burzovní tabule (Yahoo Finance)', err, () => getTrh(true));
      // poslední známé ceny jsou lepší než nic
      if (cache) return { ...cache.data, chyba };
      return { tituly: [], aktualizovano: new Date().toISOString(), chyba };
    }
  })().finally(() => {
    loading = null;
  });
  return loading;
}

/** Krátký text pro agenty a Jarvise. */
export async function trhText(): Promise<string> {
  const t = await getTrh().catch(() => null);
  if (!t?.tituly.length) return 'Ceny nejsou k dispozici.';
  return t.tituly
    .map((x) => `${x.nazev}: ${x.cena.toLocaleString('cs-CZ')} ${x.mena}${x.zmenaDen !== null ? ` (${x.zmenaDen > 0 ? '+' : ''}${x.zmenaDen} % za den` : ''}${x.zmenaMesic !== null ? `, ${x.zmenaMesic > 0 ? '+' : ''}${x.zmenaMesic} % za měsíc)` : ')'}`)
    .join('; ');
}
