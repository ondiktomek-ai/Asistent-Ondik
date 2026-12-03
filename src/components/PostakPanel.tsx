import { useCallback, useEffect, useState } from 'react';
import {
  UCET_NAZEV,
  fakturaDoKasyApi,
  fetchOdpovedi,
  fetchPostaStav,
  fetchZprava,
  fetchZpravy,
  nastavitDulezitostApi,
  odeslatOdpovedApi,
  odpojitSkolaApi,
  oznacitPrecteneApi,
  pripravitOdpovedApi,
  removeCentrumApi,
  saveCentrumApi,
  saveSkolaKlientApi,
  startGoogleAuth,
  startSkolaAuthApi,
  stahnoutPrilohu,
  upravitOdpovedApi,
  zahoditOdpovedApi,
  type Dulezitost,
  type Odpoved,
  type PostaStav,
  type UcetId,
  type Zprava,
  type ZpravaPlna,
} from '../api';

const msg = (err: unknown) => (err instanceof Error ? err.message : 'Něco se nepovedlo.');
const isLocal = () => ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);
const UCET_BARVA: Record<UcetId, string> = { gmail: '#ea4335', centrum: '#f5a623', skola: '#2f7fe0' };
const UROVNE: { id: Dulezitost; ikona: string; nazev: string; popis: string }[] = [
  { id: 'mega', ikona: '🔴', nazev: 'Reagovat', popis: 'Měl bys odepsat nebo nějak reagovat' },
  { id: 'dulezite', ikona: '🟡', nazev: 'Důležité', popis: 'Vzít v potaz' },
  { id: 'ostatni', ikona: '⚪', nazev: 'Ostatní', popis: 'Reklamy, newslettery, pozvánky na akce' },
];
const uroven = (z: Zprava): Dulezitost => z.dulezitost ?? 'dulezite';

function when(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return d.toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit' });
  return d.toLocaleDateString('cs-CZ', { day: 'numeric', month: 'numeric', ...(d.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}) });
}

type View = 'posta' | 'odeslat' | 'schranky';

interface PostakPanelProps {
  serverOnline: boolean;
  /** výsledek návratu z přihlášení (Google / Microsoft) */
  notice: { ok: boolean; text: string } | null;
  /** po odeslání faktury do Kasy otevřít Kasu */
  onOpenKasa: () => void;
  /** otevřít Chronose (nastavení Googlu) */
  onOpenChronos: () => void;
  /** změnil se počet nepřečtených / odpovědí */
  onChange: () => void;
  /** otevřít konkrétní e-mail (skok z hledání 🔍); `n` se mění s každým skokem */
  otevrit?: { zprava: Zprava; n: number } | null;
}

/** Pošťák: jedna doručená pošta pro Gmail, Centrum a školní Outlook. */
export function PostakPanel({ serverOnline, notice, onOpenKasa, onOpenChronos, onChange, otevrit }: PostakPanelProps) {
  const [stav, setStav] = useState<PostaStav | null>(null);
  const [view, setView] = useState<View>('posta');
  useEffect(() => {
    if (otevrit) setView('posta');
  }, [otevrit?.n]); // eslint-disable-line react-hooks/exhaustive-deps
  const [odpovedi, setOdpovedi] = useState<Odpoved[]>([]);

  const loadStav = useCallback(
    (now = false) =>
      fetchPostaStav(now)
        .then((s) => {
          setStav(s);
          if (!s.ucty.some((u) => u.pripojeno)) setView('schranky');
        })
        .catch(() => {}),
    [],
  );
  const loadOdpovedi = useCallback(() => fetchOdpovedi().then((r) => setOdpovedi(r.odpovedi)).catch(() => {}), []);
  useEffect(() => {
    if (!serverOnline) return;
    void loadStav(!!notice);
    void loadOdpovedi();
  }, [serverOnline, loadStav, loadOdpovedi, notice]);

  if (!serverOnline) return <p className="hint">Poštu uvidíš, až městečko poběží na tvém počítači (nebo po zadání hesla).</p>;
  if (!stav) return <p className="hint">Otevírám poštu…</p>;
  const connected = stav.ucty.filter((u) => u.pripojeno);

  return (
    <div className="posta">
      {notice && <p className={notice.ok ? 'posta-ok' : 'error'}>{notice.text}</p>}
      <div className="kasa-tabs" role="tablist">
        <button role="tab" aria-selected={view === 'posta'} className={view === 'posta' ? 'active' : ''} onClick={() => setView('posta')}>
          📥 Doručené
          {/* jen pošta, na kterou bys měl reagovat – počet všech nepřečtených (i reklam) nic neříká */}
          {stav.mega ? (
            <span className="kasa-badge bad" title="Nepřečtené e-maily, na které bys měl reagovat">
              {stav.mega}
            </span>
          ) : null}
        </button>
        <button role="tab" aria-selected={view === 'odeslat'} className={view === 'odeslat' ? 'active' : ''} onClick={() => setView('odeslat')}>
          📤 K odeslání
          {odpovedi.length ? <span className="kasa-badge">{odpovedi.length}</span> : null}
        </button>
        <button role="tab" aria-selected={view === 'schranky'} className={view === 'schranky' ? 'active' : ''} onClick={() => setView('schranky')}>
          ⚙️ Schránky
        </button>
      </div>

      {view === 'posta' ? (
        connected.length ? (
          <Inbox
            stav={stav}
            onPrepared={() => {
              void loadOdpovedi();
              setView('odeslat');
              onChange();
            }}
            onRead={() => {
              void loadStav(true);
              onChange();
            }}
            onOpenKasa={onOpenKasa}
            otevrit={otevrit}
          />
        ) : (
          <p className="hint">Zatím není propojená žádná schránka – nastav je v záložce ⚙️ Schránky.</p>
        )
      ) : view === 'odeslat' ? (
        <Outbox
          odpovedi={odpovedi}
          centrumOdesila={stav.centrumOdesilani?.odesilani !== false}
          reload={async () => {
            await loadOdpovedi();
            onChange();
          }}
        />
      ) : (
        <Accounts stav={stav} reload={() => loadStav(true)} onOpenChronos={onOpenChronos} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------- doručená pošta

function Inbox({
  stav,
  onPrepared,
  onRead,
  onOpenKasa,
  otevrit,
}: {
  stav: PostaStav;
  onPrepared: () => void;
  onRead: () => void;
  onOpenKasa: () => void;
  otevrit?: { zprava: Zprava; n: number } | null;
}) {
  const [ucet, setUcet] = useState<UcetId | 'vse'>('vse');
  const [jenNove, setJenNove] = useState(false);
  const [hledat, setHledat] = useState('');
  const [dotaz, setDotaz] = useState('');
  const [list, setList] = useState<Zprava[] | null>(null);
  const [chyby, setChyby] = useState<{ ucet: UcetId; chyba: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<Zprava | null>(otevrit?.zprava ?? null);
  useEffect(() => {
    if (otevrit) setOpen(otevrit.zprava);
  }, [otevrit?.n]); // eslint-disable-line react-hooks/exhaustive-deps
  const [compose, setCompose] = useState(false);
  const [skupina, setSkupina] = useState<'dulezite' | 'ostatni' | 'vse'>('dulezite');

  const load = useCallback(() => {
    setError(null);
    setList(null);
    fetchZpravy({ ucet, neprectene: jenNove, hledat: dotaz, pocet: 30 })
      .then((r) => {
        setList(r.zpravy);
        setChyby(r.chyby);
      })
      .catch((err: unknown) => {
        setError(msg(err));
        setList([]);
      });
  }, [ucet, jenNove, dotaz]);
  useEffect(load, [load]);

  if (open)
    return (
      <Detail
        id={open.id}
        zprava={open}
        onBack={(changed) => {
          setOpen(null);
          if (changed) {
            onRead();
            load();
          }
        }}
        onPrepared={onPrepared}
        onOpenKasa={onOpenKasa}
      />
    );
  if (compose) return <Compose stav={stav} onDone={(ok) => (setCompose(false), ok && onPrepared())} />;

  const connected = stav.ucty.filter((u) => u.pripojeno);
  return (
    <div className="posta-inbox">
      <div className="kasa-filter posta-accounts" role="radiogroup" aria-label="Schránka">
        <button role="radio" aria-checked={ucet === 'vse'} className={ucet === 'vse' ? 'active' : ''} onClick={() => setUcet('vse')}>
          Vše
        </button>
        {connected.map((u) => (
          <button key={u.id} role="radio" aria-checked={ucet === u.id} className={ucet === u.id ? 'active' : ''} onClick={() => setUcet(u.id)} style={{ ['--c' as string]: UCET_BARVA[u.id] }}>
            <i className="posta-dot" />
            {u.nazev}
          </button>
        ))}
      </div>
      <form
        className="kasa-actions"
        onSubmit={(e) => {
          e.preventDefault();
          setDotaz(hledat.trim());
        }}
      >
        <input className="kasa-search" value={hledat} onChange={(e) => setHledat(e.target.value)} placeholder="🔎 Hledat v poště…" />
        <label className="posta-toggle">
          <input type="checkbox" checked={jenNove} onChange={(e) => setJenNove(e.target.checked)} /> jen nové
        </label>
        <button type="button" onClick={load} title="Načíst znovu" aria-label="Načíst znovu">
          ↻
        </button>
        <button type="button" onClick={() => setCompose(true)}>
          ✉️ Nový
        </button>
      </form>
      {dotaz && (
        <p className="hint">
          Výsledky pro „{dotaz}“ ·{' '}
          <button className="kasa-link" onClick={() => (setHledat(''), setDotaz(''))}>
            zrušit hledání
          </button>
        </p>
      )}
      {error && <p className="error">{error}</p>}
      {chyby.map((c) => (
        <p key={c.ucet} className="error">
          {UCET_NAZEV[c.ucet]}: {c.chyba}
        </p>
      ))}
      {list && list.length > 0 && (
        <div className="kasa-tabs posta-levels" role="tablist" aria-label="Důležitost">
          {(
            [
              ['dulezite', `⭐ Důležité (${list.filter((z) => uroven(z) !== 'ostatni').length})`],
              ['ostatni', `⚪ Ostatní (${list.filter((z) => uroven(z) === 'ostatni').length})`],
              ['vse', 'Vše'],
            ] as const
          ).map(([id, label]) => (
            <button key={id} role="tab" aria-selected={skupina === id} className={skupina === id ? 'active' : ''} onClick={() => setSkupina(id)}>
              {label}
            </button>
          ))}
        </div>
      )}
      {!list ? (
        <p className="hint">Načítám a třídím poštu…</p>
      ) : !list.length ? (
        <p className="hint">{dotaz ? 'Nic jsem nenašel.' : jenNove ? 'Žádná nová pošta. 🎉' : 'Schránka je prázdná.'}</p>
      ) : skupina === 'dulezite' ? (
        <>
          {UROVNE.slice(0, 2).map((u) => {
            const items = list.filter((z) => uroven(z) === u.id);
            return (
              <section key={u.id} className={`posta-group ${u.id}`}>
                <h4>
                  {u.ikona} {u.id === 'mega' ? 'Měl bys reagovat' : 'Vzít v potaz'} <small>({items.length})</small>
                </h4>
                {items.length ? (
                  <MailList items={items} onOpen={setOpen} />
                ) : (
                  <p className="hint">{u.id === 'mega' ? 'Nic, na co bys musel reagovat. 🎉' : 'Nic dalšího.'}</p>
                )}
              </section>
            );
          })}
        </>
      ) : (
        <MailList items={skupina === 'ostatni' ? list.filter((z) => uroven(z) === 'ostatni') : list} onOpen={setOpen} showLevel={skupina === 'vse'} />
      )}
      <p className="hint posta-note">Pošťákovi můžeš i napsat (záložka Chat): „co je nového?“, „najdi rozvrh od třídní“, „odpověz Novákovi, že v pátek můžu“.</p>
    </div>
  );
}

function MailList({ items, onOpen, showLevel = false }: { items: Zprava[]; onOpen: (z: Zprava) => void; showLevel?: boolean }) {
  return (
    <ul className="posta-list">
      {items.map((z) => {
        const u = UROVNE.find((x) => x.id === uroven(z))!;
        return (
          <li key={z.id}>
            <button className={`posta-item lvl-${u.id}${z.neprectena ? ' unread' : ''}`} onClick={() => onOpen(z)} style={{ ['--c' as string]: UCET_BARVA[z.ucet] }}>
              <span className="posta-item-top">
                <i className="posta-dot" title={UCET_NAZEV[z.ucet]} />
                {showLevel && <span title={u.popis}>{u.ikona}</span>}
                <strong>{z.od || z.odEmail}</strong>
                <time>{when(z.datum)}</time>
              </span>
              <span className="posta-subject">
                {z.prilohy && '📎 '}
                {z.predmet}
              </span>
              {z.duvod && u.id !== 'ostatni' ? <span className="posta-why">💡 {z.duvod}</span> : z.ukazka ? <span className="posta-snippet">{z.ukazka}</span> : null}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function Detail({
  id,
  zprava,
  onBack,
  onPrepared,
  onOpenKasa,
}: {
  id: string;
  zprava: Zprava;
  onBack: (changed: boolean) => void;
  onPrepared: () => void;
  onOpenKasa: () => void;
}) {
  const [z, setZ] = useState<ZpravaPlna | null>(null);
  const [level, setLevel] = useState<Dulezitost>(uroven(zprava));
  const [error, setError] = useState<string | null>(null);
  const [reply, setReply] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [changed, setChanged] = useState(false);
  const [info, setInfo] = useState<string | null>(null);

  useEffect(() => {
    fetchZprava(id)
      .then(setZ)
      .catch((err: unknown) => setError(msg(err)));
  }, [id]);

  const run = async (label: string, fn: () => Promise<unknown>) => {
    setError(null);
    setInfo(null);
    setBusy(label);
    try {
      await fn();
      return true;
    } catch (err) {
      setError(msg(err));
      return false;
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="posta-detail">
      <button className="kasa-link" onClick={() => onBack(changed)}>
        ← Zpět do pošty
      </button>
      {error && <p className="error">{error}</p>}
      {!z ? (
        !error && <p className="hint">Otevírám e-mail…</p>
      ) : (
        <>
          <header className="posta-head" style={{ ['--c' as string]: UCET_BARVA[z.ucet] }}>
            <h3>{z.predmet}</h3>
            <div>
              <i className="posta-dot" /> <strong>{z.od}</strong> {z.odEmail && z.odEmail !== z.od && <span>&lt;{z.odEmail}&gt;</span>}
            </div>
            <small>
              {UCET_NAZEV[z.ucet]} · {new Date(z.datum).toLocaleString('cs-CZ')} · komu: {z.komu}
              {z.kopie && ` · kopie: ${z.kopie}`}
            </small>
          </header>
          <div className="posta-level-pick" role="radiogroup" aria-label="Důležitost">
            {UROVNE.map((u) => (
              <button
                key={u.id}
                role="radio"
                aria-checked={level === u.id}
                className={level === u.id ? `active ${u.id}` : ''}
                title={u.popis}
                disabled={!!busy}
                onClick={() =>
                  level !== u.id &&
                  void run('lvl', () => nastavitDulezitostApi({ id: z.id, odEmail: z.odEmail }, u.id)).then((ok) => {
                    if (!ok) return;
                    setLevel(u.id);
                    setChanged(true);
                    setInfo(`🏷️ Zapamatováno – i další e-maily od ${z.odEmail} budou „${u.nazev}“.`);
                  })
                }
              >
                {u.ikona} {u.nazev}
              </button>
            ))}
            {zprava.duvod && <small>💡 {zprava.duvod}</small>}
          </div>
          {z.prilohy.length > 0 && (
            <ul className="posta-attachments">
              {z.prilohy.map((p) => {
                const invoiceable = /pdf|image\/(jpeg|png|webp)/i.test(p.typ) || /\.pdf$/i.test(p.nazev);
                return (
                  <li key={p.index}>
                    <span>📎 {p.nazev}</span>
                    <small>{Math.max(1, Math.round(p.velikost / 1024))} kB</small>
                    <button onClick={() => void run('dl', () => stahnoutPrilohu(z.id, p.index, p.nazev))}>⬇ Stáhnout</button>
                    {invoiceable && (
                      <button
                        className="posta-kasa"
                        disabled={!!busy}
                        onClick={() =>
                          void run('kasa', () => fakturaDoKasyApi(z.id, p.index)).then((ok) => ok && setInfo('🧾 Kasa fakturu přečetla – čeká v Kase (Faktury) ke kontrole.'))
                        }
                      >
                        {busy === 'kasa' ? '⏳ Kasa čte…' : '🧾 Do Kasy'}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {info && (
            <p className="posta-ok">
              {info}{' '}
              <button className="kasa-link" onClick={onOpenKasa}>
                Otevřít Kasu →
              </button>
            </p>
          )}
          <div className="posta-body">{z.text || '(e-mail je bez textu)'}</div>
          {reply ? (
            <form
              className="kasa-form"
              onSubmit={(e) => {
                e.preventDefault();
                void run('reply', () => pripravitOdpovedApi({ naZpravu: z.id, text })).then((ok) => ok && onPrepared());
              }}
            >
              <label>
                Odpověď pro {z.odEmail}
                <textarea value={text} onChange={(e) => setText(e.target.value)} rows={6} autoFocus placeholder="Napiš odpověď… (původní zpráva se ocituje sama)" />
              </label>
              <div className="kasa-actions">
                <button type="submit" className="kasa-primary" disabled={!text.trim() || !!busy}>
                  Připravit k odeslání
                </button>
                <button type="button" onClick={() => setReply(false)}>
                  Zrušit
                </button>
              </div>
              <p className="hint">Odpověď se uloží jako koncept a v „K odeslání“ ji ještě jednou zkontroluješ a odešleš.</p>
            </form>
          ) : (
            <div className="kasa-actions">
              <button className="kasa-primary" onClick={() => setReply(true)}>
                ↩ Odpovědět
              </button>
              <button onClick={() => void run('read', () => oznacitPrecteneApi(z.id)).then((ok) => ok && (setChanged(true), setInfo('✓ Označeno jako přečtené.')))} disabled={!!busy}>
                ✓ Přečteno
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Compose({ stav, onDone }: { stav: PostaStav; onDone: (prepared: boolean) => void }) {
  const accounts = stav.ucty.filter((u) => u.pripojeno);
  const [f, setF] = useState({ ucet: accounts[0]?.id ?? ('gmail' as UcetId), komu: '', kopie: '', predmet: '', text: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="kasa-form"
      onSubmit={(e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        pripravitOdpovedApi(f)
          .then(() => onDone(true))
          .catch((err: unknown) => {
            setError(msg(err));
            setBusy(false);
          });
      }}
    >
      <h3>✉️ Nový e-mail</h3>
      <label>
        Odeslat z
        <select value={f.ucet} onChange={(e) => setF({ ...f, ucet: e.target.value as UcetId })}>
          {accounts.map((u) => (
            <option key={u.id} value={u.id}>
              {u.nazev} {u.email ? `(${u.email})` : ''}
            </option>
          ))}
        </select>
      </label>
      <label>
        Komu
        <input value={f.komu} onChange={(e) => setF({ ...f, komu: e.target.value })} placeholder="adresa@example.cz, další@…" />
      </label>
      <label>
        Kopie
        <input value={f.kopie} onChange={(e) => setF({ ...f, kopie: e.target.value })} />
      </label>
      <label>
        Předmět
        <input value={f.predmet} onChange={(e) => setF({ ...f, predmet: e.target.value })} />
      </label>
      <label>
        Text
        <textarea value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} rows={7} />
      </label>
      {error && <p className="error">{error}</p>}
      <div className="kasa-actions">
        <button type="submit" className="kasa-primary" disabled={busy || !f.komu.trim() || !f.predmet.trim() || !f.text.trim()}>
          Připravit k odeslání
        </button>
        <button type="button" onClick={() => onDone(false)}>
          Zrušit
        </button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- k odeslání

function Outbox({ odpovedi, reload, centrumOdesila }: { odpovedi: Odpoved[]; reload: () => Promise<void>; centrumOdesila: boolean }) {
  if (!odpovedi.length)
    return <p className="hint">Nic nečeká na odeslání. Odpovědi, které připraví Pošťák (nebo ty u e-mailu), se objeví tady – a odejdou až po tvém kliknutí na Odeslat.</p>;
  return (
    <ul className="kasa-cards">
      {odpovedi.map((o) => (
        <OutboxItem key={o.id} o={o} reload={reload} canSend={o.ucet !== 'centrum' || centrumOdesila} />
      ))}
    </ul>
  );
}

function OutboxItem({ o, reload, canSend }: { o: Odpoved; reload: () => Promise<void>; canSend: boolean }) {
  const [f, setF] = useState({ komu: o.komu, kopie: o.kopie, predmet: o.predmet, text: o.text });
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const dirty = f.komu !== o.komu || f.kopie !== o.kopie || f.predmet !== o.predmet || f.text !== o.text;

  const run = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(label);
    setError(null);
    try {
      await fn();
      await reload();
    } catch (err) {
      setError(msg(err));
      setBusy(null);
    }
  };
  const send = () => {
    if (!confirm(`Opravdu odeslat e-mail z ${UCET_NAZEV[o.ucet]} na ${f.komu}?\n\nPředmět: ${f.predmet}`)) return;
    void run('send', async () => {
      if (dirty) await upravitOdpovedApi(o.id, f);
      await odeslatOdpovedApi(o.id);
    });
  };

  return (
    <li className="kasa-card posta-out" style={{ ['--c' as string]: UCET_BARVA[o.ucet] }}>
      <div className="kasa-card-meta">
        <span>
          <i className="posta-dot" /> z {UCET_NAZEV[o.ucet]}
        </span>
        <span>{o.pripravil === 'postak' ? '✍️ připravil Pošťák' : o.pripravil === 'kasa' ? '💰 upomínka od Kasy' : '✍️ napsal(a) jsi'}</span>
        {o.prilohy?.map((p) => <span key={p.fakturaId}>📎 {p.nazev}</span>)}
        {o.konceptId && <span>koncept je i ve schránce</span>}
      </div>
      <div className="kasa-form posta-out-form">
        <label>
          Komu
          <input value={f.komu} onChange={(e) => setF({ ...f, komu: e.target.value })} />
        </label>
        {(f.kopie || o.kopie) && (
          <label>
            Kopie
            <input value={f.kopie} onChange={(e) => setF({ ...f, kopie: e.target.value })} />
          </label>
        )}
        <label>
          Předmět
          <input value={f.predmet} onChange={(e) => setF({ ...f, predmet: e.target.value })} />
        </label>
        <label>
          Text
          <textarea value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} rows={8} />
        </label>
      </div>
      {error && <p className="error">{error}</p>}
      {!canSend && (
        <p className="hint">Centrum z městečka neodesílá – koncept najdeš na centrum.cz ve složce Koncepty a odešleš ho tam. Až ho odešleš, tady ho zahoď.</p>
      )}
      <div className="kasa-actions">
        {canSend && (
          <button className="kasa-primary" onClick={send} disabled={!!busy || !f.komu.trim()}>
            {busy === 'send' ? '⏳ Odesílám…' : '📨 Odeslat'}
          </button>
        )}
        {dirty && (
          <button onClick={() => void run('save', () => upravitOdpovedApi(o.id, f))} disabled={!!busy}>
            💾 Uložit úpravy
          </button>
        )}
        <button onClick={() => confirm('Zahodit tuhle odpověď (i koncept ve schránce)?') && void run('del', () => zahoditOdpovedApi(o.id))} disabled={!!busy}>
          🗑 Zahodit
        </button>
      </div>
    </li>
  );
}

// ---------------------------------------------------------------- nastavení schránek

function Accounts({ stav, reload, onOpenChronos }: { stav: PostaStav; reload: () => Promise<void>; onOpenChronos: () => void }) {
  const u = (id: UcetId) => stav.ucty.find((x) => x.id === id)!;
  return (
    <div className="posta-setup">
      {!isLocal() && <p className="hint">Propojování schránek jde jen přímo na počítači, kde městečko běží.</p>}
      <GmailSetup stav={stav} ucet={u('gmail')} onOpenChronos={onOpenChronos} />
      <CentrumSetup stav={stav} ucet={u('centrum')} reload={reload} />
      <SkolaSetup stav={stav} ucet={u('skola')} reload={reload} />
      <p className="hint">Hesla a přihlášení zůstávají jen v tomto počítači (heslo k Centru zašifrované tvým účtem Windows). Pošťák sám nic neodesílá.</p>
    </div>
  );
}

function AccountHead({ ucet, label, extra }: { ucet: PostaStav['ucty'][number]; label: string; extra?: string }) {
  return (
    <div className="posta-acc-head" style={{ ['--c' as string]: UCET_BARVA[ucet.id] }}>
      <i className="posta-dot" />
      <strong>{label}</strong>
      <span className={`kasa-state ${ucet.pripojeno ? (ucet.chyba ? 'warn' : 'ok') : 'off'}`}>
        {ucet.pripojeno ? (ucet.chyba ? 'propojeno, ale hlásí chybu' : `✓ ${ucet.email ?? 'propojeno'}${extra ? ` · ${extra}` : ''}`) : 'nepropojeno'}
      </span>
    </div>
  );
}

function GmailSetup({ stav, ucet, onOpenChronos }: { stav: PostaStav; ucet: PostaStav['ucty'][number]; onOpenChronos: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const login = () =>
    startGoogleAuth('posta')
      .then(({ url }) => (window.location.href = url))
      .catch((err: unknown) => setError(msg(err)));
  const g = stav.google;
  return (
    <section className="kasa-card">
      <AccountHead ucet={ucet} label="Gmail" />
      {ucet.chyba && ucet.pripojeno && <p className="error">{ucet.chyba}</p>}
      {!g.configured ? (
        <p className="hint">
          Gmail používá stejné přihlášení ke Googlu jako kalendář. Nejdřív ho nastav u Chronose ·{' '}
          <button className="kasa-link" onClick={onOpenChronos}>
            otevřít Chronose →
          </button>
        </p>
      ) : !ucet.pripojeno ? (
        <ol className="gsteps">
          <li>
            Zapni{' '}
            <a href="https://console.cloud.google.com/apis/library/gmail.googleapis.com" target="_blank" rel="noreferrer">
              Gmail API
            </a>{' '}
            ve svém projektu Google Cloud (stejný projekt jako u kalendáře) → <i>Povolit</i>.
          </li>
          <li>
            Přihlas se znovu a povol přístup k poště (Google ukáže varování „neověřená aplikace“ – je to tvoje vlastní aplikace, klikni na <i>Pokročilé → Přejít na
            OndiVerse</i>):
            <div className="kasa-actions">
              <button className="kasa-primary" onClick={login} disabled={!isLocal()}>
                🔐 Přihlásit ke Googlu (s poštou)
              </button>
            </div>
          </li>
        </ol>
      ) : (
        <p className="hint">Přihlášení ke Googlu platí pro kalendář i poštu. Odpojit jde u Chronose.</p>
      )}
      {error && <p className="error">{error}</p>}
    </section>
  );
}

function CentrumSetup({ stav, ucet, reload }: { stav: PostaStav; ucet: PostaStav['ucty'][number]; reload: () => Promise<void> }) {
  const [f, setF] = useState({ email: '', heslo: '', imap: stav.centrum.imap, smtp: stav.centrum.smtp });
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const odes = stav.centrumOdesilani;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await saveCentrumApi(f);
      setF({ ...f, heslo: '' });
      await reload();
    } catch (err) {
      setError(msg(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="kasa-card">
      <AccountHead ucet={ucet} label="Centrum.cz" extra={odes && !odes.odesilani ? 'jen čtení' : undefined} />
      {ucet.pripojeno ? (
        <>
          {ucet.chyba && <p className="error">{ucet.chyba}</p>}
          {odes && !odes.odesilani && (
            <p className="hint">
              📖 Čtení funguje, <b>odesílání ne</b> – Centrum odmítlo přihlášení k odesílání{odes.chyba ? ` („${odes.chyba}“)` : ''}. Pošťák ti odpovědi z Centra uloží do Konceptů na
              centrum.cz a odešleš je tam. Když v Centru povolíš odesílání z poštovních programů (nebo vytvoříš heslo pro aplikace), odpoj a propoj Centrum znovu.
            </p>
          )}
          <div className="kasa-actions">
            <button onClick={() => confirm('Odpojit Centrum? Uložené heslo se smaže.') && void removeCentrumApi().then(reload)}>Odpojit</button>
          </div>
        </>
      ) : (
        <form className="kasa-form" onSubmit={save}>
          <p className="hint">
            Zadej svou adresu a heslo k Centru. V nastavení pošty na Centru musí být povolený přístup pro poštovní programy (IMAP/SMTP). Heslo píšeš jen ty – uloží se zašifrované.
          </p>
          <label>
            E-mail
            <input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} placeholder="jmeno@centrum.cz" autoComplete="off" />
          </label>
          <label>
            Heslo
            <input type="password" value={f.heslo} onChange={(e) => setF({ ...f, heslo: e.target.value })} autoComplete="new-password" />
          </label>
          <button type="button" className="kasa-link" onClick={() => setMore((v) => !v)}>
            {more ? 'Skrýt pokročilé' : 'Pokročilé (jiný server)'}
          </button>
          {more && (
            <div className="kasa-grid">
              <label>
                IMAP server
                <input value={f.imap} onChange={(e) => setF({ ...f, imap: e.target.value })} />
              </label>
              <label>
                SMTP server
                <input value={f.smtp} onChange={(e) => setF({ ...f, smtp: e.target.value })} />
              </label>
            </div>
          )}
          {error && <p className="error">{error}</p>}
          <button type="submit" disabled={busy || !isLocal() || !f.email.trim() || !f.heslo}>
            {busy ? '⏳ Ověřuji přihlášení…' : '🔗 Ověřit a propojit'}
          </button>
        </form>
      )}
    </section>
  );
}

function SkolaSetup({ stav, ucet, reload }: { stav: PostaStav; ucet: PostaStav['ucty'][number]; reload: () => Promise<void> }) {
  const s = stav.skola;
  const [clientId, setClientId] = useState(s.clientId ?? '');
  const [tenant, setTenant] = useState(s.tenant && s.tenant !== 'organizations' ? s.tenant : '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const login = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (clientId.trim() !== (s.clientId ?? '') || (tenant.trim() || 'organizations') !== (s.tenant ?? 'organizations')) await saveSkolaKlientApi(clientId, tenant);
      const { url } = await startSkolaAuthApi();
      window.location.href = url;
    } catch (err) {
      setError(msg(err));
      setBusy(false);
    }
  };
  return (
    <section className="kasa-card">
      <AccountHead ucet={ucet} label="Školní Outlook (Microsoft 365)" />
      {ucet.pripojeno ? (
        <>
          {ucet.chyba && <p className="error">{ucet.chyba}</p>}
          <div className="kasa-actions">
            <button onClick={() => void login()} disabled={busy || !isLocal()}>
              🔐 Přihlásit znovu
            </button>
            <button onClick={() => confirm('Odpojit školní mail?') && void odpojitSkolaApi().then(reload)}>Odpojit</button>
          </div>
        </>
      ) : (
        <form className="kasa-form" onSubmit={login}>
          <p className="hint">
            Školní Microsoft nepustí aplikace jen s heslem – městečko se musí přihlásit „oficiálně“. Potřebuje k tomu vlastní registraci aplikace u Microsoftu (zdarma, asi 5 minut):
          </p>
          <ol className="gsteps">
            <li>
              Otevři{' '}
              <a href="https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade" target="_blank" rel="noreferrer">
                Microsoft Entra – Registrace aplikací
              </a>{' '}
              a přihlas se <b>školním účtem</b> → <i>Nová registrace</i>. (Když to škola nedovolí, jde to i s osobním účtem Microsoft přes{' '}
              <a href="https://portal.azure.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade" target="_blank" rel="noreferrer">
                Azure portál
              </a>
              .)
            </li>
            <li>
              Název <b>OndiVerse</b>, typ účtů <b>Účty v libovolném adresáři organizace (víceklientské)</b>.
            </li>
            <li>
              Identifikátor URI pro přesměrování: platforma <b>Veřejný klient / nativní (mobilní a desktopová)</b> a adresa:
              <span className="posta-copy">
                <code>{s.presmerovani}</code>
                <button type="button" onClick={() => void navigator.clipboard?.writeText(s.presmerovani).then(() => setCopied(true))}>
                  {copied ? '✓' : 'Kopírovat'}
                </button>
              </span>
              → <i>Zaregistrovat</i>.
            </li>
            <li>
              V přehledu aplikace zkopíruj <b>ID aplikace (klienta)</b> sem:
            </li>
          </ol>
          <label>
            ID aplikace (klienta)
            <input value={clientId} onChange={(e) => setClientId(e.target.value)} placeholder="1a2b3c4d-…" autoComplete="off" />
          </label>
          <label>
            Doména školy (nepovinné)
            <input value={tenant} onChange={(e) => setTenant(e.target.value)} placeholder="např. skola.cz – jinak libovolná škola" autoComplete="off" />
          </label>
          {error && <p className="error">{error}</p>}
          <button type="submit" disabled={busy || !isLocal() || !clientId.trim()}>
            {busy ? '⏳ Otevírám Microsoft…' : '🔐 Přihlásit se Microsoftem'}
          </button>
          <p className="hint">Když Microsoft napíše „Vyžaduje se schválení správcem“, škola aplikace schvaluje sama – pošli IT školy ID aplikace a požádej o schválení pro poštu.</p>
        </form>
      )}
    </section>
  );
}
