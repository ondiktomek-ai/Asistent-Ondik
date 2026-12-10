import './env.ts';
import { installFileLog, onBeforeRestart, onServiceReset, restartSupported, watchSleep } from './net.ts';
import { resetClaude } from './config.ts';

// varování a chyby jdou i do data/log.txt
installFileLog();
// restart služeb po výpadku: Claude API dostane nového klienta (nová spojení dostanou všechny služby samy)
onServiceReset('claude', resetClaude);
onServiceReset('plakatky', resetClaude);
watchSleep();
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { pridatSkladbu, seznamSkladeb, smazatSkladbu, souborSkladby } from './hudba.ts';
import { timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import { networkInterfaces } from 'node:os';
import { brotliCompressSync, constants as zlibConstants, gzipSync } from 'node:zlib';
import Anthropic from '@anthropic-ai/sdk';
import { CHAT_AGENTS, MODEL, apiKeyConfigured, chatWithAgent, clearHistory, getHistory, isBusy } from './ondik.ts';
import { digestState, generateDigest, getDigest, latestNews, startReporter } from './reporter.ts';
import { getWeather } from './weather.ts';
import { authOrigin, authUrl, disconnect as googleDisconnect, finishAuth, googleStatus, saveClient } from './google.ts';
import {
  centrumInfo,
  fakturaDoKasy,
  megaNeprectene,
  zmenitDulezitost,
  odeslatOdpoved,
  oznacitPrectene,
  postaStav,
  precist,
  priloha,
  pripravitOdpoved,
  pripravitUpominku,
  resetPostaStav,
  seznamOdpovedi,
  seznamZprav,
  upravitOdpoved,
  zahoditOdpoved,
  type UcetId,
} from './posta.ts';
import { CENTRUM_DEFAULT, removeCentrum, saveCentrum } from './posta-imap.ts';
import { startZalohy, zalohaStav, zalohovat } from './zaloha.ts';
import { spustitNavrh as dilnaSpustit, diff as dilnaDiff, dilnaStav, nasadit as dilnaNasadit, onDilnaZmena, opravit as dilnaOpravit, startDilna, zadat as dilnaZadat, zahodit as dilnaZahodit } from './dilna.ts';
import { blockedFor, networkAllowed, recordFailure, recordSuccess } from './pristup.ts';
import { hledat as hledatDokumenty, nastavitSlozky, preindexovat, soubor as souborDokumentu, startArchivar, stav as archivStav } from './archivar.ts';
import { nastavit as nastavitUpozorneni, oznamitHned, precist as precistUpozorneni, provestAkci, startUpozorneni, upozorneniStav, zkusebni as zkusebniUpozorneni } from './upozorneni.ts';
import { nastavitBota, odpojitBota, telegramStav } from './telegram.ts';
import { getTrh } from './trh.ts';
import { hledat, zdrojeZ } from './hledani.ts';
import { saveSkolaClient, skolaAuthUrl, skolaDisconnect, skolaFinishAuth, skolaInfo } from './posta-outlook.ts';
import { agenda } from './calendar.ts';
import { deletePoster, getPoster, listPosters } from './lexa.ts';
import { getSpend } from './usage.ts';
import { localVersion, startUpdateNow, updateStatus } from './update.ts';
import { addTile, deleteTile, listTiles, openOnPc, resetTiles, safeUrl } from './klik.ts';
import { jeStopAkci } from '../src/jarvis/stopAkci.ts';
import { akceZPanelu,stavObrazovky, ulozitNastaveni as ulozitObrazovku, zastavitVse as zastavitObrazovku } from './obrazovka.ts';
import { getBriefing, prepareBriefing, voiceContext } from './jarvis.ts';
import { activeTasks, addMemory, deleteMemory, listMemory, teamLog, type MemoryKind } from './team.ts';
import { addIdea, deleteIdea, getReport, listIdeas, startMaintenance, updateIdea } from './bit.ts';
import {
  UPLOAD_MAX,
  addCustomer,
  addInvoice,
  addPlatba,
  addPohyb,
  deleteCustomer,
  deletePlatba,
  deleteInvoice,
  deletePohyb,
  discardReview,
  discardUpload,
  invoiceFile,
  kasaView,
  readInvoice,
  saveUpload,
  prehledMesice,
  setBalance,
  updateCustomer,
  updateInvoice,
  updatePlatba,
  updatePohyb,
  zapsatPlatbu,
  uploadTypeOk,
} from './kasa.ts';

const PORT = Number(process.env.PORT ?? 8787);
const PASSWORD = process.env.OFFICE_PASSWORD ?? '';
// Bez hesla poslouchá server jen na tomto počítači; s heslem i v síti (např. přes Tailscale).
const HOST = process.env.HOST ?? (PASSWORD ? '0.0.0.0' : '127.0.0.1');
const DIST = path.resolve('dist');
const CONNECTED_AGENTS = new Set(Object.keys(CHAT_AGENTS));
/** Kam Google po přihlášení vrací prohlížeč (klient typu „Desktop app“ povoluje loopback adresu). */
const GOOGLE_REDIRECT = `http://127.0.0.1:${PORT}/api/google/callback`;
/** Kam Microsoft vrací prohlížeč po přihlášení ke školnímu mailu (musí být i v registraci aplikace). */
const MS_REDIRECT = `http://127.0.0.1:${PORT}/api/microsoft/callback`;
/** Agenti, kteří pracují sami (bez chatu). */
const ACTIVE_AGENTS = ['echo', 'bit', 'lexa'];

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.ico': 'image/x-icon',
};

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function authorized(req: IncomingMessage): boolean {
  if (!PASSWORD) return true;
  const header = req.headers.authorization ?? '';
  const given = Buffer.from(header.startsWith('Bearer ') ? header.slice(7) : '');
  const expected = Buffer.from(PASSWORD);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

async function readBody(req: IncomingMessage, limit = 64 * 1024): Promise<unknown> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) throw new Error('Zpráva je příliš dlouhá.');
    chunks.push(chunk as Buffer);
  }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
}


/** Požadavek přišel z tohoto počítače (ne z telefonu v síti). */
function isLocal(req: IncomingMessage): boolean {
  const a = req.socket.remoteAddress ?? '';
  return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
}

function errorMessage(err: unknown): string {
  if (err instanceof Anthropic.AuthenticationError) return 'Neplatný API klíč – zkontroluj ANTHROPIC_API_KEY v souboru .env.';
  if (err instanceof Anthropic.PermissionDeniedError) return 'API klíč nemá k tomuto modelu přístup.';
  if (err instanceof Anthropic.RateLimitError) return 'Příliš mnoho požadavků najednou, zkus to za chvilku.';
  if (err instanceof Anthropic.BadRequestError) {
    if (/credit balance/i.test(err.message)) return 'Na účtu Anthropic došel kredit.';
    // místo syrového JSONu jen samotná zpráva od API
    const inner = (err.error as { error?: { message?: string } } | undefined)?.error?.message ?? err.message;
    return `Claude požadavek odmítl: ${inner.length > 220 ? inner.slice(0, 220) + '…' : inner}`;
  }
  if (err instanceof Anthropic.APIConnectionError) return 'Nepodařilo se spojit s Claude API. Je počítač online?';
  if (err instanceof Anthropic.APIError) return `Chyba Claude API (${err.status}).`;
  return err instanceof Error ? err.message : 'Neznámá chyba.';
}

/** Pošťák: /api/posta… (chyby převádí volající na 400 s textem pro uživatele). */
async function handlePosta(req: IncomingMessage, res: ServerResponse, url: URL) {
  const p = url.pathname;
  const m = req.method ?? 'GET';
  const q = url.searchParams;
  const body = async () => (await readBody(req)) as Record<string, unknown>;
  // hesla a přihlašování jen přímo na počítači (ne z telefonu přes síť)
  const localOnly = () => {
    if (!isLocal(req)) throw new Error('Propojení schránek udělej přímo na počítači, kde městečko běží (ne z telefonu).');
  };

  if (p === '/api/posta/stav' && m === 'GET') {
    return json(res, 200, {
      ucty: await postaStav(q.has('ted')),
      odpovedi: (await seznamOdpovedi()).length,
      mega: megaNeprectene(),
      centrumOdesilani: await centrumInfo(),
      skola: { ...(await skolaInfo()), presmerovani: MS_REDIRECT },
      centrum: CENTRUM_DEFAULT,
      google: await googleStatus(),
    });
  }
  if (p === '/api/posta/zpravy' && m === 'GET') {
    const ucet = (q.get('ucet') ?? 'vse') as UcetId | 'vse';
    return json(res, 200, await seznamZprav({ ucet, pocet: Number(q.get('pocet') ?? 25), jenNeprectene: q.get('neprectene') === '1', hledat: q.get('hledat') ?? undefined }));
  }
  if (p === '/api/posta/zprava' && m === 'GET') return json(res, 200, await precist(q.get('id') ?? ''));
  if (p === '/api/posta/priloha' && m === 'GET') {
    const a = await priloha(q.get('id') ?? '', Number(q.get('i') ?? 0));
    // stáhnout (ne zobrazit) – přílohy z cizích e-mailů se v okně městečka neotevírají
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Length': a.data.length,
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(a.nazev)}`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    });
    return res.end(a.data);
  }
  if (p === '/api/posta/dulezitost' && m === 'POST') {
    const b = await body();
    await zmenitDulezitost(String(b.id ?? ''), String(b.uroven) as 'mega' | 'dulezite' | 'ostatni', String(b.odEmail ?? ''), b.proOdesilatele !== false);
    return json(res, 200, { ok: true });
  }
  if (p === '/api/posta/prectene' && m === 'POST') {
    await oznacitPrectene(String((await body()).id ?? ''));
    return json(res, 200, { ok: true });
  }
  if (p === '/api/posta/do-kasy' && m === 'POST') {
    const b = await body();
    return json(res, 200, await fakturaDoKasy(String(b.id ?? ''), Number(b.priloha ?? 0)));
  }

  // odpovědi: připravit / upravit / odeslat (jen tlačítkem uživatele) / zahodit
  if (p === '/api/posta/odpovedi' && m === 'GET') return json(res, 200, { odpovedi: await seznamOdpovedi() });
  if (p === '/api/posta/odpovedi' && m === 'POST') {
    const b = await body();
    return json(
      res,
      200,
      await pripravitOdpoved({
        naZpravu: typeof b.naZpravu === 'string' ? b.naZpravu : null,
        ucet: b.ucet as UcetId | undefined,
        komu: typeof b.komu === 'string' ? b.komu : undefined,
        kopie: typeof b.kopie === 'string' ? b.kopie : undefined,
        predmet: typeof b.predmet === 'string' ? b.predmet : undefined,
        text: String(b.text ?? ''),
        pripravil: 'uzivatel',
      }),
    );
  }
  const om = p.match(/^\/api\/posta\/odpovedi\/([a-f0-9]{8})(\/odeslat)?$/);
  if (om) {
    const [, id, send] = om;
    if (send && m === 'POST') return json(res, 200, await odeslatOdpoved(id));
    if (!send && m === 'PATCH') return json(res, 200, await upravitOdpoved(id, (await body()) as Record<string, string>));
    if (!send && m === 'DELETE') {
      await zahoditOdpoved(id);
      return json(res, 200, { ok: true });
    }
  }

  // propojení schránek
  if (p === '/api/posta/centrum' && m === 'POST') {
    localOnly();
    const r = await saveCentrum(await body());
    resetPostaStav();
    return json(res, 200, { ok: true, ...r });
  }
  if (p === '/api/posta/centrum' && m === 'DELETE') {
    await removeCentrum();
    resetPostaStav();
    return json(res, 200, { ok: true });
  }
  if (p === '/api/posta/skola/klient' && m === 'POST') {
    localOnly();
    await saveSkolaClient(await body());
    return json(res, 200, await skolaInfo());
  }
  if (p === '/api/posta/skola/start' && m === 'POST') {
    localOnly();
    return json(res, 200, { url: await skolaAuthUrl(MS_REDIRECT) });
  }
  if (p === '/api/posta/skola' && m === 'DELETE') {
    await skolaDisconnect();
    resetPostaStav();
    return json(res, 200, { ok: true });
  }
  return json(res, 404, { error: 'Neznámá adresa.' });
}

/** Kasa: /api/kasa… (chyby převádí volající na 400 s textem pro uživatele). */
async function handleKasa(req: IncomingMessage, res: ServerResponse, url: URL) {
  const p = url.pathname;
  const m = req.method ?? 'GET';
  const body = async () => (await readBody(req)) as Record<string, unknown>;
  if (p === '/api/kasa' && m === 'GET') return json(res, 200, await kasaView());
  if (p === '/api/kasa/pohyby' && m === 'POST') return json(res, 200, await addPohyb(await body()));
  if (p === '/api/kasa/zustatek' && m === 'POST') return json(res, 200, { pohyb: await setBalance(await body()) });
  if (p === '/api/kasa/zakaznici' && m === 'POST') return json(res, 200, await addCustomer(await body()));
  if (p === '/api/kasa/faktury' && m === 'POST') return json(res, 200, await addInvoice(await body()));
  if (p === '/api/kasa/prehled' && m === 'GET') {
    const u = url.searchParams.get('ucet') === 'firemni' ? 'firemni' : 'osobni';
    return json(res, 200, await prehledMesice(u, url.searchParams.get('mesic') ?? ''));
  }
  // pravidelné platby a předplatná
  if (p === '/api/kasa/platby' && m === 'POST') return json(res, 200, await addPlatba(await body()));
  const pl = p.match(/^\/api\/kasa\/platby\/([a-f0-9]{8})(\/zapsat|\/preskocit)?$/);
  if (pl) {
    const [, pid, akce] = pl;
    if (akce && m === 'POST') {
      const b = await body();
      return json(res, 200, await zapsatPlatbu(pid, { termin: typeof b.termin === 'string' ? b.termin : undefined, preskocit: akce === '/preskocit' }));
    }
    if (!akce && m === 'PATCH') return json(res, 200, await updatePlatba(pid, await body()));
    if (!akce && m === 'DELETE') return json(res, 200, await deletePlatba(pid));
    return json(res, 405, { error: 'Tohle tu nejde.' });
  }

  // nahrání faktury (PDF/obrázek) → Claude z ní vyčte návrh, který uživatel zkontroluje
  if (p === '/api/kasa/nahrat' && m === 'PUT') {
    const type = String(req.headers['content-type'] ?? '').split(';')[0].trim();
    if (!uploadTypeOk(type)) throw new Error('Nahraj fakturu jako PDF nebo obrázek (JPG, PNG). Fotky z iPhonu (HEIC) ulož nejdřív jako JPG.');
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += (chunk as Buffer).length;
      if (size > UPLOAD_MAX) throw new Error('Soubor je moc velký (nejvýš 15 MB).');
      chunks.push(chunk as Buffer);
    }
    if (!size) throw new Error('Prázdný soubor.');
    const soubor = await saveUpload(Buffer.concat(chunks), type, url.searchParams.get('name') ?? '');
    if (!apiKeyConfigured()) return json(res, 200, { soubor, navrh: null, chyba: 'Chybí ANTHROPIC_API_KEY – údaje vyplň ručně.' });
    try {
      return json(res, 200, { soubor, navrh: await readInvoice(soubor) });
    } catch (err) {
      console.warn('[kasa] faktura se nepřečetla:', err instanceof Error ? err.message : err);
      return json(res, 200, { soubor, navrh: null, chyba: `Fakturu se nepodařilo přečíst (${errorMessage(err)}) – vyplň údaje ručně.` });
    }
  }
  const kk = p.match(/^\/api\/kasa\/ke-kontrole\/([a-f0-9]{8})$/);
  if (kk && m === 'DELETE') {
    await discardReview(kk[1]);
    return json(res, 200, { ok: true });
  }
  if (p === '/api/kasa/nahrat' && m === 'DELETE') {
    await discardUpload(url.searchParams.get('file') ?? '');
    return json(res, 200, { ok: true });
  }

  const up = p.match(/^\/api\/kasa\/faktury\/([a-f0-9]{8})\/upominka$/);
  if (up && m === 'POST') return json(res, 200, await pripravitUpominku(up[1]));
  const id = p.match(/^\/api\/kasa\/(pohyby|faktury|zakaznici)\/([a-f0-9]{8})(\/soubor)?$/);
  if (!id) return json(res, 404, { error: 'Neznámá adresa.' });
  const [, kind, key, file] = id;
  if (kind === 'faktury' && file && m === 'GET') {
    const { data, soubor } = await invoiceFile(key);
    res.writeHead(200, {
      'Content-Type': soubor.type,
      'Content-Length': data.length,
      'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(soubor.name)}`,
      'Cache-Control': 'no-store',
    });
    return res.end(data);
  }
  if (file) return json(res, 404, { error: 'Neznámá adresa.' });
  if (m === 'DELETE') {
    if (kind === 'pohyby') await deletePohyb(key);
    else if (kind === 'faktury') await deleteInvoice(key);
    else await deleteCustomer(key);
    return json(res, 200, { ok: true });
  }
  if (m === 'PATCH' && kind === 'pohyby') return json(res, 200, await updatePohyb(key, await body()));
  if (m === 'PATCH' && kind === 'faktury') return json(res, 200, await updateInvoice(key, await body()));
  if (m === 'PATCH' && kind === 'zakaznici') return json(res, 200, await updateCustomer(key, await body()));
  return json(res, 405, { error: 'Tohle tu nejde.' });
}

/** Archivář: /api/archiv… (chyby převádí volající na 400 s textem pro uživatele). */
async function handleArchiv(req: IncomingMessage, res: ServerResponse, url: URL) {
  const p = url.pathname;
  const m = req.method ?? 'GET';
  const q = url.searchParams;
  if (p === '/api/archiv' && m === 'GET') return json(res, 200, { ...(await archivStav()), mistni: isLocal(req) });
  if (p === '/api/archiv/dokumenty' && m === 'GET') {
    return json(res, 200, await hledatDokumenty({ hledat: q.get('hledat') ?? undefined, druh: q.get('druh') ?? undefined, typ: q.get('typ') ?? undefined, pocet: Number(q.get('pocet') ?? 60) }));
  }
  // výběr složek jen přímo na počítači – z telefonu se nedá nasměrovat jinam na disk
  if (p === '/api/archiv/slozky' && m === 'POST') {
    if (!isLocal(req)) throw new Error('Složky vyber přímo na počítači, kde městečko běží (ne z telefonu).');
    const b = (await readBody(req)) as { slozky?: unknown };
    return json(res, 200, await nastavitSlozky(b.slozky));
  }
  if (p === '/api/archiv/indexovat' && m === 'POST') {
    const r = await preindexovat();
    return json(res, 200, { pocet: r.dokumenty.length, chyby: r.chyby });
  }
  const f = p.match(/^\/api\/archiv\/dokument\/([a-f0-9]{10})$/);
  if (f && m === 'GET') {
    const d = await souborDokumentu(f[1]);
    // PDF a obrázky se ukážou v prohlížeči, ostatní se stáhnou
    const inline = q.get('zobrazit') === '1' && /^(application\/pdf|image\/(jpeg|png))$/.test(d.typ);
    res.writeHead(200, {
      'Content-Type': d.typ,
      'Content-Length': d.data.length,
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(d.nazev)}`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    });
    return res.end(d.data);
  }
  return json(res, 404, { error: 'Neznámá adresa.' });
}

async function handleApi(req: IncomingMessage, res: ServerResponse, url: URL) {
  if (url.pathname === '/api/status') {
    return json(res, 200, {
      ready: apiKeyConfigured(),
      model: MODEL,
      authRequired: Boolean(PASSWORD),
      authorized: authorized(req),
      connectedAgents: [...CONNECTED_AGENTS],
      google: await googleStatus().then((g) => ({ configured: g.configured, connected: g.connected })),
      activeAgents: ACTIVE_AGENTS,
      version: localVersion(),
    });
  }
  // Návrat z přihlášení Googlu – prohlížeč sem přijde přesměrováním (bez hesla městečka),
  // proto ho chrání jednorázový náhodný „state“ vygenerovaný serverem.
  if (url.pathname === '/api/google/callback') {
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state') ?? '';
    const from = authOrigin(state);
    let target = `/?${from}=ok`;
    try {
      if (!code) throw new Error(url.searchParams.get('error') === 'access_denied' ? 'Přístup jsi v Googlu nepovolil.' : 'Google nevrátil přihlašovací kód.');
      await finishAuth(code, state, GOOGLE_REDIRECT);
      resetPostaStav();
    } catch (err) {
      target = `/?${from}=chyba&zprava=${encodeURIComponent(errorMessage(err))}`;
    }
    res.writeHead(302, { Location: target, 'Cache-Control': 'no-store' });
    return res.end();
  }
  // Návrat z přihlášení Microsoftu (školní mail) – chrání ho jednorázový „state“ + PKCE.
  if (url.pathname === '/api/microsoft/callback') {
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state') ?? '';
    let target = `http://127.0.0.1:${PORT}/?posta=ok`;
    try {
      if (!code) throw new Error(url.searchParams.get('error_description')?.split('\r\n')[0] || 'Microsoft nevrátil přihlašovací kód.');
      await skolaFinishAuth(code, state, MS_REDIRECT);
      resetPostaStav();
    } catch (err) {
      target = `http://127.0.0.1:${PORT}/?posta=chyba&zprava=${encodeURIComponent(errorMessage(err))}`;
    }
    res.writeHead(302, { Location: target, 'Cache-Control': 'no-store' });
    return res.end();
  }

  const wait = blockedFor(req);
  if (wait) return json(res, 429, { error: `Moc špatných hesel – zkus to znovu za ${Math.ceil(wait / 60)} min.` });
  if (!authorized(req)) {
    // počítá se jen skutečný pokus o heslo (bez hesla je to jen ještě nepřihlášené okno)
    if (PASSWORD && req.headers.authorization) recordFailure(req);
    return json(res, 401, { error: 'Špatné heslo.' });
  }
  if (PASSWORD && req.headers.authorization) recordSuccess(req);

  // --- Google Kalendář (Chronos) ---
  if (url.pathname === '/api/google/status') return json(res, 200, await googleStatus());
  if (url.pathname === '/api/google/client' && req.method === 'POST') {
    try {
      const body = (await readBody(req)) as { clientId?: string; clientSecret?: string };
      await saveClient(String(body.clientId ?? ''), String(body.clientSecret ?? ''));
      return json(res, 200, await googleStatus());
    } catch (err) {
      return json(res, 400, { error: errorMessage(err) });
    }
  }
  if (url.pathname === '/api/google/start' && req.method === 'POST') {
    const host = (req.headers.host ?? '').split(':')[0];
    if (!['localhost', '127.0.0.1', '[::1]'].includes(host)) {
      return json(res, 400, { error: 'Propojení s Googlem udělej přímo na počítači, kde městečko běží (ne z telefonu).' });
    }
    try {
      const from = url.searchParams.get('odkud') === 'posta' ? 'posta' : 'kalendar';
      return json(res, 200, { url: await authUrl(GOOGLE_REDIRECT, from) });
    } catch (err) {
      return json(res, 400, { error: errorMessage(err) });
    }
  }
  if (url.pathname === '/api/google/disconnect' && req.method === 'POST') {
    await googleDisconnect();
    return json(res, 200, await googleStatus());
  }
  if (url.pathname === '/api/calendar/agenda') {
    const g = await googleStatus();
    if (!g.connected) return json(res, 200, { connected: false, events: [] });
    try {
      const days = Math.min(31, Math.max(1, Number(url.searchParams.get('days') ?? 7)));
      return json(res, 200, { connected: true, email: g.email, events: await agenda(days) });
    } catch (err) {
      return json(res, 502, { error: errorMessage(err) });
    }
  }

  // --- Lexa: plakátky z rešerší ---
  if (url.pathname === '/api/lexa/posters') return json(res, 200, { posters: await listPosters() });
  const lp = url.pathname.match(/^\/api\/lexa\/posters\/([a-z0-9-]+)$/);
  if (lp) {
    if (req.method === 'DELETE') {
      return (await deletePoster(lp[1])) ? json(res, 200, { ok: true }) : json(res, 404, { error: 'Plakátek nenalezen.' });
    }
    const p = await getPoster(lp[1]);
    return p ? json(res, 200, p) : json(res, 404, { error: 'Plakátek nenalezen.' });
  }

  // --- Aktualizace z GitHubu ---
  if (url.pathname === '/api/update') {
    if (req.method !== 'POST') return json(res, 200, await updateStatus());
    if (!isLocal(req)) return json(res, 403, { error: 'Aktualizovat jde jen přímo z počítače s městečkem.' });
    try {
      startUpdateNow();
      return json(res, 200, { ok: true });
    } catch (err) {
      return json(res, 400, { error: errorMessage(err) });
    }
  }

  // --- Klik: spouštěč webů ---
  if (url.pathname === '/api/klik/tiles') {
    if (req.method === 'POST') {
      try {
        return json(res, 200, await addTile((await readBody(req)) as Record<string, string>));
      } catch (err) {
        return json(res, 400, { error: errorMessage(err) });
      }
    }
    return json(res, 200, { tiles: await listTiles() });
  }
  if (url.pathname === '/api/klik/reset' && req.method === 'POST') return json(res, 200, { tiles: await resetTiles() });
  const kt = url.pathname.match(/^\/api\/klik\/tiles\/([a-z0-9-]+)$/);
  if (kt && req.method === 'DELETE') {
    await deleteTile(kt[1]);
    return json(res, 200, { ok: true });
  }
  // Otevření v prohlížeči počítače – jen z tohoto počítače (telefon si odkaz otevře sám).
  if (url.pathname === '/api/klik/open' && req.method === 'POST') {
    if (!isLocal(req)) return json(res, 403, { error: 'Otevírat na počítači jde jen z počítače.' });
    try {
      const body = (await readBody(req)) as { url?: string };
      openOnPc(safeUrl(String(body.url ?? '')));
      return json(res, 200, { ok: true });
    } catch (err) {
      return json(res, 400, { error: errorMessage(err) });
    }
  }

  // --- Ovládání obrazovky (přepínač, tlačítka, log, STOP) ---
  if (url.pathname === '/api/obrazovka' && req.method === 'GET') return json(res, 200, await stavObrazovky());
  // STOP jde odkudkoli (i z telefonu) – zastavit se má vždycky dát
  if (url.pathname === '/api/obrazovka/stop' && req.method === 'POST') {
    await zastavitObrazovku(isLocal(req) ? 'tlačítko / hlas „stop“' : 'stop z telefonu');
    return json(res, 200, await stavObrazovky());
  }
  if (url.pathname === '/api/obrazovka/nastaveni' && req.method === 'POST') {
    try {
      const b = (await readBody(req)) as { zapnuto?: unknown; monitor?: unknown };
      // zapnout ovládání jde jen přímo na počítači (vypnout odkudkoli)
      if (b.zapnuto === true && !isLocal(req)) return json(res, 403, { error: 'Zapnout ovládání obrazovky jde jen přímo na počítači.' });
      await ulozitObrazovku({ zapnuto: typeof b.zapnuto === 'boolean' ? b.zapnuto : undefined, monitor: b.monitor === 1 || b.monitor === 2 ? b.monitor : undefined });
      return json(res, 200, await stavObrazovky());
    } catch (err) {
      return json(res, 400, { error: errorMessage(err) });
    }
  }
  if (url.pathname === '/api/obrazovka/akce' && req.method === 'POST') {
    if (!isLocal(req)) return json(res, 403, { error: 'Ovládat obrazovku tlačítky jde jen přímo na počítači.' });
    try {
      const b = (await readBody(req)) as { akce?: unknown };
      const r = await akceZPanelu(String(b.akce ?? ''));
      return json(res, 200, { zprava: r.text, ...(r.snimek ? { snimek: r.snimek } : {}) });
    } catch (err) {
      return json(res, 400, { error: errorMessage(err) });
    }
  }

  // --- Jarvis: vlastní úvodní hudba (soubor uživatele, zůstává jen na tomto počítači) ---
  // --- Jarvis: hudba na pozadí (seznam skladeb) ---
  if (url.pathname === '/api/jarvis/hudba') {
    try {
      if (req.method === 'PUT') {
        const sk = await pridatSkladbu(url.searchParams.get('name') ?? 'hudba', String(req.headers['content-type'] ?? ''), req);
        return json(res, 200, { skladba: sk });
      }
      return json(res, 200, { skladby: await seznamSkladeb() });
    } catch (err) {
      return json(res, 400, { error: errorMessage(err) });
    }
  }
  const hudbaM = url.pathname.match(/^\/api\/jarvis\/hudba\/([a-z0-9-]+)$/);
  if (hudbaM) {
    try {
      if (req.method === 'DELETE') {
        await smazatSkladbu(hudbaM[1]);
        return json(res, 200, { ok: true });
      }
      const { data, type } = await souborSkladby(hudbaM[1]);
      res.writeHead(200, { 'Content-Type': type, 'Content-Length': data.length, 'Cache-Control': 'private, max-age=86400' });
      return res.end(data);
    } catch (err) {
      return json(res, 404, { error: errorMessage(err) });
    }
  }

  // --- Jarvis: mluvené hlášení ---
  if (url.pathname === '/api/jarvis/briefing' && req.method === 'POST') {
    if (!apiKeyConfigured()) return json(res, 503, { error: 'Chybí ANTHROPIC_API_KEY v souboru .env.' });
    try {
      const body = (await readBody(req).catch(() => ({}))) as { cerstve?: unknown; pripravit?: unknown; naCas?: unknown };
      if (body.pripravit === true) {
        // příprava běží na pozadí – prohlížeč nemusí čekat
        void prepareBriefing(String(body.naCas ?? '')).catch((err) => console.warn('[jarvis] příprava hlášení:', errorMessage(err)));
        return json(res, 202, { ok: true });
      }
      return json(res, 200, await getBriefing(body.cerstve === true));
    } catch (err) {
      console.error('[jarvis]', err);
      return json(res, 500, { error: errorMessage(err) });
    }
  }

  // --- Hledání napříč městečkem (🔍 / Ctrl+K) ---
  if (url.pathname === '/api/hledat' && req.method === 'GET') {
    try {
      return json(res, 200, await hledat(url.searchParams.get('q') ?? '', zdrojeZ(url.searchParams.get('zdroje'))));
    } catch (err) {
      return json(res, 400, { error: errorMessage(err) });
    }
  }

  // --- Pošťák: Gmail, Centrum, školní Outlook ---
  if (url.pathname.startsWith('/api/posta')) {
    try {
      return await handlePosta(req, res, url);
    } catch (err) {
      return json(res, 400, { error: errorMessage(err) });
    }
  }

  // --- Kasa: účty, faktury, zákazníci ---
  if (url.pathname.startsWith('/api/kasa')) {
    try {
      return await handleKasa(req, res, url);
    } catch (err) {
      return json(res, 400, { error: errorMessage(err) });
    }
  }

  // --- Archivář: dokumenty ---
  if (url.pathname.startsWith('/api/archiv')) {
    try {
      return await handleArchiv(req, res, url);
    } catch (err) {
      return json(res, 400, { error: errorMessage(err) });
    }
  }

  // --- Burzovní tabule ---
  if (url.pathname === '/api/trh') return json(res, 200, await getTrh(url.searchParams.has('ted')));

  // --- Upozornění a Telegram ---
  if (url.pathname === '/api/upozorneni' && req.method === 'GET') return json(res, 200, { ...(await upozorneniStav()), telegram: await telegramStav() });
  if (url.pathname === '/api/upozorneni/precteno' && req.method === 'POST') {
    const b = (await readBody(req)) as { id?: string };
    await precistUpozorneni(b.id);
    return json(res, 200, { ok: true });
  }
  // tlačítko u upozornění v městečku (stejné jako v Telegramu: zaplaceno, upomínka, zapsat platbu…)
  if (url.pathname === '/api/upozorneni/akce' && req.method === 'POST') {
    try {
      return json(res, 200, { zprava: await provestAkci(String(((await readBody(req)) as { akce?: string }).akce ?? '')) });
    } catch (err) {
      return json(res, 400, { error: errorMessage(err) });
    }
  }
  if (url.pathname === '/api/upozorneni/nastaveni' && req.method === 'PATCH') return json(res, 200, await nastavitUpozorneni((await readBody(req)) as Record<string, never>));
  if (url.pathname === '/api/telegram') {
    try {
      if (req.method === 'POST') {
        if (!isLocal(req)) return json(res, 403, { error: 'Bota propoj přímo na počítači, kde městečko běží.' });
        return json(res, 200, await nastavitBota(String(((await readBody(req)) as { token?: string }).token ?? '')));
      }
      if (req.method === 'DELETE') {
        await odpojitBota();
        return json(res, 200, await telegramStav());
      }
      return json(res, 200, await telegramStav());
    } catch (err) {
      return json(res, 400, { error: errorMessage(err) });
    }
  }
  if (url.pathname === '/api/telegram/test' && req.method === 'POST') {
    try {
      return json(res, 200, { ok: await zkusebniUpozorneni() });
    } catch (err) {
      return json(res, 400, { error: errorMessage(err) });
    }
  }

  // --- Záloha dat ---
  // --- Bitova dílna (Claude Code) ---
  if (url.pathname === '/api/dilna') {
    try {
      if (req.method === 'POST') {
        const body = (await readBody(req)) as { zadani?: unknown };
        return json(res, 200, await dilnaZadat(String(body.zadani ?? '')));
      }
      return json(res, 200, await dilnaStav());
    } catch (err) {
      return json(res, 400, { error: errorMessage(err) });
    }
  }
  const dilnaM = url.pathname.match(/^\/api\/dilna\/([a-z0-9]+)\/(opravit|nasadit|zahodit|spustit|diff)$/);
  if (dilnaM) {
    try {
      const [, id, akce] = dilnaM;
      if (akce === 'diff') {
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end(await dilnaDiff(id));
      }
      if (req.method !== 'POST') return json(res, 405, { error: 'Nepodporovaná metoda.' });
      if (akce === 'opravit') {
        const body = (await readBody(req)) as { pokyn?: unknown };
        return json(res, 200, await dilnaOpravit(id, typeof body.pokyn === 'string' ? body.pokyn : undefined));
      }
      if (akce === 'zahodit') return json(res, 200, await dilnaZahodit(id));
      if (akce === 'spustit') return json(res, 200, await dilnaSpustit(id));
      return json(res, 200, await dilnaNasadit(id));
    } catch (err) {
      return json(res, 400, { error: errorMessage(err) });
    }
  }

  if (url.pathname === '/api/zaloha') {
    if (req.method === 'POST') return json(res, 200, await zalohovat());
    return json(res, 200, await zalohaStav());
  }

  // --- Tým: útrata, společná paměť, spolupráce ---
  if (url.pathname === '/api/usage') return json(res, 200, await getSpend());
  if (url.pathname === '/api/team') return json(res, 200, { active: activeTasks(), log: await teamLog(url.searchParams.has('vse') ? 60 : 15) });
  if (url.pathname === '/api/memory') {
    if (req.method === 'POST') {
      try {
        const body = (await readBody(req)) as { text?: string; kind?: string };
        const kind = (['uzivatel', 'preference', 'projekt', 'ukol', 'jine'] as const).includes(body.kind as MemoryKind) ? (body.kind as MemoryKind) : 'jine';
        return json(res, 200, await addMemory(String(body.text ?? ''), kind, 'ty'));
      } catch (err) {
        return json(res, 400, { error: errorMessage(err) });
      }
    }
    return json(res, 200, { items: await listMemory() });
  }
  const mm = url.pathname.match(/^\/api\/memory\/([a-z0-9-]+)$/);
  if (mm && req.method === 'DELETE') return json(res, 200, { ok: await deleteMemory(mm[1]) });

  // --- Bit: údržba a nápady ---
  if (url.pathname === '/api/bit/status') return json(res, 200, await getReport(url.searchParams.has('ted')));
  if (url.pathname === '/api/bit/ideas') {
    if (req.method === 'POST') {
      try {
        const body = (await readBody(req)) as { title?: string; detail?: string; priority?: string };
        return json(res, 200, await addIdea({ title: String(body.title ?? ''), detail: body.detail, priority: body.priority, from: 'ty' }));
      } catch (err) {
        return json(res, 400, { error: errorMessage(err) });
      }
    }
    return json(res, 200, { ideas: await listIdeas() });
  }
  const im = url.pathname.match(/^\/api\/bit\/ideas\/([a-z0-9-]+)$/);
  if (im) {
    try {
      if (req.method === 'DELETE') {
        await deleteIdea(im[1]);
        return json(res, 200, { ok: true });
      }
      const body = (await readBody(req)) as { title?: string; detail?: string; status?: string; priority?: string };
      return json(res, 200, await updateIdea(im[1], body));
    } catch (err) {
      return json(res, 400, { error: errorMessage(err) });
    }
  }

  // --- Echo: zprávy, počasí, plakátky ---
  if (url.pathname === '/api/news') return json(res, 200, await latestNews(Number(url.searchParams.get('limit') ?? 80)));
  if (url.pathname === '/api/weather') {
    try {
      return json(res, 200, await getWeather());
    } catch (err) {
      return json(res, 502, { error: `Počasí se nepodařilo načíst: ${errorMessage(err)}` });
    }
  }
  if (url.pathname === '/api/digest') {
    if (req.method === 'POST') {
      try {
        return json(res, 200, await generateDigest());
      } catch (err) {
        return json(res, 409, { error: errorMessage(err) });
      }
    }
    return json(res, 200, await digestState());
  }
  const dm = url.pathname.match(/^\/api\/digest\/([a-f0-9-]+)$/);
  if (dm) {
    const d = await getDigest(dm[1]);
    return d ? json(res, 200, d) : json(res, 404, { error: 'Plakátek nenalezen.' });
  }

  const m = url.pathname.match(/^\/api\/chat\/([a-z0-9-]+)$/);
  if (!m) return json(res, 404, { error: 'Neznámá adresa.' });
  const agentId = m[1];
  if (!CONNECTED_AGENTS.has(agentId)) return json(res, 403, { error: 'Tento agent zatím není nastavený.' });

  if (req.method === 'GET') return json(res, 200, { messages: await getHistory(agentId), busy: isBusy(agentId) });
  if (req.method === 'DELETE') {
    if (isBusy(agentId)) return json(res, 409, { error: 'Počkej, až agent doodpovídá.' });
    await clearHistory(agentId);
    return json(res, 200, { ok: true });
  }
  if (req.method !== 'POST') return json(res, 405, { error: 'Nepodporovaná metoda.' });

  if (!apiKeyConfigured()) return json(res, 503, { error: 'Chybí ANTHROPIC_API_KEY v souboru .env.' });
  let text: string;
  let extraContext: string | undefined;
  try {
    const body = (await readBody(req)) as { text?: unknown; voice?: unknown; briefingId?: unknown };
    text = typeof body.text === 'string' ? body.text.trim() : '';
    // hlasový rozhovor s Jarvisem: krátké odpovědi, které se dobře čtou nahlas
    if (body.voice === true && agentId === 'ondik') extraContext = voiceContext(typeof body.briefingId === 'string' ? body.briefingId : undefined);
  } catch (err) {
    return json(res, 400, { error: errorMessage(err) });
  }
  if (!text) return json(res, 400, { error: 'Prázdná zpráva.' });
  // „stop“, zatímco Ondik ještě pracuje: akce na obrazovce zastavit hned
  if (agentId === 'ondik' && isBusy(agentId) && jeStopAkci(text)) {
    await zastavitObrazovku('stop ve zprávě');
    return json(res, 409, { error: 'Zastavil jsem všechny akce na obrazovce.' });
  }
  if (isBusy(agentId)) return json(res, 409, { error: `${CHAT_AGENTS[agentId].name} ještě odpovídá na předchozí zprávu.` });

  // Odpověď streamujeme jako Server-Sent Events.
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  const abort = new AbortController();
  res.on('close', () => {
    if (!res.writableFinished) abort.abort();
  });
  try {
    await chatWithAgent(agentId, text, { onText: (t) => send('delta', { text: t }), onTool: (label) => send('tool', { label }),
      onAttachment: (a) => {
        // odkaz od agenta: když píšeš z počítače, rovnou se otevře v prohlížeči
        if (a.kind === 'link' && isLocal(req)) {
          try {
            openOnPc(a.url, a.title);
          } catch (err) {
            console.warn('[klik]', err);
          }
        }
        send('attachment', a);
      },
      signal: abort.signal,
      extraContext,
    });
    send('done', {});
  } catch (err) {
    if (!abort.signal.aborted) {
      console.error('[chat]', err);
      send('error', { message: errorMessage(err) });
    }
  }
  res.end();
}

/** Zkomprimované textové soubory (Brotli/gzip) – zkomprimují se jednou a drží v paměti. */
const COMPRESSIBLE = new Set(['.html', '.js', '.css', '.svg', '.json', '.webmanifest', '.txt']);
const packed = new Map<string, { mtime: number; br: Buffer; gz: Buffer }>();

function compressed(file: string, mtime: number, data: Buffer) {
  const hit = packed.get(file);
  if (hit && hit.mtime === mtime) return hit;
  const entry = {
    mtime,
    br: brotliCompressSync(data, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 9, [zlibConstants.BROTLI_PARAM_SIZE_HINT]: data.length } }),
    gz: gzipSync(data, { level: 9 }),
  };
  packed.set(file, entry);
  return entry;
}

async function serveStatic(req: IncomingMessage, res: ServerResponse, url: URL) {
  let pathname: string;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return json(res, 400, { error: 'Neplatná adresa.' });
  }
  let file = path.join(DIST, pathname);
  // jen soubory uvnitř dist/ (ne sousední složky se stejným začátkem názvu)
  if (file !== DIST && !file.startsWith(DIST + path.sep)) return json(res, 403, { error: 'Zakázáno.' });
  try {
    if ((await stat(file)).isDirectory()) file = path.join(file, 'index.html');
  } catch {
    file = path.join(DIST, 'index.html'); // SPA fallback
  }
  try {
    const data = await readFile(file);
    const ext = path.extname(file);
    const headers: Record<string, string | number> = {
      'Content-Type': MIME[ext] ?? 'application/octet-stream',
      'Cache-Control': file.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache',
      Vary: 'Accept-Encoding',
    };
    const accept = String(req.headers['accept-encoding'] ?? '');
    if (COMPRESSIBLE.has(ext) && data.length > 1024 && /\b(br|gzip)\b/.test(accept)) {
      const c = compressed(file, (await stat(file)).mtimeMs, data);
      const br = /\bbr\b/.test(accept);
      res.writeHead(200, { ...headers, 'Content-Encoding': br ? 'br' : 'gzip', 'Content-Length': (br ? c.br : c.gz).length });
      return res.end(br ? c.br : c.gz);
    }
    res.writeHead(200, headers);
    res.end(data);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Kancelář ještě není postavená – spusť nejdřív „npm run build“.');
  }
}

/** IPv4 adresy počítače v síti (Wi-Fi, kabel, Tailscale). */
function lanAddresses(): string[] {
  return Object.values(networkInterfaces())
    .flat()
    .filter((a) => a && a.family === 'IPv4' && !a.internal)
    .map((a) => a!.address);
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  // jen tento počítač, domácí síť a Tailscale (z internetu nic)
  if (!networkAllowed(req)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Městečko je dostupné jen z domácí sítě nebo přes Tailscale.');
  }
  // základní ochrana stránky (nevložit do cizího webu, nehádat typy souborů)
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  try {
    if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
    else await serveStatic(req, res, url);
  } catch (err) {
    console.error(err);
    if (!res.headersSent) json(res, 500, { error: 'Chyba serveru.' });
    else res.end();
  }
});

// před restartem serveru (obnova po výpadku) uvolníme port, ať ho nový server hned dostane
onBeforeRestart(
  () =>
    new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    }),
);

server.listen(PORT, HOST, () => {
  if (process.env.ZPRAVY !== 'vypnuto') startReporter();
  startMaintenance();
  startZalohy();
  startUpozorneni();
  startArchivar();
  void startDilna();
  // dílna dokončila úkol → upozornění (🔔 i Telegram)
  onDilnaZmena((u) => {
    if (u.stav === 'navrh') {
      void oznamitHned(`dilna:${u.id}:navrh`, {
        kat: 'mesto',
        ikona: '🛠️',
        agent: 'bit',
        text: `Bit navrhuje úkol pro dílnu (Claude Code, zhruba 1–5 $):
„${u.zadani.slice(0, 400)}“
Spustit?`,
        tlacitka: [
          { text: '▶️ Spustit', akce: `dilna:${u.id}` },
          { text: '🗑️ Zahodit', akce: `dilnazahodit:${u.id}` },
        ],
      }).catch(() => {});
      return;
    }
    const text =
      u.stav === 'hotovo'
        ? `Dílna: hotovo, kontroly prošly – „${u.zadani.slice(0, 60)}“. Zkontroluj a nasaď v Bitově dílně.`
        : u.stav === 'neproslo'
          ? `Dílna: „${u.zadani.slice(0, 60)}“ – kontrola neprošla. V Bitově dílně můžeš nechat opravit, nebo zahodit.`
          : u.stav === 'chyba'
            ? `Dílna: „${u.zadani.slice(0, 60)}“ se nepovedlo – ${(u.chyba ?? '').slice(0, 120)}`
            : u.stav === 'nasazeno'
              ? `Dílna: nasazeno – „${u.zadani.slice(0, 60)}“. Městečko se restartuje s novou verzí.`
              : null;
    if (text) void oznamitHned(`dilna:${u.id}:${u.stav}:${u.kola}`, { kat: 'mesto', ikona: '🛠️', agent: 'bit', text }).catch(() => {});
  });
  console.log(`🏙️  OndiVerse běží na http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}${restartSupported() ? ' (spouštěč ho po pádu služeb sám restartuje)' : ''}`);
  if (!apiKeyConfigured()) console.warn('⚠️  Chybí ANTHROPIC_API_KEY – doplň ho do souboru .env (viz .env.example).');
  if (!PASSWORD) console.log('ℹ️  Bez OFFICE_PASSWORD je městečko dostupné jen z tohoto počítače. Pro přístup z telefonu nastav heslo.');
  else {
    console.log(`📱 Přístup ze sítě je zapnutý (port ${PORT}), chráněný heslem. V telefonu otevři:`);
    for (const addr of lanAddresses()) console.log(`     http://${addr}:${PORT}`);
    console.log('     (doma na stejné Wi-Fi; odkudkoli přes Tailscale – adresa začíná 100.)');
  }
});
