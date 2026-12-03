import { useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html, RoundedBox } from '@react-three/drei';
import { AdditiveBlending, DoubleSide, type Group } from 'three';
import { heightAt } from './town';
import type { Carry, RobotBrain } from './sim';

export type { RobotBrain } from './sim';

interface RobotBodyProps {
  brain: RobotBrain;
  color: string;
  busy: boolean;
  /** Bublina, když robot pracuje (např. „Přemýšlím…“). */
  busyText?: string;
  /** Najel na něj kurzor – ukáže se jmenovka. */
  hovered?: boolean;
  /** Co ukázat ve jmenovce (čte se, jen když je robot pod kurzorem). */
  info?: () => { name: string; activity: string; mood: string; friend: string | null };
}

/** Věc v ruce robota. */
function Carried({ item, color }: { item: Carry; color: string }) {
  switch (item) {
    case 'kafe':
    case 'caj':
      return (
        <group>
          <mesh>
            <cylinderGeometry args={[0.05, 0.04, 0.12, 12]} />
            <meshStandardMaterial color={item === 'caj' ? '#e9f2e4' : '#ffffff'} />
          </mesh>
          <mesh position={[0, 0.065, 0]}>
            <cylinderGeometry args={[0.052, 0.052, 0.02, 12]} />
            <meshStandardMaterial color={item === 'caj' ? '#a8c46a' : '#6b3f22'} />
          </mesh>
        </group>
      );
    case 'rohlik':
    case 'chleba':
      return (
        <mesh rotation={[0, 0, Math.PI / 2]}>
          <capsuleGeometry args={[item === 'chleba' ? 0.055 : 0.04, item === 'chleba' ? 0.08 : 0.12, 4, 8]} />
          <meshStandardMaterial color={item === 'chleba' ? '#c8873f' : '#d9963f'} />
        </mesh>
      );
    case 'jablko':
      return (
        <mesh>
          <sphereGeometry args={[0.06, 12, 10]} />
          <meshStandardMaterial color="#d93b3b" />
        </mesh>
      );
    case 'kniha':
      return (
        <group rotation={[-0.6, 0, 0]}>
          <mesh>
            <boxGeometry args={[0.18, 0.03, 0.13]} />
            <meshStandardMaterial color={color} />
          </mesh>
          <mesh position={[0, 0.017, 0]}>
            <boxGeometry args={[0.17, 0.005, 0.12]} />
            <meshStandardMaterial color="#f4efe2" />
          </mesh>
        </group>
      );
    case 'baterka':
      return (
        <group rotation={[Math.PI / 2, 0, 0]}>
          <mesh>
            <cylinderGeometry args={[0.03, 0.03, 0.16, 10]} />
            <meshStandardMaterial color="#2b2f3a" />
          </mesh>
          <mesh position={[0, 0.09, 0]}>
            <cylinderGeometry args={[0.045, 0.03, 0.04, 10]} />
            <meshStandardMaterial color="#fff6cf" emissive="#ffe9a0" emissiveIntensity={3} />
          </mesh>
          {/* kužel světla */}
          <mesh position={[0, 0.95, 0]}>
            <coneGeometry args={[0.55, 1.7, 16, 1, true]} />
            <meshBasicMaterial color="#ffe9a0" transparent opacity={0.13} side={DoubleSide} depthWrite={false} blending={AdditiveBlending} />
          </mesh>
        </group>
      );
    default:
      return (
        <group>
          <mesh position={[0, -0.04, 0]} rotation={[Math.PI, 0, 0]}>
            <coneGeometry args={[0.04, 0.12, 10]} />
            <meshStandardMaterial color="#e3b26b" />
          </mesh>
          <mesh position={[0, 0.04, 0]}>
            <sphereGeometry args={[0.05, 12, 10]} />
            <meshStandardMaterial color="#f7a8c8" />
          </mesh>
        </group>
      );
  }
}

function Umbrella({ color }: { color: string }) {
  return (
    <group position={[0, -0.26, 0.05]} rotation={[Math.PI - 0.25, 0, 0]}>
      <mesh position={[0, -0.42, 0]}>
        <cylinderGeometry args={[0.012, 0.012, 0.85, 6]} />
        <meshStandardMaterial color="#3a3f4f" />
      </mesh>
      <mesh position={[0, -0.86, 0]} rotation={[Math.PI, 0, 0]}>
        <coneGeometry args={[0.55, 0.22, 10, 1, true]} />
        <meshStandardMaterial color={color} side={DoubleSide} roughness={0.6} />
      </mesh>
    </group>
  );
}

/** Robot-agent. Kde je a co dělá, určuje simulace; tady se jen animuje tělo. */
export function RobotBody({ brain, color, busy, busyText = '💭 Přemýšlím…', hovered = false, info }: RobotBodyProps) {
  const root = useRef<Group>(null);
  const poseG = useRef<Group>(null);
  const body = useRef<Group>(null);
  const legL = useRef<Group>(null);
  const legR = useRef<Group>(null);
  const armL = useRef<Group>(null);
  const armR = useRef<Group>(null);
  const eyes = useRef<Group>(null);
  const walkPhase = useRef(0);
  const [bubble, setBubble] = useState<string | null>(null);
  const [emote, setEmote] = useState<string | null>(null);
  const [carry, setCarry] = useState<Carry | null>(null);
  const [umbrella, setUmbrella] = useState(false);
  const [plate, setPlate] = useState<ReturnType<NonNullable<typeof info>> | null>(null);
  const plateTick = useRef(0);

  useFrame(({ clock }, rawDt) => {
    const dt = Math.min(rawDt, 0.05);
    const t = clock.elapsedTime;
    // bublina, emoce a věci v ruce se mění zřídka – React stav jen při změně
    if (brain.bubble !== bubble) setBubble(brain.bubble);
    if (brain.emote !== emote) setEmote(brain.emote);
    if (brain.carry !== carry) setCarry(brain.carry);
    if (brain.umbrella !== umbrella) setUmbrella(brain.umbrella);
    if (hovered && info && (plateTick.current -= dt) <= 0) {
      plateTick.current = 0.5;
      const i = info();
      if (!plate || i.activity !== plate.activity || i.mood !== plate.mood || i.friend !== plate.friend) setPlate(i);
    }

    if (brain.walking) walkPhase.current += dt * 9;
    const sit = brain.pose === 'sit';
    const lie = brain.pose === 'lie';
    if (root.current) {
      const y = brain.y ?? heightAt(brain.pos);
      root.current.position.set(brain.pos[0], y + (brain.dancing ? Math.abs(Math.sin(t * 6)) * 0.12 : 0), brain.pos[1]);
      root.current.rotation.y = brain.heading + (brain.dancing ? Math.sin(t * 3) * 0.35 : 0);
    }
    if (poseG.current) {
      // ležení: tělo na zádech, hlava k polštáři (dozadu)
      const target = lie ? -Math.PI / 2 : 0;
      poseG.current.rotation.x += (target - poseG.current.rotation.x) * Math.min(1, dt * 6);
    }
    if (body.current) body.current.position.y = brain.walking ? Math.abs(Math.sin(walkPhase.current)) * 0.04 : lie ? 0 : Math.sin(t * 2.5) * 0.012;
    const swing = brain.walking ? Math.sin(walkPhase.current) * 0.55 : 0;
    // nohy: v sedě dopředu, při chůzi kmitají
    const legBase = sit ? -1.45 : 0;
    if (legL.current) legL.current.rotation.x = legBase + (sit ? 0 : swing);
    if (legR.current) legR.current.rotation.x = legBase - (sit ? 0 : swing);
    // ruce
    let l = -swing;
    let r = swing;
    let rz = 0;
    let lz = 0;
    if (busy || brain.typing) {
      l = -1.15 + Math.sin(t * 14) * 0.08;
      r = -1.15 + Math.sin(t * 14 + 1.5) * 0.08;
    }
    if (brain.carry) r = brain.carry === 'kniha' ? -1.3 : brain.carry === 'baterka' ? -1.4 : -1.1;
    if (brain.umbrella) l = -2.2;
    if (brain.waving) {
      r = -2.75;
      rz = Math.sin(t * 11) * 0.45;
    }
    if (brain.dancing) {
      l = -2.6 + Math.sin(t * 6) * 0.4;
      r = -2.6 + Math.sin(t * 6 + Math.PI) * 0.4;
      lz = 0.3;
      rz = -0.3;
    }
    if (lie) {
      l = 0.1;
      r = 0.1;
    }
    if (armL.current) {
      armL.current.rotation.x += (l - armL.current.rotation.x) * Math.min(1, dt * 12);
      armL.current.rotation.z = lz;
    }
    if (armR.current) {
      armR.current.rotation.x += (r - armR.current.rotation.x) * Math.min(1, dt * 12);
      armR.current.rotation.z = rz;
    }
    if (eyes.current) eyes.current.scale.y = brain.sleeping ? 0.15 : t % 4.5 < 0.12 ? 0.1 : 1;
  });

  const shownBubble = busy ? busyText : bubble;
  const lie = brain.pose === 'lie';

  return (
    <group ref={root} userData={{ stin: true }}>
      {!lie && (
        <mesh position={[0, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={1}>
          <circleGeometry args={[0.28, 20]} />
          <meshBasicMaterial color="#000" transparent opacity={0.22} depthWrite={false} polygonOffset polygonOffsetFactor={-4} />
        </mesh>
      )}
      <group ref={poseG}>
        {/* nohy s kloubem v kyčli */}
        {([
          [legL, -0.09],
          [legR, 0.09],
        ] as const).map(([ref, x]) => (
          <group key={x} ref={ref} position={[x, 0.31, 0]}>
            <mesh position={[0, -0.11, 0]} castShadow>
              <boxGeometry args={[0.1, 0.22, 0.12]} />
              <meshStandardMaterial color="#2a3040" />
            </mesh>
            <mesh position={[0, -0.21, 0.035]} castShadow>
              <boxGeometry args={[0.11, 0.05, 0.18]} />
              <meshStandardMaterial color="#1c2130" />
            </mesh>
          </group>
        ))}
        <group ref={body}>
          <RoundedBox args={[0.44, 0.38, 0.3]} radius={0.08} position={[0, 0.48, 0]} castShadow>
            <meshStandardMaterial color={color} roughness={0.45} />
          </RoundedBox>
          <mesh position={[0, 0.48, 0.152]}>
            <circleGeometry args={[0.07, 20]} />
            <meshStandardMaterial color="#ffffff" emissive={color} emissiveIntensity={busy ? 1.4 : 0.6} />
          </mesh>
          <group ref={armL} position={[-0.28, 0.62, 0]}>
            <mesh position={[0, -0.12, 0]} castShadow>
              <boxGeometry args={[0.08, 0.26, 0.1]} />
              <meshStandardMaterial color={color} roughness={0.45} />
            </mesh>
            {umbrella && <Umbrella color={color} />}
          </group>
          <group ref={armR} position={[0.28, 0.62, 0]}>
            <mesh position={[0, -0.12, 0]} castShadow>
              <boxGeometry args={[0.08, 0.26, 0.1]} />
              <meshStandardMaterial color={color} roughness={0.45} />
            </mesh>
            {carry && (
              <group position={[0, -0.3, 0.02]}>
                <Carried item={carry} color={color} />
              </group>
            )}
          </group>
          <RoundedBox args={[0.52, 0.38, 0.4]} radius={0.11} position={[0, 0.88, 0]} castShadow>
            <meshStandardMaterial color="#e8edf5" roughness={0.35} />
          </RoundedBox>
          <RoundedBox args={[0.42, 0.2, 0.04]} radius={0.06} position={[0, 0.89, 0.19]}>
            <meshStandardMaterial color="#1b2433" roughness={0.2} />
          </RoundedBox>
          <group ref={eyes} position={[0, 0.89, 0.215]}>
            {[-0.09, 0.09].map((x) => (
              <mesh key={x} position={[x, 0, 0]}>
                <sphereGeometry args={[0.04, 12, 10]} />
                <meshStandardMaterial color={color} emissive={color} emissiveIntensity={2} />
              </mesh>
            ))}
          </group>
          <mesh position={[0, 1.13, 0]}>
            <cylinderGeometry args={[0.015, 0.015, 0.14, 6]} />
            <meshStandardMaterial color="#9aa3b5" />
          </mesh>
          <mesh position={[0, 1.22, 0]}>
            <sphereGeometry args={[0.05, 12, 10]} />
            <meshStandardMaterial color={color} emissive={color} emissiveIntensity={busy ? 3 : 1.2} />
          </mesh>
        </group>
      </group>
      {shownBubble && (
        <Html position={[0, lie ? 0.95 : 1.55, 0]} center distanceFactor={9} zIndexRange={[20, 10]} style={{ pointerEvents: 'none' }}>
          <div className="bubble3d">{shownBubble}</div>
        </Html>
      )}
      {emote && !shownBubble && (
        <Html position={[0, lie ? 0.9 : 1.45, 0]} center distanceFactor={9} zIndexRange={[19, 10]} style={{ pointerEvents: 'none' }}>
          <div className="emote3d" key={emote}>
            {emote}
          </div>
        </Html>
      )}
      {hovered && plate && (
        <Html position={[0, -0.05, 0]} center distanceFactor={9} zIndexRange={[21, 10]} style={{ pointerEvents: 'none' }}>
          <div className="nameplate3d" style={{ ['--accent' as string]: color }}>
            <strong>
              {plate.mood} {plate.name}
            </strong>
            <span>{plate.activity}</span>
            {plate.friend && <small>❤️ {plate.friend}</small>}
          </div>
        </Html>
      )}
    </group>
  );
}
