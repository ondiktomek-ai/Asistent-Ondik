/**
 * Krajina kolem městečka: tráva, kopce na obzoru, park s okružní cestou, stromy podle ročního
 * období (zima holé, jaro kvete, podzim barevný), keře, kytky, kameny, rybník s kachnami
 * (v mrazu zamrzne), lavičky a lampy se světelnými kruhy. Stromů je hodně, proto se kreslí
 * jako „instance“ – jedna geometrie, mnoho kopií – a stojí to minimum výkonu.
 */
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import {
  AdditiveBlending,
  BufferAttribute,
  type BufferGeometry,
  CanvasTexture,
  CircleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DodecahedronGeometry,
  type Group,
  IcosahedronGeometry,
  type InstancedMesh,
  MeshStandardMaterial,
  Object3D,
  RepeatWrapping,
  RingGeometry,
  SRGBColorSpace,
} from 'three';
import { BENCHES, GATE_GAPS, PARK_R, PLAZA_R, POND, POND_SPOT, gapAngle, inPond, polar, type V2 } from './town';

// ---------------------------------------------------------------- náhoda a sezóny

function seeded(seed: number) {
  let s = seed;
  return () => (s = (s * 9301 + 49297) % 233280) / 233280;
}

export type Season = 'zima' | 'jaro' | 'leto' | 'podzim';
export function seasonOf(month: number): Season {
  if (month === 12 || month <= 2) return 'zima';
  if (month <= 5) return 'jaro';
  if (month <= 8) return 'leto';
  return 'podzim';
}

const CROWN: Record<Season, string[]> = {
  zima: ['#8d8173', '#7c7266', '#978b7c'],
  jaro: ['#7cc46a', '#8fd174', '#f2b8cf', '#6fb85e'],
  leto: ['#4f9a4a', '#5aa652', '#3f8a44', '#64ad55'],
  podzim: ['#d98a2b', '#c4512b', '#e0b13a', '#9a6a2a', '#6f9a3a'],
};
const GRASS: Record<Season, string> = { zima: '#88a072', jaro: '#78b85e', leto: '#6aa957', podzim: '#8a9c55' };

// ---------------------------------------------------------------- kde co roste

interface Spot {
  x: number;
  z: number;
  s: number;
  r: number;
  c: number;
}

/** Je místo volné pro strom / keř (mimo náměstí, cesty, bránu, rybník a lavičky)? */
function free(x: number, z: number, margin: number): boolean {
  const r = Math.hypot(x, z);
  if (r < PLAZA_R + 0.6 + margin) return false;
  if (Math.abs(r - PARK_R) < 1.0 + margin) return false;
  const a = Math.atan2(x, z);
  for (const g of GATE_GAPS) {
    const ga = gapAngle(g);
    const da = Math.atan2(Math.sin(a - ga), Math.cos(a - ga));
    if (Math.abs(da) * r < 1.2 + margin && r < PARK_R + 1.5) return false;
  }
  if (inPond([x, z], 1.4 + margin)) return false;
  // cestička k rybníku
  if (Math.hypot(x - POND_SPOT[0], z - POND_SPOT[1]) < 1.6 + margin) return false;
  for (const b of BENCHES) if (Math.hypot(x - b.seat[0], z - b.seat[1]) < 1.5 + margin) return false;
  return true;
}

function scatter(seed: number, count: number, rMin: number, rMax: number, margin: number): Spot[] {
  const rnd = seeded(seed);
  const out: Spot[] = [];
  let guard = 0;
  while (out.length < count && guard++ < count * 40) {
    const a = rnd() * Math.PI * 2;
    const r = rMin + Math.sqrt(rnd()) * (rMax - rMin);
    const x = Math.sin(a) * r;
    const z = Math.cos(a) * r;
    if (!free(x, z, margin)) continue;
    if (out.some((o) => Math.hypot(o.x - x, o.z - z) < margin * 2 + 0.6)) continue;
    out.push({ x, z, s: 0.75 + rnd() * 0.7, r: rnd() * Math.PI * 2, c: rnd() });
  }
  return out;
}

// ---------------------------------------------------------------- instance

const dummy = new Object3D();

/** InstancedMesh s maticemi (pozice, otočení, měřítko) a barvami. */
function Instanced({
  geometry,
  material,
  items,
  shadow = true,
}: {
  geometry: BufferGeometry;
  material: MeshStandardMaterial;
  items: { p: [number, number, number]; s: [number, number, number]; r?: number; color?: string }[];
  shadow?: boolean;
}) {
  const ref = useRef<InstancedMesh>(null);
  useLayoutEffect(() => {
    const m = ref.current;
    if (!m) return;
    const col = new Color();
    items.forEach((it, i) => {
      dummy.position.set(...it.p);
      dummy.rotation.set(0, it.r ?? 0, 0);
      dummy.scale.set(...it.s);
      dummy.updateMatrix();
      m.setMatrixAt(i, dummy.matrix);
      if (it.color) m.setColorAt(i, col.set(it.color));
    });
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
    m.computeBoundingSphere();
  }, [items]);
  if (!items.length) return null;
  return <instancedMesh ref={ref} args={[geometry, material, items.length]} castShadow={shadow} receiveShadow />;
}

// ---------------------------------------------------------------- stromy, keře, kytky, kameny

function Trees({ season, snow }: { season: Season; snow: boolean }) {
  const geo = useMemo(
    () => ({
      trunk: new CylinderGeometry(0.13, 0.2, 1, 7),
      crown: new IcosahedronGeometry(1, 1),
      cone: new ConeGeometry(1, 1, 8),
    }),
    [],
  );
  const mat = useMemo(
    () => ({
      bark: new MeshStandardMaterial({ color: '#6e4e33', roughness: 1 }),
      birch: new MeshStandardMaterial({ color: '#efece4', roughness: 0.9 }),
      leaves: new MeshStandardMaterial({ color: '#ffffff', roughness: 0.95, flatShading: true }),
      pine: new MeshStandardMaterial({ color: '#2f6e45', roughness: 0.95, flatShading: true }),
      snow: new MeshStandardMaterial({ color: '#f4f8fb', roughness: 0.9, flatShading: true }),
    }),
    [],
  );
  const layout = useMemo(() => {
    const spots = [...scatter(21, 120, PARK_R + 1.6, 38, 0.9), ...scatter(5, 14, PLAZA_R + 1.2, PARK_R - 1.3, 0.7)];
    const rnd = seeded(77);
    const kinds = spots.map(() => {
      const v = rnd();
      return v < 0.42 ? 'listnac' : v < 0.78 ? 'jehlicnan' : 'briza';
    });
    return { spots, kinds };
  }, []);

  const items = useMemo(() => {
    const trunks: Parameters<typeof Instanced>[0]['items'] = [];
    const birchTrunks: typeof trunks = [];
    const crowns: typeof trunks = [];
    const cones: typeof trunks = [];
    const snowCaps: typeof trunks = [];
    const palette = CROWN[season];
    layout.spots.forEach((t, i) => {
      const k = layout.kinds[i];
      const h = 2.2 * t.s;
      if (k === 'jehlicnan') {
        trunks.push({ p: [t.x, h * 0.18, t.z], s: [0.9, h * 0.36, 0.9], r: t.r });
        for (let l = 0; l < 3; l++) {
          const w = (1.15 - l * 0.28) * t.s;
          const y = h * (0.42 + l * 0.27);
          cones.push({ p: [t.x, y, t.z], s: [w, h * 0.45, w], r: t.r + l });
          if (snow) snowCaps.push({ p: [t.x, y + h * 0.12, t.z], s: [w * 0.62, h * 0.22, w * 0.62], r: t.r + l });
        }
      } else if (k === 'briza') {
        birchTrunks.push({ p: [t.x, h * 0.32, t.z], s: [0.75, h * 0.64, 0.75], r: t.r });
        if (season !== 'zima') crowns.push({ p: [t.x, h * 0.78, t.z], s: [0.62 * t.s, 1.05 * t.s, 0.62 * t.s], r: t.r, color: season === 'podzim' ? '#e3c23a' : palette[Math.floor(t.c * palette.length)] });
        else crowns.push({ p: [t.x, h * 0.8, t.z], s: [0.45 * t.s, 0.8 * t.s, 0.45 * t.s], r: t.r, color: '#a39887' });
      } else {
        trunks.push({ p: [t.x, h * 0.25, t.z], s: [1, h * 0.5, 1], r: t.r });
        const bare = season === 'zima';
        const sz = (bare ? 0.75 : 1.0) * t.s;
        crowns.push({ p: [t.x, h * 0.72, t.z], s: [sz, sz * 0.9, sz], r: t.r, color: palette[Math.floor(t.c * palette.length)] });
        if (snow) snowCaps.push({ p: [t.x, h * 0.72 + sz * 0.55, t.z], s: [sz * 0.7, sz * 0.25, sz * 0.7], r: t.r });
      }
    });
    return { trunks, birchTrunks, crowns, cones, snowCaps };
  }, [layout, season, snow]);

  return (
    <>
      <Instanced geometry={geo.trunk} material={mat.bark} items={items.trunks} />
      <Instanced geometry={geo.trunk} material={mat.birch} items={items.birchTrunks} />
      <Instanced geometry={geo.crown} material={mat.leaves} items={items.crowns} />
      <Instanced geometry={geo.cone} material={mat.pine} items={items.cones} />
      <Instanced geometry={geo.crown} material={mat.snow} items={items.snowCaps} shadow={false} />
    </>
  );
}

function Shrubs({ season }: { season: Season }) {
  const geo = useMemo(() => ({ bush: new IcosahedronGeometry(1, 1), rock: new DodecahedronGeometry(1, 0), flower: new IcosahedronGeometry(1, 0) }), []);
  const mat = useMemo(
    () => ({
      bush: new MeshStandardMaterial({ color: '#ffffff', roughness: 1, flatShading: true }),
      rock: new MeshStandardMaterial({ color: '#8d8f92', roughness: 1, flatShading: true }),
      flower: new MeshStandardMaterial({ color: '#ffffff', roughness: 0.7 }),
    }),
    [],
  );
  const items = useMemo(() => {
    const bushes = scatter(33, 46, PLAZA_R + 0.5, 34, 0.4).map((b) => ({
      p: [b.x, 0.28 * b.s, b.z] as [number, number, number],
      s: [0.55 * b.s, 0.42 * b.s, 0.55 * b.s] as [number, number, number],
      r: b.r,
      color: season === 'zima' ? '#6f7d5c' : season === 'podzim' ? (b.c > 0.5 ? '#b5682c' : '#8a8a3a') : b.c > 0.5 ? '#3f8a44' : '#4c9a4f',
    }));
    const rocks = scatter(44, 22, PARK_R + 1.2, 36, 0.3).map((b) => ({ p: [b.x, 0.12 * b.s, b.z] as [number, number, number], s: [0.38 * b.s, 0.26 * b.s, 0.32 * b.s] as [number, number, number], r: b.r }));
    const flowers: { p: [number, number, number]; s: [number, number, number]; color: string }[] = [];
    if (season === 'jaro' || season === 'leto') {
      const colors = ['#f2617a', '#f5b83d', '#ffffff', '#a874f7', '#ff8a3d', '#6fb8ff'];
      for (const f of scatter(55, 40, PLAZA_R + 0.4, 30, 0.2)) {
        const rnd = seeded(Math.round(f.c * 1000) + 1);
        for (let k = 0; k < 7; k++) flowers.push({ p: [f.x + (rnd() - 0.5) * 1.2, 0.12, f.z + (rnd() - 0.5) * 1.2], s: [0.07, 0.07, 0.07], color: colors[Math.floor(rnd() * colors.length)] });
      }
    }
    return { bushes, rocks, flowers };
  }, [season]);
  return (
    <>
      <Instanced geometry={geo.bush} material={mat.bush} items={items.bushes} />
      <Instanced geometry={geo.rock} material={mat.rock} items={items.rocks} />
      <Instanced geometry={geo.flower} material={mat.flower} items={items.flowers} shadow={false} />
    </>
  );
}

// ---------------------------------------------------------------- tráva a kopce

function grassTexture(base: string) {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = base;
  g.fillRect(0, 0, 256, 256);
  const rnd = seeded(3);
  const col = new Color(base);
  for (let i = 0; i < 900; i++) {
    const v = (rnd() - 0.5) * 0.16;
    const cc = col.clone().offsetHSL((rnd() - 0.5) * 0.02, 0, v);
    g.fillStyle = `#${cc.getHexString()}`;
    const r = 2 + rnd() * 9;
    g.beginPath();
    g.arc(rnd() * 256, rnd() * 256, r, 0, Math.PI * 2);
    g.fill();
  }
  const t = new CanvasTexture(c);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.repeat.set(34, 34);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function Ground({ season, snow }: { season: Season; snow: boolean }) {
  const base = snow ? '#e8edf1' : GRASS[season];
  const tex = useMemo(() => grassTexture(base), [base]);
  // kopce na obzoru: prstenec s náhodně zvednutými body
  const hills = useMemo(() => {
    const g = new RingGeometry(40, 120, 96, 8);
    const pos = g.getAttribute('position') as BufferAttribute;
    const rnd = seeded(9);
    const bumps = Array.from({ length: 14 }, () => ({ a: rnd() * Math.PI * 2, h: 4 + rnd() * 9, w: 0.25 + rnd() * 0.35 }));
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const r = Math.hypot(x, y);
      const a = Math.atan2(x, y);
      let h = 0;
      for (const b of bumps) {
        const d = Math.atan2(Math.sin(a - b.a), Math.cos(a - b.a));
        h += b.h * Math.exp(-(d * d) / (b.w * b.w));
      }
      const fade = Math.min(1, Math.max(0, (r - 44) / 18));
      pos.setZ(i, h * fade * (0.6 + 0.4 * Math.sin(r * 0.08)));
    }
    g.computeVertexNormals();
    return g;
  }, []);
  return (
    <>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.08, 0]} receiveShadow>
        <circleGeometry args={[48, 72]} />
        <meshStandardMaterial map={tex} roughness={1} />
      </mesh>
      <mesh geometry={hills} rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.09, 0]} receiveShadow>
        <meshStandardMaterial color={snow ? '#dfe6ec' : season === 'zima' ? '#6c8160' : season === 'podzim' ? '#7f8c4c' : '#5f9a52'} roughness={1} flatShading />
      </mesh>
    </>
  );
}

// ---------------------------------------------------------------- cesty v parku

function ParkPaths({ snow }: { snow: boolean }) {
  const color = snow ? '#d9dcdf' : '#cdb894';
  return (
    <>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.012, 0]} receiveShadow>
        <ringGeometry args={[PARK_R - 0.75, PARK_R + 0.75, 128]} />
        <meshStandardMaterial color={color} roughness={1} />
      </mesh>
      {GATE_GAPS.map((g) => {
        const a = gapAngle(g);
        const r0 = PLAZA_R - 0.4;
        const len = PARK_R - r0;
        const mid = polar(a, r0 + len / 2);
        return (
          <mesh key={g} position={[mid[0], 0.014, mid[1]]} rotation={[-Math.PI / 2, 0, a]} receiveShadow>
            <planeGeometry args={[1.5, len]} />
            <meshStandardMaterial color={color} roughness={1} />
          </mesh>
        );
      })}
      {/* cestička k rybníku */}
      {(() => {
        const a = POND.angle;
        const mid = polar(a, PARK_R + 0.6);
        return (
          <mesh position={[mid[0], 0.013, mid[1]]} rotation={[-Math.PI / 2, 0, a]} receiveShadow>
            <planeGeometry args={[1.1, 1.6]} />
            <meshStandardMaterial color={color} roughness={1} />
          </mesh>
        );
      })()}
    </>
  );
}

// ---------------------------------------------------------------- lavičky a lampy

export function Bench({ seat, heading, snow }: { seat: V2; heading: number; snow: boolean }) {
  return (
    <group position={[seat[0], 0, seat[1]]} rotation={[0, heading, 0]}>
      {/* sedák (robot sedí čelem na +z, opěradlo je za ním) */}
      <mesh position={[0, 0.43, 0]} castShadow receiveShadow>
        <boxGeometry args={[1.5, 0.07, 0.44]} />
        <meshStandardMaterial color="#9a6b3f" roughness={0.9} />
      </mesh>
      <mesh position={[0, 0.72, -0.21]} rotation={[-0.18, 0, 0]} castShadow>
        <boxGeometry args={[1.5, 0.32, 0.06]} />
        <meshStandardMaterial color="#9a6b3f" roughness={0.9} />
      </mesh>
      {[-0.65, 0.65].map((x) => (
        <group key={x}>
          <mesh position={[x, 0.21, 0.12]} castShadow>
            <boxGeometry args={[0.07, 0.42, 0.07]} />
            <meshStandardMaterial color="#2e3340" />
          </mesh>
          <mesh position={[x, 0.36, -0.18]} castShadow>
            <boxGeometry args={[0.07, 0.72, 0.07]} />
            <meshStandardMaterial color="#2e3340" />
          </mesh>
        </group>
      ))}
      {snow && (
        <mesh position={[0, 0.48, 0]}>
          <boxGeometry args={[1.45, 0.04, 0.4]} />
          <meshStandardMaterial color="#f4f8fb" />
        </mesh>
      )}
    </group>
  );
}

/** Hodně lamp najednou jako instance (5 vykreslení místo pěti na každou lampu). */
export function Lamps({ points, on, glow = 1 }: { points: V2[]; on: boolean; glow?: number }) {
  const geo = useMemo(
    () => ({
      base: new CylinderGeometry(0.16, 0.2, 0.12, 10),
      pole: new CylinderGeometry(0.045, 0.055, 2.6, 8),
      bulb: new IcosahedronGeometry(0.19, 2),
      cap: new ConeGeometry(0.26, 0.16, 10),
    }),
    [],
  );
  const mat = useMemo(
    () => ({
      metal: new MeshStandardMaterial({ color: '#2c3140' }),
      bulb: new MeshStandardMaterial({ color: '#fff4c9', emissive: '#ffd77a', emissiveIntensity: 0.08 }),
      glow: new MeshStandardMaterial({ color: '#000000', emissive: '#ffcf7a', transparent: true, opacity: 0.16, depthWrite: false, blending: AdditiveBlending }),
    }),
    [],
  );
  mat.bulb.emissiveIntensity = on ? 2.4 : 0.08;
  const at = (y: number) => points.map((p) => ({ p: [p[0], y, p[1]] as [number, number, number], s: [1, 1, 1] as [number, number, number] }));
  const glowGeo = useMemo(() => new CircleGeometry(2.4 * glow, 28).rotateX(-Math.PI / 2), [glow]);
  return (
    <>
      <Instanced geometry={geo.base} material={mat.metal} items={at(0.06)} />
      <Instanced geometry={geo.pole} material={mat.metal} items={at(1.3)} />
      <Instanced geometry={geo.bulb} material={mat.bulb} items={at(2.7)} shadow={false} />
      <Instanced geometry={geo.cap} material={mat.metal} items={at(2.92)} shadow={false} />
      {on && <Instanced geometry={glowGeo} material={mat.glow} items={at(0.03)} shadow={false} />}
    </>
  );
}

/** Lampa s kruhem světla na zemi (levná „falešná“ záře místo skutečného světla). */
export function Lamp({ p, on, glow = 1 }: { p: V2; on: boolean; glow?: number }) {
  return (
    <group position={[p[0], 0, p[1]]}>
      <mesh position={[0, 0.06, 0]} castShadow>
        <cylinderGeometry args={[0.16, 0.2, 0.12, 10]} />
        <meshStandardMaterial color="#2c3140" />
      </mesh>
      <mesh position={[0, 1.3, 0]} castShadow>
        <cylinderGeometry args={[0.045, 0.055, 2.6, 8]} />
        <meshStandardMaterial color="#2c3140" />
      </mesh>
      <mesh position={[0, 2.7, 0]}>
        <sphereGeometry args={[0.19, 14, 10]} />
        <meshStandardMaterial color="#fff4c9" emissive="#ffd77a" emissiveIntensity={on ? 2.4 : 0.08} />
      </mesh>
      <mesh position={[0, 2.92, 0]}>
        <coneGeometry args={[0.26, 0.16, 10]} />
        <meshStandardMaterial color="#2c3140" />
      </mesh>
      {on && (
        <mesh position={[0, 0.03, 0]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={2}>
          <circleGeometry args={[2.4 * glow, 32]} />
          <meshBasicMaterial color="#ffcf7a" transparent opacity={0.16} depthWrite={false} blending={AdditiveBlending} />
        </mesh>
      )}
    </group>
  );
}

// ---------------------------------------------------------------- rybník a kachny

function Duck({ index, target, frozen }: { index: number; target: { p: V2; until: number } | null; frozen: boolean }) {
  const ref = useRef<Group>(null);
  const st = useRef({ x: POND.center[0], z: POND.center[1], h: 0 });
  useFrame(({ clock }, dt) => {
    const g = ref.current;
    if (!g) return;
    const t = clock.elapsedTime;
    const s = st.current;
    let tx: number;
    let tz: number;
    if (target && performance.now() < target.until) {
      // připlavat ke břehu, kde se krmí (každá kachna kousek vedle)
      const off = (index - 1.5) * 0.55;
      tx = target.p[0] + Math.cos(POND.angle) * off;
      tz = target.p[1] - Math.sin(POND.angle) * off;
    } else {
      // pomalé kroužení po rybníku
      const a = t * 0.12 + index * 1.7;
      const c = Math.cos(POND.angle);
      const sn = Math.sin(POND.angle);
      const ax = Math.sin(a) * POND.rx * 0.6;
      const az = Math.cos(a * 0.8 + index) * POND.rz * 0.6;
      tx = POND.center[0] + ax * c + az * sn;
      tz = POND.center[1] - ax * sn + az * c;
    }
    const dx = tx - s.x;
    const dz = tz - s.z;
    const d = Math.hypot(dx, dz);
    const sp = (frozen ? 0.35 : 0.6) * Math.min(dt, 0.05);
    if (d > 0.05) {
      s.x += (dx / d) * Math.min(d, sp);
      s.z += (dz / d) * Math.min(d, sp);
      s.h = Math.atan2(dx, dz);
    }
    // nevylézt z rybníka
    if (!inPond([s.x, s.z], -0.35)) {
      s.x += (POND.center[0] - s.x) * 0.02;
      s.z += (POND.center[1] - s.z) * 0.02;
    }
    g.position.set(s.x, (frozen ? 0.07 : 0.02) + Math.sin(t * 2 + index) * (frozen ? 0 : 0.015), s.z);
    g.rotation.y += Math.atan2(Math.sin(s.h - g.rotation.y), Math.cos(s.h - g.rotation.y)) * Math.min(1, dt * 3);
  });
  const male = index % 2 === 0;
  return (
    <group ref={ref}>
      <mesh position={[0, 0.1, 0]} scale={[0.16, 0.12, 0.24]} castShadow>
        <sphereGeometry args={[1, 12, 10]} />
        <meshStandardMaterial color={male ? '#d9d2c2' : '#a3825c'} />
      </mesh>
      <mesh position={[0, 0.25, 0.17]} castShadow>
        <sphereGeometry args={[0.085, 12, 10]} />
        <meshStandardMaterial color={male ? '#2f7d4a' : '#8a6a46'} />
      </mesh>
      <mesh position={[0, 0.23, 0.27]} rotation={[Math.PI / 2, 0, 0]}>
        <coneGeometry args={[0.035, 0.09, 6]} />
        <meshStandardMaterial color="#f0a030" />
      </mesh>
      <mesh position={[0, 0.16, -0.22]} rotation={[-0.6, 0, 0]}>
        <coneGeometry args={[0.06, 0.12, 6]} />
        <meshStandardMaterial color={male ? '#d9d2c2' : '#a3825c'} />
      </mesh>
    </group>
  );
}

function Pond({ frozen, night, onDucks }: { frozen: boolean; night: boolean; onDucks?: () => void }) {
  const [target, setTarget] = useState<{ p: V2; until: number } | null>(null);
  const reeds = useMemo(() => {
    const rnd = seeded(15);
    return Array.from({ length: 26 }, () => {
      const a = rnd() * Math.PI * 2;
      const k = 1.02 + rnd() * 0.1;
      const lx = Math.sin(a) * POND.rx * k;
      const lz = Math.cos(a) * POND.rz * k;
      const c = Math.cos(POND.angle);
      const s = Math.sin(POND.angle);
      return { x: POND.center[0] + lx * c + lz * s, z: POND.center[1] - lx * s + lz * c, h: 0.5 + rnd() * 0.5 };
    }).filter((r) => Math.hypot(r.x - POND_SPOT[0], r.z - POND_SPOT[1]) > 1.4);
  }, []);
  const click = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    // tažení kamerou není kliknutí
    if (e.delta > 6) return;
    setTarget({ p: polar(POND.angle, PARK_R + 2.2), until: performance.now() + 9000 });
    onDucks?.();
  };
  return (
    <group>
      {/* břeh */}
      <mesh position={[POND.center[0], 0.01, POND.center[1]]} rotation={[-Math.PI / 2, 0, POND.angle]} scale={[POND.rx + 0.55, POND.rz + 0.55, 1]} receiveShadow>
        <circleGeometry args={[1, 48]} />
        <meshStandardMaterial color={frozen ? '#c9c2b0' : '#bfa77a'} roughness={1} />
      </mesh>
      {/* voda / led */}
      <mesh
        position={[POND.center[0], 0.03, POND.center[1]]}
        rotation={[-Math.PI / 2, 0, POND.angle]}
        scale={[POND.rx, POND.rz, 1]}
        onClick={click}
        onPointerOver={(e) => {
          e.stopPropagation();
          document.body.style.cursor = 'pointer';
        }}
        onPointerOut={() => (document.body.style.cursor = '')}
      >
        <circleGeometry args={[1, 48]} />
        {frozen ? (
          <meshStandardMaterial color="#d6ecf7" roughness={0.18} metalness={0.15} />
        ) : (
          <meshStandardMaterial color={night ? '#1d3b57' : '#3d86b3'} roughness={0.12} metalness={0.25} transparent opacity={0.92} />
        )}
      </mesh>
      {!frozen &&
        [0.3, -0.5, 0.9].map((k, i) => (
          <mesh key={i} position={[POND.center[0] + k, 0.035, POND.center[1] + k * 0.7]} rotation={[-Math.PI / 2, 0, i]}>
            <circleGeometry args={[0.22, 12, 0, Math.PI * 1.7]} />
            <meshStandardMaterial color="#4f9a4a" />
          </mesh>
        ))}
      {reeds.map((r, i) => (
        <mesh key={i} position={[r.x, r.h / 2, r.z]} castShadow>
          <cylinderGeometry args={[0.025, 0.035, r.h, 5]} />
          <meshStandardMaterial color={frozen ? '#a59a73' : '#6f8f3a'} />
        </mesh>
      ))}
      {[0, 1, 2, 3].map((i) => (
        <Duck key={i} index={i} target={target} frozen={frozen} />
      ))}
    </group>
  );
}

// ---------------------------------------------------------------- celá krajina

export function Nature({ month, snow, frozen, night, onDucks }: { month: number; snow: boolean; frozen: boolean; night: boolean; onDucks?: () => void }) {
  const season = seasonOf(month);
  // lampy v parku: po obvodu cesty, vynechat místa u bran
  const lamps = useMemo(() => {
    const out: V2[] = [];
    for (let k = 0; k < 14; k++) {
      const a = (k / 14) * Math.PI * 2 + 0.11;
      const nearGate = GATE_GAPS.some((g) => Math.abs(Math.atan2(Math.sin(a - gapAngle(g)), Math.cos(a - gapAngle(g)))) * PARK_R < 1.6);
      if (!nearGate) out.push(polar(a, PARK_R + 1.05));
    }
    return out;
  }, []);
  return (
    <>
      <Ground season={season} snow={snow} />
      <ParkPaths snow={snow} />
      <Trees season={season} snow={snow} />
      <Shrubs season={season} />
      <Pond frozen={frozen} night={night} onDucks={onDucks} />
      {BENCHES.map((b) => (
        <Bench key={b.id} seat={b.seat} heading={b.heading} snow={snow} />
      ))}
      <Lamps points={lamps} on={night} />
    </>
  );
}
