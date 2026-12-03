/**
 * Život v městečku – most mezi simulací (sim.ts) a 3D scénou: vykreslí roboty, předává jim
 * čas, počasí a skutečná data, reaguje na kliknutí (pozdrav, objednávka pro šéfa, přání u kašny,
 * kachny), svolává poradu a oslavu a pamatuje si kamarádství robotů.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import type { ThreeEvent } from '@react-three/fiber';
import { RobotBody } from './Robot3D';
import { TownSim, type Ctx, type SummaryItem, type Weather } from './sim';
import { CEO_DESK_DROP, HALL_FLOOR } from './spots';
import type { V2 } from './town';

const FRIENDS_KEY = 'mestecko-kamaradi';

/** Kde roboti zrovna jsou (čte kamera, když sleduje vybraného robota). */
export const robotPositions = new Map<string, { pos: V2; home: boolean }>();

/** Ovládání života v městečku zvenku (z menu, kliknutí na stánky…). */
export interface TownApi {
  greet: (id: string) => void;
  order: (stallIndex: number) => string | null;
  wish: () => void;
  ducks: () => void;
}

interface TownLifeProps {
  time: Date;
  busy: Set<string>;
  busyLabels: Record<string, string>;
  /** Zvýšením čísla se svolá porada. */
  meetingId: number;
  onMeetingEnd: () => void;
  /** Zvýšením čísla začne oslava. */
  partyId: number;
  onPartyEnd: () => void;
  onSelect: (id: string) => void;
  notes?: Record<string, string>;
  topics?: Record<string, string[]>;
  weather: Weather;
  /** Každé 2 s dostane přehled, co se v městečku děje. */
  onSummary?: (items: SummaryItem[]) => void;
  /** Probíhá taneční část oslavy (scéna přidá lampiony a konfety). */
  onDancing?: (on: boolean) => void;
  apiRef?: React.MutableRefObject<TownApi | null>;
}

function loadFriends(): Record<string, number> | undefined {
  try {
    const raw = localStorage.getItem(FRIENDS_KEY);
    return raw ? (JSON.parse(raw) as Record<string, number>) : undefined;
  } catch {
    return undefined;
  }
}

export function TownLife({ time, busy, busyLabels, meetingId, onMeetingEnd, partyId, onPartyEnd, onSelect, notes = {}, topics = {}, weather, onSummary, onDancing, apiRef }: TownLifeProps) {
  const sim = useMemo(() => new TownSim({ friends: loadFriends() }), []);
  const [hovered, setHovered] = useState<string | null>(null);
  const [desk, setDesk] = useState<string | null>(null);

  // ladění: s ?ladeni v adrese je simulace dostupná v konzoli jako window.mestecko
  useEffect(() => {
    if (new URLSearchParams(window.location.search).has('ladeni')) (window as unknown as { mestecko: TownSim }).mestecko = sim;
  }, [sim]);

  const ctx = useRef<Ctx>({ hour: 12, month: 1, weekday: 1, busy, notes, topics, weather });
  const debugHour = useMemo(() => {
    const q = new URLSearchParams(window.location.search);
    const h = Number(q.get('hodina'));
    return q.has('ladeni') && q.has('hodina') && h >= 0 && h < 24 ? h : null;
  }, []);
  ctx.current = {
    hour: debugHour ?? time.getHours() + time.getMinutes() / 60,
    month: time.getMonth() + 1,
    weekday: time.getDay(),
    busy,
    notes,
    topics,
    weather,
  };

  const endRef = useRef(onMeetingEnd);
  endRef.current = onMeetingEnd;
  const partyEndRef = useRef(onPartyEnd);
  partyEndRef.current = onPartyEnd;
  useEffect(() => {
    if (meetingId > 0) sim.startMeeting(() => endRef.current());
  }, [meetingId, sim]);
  useEffect(() => {
    if (partyId > 0) sim.startParty(() => partyEndRef.current(), ctx.current);
  }, [partyId, sim]);

  if (apiRef) {
    apiRef.current = {
      greet: (id) => sim.greet(id, ctx.current),
      order: (i) => sim.bossErrand(i, ctx.current),
      wish: () => sim.wish(),
      ducks: () => sim.ducks(),
    };
  }

  // přehled pro informační panel + ukládání kamarádství
  const summaryRef = useRef(onSummary);
  summaryRef.current = onSummary;
  useEffect(() => {
    let last = '';
    let saved = '';
    let n = 0;
    const t = setInterval(() => {
      const s = sim.summary();
      const key = JSON.stringify(s);
      if (key !== last) {
        last = key;
        summaryRef.current?.(s);
      }
      if (++n % 15 === 0) {
        const f = JSON.stringify(sim.friendsJson());
        if (f !== saved) {
          saved = f;
          try {
            localStorage.setItem(FRIENDS_KEY, f);
          } catch {
            // bez úložiště se kamarádství jen nezapamatuje
          }
        }
      }
    }, 2000);
    return () => clearInterval(t);
  }, [sim]);

  // ladění: ?ladeni&rychlost=5 zrychlí život
  const speed = useMemo(() => {
    const q = new URLSearchParams(window.location.search);
    return q.has('ladeni') ? Math.min(20, Math.max(1, Number(q.get('rychlost') ?? 1))) : 1;
  }, []);
  const dancing = useRef(false);
  const dancingCb = useRef(onDancing);
  dancingCb.current = onDancing;
  useFrame((_, dt) => {
    // při nízkém počtu snímků víc menších kroků, aby roboti nezpomalili
    let rest = Math.min(dt, 0.5) * speed;
    while (rest > 0) {
      const step = Math.min(rest, 0.05);
      sim.update(step, ctx.current);
      rest -= step;
    }
    for (const b of sim.brains) robotPositions.set(b.id, { pos: b.pos, home: b.loc.kind === 'home' });
    if (sim.dancing !== dancing.current) {
      dancing.current = sim.dancing;
      dancingCb.current?.(sim.dancing);
    }
    const d = sim.deskItem?.item ?? null;
    if (d !== desk) setDesk(d);
  });

  return (
    <>
      {sim.brains.map((b) => (
        <group
          key={b.id}
          onClick={(e: ThreeEvent<MouseEvent>) => {
            e.stopPropagation();
            if (e.delta > 6) return;
            sim.greet(b.id, ctx.current);
            onSelect(b.id);
          }}
          onPointerOver={(e) => {
            e.stopPropagation();
            setHovered(b.id);
            document.body.style.cursor = 'pointer';
          }}
          onPointerOut={() => {
            setHovered((h) => (h === b.id ? null : h));
            document.body.style.cursor = '';
          }}
        >
          <RobotBody
            brain={b}
            color={b.agent.color}
            busy={busy.has(b.id)}
            busyText={busyLabels[b.id]}
            hovered={hovered === b.id}
            info={() => {
              const f = sim.bestFriend(b.id);
              return { name: b.agent.name, activity: b.activity, mood: sim.mood(b).icon, friend: f && f.value > 0.55 ? f.name : null };
            }}
          />
        </group>
      ))}
      {/* co roboti donesli šéfovi na stůl */}
      {desk && (
        <group position={[CEO_DESK_DROP[0], HALL_FLOOR + 0.84, CEO_DESK_DROP[1]]}>
          <mesh>
            <cylinderGeometry args={[0.06, 0.05, 0.14, 14]} />
            <meshStandardMaterial color="#ffffff" />
          </mesh>
          <mesh position={[0, 0.075, 0]}>
            <cylinderGeometry args={[0.062, 0.062, 0.02, 14]} />
            <meshStandardMaterial color={desk === 'kafe' ? '#6b3f22' : desk === 'zmrzlina' ? '#f7a8c8' : '#d9963f'} />
          </mesh>
          {desk === 'kafe' && (
            <mesh position={[0, 0.2, 0]}>
              <sphereGeometry args={[0.05, 8, 6]} />
              <meshBasicMaterial color="#ffffff" transparent opacity={0.35} />
            </mesh>
          )}
        </group>
      )}
    </>
  );
}
