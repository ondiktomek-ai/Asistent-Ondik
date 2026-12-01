/** Společné typy Pošťáka – každá schránka (Gmail, Centrum, školní Outlook) umí totéž. */

export type UcetId = 'gmail' | 'centrum' | 'skola';
export const UCET_NAZEV: Record<UcetId, string> = { gmail: 'Gmail', centrum: 'Centrum', skola: 'Škola' };

/** Zpráva v seznamu. `id` je „ucet:nativeId“ – jednoznačné napříč schránkami. */
export interface Zprava {
  id: string;
  ucet: UcetId;
  od: string;
  odEmail: string;
  komu: string;
  predmet: string;
  /** ISO */
  datum: string;
  ukazka: string;
  neprectena: boolean;
  prilohy: boolean;
  /** hromadná zpráva (newsletter, reklama – má odkaz na odhlášení) */
  hromadna?: boolean;
  /** kategorie od Gmailu (promotions, social, updates, forums) */
  kategorie?: string;
  /** důležitost: mega = měl bys reagovat, dulezite = vzít v potaz, ostatni = reklamy, pozvánky… */
  dulezitost?: Dulezitost;
  /** proč (krátce) */
  duvod?: string;
}

export type Dulezitost = 'mega' | 'dulezite' | 'ostatni';

export interface UcetStav {
  id: UcetId;
  nazev: string;
  pripojeno: boolean;
  email: string | null;
  neprectene: number | null;
  /** co chybí k propojení / poslední chyba */
  chyba: string | null;
}

export interface SeznamVolby {
  pocet: number;
  jenNeprectene?: boolean;
  hledat?: string;
}

/** Co musí umět každá schránka. Zprávy čte jako celý MIME (rozebere ho společný kód). */
export interface Schranka {
  id: UcetId;
  pripojeno(): Promise<boolean>;
  email(): Promise<string | null>;
  seznam(v: SeznamVolby): Promise<Zprava[]>;
  /** celá zpráva (RFC 822 / MIME) */
  surova(nativeId: string): Promise<Buffer>;
  oznacitPrectene(nativeId: string): Promise<void>;
  /** uloží koncept do složky Koncepty, vrací jeho id */
  ulozitKoncept(mime: Buffer, vlakno?: string): Promise<string>;
  smazatKoncept(id: string): Promise<void>;
  odeslat(mime: Buffer, prijemci: string[], vlakno?: string): Promise<void>;
  neprectene(): Promise<number>;
}

export const nativeOf = (id: string): { ucet: UcetId; nativeId: string } => {
  const i = id.indexOf(':');
  const ucet = id.slice(0, i) as UcetId;
  if (i < 1 || !(ucet in UCET_NAZEV)) throw new Error(`Neznámá zpráva „${id}“.`);
  return { ucet, nativeId: id.slice(i + 1) };
};
