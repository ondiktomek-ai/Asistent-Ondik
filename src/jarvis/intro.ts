/**
 * Hudba na pozadí Jarvise: seznam vlastních skladeb uživatele (uložené na jeho počítači). Při každém
 * hlášení se vybere jiná – náhodně (nikdy dvakrát po sobě stejná), nebo popořadě.
 * Umí plynule ztlumit do pozadí a dozvučet; `level` (0–1) je hlasitost pro animaci koule.
 */
import { getToken } from '../api';

const KEY = 'jarvis-uvod';

export type IntroMode = 'nahodne' | 'poradi';

export interface IntroSettings {
  on: boolean;
  /** kolik sekund hraje hudba naplno, než Jarvis začne mluvit */
  seconds: number;
  volume: number;
  /** jak se střídají skladby */
  mode: IntroMode;
}

export function loadIntroSettings(): IntroSettings {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<IntroSettings>;
    return {
      on: s.on ?? true,
      seconds: typeof s.seconds === 'number' ? s.seconds : 8,
      volume: typeof s.volume === 'number' ? s.volume : 0.8,
      mode: s.mode === 'poradi' ? 'poradi' : 'nahodne',
    };
  } catch {
    return { on: true, seconds: 8, volume: 0.8, mode: 'nahodne' };
  }
}

export function saveIntroSettings(s: IntroSettings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // nevadí
  }
}

export interface Skladba {
  id: string;
  name: string;
  size: number;
  type: string;
  added: string;
}

const auth = (): Record<string, string> => {
  const t = getToken();
  return t ? { Authorization: `Bearer ${t}` } : {};
};

export async function fetchSkladby(): Promise<Skladba[]> {
  const res = await fetch('/api/jarvis/hudba', { headers: auth() });
  if (!res.ok) return [];
  return ((await res.json()) as { skladby?: Skladba[] }).skladby ?? [];
}

export async function uploadSkladba(file: File): Promise<Skladba> {
  const res = await fetch(`/api/jarvis/hudba?name=${encodeURIComponent(file.name.replace(/.[a-z0-9]{2,4}$/i, ''))}`, {
    method: 'PUT',
    headers: { ...auth(), 'Content-Type': file.type || 'audio/mpeg' },
    body: file,
  });
  const data = (await res.json().catch(() => ({}))) as { skladba?: Skladba; error?: string };
  if (!res.ok || !data.skladba) throw new Error(`${file.name}: ${data.error ?? 'nahrání se nepovedlo.'}`);
  return data.skladba;
}

export async function deleteSkladba(id: string): Promise<void> {
  const res = await fetch(`/api/jarvis/hudba/${id}`, { method: 'DELETE', headers: auth() });
  if (!res.ok) throw new Error('Smazání se nepovedlo.');
}

const LAST = 'jarvis-hudba-posledni';

/** Další skladba: náhodně (ne ta minulá), nebo popořadě. Zapamatuje si ji. */
export function nextTrack(list: Skladba[], mode: IntroMode): Skladba | null {
  if (!list.length) return null;
  let last: string | null = null;
  try {
    last = localStorage.getItem(LAST);
  } catch {
    // bez úložiště
  }
  let pick: Skladba;
  if (mode === 'poradi') {
    const i = list.findIndex((s) => s.id === last);
    pick = list[(i + 1) % list.length];
  } else {
    const pool = list.length > 1 ? list.filter((s) => s.id !== last) : list;
    pick = pool[Math.floor(Math.random() * pool.length)];
  }
  try {
    localStorage.setItem(LAST, pick.id);
  } catch {
    // bez úložiště
  }
  return pick;
}

export class IntroMusic {
  level = 0;
  /** vybraná skladba (id) a její název */
  current: string | null = null;
  currentName: string | null = null;
  private urls = new Map<string, string>();
  private url: string | null = null;
  private audio: HTMLAudioElement | null = null;
  private ctx: AudioContext | null = null;
  private meter: ReturnType<typeof setInterval> | null = null;
  private fade: ReturnType<typeof setInterval> | null = null;
  private startedAt = 0;
  volume = 0.8;

  /** Vybere skladbu, která zazní příště. */
  select(s: Skladba | null) {
    this.current = s?.id ?? null;
    this.currentName = s?.name ?? null;
    this.url = s ? (this.urls.get(s.id) ?? null) : null;
  }

  /** Stáhne vybranou skladbu ze serveru (každou jen jednou); vrací false, když žádná není. */
  async load(): Promise<boolean> {
    if (!this.current) return false;
    const cached = this.urls.get(this.current);
    if (cached) {
      this.url = cached;
      return true;
    }
    const id = this.current;
    try {
      const res = await fetch(`/api/jarvis/hudba/${id}`, { headers: auth() });
      if (!res.ok) return false;
      const url = URL.createObjectURL(await res.blob());
      this.urls.set(id, url);
      if (this.current === id) this.url = url;
      return true;
    } catch {
      return false;
    }
  }

  /** Zapomene staženou skladbu (po smazání). */
  forget(id: string) {
    const u = this.urls.get(id);
    if (u) URL.revokeObjectURL(u);
    this.urls.delete(id);
    if (this.current === id) {
      this.stop();
      this.select(null);
    }
  }

  get playing() {
    return !!this.audio && !this.audio.paused;
  }

  /** Jak dlouho už hudba hraje (s). */
  elapsed() {
    return this.playing ? (performance.now() - this.startedAt) / 1000 : 0;
  }

  async start(volume = this.volume): Promise<boolean> {
    if (!(await this.load()) || !this.url) return false;
    this.stop();
    const a = new Audio(this.url);
    a.loop = true; // hraje po celou dobu hlášení
    a.volume = volume;
    this.volume = volume;
    this.audio = a;
    try {
      // měřič hlasitosti pro kouli (nepovinný)
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (Ctx) {
        const ctx = new Ctx();
        const src = ctx.createMediaElementSource(a);
        const an = ctx.createAnalyser();
        an.fftSize = 512;
        src.connect(an);
        an.connect(ctx.destination);
        this.ctx = ctx;
        const buf = new Uint8Array(an.fftSize);
        this.meter = setInterval(() => {
          an.getByteTimeDomainData(buf);
          let sum = 0;
          for (const v of buf) sum += (v - 128) ** 2;
          this.level = Math.min(1, (Math.sqrt(sum / buf.length) / 40) * (a.volume / Math.max(0.05, this.volume)));
        }, 50);
      }
      await a.play();
      this.startedAt = performance.now();
      return true;
    } catch {
      this.stop();
      return false;
    }
  }

  /** Plynule změní hlasitost (na `to` za `ms`); při 0 hudbu zastaví. */
  ramp(to: number, ms: number) {
    const a = this.audio;
    if (!a) return;
    if (this.fade) clearInterval(this.fade);
    const from = a.volume;
    const start = performance.now();
    this.fade = setInterval(() => {
      const t = Math.min(1, (performance.now() - start) / Math.max(1, ms));
      a.volume = Math.max(0, Math.min(1, from + (to - from) * t));
      if (t >= 1) {
        if (this.fade) clearInterval(this.fade);
        this.fade = null;
        if (to <= 0) this.stop();
      }
    }, 40);
  }

  /** Ztlumí do pozadí (pod Jarvisův hlas). */
  duck(ms = 700) {
    this.ramp(this.volume * 0.2, ms);
  }

  /** Krátké zesílení mezi částmi hlášení (jako znělka ve zprávách). */
  swell(ms = 350) {
    this.ramp(this.volume * 0.65, ms);
  }

  fadeOut(ms = 2500) {
    if (this.audio) this.ramp(0, ms);
  }

  stop() {
    if (this.fade) clearInterval(this.fade);
    if (this.meter) clearInterval(this.meter);
    this.fade = null;
    this.meter = null;
    this.level = 0;
    if (this.audio) {
      this.audio.pause();
      this.audio = null;
    }
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
