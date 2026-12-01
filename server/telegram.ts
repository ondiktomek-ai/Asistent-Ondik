/**
 * Telegram bot městečka – upozornění do telefonu a chat s Ondikem odkudkoli.
 * Jen oficiální Bot API (fetch), žádná knihovna. Token je uložený zašifrovaně (server/secret.ts).
 * Bot poslouchá JEN jeden spárovaný chat (párovací kód z městečka) – ostatním neodpovídá.
 * Zprávy jdou přes servery Telegramu (nejsou koncově šifrované).
 */
import { randomInt } from 'node:crypto';
import { readJson, writeJson } from './store.ts';
import { protect, unprotect } from './secret.ts';

const FILE = 'telegram.json';
const API = 'https://api.telegram.org';

interface TgConfig {
  token: string; // zašifrovaný
  bot: string; // @jméno bota
  chatId: number | null;
  /** jméno v Telegramu (jen pro zobrazení) */
  komu: string | null;
  /** jednorázový kód pro spárování */
  kod: string | null;
}

let cfg: TgConfig | null | undefined;
const load = async () => (cfg === undefined ? (cfg = await readJson<TgConfig | null>(FILE, null)) : cfg);
const save = async () => writeJson(FILE, cfg ?? null);

async function call<T>(method: string, body: Record<string, unknown> = {}, token?: string, timeoutMs = 20_000): Promise<T> {
  const t = token ?? (await unprotect((await load())!.token));
  const res = await fetch(`${API}/bot${t}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const j = (await res.json().catch(() => ({}))) as { ok?: boolean; result?: T; description?: string };
  if (!j.ok) throw new Error(`Telegram: ${j.description ?? `HTTP ${res.status}`}`);
  return j.result as T;
}

const newCode = () => `ondi-${randomInt(1000, 9999)}`;

/** Uloží token bota (ověří ho u Telegramu) a připraví párovací kód. */
export async function nastavitBota(tokenRaw: string) {
  const token = String(tokenRaw ?? '').trim();
  if (!/^\d{6,12}:[\w-]{30,}$/.test(token)) throw new Error('Token od BotFathera má tvar jako 123456789:AAH…  – zkopíruj ho celý.');
  const me = await call<{ username: string }>('getMe', {}, token);
  cfg = { token: await protect(token), bot: me.username, chatId: null, komu: null, kod: newCode() };
  await save();
  startTelegram();
  return telegramStav();
}

export async function odpojitBota() {
  cfg = null;
  await save();
}

export async function telegramStav() {
  const c = await load();
  return { nastaveno: !!c, bot: c?.bot ?? null, sparovano: !!c?.chatId, komu: c?.komu ?? null, kod: c && !c.chatId ? c.kod : null };
}

export type Tlacitko = { text: string; akce: string };

/** Pošle zprávu do spárovaného chatu. Vrací false, když bot není připravený. */
export async function poslat(text: string, tlacitka: Tlacitko[] = []): Promise<boolean> {
  const c = await load();
  if (!c?.chatId) return false;
  await call('sendMessage', {
    chat_id: c.chatId,
    text: text.slice(0, 4000),
    disable_web_page_preview: true,
    ...(tlacitka.length ? { reply_markup: { inline_keyboard: [tlacitka.map((b) => ({ text: b.text, callback_data: b.akce.slice(0, 64) }))] } } : {}),
  });
  return true;
}

// ---------------------------------------------------------------- příjem zpráv (long polling)

type Handler = {
  /** zpráva od uživatele (ne příkaz) → odpověď */
  zprava: (text: string) => Promise<string>;
  /** stisknuté tlačítko u upozornění → krátké potvrzení */
  akce: (akce: string) => Promise<string>;
  /** /stav */
  stav: () => Promise<string>;
};
let handler: Handler | null = null;
export const onTelegram = (h: Handler) => {
  handler = h;
};

interface Update {
  update_id: number;
  message?: { chat: { id: number; type: string }; from?: { first_name?: string; username?: string }; text?: string };
  callback_query?: { id: string; data?: string; message?: { chat: { id: number } } };
}

let polling = false;

async function handle(u: Update) {
  const c = await load();
  if (!c) return;
  if (u.message?.text) {
    const chat = u.message.chat.id;
    const text = u.message.text.trim();
    if (!c.chatId) {
      // párování: kdo pošle kód z městečka, toho chat se uloží
      if (c.kod && text.toLowerCase() === c.kod) {
        c.chatId = chat;
        c.komu = u.message.from?.first_name ?? u.message.from?.username ?? null;
        c.kod = null;
        await save();
        await poslat('✅ Spárováno! Sem ti budou chodit upozornění z OndiVerse.\n\nMůžeš mi i psát – odpoví ti Ondik (a jeho tým). Příkaz /stav ukáže krátký přehled.');
      } else {
        await call('sendMessage', { chat_id: chat, text: 'Ahoj! Pro spárování pošli kód, který ti ukazuje OndiVerse (🔔 → Nastavení).' }).catch(() => {});
      }
      return;
    }
    if (chat !== c.chatId) return; // cizí chat – ignorovat
    if (!handler) return;
    if (text === '/start' || text === '/pomoc') {
      await poslat('Jsem bot městečka OndiVerse. Posílám upozornění (pošta, faktury, kalendář) a přeposílám tvoje zprávy Ondikovi.\n/stav – krátký přehled');
      return;
    }
    if (text === '/stav') {
      await poslat(await handler.stav());
      return;
    }
    await call('sendChatAction', { chat_id: chat, action: 'typing' }).catch(() => {});
    const typing = setInterval(() => void call('sendChatAction', { chat_id: chat, action: 'typing' }).catch(() => {}), 4500);
    try {
      await poslat(await handler.zprava(text));
    } catch (err) {
      await poslat(`⚠️ ${err instanceof Error ? err.message : 'Něco se nepovedlo.'}`);
    } finally {
      clearInterval(typing);
    }
    return;
  }
  const q = u.callback_query;
  if (q?.data && q.message?.chat.id === c.chatId && handler) {
    let odpoved = '';
    try {
      odpoved = await handler.akce(q.data);
    } catch (err) {
      odpoved = `⚠️ ${err instanceof Error ? err.message : 'Nepovedlo se.'}`;
    }
    await call('answerCallbackQuery', { callback_query_id: q.id, text: odpoved.slice(0, 190) }).catch(() => {});
    if (odpoved.length > 60) await poslat(odpoved);
  }
}

/** Spustí poslouchání (long polling). Bezpečné volat opakovaně. */
export function startTelegram() {
  if (polling) return;
  polling = true;
  void (async () => {
    let offset = 0;
    while (polling) {
      const c = await load();
      if (!c) {
        polling = false;
        return;
      }
      try {
        const updates = await call<Update[]>('getUpdates', { offset, timeout: 50, allowed_updates: ['message', 'callback_query'] }, undefined, 60_000);
        for (const u of updates) {
          offset = u.update_id + 1;
          await handle(u).catch((err) => console.warn('[telegram]', err instanceof Error ? err.message : err));
        }
      } catch (err) {
        // bez internetu / po spánku – chvíli počkat a zkusit znovu
        if (!/abort|timeout/i.test(String(err))) console.warn('[telegram] příjem zpráv:', err instanceof Error ? err.message : err);
        await new Promise((r) => setTimeout(r, 30_000));
      }
    }
  })();
}
