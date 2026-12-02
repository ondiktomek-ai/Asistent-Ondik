/**
 * Kasa 2.0 – společné počítání pro server i panel: kategorie pohybů, měsíční přehled
 * a termíny pravidelných plateb. Žádné importy z Node ani z Reactu (používá to obojí).
 */

export type TypPohybu = 'prijem' | 'vydaj';

/** Základní kategorie (vlastní si uživatel přidá k nim). Pohyb bez kategorie = „Ostatní“. */
export const KATEGORIE_VYDAJU = ['Jídlo', 'Doprava', 'Bydlení', 'Zábava', 'Předplatné', 'Podnikání', 'Ostatní'] as const;
export const KATEGORIE_PRIJMU = ['Výplata', 'Podnikání', 'Prodej', 'Dary', 'Ostatní'] as const;
export const OSTATNI = 'Ostatní';

export const KATEGORIE_IKONA: Record<string, string> = {
  Jídlo: '🛒',
  Doprava: '🚗',
  Bydlení: '🏠',
  Zábava: '🎉',
  Předplatné: '🔁',
  Podnikání: '💼',
  Ostatní: '📦',
  Výplata: '💵',
  Prodej: '🏷️',
  Dary: '🎁',
};
export const ikonaKategorie = (k: string) => KATEGORIE_IKONA[k] ?? '🏷️';

export const zakladniKategorie = (typ: TypPohybu): readonly string[] => (typ === 'vydaj' ? KATEGORIE_VYDAJU : KATEGORIE_PRIJMU);

/** Porovnávání bez ohledu na velikost písmen a diakritiku. */
export const klic = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]/g, '');

const SLOVA: [string, RegExp][] = [
  ['Předplatné', /netflix|spotify|hbo|disney|youtube ?premium|apple ?(tv|music|one)|icloud|google ?one|max\b|voyo|oneplay|skylink|o2 ?tv|predplatn|chatgpt|claude|adobe|microsoft ?365|office ?365|playstation ?plus|xbox|tarif|patreon/],
  ['Jídlo', /lidl|albert|kaufland|billa|tesco|penny|globus|rohlik|kosik|potravin|nakup|jidl|obed|vecere|snidane|restaura|pizza|kebab|kfc|mcdonald|burger|bistro|kavarn|kafe|kava|pekar|wolt|bolt ?food|foodora|dame ?jidlo|svacin/],
  ['Doprava', /benzin|nafta|tankov|shell|omv|mol\b|orlen|benzina|parkov|dalnic|vinet|jizdenk|jizdne|vlak|cd\b|regiojet|leo ?express|autobus|mhd|litack|taxi|uber|bolt|servis ?aut|pneu|stk|myti ?aut|letenk/],
  ['Bydlení', /najem|najemn|hypot|energie|elektrin|plyn|voda|vodne|teplo|cez\b|pre\b|innogy|e\.?on|svj|fond ?oprav|internet|pojisteni ?(bytu|domu|domacnost)|ikea|nabytek|opravy? (bytu|domu)/],
  ['Zábava', /kino|divadl|koncert|vstupenk|ticket|hra\b|hry\b|steam|bowling|bar\b|hospod|pivo|vino|dovolen|vylet|hotel|booking|airbnb|festival|sport|posilovn|fitness|bazen/],
  ['Podnikání', /faktur|ucetn|dph|licenc|hosting|domen|software|kancelar|reklam|marketing|firm|ico\b|zivnost|socialni|zdravotni|pojisten/],
];
const SLOVA_PRIJEM: [string, RegExp][] = [
  ['Výplata', /vyplat|mzd|plat\b|plat za|odmen|prem/],
  ['Podnikání', /faktur|zakaznik|zakazk|klient|projekt/],
  ['Prodej', /prodej|prodal|bazar|vinted|aukro|sbazar/],
  ['Dary', /dar\b|darek|od tat|od mam|od babi|od deda|narozenin|vanoc|kapesn/],
];

/** Odhadne kategorii z popisu (když ji neřekl uživatel ani Kasa). */
export function odhadKategorie(popis: string, typ: TypPohybu): string {
  const text = ` ${popis.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')} `;
  for (const [k, re] of typ === 'vydaj' ? SLOVA : SLOVA_PRIJEM) if (re.test(text)) return k;
  return OSTATNI;
}

// ---------------------------------------------------------------- měsíční přehled

export interface PohybProPrehled {
  ucet: string;
  typ: TypPohybu;
  castka: number;
  datum: string;
  kategorie?: string;
  uprava?: boolean;
}

/** „2026-12“ → „2026-11“ (posun o n měsíců). */
export function posunMesic(mesic: string, n: number): string {
  const [y, m] = mesic.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

const MESICE = ['leden', 'únor', 'březen', 'duben', 'květen', 'červen', 'červenec', 'srpen', 'září', 'říjen', 'listopad', 'prosinec'];
const MESICE_KRATCE = ['led', 'úno', 'bře', 'dub', 'kvě', 'čvn', 'čvc', 'srp', 'zář', 'říj', 'lis', 'pro'];
export const nazevMesice = (mesic: string) => `${MESICE[Number(mesic.slice(5, 7)) - 1]} ${mesic.slice(0, 4)}`;
export const kratkyMesic = (mesic: string) => MESICE_KRATCE[Number(mesic.slice(5, 7)) - 1];

export interface MesicSouhrn {
  mesic: string;
  prijmy: number;
  vydaje: number;
}

export interface KategorieRadek {
  kategorie: string;
  tento: number;
  minuly: number;
}

export interface Prehled {
  mesic: string;
  minulyMesic: string;
  prijmy: number;
  vydaje: number;
  minulePrijmy: number;
  minuleVydaje: number;
  /** výdaje podle kategorií (seřazeno od největší částky tento měsíc) */
  kategorie: KategorieRadek[];
  /** příjmy podle kategorií tento měsíc */
  prijmyKategorie: { kategorie: string; castka: number }[];
  /** posledních 6 měsíců (od nejstaršího) */
  sestMesicu: MesicSouhrn[];
}

const r2 = (n: number) => Math.round(n * 100) / 100;
export const kategorieOf = (p: { kategorie?: string }) => p.kategorie || OSTATNI;

/** Přehled jednoho účtu za měsíc. Úpravy zůstatku (srovnání s bankou) se nepočítají – nejsou to skutečné příjmy ani výdaje. */
export function mesicniPrehled(pohyby: PohybProPrehled[], ucet: string, mesic: string): Prehled {
  const own = pohyby.filter((p) => p.ucet === ucet && !p.uprava);
  const minulyMesic = posunMesic(mesic, -1);
  const v = (m: string) => own.filter((p) => p.datum.startsWith(m));
  const sum = (list: PohybProPrehled[], typ: TypPohybu) => r2(list.filter((p) => p.typ === typ).reduce((s, p) => s + p.castka, 0));
  const ted = v(mesic);
  const minule = v(minulyMesic);
  const rows = new Map<string, KategorieRadek>();
  const row = (k: string) => rows.get(k) ?? (rows.set(k, { kategorie: k, tento: 0, minuly: 0 }), rows.get(k)!);
  for (const p of ted) if (p.typ === 'vydaj') row(kategorieOf(p)).tento += p.castka;
  for (const p of minule) if (p.typ === 'vydaj') row(kategorieOf(p)).minuly += p.castka;
  const kategorie = [...rows.values()]
    .map((r) => ({ ...r, tento: r2(r.tento), minuly: r2(r.minuly) }))
    .sort((a, b) => b.tento - a.tento || b.minuly - a.minuly || a.kategorie.localeCompare(b.kategorie, 'cs'));
  const inc = new Map<string, number>();
  for (const p of ted) if (p.typ === 'prijem') inc.set(kategorieOf(p), (inc.get(kategorieOf(p)) ?? 0) + p.castka);
  return {
    mesic,
    minulyMesic,
    prijmy: sum(ted, 'prijem'),
    vydaje: sum(ted, 'vydaj'),
    minulePrijmy: sum(minule, 'prijem'),
    minuleVydaje: sum(minule, 'vydaj'),
    kategorie,
    prijmyKategorie: [...inc].map(([kategorie, castka]) => ({ kategorie, castka: r2(castka) })).sort((a, b) => b.castka - a.castka),
    sestMesicu: [5, 4, 3, 2, 1, 0].map((n) => {
      const m = posunMesic(mesic, -n);
      const list = v(m);
      return { mesic: m, prijmy: sum(list, 'prijem'), vydaje: sum(list, 'vydaj') };
    }),
  };
}

// ---------------------------------------------------------------- pravidelné platby

export type Perioda = 'mesicne' | 'rocne';

export interface PlatbaTermin {
  perioda: Perioda;
  /** den v měsíci 1–31 (v kratším měsíci poslední den) */
  den: number;
  /** u roční platby měsíc 1–12 */
  mesic?: number;
  /** RRRR-MM-DD termínu, který už je vyřízený (zapsaný nebo přeskočený) */
  posledni?: string;
  /** RRRR-MM-DD, od kdy platba platí (dřívější termíny se nehlídají) */
  od: string;
}

const pad = (n: number) => String(n).padStart(2, '0');
const dniVMesici = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const termin = (y: number, m: number, den: number) => `${y}-${pad(m)}-${pad(Math.min(den, dniVMesici(y, m)))}`;

/** Nejbližší ještě nevyřízený termín (může být i v minulosti, když se nezapsal). */
export function dalsiTermin(p: PlatbaTermin): string {
  // první termín po „posledni“; když nic nevyřízeno, první termín v den „od“ nebo později
  const base = p.posledni ?? posunDen(p.od, -1);
  let y = Number(base.slice(0, 4));
  let m = Number(base.slice(5, 7));
  for (let i = 0; i < 40; i++) {
    if (p.perioda === 'rocne') {
      const t = termin(y, p.mesic ?? 1, p.den);
      if (t > base) return t;
      y++;
    } else {
      const t = termin(y, m, p.den);
      if (t > base) return t;
      m++;
      if (m > 12) {
        m = 1;
        y++;
      }
    }
  }
  return base;
}

export function posunDen(ymd: string, n: number): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export const dnuMezi = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);

/** Kolik platba stojí v průměru za měsíc (roční / 12). */
export const mesicneZa = (p: { castka: number; perioda: Perioda }) => (p.perioda === 'rocne' ? p.castka / 12 : p.castka);
