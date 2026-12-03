import { useCallback, useEffect, useState } from 'react';
import { dilnaDiff, dilnaNasadit, dilnaOpravit, dilnaSpustit, dilnaZadat, dilnaZahodit, fetchDilna, type DilnaStav, type DilnaUkol, type DilnaUkolStav } from '../api';

const STAV: Record<DilnaUkolStav, { text: string; ikona: string; cls: string }> = {
  navrh: { text: 'Návrh od Bita – čeká na tebe', ikona: '💡', cls: 'ok' },
  bezi: { text: 'Claude Code pracuje', ikona: '⚙️', cls: 'bezi' },
  kontrola: { text: 'Dílna kontroluje', ikona: '🧪', cls: 'bezi' },
  hotovo: { text: 'Hotovo – čeká na tebe', ikona: '✅', cls: 'ok' },
  neproslo: { text: 'Kontrola neprošla', ikona: '❌', cls: 'chyba' },
  chyba: { text: 'Nepovedlo se', ikona: '⚠️', cls: 'chyba' },
  nasazuje: { text: 'Nasazuje se', ikona: '🚀', cls: 'bezi' },
  nasazeno: { text: 'Nasazeno', ikona: '🚀', cls: 'hotovo' },
  zahozeno: { text: 'Zahozeno', ikona: '🗑️', cls: 'zahozeno' },
};

const cas = (iso: string) => new Date(iso).toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
const usd = (n: number) => `${n.toLocaleString('cs-CZ', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} $`;

/** Zobrazení rozdílu s barvami (+ zeleně, − červeně). */
function Diff({ text }: { text: string }) {
  return (
    <pre className="dilna-diff">
      {text.split('\n').map((l, i) => (
        <span key={i} className={l.startsWith('+++') || l.startsWith('---') ? 'soubor' : l.startsWith('+') ? 'plus' : l.startsWith('-') ? 'minus' : l.startsWith('@@') ? 'blok' : l.startsWith('diff ') ? 'soubor' : ''}>
          {l}
          {'\n'}
        </span>
      ))}
    </pre>
  );
}

function UkolKarta({ u, onAkce, prace }: { u: DilnaUkol; onAkce: (fn: () => Promise<unknown>, potvrzeni?: string) => void; prace: boolean }) {
  const [diff, setDiff] = useState<string | null>(null);
  const [diffChyba, setDiffChyba] = useState<string | null>(null);
  const [pokyn, setPokyn] = useState('');
  const [opravaOtevrena, setOpravaOtevrena] = useState(false);
  const st = STAV[u.stav];
  const bezi = u.stav === 'bezi' || u.stav === 'kontrola' || u.stav === 'nasazuje';
  const otevreny = u.stav !== 'nasazeno' && u.stav !== 'zahozeno';

  return (
    <article className={`dilna-ukol ${st.cls}`}>
      <header>
        <span className={`dilna-stav ${st.cls}`}>
          {bezi ? <i className="dilna-spin" aria-hidden /> : st.ikona} {st.text}
        </span>
        <small>
          {cas(u.vytvoreno)} · {usd(u.usd)}
          {u.kola > 1 ? ` · ${u.kola}. kolo` : ''}
        </small>
      </header>
      <p className="dilna-zadani">{u.zadani}</p>

      {bezi && u.log.length > 0 && (
        <ul className="dilna-log" aria-live="polite">
          {u.log.slice(-6).map((l, i) => (
            <li key={i}>{l}</li>
          ))}
        </ul>
      )}

      {u.chyba && <p className="dilna-chyba">{u.chyba}</p>}

      {u.shrnuti && !bezi && (
        <div className="dilna-shrnuti">
          <strong>Claude Code:</strong>
          <p>{u.shrnuti}</p>
        </div>
      )}

      {u.kontroly.length > 0 && !bezi && (
        <ul className="dilna-kontroly">
          {u.kontroly.map((k) => (
            <li key={k.nazev} className={k.ok ? 'ok' : 'chyba'}>
              {k.ok ? '✅' : '❌'} {k.nazev}
              {!k.ok && k.vystup && (
                <details>
                  <summary>co neprošlo</summary>
                  <pre>{k.vystup}</pre>
                </details>
              )}
            </li>
          ))}
        </ul>
      )}

      {u.soubory.length > 0 && otevreny && !bezi && (
        <p className="dilna-soubory">
          <small>
            {u.diffStat} · {u.soubory.slice(0, 6).join(', ')}
            {u.soubory.length > 6 ? ` a ${u.soubory.length - 6} dalších` : ''}
          </small>
        </p>
      )}
      {u.stav === 'nasazeno' && u.push && u.push !== 'ok' && <p className="dilna-chyba">{u.push}</p>}

      {u.stav === 'navrh' && (
        <div className="dilna-akce">
          <button type="button" className="primary" disabled={prace} onClick={() => onAkce(() => dilnaSpustit(u.id), 'Spustit tenhle úkol v dílně? Stojí zhruba 1–5 $.')}>
            ▶️ Spustit
          </button>
          <button type="button" className="danger" disabled={prace} onClick={() => onAkce(() => dilnaZahodit(u.id))}>
            🗑️ Zahodit
          </button>
        </div>
      )}
      {otevreny && !bezi && u.stav !== 'navrh' && (
        <div className="dilna-akce">
          {u.soubory.length > 0 && (
            <button
              type="button"
              onClick={() => {
                if (diff !== null) return setDiff(null);
                setDiffChyba(null);
                dilnaDiff(u.id)
                  .then(setDiff)
                  .catch((e: unknown) => setDiffChyba(e instanceof Error ? e.message : 'Změny se nenačetly.'));
              }}
            >
              {diff !== null ? 'Skrýt změny' : '👀 Zobrazit změny'}
            </button>
          )}
          {u.stav === 'hotovo' && (
            <button
              type="button"
              className="primary"
              disabled={prace}
              onClick={() => onAkce(() => dilnaNasadit(u.id), 'Nasadit změnu do městečka? Sloučí se, sestaví, pushne na GitHub a městečko se restartuje.')}
            >
              🚀 Nasadit
            </button>
          )}
          <button type="button" disabled={prace} onClick={() => setOpravaOtevrena((v) => !v)}>
            🔁 {u.stav === 'hotovo' ? 'Upravit' : 'Opravit'}
          </button>
          <button type="button" className="danger" disabled={prace} onClick={() => onAkce(() => dilnaZahodit(u.id), 'Zahodit tuhle práci? Větev i kopie městečka se smažou.')}>
            🗑️ Zahodit
          </button>
        </div>
      )}
      {opravaOtevrena && otevreny && !bezi && (
        <form
          className="dilna-oprava"
          onSubmit={(e) => {
            e.preventDefault();
            setOpravaOtevrena(false);
            onAkce(() => dilnaOpravit(u.id, pokyn.trim() || undefined));
            setPokyn('');
          }}
        >
          <input value={pokyn} onChange={(e) => setPokyn(e.target.value)} placeholder={u.stav === 'hotovo' ? 'Co upravit? (např. „tlačítko dej vpravo“)' : 'Připomínka (nepovinné) – jinak opraví, co neprošlo'} />
          <button type="submit" disabled={prace}>
            Poslat
          </button>
        </form>
      )}
      {diffChyba && <p className="dilna-chyba">{diffChyba}</p>}
      {diff !== null && <Diff text={diff || '(žádné změny)'} />}
    </article>
  );
}

/** 🛠️ Bitova dílna: zadání úkolu pro Claude Code, průběh, kontrola a nasazení. */
export function DilnaPanel({ serverOnline }: { serverOnline: boolean }) {
  const [stav, setStav] = useState<DilnaStav | null>(null);
  const [zadani, setZadani] = useState('');
  const [chyba, setChyba] = useState<string | null>(null);
  const [prace, setPrace] = useState(false);
  const [restart, setRestart] = useState(false);
  const [starsi, setStarsi] = useState(false);

  const nacist = useCallback(() => {
    fetchDilna()
      .then((s) => {
        setStav(s);
        setChyba(null);
      })
      .catch((e: unknown) => setChyba(e instanceof Error ? e.message : 'Dílna se nenačetla.'));
  }, []);

  const bezi = !!stav?.ukoly.some((u) => u.stav === 'bezi' || u.stav === 'kontrola' || u.stav === 'nasazuje');
  useEffect(() => {
    if (!serverOnline) return;
    nacist();
    const t = setInterval(nacist, bezi ? 3000 : 20000);
    return () => clearInterval(t);
  }, [serverOnline, nacist, bezi]);

  const akce = (fn: () => Promise<unknown>, potvrzeni?: string) => {
    if (potvrzeni && !window.confirm(potvrzeni)) return;
    setPrace(true);
    setChyba(null);
    fn()
      .then((r) => {
        // po nasazení se server restartuje – chvíli počkat a stránku načíst znovu
        if (r && typeof r === 'object' && 'restart' in r && (r as { restart: boolean }).restart) {
          setRestart(true);
          setTimeout(() => window.location.reload(), 12000);
        }
      })
      .catch((e: unknown) => setChyba(e instanceof Error ? e.message : 'Nepovedlo se.'))
      .finally(() => {
        setPrace(false);
        nacist();
      });
  };

  const aktivni = stav?.ukoly.filter((u) => u.stav !== 'nasazeno' && u.stav !== 'zahozeno') ?? [];
  const historie = stav?.ukoly.filter((u) => u.stav === 'nasazeno' || u.stav === 'zahozeno') ?? [];

  return (
    <section className="dilna">
      <header className="dilna-head">
        <h3>🛠️ Dílna</h3>
        <small>Claude Code naprogramuje opravu v oddělené kopii městečka, dílna ji otestuje a ty ji nasadíš. Nic se nezmění bez tvého kliknutí.</small>
      </header>

      {restart && <p className="dilna-info">🚀 Nasazeno – městečko se restartuje a za chvilku se stránka sama načte znovu…</p>}
      {stav && !stav.pripraveno && <p className="dilna-chyba">Dílna není připravená: {stav.proc}</p>}

      {stav?.pripraveno && (
        <form
          className="dilna-nova"
          onSubmit={(e) => {
            e.preventDefault();
            const t = zadani.trim();
            if (!t) return;
            akce(async () => {
              await dilnaZadat(t);
              setZadani('');
            }, `Zadat úkol Claude Codu? Stojí zhruba 1–5 $ (nejvýš ${stav.limitUsd} $).`);
          }}
        >
          <textarea
            value={zadani}
            onChange={(e) => setZadani(e.target.value)}
            rows={3}
            placeholder="Co opravit nebo přidat? Např. „V Kase přidej tlačítko na export pohybů do CSV.“ (Nebo to řekni Bitovi v chatu – zadání sepíše za tebe.)"
            disabled={bezi}
          />
          <button type="submit" className="primary" disabled={prace || bezi || zadani.trim().length < 10}>
            {bezi ? 'Dílna pracuje…' : '🛠️ Zadat Claude Codu'}
          </button>
        </form>
      )}

      {chyba && <p className="dilna-chyba">{chyba}</p>}

      {aktivni.map((u) => (
        <UkolKarta key={u.id} u={u} onAkce={akce} prace={prace} />
      ))}
      {stav && !aktivni.length && <p className="dilna-prazdno">Na ničem se teď nepracuje.</p>}

      {historie.length > 0 && (
        <details className="dilna-historie" open={starsi} onToggle={(e) => setStarsi((e.target as HTMLDetailsElement).open)}>
          <summary>Hotové a zahozené ({historie.length})</summary>
          {historie.map((u) => (
            <UkolKarta key={u.id} u={u} onAkce={akce} prace={prace} />
          ))}
        </details>
      )}
    </section>
  );
}
