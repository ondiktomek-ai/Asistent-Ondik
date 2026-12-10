/** Klient pro server kanceláře (server/index.ts). */

export interface ServerStatus {
  ready: boolean;
  model: string;
  authRequired: boolean;
  authorized: boolean;
  connectedAgents: string[];
  activeAgents?: string[];
  google?: { configured: boolean; connected: boolean };
  /** nainstalovaná verze (commit), null = neznámá */
  version?: string | null;
}

export type ChatAttachment =
  | { kind: 'lexa-poster'; id: string; title: string }
  | { kind: 'link'; id: string; title: string; url: string }
  | { kind: 'dokument'; id: string; title: string };

export interface ChatMessage {
  role: 'user' | 'assistant';
  text: string;
  at: string;
  attachments?: ChatAttachment[];
}

const TOKEN_KEY = 'kancelar-heslo';

export function getToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) ?? '';
  } catch {
    return '';
  }
}

export function setToken(token: string) {
  try {
    localStorage.setItem(TOKEN_KEY, token);
  } catch {
    // úložiště nemusí být dostupné (anonymní okno)
  }
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function headers(extra: Record<string, string> = {}): Record<string, string> {
  const token = getToken();
  return token ? { ...extra, Authorization: `Bearer ${token}` } : extra;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, { ...init, headers: headers(init.headers as Record<string, string>) });
  const type = res.headers.get('content-type') ?? '';
  if (!type.includes('application/json')) throw new ApiError(res.status, 'Server kanceláře neodpovídá.');
  const body = await res.json();
  if (!res.ok) throw new ApiError(res.status, body.error ?? `Chyba ${res.status}`);
  return body as T;
}

export async function fetchStatus(): Promise<ServerStatus | null> {
  try {
    return await request<ServerStatus>('/api/status');
  } catch {
    return null;
  }
}

export function fetchHistory(agentId: string) {
  return request<{ messages: ChatMessage[]; busy: boolean }>(`/api/chat/${agentId}`);
}

export function clearHistory(agentId: string) {
  return request<{ ok: true }>(`/api/chat/${agentId}`, { method: 'DELETE' });
}

/** Pošle zprávu a průběžně volá onDelta s kousky odpovědi. */
export async function sendMessage(
  agentId: string,
  text: string,
  onDelta: (t: string) => void,
  signal?: AbortSignal,
  onTool?: (label: string) => void,
  onAttachment?: (a: ChatAttachment) => void,
  /** hlasový rozhovor s Jarvisem (krátké odpovědi k přečtení nahlas) */
  voice?: { briefingId?: string },
): Promise<void> {
  const res = await fetch(`/api/chat/${agentId}`, {
    method: 'POST',
    headers: headers({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(voice ? { text, voice: true, briefingId: voice.briefingId } : { text }),
    signal,
  });
  if (!res.ok || !res.body) {
    let msg = `Chyba ${res.status}`;
    try {
      msg = (await res.json()).error ?? msg;
    } catch {
      // ignore
    }
    throw new ApiError(res.status, msg);
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += value;
    let idx: number;
    while ((idx = buf.indexOf('\n\n')) !== -1) {
      const raw = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      const event = /^event: (.*)$/m.exec(raw)?.[1];
      const data = /^data: (.*)$/m.exec(raw)?.[1];
      if (!event || data === undefined) continue;
      const payload = JSON.parse(data);
      if (event === 'delta') onDelta(payload.text);
      else if (event === 'tool') onTool?.(payload.label);
      else if (event === 'attachment') onAttachment?.(payload as ChatAttachment);
      else if (event === 'error') throw new ApiError(500, payload.message);
      else if (event === 'done') return;
    }
  }
}

// ---------------------------------------------------------------- Echo (zprávy, počasí, plakátky)

export type NewsScope = 'svet' | 'cesko' | 'region';

export interface NewsItem {
  id: string;
  title: string;
  summary: string;
  link: string;
  source: string;
  sourceId: string;
  scope: NewsScope;
  published: string;
  seen: string;
}

export interface SourceStatus {
  id: string;
  name: string;
  scope: NewsScope;
  ok: boolean;
  lastCheck: string | null;
  lastError: string | null;
  items: number;
}

export interface NewsFeed {
  items: NewsItem[];
  sources: SourceStatus[];
  lastPoll: string | null;
}

export interface Weather {
  place: string;
  updated: string;
  current: { time: string; temp: number; feels: number; code: number; text: string; icon: string; wind: number; precip: number; isDay: boolean };
  hourly: { time: string; temp: number; precipProb: number; precip: number; code: number; icon: string }[];
  daily: { date: string; max: number; min: number; code: number; text: string; icon: string; precip: number; precipProb: number }[];
}

export interface DigestEntry {
  text: string;
  source: string;
  link?: string;
}

export interface Digest {
  id: string;
  createdAt: string;
  from: string;
  ai: boolean;
  model: string | null;
  note: string | null;
  headline: string;
  summary: string;
  world: DigestEntry[];
  czech: DigestEntry[];
  region: DigestEntry[];
  weatherText: string;
  weather: Weather | null;
  newsCount: number;
}

export interface DigestState {
  latest: Digest | null;
  history: { id: string; createdAt: string; headline: string; ai: boolean }[];
  generating: boolean;
  lastError: string | null;
  model: string;
}

export const fetchNews = (limit = 80) => request<NewsFeed>(`/api/news?limit=${limit}`);
export const fetchWeather = () => request<Weather>('/api/weather');
export const fetchDigestState = () => request<DigestState>('/api/digest');
export const fetchDigest = (id: string) => request<Digest>(`/api/digest/${id}`);
export const createDigest = () => request<Digest>('/api/digest', { method: 'POST' });

// ---------------------------------------------------------------- Google Kalendář (Chronos)

export interface GoogleStatus {
  configured: boolean;
  connected: boolean;
  email: string | null;
  /** přihlášení zahrnuje i přístup ke Gmailu */
  gmail?: boolean;
}

export interface CalEvent {
  id: string;
  summary: string;
  start: string;
  end: string;
  allDay: boolean;
  location?: string;
  description?: string;
  link?: string;
}

export const fetchGoogleStatus = () => request<GoogleStatus>('/api/google/status');
export const saveGoogleClient = (clientId: string, clientSecret: string) =>
  request<GoogleStatus>('/api/google/client', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clientId, clientSecret }),
  });
export const startGoogleAuth = (odkud: 'kalendar' | 'posta' = 'kalendar') => request<{ url: string }>(`/api/google/start?odkud=${odkud}`, { method: 'POST' });
export const disconnectGoogle = () => request<GoogleStatus>('/api/google/disconnect', { method: 'POST' });
export const fetchAgenda = (days = 7) => request<{ connected: boolean; email?: string; events: CalEvent[] }>(`/api/calendar/agenda?days=${days}`);

// ---------------------------------------------------------------- Bit (údržba a nápady)

export type CheckState = 'ok' | 'warn' | 'error' | 'info';

export interface BitCheck {
  id: string;
  name: string;
  state: CheckState;
  detail: string;
  hint?: string;
}

export interface BitAlert {
  id: string;
  text: string;
  action?: 'google-login' | 'update';
}

export interface BitReport {
  checkedAt: string;
  checks: BitCheck[];
  alerts: BitAlert[];
}

export type IdeaStatus = 'novy' | 'planovany' | 'hotovo' | 'zamitnuty';
export type IdeaPriority = 'vysoka' | 'stredni' | 'nizka';

export interface Idea {
  id: string;
  title: string;
  detail: string;
  from: 'ty' | 'bit';
  status: IdeaStatus;
  priority: IdeaPriority;
  createdAt: string;
  updatedAt: string;
}

const jsonInit = (method: string, body: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export const fetchBitStatus = (now = false) => request<BitReport>(`/api/bit/status${now ? '?ted' : ''}`);
export const fetchIdeas = () => request<{ ideas: Idea[] }>('/api/bit/ideas');
export const addIdeaApi = (title: string, detail: string) => request<Idea>('/api/bit/ideas', jsonInit('POST', { title, detail }));
export const updateIdeaApi = (id: string, patch: Partial<Pick<Idea, 'status' | 'priority' | 'title' | 'detail'>>) => request<Idea>(`/api/bit/ideas/${id}`, jsonInit('PATCH', patch));
export const deleteIdeaApi = (id: string) => request<{ ok: true }>(`/api/bit/ideas/${id}`, { method: 'DELETE' });

// ---------------------------------------------------------------- Lexa (plakátky z rešerší)

export interface ResearchPoster {
  id: string;
  createdAt: string;
  topic: string;
  title: string;
  subtitle: string;
  summary: string;
  sections: { heading: string; points: string[] }[];
  facts: { label: string; value: string }[];
  verdict: string;
  sources: { title: string; url: string }[];
}

export const fetchResearchPosters = () => request<{ posters: { id: string; createdAt: string; title: string; topic: string }[] }>('/api/lexa/posters');
export const fetchResearchPoster = (id: string) => request<ResearchPoster>(`/api/lexa/posters/${id}`);
export const deleteResearchPoster = (id: string) => request<{ ok: true }>(`/api/lexa/posters/${id}`, { method: 'DELETE' });

// --- Tým: útrata, společná paměť, spolupráce ---

export interface SpendSummary {
  today: { usd: number; czk: number; calls: number };
  month: { usd: number; czk: number; calls: number };
  byAgent: { id: string; usd: number; czk: number; calls: number; searches: number; cachePct: number | null }[];
  days: { date: string; czk: number }[];
  rate: number;
  /** kolik % vstupu tento měsíc šlo z levné cache (null = zatím neměřeno) */
  cachePct: number | null;
}

export type MemoryKind = 'uzivatel' | 'preference' | 'projekt' | 'ukol' | 'jine';

export interface MemoryItem {
  id: string;
  text: string;
  kind: MemoryKind;
  by: string;
  at: string;
}

export interface TeamTask {
  id: string;
  from: string;
  to: string;
  task: string;
  state: 'bezi' | 'hotovo' | 'chyba';
  result?: string;
  at: string;
  doneAt?: string;
}

export const fetchUsage = () => request<SpendSummary>('/api/usage');
export const fetchTeam = (all = false) => request<{ active: TeamTask[]; log: TeamTask[] }>(`/api/team${all ? '?vse' : ''}`);
export const fetchMemory = () => request<{ items: MemoryItem[] }>('/api/memory');
export const addMemoryApi = (text: string, kind: MemoryKind) => request<MemoryItem>('/api/memory', jsonInit('POST', { text, kind }));
export const deleteMemoryApi = (id: string) => request<{ ok: boolean }>(`/api/memory/${id}`, { method: 'DELETE' });

// --- Jarvis ---

export type SegmentKind = 'uvod' | 'pocasi' | 'program' | 'posta' | 'penize' | 'svet' | 'cesko' | 'region' | 'tym' | 'platby' | 'trh' | 'dokumenty' | 'otazka';

export interface BriefingSegment {
  kind: SegmentKind;
  text: string;
  say: string;
  items: { title: string; source: string; link: string }[];
}

export interface Briefing {
  id: string;
  createdAt: string;
  segments: BriefingSegment[];
  weather: {
    temp: number;
    text: string;
    icon: string;
    min?: number;
    max?: number;
    hourly?: { time: string; temp: number; precipProb: number }[];
    tomorrow?: { text: string; icon: string; min: number; max: number };
  } | null;
  events: { start: string; summary: string; allDay: boolean; location?: string }[];
  calendarConnected: boolean;
}

/** Hlášení: připravené předem (ranní), nebo nové. `cerstve` = vždy nové (tlačítko ⚡). */
export const createBriefing = (cerstve = false) => request<Briefing>('/api/jarvis/briefing', jsonInit('POST', { cerstve }));
/** Připraví ranní hlášení dopředu, ať pak Jarvis začne mluvit hned. `naCas` = „HH:MM“, kdy zazní. */
export const prepareBriefing = (naCas: string) => request<{ ok: boolean }>('/api/jarvis/briefing', jsonInit('POST', { pripravit: true, naCas }));

// --- Klik: spouštěč ---

import type { Tile } from './world/tiles';
export type { Tile };

export const fetchTiles = () => request<{ tiles: Tile[] }>('/api/klik/tiles');
export const addTileApi = (t: { name: string; url: string; search?: string; icon?: string; color?: string }) => request<Tile>('/api/klik/tiles', jsonInit('POST', t));
export const deleteTileApi = (id: string) => request<{ ok: true }>(`/api/klik/tiles/${id}`, { method: 'DELETE' });
export const resetTilesApi = () => request<{ tiles: Tile[] }>('/api/klik/reset', { method: 'POST' });

/** Městečko je otevřené přímo na počítači, kde běží server (ne z telefonu). */
export const onServerPc = () => ['127.0.0.1', 'localhost', '[::1]'].includes(window.location.hostname);

/**
 * Otevře web: na počítači ve výchozím prohlížeči (kde je uživatel přihlášený) přes server,
 * na telefonu rovnou v telefonu. Volat přímo z kliknutí (kvůli blokování vyskakovacích oken).
 */
export function launch(url: string): void {
  if (!onServerPc()) {
    window.open(url, '_blank', 'noopener');
    return;
  }
  request<{ ok: true }>('/api/klik/open', jsonInit('POST', { url })).catch(() => window.open(url, '_blank', 'noopener'));
}

// --- Ovládání obrazovky ---

export interface ZaznamObrazovky {
  at: string;
  akce: string;
  zdroj: string;
  vysledek: 'ok' | 'chyba' | 'ceka' | 'zamitnuto' | 'stop' | 'nastaveni';
  zprava: string;
  popis?: string;
}
export interface StavObrazovky {
  zapnuto: boolean;
  monitor: 1 | 2;
  /** kolik citlivých akcí čeká na potvrzení */
  cekajici: number;
  log: ZaznamObrazovky[];
}
export const fetchObrazovka = () => request<StavObrazovky>('/api/obrazovka');
export const nastavitObrazovku = (z: { zapnuto?: boolean; monitor?: 1 | 2 }) => request<StavObrazovky>('/api/obrazovka/nastaveni', jsonInit('POST', z));
export const akceObrazovky = (akce: string) => request<{ zprava: string; snimek?: string }>('/api/obrazovka/akce', jsonInit('POST', { akce }));
/** STOP – okamžitě zastaví všechny akce na obrazovce. */
export const zastavitObrazovku = () => request<StavObrazovky>('/api/obrazovka/stop', { method: 'POST' });

export const startUpdate =() => request<{ ok: true }>('/api/update', { method: 'POST' });

// --- Kasa: účty, faktury, zákazníci ---

export type Ucet = 'osobni' | 'firemni';
export type StavFaktury = 'ceka' | 'zaplaceno' | 'storno';
export type Hlidani = 'po_splatnosti' | 'dnes' | 'brzy' | 'ceka' | 'zaplaceno' | 'storno';

export interface Pohyb {
  id: string;
  ucet: Ucet;
  typ: 'prijem' | 'vydaj';
  castka: number;
  popis: string;
  datum: string;
  fakturaId?: string;
  uprava?: boolean;
  /** chybí u starších záznamů = „Ostatní“ */
  kategorie?: string;
  platbaId?: string;
}

export type Perioda = 'mesicne' | 'rocne';

/** Pravidelná platba / předplatné. */
export interface Platba {
  id: string;
  nazev: string;
  castka: number;
  ucet: Ucet;
  kategorie: string;
  perioda: Perioda;
  den: number;
  mesic?: number;
  od: string;
  posledni?: string;
  poznamka?: string;
  /** nejbližší nevyřízený termín */
  dalsi: string;
  /** dní do něj (záporné = nezapsaný po termínu) */
  dni: number;
  /** průměr za měsíc */
  mesicne: number;
}

export interface ZakaznikUdaje {
  nazev: string;
  ico: string;
  dic: string;
  ulice: string;
  mesto: string;
  psc: string;
  zeme: string;
  email: string;
  telefon: string;
}

export interface Zakaznik extends ZakaznikUdaje {
  id: string;
  poznamka: string;
  faktur: number;
  /** co dluží tobě (vydané faktury) */
  dluzi: number;
  /** co máš zaplatit ty jemu (přijaté faktury) */
  platim: number;
}

/** vydana = vystavil jsi ji ty (platí se tobě), prijata = platíš ty */
export type Smer = 'vydana' | 'prijata';

export interface Hlidani3 {
  poSplatnosti: number;
  poSplatnostiCastka: number;
  brzy: number;
  ceka: number;
  cekaCastka: number;
}

export interface KasaSoubor {
  file: string;
  name: string;
  type: string;
}

export interface Faktura {
  id: string;
  smer: Smer;
  cislo: string;
  zakaznikId: string;
  /** protistrana: zákazník (vydaná) nebo dodavatel (přijatá) */
  zakaznik: string;
  /** přijatá: z kterého účtu ji platíš */
  ucet?: Ucet;
  /** přijatá: kam platit */
  cisloUctu?: string;
  vystaveno: string;
  splatnost: string;
  castka: number;
  mena: string;
  vs: string;
  popis: string;
  stav: StavFaktury;
  zaplacenoDne?: string;
  soubor?: KasaSoubor;
  hlidani: Hlidani;
  dni: number | null;
}

export interface KasaState {
  ucty: { id: Ucet; nazev: string; zustatek: number; mesic: { prijmy: number; vydaje: number } }[];
  /** kategorie k výběru (základní + vlastní) */
  kategorie: { vydaj: string[]; prijem: string[] };
  platby: Platba[];
  platbyMesicne: Record<Ucet, number>;
  pohyby: Pohyb[];
  faktury: Faktura[];
  zakaznici: Zakaznik[];
  /** vydané faktury (platí se tobě) */
  hlidani: Hlidani3;
  /** přijaté faktury (platíš ty) */
  kZaplaceni: Hlidani3;
  ja: { nazev: string; ico: string } | null;
  /** faktury, které přinesl Pošťák z e-mailu a čekají na kontrolu */
  keKontrole: { id: string; soubor: KasaSoubor; navrh: FakturaNavrh | null; chyba?: string; zdroj: string; vytvoreno: string }[];
  dnes: string;
}

export interface FakturaNavrh {
  /** odhad směru (formulář ho umí přepnout) */
  smer: Smer;
  dodavatelUdaje: ZakaznikUdaje;
  odberatelUdaje: ZakaznikUdaje;
  /** protistrana podle směru */
  zakaznik: ZakaznikUdaje;
  dodavatel: string;
  odberatel: string;
  cisloUctu: string;
  cislo: string;
  vystaveno: string;
  splatnost: string;
  castka: number;
  mena: string;
  vs: string;
  popis: string;
  znamyZakaznik: string | null;
}

export const fetchKasa = () => request<KasaState>('/api/kasa');
export const addPohybApi = (p: { ucet: Ucet; typ: 'prijem' | 'vydaj'; castka: number | string; popis: string; datum?: string; kategorie?: string }) =>
  request<Pohyb>('/api/kasa/pohyby', jsonInit('POST', p));
export const updatePohybApi = (id: string, patch: { kategorie?: string; popis?: string }) => request<Pohyb>(`/api/kasa/pohyby/${id}`, jsonInit('PATCH', patch));
export const addPlatbaApi = (p: Record<string, unknown>) => request<Platba>('/api/kasa/platby', jsonInit('POST', p));
export const updatePlatbaApi = (id: string, p: Record<string, unknown>) => request<Platba>(`/api/kasa/platby/${id}`, jsonInit('PATCH', p));
export const deletePlatbaApi = (id: string) => request<Platba>(`/api/kasa/platby/${id}`, { method: 'DELETE' });
export const zapsatPlatbuApi = (id: string, termin: string, preskocit = false) =>
  request<{ pohyb: Pohyb | null; termin: string }>(`/api/kasa/platby/${id}/${preskocit ? 'preskocit' : 'zapsat'}`, jsonInit('POST', { termin }));
export const deletePohybApi = (id: string) => request<{ ok: true }>(`/api/kasa/pohyby/${id}`, { method: 'DELETE' });
export const setZustatekApi = (ucet: Ucet, castka: number | string) => request<{ pohyb: Pohyb | null }>('/api/kasa/zustatek', jsonInit('POST', { ucet, castka }));
export const addFakturaApi = (f: Record<string, unknown>) => request<Faktura>('/api/kasa/faktury', jsonInit('POST', f));
export const updateFakturaApi = (id: string, patch: Record<string, unknown>) => request<Faktura>(`/api/kasa/faktury/${id}`, jsonInit('PATCH', patch));
export const deleteFakturaApi = (id: string) => request<{ ok: true }>(`/api/kasa/faktury/${id}`, { method: 'DELETE' });
export const addZakaznikApi = (z: Partial<ZakaznikUdaje> & { poznamka?: string }) => request<Zakaznik>('/api/kasa/zakaznici', jsonInit('POST', z));
export const updateZakaznikApi = (id: string, z: Partial<ZakaznikUdaje> & { poznamka?: string }) => request<Zakaznik>(`/api/kasa/zakaznici/${id}`, jsonInit('PATCH', z));
export const deleteZakaznikApi = (id: string) => request<{ ok: true }>(`/api/kasa/zakaznici/${id}`, { method: 'DELETE' });

/** Nahraje fakturu (PDF/obrázek); Kasa z ní vyčte návrh údajů. */
export const uploadFakturaApi = (file: File) =>
  request<{ soubor: KasaSoubor; navrh: FakturaNavrh | null; chyba?: string }>(`/api/kasa/nahrat?name=${encodeURIComponent(file.name)}`, {
    method: 'PUT',
    headers: { 'Content-Type': file.type || 'application/octet-stream' },
    body: file,
  });
export const discardUploadApi = (file: string) => request<{ ok: true }>(`/api/kasa/nahrat?file=${encodeURIComponent(file)}`, { method: 'DELETE' });
/** Upomínka k vydané faktuře po splatnosti – připraví ji Pošťák do „K odeslání“. */
export const upominkaApi = (id: string) => request<{ id: string; komu: string; predmet: string; ucet: string }>(`/api/kasa/faktury/${id}/upominka`, { method: 'POST' });
export const discardReviewApi = (id: string) => request<{ ok: true }>(`/api/kasa/ke-kontrole/${id}`, { method: 'DELETE' });

// --- Pošťák: Gmail, Centrum, školní Outlook ---

export type UcetId = 'gmail' | 'centrum' | 'skola';
export const UCET_NAZEV: Record<UcetId, string> = { gmail: 'Gmail', centrum: 'Centrum', skola: 'Škola' };

export interface UcetStav {
  id: UcetId;
  nazev: string;
  pripojeno: boolean;
  email: string | null;
  neprectene: number | null;
  chyba: string | null;
}

export interface PostaStav {
  ucty: UcetStav[];
  odpovedi: number;
  /** nepřečtené zprávy, na které bys měl reagovat */
  mega: number;
  centrumOdesilani: { odesilani: boolean; chyba: string | null } | null;
  skola: { nastaveno: boolean; clientId: string | null; tenant: string | null; pripojeno: boolean; email: string | null; presmerovani: string };
  centrum: { imap: string; smtp: string };
  google: GoogleStatus;
}

export interface Zprava {
  id: string;
  ucet: UcetId;
  od: string;
  odEmail: string;
  komu: string;
  predmet: string;
  datum: string;
  ukazka: string;
  neprectena: boolean;
  prilohy: boolean;
  hromadna?: boolean;
  /** mega = měl bys reagovat, dulezite = vzít v potaz, ostatni = reklamy, pozvánky… */
  dulezitost?: Dulezitost;
  duvod?: string;
}

export type Dulezitost = 'mega' | 'dulezite' | 'ostatni';

export interface ZpravaPlna {
  id: string;
  ucet: UcetId;
  od: string;
  odEmail: string;
  komu: string;
  kopie: string;
  predmet: string;
  datum: string;
  text: string;
  prilohy: { index: number; nazev: string; typ: string; velikost: number }[];
}

export interface Odpoved {
  id: string;
  ucet: UcetId;
  komu: string;
  kopie: string;
  predmet: string;
  text: string;
  naZpravu: string | null;
  konceptId: string | null;
  pripravil: 'postak' | 'uzivatel' | 'kasa';
  prilohy?: { nazev: string; typ: string; fakturaId: string }[];
  vytvoreno: string;
}

export const fetchPostaStav = (now = false) => request<PostaStav>(`/api/posta/stav${now ? '?ted' : ''}`);
export const fetchZpravy = (o: { ucet?: UcetId | 'vse'; neprectene?: boolean; hledat?: string; pocet?: number }) =>
  request<{ zpravy: Zprava[]; chyby: { ucet: UcetId; chyba: string }[] }>(
    `/api/posta/zpravy?${new URLSearchParams({ ucet: o.ucet ?? 'vse', pocet: String(o.pocet ?? 25), ...(o.neprectene ? { neprectene: '1' } : {}), ...(o.hledat ? { hledat: o.hledat } : {}) })}`,
  );
export const fetchZprava = (id: string) => request<ZpravaPlna>(`/api/posta/zprava?id=${encodeURIComponent(id)}`);
export const oznacitPrecteneApi = (id: string) => request<{ ok: true }>('/api/posta/prectene', jsonInit('POST', { id }));
export const fakturaDoKasyApi = (id: string, priloha: number) => request<{ id: string }>('/api/posta/do-kasy', jsonInit('POST', { id, priloha }));
export const fetchOdpovedi = () => request<{ odpovedi: Odpoved[] }>('/api/posta/odpovedi');
export const pripravitOdpovedApi = (o: { naZpravu?: string; ucet?: UcetId; komu?: string; kopie?: string; predmet?: string; text: string }) =>
  request<Odpoved>('/api/posta/odpovedi', jsonInit('POST', o));
export const upravitOdpovedApi = (id: string, o: { komu?: string; kopie?: string; predmet?: string; text?: string }) => request<Odpoved>(`/api/posta/odpovedi/${id}`, jsonInit('PATCH', o));
export const odeslatOdpovedApi = (id: string) => request<Odpoved>(`/api/posta/odpovedi/${id}/odeslat`, { method: 'POST' });
export const zahoditOdpovedApi = (id: string) => request<{ ok: true }>(`/api/posta/odpovedi/${id}`, { method: 'DELETE' });
export const saveCentrumApi = (o: { email: string; heslo: string; imap?: string; smtp?: string }) =>
  request<{ ok: true; odesilani: boolean; smtpChyba?: string }>('/api/posta/centrum', jsonInit('POST', o));
export const nastavitDulezitostApi = (z: { id: string; odEmail: string }, uroven: Dulezitost, proOdesilatele = true) =>
  request<{ ok: true }>('/api/posta/dulezitost', jsonInit('POST', { id: z.id, odEmail: z.odEmail, uroven, proOdesilatele }));
export const removeCentrumApi = () => request<{ ok: true }>('/api/posta/centrum', { method: 'DELETE' });
export const saveSkolaKlientApi = (clientId: string, tenant: string) => request<PostaStav['skola']>('/api/posta/skola/klient', jsonInit('POST', { clientId, tenant }));
export const startSkolaAuthApi = () => request<{ url: string }>('/api/posta/skola/start', { method: 'POST' });
export const odpojitSkolaApi = () => request<{ ok: true }>('/api/posta/skola', { method: 'DELETE' });

// --- Burzovní tabule ---

export interface Titul {
  id: string;
  nazev: string;
  popis: string;
  symbol: string;
  cena: number;
  mena: string;
  zmenaDen: number | null;
  zmenaMesic: number | null;
  cenaCzk: number | null;
  czkPopis: string;
  historie: { t: string; c: number }[];
  cas: string | null;
  otevreno: boolean;
}

export interface Trh {
  tituly: Titul[];
  aktualizovano: string;
  chyba: string | null;
}

export const fetchTrh = () => request<Trh>('/api/trh');

// --- Upozornění a Telegram ---

export type KategorieUpozorneni = 'posta' | 'faktury' | 'platby' | 'kalendar' | 'mesto';

export interface Upozorneni {
  id: string;
  at: string;
  kat: KategorieUpozorneni;
  ikona: string;
  text: string;
  agent: string;
  precteno: boolean;
  telefon: 'odeslano' | 'ticho' | 'vypnuto' | 'nepripojeno' | 'chyba';
  /** rychlé akce (stejné jako tlačítka v Telegramu) */
  tlacitka?: { text: string; akce: string }[];
}

export interface UpozorneniStav {
  log: Upozorneni[];
  neprectene: number;
  nastaveni: { kategorie: Record<KategorieUpozorneni, boolean>; ticho: { od: string; do: string } | null };
  kategorie: Record<KategorieUpozorneni, string>;
  telegram: { nastaveno: boolean; bot: string | null; sparovano: boolean; komu: string | null; kod: string | null };
}

export const fetchUpozorneni = () => request<UpozorneniStav>('/api/upozorneni');
export const precistUpozorneniApi = (id?: string) => request<{ ok: true }>('/api/upozorneni/precteno', jsonInit('POST', { id }));
export const akceUpozorneniApi = (akce: string) => request<{ zprava: string }>('/api/upozorneni/akce', jsonInit('POST', { akce }));
export const nastavitUpozorneniApi = (n: Partial<UpozorneniStav['nastaveni']>) => request<UpozorneniStav['nastaveni']>('/api/upozorneni/nastaveni', jsonInit('PATCH', n));
export const nastavitTelegramApi = (token: string) => request<UpozorneniStav['telegram']>('/api/telegram', jsonInit('POST', { token }));
export const odpojitTelegramApi = () => request<UpozorneniStav['telegram']>('/api/telegram', { method: 'DELETE' });
export const zkusebniTelegramApi = () => request<{ ok: boolean }>('/api/telegram/test', { method: 'POST' });

/** Stáhne přílohu e-mailu (s heslem městečka – proto přes fetch). */
export async function stahnoutPrilohu(id: string, index: number, nazev: string): Promise<void> {
  const res = await fetch(`/api/posta/priloha?id=${encodeURIComponent(id)}&i=${index}`, { headers: headers() });
  if (!res.ok) throw new ApiError(res.status, 'Přílohu se nepodařilo stáhnout.');
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = nazev;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** Otevře nahraný soubor faktury (s heslem – proto přes fetch, ne obyčejným odkazem). */
export async function openFakturaSoubor(id: string): Promise<void> {
  const win = window.open('', '_blank');
  const res = await fetch(`/api/kasa/faktury/${id}/soubor`, { headers: headers() });
  if (!res.ok) {
    win?.close();
    throw new ApiError(res.status, 'Soubor faktury se nepodařilo otevřít.');
  }
  const url = URL.createObjectURL(await res.blob());
  if (win) win.location.href = url;
  else window.open(url, '_blank');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// ---------------------------------------------------------------- hledání napříč městečkem (🔍 / Ctrl+K)

export type HledaniZdroj = 'posta' | 'kasa' | 'kalendar' | 'chaty' | 'pamet' | 'plakaty' | 'napady';

export interface HledaniCil {
  agent: string;
  tab?: string;
  druh?: 'email' | 'plakat' | 'faktura' | 'kontakt' | 'pohyb' | 'udalost' | 'zprava' | 'pamet' | 'napad';
  id?: string;
  zprava?: Zprava;
  odkaz?: string;
}

export interface HledaniNalez {
  id: string;
  titulek: string;
  uryvek: string;
  meta?: string;
  cil: HledaniCil;
}

export interface HledaniSkupina {
  zdroj: HledaniZdroj;
  nazev: string;
  ikona: string;
  stav: 'ok' | 'nepropojeno' | 'limit' | 'chyba';
  zprava?: string;
  celkem: number;
  nalezy: HledaniNalez[];
}

/** `zdroje`: „mistni“ (vše kromě pošty a kalendáře), nebo čárkou oddělené id zdrojů. */
export function fetchHledat(q: string, zdroje: string, signal?: AbortSignal) {
  return request<{ dotaz: string; skupiny: HledaniSkupina[] }>(`/api/hledat?q=${encodeURIComponent(q)}&zdroje=${encodeURIComponent(zdroje)}`, { signal });
}

// --- Archivář: dokumenty ---

export type DokTyp = 'pdf' | 'word' | 'tabulka' | 'prezentace' | 'text' | 'obrazek';
export type DokDruh = 'smlouva' | 'faktura' | 'uctenka' | 'vypis' | 'pojisteni' | 'dane' | 'urad' | 'zdravi' | 'skola' | 'navod' | 'zivotopis' | 'jine';

export interface Dokument {
  id: string;
  nazev: string;
  cesta: string;
  slozka: string;
  typ: DokTyp;
  druh: DokDruh;
  velikost: number;
  zmeneno: string;
  obsah: boolean;
  pozn?: string;
  ukazka?: string;
}

export interface ArchivStav {
  slozky: string[];
  navrh: string[];
  pocet: number;
  sObsahem: number;
  indexovano: string | null;
  bezi: boolean;
  chyby: string[];
  druhy: Partial<Record<DokDruh, number>>;
  /** okno běží přímo na počítači s městečkem (jen tam jde měnit složky) */
  mistni: boolean;
}

export const fetchArchiv = () => request<ArchivStav>('/api/archiv');
export const fetchDokumenty = (o: { hledat?: string; druh?: string; typ?: string; pocet?: number }) => {
  const q = new URLSearchParams();
  if (o.hledat) q.set('hledat', o.hledat);
  if (o.druh) q.set('druh', o.druh);
  if (o.typ) q.set('typ', o.typ);
  if (o.pocet) q.set('pocet', String(o.pocet));
  return request<{ celkem: number; dokumenty: Dokument[] }>(`/api/archiv/dokumenty?${q}`);
};
export const nastavitSlozkyApi = (slozky: string[]) => request<{ slozky: string[] }>('/api/archiv/slozky', jsonInit('POST', { slozky }));
export const preindexovatApi = () => request<{ pocet: number; chyby: string[] }>('/api/archiv/indexovat', { method: 'POST' });

/**
 * Otevře dokument z archivu (s heslem městečka – proto přes fetch). PDF a obrázky se ukážou
 * v nové kartě, ostatní (Word, Excel…) se stáhnou. Volat přímo z kliknutí.
 */
export async function otevritDokument(id: string, nazev: string): Promise<void> {
  const ukazat = /\.(pdf|jpe?g|png)$/i.test(nazev);
  const win = ukazat ? window.open('', '_blank') : null;
  const res = await fetch(`/api/archiv/dokument/${id}${ukazat ? '?zobrazit=1' : ''}`, { headers: headers() });
  if (!res.ok) {
    win?.close();
    let msg = 'Dokument se nepodařilo otevřít.';
    try {
      msg = ((await res.json()) as { error?: string }).error ?? msg;
    } catch {
      // nebyl to JSON
    }
    throw new ApiError(res.status, msg);
  }
  const url = URL.createObjectURL(await res.blob());
  // když prohlížeč nové okno zablokoval, dokument se aspoň stáhne
  if (win) win.location.href = url;
  else {
    const a = document.createElement('a');
    a.href = url;
    a.download = nazev;
    a.click();
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// ---------------------------------------------------------------- 🛠️ Bitova dílna (Claude Code)

export type DilnaUkolStav = 'navrh' | 'bezi' | 'kontrola' | 'hotovo' | 'neproslo' | 'chyba' | 'nasazuje' | 'nasazeno' | 'zahozeno';

export interface DilnaUkol {
  id: string;
  zadani: string;
  stav: DilnaUkolStav;
  vetev: string;
  vytvoreno: string;
  dokonceno?: string;
  shrnuti?: string;
  log: string[];
  kontroly: { nazev: string; ok: boolean; vystup: string }[];
  soubory: string[];
  diffStat?: string;
  usd: number;
  chyba?: string;
  kola: number;
  push?: string;
}

export interface DilnaStav {
  pripraveno: boolean;
  proc: string | null;
  limitUsd: number;
  restart: boolean;
  ukoly: DilnaUkol[];
}

export const fetchDilna = () => request<DilnaStav>('/api/dilna');
export const dilnaZadat = (zadani: string) => request<DilnaUkol>('/api/dilna', jsonInit('POST', { zadani }));
export const dilnaOpravit = (id: string, pokyn?: string) => request<DilnaUkol>(`/api/dilna/${id}/opravit`, jsonInit('POST', { pokyn }));
export const dilnaNasadit = (id: string) => request<{ ukol: DilnaUkol; restart: boolean }>(`/api/dilna/${id}/nasadit`, { method: 'POST' });
export const dilnaSpustit = (id: string) => request<DilnaUkol>(`/api/dilna/${id}/spustit`, { method: 'POST' });
export const dilnaZahodit = (id: string) => request<DilnaUkol>(`/api/dilna/${id}/zahodit`, { method: 'POST' });
export async function dilnaDiff(id: string): Promise<string> {
  const res = await fetch(`/api/dilna/${id}/diff`, { headers: headers() });
  if (!res.ok) throw new ApiError(res.status, 'Změny se nepodařilo načíst.');
  return res.text();
}
