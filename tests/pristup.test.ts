/** Přístup do městečka: kdo smí ze sítě a blokace po zkoušení hesel. */
import assert from 'node:assert/strict';
import type { IncomingMessage } from 'node:http';
import { afterEach, describe, mock, test } from 'node:test';
import { pripravitTest } from './pomocnik.ts';

pripravitTest('pristup');
const p = await import('../server/pristup.ts');

const req = (remoteAddress: string) => ({ socket: { remoteAddress } }) as unknown as IncomingMessage;

describe('isPrivateAddress', () => {
  const povolene = [
    '127.0.0.1',
    '::1',
    '::ffff:127.0.0.1',
    '10.0.0.5',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.20',
    '::ffff:192.168.0.10',
    '169.254.10.10',
    '100.64.0.1', // Tailscale
    '100.100.100.100',
    '100.127.255.254',
    'fd7a:115c:a1e0::1', // Tailscale IPv6
    'fc00::1',
    'fe80::1',
    'FE80::abcd',
  ];
  const zakazane = [
    '8.8.8.8',
    '1.1.1.1',
    '172.15.255.255',
    '172.32.0.1',
    '192.169.0.1',
    '100.63.255.255',
    '100.128.0.1',
    '11.0.0.1',
    '::ffff:8.8.8.8',
    '2001:4860:4860::8888',
    '',
    'nesmysl',
  ];
  for (const a of povolene) test(`povolí ${a}`, () => assert.equal(p.isPrivateAddress(a), true));
  for (const a of zakazane) test(`odmítne ${a || '(prázdná)'}`, () => assert.equal(p.isPrivateAddress(a), false));

  test('networkAllowed: z internetu ne, s PRISTUP=vse ano', () => {
    assert.equal(p.networkAllowed(req('8.8.8.8')), false);
    assert.equal(p.networkAllowed(req('192.168.1.2')), true);
    process.env.PRISTUP = 'vse';
    try {
      assert.equal(p.networkAllowed(req('8.8.8.8')), true);
    } finally {
      delete process.env.PRISTUP;
    }
  });
});

describe('blokace po špatných heslech', () => {
  afterEach(() => mock.timers.reset());

  test('7 špatných hesel nevadí, 8. zablokuje na 15 minut; pak se zase smí', () => {
    mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-02T10:00:00Z') });
    const r = req('192.168.1.50');
    for (let i = 0; i < 7; i++) p.recordFailure(r);
    assert.equal(p.blockedFor(r), 0);

    const warn = mock.method(console, 'warn', () => {});
    p.recordFailure(r);
    warn.mock.restore();
    assert.equal(p.blockedFor(r), 15 * 60);
    assert.equal(p.blockedFor(req('192.168.1.51')), 0, 'jiná adresa blokovaná není');

    mock.timers.tick(10 * 60_000);
    assert.equal(p.blockedFor(r), 5 * 60);
    mock.timers.tick(5 * 60_000 + 1);
    assert.equal(p.blockedFor(r), 0);
  });

  test('špatná hesla rozložená do víc než 15 minut se nesčítají', () => {
    mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-02T12:00:00Z') });
    const r = req('10.1.1.1');
    for (let i = 0; i < 7; i++) p.recordFailure(r);
    mock.timers.tick(16 * 60_000);
    p.recordFailure(r); // nové okno – 1. chyba
    assert.equal(p.blockedFor(r), 0);
  });

  test('správné heslo počítadlo vynuluje', () => {
    const r = req('10.2.2.2');
    for (let i = 0; i < 7; i++) p.recordFailure(r);
    p.recordSuccess(r);
    p.recordFailure(r);
    assert.equal(p.blockedFor(r), 0);
  });

  test('tento počítač (127.x, ::1, ::ffff:127.x) se nikdy nezablokuje', () => {
    for (const a of ['127.0.0.1', '::1', '::ffff:127.0.0.1', '127.5.5.5']) {
      const r = req(a);
      for (let i = 0; i < 20; i++) p.recordFailure(r);
      assert.equal(p.blockedFor(r), 0, a);
    }
  });
});
