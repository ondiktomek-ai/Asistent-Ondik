import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { fetchHledat, type HledaniNalez, type HledaniSkupina, type HledaniZdroj } from '../api';

/**
 * 🔍 Hledání napříč městečkem – paleta přes obrazovku (Ctrl+K nebo „/“).
 * Rychlé zdroje (Kasa, chaty, paměť, plakátky, nápady) se ptají hned, pošta a kalendář zvlášť –
 * každý dorazí, až dorazí, a když jeden nejde, ostatní se ukážou stejně.
 * Poslední řádek umí text poslat jako úkol týmu (Ondikovi) – proto „/“ otevírá právě tohle.
 */

/** pořadí skupin v paletě */
const PORADI: HledaniZdroj[] = ['posta', 'kasa', 'kalendar', 'chaty', 'pamet', 'plakaty', 'napady'];
const POMALE: HledaniZdroj[] = ['posta', 'kalendar'];
const NAZEV: Record<HledaniZdroj, { nazev: string; ikona: string }> = {
  posta: { nazev: 'E-maily', ikona: '✉️' },
  kasa: { nazev: 'Kasa', ikona: '💰' },
  kalendar: { nazev: 'Kalendář', ikona: '📅' },
  chaty: { nazev: 'Chaty agentů', ikona: '💬' },
  pamet: { nazev: 'Společná paměť', ikona: '🧠' },
  plakaty: { nazev: 'Lexiny plakátky', ikona: '📚' },
  napady: { nazev: 'Bitovy nápady', ikona: '💡' },
};

type Stav = Partial<Record<HledaniZdroj, HledaniSkupina | 'nacita'>>;
const MISTNI = PORADI.filter((z) => !POMALE.includes(z));
const zdrojeDotazu = (zdroj: string): HledaniZdroj[] => (zdroj === 'mistni' ? MISTNI : [zdroj as HledaniZdroj]);
type Polozka = { typ: 'nalez'; nalez: HledaniNalez } | { typ: 'ukol' };

const bez = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Zvýrazní slova dotazu v textu (bez ohledu na diakritiku). */
function Zvyraznit({ text, slova }: { text: string; slova: string[] }) {
  if (!slova.length || !text) return <>{text}</>;
  // per znak: normalizovaný text + mapa zpět na původní pozice
  let n = '';
  const mapa: number[] = [];
  let i = 0;
  for (const ch of text) {
    const x = bez(ch);
    for (let k = 0; k < x.length; k++) mapa.push(i);
    n += x;
    i += ch.length;
  }
  const znacka = new Uint8Array(text.length);
  for (const w of slova) {
    for (let p = n.indexOf(w); p >= 0; p = n.indexOf(w, p + 1)) {
      const a = mapa[p];
      const b = (mapa[p + w.length - 1] ?? a) + 1;
      for (let k = a; k < b && k < text.length; k++) znacka[k] = 1;
    }
  }
  const out: ReactNode[] = [];
  let start = 0;
  for (let k = 1; k <= text.length; k++) {
    if (k === text.length || znacka[k] !== znacka[start]) {
      const kus = text.slice(start, k);
      out.push(znacka[start] ? <mark key={start}>{kus}</mark> : <Fragment key={start}>{kus}</Fragment>);
      start = k;
    }
  }
  return <>{out}</>;
}

export function Hledani({
  open,
  onClose,
  onPick,
  onCommand,
}: {
  open: boolean;
  onClose: () => void;
  onPick: (n: HledaniNalez) => void;
  /** pošle text jako úkol týmu (Ondikovi) */
  onCommand?: (text: string) => void;
}) {
  const [q, setQ] = useState('');
  const [stav, setStav] = useState<Stav>({});
  const [aktivni, setAktivni] = useState(0);
  /** zdroje, na které se právě čeká */
  const [bezi, setBezi] = useState<HledaniZdroj[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);

  // při otevření fokus a označit starý dotaz (ať se dá rovnou přepsat)
  useLayoutEffect(() => {
    if (!open) return;
    input.current?.focus();
    input.current?.select();
  }, [open]);

  const dotaz = q.trim();
  useEffect(() => {
    setAktivni(0);
    if (!open || !dotaz) {
      setStav({});
      setBezi([]);
      return;
    }
    const ctrl = new AbortController();
    const zdroje: string[] = ['mistni', ...(dotaz.length >= 3 ? POMALE : [])];
    setBezi(zdroje.flatMap(zdrojeDotazu));
    const hotovo = (zdroj: string) => !ctrl.signal.aborted && setBezi((b) => b.filter((z) => !zdrojeDotazu(zdroj).includes(z)));
    const nacita: Stav = {};
    for (const z of PORADI) if (!POMALE.includes(z) || dotaz.length >= 3) nacita[z] = 'nacita';
    // nechej staré výsledky viditelné, dokud nedorazí nové (méně blikání)
    setStav((s) => {
      const out: Stav = {};
      for (const z of PORADI) if (nacita[z]) out[z] = s[z] && s[z] !== 'nacita' ? s[z] : 'nacita';
      return out;
    });
    const timers = zdroje.map((zdroj) =>
      // pošta a kalendář se ptají venku – počkej, až uživatel dopíše
      setTimeout(
        () =>
          void fetchHledat(dotaz, zdroj, ctrl.signal)
            .then((r) => {
              hotovo(zdroj);
              setStav((s) => {
                const out = { ...s };
                for (const g of r.skupiny) out[g.zdroj] = g;
                return out;
              });
            })
            .catch((err: unknown) => {
              if (ctrl.signal.aborted) return;
              hotovo(zdroj);
              const zprava = err instanceof Error ? err.message : 'Nepodařilo se.';
              setStav((s) => {
                const out = { ...s };
                for (const z of zdrojeDotazu(zdroj))
                  out[z] = { zdroj: z, ...NAZEV[z], stav: 'chyba', zprava, celkem: 0, nalezy: [] };
                return out;
              });
            }),
        zdroj === 'mistni' ? 150 : 600,
      ),
    );
    return () => {
      timers.forEach(clearTimeout);
      ctrl.abort();
    };
  }, [dotaz, open]);

  const slova = useMemo(() => bez(dotaz).split(/\s+/).filter(Boolean), [dotaz]);
  const skupiny = PORADI.map((z) => [z, stav[z]] as const).filter(([, s]) => s !== undefined);
  const hotove = skupiny.filter(([, s]) => s !== 'nacita') as [HledaniZdroj, HledaniSkupina][];
  const sNalezy = hotove.filter(([, s]) => s.nalezy.length);
  const nacitaSe = skupiny.filter(([, s]) => s === 'nacita').map(([z]) => z);
  const hledam = bezi.length > 0;
  const polozky: Polozka[] = [...sNalezy.flatMap(([, s]) => s.nalezy.map((nalez) => ({ typ: 'nalez' as const, nalez }))), ...(dotaz && onCommand ? [{ typ: 'ukol' as const }] : [])];
  const nic = dotaz && !hledam && !sNalezy.length;

  // aktivní řádek vždy na očích
  useEffect(() => {
    list.current?.querySelector('.hledani-item.active')?.scrollIntoView({ block: 'nearest' });
  }, [aktivni]);

  const vybrat = (p: Polozka | undefined) => {
    if (!p) return;
    if (p.typ === 'ukol') {
      onCommand?.(dotaz);
      setQ('');
    } else onPick(p.nalez);
    onClose();
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (q) setQ('');
      else onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setAktivni((a) => (polozky.length ? (a + 1) % polozky.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setAktivni((a) => (polozky.length ? (a - 1 + polozky.length) % polozky.length : 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      vybrat(polozky[Math.min(aktivni, polozky.length - 1)]);
    }
  };

  if (!open) return null;
  let index = 0;
  const radek = (p: Polozka, obsah: ReactNode, key: string) => {
    const i = index++;
    return (
      <button
        key={key}
        type="button"
        role="option"
        aria-selected={i === aktivni}
        id={`hledani-${i}`}
        className={`hledani-item${i === aktivni ? ' active' : ''}${p.typ === 'ukol' ? ' ukol' : ''}`}
        onMouseMove={() => i !== aktivni && setAktivni(i)}
        onClick={() => vybrat(p)}
      >
        {obsah}
      </button>
    );
  };

  return (
    <div className="hledani-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="hledani" role="dialog" aria-modal="true" aria-label="Hledání v městečku">
        <div className="hledani-head">
          <span className="hledani-lupa" aria-hidden>
            🔍
          </span>
          <input
            ref={input}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={onKey}
            placeholder="Hledej v e-mailech, Kase, kalendáři, chatech…"
            aria-label="Hledat v městečku"
            role="combobox"
            aria-expanded={polozky.length > 0}
            aria-controls="hledani-list"
            aria-activedescendant={polozky.length ? `hledani-${aktivni}` : undefined}
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="search"
          />
          {hledam && <span className="hledani-spin" aria-label="Hledám…" />}
          <button type="button" className="hledani-zavrit" onClick={onClose} aria-label="Zavřít hledání">
            <span className="hledani-esc">Esc</span>
            <span className="hledani-x">×</span>
          </button>
        </div>

        <div className="hledani-list" id="hledani-list" role="listbox" ref={list}>
          {!dotaz && (
            <div className="hledani-tip">
              <p>Napiš, co hledáš – třeba jméno, IČO, číslo faktury nebo slovo z chatu. Diakritiku psát nemusíš („ucet“ najde „účet“).</p>
              <p>
                Prohledá: ✉️ e-maily · 💰 Kasu · 📅 kalendář · 💬 chaty agentů · 🧠 paměť · 📚 Lexiny plakátky · 💡 Bitovy nápady
              </p>
              {onCommand && <p>Na posledním řádku můžeš text místo hledání poslat jako 💬 úkol týmu.</p>}
            </div>
          )}

          {sNalezy.map(([z, s]) => (
            <section key={z} className="hledani-group" aria-label={s.nazev}>
              <h3>
                <span>
                  {s.ikona} {s.nazev}
                </span>
                {s.celkem > s.nalezy.length && <small>prvních {s.nalezy.length} z {s.celkem}</small>}
              </h3>
              {s.zprava && <p className="hledani-pozn">{s.zprava}</p>}
              {s.nalezy.map((n) =>
                radek(
                  { typ: 'nalez', nalez: n },
                  <>
                    <span className="hledani-title">
                      <Zvyraznit text={n.titulek} slova={slova} />
                    </span>
                    {n.meta && <span className="hledani-meta">{n.meta}</span>}
                    {n.uryvek && (
                      <span className="hledani-snip">
                        <Zvyraznit text={n.uryvek} slova={slova} />
                      </span>
                    )}
                  </>,
                  n.id,
                ),
              )}
            </section>
          ))}

          {nic && <p className="hledani-nic">Nic jsem nenašel{dotaz.length < 3 ? ' (e-maily a kalendář hledám od 3 písmen)' : ''}.</p>}

          {dotaz && (nacitaSe.length > 0 || hotove.some(([, s]) => s.stav !== 'ok' || !s.nalezy.length)) && (
            <div className="hledani-stavy">
              {nacitaSe.map((z) => (
                <span key={z} className="hledani-stav nacita">
                  {NAZEV[z].ikona} {NAZEV[z].nazev}: hledám…
                </span>
              ))}
              {hotove
                .filter(([, s]) => s.stav !== 'ok')
                .map(([z, s]) => (
                  <span key={z} className={`hledani-stav ${s.stav}`} title={s.zprava}>
                    {s.ikona} {s.nazev}: {s.stav === 'nepropojeno' ? 'nepropojeno' : s.stav === 'limit' ? 'nestihl odpovědět' : 'chyba'}
                  </span>
                ))}
              {hotove.some(([, s]) => s.stav === 'ok' && !s.nalezy.length) && (
                <span className="hledani-stav">
                  Bez výsledku:{' '}
                  {hotove
                    .filter(([, s]) => s.stav === 'ok' && !s.nalezy.length)
                    .map(([, s]) => s.nazev)
                    .join(', ')}
                </span>
              )}
            </div>
          )}

          {dotaz &&
            onCommand &&
            radek(
              { typ: 'ukol' },
              <>
                <span className="hledani-title">💬 Zadat úkol týmu: „{dotaz}“</span>
                <span className="hledani-snip">Pošle text Ondikovi – ten ho vyřeší sám nebo rozdělí kolegům.</span>
              </>,
              'ukol',
            )}
        </div>

        <footer className="hledani-foot">
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> vybrat
          </span>
          <span>
            <kbd>Enter</kbd> otevřít
          </span>
          <span>
            <kbd>Esc</kbd> zavřít
          </span>
          <span className="hledani-foot-r">
            <kbd>Ctrl</kbd>+<kbd>K</kbd> nebo <kbd>/</kbd>
          </span>
        </footer>
      </div>
    </div>
  );
}
