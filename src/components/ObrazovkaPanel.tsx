import { useCallback, useEffect, useState } from 'react';
import { akceObrazovky, fetchObrazovka, nastavitObrazovku, onServerPc, zastavitObrazovku, type StavObrazovky, type ZaznamObrazovky } from '../api';

const TLACITKA: { akce: string; label: string }[] = [
  { akce: 'snimek', label: '📸 Snímek' },
  { akce: 'cela_obrazovka', label: '⛶ Celá obrazovka' },
  { akce: 'posun_nahoru', label: '⬆️ Nahoru' },
  { akce: 'posun_dolu', label: '⬇️ Dolů' },
  { akce: 'ztlumit', label: '🔉 Ztlumit' },
  { akce: 'zesilit', label: '🔊 Zesílit' },
  { akce: 'pauza', label: '⏯️ Pauza' },
  { akce: 'zpet', label: '↩️ Zpět' },
];

const VYSLEDEK: Record<ZaznamObrazovky['vysledek'], string> = {
  ok: '✅',
  chyba: '⚠️',
  ceka: '❓',
  zamitnuto: '🚫',
  stop: '⏹️',
  nastaveni: '⚙️',
};

const cas = (iso: string) => new Date(iso).toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });

/** Ovládání obrazovky: přepínač (výchozí vypnuto), volba monitoru, tlačítka, STOP a log všech akcí. */
export function ObrazovkaPanel({ serverOnline }: { serverOnline: boolean }) {
  const [stav, setStav] = useState<StavObrazovky | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [snimek, setSnimek] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const naPc = onServerPc();

  const load = useCallback(() => {
    fetchObrazovka()
      .then(setStav)
      .catch(() => {});
  }, []);
  useEffect(() => {
    if (!serverOnline) return;
    load();
    // log se plní i z hlasu a chatu – průběžně obnovovat
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [serverOnline, load]);

  const chyba = (err: unknown) => setError(err instanceof Error ? err.message : 'Něco se nepovedlo.');

  const nastavit = (z: { zapnuto?: boolean; monitor?: 1 | 2 }) => {
    setError(null);
    nastavitObrazovku(z).then(setStav).catch(chyba);
  };

  const akce = (a: string) => {
    setError(null);
    setInfo(null);
    setBusy(true);
    akceObrazovky(a)
      .then((r) => {
        setInfo(r.zprava);
        if (r.snimek) setSnimek(r.snimek);
      })
      .catch(chyba)
      .finally(() => {
        setBusy(false);
        load();
      });
  };

  const stop = () => {
    setError(null);
    zastavitObrazovku()
      .then((s) => {
        setStav(s);
        setInfo('Vše zastaveno.');
      })
      .catch(chyba);
  };

  if (!serverOnline) return null;
  const zapnuto = !!stav?.zapnuto;

  return (
    <section className="obrazovka">
      <div className="obrazovka-head">
        <h3>🖥️ Ovládání obrazovky</h3>
        <label className="obrazovka-prepinac">
          <input type="checkbox" checked={zapnuto} disabled={!stav || (!zapnuto && !naPc)} onChange={(e) => nastavit({ zapnuto: e.target.checked })} />
          {zapnuto ? 'Zapnuto' : 'Vypnuto'}
        </label>
      </div>
      <p className="hint">
        Ondik/Jarvis pak na tvůj výslovný pokyn udělá snímek zvoleného monitoru a podle něj klikne, posune stránku, ztlumí, pozastaví nebo napíše text do hledání.
        Platby, odesílání, mazání, hesla a instalace se vždycky nejdřív zeptá. Řekni nebo napiš „stop“ a vše se hned zastaví.
      </p>
      <div className="obrazovka-radek">
        <span>Monitor:</span>
        {([1, 2] as const).map((m) => (
          <button key={m} className={stav?.monitor === m ? 'active' : ''} onClick={() => nastavit({ monitor: m })} disabled={!stav}>
            {m === 1 ? '1 – hlavní' : '2 – druhý'}
          </button>
        ))}
        <button className="obrazovka-stop" onClick={stop} title="Okamžitě zastavit všechny akce">
          ⏹ STOP
        </button>
      </div>
      {zapnuto && naPc && (
        <div className="obrazovka-tlacitka">
          {TLACITKA.map((t) => (
            <button key={t.akce} onClick={() => akce(t.akce)} disabled={busy}>
              {t.label}
            </button>
          ))}
        </div>
      )}
      {!naPc && <p className="hint">Zapnout a ovládat tlačítky jde jen přímo na počítači. STOP funguje i odsud.</p>}
      {!!stav?.cekajici && <p className="hint">❓ Čeká {stav.cekajici}× citlivá akce na tvé potvrzení (odpověz Ondikovi „ano“, nebo „stop“).</p>}
      {info && <p className="hint">{info}</p>}
      {error && <p className="error">{error}</p>}
      {snimek && (
        <figure className="obrazovka-snimek">
          <img src={`data:image/jpeg;base64,${snimek}`} alt="Snímek zvoleného monitoru" />
          <button onClick={() => setSnimek(null)}>Skrýt snímek</button>
        </figure>
      )}
      <details className="obrazovka-log">
        <summary>Log akcí ({stav?.log.length ?? 0})</summary>
        {stav?.log.length ? (
          <ul>
            {stav.log.map((z, i) => (
              <li key={`${z.at}-${i}`} className={`v-${z.vysledek}`}>
                <span className="obrazovka-cas">{cas(z.at)}</span> {VYSLEDEK[z.vysledek]} <strong>{z.akce}</strong>
                {z.popis ? ` „${z.popis}“` : ''} <em>({z.zdroj})</em> – {z.zprava}
              </li>
            ))}
          </ul>
        ) : (
          <p className="hint">Zatím žádná akce.</p>
        )}
      </details>
    </section>
  );
}
