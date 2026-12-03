/**
 * Život v městečku – simulace bez 3D (dá se testovat v Node).
 *
 * Každý robot má potřeby (energie, jídlo, společnost, zábava), které během dne klesají.
 * Podle nich, denní doby (skutečné hodiny), počasí a své povahy si vybírá, co bude dělat:
 * pracovat, zajít si na kafe nebo oběd, navštívit kamaráda, posedět na lavičce, projít se parkem,
 * krmit kachny, kouknout na burzu, sejít se u kašny – a v noci si lehnout do postele.
 * Když se dva potkají, zastaví se a pozdraví; kamarádství roste a pamatuje se.
 */
import { AGENT_BY_ID } from '../world/agents';
import { PLACEMENTS, TOWN_HALL_ID, type BoxPlacement } from '../world/layout';
import type { AgentDef, ThemeId } from '../world/types';
import { BED, BOX_SPOTS, CEO_CHAIR, CEO_DESK_DROP, HALL_FLOOR, NIGHT_SPOT, ONDIK_SPOTS } from './spots';
import {
  BENCHES,
  BOARD_GAP,
  BOARD_VIEW,
  MEETING_CENTER,
  PARK_R,
  POND_RING_ANGLE,
  POND_SPOT,
  POND,
  ROAD_R,
  SOCIAL_CENTER,
  SOCIAL_GAP,
  STALLS,
  angleOf,
  gapAngle,
  gatePath,
  meetingSpot,
  nearestGate,
  nearestHallGap,
  parkArc,
  polar,
  ringPath,
  socialSpot,
  toWorld,
  type V2,
} from './town';

// ---------------------------------------------------------------- typy

export type Pose = 'stand' | 'sit' | 'lie';
export type Carry = 'kafe' | 'rohlik' | 'jablko' | 'zmrzlina' | 'baterka' | 'kniha' | 'chleba' | 'caj';

/** Stav robota, který vykresluje 3D tělo (Robot3D). */
export interface RobotBrain {
  id: string;
  pos: V2;
  heading: number;
  walking: boolean;
  sleeping: boolean;
  bubble: string | null;
  carry: Carry | null;
  pose: Pose;
  /** výška těla nad zemí (sezení, ležení); null = podle terénu */
  y: number | null;
  /** krátká emoce nad hlavou (❤️ 🎵 ✨…) */
  emote: string | null;
  umbrella: boolean;
  waving: boolean;
  dancing: boolean;
  /** pracuje u stolu (ruce na klávesnici) */
  typing: boolean;
}

export type Place =
  | { kind: 'home' }
  | { kind: 'stall'; i: number }
  | { kind: 'visit'; host: string }
  | { kind: 'road'; angle: number }
  | { kind: 'social' }
  | { kind: 'bench'; i: number }
  | { kind: 'park'; angle: number }
  | { kind: 'pond' }
  | { kind: 'board' }
  | { kind: 'hall' }
  | { kind: 'meeting' };

export interface Needs {
  energie: number;
  jidlo: number;
  spolecnost: number;
  zabava: number;
}

type Home = { kind: 'box'; pl: BoxPlacement } | { kind: 'hall' };

export interface Brain extends RobotBrain {
  agent: AgentDef;
  home: Home;
  work: V2[];
  bed: V2;
  lie: { pos: V2; heading: number; y: number };
  needs: Needs;
  /** co právě dělá – česky pro přehled a jmenovku */
  activity: string;
  path: V2[];
  wait: number;
  loc: Place;
  face: V2 | null;
  bubbleUntil: number;
  emoteUntil: number;
  waveUntil: number;
  nextChatter: number;
  nextNote: number;
  carryUntil: number;
  onArrive: (() => void) | null;
  afterWait: (() => void) | null;
  event: 'meeting' | 'party' | 'errand' | null;
  pausedUntil: number;
  speed: number;
  /** místo, které drží (lavička/kašna) */
  seat: { kind: 'bench' | 'social'; key: string } | null;
  /** odkud vede aktuální cesta a kudy už prošel (pro změnu cíle uprostřed cesty) */
  routeFrom: { loc: Place; spot: V2 };
  trail: V2[];
}

export interface Weather {
  kind: 'jasno' | 'oblacno' | 'dest' | 'snih' | 'mlha' | 'bourka';
  temp: number | null;
}

export interface Ctx {
  /** hodina dne 0–24 (místní čas) */
  hour: number;
  /** 1–12 */
  month: number;
  /** 0 = neděle … 6 = sobota */
  weekday: number;
  busy: Set<string>;
  /** připomínka, kterou má robot občas říct (např. Bit: přihlášení ke Googlu) */
  notes: Record<string, string>;
  /** věty se skutečnými daty, které robot může říct (agentId → věty) */
  topics: Record<string, string[]>;
  weather: Weather;
}

export interface SummaryItem {
  id: string;
  icon: string;
  text: string;
}

// ---------------------------------------------------------------- pomocné

let rnd = Math.random;
/** Pro testy: deterministická náhoda. */
export function setRandom(fn: () => number) {
  rnd = fn;
}
const rand = (a: number, b: number) => a + rnd() * (b - a);
const pick = <T,>(list: T[]) => list[Math.floor(rnd() * list.length)];
const dist = (a: V2, b: V2) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const headingTo = (from: V2, to: V2) => Math.atan2(to[0] - from[0], to[1] - from[1]);

function turn(from: number, to: number, k: number) {
  let d = to - from;
  d = Math.atan2(Math.sin(d), Math.cos(d));
  return from + d * Math.min(1, k);
}

/** Když úsečka a→b prochází kruhem (kašna), vrátí bod, kudy ji obejít; jinak null. */
function around(a: V2, b: V2, c: V2, r: number): V2 | null {
  const abx = b[0] - a[0];
  const abz = b[1] - a[1];
  const len2 = abx * abx + abz * abz;
  if (len2 < 1e-6) return null;
  const t = Math.max(0, Math.min(1, ((c[0] - a[0]) * abx + (c[1] - a[1]) * abz) / len2));
  const px = a[0] + abx * t;
  const pz = a[1] + abz * t;
  const d = Math.hypot(c[0] - px, c[1] - pz);
  if (d >= r) return null;
  // kolmice k úsečce na tu stranu, kde leží cíl
  let nx = -abz;
  let nz = abx;
  const nl = Math.hypot(nx, nz);
  nx /= nl;
  nz /= nl;
  const side = (b[0] - c[0]) * nx + (b[1] - c[1]) * nz >= 0 ? 1 : -1;
  // obchází se vně kruhu míst kolem kašny (ta jsou ve vzdálenosti 1,75 m)
  return [c[0] + nx * side * (r + 1.15), c[1] + nz * side * (r + 1.15)];
}

/** Kašna / strom uprostřed místa setkání – kolem se chodí. */
const SOCIAL_OBSTACLE = 1.25;

// ---------------------------------------------------------------- povahy a věty

/** Co koho baví (násobí chuť na činnost). */
const POVAHA: Record<string, Partial<Record<Activity, number>>> = {
  ondik: { social: 1.3, board: 1.2, visit: 1.2 },
  echo: { stroll: 1.4, board: 1.2, social: 1.2 },
  postak: { stroll: 1.5, park: 1.3, visit: 1.2 },
  chronos: { pond: 1.4, bench: 1.1 },
  lexa: { bench: 1.6, pond: 1.1 },
  kasa: { board: 1.8, food: 1.1 },
  bit: { park: 1.6, coffee: 1.3 },
  klik: { social: 1.5, visit: 1.3 },
  archivar: { bench: 1.4, pond: 1.3 },
};

const POZDRAV_KAMARAD = ['{n}! Kamaráde! 🤗', 'Rád tě vidím, {n}! 😊', 'Čau, {n}, jak se máš? 😄'];
const POZDRAV = ['Ahoj, {n}! 👋', 'Čau, {n}!', 'Dobrý den, {n}! 🙂'];
const POZDRAV_CIZI = ['Dobrý den, {n}. 🙂', 'Zdravím, {n}.'];
const ODPOVEDI = ['Ahoj! 😊', 'Čau, rád tě vidím!', 'Jde to skvěle!', 'Jasně, sedni si.', 'Mám plno práce, ale pro tebe vždycky!', 'Taky tě zdravím! 👋'];
const SMALL_TALK = ['Jak to jde?', 'Dáš si kafe? ☕', 'Máš chvilku?', 'Viděl jsi plakátek? 🗞️', 'Pěkný den, co? ☀️', 'Zajdem pak do parku? 🌳'];
const LAVICKA = ['Chvilku si odpočinu. 🪑', 'Krásný výhled.', 'Tady je klid. 🍃'];
const CTENI = ['Dobrá kniha. 📖', 'Ještě jednu kapitolu… 📖'];
const PARK = ['Čerstvý vzduch! 🌳', 'Krásně tu zpívají ptáci. 🐦', 'Trochu se protáhnu. 🏃', 'Kolečko parkem! 🌲'];
const RYBNIK = ['Kachničky! 🦆', 'Tumáte, kachny! 🍞', 'Kvák! 🦆'];
const BURZA_RADA = ['Hmm, jak jdou akcie? 📈', 'Zlato se drží. 🪙', 'Koukám na čísla. 📊'];
const KASNA = ['Tady je to nejlepší místo! ⛲', 'Sejdeme se tu večer?', 'Hezky to tu šumí. ⛲'];
const STROM = ['To je krásný stromeček! 🎄', 'Brzy Vánoce! 🎁', 'Ta světýlka! ✨'];
const DEST = ['Prší! ☔', 'Rychle pod střechu! ☔'];
const SNIH = ['Sněží! ❄️', 'Brrr, to je zima! 🥶'];
const OSLAVA = ['Hurá! 🎉', 'To je párty! 🎶', 'Tancujeme! 💃', 'Skvělá hudba! 🎵'];

const POPIS_STANKU: Record<string, string> = { kavarna: 'na kafe', pekarna: 'do pekárny', ovoce: 'pro ovoce', zmrzlina: 'na zmrzlinu' };

type Activity = 'work' | 'coffee' | 'food' | 'visit' | 'stroll' | 'park' | 'bench' | 'pond' | 'social' | 'board';

const OUTDOOR: Activity[] = ['stroll', 'park', 'bench', 'pond', 'social', 'board'];
const MAX_OUTSIDE = 4;

/** Je prosinec do Tří králů → u kašny stojí vánoční strom. */
export const isAdvent = (month: number, day: number) => month === 12 || (month === 1 && day <= 6);

// ---------------------------------------------------------------- simulace

export class TownSim {
  brains: Brain[];
  t = 0;
  /** co roboti přinesli šéfovi na stůl */
  deskItem: { item: Carry; until: number; from: string } | null = null;
  /** krátký „záblesk“ u kašny (přání) – vykreslí ho scéna */
  wishAt = -99;
  private events: { at: number; fn: () => void }[] = [];
  private meeting: { phase: 'gather' | 'talk' | 'leave'; start: number; onEnd: () => void } | null = null;
  private party: { phase: 'gather' | 'dance' | 'leave'; start: number; onEnd: () => void } | null = null;
  /** kamarádství 0–1 (klíč „a|b“) */
  friends = new Map<string, number>();
  private lastMet = new Map<string, number>();
  /** obsazená místa (lavička/kašna → kdo) */
  private seats = new Map<string, string>();
  /** posledních pár zážitků (pro přehled „co se stalo“) */
  log: { t: number; text: string }[] = [];

  constructor(opts: { friends?: Record<string, number> } = {}) {
    const brains: Brain[] = [];
    const ondik = AGENT_BY_ID[TOWN_HALL_ID];
    brains.push(
      this.makeBrain(
        ondik,
        { kind: 'hall' },
        ONDIK_SPOTS.map((s) => [s[0], s[2]] as V2),
        [0.3, -1.75],
        // Ondik spí v křesle za stolem
        { pos: CEO_CHAIR, heading: 0, y: HALL_FLOOR + 0.45 - 0.26 },
      ),
    );
    for (const pl of PLACEMENTS) {
      const agent = pl.agentId ? AGENT_BY_ID[pl.agentId] : null;
      if (!agent || agent.theme === 'townhall') continue;
      const spots = BOX_SPOTS[agent.theme as Exclude<ThemeId, 'townhall'>].map((s) => toWorld(pl, s));
      brains.push(this.makeBrain(agent, { kind: 'box', pl }, spots, toWorld(pl, NIGHT_SPOT), { pos: toWorld(pl, [BED.x, BED.z + 0.85]), heading: pl.rotationY, y: BED.top + 0.2 }));
    }
    this.brains = brains;
    // kamarádství: uložené, jinak náhodný začátek
    for (let i = 0; i < brains.length; i++)
      for (let j = i + 1; j < brains.length; j++) {
        const k = pairKey(brains[i].id, brains[j].id);
        this.friends.set(k, clamp01(opts.friends?.[k] ?? rand(0.1, 0.45)));
      }
  }

  private makeBrain(agent: AgentDef, home: Home, work: V2[], bed: V2, lie: Brain['lie']): Brain {
    const start = pick(work);
    return {
      id: agent.id,
      agent,
      home,
      work,
      bed,
      lie,
      needs: { energie: rand(0.7, 1), jidlo: rand(0.35, 1), spolecnost: rand(0.35, 1), zabava: rand(0.35, 1) },
      activity: 'pracuje',
      pos: [start[0], start[1]],
      heading: 0,
      walking: false,
      sleeping: false,
      bubble: null,
      carry: null,
      pose: 'stand',
      y: null,
      emote: null,
      umbrella: false,
      waving: false,
      dancing: false,
      typing: false,
      path: [],
      wait: rand(1, 8),
      loc: { kind: 'home' },
      face: null,
      bubbleUntil: 0,
      emoteUntil: 0,
      waveUntil: 0,
      nextChatter: rand(8, 30),
      nextNote: 3,
      carryUntil: 0,
      onArrive: null,
      afterWait: null,
      event: null,
      pausedUntil: 0,
      speed: rand(0.95, 1.15),
      seat: null,
      routeFrom: { loc: { kind: 'home' }, spot: [start[0], start[1]] },
      trail: [],
    };
  }

  byId(id: string) {
    return this.brains.find((b) => b.id === id);
  }

  friendship(a: string, b: string) {
    return this.friends.get(pairKey(a, b)) ?? 0.3;
  }

  private befriend(a: Brain, b: Brain, d: number) {
    const k = pairKey(a.id, b.id);
    const before = this.friends.get(k) ?? 0.3;
    const after = clamp01(before + d);
    this.friends.set(k, after);
    if (before < 0.85 && after >= 0.85) this.remember(`${a.agent.name} a ${b.agent.name} jsou teď nejlepší kamarádi ❤️`);
  }

  private remember(text: string) {
    this.log = [{ t: this.t, text }, ...this.log].slice(0, 12);
  }

  say(b: Brain, text: string, seconds = 3.5) {
    b.bubble = text;
    b.bubbleUntil = this.t + seconds;
  }

  emote(b: Brain, e: string, seconds = 2.5) {
    b.emote = e;
    b.emoteUntil = this.t + seconds;
  }

  later(seconds: number, fn: () => void) {
    this.events.push({ at: this.t + seconds, fn });
  }

  // ------------------------------------------------------------ místa a cesty

  private isHallPlace(b: Brain, p: Place) {
    return p.kind === 'meeting' || p.kind === 'hall' || (p.kind === 'home' && b.home.kind === 'hall') || (p.kind === 'visit' && this.byId(p.host)?.home.kind === 'hall');
  }

  /** Úhel na okružní cestě, odkud se k místu chodí. */
  private anchorOf(b: Brain, p: Place, fromAngle: number): number {
    if (this.isHallPlace(b, p)) return nearestHallGap(fromAngle);
    switch (p.kind) {
      case 'home':
        return (b.home as { kind: 'box'; pl: BoxPlacement }).pl.angle;
      case 'visit':
        return (this.byId(p.host)!.home as { kind: 'box'; pl: BoxPlacement }).pl.angle;
      case 'stall':
        return STALLS[p.i].angle;
      case 'road':
        return p.angle;
      case 'social':
        return gapAngle(SOCIAL_GAP);
      case 'board':
        return gapAngle(BOARD_GAP);
      case 'bench': {
        const bn = BENCHES[p.i];
        return bn.park ? gapAngle(nearestGate(bn.ringAngle!)) : angleOf(bn.approach);
      }
      case 'park':
        return gapAngle(nearestGate(p.angle));
      case 'pond':
        return gapAngle(nearestGate(POND_RING_ANGLE));
      default:
        return fromAngle;
    }
  }

  /** Parková místa: úhel na parkové cestě a body od cesty k cíli. */
  private parkInfo(p: Place, spot: V2): { ringAngle: number; tail: V2[] } | null {
    if (p.kind === 'park') return { ringAngle: p.angle, tail: [] };
    if (p.kind === 'pond') return { ringAngle: POND_RING_ANGLE, tail: [spot] };
    if (p.kind === 'bench' && BENCHES[p.i].park) return { ringAngle: BENCHES[p.i].ringAngle!, tail: [BENCHES[p.i].approach, spot] };
    return null;
  }

  /** Body od okružní cesty (bez bodu na ní) až do cíle `spot`. */
  private approach(b: Brain, p: Place, spot: V2, anchor: number): V2[] {
    if (this.isHallPlace(b, p)) return [polar(anchor, 4.7), polar(anchor, 2.5), spot];
    const park = this.parkInfo(p, spot);
    if (park) {
      const gate = nearestGate(park.ringAngle);
      return [...gatePath(gate), ...parkArc(gapAngle(gate), park.ringAngle), ...park.tail];
    }
    switch (p.kind) {
      case 'home': {
        const pl = (b.home as { kind: 'box'; pl: BoxPlacement }).pl;
        return [toWorld(pl, [0, 3.9]), toWorld(pl, [0, 2.9]), toWorld(pl, [0, 1.5]), spot];
      }
      case 'visit': {
        const pl = (this.byId(p.host)!.home as { kind: 'box'; pl: BoxPlacement }).pl;
        return [toWorld(pl, [0, 3.9]), toWorld(pl, [0, 2.9]), spot];
      }
      case 'stall':
        return [spot];
      case 'social': {
        const start = polar(anchor, ROAD_R);
        const via = around(start, spot, SOCIAL_CENTER, SOCIAL_OBSTACLE);
        return via ? [via, spot] : [spot];
      }
      case 'bench':
        return [BENCHES[p.i].approach, spot];
      case 'board':
        return [spot];
      default:
        return [];
    }
  }

  /** Naplánuje cestu z místa, kde robot je, do nového místa. */
  go(b: Brain, p: Place, spot: V2, onArrive: (() => void) | null = null) {
    this.leaveSeat(b);
    b.sleeping = false;
    b.pose = 'stand';
    b.y = null;
    b.typing = false;
    b.face = null;
    b.afterWait = null;
    b.onArrive = onArrive;
    if (b.path.length) {
      // Nový cíl uprostřed cesty: zpátky po vlastních stopách k nejbližšímu rozcestí
      // (okružní cesta, případně parková cesta), odtud dál. Jinak by šel „vzduchem“ přes boxy.
      const dstPark = this.parkInfo(p, spot);
      const back: V2[] = [];
      let hub: { kind: 'road' | 'park'; angle: number } | null = null;
      for (let i = b.trail.length - 1; i >= 0; i--) {
        const q = b.trail[i];
        back.push(q);
        const r = Math.hypot(q[0], q[1]);
        if (Math.abs(r - ROAD_R) < 0.05) {
          hub = { kind: 'road', angle: angleOf(q) };
          break;
        }
        if (dstPark && Math.abs(r - PARK_R) < 0.05) {
          hub = { kind: 'park', angle: angleOf(q) };
          break;
        }
      }
      if (hub?.kind === 'park') {
        b.path = [...back, ...parkArc(hub.angle, dstPark!.ringAngle), ...dstPark!.tail];
        b.routeFrom = { loc: { kind: 'park', angle: hub.angle }, spot: polar(hub.angle, PARK_R) };
      } else if (hub) {
        const a2 = this.anchorOf(b, p, hub.angle);
        b.path = [...back, ...ringPath(hub.angle, a2), ...this.approach(b, p, spot, a2)];
        b.routeFrom = { loc: { kind: 'road', angle: hub.angle }, spot: polar(hub.angle, ROAD_R) };
      } else {
        // ještě nevyšel z výchozího místa → vrátit se na něj a jít odtud
        b.path = [...back, ...this.route(b, b.routeFrom.loc, b.routeFrom.spot, p, spot)];
      }
    } else {
      b.path = this.route(b, b.loc, b.pos, p, spot);
      b.routeFrom = { loc: b.loc, spot: [b.pos[0], b.pos[1]] };
    }
    b.trail = [];
    b.loc = p;
  }

  /** Cesta z místa `src` (robot stojí na `srcSpot`) do `p` na `spot`. */
  private route(b: Brain, src: Place, srcSpot: V2, p: Place, spot: V2): V2[] {
    const sameBuilding =
      (p.kind === 'home' && src.kind === 'home') ||
      (this.isHallPlace(b, p) && this.isHallPlace(b, src)) ||
      (p.kind === 'social' && src.kind === 'social') ||
      (p.kind === 'board' && src.kind === 'board');
    if (sameBuilding) return [spot];
    const srcPark = this.parkInfo(src, srcSpot);
    const dstPark = this.parkInfo(p, spot);
    if (srcPark && dstPark) {
      // po parku se chodí rovnou po parkové cestě (z lavičky/břehu nejdřív zpátky na cestu)
      return [...srcPark.tail.slice(0, -1).reverse(), polar(srcPark.ringAngle, PARK_R), ...parkArc(srcPark.ringAngle, dstPark.ringAngle), ...dstPark.tail];
    }
    const hint = this.isHallPlace(b, p) ? angleOf(srcSpot) : this.anchorOf(b, p, angleOf(srcSpot));
    const a1 = this.anchorOf(b, src, hint);
    const a2 = this.anchorOf(b, p, a1);
    const out = this.approach(b, src, srcSpot, a1).slice(0, -1).reverse();
    return [...out, polar(a1, ROAD_R), ...ringPath(a1, a2), ...this.approach(b, p, spot, a2)];
  }

  goHome(b: Brain, spot?: V2, onArrive: (() => void) | null = null) {
    this.go(b, { kind: 'home' }, spot ?? pick(b.work), onArrive);
  }

  private outsideCount() {
    return this.brains.filter((b) => b.loc.kind !== 'home' && b.loc.kind !== 'visit').length;
  }

  // ------------------------------------------------------------ místa k sezení

  private takeSeat(b: Brain, kind: 'bench' | 'social', key: string) {
    this.seats.set(key, b.id);
    b.seat = { kind, key };
  }

  private leaveSeat(b: Brain) {
    if (b.seat && this.seats.get(b.seat.key) === b.id) this.seats.delete(b.seat.key);
    b.seat = null;
  }

  /** Volné místo na lavičce: [index lavičky, strana]. */
  private freeBench(wantPark: boolean | null): { i: number; side: number; key: string } | null {
    const free: { i: number; side: number; key: string }[] = [];
    BENCHES.forEach((bn, i) => {
      if (wantPark !== null && bn.park !== wantPark) return;
      for (const side of [-1, 1]) {
        const key = `bench:${i}:${side}`;
        if (!this.seats.has(key)) free.push({ i, side, key });
      }
    });
    return free.length ? pick(free) : null;
  }

  private benchSeat(i: number, side: number): V2 {
    const bn = BENCHES[i];
    // podél lavičky = kolmo na směr pohledu
    const c = Math.cos(bn.heading);
    const s = Math.sin(bn.heading);
    return [bn.seat[0] + c * 0.42 * side, bn.seat[1] - s * 0.42 * side];
  }

  private freeSocial(): { spot: V2; key: string } | null {
    const n = 8;
    const free = Array.from({ length: n }, (_, i) => i).filter((i) => !this.seats.has(`social:${i}`));
    if (!free.length) return null;
    const i = pick(free);
    return { spot: socialSpot(i, n), key: `social:${i}` };
  }

  // ------------------------------------------------------------ rozhodování

  /** Spí teď robot podle hodin? (Bit je noční pták.) */
  private sleepTime(b: Brain, ctx: Ctx) {
    const h = ctx.hour;
    if (b.id === 'bit') return h >= 1 && h < 7.5;
    return h >= 22.5 || h < 6.5;
  }

  private outdoorFactor(ctx: Ctx) {
    const w = ctx.weather.kind;
    if (w === 'dest' || w === 'bourka') return 0.3;
    if (w === 'snih') return 0.55;
    if (ctx.weather.temp !== null && ctx.weather.temp < -8) return 0.6;
    return 1;
  }

  private score(b: Brain, a: Activity, ctx: Ctx): number {
    const n = b.needs;
    const h = ctx.hour;
    const workday = ctx.weekday >= 1 && ctx.weekday <= 5;
    const povaha = POVAHA[b.id]?.[a] ?? 1;
    let s: number;
    switch (a) {
      case 'work':
        s = 0.55 + (workday && ((h >= 9 && h < 12) || (h >= 13 && h < 17)) ? 0.25 : 0);
        break;
      case 'coffee':
        s = (1 - n.jidlo) * 0.9 + (h >= 7 && h < 10 ? 0.3 : 0) + (h >= 14 && h < 16 ? 0.1 : 0);
        break;
      case 'food':
        s = (1 - n.jidlo) * 1.0 + (h >= 11.5 && h < 13.5 ? 0.4 : 0);
        break;
      case 'visit':
        s = (1 - n.spolecnost) * 1.05 + 0.05;
        break;
      case 'social':
        s = (1 - n.spolecnost) * 0.9 + (h >= 17 && h < 21.5 ? 0.25 : 0) + Math.min(0.15, this.seatsTaken('social') * 0.05);
        break;
      case 'stroll':
        s = (1 - n.zabava) * 0.75;
        break;
      case 'park':
        s = (1 - n.zabava) * 0.95 + (h >= 16 && h < 20 ? 0.1 : 0);
        break;
      case 'bench':
        s = (1 - n.zabava) * 0.8 + (1 - n.energie) * 0.3;
        break;
      case 'pond':
        s = (1 - n.zabava) * 0.85;
        break;
      case 'board':
        s = (1 - n.zabava) * 0.55;
        break;
    }
    s *= povaha;
    if (OUTDOOR.includes(a)) s *= this.outdoorFactor(ctx);
    // tma venku: do parku a k rybníku se moc nechodí
    if ((a === 'park' || a === 'pond') && (h >= 20.5 || h < 7)) s *= 0.3;
    return s + rand(0, 0.25);
  }

  private seatsTaken(prefix: string) {
    let n = 0;
    for (const k of this.seats.keys()) if (k.startsWith(prefix)) n++;
    return n;
  }

  private plan(b: Brain, ctx: Ctx) {
    b.waving = false;
    if (ctx.busy.has(b.id)) {
      // práce (chat, plakátek) → domů ke stolu
      b.activity = 'pracuje na úkolu';
      if (b.loc.kind !== 'home') this.goHome(b, b.work[0]);
      else if (dist(b.pos, b.work[0]) > 0.1) {
        this.leaveSeat(b);
        b.pose = 'stand';
        b.y = null;
        b.path = [b.work[0]];
      } else b.typing = true;
      b.wait = 1;
      return;
    }
    if (this.sleepTime(b, ctx)) return this.toBed(b);
    b.sleeping = false;
    if (b.pose === 'lie') {
      b.pose = 'stand';
      b.y = null;
      this.say(b, pick(['Dobré ráno! ☀️', '*zívá* 🥱', 'Nový den! 💪']), 3);
    }
    // Bit v noci obchází městečko s baterkou
    if (b.id === 'bit' && (ctx.hour >= 22 || ctx.hour < 1) && b.loc.kind === 'home' && rnd() < 0.35) return this.patrol(b);
    if (b.loc.kind !== 'home') {
      b.activity = 'jde domů';
      this.goHome(b);
      return;
    }
    const canGoOut = this.outsideCount() < MAX_OUTSIDE;
    const options: Activity[] = canGoOut ? ['work', 'coffee', 'food', 'visit', 'stroll', 'park', 'bench', 'pond', 'social', 'board'] : ['work', 'visit'];
    let best: Activity = 'work';
    let bestScore = -1;
    for (const a of options) {
      const s = this.score(b, a, ctx);
      if (s > bestScore) {
        bestScore = s;
        best = a;
      }
    }
    switch (best) {
      case 'coffee':
        return this.errand(b, ctx, true);
      case 'food':
        return this.errand(b, ctx, false);
      case 'visit':
        return this.visit(b, ctx);
      case 'stroll':
        return this.stroll(b, ctx);
      case 'park':
        return this.parkWalk(b, ctx);
      case 'bench':
        return this.sitBench(b, ctx);
      case 'pond':
        return this.pond(b, ctx);
      case 'social':
        return this.social(b, ctx);
      case 'board':
        return this.board(b);
      default:
        return this.work(b);
    }
  }

  private work(b: Brain) {
    b.activity = 'pracuje';
    const options = b.work.filter((s) => dist(s, b.pos) > 0.3);
    this.leaveSeat(b);
    b.pose = 'stand';
    b.y = null;
    b.path = [pick(options.length ? options : b.work)];
    b.onArrive = () => {
      b.typing = rnd() < 0.6;
      b.wait = rand(6, 16);
    };
  }

  private toBed(b: Brain) {
    if (b.home.kind === 'box' || b.id === TOWN_HALL_ID) {
      b.activity = 'spí';
      if (b.loc.kind !== 'home') {
        this.goHome(b, b.bed);
        b.wait = 2;
        return;
      }
      if (b.pose !== 'lie' && !b.sleeping) {
        if (dist(b.pos, b.bed) > 0.1) {
          // na radnici se ke křeslu chodí kolem stolu
          b.path = b.home.kind === 'box' ? [b.bed] : [[1.3, -0.3], [1.3, -1.75], b.bed];
          b.wait = 1;
          return;
        }
        // lehnout si (Ondik: usne v křesle)
        b.pos = [b.lie.pos[0], b.lie.pos[1]];
        b.heading = b.lie.heading;
        b.y = b.lie.y;
        b.pose = b.home.kind === 'box' ? 'lie' : 'sit';
        b.sleeping = true;
        b.carry = null;
        this.emote(b, '💤', 3);
      }
      b.wait = 4;
    }
  }

  private patrol(b: Brain) {
    b.activity = 'obchází městečko s baterkou';
    b.carry = 'baterka';
    b.carryUntil = this.t + 600;
    this.say(b, pick(['Noční obchůzka. 🔦', 'Kontrola serverů venku… 🔦']), 3);
    const a = angleOf(b.pos);
    this.go(b, { kind: 'road', angle: a + Math.PI }, polar(a + Math.PI, ROAD_R), () => {
      b.wait = rand(2, 4);
      b.afterWait = () =>
        this.goHome(b, undefined, () => {
          b.carry = null;
          b.wait = rand(10, 20);
        });
    });
  }

  private errand(b: Brain, ctx: Ctx, coffee: boolean) {
    const want = coffee ? ['kavarna'] : ctx.month >= 5 && ctx.month <= 9 && ctx.hour >= 13 ? ['zmrzlina', 'ovoce', 'pekarna'] : ['pekarna', 'ovoce'];
    const choices = STALLS.map((s, i) => ({ s, i })).filter(({ s }) => want.includes(s.id));
    const { s: st, i } = pick(choices.length ? choices : STALLS.map((s, i) => ({ s, i })));
    b.activity = `jde ${POPIS_STANKU[st.id] ?? 'nakoupit'}`;
    this.go(b, { kind: 'stall', i }, st.buy, () => {
      b.face = st.pos;
      b.activity = `nakupuje – ${st.name.toLowerCase()}`;
      // v zimě si ke kávě dá spíš čaj
      const item = st.item === 'kafe' && ctx.weather.temp !== null && ctx.weather.temp < 0 && rnd() < 0.3 ? 'caj' : st.item;
      this.say(b, item === 'caj' ? '🍵 Horký čaj, prosím!' : pick(st.buyLines), 3.5);
      b.wait = 4;
      b.afterWait = () => {
        b.carry = item;
        b.carryUntil = this.t + 45;
        b.needs.jidlo = clamp01(b.needs.jidlo + 0.7);
        this.say(b, pick(st.afterLines), 3);
        b.activity = `nese ${item === 'kafe' ? 'kafe' : item === 'caj' ? 'čaj' : 'nákup'} domů`;
        this.goHome(b, undefined, () => {
          b.activity = 'pracuje';
          b.wait = rand(3, 6);
        });
      };
    });
  }

  private topicLine(b: Brain, ctx: Ctx): string | null {
    const t = ctx.topics[b.id];
    return t?.length ? pick(t) : null;
  }

  private visit(b: Brain, ctx?: Ctx) {
    // radši za kamarády
    const hosts = this.brains.filter((h) => h.id !== b.id && !h.event && !h.sleeping && h.loc.kind === 'home');
    if (!hosts.length) return this.work(b);
    const weighted = hosts.flatMap((h) => Array.from({ length: 1 + Math.round(this.friendship(b.id, h.id) * 4) }, () => h));
    const host = pick(weighted);
    const visitors = this.brains.filter((x) => x.loc.kind === 'visit' && (x.loc as { host: string }).host === host.id).length;
    const spot: V2 =
      host.home.kind === 'box' ? toWorld(host.home.pl, [-0.9 + visitors * 0.7, 2.0]) : [1.5 - visitors * 0.6, -0.1 + visitors * 0.4];
    b.activity = `jde na návštěvu za ${jmeno4(host.agent.name)}`;
    this.go(b, { kind: 'visit', host: host.id }, spot, () => {
      b.activity = `na návštěvě u ${jmeno2(host.agent.name)}`;
      b.face = host.pos;
      const f = this.friendship(b.id, host.id);
      this.say(b, pick(f > 0.6 ? POZDRAV_KAMARAD : f > 0.3 ? POZDRAV : POZDRAV_CIZI).replace('{n}', host.agent.name), 3);
      this.later(1.8, () => {
        if (host.loc.kind === 'home' && !host.walking && !host.sleeping) host.face = b.pos;
        this.say(host, host.sleeping ? 'Zzz… 😴' : pick(ODPOVEDI), 3);
      });
      this.later(4.6, () => {
        const topic = ctx ? this.topicLine(b, ctx) : null;
        this.say(b, topic && rnd() < 0.5 ? topic : pick(SMALL_TALK), 4);
      });
      this.later(8.6, () => {
        if (!host.sleeping) this.say(host, pick(ODPOVEDI), 2.5);
        host.face = null;
      });
      b.wait = 11;
      b.afterWait = () => {
        this.befriend(b, host, 0.03);
        b.needs.spolecnost = clamp01(b.needs.spolecnost + 0.5);
        host.needs.spolecnost = clamp01(host.needs.spolecnost + 0.25);
        if (this.friendship(b.id, host.id) > 0.6) this.emote(b, '❤️', 2);
        this.say(b, 'Tak zatím! 👋', 2.5);
        b.activity = 'jde domů';
        this.goHome(b, undefined, () => {
          b.activity = 'pracuje';
          b.wait = rand(3, 6);
        });
      };
    });
  }

  private weatherLine(b: Brain, ctx: Ctx) {
    if (ctx.weather.kind === 'dest' || ctx.weather.kind === 'bourka') this.say(b, pick(DEST), 2.5);
    else if (ctx.weather.kind === 'snih') this.say(b, pick(SNIH), 2.5);
  }

  private stroll(b: Brain, ctx: Ctx) {
    const angle = angleOf(b.pos) + rand(-2.4, 2.4);
    b.activity = 'prochází se po náměstí';
    this.weatherLine(b, ctx);
    this.go(b, { kind: 'road', angle }, polar(angle, ROAD_R), () => {
      if (rnd() < 0.5) this.say(b, pick(['Hezký den! ☀️', 'Krásné náměstí.', 'Trochu se protáhnu.', 'Kde je kavárna? ☕']), 3);
      b.needs.zabava = clamp01(b.needs.zabava + 0.25);
      b.wait = rand(2, 4);
      b.afterWait = () => this.goHome(b);
    });
  }

  private parkWalk(b: Brain, ctx: Ctx) {
    const a = angleOf(b.pos);
    const target = a + (rnd() < 0.5 ? 1 : -1) * rand(1.2, 2.8);
    b.activity = 'jde do parku';
    this.weatherLine(b, ctx);
    this.go(b, { kind: 'park', angle: target }, polar(target, PARK_R), () => {
      b.activity = 'prochází se parkem';
      this.say(b, pick(PARK), 3);
      b.needs.zabava = clamp01(b.needs.zabava + 0.3);
      b.wait = rand(2, 5);
      b.afterWait = () => {
        // ještě kousek dál po parku, pak domů
        const next = target + (rnd() < 0.5 ? 1 : -1) * rand(0.6, 1.4);
        this.go(b, { kind: 'park', angle: next }, polar(next, PARK_R), () => {
          b.needs.zabava = clamp01(b.needs.zabava + 0.25);
          b.wait = rand(1, 3);
          b.afterWait = () => {
            b.activity = 'jde domů z parku';
            this.goHome(b);
          };
        });
      };
    });
  }

  private sitBench(b: Brain, ctx: Ctx) {
    const seat = this.freeBench(rnd() < 0.5 && this.outdoorFactor(ctx) > 0.5 ? true : null);
    if (!seat) return this.stroll(b, ctx);
    const bn = BENCHES[seat.i];
    this.takeSeat(b, 'bench', seat.key);
    const pos = this.benchSeat(seat.i, seat.side);
    b.activity = bn.park ? 'jde si sednout do parku' : 'jde si sednout na lavičku';
    const reader = b.id === 'lexa' || b.id === 'archivar';
    this.go(b, { kind: 'bench', i: seat.i }, pos, () => {
      // go() uvolnilo místo – znovu ho obsadit
      this.takeSeat(b, 'bench', seat.key);
      b.pose = 'sit';
      b.y = 0.2;
      b.heading = bn.heading;
      b.activity = bn.park ? 'sedí na lavičce v parku' : 'sedí na lavičce';
      if (reader) {
        b.carry = 'kniha';
        b.carryUntil = this.t + 60;
      }
      this.say(b, pick(reader ? CTENI : LAVICKA), 3);
      // soused na lavičce?
      const other = this.brains.find((o) => o !== b && o.seat?.key.startsWith(`bench:${seat.i}:`));
      if (other) {
        this.later(2.2, () => {
          this.say(other, pick(POZDRAV).replace('{n}', b.agent.name), 2.5);
          this.befriend(b, other, 0.02);
          b.needs.spolecnost = clamp01(b.needs.spolecnost + 0.3);
        });
      }
      b.wait = rand(30, 60);
      b.afterWait = () => {
        b.needs.zabava = clamp01(b.needs.zabava + 0.45);
        b.needs.energie = clamp01(b.needs.energie + 0.1);
        if (reader) b.carry = null;
        b.activity = 'jde domů';
        this.goHome(b);
      };
    });
    // go() místo uvolnilo – podržet ho cestou
    this.takeSeat(b, 'bench', seat.key);
  }

  private pond(b: Brain, ctx: Ctx) {
    b.activity = 'jde krmit kachny';
    this.weatherLine(b, ctx);
    this.go(b, { kind: 'pond' }, POND_SPOT, () => {
      b.activity = 'krmí kachny u rybníka';
      b.face = POND.center;
      b.carry = 'chleba';
      b.carryUntil = this.t + 20;
      this.say(b, pick(RYBNIK), 3);
      b.wait = rand(15, 30);
      b.afterWait = () => {
        b.carry = null;
        b.needs.zabava = clamp01(b.needs.zabava + 0.55);
        b.activity = 'jde domů z parku';
        this.goHome(b);
      };
    });
  }

  private social(b: Brain, ctx: Ctx) {
    const place = this.freeSocial();
    if (!place) return this.stroll(b, ctx);
    this.takeSeat(b, 'social', place.key);
    const advent = isAdvent(ctx.month, 15);
    b.activity = advent ? 'jde k vánočnímu stromu' : 'jde ke kašně';
    this.go(b, { kind: 'social' }, place.spot, () => {
      this.takeSeat(b, 'social', place.key);
      b.face = SOCIAL_CENTER;
      b.activity = advent ? 'u vánočního stromu' : 'u kašny';
      const others = this.brains.filter((o) => o !== b && o.loc.kind === 'social' && !o.walking && !o.event);
      if (others.length) {
        const o = pick(others);
        this.say(b, pick(POZDRAV).replace('{n}', o.agent.name), 2.8);
        this.later(1.8, () => this.say(o, pick(ODPOVEDI), 2.5));
        this.later(4.5, () => {
          const topic = this.topicLine(b, ctx);
          this.say(b, topic && rnd() < 0.6 ? topic : pick(SMALL_TALK), 3.5);
        });
        for (const x of others) this.befriend(b, x, 0.01);
        b.needs.spolecnost = clamp01(b.needs.spolecnost + 0.35);
      } else this.say(b, pick(advent ? STROM : KASNA), 3);
      b.wait = rand(20, 40);
      b.afterWait = () => {
        b.needs.spolecnost = clamp01(b.needs.spolecnost + 0.25);
        b.needs.zabava = clamp01(b.needs.zabava + 0.2);
        b.activity = 'jde domů';
        this.goHome(b);
      };
    });
    this.takeSeat(b, 'social', place.key);
  }

  private board(b: Brain) {
    b.activity = 'jde kouknout na burzu';
    this.go(b, { kind: 'board' }, BOARD_VIEW, () => {
      b.activity = 'kouká na burzovní tabuli';
      b.face = polar(gapAngle(BOARD_GAP), 9.2);
      this.say(b, pick(BURZA_RADA), 3);
      b.wait = rand(6, 10);
      b.afterWait = () => {
        b.needs.zabava = clamp01(b.needs.zabava + 0.3);
        this.goHome(b);
      };
    });
  }

  // ------------------------------------------------------------ interakce s uživatelem

  /** Šéf klikl na robota: zamává a něco řekne (třeba se skutečnými daty). */
  greet(id: string, ctx: Ctx) {
    const b = this.byId(id);
    if (!b) return;
    if (b.sleeping) {
      this.say(b, pick(['Zzz… 😴 (spím, šéfe)', 'Mmm… ještě pět minut… 😴']), 3);
      return;
    }
    b.waving = true;
    b.waveUntil = this.t + 2.4;
    if (b.walking) b.pausedUntil = this.t + 2.4;
    const topic = this.topicLine(b, ctx);
    this.say(b, topic && rnd() < 0.7 ? topic : pick(['Ahoj šéfe! 👋', 'Zdravím, šéfe! 🙂', 'Jsem tady! 👋', ...b.agent.idleLines.slice(0, 2)]), 4.5);
  }

  /** Šéf si objednal něco ze stánku – volný robot to koupí a donese mu na radnici. Vrací jméno doručovatele. */
  bossErrand(stallIndex: number, ctx: Ctx): string | null {
    const st = STALLS[stallIndex];
    if (!st) return null;
    const free = this.brains.filter((b) => !b.event && !b.sleeping && !ctx.busy.has(b.id) && b.id !== TOWN_HALL_ID);
    if (!free.length) return null;
    const b = free.sort((x, y) => dist(x.pos, st.buy) - dist(y.pos, st.buy))[0];
    b.event = 'errand';
    b.wait = 999;
    b.activity = `nese šéfovi ${st.item === 'kafe' ? 'kafe' : 'něco dobrého'}`;
    this.say(b, `Už běžím ${POPIS_STANKU[st.id] ?? 'nakoupit'}! 🏃`, 3);
    this.go(b, { kind: 'stall', i: stallIndex }, st.buy, () => {
      b.face = st.pos;
      this.say(b, `${st.icon} Jedno pro šéfa, prosím!`, 3);
      this.later(3, () => {
        b.carry = st.item;
        b.carryUntil = this.t + 120;
        this.go(b, { kind: 'hall' }, [CEO_DESK_DROP[0] + 0.4, CEO_DESK_DROP[1] + 0.9], () => {
          b.face = CEO_DESK_DROP;
          this.say(b, `Pro šéfa! ${st.icon}`, 3.5);
          this.deskItem = { item: st.item, until: this.t + 240, from: b.agent.name };
          b.carry = null;
          this.remember(`${b.agent.name} donesl šéfovi ${st.name.toLowerCase() === 'kavárna' ? 'kafe' : 'dobrotu'} ${st.icon}`);
          const ondik = this.byId(TOWN_HALL_ID);
          if (ondik && !ondik.sleeping) this.later(1.5, () => this.say(ondik, 'Díky, to šéf ocení! 😊', 2.5));
          b.wait = 2.5;
          b.afterWait = () => {
            b.event = null;
            b.activity = 'jde domů';
            this.goHome(b);
          };
        });
      });
    });
    return b.agent.name;
  }

  /** Klik na kašnu / strom: přání – roboti poblíž se rozzáří. */
  wish() {
    this.wishAt = this.t;
    const near = this.brains.filter((b) => dist(b.pos, SOCIAL_CENTER) < 7 && !b.sleeping);
    near.forEach((b, i) => {
      b.face = SOCIAL_CENTER;
      this.later(0.3 + i * 0.4, () => this.emote(b, '✨', 2.5));
    });
    if (near[0]) this.later(0.8, () => this.say(near[0], pick(['Co sis přál, šéfe? ✨', 'Ať se splní! 🌟']), 3));
  }

  /** Klik na rybník: roboti v parku se jdou podívat na kachny. */
  ducks() {
    const near = this.brains.filter((b) => dist(b.pos, POND.center) < 9 && !b.sleeping);
    near.forEach((b) => {
      b.face = POND.center;
      this.emote(b, '🦆', 2.5);
    });
    if (near[0]) this.say(near[0], 'Kachničky připlavaly! 🦆', 3);
  }

  // ------------------------------------------------------------ porada

  startMeeting(onEnd: () => void) {
    if (this.meeting || this.party) return;
    this.meeting = { phase: 'gather', start: this.t, onEnd };
    this.events = [];
    const n = this.brains.length;
    this.brains.forEach((b, i) => {
      b.event = 'meeting';
      b.activity = 'jde na poradu';
      this.say(b, i === 0 ? 'Svolávám poradu! 🏛️' : 'Jdu na poradu!', 3);
      this.go(b, { kind: 'meeting' }, meetingSpot(i, n), () => {
        b.face = MEETING_CENTER;
        b.activity = 'na poradě';
        b.wait = 999;
      });
    });
  }

  private updateMeeting() {
    const m = this.meeting;
    if (!m) return;
    if (m.phase === 'gather') {
      const arrived = this.brains.every((b) => b.path.length === 0);
      if (arrived || this.t - m.start > 60) {
        m.phase = 'talk';
        const [host, ...rest] = this.brains;
        this.say(host, 'Vítejte na poradě! 🏛️', 3.5);
        rest.forEach((b, i) => this.later(3.5 + i * 3.2, () => this.say(b, pick(MEETING_LINES[b.id] ?? ['Všechno v pořádku.']), 3)));
        const end = 3.5 + rest.length * 3.2 + 1;
        this.later(end, () => this.say(host, 'Díky všem, jdeme na to! 💪', 3.5));
        this.later(end + 3.5, () => {
          m.phase = 'leave';
          this.brains.forEach((b) => {
            b.event = null;
            b.face = null;
            b.wait = 0;
            b.activity = 'jde domů';
            this.goHome(b, undefined, () => {
              b.wait = rand(2, 6);
            });
          });
          this.later(45, () => this.finishMeeting());
        });
      }
    } else if (m.phase === 'leave') {
      if (this.brains.every((b) => b.loc.kind === 'home' && b.path.length === 0)) this.finishMeeting();
    }
  }

  private finishMeeting() {
    if (!this.meeting) return;
    const done = this.meeting.onEnd;
    this.meeting = null;
    done();
  }

  // ------------------------------------------------------------ oslava

  startParty(onEnd: () => void, ctx: Ctx) {
    if (this.party || this.meeting) return;
    this.party = { phase: 'gather', start: this.t, onEnd };
    const advent = isAdvent(ctx.month, 15);
    this.remember(advent ? 'Oslava u vánočního stromu 🎄🎉' : 'Oslava u kašny 🎉');
    const n = this.brains.length;
    this.seats.clear();
    this.brains.forEach((b, i) => {
      b.event = 'party';
      b.activity = 'jde na oslavu';
      b.sleeping = false;
      this.say(b, i === 0 ? 'Jdeme slavit! 🎉' : pick(['Jdu! 🎉', 'Párty! 🥳', 'Už běžím!']), 3);
      this.go(b, { kind: 'social' }, socialSpot(i, n), () => {
        b.face = SOCIAL_CENTER;
        b.activity = 'slaví';
        b.wait = 999;
      });
    });
  }

  private updateParty() {
    const p = this.party;
    if (!p) return;
    if (p.phase === 'gather') {
      if (this.brains.every((b) => b.path.length === 0) || this.t - p.start > 70) {
        p.phase = 'dance';
        p.start = this.t;
        const host = this.brains[0];
        this.say(host, 'Na zdraví celého týmu! 🥂', 3.5);
        this.brains.forEach((b, i) => {
          b.dancing = true;
          b.face = null;
          this.later(2 + i * 1.1, () => this.say(b, pick(OSLAVA), 2.8));
          this.later(1 + i * 0.6, () => this.emote(b, pick(['🎵', '🎶', '🎉', '✨']), 3));
        });
        for (let i = 0; i < this.brains.length; i++)
          for (let j = i + 1; j < this.brains.length; j++) this.befriend(this.brains[i], this.brains[j], 0.02);
      }
    } else if (p.phase === 'dance') {
      // tanec: pomalé otáčení
      for (const b of this.brains) b.heading += 0.02;
      if (this.t - p.start > 40) {
        p.phase = 'leave';
        this.say(this.brains[0], 'Díky za skvělou oslavu! 🎉', 3.5);
        this.brains.forEach((b) => {
          b.dancing = false;
          b.event = null;
          b.needs.spolecnost = 1;
          b.needs.zabava = 1;
          b.wait = 0;
          b.activity = 'jde domů z oslavy';
          this.goHome(b, undefined, () => {
            b.wait = rand(2, 6);
          });
        });
        p.start = this.t;
      }
    } else if (this.brains.every((b) => b.loc.kind === 'home' && b.path.length === 0) || this.t - p.start > 60) {
      const done = p.onEnd;
      this.party = null;
      done();
    }
  }

  get meetingActive() {
    return !!this.meeting;
  }

  get partyActive() {
    return !!this.party;
  }

  /** Probíhá oslava v tanečním kole (scéna přidá světýlka a konfety). */
  get dancing() {
    return this.party?.phase === 'dance';
  }

  // ------------------------------------------------------------ přehled

  summary(): SummaryItem[] {
    if (this.meeting) return [{ id: 'porada', icon: '🏛️', text: this.meeting.phase === 'gather' ? 'Roboti se scházejí na poradu' : this.meeting.phase === 'talk' ? 'Porada na radnici právě probíhá' : 'Porada skončila, rozcházejí se' }];
    if (this.party) return [{ id: 'oslava', icon: '🎉', text: this.party.phase === 'gather' ? 'Roboti se scházejí na oslavu' : this.party.phase === 'dance' ? 'Oslava je v plném proudu!' : 'Oslava skončila, rozcházejí se' }];
    const out: SummaryItem[] = [];
    for (const b of this.brains) {
      if (b.loc.kind === 'home' && !b.carry && !b.event) continue;
      if (b.sleeping) continue;
      const icon =
        b.event === 'errand'
          ? '🛎️'
          : b.loc.kind === 'stall'
            ? STALLS[b.loc.i].icon
            : b.loc.kind === 'visit'
              ? '👋'
              : b.loc.kind === 'bench'
                ? '🪑'
                : b.loc.kind === 'park'
                  ? '🌳'
                  : b.loc.kind === 'pond'
                    ? '🦆'
                    : b.loc.kind === 'social'
                      ? '⛲'
                      : b.loc.kind === 'board'
                        ? '📈'
                        : b.carry === 'baterka'
                          ? '🔦'
                          : b.carry
                            ? '🛍️'
                            : '🚶';
      out.push({ id: b.id, icon, text: `${b.agent.name} ${b.activity}` });
    }
    const sleeping = this.brains.filter((b) => b.sleeping).length;
    if (sleeping) out.push({ id: 'spanek', icon: '😴', text: sleeping === 1 ? '1 robot spí' : sleeping < 5 ? `${sleeping} roboti spí` : `${sleeping} robotů spí` });
    const fresh = this.log.find((l) => this.t - l.t < 120);
    if (fresh) out.push({ id: 'zazitek', icon: '💬', text: fresh.text });
    return out;
  }

  /** Nálada 0–1 (průměr potřeb) a emoji pro jmenovku. */
  mood(b: Brain): { value: number; icon: string } {
    const n = b.needs;
    const v = (n.energie + n.jidlo + n.spolecnost + n.zabava) / 4;
    return { value: v, icon: b.sleeping ? '😴' : v > 0.72 ? '😄' : v > 0.5 ? '🙂' : v > 0.32 ? '😐' : '😩' };
  }

  /** Kamarádství pro uložení (localStorage). */
  friendsJson(): Record<string, number> {
    return Object.fromEntries([...this.friends].map(([k, v]) => [k, Math.round(v * 1000) / 1000]));
  }

  /** Nejlepší kamarád robota (pro jmenovku). */
  bestFriend(id: string): { name: string; value: number } | null {
    let best: { name: string; value: number } | null = null;
    for (const o of this.brains) {
      if (o.id === id) continue;
      const v = this.friendship(id, o.id);
      if (!best || v > best.value) best = { name: o.agent.name, value: v };
    }
    return best;
  }

  // ------------------------------------------------------------ krok simulace

  update(dt: number, ctx: Ctx) {
    this.t += dt;
    const due = this.events.filter((e) => e.at <= this.t);
    if (due.length) {
      this.events = this.events.filter((e) => e.at > this.t);
      due.forEach((e) => e.fn());
    }
    this.updateMeeting();
    this.updateParty();
    if (this.deskItem && this.t > this.deskItem.until) this.deskItem = null;

    for (const b of this.brains) {
      if (b.bubble && this.t > b.bubbleUntil) b.bubble = null;
      if (b.emote && this.t > b.emoteUntil) b.emote = null;
      if (b.waving && this.t > b.waveUntil) b.waving = false;
      if (b.carry && this.t > b.carryUntil) b.carry = null;
      this.decayNeeds(b, dt);
      b.umbrella = (ctx.weather.kind === 'dest' || ctx.weather.kind === 'bourka') && b.walking && b.loc.kind !== 'home';

      if (b.path.length && this.t >= b.pausedUntil) {
        this.walk(b, dt);
        continue;
      }
      if (b.path.length) {
        // stojí uprostřed cesty (pozdrav)
        b.walking = false;
        if (b.face) b.heading = turn(b.heading, headingTo(b.pos, b.face), dt * 4);
        continue;
      }

      b.walking = false;
      if (b.pose !== 'sit' && b.pose !== 'lie') {
        // natočení v klidu: na koho mluví, jinak do středu městečka
        const look = b.face ?? (b.home.kind === 'box' && b.loc.kind === 'home' ? ([0, 0] as V2) : null);
        if (look) b.heading = turn(b.heading, headingTo(b.pos, look), dt * 3);
      }

      if (b.event === 'meeting' || b.event === 'party') continue;

      const note = ctx.notes[b.id];
      if (note && !b.bubble && !ctx.busy.has(b.id) && !b.sleeping && this.t > b.nextNote) {
        this.say(b, note, 6);
        b.nextNote = this.t + 25;
      }

      // povídání při práci
      if (!ctx.busy.has(b.id) && !b.bubble && b.loc.kind === 'home' && !b.sleeping) {
        b.nextChatter -= dt;
        if (b.nextChatter <= 0) {
          b.nextChatter = rand(18, 40);
          const topic = this.topicLine(b, ctx);
          this.say(b, topic && rnd() < 0.35 ? topic : pick(b.agent.idleLines), 3.5);
        }
      }
      if (b.sleeping && !b.emote && rnd() < dt / 9) this.emote(b, '💤', 3);

      // když se začne pracovat (chat), přeruš čekání
      if (ctx.busy.has(b.id) && (b.loc.kind !== 'home' || dist(b.pos, b.work[0]) > 0.1) && !b.event) b.wait = Math.min(b.wait, 0);
      // spát se jde i z rozdělané činnosti
      if (this.sleepTime(b, ctx) && !b.sleeping && !b.event && b.loc.kind !== 'home') b.wait = Math.min(b.wait, 0);

      b.wait -= dt;
      if (b.wait > 0) continue;
      if (b.afterWait) {
        const fn = b.afterWait;
        b.afterWait = null;
        fn();
        continue;
      }
      if (b.event === 'errand') continue;
      this.plan(b, ctx);
    }

    this.encounters();
  }

  private decayNeeds(b: Brain, dt: number) {
    const n = b.needs;
    if (b.sleeping) {
      n.energie = clamp01(n.energie + dt / 1800);
      return;
    }
    n.energie = clamp01(n.energie - dt / 30000);
    n.jidlo = clamp01(n.jidlo - dt / 2400);
    n.spolecnost = clamp01(n.spolecnost - dt / 1500);
    n.zabava = clamp01(n.zabava - dt / 1300);
  }

  private walk(b: Brain, dt: number) {
    const target = b.path[0];
    const dx = target[0] - b.pos[0];
    const dz = target[1] - b.pos[1];
    const d = Math.hypot(dx, dz);
    // v dešti se pospíchá
    const speed = 1.05 * b.speed * (b.umbrella ? 1.15 : 1) * (b.event === 'errand' ? 1.25 : 1);
    const step = speed * dt;
    if (d <= step) {
      b.pos = [target[0], target[1]];
      b.trail.push(b.path.shift()!);
      if (b.trail.length > 80) b.trail.shift();
    } else {
      let nx = b.pos[0] + (dx / d) * step;
      let nz = b.pos[1] + (dz / d) * step;
      // vyhýbání: dva jdoucí proti sobě se kousek uhnou (jen venku; o stojící se neodstrkuje, jinak by se zasekl)
      // Uhýbá se jen do strany (dozadu by se dva mohli navzájem zablokovat) a ne těsně u cíle.
      if (b.loc.kind !== 'home' && d > 0.8) {
        const fx = dx / d;
        const fz = dz / d;
        for (const o of this.brains) {
          if (o === b || o.loc.kind === 'home' || !o.walking) continue;
          const ox = nx - o.pos[0];
          const oz = nz - o.pos[1];
          const od = Math.hypot(ox, oz);
          if (od > 0.001 && od < 0.55) {
            const push = (0.55 - od) * 0.3;
            // složka kolmá na směr chůze
            const along = (ox / od) * fx + (oz / od) * fz;
            let lx = ox / od - along * fx;
            let lz = oz / od - along * fz;
            const ll = Math.hypot(lx, lz);
            if (ll < 1e-3) {
              // přesně proti sobě → oba uhnou doprava
              lx = fz;
              lz = -fx;
            } else {
              lx /= ll;
              lz /= ll;
            }
            nx += lx * push;
            nz += lz * push;
          }
        }
      }
      b.pos = [nx, nz];
    }
    b.walking = true;
    if (d > 0.01) b.heading = turn(b.heading, Math.atan2(dx, dz), dt * 10);
    if (!b.path.length) {
      b.walking = false;
      // v cíli: další cesta začíná odsud
      b.trail = [];
      b.routeFrom = { loc: b.loc, spot: [b.pos[0], b.pos[1]] };
      const cb = b.onArrive;
      b.onArrive = null;
      cb?.();
    }
  }

  /** Dva roboti se potkají venku → zastaví se a pozdraví. */
  private encounters() {
    const out = this.brains.filter((b) => b.walking && !b.event && b.loc.kind !== 'home' && this.t >= b.pausedUntil);
    for (let i = 0; i < out.length; i++)
      for (let j = i + 1; j < out.length; j++) {
        const a = out[i];
        const b = out[j];
        if (dist(a.pos, b.pos) > 1.0) continue;
        const k = pairKey(a.id, b.id);
        if (this.t - (this.lastMet.get(k) ?? -999) < 150) continue;
        this.lastMet.set(k, this.t);
        if (rnd() > 0.7) continue;
        const f = this.friendship(a.id, b.id);
        a.pausedUntil = b.pausedUntil = this.t + 4.2;
        a.face = b.pos;
        b.face = a.pos;
        this.say(a, pick(f > 0.6 ? POZDRAV_KAMARAD : f > 0.3 ? POZDRAV : POZDRAV_CIZI).replace('{n}', b.agent.name), 2.4);
        this.later(1.6, () => this.say(b, f > 0.6 ? pick(['Jéé, ahoj! 🤗', 'Rád tě vidím! 😊']) : pick(ODPOVEDI), 2.4));
        if (f > 0.6) this.later(0.6, () => this.emote(a, '❤️', 2));
        this.later(4.2, () => {
          a.face = null;
          b.face = null;
        });
        this.befriend(a, b, 0.015);
        a.needs.spolecnost = clamp01(a.needs.spolecnost + 0.15);
        b.needs.spolecnost = clamp01(b.needs.spolecnost + 0.15);
      }
  }
}

/** Co kdo řekne na poradě. */
const MEETING_LINES: Record<string, string[]> = {
  echo: ['Zprávy jsou čerstvé. 📰', 'Počasí hlídám! 🌦️'],
  postak: ['Pošta je roztříděná. ✉️'],
  chronos: ['Kalendář mám pod kontrolou. 📅', 'Termíny sedí. ⏰'],
  lexa: ['Mám nové poznatky. 📚'],
  kasa: ['Rozpočet sedí. 💰'],
  bit: ['Servery běží. 🔧', 'Všechno funguje. 💻'],
  klik: ['Spouštěč je připravený. ▶️'],
  archivar: ['Dokumenty jsou v pořádku. 🗂️'],
};

export const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/** „Kasa“ → „u Kasy“ (2. pád, jednoduše pro jména agentů). */
export function jmeno2(n: string): string {
  if (n.endsWith('a')) return `${n.slice(0, -1)}y`;
  if (n.endsWith('ář')) return `${n}e`;
  if (n.endsWith('k')) return `${n}a`;
  if (/[oó]s$/.test(n)) return `${n}e`;
  if (n.endsWith('t')) return `${n}a`;
  if (n.endsWith('o')) return `${n.slice(0, -1)}a`;
  return n;
}

/** „Kasa“ → „za Kasou“ (7. pád). */
export function jmeno4(n: string): string {
  if (n.endsWith('a')) return `${n.slice(0, -1)}ou`;
  if (n.endsWith('o')) return `${n.slice(0, -1)}em`;
  if (n.endsWith('ář')) return `${n}em`;
  return `${n}em`;
}
