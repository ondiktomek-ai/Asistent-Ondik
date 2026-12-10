/**
 * Hlasový/psaný povel „stop“ – okamžitě zastaví všechny akce na obrazovce počítače.
 * Sdílí ho Jarvis v prohlížeči i server (chat, Telegram).
 */

/** Celá zpráva je jen povel k zastavení („stop“, „stůj“, „zastav to“…), ne delší věta. */
export function jeStopAkci(text: string): boolean {
  const t = text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[.,!?;:„“"'–-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return /^(jarvis[ie]? )?(stop( stop)*|stuj|stujte|zastav( to| vse| se)?|zastavit|prestan( s tim)?|dost)( jarvis[ie]?)?$/.test(t);
}
