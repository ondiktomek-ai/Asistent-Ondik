import { useRef, useState } from 'react';
import {
  addFakturaApi,
  addPohybApi,
  addZakaznikApi,
  deleteFakturaApi,
  deletePohybApi,
  deleteZakaznikApi,
  discardReviewApi,
  discardUploadApi,
  openFakturaSoubor,
  setZustatekApi,
  updateFakturaApi,
  updateZakaznikApi,
  uploadFakturaApi,
  type Faktura,
  type FakturaNavrh,
  type Hlidani,
  type KasaSoubor,
  type KasaState,
  type Ucet,
  type Zakaznik,
  type ZakaznikUdaje,
} from '../api';

/** 12 500 Kč · 12 500,50 Kč */
export const kc = (n: number, mena = 'CZK') =>
  `${n.toLocaleString('cs-CZ', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })} ${mena === 'CZK' ? 'Kč' : mena}`;
const datum = (ymd: string) => (ymd ? new Date(ymd + 'T12:00:00').toLocaleDateString('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric' }) : '–');
const msg = (err: unknown) => (err instanceof Error ? err.message : 'Něco se nepovedlo.');

type View = Ucet | 'faktury' | 'zakaznici';

interface KasaPanelProps {
  kasa: KasaState | null;
  serverOnline: boolean;
  reload: () => Promise<void>;
}

/** Kasa: osobní a firemní účet, faktury a zákazníci. */
export function KasaPanel({ kasa, serverOnline, reload }: KasaPanelProps) {
  const [view, setView] = useState<View>('osobni');
  if (!serverOnline) return <p className="hint">Kasa je vidět, až městečko poběží na tvém počítači (nebo po zadání hesla).</p>;
  if (!kasa) return <p className="hint">Otevírám kasu…</p>;
  const h = kasa.hlidani;
  const tabs: { id: View; label: string; badge?: number }[] = [
    { id: 'osobni', label: '👤 Osobní' },
    { id: 'firemni', label: '🏢 Firemní' },
    { id: 'faktury', label: '🧾 Faktury', badge: h.poSplatnosti + h.brzy + kasa.keKontrole.length || undefined },
    { id: 'zakaznici', label: '👥 Zákazníci' },
  ];
  return (
    <div className="kasa">
      <div className="kasa-tabs" role="tablist">
        {tabs.map((t) => (
          <button key={t.id} role="tab" aria-selected={view === t.id} className={view === t.id ? 'active' : ''} onClick={() => setView(t.id)}>
            {t.label}
            {t.badge ? <span className={`kasa-badge${h.poSplatnosti ? ' bad' : ''}`}>{t.badge}</span> : null}
          </button>
        ))}
      </div>
      {view === 'osobni' || view === 'firemni' ? (
        <AccountView key={view} ucet={view} kasa={kasa} reload={reload} />
      ) : view === 'faktury' ? (
        <InvoicesView kasa={kasa} reload={reload} />
      ) : (
        <CustomersView kasa={kasa} reload={reload} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------- účet

function AccountView({ ucet, kasa, reload }: { ucet: Ucet; kasa: KasaState; reload: () => Promise<void> }) {
  const u = kasa.ucty.find((x) => x.id === ucet)!;
  const [typ, setTyp] = useState<'vydaj' | 'prijem'>('vydaj');
  const [castka, setCastka] = useState('');
  const [popis, setPopis] = useState('');
  const [den, setDen] = useState(kasa.dnes);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [fixing, setFixing] = useState(false);
  const [skutecny, setSkutecny] = useState('');
  const [all, setAll] = useState(false);
  const pohyby = kasa.pohyby.filter((p) => p.ucet === ucet);
  const empty = pohyby.length === 0;

  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    setBusy(true);
    try {
      await fn();
      await reload();
      return true;
    } catch (err) {
      setError(msg(err));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    if (await run(() => addPohybApi({ ucet, typ, castka, popis, datum: den }))) {
      setCastka('');
      setPopis('');
      setDen(kasa.dnes);
    }
  };
  const fix = async (e: React.FormEvent) => {
    e.preventDefault();
    if (await run(() => setZustatekApi(ucet, skutecny))) {
      setFixing(false);
      setSkutecny('');
    }
  };

  return (
    <div className="kasa-account">
      <div className={`kasa-balance ${u.zustatek < 0 ? 'neg' : ''}`}>
        <small>{ucet === 'osobni' ? 'Osobní peníze k použití' : 'Firemní peníze k použití'}</small>
        <strong>{kc(u.zustatek)}</strong>
        <span>
          tento měsíc <b className="plus">+{kc(u.mesic.prijmy)}</b> · <b className="minus">−{kc(u.mesic.vydaje)}</b>
        </span>
        <button className="kasa-link" onClick={() => setFixing((v) => !v)}>
          {empty ? '✏️ Zadat, kolik teď mám' : '✏️ Srovnat se skutečností'}
        </button>
      </div>

      {(fixing || empty) && (
        <form className="kasa-form kasa-fix" onSubmit={fix}>
          <label>
            {empty ? 'Kolik máš teď na účtu (a v hotovosti) k použití?' : 'Kolik máš na účtu doopravdy? Rozdíl se zapíše jako úprava.'}
            <input inputMode="decimal" value={skutecny} onChange={(e) => setSkutecny(e.target.value)} placeholder="např. 12 500" autoFocus={fixing} />
          </label>
          <button type="submit" disabled={busy || !skutecny.trim()}>
            Uložit zůstatek
          </button>
        </form>
      )}

      <form className="kasa-form" onSubmit={add}>
        <div className="kasa-seg" role="radiogroup" aria-label="Příjem nebo výdaj">
          <button type="button" role="radio" aria-checked={typ === 'vydaj'} className={typ === 'vydaj' ? 'on minus' : ''} onClick={() => setTyp('vydaj')}>
            − Výdaj
          </button>
          <button type="button" role="radio" aria-checked={typ === 'prijem'} className={typ === 'prijem' ? 'on plus' : ''} onClick={() => setTyp('prijem')}>
            + Příjem
          </button>
        </div>
        <div className="kasa-row">
          <input className="kasa-amount" inputMode="decimal" value={castka} onChange={(e) => setCastka(e.target.value)} placeholder="Částka v Kč" aria-label="Částka" />
          <input type="date" value={den} onChange={(e) => setDen(e.target.value)} aria-label="Datum" />
        </div>
        <input value={popis} onChange={(e) => setPopis(e.target.value)} placeholder={typ === 'vydaj' ? 'Za co? (benzín, nákup, nájem…)' : 'Odkud? (výplata, prodej…)'} maxLength={120} />
        <button type="submit" className={typ === 'vydaj' ? 'minus' : 'plus'} disabled={busy || !castka.trim()}>
          {typ === 'vydaj' ? 'Zapsat výdaj' : 'Zapsat příjem'}
        </button>
        {error && <p className="error">{error}</p>}
      </form>

      <section>
        <h3>Pohyby</h3>
        {empty ? (
          <p className="hint">Zatím tu nic není. Začni tím, že zadáš, kolik teď máš, a pak zapisuj příjmy a výdaje – tady, nebo Kase v chatu („zapiš 250 Kč benzín“).</p>
        ) : (
          <ul className="kasa-list">
            {(all ? pohyby : pohyby.slice(0, 25)).map((p) => (
              <li key={p.id} className={p.uprava ? 'muted' : ''}>
                <span className="kasa-date">{datum(p.datum)}</span>
                <span className="kasa-desc">
                  {p.fakturaId ? '🧾 ' : p.uprava ? '⚖️ ' : ''}
                  {p.popis}
                </span>
                <b className={p.typ === 'prijem' ? 'plus' : 'minus'}>
                  {p.typ === 'prijem' ? '+' : '−'}
                  {kc(p.castka)}
                </b>
                {!p.fakturaId && (
                  <button className="kasa-x" onClick={() => confirm(`Smazat „${p.popis}“ (${kc(p.castka)})?`) && void run(() => deletePohybApi(p.id))} aria-label="Smazat" title="Smazat">
                    ×
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        {pohyby.length > 25 && (
          <button className="kasa-link" onClick={() => setAll((v) => !v)}>
            {all ? 'Ukázat méně' : `Ukázat všech ${pohyby.length}`}
          </button>
        )}
      </section>
    </div>
  );
}

// ---------------------------------------------------------------- faktury

const HLIDANI: Record<Hlidani, { label: string; cls: string }> = {
  po_splatnosti: { label: 'Po splatnosti', cls: 'bad' },
  dnes: { label: 'Splatná dnes', cls: 'warn' },
  brzy: { label: 'Brzy splatná', cls: 'warn' },
  ceka: { label: 'Čeká na zaplacení', cls: 'wait' },
  zaplaceno: { label: 'Zaplaceno', cls: 'ok' },
  storno: { label: 'Storno', cls: 'off' },
};

function dueText(f: Faktura): string {
  if (f.stav === 'zaplaceno') return f.zaplacenoDne ? `zaplaceno ${datum(f.zaplacenoDne)}` : 'zaplaceno';
  if (f.dni === null) return '';
  if (f.dni < 0) return `${-f.dni} ${-f.dni === 1 ? 'den' : -f.dni < 5 ? 'dny' : 'dní'} po splatnosti`;
  if (f.dni === 0) return 'splatná dnes';
  return `za ${f.dni} ${f.dni === 1 ? 'den' : f.dni < 5 ? 'dny' : 'dní'}`;
}

type Filter = 'otevrene' | 'zaplacene' | 'vse';

type Draft = { navrh: FakturaNavrh | null; soubor: KasaSoubor | null; chyba?: string; keKontroleId?: string };

function InvoicesView({ kasa, reload }: { kasa: KasaState; reload: () => Promise<void> }) {
  const [filter, setFilter] = useState<Filter>('otevrene');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [reading, setReading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const h = kasa.hlidani;

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setReading(file.name);
    try {
      const r = await uploadFakturaApi(file);
      setDraft({ navrh: r.navrh, soubor: r.soubor, chyba: r.chyba });
    } catch (err) {
      setError(msg(err));
    } finally {
      setReading(null);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      await reload();
    } catch (err) {
      setError(msg(err));
    }
  };

  const list = kasa.faktury.filter((f) => (filter === 'vse' ? true : filter === 'zaplacene' ? f.stav === 'zaplaceno' : f.stav === 'ceka'));

  if (draft)
    return (
      <InvoiceForm
        kasa={kasa}
        draft={draft}
        onDone={async (saved) => {
          // faktura od Pošťáka zůstane při zrušení v seznamu ke kontrole; vlastní nahrání se zahodí
          if (!saved && draft.soubor && !draft.keKontroleId) await discardUploadApi(draft.soubor.file).catch(() => {});
          setDraft(null);
          if (saved) await reload();
        }}
      />
    );

  return (
    <div className="kasa-invoices">
      <div className="kasa-summary">
        <span className={h.poSplatnosti ? 'bad' : ''}>
          <small>po splatnosti</small>
          <strong>{h.poSplatnosti ? `${h.poSplatnosti}× · ${kc(h.poSplatnostiCastka)}` : 'nic 🎉'}</strong>
        </span>
        <span>
          <small>čeká na zaplacení</small>
          <strong>
            {h.ceka}× · {kc(h.cekaCastka)}
          </strong>
        </span>
      </div>

      <div className="kasa-actions">
        <button className="kasa-primary" onClick={() => fileRef.current?.click()} disabled={!!reading}>
          {reading ? '⏳ Kasa čte fakturu…' : '📄 Nahrát fakturu'}
        </button>
        <button onClick={() => setDraft({ navrh: null, soubor: null })} disabled={!!reading}>
          ＋ Zadat ručně
        </button>
        <input ref={fileRef} type="file" accept="application/pdf,image/jpeg,image/png,image/webp" hidden onChange={(e) => void upload(e.target.files?.[0])} />
      </div>
      {reading && <p className="hint">Čtu „{reading}“ – zákazníka, částku a splatnost. Trvá to pár vteřin.</p>}
      {error && <p className="error">{error}</p>}

      {kasa.keKontrole.length > 0 && (
        <section className="kasa-review">
          <h3>📥 Od Pošťáka ke kontrole ({kasa.keKontrole.length})</h3>
          <ul className="kasa-cards">
            {kasa.keKontrole.map((r) => (
              <li key={r.id} className="kasa-card warn">
                <div className="kasa-card-top">
                  <strong>{r.navrh?.zakaznik.nazev || r.soubor.name}</strong>
                  {r.navrh?.castka ? <b>{kc(r.navrh.castka, r.navrh.mena)}</b> : null}
                </div>
                <div className="kasa-card-meta">
                  <span>✉️ {r.zdroj}</span>
                  {r.navrh?.splatnost && <span>splatnost {datum(r.navrh.splatnost)}</span>}
                </div>
                {r.chyba && <div className="kasa-card-desc">⚠️ {r.chyba}</div>}
                <div className="kasa-card-foot">
                  <span className="kasa-state warn">čeká na tvoje potvrzení</span>
                  <span className="kasa-card-btns">
                    <button className="kasa-pay" onClick={() => setDraft({ navrh: r.navrh, soubor: r.soubor, chyba: r.chyba, keKontroleId: r.id })}>
                      🔍 Zkontrolovat
                    </button>
                    <button
                      className="kasa-x"
                      onClick={() => confirm('Zahodit tuhle fakturu? (V e-mailu zůstane.)') && void act(() => discardReviewApi(r.id))}
                      aria-label="Zahodit"
                      title="Zahodit"
                    >
                      ×
                    </button>
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="kasa-filter" role="radiogroup" aria-label="Které faktury">
        {(
          [
            ['otevrene', `Čekající (${h.ceka})`],
            ['zaplacene', 'Zaplacené'],
            ['vse', 'Všechny'],
          ] as [Filter, string][]
        ).map(([id, label]) => (
          <button key={id} role="radio" aria-checked={filter === id} className={filter === id ? 'active' : ''} onClick={() => setFilter(id)}>
            {label}
          </button>
        ))}
      </div>

      {list.length ? (
        <ul className="kasa-cards">
          {list.map((f) => {
            const st = HLIDANI[f.hlidani];
            return (
              <li key={f.id} className={`kasa-card ${st.cls}`}>
                <div className="kasa-card-top">
                  <strong>{f.zakaznik}</strong>
                  <b>{kc(f.castka, f.mena)}</b>
                </div>
                <div className="kasa-card-meta">
                  <span>č. {f.cislo || '–'}</span>
                  <span>splatnost {datum(f.splatnost)}</span>
                  {f.vs && <span>VS {f.vs}</span>}
                </div>
                {f.popis && <div className="kasa-card-desc">{f.popis}</div>}
                <div className="kasa-card-foot">
                  <span className={`kasa-state ${st.cls}`}>
                    {st.label}
                    {dueText(f) && f.stav !== 'storno' ? ` · ${dueText(f)}` : ''}
                  </span>
                  <span className="kasa-card-btns">
                    {f.soubor && (
                      <button onClick={() => void openFakturaSoubor(f.id).catch((e: unknown) => setError(msg(e)))} title={f.soubor.name}>
                        📄
                      </button>
                    )}
                    {f.stav === 'ceka' ? (
                      <button className="kasa-pay" onClick={() => void act(() => updateFakturaApi(f.id, { stav: 'zaplaceno' }))}>
                        ✓ Zaplaceno
                      </button>
                    ) : (
                      <button onClick={() => void act(() => updateFakturaApi(f.id, { stav: 'ceka' }))}>↺ Čeká</button>
                    )}
                    <button
                      className="kasa-x"
                      onClick={() => confirm(`Smazat fakturu ${f.cislo || ''} (${f.zakaznik})?`) && void act(() => deleteFakturaApi(f.id))}
                      aria-label="Smazat fakturu"
                      title="Smazat"
                    >
                      ×
                    </button>
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="hint">
          {filter === 'otevrene'
            ? kasa.faktury.length
              ? 'Žádná faktura nečeká na zaplacení. 🎉'
              : 'Zatím tu žádné faktury nejsou. Nahraj PDF nebo fotku faktury – Kasa z ní vyčte zákazníka, částku a splatnost.'
            : 'Nic tu není.'}
        </p>
      )}
      <p className="hint kasa-note">Zaplacená faktura v Kč se sama připíše jako příjem na firemní účet. Faktury z e-mailu ti přinese Pošťák (tlačítko „Do Kasy“ u přílohy).</p>
    </div>
  );
}

const EMPTY_CUSTOMER: ZakaznikUdaje = { nazev: '', ico: '', dic: '', ulice: '', mesto: '', psc: '', zeme: 'Česko', email: '', telefon: '' };
const CUSTOMER_LABELS: [keyof ZakaznikUdaje, string, string?][] = [
  ['nazev', 'Jméno / firma'],
  ['ico', 'IČO'],
  ['dic', 'DIČ'],
  ['ulice', 'Ulice a číslo'],
  ['mesto', 'Město'],
  ['psc', 'PSČ'],
  ['zeme', 'Země'],
  ['email', 'E-mail', 'email'],
  ['telefon', 'Telefon', 'tel'],
];

function CustomerFields({ value, onChange }: { value: ZakaznikUdaje; onChange: (v: ZakaznikUdaje) => void }) {
  return (
    <div className="kasa-grid">
      {CUSTOMER_LABELS.map(([k, label, type]) => (
        <label key={k} className={k === 'nazev' || k === 'ulice' ? 'wide' : ''}>
          {label}
          <input type={type ?? 'text'} value={value[k]} onChange={(e) => onChange({ ...value, [k]: e.target.value })} />
        </label>
      ))}
    </div>
  );
}

/** Kontrola a uložení faktury – z návrhu (přečtené faktury), nebo ručně. */
function InvoiceForm({
  kasa,
  draft,
  onDone,
}: {
  kasa: KasaState;
  draft: Draft;
  onDone: (saved: boolean) => Promise<void>;
}) {
  const n = draft.navrh;
  const known = n?.znamyZakaznik ? kasa.zakaznici.find((z) => z.nazev === n.znamyZakaznik) : undefined;
  const [customerId, setCustomerId] = useState<string>(known?.id ?? (n ? '' : (kasa.zakaznici[0]?.id ?? '')));
  const [customer, setCustomer] = useState<ZakaznikUdaje>(n ? { ...EMPTY_CUSTOMER, ...n.zakaznik, zeme: n.zakaznik.zeme || 'Česko' } : EMPTY_CUSTOMER);
  const [f, setF] = useState({
    cislo: n?.cislo ?? '',
    vs: n?.vs ?? '',
    vystaveno: n?.vystaveno || kasa.dnes,
    splatnost: n?.splatnost ?? '',
    castka: n?.castka ? String(n.castka).replace('.', ',') : '',
    mena: n?.mena ?? 'CZK',
    popis: n?.popis ?? '',
    zaplaceno: false,
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await addFakturaApi({
        ...f,
        stav: f.zaplaceno ? 'zaplaceno' : 'ceka',
        ...(customerId ? { zakaznikId: customerId } : { zakaznik: customer }),
        ...(draft.soubor ? { soubor: draft.soubor } : {}),
        ...(draft.keKontroleId ? { keKontroleId: draft.keKontroleId } : {}),
      });
      await onDone(true);
    } catch (err) {
      setError(msg(err));
      setBusy(false);
    }
  };

  return (
    <form className="kasa-form kasa-invoice-form" onSubmit={save}>
      <h3>{n ? '🔍 Zkontroluj, co Kasa vyčetla' : draft.soubor ? 'Údaje faktury' : 'Nová faktura'}</h3>
      {draft.soubor && <p className="hint">📄 {draft.soubor.name}</p>}
      {draft.chyba && <p className="error">{draft.chyba}</p>}
      {n?.dodavatel && <p className="hint">Dodavatel na faktuře: {n.dodavatel} (to jsi nejspíš ty).</p>}

      <fieldset>
        <legend>Zákazník</legend>
        {kasa.zakaznici.length > 0 && (
          <select value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
            <option value="">＋ Nový zákazník{n ? ' (z faktury)' : ''}</option>
            {kasa.zakaznici.map((z) => (
              <option key={z.id} value={z.id}>
                {z.nazev}
                {z.ico ? ` · IČO ${z.ico}` : ''}
              </option>
            ))}
          </select>
        )}
        {known && customerId === known.id && <p className="hint">✓ Tohoto zákazníka už v kase máš – faktura se přiřadí k němu.</p>}
        {!customerId && <CustomerFields value={customer} onChange={setCustomer} />}
      </fieldset>

      <fieldset>
        <legend>Faktura</legend>
        <div className="kasa-grid">
          <label>
            Číslo faktury
            <input value={f.cislo} onChange={(e) => setF({ ...f, cislo: e.target.value })} />
          </label>
          <label>
            Variabilní symbol
            <input value={f.vs} onChange={(e) => setF({ ...f, vs: e.target.value })} />
          </label>
          <label>
            Vystaveno
            <input type="date" value={f.vystaveno} onChange={(e) => setF({ ...f, vystaveno: e.target.value })} />
          </label>
          <label className={!f.splatnost ? 'missing' : ''}>
            Splatnost
            <input type="date" value={f.splatnost} onChange={(e) => setF({ ...f, splatnost: e.target.value })} required />
          </label>
          <label>
            Částka k úhradě
            <input inputMode="decimal" value={f.castka} onChange={(e) => setF({ ...f, castka: e.target.value })} required />
          </label>
          <label>
            Měna
            <input value={f.mena} onChange={(e) => setF({ ...f, mena: e.target.value.toUpperCase() })} maxLength={3} />
          </label>
          <label className="wide">
            Za co
            <input value={f.popis} onChange={(e) => setF({ ...f, popis: e.target.value })} maxLength={300} />
          </label>
        </div>
        <label className="kasa-check">
          <input type="checkbox" checked={f.zaplaceno} onChange={(e) => setF({ ...f, zaplaceno: e.target.checked })} />
          Už je zaplacená
        </label>
      </fieldset>

      {error && <p className="error">{error}</p>}
      <div className="kasa-actions">
        <button type="submit" className="kasa-primary" disabled={busy}>
          💾 Uložit fakturu
        </button>
        <button type="button" onClick={() => void onDone(false)} disabled={busy}>
          Zrušit
        </button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- zákazníci

function CustomersView({ kasa, reload }: { kasa: KasaState; reload: () => Promise<void> }) {
  const [editing, setEditing] = useState<string | 'novy' | null>(null);
  const [value, setValue] = useState<ZakaznikUdaje & { poznamka: string }>({ ...EMPTY_CUSTOMER, poznamka: '' });
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  const start = (z?: Zakaznik) => {
    setError(null);
    setEditing(z?.id ?? 'novy');
    setValue(z ? { ...EMPTY_CUSTOMER, ...z } : { ...EMPTY_CUSTOMER, poznamka: '' });
  };
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      if (editing === 'novy') await addZakaznikApi(value);
      else if (editing) await updateZakaznikApi(editing, value);
      setEditing(null);
      await reload();
    } catch (err) {
      setError(msg(err));
    }
  };
  const remove = async (z: Zakaznik) => {
    if (!confirm(`Smazat zákazníka ${z.nazev}?`)) return;
    try {
      await deleteZakaznikApi(z.id);
      await reload();
    } catch (err) {
      setError(msg(err));
    }
  };

  const q = query.trim().toLowerCase();
  const list = kasa.zakaznici.filter((z) => !q || [z.nazev, z.ico, z.mesto, z.email].some((s) => s.toLowerCase().includes(q)));
  const form = (
    <form className="kasa-form" onSubmit={save}>
      <CustomerFields value={value} onChange={(v) => setValue({ ...value, ...v })} />
      <label className="kasa-note-field">
        Poznámka
        <input value={value.poznamka} onChange={(e) => setValue({ ...value, poznamka: e.target.value })} maxLength={500} />
      </label>
      {error && <p className="error">{error}</p>}
      <div className="kasa-actions">
        <button type="submit" className="kasa-primary" disabled={!value.nazev.trim()}>
          💾 Uložit
        </button>
        <button type="button" onClick={() => setEditing(null)}>
          Zrušit
        </button>
      </div>
    </form>
  );

  return (
    <div className="kasa-customers">
      <div className="kasa-actions">
        <input className="kasa-search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="🔎 Hledat zákazníka…" />
        <button onClick={() => start()}>＋ Nový</button>
      </div>
      {editing === 'novy' && form}
      {error && !editing && <p className="error">{error}</p>}
      {list.length ? (
        <ul className="kasa-cards">
          {list.map((z) =>
            editing === z.id ? (
              <li key={z.id} className="kasa-card">
                {form}
              </li>
            ) : (
              <li key={z.id} className="kasa-card">
                <div className="kasa-card-top">
                  <strong>{z.nazev}</strong>
                  {z.dluzi > 0 && <b className="minus">dluží {kc(z.dluzi)}</b>}
                </div>
                <div className="kasa-card-meta">
                  {z.ico && <span>IČO {z.ico}</span>}
                  {z.dic && <span>DIČ {z.dic}</span>}
                </div>
                {(z.ulice || z.mesto) && (
                  <div className="kasa-card-desc">
                    {[z.ulice, [z.psc, z.mesto].filter(Boolean).join(' '), z.zeme !== 'Česko' ? z.zeme : ''].filter(Boolean).join(', ')}
                  </div>
                )}
                {(z.email || z.telefon) && (
                  <div className="kasa-card-meta">
                    {z.email && <a href={`mailto:${z.email}`}>{z.email}</a>}
                    {z.telefon && <a href={`tel:${z.telefon.replace(/\s/g, '')}`}>{z.telefon}</a>}
                  </div>
                )}
                {z.poznamka && <div className="kasa-card-desc">📝 {z.poznamka}</div>}
                <div className="kasa-card-foot">
                  <span className="kasa-state wait">
                    {z.faktur} {z.faktur === 1 ? 'faktura' : z.faktur > 1 && z.faktur < 5 ? 'faktury' : 'faktur'}
                  </span>
                  <span className="kasa-card-btns">
                    <button onClick={() => start(z)}>✏️ Upravit</button>
                    {z.faktur === 0 && (
                      <button className="kasa-x" onClick={() => void remove(z)} aria-label="Smazat zákazníka" title="Smazat">
                        ×
                      </button>
                    )}
                  </span>
                </div>
              </li>
            ),
          )}
        </ul>
      ) : (
        <p className="hint">{q ? 'Nikdo takový tu není.' : 'Zákazníci se založí sami z nahraných faktur. Můžeš je přidat i ručně.'}</p>
      )}
    </div>
  );
}
