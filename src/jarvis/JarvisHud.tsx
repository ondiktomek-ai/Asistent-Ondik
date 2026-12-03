/**
 * HUD kolem Jarvisova jádra (jako v Iron Manovi): čtyři panely se živými údaji spojené linkou
 * s jádrem, rotující nápis po obvodu, rohové rámečky a startovací „kontrola systémů“.
 */
import { useEffect, useState } from 'react';

export interface JarvisTelemetry {
  pocasi?: { temp: number; text: string; icon: string; min?: number; max?: number } | null;
  kasa?: { zustatek: number; alert: string | null } | null;
  kalendar?: { dalsi: string | null; propojeny: boolean } | null;
  posta?: { mega: number; odpovedi: number } | null;
  trh?: { nazev: string; zmena: number | null }[];
  system?: { ok: boolean; text: string } | null;
}

/** Číslo, které se při zobrazení „dopočítá“ (count-up). */
function useCountUp(target: number, ms = 1200) {
  const [v, setV] = useState(0);
  useEffect(() => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      setV(target);
      return;
    }
    const start = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const k = Math.min(1, (now - start) / ms);
      setV(target * (1 - Math.pow(1 - k, 3)));
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return v;
}

function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <>
      <div className="jh-big">
        {now.toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit' })}
        <span className="jh-sec">{String(now.getSeconds()).padStart(2, '0')}</span>
      </div>
      <div className="jh-sub">{now.toLocaleDateString('cs-CZ', { weekday: 'long', day: 'numeric', month: 'long' })}</div>
    </>
  );
}

function Readout({ pos, label, delay, children }: { pos: 'lt' | 'lb' | 'rt' | 'rb'; label: string; delay: number; children: React.ReactNode }) {
  const left = pos[0] === 'l';
  return (
    <div className={`jh-readout jh-${pos}`} style={{ animationDelay: `${delay}s` }}>
      <div className="jh-label">
        <i />
        {label}
      </div>
      {children}
      {/* vodicí čára k jádru */}
      <svg className="jh-leader" viewBox="0 0 120 40" preserveAspectRatio="none" aria-hidden>
        <polyline points={left ? (pos[1] === 't' ? '0,4 70,4 120,36' : '0,36 70,36 120,4') : pos[1] === 't' ? '120,4 50,4 0,36' : '120,36 50,36 0,4'} />
        <circle cx={left ? 120 : 0} cy={pos[1] === 't' ? 36 : 4} r="3" />
      </svg>
    </div>
  );
}

function Money({ value }: { value: number }) {
  const v = useCountUp(value);
  return <>{Math.round(v).toLocaleString('cs-CZ')} Kč</>;
}

function Temp({ value }: { value: number }) {
  const v = useCountUp(value, 900);
  return <>{v.toFixed(0)}°</>;
}

/** Startovací kontrola systémů – řádky naskakují postupně a pak zmizí. */
function BootLog({ t }: { t: JarvisTelemetry }) {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setHidden(true), 6500);
    return () => clearTimeout(id);
  }, []);
  if (hidden) return null;
  const rows: [string, string, boolean][] = [
    ['JÁDRO', 'ONLINE', true],
    ['HLAS A ŘEČ', 'PŘIPRAVENO', true],
    ['POČASÍ', t.pocasi ? `${Math.round(t.pocasi.temp)} °C` : 'NEDOSTUPNÉ', !!t.pocasi],
    ['KALENDÁŘ', t.kalendar?.propojeny ? 'PROPOJEN' : 'NEPROPOJEN', !!t.kalendar?.propojeny],
    ['POŠTA', t.posta ? (t.posta.mega ? `${t.posta.mega}× K VYŘÍZENÍ` : 'V POŘÁDKU') : '—', !t.posta?.mega],
    ['SYSTÉMY', t.system ? t.system.text.toUpperCase() : 'OK', t.system?.ok ?? true],
  ];
  return (
    <div className="jh-boot" aria-hidden>
      {rows.map(([k, v, ok], i) => (
        <div key={k} style={{ animationDelay: `${0.25 + i * 0.22}s` }}>
          <span>▸ {k}</span>
          <b className={ok ? 'ok' : 'warn'}>{v}</b>
        </div>
      ))}
    </div>
  );
}

/** Rotující nápis po obvodu jádra. */
export function RingText() {
  const text = 'J.A.R.V.I.S. • OSOBNÍ ASISTENT • ONDIVERSE • LIPNÍK NAD BEČVOU • VŠECHNY SYSTÉMY PŘIPRAVENY • ';
  return (
    <svg className="jh-ringtext" viewBox="0 0 200 200" aria-hidden>
      <defs>
        <path id="jh-circle" d="M100,100 m-94,0 a94,94 0 1,1 188,0 a94,94 0 1,1 -188,0" />
      </defs>
      <text>
        <textPath href="#jh-circle" textLength="588" lengthAdjust="spacing">
          {text}
        </textPath>
      </text>
    </svg>
  );
}

/** Rohové rámečky celé obrazovky. */
export function Corners() {
  return (
    <div className="jh-corners" aria-hidden>
      {['tl', 'tr', 'bl', 'br'].map((c) => (
        <svg key={c} className={`jh-corner jh-${c}`} viewBox="0 0 60 60">
          <path d="M2,40 L2,2 L40,2" />
          <path d="M8,22 L8,8 L22,8" className="thin" />
        </svg>
      ))}
    </div>
  );
}

/** Panely se živými údaji – levá strana (čas, počasí) a pravá (agenda, finance). */
export function HudSide({ side, telemetry: t }: { side: 'left' | 'right'; telemetry: JarvisTelemetry }) {
  if (side === 'left')
    return (
      <div className="jh jh-side-left" aria-label="Čas a počasí">
        <Readout pos="lt" label="ČAS" delay={0.5}>
        <Clock />
        </Readout>
        <Readout pos="lb" label="POČASÍ · LIPNÍK" delay={0.7}>
        {t.pocasi ? (
          <>
            <div className="jh-big">
              {t.pocasi.icon} <Temp value={t.pocasi.temp} />
            </div>
            <div className="jh-sub">
              {t.pocasi.text}
              {t.pocasi.min !== undefined && t.pocasi.max !== undefined && ` · ${Math.round(t.pocasi.min)}° / ${Math.round(t.pocasi.max)}°`}
            </div>
          </>
        ) : (
          <div className="jh-sub">nedostupné</div>
        )}
        </Readout>
      </div>
    );
  return (
    <div className="jh jh-side-right" aria-label="Agenda a finance">
      <Readout pos="rt" label="AGENDA" delay={0.9}>
        <div className="jh-mid">{t.kalendar?.propojeny ? (t.kalendar.dalsi ?? 'Dnes už nic dalšího') : 'Kalendář nepropojen'}</div>
        <div className="jh-sub">
          {t.posta ? (t.posta.mega ? `✉ ${t.posta.mega}× bys měl odepsat` : '✉ pošta v pořádku') : ''}
          {t.posta?.odpovedi ? ` · ${t.posta.odpovedi}× čeká na odeslání` : ''}
        </div>
      </Readout>
      <Readout pos="rb" label="FINANCE" delay={1.1}>
        {t.kasa ? (
          <div className="jh-big jh-money">
            <Money value={t.kasa.zustatek} />
          </div>
        ) : (
          <div className="jh-sub">Kasa nedostupná</div>
        )}
        {t.kasa?.alert && <div className="jh-alert">⚠ {t.kasa.alert}</div>}
        {!!t.trh?.length && (
          <div className="jh-tickers">
            {t.trh.slice(0, 3).map((x) => (
              <span key={x.nazev} className={x.zmena === null ? '' : x.zmena >= 0 ? 'up' : 'down'}>
                {x.nazev} {x.zmena === null ? '–' : `${x.zmena >= 0 ? '▲' : '▼'} ${Math.abs(x.zmena).toLocaleString('cs-CZ', { maximumFractionDigits: 1 })} %`}
              </span>
            ))}
          </div>
        )}
      </Readout>
    </div>
  );
}

export { BootLog };
