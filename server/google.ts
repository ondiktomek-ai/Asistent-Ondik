/**
 * Přihlášení přes Google (OAuth 2.0, typ klienta „Desktop app“) a volání Google API.
 * Vše běží jen u tebe na počítači: přihlašovací údaje aplikace i tokeny jsou v data/.
 * Bez dalších knihoven – jen fetch na oficiální adresy Googlu.
 */
import { serviceFailed, serviceOk } from './net.ts';
import { randomBytes } from 'node:crypto';
import { chmod } from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR, readJson, writeJson } from './store.ts';

const CLIENT_FILE = 'google-client.json';
const TOKEN_FILE = 'google-token.json';

/** Kalendář: čtení i zápis událostí + čtení kalendáře (kvůli volným termínům). Gmail: čtení, štítky, koncepty, odeslání. */
const GMAIL_MODIFY = 'https://www.googleapis.com/auth/gmail.modify';
/** Google Disk: jen soubory, které vytvoří městečko (zálohy) – ostatní tvoje soubory nevidí. */
const DRIVE_FILE = 'https://www.googleapis.com/auth/drive.file';
export const GOOGLE_SCOPES = [
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.readonly',
  GMAIL_MODIFY,
  'https://www.googleapis.com/auth/gmail.send',
  DRIVE_FILE,
];

interface GoogleClient {
  clientId: string;
  clientSecret: string;
}

interface GoogleToken {
  access_token: string;
  refresh_token: string;
  expires_at: number;
  email: string | null;
  scope: string;
  /** Kdy ses přihlásil (v testovacím režimu Googlu platí přihlášení 7 dní). */
  obtained_at?: number;
}

/** Jak dlouho platí přihlášení u aplikace v testovacím režimu Googlu. */
export const GOOGLE_LOGIN_DAYS = Number(process.env.GOOGLE_PRIHLASENI_DNI || 7);

async function loadClient(): Promise<GoogleClient | null> {
  if (process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) {
    return { clientId: process.env.GOOGLE_CLIENT_ID, clientSecret: process.env.GOOGLE_CLIENT_SECRET };
  }
  const c = await readJson<GoogleClient | null>(CLIENT_FILE, null);
  return c?.clientId && c?.clientSecret ? c : null;
}

let token: GoogleToken | null | undefined;
async function loadToken(): Promise<GoogleToken | null> {
  if (token === undefined) token = await readJson<GoogleToken | null>(TOKEN_FILE, null);
  return token;
}

async function saveSecret(name: string, value: unknown) {
  await writeJson(name, value);
  try {
    await chmod(path.join(DATA_DIR, name), 0o600);
  } catch {
    // na Windows práva nejdou nastavit stejně – soubor je stejně jen ve tvém profilu
  }
}

export async function saveClient(clientId: string, clientSecret: string) {
  const id = clientId.trim();
  const secret = clientSecret.trim();
  if (!/\.apps\.googleusercontent\.com$/.test(id)) throw new Error('Client ID má končit na „.apps.googleusercontent.com“.');
  if (secret.length < 10) throw new Error('Client secret vypadá moc krátce – zkopíruj ho celý.');
  await saveSecret(CLIENT_FILE, { clientId: id, clientSecret: secret });
}

export async function googleStatus() {
  const [client, tok] = await Promise.all([loadClient(), loadToken()]);
  const connected = !!tok?.refresh_token;
  // Starší přihlášení nemají datum – počítáme od chvíle, kdy jsme si toho všimli.
  if (connected && tok && !tok.obtained_at) {
    tok.obtained_at = Date.now();
    await saveSecret(TOKEN_FILE, tok);
  }
  const loginExpires = connected && tok?.obtained_at && GOOGLE_LOGIN_DAYS > 0 ? tok.obtained_at + GOOGLE_LOGIN_DAYS * 86_400_000 : null;
  const scopes = (tok?.scope ?? '').split(' ');
  const gmail = connected && scopes.includes(GMAIL_MODIFY);
  const drive = connected && scopes.includes(DRIVE_FILE);
  return { configured: !!client, connected, email: tok?.email ?? null, loginExpires, gmail, drive };
}

// ---------------------------------------------------------------- OAuth

/** Odkud přihlášení začalo (kam se po návratu vrátit): kalendář Chronose, nebo pošta Pošťáka. */
export type AuthOrigin = 'kalendar' | 'posta';
const pendingStates = new Map<string, { exp: number; from: AuthOrigin }>();

export async function authUrl(redirectUri: string, from: AuthOrigin = 'kalendar'): Promise<string> {
  const client = await loadClient();
  if (!client) throw new Error('Nejdřív vlož Client ID a Client secret (v panelu Chronose, záložka Kalendář).');
  const state = randomBytes(16).toString('hex');
  pendingStates.set(state, { exp: Date.now() + 10 * 60_000, from });
  const params = new URLSearchParams({
    client_id: client.clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: GOOGLE_SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}

async function tokenRequest(body: Record<string, string>) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body),
    signal: AbortSignal.timeout(15000),
  });
  const j = (await res.json()) as Record<string, any>;
  if (!res.ok) throw new Error(`Google: ${j.error_description || j.error || res.status}`);
  return j;
}

/** Odkud přihlášení začalo (bez spotřebování „state“) – kvůli návratu na správný panel i při chybě. */
export const authOrigin = (state: string): AuthOrigin => pendingStates.get(state)?.from ?? 'kalendar';

export async function finishAuth(code: string, state: string, redirectUri: string) {
  const pending = pendingStates.get(state);
  pendingStates.delete(state);
  if (!pending || pending.exp < Date.now()) throw new Error('Přihlášení vypršelo nebo nepochází z městečka. Zkus to znovu.');
  const client = await loadClient();
  if (!client) throw new Error('Chybí Client ID a secret.');
  const j = await tokenRequest({
    code,
    client_id: client.clientId,
    client_secret: client.clientSecret,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code',
  });
  if (!j.refresh_token) throw new Error('Google nevrátil trvalé přihlášení. Odeber městečku přístup v účtu Google a zkus to znovu.');
  token = { access_token: j.access_token, refresh_token: j.refresh_token, expires_at: Date.now() + (j.expires_in ?? 3600) * 1000, email: null, scope: j.scope ?? '', obtained_at: Date.now() };
  await saveSecret(TOKEN_FILE, token);
  // e-mail účtu = ID hlavního kalendáře
  try {
    const cal = (await googleApi('/calendar/v3/calendars/primary')) as { id?: string };
    token.email = cal.id ?? null;
    await saveSecret(TOKEN_FILE, token);
  } catch {
    // nevadí, e-mail je jen pro zobrazení
  }
}

async function accessToken(force = false): Promise<string> {
  const tok = await loadToken();
  if (!tok) throw new NotConnectedError();
  if (!force && tok.expires_at - Date.now() > 60_000) return tok.access_token;
  const client = await loadClient();
  if (!client) throw new NotConnectedError();
  try {
    const j = await tokenRequest({
      client_id: client.clientId,
      client_secret: client.clientSecret,
      refresh_token: tok.refresh_token,
      grant_type: 'refresh_token',
    });
    tok.access_token = j.access_token;
    tok.expires_at = Date.now() + (j.expires_in ?? 3600) * 1000;
    if (j.refresh_token) tok.refresh_token = j.refresh_token;
    await saveSecret(TOKEN_FILE, tok);
    return tok.access_token;
  } catch (err) {
    if (err instanceof Error && /invalid_grant|expired|revoked/i.test(err.message)) {
      // Google přihlášení zrušil (např. testovací režim po 7 dnech) – zapomeneme ho,
      // aby panel Chronose hned nabídl nové přihlášení.
      token = null;
      await writeJson(TOKEN_FILE, null);
      throw new Error('Přihlášení ke Googlu vypršelo. V panelu Chronose (záložka Kalendář) nebo Pošťáka se prosím přihlas znovu – stačí jedno kliknutí.');
    }
    throw err;
  }
}

export class NotConnectedError extends Error {
  constructor() {
    super('Google Kalendář zatím není propojený.');
  }
}

/** Volání Google API (cesta za https://www.googleapis.com). Při vypršení tokenu ho jednou obnoví. */
export async function googleApi(
  pathAndQuery: string,
  init: { method?: string; body?: unknown; raw?: { data: Buffer; contentType: string }; timeoutMs?: number } = {},
): Promise<unknown> {
  const service = pathAndQuery.startsWith('/gmail/') ? 'Gmail' : /^\/(upload\/)?drive\//.test(pathAndQuery) ? 'Google Disk' : 'Google Kalendář';
  const call = async (tok: string) =>
    fetch(`https://www.googleapis.com${pathAndQuery}`, {
      method: init.method ?? 'GET',
      headers: {
        Authorization: `Bearer ${tok}`,
        ...(init.raw ? { 'Content-Type': init.raw.contentType } : init.body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: init.raw ? new Uint8Array(init.raw.data) : init.body ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(init.timeoutMs ?? 20000),
    });
  let res: Response;
  try {
    res = await call(await accessToken());
    if (res.status === 401) res = await call(await accessToken(true));
    serviceOk('google', 'Google');
  } catch (err) {
    if (!(err instanceof NotConnectedError)) serviceFailed('google', 'Google', err);
    throw err;
  }
  if (res.status === 204) return null;
  const j = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!res.ok) {
    const m = String(j.error?.message ?? `HTTP ${res.status}`);
    if (service === 'Gmail' && /has not been used|is disabled/i.test(m)) {
      throw new Error('Gmail API není v tvém projektu Google Cloud zapnuté. V panelu Pošťáka je odkaz, kde ho jedním kliknutím povolíš.');
    }
    if (service === 'Google Disk' && /has not been used|is disabled/i.test(m)) {
      throw new Error('Google Drive API není v tvém projektu Google Cloud zapnuté – povol ho na console.cloud.google.com/apis/library/drive.googleapis.com.');
    }
    if (service === 'Google Disk' && res.status === 403 && /insufficient/i.test(m)) {
      throw new Error('Městečko zatím nemá povolený přístup ke Google Disku – přihlas se ke Googlu znovu (upozornění od Bita).');
    }
    if (service === 'Gmail' && res.status === 403 && /insufficient/i.test(m)) {
      throw new Error('Městečko zatím nemá povolený přístup ke Gmailu – v panelu Pošťáka se přihlas ke Googlu znovu.');
    }
    throw new Error(`${service}: ${m}`);
  }
  return j;
}

export async function disconnect() {
  const tok = await loadToken();
  if (tok?.refresh_token) {
    try {
      await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(tok.refresh_token)}`, { method: 'POST', signal: AbortSignal.timeout(10000) });
    } catch {
      // i bez odvolání token smažeme
    }
  }
  token = null;
  await writeJson(TOKEN_FILE, null);
}
