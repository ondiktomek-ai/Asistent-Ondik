/**
 * Náměstí: dlážděná plocha, cesty k boxům, kašna s vodotryskem (v adventu vánoční strom
 * se světýlky a dárky), záhony u bran do parku, lampy a při oslavě lampiony a konfety.
 * Kašna/strom jdou rozkliknout – přání rozzáří roboty kolem.
 */
import { useMemo, useRef } from 'react';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { AdditiveBlending, BufferAttribute, BufferGeometry, CanvasTexture, type Group, type Mesh, type MeshStandardMaterial, type Points, RepeatWrapping, SRGBColorSpace } from 'three';
import { PLACEMENTS, RING_RADIUS, TOWN_HALL_RADIUS } from '../world/layout';
import { GATE_GAPS, PLAZA_R, SOCIAL_CENTER, STALL_GAPS, gapAngle, polar, sideOf, type V2 } from './town';
import { Lamps } from './Nature';

// ---------------------------------------------------------------- dlažba

function pavingTexture(snow: boolean) {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = snow ? '#c9ced3' : '#a99f8c';
  g.fillRect(0, 0, 256, 256);
  let s = 5;
  const rnd = () => (s = (s * 9301 + 49297) % 233280) / 233280;
  const rows = 8;
  const h = 256 / rows;
  for (let r = 0; r < rows; r++) {
    const w = 256 / 5;
    const off = r % 2 ? w / 2 : 0;
    for (let k = -1; k < 6; k++) {
      const shade = snow ? 222 + rnd() * 18 : 196 + rnd() * 26;
      g.fillStyle = snow ? `rgb(${shade},${shade + 2},${shade + 5})` : `rgb(${shade},${shade - 8},${shade - 22})`;
      g.fillRect(k * w + off + 2, r * h + 2, w - 4, h - 4);
    }
  }
  const t = new CanvasTexture(c);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.repeat.set(9, 9);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function Paving({ snow }: { snow: boolean }) {
  const tex = useMemo(() => pavingTexture(snow), [snow]);
  const path = snow ? '#d6d9dc' : '#c7bca6';
  return (
    <>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]} receiveShadow>
        <circleGeometry args={[PLAZA_R, 96]} />
        <meshStandardMaterial map={tex} roughness={0.95} />
      </mesh>
      {/* obrubník */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]} receiveShadow>
        <ringGeometry args={[PLAZA_R - 0.18, PLAZA_R + 0.05, 128]} />
        <meshStandardMaterial color="#8d8576" roughness={0.9} />
      </mesh>
      {/* vnitřní okruh a paprskovité cesty k boxům */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.03, 0]} receiveShadow>
        <ringGeometry args={[TOWN_HALL_RADIUS + 0.3, TOWN_HALL_RADIUS + 1.3, 64]} />
        <meshStandardMaterial color={path} roughness={0.95} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.025, 0]} receiveShadow>
        <ringGeometry args={[5.75, 6.85, 96]} />
        <meshStandardMaterial color={path} roughness={0.95} />
      </mesh>
      {PLACEMENTS.map((pl) => {
        const len = RING_RADIUS - 2.6 - TOWN_HALL_RADIUS;
        const mid = TOWN_HALL_RADIUS + len / 2;
        return (
          <mesh key={pl.key} position={[Math.sin(pl.angle) * mid, 0.035, Math.cos(pl.angle) * mid]} rotation={[-Math.PI / 2, 0, pl.angle]} receiveShadow>
            <planeGeometry args={[1.6, len]} />
            <meshStandardMaterial color={path} roughness={0.95} />
          </mesh>
        );
      })}
    </>
  );
}

// ---------------------------------------------------------------- záhony

function FlowerBed({ p, r = 0.75, winter }: { p: V2; r?: number; winter: boolean }) {
  const colors = winter ? ['#5d7a52', '#6b8a5c', '#4f6e47', '#d0d8dd', '#7d9668'] : ['#f2617a', '#f5b83d', '#ffffff', '#a874f7', '#ff8a3d'];
  return (
    <group position={[p[0], 0, p[1]]}>
      <mesh position={[0, 0.12, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[r + 0.1, r + 0.12, 0.24, 24]} />
        <meshStandardMaterial color="#9a8f7a" roughness={0.9} />
      </mesh>
      <mesh position={[0, 0.2, 0]}>
        <cylinderGeometry args={[r, r, 0.1, 24]} />
        <meshStandardMaterial color={winter ? '#5b4a3a' : '#4f8f45'} roughness={1} />
      </mesh>
      {colors.map((c, k) => {
        const b = (k / colors.length) * Math.PI * 2;
        return (
          <mesh key={k} position={[Math.sin(b) * r * 0.55, 0.32, Math.cos(b) * r * 0.55]} castShadow>
            <sphereGeometry args={[winter ? 0.16 : 0.12, 10, 8]} />
            <meshStandardMaterial color={c} roughness={0.7} />
          </mesh>
        );
      })}
    </group>
  );
}

// ---------------------------------------------------------------- kašna

function Fountain({ frozen, onWish }: { frozen: boolean; onWish: () => void }) {
  const jets = useRef<Points>(null);
  const count = 220;
  const { geo, seeds } = useMemo(() => {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(count * 3), 3));
    const s = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) s.set([Math.random(), Math.random() * Math.PI * 2], i * 2);
    return { geo: g, seeds: s };
  }, []);
  useFrame(({ clock }) => {
    if (frozen) return;
    const t = clock.elapsedTime;
    const a = geo.getAttribute('position') as BufferAttribute;
    const arr = a.array as Float32Array;
    for (let i = 0; i < count; i++) {
      // každá kapka letí po parabole z vrcholku do mísy
      const life = (t * 0.55 + seeds[i * 2]) % 1;
      const ang = seeds[i * 2 + 1];
      const r = life * 0.95;
      arr[i * 3] = Math.sin(ang) * r;
      arr[i * 3 + 1] = 1.55 + life * 1.3 - life * life * 2.1;
      arr[i * 3 + 2] = Math.cos(ang) * r;
    }
    a.needsUpdate = true;
  });
  const water = frozen ? '#d9edf7' : '#4a9bd0';
  return (
    <group
      position={[SOCIAL_CENTER[0], 0, SOCIAL_CENTER[1]]}
      onClick={(e: ThreeEvent<MouseEvent>) => {
        e.stopPropagation();
        if (e.delta > 6) return;
        onWish();
      }}
      onPointerOver={(e) => {
        e.stopPropagation();
        document.body.style.cursor = 'pointer';
      }}
      onPointerOut={() => (document.body.style.cursor = '')}
    >
      <mesh position={[0, 0.25, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[1.2, 1.28, 0.5, 32, 1, true]} />
        <meshStandardMaterial color="#d8d1c2" roughness={0.8} side={2} />
      </mesh>
      <mesh position={[0, 0.5, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[1.08, 1.3, 32]} />
        <meshStandardMaterial color="#e6e0d3" roughness={0.8} />
      </mesh>
      <mesh position={[0, 0.38, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <circleGeometry args={[1.1, 32]} />
        <meshStandardMaterial color={water} roughness={frozen ? 0.2 : 0.08} metalness={0.2} />
      </mesh>
      <mesh position={[0, 0.9, 0]} castShadow>
        <cylinderGeometry args={[0.14, 0.2, 1.1, 12]} />
        <meshStandardMaterial color="#d8d1c2" roughness={0.8} />
      </mesh>
      <mesh position={[0, 1.46, 0]} castShadow>
        <cylinderGeometry args={[0.55, 0.18, 0.18, 24]} />
        <meshStandardMaterial color="#e6e0d3" roughness={0.8} />
      </mesh>
      {!frozen && (
        <points ref={jets} geometry={geo} frustumCulled={false}>
          <pointsMaterial color="#cfe9ff" size={0.07} transparent opacity={0.85} depthWrite={false} sizeAttenuation />
        </points>
      )}
    </group>
  );
}

// ---------------------------------------------------------------- vánoční strom

function ChristmasTree({ onWish, night }: { onWish: () => void; night: boolean }) {
  const lights = useRef<Mesh[]>([]);
  const star = useRef<Mesh>(null);
  const bulbs = useMemo(() => {
    let s = 3;
    const r = () => (s = (s * 9301 + 49297) % 233280) / 233280;
    const colors = ['#ff4d4d', '#ffd24d', '#4dc3ff', '#7dff6a', '#ff8af0'];
    return Array.from({ length: 34 }, (_, i) => {
      const y = 0.7 + r() * 3.0;
      const rad = (1 - (y - 0.4) / 3.8) * 1.25 + 0.05;
      const a = i * 2.4;
      return { p: [Math.sin(a) * rad, y, Math.cos(a) * rad] as [number, number, number], c: colors[i % colors.length], ph: r() * 6 };
    });
  }, []);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    lights.current.forEach((m, i) => {
      if (!m) return;
      const mat = m.material as MeshStandardMaterial;
      mat.emissiveIntensity = (night ? 1.6 : 0.8) + Math.sin(t * 2.2 + bulbs[i].ph) * (night ? 1.2 : 0.5);
    });
    if (star.current) star.current.rotation.y = t * 0.6;
  });
  return (
    <group
      position={[SOCIAL_CENTER[0], 0, SOCIAL_CENTER[1]]}
      onClick={(e: ThreeEvent<MouseEvent>) => {
        e.stopPropagation();
        if (e.delta > 6) return;
        onWish();
      }}
      onPointerOver={(e) => {
        e.stopPropagation();
        document.body.style.cursor = 'pointer';
      }}
      onPointerOut={() => (document.body.style.cursor = '')}
    >
      <mesh position={[0, 0.15, 0]} castShadow>
        <cylinderGeometry args={[0.55, 0.65, 0.3, 16]} />
        <meshStandardMaterial color="#7a3b2a" />
      </mesh>
      <mesh position={[0, 0.45, 0]}>
        <cylinderGeometry args={[0.14, 0.16, 0.5, 8]} />
        <meshStandardMaterial color="#5b3a26" />
      </mesh>
      {[0, 1, 2, 3].map((l) => (
        <mesh key={l} position={[0, 1.2 + l * 0.78, 0]} castShadow>
          <coneGeometry args={[1.45 - l * 0.3, 1.5, 12]} />
          <meshStandardMaterial color="#1f6b3f" roughness={0.9} flatShading />
        </mesh>
      ))}
      {bulbs.map((b, i) => (
        <mesh
          key={i}
          position={b.p}
          ref={(m) => {
            if (m) lights.current[i] = m;
          }}
        >
          <sphereGeometry args={[0.07, 8, 6]} />
          <meshStandardMaterial color={b.c} emissive={b.c} emissiveIntensity={1.5} />
        </mesh>
      ))}
      <mesh ref={star} position={[0, 4.55, 0]}>
        <octahedronGeometry args={[0.28, 0]} />
        <meshStandardMaterial color="#ffd77a" emissive="#ffc43d" emissiveIntensity={night ? 3 : 1.4} />
      </mesh>
      {/* dárky */}
      {(
        [
          [0.9, 0.2, 0.5, '#e8505b', '#ffd24d'],
          [-0.8, 0.17, 0.7, '#4f8ef7', '#ffffff'],
          [0.3, 0.15, -1.0, '#34c47c', '#e8505b'],
          [-0.6, 0.22, -0.7, '#a874f7', '#ffd24d'],
        ] as const
      ).map(([x, h, z, c, ribbon], i) => (
        <group key={i} position={[x, h, z]} rotation={[0, i, 0]}>
          <mesh castShadow>
            <boxGeometry args={[0.4, h * 2, 0.4]} />
            <meshStandardMaterial color={c} />
          </mesh>
          <mesh>
            <boxGeometry args={[0.42, h * 2 + 0.01, 0.08]} />
            <meshStandardMaterial color={ribbon} />
          </mesh>
        </group>
      ))}
      {night && <pointLight position={[0, 2.5, 0]} color="#ffcf7a" intensity={3} distance={7} />}
    </group>
  );
}

// ---------------------------------------------------------------- oslava a přání

/** Lampiony nad místem oslavy a padající konfety. */
function PartyDecor() {
  const conf = useRef<Points>(null);
  const count = 260;
  const geo = useMemo(() => {
    const g = new BufferGeometry();
    const pos = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    const palette = [
      [1, 0.3, 0.4],
      [1, 0.85, 0.3],
      [0.3, 0.75, 1],
      [0.5, 1, 0.45],
      [0.85, 0.5, 1],
    ];
    for (let i = 0; i < count; i++) {
      pos.set([(Math.random() - 0.5) * 6, Math.random() * 5, (Math.random() - 0.5) * 6], i * 3);
      col.set(palette[i % palette.length], i * 3);
    }
    g.setAttribute('position', new BufferAttribute(pos, 3));
    g.setAttribute('color', new BufferAttribute(col, 3));
    return g;
  }, []);
  const lanterns = useRef<Group>(null);
  useFrame(({ clock }, dt) => {
    const a = geo.getAttribute('position') as BufferAttribute;
    const arr = a.array as Float32Array;
    const t = clock.elapsedTime;
    for (let i = 0; i < count; i++) {
      arr[i * 3 + 1] -= Math.min(dt, 0.05) * (0.8 + (i % 5) * 0.15);
      arr[i * 3] += Math.sin(t * 2 + i) * 0.004;
      if (arr[i * 3 + 1] < 0) arr[i * 3 + 1] = 5;
    }
    a.needsUpdate = true;
    if (lanterns.current) lanterns.current.rotation.y = t * 0.15;
  });
  return (
    <group position={[SOCIAL_CENTER[0], 0, SOCIAL_CENTER[1]]}>
      <points ref={conf} geometry={geo}>
        <pointsMaterial size={0.09} vertexColors transparent depthWrite={false} />
      </points>
      <group ref={lanterns} position={[0, 3.3, 0]}>
        {Array.from({ length: 8 }, (_, i) => {
          const a = (i / 8) * Math.PI * 2;
          const c = ['#ff5a5f', '#ffd24d', '#4dc3ff', '#7dff6a'][i % 4];
          return (
            <mesh key={i} position={[Math.sin(a) * 2.4, Math.sin(i * 1.3) * 0.25, Math.cos(a) * 2.4]}>
              <sphereGeometry args={[0.2, 12, 10]} />
              <meshStandardMaterial color={c} emissive={c} emissiveIntensity={2} />
            </mesh>
          );
        })}
      </group>
      <pointLight position={[0, 3, 0]} color="#ffb86b" intensity={4} distance={9} />
    </group>
  );
}

/** Jiskry po přání u kašny / stromu. */
function WishSparkle({ at }: { at: number }) {
  const ref = useRef<Points>(null);
  const count = 120;
  const { geo, dirs } = useMemo(() => {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(count * 3), 3));
    const d = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const up = 1.5 + Math.random() * 2.5;
      d.set([Math.sin(a) * (0.6 + Math.random()), up, Math.cos(a) * (0.6 + Math.random())], i * 3);
    }
    return { geo: g, dirs: d };
  }, []);
  useFrame(() => {
    const age = (performance.now() - at) / 1000;
    if (ref.current) ref.current.visible = age < 2.2;
    if (age > 2.2) return;
    const a = geo.getAttribute('position') as BufferAttribute;
    const arr = a.array as Float32Array;
    for (let i = 0; i < count; i++) {
      arr[i * 3] = dirs[i * 3] * age;
      arr[i * 3 + 1] = 1.5 + dirs[i * 3 + 1] * age - 2.2 * age * age;
      arr[i * 3 + 2] = dirs[i * 3 + 2] * age;
    }
    a.needsUpdate = true;
  });
  return (
    <points ref={ref} geometry={geo} position={[SOCIAL_CENTER[0], 0, SOCIAL_CENTER[1]]} frustumCulled={false}>
      <pointsMaterial color="#ffe28a" size={0.13} transparent depthWrite={false} blending={AdditiveBlending} sizeAttenuation />
    </points>
  );
}

// ---------------------------------------------------------------- celé náměstí

export function Plaza({
  night,
  snow,
  frozen,
  advent,
  winter,
  party,
  wishAt,
  onWish,
}: {
  night: boolean;
  snow: boolean;
  frozen: boolean;
  advent: boolean;
  winter: boolean;
  party: boolean;
  /** performance.now() posledního přání (pro jiskry) */
  wishAt: number;
  onWish: () => void;
}) {
  // lampy: v mezerách mezi boxy (u bran do parku po stranách na kraji náměstí)
  const lamps = useMemo(() => {
    const out: V2[] = [];
    PLACEMENTS.forEach((_, k) => {
      const a = gapAngle(k);
      if (GATE_GAPS.includes(k)) out.push(sideOf(a, PLAZA_R - 0.9, -1.3), sideOf(a, PLAZA_R - 0.9, 1.3));
      else out.push(polar(a, RING_RADIUS - 1.2));
    });
    return out;
  }, []);
  // záhony: u bran po stranách cesty (ještě před boxy) a za stánky
  const beds = useMemo(() => {
    const out: { p: V2; r: number }[] = [];
    for (const g of GATE_GAPS) {
      const a = gapAngle(g);
      out.push({ p: sideOf(a, 9.75, -1.0), r: 0.42 }, { p: sideOf(a, 9.75, 1.0), r: 0.42 });
    }
    for (const g of STALL_GAPS) out.push({ p: polar(gapAngle(g), 10.9), r: 0.45 });
    return out;
  }, []);
  return (
    <>
      <Paving snow={snow} />
      {beds.map((b, i) => (
        <FlowerBed key={i} p={b.p} r={b.r} winter={winter} />
      ))}
      <Lamps points={lamps} on={night} glow={1.1} />
      {advent ? <ChristmasTree onWish={onWish} night={night} /> : <Fountain frozen={frozen} onWish={onWish} />}
      {party && <PartyDecor />}
      <WishSparkle at={wishAt} />
    </>
  );
}
