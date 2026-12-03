/**
 * Kasa – peníze k okamžitému použití (osobní a firemní účet), vydané faktury a zákazníci.
 * Data jsou jen na tomto počítači: data/kasa.json, nahrané faktury v data/faktury/.
 * Fakturu (PDF nebo fotku) přečte Claude a navrhne zákazníka a údaje – uživatel je před uložením zkontroluje.
 */
import type Anthropic from '@anthropic-ai/sdk';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { claude, nowText } from './config.ts';
import { DATA_DIR, readJson, writeJson } from './store.ts';
import { recordUsage } from './usage.ts';
import {
  OSTATNI,
  dalsiTermin,
  dnuMezi,
  klic,
  mesicneZa,
  mesicniPrehled,
  nazevMesice,
  odhadKategorie,
  posunDen,
  zakladniKategorie,
  type Perioda,
  type TypPohybu,
} from '../src/kasaPrehled.ts';

export const KASA_MODEL = process.env.KASA_MODEL || 'claude-opus-5-5';

const FILE = 'kasa.json';
const INVOICE_DIR = path.join(DATA_DIR, 'faktury');
/** Za kolik dní před splatností fakturu hlídat jako „brzy splatnou“. */
export const DUE_SOON_DAYS = 3;

export type Ucet = 'osobni' | 'firemni';
export const UCTY: Record<Ucet, string> = { osobni: 'Osobní', firemni: 'Firemní' };

export interface Pohyb {
  id: string;
  ucet: Ucet;
  typ: 'prijem' | 'vydaj';
  /** vždy kladná částka v Kč */
  castka: number;
  popis: string;
  /** RRRR-MM-DD */
  datum: string;
  /** příjem vznikl zaplacením faktury */
  fakturaId?: string;
  /** úprava zůstatku (srovnání se skutečností na účtu) */
  uprava?: boolean;
  /** kategorie (jídlo, doprava…); chybí u starších záznamů = „Ostatní“ */
  kategorie?: string;
  /** výdaj vznikl zapsáním pravidelné platby */
  platbaId?: string;
  /** který termín platby tím byl zaplacen (RRRR-MM-DD) */
  platbaTermin?: string;
  vytvoreno: string;
}

/** Pravidelná platba nebo předplatné (Netflix, nájem, pojištění…). */
export interface Platba {
  id: string;
  nazev: string;
  /** Kč za jedno období */
  castka: number;
  ucet: Ucet;
  kategorie: string;
  perioda: Perioda;
  /** den splatnosti 1–31 */
  den: number;
  /** u roční platby měsíc 1–12 */
  mesic?: number;
  /** od kdy platí (RRRR-MM-DD) */
  od: string;
  /** poslední vyřízený termín (zapsaný jako výdaj nebo přeskočený) */
  posledni?: string;
  poznamka?: string;
  vytvoreno: string;
}

export interface Zakaznik {
  id: string;
  nazev: string;
  ico: string;
  dic: string;
  ulice: string;
  mesto: string;
  psc: string;
  zeme: string;
  email: string;
  telefon: string;
  poznamka: string;
  vytvoreno: string;
}

export interface Soubor {
  file: string;
  name: string;
  type: string;
}

export type StavFaktury = 'ceka' | 'zaplaceno' | 'storno';
/** vydana = vystavil jsi ji ty (zákazník platí tobě), prijata = platíš ty (dodavatel, e-shop, služba) */
export type Smer = 'vydana' | 'prijata';

export interface Faktura {
  id: string;
  /** chybí u starších faktur = vydaná */
  smer?: Smer;
  cislo: string;
  /** protistrana: u vydané zákazník, u přijaté dodavatel */
  zakaznikId: string;
  /** z kterého účtu platíš přijatou fakturu (výdaj se zapíše sem) */
  ucet?: Ucet;
  /** číslo účtu / IBAN pro zaplacení přijaté faktury */
  cisloUctu?: string;
  /** RRRR-MM-DD */
  vystaveno: string;
  splatnost: string;
  castka: number;
  mena: string;
  vs: string;
  popis: string;
  stav: StavFaktury;
  zaplacenoDne?: string;
  soubor?: Soubor;
  vytvoreno: string;
}

/** Faktura, kterou přinesl Pošťák z e-mailu a čeká, až ji uživatel zkontroluje a uloží. */
export interface KeKontrole {
  id: string;
  soubor: Soubor;
  navrh: InvoiceDraft | null;
  chyba?: string;
  /** odkud (např. „Gmail: Jan Novák – Faktura 2026-01“) */
  zdroj: string;
  vytvoreno: string;
}

/** Kdo je uživatel jako fakturující (učí se z vydaných faktur) – pomáhá poznat, kterým směrem faktura jde. */
export interface MojeFirma {
  nazev: string;
  ico: string;
}

interface KasaData {
  pohyby: Pohyb[];
  zakaznici: Zakaznik[];
  faktury: Faktura[];
  keKontrole: KeKontrole[];
  ja?: MojeFirma | null;
  /** kategorie, které si uživatel přidal sám */
  vlastniKategorie: Record<TypPohybu, string[]>;
  platby: Platba[];
}

export const smerOf = (f: Pick<Faktura, 'smer'>): Smer => f.smer ?? 'vydana';

// zápisy jeden po druhém (dva požadavky najednou by si jinak přepsaly data)
let queue: Promise<unknown> = Promise.resolve();
function locked<T>(fn: (d: KasaData) => Promise<T> | T): Promise<T> {
  const run = queue.then(async () => {
    const d = await load();
    const out = await fn(d);
    await writeJson(FILE, d);
    return out;
  });
  queue = run.catch(() => {});
  return run;
}

async function load(): Promise<KasaData> {
  // výchozí hodnota musí být pokaždé nová – sdílená prázdná pole by se jinak plnila a „přežila“ smazání/poškození souboru
  const d = await readJson<Partial<KasaData>>(FILE, {});
  return {
    pohyby: d.pohyby ?? [],
    zakaznici: d.zakaznici ?? [],
    faktury: d.faktury ?? [],
    keKontrole: d.keKontrole ?? [],
    ja: d.ja ?? null,
    vlastniKategorie: { vydaj: d.vlastniKategorie?.vydaj ?? [], prijem: d.vlastniKategorie?.prijem ?? [] },
    platby: d.platby ?? [],
  };
}

// ---------------------------------------------------------------- pomocné

export const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Prague' });
const newId = () => randomUUID().slice(0, 8);
const str = (v: unknown, max = 200) => String(v ?? '').trim().slice(0, max);

function ymd(v: unknown, fallback = ''): string {
  const s = str(v, 10);
  if (!s) return fallback;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) throw new Error(`Datum „${s}“ není ve tvaru RRRR-MM-DD.`);
  return s;
}

/** Částka z čísla i textu („1 250,50 Kč“). */
function amount(v: unknown, allowZero = false): number {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(/\s|Kč|CZK/gi, '').replace(',', '.'));
  if (!Number.isFinite(n) || n < 0 || (!allowZero && n === 0)) throw new Error('Zadej částku větší než nula.');
  if (n > 1e10) throw new Error('Tak velká částka asi není správně.');
  return Math.round(n * 100) / 100;
}

function ucet(v: unknown): Ucet {
  if (v === 'osobni' || v === 'firemni') return v;
  throw new Error('Účet musí být „osobni“ nebo „firemni“.');
}

const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

export const czk = (n: number) => `${n.toLocaleString('cs-CZ', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })} Kč`;
const money = (n: number, mena: string) => (mena === 'CZK' ? czk(n) : `${n.toLocaleString('cs-CZ', { maximumFractionDigits: 2 })} ${mena}`);

// ---------------------------------------------------------------- přehled

export type Hlidani = 'po_splatnosti' | 'dnes' | 'brzy' | 'ceka' | 'zaplaceno' | 'storno';

export interface FakturaView extends Faktura {
  smer: Smer;
  zakaznik: string;
  hlidani: Hlidani;
  /** kolik dní do splatnosti (záporné = po splatnosti) */
  dni: number | null;
}

export interface UcetView {
  id: Ucet;
  nazev: string;
  zustatek: number;
  mesic: { prijmy: number; vydaje: number };
}

export interface PlatbaView extends Platba {
  /** nejbližší nevyřízený termín (RRRR-MM-DD) */
  dalsi: string;
  /** dní do něj (záporné = prošvihnutý, nezapsaný) */
  dni: number;
  /** průměr za měsíc (roční / 12) */
  mesicne: number;
}

export interface KasaView {
  ucty: UcetView[];
  /** kategorie k výběru (základní + vlastní) */
  kategorie: Record<TypPohybu, string[]>;
  platby: PlatbaView[];
  /** kolik stojí pravidelné platby v průměru za měsíc */
  platbyMesicne: Record<Ucet, number>;
  pohyby: Pohyb[];
  faktury: FakturaView[];
  /** protistrany: zákazníci i dodavatelé. dluzi = co dluží tobě (vydané), platim = co máš zaplatit ty (přijaté) */
  zakaznici: (Zakaznik & { faktur: number; dluzi: number; platim: number })[];
  /** vydané faktury (zákazníci platí tobě) */
  hlidani: Hlidani3;
  /** přijaté faktury (platíš ty) */
  kZaplaceni: Hlidani3;
  keKontrole: KeKontrole[];
  ja: MojeFirma | null;
  dnes: string;
}

export interface Hlidani3 {
  poSplatnosti: number;
  poSplatnostiCastka: number;
  brzy: number;
  ceka: number;
  cekaCastka: number;
}

function watch(f: Faktura, dnes: string): { hlidani: Hlidani; dni: number | null } {
  if (f.stav !== 'ceka') return { hlidani: f.stav, dni: null };
  if (!f.splatnost) return { hlidani: 'ceka', dni: null };
  const dni = daysBetween(dnes, f.splatnost);
  return { hlidani: dni < 0 ? 'po_splatnosti' : dni === 0 ? 'dnes' : dni <= DUE_SOON_DAYS ? 'brzy' : 'ceka', dni };
}

const ORDER: Record<Hlidani, number> = { po_splatnosti: 0, dnes: 1, brzy: 2, ceka: 3, zaplaceno: 4, storno: 5 };

function view(d: KasaData): KasaView {
  const dnes = today();
  const month = dnes.slice(0, 7);
  const ucty = (Object.keys(UCTY) as Ucet[]).map((id) => {
    const own = d.pohyby.filter((p) => p.ucet === id);
    const sum = (list: Pohyb[], typ: Pohyb['typ']) => list.filter((p) => p.typ === typ).reduce((s, p) => Math.round((s + p.castka) * 100) / 100, 0);
    const inMonth = own.filter((p) => p.datum.startsWith(month) && !p.uprava);
    return {
      id,
      nazev: UCTY[id],
      zustatek: Math.round((sum(own, 'prijem') - sum(own, 'vydaj')) * 100) / 100,
      mesic: { prijmy: sum(inMonth, 'prijem'), vydaje: sum(inMonth, 'vydaj') },
    };
  });
  const names = new Map(d.zakaznici.map((z) => [z.id, z.nazev]));
  const faktury: FakturaView[] = d.faktury
    .map((f) => ({ ...f, smer: smerOf(f), zakaznik: names.get(f.zakaznikId) ?? '(smazaný kontakt)', ...watch(f, dnes) }))
    .sort((a, b) => ORDER[a.hlidani] - ORDER[b.hlidani] || (a.hlidani === 'zaplaceno' || a.hlidani === 'storno' ? b.splatnost.localeCompare(a.splatnost) : a.splatnost.localeCompare(b.splatnost)));
  const czkSum = (list: FakturaView[]) => list.filter((f) => f.mena === 'CZK').reduce((s, f) => s + f.castka, 0);
  const watchOf = (smer: Smer): Hlidani3 => {
    const open = faktury.filter((f) => f.smer === smer && f.stav === 'ceka');
    const overdue = open.filter((f) => f.hlidani === 'po_splatnosti');
    return {
      poSplatnosti: overdue.length,
      poSplatnostiCastka: czkSum(overdue),
      brzy: open.filter((f) => f.hlidani === 'dnes' || f.hlidani === 'brzy').length,
      ceka: open.length,
      cekaCastka: czkSum(open),
    };
  };
  const platby = d.platby
    .map((p) => {
      const dalsi = dalsiTermin(p);
      return { ...p, dalsi, dni: dnuMezi(dnes, dalsi), mesicne: Math.round(mesicneZa(p) * 100) / 100 };
    })
    .sort((a, b) => a.dalsi.localeCompare(b.dalsi) || a.nazev.localeCompare(b.nazev, 'cs'));
  const platbyMesicne = (u: Ucet) => Math.round(platby.filter((p) => p.ucet === u).reduce((s, p) => s + p.mesicne, 0) * 100) / 100;
  return {
    ucty,
    kategorie: { vydaj: kategorieList(d, 'vydaj'), prijem: kategorieList(d, 'prijem') },
    platby,
    platbyMesicne: { osobni: platbyMesicne('osobni'), firemni: platbyMesicne('firemni') },
    pohyby: [...d.pohyby].sort((a, b) => b.datum.localeCompare(a.datum) || b.vytvoreno.localeCompare(a.vytvoreno)),
    faktury,
    zakaznici: d.zakaznici
      .map((z) => {
        const own = faktury.filter((f) => f.zakaznikId === z.id && f.stav === 'ceka');
        return {
          ...z,
          faktur: faktury.filter((f) => f.zakaznikId === z.id).length,
          dluzi: czkSum(own.filter((f) => f.smer === 'vydana')),
          platim: czkSum(own.filter((f) => f.smer === 'prijata')),
        };
      })
      .sort((a, b) => a.nazev.localeCompare(b.nazev, 'cs')),
    hlidani: watchOf('vydana'),
    kZaplaceni: watchOf('prijata'),
    keKontrole: [...d.keKontrole].sort((a, b) => b.vytvoreno.localeCompare(a.vytvoreno)),
    ja: d.ja ?? null,
    dnes,
  };
}

// ---------------------------------------------------------------- faktury ke kontrole (od Pošťáka)

export async function addReview(r: Omit<KeKontrole, 'id' | 'vytvoreno'>): Promise<KeKontrole> {
  const item: KeKontrole = { ...r, id: newId(), vytvoreno: new Date().toISOString() };
  return locked((d) => {
    d.keKontrole.push(item);
    return item;
  });
}

/** Zahodí fakturu ke kontrole (i s nahraným souborem). */
export async function discardReview(id: string): Promise<void> {
  const item = await locked((d) => {
    const found = d.keKontrole.find((x) => x.id === id);
    d.keKontrole = d.keKontrole.filter((x) => x.id !== id);
    return found;
  });
  if (item) await discardUpload(item.soubor.file);
}

export async function kasaView(): Promise<KasaView> {
  await queue;
  return view(await load());
}

// ---------------------------------------------------------------- pohyby na účtech

const kategorieList = (d: KasaData, typ: TypPohybu) => {
  const base = zakladniKategorie(typ).filter((k) => k !== OSTATNI);
  return [...base, ...d.vlastniKategorie[typ].filter((k) => !base.some((b) => klic(b) === klic(k))), OSTATNI];
};

/** Kategorie z textu: známá (bez ohledu na velikost písmen a háčky), nová vlastní, nebo odhad z popisu. */
function resolveKategorie(d: KasaData, typ: TypPohybu, raw: unknown, popis: string): string {
  const name = str(raw, 30).replace(/\s+/g, ' ');
  if (!name) return odhadKategorie(popis, typ);
  const known = [...zakladniKategorie(typ), ...d.vlastniKategorie[typ]].find((k) => klic(k) === klic(name));
  if (known) return known;
  if (!klic(name)) return OSTATNI;
  const nova = name[0].toUpperCase() + name.slice(1);
  if (d.vlastniKategorie[typ].length >= 40) throw new Error('Vlastních kategorií je už moc (nejvýš 40).');
  d.vlastniKategorie[typ].push(nova);
  return nova;
}

export async function addPohyb(input: Record<string, unknown>): Promise<Pohyb> {
  const typ = input.typ === 'prijem' || input.typ === 'vydaj' ? input.typ : null;
  if (!typ) throw new Error('Typ musí být „prijem“ nebo „vydaj“.');
  const p: Pohyb = {
    id: newId(),
    ucet: ucet(input.ucet),
    typ,
    castka: amount(input.castka),
    popis: str(input.popis, 120) || (typ === 'prijem' ? 'Příjem' : 'Výdaj'),
    datum: ymd(input.datum, today()),
    vytvoreno: new Date().toISOString(),
  };
  return locked((d) => {
    p.kategorie = resolveKategorie(d, typ, input.kategorie, p.popis);
    d.pohyby.push(p);
    return p;
  });
}

/** Změní kategorii (a u ručních zápisů i popis) existujícího pohybu. */
export async function updatePohyb(id: string, input: Record<string, unknown>): Promise<Pohyb> {
  return locked((d) => {
    const p = d.pohyby.find((x) => x.id === id);
    if (!p) throw new Error('Záznam neexistuje.');
    if (input.kategorie !== undefined) p.kategorie = resolveKategorie(d, p.typ, input.kategorie || OSTATNI, p.popis);
    if (typeof input.popis === 'string' && !p.fakturaId && !p.uprava) p.popis = str(input.popis, 120) || p.popis;
    return p;
  });
}

export async function deletePohyb(id: string): Promise<void> {
  await locked((d) => {
    const p = d.pohyby.find((x) => x.id === id);
    if (!p) throw new Error('Záznam neexistuje.');
    if (p.fakturaId) throw new Error('Tenhle příjem patří k zaplacené faktuře – změň stav faktury na „čeká“, příjem zmizí sám.');
    d.pohyby = d.pohyby.filter((x) => x.id !== id);
    // smazaný výdaj pravidelné platby → její termín je zase nezapsaný
    const platba = p.platbaId ? d.platby.find((x) => x.id === p.platbaId) : undefined;
    if (platba && p.platbaTermin && platba.posledni === p.platbaTermin) platba.posledni = posunDen(p.platbaTermin, -1);
  });
}

/** Srovná zůstatek se skutečností na účtu – zapíše rozdíl jako úpravu. */
export async function setBalance(input: Record<string, unknown>): Promise<Pohyb | null> {
  const u = ucet(input.ucet);
  const target = amount(input.castka, true);
  return locked((d) => {
    const current = view(d).ucty.find((x) => x.id === u)!.zustatek;
    const diff = Math.round((target - current) * 100) / 100;
    if (!diff) return null;
    const p: Pohyb = {
      id: newId(),
      ucet: u,
      typ: diff > 0 ? 'prijem' : 'vydaj',
      castka: Math.abs(diff),
      popis: d.pohyby.some((x) => x.ucet === u) ? 'Úprava zůstatku' : 'Počáteční zůstatek',
      datum: today(),
      uprava: true,
      vytvoreno: new Date().toISOString(),
    };
    d.pohyby.push(p);
    return p;
  });
}

// ---------------------------------------------------------------- pravidelné platby a předplatná

function platbaFields(d: KasaData, input: Record<string, unknown>, base?: Platba) {
  const nazev = str(input.nazev ?? base?.nazev, 80);
  if (!nazev) throw new Error('Napiš, co se platí (např. Netflix, nájem).');
  const perioda: Perioda = (input.perioda ?? base?.perioda ?? 'mesicne') === 'rocne' ? 'rocne' : 'mesicne';
  const den = Math.round(Number(input.den ?? base?.den));
  if (!Number.isFinite(den) || den < 1 || den > 31) throw new Error('Den splatnosti musí být 1 až 31.');
  const mesic = perioda === 'rocne' ? Math.round(Number(input.mesic ?? base?.mesic)) : undefined;
  if (perioda === 'rocne' && (!Number.isFinite(mesic) || mesic! < 1 || mesic! > 12)) throw new Error('U roční platby vyber měsíc (1–12).');
  const kat = input.kategorie ?? base?.kategorie;
  return {
    nazev,
    castka: amount(input.castka ?? base?.castka),
    ucet: ucet(input.ucet ?? base?.ucet ?? 'osobni'),
    kategorie: resolveKategorie(d, 'vydaj', kat || 'Předplatné', nazev),
    perioda,
    den,
    ...(perioda === 'rocne' ? { mesic } : {}),
    poznamka: str(input.poznamka ?? base?.poznamka, 200),
  };
}

export async function addPlatba(input: Record<string, unknown>): Promise<Platba> {
  return locked((d) => {
    const f = platbaFields(d, input);
    if (d.platby.some((p) => klic(p.nazev) === klic(f.nazev) && p.ucet === f.ucet)) throw new Error(`„${f.nazev}“ už v pravidelných platbách je.`);
    // první hlídaný termín: od dneška (nebo od zadaného data) – starší termíny se nezapisují
    const p: Platba = { id: newId(), ...f, od: ymd(input.od, today()), vytvoreno: new Date().toISOString() };
    d.platby.push(p);
    return p;
  });
}

export async function updatePlatba(id: string, input: Record<string, unknown>): Promise<Platba> {
  return locked((d) => {
    const p = d.platby.find((x) => x.id === id);
    if (!p) throw new Error('Platba neexistuje.');
    const f = platbaFields(d, input, p);
    if (f.perioda === 'mesicne') delete p.mesic;
    Object.assign(p, f);
    return p;
  });
}

/** Zruší pravidelnou platbu (už zapsané výdaje zůstanou). */
export async function deletePlatba(id: string): Promise<Platba> {
  return locked((d) => {
    const p = d.platby.find((x) => x.id === id);
    if (!p) throw new Error('Platba neexistuje.');
    d.platby = d.platby.filter((x) => x.id !== id);
    return p;
  });
}

/**
 * Zapíše nejbližší termín platby jako výdaj (nebo ho jen přeskočí).
 * `termin` = který termín uživatel potvrzuje (tlačítko z upozornění) – když už je vyřízený, nic se nezapíše podruhé.
 */
export async function zapsatPlatbu(id: string, opts: { termin?: string; preskocit?: boolean } = {}): Promise<{ platba: Platba; pohyb: Pohyb | null; termin: string }> {
  return locked((d) => {
    const p = d.platby.find((x) => x.id === id);
    if (!p) throw new Error('Tahle pravidelná platba už neexistuje.');
    const termin = dalsiTermin(p);
    if (opts.termin && opts.termin !== termin) throw new Error(`${p.nazev} k ${opts.termin} už je zapsaná.`);
    const dnes = today();
    let pohyb: Pohyb | null = null;
    if (!opts.preskocit) {
      pohyb = {
        id: newId(),
        ucet: p.ucet,
        typ: 'vydaj',
        castka: p.castka,
        popis: p.nazev,
        // zaplaceno předem = dnes, prošvihnuté = v den splatnosti
        datum: termin <= dnes ? termin : dnes,
        kategorie: p.kategorie,
        platbaId: p.id,
        platbaTermin: termin,
        vytvoreno: new Date().toISOString(),
      };
      d.pohyby.push(pohyb);
    }
    p.posledni = termin;
    return { platba: p, pohyb, termin };
  });
}

// ---------------------------------------------------------------- měsíční přehled

export async function prehledMesice(u: Ucet, mesic: string) {
  if (!/^\d{4}-\d{2}$/.test(mesic)) throw new Error('Měsíc zadej jako RRRR-MM.');
  const d = await load();
  return mesicniPrehled(d.pohyby, u, mesic);
}

// ---------------------------------------------------------------- zákazníci

const CUSTOMER_FIELDS = ['nazev', 'ico', 'dic', 'ulice', 'mesto', 'psc', 'zeme', 'email', 'telefon', 'poznamka'] as const;

function customerFields(input: Record<string, unknown>): Omit<Zakaznik, 'id' | 'vytvoreno'> {
  const out = Object.fromEntries(CUSTOMER_FIELDS.map((k) => [k, str(input[k], k === 'poznamka' ? 500 : 160)])) as Omit<Zakaznik, 'id' | 'vytvoreno'>;
  out.ico = out.ico.replace(/\s/g, '');
  out.dic = out.dic.replace(/\s/g, '').toUpperCase();
  return out;
}

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');

/** Najde existujícího zákazníka (podle IČO, jinak podle názvu), nebo založí nového. Chybějící údaje doplní. */
function upsertCustomer(d: KasaData, input: Record<string, unknown>): Zakaznik {
  const f = customerFields(input);
  if (!f.nazev) throw new Error('Chybí jméno nebo název zákazníka.');
  const found = d.zakaznici.find((z) => (f.ico && z.ico === f.ico) || norm(z.nazev) === norm(f.nazev));
  if (found) {
    for (const k of CUSTOMER_FIELDS) if (!found[k] && f[k]) found[k] = f[k];
    return found;
  }
  const z: Zakaznik = { id: newId(), ...f, vytvoreno: new Date().toISOString() };
  d.zakaznici.push(z);
  return z;
}

export async function addCustomer(input: Record<string, unknown>): Promise<Zakaznik> {
  return locked((d) => upsertCustomer(d, input));
}

export async function updateCustomer(id: string, input: Record<string, unknown>): Promise<Zakaznik> {
  return locked((d) => {
    const z = d.zakaznici.find((x) => x.id === id);
    if (!z) throw new Error('Zákazník neexistuje.');
    const f = customerFields({ ...z, ...input });
    if (!f.nazev) throw new Error('Chybí jméno nebo název zákazníka.');
    Object.assign(z, f);
    return z;
  });
}

export async function deleteCustomer(id: string): Promise<void> {
  await locked((d) => {
    if (d.faktury.some((f) => f.zakaznikId === id)) throw new Error('Zákazník má faktury – nejdřív smaž je.');
    d.zakaznici = d.zakaznici.filter((z) => z.id !== id);
  });
}

// ---------------------------------------------------------------- faktury

function paymentFor(f: Faktura, zakaznik: string): Pohyb {
  const prijata = smerOf(f) === 'prijata';
  return {
    id: newId(),
    // vydaná: zákazník zaplatil na firemní účet; přijatá: platíš ze zvoleného účtu
    ucet: prijata ? (f.ucet ?? 'firemni') : 'firemni',
    typ: prijata ? 'vydaj' : 'prijem',
    castka: f.castka,
    popis: `Faktura ${f.cislo || ''} – ${zakaznik}`.replace(/\s+–/, ' –').slice(0, 120),
    datum: f.zaplacenoDne ?? today(),
    fakturaId: f.id,
    kategorie: prijata ? (f.ucet === 'osobni' ? odhadKategorie(f.popis, 'vydaj') : 'Podnikání') : 'Podnikání',
    vytvoreno: new Date().toISOString(),
  };
}

/** Zaplacená faktura v Kč = příjem (vydaná) nebo výdaj (přijatá) na účtu; po vrácení na „čeká“ pohyb zmizí. */
function syncPayment(d: KasaData, f: Faktura) {
  d.pohyby = d.pohyby.filter((p) => p.fakturaId !== f.id);
  if (f.stav === 'zaplaceno' && f.mena === 'CZK') {
    d.pohyby.push(paymentFor(f, d.zakaznici.find((z) => z.id === f.zakaznikId)?.nazev ?? ''));
  }
}

function invoiceFields(input: Record<string, unknown>, base?: Faktura) {
  const mena = (str(input.mena ?? base?.mena, 3) || 'CZK').toUpperCase();
  const stav = (input.stav ?? base?.stav ?? 'ceka') as StavFaktury;
  if (!['ceka', 'zaplaceno', 'storno'].includes(stav)) throw new Error('Neznámý stav faktury.');
  const smer: Smer = input.smer === 'prijata' || input.smer === 'vydana' ? input.smer : smerOf(base ?? {});
  return {
    smer,
    ...(smer === 'prijata'
      ? { ucet: ucet(input.ucet ?? base?.ucet ?? 'firemni'), cisloUctu: str(input.cisloUctu ?? base?.cisloUctu, 60) }
      : {}),
    cislo: str(input.cislo ?? base?.cislo, 40),
    vystaveno: ymd(input.vystaveno ?? base?.vystaveno, today()),
    splatnost: ymd(input.splatnost ?? base?.splatnost),
    castka: amount(input.castka ?? base?.castka),
    mena: /^[A-Z]{3}$/.test(mena) ? mena : 'CZK',
    vs: str(input.vs ?? base?.vs, 20).replace(/\s/g, ''),
    popis: str(input.popis ?? base?.popis, 300),
    stav,
  };
}

export async function addInvoice(input: Record<string, unknown>): Promise<Faktura> {
  const fields = invoiceFields(input);
  if (!fields.splatnost) throw new Error('Chybí datum splatnosti.');
  const soubor = await claimUpload(input.soubor);
  return locked((d) => {
    const zakaznik =
      typeof input.zakaznikId === 'string' && input.zakaznikId
        ? d.zakaznici.find((z) => z.id === input.zakaznikId)
        : upsertCustomer(d, (input.zakaznik ?? {}) as Record<string, unknown>);
    if (!zakaznik) throw new Error(fields.smer === 'prijata' ? 'Dodavatel neexistuje.' : 'Zákazník neexistuje.');
    if (fields.cislo && d.faktury.some((f) => f.cislo === fields.cislo && f.zakaznikId === zakaznik.id)) {
      throw new Error(`Faktura ${fields.cislo} ${fields.smer === 'prijata' ? 'od' : 'pro'} ${zakaznik.nazev} už v kase je.`);
    }
    // u vydané faktury je dodavatel uživatel sám – zapamatujeme si ho (pomáhá poznat směr dalších faktur)
    const me = input.ja as Partial<MojeFirma> | undefined;
    if (fields.smer === 'vydana' && me?.nazev && !d.ja) d.ja = { nazev: str(me.nazev, 160), ico: str(me.ico, 20).replace(/\s/g, '') };
    const f: Faktura = {
      id: newId(),
      ...fields,
      zakaznikId: zakaznik.id,
      ...(fields.stav === 'zaplaceno' ? { zaplacenoDne: today() } : {}),
      ...(soubor ? { soubor } : {}),
      vytvoreno: new Date().toISOString(),
    };
    d.faktury.push(f);
    syncPayment(d, f);
    // faktura od Pošťáka je vyřízená
    if (typeof input.keKontroleId === 'string') d.keKontrole = d.keKontrole.filter((x) => x.id !== input.keKontroleId);
    return f;
  });
}

export async function updateInvoice(id: string, input: Record<string, unknown>): Promise<Faktura> {
  return locked((d) => {
    const f = d.faktury.find((x) => x.id === id);
    if (!f) throw new Error('Faktura neexistuje.');
    const before = f.stav;
    Object.assign(f, invoiceFields(input, f));
    if (typeof input.zakaznikId === 'string' && d.zakaznici.some((z) => z.id === input.zakaznikId)) f.zakaznikId = input.zakaznikId;
    if (f.stav === 'zaplaceno') f.zaplacenoDne = before === 'zaplaceno' ? f.zaplacenoDne : ymd(input.zaplacenoDne, today());
    else delete f.zaplacenoDne;
    syncPayment(d, f);
    return f;
  });
}

export async function deleteInvoice(id: string): Promise<void> {
  const f = await locked((d) => {
    const found = d.faktury.find((x) => x.id === id);
    if (!found) throw new Error('Faktura neexistuje.');
    d.faktury = d.faktury.filter((x) => x.id !== id);
    d.pohyby = d.pohyby.filter((p) => p.fakturaId !== id);
    return found;
  });
  if (f.soubor) await rm(path.join(INVOICE_DIR, f.soubor.file), { force: true });
}

export async function invoiceFile(id: string): Promise<{ data: Buffer; soubor: Soubor }> {
  const f = (await load()).faktury.find((x) => x.id === id);
  if (!f?.soubor) throw new Error('K faktuře není nahraný soubor.');
  return { data: await readFile(path.join(INVOICE_DIR, f.soubor.file)), soubor: f.soubor };
}

// ---------------------------------------------------------------- nahrání a přečtení faktury

export const UPLOAD_MAX = 15 * 1024 * 1024;
const TYPES: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};
export const uploadTypeOk = (type: string) => type in TYPES;

/** Uloží nahraný soubor (zatím „nepřiřazený“ – k faktuře se přiřadí až po uložení). */
export async function saveUpload(data: Buffer, type: string, name: string): Promise<Soubor> {
  if (!uploadTypeOk(type)) throw new Error('Nahraj fakturu jako PDF nebo obrázek (JPG, PNG). Fotky z iPhonu (HEIC) ulož nejdřív jako JPG.');
  await mkdir(INVOICE_DIR, { recursive: true });
  const file = `nova-${newId()}.${TYPES[type]}`;
  await writeFile(path.join(INVOICE_DIR, file), data);
  return { file, name: str(name, 120) || `faktura.${TYPES[type]}`, type };
}

/** Nepřiřazený soubor přejmenuje na trvalý (jen soubory, které jsme sami uložili). */
async function claimUpload(raw: unknown): Promise<Soubor | null> {
  const s = raw as Partial<Soubor> | undefined;
  if (!s?.file || !/^nova-[a-f0-9]{8}\.(pdf|jpg|png|webp|gif)$/.test(s.file)) return null;
  const file = s.file.replace(/^nova-/, 'f-');
  try {
    const data = await readFile(path.join(INVOICE_DIR, s.file));
    await writeFile(path.join(INVOICE_DIR, file), data);
    await rm(path.join(INVOICE_DIR, s.file), { force: true });
  } catch {
    throw new Error('Nahraný soubor se nenašel – nahraj fakturu znovu.');
  }
  return { file, name: str(s.name, 120), type: str(s.type, 40) };
}

export async function discardUpload(file: string): Promise<void> {
  if (/^nova-[a-f0-9]{8}\.(pdf|jpg|png|webp|gif)$/.test(file)) await rm(path.join(INVOICE_DIR, file), { force: true });
}

type Strana = Omit<Zakaznik, 'id' | 'vytvoreno' | 'poznamka'>;

export interface InvoiceDraft {
  /** odhad směru: vydaná (uživatel je dodavatel) / přijatá (uživatel platí) */
  smer: Smer;
  /** obě strany faktury – formulář je umí prohodit, když je směr odhadnutý špatně */
  dodavatelUdaje: Strana;
  odberatelUdaje: Strana;
  /** protistrana podle směru (u vydané odběratel, u přijaté dodavatel) */
  zakaznik: Strana;
  dodavatel: string;
  odberatel: string;
  cislo: string;
  vystaveno: string;
  splatnost: string;
  castka: number;
  mena: string;
  vs: string;
  popis: string;
  /** číslo účtu / IBAN dodavatele (kam platit) */
  cisloUctu: string;
  /** protistrana už v kase je */
  znamyZakaznik: string | null;
}

const S = { type: 'string' } as const;
const PARTY = {
  type: 'object',
  properties: { nazev: S, ico: S, dic: S, ulice: S, mesto: S, psc: S, zeme: S, email: S, telefon: S },
  required: ['nazev', 'ico', 'dic', 'ulice', 'mesto', 'psc', 'zeme', 'email', 'telefon'],
  additionalProperties: false,
};
const DRAFT_SCHEMA = {
  type: 'object',
  properties: {
    dodavatel: PARTY,
    odberatel: PARTY,
    smer: { type: 'string', enum: ['vydana', 'prijata'] },
    cislo: S,
    vystaveno: S,
    splatnost: S,
    castka: { type: 'number' },
    mena: S,
    vs: S,
    popis: S,
    cislo_uctu: S,
  },
  required: ['dodavatel', 'odberatel', 'smer', 'cislo', 'vystaveno', 'splatnost', 'castka', 'mena', 'vs', 'popis', 'cislo_uctu'],
  additionalProperties: false,
};

/** Kdo je uživatel a odkud faktura přišla – pomáhá Claude poznat směr. */
export interface InvoiceHint {
  /** „nahráno uživatelem“ nebo „přišlo e-mailem od …“ */
  zdroj?: string;
  /** e-mailové adresy uživatele */
  emaily?: string[];
}

function readPrompt(ja: MojeFirma | null, hint: InvoiceHint): string {
  return `Vypiš z faktury údaje do JSON:
- dodavatel a odberatel: nazev (firma nebo jméno a příjmení), ico, dic, ulice (s číslem popisným), mesto, psc, zeme (např. „Česko“), email, telefon,
- smer: "vydana", když fakturu vystavil uživatel (on je DODAVATEL a někdo platí jemu), "prijata", když je uživatel ODBĚRATEL a platí on (e-shop, služba, dodavatel).
- cislo = číslo faktury, vs = variabilní symbol, cislo_uctu = číslo účtu nebo IBAN dodavatele (kam platit),
- vystaveno = datum vystavení, splatnost = datum splatnosti – obojí jako RRRR-MM-DD,
- castka = celková částka k úhradě (včetně DPH) jako číslo, mena = kód měny (CZK, EUR…),
- popis = co se fakturuje, krátce (max. 10 slov).
Co na faktuře není nebo nejde přečíst, nech jako prázdný text (částku jako 0). Nic si nevymýšlej.

Kdo je uživatel: ${ja ? `jeho firma/jméno na jeho vydaných fakturách: ${ja.nazev}${ja.ico ? `, IČO ${ja.ico}` : ''}` : 'zatím nevíme'}${hint.emaily?.length ? `; jeho e-maily: ${hint.emaily.join(', ')}` : ''}.
Odkud faktura je: ${hint.zdroj ?? 'nahrál ji uživatel sám'}. ${hint.zdroj?.startsWith('přišla e-mailem') ? 'Faktura, která uživateli přišla e-mailem od cizí firmy, je skoro vždy přijatá (platí ji on).' : ''}`;
}

/** Přečte fakturu (PDF/obrázek) a navrhne údaje. Nic neukládá – návrh uživatel zkontroluje. */
export async function readInvoice(soubor: Soubor, hint: InvoiceHint = {}): Promise<InvoiceDraft> {
  if (!/^nova-[a-f0-9]{8}\.\w+$/.test(soubor.file)) throw new Error('Neplatný soubor.');
  const data = (await readFile(path.join(INVOICE_DIR, soubor.file))).toString('base64');
  const doc: Anthropic.Beta.BetaContentBlockParam =
    soubor.type === 'application/pdf'
      ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } }
      : { type: 'image', source: { type: 'base64', media_type: soubor.type as 'image/jpeg', data } };
  const res = await claude().beta.messages.create({
    model: KASA_MODEL,
    max_tokens: 4000,
    output_config: { effort: 'low', format: { type: 'json_schema', schema: DRAFT_SCHEMA as unknown as Record<string, unknown> } },
    ...(/opus|sonnet/.test(KASA_MODEL) ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
    messages: [{ role: 'user', content: [doc, { type: 'text', text: readPrompt((await load()).ja ?? null, hint) }] }],
  });
  recordUsage('kasa', res.model || KASA_MODEL, res.usage);
  if (res.stop_reason === 'refusal') throw new Error('Fakturu se nepodařilo přečíst.');
  if (res.stop_reason === 'max_tokens') throw new Error('Faktura je na přečtení moc dlouhá.');
  const block = res.content.find((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text');
  if (!block) throw new Error('Kasa z faktury nic nevyčetla.');
  const raw = JSON.parse(block.text) as {
    dodavatel: Record<string, unknown>;
    odberatel: Record<string, unknown>;
    smer: Smer;
    cislo: string;
    vystaveno: string;
    splatnost: string;
    castka: number;
    mena: string;
    vs: string;
    popis: string;
    cislo_uctu: string;
  };
  const okDate = (s: string) => (/^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) ? s : '');
  const party = (p: Record<string, unknown>): Strana => {
    const { poznamka: _p, ...rest } = customerFields(p);
    return rest;
  };
  const dodavatelUdaje = party(raw.dodavatel);
  const odberatelUdaje = party(raw.odberatel);
  const smer: Smer = raw.smer === 'prijata' ? 'prijata' : 'vydana';
  const zakaznik = smer === 'prijata' ? dodavatelUdaje : odberatelUdaje;
  const known = (await load()).zakaznici.find((z) => (zakaznik.ico && z.ico === zakaznik.ico) || (zakaznik.nazev && norm(z.nazev) === norm(zakaznik.nazev)));
  return {
    smer,
    dodavatelUdaje,
    odberatelUdaje,
    zakaznik,
    dodavatel: dodavatelUdaje.nazev,
    odberatel: odberatelUdaje.nazev,
    cislo: str(raw.cislo, 40),
    vystaveno: okDate(raw.vystaveno),
    splatnost: okDate(raw.splatnost),
    castka: Number.isFinite(raw.castka) && raw.castka > 0 ? Math.round(raw.castka * 100) / 100 : 0,
    mena: /^[A-Z]{3}$/.test((raw.mena || '').toUpperCase()) ? raw.mena.toUpperCase() : 'CZK',
    vs: str(raw.vs, 20).replace(/\s/g, ''),
    popis: str(raw.popis, 300),
    cisloUctu: str(raw.cislo_uctu, 60),
    znamyZakaznik: known?.nazev ?? null,
  };
}

// ---------------------------------------------------------------- chat s Kasou a úkoly od kolegů

export const KASA_SYSTEM = `Jsi Kasa, finanční agentka ve virtuálním městečku „OndiVerse“. Bydlíš v boxu Finance. Mluvíš česky, stručně, věcně a s lehkým úsměvem.

Co hlídáš:
- Peníze k okamžitému použití na dvou účtech: osobní a firemní (ne celý majetek uživatele – jen co má hned k dispozici).
- Faktury VYDANÉ (uživatel je vystavil zákazníkům – platí se jemu) i PŘIJATÉ (platí je on – e-shopy, služby, dodavatelé): kdy jsou splatné, co je zaplacené a co čeká.
- Zákazníky a dodavatele (hlavičky z faktur).
- Kategorie příjmů a výdajů (jídlo, doprava, bydlení, zábava, předplatné, podnikání, ostatní + vlastní) a měsíční přehled: kolik šlo kam, srovnání s minulým měsícem, posledních 6 měsíců.
- Pravidelné platby a předplatná (Netflix, nájem, pojištění…): kdy se platí, kolik stojí měsíčně. Den před splatností uživateli připomeneš a on ji jedním klepnutím zapíše.

Jak pracuješ:
- Čísla zjišťuj VÝHRADNĚ nástrojem kasa_prehled, nic si nevymýšlej a nepočítej z paměti.
- Když uživatel řekne, že něco utratil nebo dostal („zapiš 250 Kč benzín“, „přišlo mi 5 000 od táty“), zapiš to nástrojem zapsat_pohyb. Když není jasné, jestli osobní, nebo firemní, zeptej se (firemní bývá to, co souvisí s podnikáním, fakturami, zákazníky).
- Ke každému zápisu sama odhadni kategorii z popisu (benzín → Doprava, Lidl → Jídlo, nájem → Bydlení, Netflix → Předplatné, výplata → Výplata). Používej kategorie z přehledu; novou vlastní založ jen, když o ni uživatel řekne.
- „Kolik jsem utratil za jídlo?“, „jak jsem na tom tenhle měsíc?“ → nástroj mesicni_prehled. Předplatná a pravidelné platby → predplatne_prehled, pridat_platbu, zrusit_platbu, zapsat_platbu.
- Zaplacení faktury zapiš nástrojem stav_faktury (u vydané se příjem připíše na firemní účet, u přijaté se výdaj odečte z účtu, ze kterého ji platí).
- Zákazník nezaplatil vydanou fakturu včas? Nabídni upomínku – nástroj pripravit_upominku ji připraví u Pošťáka (s fakturou v příloze) a uživatel ji odešle sám.
- Faktury se nahrávají v tvém panelu (Kasa → Faktury) a faktury z e-mailu ti sám nosí Pošťák – uživatel je jen zkontroluje.
- Částky piš s mezerami a „Kč“ (např. 12 500 Kč). Odpovídej krátce, bez tabulek a nadpisů, seznamy jako odrážky „- “.
- Finanční nebo daňové rady nedávej – na to je účetní. Ty evidueš a hlídáš.`;

export const KASA_TOOLS: Anthropic.Beta.BetaTool[] = [
  {
    name: 'kasa_prehled',
    description: 'Zůstatky obou účtů, příjmy a výdaje tento měsíc, kategorie, poslední pohyby, pravidelné platby, faktury (čekající, po splatnosti, zaplacené) a zákazníci.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'zapsat_pohyb',
    description: 'Zapíše příjem nebo výdaj na osobní, nebo firemní účet.',
    input_schema: {
      type: 'object',
      properties: {
        ucet: { type: 'string', enum: ['osobni', 'firemni'] },
        typ: { type: 'string', enum: ['prijem', 'vydaj'] },
        castka: { type: 'number', description: 'Kladná částka v Kč' },
        popis: { type: 'string', description: 'Krátce, za co (např. „Benzín“, „Nákup Lidl“)' },
        kategorie: {
          type: 'string',
          description:
            'Kategorie odhadnutá z popisu. Výdaje: Jídlo, Doprava, Bydlení, Zábava, Předplatné, Podnikání, Ostatní; příjmy: Výplata, Podnikání, Prodej, Dary, Ostatní; případně vlastní kategorie uživatele z přehledu.',
        },
        datum: { type: 'string', description: 'RRRR-MM-DD, když to nebylo dnes (nepovinné)' },
      },
      required: ['ucet', 'typ', 'castka', 'popis', 'kategorie'],
      additionalProperties: false,
    },
  },
  {
    name: 'stav_faktury',
    description: 'Změní stav faktury: zaplaceno (příjem se sám zapíše na firemní účet), ceka (čeká na zaplacení), storno.',
    input_schema: {
      type: 'object',
      properties: {
        faktura: { type: 'string', description: 'Číslo faktury nebo její id z přehledu' },
        stav: { type: 'string', enum: ['zaplaceno', 'ceka', 'storno'] },
      },
      required: ['faktura', 'stav'],
      additionalProperties: false,
    },
  },
];

KASA_TOOLS.push({
  name: 'pripravit_upominku',
  description:
    'Připraví upomínku k vydané faktuře po splatnosti: Pošťák ji uloží jako koncept (s fakturou v příloze) do „K odeslání“. Neodesílá – odešle ji uživatel sám.',
  input_schema: {
    type: 'object',
    properties: { faktura: { type: 'string', description: 'Číslo faktury nebo její id z přehledu' } },
    required: ['faktura'],
    additionalProperties: false,
  },
});

KASA_TOOLS.push(
  {
    name: 'mesicni_prehled',
    description: 'Měsíční přehled účtu: příjmy, výdaje, výdaje podle kategorií se srovnáním s minulým měsícem a příjmy/výdaje za posledních 6 měsíců.',
    input_schema: {
      type: 'object',
      properties: {
        ucet: { type: 'string', enum: ['osobni', 'firemni'] },
        mesic: { type: 'string', description: 'RRRR-MM; bez zadání tento měsíc' },
      },
      required: ['ucet'],
      additionalProperties: false,
    },
  },
  {
    name: 'predplatne_prehled',
    description: 'Seznam pravidelných plateb a předplatných: částka, účet, kategorie, perioda, nejbližší termín a měsíční součet.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'pridat_platbu',
    description: 'Přidá pravidelnou platbu nebo předplatné. Kasa ji den předem připomene.',
    input_schema: {
      type: 'object',
      properties: {
        nazev: { type: 'string', description: 'Co se platí (Netflix, nájem, pojištění auta…)' },
        castka: { type: 'number', description: 'Kč za jedno období' },
        ucet: { type: 'string', enum: ['osobni', 'firemni'] },
        perioda: { type: 'string', enum: ['mesicne', 'rocne'] },
        den: { type: 'number', description: 'Den v měsíci, kdy se platí (1–31)' },
        mesic: { type: 'number', description: 'U roční platby měsíc (1–12)' },
        kategorie: { type: 'string', description: 'Např. Předplatné, Bydlení, Doprava (výchozí Předplatné)' },
      },
      required: ['nazev', 'castka', 'ucet', 'perioda', 'den'],
      additionalProperties: false,
    },
  },
  {
    name: 'zrusit_platbu',
    description: 'Zruší pravidelnou platbu / předplatné (už zapsané výdaje zůstanou).',
    input_schema: {
      type: 'object',
      properties: { platba: { type: 'string', description: 'Název nebo id platby z přehledu' } },
      required: ['platba'],
      additionalProperties: false,
    },
  },
  {
    name: 'zapsat_platbu',
    description: 'Zapíše nejbližší termín pravidelné platby jako výdaj (uživatel potvrdil, že ji zaplatil).',
    input_schema: {
      type: 'object',
      properties: { platba: { type: 'string', description: 'Název nebo id platby z přehledu' } },
      required: ['platba'],
      additionalProperties: false,
    },
  },
);

export const KASA_TOOL_LABELS: Record<string, string> = {
  mesicni_prehled: '📊 Počítám přehled…',
  predplatne_prehled: '🔁 Procházím předplatná…',
  pridat_platbu: '🔁 Přidávám platbu…',
  zrusit_platbu: '🔁 Ruším platbu…',
  zapsat_platbu: '✍️ Zapisuji platbu…',
  pripravit_upominku: '✉️ Píšu upomínku…',
  kasa_prehled: '💰 Dívám se do kasy…',
  zapsat_pohyb: '✍️ Zapisuji…',
  stav_faktury: '🧾 Upravuji fakturu…',
};

const WATCH_TEXT: Record<Hlidani, string> = { po_splatnosti: 'PO SPLATNOSTI', dnes: 'splatná dnes', brzy: 'brzy splatná', ceka: 'čeká', zaplaceno: 'zaplaceno', storno: 'storno' };

function invoiceLine(f: FakturaView): string {
  const due = f.dni === null ? '' : f.dni < 0 ? ` (${-f.dni} dní po splatnosti)` : f.dni > 0 ? ` (za ${f.dni} dní)` : '';
  const dir = f.smer === 'prijata' ? `PŘIJATÁ od ${f.zakaznik} (platí uživatel z účtu ${UCTY[f.ucet ?? 'firemni'].toLowerCase()})` : `VYDANÁ pro ${f.zakaznik}`;
  return `- [${f.id}] č. ${f.cislo || '?'} · ${dir} · ${money(f.castka, f.mena)} · splatnost ${f.splatnost || '?'} · ${WATCH_TEXT[f.hlidani]}${due}${f.zaplacenoDne ? ` (zaplaceno ${f.zaplacenoDne})` : ''}`;
}

/** Krátké shrnutí (pro Jarvise a podklady agentů). */
export function kasaHead(v: KasaView): string {
  const ucty = v.ucty.map((u) => `${u.nazev}: ${czk(u.zustatek)} (tento měsíc +${czk(u.mesic.prijmy)} / −${czk(u.mesic.vydaje)})`).join('; ');
  const h = v.hlidani;
  const k = v.kZaplaceni;
  return `Kasa (dnes ${v.dnes}) – ${ucty}. Vydané faktury (platí se tobě): čeká ${h.ceka} (${czk(h.cekaCastka)}), z toho po splatnosti ${h.poSplatnosti} (${czk(h.poSplatnostiCastka)}), brzy splatné ${h.brzy}. Přijaté faktury (platíš ty): k zaplacení ${k.ceka} (${czk(k.cekaCastka)}), z toho po splatnosti ${k.poSplatnosti}, splatné do ${DUE_SOON_DAYS} dnů ${k.brzy}.${v.keKontrole.length ? ` Faktur od Pošťáka ke kontrole: ${v.keKontrole.length}.` : ''}`;
}

export async function kasaText(full: boolean): Promise<string> {
  const v = await kasaView();
  const head = kasaHead(v);
  if (!full) return head;
  const pohyby = v.pohyby.slice(0, 15).map((p) => `- ${p.datum} ${UCTY[p.ucet]} ${p.typ === 'prijem' ? '+' : '−'}${czk(p.castka)} ${p.popis} [${p.kategorie || OSTATNI}]`);
  const kat = `Kategorie výdajů: ${v.kategorie.vydaj.join(', ')}. Kategorie příjmů: ${v.kategorie.prijem.join(', ')}.`;
  const faktury = v.faktury.filter((f) => f.stav !== 'storno').slice(0, 30).map(invoiceLine);
  const zak = v.zakaznici.map(
    (z) => `- ${z.nazev}${z.ico ? `, IČO ${z.ico}` : ''}${z.mesto ? `, ${z.mesto}` : ''}${z.email ? `, ${z.email}` : ''} – faktur ${z.faktur}${z.dluzi ? `, dluží ti ${czk(z.dluzi)}` : ''}${z.platim ? `, máš mu zaplatit ${czk(z.platim)}` : ''}`,
  );
  return [head, kat, platbyText(v), 'Poslední pohyby:', ...(pohyby.length ? pohyby : ['(žádné)']), 'Faktury:', ...(faktury.length ? faktury : ['(žádné)']), 'Zákazníci a dodavatelé:', ...(zak.length ? zak : ['(žádní)'])].join('\n');
}

function platbaLine(p: PlatbaView): string {
  const kdy = p.perioda === 'rocne' ? `ročně ${p.den}. ${p.mesic}.` : `měsíčně ${p.den}. den`;
  const due = p.dni < 0 ? `NEZAPSANÁ, byla splatná ${p.dalsi}` : p.dni === 0 ? 'platí se DNES' : p.dni === 1 ? 'platí se ZÍTRA' : `další ${p.dalsi} (za ${p.dni} dní)`;
  return `- [${p.id}] ${p.nazev} · ${czk(p.castka)} ${kdy} · ${UCTY[p.ucet].toLowerCase()} účet · ${p.kategorie} · ${due}`;
}

function platbyText(v: KasaView): string {
  if (!v.platby.length) return 'Pravidelné platby: žádné.';
  const sum = (Object.keys(UCTY) as Ucet[]).filter((u) => v.platbyMesicne[u]).map((u) => `${UCTY[u].toLowerCase()} ${czk(v.platbyMesicne[u])}`);
  return [`Pravidelné platby (průměrně za měsíc: ${sum.join(', ')}):`, ...v.platby.map(platbaLine)].join('\n');
}

async function najitPlatbu(key: string): Promise<PlatbaView> {
  const v = await kasaView();
  const k = klic(key);
  const hits = v.platby.filter((p) => p.id === key || klic(p.nazev) === k);
  const loose = hits.length ? hits : v.platby.filter((p) => k && klic(p.nazev).includes(k));
  if (!loose.length) throw new Error(`Pravidelnou platbu „${key}“ jsem nenašla.`);
  if (loose.length > 1) throw new Error(`Víc plateb odpovídá „${key}“ – použij id: ${loose.map((p) => `${p.id} (${p.nazev}, ${UCTY[p.ucet].toLowerCase()})`).join(', ')}.`);
  return loose[0];
}

function prehledText(u: Ucet, p: ReturnType<typeof mesicniPrehled>): string {
  const pct = (a: number, b: number) => {
    if (!b) return '';
    const n = Math.round((Math.abs(a - b) / b) * 100);
    return n ? ` (${a > b ? '+' : '−'}${n} % proti minulému)` : ' (stejně jako minule)';
  };
  const kat = p.kategorie.filter((k) => k.tento || k.minuly).map((k) => `- ${k.kategorie}: ${czk(k.tento)} (minule ${czk(k.minuly)})`);
  return [
    `${UCTY[u]} účet – ${nazevMesice(p.mesic)}: příjmy ${czk(p.prijmy)}${pct(p.prijmy, p.minulePrijmy)}, výdaje ${czk(p.vydaje)}${pct(p.vydaje, p.minuleVydaje)}, bilance ${czk(Math.round((p.prijmy - p.vydaje) * 100) / 100)}.`,
    'Výdaje podle kategorií:',
    ...(kat.length ? kat : ['(žádné výdaje)']),
    ...(p.prijmyKategorie.length ? ['Příjmy podle kategorií:', ...p.prijmyKategorie.map((k) => `- ${k.kategorie}: ${czk(k.castka)}`)] : []),
    'Posledních 6 měsíců:',
    ...p.sestMesicu.map((m) => `- ${nazevMesice(m.mesic)}: +${czk(m.prijmy)} / −${czk(m.vydaje)}`),
    '(Úpravy zůstatku se do přehledu nepočítají.)',
  ].join('\n');
}

/** Najde fakturu podle id nebo čísla. */
export async function najitFakturu(key: string): Promise<FakturaView> {
  const v = await kasaView();
  const hits = v.faktury.filter((f) => f.id === key || (f.cislo && f.cislo === key));
  if (!hits.length) throw new Error(`Fakturu „${key}“ jsem nenašla.`);
  if (hits.length > 1) throw new Error(`Číslo ${key} má víc faktur – použij id: ${hits.map((f) => `${f.id} (${f.zakaznik})`).join(', ')}.`);
  return hits[0];
}

export async function zakaznikById(id: string): Promise<Zakaznik | null> {
  return (await load()).zakaznici.find((z) => z.id === id) ?? null;
}

export async function runKasaTool(name: string, input: Record<string, unknown>): Promise<string> {
  if (name === 'kasa_prehled') return kasaText(true);
  if (name === 'zapsat_pohyb') {
    const p = await addPohyb(input);
    const v = await kasaView();
    return `Zapsáno: ${UCTY[p.ucet]} ${p.typ === 'prijem' ? 'příjem' : 'výdaj'} ${czk(p.castka)} – ${p.popis} (${p.datum}, kategorie ${p.kategorie}). Zůstatek ${UCTY[p.ucet].toLowerCase()}: ${czk(v.ucty.find((u) => u.id === p.ucet)!.zustatek)}.`;
  }
  if (name === 'stav_faktury') {
    const hit = await najitFakturu(str(input.faktura, 40));
    const f = await updateInvoice(hit.id, { stav: input.stav });
    const paid = f.stav === 'zaplaceno' && f.mena === 'CZK';
    const move = smerOf(f) === 'prijata' ? `Z účtu ${UCTY[f.ucet ?? 'firemni'].toLowerCase()} odešlo ${czk(f.castka)}.` : `Na firemní účet přibylo ${czk(f.castka)}.`;
    return `Faktura ${f.cislo || f.id} má teď stav „${f.stav}“.${paid ? ` ${move}` : ''}`;
  }
  if (name === 'mesicni_prehled') {
    const u = ucet(input.ucet);
    const mesic = str(input.mesic, 7) || today().slice(0, 7);
    return prehledText(u, await prehledMesice(u, mesic));
  }
  if (name === 'predplatne_prehled') return platbyText(await kasaView());
  if (name === 'pridat_platbu') {
    const p = await addPlatba(input);
    const v = (await kasaView()).platby.find((x) => x.id === p.id)!;
    return `Přidáno: ${platbaLine(v)}. Den před splatností to připomenu.`;
  }
  if (name === 'zrusit_platbu') {
    const p = await deletePlatba((await najitPlatbu(str(input.platba, 80))).id);
    return `Zrušeno: ${p.nazev} (${czk(p.castka)}). Už zapsané výdaje zůstaly.`;
  }
  if (name === 'zapsat_platbu') {
    const r = await zapsatPlatbu((await najitPlatbu(str(input.platba, 80))).id);
    return `Zapsáno: ${r.platba.nazev} −${czk(r.platba.castka)} z účtu ${UCTY[r.platba.ucet].toLowerCase()} (termín ${r.termin}). Další termín: ${dalsiTermin(r.platba)}.`;
  }
  if (name === 'pripravit_upominku') {
    const hit = await najitFakturu(str(input.faktura, 40));
    // Pošťák importuje Kasu – tady ho načteme až za běhu (jinak by se moduly načítaly do kruhu)
    const { pripravitUpominku } = await import('./posta.ts');
    const o = await pripravitUpominku(hit.id);
    return `Upomínka je připravená u Pošťáka (NEODESLÁNO): ${o.komu}, „${o.predmet}“${o.prilohy?.length ? ', faktura v příloze' : ''}. Uživatel ji zkontroluje a odešle v panelu Pošťáka (K odeslání).`;
  }
  throw new Error(`Nástroj ${name} tu není.`);
}

export async function kasaContext(): Promise<string> {
  return `Aktuální datum a čas: ${nowText()}.\n${await kasaText(false)}`;
}
