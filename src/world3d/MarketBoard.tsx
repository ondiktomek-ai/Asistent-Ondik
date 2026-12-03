import { useEffect, useMemo, useState } from 'react';
import { CanvasTexture, DoubleSide, SRGBColorSpace } from 'three';
import type { ThreeEvent } from '@react-three/fiber';
import { Billboard } from '@react-three/drei';
import type { Trh } from '../api';
import { TITUL_BARVA, cenaText } from '../components/Market';
import { B, C } from './props';

const W = 1024;
const H = 600;

/** Nakreslí LED tabuli do plátna (textura se obnoví, když přijdou nové ceny). */
function draw(ctx: CanvasRenderingContext2D, trh: Trh | null) {
  ctx.fillStyle = '#05070d';
  ctx.fillRect(0, 0, W, H);
  // jemná LED mřížka
  ctx.fillStyle = 'rgba(255,255,255,0.025)';
  for (let x = 0; x < W; x += 6) ctx.fillRect(x, 0, 1, H);
  for (let y = 0; y < H; y += 6) ctx.fillRect(0, y, W, 1);

  ctx.font = '700 54px "Segoe UI", system-ui, sans-serif';
  ctx.fillStyle = '#ffd77a';
  ctx.textBaseline = 'middle';
  ctx.fillText('📈 BURZA', 40, 62);
  ctx.font = '500 30px "Segoe UI", system-ui, sans-serif';
  ctx.fillStyle = '#7f8aa8';
  ctx.textAlign = 'right';
  ctx.fillText(trh ? `obnoveno ${new Date(trh.aktualizovano).toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit' })}` : 'načítám…', W - 40, 64);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#1d2540';
  ctx.fillRect(40, 108, W - 80, 3);

  (trh?.tituly ?? []).slice(0, 3).forEach((t, i) => {
    const y = 180 + i * 140;
    const color = TITUL_BARVA[t.id] ?? '#8f9bb5';
    // název
    ctx.fillStyle = color;
    ctx.fillRect(40, y - 30, 10, 60);
    ctx.font = '700 46px "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = '#eef2ff';
    ctx.fillText(t.nazev, 70, y - 6);
    ctx.font = '500 26px "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = '#7f8aa8';
    ctx.fillText(t.popis, 70, y + 34);
    // křivka za měsíc
    const pts = t.historie.map((p) => p.c);
    if (pts.length > 1) {
      const min = Math.min(...pts);
      const span = Math.max(...pts) - min || 1;
      ctx.strokeStyle = color;
      ctx.lineWidth = 5;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      pts.forEach((v, k) => {
        const px = 470 + (k / (pts.length - 1)) * 200;
        const py = y + 30 - ((v - min) / span) * 60;
        if (k) ctx.lineTo(px, py);
        else ctx.moveTo(px, py);
      });
      ctx.stroke();
    }
    // cena a změna za den (šipka + barva, nikdy jen barva)
    ctx.textAlign = 'right';
    ctx.font = '800 50px "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(cenaText(t), W - 40, y - 8);
    const z = t.zmenaDen;
    ctx.font = '700 32px "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = z === null || Math.abs(z) < 0.005 ? '#9aa4bf' : z > 0 ? '#4fd18b' : '#ff6b78';
    ctx.fillText(z === null ? '–' : `${z > 0 ? '▲ +' : z < 0 ? '▼ ' : '● '}${z.toLocaleString('cs-CZ', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} %`, W - 40, y + 36);
    ctx.textAlign = 'left';
  });
  if (trh && !trh.tituly.length) {
    ctx.font = '600 36px "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = '#9aa4bf';
    ctx.fillText('Ceny se teď nepodařilo načíst.', 40, 300);
  }
}

/** Burzovní tabule na náměstí: LED panel na dvou nohách, čitelný z obou stran. Klik = detail s grafy. */
export function MarketBoard({ position, trh, onOpen }: { position: [number, number, number]; trh: Trh | null; onOpen: () => void }) {
  const [hover, setHover] = useState(false);
  const { canvas, texture } = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const tex = new CanvasTexture(c);
    tex.colorSpace = SRGBColorSpace;
    tex.anisotropy = 8;
    return { canvas: c, texture: tex };
  }, []);
  useEffect(() => {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    draw(ctx, trh);
    texture.needsUpdate = true;
  }, [trh, canvas, texture]);
  useEffect(() => () => texture.dispose(), [texture]);

  const bw = 3.1;
  const bh = (bw * H) / W;
  const click = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    // tažení kamerou není kliknutí
    if (e.delta > 6) return;
    onOpen();
  };
  return (
    // tabule se otáčí ke kameře (jen kolem svislé osy), ať je čitelná z každé strany městečka
    <Billboard position={position} lockX lockZ>
    <group>
      {/* nohy a podstavce */}
      {[-1, 1].map((s) => (
        <group key={s}>
          <C p={[s * (bw / 2 - 0.15), 0.08, 0]} r={0.16} h={0.16} c="#2c3140" seg={10} />
          <B p={[s * (bw / 2 - 0.15), 1.1, 0]} s={[0.09, 2.1, 0.09]} c="#3a4152" />
        </group>
      ))}
      {/* rám */}
      <B p={[0, 1.15 + bh / 2, 0]} s={[bw + 0.16, bh + 0.16, 0.12]} c={hover ? '#8a6a2a' : '#232838'} />
      {/* obrazovka z obou stran */}
      <mesh position={[0, 1.15 + bh / 2, 0.065]} onClick={click} onPointerOver={(e) => (e.stopPropagation(), setHover(true), (document.body.style.cursor = 'pointer'))} onPointerOut={() => (setHover(false), (document.body.style.cursor = ''))}>
        <planeGeometry args={[bw, bh]} />
        <meshBasicMaterial map={texture} toneMapped={false} />
      </mesh>
      <mesh position={[0, 1.15 + bh / 2, -0.065]} rotation={[0, Math.PI, 0]} onClick={click}>
        <planeGeometry args={[bw, bh]} />
        <meshBasicMaterial map={texture} toneMapped={false} side={DoubleSide} />
      </mesh>
      {/* záře tabule do okolí */}
      <pointLight position={[0, 1.2 + bh / 2, 0.9]} intensity={0.6} distance={4} color="#ffd77a" />
    </group>
    </Billboard>
  );
}
