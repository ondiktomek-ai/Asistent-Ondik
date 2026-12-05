import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  fetchTrh,
  type Trh,
  fetchBitStatus,
  fetchTeam,
  startUpdate,
  onServerPc,
  fetchUsage,
  type SpendSummary,
  type TeamTask,
  fetchDigest,
  fetchResearchPoster,
  fetchResearchPosters,
  fetchStatus,
  fetchKasa,
  fetchPostaStav,
  fetchUpozorneni,
  type UpozorneniStav,
  type KasaState,
  type PostaStav,
  startGoogleAuth,
  prepareBriefing,
  type BitAlert,
  type BitReport,
  type Digest,
  type ResearchPoster,
  type ServerStatus,
} from './api';
import { useNewsroom } from './hooks/useNewsroom';
import { useReminders } from './hooks/useReminders';
import { NewsBar } from './components/NewsBar';
import { InfoPanel, type TownItem } from './components/InfoPanel';
import type { JarvisPhase } from './jarvis/JarvisOverlay';
import { loadAutopilot, takeMorningBriefing, takeMorningPrep, takeStartGreeting } from './jarvis/autopilot';
import { Speaker, loadSettings as loadVoiceSettings, loadVoices, localFallback, pickVoice } from './jarvis/speech';
import { AGENT_BY_ID } from './world/agents';
import { isVacantId } from './world/layout';
import { World3D } from './world3d/World3D';
import { AgentPanel } from './components/AgentPanel';
import { NotifCenter } from './components/NotifCenter';
import { AgentDock, MoreMenu } from './components/Hud';
import { Hledani } from './components/Hledani';
import type { HledaniNalez, Zprava } from './api';
import type { TourAction, TourShot } from './components/Tour';
import { useClock, type LightMode } from './hooks/useClock';

// větší kusy se načtou až ve chvíli, kdy jsou potřeba (rychlejší start, hlavně na telefonu)
const JarvisOverlay = lazy(() => import('./jarvis/JarvisOverlay').then((m) => ({ default: m.JarvisOverlay })));
const Tour = lazy(() => import('./components/Tour').then((m) => ({ default: m.Tour })));
const ResearchPosterView = lazy(() => import('./components/ResearchPosterView').then((m) => ({ default: m.ResearchPosterView })));
const DigestPoster = lazy(() => import('./components/DigestPoster').then((m) => ({ default: m.DigestPoster })));
const MarketView = lazy(() => import('./components/Market').then((m) => ({ default: m.MarketView })));

/** Úzká obrazovka (telefon) – jiné rozvržení a méně vyskakování. */
const narrow = () => window.matchMedia('(max-width: 900px)').matches;

export default function App() {
  const time = useClock();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [lightMode, setLightMode] = useState<LightMode>('auto');
  const [status, setStatus] = useState<ServerStatus | null>(null);
  const [busy, setBusy] = useState<Set<string>>(() => new Set());
  const refreshStatus = useCallback(() => {
    void fetchStatus().then(setStatus);
  }, []);
  useEffect(refreshStatus, [refreshStatus]);
  const [fullscreen, setFullscreen] = useState(false);
  useEffect(() => {
    const onChange = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);
  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.().catch(() => {});
  };
  const setAgentBusy = useCallback((agentId: string, isBusy: boolean) => {
    setBusy((prev) => {
      const next = new Set(prev);
      if (isBusy) next.add(agentId);
      else next.delete(agentId);
      return next;
    });
  }, []);
  const selected = selectedId ? (AGENT_BY_ID[selectedId] ?? null) : null;

  // --- Porada na radnici ---
  const [meetingId, setMeetingId] = useState(0);
  const [meetingActive, setMeetingActive] = useState(false);
  const [partyId, setPartyId] = useState(0);
  const [partyActive, setPartyActive] = useState(false);
  const startParty = () => {
    if (partyActive || meetingActive) return;
    setPartyActive(true);
    setPartyId((n) => n + 1);
  };
  const endParty = useCallback(() => setPartyActive(false), []);

  // --- 🎬 prohlídka městečka ---
  const [tourOpen, setTourOpen] = useState(false);
  const [tourShot, setTourShot] = useState<TourShot | null>(null);
  const [tourAction, setTourAction] = useState<(TourAction & { n: number }) | null>(null);
  const onTourAction = useCallback((a: TourAction) => {
    if (a.kind === 'party') {
      setPartyActive((on) => {
        if (!on) setPartyId((n) => n + 1);
        return true;
      });
      return;
    }
    setTourAction((prev) => ({ ...a, n: (prev?.n ?? 0) + 1 }));
  }, []);
  const closeTour = useCallback(() => {
    setTourOpen(false);
    setTourShot(null);
  }, []);
  const startMeeting = () => {
    if (meetingActive) return;
    setSelectedId(null);
    setMeetingActive(true);
    setMeetingId((n) => n + 1);
  };
  const endMeeting = useCallback(() => setMeetingActive(false), []);

  // --- Jarvis: hlasové hlášení a rozhovor ---
  const [jarvisOpen, setJarvisOpen] = useState(false);
  const [jarvisState, setJarvisState] = useState<{ phase: JarvisPhase; label?: string } | null>(null);
  const onJarvisPhase = useCallback((phase: JarvisPhase | null, label?: string) => setJarvisState(phase ? { phase, label } : null), []);
  const [jarvisAuto, setJarvisAuto] = useState(false);
  const openJarvis = useCallback((auto = false) => {
    setSelectedId(null);
    setJarvisAuto(auto);
    setJarvisOpen(true);
  }, []);
  // rychlé zadání úkolu odkudkoli (informační panel) → Ondik
  const [command, setCommand] = useState<{ id: number; text: string } | null>(null);
  const sendCommand = useCallback((text: string) => {
    setSelectedId('ondik');
    setCommand({ id: Date.now(), text });
  }, []);

  // --- Echo: zprávy, počasí, plakátky ---
  const serverOnline = !!status && (!status.authRequired || status.authorized);
  const newsroom = useNewsroom(serverOnline);
  // --- Tým: kdo komu zadal úkol, útrata ---
  const [teamActive, setTeamActive] = useState<TeamTask[]>([]);
  const [spend, setSpend] = useState<SpendSummary | null>(null);
  const anyBusy = busy.size > 0 || teamActive.length > 0;
  useEffect(() => {
    if (!serverOnline) return;
    // rychleji, když někdo pracuje (ať je vidět, kdo komu zadal úkol)
    const load = () =>
      fetchTeam()
        .then((r) => setTeamActive(r.active))
        .catch(() => {});
    load();
    const t = setInterval(load, anyBusy ? 2500 : 15_000);
    return () => clearInterval(t);
  }, [serverOnline, anyBusy]);
  useEffect(() => {
    if (!serverOnline) return;
    const load = () =>
      fetchUsage()
        .then(setSpend)
        .catch(() => {});
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [serverOnline, busy.size, teamActive.length]);

  const allBusy = useMemo(() => {
    const s = new Set(busy);
    if (newsroom.digests?.generating) s.add('echo');
    teamActive.forEach((t) => s.add(t.to));
    if (jarvisState?.label) s.add('ondik');
    return s;
  }, [busy, newsroom.digests?.generating, teamActive, jarvisState]);
  // co agent právě dělá v chatu (např. „Dívám se do kalendáře…“) – ukáže se v bublině nad robotem
  const [activity, setActivity] = useState<Record<string, string>>({});
  const onActivity = useCallback((agentId: string, label: string | null) => {
    setActivity((prev) => {
      const next = { ...prev };
      if (label) next[agentId] = label;
      else delete next[agentId];
      return next;
    });
  }, []);
  const busyLabels = useMemo<Record<string, string>>(() => {
    const labels: Record<string, string> = { ...activity };
    if (newsroom.digests?.generating) labels.echo = '📰 Píšu plakátek…';
    for (const t of teamActive) labels[t.to] ??= `🤝 Úkol od: ${AGENT_BY_ID[t.from]?.name ?? t.from}`;
    if (jarvisState?.label) labels.ondik ??= jarvisState.label;
    return labels;
  }, [activity, newsroom.digests?.generating, teamActive, jarvisState]);

  // --- Chronos: návrat z přihlášení Googlu (?kalendar=ok / chyba) ---
  const [calendarNotice, setCalendarNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [initialTab, setInitialTab] = useState<string | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const k = params.get('kalendar');
    if (!k) return;
    setCalendarNotice(
      k === 'ok'
        ? { ok: true, text: '✓ Google Kalendář je propojený. Chronos teď vidí tvůj kalendář – zkus mu napsat „Co mám zítra?“.' }
        : { ok: false, text: params.get('zprava') ?? 'Propojení s Googlem se nepovedlo.' },
    );
    setInitialTab('kalendar');
    setSelectedId('chronos');
    window.history.replaceState(null, '', window.location.pathname);
  }, []);

  useEffect(() => {
    if (selectedId !== 'chronos' && initialTab) {
      setInitialTab(null);
      setCalendarNotice(null);
    }
  }, [selectedId, initialTab]);

  // --- Pošťák: návrat z přihlášení Googlu / Microsoftu (?posta=ok / chyba) ---
  const [postaNotice, setPostaNotice] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const k = params.get('posta');
    if (!k) return;
    setPostaNotice(k === 'ok' ? { ok: true, text: '✓ Schránka je propojená. Pošťák teď vidí tvoji poštu.' } : { ok: false, text: params.get('zprava') ?? 'Propojení se nepovedlo.' });
    setSelectedId('postak');
    window.history.replaceState(null, '', window.location.pathname);
  }, []);
  useEffect(() => {
    if (selectedId !== 'postak') setPostaNotice(null);
  }, [selectedId]);

  // --- Bit: upozornění (např. přihlášení ke Googlu) ---
  const [bitAlerts, setBitAlerts] = useState<BitAlert[]>([]);
  const [bitReport, setBitReport] = useState<BitReport | null>(null);
  const [snoozed, setSnoozed] = useState<Record<string, number>>(() => {
    try {
      return JSON.parse(localStorage.getItem('bit-odlozeno') ?? '{}') as Record<string, number>;
    } catch {
      return {};
    }
  });
  useEffect(() => {
    if (!serverOnline) return;
    const load = () =>
      fetchBitStatus()
        .then((r) => {
          setBitAlerts(r.alerts);
          setBitReport(r);
        })
        .catch(() => {});
    load();
    const t = setInterval(load, 5 * 60_000);
    return () => clearInterval(t);
  }, [serverOnline, calendarNotice]);
  const visibleAlerts = bitAlerts.filter((a) => !(snoozed[a.id] > Date.now()));
  const snooze = (id: string) => {
    const next = { ...snoozed, [id]: Date.now() + 6 * 3600_000 };
    setSnoozed(next);
    try {
      localStorage.setItem('bit-odlozeno', JSON.stringify(next));
    } catch {
      // nevadí
    }
  };
  const googleLogin = useCallback(() => {
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);
    const openPanel = () => {
      setInitialTab('kalendar');
      setSelectedId('chronos');
    };
    if (!local) return openPanel();
    startGoogleAuth()
      .then(({ url }) => {
        window.location.href = url;
      })
      .catch(openPanel);
  }, []);
  // --- Kasa: zůstatky a faktury (bublina v informačním panelu, hlídání splatností) ---
  const [kasa, setKasa] = useState<KasaState | null>(null);
  const reloadKasa = useCallback(
    () =>
      fetchKasa()
        .then(setKasa)
        .catch(() => {}),
    [],
  );
  const kasaBusy = busy.has('kasa') || teamActive.some((t) => t.to === 'kasa');
  useEffect(() => {
    if (!serverOnline) return;
    void reloadKasa();
    const t = setInterval(() => void reloadKasa(), 60_000);
    return () => clearInterval(t);
    // po rozhovoru s Kasou (mohla něco zapsat) načíst znovu
  }, [serverOnline, reloadKasa, kasaBusy]);
  // tlačítko v 🔔 (zaplaceno, zapsat platbu…) změnilo kasu → hned načíst
  useEffect(() => {
    const f = () => void reloadKasa();
    window.addEventListener('kasa-zmena', f);
    return () => window.removeEventListener('kasa-zmena', f);
  }, [reloadKasa]);
  const kasaAlerts = useMemo(() => {
    if (!kasa) return [];
    const out: { id: string; text: string; detail: string }[] = [];
    // vydané: zákazník nezaplatil; přijaté: máš zaplatit (hlídáme i „brzy“ – do 3 dnů)
    const overdue = kasa.faktury.filter((f) => f.smer === 'vydana' && f.hlidani === 'po_splatnosti');
    const dueToday = kasa.faktury.filter((f) => f.smer === 'vydana' && f.hlidani === 'dnes');
    const toPay = kasa.faktury.filter((f) => f.smer === 'prijata' && ['po_splatnosti', 'dnes', 'brzy'].includes(f.hlidani));
    if (toPay.length) {
      const late = toPay.filter((f) => f.hlidani === 'po_splatnosti').length;
      const first = toPay[0];
      out.push({
        id: `kasa-zaplatit-${kasa.dnes}-${toPay.map((f) => f.id).join('-')}`,
        text: toPay.length === 1 ? `Zaplatit: ${first.zakaznik}` : `Zaplatit ${toPay.length} faktury`,
        detail:
          toPay.length === 1
            ? `${first.castka.toLocaleString('cs-CZ')} ${first.mena === 'CZK' ? 'Kč' : first.mena} · ${first.hlidani === 'po_splatnosti' ? `${-(first.dni ?? 0)} dní po splatnosti` : first.hlidani === 'dnes' ? 'splatná dnes' : `splatná za ${first.dni} dny`}`
            : late
              ? `${late}× po splatnosti – klikni pro přehled`
              : 'Splatné do 3 dnů – klikni pro přehled',
      });
    }
    if (overdue.length)
      out.push({
        // nová faktura po splatnosti = nové upozornění (i když staré bylo odložené)
        id: `kasa-po-${overdue.map((f) => f.id).join('-')}`,
        text: overdue.length === 1 ? `Faktura po splatnosti: ${overdue[0].zakaznik}` : `${overdue.length} faktury po splatnosti`,
        detail: overdue.length === 1 ? `${overdue[0].castka.toLocaleString('cs-CZ')} ${overdue[0].mena === 'CZK' ? 'Kč' : overdue[0].mena} · ${-(overdue[0].dni ?? 0)} dní po splatnosti` : `${kasa.hlidani.poSplatnostiCastka.toLocaleString('cs-CZ')} Kč – klikni pro přehled`,
      });
    if (dueToday.length)
      out.push({
        id: `kasa-dnes-${kasa.dnes}-${dueToday.map((f) => f.id).join('-')}`,
        text: dueToday.length === 1 ? `Dnes je splatná faktura: ${dueToday[0].zakaznik}` : `Dnes jsou splatné ${dueToday.length} faktury`,
        detail: 'Klikni pro přehled faktur',
      });
    return out;
  }, [kasa]);
  const visibleKasaAlerts = kasaAlerts.filter((a) => !(snoozed[a.id] > Date.now()));

  // --- Upozornění (🔔 v horní liště) ---
  const [upozorneni, setUpozorneni] = useState<UpozorneniStav | null>(null);
  const reloadUpozorneni = useCallback(
    () =>
      fetchUpozorneni()
        .then(setUpozorneni)
        .catch(() => {}),
    [],
  );
  useEffect(() => {
    if (!serverOnline) return;
    void reloadUpozorneni();
    const t = setInterval(() => void reloadUpozorneni(), 60_000);
    return () => clearInterval(t);
  }, [serverOnline, reloadUpozorneni]);

  // --- Pošťák: nepřečtená pošta a odpovědi k odeslání (bublina nad robotem) ---
  const [posta, setPosta] = useState<PostaStav | null>(null);
  const reloadPosta = useCallback(
    () =>
      fetchPostaStav()
        .then(setPosta)
        .catch(() => {}),
    [],
  );
  const postakBusy = busy.has('postak') || teamActive.some((t) => t.to === 'postak');
  useEffect(() => {
    if (!serverOnline) return;
    void reloadPosta();
    const t = setInterval(() => void reloadPosta(), 5 * 60_000);
    return () => clearInterval(t);
  }, [serverOnline, reloadPosta, postakBusy]);

  const robotNotes = useMemo(() => {
    const notes: Record<string, string> = {};
    if (bitAlerts.length) notes.bit = bitAlerts[0].text;
    if (kasaAlerts.length) notes.kasa = kasaAlerts[0].text;
    else if (kasa?.keKontrole.length) notes.kasa = `🧾 ${kasa.keKontrole.length}× faktura ke kontrole`;
    // nad Pošťákem jen to podstatné: odpovědi k odeslání a pošta, na kterou bys měl reagovat (ne reklamy)
    if (posta?.odpovedi) notes.postak = `📤 ${posta.odpovedi}× čeká na odeslání`;
    else if (posta?.mega) notes.postak = `🔴 ${posta.mega}× bys měl odepsat`;
    return notes;
  }, [bitAlerts, kasaAlerts, kasa?.keKontrole.length, posta?.odpovedi, posta?.mega]);

  // --- Chronos: připomínky 10 minut před událostí ---
  const { reminders, dismiss, events } = useReminders(serverOnline && !!status?.google?.connected);

  // --- Aktualizace: spouštěč stáhne novou verzi, server se restartuje a stránka se sama obnoví ---
  const [updating, setUpdating] = useState<string | null>(null);
  const runUpdate = useCallback(() => {
    const before = status?.version ?? null;
    setUpdating('Stahuji novou verzi z GitHubu…');
    startUpdate()
      .then(() => {
        const started = Date.now();
        let wasDown = false;
        const t = setInterval(() => {
          void fetchStatus().then((st) => {
            if (!st) {
              wasDown = true;
              setUpdating('Sestavuji a restartuji městečko… (může to trvat pár minut)');
              return;
            }
            if ((st.version && st.version !== before) || (wasDown && st.version)) {
              clearInterval(t);
              setUpdating('Hotovo – načítám novou verzi…');
              setTimeout(() => window.location.reload(), 800);
            } else if (Date.now() - started > 10 * 60_000) {
              clearInterval(t);
              setUpdating(null);
            }
          });
        }, 3000);
      })
      .catch((err: unknown) => {
        setUpdating(null);
        alert(err instanceof Error ? err.message : 'Aktualizace se nepodařila.');
      });
  }, [status?.version]);

  // --- Autopilot: Jarvis sám pozdraví po spuštění a ráno přednese hlášení ---
  const jarvisOpenRef = useRef(jarvisOpen);
  jarvisOpenRef.current = jarvisOpen;
  const ready = serverOnline && !!status?.ready;
  useEffect(() => {
    // jen na počítači s městečkem – na telefonu by Jarvis vyskakoval při každém otevření
    if (!ready || !onServerPc()) return;
    // chvilku počkáme, ať se městečko načte
    const first = setTimeout(() => {
      if (!jarvisOpenRef.current && takeStartGreeting()) openJarvis(true);
    }, 2500);
    const t = setInterval(() => {
      // pár minut předem si Jarvis hlášení připraví, ať pak začne mluvit hned
      const naCas = takeMorningPrep();
      if (naCas) void prepareBriefing(naCas).catch(() => {});
      if (!jarvisOpenRef.current && takeMorningBriefing()) openJarvis(true);
    }, 30_000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [ready, openJarvis]);

  // připomínky z kalendáře Jarvis řekne nahlas
  const reminderVoice = useRef<Speaker | null>(null);
  const spoken = useRef(new Set<string>());
  useEffect(() => {
    const fresh = reminders.filter((r) => !spoken.current.has(r.id + r.start));
    if (!fresh.length) return;
    fresh.forEach((r) => spoken.current.add(r.id + r.start));
    if (!loadAutopilot().speakReminders || jarvisOpenRef.current) return;
    void (async () => {
      const sp = (reminderVoice.current ??= new Speaker());
      const vs = loadVoiceSettings();
      const all = await loadVoices();
      sp.voice = pickVoice(all, vs.voiceURI);
      sp.fallback = localFallback(all);
      sp.rate = vs.rate;
      for (const r of fresh) await sp.say(`Pane, za ${r.minutes} ${r.minutes === 1 ? 'minutu' : r.minutes < 5 ? 'minuty' : 'minut'} vás čeká ${r.summary}.`);
    })();
  }, [reminders]);

  // --- Lexa: plakátky z rešerší ---
  const [research, setResearch] = useState<ResearchPoster | null>(null);
  const [researchRefresh, setResearchRefresh] = useState(0);
  const [lastResearch, setLastResearch] = useState<{ id: string; title: string } | null>(null);
  useEffect(() => {
    if (!serverOnline) return;
    fetchResearchPosters()
      .then((r) => setLastResearch(r.posters[0] ? { id: r.posters[0].id, title: r.posters[0].title } : null))
      .catch(() => {});
  }, [serverOnline, researchRefresh]);
  // Lexa nebo Ondik mohli v chatu plakátek smazat – po jejich odpovědi seznam obnovíme
  const posterAgentBusy = busy.has('lexa') || busy.has('ondik');
  const wasPosterAgentBusy = useRef(false);
  useEffect(() => {
    if (wasPosterAgentBusy.current && !posterAgentBusy) setResearchRefresh((n) => n + 1);
    wasPosterAgentBusy.current = posterAgentBusy;
  }, [posterAgentBusy]);
  const openResearch = useCallback((id: string) => {
    void fetchResearchPoster(id)
      .then((p) => {
        setResearch(p);
        setResearchRefresh((n) => n + 1);
      })
      .catch(() => {});
  }, []);

  // --- co se děje v městečku (pro informační panel) ---
  const [town, setTown] = useState<TownItem[]>([]);

  // --- Burzovní tabule: zlato, Amundi S&P 500, NVIDIA (obnova po 10 min) ---
  const [trh, setTrh] = useState<Trh | null>(null);
  const [marketOpen, setMarketOpen] = useState(false);
  useEffect(() => {
    if (!serverOnline) return;
    const load = () =>
      fetchTrh()
        .then(setTrh)
        .catch(() => {});
    load();
    const t = setInterval(load, 10 * 60_000);
    return () => clearInterval(t);
  }, [serverOnline]);

  // živé údaje pro Jarvisův HUD
  const jarvisTelemetry = useMemo(() => {
    const w = newsroom.weather;
    const dnes = new Date().toLocaleDateString('sv-SE');
    const dalsi = events.find((e) => !e.allDay && e.start.slice(0, 10) === dnes && Date.parse(e.end) > Date.now());
    return {
      pocasi: w ? { temp: w.current.temp, text: w.current.text, icon: w.current.icon, min: w.daily[0]?.min, max: w.daily[0]?.max } : null,
      kasa: kasa?.ucty?.length ? { zustatek: kasa.ucty[0].zustatek, alert: kasaAlerts[0]?.text ?? null } : null,
      kalendar: { propojeny: !!status?.google?.connected, dalsi: dalsi ? `${dalsi.start.slice(11, 16)} · ${dalsi.summary}` : null },
      posta: posta ? { mega: posta.mega ?? 0, odpovedi: posta.odpovedi ?? 0 } : null,
      trh: (trh?.tituly ?? []).map((x) => ({ nazev: x.nazev, zmena: x.zmenaDen })),
      system: bitAlerts.length ? { ok: false, text: bitAlerts[0].text } : { ok: true, text: 'vše běží' },
    };
  }, [newsroom.weather, events, kasa, kasaAlerts, status?.google?.connected, posta, trh, bitAlerts]);

  // co můžou roboti v městečku říct se skutečnými daty (po kliknutí nebo v rozhovoru)
  const robotTopics = useMemo(() => {
    const t: Record<string, string[]> = {};
    const add = (id: string, line: string | null | undefined) => {
      if (line) (t[id] ??= []).push(line);
    };
    const w = newsroom.weather?.current;
    const pocasi = w ? `Venku je ${Math.round(w.temp)} °C, ${w.text.toLowerCase()}. ${w.icon}` : null;
    const zprava = newsroom.feed?.items?.[0];
    add('echo', zprava ? `Slyšeli jste? ${zprava.title.length > 70 ? `${zprava.title.slice(0, 68)}…` : zprava.title}` : null);
    add('echo', pocasi);
    for (const id of ['ondik', 'klik', 'lexa']) add(id, pocasi);
    if (kasaAlerts.length) add('kasa', `Šéfe, ${kasaAlerts[0].text.charAt(0).toLowerCase()}${kasaAlerts[0].text.slice(1)} 💰`);
    if (kasa?.ucty?.length) add('kasa', `Na osobním účtu máte ${Math.round(kasa.ucty[0].zustatek).toLocaleString('cs-CZ')} Kč. 💰`);
    if (posta?.mega) add('postak', `Šéfe, ${posta.mega}× byste měl odepsat. ✉️`);
    else if (posta) add('postak', 'Pošta je vyřízená, nic hořícího. ✉️');
    const dnes = new Date().toLocaleDateString('sv-SE');
    const dalsi = events.find((e) => !e.allDay && e.start.slice(0, 10) === dnes && Date.parse(e.start) > Date.now());
    if (dalsi) add('chronos', `V ${dalsi.start.slice(11, 16)} máte ${dalsi.summary}. 📅`);
    else if (events.length) add('chronos', 'Dnes už vás nic nečeká. 📅');
    if (bitAlerts.length) add('bit', `${bitAlerts[0].text} 🔧`);
    else add('bit', 'Všechny systémy běží. 💻');
    if (trh?.tituly?.length) {
      const z = trh.tituly.find((x) => x.id === 'zlato');
      if (z) add('kasa', `Zlato je na ${z.cena.toLocaleString('cs-CZ')} ${z.mena}. 🪙`);
    }
    return t;
  }, [newsroom.weather, newsroom.feed, kasaAlerts, kasa, posta, events, bitAlerts, trh]);

  // --- telefon: přehled (Kasa, trh, dnes…) jako vysouvací list ---
  const [infoOpen, setInfoOpen] = useState(false);
  const openAgent = useCallback((id: string | null) => {
    setInfoOpen(false);
    setSelectedId(id);
  }, []);
  // --- 🔍 hledání napříč městečkem (Ctrl+K, „/“) ---
  const [hledaniOpen, setHledaniOpen] = useState(false);
  const hledaniOpenRef = useRef(false);
  hledaniOpenRef.current = hledaniOpen;
  /** kam skočit po kliknutí na nález (záložka v panelu agenta, případně konkrétní e-mail) */
  const [skok, setSkok] = useState<{ agent: string; tab?: string; zprava?: Zprava; n: number } | null>(null);
  const openNalez = useCallback(
    (n: HledaniNalez) => {
      const c = n.cil;
      if (c.druh === 'plakat' && c.id) {
        setInfoOpen(false);
        openResearch(c.id);
        return;
      }
      setInfoOpen(false);
      setSelectedId(c.agent);
      setSkok({ agent: c.agent, tab: c.tab, zprava: c.zprava, n: Date.now() });
    },
    [openResearch],
  );

  const badges = useMemo<Record<string, { n: number; bad?: boolean }>>(
    () => ({
      postak: { n: (posta?.mega ?? 0) + (posta?.odpovedi ?? 0), bad: !!posta?.mega },
      kasa: { n: kasaAlerts.length + (kasa?.keKontrole.length ?? 0), bad: kasaAlerts.length > 0 },
      bit: { n: visibleAlerts.length },
      chronos: { n: reminders.length, bad: reminders.length > 0 },
    }),
    [posta?.mega, posta?.odpovedi, kasaAlerts.length, kasa?.keKontrole.length, visibleAlerts.length, reminders.length],
  );

  const [poster, setPoster] = useState<Digest | null>(null);
  const autoClose = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closePoster = useCallback(() => {
    if (autoClose.current) clearTimeout(autoClose.current);
    setPoster(null);
  }, []);
  const openPoster = useCallback(
    (id?: string) => {
      if (autoClose.current) clearTimeout(autoClose.current);
      if (!id || id === newsroom.digests?.latest?.id) setPoster(newsroom.digests?.latest ?? null);
      else void fetchDigest(id).then(setPoster).catch(() => {});
    },
    [newsroom.digests?.latest],
  );
  // Nový hodinový plakátek se sám ukáže (a po 3 minutách zase schová).
  const latest = newsroom.digests?.latest;
  useEffect(() => {
    if (!latest) return;
    const KEY = 'echo-posledni-plakatek';
    let seen: string | null = null;
    try {
      seen = localStorage.getItem(KEY);
    } catch {
      // bez úložiště prostě ukážeme
    }
    // na telefonu plakátek sám nevyskakuje (přes celou obrazovku by překážel) – je v pásu zpráv
    if (seen === latest.id || Date.now() - Date.parse(latest.createdAt) > 70 * 60_000 || narrow()) return;
    try {
      localStorage.setItem(KEY, latest.id);
    } catch {
      // nevadí
    }
    setPoster(latest);
    if (autoClose.current) clearTimeout(autoClose.current);
    autoClose.current = setTimeout(() => setPoster(null), 3 * 60_000);
  }, [latest]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Ctrl+K / ⌘K otevře hledání odkudkoli (i z rozepsaného pole)
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        setHledaniOpen((v) => !v);
        return;
      }
      if (hledaniOpenRef.current) return;
      if (e.key === 'Escape') setSelectedId(null);
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement;
      if (typing || e.ctrlKey || e.metaKey || e.altKey || jarvisOpenRef.current) return;
      if (e.key === 'j' || e.key === 'J') {
        e.preventDefault();
        openJarvis();
      } else if (e.key === '/') {
        // hledání – a když nic nenajde, poslední řádek pošle text jako úkol týmu
        e.preventDefault();
        setHledaniOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openJarvis]);

  return (
    <div className={`app${selected || isVacantId(selectedId) ? ' has-panel' : ''}${infoOpen ? ' info-open' : ''}${tourOpen ? ' touring' : ''}`}>
      <header className="hud">
        <div className="brand" title="OndiVerse – tvůj tým AI agentů">
          <span className="logo">🏙️</span>
          <h1>OndiVerse</h1>
        </div>
        <AgentDock selectedId={selectedId} busy={allBusy} badges={badges} onSelect={(id) => openAgent(selectedId === id ? null : id)} />
        <div className="hud-right">
          <time className="clock">{time.toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit' })}</time>
          {serverOnline && (
            <button className={`icon-btn hud-search${hledaniOpen ? ' on' : ''}`} onClick={() => setHledaniOpen(true)} title="Hledat v městečku (Ctrl+K nebo /)" aria-label="Hledat v městečku">
              🔍
            </button>
          )}
          {serverOnline && (
            <button className={`icon-btn hud-overview${infoOpen ? ' on' : ''}`} onClick={() => setInfoOpen((v) => !v)} title="Přehled" aria-label="Přehled">
              📊
            </button>
          )}
          {serverOnline && <NotifCenter stav={upozorneni} reload={reloadUpozorneni} onSelect={openAgent} />}
          <button
            className={`tour-btn${tourOpen ? ' on' : ''}`}
            onClick={() => {
              if (tourOpen) return closeTour();
              setSelectedId(null);
              setJarvisOpen(false);
              setTourOpen(true);
            }}
            title="Prohlídka městečka – Jarvis vás provede vším, co OndiVerse umí"
          >
            <span aria-hidden>🎬</span>
            <span className="tour-btn-text">Prohlídka</span>
          </button>
          <button className={`jarvis-btn${jarvisOpen ? ' on' : ''}`} onClick={() => openJarvis()} title="Jarvis: mluvené hlášení a hlasový rozhovor (J)">
            <span className="jarvis-btn-orb" aria-hidden />
            <span className="jarvis-btn-text">Jarvis</span>
          </button>
          <MoreMenu
            lightMode={lightMode}
            onLightMode={setLightMode}
            meetingActive={meetingActive}
            onMeeting={startMeeting}
            partyActive={partyActive}
            onParty={startParty}
            fullscreen={fullscreen}
            onFullscreen={toggleFullscreen}
            onMarket={trh?.tituly.length ? () => setMarketOpen(true) : undefined}
          />
        </div>
      </header>

      <main className={`stage${selected || isVacantId(selectedId) ? ' panel-open' : ''}${infoOpen ? ' info-open' : ''}`}>
        <div className="world-wrap">
          <World3D time={time} lightMode={lightMode} selectedId={selectedId} onSelect={setSelectedId} trh={trh} onOpenMarket={() => setMarketOpen(true)}
            busy={allBusy}
            busyLabels={busyLabels}
            meetingId={meetingId}
            meetingActive={meetingActive}
            onMeetingEnd={endMeeting}
            partyId={partyId}
            onPartyEnd={endParty}
            robotNotes={robotNotes}
            robotTopics={robotTopics}
            tourShot={tourShot}
            tourAction={tourAction}
            weather={newsroom.weather}
            onTownSummary={setTown}
            jarvis={!!jarvisState && jarvisState.phase !== 'idle' && jarvisState.phase !== 'error'}
          />
          <div className="world-hint">Táhni = otočit · kolečko = přiblížit · klik na robota = pozdrav · stánek = kafe pro šéfa · kašna = přání · rybník = kachny</div>
          <Suspense fallback={null}>
            {research && <ResearchPosterView poster={research} onClose={() => setResearch(null)} />}
            {poster && !jarvisOpen && <DigestPoster digest={poster} onClose={closePoster} />}
            {marketOpen && trh && <MarketView trh={trh} onClose={() => setMarketOpen(false)} />}
          </Suspense>
          <NewsBar newsroom={newsroom} serverOnline={serverOnline} onOpenEcho={() => setSelectedId('echo')} />
          {(reminders.length > 0 || visibleAlerts.length > 0 || visibleKasaAlerts.length > 0) && (
            <div className="reminders" role="status">
              {visibleKasaAlerts.map((a) => (
                <div key={a.id} className="reminder kasa-alert">
                  <span className="reminder-icon">💰</span>
                  <button className="reminder-body" onClick={() => setSelectedId('kasa')}>
                    <strong>Kasa: {a.text}</strong>
                    <span>{a.detail}</span>
                  </button>
                  <button className="reminder-close" onClick={() => snooze(a.id)} aria-label="Připomenout později" title="Připomenout za 6 hodin">
                    ×
                  </button>
                </div>
              ))}
              {visibleAlerts.map((a) => (
                <div key={a.id} className="reminder bit-alert">
                  <span className="reminder-icon">🔧</span>
                  <button className="reminder-body" onClick={() => setSelectedId('bit')}>
                    <strong>Bit: {a.text}</strong>
                    <span>Klikni pro podrobnosti</span>
                  </button>
                  {a.action === 'google-login' && (
                    <button className="reminder-action" onClick={googleLogin}>
                      Přihlásit
                    </button>
                  )}
                  {a.action === 'update' && (
                    <button className="reminder-action" onClick={runUpdate}>
                      Aktualizovat
                    </button>
                  )}
                  <button className="reminder-close" onClick={() => snooze(a.id)} aria-label="Připomenout později" title="Připomenout za 6 hodin">
                    ×
                  </button>
                </div>
              ))}
              {reminders.map((r) => (
                <div key={r.id} className="reminder">
                  <span className="reminder-icon">⏰</span>
                  <button className="reminder-body" onClick={() => setSelectedId('chronos')}>
                    <strong>
                      Za {r.minutes} min: {r.summary}
                    </strong>
                    <span>
                      {r.start.slice(11, 16)}
                      {r.location ? ` · ${r.location}` : ''}
                    </span>
                  </button>
                  <button className="reminder-close" onClick={() => dismiss(r.id)} aria-label="Zavřít připomínku">
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
        <InfoPanel
          time={time}
          newsroom={newsroom}
          serverOnline={serverOnline}
          busy={allBusy}
          busyLabels={busyLabels}
          town={town}
          events={events}
          calendarConnected={!!status?.google?.connected}
          bitReport={bitReport}
          lastResearch={lastResearch}
          onCommand={serverOnline ? sendCommand : undefined}
          teamActive={teamActive}
          spend={spend}
          kasa={kasa}
          trh={trh}
          onOpenMarket={() => (setInfoOpen(false), setMarketOpen(true))}
          onSelect={openAgent}
          onOpenPoster={() => (setInfoOpen(false), openPoster())}
          onOpenResearch={(id) => (setInfoOpen(false), openResearch(id))}
          onClose={() => setInfoOpen(false)}
        />
        <AgentPanel
          agent={selected}
          vacant={isVacantId(selectedId)}
          status={status}
          onClose={() => setSelectedId(null)}
          onStatusChange={refreshStatus}
          onBusyChange={setAgentBusy}
          newsroom={newsroom}
          onOpenPoster={openPoster}
          onActivity={onActivity}
          calendarNotice={selectedId === 'chronos' ? calendarNotice : null}
          initialTab={selectedId === 'chronos' ? initialTab : null}
          onGoogleLogin={googleLogin}
          onOpenResearch={openResearch}
          researchRefresh={researchRefresh}
          onResearchDeleted={() => setResearchRefresh((n) => n + 1)}
          command={selectedId === 'ondik' ? command : null}
          onCommandSent={() => setCommand(null)}
          kasa={kasa}
          reloadKasa={reloadKasa}
          postaNotice={selectedId === 'postak' ? postaNotice : null}
          onSelectAgent={setSelectedId}
          onPostaChange={() => void reloadPosta()}
          skok={skok && skok.agent === selectedId ? skok : null}
        />
      </main>
      {updating && (
        <div className="updating" role="status">
          <div className="updating-box">
            <span className="updating-spin" aria-hidden />
            <strong>Aktualizuji městečko</strong>
            <p>{updating}</p>
          </div>
        </div>
      )}
      {serverOnline && <Hledani open={hledaniOpen} onClose={() => setHledaniOpen(false)} onPick={openNalez} onCommand={sendCommand} />}
      {tourOpen && (
        <Suspense fallback={null}>
          <Tour onClose={closeTour} onShot={setTourShot} onAction={onTourAction} />
        </Suspense>
      )}
      {jarvisOpen && (
        <Suspense fallback={<div className="lazy-loading">Jarvis se probouzí…</div>}>
          <JarvisOverlay auto={jarvisAuto} serverOnline={serverOnline} onClose={() => setJarvisOpen(false)} onPhase={onJarvisPhase} onOpenResearch={openResearch} telemetry={jarvisTelemetry} />
        </Suspense>
      )}
    </div>
  );
}
