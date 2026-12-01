/**
 * Kdo smí do městečka:
 * - jen tento počítač, domácí síť (Wi-Fi/kabel) a Tailscale – z internetu ne (PRISTUP=vse to vypne),
 * - po 8 špatných heslech během 15 minut se daná adresa na 15 minut zablokuje (zkoušení hesel).
 */
import type { IncomingMessage } from 'node:http';

function ipv4(a: string): number[] | null {
  const m = a.replace(/^::ffff:/i, '').match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  return m ? m.slice(1).map(Number) : null;
}

/** Soukromá nebo místní adresa (ne veřejný internet). */
export function isPrivateAddress(addr: string): boolean {
  const v4 = ipv4(addr);
  if (v4) {
    const [a, b] = v4;
    return (
      a === 127 || // tento počítač
      a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || // domácí sítě
      (a === 100 && b >= 64 && b <= 127) || // Tailscale (100.64.0.0/10)
      (a === 169 && b === 254) // přímé propojení
    );
  }
  const a = addr.toLowerCase();
  return a === '::1' || /^fe[89ab]/.test(a) || /^f[cd]/.test(a); // místní IPv6, ULA (i Tailscale fd7a:…)
}

export const remoteAddress = (req: IncomingMessage) => req.socket.remoteAddress ?? '';

export function networkAllowed(req: IncomingMessage): boolean {
  if (process.env.PRISTUP === 'vse') return true;
  return isPrivateAddress(remoteAddress(req));
}

// ---------------------------------------------------------------- zkoušení hesel

const WINDOW = 15 * 60_000;
const MAX_FAILS = 8;
const fails = new Map<string, { count: number; first: number; blockedUntil: number }>();

/** Za kolik vteřin smí adresa zkusit heslo znovu (0 = hned). */
export function blockedFor(req: IncomingMessage): number {
  const f = fails.get(remoteAddress(req));
  return f && f.blockedUntil > Date.now() ? Math.ceil((f.blockedUntil - Date.now()) / 1000) : 0;
}

const isLoopback = (ip: string) => ip === '::1' || /^(::ffff:)?127\./.test(ip);

export function recordFailure(req: IncomingMessage) {
  const ip = remoteAddress(req);
  // tento počítač se nikdy nezablokuje (kdo sedí u něj, má k městečku přístup tak jako tak)
  if (isLoopback(ip)) return;
  const now = Date.now();
  let f = fails.get(ip);
  if (!f || now - f.first > WINDOW) f = { count: 0, first: now, blockedUntil: 0 };
  f.count += 1;
  if (f.count >= MAX_FAILS) {
    f.blockedUntil = now + WINDOW;
    console.warn(`[přístup] ${ip}: ${f.count} špatných hesel – blokuji na 15 minut.`);
  }
  fails.set(ip, f);
  if (fails.size > 1000) for (const [k, v] of fails) if (now - v.first > WINDOW && v.blockedUntil < now) fails.delete(k);
}

export function recordSuccess(req: IncomingMessage) {
  fails.delete(remoteAddress(req));
}
