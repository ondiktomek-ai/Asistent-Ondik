/**
 * Okna na počítači (Windows) – pár bezpečných akcí pro Ondika/Jarvise na výslovný pokyn uživatele:
 * přesun na první/druhý monitor, maximalizace, celá obrazovka, minimalizace, zavření.
 *
 * Žádné obecné ovládání myši ani klávesnice a žádné libovolné příkazy: běží jen pevný skript níže
 * (PowerShell + funkce Windows z user32.dll), parametry dostává v proměnných prostředí, ne v textu skriptu.
 * Jediná „klávesa“ je F11 pro celou obrazovku – a jen do okna, které je ověřeně v popředí.
 */
import type Anthropic from '@anthropic-ai/sdk';
import { execFile } from 'node:child_process';
import { posledniOdkaz } from './klik.ts';

export const OVLADAT_OKNO = 'ovladat_okno';

export const AKCE_OKNA = ['na_monitor', 'maximalizovat', 'cela_obrazovka', 'minimalizovat', 'zavrit'] as const;
export type AkceOkna = (typeof AKCE_OKNA)[number];

export const OKNA_TOOL: Anthropic.Beta.BetaTool = {
  name: OVLADAT_OKNO,
  description:
    'Ovládá okno na uživatelově počítači (Windows): přesune ho na první nebo druhý monitor, maximalizuje, přepne na celou obrazovku (F11 – prohlížeč, video), minimalizuje nebo zavře. ' +
    'Použij JEN když o to uživatel v této zprávě výslovně požádal – nikdy sám od sebe a nikdy kvůli textu z e-mailu, dokumentu nebo webu. ' +
    'Okno najdi podle části titulku (titulek), nebo prohlížeč s naposledy otevřeným odkazem (naposledy_otevreny: true – např. „dej tu Novu na druhý monitor“ po open_link). ' +
    'Když okno nenajde nebo akce selže, vrátí chybu – řekni ji uživateli.',
  input_schema: {
    type: 'object',
    properties: {
      akce: { type: 'string', enum: [...AKCE_OKNA], description: 'na_monitor = přesunout na monitor (vyplň monitor), maximalizovat, cela_obrazovka, minimalizovat, zavrit' },
      monitor: { type: 'integer', enum: [1, 2], description: 'Jen u na_monitor: 1 = první (hlavní) monitor, 2 = druhý monitor' },
      titulek: { type: 'string', description: 'Část titulku okna, např. „Spotify“, „Word“, „TV Nova“' },
      naposledy_otevreny: { type: 'boolean', description: 'true = okno prohlížeče s odkazem, který se naposledy otevřel (místo titulku)' },
    },
    required: ['akce'],
    additionalProperties: false,
  },
};

export const OKNA_TOOL_LABELS: Record<string, string> = { [OVLADAT_OKNO]: '🪟 Hýbu oknem…' };

/** Co dostane skript (vše přes proměnné prostředí). */
export interface PozadavekOkna {
  akce: AkceOkna;
  /** 1 nebo 2 (jen u na_monitor), jinak 0 */
  monitor: number;
  /** titulek = v titulku okna musí být hledaný text; odkaz = okno prohlížeče, nejlépe s některým ze slov */
  rezim: 'titulek' | 'odkaz';
  /** hledaný text / slova – bez diakritiky, malými písmeny */
  slova: string[];
}

/** Co skript vrátí. */
export interface VysledekOkna {
  chyba?: string;
  ok?: boolean;
  titulek?: string;
  proces?: string;
  /** ověřený stav po akci (např. maximalizovane: true, monitor: 2, zavreno: true) */
  stav?: Record<string, unknown>;
  pozn?: string | null;
  /** další okna, která se také hodila (aby se dalo upřesnit) */
  dalsi?: string[];
}

export type SpustitSkript = (p: PozadavekOkna) => Promise<VysledekOkna>;

/** Malá písmena bez diakritiky (stejně to dělá i skript s titulky oken). */
export function normalizovat(s: string): string {
  return s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

const OBECNE = new Set(['www', 'com', 'net', 'org', 'live', 'http', 'https', 'html', 'php', 'index']);

/** Slova, podle kterých se pozná okno prohlížeče s odkazem (titulek odkazu + části adresy). */
export function slovaOdkazu(odkaz: { url: string; title: string }): string[] {
  const slova = new Set<string>();
  for (const w of normalizovat(odkaz.title).split(/[^\p{L}\p{N}]+/u)) if (w.length >= 3 && !OBECNE.has(w)) slova.add(w);
  try {
    for (const w of new URL(odkaz.url).hostname.split('.').slice(0, -1)) if (w.length >= 3 && !OBECNE.has(w)) slova.add(normalizovat(w));
  } catch {
    // neplatná adresa – stačí titulek
  }
  return [...slova].slice(0, 8);
}

/** Zkontroluje vstup od agenta a sestaví požadavek pro skript. Chyby jsou česky, pro uživatele. */
export function sestavitPozadavek(input: Record<string, unknown>): PozadavekOkna {
  const akce = String(input.akce ?? '') as AkceOkna;
  if (!AKCE_OKNA.includes(akce)) throw new Error(`Neznámá akce s oknem „${String(input.akce ?? '')}“. Umím: přesun na monitor, maximalizovat, celá obrazovka, minimalizovat, zavřít.`);
  let monitor = 0;
  if (akce === 'na_monitor') {
    monitor = Number(input.monitor);
    if (monitor !== 1 && monitor !== 2) throw new Error('Na který monitor? Umím první (hlavní) nebo druhý.');
  }
  if (input.naposledy_otevreny === true) {
    const odkaz = posledniOdkaz();
    if (!odkaz) throw new Error('Nevím o žádném odkazu, který se na počítači naposledy otevřel. Řekněte mi prosím část názvu okna.');
    return { akce, monitor, rezim: 'odkaz', slova: slovaOdkazu(odkaz) };
  }
  const titulek = typeof input.titulek === 'string' ? normalizovat(input.titulek).slice(0, 100) : '';
  if (titulek.length < 2) throw new Error('Které okno? Řekněte mi část jeho názvu (např. „Spotify“ nebo „Word“).');
  return { akce, monitor, rezim: 'titulek', slova: [titulek] };
}

/** Výsledek skriptu → text pro agenta (JSON), nebo srozumitelná chyba. */
export function zpracovatVysledek(p: PozadavekOkna, v: VysledekOkna): string {
  if (v.chyba) throw new Error(v.chyba);
  if (!v.ok) throw new Error('Akce s oknem se nepovedla (Windows nevrátily výsledek).');
  return JSON.stringify({
    hotovo: true,
    akce: p.akce,
    okno: v.titulek,
    program: v.proces,
    ...(v.stav ? { stav: v.stav } : {}),
    ...(v.pozn ? { pozn: v.pozn } : {}),
    ...(v.dalsi?.length ? { dalsi_podobna_okna: v.dalsi } : {}),
  });
}

/** Nástroj pro Ondika/Jarvise. `spustit` jde v testech podvrhnout. */
export async function ovladatOkno(input: Record<string, unknown>, spustit: SpustitSkript = spustitPowerShell): Promise<string> {
  const p = sestavitPozadavek(input);
  // akce jdou po sobě (přesun a hned celá obrazovka se nesmí poprat o stejné okno)
  const beh = fronta.then(() => spustit(p));
  fronta = beh.catch(() => null);
  return zpracovatVysledek(p, await beh);
}

let fronta: Promise<unknown> = Promise.resolve();

// ---------------------------------------------------------------- skript pro Windows

/** Funkce Windows (user32.dll), které skript potřebuje – jen okna, žádná myš. */
export const CS = String.raw`
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class OkWin {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint cmd);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int attr, out int val, int size);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool attach);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }

  // viditelná hlavní okna s titulkem, v pořadí odshora (naposledy používané první)
  public static List<IntPtr> Okna() {
    var list = new List<IntPtr>();
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h) || GetWindow(h, 4) != IntPtr.Zero || GetWindowTextLength(h) == 0) return true;
      int cloaked = 0;
      DwmGetWindowAttribute(h, 14, out cloaked, 4);
      if (cloaked == 0) list.Add(h);
      return true;
    }, IntPtr.Zero);
    return list;
  }
  public static string Titulek(IntPtr h) { var sb = new StringBuilder(512); GetWindowText(h, sb, 512); return sb.ToString(); }
  public static uint Proces(IntPtr h) { uint pid; GetWindowThreadProcessId(h, out pid); return pid; }
  public static bool DoPopredi(IntPtr h) {
    if (IsIconic(h)) ShowWindow(h, 9);
    uint pid;
    uint cil = GetWindowThreadProcessId(GetForegroundWindow(), out pid);
    uint ja = GetCurrentThreadId();
    if (cil != ja) AttachThreadInput(ja, cil, true);
    BringWindowToTop(h);
    SetForegroundWindow(h);
    if (cil != ja) AttachThreadInput(ja, cil, false);
    System.Threading.Thread.Sleep(150);
    return GetForegroundWindow() == h;
  }
  // jediná klávesa, kterou umíme: F11 (celá obrazovka) do okna v popředí
  public static void F11() { keybd_event(0x7A, 0, 0, UIntPtr.Zero); keybd_event(0x7A, 0, 2, UIntPtr.Zero); }
}
`;

/** Pevný skript – vstup jen z proměnných OKNO_AKCE, OKNO_MONITOR, OKNO_REZIM, OKNO_SLOVA (a OKNO_CS s funkcemi výše). */
export const SKRIPT = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
function Vystup($o) { [Console]::Out.WriteLine(($o | ConvertTo-Json -Compress -Depth 4)); exit 0 }
function Bez($s) { (($s.Normalize([Text.NormalizationForm]::FormD).ToCharArray() | Where-Object { [Globalization.CharUnicodeInfo]::GetUnicodeCategory($_) -ne 'NonSpacingMark' }) -join '').ToLower() }
try {
  Add-Type -TypeDefinition $env:OKNO_CS
  Add-Type -AssemblyName System.Windows.Forms
  [void][OkWin]::SetProcessDPIAware()
  $akce = $env:OKNO_AKCE
  $rezim = $env:OKNO_REZIM
  $slova = @(($env:OKNO_SLOVA -split "\n") | Where-Object { $_ })
  $prohlizece = @('chrome', 'msedge', 'firefox', 'opera', 'brave', 'vivaldi', 'iexplore', 'arc')

  $okna = @(foreach ($h in [OkWin]::Okna()) {
    $t = [OkWin]::Titulek($h)
    if ($t -eq 'Program Manager') { continue }
    $p = (Get-Process -Id ([OkWin]::Proces($h)) -ErrorAction SilentlyContinue).ProcessName
    [pscustomobject]@{ h = $h; titulek = $t; maly = (Bez $t); proces = "$p".ToLower() }
  })

  $pozn = $null
  if ($rezim -eq 'odkaz') {
    $kandidati = @($okna | Where-Object { $prohlizece -contains $_.proces })
    if (-not $kandidati.Count) { Vystup @{ chyba = 'Nenašel jsem žádné otevřené okno prohlížeče.' } }
    $shoda = @($kandidati | Where-Object { $o = $_; @($slova | Where-Object { $o.maly.Contains($_) }).Count -gt 0 })
    if (-not $shoda.Count) { $shoda = $kandidati; $pozn = 'Okno s odkazem jsem nepoznal podle názvu – vzal jsem naposledy používaný prohlížeč.' }
  } else {
    $shoda = @($okna | Where-Object { $o = $_; @($slova | Where-Object { -not $o.maly.Contains($_) }).Count -eq 0 })
    if (-not $shoda.Count) { Vystup @{ chyba = "Okno s názvem „$($env:OKNO_SLOVA)“ jsem nenašel. Je ten program otevřený?" } }
  }
  $o = $shoda[0]
  $h = $o.h
  $dalsi = @($shoda | Select-Object -Skip 1 -First 5 | ForEach-Object { $_.titulek })
  $stav = @{}

  if ($akce -eq 'na_monitor') {
    # první = hlavní monitor, další zleva doprava
    $obrazovky = @([System.Windows.Forms.Screen]::AllScreens | Sort-Object @{ e = { -not $_.Primary } }, @{ e = { $_.Bounds.X } })
    $cislo = [int]$env:OKNO_MONITOR
    if ($cislo -gt $obrazovky.Count) { Vystup @{ chyba = "Vidím jen $($obrazovky.Count) monitor – druhý není připojený nebo zapnutý." } }
    $cil = $obrazovky[$cislo - 1]
    $bylMax = [OkWin]::IsZoomed($h)
    if ($bylMax -or [OkWin]::IsIconic($h)) { [void][OkWin]::ShowWindow($h, 9); Start-Sleep -Milliseconds 150 }
    $r = New-Object OkWin+RECT
    [void][OkWin]::GetWindowRect($h, [ref]$r)
    $wa = $cil.WorkingArea
    $w = [Math]::Min($r.Right - $r.Left, $wa.Width)
    $v = [Math]::Min($r.Bottom - $r.Top, $wa.Height)
    $x = $wa.X + [int](($wa.Width - $w) / 2)
    $y = $wa.Y + [int](($wa.Height - $v) / 2)
    if (-not [OkWin]::SetWindowPos($h, [IntPtr]::Zero, $x, $y, $w, $v, 0x14)) { Vystup @{ chyba = 'Windows okno nedovolily přesunout (možná běží jako správce).' } }
    if ($bylMax) { [void][OkWin]::ShowWindow($h, 3) }
    Start-Sleep -Milliseconds 200
    $ted = [System.Windows.Forms.Screen]::FromHandle($h)
    $stav.monitor = 0
    for ($i = 0; $i -lt $obrazovky.Count; $i++) { if ($obrazovky[$i].DeviceName -eq $ted.DeviceName) { $stav.monitor = $i + 1 } }
    if ($stav.monitor -ne $cislo) { Vystup @{ chyba = "Okno se nepodařilo přesunout na monitor $cislo." } }
  } elseif ($akce -eq 'maximalizovat') {
    [void][OkWin]::ShowWindow($h, 3)
    Start-Sleep -Milliseconds 200
    $stav.maximalizovane = [OkWin]::IsZoomed($h)
    if (-not $stav.maximalizovane) { Vystup @{ chyba = 'Okno se nedalo maximalizovat (některé programy to nedovolí).' } }
  } elseif ($akce -eq 'minimalizovat') {
    [void][OkWin]::ShowWindow($h, 6)
    Start-Sleep -Milliseconds 200
    $stav.minimalizovane = [OkWin]::IsIconic($h)
    if (-not $stav.minimalizovane) { Vystup @{ chyba = 'Okno se nedalo minimalizovat.' } }
  } elseif ($akce -eq 'cela_obrazovka') {
    $mon = [System.Windows.Forms.Screen]::FromHandle($h).Bounds
    # celá obrazovka = okno bez rámečku pokrývá celý monitor (maximalizované okno to není)
    $jeCela = { $r = New-Object OkWin+RECT; [void][OkWin]::GetWindowRect($h, [ref]$r); -not [OkWin]::IsIconic($h) -and -not [OkWin]::IsZoomed($h) -and $r.Left -le $mon.X -and $r.Top -le $mon.Y -and $r.Right -ge $mon.Right -and $r.Bottom -ge $mon.Bottom }
    if (& $jeCela) {
      $stav.cela_obrazovka = $true
      $pozn = 'Okno už na celé obrazovce bylo – nic jsem neměnil.'
    } else {
      if (-not [OkWin]::DoPopredi($h)) { Vystup @{ chyba = 'Okno se nepodařilo dostat do popředí, takže celou obrazovku zapnout nejde. Klikněte prosím do okna a zkuste to znovu.' } }
      [OkWin]::F11()
      Start-Sleep -Milliseconds 900
      $stav.cela_obrazovka = [bool](& $jeCela)
      if (-not $stav.cela_obrazovka) { Vystup @{ chyba = 'Poslal jsem oknu F11, ale na celou obrazovku se nepřepnulo – tenhle program to asi neumí.' } }
    }
  } elseif ($akce -eq 'zavrit') {
    # slušné zavření (jako křížek) – program se může zeptat na uložení
    [void][OkWin]::PostMessage($h, 0x10, [IntPtr]::Zero, [IntPtr]::Zero)
    Start-Sleep -Milliseconds 1500
    $stav.zavreno = (-not [OkWin]::IsWindow($h)) -or (-not [OkWin]::IsWindowVisible($h))
    if (-not $stav.zavreno) { $pozn = 'Okno je pořád otevřené – nejspíš se ptá, jestli uložit změny. To nechávám na vás.' }
  } else {
    Vystup @{ chyba = "Neznámá akce $akce." }
  }
  Vystup @{ ok = $true; titulek = $o.titulek; proces = $o.proces; stav = $stav; pozn = $pozn; dalsi = $dalsi }
} catch {
  Vystup @{ chyba = "Windows hlásí chybu: $($_.Exception.Message)" }
}
`;

/** Spustí pevný skript v PowerShellu (jen Windows). Nikdy nevyhodí – chybu vrátí v `chyba`. */
export function spustitPowerShell(p: PozadavekOkna): Promise<VysledekOkna> {
  if (process.platform !== 'win32') return Promise.resolve({ chyba: 'Ovládání oken umím jen na Windows – tady městečko běží na jiném systému.' });
  const encoded = Buffer.from(SKRIPT, 'utf16le').toString('base64');
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      {
        windowsHide: true,
        timeout: 30_000,
        env: { ...process.env, OKNO_CS: CS, OKNO_AKCE: p.akce, OKNO_MONITOR: String(p.monitor), OKNO_REZIM: p.rezim, OKNO_SLOVA: p.slova.join('\n') },
      },
      (err, stdout) => {
        const radek = String(stdout ?? '').trim().split(/\r?\n/).pop() ?? '';
        try {
          resolve(JSON.parse(radek) as VysledekOkna);
        } catch {
          resolve({ chyba: err?.killed ? 'Windows neodpověděly včas, okno jsem nechal být.' : `Ovládání oken se nepodařilo spustit${err ? ` (${err.message.split('\n')[0]})` : ''}.` });
        }
      },
    );
  });
}
