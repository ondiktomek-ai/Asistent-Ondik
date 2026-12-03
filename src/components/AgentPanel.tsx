import { Suspense, lazy, useState } from 'react';
import type { AgentDef, AgentStatus } from '../world/types';
import { Robot } from './Robot';
import { Chat } from './Chat';
import type { ServerStatus } from '../api';
import type { Newsroom } from '../hooks/useNewsroom';

// panely agentů se načtou až při prvním otevření (rychlejší start městečka)
const named = <K extends string>(load: () => Promise<Record<K, React.ComponentType<any>>>, key: K) => lazy(() => load().then((m) => ({ default: m[key] })));
const ReporterPanel = named(() => import('./ReporterPanel'), 'ReporterPanel');
const CalendarPanel = named(() => import('./CalendarPanel'), 'CalendarPanel');
const MaintenancePanel = named(() => import('./MaintenancePanel'), 'MaintenancePanel');
const DilnaPanel = named(() => import('./DilnaPanel'), 'DilnaPanel');
const ResearchList = named(() => import('./ResearchList'), 'ResearchList');
const TeamPanel = named(() => import('./TeamPanel'), 'TeamPanel');
const KlikPanel = named(() => import('./KlikPanel'), 'KlikPanel');
const KasaPanel = named(() => import('./KasaPanel'), 'KasaPanel');
const PostakPanel = named(() => import('./PostakPanel'), 'PostakPanel');
const ArchivarPanel = named(() => import('./ArchivarPanel'), 'ArchivarPanel');
import type { ChatAttachment, KasaState, Zprava } from '../api';

/** Agenti s druhou záložkou vedle chatu. */
const SIDE_TABS: Record<string, { id: string; label: string }> = {
  ondik: { id: 'tym', label: '🧠 Paměť a tým' },
  klik: { id: 'spoustec', label: '▶️ Spouštěč' },
  echo: { id: 'zpravy', label: '📰 Zprávy a počasí' },
  chronos: { id: 'kalendar', label: '📅 Kalendář' },
  bit: { id: 'udrzba', label: '🛠️ Dílna a údržba' },
  lexa: { id: 'plakatky', label: '📚 Plakátky' },
  kasa: { id: 'kasa', label: '💰 Kasa' },
  postak: { id: 'posta', label: '✉️ Pošta' },
  archivar: { id: 'dokumenty', label: '🗂️ Dokumenty' },
};

/** Agenti, u kterých se panel otevře rovnou jejich nástrojem (ne chatem). */
const TOOL_FIRST = new Set(['klik', 'kasa', 'postak']);

const STATUS_LABEL: Record<AgentStatus, string> = {
  setup: 'Čeká na nastavení',
  idle: 'Připraven',
  working: 'Pracuje',
  offline: 'Mimo provoz',
};

interface AgentPanelProps {
  agent: AgentDef | null;
  vacant?: boolean;
  status: ServerStatus | null;
  onClose: () => void;
  onStatusChange: () => void;
  onBusyChange: (agentId: string, busy: boolean) => void;
  newsroom: Newsroom;
  onOpenPoster: (id?: string) => void;
  onActivity: (agentId: string, label: string | null) => void;
  /** Výsledek přihlášení ke Googlu (po návratu z Googlu). */
  calendarNotice: { ok: boolean; text: string } | null;
  /** Požadovaná záložka (např. po návratu z Googlu otevřít Kalendář). */
  initialTab?: string | null;
  /** Přihlásit se ke Googlu (z Bitova upozornění). */
  onGoogleLogin: () => void;
  /** Otevřít plakátek z Lexiny rešerše. */
  onOpenResearch: (id: string) => void;
  /** Mění se po vytvoření nového plakátku. */
  researchRefresh: number;
  /** Uživatel smazal plakátek v Lexině knihovně. */
  onResearchDeleted?: () => void;
  /** Úkol zadaný z informačního panelu – Ondikův chat ho hned odešle. */
  command?: { id: number; text: string } | null;
  onCommandSent?: () => void;
  /** Kasa: účty a faktury (načítá je App kvůli bublině v informačním panelu). */
  kasa: KasaState | null;
  reloadKasa: () => Promise<void>;
  /** Pošťák: výsledek návratu z přihlášení (Google/Microsoft) */
  postaNotice: { ok: boolean; text: string } | null;
  onSelectAgent: (id: string) => void;
  onPostaChange: () => void;
  /** skok z hledání: přepni záložku (a u Pošťáka otevři e-mail) */
  skok?: { tab?: string; zprava?: Zprava; n: number } | null;
}

export function AgentPanel({
  agent,
  vacant = false,
  status,
  onClose,
  onStatusChange,
  onBusyChange,
  newsroom,
  onOpenPoster,
  onActivity,
  calendarNotice,
  initialTab,
  onGoogleLogin,
  onOpenResearch,
  researchRefresh,
  onResearchDeleted,
  command,
  onCommandSent,
  kasa,
  reloadKasa,
  postaNotice,
  onSelectAgent,
  onPostaChange,
  skok,
}: AgentPanelProps) {
  const openAttachment = (a: ChatAttachment) => {
    if (a.kind === 'lexa-poster') onOpenResearch(a.id);
  };
  // Klik začíná rovnou dlaždicemi, Kasa účty, ostatní chatem
  const firstTab = (id?: string) => initialTab ?? (id && TOOL_FIRST.has(id) ? SIDE_TABS[id].id : 'chat');
  const [tab, setTab] = useState<string>(firstTab(agent?.id));
  const [tabAgent, setTabAgent] = useState<string | null>(agent?.id ?? null);
  // při přepnutí na jiného agenta začni chatem (pokud není řečeno jinak)
  if ((agent?.id ?? null) !== tabAgent) {
    setTabAgent(agent?.id ?? null);
    setTab(firstTab(agent?.id));
  }
  // úkol z informačního panelu: ukaž chat, kde se odešle
  const [seenCommand, setSeenCommand] = useState<number | null>(null);
  if (command && command.id !== seenCommand) {
    setSeenCommand(command.id);
    if (tab !== 'chat') setTab('chat');
  }
  // skok z hledání (🔍): ukaž požadovanou záložku
  const [seenSkok, setSeenSkok] = useState<number | null>(null);
  if (skok && skok.n !== seenSkok) {
    setSeenSkok(skok.n);
    const want = skok.tab === 'chat' || (agent && SIDE_TABS[agent.id]?.id === skok.tab) ? skok.tab : null;
    if (want && tab !== want) setTab(want);
  }
  const sideTab = agent ? SIDE_TABS[agent.id] : undefined;
  const googleOk = !!status?.google?.connected;
  const open = !!agent || vacant;
  const connected = !!agent && !!status?.connectedAgents.includes(agent.id);
  const chatCapable = !!agent && (connected || agent.id === 'ondik');
  const serverOnline = !!status && (!status.authRequired || status.authorized);

  const details = agent && (
    <>
          <p className="panel-desc">{agent.description}</p>

          <section>
            <h3>Náplň práce</h3>
            <ul className="duties">
              {agent.duties.map((d) => (
                <li key={d}>{d}</li>
              ))}
            </ul>
          </section>

          <section>
            <h3>Nástroje</h3>
            <ul className="tools">
              {agent.tools.map((t) => (
                <li key={t.name}>
                  <div>
                    <strong>{t.name}</strong>
                    <span>{t.description}</span>
                  </div>
                  {(() => {
                    const st = agent.id === 'chronos' ? (googleOk ? 'connected' : 'planned') : t.status;
                    return <span className={`badge badge-${st}`}>{st === 'connected' ? 'Připojeno' : agent.id === 'chronos' ? 'Nepropojeno' : 'Plánováno'}</span>;
                  })()}
                </li>
              ))}
            </ul>
          </section>
    </>
  );
  const active = !!agent && !!status?.activeAgents?.includes(agent.id);
  const agentStatus: AgentStatus | undefined = agent
    ? agent.id === 'echo' && newsroom.digests?.generating
      ? 'working'
      : agent.id === 'chronos' && !googleOk
        ? 'setup'
        : (connected && status?.ready) || active
          ? 'idle'
          : agent.status
    : undefined;
  return (
    <aside className={`panel${open ? ' open' : ''}`} aria-hidden={!open}>
      {vacant && !agent && (
        <div className="panel-inner" style={{ ['--accent' as string]: '#8f9bb5' }}>
          <button className="panel-close" onClick={onClose} aria-label="Zavřít">
            ×
          </button>
          <header className="panel-head">
            <div className="vacant-icon">＋</div>
            <div>
              <div className="panel-room">Volný box</div>
              <h2>Volná kancelář</h2>
              <div className="panel-role">Připraveno pro nového agenta</div>
            </div>
          </header>
          <p className="panel-desc">
            Zatím tu jsou jen krabice od stěhování. Až budeš potřebovat dalšího pomocníka (třeba na úkoly, cestování nebo nákupy), nastěhujeme ho
            sem.
          </p>
          <p className="hint">Stačí říct, co má nový agent dělat a s jakými nástroji pracovat.</p>
        </div>
      )}
      {agent && (
        <div className="panel-inner" style={{ ['--accent' as string]: agent.color }}>
          <button className="panel-close" onClick={onClose} aria-label="Zavřít">
            ×
          </button>
          <header className="panel-head">
            <svg viewBox="-30 -66 60 80" className="panel-avatar" aria-hidden>
              <Robot x={0} y={0} scale={1} color={agent.color} icon={agent.icon} name={agent.name} />
            </svg>
            <div>
              <div className="panel-room">
                {agent.icon} {agent.roomName}
              </div>
              <h2>{agent.name}</h2>
              <div className="panel-role">{agent.role}</div>
              <span className={`status status-${agentStatus}`}>{STATUS_LABEL[agentStatus!]}</span>
            </div>
          </header>

          {sideTab ? (
            <>
              <div className="tabs" role="tablist">
                <button role="tab" aria-selected={tab === 'chat'} className={tab === 'chat' ? 'active' : ''} onClick={() => setTab('chat')}>
                  💬 Chat
                </button>
                <button role="tab" aria-selected={tab === sideTab.id} className={tab === sideTab.id ? 'active' : ''} onClick={() => setTab(sideTab.id)}>
                  {sideTab.label}
                </button>
              </div>
              <section className="chat-section">
                <Suspense fallback={<p className="hint">Otevírám…</p>}>
                {tab === 'chat' ? (
                  <Chat
                    key={agent.id}
                    agent={agent}
                    status={status}
                    onStatusChange={onStatusChange}
                    onBusyChange={(b) => onBusyChange(agent.id, b)}
                    onActivity={(l) => onActivity(agent.id, l)}
                    onOpenAttachment={openAttachment}
                    autoSend={agent.id === 'ondik' ? command : null}
                    onAutoSent={onCommandSent}
                  />
                ) : agent.id === 'echo' ? (
                  <ReporterPanel newsroom={newsroom} serverOnline={serverOnline} onOpenPoster={onOpenPoster} />
                ) : agent.id === 'ondik' ? (
                  <TeamPanel serverOnline={serverOnline} />
                ) : agent.id === 'klik' ? (
                  <KlikPanel serverOnline={serverOnline} />
                ) : agent.id === 'kasa' ? (
                  <KasaPanel
                    kasa={kasa}
                    serverOnline={serverOnline}
                    reload={reloadKasa}
                    onOpenPostak={() => {
                      onPostaChange();
                      onSelectAgent('postak');
                    }}
                  />
                ) : agent.id === 'postak' ? (
                  <PostakPanel
                    serverOnline={serverOnline}
                    notice={postaNotice}
                    onOpenKasa={() => {
                      void reloadKasa();
                      onSelectAgent('kasa');
                    }}
                    onOpenChronos={() => onSelectAgent('chronos')}
                    onChange={onPostaChange}
                    otevrit={skok?.zprava ? { zprava: skok.zprava, n: skok.n } : null}
                  />
                ) : agent.id === 'archivar' ? (
                  <ArchivarPanel serverOnline={serverOnline} />
                ) : agent.id === 'lexa' ? (
                  <ResearchList serverOnline={serverOnline} onOpen={onOpenResearch} refreshKey={researchRefresh} onDeleted={onResearchDeleted} />
                ) : agent.id === 'bit' ? (
                  <>
                    <DilnaPanel serverOnline={serverOnline} />
                    <MaintenancePanel serverOnline={serverOnline} onGoogleLogin={onGoogleLogin} />
                  </>
                ) : (
                  <CalendarPanel serverOnline={serverOnline} notice={calendarNotice} onStatusChange={onStatusChange} />
                )}
                </Suspense>
              </section>
              <details className="about">
                <summary>O agentovi</summary>
                {details}
              </details>
            </>
          ) : chatCapable ? (
            <>
              <section className="chat-section">
                <Chat key={agent.id} agent={agent} status={status} onStatusChange={onStatusChange} onBusyChange={(b) => onBusyChange(agent.id, b)} />
              </section>
              <details className="about">
                <summary>O agentovi</summary>
                {details}
              </details>
            </>
          ) : (
            <>
              {details}
              <section>
                <h3>Zadat úkol</h3>
                <div className="chat-placeholder">
                  <input disabled placeholder="Napiš zprávu…" />
                  <button disabled>Odeslat</button>
                </div>
                <p className="hint">{agent.name} zatím není připojený. Až ho nastavíme, půjde mu psát přímo tady.</p>
              </section>
            </>
          )}
        </div>
      )}
    </aside>
  );
}
