/**
 * Obloha a světlo podle skutečného času a počasí: slunce putuje po obloze (v zimě nízko),
 * zlatá hodinka při východu a západu, noc s hvězdami a měsícem, mraky podle oblačnosti,
 * déšť a sníh, když v Lipníku prší nebo sněží. Ve dne přelétají ptáci, v létě v noci svítí světlušky.
 */
import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Stars } from '@react-three/drei';
import {
  AdditiveBlending,
  BackSide,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  type DirectionalLight,
  type Group,
  type LineSegments,
  type Points,
  ShaderMaterial,
  Vector3,
} from 'three';
import type { SunState } from './nebe';
import type { Weather } from './sim';

const C = (hex: string) => new Color(hex);
const NIGHT_TOP = C('#040818');
const NIGHT_HOR = C('#121a3c');
const DUSK_TOP = C('#26386e');
const DUSK_HOR = C('#f08a4b');
const DAY_TOP = C('#3b8ae0');
const DAY_HOR = C('#c4e6ff');
const GRAY_TOP = C('#7e8b9c');
const GRAY_HOR = C('#c9d0d8');

export interface SkyColors {
  top: Color;
  horizon: Color;
  /** barva mlhy = obzor */
  fog: Color;
}

/** Barvy oblohy podle slunce a oblačnosti. */
export function skyColors(sun: SunState, cloud: number): SkyColors {
  const day = 1 - sun.darkness;
  const top = NIGHT_TOP.clone().lerp(DAY_TOP, day);
  const horizon = NIGHT_HOR.clone().lerp(DAY_HOR, day);
  // zlatá hodinka: teplý obzor
  if (sun.golden > 0) {
    top.lerp(DUSK_TOP, sun.golden * 0.45 * (1 - sun.darkness * 0.5));
    horizon.lerp(DUSK_HOR, sun.golden * 0.75);
  }
  // zataženo: šedivější (v noci jen trochu)
  const g = cloud * 0.7 * day;
  top.lerp(GRAY_TOP, g);
  horizon.lerp(GRAY_HOR, g * 0.8);
  return { top, horizon, fog: horizon.clone() };
}

// ---------------------------------------------------------------- kopule oblohy

const skyVertex = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const skyFragment = /* glsl */ `
uniform vec3 top;
uniform vec3 horizon;
uniform vec3 sunDir;
uniform vec3 sunColor;
uniform float sunAmount;
varying vec3 vDir;
void main() {
  float h = clamp(vDir.y, -0.2, 1.0);
  vec3 col = mix(horizon, top, pow(max(h, 0.0), 0.55));
  // pod obzorem tmavší
  col = mix(col, horizon * 0.55, clamp(-h * 5.0, 0.0, 1.0));
  // záře kolem slunce
  float d = max(dot(normalize(vDir), normalize(sunDir)), 0.0);
  col += sunColor * (pow(d, 220.0) * 1.6 + pow(d, 12.0) * 0.28) * sunAmount;
  gl_FragColor = vec4(col, 1.0);
}`;

function SkyDome({ colors, sun, sunColor }: { colors: SkyColors; sun: SunState; sunColor: Color }) {
  const mat = useMemo(
    () =>
      new ShaderMaterial({
        uniforms: {
          top: { value: new Color() },
          horizon: { value: new Color() },
          sunDir: { value: new Vector3() },
          sunColor: { value: new Color() },
          sunAmount: { value: 1 },
        },
        vertexShader: skyVertex,
        fragmentShader: skyFragment,
        side: BackSide,
        depthWrite: false,
        depthTest: false,
        fog: false,
      }),
    [],
  );
  mat.uniforms.top.value.copy(colors.top);
  mat.uniforms.horizon.value.copy(colors.horizon);
  mat.uniforms.sunDir.value.set(...sun.dir);
  mat.uniforms.sunColor.value.copy(sunColor);
  mat.uniforms.sunAmount.value = Math.max(0, Math.min(1, (sun.elevation * 180) / Math.PI / 4 + 0.6));
  return (
    <mesh renderOrder={-10} frustumCulled={false} material={mat}>
      <sphereGeometry args={[220, 32, 16]} />
    </mesh>
  );
}

// ---------------------------------------------------------------- mraky

function Clouds({ amount, dark }: { amount: number; dark: number }) {
  const group = useRef<Group>(null);
  const clouds = useMemo(() => {
    let s = 11;
    const r = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
    return Array.from({ length: 16 }, (_, i) => ({
      a: (i / 16) * Math.PI * 2 + r() * 0.3,
      dist: 45 + r() * 55,
      y: 30 + r() * 14,
      scale: 1.2 + r() * 1.6,
      puffs: Array.from({ length: 4 + Math.floor(r() * 3) }, () => [r() * 6 - 3, r() * 1.4, r() * 3 - 1.5, 1.6 + r() * 1.8] as const),
    }));
  }, []);
  useFrame((_, dt) => {
    if (group.current) group.current.rotation.y += dt * 0.004;
  });
  const n = Math.round(clouds.length * Math.min(1, amount * 1.1));
  const color = new Color('#ffffff').lerp(new Color('#8b95a6'), Math.min(1, amount * 0.7)).lerp(new Color('#1b2236'), dark * 0.85);
  return (
    <group ref={group}>
      {clouds.slice(0, n).map((c, i) => (
        <group key={i} position={[Math.sin(c.a) * c.dist, c.y, Math.cos(c.a) * c.dist]} scale={c.scale}>
          {c.puffs.map((p, k) => (
            <mesh key={k} position={[p[0], p[1], p[2]]}>
              <icosahedronGeometry args={[p[3], 1]} />
              <meshStandardMaterial color={color} roughness={1} flatShading fog={false} />
            </mesh>
          ))}
        </group>
      ))}
    </group>
  );
}

// ---------------------------------------------------------------- déšť a sníh

const AREA = 28;
const TOP = 26;

function Rain({ heavy }: { heavy: boolean }) {
  const ref = useRef<LineSegments>(null);
  const count = heavy ? 1600 : 900;
  const geo = useMemo(() => {
    const g = new BufferGeometry();
    const pos = new Float32Array(count * 6);
    for (let i = 0; i < count; i++) {
      const x = (Math.random() * 2 - 1) * AREA;
      const z = (Math.random() * 2 - 1) * AREA;
      const y = Math.random() * TOP;
      pos.set([x, y, z, x + 0.05, y - 0.45, z], i * 6);
    }
    g.setAttribute('position', new BufferAttribute(pos, 3));
    return g;
  }, [count]);
  useFrame((_, dt) => {
    const a = geo.getAttribute('position') as BufferAttribute;
    const arr = a.array as Float32Array;
    const fall = Math.min(dt, 0.05) * 18;
    for (let i = 0; i < count; i++) {
      const o = i * 6;
      arr[o + 1] -= fall;
      arr[o + 4] -= fall;
      if (arr[o + 4] < 0) {
        const y = TOP + Math.random() * 4;
        arr[o + 1] = y;
        arr[o + 4] = y - 0.45;
      }
    }
    a.needsUpdate = true;
  });
  return (
    <lineSegments ref={ref} geometry={geo} frustumCulled={false}>
      <lineBasicMaterial color="#a9c4e8" transparent opacity={0.55} />
    </lineSegments>
  );
}

function snowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.5, 'rgba(255,255,255,0.8)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 32, 32);
  return new CanvasTexture(c);
}

function Snow() {
  const ref = useRef<Points>(null);
  const count = 1800;
  const { geo, phase } = useMemo(() => {
    const g = new BufferGeometry();
    const pos = new Float32Array(count * 3);
    const ph = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      pos.set([(Math.random() * 2 - 1) * AREA, Math.random() * TOP, (Math.random() * 2 - 1) * AREA], i * 3);
      ph[i] = Math.random() * Math.PI * 2;
    }
    g.setAttribute('position', new BufferAttribute(pos, 3));
    return { geo: g, phase: ph };
  }, []);
  const tex = useMemo(snowTexture, []);
  useFrame(({ clock }, dt) => {
    const a = geo.getAttribute('position') as BufferAttribute;
    const arr = a.array as Float32Array;
    const t = clock.elapsedTime;
    const step = Math.min(dt, 0.05);
    for (let i = 0; i < count; i++) {
      const o = i * 3;
      arr[o + 1] -= step * (0.9 + (i % 7) * 0.08);
      arr[o] += Math.sin(t * 0.7 + phase[i]) * step * 0.35;
      if (arr[o + 1] < 0) arr[o + 1] = TOP;
    }
    a.needsUpdate = true;
  });
  return (
    <points ref={ref} geometry={geo} frustumCulled={false}>
      <pointsMaterial map={tex} size={0.16} transparent depthWrite={false} color="#ffffff" sizeAttenuation />
    </points>
  );
}

// ---------------------------------------------------------------- ptáci a světlušky

function Birds() {
  const group = useRef<Group>(null);
  const wings = useRef<Group[]>([]);
  const birds = useMemo(() => [[0, 0], [-1.1, -0.8], [1.1, -0.8], [-2.2, -1.6], [2.2, -1.6], [-3.1, -2.3]] as const, []);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    if (group.current) {
      const a = t * 0.045;
      group.current.position.set(Math.sin(a) * 38, 17 + Math.sin(t * 0.3) * 1.2, Math.cos(a) * 38);
      group.current.rotation.y = a + Math.PI / 2;
    }
    wings.current.forEach((w, i) => {
      if (w) w.rotation.z = Math.sin(t * 9 + i) * 0.55;
    });
  });
  return (
    <group ref={group}>
      {birds.map(([x, z], i) => (
        <group key={i} position={[x, Math.sin(i) * 0.3, z]}>
          {[-1, 1].map((s) => (
            <group
              key={s}
              ref={(g) => {
                if (g && s === 1) wings.current[i] = g;
              }}
              scale={[s, 1, 1]}
            >
              <mesh position={[0.28, 0, 0]} rotation={[0, 0, 0.15]}>
                <boxGeometry args={[0.55, 0.04, 0.22]} />
                <meshStandardMaterial color="#2b2f3a" />
              </mesh>
            </group>
          ))}
        </group>
      ))}
    </group>
  );
}

function Fireflies() {
  const ref = useRef<Points>(null);
  const count = 70;
  const { geo, base } = useMemo(() => {
    const g = new BufferGeometry();
    const pos = new Float32Array(count * 3);
    const b = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 17.5 + Math.random() * 9;
      b.set([Math.sin(a) * r, 0.4 + Math.random() * 1.6, Math.cos(a) * r], i * 3);
    }
    pos.set(b);
    g.setAttribute('position', new BufferAttribute(pos, 3));
    return { geo: g, base: b };
  }, []);
  const tex = useMemo(snowTexture, []);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    const a = geo.getAttribute('position') as BufferAttribute;
    const arr = a.array as Float32Array;
    for (let i = 0; i < count; i++) {
      const o = i * 3;
      arr[o] = base[o] + Math.sin(t * 0.4 + i) * 0.6;
      arr[o + 1] = base[o + 1] + Math.sin(t * 0.9 + i * 1.7) * 0.3;
      arr[o + 2] = base[o + 2] + Math.cos(t * 0.35 + i * 0.5) * 0.6;
    }
    a.needsUpdate = true;
  });
  return (
    <points ref={ref} geometry={geo}>
      <pointsMaterial map={tex} size={0.22} transparent depthWrite={false} color="#e8ff7a" blending={AdditiveBlending} sizeAttenuation />
    </points>
  );
}

// ---------------------------------------------------------------- celé nebe a světla

export function SkyAndLight({ sun, weather, code, month }: { sun: SunState; weather: Weather; code: number | null; month: number }) {
  const cloud = code === null ? 0.25 : code === 0 ? 0.05 : code === 1 ? 0.2 : code === 2 ? 0.45 : code === 3 ? 0.85 : 0.9;
  const colors = useMemo(() => skyColors(sun, cloud), [sun, cloud]);
  const day = 1 - sun.darkness;
  const elDeg = (sun.elevation * 180) / Math.PI;
  // slunce: nízko teplé, vysoko bílé; zataženo = slabší a měkčí
  const sunColor = useMemo(() => new Color('#ff9a52').lerp(new Color('#fff5e2'), Math.max(0, Math.min(1, elDeg / 25))), [elDeg]);
  const sunUp = Math.max(0, Math.min(1, (elDeg + 1) / 6));
  const sunIntensity = 2.7 * sunUp * (1 - cloud * 0.55);
  const sunLight = useRef<DirectionalLight>(null);
  const sunPos: [number, number, number] = [sun.dir[0] * 45, Math.max(4, sun.dir[1] * 45), sun.dir[2] * 45];
  const fogNear = weather.kind === 'mlha' ? 14 : weather.kind === 'snih' ? 32 : 55;
  const fogFar = weather.kind === 'mlha' ? 60 : weather.kind === 'snih' ? 95 : 140;
  const summer = month >= 6 && month <= 8;
  // měsíc: na opačné straně oblohy než slunce
  const moonDir = new Vector3(-sun.dir[0], Math.max(0.35, -sun.dir[1] + 0.3), -sun.dir[2]).normalize();

  return (
    <>
      <color attach="background" args={[colors.horizon]} />
      <fog attach="fog" args={[colors.fog, fogNear, fogFar]} />
      <SkyDome colors={colors} sun={sun} sunColor={sunColor} />
      {sun.darkness > 0.25 && <Stars radius={150} depth={40} count={2200} factor={4} fade speed={0.4} />}
      {sun.darkness > 0.3 && (
        <mesh position={moonDir.clone().multiplyScalar(160).toArray()}>
          <sphereGeometry args={[4.5, 24, 16]} />
          <meshBasicMaterial color="#f4f1e0" fog={false} transparent opacity={Math.min(1, (sun.darkness - 0.3) * 2) * (1 - cloud * 0.6)} />
        </mesh>
      )}

      {/* pod mraky je hodně rozptýleného světla – zataženo nesmí být „tma“ */}
      <hemisphereLight args={[colors.horizon, '#46583a', 0.3 + (0.7 + cloud * 0.55) * day]} />
      <ambientLight intensity={0.1 + sun.darkness * 0.12} color="#b8c6ff" />
      <directionalLight
        ref={sunLight}
        position={sunPos}
        intensity={sunIntensity}
        color={sunColor}
        castShadow={sunUp > 0.05}
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-27}
        shadow-camera-right={27}
        shadow-camera-top={27}
        shadow-camera-bottom={-27}
        shadow-camera-far={120}
        shadow-bias={-0.0003}
        shadow-normalBias={0.04}
      />
      {/* měsíční světlo – studené a slabé */}
      <directionalLight position={moonDir.clone().multiplyScalar(40).toArray()} intensity={0.45 * sun.darkness} color="#9db4ff" />

      <Clouds amount={cloud} dark={sun.darkness} />
      {(weather.kind === 'dest' || weather.kind === 'bourka') && <Rain heavy={weather.kind === 'bourka'} />}
      {weather.kind === 'snih' && <Snow />}
      {day > 0.6 && weather.kind !== 'dest' && weather.kind !== 'bourka' && <Birds />}
      {summer && sun.darkness > 0.7 && weather.kind === 'jasno' && <Fireflies />}
    </>
  );
}
