/**
 * Školní Outlook (Microsoft 365) přes Microsoft Graph.
 * Přihlášení: OAuth 2.0 + PKCE jako „veřejný klient“ (aplikace pro počítač) – bez hesla v městečku
 * i bez tajného klíče. Aplikaci si uživatel zaregistruje sám (návod v panelu Pošťáka);
 * škola může vyžadovat schválení správcem.
 */
import { createHash, randomBytes } from 'node:crypto';
import { readJson, writeJson } from './store.ts';
import { protect, unprotect } from './secret.ts';
import type { Schranka, SeznamVolby, Zprava } from './posta-typy.ts';

const CLIENT_FILE = 'posta-skola-klient.json';
const TOKEN_FILE = 'posta-skola-token.json';
const SCOPES = 'offline_access User.Read Mail.ReadWrite Mail.Send';
const GRAPH = 'https://graph.microsoft.com/v1.0';

interface MsClient {
  clientId: string;
  /** „organizations“ (jakákoli škola/firma) nebo id/doména školy */
  tenant: string;
}
interface MsToken {
  access: string;
  refresh: string; // zašifrovaný
  expires: number;
  email: string | null;
}

let client: MsClient | null | undefined;
let token: MsToken | null | undefined;
const loadClient = async () => (client === undefined ? (client = await readJson<MsClient | null>(CLIENT_FILE, null)) : client);
const loadToken = async () => (token === undefined ? (token = await readJson<MsToken | null>(TOKEN_FILE, null)) : token);

export async function saveSkolaClient(input: { clientId?: string; tenant?: string }) {
  const clientId = String(input.clientId ?? '').trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clientId)) {
    throw new Error('ID aplikace (klienta) má tvar jako 1a2b3c4d-1111-2222-3333-444455556666 – zkopíruj ho z přehledu aplikace.');
  }
  const tenant = String(input.tenant ?? '').trim() || 'organizations';
  if (!/^[\w.-]+$/.test(tenant)) throw new Error('Škola (tenant) má být doména školy, její ID, nebo „organizations“.');
  client = { clientId, tenant };
  await writeJson(CLIENT_FILE, client);
}

export async function skolaInfo() {
  const [c, t] = await Promise.all([loadClient(), loadToken()]);
  return { nastaveno: !!c, clientId: c?.clientId ?? null, tenant: c?.tenant ?? null, pripojeno: !!t?.refresh, email: t?.email ?? null };
}

const pending = new Map<string, { verifier: string; exp: number }>();

export async function skolaAuthUrl(redirectUri: string): Promise<string> {
  const c = await loadClient();
  if (!c) throw new Error('Nejdřív vlož ID aplikace z Microsoftu.');
  const state = randomBytes(16).toString('hex');
  const verifier = randomBytes(32).toString('base64url');
  pending.set(state, { verifier, exp: Date.now() + 10 * 60_000 });
  const p = new URLSearchParams({
    client_id: c.clientId,
    response_type: 'code',
    redirect_uri: redirectUri,
    response_mode: 'query',
    scope: SCOPES,
    state,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    prompt: 'select_account',
  });
  return `https://login.microsoftonline.com/${encodeURIComponent(c.tenant)}/oauth2/v2.0/authorize?${p}`;
}

async function tokenRequest(c: MsClient, body: Record<string, string>) {
  const res = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(c.tenant)}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: c.clientId, scope: SCOPES, ...body }),
    signal: AbortSignal.timeout(20_000),
  });
  const j = (await res.json().catch(() => ({}))) as Record<string, string>;
  if (!res.ok) throw new Error(msError(j));
  return j;
}

/** Srozumitelné hlášky k nejčastějším chybám přihlášení Microsoftu. */
function msError(j: Record<string, string>): string {
  const d = `${j.error ?? ''} ${j.error_description ?? ''}`;
  if (/AADSTS65001|AADSTS90094|admin.*(consent|approval)|consent_required/i.test(d)) {
    return 'Škola vyžaduje, aby aplikaci schválil správce (IT školy). Pošli mu ID aplikace a požádej o „admin consent“ pro oprávnění Mail.ReadWrite a Mail.Send.';
  }
  if (/AADSTS50011/i.test(d)) return 'Adresa pro návrat neodpovídá – v registraci aplikace přidej přesně adresu z návodu v panelu Pošťáka (platforma „Mobilní a desktopové aplikace“).';
  if (/AADSTS700016/i.test(d)) return 'Aplikace s tímhle ID nebyla nalezena. Zkontroluj ID aplikace a že je nastavená pro účty „v libovolném adresáři organizace“.';
  if (/AADSTS7000218/i.test(d)) return 'V registraci aplikace zapni „Povolit toky veřejných klientů“ (Authentication → Allow public client flows → Ano).';
  if (/invalid_grant/i.test(d)) return 'Přihlášení ke školnímu mailu vypršelo – v panelu Pošťáka se přihlas znovu.';
  return `Microsoft: ${j.error_description?.split('\r\n')[0] ?? j.error ?? 'přihlášení se nepovedlo'}`;
}

export async function skolaFinishAuth(code: string, state: string, redirectUri: string) {
  const p = pending.get(state);
  pending.delete(state);
  if (!p || p.exp < Date.now()) throw new Error('Přihlášení vypršelo nebo nepochází z městečka. Zkus to znovu.');
  const c = await loadClient();
  if (!c) throw new Error('Chybí ID aplikace.');
  const j = await tokenRequest(c, { grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: p.verifier });
  if (!j.refresh_token) throw new Error('Microsoft nevrátil trvalé přihlášení (chybí offline_access).');
  token = { access: j.access_token, refresh: await protect(j.refresh_token), expires: Date.now() + Number(j.expires_in ?? 3600) * 1000, email: null };
  await writeJson(TOKEN_FILE, token);
  try {
    const me = (await graph('/me?$select=mail,userPrincipalName')) as { mail?: string; userPrincipalName?: string };
    token.email = me.mail || me.userPrincipalName || null;
    await writeJson(TOKEN_FILE, token);
  } catch {
    // e-mail je jen pro zobrazení
  }
}

export const isSkolaState = (state: string) => pending.has(state);

export async function skolaDisconnect() {
  token = null;
  await writeJson(TOKEN_FILE, null);
}

async function access(force = false): Promise<string> {
  const t = await loadToken();
  const c = await loadClient();
  if (!t || !c) throw new Error('Školní mail zatím není propojený – v panelu Pošťáka se přihlas Microsoftem.');
  if (!force && t.expires - Date.now() > 60_000) return t.access;
  try {
    const j = await tokenRequest(c, { grant_type: 'refresh_token', refresh_token: await unprotect(t.refresh) });
    t.access = j.access_token;
    t.expires = Date.now() + Number(j.expires_in ?? 3600) * 1000;
    if (j.refresh_token) t.refresh = await protect(j.refresh_token);
    await writeJson(TOKEN_FILE, t);
    return t.access;
  } catch (err) {
    if (err instanceof Error && /vypršelo/.test(err.message)) await skolaDisconnect();
    throw err;
  }
}

/** Volání Graph API. `raw` = odpověď jako Buffer (MIME zprávy), `mime` = tělo je MIME zpráva. */
async function graph(path: string, init: { method?: string; body?: unknown; mime?: Buffer; raw?: boolean } = {}): Promise<unknown> {
  const call = async (tok: string) =>
    fetch(`${GRAPH}${path}`, {
      method: init.method ?? 'GET',
      headers: {
        Authorization: `Bearer ${tok}`,
        ...(init.mime ? { 'Content-Type': 'text/plain' } : init.body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: init.mime ? init.mime.toString('base64') : init.body ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
  let res = await call(await access());
  if (res.status === 401) res = await call(await access(true));
  if (init.raw && res.ok) return Buffer.from(await res.arrayBuffer());
  if (res.status === 202 || res.status === 204) return null;
  const j = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!res.ok) throw new Error(`Školní mail: ${j.error?.message ?? `HTTP ${res.status}`}`);
  return j;
}

interface GMsg {
  id: string;
  subject?: string;
  bodyPreview?: string;
  isRead?: boolean;
  hasAttachments?: boolean;
  receivedDateTime?: string;
  from?: { emailAddress?: { name?: string; address?: string } };
  toRecipients?: { emailAddress?: { address?: string } }[];
}

export const skola: Schranka = {
  id: 'skola',
  async pripojeno() {
    return !!(await loadToken())?.refresh;
  },
  async email() {
    return (await loadToken())?.email ?? null;
  },
  async seznam(v: SeznamVolby): Promise<Zprava[]> {
    const select = '$select=id,subject,bodyPreview,isRead,hasAttachments,receivedDateTime,from,toRecipients';
    const path = v.hledat
      ? `/me/messages?$top=${v.pocet}&${select}&$search=${encodeURIComponent(`"${v.hledat.replace(/"/g, '')}"`)}`
      : `/me/mailFolders/inbox/messages?$top=${v.pocet}&${select}&$orderby=receivedDateTime desc${v.jenNeprectene ? '&$filter=isRead eq false' : ''}`;
    const r = (await graph(path)) as { value?: GMsg[] };
    return (r.value ?? [])
      .filter((m) => !(v.hledat && v.jenNeprectene && m.isRead))
      .map((m) => ({
        id: `skola:${m.id}`,
        ucet: 'skola' as const,
        od: m.from?.emailAddress?.name || m.from?.emailAddress?.address || '',
        odEmail: m.from?.emailAddress?.address ?? '',
        komu: (m.toRecipients ?? []).map((t) => t.emailAddress?.address).join(', '),
        predmet: m.subject || '(bez předmětu)',
        datum: m.receivedDateTime ?? new Date().toISOString(),
        ukazka: m.bodyPreview ?? '',
        neprectena: !m.isRead,
        prilohy: !!m.hasAttachments,
      }))
      .sort((a, b) => b.datum.localeCompare(a.datum));
  },
  async surova(id) {
    return (await graph(`/me/messages/${encodeURIComponent(id)}/$value`, { raw: true })) as Buffer;
  },
  async oznacitPrectene(id) {
    await graph(`/me/messages/${encodeURIComponent(id)}`, { method: 'PATCH', body: { isRead: true } });
  },
  async ulozitKoncept(mime) {
    const m = (await graph('/me/messages', { method: 'POST', mime })) as { id: string };
    return m.id;
  },
  async smazatKoncept(id) {
    await graph(`/me/messages/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
  },
  async odeslat(mime) {
    await graph('/me/sendMail', { method: 'POST', mime });
  },
  async neprectene() {
    const f = (await graph('/me/mailFolders/inbox?$select=unreadItemCount')) as { unreadItemCount?: number };
    return f.unreadItemCount ?? 0;
  },
};
