import { useEffect, useRef, useState } from 'react';
import {
  akceUpozorneniApi,
  nastavitTelegramApi,
  nastavitUpozorneniApi,
  odpojitTelegramApi,
  precistUpozorneniApi,
  zkusebniTelegramApi,
  type KategorieUpozorneni,
  type UpozorneniStav,
} from '../api';
import { AGENT_BY_ID } from '../world/agents';

const msg = (err: unknown) => (err instanceof Error ? err.message : 'Něco se nepovedlo.');
const isLocal = () => ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);
const TELEFON: Record<string, string> = { odeslano: '📱 posláno', ticho: '🌙 ráno ve shrnutí', vypnuto: '', nepripojeno: '', chyba: '⚠️ do telefonu nedošlo' };

function when(iso: string) {
  const d = new Date(iso);
  const today = new Date().toDateString() === d.toDateString();
  return today ? d.toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit' }) : d.toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** 🔔 v horní liště: historie upozornění, propojení s Telegramem a nastavení. */
export function NotifCenter({ stav, reload, onSelect }: { stav: UpozorneniStav | null; reload: () => Promise<void>; onSelect: (agentId: string) => void }) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<'seznam' | 'telefon' | 'nastaveni'>('seznam');
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [open]);
  if (!stav) return null;
  const unread = stav.neprectene;
  const tg = stav.telegram;

  return (
    <div className="notif" ref={ref}>
      <button
        className={`icon-btn notif-bell${unread ? ' has' : ''}`}
        onClick={() => {
          setOpen((v) => !v);
          if (!tg.sparovano && !stav.log.length) setView('telefon');
        }}
        title="Upozornění"
        aria-label={`Upozornění${unread ? ` (${unread} nových)` : ''}`}
      >
        🔔{unread ? <span className="notif-count">{unread > 99 ? '99+' : unread}</span> : null}
      </button>
      {open && (
        <div className="notif-pop" role="dialog" aria-label="Upozornění">
          <div className="kasa-tabs" role="tablist">
            <button role="tab" aria-selected={view === 'seznam'} className={view === 'seznam' ? 'active' : ''} onClick={() => setView('seznam')}>
              🔔 Upozornění
            </button>
            <button role="tab" aria-selected={view === 'telefon'} className={view === 'telefon' ? 'active' : ''} onClick={() => setView('telefon')}>
              📱 Telefon {tg.sparovano ? '✓' : ''}
            </button>
            <button role="tab" aria-selected={view === 'nastaveni'} className={view === 'nastaveni' ? 'active' : ''} onClick={() => setView('nastaveni')}>
              ⚙️
            </button>
          </div>
          {view === 'seznam' ? (
            <List stav={stav} reload={reload} onSelect={(a) => (setOpen(false), onSelect(a))} />
          ) : view === 'telefon' ? (
            <Telegram stav={stav} reload={reload} />
          ) : (
            <Settings stav={stav} reload={reload} />
          )}
        </div>
      )}
    </div>
  );
}

function List({ stav, reload, onSelect }: { stav: UpozorneniStav; reload: () => Promise<void>; onSelect: (agentId: string) => void }) {
  // výsledek tlačítka u upozornění (např. „✓ Netflix je zapsaný“)
  const [hotovo, setHotovo] = useState<Record<string, { text: string; chyba?: boolean }>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const akce = async (id: string, a: string) => {
    setBusy(id);
    try {
      const r = await akceUpozorneniApi(a);
      setHotovo((h) => ({ ...h, [id]: { text: r.zprava } }));
      window.dispatchEvent(new Event('kasa-zmena'));
      await precistUpozorneniApi(id);
      await reload();
    } catch (err) {
      setHotovo((h) => ({ ...h, [id]: { text: msg(err), chyba: true } }));
    } finally {
      setBusy(null);
    }
  };
  if (!stav.log.length)
    return (
      <p className="hint">
        Zatím žádná upozornění. Objeví se tu e-maily k vyřízení, faktury po splatnosti a k zaplacení, připomínky z kalendáře a problémy v městečku
        {stav.telegram.sparovano ? ' – a přijdou ti i do Telegramu.' : '. Propoj Telegram (záložka 📱) a budou ti chodit i do telefonu.'}
      </p>
    );
  return (
    <>
      {stav.neprectene > 0 && (
        <button className="kasa-link" onClick={() => void precistUpozorneniApi().then(reload)}>
          ✓ Označit vše jako přečtené
        </button>
      )}
      <ul className="notif-list">
        {stav.log.map((u) => (
          <li key={u.id}>
            <button
              className={`notif-item${u.precteno ? '' : ' unread'}`}
              onClick={() => {
                void precistUpozorneniApi(u.id).then(reload);
                if (AGENT_BY_ID[u.agent]) onSelect(u.agent);
              }}
            >
              <span className="notif-icon">{u.ikona}</span>
              <span className="notif-body">
                <span className="notif-text">{u.text}</span>
                <small>
                  {when(u.at)}
                  {TELEFON[u.telefon] ? ` · ${TELEFON[u.telefon]}` : ''}
                </small>
              </span>
            </button>
            {u.tlacitka?.length && !hotovo[u.id] ? (
              <div className="notif-akce">
                {u.tlacitka.map((b) => (
                  <button key={b.akce} disabled={busy === u.id} onClick={() => void akce(u.id, b.akce)}>
                    {b.text}
                  </button>
                ))}
              </div>
            ) : null}
            {hotovo[u.id] && <p className={`notif-akce-vysledek${hotovo[u.id].chyba ? ' chyba' : ''}`}>{hotovo[u.id].text}</p>}
          </li>
        ))}
      </ul>
    </>
  );
}

function Telegram({ stav, reload }: { stav: UpozorneniStav; reload: () => Promise<void> }) {
  const tg = stav.telegram;
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  // během párování se dívej častěji, ať je hned vidět „spárováno“
  useEffect(() => {
    if (!tg.nastaveno || tg.sparovano) return;
    const t = setInterval(() => void reload(), 3000);
    return () => clearInterval(t);
  }, [tg.nastaveno, tg.sparovano, reload]);

  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      await fn();
      if (ok) setInfo(ok);
      await reload();
    } catch (err) {
      setError(msg(err));
    } finally {
      setBusy(false);
    }
  };

  if (tg.sparovano)
    return (
      <div className="notif-tg">
        <p className="posta-ok">
          ✓ Upozornění chodí do Telegramu{tg.komu ? ` (${tg.komu})` : ''} přes bota <b>@{tg.bot}</b>.
        </p>
        <p className="hint">Botovi můžeš i psát – odpoví ti Ondik a jeho tým. Příkaz /stav pošle krátký přehled. U faktur a e-mailů jsou tlačítka (upomínka, zaplaceno, přečteno).</p>
        {error && <p className="error">{error}</p>}
        {info && <p className="posta-ok">{info}</p>}
        <div className="kasa-actions">
          <button className="kasa-primary" disabled={busy} onClick={() => void run(zkusebniTelegramApi, 'Zkušební zpráva odešla – mrkni do Telegramu.')}>
            📨 Poslat zkušební zprávu
          </button>
          <button disabled={busy} onClick={() => confirm('Odpojit Telegram? Upozornění pak budou jen v městečku.') && void run(odpojitTelegramApi)}>
            Odpojit
          </button>
        </div>
        <p className="hint">Zprávy jdou přes servery Telegramu (nejsou koncově šifrované) – posílám jen to nutné: od koho, předmět, částku a splatnost.</p>
      </div>
    );

  return (
    <div className="notif-tg">
      {!tg.nastaveno ? (
        <form
          className="kasa-form"
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => nastavitTelegramApi(token).then(() => setToken('')));
          }}
        >
          <ol className="gsteps">
            <li>
              V Telegramu otevři{' '}
              <a href="https://t.me/BotFather" target="_blank" rel="noreferrer">
                @BotFather
              </a>{' '}
              a pošli mu <code>/newbot</code>.
            </li>
            <li>
              Jméno třeba <b>OndiVerse</b>, uživatelské jméno musí končit na <b>bot</b> (např. <i>ondiverse_tvojejmeno_bot</i>).
            </li>
            <li>BotFather ti pošle <b>token</b> (dlouhý kód s dvojtečkou) – zkopíruj ho sem:</li>
          </ol>
          <label>
            Token bota
            <input type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="123456789:AAH…" autoComplete="off" />
          </label>
          {error && <p className="error">{error}</p>}
          <button type="submit" disabled={busy || !token.trim() || !isLocal()}>
            {busy ? '⏳ Ověřuji…' : '🔗 Propojit bota'}
          </button>
          {!isLocal() && <p className="hint">Propojení udělej přímo na počítači, kde městečko běží.</p>}
          <p className="hint">Token se uloží zašifrovaně jen na tomto počítači.</p>
        </form>
      ) : (
        <div className="kasa-form">
          <p>
            Bot <b>@{tg.bot}</b> je připravený. Poslední krok – otevři ho v telefonu a pošli mu tenhle kód:
          </p>
          <p className="notif-code">{tg.kod}</p>
          <div className="kasa-actions">
            <a className="kasa-primary notif-open" href={`https://t.me/${tg.bot}`} target="_blank" rel="noreferrer">
              Otevřít @{tg.bot}
            </a>
            <button disabled={busy} onClick={() => void run(odpojitTelegramApi)}>
              Začít znovu
            </button>
          </div>
          <p className="hint">⏳ Čekám na kód… (bot bude poslouchat jen tebe – kdo kód nezná, tomu neodpoví)</p>
          {error && <p className="error">{error}</p>}
        </div>
      )}
    </div>
  );
}

function Settings({ stav, reload }: { stav: UpozorneniStav; reload: () => Promise<void> }) {
  const n = stav.nastaveni;
  const [error, setError] = useState<string | null>(null);
  const save = (patch: Partial<UpozorneniStav['nastaveni']>) =>
    void nastavitUpozorneniApi(patch)
      .then(reload)
      .catch((err: unknown) => setError(msg(err)));
  return (
    <div className="kasa-form notif-settings">
      <p className="hint">Co posílat do telefonu (v městečku uvidíš vždycky všechno):</p>
      {(Object.keys(stav.kategorie) as KategorieUpozorneni[]).map((k) => (
        <label key={k} className="kasa-check">
          <input type="checkbox" checked={n.kategorie[k]} onChange={(e) => save({ kategorie: { ...n.kategorie, [k]: e.target.checked } })} />
          {stav.kategorie[k]}
        </label>
      ))}
      <label className="kasa-check">
        <input type="checkbox" checked={!!n.ticho} onChange={(e) => save({ ticho: e.target.checked ? { od: '22:00', do: '07:00' } : null })} />
        Tiché hodiny (v noci nic, ráno jedno shrnutí)
      </label>
      {n.ticho && (
        <div className="kasa-row">
          <label>
            od
            <input type="time" value={n.ticho.od} onChange={(e) => save({ ticho: { ...n.ticho!, od: e.target.value } })} />
          </label>
          <label>
            do
            <input type="time" value={n.ticho.do} onChange={(e) => save({ ticho: { ...n.ticho!, do: e.target.value } })} />
          </label>
        </div>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}
