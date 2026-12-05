import { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls, PerformanceMonitor } from '@react-three/drei';
import { type Mesh, Vector3 } from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { AGENT_BY_ID } from '../world/agents';
import { PLACEMENTS, TOWN_HALL_ID, TOWN_HALL_RADIUS, RING_RADIUS, placementId } from '../world/layout';
import type { LightMode } from '../hooks/useClock';
import { OfficeBox } from './OfficeBox';
import { TownHall, TownHallLabel } from './TownHall';
import { Stall } from './Stall';
import { TownLife, robotPositions, type TownApi } from './TownLife';
import { BOARD_GAP, STALLS, gapAngle } from './town';
import { MarketBoard } from './MarketBoard';
import { SkyAndLight } from './Sky';
import { Nature } from './Nature';
import { Plaza } from './Plaza';
import { sunFor, weatherKind } from './nebe';
import { isAdvent, type SummaryItem, type Weather as SimWeather } from './sim';
import type { Trh, Weather } from '../api';
import type { TourAction, TourShot } from '../components/Tour';

interface World3DProps {
  time: Date;
  lightMode: LightMode;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  busy: Set<string>;
  /** Vlastní text bubliny pracujícího robota (agentId → text). */
  busyLabels?: Record<string, string>;
  /** Zvýšením čísla se svolá porada na radnici. */
  meetingId: number;
  meetingActive: boolean;
  onMeetingEnd: () => void;
  /** Zvýšením čísla začne oslava u kašny / stromu. */
  partyId?: number;
  onPartyEnd?: () => void;
  /** Co má robot občas připomenout (agentId → text). */
  robotNotes?: Record<string, string>;
  /** Věty se skutečnými daty, které můžou roboti říct (agentId → věty). */
  robotTopics?: Record<string, string[]>;
  onTownSummary?: (items: SummaryItem[]) => void;
  /** Jarvis zrovna mluví/poslouchá – holo nad podstavcem na radnici se rozzáří. */
  jarvis?: boolean;
  /** ceny pro burzovní tabuli na náměstí */
  trh?: Trh | null;
  onOpenMarket?: () => void;
  /** skutečné počasí v Lipníku (déšť, sníh, mraky, mráz) */
  weather?: Weather | null;
  /** prohlídka městečka: záběr kamery a živá ukázka (n = pořadí, ať se stejná ukázka dá zopakovat) */
  tourShot?: TourShot | null;
  tourAction?: (TourAction & { n: number }) | null;
}

/** Výchozí pohled na celé městečko; na úzké (telefonní) obrazovce víc z dálky. */
function overview(aspect: number) {
  return aspect < 0.85 ? { height: 52, dist: 48 } : { height: 22, dist: 28 };
}

export function World3D(props: World3DProps) {
  const [initial] = useState(() => overview(window.innerWidth / Math.max(1, window.innerHeight - 120)));
  // výkon: na slabším počítači se sníží rozlišení vykreslování
  const [dpr, setDpr] = useState(() => Math.min(2, window.devicePixelRatio || 1));
  return (
    <Canvas
      className="world3d"
      shadows
      dpr={dpr}
      gl={{ logarithmicDepthBuffer: true, antialias: true, powerPreference: 'high-performance' }}
      camera={{ position: [0, initial.height, initial.dist], fov: 45, near: 0.8, far: 260 }}
      onPointerMissed={() => props.onSelect(null)}
      onCreated={(state) => {
        // ladění: ?ladeni → statistiky vykreslování v konzoli (window.__mesto.gl.info)
        if (new URLSearchParams(window.location.search).has('ladeni')) (window as unknown as { __mesto: typeof state }).__mesto = state;
      }}
    >
      <PerformanceMonitor onDecline={() => setDpr((d) => Math.max(1, d - 0.5))} onIncline={() => setDpr((d) => Math.min(Math.min(2, window.devicePixelRatio || 1), d + 0.25))} flipflops={3} />
      <Scene {...props} />
    </Canvas>
  );
}

function Scene({
  time,
  lightMode,
  selectedId,
  onSelect,
  busy,
  busyLabels = {},
  meetingId,
  meetingActive,
  onMeetingEnd,
  partyId = 0,
  onPartyEnd = () => {},
  robotNotes = {},
  robotTopics = {},
  onTownSummary,
  jarvis = false,
  trh = null,
  onOpenMarket,
  weather = null,
  tourShot = null,
  tourAction = null,
}: World3DProps) {
  const select = onSelect as (id: string) => void;
  // slunce podle skutečného času; přepínač „den/noc“ ho přebije
  const minute = Math.floor(time.getTime() / 60_000);
  const sun = useMemo(() => {
    if (lightMode === 'day') {
      const noon = new Date(time);
      noon.setHours(12, 30, 0, 0);
      return sunFor(noon);
    }
    if (lightMode === 'night') {
      const night = new Date(time);
      night.setHours(23, 0, 0, 0);
      return sunFor(night);
    }
    // ladění: ?ladeni&hodina=14 ukáže městečko v jinou hodinu
    const q = new URLSearchParams(window.location.search);
    if (q.has('ladeni') && q.has('hodina')) {
      const d = new Date(time);
      const h = Number(q.get('hodina'));
      d.setHours(Math.floor(h), Math.round((h % 1) * 60), 0, 0);
      return sunFor(d);
    }
    return sunFor(time);
    // přepočet jednou za minutu stačí
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [minute, lightMode]);
  const darkness = sun.darkness;
  const night = darkness > 0.5;
  const month = time.getMonth() + 1;
  const code = weather?.current.code ?? null;
  const temp = weather?.current.temp ?? null;
  const simWeather = useMemo<SimWeather>(() => ({ kind: weatherKind(code), temp }), [code, temp]);
  const snow = simWeather.kind === 'snih';
  const frozen = temp !== null && temp <= -2 && (month >= 11 || month <= 3);
  const advent = isAdvent(month, time.getDate());
  const winter = month === 12 || month <= 2;

  const api = useRef<TownApi | null>(null);
  const [dancing, setDancing] = useState(false);
  const [wishAt, setWishAt] = useState(-1e9);
  // prohlídka: živé ukázky (pozdrav, přání u kašny, kachny)
  useEffect(() => {
    if (!tourAction) return;
    if (tourAction.kind === 'greet' && tourAction.who) api.current?.greet(tourAction.who);
    if (tourAction.kind === 'wish') wish();
    if (tourAction.kind === 'ducks') api.current?.ducks();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tourAction?.n]);
  const wish = () => {
    setWishAt(performance.now());
    api.current?.wish();
  };

  return (
    <>
      <SkyAndLight sun={sun} weather={simWeather} code={code} month={month} />
      <Nature month={month} snow={snow} frozen={frozen} night={night} onDucks={() => api.current?.ducks()} />
      <Plaza night={night} snow={snow} frozen={frozen} advent={advent} winter={winter} party={dancing} wishAt={wishAt} onWish={wish} />

      <TownHall selected={selectedId === TOWN_HALL_ID} darkness={darkness} onSelect={select} jarvis={jarvis} />
      <TownHallLabel selected={selectedId === TOWN_HALL_ID} onSelect={select} />

      {PLACEMENTS.map((pl) => {
        const agent = pl.agentId ? AGENT_BY_ID[pl.agentId] : null;
        return (
          <OfficeBox key={pl.key} placement={pl} agent={agent} selected={selectedId === placementId(pl)} night={night} darkness={darkness} time={time} onSelect={select} />
        );
      })}

      {STALLS.map((st, i) => (
        <Stall key={st.id} stall={st} onOrder={() => api.current?.order(i) ?? null} />
      ))}

      {(() => {
        const a = gapAngle(BOARD_GAP);
        const r = (TOWN_HALL_RADIUS + RING_RADIUS) / 2 + 0.6;
        return <MarketBoard position={[Math.sin(a) * r, 0, Math.cos(a) * r]} trh={trh} onOpen={() => onOpenMarket?.()} />;
      })()}

      <TownLife
        time={time}
        busy={busy}
        busyLabels={busyLabels}
        meetingId={meetingId}
        onMeetingEnd={onMeetingEnd}
        partyId={partyId}
        onPartyEnd={onPartyEnd}
        onSelect={select}
        notes={robotNotes}
        topics={robotTopics}
        weather={simWeather}
        onSummary={onTownSummary}
        onDancing={setDancing}
        apiRef={api}
      />

      <OrbitControls
        makeDefault
        enableDamping
        dampingFactor={0.08}
        minDistance={4}
        maxDistance={62}
        maxPolarAngle={1.38}
        autoRotate={!selectedId && !meetingActive && !dancing && !tourShot}
        autoRotateSpeed={0.3}
      />
      <CameraRig selectedId={selectedId ?? (meetingActive ? TOWN_HALL_ID : null)} tour={tourShot} />
      <ShadowBudget />
    </>
  );
}

/**
 * Úspora výkonu u stínů:
 * - drobnosti (hrnky, monitory, knihy…) stín nevrhají – uvnitř boxů by ho stejně nikdo neviděl,
 *   roboti a velké věci ho mají dál (`userData.stin`),
 * - stínová mapa se přepočítá jen každý třetí snímek (slunce i roboti se hýbou pomalu).
 */
function ShadowBudget() {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const frame = useRef(0);
  useEffect(() => {
    gl.shadowMap.autoUpdate = false;
    gl.shadowMap.needsUpdate = true;
    const prune = () => {
      const keep = new Set<unknown>();
      scene.traverse((o) => {
        if (o.userData.stin) o.traverse((c) => keep.add(c));
      });
      scene.traverse((o) => {
        const m = o as Mesh;
        if (!m.isMesh || !m.castShadow || keep.has(m) || (m as unknown as { isInstancedMesh?: boolean }).isInstancedMesh) return;
        const g = m.geometry;
        if (!g.boundingSphere) g.computeBoundingSphere();
        const sc = m.getWorldScale(new Vector3());
        const r = (g.boundingSphere?.radius ?? 1) * Math.max(sc.x, sc.y, sc.z);
        if (r < 0.32) m.castShadow = false;
      });
      gl.shadowMap.needsUpdate = true;
    };
    const t1 = setTimeout(prune, 1500);
    // nově přidané věci (přepnutí zima/léto, oslava…) občas projít znovu
    const t2 = setInterval(prune, 15000);
    return () => {
      clearTimeout(t1);
      clearInterval(t2);
      gl.shadowMap.autoUpdate = true;
    };
  }, [gl, scene]);
  useFrame(() => {
    if (++frame.current % 3 === 0) gl.shadowMap.needsUpdate = true;
  });
  return null;
}

/**
 * Kamera: při výběru boxu (nebo radnice) plynule přeletí k němu; když je vybraný robot venku
 * (v parku, u kašny…), sleduje ho. Při zrušení výběru se vrátí do přehledu.
 */
function CameraRig({ selectedId, tour = null }: { selectedId: string | null; tour?: TourShot | null }) {
  const controls = useThree((s) => s.controls) as OrbitControlsImpl | null;
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const anim = useRef(0);
  const goal = useRef<{ target: Vector3; cam: Vector3 } | null>(null);
  const follow = useRef(false);
  const first = useRef(true);
  const tmp = useMemo(() => new Vector3(), []);

  useEffect(() => {
    if (!controls) return;
    if (first.current) {
      first.current = false;
      if (!selectedId) return;
    }
    follow.current = false;
    if (selectedId === TOWN_HALL_ID) {
      const dir = new Vector3(camera.position.x, 0, camera.position.z).normalize();
      goal.current = { target: new Vector3(0, 1.4, 0), cam: dir.multiplyScalar(10.5).add(new Vector3(0, 4.2, 0)) };
    } else if (selectedId) {
      const robot = robotPositions.get(selectedId);
      const pl = PLACEMENTS.find((p) => placementId(p) === selectedId);
      if (robot && !robot.home) {
        // robot je venku → sledovat ho
        follow.current = true;
      } else if (pl) {
        const box = new Vector3(...pl.position);
        const inward = box.clone().normalize().multiplyScalar(-1);
        goal.current = { target: box.clone().add(new Vector3(0, 0.9, 0)), cam: box.clone().add(inward.multiplyScalar(7.5)).add(new Vector3(0, 5.5, 0)) };
      } else return;
    } else {
      const dir = new Vector3(camera.position.x - controls.target.x, 0, camera.position.z - controls.target.z);
      if (dir.lengthSq() < 0.01) dir.set(0, 0, 1);
      const ov = overview(size.width / size.height);
      dir.normalize().multiplyScalar(ov.dist);
      goal.current = { target: new Vector3(0, 0, 0), cam: dir.add(new Vector3(0, ov.height, 0)) };
    }
    anim.current = 1.6;
    // když uživatel sám otočí kamerou, přelet se zastaví (sledování ne – jen se přizpůsobí)
    const stop = () => (anim.current = 0);
    controls.addEventListener('start', stop);
    return () => controls.removeEventListener('start', stop);
  }, [selectedId, controls, camera]); // eslint-disable-line react-hooks/exhaustive-deps

  // prohlídka: filmový přelet k záběru a pak pomalé kroužení kolem cíle
  const tourAnim = useRef(0);
  const tourGoal = useRef<{ target: Vector3; cam: Vector3 } | null>(null);
  useEffect(() => {
    if (!tour) {
      if (tourGoal.current) {
        tourGoal.current = null;
        // po prohlídce zpátky do přehledu
        const ov = overview(size.width / size.height);
        goal.current = { target: new Vector3(0, 0, 0), cam: new Vector3(0, ov.height, ov.dist) };
        anim.current = 2;
      }
      return;
    }
    tourGoal.current = { target: new Vector3(...tour.target), cam: new Vector3(...tour.cam) };
    tourAnim.current = 0;
    follow.current = false;
  }, [tour]); // eslint-disable-line react-hooks/exhaustive-deps

  useFrame((_, dt) => {
    if (!controls) return;
    if (tour && tourGoal.current) {
      const g = tourGoal.current;
      tourAnim.current += dt;
      // pomalé kroužení cílového záběru kolem svislé osy
      const ang = tourAnim.current * (tour.orbit ?? 0.04);
      const off = g.cam.clone().sub(g.target);
      const c = Math.cos(ang);
      const sn = Math.sin(ang);
      const want = new Vector3(off.x * c - off.z * sn, off.y, off.x * sn + off.z * c).add(g.target);
      // přelet: zpočátku plynule, pak přesně na kroužící dráze
      const k = 1 - Math.exp(-dt * (tourAnim.current < 2.5 ? 1.8 : 4));
      // kamera míří kousek pod cíl, ať je cíl v horní části obrazu (dole je karta s komentářem)
      const look = g.target.clone().sub(new Vector3(0, off.length() * 0.17, 0));
      controls.target.lerp(look, k);
      camera.position.lerp(want, k);
      controls.update();
      return;
    }
    if (follow.current && selectedId) {
      const r = robotPositions.get(selectedId);
      if (r) {
        const k = 1 - Math.exp(-dt * 2.5);
        tmp.set(r.pos[0], 0.9, r.pos[1]);
        const delta = tmp.clone().sub(controls.target).multiplyScalar(k);
        controls.target.add(delta);
        camera.position.add(delta);
        // první přiblížení k robotovi
        if (anim.current > 0) {
          anim.current -= dt;
          const want = tmp.clone().add(camera.position.clone().sub(controls.target).setY(0).normalize().multiplyScalar(7)).add(new Vector3(0, 4.5, 0));
          camera.position.lerp(want, 1 - Math.exp(-dt * 2.5));
        }
        controls.update();
      }
      return;
    }
    if (anim.current <= 0 || !goal.current) return;
    anim.current -= dt;
    const k = 1 - Math.exp(-dt * 3.5);
    controls.target.lerp(goal.current.target, k);
    camera.position.lerp(goal.current.cam, k);
    controls.update();
  });
  return null;
}
