/**
 * 🎬 Prohlídka městečka: Jarvis provede celým OndiVerse – kamera filmově přelétá od radnice
 * přes boxy agentů na náměstí a do parku, ke každému zastavení je krátký komentář (nahlas
 * Jarvisovým hlasem a zároveň v titulcích), živé ukázky (robot zamává, přání u kašny, kachny,
 * oslava) a na konci výklad ovládání s rozzářenými tlačítky na liště.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AGENT_BY_ID } from '../world/agents';
import { PLACEMENTS } from '../world/layout';
import { BOARD_GAP, POND, SOCIAL_CENTER, SOCIAL_GAP, STALLS, gapAngle, polar } from '../world3d/town';
import { Speaker, loadSettings, loadVoices, localFallback, pickVoice } from '../jarvis/speech';

export type V3 = [number, number, number];
/** Záběr kamery: kam se dívá, odkud a jak rychle krouží (rad/s). */
export interface TourShot {
  target: V3;
  cam: V3;
  orbit?: number;
}
export type TourActionKind = 'wish' | 'ducks' | 'party' | 'greet';
export interface TourAction {
  kind: TourActionKind;
  who?: string;
}

interface Step {
  id: string;
  icon: string;
  kicker: string;
  title: string;
  text: string;
  /** co Jarvis řekne (když se liší od titulku – např. bez zkratek) */
  say?: string;
  shot: TourShot;
  color: string;
  tips?: string[];
  action?: TourAction;
  /** CSS selektory prvků na liště, které se při výkladu rozzáří */
  highlight?: string[];
  hero?: boolean;
}

/**
 * Záběr do boxu agenta: kamera z náměstí, dívá se do otevřeného boxu.
 * Boxy vedle kašny/stromu mají kameru posunutou stranou, ať strom nezaclání.
 */
function boxShot(agentId: string): TourShot {
  const pl = PLACEMENTS.find((p) => p.agentId === agentId)!;
  const [x, , z] = pl.position;
  const len = Math.hypot(x, z);
  const ix = -x / len;
  const iz = -z / len;
  // tečna ke kruhu boxů (směr rostoucího úhlu)
  const tx = Math.cos(pl.angle);
  const tz = -Math.sin(pl.angle);
  const d = Math.atan2(Math.sin(gapAngle(SOCIAL_GAP) - pl.angle), Math.cos(gapAngle(SOCIAL_GAP) - pl.angle));
  const side = Math.abs(d) < 0.5 ? -Math.sign(d) * 2.6 : 0;
  return { target: [x, 0.9, z], cam: [x + ix * 7.2 + tx * side, 4.8, z + iz * 7.2 + tz * side], orbit: side ? 0 : 0.015 };
}

/** Záběr na místo na náměstí ze strany od radnice. */
function plazaShot(p: [number, number], dist = 5.5, height = 4.2, y = 1): TourShot {
  const len = Math.hypot(p[0], p[1]) || 1;
  const k = Math.max(0, len - dist) / len;
  return { target: [p[0], y, p[1]], cam: [p[0] * k, height, p[1] * k], orbit: 0.05 };
}

function agentStep(id: string, icon: string, title: string, text: string, tips: string[], say?: string, action?: TourAction): Step {
  const a = AGENT_BY_ID[id];
  return { id, icon, kicker: `${a.roomName} · ${a.role}`, title, text, say, shot: boxShot(id), color: a.color, tips, action };
}

function buildSteps(): Step[] {
  const board = polar(gapAngle(BOARD_GAP), 9.2);
  const pondCam = polar(POND.angle, 14.5);
  return [
    {
      id: 'uvod',
      icon: '🏙️',
      kicker: 'Prohlídka městečka',
      title: 'Vítejte v OndiVerse',
      text: 'Tohle je vaše městečko AI agentů. Každý robot má svůj box a svou práci – hlídá poštu, peníze, kalendář nebo zprávy – a mezi tím si tu žije vlastním životem. Provedu vás.',
      say: 'Dobrý den. Vítejte v OndiVerse, vašem městečku AI agentů. Každý robot tu má svůj box a svou práci. Hlídají vám poštu, peníze, kalendář i zprávy, a mezi tím si tu žijí vlastním životem. Dovolte, abych vás provedl.',
      shot: { target: [0, 0, 0], cam: [0, 30, 36], orbit: 0.06 },
      color: '#5ee7ff',
      hero: true,
    },
    {
      id: 'radnice',
      icon: '🏛️',
      kicker: 'Radnice · srdce městečka',
      title: 'Ondik a Jarvis',
      text: 'Uprostřed na radnici sídlí Ondik, váš hlavní asistent – a to jsem já, Jarvis. Napíšete mi, co potřebujete, a já to rozdělím kolegům. Nebo se mnou mluvte hlasem: tlačítko Jarvis nahoře přednese ranní hlášení a poslouchá.',
      say: 'Uprostřed na radnici sídlí Ondik, váš hlavní asistent. A to jsem já, Jarvis. Napíšete mi, co potřebujete, a já to rozdělím kolegům. Nebo se mnou mluvte hlasem. Tlačítko Jarvis nahoře přednese hlášení a pak poslouchá.',
      shot: { target: [0, 1.4, 0], cam: [0, 5.2, 9.5], orbit: 0.07 },
      color: '#f5b83d',
      tips: ['💬 napište úkol týmu', '🎙️ hlášení a hlasový rozhovor', '🧠 společná paměť'],
      highlight: ['.jarvis-btn'],
      action: { kind: 'greet', who: 'ondik' },
    },
    agentStep('echo', '📰', 'Echo – zprávy a počasí', 'Echo každých deset minut projde zpravodajské weby – svět, Česko i Lipník a okolí. Novinky běží v pásu dole a každou hodinu vylepí plakátek se souhrnem a počasím.', ['📰 pás zpráv dole', '🗞️ hodinový plakátek', '🌦️ počasí pro Lipník'], undefined, { kind: 'greet', who: 'echo' }),
    agentStep('postak', '✉️', 'Pošťák – e-maily', 'Pošťák čte Gmail i Centrum a třídí poštu podle důležitosti: co musíte vyřídit, co je důležité a co počká. Odpovědi vám připraví ke kontrole – odešlete je sami jedním klikem.', ['🔴 třídí podle důležitosti', '✍️ připraví odpověď', '🧾 faktury pošle do Kasy']),
    agentStep('chronos', '📅', 'Chronos – kalendář', 'Chronos hlídá váš Google Kalendář. Zapíše schůzku, najde volný čas a deset minut předem vám připomene, co vás čeká – i nahlas.', ['📅 zápis událostí', '⏰ připomínky', '🔎 hledání volna']),
    agentStep('lexa', '📚', 'Lexa – rešerše', 'Lexa umí cokoli dohledat na webu a výsledek vám sepíše na přehledný plakátek. Ideální na plánování výletu, srovnání nebo rychlý přehled tématu.', ['🔎 hledá na webu', '📜 plakátek s výsledky']),
    agentStep('kasa', '💰', 'Kasa – peníze a faktury', 'Kasa vede osobní i firemní účet, faktury vydané i přijaté a hlídá splatnost. Když zákazník nezaplatí, připraví upomínku. Ukáže měsíční přehled s grafy a pohlídá předplatná.', ['💳 dva účty', '🧾 faktury a upomínky', '📊 měsíční grafy', '🔁 předplatná'], undefined, { kind: 'greet', who: 'kasa' }),
    agentStep('bit', '🛠️', 'Bit – údržba a dílna', 'Bit hlídá, že všechno běží, a vede seznam nápadů. A má dílnu: řeknete mu, co opravit nebo přidat, a Claude Code to naprogramuje. Vy jen zkontrolujete a kliknete Nasadit.', ['🔧 stav městečka', '💡 nápady', '🛠️ dílna s Claude Code']),
    agentStep('klik', '▶️', 'Klik – spouštěč', 'Klik otevírá weby a aplikace. Stačí říct „pusť lofi na YouTube“ nebo „najdi Kabát na Spotify“ – a hned to hraje.', ['▶️ YouTube, Spotify', '⭐ oblíbené dlaždice']),
    agentStep('archivar', '🗂️', 'Archivář – dokumenty', 'Archivář zná dokumenty na vašem počítači – smlouvy, faktury, PDF i Word. Najde je, přečte a shrne. A ohlásí, když něčemu brzy končí platnost.', ['🔎 hledá v obsahu', '📄 shrne dokument', '⏳ hlídá platnost']),
    {
      id: 'zivot',
      icon: '🤖',
      kicker: 'Život v městečku',
      title: 'Roboti si tu žijí',
      text: 'Každý robot má potřeby – energii, hlad, společnost a zábavu. Podle nich ráno zajde na kafe, navštíví kamaráda, posedí v parku nebo krmí kachny. V noci spí. Když se potkají, pozdraví se a kamarádí. Klikněte na robota a zamává vám.',
      say: 'Každý robot tu má své potřeby. Energii, hlad, společnost a zábavu. Podle nich si ráno zajde na kafe, navštíví kamaráda, posedí v parku, nebo krmí kachny. V noci spí. Když se potkají, pozdraví se a kamarádí. A když na robota kliknete, zamává vám.',
      shot: { target: [0, 0.5, 0], cam: [13, 10, 13], orbit: 0.06 },
      color: '#7dff6a',
      tips: ['👋 klik na robota = pozdrav', '🫶 kamarádství', '😴 v noci spí'],
      action: { kind: 'greet', who: 'echo' },
    },
    {
      id: 'namesti',
      icon: '☕',
      kicker: 'Náměstí',
      title: 'Stánky a burza',
      text: 'Na náměstí jsou stánky: kavárna, pekárna, ovoce a zmrzlina. Klikněte na stánek a nejbližší volný robot vám koupí kafe a donese ho na stůl do radnice. Na burzovní tabuli sledujete zlato, Amundi a NVIDIA.',
      shot: plazaShot(STALLS[0].pos, 6, 4.5),
      color: '#ffb86b',
      tips: ['☕ klik na stánek = kafe pro šéfa', '📈 burzovní tabule'],
    },
    {
      id: 'burza',
      icon: '📈',
      kicker: 'Náměstí',
      title: 'Burzovní tabule',
      text: 'Tabule ukazuje aktuální ceny a vývoj za měsíc. Klikněte na ni a otevře se podrobný přehled s grafy.',
      shot: plazaShot(board, 6, 3.6, 1.8),
      color: '#5b8def',
    },
    {
      id: 'kasna',
      icon: '⛲',
      kicker: 'Místo setkání',
      title: 'Kašna – v adventu vánoční strom',
      text: 'Tady se roboti večer scházejí. Klikněte na kašnu – nebo v adventu na strom – a splní se přání. Přes menu se tu dá uspořádat i oslava.',
      shot: plazaShot(SOCIAL_CENTER, 10, 6.5, 2.4),
      color: '#ff8af0',
      action: { kind: 'wish' },
    },
    {
      id: 'park',
      icon: '🦆',
      kicker: 'Park',
      title: 'Park a rybník',
      text: 'Za náměstím je park s okružní cestou, lavičkami a rybníkem. Počasí je skutečné z Lipníka – prší, sněží, v mrazu rybník zamrzne. Slunce jde podle opravdového času. Klikněte na rybník a připlavou kachny.',
      say: 'Za náměstím je park s okružní cestou, lavičkami a rybníkem. Počasí je tu skutečné, přímo z Lipníka. Když prší, roboti chodí s deštníky. V mrazu rybník zamrzne. A slunce jde podle opravdového času. Klikněte na rybník a připlavou kachny.',
      shot: { target: [POND.center[0], 0.3, POND.center[1]], cam: [pondCam[0], 7, pondCam[1]], orbit: 0.04 },
      color: '#3f9e52',
      tips: ['🌦️ skutečné počasí', '🌅 slunce podle času', '🦆 klik na rybník'],
      action: { kind: 'ducks' },
    },
    {
      id: 'ovladani',
      icon: '🧭',
      kicker: 'Ovládání',
      title: 'Horní lišta',
      text: 'Nahoře najdete roboty – klik otevře jejich panel. Lupa hledá napříč městečkem, i zkratkou Ctrl+K. Zvoneček ukazuje upozornění, která chodí i na Telegram. Tři tečky skrývají poradu, oslavu a přepínač dne a noci.',
      say: 'Nahoře najdete všechny roboty. Kliknutím otevřete jejich panel. Lupa hledá napříč celým městečkem, i zkratkou Control K. Zvoneček ukazuje upozornění, která vám chodí i na Telegram. A tři tečky skrývají poradu, oslavu a přepínač dne a noci.',
      shot: { target: [0, 0, 0], cam: [-22, 24, 26], orbit: 0.05 },
      color: '#5ee7ff',
      tips: ['🔍 Ctrl+K hledání', '🔔 upozornění + Telegram', '⋯ porada, oslava, den/noc', 'J = Jarvis'],
      highlight: ['.dock', '.hud-search', '.notif-bell', '.more'],
    },
    {
      id: 'konec',
      icon: '🎉',
      kicker: 'A to je vše',
      title: 'Příjemné užívání!',
      text: 'To je OndiVerse. Kdykoli budete něco potřebovat, napište mi nebo klikněte na Jarvise. A teď – malá oslava na rozloučenou.',
      say: 'A to je OndiVerse. Kdykoli budete něco potřebovat, napište mi, nebo klikněte na Jarvise. A teď, malá oslava na rozloučenou.',
      shot: plazaShot(SOCIAL_CENTER, 9, 7, 1.2),
      color: '#ffd24d',
      hero: true,
      action: { kind: 'party' },
    },
  ];
}

const MUTE_KEY = 'prohlidka-ztlumeno';

/** Titulek, kde se rozsvěcují vyslovená slova. */
function Karaoke({ text, progress }: { text: string; progress: number }) {
  const words = text.split(/(\s+)/);
  const upto = Math.round(progress * text.length);
  let pos = 0;
  return (
    <>
      {words.map((w, i) => {
        const start = pos;
        pos += w.length;
        return (
          <span key={i} className={start < upto ? 'said' : 'unsaid'}>
            {w}
          </span>
        );
      })}
    </>
  );
}

/** Zářící rámečky kolem ovládacích prvků na liště. */
function Spotlights({ selectors }: { selectors: string[] }) {
  const [rects, setRects] = useState<DOMRect[]>([]);
  useEffect(() => {
    const measure = () => setRects(selectors.flatMap((s) => [...document.querySelectorAll(s)].map((e) => e.getBoundingClientRect())).filter((r) => r.width > 0));
    measure();
    const t = setInterval(measure, 400);
    return () => clearInterval(t);
  }, [selectors]);
  return (
    <>
      {rects.map((r, i) => (
        <div key={i} className="tour-spot" style={{ left: r.left - 6, top: r.top - 6, width: r.width + 12, height: r.height + 12, animationDelay: `${i * 0.25}s` }} />
      ))}
    </>
  );
}

export function Tour({ onClose, onShot, onAction }: { onClose: () => void; onShot: (s: TourShot | null) => void; onAction: (a: TourAction) => void }) {
  const steps = useMemo(buildSteps, []);
  const [i, setI] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [muted, setMuted] = useState(() => {
    try {
      return localStorage.getItem(MUTE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [progress, setProgress] = useState(0);
  const [ready, setReady] = useState(false);
  const speaker = useRef(new Speaker()).current;
  const run = useRef(0);
  const step = steps[i];

  // Jarvisův hlas (stejný jako v nastavení Jarvise)
  useEffect(() => {
    let alive = true;
    void loadVoices().then((vs) => {
      if (!alive) return;
      const s = loadSettings();
      speaker.voice = pickVoice(vs, s.voiceURI);
      speaker.fallback = localFallback(vs);
      speaker.rate = s.rate;
      setReady(true);
    });
    return () => {
      alive = false;
      speaker.cancel();
    };
  }, [speaker]);

  useEffect(() => {
    speaker.muted = muted;
    try {
      localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
    } catch {
      // nevadí
    }
  }, [muted, speaker]);

  const close = useCallback(() => {
    run.current++;
    speaker.cancel();
    onShot(null);
    onClose();
  }, [onClose, onShot, speaker]);

  // každé zastavení: kamera přeletí, ukázka, komentář, pak další
  useEffect(() => {
    if (!ready) return;
    const id = ++run.current;
    speaker.cancel();
    setProgress(0);
    onShot(step.shot);
    const actionTimer = step.action ? setTimeout(() => id === run.current && onAction(step.action!), 1800) : null;
    if (!playing)
      return () => {
        if (actionTimer) clearTimeout(actionTimer);
      };
    const start = setTimeout(async () => {
      if (id !== run.current) return;
      await speaker.say(step.say ?? step.text, (f) => id === run.current && setProgress(f));
      if (id !== run.current) return;
      setProgress(1);
      // chvilka na rozhlédnutí, pak dál
      setTimeout(() => {
        if (id !== run.current) return;
        if (i < steps.length - 1) setI(i + 1);
        else setPlaying(false);
      }, step.hero ? 2400 : 1600);
    }, 1300);
    return () => {
      clearTimeout(start);
      if (actionTimer) clearTimeout(actionTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [i, playing, ready]);

  // klávesy: ← → mezerník Esc
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
      } else if (e.key === 'ArrowRight') setI((n) => Math.min(steps.length - 1, n + 1));
      else if (e.key === 'ArrowLeft') setI((n) => Math.max(0, n - 1));
      else if (e.code === 'Space') {
        e.preventDefault();
        setPlaying((p) => !p);
      } else return;
      e.stopPropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [close, steps.length]);

  return (
    <div className="tour" role="dialog" aria-label="Prohlídka městečka" style={{ ['--tour' as string]: step.color }}>
      <div className="tour-vignette" aria-hidden />
      {step.highlight && <Spotlights selectors={step.highlight} />}
      {step.hero && (
        <div className="tour-hero" key={step.id} aria-hidden>
          <span className="tour-hero-icon">{step.icon}</span>
          <h2>{step.title}</h2>
          <div className="tour-hero-line" />
        </div>
      )}
      <section className="tour-card" key={`card-${step.id}`} aria-live="polite">
        <header>
          <span className="tour-kicker">
            <i />
            {step.kicker}
          </span>
          <span className="tour-count">
            {i + 1} / {steps.length}
          </span>
        </header>
        <h3>
          <span className="tour-icon">{step.icon}</span>
          {step.title}
        </h3>
        <p className="tour-text">
          {/* rozsvěcení slov podle toho, kolik už Jarvis řekl (u odlišného mluveného textu přibližně) */}
          <Karaoke text={step.text} progress={progress} />
        </p>
        {step.tips && (
          <div className="tour-tips">
            {step.tips.map((t, k) => (
              <span key={t} style={{ animationDelay: `${0.4 + k * 0.12}s` }}>
                {t}
              </span>
            ))}
          </div>
        )}
        <div className="tour-bar" aria-hidden>
          <span style={{ width: `${Math.round(progress * 100)}%` }} />
        </div>
        <footer>
          <div className="tour-dots" aria-label="Zastavení">
            {steps.map((s, k) => (
              <button key={s.id} className={k === i ? 'on' : k < i ? 'done' : ''} onClick={() => setI(k)} title={s.title} aria-label={s.title} />
            ))}
          </div>
          <div className="tour-controls">
            <button onClick={() => setI((n) => Math.max(0, n - 1))} disabled={i === 0} title="Zpět (←)" aria-label="Zpět">
              ⏮
            </button>
            <button className="tour-play" onClick={() => setPlaying((p) => !p)} title={playing ? 'Pozastavit (mezerník)' : 'Pokračovat (mezerník)'} aria-label={playing ? 'Pozastavit' : 'Pokračovat'}>
              {playing ? '⏸' : '▶'}
            </button>
            <button onClick={() => setI((n) => Math.min(steps.length - 1, n + 1))} disabled={i === steps.length - 1} title="Další (→)" aria-label="Další">
              ⏭
            </button>
            <button onClick={() => setMuted((m) => !m)} title={muted ? 'Zapnout Jarvisův hlas' : 'Ztlumit Jarvise'} aria-label={muted ? 'Zapnout hlas' : 'Ztlumit'}>
              {muted ? '🔇' : '🔊'}
            </button>
            <button className="tour-close" onClick={close} title="Ukončit prohlídku (Esc)">
              {i === steps.length - 1 && !playing ? '✓ Hotovo' : '✕ Konec'}
            </button>
          </div>
        </footer>
      </section>
    </div>
  );
}
