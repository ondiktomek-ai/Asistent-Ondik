import { useCallback, useEffect, useState } from 'react';
import { fetchArchiv, fetchDokumenty, nastavitSlozkyApi, otevritDokument, preindexovatApi, type ArchivStav, type DokDruh, type DokTyp, type Dokument } from '../api';

const DRUHY: { id: DokDruh | 'vse'; label: string }[] = [
  { id: 'vse', label: 'Vše' },
  { id: 'smlouva', label: '📝 Smlouvy' },
  { id: 'faktura', label: '🧾 Faktury' },
  { id: 'uctenka', label: '🧾 Účtenky' },
  { id: 'vypis', label: '🏦 Výpisy' },
  { id: 'pojisteni', label: '🛡️ Pojištění' },
  { id: 'dane', label: '💼 Daně' },
  { id: 'urad', label: '🏛️ Úřady' },
  { id: 'zdravi', label: '🩺 Zdraví' },
  { id: 'skola', label: '🎓 Škola' },
  { id: 'navod', label: '📘 Návody' },
  { id: 'zivotopis', label: '👤 Životopisy' },
  { id: 'jine', label: 'Ostatní' },
];

const IKONA: Record<DokTyp, string> = { pdf: '📕', word: '📘', tabulka: '📗', prezentace: '📙', text: '📄', obrazek: '🖼️' };

function velikost(b: number): string {
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${Math.round(b / 1024)} kB`;
  return `${(b / 1024 / 1024).toLocaleString('cs-CZ', { maximumFractionDigits: 1 })} MB`;
}

const datum = (iso: string) => new Date(iso).toLocaleDateString('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric' });

/** Archivář: hledání v dokumentech, otevření a nastavení sledovaných složek. */
export function ArchivarPanel({ serverOnline }: { serverOnline: boolean }) {
  const [stav, setStav] = useState<ArchivStav | null>(null);
  const [hledat, setHledat] = useState('');
  const [dotaz, setDotaz] = useState('');
  const [druh, setDruh] = useState<DokDruh | 'vse'>('vse');
  const [list, setList] = useState<{ celkem: number; dokumenty: Dokument[]; dotaz: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nastaveni, setNastaveni] = useState(false);
  const [nova, setNova] = useState('');
  const [prace, setPrace] = useState(false);

  const nactiStav = useCallback(() => {
    fetchArchiv()
      .then((s) => {
        setStav(s);
        if (!s.slozky.length) setNastaveni(true);
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Archiv se nenačetl.'));
  }, []);

  useEffect(() => {
    if (serverOnline) nactiStav();
  }, [serverOnline, nactiStav]);

  useEffect(() => {
    if (!serverOnline) return;
    let zruseno = false;
    fetchDokumenty({ hledat: dotaz, druh: druh === 'vse' ? undefined : druh, pocet: 80 })
      .then((r) => !zruseno && setList({ ...r, dotaz }))
      .catch((e: unknown) => !zruseno && setError(e instanceof Error ? e.message : 'Dokumenty se nenačetly.'));
    return () => {
      zruseno = true;
    };
  }, [serverOnline, dotaz, druh, stav?.indexovano]);

  // během procházení složek se stav obnovuje
  useEffect(() => {
    if (!stav?.bezi) return;
    const t = setTimeout(nactiStav, 2500);
    return () => clearTimeout(t);
  }, [stav, nactiStav]);

  const ulozSlozky = (slozky: string[]) => {
    setError(null);
    setPrace(true);
    nastavitSlozkyApi(slozky)
      .then(() => {
        setNova('');
        nactiStav();
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Složku se nepodařilo uložit.'))
      .finally(() => setPrace(false));
  };

  const obnovit = () => {
    setError(null);
    setPrace(true);
    preindexovatApi()
      .then(nactiStav)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Nepodařilo se projít složky.'))
      .finally(() => setPrace(false));
  };

  const otevrit = (d: Dokument) => {
    setError(null);
    otevritDokument(d.id, d.nazev).catch((e: unknown) => setError(e instanceof Error ? e.message : 'Dokument se nepodařilo otevřít.'));
  };

  if (!serverOnline) return <p className="hint">Městečko je offline – dokumenty se ukážou, až se server připojí.</p>;

  const slozky = stav?.slozky ?? [];
  const navrhy = (stav?.navrh ?? []).filter((n) => !slozky.includes(n));

  return (
    <div className="archiv">
      <form
        className="klik-search archiv-search"
        onSubmit={(e) => {
          e.preventDefault();
          setDotaz(hledat.trim());
        }}
      >
        <input value={hledat} onChange={(e) => setHledat(e.target.value)} placeholder="Hledat v názvech i obsahu…" aria-label="Hledat dokument" />
        <button type="submit" style={{ background: 'var(--accent)' }}>
          Hledat
        </button>
      </form>

      <div className="klik-services archiv-druhy" role="radiogroup" aria-label="Druh dokumentu">
        {DRUHY.filter((d) => d.id === 'vse' || d.id === druh || stav?.druhy[d.id as DokDruh]).map((d) => (
          <button key={d.id} role="radio" aria-checked={druh === d.id} className={druh === d.id ? 'active' : ''} style={{ '--c': 'var(--accent)' } as React.CSSProperties} onClick={() => setDruh(d.id)}>
            {d.label}
            {d.id !== 'vse' && stav?.druhy[d.id as DokDruh] ? <small> {stav.druhy[d.id as DokDruh]}</small> : null}
          </button>
        ))}
      </div>

      {error && <p className="archiv-error">{error}</p>}

      <div className="archiv-meta">
        {stav ? (
          <>
            <span>
              {stav.bezi ? '🔄 Procházím složky…' : `${stav.pocet} dokumentů`}
              {!stav.bezi && stav.indexovano ? ` · prošlo ${new Date(stav.indexovano).toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit' })}` : ''}
            </span>
            <span className="archiv-meta-btns">
              <button onClick={obnovit} disabled={prace || stav.bezi || !slozky.length} title="Projít složky znovu">
                🔄 Obnovit
              </button>
              <button onClick={() => setNastaveni((v) => !v)} aria-expanded={nastaveni}>
                ⚙️ Složky
              </button>
            </span>
          </>
        ) : (
          <span>Načítám archiv…</span>
        )}
      </div>

      {nastaveni && stav && (
        <section className="archiv-nastaveni">
          <h3>Odkud brát dokumenty</h3>
          <p className="hint">Archivář složky jen čte – nic v nich nemění, nemaže ani nikam neposílá. Projde i podsložky (Word, PDF, Excel, texty, skeny).</p>
          {slozky.length ? (
            <ul className="archiv-slozky">
              {slozky.map((s) => (
                <li key={s}>
                  <span title={s}>📁 {s}</span>
                  {stav.mistni && (
                    <button onClick={() => ulozSlozky(slozky.filter((x) => x !== s))} disabled={prace} aria-label={`Přestat sledovat ${s}`} title="Přestat sledovat">
                      ×
                    </button>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="hint">Zatím žádná složka – vyber, kde máš dokumenty.</p>
          )}
          {stav.mistni ? (
            <>
              {navrhy.length > 0 && (
                <div className="archiv-navrhy">
                  {navrhy.map((n) => (
                    <button key={n} onClick={() => ulozSlozky([...slozky, n])} disabled={prace} title={n}>
                      ＋ {n.split(/[\\/]/).pop()}
                    </button>
                  ))}
                </div>
              )}
              <form
                className="archiv-nova"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (nova.trim()) ulozSlozky([...slozky, nova.trim()]);
                }}
              >
                <input value={nova} onChange={(e) => setNova(e.target.value)} placeholder="Jiná složka, např. D:\Smlouvy" aria-label="Cesta ke složce" />
                <button type="submit" disabled={!nova.trim() || prace}>
                  Přidat
                </button>
              </form>
              <p className="hint">Cestu zkopíruješ v Průzkumníku: klikni do adresního řádku složky a Ctrl+C.</p>
            </>
          ) : (
            <p className="hint">Složky jde měnit jen přímo na počítači, kde městečko běží (z telefonu ne).</p>
          )}
          {stav.chyby.map((c) => (
            <p key={c} className="archiv-error">
              {c}
            </p>
          ))}
        </section>
      )}

      {list && (
        <>
          {list.dotaz && (
            <div className="archiv-meta">
              <span>
                „{list.dotaz}“: {list.celkem ? `nalezeno ${list.celkem}` : 'nic nenalezeno'}
              </span>
              <button
                onClick={() => {
                  setHledat('');
                  setDotaz('');
                }}
              >
                Zrušit hledání
              </button>
            </div>
          )}
          <ul className="archiv-list">
            {list.dokumenty.map((d) => (
              <li key={d.id}>
                <button className="archiv-doc" onClick={() => otevrit(d)} title={`Otevřít ${d.nazev}`}>
                  <span className="archiv-ikona" aria-hidden>
                    {IKONA[d.typ]}
                  </span>
                  <span className="archiv-text">
                    <strong>{d.nazev}</strong>
                    <small>
                      {d.slozka}
                      {d.cesta.includes('\\') || d.cesta.includes('/') ? ` › ${d.cesta.replace(/[\\/][^\\/]*$/, '').replace(/[\\/]/g, ' › ')}` : ''} · {datum(d.zmeneno)} · {velikost(d.velikost)}
                    </small>
                    {d.ukazka && <span className="archiv-ukazka">{d.ukazka}</span>}
                    {d.pozn && <span className="archiv-pozn">{d.pozn}</span>}
                  </span>
                  <span className="archiv-open" aria-hidden>
                    {/\.(pdf|jpe?g|png)$/i.test(d.nazev) ? '👁' : '⬇'}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {!list.dokumenty.length && !list.dotaz && slozky.length > 0 && <p className="hint">{stav?.bezi ? 'Procházím složky, chvilku strpení…' : 'V této skupině nic není.'}</p>}
          {list.celkem > list.dokumenty.length && <p className="hint">Ukazuji {list.dokumenty.length} z {list.celkem} – upřesni hledání.</p>}
        </>
      )}
    </div>
  );
}
