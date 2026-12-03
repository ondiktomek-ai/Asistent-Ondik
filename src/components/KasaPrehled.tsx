/**
 * Kasa 2.0: 📊 měsíční přehled (výdaje podle kategorií, 6 měsíců příjmů a výdajů) a 🔁 pravidelné platby.
 * Grafy podle skillu dataviz – barvy ověřené validátorem na tmavém pozadí #171d31
 * (světlost, sytost, barvoslepost, rozlišitelnost, kontrast): příjmy #199e70, výdaje #d95926, minulý měsíc #3987e5.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { addPlatbaApi, deletePlatbaApi, updatePlatbaApi, zapsatPlatbuApi, type KasaState, type Perioda, type Platba, type Ucet } from '../api';
import { ikonaKategorie, kratkyMesic, mesicniPrehled, nazevMesice, posunMesic, type Prehled } from '../kasaPrehled';

const BARVA = { prijmy: '#199e70', vydaje: '#d95926', minuly: '#3987e5' } as const;

const kc = (n: number) => `${n.toLocaleString('cs-CZ', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })} Kč`;
/** krátce na osu: 12 tis. */
const kcOsa = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toLocaleString('cs-CZ', { maximumFractionDigits: 1 })} mil.` : n >= 1000 ? `${(n / 1000).toLocaleString('cs-CZ', { maximumFractionDigits: 1 })} tis.` : `${Math.round(n)}`);
const msg = (err: unknown) => (err instanceof Error ? err.message : 'Něco se nepovedlo.');
const datum = (ymd: string) => new Date(ymd + 'T12:00:00').toLocaleDateString('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric' });

/** Šířka prvku v pixelech (graf se kreslí v reálné velikosti – text je čitelný i na telefonu). */
function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.clientWidth);
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

/** Sloupec / pruh se zaobleným koncem (4 px) jen na straně dat, u základny rovný. */
function barPath(x: number, y: number, w: number, h: number, smer: 'nahoru' | 'doprava'): string {
  if (w <= 0 || h <= 0) return '';
  if (smer === 'nahoru') {
    const r = Math.min(4, w / 2, h);
    return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
  }
  const r = Math.min(4, h / 2, w);
  return `M${x},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h - r}Q${x + w},${y + h} ${x + w - r},${y + h}H${x}Z`;
}

/** Hezké maximum osy (1, 2, 2.5, 5 × 10^n). */
function niceMax(v: number): number {
  if (v <= 0) return 1000;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

function zmenaText(ted: number, minule: number): string {
  if (!minule) return ted ? 'minule nic' : '';
  const pct = Math.round(((ted - minule) / minule) * 100);
  return pct === 0 ? 'stejně jako minule' : `${pct > 0 ? '▲' : '▼'} ${Math.abs(pct)} % proti minulému`;
}

/** U běžícího měsíce procenta klamou (měsíc ještě neskončil) – ukážeme jen, kolik bylo minule. */
const srovnani = (ted: number, minule: number, probiha: boolean) => (probiha ? `minule ${kc(minule)}` : zmenaText(ted, minule) || 'nic');
const mesicSlovem = (m: string) => nazevMesice(m).split(' ')[0];

// ---------------------------------------------------------------- přehled

export function OverviewView({ kasa }: { kasa: KasaState }) {
  const [ucet, setUcet] = useState<Ucet>('osobni');
  const ted = kasa.dnes.slice(0, 7);
  const [mesic, setMesic] = useState(ted);
  const p = mesicniPrehled(kasa.pohyby, ucet, mesic);
  const bilance = Math.round((p.prijmy - p.vydaje) * 100) / 100;
  const nejstarsi = kasa.pohyby.reduce((min, x) => (x.datum < min ? x.datum : min), ted).slice(0, 7);

  return (
    <div className="kasa-prehled">
      <div className="kasa-filters">
        <div className="kasa-seg" role="radiogroup" aria-label="Účet">
          {(['osobni', 'firemni'] as Ucet[]).map((u) => (
            <button key={u} type="button" role="radio" aria-checked={ucet === u} className={ucet === u ? 'on' : ''} onClick={() => setUcet(u)}>
              {u === 'osobni' ? '👤 Osobní' : '🏢 Firemní'}
            </button>
          ))}
        </div>
        <div className="kasa-month" aria-label="Měsíc">
          <button type="button" onClick={() => setMesic(posunMesic(mesic, -1))} disabled={mesic <= nejstarsi} aria-label="Předchozí měsíc">
            ‹
          </button>
          <strong>{nazevMesice(mesic)}</strong>
          <button type="button" onClick={() => setMesic(posunMesic(mesic, 1))} disabled={mesic >= ted} aria-label="Další měsíc">
            ›
          </button>
        </div>
      </div>

      <div className="kasa-kpis">
        <div className="kasa-kpi">
          <small>Příjmy</small>
          <strong>{kc(p.prijmy)}</strong>
          <span>{srovnani(p.prijmy, p.minulePrijmy, mesic === ted)}</span>
        </div>
        <div className="kasa-kpi">
          <small>Výdaje</small>
          <strong>{kc(p.vydaje)}</strong>
          <span>{srovnani(p.vydaje, p.minuleVydaje, mesic === ted)}</span>
        </div>
        <div className="kasa-kpi">
          <small>Bilance</small>
          <strong className={bilance < 0 ? 'minus' : bilance > 0 ? 'plus' : ''}>
            {bilance > 0 ? '+' : bilance < 0 ? '−' : ''}
            {kc(Math.abs(bilance))}
          </strong>
          <span>{mesic === ted ? 'zatím tento měsíc' : bilance >= 0 ? 'ušetřeno' : 'utraceno víc, než přišlo'}</span>
        </div>
        <div className="kasa-kpi">
          <small>Předplatná a platby</small>
          <strong>{kc(Math.round(kasa.platbyMesicne[ucet]))}</strong>
          <span>průměrně za měsíc</span>
        </div>
      </div>

      <section className="kasa-chart-card">
        <h3>Výdaje podle kategorií</h3>
        {p.kategorie.length ? <CategoryChart p={p} /> : <p className="hint">V tomhle a minulém měsíci tu nejsou žádné výdaje.</p>}
      </section>

      <section className="kasa-chart-card">
        <h3>Příjmy a výdaje – posledních 6 měsíců</h3>
        <SixMonthChart p={p} />
      </section>

      <details className="market-table kasa-table">
        <summary>📋 Tabulka čísel</summary>
        <table>
          <caption>Výdaje podle kategorií</caption>
          <thead>
            <tr>
              <th>Kategorie</th>
              <th>{kratkyMesic(p.mesic)}</th>
              <th>{kratkyMesic(p.minulyMesic)}</th>
              <th>Rozdíl</th>
            </tr>
          </thead>
          <tbody>
            {p.kategorie.map((k) => (
              <tr key={k.kategorie}>
                <td>
                  {ikonaKategorie(k.kategorie)} {k.kategorie}
                </td>
                <td>{kc(k.tento)}</td>
                <td>{kc(k.minuly)}</td>
                <td>
                  {k.tento - k.minuly > 0 ? '+' : k.tento - k.minuly < 0 ? '−' : ''}
                  {kc(Math.abs(Math.round((k.tento - k.minuly) * 100) / 100))}
                </td>
              </tr>
            ))}
            <tr className="sum">
              <td>Celkem</td>
              <td>{kc(p.vydaje)}</td>
              <td>{kc(p.minuleVydaje)}</td>
              <td />
            </tr>
          </tbody>
        </table>
        {p.prijmyKategorie.length > 0 && (
          <table>
            <caption>Příjmy podle kategorií ({nazevMesice(p.mesic)})</caption>
            <tbody>
              {p.prijmyKategorie.map((k) => (
                <tr key={k.kategorie}>
                  <td>
                    {ikonaKategorie(k.kategorie)} {k.kategorie}
                  </td>
                  <td>{kc(k.castka)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <table>
          <caption>Posledních 6 měsíců</caption>
          <thead>
            <tr>
              <th>Měsíc</th>
              <th>Příjmy</th>
              <th>Výdaje</th>
              <th>Bilance</th>
            </tr>
          </thead>
          <tbody>
            {p.sestMesicu.map((m) => (
              <tr key={m.mesic}>
                <td>{nazevMesice(m.mesic)}</td>
                <td>{kc(m.prijmy)}</td>
                <td>{kc(m.vydaje)}</td>
                <td>{kc(Math.round((m.prijmy - m.vydaje) * 100) / 100)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
      <p className="hint kasa-note">Úpravy zůstatku (⚖️ srovnání s bankou) se do přehledu nepočítají. Kategorii u pohybu změníš kliknutím na její štítek v záložce účtu.</p>
    </div>
  );
}

function Legend({ items }: { items: { label: string; color: string }[] }) {
  return (
    <div className="kasa-legend">
      {items.map((i) => (
        <span key={i.label}>
          <i style={{ background: i.color }} aria-hidden />
          {i.label}
        </span>
      ))}
    </div>
  );
}

/** Vodorovné pruhy: tento měsíc (oranžová) a pod ním minulý (modrá, tenčí). */
function CategoryChart({ p }: { p: Prehled }) {
  const [box, W] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const rows = p.kategorie;
  const labelW = W < 420 ? 104 : 130;
  const valueW = 78;
  const rowH = 34;
  const H = rows.length * rowH + 4;
  const max = niceMax(Math.max(...rows.map((r) => Math.max(r.tento, r.minuly))));
  const track = Math.max(40, W - labelW - valueW);
  const x = (v: number) => (v / max) * track;
  const h = hover !== null ? rows[hover] : null;

  return (
    <div className="kasa-chart" ref={box}>
      <Legend
        items={[
          { label: nazevMesice(p.mesic), color: BARVA.vydaje },
          { label: `${nazevMesice(p.minulyMesic)} (minulý)`, color: BARVA.minuly },
        ]}
      />
      {W > 0 && (
        <svg width={W} height={H} role="img" aria-label={`Výdaje podle kategorií za ${nazevMesice(p.mesic)}, nejvíc ${rows[0].kategorie} ${kc(rows[0].tento)}`}>
          <line x1={labelW} x2={labelW} y1={0} y2={H} className="kchart-base" />
          {rows.map((r, i) => {
            const y = i * rowH + 4;
            return (
              <g
                key={r.kategorie}
                className={`kchart-row${hover === i ? ' on' : ''}`}
                tabIndex={0}
                onPointerEnter={() => setHover(i)}
                onPointerLeave={() => setHover(null)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
                aria-label={`${r.kategorie}: ${kc(r.tento)}, minule ${kc(r.minuly)}`}
              >
                {/* zásah větší než pruh: celý řádek */}
                <rect x={0} y={y - 2} width={W} height={rowH} className="kchart-hit" />
                <text x={labelW - 8} y={y + 15} textAnchor="end" className="kchart-label">
                  {ikonaKategorie(r.kategorie)} {r.kategorie}
                </text>
                <path d={barPath(labelW, y + 2, x(r.tento), 13, 'doprava')} fill={BARVA.vydaje} />
                <path d={barPath(labelW, y + 17, x(r.minuly), 7, 'doprava')} fill={BARVA.minuly} />
                <text x={labelW + x(r.tento) + 6} y={y + 13} className="kchart-value">
                  {kc(Math.round(r.tento))}
                </text>
              </g>
            );
          })}
        </svg>
      )}
      {h && hover !== null && (
        <div className="kchart-tip side" style={{ top: `${hover * rowH + 30}px` }}>
          <strong>
            {ikonaKategorie(h.kategorie)} {h.kategorie}
          </strong>
          <span>
            <i style={{ background: BARVA.vydaje }} aria-hidden />
            <b>{kc(h.tento)}</b> {mesicSlovem(p.mesic)}
          </span>
          <span>
            <i style={{ background: BARVA.minuly }} aria-hidden />
            <b>{kc(h.minuly)}</b> {mesicSlovem(p.minulyMesic)}
          </span>
          <small>{zmenaText(h.tento, h.minuly)}</small>
        </div>
      )}
    </div>
  );
}

/** Sloupce po měsících: příjmy a výdaje vedle sebe (jedna osa – obojí v Kč). */
function SixMonthChart({ p }: { p: Prehled }) {
  const [box, W] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const data = p.sestMesicu;
  const H = 190;
  const pad = { l: 50, r: 6, t: 10, b: 24 };
  const max = niceMax(Math.max(...data.map((m) => Math.max(m.prijmy, m.vydaje))));
  const plotW = Math.max(60, W - pad.l - pad.r);
  const groupW = plotW / data.length;
  const barW = Math.min(26, (groupW - 14) / 2);
  const y = (v: number) => pad.t + (1 - v / max) * (H - pad.t - pad.b);
  const ticks = [0, max / 2, max];
  const h = hover !== null ? data[hover] : null;
  const empty = data.every((m) => !m.prijmy && !m.vydaje);

  return (
    <div className="kasa-chart" ref={box}>
      <Legend
        items={[
          { label: 'Příjmy', color: BARVA.prijmy },
          { label: 'Výdaje', color: BARVA.vydaje },
        ]}
      />
      {empty && <p className="hint">Za posledních 6 měsíců tu nejsou žádné příjmy ani výdaje.</p>}
      {W > 0 && !empty && (
        <svg width={W} height={H} role="img" aria-label={`Příjmy a výdaje od ${nazevMesice(data[0].mesic)} do ${nazevMesice(data.at(-1)!.mesic)}`}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} className={t === 0 ? 'kchart-base' : 'kchart-grid'} />
              <text x={pad.l - 6} y={y(t) + 4} textAnchor="end" className="kchart-axis">
                {kcOsa(t)}
              </text>
            </g>
          ))}
          {data.map((m, i) => {
            const gx = pad.l + i * groupW;
            const cx = gx + groupW / 2;
            return (
              <g
                key={m.mesic}
                className={`kchart-row${hover === i ? ' on' : ''}`}
                tabIndex={0}
                onPointerEnter={() => setHover(i)}
                onPointerLeave={() => setHover(null)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
                aria-label={`${nazevMesice(m.mesic)}: příjmy ${kc(m.prijmy)}, výdaje ${kc(m.vydaje)}`}
              >
                <rect x={gx + 1} y={pad.t} width={groupW - 2} height={H - pad.t - pad.b} className="kchart-hit" />
                {/* 2px mezera mezi sloupci */}
                <path d={barPath(cx - barW - 1, y(m.prijmy), barW, y(0) - y(m.prijmy), 'nahoru')} fill={BARVA.prijmy} />
                <path d={barPath(cx + 1, y(m.vydaje), barW, y(0) - y(m.vydaje), 'nahoru')} fill={BARVA.vydaje} />
                <text x={cx} y={H - 7} textAnchor="middle" className={`kchart-axis${m.mesic === p.mesic ? ' now' : ''}`}>
                  {kratkyMesic(m.mesic)}
                </text>
              </g>
            );
          })}
        </svg>
      )}
      {h && hover !== null && (
        <div className="kchart-tip" style={{ top: '26px', left: `${Math.min(Math.max(pad.l + hover * groupW + groupW / 2, 80), W - 80)}px` }}>
          <strong>{nazevMesice(h.mesic)}</strong>
          <span>
            <i style={{ background: BARVA.prijmy }} aria-hidden />
            <b>{kc(h.prijmy)}</b> příjmy
          </span>
          <span>
            <i style={{ background: BARVA.vydaje }} aria-hidden />
            <b>{kc(h.vydaje)}</b> výdaje
          </span>
          <small>bilance {kc(Math.round((h.prijmy - h.vydaje) * 100) / 100)}</small>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- pravidelné platby

const MESICE = ['leden', 'únor', 'březen', 'duben', 'květen', 'červen', 'červenec', 'srpen', 'září', 'říjen', 'listopad', 'prosinec'];

function kdyText(p: Platba): { text: string; cls: string } {
  if (p.dni < 0) return { text: `nezapsaná – byla ${datum(p.dalsi)}`, cls: 'bad' };
  if (p.dni === 0) return { text: 'platí se dnes', cls: 'warn' };
  if (p.dni === 1) return { text: 'platí se zítra', cls: 'warn' };
  return { text: `další ${datum(p.dalsi)} (za ${p.dni} ${p.dni < 5 ? 'dny' : 'dní'})`, cls: 'wait' };
}

type PlatbaForm = { nazev: string; castka: string; ucet: Ucet; kategorie: string; perioda: Perioda; den: string; mesic: string };
const EMPTY_FORM = (dnes: string): PlatbaForm => ({
  nazev: '',
  castka: '',
  ucet: 'osobni',
  kategorie: 'Předplatné',
  perioda: 'mesicne',
  den: String(Number(dnes.slice(8, 10))),
  mesic: String(Number(dnes.slice(5, 7))),
});

export function PlatbyView({ kasa, reload }: { kasa: KasaState; reload: () => Promise<void> }) {
  const [editing, setEditing] = useState<string | 'nova' | null>(null);
  const [form, setForm] = useState<PlatbaForm>(EMPTY_FORM(kasa.dnes));
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const total = kasa.platbyMesicne.osobni + kasa.platbyMesicne.firemni;
  useEffect(() => setInfo(null), [editing]);

  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    setError(null);
    setBusy(true);
    try {
      await fn();
      await reload();
      if (ok) setInfo(ok);
      return true;
    } catch (err) {
      setError(msg(err));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const start = (p?: Platba) => {
    setError(null);
    setEditing(p?.id ?? 'nova');
    setForm(
      p
        ? { nazev: p.nazev, castka: String(p.castka).replace('.', ','), ucet: p.ucet, kategorie: p.kategorie, perioda: p.perioda, den: String(p.den), mesic: String(p.mesic ?? 1) }
        : EMPTY_FORM(kasa.dnes),
    );
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const body = { ...form, den: Number(form.den), mesic: Number(form.mesic) };
    const ok = await run(() => (editing === 'nova' ? addPlatbaApi(body) : updatePlatbaApi(editing!, body)));
    if (ok) setEditing(null);
  };

  const formEl = (
    <form className="kasa-form" onSubmit={save}>
      <h3>{editing === 'nova' ? '＋ Nová pravidelná platba' : '✏️ Upravit platbu'}</h3>
      <div className="kasa-grid">
        <label className="wide">
          Co se platí
          <input value={form.nazev} onChange={(e) => setForm({ ...form, nazev: e.target.value })} placeholder="Netflix, nájem, pojištění auta…" maxLength={80} autoFocus />
        </label>
        <label>
          Částka (Kč)
          <input inputMode="decimal" value={form.castka} onChange={(e) => setForm({ ...form, castka: e.target.value })} placeholder="např. 299" />
        </label>
        <label>
          Z účtu
          <select value={form.ucet} onChange={(e) => setForm({ ...form, ucet: e.target.value as Ucet })}>
            <option value="osobni">👤 osobního</option>
            <option value="firemni">🏢 firemního</option>
          </select>
        </label>
        <label>
          Jak často
          <select value={form.perioda} onChange={(e) => setForm({ ...form, perioda: e.target.value as Perioda })}>
            <option value="mesicne">každý měsíc</option>
            <option value="rocne">jednou za rok</option>
          </select>
        </label>
        <label>
          Kategorie
          <select value={form.kategorie} onChange={(e) => setForm({ ...form, kategorie: e.target.value })}>
            {kasa.kategorie.vydaj.map((k) => (
              <option key={k} value={k}>
                {ikonaKategorie(k)} {k}
              </option>
            ))}
          </select>
        </label>
        <label>
          Den splatnosti
          <input type="number" min={1} max={31} value={form.den} onChange={(e) => setForm({ ...form, den: e.target.value })} />
        </label>
        {form.perioda === 'rocne' && (
          <label>
            Měsíc
            <select value={form.mesic} onChange={(e) => setForm({ ...form, mesic: e.target.value })}>
              {MESICE.map((m, i) => (
                <option key={m} value={String(i + 1)}>
                  {m}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {error && <p className="error">{error}</p>}
      <div className="kasa-actions">
        <button type="submit" className="kasa-primary" disabled={busy || !form.nazev.trim() || !form.castka.trim()}>
          💾 Uložit
        </button>
        <button type="button" onClick={() => setEditing(null)}>
          Zrušit
        </button>
      </div>
    </form>
  );

  return (
    <div className="kasa-platby">
      <div className="kasa-summary">
        <span>
          <small>pravidelné platby za měsíc</small>
          <strong>{kc(Math.round(total))}</strong>
        </span>
        <span>
          <small>z toho osobní / firemní</small>
          <strong>
            {kc(Math.round(kasa.platbyMesicne.osobni))} / {kc(Math.round(kasa.platbyMesicne.firemni))}
          </strong>
        </span>
      </div>
      <div className="kasa-actions">
        <button className="kasa-primary" onClick={() => start()} disabled={editing === 'nova'}>
          ＋ Přidat předplatné nebo platbu
        </button>
      </div>
      {editing === 'nova' && formEl}
      {error && !editing && <p className="error">{error}</p>}
      {info && <p className="posta-ok">{info}</p>}

      {kasa.platby.length ? (
        <ul className="kasa-cards">
          {kasa.platby.map((p) => {
            if (editing === p.id)
              return (
                <li key={p.id} className="kasa-card">
                  {formEl}
                </li>
              );
            const k = kdyText(p);
            return (
              <li key={p.id} className={`kasa-card ${k.cls}`}>
                <div className="kasa-card-top">
                  <strong>
                    {ikonaKategorie(p.kategorie)} {p.nazev}
                  </strong>
                  <b>{kc(p.castka)}</b>
                </div>
                <div className="kasa-card-meta">
                  <span>{p.perioda === 'rocne' ? `ročně ${p.den}. ${MESICE[(p.mesic ?? 1) - 1]}` : `měsíčně ${p.den}. den`}</span>
                  <span>{p.ucet === 'osobni' ? '👤 osobní' : '🏢 firemní'}</span>
                  <span>{p.kategorie}</span>
                  {p.perioda === 'rocne' && <span>≈ {kc(Math.round(p.mesicne))} měsíčně</span>}
                </div>
                <div className="kasa-card-foot">
                  <span className={`kasa-state ${k.cls}`}>{k.text}</span>
                  <span className="kasa-card-btns">
                    {p.dni <= 3 && (
                      <button
                        className="kasa-pay"
                        disabled={busy}
                        onClick={() => void run(() => zapsatPlatbuApi(p.id, p.dalsi), `✓ ${p.nazev} −${kc(p.castka)} zapsáno jako výdaj.`)}
                        title="Zapíše výdaj na účet a posune platbu na další termín"
                      >
                        ✓ Zapsat výdaj
                      </button>
                    )}
                    {p.dni <= 3 && (
                      <button disabled={busy} onClick={() => void run(() => zapsatPlatbuApi(p.id, p.dalsi, true), `⏭ ${p.nazev} k ${datum(p.dalsi)} přeskočeno.`)} title="Tentokrát se neplatí / zapsal jsem jinak">
                        ⏭
                      </button>
                    )}
                    <button onClick={() => start(p)} title="Upravit">
                      ✏️
                    </button>
                    <button
                      className="kasa-x"
                      onClick={() => confirm(`Zrušit pravidelnou platbu „${p.nazev}“? Už zapsané výdaje zůstanou.`) && void run(() => deletePlatbaApi(p.id))}
                      aria-label="Zrušit platbu"
                      title="Zrušit"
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
        editing !== 'nova' && (
          <p className="hint">
            Zatím tu nic není. Přidej předplatná (Netflix, Spotify, telefon) a pravidelné platby (nájem, pojištění) – Kasa ti den předem připomene, že se budou platit, a
            jedním klepnutím je zapíšeš jako výdaj. Jde to i v chatu: „přidej Netflix 299 Kč měsíčně, 15. den“.
          </p>
        )
      )}
      <p className="hint kasa-note">
        Připomínka přijde den před splatností do 🔔 a na Telegram (kategorie „Předplatná a pravidelné platby“). „✓ Zapsat výdaj“ jde i přímo z upozornění.
      </p>
    </div>
  );
}
