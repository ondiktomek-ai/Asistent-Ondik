/**
 * Hledání napříč celým městečkem (🔍 / Ctrl+K).
 * Jeden dotaz projde e-maily, Kasu, kalendář, chaty všech agentů, společnou paměť,
 * Lexiny plakátky a Bitovy nápady. Hledá se bez diakritiky a bez ohledu na velikost písmen
 * („ucet“ najde „Účet“), všechna slova dotazu musí v nálezu být.
 *
 * Pomalé zdroje (pošta, kalendář) mají časový limit – když nestihnou nebo nejsou propojené,
 * ostatní výsledky se vrátí stejně. Prohlížeč si je navíc ptá zvlášť (`zdroje=posta` …),
 * takže rychlé výsledky z městečka vidíš hned a pošta dorazí, až dorazí.
 */
import { CHAT_AGENTS } from './ondik.ts';
import { loadConversation, readJson } from './store.ts';
import { listMemory } from './team.ts';
import { listIdeas } from './bit.ts';
import type { ResearchPoster } from './lexa.ts';
import { czk, kasaView } from './kasa.ts';
import { postaStav, seznamZprav } from './posta.ts';
import { UCET_NAZEV, type Zprava } from './posta-typy.ts';
import { googleStatus } from './google.ts';
import { listEvents } from './calendar.ts';

/** Kam nález vede po kliknutí. */
export interface Cil {
  /** id agenta, jehož panel se otevře */
  agent: string;
  /** záložka v panelu agenta („chat“, „posta“, „kasa“, „tym“, „udrzba“, „kalendar“…) */
  tab?: string;
  /** co konkrétně otevřít (když to panel umí) */
  druh?: 'email' | 'plakat' | 'faktura' | 'kontakt' | 'pohyb' | 'udalost' | 'zprava' | 'pamet' | 'napad';
  id?: string;
  /** u e-mailu celá zpráva ze seznamu (Pošťákův panel ji rovnou otevře) */
  zprava?: Zprava;
  /** odkaz ven (událost v Google Kalendáři) */
  odkaz?: string;
}

export interface Nalez {
  id: string;
  titulek: string;
  /** krátký úryvek kolem nalezeného slova */
  uryvek: string;
  /** doplňující údaj vpravo (datum, částka…) */
  meta?: string;
  cil: Cil;
}

export type ZdrojId = 'posta' | 'kasa' | 'kalendar' | 'chaty' | 'pamet' | 'plakaty' | 'napady';
export const ZDROJE: ZdrojId[] = ['kasa', 'chaty', 'pamet', 'plakaty', 'napady', 'posta', 'kalendar'];
/** Zdroje, které se ptají venku (Google, IMAP…) – mají časový limit. */
export const POMALE: ZdrojId[] = ['posta', 'kalendar'];

export interface Skupina {
  zdroj: ZdrojId;
  nazev: string;
  ikona: string;
  stav: 'ok' | 'nepropojeno' | 'limit' | 'chyba';
  /** vysvětlení pro uživatele, když stav není „ok“ */
  zprava?: string;
  /** kolik nálezů bylo celkem (ukazuje se jen prvních pár) */
  celkem: number;
  nalezy: Nalez[];
}

const POPIS: Record<ZdrojId, { nazev: string; ikona: string }> = {
  posta: { nazev: 'E-maily', ikona: '✉️' },
  kasa: { nazev: 'Kasa', ikona: '💰' },
  kalendar: { nazev: 'Kalendář', ikona: '📅' },
  chaty: { nazev: 'Chaty agentů', ikona: '💬' },
  pamet: { nazev: 'Společná paměť', ikona: '🧠' },
  plakaty: { nazev: 'Lexiny plakátky', ikona: '📚' },
  napady: { nazev: 'Bitovy nápady', ikona: '💡' },
};

const NA_SKUPINU = 8;
const LIMIT_MS: Partial<Record<ZdrojId, number>> = { posta: 9000, kalendar: 6000 };

// ---------------------------------------------------------------- porovnávání bez diakritiky

/** Malá písmena bez diakritiky („Účet“ → „ucet“). */
export function bezDiakritiky(s: string): string {
  return s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/**
 * Normalizuje text a zároveň si pamatuje, kterému znaku původního textu odpovídá
 * každý znak normalizovaného (aby úryvek seděl i u textu s diakritikou).
 */
function normalizovat(text: string): { n: string; mapa: number[] } {
  let n = '';
  const mapa: number[] = [];
  let i = 0;
  for (const ch of text) {
    const x = bezDiakritiky(ch);
    for (let k = 0; k < x.length; k++) mapa.push(i);
    n += x;
    i += ch.length;
  }
  return { n, mapa };
}

export function slovaDotazu(q: string): string[] {
  return bezDiakritiky(q)
    .split(/\s+/)
    .map((w) => w.trim())
    .filter(Boolean)
    .slice(0, 8);
}

/** Najde-li v textech všechna slova, vrátí úryvek kolem prvního z nich; jinak null. */
function shoda(slova: string[], ...texty: (string | undefined | null)[]): string | null {
  const parts = texty.filter((t): t is string => !!t && typeof t === 'string');
  const vse = bezDiakritiky(parts.join('\n'));
  if (!slova.every((w) => vse.includes(w))) return null;
  // úryvek z prvního textu, kde je nějaké slovo
  for (const t of parts) {
    const { n, mapa } = normalizovat(t);
    let pos = -1;
    let len = 0;
    for (const w of slova) {
      const p = n.indexOf(w);
      if (p >= 0 && (pos < 0 || p < pos)) [pos, len] = [p, w.length];
    }
    if (pos >= 0) return uryvek(t, mapa[pos] ?? 0, (mapa[pos + len - 1] ?? 0) + 1);
  }
  return '';
}

function uryvek(text: string, od: number, doo: number, okoli = 70): string {
  const a = Math.max(0, od - okoli);
  const b = Math.min(text.length, doo + okoli);
  const kus = text.slice(a, b).replace(/[*_#`>]+/g, '').replace(/\s+/g, ' ').trim();
  return `${a > 0 ? '…' : ''}${kus}${b < text.length ? '…' : ''}`;
}

const kratce = (s: string, max = 90) => (s.length > max ? s.slice(0, max - 1) + '…' : s);
const datumCz = (d: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}:\d{2}))?/.exec(d);
  return m ? `${Number(m[3])}. ${Number(m[2])}. ${m[1]}${m[4] ? ` ${m[4]}` : ''}` : d;
};

// ---------------------------------------------------------------- jednotlivé zdroje

type Hledac = (slova: string[], q: string) => Promise<Omit<Skupina, 'zdroj' | 'nazev' | 'ikona' | 'celkem'> & { celkem?: number }>;

const ok = (nalezy: Nalez[]) => ({ stav: 'ok' as const, nalezy });

const hledatKasu: Hledac = async (slova) => {
  const v = await kasaView();
  const out: Nalez[] = [];
  for (const f of v.faktury) {
    const u = shoda(slova, f.cislo, f.zakaznik, f.popis, f.vs, f.cisloUctu, String(f.castka));
    if (u === null) continue;
    const smer = f.smer === 'prijata' ? 'Přijatá' : 'Vydaná';
    out.push({
      id: `faktura:${f.id}`,
      titulek: `🧾 ${smer} faktura ${f.cislo || '(bez čísla)'} – ${f.zakaznik}`,
      uryvek: u || f.popis || '',
      meta: `${f.mena === 'CZK' ? czk(f.castka) : `${f.castka} ${f.mena}`} · ${f.stav === 'zaplaceno' ? 'zaplaceno' : f.stav === 'storno' ? 'storno' : `splatnost ${datumCz(f.splatnost)}`}`,
      cil: { agent: 'kasa', tab: 'kasa', druh: 'faktura', id: f.id },
    });
  }
  for (const z of v.zakaznici) {
    const u = shoda(slova, z.nazev, z.ico, z.dic, z.email, z.telefon, z.mesto, z.ulice, z.poznamka);
    if (u === null) continue;
    out.push({
      id: `kontakt:${z.id}`,
      titulek: `👥 ${z.nazev}`,
      uryvek: [z.ico && `IČO ${z.ico}`, z.email, z.mesto].filter(Boolean).join(' · ') || u,
      meta: z.faktur ? `${z.faktur} ${z.faktur === 1 ? 'faktura' : z.faktur < 5 ? 'faktury' : 'faktur'}` : undefined,
      cil: { agent: 'kasa', tab: 'kasa', druh: 'kontakt', id: z.id },
    });
  }
  for (const p of v.pohyby) {
    const u = shoda(slova, p.popis, String(p.castka));
    if (u === null) continue;
    out.push({
      id: `pohyb:${p.id}`,
      titulek: `${p.typ === 'prijem' ? '➕' : '➖'} ${kratce(p.popis || (p.typ === 'prijem' ? 'Příjem' : 'Výdaj'))}`,
      uryvek: `${p.ucet === 'firemni' ? 'Firemní' : 'Osobní'} účet · ${datumCz(p.datum)}`,
      meta: `${p.typ === 'prijem' ? '+' : '−'}${czk(p.castka)}`,
      cil: { agent: 'kasa', tab: 'kasa', druh: 'pohyb', id: p.id },
    });
  }
  return ok(out);
};

const hledatChaty: Hledac = async (slova) => {
  const out: Nalez[] = [];
  await Promise.all(
    Object.entries(CHAT_AGENTS).map(async ([id, a]) => {
      const conv = await loadConversation(id);
      const msgs = conv.display;
      for (let i = msgs.length - 1; i >= 0; i--) {
        const m = msgs[i];
        const u = shoda(slova, m.text);
        if (u === null) continue;
        out.push({
          id: `chat:${id}:${i}`,
          titulek: `${a.name} · ${m.role === 'user' ? 'ty' : a.name}`,
          uryvek: u,
          meta: datumCz(m.at.slice(0, 10)),
          cil: { agent: id, tab: 'chat', druh: 'zprava', id: String(i) },
        });
      }
    }),
  );
  return ok(out.sort((a, b) => (b.meta ?? '').localeCompare(a.meta ?? '')));
};

const hledatPamet: Hledac = async (slova) => {
  const items = await listMemory();
  return ok(
    items.flatMap((m) => {
      const u = shoda(slova, m.text);
      return u === null ? [] : [{ id: `pamet:${m.id}`, titulek: kratce(m.text), uryvek: u.length > 90 ? u : '', meta: datumCz(m.at.slice(0, 10)), cil: { agent: 'ondik', tab: 'tym', druh: 'pamet' as const, id: m.id } }];
    }),
  );
};

const hledatPlakaty: Hledac = async (slova) => {
  const list = await readJson<ResearchPoster[]>('lexa-plakaty.json', []);
  return ok(
    list.flatMap((p) => {
      const u = shoda(
        slova,
        p.title,
        p.subtitle,
        p.topic,
        p.summary,
        p.verdict,
        ...(p.sections ?? []).flatMap((s) => [s.heading, ...s.points]),
        ...(p.facts ?? []).map((f) => `${f.label}: ${f.value}`),
      );
      return u === null ? [] : [{ id: `plakat:${p.id}`, titulek: p.title, uryvek: u, meta: datumCz(p.createdAt.slice(0, 10)), cil: { agent: 'lexa', tab: 'plakatky', druh: 'plakat' as const, id: p.id } }];
    }),
  );
};

const STAV_NAPADU: Record<string, string> = { novy: 'nový', planovany: 'v plánu', hotovo: 'hotovo', zamitnuty: 'zamítnutý' };
const hledatNapady: Hledac = async (slova) => {
  const list = await listIdeas();
  return ok(
    list.flatMap((n) => {
      const u = shoda(slova, n.title, n.detail);
      return u === null ? [] : [{ id: `napad:${n.id}`, titulek: n.title, uryvek: n.detail ? u : '', meta: STAV_NAPADU[n.status] ?? n.status, cil: { agent: 'bit', tab: 'udrzba', druh: 'napad' as const, id: n.id } }];
    }),
  );
};

const hledatPostu: Hledac = async (slova, q) => {
  const ucty = await postaStav();
  if (!ucty.some((u) => u.pripojeno)) return { stav: 'nepropojeno', zprava: 'Pošťák zatím nemá propojenou žádnou schránku.', nalezy: [] };
  const r = await seznamZprav({ hledat: q, pocet: 10 });
  const nalezy = r.zpravy.map((z) => {
    // schránka hledá po svém (Gmail i bez diakritiky), úryvek dohledáme sami
    const u = shoda(slova, z.predmet, z.ukazka, z.od, z.odEmail);
    return {
      id: `email:${z.id}`,
      titulek: `${z.neprectena ? '● ' : ''}${z.predmet || '(bez předmětu)'}`,
      uryvek: `${z.od || z.odEmail} – ${u || z.ukazka}`,
      meta: `${UCET_NAZEV[z.ucet]} · ${datumCz(z.datum.slice(0, 10))}`,
      cil: { agent: 'postak', tab: 'posta', druh: 'email' as const, id: z.id, zprava: z },
    };
  });
  const chyba = r.chyby.length ? r.chyby.map((c) => `${UCET_NAZEV[c.ucet]}: ${c.chyba}`).join(' · ') : undefined;
  return { stav: 'ok', nalezy, ...(chyba ? { zprava: chyba } : {}) };
};

const hledatKalendar: Hledac = async (_slova, q) => {
  const g = await googleStatus();
  if (!g.connected) return { stav: 'nepropojeno', zprava: 'Chronos zatím nemá propojený Google Kalendář.', nalezy: [] };
  const dnes = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Prague' });
  const posun = (dni: number) => new Date(Date.parse(dnes) + dni * 86_400_000).toISOString().slice(0, 10);
  const events = await listEvents({ from: posun(-365), to: posun(365), query: q, max: 25 });
  // nejbližší budoucí napřed, pak nedávná minulost
  const budouci = events.filter((e) => e.end.slice(0, 10) >= dnes);
  const minule = events.filter((e) => e.end.slice(0, 10) < dnes).reverse();
  return ok(
    [...budouci, ...minule].map((e) => ({
      id: `udalost:${e.id}`,
      titulek: e.summary,
      uryvek: [e.location, e.description].filter(Boolean).join(' – ').slice(0, 160),
      meta: e.allDay ? datumCz(e.start) : datumCz(e.start),
      cil: { agent: 'chronos', tab: 'kalendar', druh: 'udalost' as const, id: e.id, ...(e.link ? { odkaz: e.link } : {}) },
    })),
  );
};

const HLEDACE: Record<ZdrojId, Hledac> = {
  posta: hledatPostu,
  kasa: hledatKasu,
  kalendar: hledatKalendar,
  chaty: hledatChaty,
  pamet: hledatPamet,
  plakaty: hledatPlakaty,
  napady: hledatNapady,
};

// ---------------------------------------------------------------- dohromady

const CAS_VYPRSEL = Symbol('limit');

async function jedenZdroj(zdroj: ZdrojId, slova: string[], q: string): Promise<Skupina> {
  const base = { zdroj, ...POPIS[zdroj] };
  try {
    const limit = LIMIT_MS[zdroj];
    const prace = HLEDACE[zdroj](slova, q);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const r = limit
      ? await Promise.race([prace, new Promise<typeof CAS_VYPRSEL>((res) => (timer = setTimeout(() => res(CAS_VYPRSEL), limit)))]).finally(() => clearTimeout(timer))
      : await prace;
    if (r === CAS_VYPRSEL) {
      prace.catch(() => {}); // doběhne na pozadí, výsledek už nikoho nezajímá
      return { ...base, stav: 'limit', zprava: 'Neodpověděl včas – zkus hledat znovu.', celkem: 0, nalezy: [] };
    }
    return { ...base, stav: r.stav, ...(r.zprava ? { zprava: r.zprava } : {}), celkem: r.celkem ?? r.nalezy.length, nalezy: r.nalezy.slice(0, NA_SKUPINU) };
  } catch (err) {
    return { ...base, stav: 'chyba', zprava: err instanceof Error ? err.message : String(err), celkem: 0, nalezy: [] };
  }
}

export async function hledat(q: string, zdroje: ZdrojId[] = ZDROJE): Promise<{ dotaz: string; skupiny: Skupina[] }> {
  const dotaz = q.trim().slice(0, 120);
  const slova = slovaDotazu(dotaz);
  if (!slova.length) return { dotaz, skupiny: [] };
  const skupiny = await Promise.all(zdroje.map((z) => jedenZdroj(z, slova, dotaz)));
  return { dotaz, skupiny };
}

export function zdrojeZ(param: string | null): ZdrojId[] {
  if (!param) return ZDROJE;
  const chci = param.split(',').map((s) => s.trim());
  if (chci.includes('mistni')) return ZDROJE.filter((z) => !POMALE.includes(z));
  return ZDROJE.filter((z) => chci.includes(z));
}
