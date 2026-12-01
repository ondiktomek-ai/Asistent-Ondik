import { useState } from 'react';
import type { BitReport, CalEvent, Digest, KasaState, SpendSummary, TeamTask, Trh } from '../api';
import type { Newsroom } from '../hooks/useNewsroom';
import { AGENT_BY_ID } from '../world/agents';
import { deg, hhmm, pragueMs } from '../format';
import { TickerRow } from './Market';

export interface TownItem {
  id: string;
  icon: string;
  text: string;
}

interface InfoPanelProps {
  time: Date;
  newsroom: Newsroom;
  serverOnline: boolean;
  /** Kdo zrovna pracuje (chat, plakátek) a co dělá. */
  busy: Set<string>;
  busyLabels: Record<string, string>;
  /** Co se děje v městečku (nákupy, návštěvy, porada). */
  town: TownItem[];
  /** Dnešní a zítřejší události z kalendáře (Chronos). */
  events: CalEvent[];
  calendarConnected: boolean;
  bitReport: BitReport | null;
  lastResearch: { id: string; title: string } | null;
  /** Úkoly, které si agenti právě zadali mezi sebou. */
  teamActive: TeamTask[];
  /** Odhad útraty za Claude API. */
  spend: SpendSummary | null;
  /** Kasa: zůstatky a faktury. */
  kasa: KasaState | null;
  /** Burzovní tabule. */
  trh: Trh | null;
  onOpenMarket: () => void;
  /** Rychlé zadání úkolu týmu (Ondikovi). */
  onCommand?: (text: string) => void;
  onSelect: (id: string) => void;
  onOpenPoster: () => void;
  onOpenResearch: (id: string) => void;
  /** zavřít (na telefonu, kde je přehled vysouvací list) */
  onClose: () => void;
}

const todayYmd = (d: Date) => d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Prague' });

/**
 * Přehled vpravo: čas a počasí, úkol pro tým a pod tím karty – peníze, burza, dnešek, stav, plakátky.
 * Místo nadpisů má každá karta jen malý štítek v rohu, ať nic nezavazí.
 */
export function InfoPanel(p: InfoPanelProps) {
  const { time, newsroom } = p;
  const [cmd, setCmd] = useState('');
  const w = newsroom.weather;
  const today = w?.daily[0];
  const ymd = todayYmd(time);

  // Právě teď: kdo komu zadal úkol, kdo pracuje, život v městečku
  const name = (id: string) => AGENT_BY_ID[id]?.name ?? id;
  const handoffs = p.teamActive.map((t) => ({ id: t.to, icon: '🤝', text: `${name(t.from)} → ${name(t.to)}: ${t.task.length > 70 ? t.task.slice(0, 70) + '…' : t.task}` }));
  const delegated = new Set(p.teamActive.map((t) => t.to));
  const working = [...p.busy].filter((id) => !delegated.has(id)).map((id) => {
    const a = AGENT_BY_ID[id];
    const label = (p.busyLabels[id] ?? '💭 Přemýšlí…').replace(/^(\S+)\s+/, '');
    const icon = (p.busyLabels[id] ?? '💭').split(' ')[0];
    return { id, icon, text: `${a?.name ?? id}: ${label}` };
  });
  const live = [...handoffs, ...working];

  // zbývající dnešní události
  const remaining = p.events
    .filter((e) => e.start.slice(0, 10) === ymd)
    .filter((e) => e.allDay || pragueMs(e.end) > time.getTime())
    .slice(0, 6);

  const warnings = p.bitReport?.checks.filter((c) => c.state === 'warn' || c.state === 'error') ?? [];
  const latest: Digest | null = newsroom.digests?.latest ?? null;

  return (
    <aside className="infopanel" aria-label="Přehled">
      <header className="info-head">
        <div className="info-clock">
          <time>{time.toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit' })}</time>
          <span>{time.toLocaleDateString('cs-CZ', { weekday: 'long', day: 'numeric', month: 'long' })}</span>
        </div>
        {w && (
          <button className="info-weather" onClick={() => p.onSelect('echo')} title={`${w.place}: ${w.current.text}`}>
            <span className="info-weather-icon">{w.current.icon}</span>
            <span>
              <strong>{deg(w.current.temp)}</strong>
              {today && (
                <small>
                  {Math.round(today.min)}° / {Math.round(today.max)}°
                </small>
              )}
            </span>
          </button>
        )}
        <button className="info-close" onClick={p.onClose} aria-label="Zavřít přehled">
          ×
        </button>
      </header>

      {p.onCommand && (
        <form
          className="info-command"
          onSubmit={(e) => {
            e.preventDefault();
            const t = cmd.trim();
            if (!t) return;
            setCmd('');
            p.onCommand?.(t);
          }}
        >
          <input value={cmd} onChange={(e) => setCmd(e.target.value)} placeholder="💬 Zadej úkol týmu…  ( / )" aria-label="Úkol pro Ondika a tým" />
        </form>
      )}

      <div className="info-body">
        {/* živě: kdo na čem pracuje (jen když se něco děje) */}
        {live.length > 0 && (
          <ul className="info-live" aria-label="Právě teď">
            {live.map((i) => (
              <li key={i.id + i.text}>
                <button onClick={() => p.onSelect(i.id)}>
                  <span className="live-dot" aria-hidden />
                  <span className="info-icon">{i.icon}</span>
                  <span>{i.text}</span>
                </button>
              </li>
            ))}
          </ul>
        )}

        {p.serverOnline && p.kasa && <KasaCard kasa={p.kasa} onOpen={() => p.onSelect('kasa')} />}

        {p.serverOnline && p.trh && p.trh.tituly.length > 0 && (
          <button className="icard trh-card" onClick={p.onOpenMarket} title="Burza – klikni pro grafy">
            <span className="icard-tag">📈 Burza</span>
            {p.trh.tituly.map((t) => (
              <TickerRow key={t.id} t={t} />
            ))}
            {p.trh.chyba && <small className="trh-stale">poslední známé ceny · {p.trh.chyba}</small>}
          </button>
        )}

        <div className="icard dnes-card">
          <span className="icard-tag">📅 Dnes</span>
          {!p.serverOnline ? (
            <p className="hint">Kalendář uvidíš, až městečko poběží na tvém počítači.</p>
          ) : !p.calendarConnected ? (
            <button className="info-link" onClick={() => p.onSelect('chronos')}>
              Propojit kalendář u Chronose →
            </button>
          ) : remaining.length ? (
            <ul className="info-agenda">
              {remaining.map((e) => (
                <li key={e.id}>
                  <button onClick={() => p.onSelect('chronos')}>
                    <span className="info-time">{e.allDay ? 'celý den' : e.start.slice(11)}</span>
                    <span>{e.summary}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="hint">Dnes už nic v kalendáři. 🎉</p>
          )}
          {p.town.length > 0 && (
            <ul className="info-town">
              {p.town.slice(0, 3).map((i) => (
                <li key={i.id + i.text}>
                  {i.icon} {i.text}
                </li>
              ))}
            </ul>
          )}
        </div>

        {p.serverOnline && (
          <div className="info-pills">
            <button className={`pill ${warnings.length ? 'warn' : 'ok'}`} onClick={() => p.onSelect('bit')} title={warnings.map((w) => `${w.name}: ${w.detail}`).join('\n') || 'Bit: vše v pořádku'}>
              {p.bitReport ? (warnings.length ? `⚠️ ${warnings.length === 1 ? warnings[0].name : `${warnings.length} upozornění`}` : '✓ Vše běží') : '🔧 Kontroluji…'}
            </button>
            {p.spend && (
              <button
                className="pill"
                onClick={() => p.onSelect('bit')}
                title={`Odhad útraty za Claude. Tento měsíc ${czk(p.spend.month.czk)}${p.spend.cachePct !== null ? `, z levné cache ${p.spend.cachePct} % vstupu` : ''}.\nPřesná čísla: Claude Console → Usage / Cost`}
              >
                💸 {czk(p.spend.today.czk)} dnes · {czk(p.spend.month.czk)} měsíc
                <SpendBars days={p.spend.days} />
              </button>
            )}
          </div>
        )}

        {(latest || p.lastResearch) && (
          <div className="info-tiles">
            {latest && (
              <button className="info-card echo" onClick={p.onOpenPoster}>
                <span>🗞️ Echo · {hhmm(latest.createdAt)}</span>
                <strong>{latest.headline}</strong>
              </button>
            )}
            {p.lastResearch && (
              <button className="info-card lexa" onClick={() => p.onOpenResearch(p.lastResearch!.id)}>
                <span>📜 Lexa · rešerše</span>
                <strong>{p.lastResearch.title}</strong>
              </button>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}

const czk = (v: number) => `${v < 10 ? v.toFixed(2).replace('.', ',') : Math.round(v)} Kč`;
const kc0 = (v: number) => `${Math.round(v).toLocaleString('cs-CZ')} Kč`;

/** Karta Kasy: kolik je k použití na osobním a firemním účtu a co hoří u faktur. */
function KasaCard({ kasa, onOpen }: { kasa: KasaState; onOpen: () => void }) {
  const h = kasa.hlidani;
  const k = kasa.kZaplaceni;
  const [osobni, firemni] = kasa.ucty;
  const nothingYet = !kasa.pohyby.length && !kasa.faktury.length;
  return (
    <button className="icard kasa-card" onClick={onOpen} title="Peníze k okamžitému použití – klikni pro Kasu">
      <span className="icard-tag">💰 Kasa</span>
      {nothingYet ? (
        <span className="info-kasa-empty">Zadej, kolik máš k použití – osobně i na firmě →</span>
      ) : (
        <>
          <span className="kasa-accs">
            <span className="info-kasa-acc">
              <small>osobní</small>
              <strong className={osobni.zustatek < 0 ? 'neg' : ''}>{kc0(osobni.zustatek)}</strong>
            </span>
            <span className="info-kasa-acc">
              <small>firemní</small>
              <strong className={firemni.zustatek < 0 ? 'neg' : ''}>{kc0(firemni.zustatek)}</strong>
            </span>
          </span>
          {h.ceka > 0 && (
            <span className={`info-kasa-inv ${h.poSplatnosti ? 'bad' : h.brzy ? 'warn' : ''}`}>
              🧾{' '}
              {h.poSplatnosti
                ? `${h.poSplatnosti}× po splatnosti – dluží ti ${kc0(h.poSplatnostiCastka)}`
                : h.brzy
                  ? `${h.brzy}× brzy splatná`
                  : `čeká ${h.ceka}× (${kc0(h.cekaCastka)})`}
            </span>
          )}
          {k.ceka > 0 && (
            <span className={`info-kasa-inv ${k.poSplatnosti ? 'bad' : k.brzy ? 'warn' : ''}`}>
              💳{' '}
              {k.poSplatnosti
                ? `zaplať: ${k.poSplatnosti}× po splatnosti (${kc0(k.poSplatnostiCastka)})`
                : k.brzy
                  ? `zaplať brzy: ${k.brzy}×`
                  : `k zaplacení ${k.ceka}× (${kc0(k.cekaCastka)})`}
            </span>
          )}
          {kasa.keKontrole.length > 0 && <span className="info-kasa-inv warn">📥 {kasa.keKontrole.length}× faktura od Pošťáka ke kontrole</span>}
        </>
      )}
    </button>
  );
}

/** Malý sloupcový graf útraty za posledních 14 dní. */
function SpendBars({ days }: { days: { date: string; czk: number }[] }) {
  const max = Math.max(...days.map((d) => d.czk), 0.01);
  return (
    <span className="spend-bars" aria-hidden>
      {days.map((d) => (
        <i key={d.date} style={{ height: `${Math.max(8, (d.czk / max) * 100)}%` }} />
      ))}
    </span>
  );
}
