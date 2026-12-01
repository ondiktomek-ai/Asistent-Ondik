/**
 * Centrum.cz (a obecně jakákoli schránka přes IMAP/SMTP).
 * Heslo zadává uživatel sám v panelu Pošťáka; ukládá se zašifrované (server/secret.ts).
 */
import { ImapFlow } from 'imapflow';
import nodemailer from 'nodemailer';
import { readJson, writeJson } from './store.ts';
import { protect, unprotect } from './secret.ts';
import type { Schranka, SeznamVolby, Zprava } from './posta-typy.ts';

const FILE = 'posta-centrum.json';

interface ImapConfig {
  email: string;
  heslo: string; // zašifrované
  imap: string; // host:port
  smtp: string; // host:port
  /** odesílání (SMTP) funguje; když ne, Pošťák jen čte a koncepty ukládá do schránky */
  odesilani?: boolean;
  /** přihlašovací jméno pro SMTP (celá adresa, nebo jen část před @) */
  smtpUser?: string;
  /** proč odesílání nejde (hláška serveru) */
  smtpChyba?: string;
}

export const CENTRUM_DEFAULT = { imap: 'imap.centrum.cz:993', smtp: 'smtp.centrum.cz:465' };

let config: ImapConfig | null | undefined;
async function load(): Promise<ImapConfig | null> {
  if (config === undefined) config = await readJson<ImapConfig | null>(FILE, null);
  return config;
}

const hostPort = (s: string, def: number) => {
  const [host, port] = s.trim().split(':');
  return { host, port: Number(port) || def };
};

function client(c: ImapConfig, pass: string) {
  const { host, port } = hostPort(c.imap, 993);
  return new ImapFlow({ host, port, secure: port === 993, auth: { user: c.email, pass }, logger: false, socketTimeout: 60_000 });
}

/** Otevře spojení, udělá práci a zase se odhlásí (krátká spojení – žádné visící připojení). */
async function withImap<T>(fn: (cl: ImapFlow) => Promise<T>): Promise<T> {
  const c = await load();
  if (!c) throw new Error('Centrum zatím není propojené – v panelu Pošťáka zadej e-mail a heslo.');
  const cl = client(c, await unprotect(c.heslo));
  await cl.connect();
  try {
    return await fn(cl);
  } finally {
    await cl.logout().catch(() => {});
  }
}

function friendly(err: unknown): Error {
  const e = err as { authenticationFailed?: boolean; responseText?: string; code?: string; message?: string };
  if (e?.authenticationFailed || /AUTHENTICATIONFAILED|Invalid credentials|LOGIN failed/i.test(`${e?.responseText} ${e?.message}`)) {
    return new Error('Centrum odmítlo přihlášení. Zkontroluj e-mail a heslo – a že máš v nastavení Centra povolený přístup přes IMAP (poštovní programy).');
  }
  if (e?.code === 'ENOTFOUND' || e?.code === 'ECONNREFUSED' || e?.code === 'ETIMEDOUT') return new Error(`Na poštovní server Centra se nejde připojit (${e.code}).`);
  return err instanceof Error ? err : new Error(String(err));
}

/** Zkusí odesílání (SMTP) na portech 465 i 587 a s celou adresou i jen jménem. Vrací, co funguje. */
async function findSmtp(c: ImapConfig, heslo: string): Promise<{ smtp: string; user: string } | { chyba: string }> {
  const { host, port } = hostPort(c.smtp, 465);
  const ports = [...new Set([port, 465, 587])];
  const users = [...new Set([c.email, c.email.split('@')[0]])];
  let last = '';
  for (const p of ports) {
    for (const user of users) {
      try {
        await nodemailer.createTransport({ host, port: p, secure: p === 465, connectionTimeout: 15_000, greetingTimeout: 15_000, auth: { user, pass: heslo } }).verify();
        return { smtp: `${host}:${p}`, user };
      } catch (err) {
        const e = err as { code?: string; response?: string; message?: string };
        last = String(e.response || e.message || e.code || err).slice(0, 200);
      }
    }
  }
  return { chyba: last };
}

/** Ověří přihlášení a uloží ho (heslo zašifrované). Čtení (IMAP) musí fungovat, odesílání je volitelné. */
export async function saveCentrum(input: { email?: string; heslo?: string; imap?: string; smtp?: string }): Promise<{ odesilani: boolean; smtpChyba?: string }> {
  const email = String(input.email ?? '').trim();
  const heslo = String(input.heslo ?? '');
  if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(email)) throw new Error('Zadej celou e-mailovou adresu (např. jmeno@centrum.cz).');
  if (!heslo) throw new Error('Zadej heslo.');
  const c: ImapConfig = { email, heslo: '', imap: String(input.imap || CENTRUM_DEFAULT.imap), smtp: String(input.smtp || CENTRUM_DEFAULT.smtp) };
  const cl = client(c, heslo);
  try {
    await cl.connect();
    await cl.logout();
  } catch (err) {
    throw friendly(err);
  }
  const smtp = await findSmtp(c, heslo);
  if ('chyba' in smtp) {
    c.odesilani = false;
    c.smtpChyba = smtp.chyba;
    console.warn(`[pošťák] Centrum: čtení funguje, odesílání ne (${smtp.chyba})`);
  } else {
    c.odesilani = true;
    c.smtp = smtp.smtp;
    c.smtpUser = smtp.user;
  }
  c.heslo = await protect(heslo);
  config = c;
  await writeJson(FILE, c);
  return { odesilani: !!c.odesilani, ...(c.smtpChyba ? { smtpChyba: c.smtpChyba } : {}) };
}

/** Umí Centrum odesílat? (null = nepropojeno) */
export async function centrumOdesilani(): Promise<{ odesilani: boolean; chyba: string | null } | null> {
  const c = await load();
  return c ? { odesilani: c.odesilani !== false, chyba: c.smtpChyba ?? null } : null;
}

export async function removeCentrum() {
  config = null;
  await writeJson(FILE, null);
}

async function specialFolder(cl: ImapFlow, use: '\\Drafts' | '\\Sent', fallbacks: string[]): Promise<string> {
  const boxes = await cl.list();
  const hit = boxes.find((b) => b.specialUse === use) ?? boxes.find((b) => fallbacks.some((f) => b.path.toLowerCase() === f.toLowerCase() || b.name.toLowerCase() === f.toLowerCase()));
  if (!hit) throw new Error(`Ve schránce jsem nenašel složku ${use === '\\Drafts' ? 'Koncepty' : 'Odeslané'}.`);
  return hit.path;
}

const addr = (a?: { name?: string; address?: string }[]) => a?.[0] ?? {};

export const centrum: Schranka = {
  id: 'centrum',
  async pripojeno() {
    return !!(await load());
  },
  async email() {
    return (await load())?.email ?? null;
  },
  async seznam(v: SeznamVolby): Promise<Zprava[]> {
    try {
      return await withImap(async (cl) => {
        const lock = await cl.getMailboxLock('INBOX');
        try {
          const crit = v.hledat ? { text: v.hledat, ...(v.jenNeprectene ? { seen: false } : {}) } : v.jenNeprectene ? { seen: false } : { all: true };
          const uids = ((await cl.search(crit, { uid: true })) || []).slice(-v.pocet);
          if (!uids.length) return [];
          const msgs = await cl.fetchAll(
            uids.join(','),
            { uid: true, envelope: true, flags: true, bodyStructure: true, internalDate: true, headers: ['list-unsubscribe', 'precedence'] },
            { uid: true },
          );
          return msgs
            .map((m) => {
              const from = addr(m.envelope?.from);
              const bs = JSON.stringify(m.bodyStructure ?? {});
              return {
                id: `centrum:${m.uid}`,
                ucet: 'centrum' as const,
                od: from.name || from.address || '',
                odEmail: from.address ?? '',
                komu: (m.envelope?.to ?? []).map((t) => t.address).join(', '),
                predmet: m.envelope?.subject || '(bez předmětu)',
                datum: new Date(m.envelope?.date ?? m.internalDate ?? Date.now()).toISOString(),
                ukazka: '',
                neprectena: !m.flags?.has('\\Seen'),
                prilohy: /"disposition":"attachment"/i.test(bs),
                hromadna: /list-unsubscribe|precedence:\s*(bulk|list)/i.test(m.headers?.toString() ?? ''),
              };
            })
            .sort((a, b) => b.datum.localeCompare(a.datum));
        } finally {
          lock.release();
        }
      });
    } catch (err) {
      throw friendly(err);
    }
  },
  async surova(uid) {
    return withImap(async (cl) => {
      const lock = await cl.getMailboxLock('INBOX');
      try {
        const m = await cl.fetchOne(uid, { source: true }, { uid: true });
        if (!m || !m.source) throw new Error('Zpráva už ve schránce není.');
        return m.source;
      } finally {
        lock.release();
      }
    });
  },
  async oznacitPrectene(uid) {
    await withImap(async (cl) => {
      const lock = await cl.getMailboxLock('INBOX');
      try {
        await cl.messageFlagsAdd(uid, ['\\Seen'], { uid: true });
      } finally {
        lock.release();
      }
    });
  },
  async ulozitKoncept(mime) {
    return withImap(async (cl) => {
      const folder = await specialFolder(cl, '\\Drafts', ['Drafts', 'Koncepty', 'Rozepsané']);
      const r = await cl.append(folder, mime, ['\\Draft', '\\Seen']);
      return `${folder}|${r && r.uid ? r.uid : ''}`;
    });
  },
  async smazatKoncept(id) {
    const [folder, uid] = id.split('|');
    if (!folder || !uid) return;
    await withImap(async (cl) => {
      const lock = await cl.getMailboxLock(folder);
      try {
        await cl.messageDelete(uid, { uid: true });
      } finally {
        lock.release();
      }
    }).catch(() => {});
  },
  async odeslat(mime, prijemci) {
    const c = await load();
    if (!c) throw new Error('Centrum není propojené.');
    if (c.odesilani === false) {
      throw new Error('Centrum z městečka neodesílá (server odmítl přihlášení k odesílání). Koncept najdeš v Centru ve složce Koncepty a odešleš ho tam.');
    }
    const { host, port } = hostPort(c.smtp, 465);
    const t = nodemailer.createTransport({ host, port, secure: port === 465, auth: { user: c.smtpUser ?? c.email, pass: await unprotect(c.heslo) } });
    await t.sendMail({ envelope: { from: c.email, to: prijemci }, raw: mime });
    // kopie do Odeslaných (SMTP ji tam samo nedá)
    await withImap(async (cl) => {
      const folder = await specialFolder(cl, '\\Sent', ['Sent', 'Odeslané', 'Odeslana posta', 'Sent Items']);
      await cl.append(folder, mime, ['\\Seen']);
    }).catch((err) => console.warn('[pošťák] kopie do Odeslaných se neuložila:', err instanceof Error ? err.message : err));
  },
  async neprectene() {
    return withImap(async (cl) => {
      const s = await cl.status('INBOX', { unseen: true });
      return s ? (s.unseen ?? 0) : 0;
    });
  },
};
