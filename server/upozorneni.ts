/**
 * Upozornění – jedno místo pro všechno, co by tě mělo zajímat, i když městečko nemáš otevřené.
 * Každé 2 minuty projde: poštu (e-maily „reagovat“), Kasu (faktury po splatnosti, k zaplacení, ke kontrole,
 * pravidelné platby a předplatná den předem),
 * kalendář (co začíná do 15 minut) a Bita (chyby v městečku). Každou věc pošle jen jednou
 * (u faktur po splatnosti znovu po týdnu / třech dnech), do centra upozornění v městečku a na Telegram.
 * V tichých hodinách (výchozí 22:00–7:00) se nic neposílá – ráno přijde jedno shrnutí.
 */
import { randomUUID } from 'node:crypto';
import { readJson, writeJson } from './store.ts';
import { agenda } from './calendar.ts';
import { googleStatus } from './google.ts';
import { getReport } from './bit.ts';
import { UCTY, czk, kasaHead, kasaView, updateInvoice, zapsatPlatbu } from './kasa.ts';
import { megaZpravy, oznacitPrectene, pripravitUpominku } from './posta.ts';
import { chatWithAgent } from './ondik.ts';
import { onTelegram, poslat, startTelegram, type Tlacitko } from './telegram.ts';

const FILE = 'upozorneni.json';
const LOG_MAX = 150;

export type Kategorie = 'posta' | 'faktury' | 'platby' | 'kalendar' | 'mesto';
export const KATEGORIE: Record<Kategorie, string> = {
  posta: 'E-maily k vyřízení',
  faktury: 'Faktury a platby',
  platby: 'Předplatná a pravidelné platby (den předem)',
  kalendar: 'Kalendář (15 min předem)',
  mesto: 'Problémy v městečku',
};

export interface Upozorneni {
  id: string;
  at: string;
  kat: Kategorie;
  ikona: string;
  text: string;
  /** který agent to řeší (kliknutí v městečku otevře jeho panel) */
  agent: string;
  precteno: boolean;
  /** jak to dopadlo s telefonem */
  telefon: 'odeslano' | 'ticho' | 'vypnuto' | 'nepripojeno' | 'chyba';
  tlacitka?: Tlacitko[];
}

export interface Nastaveni {
  kategorie: Record<Kategorie, boolean>;
  /** tiché hodiny „HH:MM“ (null = bez ticha) */
  ticho: { od: string; do: string } | null;
}

interface Store {
  nastaveni: Nastaveni;
  /** klíč události → kdy odesláno (ať se nic neopakuje) */
  odeslano: Record<string, number>;
  log: Upozorneni[];
  /** co čeká na konec tichých hodin */
  fronta: string[];
  /** první běh proběhl (staré věci se při něm neposílají) */
  zaklad?: boolean;
}

const DEFAULT: Store = {
  nastaveni: { kategorie: { posta: true, faktury: true, platby: true, kalendar: true, mesto: true }, ticho: { od: '22:00', do: '07:00' } },
  odeslano: {},
  log: [],
  fronta: [],
};

let store: Store | null = null;
async function load(): Promise<Store> {
  if (!store) {
    const s = await readJson<Partial<Store>>(FILE, {});
    store = { ...DEFAULT, ...s, nastaveni: { ...DEFAULT.nastaveni, ...s.nastaveni, kategorie: { ...DEFAULT.nastaveni.kategorie, ...s.nastaveni?.kategorie } } };
  }
  return store;
}
const save = async () => writeJson(FILE, await load());

// ---------------------------------------------------------------- tiché hodiny

const pragueHHMM = () => new Date().toLocaleTimeString('cs-CZ', { timeZone: 'Europe/Prague', hour: '2-digit', minute: '2-digit', hour12: false });

function jeTicho(n: Nastaveni): boolean {
  if (!n.ticho) return false;
  const now = pragueHHMM();
  const { od, do: until } = n.ticho;
  return od <= until ? now >= od && now < until : now >= od || now < until;
}

// ---------------------------------------------------------------- odeslání

async function oznamit(s: Store, key: string, u: Omit<Upozorneni, 'id' | 'at' | 'precteno' | 'telefon'>, opts: { tichoZahodit?: boolean } = {}) {
  if (s.odeslano[key]) return;
  s.odeslano[key] = Date.now();
  const item: Upozorneni = { ...u, id: randomUUID().slice(0, 8), at: new Date().toISOString(), precteno: false, telefon: 'vypnuto' };
  if (!s.nastaveni.kategorie[u.kat]) item.telefon = 'vypnuto';
  else if (jeTicho(s.nastaveni)) {
    item.telefon = 'ticho';
    // připomínka schůzky po tichých hodinách nemá smysl, ostatní přijde ráno ve shrnutí
    if (!opts.tichoZahodit) s.fronta.push(`${u.ikona} ${u.text}`);
  } else {
    try {
      item.telefon = (await poslat(`${u.ikona} ${u.text}`, u.tlacitka)) ? 'odeslano' : 'nepripojeno';
    } catch (err) {
      item.telefon = 'chyba';
      console.warn('[upozornění] Telegram:', err instanceof Error ? err.message : err);
    }
  }
  s.log = [item, ...s.log].slice(0, LOG_MAX);
}

// ---------------------------------------------------------------- co hlídat

const dny = (n: number) => `${n} ${n === 1 ? 'den' : n < 5 ? 'dny' : 'dní'}`;

async function zkontrolovat(s: Store) {
  const tichy = !s.zaklad; // první běh: jen zapamatovat, co už existuje (žádná záplava starých věcí)
  const add = async (key: string, u: Omit<Upozorneni, 'id' | 'at' | 'precteno' | 'telefon'>, opts?: { tichoZahodit?: boolean }) => {
    if (tichy) s.odeslano[key] ??= Date.now();
    else await oznamit(s, key, u, opts);
  };

  // pošta: nepřečtené „reagovat“ (jen nedávné)
  for (const z of megaZpravy()) {
    if (Date.now() - Date.parse(z.datum) > 3 * 86_400_000) continue;
    await add(`posta:${z.id}`, {
      kat: 'posta',
      ikona: '🔴',
      agent: 'postak',
      text: `E-mail k vyřízení: ${z.od} – „${z.predmet}“${z.duvod ? `\n💡 ${z.duvod}` : ''}`,
      tlacitka: [{ text: '✓ Přečteno', akce: `precteno:${z.id}` }],
    });
  }

  // Kasa
  const v = await kasaView().catch(() => null);
  if (v) {
    for (const f of v.faktury.filter((x) => x.stav === 'ceka' && x.dni !== null)) {
      const castka = f.mena === 'CZK' ? czk(f.castka) : `${f.castka} ${f.mena}`;
      if (f.smer === 'vydana' && f.dni! < 0) {
        await add(`vyd-po:${f.id}:${Math.floor(-f.dni! / 7)}`, {
          kat: 'faktury',
          ikona: '💰',
          agent: 'kasa',
          text: `${f.zakaznik} ti dluží ${castka} – faktura ${f.cislo || ''} je ${dny(-f.dni!)} po splatnosti.`,
          tlacitka: [
            { text: '✉️ Připravit upomínku', akce: `upominka:${f.id}` },
            { text: '✓ Zaplaceno', akce: `zaplaceno:${f.id}` },
          ],
        });
      }
      if (f.smer === 'prijata') {
        const when = f.dni! < 0 ? `je ${dny(-f.dni!)} po splatnosti` : f.dni === 0 ? 'je splatná dnes' : f.dni! <= 3 ? `je splatná za ${dny(f.dni!)}` : null;
        if (!when) continue;
        const key = f.dni! < 0 ? `prij-po:${f.id}:${Math.floor(-f.dni! / 3)}` : f.dni === 0 ? `prij-dnes:${f.id}` : `prij-brzy:${f.id}`;
        await add(key, {
          kat: 'faktury',
          ikona: '💳',
          agent: 'kasa',
          text: `Zaplatit: ${f.zakaznik} ${castka} – ${when}.${f.cisloUctu ? `\nÚčet ${f.cisloUctu}${f.vs ? `, VS ${f.vs}` : ''}` : ''}`,
          tlacitka: [{ text: '✓ Zaplaceno', akce: `zaplaceno:${f.id}` }],
        });
      }
    }
    // pravidelné platby a předplatná: den předem (a v den splatnosti, když městečko včera neběželo)
    for (const p of v.platby.filter((x) => x.dni === 0 || x.dni === 1)) {
      await add(`platba:${p.id}:${p.dalsi}`, {
        kat: 'platby',
        ikona: '🔁',
        agent: 'kasa',
        text: `${p.dni === 1 ? 'Zítra' : 'Dnes'} se platí: ${p.nazev} ${czk(p.castka)} (${UCTY[p.ucet].toLowerCase()} účet, ${p.kategorie}).`,
        tlacitka: [{ text: '✓ Zapsat výdaj', akce: `platba:${p.id}:${p.dalsi}` }],
      });
    }
    for (const r of v.keKontrole) {
      await add(`kontrola:${r.id}`, {
        kat: 'faktury',
        ikona: '🧾',
        agent: 'kasa',
        text: `Pošťák přinesl fakturu ke kontrole: ${r.navrh?.zakaznik.nazev || r.soubor.name}${r.navrh?.castka ? ` (${czk(r.navrh.castka)})` : ''}. Potvrdíš ji v Kase.`,
      });
    }
  }

  // kalendář: co začíná do 15 minut
  if ((await googleStatus().catch(() => null))?.connected) {
    const now = new Date();
    const local = (d: Date) => d.toLocaleString('sv-SE', { timeZone: 'Europe/Prague' }).replace(' ', 'T').slice(0, 16);
    const from = local(now);
    const to = local(new Date(now.getTime() + 15 * 60_000));
    for (const e of (await agenda(1).catch(() => [])).filter((x) => !x.allDay && x.start > from && x.start <= to)) {
      const min = Math.max(1, Math.round((Date.parse(`${e.start}:00`) - Date.parse(`${from}:00`)) / 60_000));
      await add(
        `kal:${e.id}:${e.start}`,
        { kat: 'kalendar', ikona: '⏰', agent: 'chronos', text: `Za ${min} min: ${e.summary} (${e.start.slice(11)})${e.location ? ` · ${e.location}` : ''}` },
        { tichoZahodit: true },
      );
    }
  }

  // Bit: chyby v městečku (každá jednou, dokud trvá)
  const rep = await getReport().catch(() => null);
  if (rep) {
    const errs = rep.checks.filter((c) => c.state === 'error');
    for (const c of errs) await add(`bit:${c.id}`, { kat: 'mesto', ikona: '🔧', agent: 'bit', text: `${c.name}: ${c.detail}${c.hint ? `\n${c.hint}` : ''}` });
    // vyřešené chyby zapomenout – když se vrátí, upozorní znovu
    for (const k of Object.keys(s.odeslano)) if (k.startsWith('bit:') && !errs.some((c) => `bit:${c.id}` === k)) delete s.odeslano[k];
  }

  // konec tichých hodin → jedno ranní shrnutí
  if (!jeTicho(s.nastaveni) && s.fronta.length) {
    const text = `🌅 Během noci:\n${s.fronta.slice(0, 15).map((t) => `• ${t}`).join('\n')}${s.fronta.length > 15 ? `\n…a ${s.fronta.length - 15} dalších` : ''}`;
    try {
      if (await poslat(text)) s.fronta = [];
    } catch {
      // zkusí to příště
    }
  }

  // úklid: klíče starší než 60 dní
  for (const [k, t] of Object.entries(s.odeslano)) if (Date.now() - t > 60 * 86_400_000) delete s.odeslano[k];
  s.zaklad = true;
}

/** Okamžité upozornění zvenku (např. Bitova dílna dokončila úkol). Každý klíč jen jednou. */
export async function oznamitHned(key: string, u: Omit<Upozorneni, 'id' | 'at' | 'precteno' | 'telefon'>) {
  const s = await load();
  await oznamit(s, key, u);
  await save();
}

let running = false;
export async function tick() {
  if (running) return;
  running = true;
  try {
    const s = await load();
    await zkontrolovat(s);
    await save();
  } catch (err) {
    console.warn('[upozornění]', err instanceof Error ? err.message : err);
  } finally {
    running = false;
  }
}

// ---------------------------------------------------------------- tlačítka (Telegram i centrum upozornění)

/** Provede akci z tlačítka u upozornění a vrátí krátkou odpověď pro uživatele. */
export async function provestAkci(a: string): Promise<string> {
  const [cmd, id, termin] = a.split(':');
  if (cmd === 'upominka') {
    const o = await pripravitUpominku(id);
    return `✉️ Upomínka pro ${o.komu} je připravená u Pošťáka (K odeslání). Zkontroluj ji a odešli v městečku.`;
  }
  if (cmd === 'zaplaceno') {
    const f = await updateInvoice(id, { stav: 'zaplaceno' });
    return `✓ Faktura ${f.cislo || ''} je zapsaná jako zaplacená.`;
  }
  if (cmd === 'platba') {
    const r = await zapsatPlatbu(id, { termin });
    return `✓ ${r.platba.nazev} −${czk(r.platba.castka)} je zapsaná jako výdaj (${UCTY[r.platba.ucet].toLowerCase()} účet).`;
  }
  if (cmd === 'dilna') {
    const { spustitNavrh } = await import('./dilna.ts');
    await spustitNavrh(id);
    return '🛠️ Claude Code se pustil do práce. Až bude hotovo, dám vědět – nasadíš to v Bitově dílně.';
  }
  if (cmd === 'dilnazahodit') {
    const { zahodit } = await import('./dilna.ts');
    await zahodit(id);
    return '🗑️ Návrh je zahozený.';
  }
  if (cmd === 'precteno') {
    await oznacitPrectene(a.slice('precteno:'.length));
    return '✓ Označeno jako přečtené.';
  }
  return 'Tohle tlačítko už neplatí.';
}

// ---------------------------------------------------------------- Telegram: odpovědi a tlačítka

onTelegram({
  async zprava(text) {
    const ac = new AbortController();
    const reply = await chatWithAgent('ondik', text, {
      onText() {},
      signal: ac.signal,
      extraContext: 'Uživatel ti teď píše z Telegramu na telefonu. Odpovídej krátce a prostým textem – bez Markdownu (žádné **tučné**, nadpisy ani tabulky).',
    });
    return reply.trim() || '(Ondik neodpověděl textem)';
  },
  akce: provestAkci,
  async stav() {
    const [v, mail] = await Promise.all([kasaView().catch(() => null), Promise.resolve(megaZpravy())]);
    const parts = [v ? kasaHead(v) : 'Kasa: nedostupná.', `Pošta: ${mail.length ? `${mail.length}× k vyřízení` : 'nic k vyřízení'}.`];
    if ((await googleStatus().catch(() => null))?.connected) {
      const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Prague' });
      const ev = (await agenda(1).catch(() => [])).filter((e) => e.start.startsWith(today)).slice(0, 5);
      parts.push(`Dnes: ${ev.length ? ev.map((e) => `${e.allDay ? 'celý den' : e.start.slice(11)} ${e.summary}`).join('; ') : 'nic v kalendáři'}.`);
    }
    return parts.join('\n\n');
  },
});

// ---------------------------------------------------------------- API pro městečko

export async function upozorneniStav() {
  const s = await load();
  return { log: s.log, nastaveni: s.nastaveni, neprectene: s.log.filter((u) => !u.precteno).length, kategorie: KATEGORIE };
}

export async function precist(id?: string) {
  const s = await load();
  for (const u of s.log) if (!id || u.id === id) u.precteno = true;
  await save();
}

export async function nastavit(input: Partial<Nastaveni>) {
  const s = await load();
  if (input.kategorie) for (const k of Object.keys(KATEGORIE) as Kategorie[]) if (typeof input.kategorie[k] === 'boolean') s.nastaveni.kategorie[k] = input.kategorie[k];
  if (input.ticho === null) s.nastaveni.ticho = null;
  else if (input.ticho && /^\d\d:\d\d$/.test(input.ticho.od) && /^\d\d:\d\d$/.test(input.ticho.do)) s.nastaveni.ticho = { od: input.ticho.od, do: input.ticho.do };
  await save();
  return s.nastaveni;
}

export async function zkusebni(): Promise<boolean> {
  return poslat('🔔 Zkušební upozornění z OndiVerse – funguje to! 🎉');
}

export function startUpozorneni() {
  startTelegram();
  setTimeout(() => void tick(), 90_000).unref();
  setInterval(() => void tick(), 2 * 60_000).unref();
}
