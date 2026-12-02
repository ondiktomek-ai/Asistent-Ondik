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
  updatePohybApi,
  updateZakaznikApi,
  upominkaApi,
  uploadFakturaApi,
  type Faktura,
  type FakturaNavrh,
  type Hlidani,
  type KasaSoubor,
  type KasaState,
  type Smer,
  type Ucet,
  type Zakaznik,
  type ZakaznikUdaje,
} from '../api';
import { ikonaKategorie, kategorieOf, odhadKategorie } from '../kasaPrehled';
import { OverviewView, PlatbyView } from './KasaPrehled';

/** 12 500 Kč · 12 500,50 Kč */
export const kc = (n: number, mena = 'CZK') =>
  `${n.toLocaleString('cs-CZ', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })} ${mena === 'CZK' ? 'Kč' : mena}`;
const datum = (ymd: string) => (ymd ? new Date(ymd + 'T12:00:00').toLocaleDateString('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric' }) : '–');
const msg = (err: unknown) => (err instanceof Error ? err.message : 'Něco se nepovedlo.');

type View = Ucet | 'prehled' | 'platby' | 'faktury' | 'zakaznici';

interface KasaPanelProps {
  kasa: KasaState | null;
  serverOnline: boolean;
  reload: () => Promise<void>;
  /** otevřít Pošťáka (připravená upomínka čeká v „K odeslání“) */
  onOpenPostak?: () => void;
}

/** Kasa: osobní a firemní účet, měsíční přehled, pravidelné platby, faktury a zákazníci. */
export function KasaPanel({ kasa, serverOnline, reload, onOpenPostak }: KasaPanelProps) {
  const [view, setView] = useState<View>('osobni');
  if (!serverOnline) return <p className="hint">Kasa je vidět, až městečko poběží na tvém počítači (nebo po zadání hesla).</p>;
  if (!kasa) return <p className="hint">Otevírám kasu…</p>;
  const h = kasa.hlidani;
  const k = kasa.kZaplaceni;
  const urgent = h.poSplatnosti + k.poSplatnosti;
  const tabs: { id: View; label: string; badge?: number }[] = [
    { id: 'osobni', label: '👤 Osobní' },
    { id: 'firemni', label: '🏢 Firemní' },
    { id: 'prehled', label: '📊 Přehled' },
    { id: 'platby', label: '🔁 Platby', badge: kasa.platby.filter((p) => p.dni <= 1).length || undefined },
    { id: 'faktury', label: '🧾 Faktury', badge: h.poSplatnosti + h.brzy + k.poSplatnosti + k.brzy + kasa.keKontrole.length || undefined },
    { id: 'zakaznici', label: '👥 Kontakty' },
  ];
  return (
    <div className="kasa">
      <div className="kasa-tabs" role="tablist">
        {tabs.map((t) => (
          <button key={t.id} role="tab" aria-selected={view === t.id} className={view === t.id ? 'active' : ''} onClick={() => setView(t.id)}>
            {t.label}
            {t.badge ? <span className={`kasa-badge${urgent ? ' bad' : ''}`}>{t.badge}</span> : null}
          </button>
        ))}
      </div>
      {view === 'osobni' || view === 'firemni' ? (
        <AccountView key={view} ucet={view} kasa={kasa} reload={reload} />
      ) : view === 'prehled' ? (
        <OverviewView kasa={kasa} />
      ) : view === 'platby' ? (
        <PlatbyView kasa={kasa} reload={reload} />
      ) : view === 'faktury' ? (
        <InvoicesView kasa={kasa} reload={reload} onOpenPostak={onOpenPostak} />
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
  /** '' = Kasa odhadne z popisu, '+' = vlastní kategorie */
  const [kat, setKat] = useState('');
  const [vlastni, setVlastni] = useState('');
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

  const odhad = odhadKategorie(popis, typ);
  const katList = kasa.kategorie[typ];
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const kategorie = kat === '+' ? vlastni.trim() : kat || odhad;
    if (await run(() => addPohybApi({ ucet, typ, castka, popis, datum: den, kategorie }))) {
      setCastka('');
      setPopis('');
      setDen(kasa.dnes);
      setKat('');
      setVlastni('');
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
          <button type="button" role="radio" aria-checked={typ === 'vydaj'} className={typ === 'vydaj' ? 'on minus' : ''} onClick={() => (setTyp('vydaj'), setKat(''))}>
            − Výdaj
          </button>
          <button type="button" role="radio" aria-checked={typ === 'prijem'} className={typ === 'prijem' ? 'on plus' : ''} onClick={() => (setTyp('prijem'), setKat(''))}>
            + Příjem
          </button>
        </div>
        <div className="kasa-row">
          <input className="kasa-amount" inputMode="decimal" value={castka} onChange={(e) => setCastka(e.target.value)} placeholder="Částka v Kč" aria-label="Částka" />
          <input type="date" value={den} onChange={(e) => setDen(e.target.value)} aria-label="Datum" />
        </div>
        <input value={popis} onChange={(e) => setPopis(e.target.value)} placeholder={typ === 'vydaj' ? 'Za co? (benzín, nákup, nájem…)' : 'Odkud? (výplata, prodej…)'} maxLength={120} />
        <div className="kasa-row">
          <select value={kat} onChange={(e) => setKat(e.target.value)} aria-label="Kategorie">
            <option value="">
              🔮 Podle popisu: {ikonaKategorie(odhad)} {odhad}
            </option>
            {katList.map((k) => (
              <option key={k} value={k}>
                {ikonaKategorie(k)} {k}
              </option>
            ))}
            <option value="+">＋ Vlastní kategorie…</option>
          </select>
          {kat === '+' && <input value={vlastni} onChange={(e) => setVlastni(e.target.value)} placeholder="Název (např. Pes, Děti)" maxLength={30} aria-label="Vlastní kategorie" autoFocus />}
        </div>
        <button type="submit" className={typ === 'vydaj' ? 'minus' : 'plus'} disabled={busy || !castka.trim() || (kat === '+' && !vlastni.trim())}>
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
                  <span className="kasa-desc-text">
                    {p.fakturaId ? '🧾 ' : p.platbaId ? '🔁 ' : p.uprava ? '⚖️ ' : ''}
                    {p.popis}
                  </span>
                  {!p.uprava && (
                    <select
                      className="kasa-kat"
                      value={kategorieOf(p)}
                      onChange={(e) => void run(() => updatePohybApi(p.id, { kategorie: e.target.value }))}
                      aria-label={`Kategorie: ${kategorieOf(p)}`}
                      title="Změnit kategorii"
                    >
                      {[...new Set([...kasa.kategorie[p.typ], kategorieOf(p)])].map((k) => (
                        <option key={k} value={k}>
                          {ikonaKategorie(k)} {k}
                        </option>
                      ))}
                    </select>
                  )}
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

function InvoicesView({ kasa, reload, onOpenPostak }: { kasa: KasaState; reload: () => Promise<void>; onOpenPostak?: () => void }) {
  const [filter, setFilter] = useState<Filter>('otevrene');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [reading, setReading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  // začni tam, kde hoří: přijaté po splatnosti / brzy splatné, jinak vydané
  const [smer, setSmer] = useState<Smer>(() =>
    kasa.kZaplaceni.poSplatnosti + kasa.kZaplaceni.brzy > 0 && kasa.hlidani.poSplatnosti === 0 ? 'prijata' : 'vydana',
  );
  const fileRef = useRef<HTMLInputElement>(null);
  const h = smer === 'vydana' ? kasa.hlidani : kasa.kZaplaceni;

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

  const list = kasa.faktury
    .filter((f) => f.smer === smer)
    .filter((f) => (filter === 'vse' ? true : filter === 'zaplacene' ? f.stav === 'zaplaceno' : f.stav === 'ceka'));
  const upominka = (f: Faktura) =>
    void act(async () => {
      const o = await upominkaApi(f.id);
      setInfo(`✉️ Upomínka pro ${o.komu} čeká u Pošťáka v „K odeslání“ – zkontroluj ji a odešli.`);
    });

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
      <div className="kasa-seg kasa-dir" role="radiogroup" aria-label="Které faktury">
        <button type="button" role="radio" aria-checked={smer === 'vydana'} className={smer === 'vydana' ? 'on plus' : ''} onClick={() => setSmer('vydana')}>
          📤 Vydané{kasa.hlidani.ceka ? ` (${kasa.hlidani.ceka})` : ''}
        </button>
        <button type="button" role="radio" aria-checked={smer === 'prijata'} className={smer === 'prijata' ? 'on minus' : ''} onClick={() => setSmer('prijata')}>
          📥 K zaplacení{kasa.kZaplaceni.ceka ? ` (${kasa.kZaplaceni.ceka})` : ''}
        </button>
      </div>
      <div className="kasa-summary">
        <span className={h.poSplatnosti ? 'bad' : ''}>
          <small>{smer === 'vydana' ? 'po splatnosti – dluží ti' : 'po splatnosti – zaplať'}</small>
          <strong>{h.poSplatnosti ? `${h.poSplatnosti}× · ${kc(h.poSplatnostiCastka)}` : 'nic 🎉'}</strong>
        </span>
        <span>
          <small>{smer === 'vydana' ? 'čeká na zaplacení' : 'k zaplacení celkem'}</small>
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
      {reading && <p className="hint">Čtu „{reading}“ – kdo komu platí, částku a splatnost. Trvá to pár vteřin.</p>}
      {error && <p className="error">{error}</p>}
      {info && (
        <p className="posta-ok">
          {info}{' '}
          {onOpenPostak && (
            <button className="kasa-link" onClick={onOpenPostak}>
              Otevřít Pošťáka →
            </button>
          )}
        </p>
      )}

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
                  {r.navrh && <span>{r.navrh.smer === 'prijata' ? '📥 k zaplacení' : '📤 vydaná'}</span>}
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
                  {f.smer === 'prijata' && f.cisloUctu && <span>účet {f.cisloUctu}</span>}
                  {f.smer === 'prijata' && <span>platíš z {f.ucet === 'osobni' ? 'osobního' : 'firemního'}</span>}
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
                    {f.smer === 'vydana' && f.stav === 'ceka' && f.hlidani === 'po_splatnosti' && (
                      <button onClick={() => upominka(f)} title="Pošťák připraví upomínku s fakturou v příloze">
                        ✉️ Upomínka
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
            ? kasa.faktury.some((f) => f.smer === smer)
              ? smer === 'vydana'
                ? 'Žádná vydaná faktura nečeká na zaplacení. 🎉'
                : 'Nic nemáš k zaplacení. 🎉'
              : 'Zatím tu žádné faktury nejsou. Nahraj PDF nebo fotku faktury – Kasa z ní vyčte, kdo komu platí, částku a splatnost.'
            : 'Nic tu není.'}
        </p>
      )}
      <p className="hint kasa-note">
        Zaplacená faktura v Kč se sama zapíše do účtu – vydaná jako příjem na firemní, přijatá jako výdaj z účtu, ze kterého ji platíš. Faktury z nové pošty ti nosí Pošťák
        sám.
      </p>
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
  const [smer, setSmer] = useState<Smer>(n?.smer ?? 'vydana');
  const [customerId, setCustomerId] = useState<string>(known?.id ?? (n ? '' : (kasa.zakaznici[0]?.id ?? '')));
  const side = (s: Smer): ZakaznikUdaje => {
    const p = n ? (s === 'prijata' ? n.dodavatelUdaje : n.odberatelUdaje) : null;
    return p ? { ...EMPTY_CUSTOMER, ...p, zeme: p.zeme || 'Česko' } : EMPTY_CUSTOMER;
  };
  const [customer, setCustomer] = useState<ZakaznikUdaje>(side(n?.smer ?? 'vydana'));
  const [platba, setPlatba] = useState<{ ucet: Ucet; cisloUctu: string }>({ ucet: 'firemni', cisloUctu: n?.cisloUctu ?? '' });
  /** Kasa odhadla směr špatně → prohodit protistranu (z faktury umí obě strany). */
  const switchSmer = (s: Smer) => {
    if (s === smer) return;
    setSmer(s);
    if (n) {
      setCustomer(side(s));
      setCustomerId('');
    }
  };
  const partner = smer === 'prijata' ? 'Dodavatel' : 'Zákazník';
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
        smer,
        ...(smer === 'prijata' ? platba : {}),
        // u vydané je dodavatel uživatel – Kasa si ho zapamatuje a příště pozná směr líp
        ...(smer === 'vydana' && n?.dodavatelUdaje.nazev ? { ja: { nazev: n.dodavatelUdaje.nazev, ico: n.dodavatelUdaje.ico } } : {}),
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

      <div className="kasa-seg kasa-dir" role="radiogroup" aria-label="Kdo komu platí">
        <button type="button" role="radio" aria-checked={smer === 'vydana'} className={smer === 'vydana' ? 'on plus' : ''} onClick={() => switchSmer('vydana')}>
          📤 Vystavil jsem ji já
        </button>
        <button type="button" role="radio" aria-checked={smer === 'prijata'} className={smer === 'prijata' ? 'on minus' : ''} onClick={() => switchSmer('prijata')}>
          📥 Platím ji já
        </button>
      </div>
      {n && (
        <p className="hint">
          Na faktuře: dodavatel <b>{n.dodavatel || '?'}</b> → odběratel <b>{n.odberatel || '?'}</b>. Kasa odhadla „{n.smer === 'prijata' ? 'platíš ty' : 'vystavil jsi ty'}“ – když nesedí,
          přepni nahoře.
        </p>
      )}

      <fieldset>
        <legend>{partner}</legend>
        {kasa.zakaznici.length > 0 && (
          <select value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
            <option value="">
              ＋ Nový {partner.toLowerCase()}
              {n ? ' (z faktury)' : ''}
            </option>
            {kasa.zakaznici.map((z) => (
              <option key={z.id} value={z.id}>
                {z.nazev}
                {z.ico ? ` · IČO ${z.ico}` : ''}
              </option>
            ))}
          </select>
        )}
        {known && customerId === known.id && <p className="hint">✓ Tenhle kontakt už v kase máš – faktura se přiřadí k němu.</p>}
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
          {smer === 'prijata' && (
            <>
              <label>
                Platím z účtu
                <select value={platba.ucet} onChange={(e) => setPlatba({ ...platba, ucet: e.target.value as Ucet })}>
                  <option value="firemni">🏢 firemního</option>
                  <option value="osobni">👤 osobního</option>
                </select>
              </label>
              <label>
                Číslo účtu / IBAN
                <input value={platba.cisloUctu} onChange={(e) => setPlatba({ ...platba, cisloUctu: e.target.value })} />
              </label>
            </>
          )}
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
                  {z.dluzi > 0 && <b className="plus">dluží ti {kc(z.dluzi)}</b>}
                  {z.platim > 0 && <b className="minus">zaplatit {kc(z.platim)}</b>}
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
