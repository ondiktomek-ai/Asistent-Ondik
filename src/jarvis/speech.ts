/**
 * Hlas Jarvise: převod textu na řeč přes prohlížeč (speechSynthesis) a rozpoznávání řeči (SpeechRecognition).
 * Vše je zdarma a bez klíče. Nejlepší české hlasy má Microsoft Edge (Antonín, Vlasta – „Natural“).
 */

const SETTINGS_KEY = 'jarvis-hlas';

export interface VoiceSettings {
  voiceURI: string | null;
  rate: number;
  /**
   * Jarvise jde přerušit hlasem („skočit mu do řeči“). Ve výchozím stavu vypnuté: s reproduktory
   * mikrofon slyší i Jarvise a ten by pak bral svoje vlastní věty jako tvoje (se sluchátky to jde zapnout).
   */
  prerusovani: boolean;
}

export function loadSettings(): VoiceSettings {
  try {
    const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') as Partial<VoiceSettings>;
    return { voiceURI: s.voiceURI ?? null, rate: typeof s.rate === 'number' ? s.rate : 1.05, prerusovani: s.prerusovani === true };
  } catch {
    return { voiceURI: null, rate: 1.05, prerusovani: false };
  }
}

export function saveSettings(s: VoiceSettings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    // bez úložiště se nastavení jen nezapamatuje
  }
}

export const ttsSupported = () => typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;

/** Hlasy se v prohlížeči načítají asynchronně – počkáme na ně (nejvýš ~2 s). */
export function loadVoices(): Promise<SpeechSynthesisVoice[]> {
  if (!ttsSupported()) return Promise.resolve([]);
  const now = speechSynthesis.getVoices();
  if (now.length) return Promise.resolve(now);
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      speechSynthesis.removeEventListener('voiceschanged', finish);
      resolve(speechSynthesis.getVoices());
    };
    speechSynthesis.addEventListener('voiceschanged', finish);
    setTimeout(finish, 2000);
  });
}

/** Hodnocení hlasu pro Jarvise: čeština, neuronový („Natural/Online“), mužský (Antonín, Jakub). */
function score(v: SpeechSynthesisVoice): number {
  const n = v.name.toLowerCase();
  let s = 0;
  if (/^cs/i.test(v.lang)) s += 100;
  if (/natural|online|neural/.test(n)) s += 30;
  if (/anton[ií]n/.test(n)) s += 20;
  if (/jakub/.test(n)) s += 12;
  if (/vlasta|zuzana/.test(n)) s += 6;
  if (v.localService) s += 1;
  return s;
}

/** Neuronový („přirozený“) hlas – zní skoro jako člověk, ale potřebuje internet. */
export const isNatural = (v: SpeechSynthesisVoice) => /natural|online|neural/i.test(v.name);

/** Nejlepší český hlas, který běží přímo v počítači (záloha, když neuronový hlas vypadne). */
export function localFallback(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  return czechVoices(voices).find((v) => v.localService && !isNatural(v)) ?? null;
}

export function czechVoices(voices: SpeechSynthesisVoice[]) {
  return voices.filter((v) => /^cs/i.test(v.lang)).sort((a, b) => score(b) - score(a));
}

export function pickVoice(voices: SpeechSynthesisVoice[], preferredURI: string | null): SpeechSynthesisVoice | null {
  if (preferredURI) {
    const v = voices.find((x) => x.voiceURI === preferredURI);
    if (v) return v;
  }
  const best = [...voices].sort((a, b) => score(b) - score(a))[0];
  return best && score(best) >= 100 ? best : null;
}

/** Tvar podle čísla: 1 koruna, 2–4 koruny, 5+ (a desetinná) korun. */
function tvar(cislo: string, jedna: string, dve: string, pet: string, desetinne = dve): string {
  if (/[,.]\d/.test(cislo)) return desetinne;
  const n = Number(cislo.replace(/[\s ]/g, ''));
  if (n === 1) return jedna;
  if (n >= 2 && n <= 4) return dve;
  return pet;
}

/** Úpravy pro hlasovou syntézu: měny, procenta, stupně a zkratky slovy, ať to nezní jako „ká čé“. */
export function ctiCesky(text: string): string {
  return text
    .replace(/\bmld\./g, 'miliard')
    .replace(/\bmil\./g, 'milionů')
    .replace(/\btis\./g, 'tisíc')
    .replace(/(tisíc|milionů|miliard)\s?(?:Kč|CZK)(?!\p{L})/gu, '$1 korun')
    .replace(/(\d)\s?[–—]\s?(\d)/g, '$1 až $2')
    .replace(/(^|[\s(])-(\d)/g, '$1minus $2')
    .replace(/(\d[\d\s ]*(?:[,.]\d+)?)\s?(?:Kč|CZK)(?!\p{L})/gu, (_, n: string) => `${n.trim()} ${tvar(n, 'koruna', 'koruny', 'korun')}`)
    .replace(/(\d[\d\s ]*(?:[,.]\d+)?)\s?(?:€|EUR)(?!\p{L})/gu, (_, n: string) => `${n.trim()} eur`)
    .replace(/(\d[\d\s ]*(?:[,.]\d+)?)\s?\$|\$\s?(\d[\d\s ]*(?:[,.]\d+)?)/g, (_, a?: string, b?: string) => `${(a ?? b ?? '').trim()} dolarů`)
    .replace(/(\d+(?:[,.]\d+)?)\s?%/g, (_, n: string) => `${n} ${tvar(n, 'procento', 'procenta', 'procent')}`)
    .replace(/(\d+(?:[,.]\d+)?)\s?°\s?C?/g, (_, n: string) => `${n} ${tvar(n, 'stupeň', 'stupně', 'stupňů', 'stupně')}`)
    .replace(/\bkm\/h\b/g, 'kilometrů za hodinu')
    .replace(/\bnapř\./g, 'například')
    .replace(/\btj\./g, 'to jest')
    .replace(/\batd\./g, 'a tak dále')
    .replace(/\btzv\./g, 'takzvaně')
    .replace(/\bcca\b\.?/g, 'zhruba');
}

/** Text upravený pro čtení nahlas: bez emoji, markdownu a odkazů, zkratky a jednotky slovy. */
export function speakable(text: string): string {
  return ctiCesky(text)
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[*_#`>|]/g, '')
    .replace(/\p{Extended_Pictographic}|️|‍/gu, '')
    .replace(/^\s*-\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Rozdělí text na věty (Chrome umí utnout dlouhé promluvy po ~15 s, po větách je to spolehlivé). */
export function sentences(text: string): string[] {
  const out: string[] = [];
  const re = /[^.!?…]+(?:[.!?…]+["“”»)]*|$)/g;
  for (const m of text.matchAll(re)) {
    const t = m[0].trim();
    if (t) out.push(t);
  }
  return out.length ? out : [text];
}

/** Spojí věty do kousků do ~180 znaků: méně pauz mezi větami (plynulejší řeč), a přitom
 * kratší než ~15 s, po kterých Chrome umí promluvu utnout. */
export function chunks(text: string, max = 180): string[] {
  const out: string[] = [];
  for (const s of sentences(text)) {
    const last = out[out.length - 1];
    if (last && last.length + 1 + s.length <= max) out[out.length - 1] = `${last} ${s}`;
    else out.push(s);
  }
  return out;
}

/**
 * Mluvčí s frontou. `level` (0–1) pulzuje podle slov – animace koule z něj kreslí „hlas“.
 * Když prohlížeč nemá český hlas (nebo vůbec žádný), jede „potichu“: časuje jen titulky.
 */
export class Speaker {
  level = 0;
  speaking = false;
  voice: SpeechSynthesisVoice | null = null;
  /** záložní místní hlas, když neuronový (online) hlas nefunguje – třeba bez internetu */
  fallback: SpeechSynthesisVoice | null = null;
  rate = 1.05;
  muted = false;
  /** prohlížeč nedovolil mluvit (stránka se zatím nikdo nedotkl) */
  blocked = false;
  private token = 0;
  private queue: Promise<void> = Promise.resolve();

  get silent() {
    return this.muted || !ttsSupported() || !this.voice;
  }

  /** Přidá text do fronty; vrací slib, který se splní, až se dořekne. onProgress dostává podíl přečteného textu 0–1. */
  say(text: string, onProgress?: (fraction: number) => void): Promise<void> {
    const token = this.token;
    const clean = speakable(text);
    const job = this.queue.then(() => (token === this.token && clean ? this.speakNow(clean, token, onProgress) : undefined));
    this.queue = job.catch(() => {});
    return job;
  }

  /** Okamžitě umlčí a zahodí frontu. */
  cancel() {
    this.token++;
    this.queue = Promise.resolve();
    this.speaking = false;
    this.level = 0;
    if (ttsSupported()) speechSynthesis.cancel();
  }

  private async speakNow(text: string, token: number, onProgress?: (f: number) => void) {
    const parts = chunks(text);
    const total = text.length;
    let doneChars = 0;
    this.speaking = true;
    onProgress?.(0);
    try {
      for (const part of parts) {
        if (token !== this.token) return;
        await this.utter(part, token, (ci) => onProgress?.(Math.min(1, (doneChars + ci) / total)));
        doneChars += part.length + 1;
        onProgress?.(Math.min(1, doneChars / total));
      }
    } finally {
      if (token === this.token) {
        this.speaking = false;
        this.level = 0;
      }
    }
  }

  /** Neuronový hlas selhal (bez internetu, výpadek služby) → dál mluví záložní místní hlas. */
  private online = () => !!this.voice && !this.voice.localService;

  private async utter(text: string, token: number, onChar: (charIndex: number) => void): Promise<void> {
    const ok = await this.utterOnce(text, token, onChar);
    if (ok || token !== this.token || !this.online() || !this.fallback) return;
    console.warn('[jarvis] neuronový hlas nefunguje, přepínám na', this.fallback.name);
    this.voice = this.fallback;
    await this.utterOnce(text, token, onChar);
  }

  /** Vrací false, když hlas selhal tak, že má smysl zkusit jiný. */
  private utterOnce(text: string, token: number, onChar: (charIndex: number) => void): Promise<boolean> {
    // tichý režim: titulky jedou podle odhadu rychlosti řeči
    if (this.silent) {
      return new Promise((resolve) => {
        const ms = Math.max(900, (text.length * 62) / this.rate);
        const start = performance.now();
        const tick = () => {
          if (token !== this.token) return resolve(true);
          const t = (performance.now() - start) / ms;
          this.level = 0.35 + 0.35 * Math.abs(Math.sin(t * 40));
          onChar(Math.floor(Math.min(1, t) * text.length));
          if (t >= 1) return resolve(true);
          requestAnimationFrame(tick);
        };
        tick();
      });
    }
    return new Promise((resolve) => {
      const u = new SpeechSynthesisUtterance(text);
      u.voice = this.voice;
      u.lang = this.voice?.lang ?? 'cs-CZ';
      u.rate = this.rate;
      u.pitch = 1;
      let finished = false;
      let started = false;
      const finish = (ok = true) => {
        if (finished) return;
        finished = true;
        clearTimeout(watchdog);
        clearTimeout(startWatch);
        clearInterval(pulse);
        resolve(ok);
      };
      // jistota: kdyby prohlížeč „zapomněl“ ohlásit konec, pokračujeme podle odhadu
      const watchdog = setTimeout(() => finish(), (text.length * 110) / this.rate + 5000);
      // neuronový hlas, který se do 6 s ani nerozmluví, nejspíš nemá spojení → zkusí se záložní
      const startWatch = setTimeout(() => {
        if (started || !this.online() || !this.fallback) return;
        speechSynthesis.cancel();
        finish(false);
      }, 6000);
      u.onstart = () => {
        started = true;
      };
      // „hlas“ pro animaci: puls při každém slově + jemné vlnění mezi nimi
      let lastWord = 0;
      const pulse = setInterval(() => {
        if (token !== this.token) return finish();
        if (!started && speechSynthesis.speaking && !speechSynthesis.pending) started = true;
        const since = performance.now() - lastWord;
        this.level = Math.max(0.25 + 0.2 * Math.random(), Math.exp(-since / 180));
      }, 50);
      u.onboundary = (e) => {
        started = true;
        lastWord = performance.now();
        onChar(e.charIndex);
      };
      u.onend = () => finish();
      u.onerror = (e) => {
        if (e.error === 'not-allowed') this.blocked = true;
        finish(!/network|synthesis-failed|synthesis-unavailable|voice-unavailable/.test(e.error));
      };
      speechSynthesis.speak(u);
      // Chrome občas zůstane „pozastavený“
      if (speechSynthesis.paused) speechSynthesis.resume();
    });
  }
}

// ---------------------------------------------------------------- rozpoznávání řeči

interface RecognitionResultEvent {
  resultIndex: number;
  results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
}
interface Recognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((e: RecognitionResultEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  onspeechstart: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionCtor = new () => Recognition;

function recognitionCtor(): RecognitionCtor | null {
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** Proč mikrofon nejde (nebo null, když jde). */
export function micUnavailableReason(): string | null {
  if (!recognitionCtor()) return 'Tenhle prohlížeč neumí rozpoznávat řeč – použij Edge nebo Chrome na počítači.';
  if (!window.isSecureContext) return 'Mikrofon funguje jen na počítači nebo přes zabezpečenou adresu (https, např. Tailscale). Tady můžeš psát.';
  return null;
}

/** Hláška, když je mikrofon v prohlížeči zakázaný (Jarvis k ní ukáže návod). */
export const MIC_DENIED = 'Mikrofon je v okně městečka zakázaný.';

/** Je mikrofon pro tuto stránku zakázaný? (null = nevíme) */
export async function micPermission(): Promise<'granted' | 'denied' | 'prompt' | null> {
  try {
    const st = await navigator.permissions.query({ name: 'microphone' as PermissionName });
    return st.state;
  } catch {
    return null;
  }
}

const MIC_ERRORS: Record<string, string> = {
  'not-allowed': MIC_DENIED,
  'service-not-allowed': 'Prohlížeč nepovolil rozpoznávání řeči.',
  'audio-capture': 'Nenašel jsem mikrofon. Je připojený?',
  network: 'Rozpoznávání řeči potřebuje internet a teď se nepovedlo.',
  'language-not-supported': 'Prohlížeč neumí rozpoznávat češtinu.',
};

export interface ListenHandlers {
  onInterim: (text: string) => void;
  onFinal: (text: string) => void;
  /** Konec bez výsledku (ticho) nebo chyba (s hláškou). */
  onNothing: (error?: string) => void;
}

/** Jednou poslechne, co uživatel řekne. Vrací funkci pro zastavení. `level` (0–1) je hlasitost mikrofonu. */
export function listen(h: ListenHandlers, meter: { level: number }, opts: { meter?: boolean } = {}): (hard?: boolean) => void {
  const Ctor = recognitionCtor();
  if (!Ctor) {
    h.onNothing(micUnavailableReason() ?? undefined);
    return () => {};
  }
  const rec = new Ctor();
  rec.lang = 'cs-CZ';
  rec.interimResults = true;
  rec.continuous = false;
  rec.maxAlternatives = 1;
  let final = '';
  let ended = false;
  let stopMeter: () => void = () => {};

  rec.onresult = (e) => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      if (r.isFinal) final += r[0].transcript;
      else interim += r[0].transcript;
    }
    h.onInterim((final + interim).trim());
  };
  let error: string | undefined;
  rec.onerror = (e) => {
    if (e.error !== 'no-speech' && e.error !== 'aborted') error = MIC_ERRORS[e.error] ?? `Rozpoznávání řeči selhalo (${e.error}).`;
  };
  rec.onend = () => {
    if (ended) return;
    ended = true;
    stopMeter();
    meter.level = 0;
    const text = final.trim();
    if (text) h.onFinal(text);
    else h.onNothing(error);
  };

  // hlasitost mikrofonu pro animaci (nepovinné – když nejde, koule jen jemně dýchá)
  if (opts.meter !== false && navigator.mediaDevices?.getUserMedia) {
    let cancelled = false;
    stopMeter = () => {
      cancelled = true;
    };
    navigator.mediaDevices
      .getUserMedia({ audio: true })
      .then((stream) => {
        if (cancelled) return stream.getTracks().forEach((t) => t.stop());
        const ctx = new AudioContext();
        const an = ctx.createAnalyser();
        an.fftSize = 512;
        ctx.createMediaStreamSource(stream).connect(an);
        const buf = new Uint8Array(an.fftSize);
        const iv = setInterval(() => {
          an.getByteTimeDomainData(buf);
          let sum = 0;
          for (const v of buf) sum += (v - 128) ** 2;
          meter.level = Math.min(1, Math.sqrt(sum / buf.length) / 28);
        }, 50);
        stopMeter = () => {
          clearInterval(iv);
          stream.getTracks().forEach((t) => t.stop());
          void ctx.close();
        };
      })
      .catch(() => {});
  }

  try {
    rec.start();
  } catch {
    ended = true;
    stopMeter();
    h.onNothing('Mikrofon je zrovna zaneprázdněný, zkus to znovu.');
  }
  return (hard = false) => {
    try {
      if (hard) {
        // okamžitě a bez výsledku (konec „poslechu do řeči“ – výsledek už nikoho nezajímá)
        ended = true;
        stopMeter();
        rec.abort();
      } else rec.stop();
    } catch {
      // už neběží
    }
  };
}

// ---------------------------------------------------------------- skákání do řeči

const slova = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9 ]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

/**
 * Je rozpoznaný text opravdu uživatel, nebo mikrofon jen slyší Jarvise z reproduktorů?
 * Uživatel = aspoň dvě slova, z nichž většina v tom, co Jarvis právě říká, není
 * (nebo jedno jasné „stop / počkej / dost“).
 */
export function isUserSpeech(heard: string, jarvisSays: string): boolean {
  const w = slova(heard);
  if (!w.length) return false;
  if (w.length <= 2) return w.length === 1 && /^(stop|stuj|dost|pockej|pockat|ticho|jarvis|jarvisi|moment)$/.test(w[0]);
  const said = new Set(slova(jarvisSays));
  const shoda = w.filter((x) => said.has(x)).length / w.length;
  return shoda < 0.35;
}

/**
 * Je to, co mikrofon „slyšel“, jen ozvěna Jarvisových posledních slov z reproduktorů?
 * (Rozpoznávání ji přepíše s chybami – „Bitem“ → „bytem“ – proto se porovnávají slova, ne celé věty.)
 * Krátké odpovědi („ano“, „hotovo“) se za ozvěnu nepovažují.
 */
export function jeOzvena(heard: string, jarvisSaid: string): boolean {
  const w = slova(heard).filter((x) => x.length > 1);
  if (w.length < 3) return false;
  const said = new Set(slova(jarvisSaid));
  return w.filter((x) => said.has(x)).length / w.length >= 0.6;
}

// ---------------------------------------------------------------- zvukové efekty

/** Krátký „náběh systému“ – syntetizovaný, bez souborů. */
export function chime(kind: 'start' | 'listen' | 'end') {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const t0 = ctx.currentTime;
    const notes = kind === 'start' ? [523, 784, 1047] : kind === 'listen' ? [880, 1175] : [784, 523];
    notes.forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      o.frequency.value = f;
      const s = t0 + i * 0.09;
      g.gain.setValueAtTime(0, s);
      g.gain.linearRampToValueAtTime(0.06, s + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, s + 0.35);
      o.connect(g).connect(ctx.destination);
      o.start(s);
      o.stop(s + 0.4);
    });
    setTimeout(() => void ctx.close(), 1200);
  } catch {
    // zvuk není nutný
  }
}
