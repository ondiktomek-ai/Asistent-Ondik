import { useEffect, useRef, useState } from 'react';
import { AGENTS } from '../world/agents';
import type { LightMode } from '../hooks/useClock';

/**
 * Dok agentů: kulaté ikonky v barvě agenta, jméno pod nimi (na úzké obrazovce jen při výběru).
 * Pulzující kroužek = agent pracuje, odznak = něco čeká (pošta k vyřízení, faktura po splatnosti…).
 */
export function AgentDock({
  selectedId,
  busy,
  badges,
  onSelect,
}: {
  selectedId: string | null;
  busy: Set<string>;
  badges: Record<string, { n: number; bad?: boolean }>;
  onSelect: (id: string) => void;
}) {
  return (
    <nav className="dock" aria-label="Agenti">
      {AGENTS.map((a) => {
        const b = badges[a.id];
        const active = selectedId === a.id;
        return (
          <button
            key={a.id}
            className={`dock-item${active ? ' active' : ''}${busy.has(a.id) ? ' busy' : ''}`}
            style={{ ['--accent' as string]: a.color }}
            onClick={() => onSelect(a.id)}
            title={`${a.name} – ${a.role}`}
            aria-label={`${a.name}${b?.n ? ` (${b.n})` : ''}`}
            aria-pressed={active}
          >
            <span className="dock-icon" aria-hidden>
              {a.icon}
            </span>
            <span className="dock-name">{a.name}</span>
            {b?.n ? <span className={`dock-badge${b.bad ? ' bad' : ''}`}>{b.n > 9 ? '9+' : b.n}</span> : null}
          </button>
        );
      })}
    </nav>
  );
}

const LIGHT: { id: LightMode; label: string }[] = [
  { id: 'auto', label: '🌗 Auto' },
  { id: 'day', label: '☀️ Den' },
  { id: 'night', label: '🌙 Noc' },
];

/** „⋯“ – věci, které nejsou potřeba pořád: porada, den/noc, celá obrazovka, burza. */
export function MoreMenu({
  lightMode,
  onLightMode,
  meetingActive,
  onMeeting,
  partyActive = false,
  onParty,
  fullscreen,
  onFullscreen,
  onMarket,
}: {
  lightMode: LightMode;
  onLightMode: (m: LightMode) => void;
  meetingActive: boolean;
  onMeeting: () => void;
  partyActive?: boolean;
  onParty?: () => void;
  fullscreen: boolean;
  onFullscreen: () => void;
  onMarket?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [open]);
  const run = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };
  return (
    <div className="more" ref={ref}>
      <button className={`icon-btn${open ? ' on' : ''}`} onClick={() => setOpen((v) => !v)} title="Další" aria-label="Další" aria-expanded={open}>
        ⋯
      </button>
      {open && (
        <div className="more-pop" role="menu">
          <button role="menuitem" onClick={run(onMeeting)} disabled={meetingActive}>
            🏛️ {meetingActive ? 'Porada probíhá…' : 'Svolat poradu'}
          </button>
          {onParty && (
            <button role="menuitem" onClick={run(onParty)} disabled={partyActive || meetingActive}>
              🎉 {partyActive ? 'Oslava probíhá…' : 'Uspořádat oslavu'}
            </button>
          )}
          {onMarket && (
            <button role="menuitem" onClick={run(onMarket)}>
              📈 Burza – zlato, Amundi, NVIDIA
            </button>
          )}
          <button role="menuitem" onClick={run(onFullscreen)}>
            {fullscreen ? '🗗 Ukončit celou obrazovku' : '⛶ Celá obrazovka'}
          </button>
          <div className="more-seg" role="group" aria-label="Osvětlení městečka">
            {LIGHT.map((m) => (
              <button key={m.id} className={lightMode === m.id ? 'active' : ''} onClick={() => onLightMode(m.id)}>
                {m.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
