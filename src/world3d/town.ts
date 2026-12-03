/**
 * Geometrie městečka pro chodící roboty: převody souřadnic, okružní cesta, stánky,
 * vchody do boxů a na radnici, výška terénu.
 */
import { PLACEMENTS, RING_RADIUS, TOWN_HALL_RADIUS, type BoxPlacement } from '../world/layout';

export type V2 = [number, number]; // [x, z] ve světě

/** Okružní cesta mezi radnicí a stánky – po ní roboti chodí kolem náměstí. */
export const ROAD_R = 6.3;
/** Stánky stojí v mezerách mezi boxy. */
export const STALL_R = 8.4;
const BUY_R = 7.15;

/** Lokální bod boxu [x, z] → svět. Box je otočený o rotationY (jeho +z míří do středu). */
export function toWorld(pl: BoxPlacement, local: [number, number, number] | V2): V2 {
  const lx = local[0];
  const lz = local.length === 3 ? local[2] : local[1];
  const c = Math.cos(pl.rotationY);
  const s = Math.sin(pl.rotationY);
  return [pl.position[0] + lx * c + lz * s, pl.position[2] - lx * s + lz * c];
}

export const polar = (angle: number, r: number): V2 => [Math.sin(angle) * r, Math.cos(angle) * r];
export const angleOf = (p: V2) => Math.atan2(p[0], p[1]);

/** Výška povrchu: radnice stojí na schodech (podlaha 0,45 m). */
export function heightAt(p: V2): number {
  const r = Math.hypot(p[0], p[1]);
  if (r < TOWN_HALL_RADIUS - 0.65) return 0.45;
  if (r < TOWN_HALL_RADIUS) return 0.45 * (1 - (r - (TOWN_HALL_RADIUS - 0.65)) / 0.65);
  return 0;
}

/** Body po okružní cestě z úhlu a1 do a2 (kratším směrem). */
export function ringPath(a1: number, a2: number): V2[] {
  let d = a2 - a1;
  d = Math.atan2(Math.sin(d), Math.cos(d));
  const steps = Math.max(1, Math.ceil(Math.abs(d) / 0.28));
  return Array.from({ length: steps }, (_, i) => polar(a1 + (d * (i + 1)) / steps, ROAD_R));
}

// ---------------------------------------------------------------- vchody

/** Cesta z vnitřku boxu ven na okružní cestu (a obráceně pozpátku). */
export function boxDoorPath(pl: BoxPlacement): V2[] {
  return [toWorld(pl, [0, 1.5]), toWorld(pl, [0, 2.9]), toWorld(pl, [0, 3.9]), polar(pl.angle, ROAD_R)];
}

/** Mezery mezi sloupy radnice (10 sloupů) – tudy se chodí dovnitř. */
const HALL_GAPS = Array.from({ length: 10 }, (_, k) => ((k + 0.5) / 10) * Math.PI * 2);

export function nearestHallGap(angle: number): number {
  let best = HALL_GAPS[0];
  let bd = Infinity;
  for (const g of HALL_GAPS) {
    const d = Math.abs(Math.atan2(Math.sin(g - angle), Math.cos(g - angle)));
    if (d < bd) {
      bd = d;
      best = g;
    }
  }
  return best;
}

/** Cesta z radnice ven na okružní cestu přes danou mezeru mezi sloupy. */
export function hallDoorPath(gap: number): V2[] {
  return [polar(gap, 2.5), polar(gap, 4.7), polar(gap, ROAD_R)];
}

// ---------------------------------------------------------------- stánky

export interface StallDef {
  id: string;
  name: string;
  icon: string;
  awning: string;
  /** Co si tu robot koupí (ukáže se mu v ruce). */
  item: 'kafe' | 'rohlik' | 'jablko' | 'zmrzlina';
  buyLines: string[];
  afterLines: string[];
  angle: number;
  /** Střed stánku a místo, kde stojí kupující robot. */
  pos: V2;
  buy: V2;
}

const gapAngle = (k: number) => ((k + 0.5) / PLACEMENTS.length) * Math.PI * 2;

const STALL_TYPES: Omit<StallDef, 'angle' | 'pos' | 'buy'>[] = [
  { id: 'kavarna', name: 'Kavárna', icon: '☕', awning: '#8a5a3c', item: 'kafe', buyLines: ['☕ Jedno kafe, prosím!', '☕ Espresso s sebou!'], afterLines: ['Mmm, kafíčko ☕', 'Teď to půjde!'] },
  { id: 'pekarna', name: 'Pekárna', icon: '🥐', awning: '#e08a2c', item: 'rohlik', buyLines: ['🥐 Dva rohlíky, prosím!', '🥐 Jeden croissant!'], afterLines: ['Ještě teplé! 🥐', 'Mňam!'] },
  { id: 'ovoce', name: 'Ovoce', icon: '🍎', awning: '#3f9d55', item: 'jablko', buyLines: ['🍎 Kilo jablek!', '🍐 Hrušky jsou čerstvé?'], afterLines: ['Vitamíny! 🍎', 'Zdravě a s chutí.'] },
  { id: 'zmrzlina', name: 'Zmrzlina', icon: '🍦', awning: '#e86fa0', item: 'zmrzlina', buyLines: ['🍦 Vanilkovou, prosím!', '🍦 Dva kopečky!'], afterLines: ['Ta je dobrá! 🍦', 'Brrr, studená!'] },
];

/** Mezery mezi boxy, kde stojí stánky (v ostatních zůstávají záhony). */
export const STALL_GAPS = [0, 2, 4, 6];

export const STALLS: StallDef[] = STALL_TYPES.map((t, i) => {
  const angle = gapAngle(STALL_GAPS[i]);
  return { ...t, angle, pos: polar(angle, STALL_R), buy: polar(angle, BUY_R) };
});

export const FLOWER_GAPS = Array.from({ length: PLACEMENTS.length }, (_, k) => k).filter((k) => !STALL_GAPS.includes(k));
export const flowerBedAngle = gapAngle;
export { gapAngle };

// ---------------------------------------------------------------- náměstí a park

/** Mezera s burzovní tabulí. */
export const BOARD_GAP = 1;
/** Mezery, kudy vede cesta z náměstí ven do parku (mezi boxy). */
export const GATE_GAPS = [3, 7];
/** Mezera s kašnou (v prosinci s vánočním stromem) – místo, kde se roboti scházejí. */
export const SOCIAL_GAP = 5;

/** Okružní cesta parkem za boxy. */
export const PARK_R = 19.6;
/** Okraj dlážděného náměstí. */
export const PLAZA_R = RING_RADIUS + 4.3;

/** Cesta z okružní cesty na náměstí skrz mezeru mezi boxy až na parkovou cestu (bez prvního bodu na okruhu). */
export function gatePath(gap: number): V2[] {
  const a = gapAngle(gap);
  return [polar(a, 7.6), polar(a, 10.0), polar(a, 12.6), polar(a, 15.4), polar(a, PARK_R)];
}

/** Body po parkové cestě z úhlu a1 do a2 (kratším směrem). */
export function parkArc(a1: number, a2: number): V2[] {
  let d = a2 - a1;
  d = Math.atan2(Math.sin(d), Math.cos(d));
  const steps = Math.max(1, Math.ceil(Math.abs(d) / 0.14));
  return Array.from({ length: steps }, (_, i) => polar(a1 + (d * (i + 1)) / steps, PARK_R));
}

/** Nejbližší brána do parku k danému úhlu. */
export function nearestGate(angle: number): number {
  let best = GATE_GAPS[0];
  let bd = Infinity;
  for (const g of GATE_GAPS) {
    const a = gapAngle(g);
    const d = Math.abs(Math.atan2(Math.sin(a - angle), Math.cos(a - angle)));
    if (d < bd) {
      bd = d;
      best = g;
    }
  }
  return best;
}

/** Místo u kašny / vánočního stromu: střed a místa v kruhu kolem. */
export const SOCIAL_CENTER: V2 = polar(gapAngle(SOCIAL_GAP), 8.7);
export function socialSpot(i: number, n: number): V2 {
  const base = gapAngle(SOCIAL_GAP) + Math.PI; // první místo na straně ke středu městečka
  const a = base + (i / Math.max(1, n)) * Math.PI * 2;
  return [SOCIAL_CENTER[0] + Math.sin(a) * 1.75, SOCIAL_CENTER[1] + Math.cos(a) * 1.75];
}

/** Lavička: kde se sedí a kam se při sezení kouká (heading jako u robota: atan2(dx, dz)). */
export interface BenchDef {
  id: string;
  /** místo sezení (střed lavičky) */
  seat: V2;
  /** kam je lavička otočená (robot sedí čelem tam) */
  heading: number;
  /** kde se k lavičce přichází (z cesty) */
  approach: V2;
  park: boolean;
  /** u parkových laviček: úhel na parkové cestě, odkud se jde */
  ringAngle?: number;
}

const headingTo = (from: V2, to: V2) => Math.atan2(to[0] - from[0], to[1] - from[1]);
/** Bod posunutý kolmo k paprsku (doleva/doprava) o `side` metrů. */
export function sideOf(angle: number, r: number, side: number): V2 {
  const [x, z] = polar(angle, r);
  return [x + Math.cos(angle) * side, z - Math.sin(angle) * side];
}

/** Lavičky: dvě u každé brány na náměstí (čelem k sobě přes cestu) a v parku čelem k městečku. */
export const BENCHES: BenchDef[] = [
  ...GATE_GAPS.flatMap((g) => {
    const a = gapAngle(g);
    return [-1, 1].map((s): BenchDef => {
      const seat = sideOf(a, 8.6, s * 1.45);
      const path = polar(a, 8.6);
      return { id: `namesti-${g}-${s}`, seat, heading: headingTo(seat, path), approach: sideOf(a, 8.6, s * 0.75), park: false };
    });
  }),
  ...GATE_GAPS.flatMap((g) =>
    [-0.42, 0.42].map((da): BenchDef => {
      const a = gapAngle(g) + da;
      const seat = polar(a, PARK_R - 1.25);
      return { id: `park-${g}-${da > 0 ? 'p' : 'l'}`, seat, heading: headingTo(seat, [0, 0]), approach: polar(a, PARK_R - 0.45), park: true, ringAngle: a };
    }),
  ),
];

/** Rybník v parku za bránou (elipsa protažená podél paprsku). */
const POND_ANGLE = gapAngle(GATE_GAPS[1]) + 0.32;
export const POND = { center: polar(POND_ANGLE, 25.2), angle: POND_ANGLE, rx: 2.9, rz: 3.9 };
/** Místo na břehu, odkud se krmí kachny (z parkové cesty kousek ven). */
export const POND_SPOT: V2 = polar(POND_ANGLE, PARK_R + 1.15);
export const POND_RING_ANGLE = POND_ANGLE;

/** Je bod v rybníku (s rezervou `margin`)? */
export function inPond(p: V2, margin = 0): boolean {
  const dx = p[0] - POND.center[0];
  const dz = p[1] - POND.center[1];
  // souřadnice v osách rybníka: „z“ podél paprsku
  const c = Math.cos(POND.angle);
  const s = Math.sin(POND.angle);
  const along = dx * s + dz * c;
  const across = dx * c - dz * s;
  return (across / (POND.rx + margin)) ** 2 + (along / (POND.rz + margin)) ** 2 <= 1;
}

/** Odkud se kouká na burzovní tabuli (z okružní cesty o kus blíž). */
export const BOARD_VIEW: V2 = polar(gapAngle(BOARD_GAP), 7.25);

/** Místa na poradě: kruh kolem podstavce pro Jarvise uprostřed radnice. */
export const MEETING_CENTER: V2 = [0, 1.1];
export function meetingSpot(i: number, n: number): V2 {
  const a = (i / n) * Math.PI * 2 + Math.PI; // první (Ondik) stojí na straně u stolu
  return [MEETING_CENTER[0] + Math.sin(a) * 1.55, MEETING_CENTER[1] + Math.cos(a) * 1.55];
}

export { RING_RADIUS };
