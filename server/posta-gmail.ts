/** Gmail přes Gmail API – přihlášení sdílí s Google Kalendářem (server/google.ts). */
import { googleApi, googleStatus } from './google.ts';
import type { Schranka, SeznamVolby, Zprava } from './posta-typy.ts';

const B = '/gmail/v1/users/me';
const b64url = (buf: Buffer) => buf.toString('base64url');

interface GMeta {
  id: string;
  threadId: string;
  labelIds?: string[];
  snippet?: string;
  internalDate?: string;
  payload?: { headers?: { name: string; value: string }[]; mimeType?: string; parts?: { filename?: string }[] };
}

const header = (m: GMeta, name: string) => m.payload?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? '';

/** „Jan Novák <jan@x.cz>“ → jméno a adresa */
export function splitAddress(raw: string): { name: string; email: string } {
  const m = raw.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  if (m) return { name: m[1].trim() || m[2], email: m[2].trim() };
  return { name: raw.trim(), email: raw.trim() };
}

const decodeEntities = (s: string) => s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');

let cachedEmail: string | null = null;

export const gmail: Schranka = {
  id: 'gmail',
  async pripojeno() {
    const s = await googleStatus();
    return s.connected && s.gmail;
  },
  async email() {
    if (cachedEmail) return cachedEmail;
    const p = (await googleApi(`${B}/profile`)) as { emailAddress?: string };
    cachedEmail = p.emailAddress ?? null;
    return cachedEmail;
  },
  async seznam(v: SeznamVolby): Promise<Zprava[]> {
    // bez hledání jen doručená pošta, s hledáním celá schránka (kromě koše a spamu)
    const q = [v.hledat ? '' : 'in:inbox', v.jenNeprectene ? 'is:unread' : '', v.hledat ?? ''].filter(Boolean).join(' ');
    const list = (await googleApi(`${B}/messages?maxResults=${v.pocet}&q=${encodeURIComponent(q)}`)) as {
      messages?: { id: string }[];
    };
    const metas = await Promise.all(
      (list.messages ?? []).map(
        (m) =>
          googleApi(`${B}/messages/${m.id}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Subject&metadataHeaders=List-Unsubscribe&metadataHeaders=Precedence`) as Promise<GMeta>,
      ),
    );
    return metas.map((m) => {
      const from = splitAddress(header(m, 'From'));
      return {
        id: `gmail:${m.id}`,
        ucet: 'gmail' as const,
        od: from.name,
        odEmail: from.email,
        komu: header(m, 'To'),
        predmet: header(m, 'Subject') || '(bez předmětu)',
        datum: new Date(Number(m.internalDate ?? Date.now())).toISOString(),
        ukazka: decodeEntities(m.snippet ?? ''),
        neprectena: !!m.labelIds?.includes('UNREAD'),
        prilohy: m.payload?.mimeType === 'multipart/mixed',
        hromadna: !!header(m, 'List-Unsubscribe') || /bulk|list/i.test(header(m, 'Precedence')),
        kategorie: m.labelIds?.find((l) => l.startsWith('CATEGORY_') && l !== 'CATEGORY_PERSONAL')?.slice(9).toLowerCase(),
      };
    });
  },
  async surova(id) {
    const m = (await googleApi(`${B}/messages/${encodeURIComponent(id)}?format=raw`)) as { raw: string };
    return Buffer.from(m.raw, 'base64url');
  },
  async oznacitPrectene(id) {
    await googleApi(`${B}/messages/${encodeURIComponent(id)}/modify`, { method: 'POST', body: { removeLabelIds: ['UNREAD'] } });
  },
  async ulozitKoncept(mime, vlakno) {
    const d = (await googleApi(`${B}/drafts`, { method: 'POST', body: { message: { raw: b64url(mime), ...(vlakno ? { threadId: vlakno } : {}) } } })) as { id: string };
    return d.id;
  },
  async smazatKoncept(id) {
    await googleApi(`${B}/drafts/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
  },
  async odeslat(mime, _prijemci, vlakno) {
    await googleApi(`${B}/messages/send`, { method: 'POST', body: { raw: b64url(mime), ...(vlakno ? { threadId: vlakno } : {}) } });
  },
  async neprectene() {
    const l = (await googleApi(`${B}/labels/INBOX`)) as { messagesUnread?: number };
    return l.messagesUnread ?? 0;
  },
};

/** Id vlákna Gmailu pro odpověď ve stejném vlákně. */
export async function gmailThread(id: string): Promise<string | undefined> {
  const m = (await googleApi(`${B}/messages/${encodeURIComponent(id)}?format=minimal`)) as { threadId?: string };
  return m.threadId;
}
