/**
 * Obnova po výpadku (server/net.ts): opakování za 1, 5 a 15 minut, restart služby až po 3 opakováních
 * při funkčním internetu, bez internetu nic. Hodiny jsou falešné (mock.timers), internet podvržený
 * (fetch i DNS) – test nic skutečně nestahuje.
 */
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { dobehnout, nastavitFetch, pripravitTest } from './pomocnik.ts';

pripravitTest('obnova');
// DNS dotaz v checkInternet() – podvržený, ať test nesahá na síť
const dnsLookup = mock.fn(async () => ({ address: '192.0.2.1', family: 4 }));
mock.module('node:dns/promises', { exports: { lookup: dnsLookup } });
const net = await import('../server/net.ts');

const MIN = 60_000;
let hlasky: string[] = [];
const exit = mock.method(process, 'exit', ((code?: number) => {
  throw new Error(`process.exit(${code}) se v testu volat nesmí`);
}) as never);

beforeEach(() => {
  hlasky = [];
  mock.method(console, 'warn', (...a: unknown[]) => hlasky.push(a.join(' ')));
  mock.method(console, 'log', (...a: unknown[]) => hlasky.push(a.join(' ')));
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: new Date('2026-12-02T10:00:00Z') });
});

afterEach(() => {
  mock.timers.reset();
  mock.restoreAll();
  nastavitFetch(null);
});

const internetFunguje = () => nastavitFetch((url) => (/google\.com|cloudflare\.com/.test(url) ? new Response(null, { status: 204 }) : undefined));
const internetNejde = () => nastavitFetch(() => undefined);

/** Spojení se přerušilo (síťová chyba – restart spojení má smysl). */
const pretrzeni = () => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('socket'), { code: 'ECONNRESET' }) });

/** Posune falešné hodiny a nechá doběhnout opakovaný pokus i kontrolu internetu. */
async function pockat(ms: number) {
  mock.timers.tick(ms);
  await dobehnout(10);
}

function sluzba(id: string, chyba: () => unknown) {
  let resets = 0;
  let pokusy = 0;
  let funguje = false;
  net.onServiceReset(id, () => {
    resets++;
  });
  const run = net.guarded(id, `Služba ${id}`, async () => {
    pokusy++;
    if (funguje) return 'ok';
    throw chyba();
  });
  const stav = () => net.servicesHealth().find((s) => s.id === id)!;
  return {
    start: async () => {
      await run().catch(() => {});
      await dobehnout(10);
    },
    resets: () => resets,
    pokusy: () => pokusy,
    opravit: () => (funguje = true),
    stav,
  };
}

describe('obnova po výpadku', () => {
  test('opakuje za 1, 5 a 15 min; službu restartuje až po 3. neúspěšném opakování (internet funguje)', async () => {
    internetFunguje();
    const s = sluzba('a', pretrzeni);
    await s.start();
    assert.equal(s.stav().failures, 1);
    assert.equal(s.stav().ok, false);
    assert.equal(s.stav().nextRetry, new Date(Date.now() + MIN).toISOString());
    assert.match(s.stav().lastError ?? '', /spojení se přerušilo \(ECONNRESET\)/);

    await pockat(MIN - 1);
    assert.equal(s.pokusy(), 1, 'před uplynutím minuty se nezkouší');
    await pockat(1);
    assert.equal(s.pokusy(), 2);
    assert.equal(s.stav().failures, 2);

    await pockat(5 * MIN);
    assert.equal(s.pokusy(), 3);
    assert.equal(s.resets(), 0);

    await pockat(15 * MIN); // 3. opakování (21 min od začátku výpadku)
    assert.equal(s.pokusy(), 4);
    assert.equal(s.resets(), 1, 'po 3 neúspěšných opakováních se služba restartuje');
    assert.ok(hlasky.some((h) => /restartuji službu/.test(h)));
    assert.equal(s.stav().nextRetry, new Date(Date.now() + MIN).toISOString(), 'po restartu zkusí znovu za minutu');

    // nepomohlo ani to → celý server; bez spouštěče (MESTECKO_SMYCKA) jen varuje a dál zkouší
    await pockat(MIN);
    assert.equal(s.pokusy(), 5);
    assert.equal(s.resets(), 1);
    assert.ok(hlasky.some((h) => /server by se měl restartovat, ale neběží přes spouštěč/.test(h)));
    assert.equal(exit.mock.callCount(), 0);

    // služba se vzpamatuje → vše se vynuluje
    s.opravit();
    await pockat(15 * MIN);
    assert.equal(s.stav().ok, true);
    assert.equal(s.stav().failures, 0);
    assert.equal(s.stav().nextRetry, null);
    assert.ok(hlasky.some((h) => /zase funguje/.test(h)));
    assert.ok(dnsLookup.mock.callCount() > 0, 'DNS šlo přes podvrh, ne do sítě');
  });

  test('bez internetu se nic nerestartuje, jen se dál zkouší (každých 15 min)', async () => {
    internetNejde();
    const s = sluzba('b', pretrzeni);
    await s.start();
    for (const ms of [1, 5, 15, 15, 15, 15].map((m) => m * MIN)) await pockat(ms);
    assert.equal(s.pokusy(), 7);
    assert.equal(s.resets(), 0);
    assert.ok(hlasky.some((h) => /\[síť\]/.test(h)), 'do logu jde, že chybí internet');
    assert.equal(hlasky.filter((h) => /\[síť\]/.test(h)).length, 1, 'stejná zpráva o síti jen jednou');
  });

  test('chyba služby samotné (HTTP 500, špatný klíč) restart nespustí', async () => {
    internetFunguje();
    const s = sluzba('c', () => Object.assign(new Error('Internal Server Error'), { status: 500 }));
    await s.start();
    for (const ms of [1, 5, 15, 15, 15].map((m) => m * MIN)) await pockat(ms);
    assert.equal(s.pokusy(), 6);
    assert.equal(s.resets(), 0);
  });

  test('rychlé opakované chyby (klikání) rozvrh nezkracují ani nepočítají', async () => {
    internetFunguje();
    const s = sluzba('d', pretrzeni);
    for (let i = 0; i < 6; i++) await s.start();
    assert.equal(s.pokusy(), 6);
    assert.equal(s.stav().failures, 1);
    assert.equal(s.stav().nextRetry, new Date(Date.now() + MIN).toISOString());
    assert.equal(s.resets(), 0);
  });
});

describe('srozumitelná příčina chyby', () => {
  test('netError najde kód v řetězci příčin', () => {
    assert.match(net.netError(pretrzeni()), /^fetch failed – spojení se přerušilo \(ECONNRESET\)$/);
    const dns = Object.assign(new TypeError('fetch failed'), { cause: { cause: { code: 'ENOTFOUND' } } });
    assert.match(net.netError(dns), /DNS/);
    assert.equal(net.netError(new Error('něco jiného')), 'něco jiného');
    assert.equal(net.netCause(Object.assign(new Error('x'), { name: 'TimeoutError' }))?.code, 'TimeoutError');
  });
});
