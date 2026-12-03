/**
 * Slunce a počasí pro scénu (čistý výpočet, dá se testovat).
 * Poloha slunce je přibližná pro Lipník nad Bečvou (49,5° s. š.): v prosinci krátký den
 * a nízké slunce, v červnu dlouhý den. Jih je ve scéně na +z (za výchozí kamerou),
 * takže je městečko osvětlené zepředu a stíny padají dozadu.
 */
import type { Weather as SimWeather } from './sim';

const LAT = (49.5 * Math.PI) / 180;

export interface SunState {
  /** výška slunce nad obzorem v radiánech (záporná = pod obzorem) */
  elevation: number;
  /** jednotkový směr ke slunci [x, y, z] */
  dir: [number, number, number];
  /** 0 = den, 1 = noc (soumrak plynule podle výšky slunce) */
  darkness: number;
  /** 0–1: jak moc je teď „zlatá hodinka“ (východ/západ) */
  golden: number;
  sunrise: number;
  sunset: number;
}

/** Den v roce 0–365. */
function dayOfYear(d: Date) {
  const start = Date.UTC(d.getFullYear(), 0, 1);
  return Math.floor((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - start) / 86_400_000);
}

export function sunFor(date: Date): SunState {
  const n = dayOfYear(date);
  // deklinace slunce (stupně → radiány)
  const decl = ((-23.44 * Math.cos(((2 * Math.PI) / 365) * (n + 10))) * Math.PI) / 180;
  // pravé poledne v místním čase: zimní čas ~11:50, letní ~12:50
  const jan = new Date(date.getFullYear(), 0, 1).getTimezoneOffset();
  const dst = date.getTimezoneOffset() < jan;
  const noon = dst ? 12.85 : 11.85;
  const h = date.getHours() + date.getMinutes() / 60 + date.getSeconds() / 3600;
  // hodinový úhel
  const ha = ((h - noon) * 15 * Math.PI) / 180;
  const sinEl = Math.sin(LAT) * Math.sin(decl) + Math.cos(LAT) * Math.cos(decl) * Math.cos(ha);
  const elevation = Math.asin(Math.max(-1, Math.min(1, sinEl)));
  // azimut od jihu (kladný na západ)
  const az = Math.atan2(Math.sin(ha), Math.cos(ha) * Math.sin(LAT) - Math.tan(decl) * Math.cos(LAT));
  const ce = Math.cos(elevation);
  // jih = +z, západ = -x
  const dir: [number, number, number] = [-Math.sin(az) * ce, Math.sin(elevation), Math.cos(az) * ce];
  const deg = (elevation * 180) / Math.PI;
  // občanský soumrak: tma přichází od +2° do -7°
  const darkness = Math.max(0, Math.min(1, (2 - deg) / 9));
  const golden = deg > -3 && deg < 12 ? 1 - Math.abs(deg - 3) / 9 : 0;
  // délka dne (východ/západ) pro informaci
  const cosH = -Math.tan(LAT) * Math.tan(decl);
  const half = (Math.acos(Math.max(-1, Math.min(1, cosH))) * 180) / Math.PI / 15;
  return { elevation, dir, darkness, golden: Math.max(0, golden), sunrise: noon - half, sunset: noon + half };
}

/** Kód počasí WMO (Open-Meteo) → druh počasí pro simulaci a efekty. */
export function weatherKind(code: number | null | undefined): SimWeather['kind'] {
  if (code === null || code === undefined) return 'jasno';
  if (code >= 95) return 'bourka';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snih';
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return 'dest';
  if (code === 45 || code === 48) return 'mlha';
  if (code >= 2) return 'oblacno';
  return 'jasno';
}

/** Kolik mraků na obloze (0–1) podle kódu počasí. */
export function cloudiness(code: number | null | undefined): number {
  if (code === null || code === undefined) return 0.25;
  if (code === 0) return 0.05;
  if (code === 1) return 0.2;
  if (code === 2) return 0.45;
  if (code === 3) return 0.85;
  return 0.9;
}
