import { useEffect, useRef, useState } from 'react';
import type { Titul, Trh } from '../api';

/** Barva čáry podle titulu (identita, ne stav – růst/pokles nese šipka a text). */
// ověřeno validátorem barev (tmavé pozadí #171d31: světlost, sytost, barvoslepost, kontrast)
export const TITUL_BARVA: Record<string, string> = { zlato: '#b8892a', amundi: '#5b8def', nvidia: '#3f9e52' };

const nf = (v: number, digits = 2) => v.toLocaleString('cs-CZ', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const MENA: Record<string, string> = { USD: '$', EUR: '€', CZK: 'Kč' };
export const cenaText = (t: Pick<Titul, 'cena' | 'mena'>) => {
  const s = MENA[t.mena] ?? t.mena;
  const v = nf(t.cena, t.cena >= 1000 ? 0 : 2);
  return t.mena === 'USD' ? `${s}${v}` : `${v} ${s}`;
};

export function Zmena({ v, label }: { v: number | null; label?: string }) {
  if (v === null) return <span className="chg flat">–</span>;
  const cls = v > 0.005 ? 'up' : v < -0.005 ? 'down' : 'flat';
  return (
    <span className={`chg ${cls}`} title={label}>
      {cls === 'up' ? '▲' : cls === 'down' ? '▼' : '●'} {v > 0 ? '+' : ''}
      {nf(v)} %
    </span>
  );
}

/** Malá křivka za poslední měsíc (bez os – jen tvar). */
export function Sparkline({ t, w = 72, h = 24 }: { t: Titul; w?: number; h?: number }) {
  const pts = t.historie.map((x) => x.c);
  if (pts.length < 2) return null;
  const min = Math.min(...pts);
  const max = Math.max(...pts);
  const span = max - min || 1;
  const d = pts.map((v, i) => `${((i / (pts.length - 1)) * (w - 4) + 2).toFixed(1)},${(h - 2 - ((v - min) / span) * (h - 4)).toFixed(1)}`).join(' ');
  return (
    <svg className="spark" width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden>
      <polyline points={d} fill="none" stroke={TITUL_BARVA[t.id] ?? '#8f9bb5'} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

/** Jeden řádek v kartě Burza: název, cena, změna za den, křivka za měsíc. */
export function TickerRow({ t }: { t: Titul }) {
  return (
    <span className="ticker">
      <span className="ticker-name">
        <i style={{ background: TITUL_BARVA[t.id] }} aria-hidden />
        {t.nazev}
      </span>
      <Sparkline t={t} />
      <span className="ticker-price">
        <strong>{cenaText(t)}</strong>
        <Zmena v={t.zmenaDen} label="změna za den" />
      </span>
    </span>
  );
}

/** Graf jednoho titulu za měsíc: jedna osa, čára 2 px, nitkový kříž a popisek při najetí. */
function MonthChart({ t }: { t: Titul }) {
  const ref = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const W = 560;
  const H = 170;
  const pad = { l: 8, r: 64, t: 10, b: 22 };
  const pts = t.historie;
  if (pts.length < 2) return <p className="hint">Na graf zatím není dost dat.</p>;
  const vals = pts.map((p) => p.c);
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const span = max - min || 1;
  const x = (i: number) => pad.l + (i / (pts.length - 1)) * (W - pad.l - pad.r);
  const y = (v: number) => pad.t + (1 - (v - min) / span) * (H - pad.t - pad.b);
  const line = pts.map((p, i) => `${x(i).toFixed(1)},${y(p.c).toFixed(1)}`).join(' ');
  const area = `${x(0)},${H - pad.b} ${line} ${x(pts.length - 1)},${H - pad.b}`;
  const color = TITUL_BARVA[t.id] ?? '#8f9bb5';
  const fmt = (v: number) => nf(v, v >= 1000 ? 0 : 2);
  const dfmt = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('cs-CZ', { day: 'numeric', month: 'numeric' });
  const h = hover !== null ? pts[hover] : null;

  const move = (e: React.PointerEvent) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const px = ((e.clientX - r.left) / r.width) * W;
    const i = Math.round(((px - pad.l) / (W - pad.l - pad.r)) * (pts.length - 1));
    setHover(Math.max(0, Math.min(pts.length - 1, i)));
  };

  return (
    <div className="mchart">
      <svg ref={ref} viewBox={`0 0 ${W} ${H}`} onPointerMove={move} onPointerLeave={() => setHover(null)} role="img" aria-label={`${t.nazev} za poslední měsíc: od ${fmt(vals[0])} do ${fmt(vals.at(-1)!)} ${t.mena}`}>
        {/* tlumená mřížka: max, střed, min */}
        {[max, (max + min) / 2, min].map((v) => (
          <g key={v}>
            <line x1={pad.l} x2={W - pad.r} y1={y(v)} y2={y(v)} className="mgrid" />
            <text x={W - pad.r + 6} y={y(v) + 4} className="maxis">
              {fmt(v)}
            </text>
          </g>
        ))}
        <text x={pad.l} y={H - 6} className="maxis">
          {dfmt(pts[0].t)}
        </text>
        <text x={W - pad.r} y={H - 6} className="maxis" textAnchor="end">
          {dfmt(pts.at(-1)!.t)}
        </text>
        <polygon points={area} fill={color} opacity="0.1" />
        <polyline points={line} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        {h && hover !== null && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={H - pad.b} className="mcross" />
            <circle cx={x(hover)} cy={y(h.c)} r="4.5" fill={color} stroke="var(--panel)" strokeWidth="2" />
          </g>
        )}
        {/* větší neviditelná plocha pro najetí myší / prstem */}
        <rect x={0} y={0} width={W} height={H} fill="transparent" />
      </svg>
      {h && (
        <div className="mtip" style={{ left: `${(x(hover!) / W) * 100}%` }}>
          <strong>
            {fmt(h.c)} {MENA[t.mena] ?? t.mena}
          </strong>
          <span>{new Date(`${h.t}T12:00:00`).toLocaleDateString('cs-CZ', { weekday: 'short', day: 'numeric', month: 'numeric' })}</span>
        </div>
      )}
    </div>
  );
}

/** Detail burzy: každý titul vlastní graf (jiné měny → nikdy dvě osy v jednom grafu) a tabulka. */
export function MarketView({ trh, onClose }: { trh: Trh; onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  const upd = new Date(trh.aktualizovano).toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit' });
  return (
    <div className="market-backdrop" onClick={onClose}>
      <div className="market" role="dialog" aria-label="Burza" onClick={(e) => e.stopPropagation()}>
        <header className="market-head">
          <div>
            <h2>📈 Burza</h2>
            <small>
              Yahoo Finance · zpoždění ~15 min · obnoveno {upd}
              {trh.chyba ? ` · ⚠️ ${trh.chyba}` : ''}
            </small>
          </div>
          <button className="panel-close" onClick={onClose} aria-label="Zavřít">
            ×
          </button>
        </header>
        <div className="market-grid">
          {trh.tituly.map((t) => (
            <section key={t.id} className="market-item">
              <div className="market-item-head">
                <div>
                  <h3>
                    <i style={{ background: TITUL_BARVA[t.id] }} aria-hidden /> {t.nazev}
                  </h3>
                  <small>
                    {t.popis} · {t.otevreno ? '🟢 obchoduje se' : '⏸ trh zavřený'}
                  </small>
                </div>
                <div className="market-price">
                  <strong>{cenaText(t)}</strong>
                  <span>
                    <Zmena v={t.zmenaDen} label="za den" /> <small>den</small>
                  </span>
                  <span>
                    <Zmena v={t.zmenaMesic} label="za měsíc" /> <small>měsíc</small>
                  </span>
                </div>
              </div>
              <MonthChart t={t} />
              {t.cenaCzk !== null && (
                <p className="market-czk">
                  ≈ {nf(t.cenaCzk, t.cenaCzk >= 1000 ? 0 : 2)} {t.czkPopis}
                </p>
              )}
            </section>
          ))}
        </div>
        <details className="market-table">
          <summary>Tabulka hodnot</summary>
          <table>
            <thead>
              <tr>
                <th>Titul</th>
                <th>Cena</th>
                <th>Den</th>
                <th>Měsíc</th>
                <th>V Kč</th>
              </tr>
            </thead>
            <tbody>
              {trh.tituly.map((t) => (
                <tr key={t.id}>
                  <td>{t.nazev}</td>
                  <td>{cenaText(t)}</td>
                  <td>{t.zmenaDen !== null ? `${nf(t.zmenaDen)} %` : '–'}</td>
                  <td>{t.zmenaMesic !== null ? `${nf(t.zmenaMesic)} %` : '–'}</td>
                  <td>{t.cenaCzk !== null ? `${nf(t.cenaCzk, 0)} ${t.czkPopis}` : '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
        <p className="hint market-note">Jen přehled, ne investiční rada.</p>
      </div>
    </div>
  );
}
