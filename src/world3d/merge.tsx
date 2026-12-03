/**
 * Sloučení statických věcí do pár velkých tvarů: vybavení boxu (stoly, police, šanony…) jsou
 * stovky malých kostiček a každá by se kreslila zvlášť. Po prvním vykreslení se neprůhledné
 * a nesvítící kousky spojí do jedné geometrie s barvami ve vrcholech (zvlášť ty, co vrhají stín),
 * originály se skryjí (kliknutí na ně dál funguje). Svítící obrazovky a lampy zůstávají
 * samostatně, aby se dál mohly rozsvěcet a měnit.
 */
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { useFrame } from '@react-three/fiber';
import { BufferAttribute, type BufferGeometry, Color, type Group, Matrix4, type Mesh, MeshStandardMaterial } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const SHARED = new MeshStandardMaterial({ vertexColors: true, roughness: 0.8 });

export function StaticMerge({ children, delay = 3 }: { children: ReactNode; delay?: number }) {
  const ref = useRef<Group>(null);
  const merged = useRef<Mesh[]>([]);
  const frames = useRef(0);
  const done = useRef(false);

  useFrame(() => {
    if (done.current || ++frames.current < delay || !ref.current) return;
    done.current = true;
    const root = ref.current;
    root.updateWorldMatrix(true, true);
    const inv = new Matrix4().copy(root.matrixWorld).invert();
    const buckets = new Map<string, BufferGeometry[]>();
    const sources: Mesh[] = [];
    const col = new Color();
    root.traverse((o) => {
      const m = o as Mesh;
      if (!m.isMesh || !m.visible || m.userData.merged) return;
      const mat = m.material as MeshStandardMaterial;
      if (Array.isArray(mat) || !mat.isMeshStandardMaterial || mat.transparent || mat.map) return;
      // svítící (obrazovky, lampy) a cokoli s animací nechat být
      if (mat.emissiveIntensity > 0 && mat.emissive && (mat.emissive.r > 0 || mat.emissive.g > 0 || mat.emissive.b > 0)) return;
      const src = m.geometry;
      if (!src.getAttribute('normal') || !src.getAttribute('position')) return;
      let g = src.index ? src.toNonIndexed() : src.clone();
      // jen polohy a normály (různé tvary mají různé další atributy)
      for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
      g.applyMatrix4(new Matrix4().multiplyMatrices(inv, m.matrixWorld));
      const n = g.getAttribute('position').count;
      const colors = new Float32Array(n * 3);
      col.copy(mat.color);
      for (let i = 0; i < n; i++) colors.set([col.r, col.g, col.b], i * 3);
      g.setAttribute('color', new BufferAttribute(colors, 3));
      const key = `${m.castShadow ? 's' : 'n'}${m.receiveShadow ? 'r' : 'x'}`;
      const list = buckets.get(key) ?? [];
      list.push(g);
      buckets.set(key, list);
      sources.push(m);
      g = null as unknown as BufferGeometry;
    });
    if (sources.length < 8) return; // nemá cenu
    for (const [key, list] of buckets) {
      const geo = mergeGeometries(list, false);
      list.forEach((g) => g.dispose());
      if (!geo) continue;
      const mesh = new (sources[0].constructor as new (g: BufferGeometry, m: MeshStandardMaterial) => Mesh)(geo, SHARED);
      mesh.castShadow = key[0] === 's';
      mesh.receiveShadow = key[1] === 'r';
      mesh.userData.merged = true;
      root.add(mesh);
      merged.current.push(mesh);
    }
    for (const m of sources) m.visible = false;
  });

  useLayoutEffect(
    () => () => {
      for (const m of merged.current) {
        m.geometry.dispose();
        m.removeFromParent();
      }
      merged.current = [];
    },
    [],
  );

  return <group ref={ref}>{children}</group>;
}
