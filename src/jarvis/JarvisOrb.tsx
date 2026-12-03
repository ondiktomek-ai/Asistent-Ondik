import { useEffect, useRef } from 'react';

export type OrbState = 'thinking' | 'speaking' | 'listening' | 'idle' | 'error';

const COLORS: Record<OrbState, [number, number, number]> = {
  speaking: [79, 216, 255],
  thinking: [150, 150, 255],
  listening: [110, 255, 196],
  idle: [79, 196, 240],
  error: [255, 110, 100],
};
/** zlatý doplněk (Iron Man) pro drobné akcenty */
const GOLD: [number, number, number] = [255, 190, 90];

const ease = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : 1 - Math.pow(1 - x, 3));

/**
 * Holografické jádro Jarvise (canvas):
 * - otáčející se 3D koule z částic, která se při řeči vlní podle hlasu,
 * - prstence „reaktoru“ se segmenty, stupnicí a zaměřovacími oblouky,
 * - spektrum hlasu jako zářivá vlna kolem dokola,
 * - při přemýšlení radarový sken a komety, při poslouchání vlny od středu,
 * - při otevření se jádro „sestaví“ (startovací sekvence), změna stavu vyšle rázovou vlnu.
 * `level` (0–1) je hlasitost hlasu nebo mikrofonu.
 */
export function JarvisOrb({ state, level }: { state: OrbState; level: { level: number } }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    const cv = canvas.current;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    let raf = 0;
    let w = 0;
    let h = 0;
    const resize = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const r = cv.getBoundingClientRect();
      w = r.width;
      h = r.height;
      cv.width = Math.max(1, Math.round(w * dpr));
      cv.height = Math.max(1, Math.round(h * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(cv);

    // 3D koule z částic (Fibonacciho rozložení = rovnoměrně po povrchu)
    const N = 380;
    const sphere = Array.from({ length: N }, (_, i) => {
      const y = 1 - (i / (N - 1)) * 2;
      const r = Math.sqrt(1 - y * y);
      const th = i * 2.399963;
      return { x: Math.cos(th) * r, y, z: Math.sin(th) * r, ph: Math.random() * Math.PI * 2 };
    });
    const BARS = 120;
    const bars = new Float32Array(BARS);
    const comets = Array.from({ length: 3 }, (_, i) => ({ a: (i / 3) * Math.PI * 2, r: 1.12 + i * 0.07, s: 1.4 + i * 0.5 }));
    const ripples: { r: number; a: number }[] = [];
    let shock = 0;
    let lastState = stateRef.current;
    let col = [...COLORS[stateRef.current]];
    let smooth = 0;
    let t = 0;
    let spin = 0;
    let rippleCd = 0;
    let last = performance.now();
    const born = performance.now();

    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000) * (reduced ? 0.35 : 1);
      last = now;
      t += dt;
      const st = stateRef.current;
      if (st !== lastState) {
        lastState = st;
        shock = 1;
      }
      const target = COLORS[st];
      col = col.map((c, i) => c + (target[i] - c) * Math.min(1, dt * 4));
      const rgb = (a: number, c: number[] = col) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${Math.max(0, Math.min(1, a))})`;
      const lv = st === 'idle' || st === 'error' ? 0 : level.level;
      smooth += (lv - smooth) * Math.min(1, dt * 12);
      // startovací sekvence: 0 → 1 za ~1,8 s
      const boot = reduced ? 1 : Math.min(1, (now - born) / 1800);
      const layer = (delay: number) => ease((boot - delay) / 0.45);

      const cx = w / 2;
      const cy = h / 2;
      const R = Math.min(w, h) * 0.36;
      const small = R < 90;
      ctx.clearRect(0, 0, w, h);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';

      // ---- záře v pozadí
      const glowR = Math.min(R * 1.9, Math.min(w, h) / 2);
      const glow = ctx.createRadialGradient(cx, cy, R * 0.1, cx, cy, glowR);
      glow.addColorStop(0, rgb((0.22 + smooth * 0.3) * layer(0)));
      glow.addColorStop(0.5, rgb(0.06 * layer(0)));
      glow.addColorStop(1, rgb(0));
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, w, h);

      // ---- radarový sken (přemýšlení)
      if (st === 'thinking' && 'createConicGradient' in ctx) {
        const sweep = (ctx as CanvasRenderingContext2D).createConicGradient(t * 2.2, cx, cy);
        sweep.addColorStop(0, rgb(0.35));
        sweep.addColorStop(0.08, rgb(0.05));
        sweep.addColorStop(0.2, rgb(0));
        sweep.addColorStop(1, rgb(0));
        ctx.fillStyle = sweep;
        ctx.beginPath();
        ctx.arc(cx, cy, R * 1.25, 0, Math.PI * 2);
        ctx.fill();
      }

      // ---- 3D koule z částic
      spin += dt * (st === 'thinking' ? 1.4 : st === 'speaking' ? 0.55 : 0.3);
      const tilt = 0.35 + Math.sin(t * 0.3) * 0.08;
      const cs = Math.cos(spin);
      const sn = Math.sin(spin);
      const ct = Math.cos(tilt);
      const stl = Math.sin(tilt);
      const sR = R * 0.6 * layer(0.15) * (1 + smooth * 0.08);
      for (const p of sphere) {
        // otočení kolem svislé osy a náklon
        let x = p.x * cs - p.z * sn;
        let z = p.x * sn + p.z * cs;
        let y = p.y * ct - z * stl;
        z = p.y * stl + z * ct;
        // hlas: povrch se vlní
        const wave = 1 + smooth * 0.22 * Math.sin(p.ph + t * 9 + p.y * 6) + (st === 'listening' ? smooth * 0.15 * Math.sin(t * 7 - p.y * 8) : 0);
        x *= wave;
        y *= wave;
        const depth = (z + 1) / 2; // 0 vzadu, 1 vpředu
        // přemýšlení: světelný pás jede po kouli
        const band = st === 'thinking' ? Math.exp(-Math.pow((p.y - Math.sin(t * 1.8)) * 4, 2)) : 0;
        const a = (0.12 + depth * 0.55 + band * 0.6) * layer(0.15);
        const size = (0.6 + depth * 1.3 + band) * (small ? 0.7 : 1);
        ctx.fillStyle = rgb(a);
        ctx.fillRect(cx + x * sR - size / 2, cy + y * sR - size / 2, size, size);
      }
      // drátěný „glóbus“: rovník a poledníky
      ctx.lineWidth = 1;
      for (let k = 0; k < 3; k++) {
        const ang = spin + (k * Math.PI) / 3;
        ctx.strokeStyle = rgb(0.12 * layer(0.2));
        ctx.beginPath();
        ctx.ellipse(cx, cy, Math.abs(Math.cos(ang)) * sR, sR, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.strokeStyle = rgb(0.16 * layer(0.2));
      ctx.beginPath();
      ctx.ellipse(cx, cy, sR, sR * Math.abs(stl) * 1.2 + 1, 0, 0, Math.PI * 2);
      ctx.stroke();

      // ---- jádro se světelnými paprsky
      const breathe = 0.5 + 0.5 * Math.sin(t * 1.6);
      const core = R * (0.2 + smooth * 0.1 + breathe * 0.015) * layer(0);
      const cg = ctx.createRadialGradient(cx, cy, 0, cx, cy, core * 2.2);
      cg.addColorStop(0, 'rgba(255,255,255,0.95)');
      cg.addColorStop(0.18, rgb(0.85));
      cg.addColorStop(0.5, rgb(0.18));
      cg.addColorStop(1, rgb(0));
      ctx.fillStyle = cg;
      ctx.beginPath();
      ctx.arc(cx, cy, core * 2.2, 0, Math.PI * 2);
      ctx.fill();
      if (!small) {
        for (let i = 0; i < 6; i++) {
          const a = t * 0.25 + (i / 6) * Math.PI * 2;
          const len = R * (0.55 + 0.25 * Math.sin(t * 2 + i) + smooth * 0.4);
          const lg = ctx.createLinearGradient(cx, cy, cx + Math.cos(a) * len, cy + Math.sin(a) * len);
          lg.addColorStop(0, rgb(0.35 * layer(0.1)));
          lg.addColorStop(1, rgb(0));
          ctx.strokeStyle = lg;
          ctx.lineWidth = R * 0.012;
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.lineTo(cx + Math.cos(a) * len, cy + Math.sin(a) * len);
          ctx.stroke();
        }
      }

      // ---- prstenec reaktoru: 10 svítících segmentů
      {
        const L = layer(0.3);
        const r0 = R * 0.74;
        const r1 = R * 0.82;
        const n = 10;
        const rot = t * (st === 'thinking' ? 1.6 : 0.35);
        for (let i = 0; i < n; i++) {
          const a0 = rot + (i / n) * Math.PI * 2 + 0.06;
          const a1 = rot + ((i + 1) / n) * Math.PI * 2 - 0.06;
          const lit = 0.35 + 0.45 * Math.max(0, Math.sin(t * 3 - i * 0.9)) + smooth * 0.3;
          ctx.fillStyle = rgb(lit * 0.55 * L);
          ctx.beginPath();
          ctx.arc(cx, cy, r1, a0, a1);
          ctx.arc(cx, cy, r0, a1, a0, true);
          ctx.closePath();
          ctx.fill();
        }
        // zlaté značky mezi segmenty
        if (!small)
          for (let i = 0; i < n; i++) {
            const a = rot + (i / n) * Math.PI * 2;
            ctx.fillStyle = rgb(0.5 * L, GOLD);
            ctx.beginPath();
            ctx.arc(cx + Math.cos(a) * (r0 + r1) * 0.5, cy + Math.sin(a) * (r0 + r1) * 0.5, R * 0.012, 0, Math.PI * 2);
            ctx.fill();
          }
      }

      // ---- spektrum hlasu: zářivá uzavřená vlna + paprsky
      for (let i = 0; i < BARS; i++) {
        const a = (i / BARS) * Math.PI * 2;
        const noise = 0.5 + 0.5 * Math.sin(a * 5 + t * 6) * Math.sin(a * 3 - t * 4.3) + 0.25 * Math.sin(a * 11 + t * 9);
        const voice = 0.04 + smooth * (0.3 + 0.7 * Math.abs(noise));
        const want = st === 'thinking' ? Math.max(0.1 + 0.08 * Math.sin(a * 2 + t * 5), voice) : voice;
        bars[i] += (want - bars[i]) * Math.min(1, dt * 14);
      }
      {
        const L = layer(0.45);
        const base = R * 0.9;
        const amp = R * 0.34;
        ctx.beginPath();
        for (let i = 0; i <= BARS; i++) {
          const k = i % BARS;
          const a = (k / BARS) * Math.PI * 2 - Math.PI / 2;
          const rr = base + amp * bars[k];
          const x = cx + Math.cos(a) * rr;
          const y = cy + Math.sin(a) * rr;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
        const fg = ctx.createRadialGradient(cx, cy, base * 0.9, cx, cy, base + amp);
        fg.addColorStop(0, rgb(0));
        fg.addColorStop(0.3, rgb(0.18 * L));
        fg.addColorStop(1, rgb(0.02 * L));
        ctx.fillStyle = fg;
        ctx.fill();
        ctx.lineWidth = Math.max(1, R * 0.008);
        ctx.strokeStyle = rgb((0.4 + smooth * 0.6) * L);
        ctx.stroke();
        // vnitřní tenký kruh
        ctx.strokeStyle = rgb(0.35 * L);
        ctx.beginPath();
        ctx.arc(cx, cy, base, 0, Math.PI * 2);
        ctx.stroke();
      }

      // ---- vnější stupnice s čísly
      if (!small) {
        const L = layer(0.6);
        const rS = R * 1.25;
        const rot = -t * 0.05;
        ctx.lineWidth = 1;
        for (let i = 0; i < 120; i++) {
          const a = rot + (i / 120) * Math.PI * 2;
          const long = i % 10 === 0;
          const r0 = rS;
          const r1 = rS - R * (long ? 0.06 : 0.025);
          ctx.strokeStyle = rgb((long ? 0.55 : 0.22) * L);
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
          ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
          ctx.stroke();
        }
        ctx.font = `600 ${Math.max(8, R * 0.045)}px ui-monospace, Consolas, monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (let i = 0; i < 12; i++) {
          const a = rot + (i / 12) * Math.PI * 2;
          ctx.fillStyle = rgb(0.45 * L, GOLD);
          ctx.fillText(String(i * 30).padStart(3, '0'), cx + Math.cos(a) * (rS + R * 0.065), cy + Math.sin(a) * (rS + R * 0.065));
        }
        ctx.strokeStyle = rgb(0.3 * L);
        ctx.beginPath();
        ctx.arc(cx, cy, rS, 0, Math.PI * 2);
        ctx.stroke();
      }

      // ---- zaměřovací oblouky (otáčí se proti sobě)
      {
        const L = layer(0.5);
        const sp = st === 'thinking' ? 2.4 : 0.5;
        const arcs: [number, number, number, number][] = [
          [1.18, 0.02, sp * 0.8, 3],
          [1.08, 0.008, -sp * 1.1, 6],
        ];
        for (const [rf, lw, speed, n] of arcs) {
          ctx.lineWidth = Math.max(1, R * lw);
          ctx.strokeStyle = rgb(0.6 * L);
          const seg = (Math.PI * 2) / n;
          for (let i = 0; i < n; i++) {
            const a0 = i * seg + t * speed;
            ctx.beginPath();
            ctx.arc(cx, cy, R * rf, a0, a0 + seg * 0.55);
            ctx.stroke();
          }
        }
      }

      // ---- komety (přemýšlení)
      if (st === 'thinking') {
        for (const c of comets) {
          c.a += dt * c.s;
          for (let k = 0; k < 14; k++) {
            const a = c.a - k * 0.045;
            ctx.fillStyle = rgb(0.7 * (1 - k / 14));
            ctx.beginPath();
            ctx.arc(cx + Math.cos(a) * R * c.r, cy + Math.sin(a) * R * c.r, Math.max(1, R * 0.018 * (1 - k / 14)), 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      // ---- vlny od středu (poslouchání)
      if (st === 'listening') {
        rippleCd -= dt;
        if (rippleCd <= 0 && smooth > 0.08) {
          ripples.push({ r: R * 0.3, a: 0.5 + smooth * 0.5 });
          rippleCd = 0.18;
        }
      }
      for (let i = ripples.length - 1; i >= 0; i--) {
        const rp = ripples[i];
        rp.r += dt * R * 1.1;
        rp.a -= dt * 0.7;
        if (rp.a <= 0 || rp.r > R * 1.5) {
          ripples.splice(i, 1);
          continue;
        }
        ctx.strokeStyle = rgb(rp.a * 0.6);
        ctx.lineWidth = Math.max(1, R * 0.01);
        ctx.beginPath();
        ctx.arc(cx, cy, rp.r, 0, Math.PI * 2);
        ctx.stroke();
      }

      // ---- rázová vlna při změně stavu
      if (shock > 0) {
        shock = Math.max(0, shock - dt * 1.4);
        const rr = R * (0.8 + (1 - shock) * 0.8);
        ctx.strokeStyle = rgb(shock * 0.7);
        ctx.lineWidth = Math.max(1, R * 0.02 * shock);
        ctx.beginPath();
        ctx.arc(cx, cy, rr, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.restore();
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [level]);

  return <canvas ref={canvas} className="jv-orb-canvas" aria-hidden />;
}
