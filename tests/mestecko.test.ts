/**
 * Život v městečku (simulace robotů bez 3D): chodí, kam mají, nechodí zdmi ani rybníkem,
 * v noci spí, oslava a porada je sejdou, donáška pro šéfa dojde až na radnici, potřeby drží rozsah.
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { TownSim, setRandom, type Ctx } from '../src/world3d/sim.ts';
import { PLACEMENTS, BOX } from '../src/world/layout.ts';
import { SOCIAL_CENTER, inPond, type V2 } from '../src/world3d/town.ts';
import { CEO_DESK_DROP } from '../src/world3d/spots.ts';

/** Deterministická náhoda, ať testy dopadají vždy stejně. */
function seeded(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

const ctx = (hour: number, extra: Partial<Ctx> = {}): Ctx => ({
  hour,
  month: 6,
  weekday: 3,
  busy: new Set(),
  notes: {},
  topics: { kasa: ['Šéfe, Štandera dluží 33 740 Kč.'] },
  weather: { kind: 'jasno', temp: 20 },
  ...extra,
});

/** Přešel robot mezi dvěma kroky zeď některého boxu (boční nebo zadní)? Předek boxu je otevřený. */
function crossesWall(a: V2, b: V2): string | null {
  for (const pl of PLACEMENTS) {
    const loc = (p: V2): V2 => {
      const dx = p[0] - pl.position[0];
      const dz = p[1] - pl.position[2];
      const c = Math.cos(pl.rotationY);
      const s = Math.sin(pl.rotationY);
      return [dx * c - dz * s, dx * s + dz * c];
    };
    const [ax, az] = loc(a);
    const [bx, bz] = loc(b);
    for (const wx of [-BOX.w / 2, BOX.w / 2]) {
      if ((ax - wx) * (bx - wx) < 0) {
        const z = az + ((wx - ax) / (bx - ax)) * (bz - az);
        if (z > -BOX.d / 2 && z < BOX.d / 2) return `${pl.agentId} (bok)`;
      }
    }
    const wz = -BOX.d / 2;
    if ((az - wz) * (bz - wz) < 0) {
      const x = ax + ((wz - az) / (bz - az)) * (bx - ax);
      if (Math.abs(x) < BOX.w / 2) return `${pl.agentId} (záda)`;
    }
  }
  return null;
}

/** Spustí simulaci na `seconds` sekund a po každém kroku zavolá kontrolu. */
function run(sim: TownSim, seconds: number, c: Ctx | ((t: number) => Ctx), check?: () => void) {
  const dt = 0.05;
  for (let t = 0; t < seconds; t += dt) {
    sim.update(dt, typeof c === 'function' ? c(t) : c);
    check?.();
  }
}

describe('život v městečku', () => {
  test('celý den: nikdo nechodí cizími boxy ani rybníkem, žádné NaN, potřeby v rozsahu', () => {
    setRandom(seeded(7));
    const sim = new TownSim();
    const activities = new Set<string>();
    const kinds = new Set<string>();
    const prev = new Map(sim.brains.map((b) => [b.id, [...b.pos] as V2]));
    // 6:00 → 23:00 zrychleně: každá simulovaná sekunda = 1 s, ale hodina dne běží rychleji
    run(
      sim,
      3 * 3600,
      (t) => ctx(6 + (t / (3 * 3600)) * 17),
      () => {
        for (const b of sim.brains) {
          assert.ok(Number.isFinite(b.pos[0]) && Number.isFinite(b.pos[1]), `${b.id}: NaN pozice`);
          assert.ok(Math.hypot(b.pos[0], b.pos[1]) < 24, `${b.id} utekl z městečka: ${b.pos}`);
          assert.ok(!inPond(b.pos, -0.15), `${b.id} je v rybníku`);
          const wall = crossesWall(prev.get(b.id)!, b.pos);
          assert.equal(wall, null, `${b.id} prošel zdí boxu ${wall}`);
          prev.set(b.id, [...b.pos] as V2);
          for (const v of Object.values(b.needs)) assert.ok(v >= 0 && v <= 1, `${b.id}: potřeba mimo rozsah ${v}`);
          activities.add(b.activity.split(' ')[0]);
          kinds.add(b.loc.kind);
        }
      },
    );
    // za den se vystřídá spousta činností a míst
    for (const k of ['stall', 'park', 'bench', 'social', 'visit']) assert.ok(kinds.has(k), `za celý den nikdo nebyl na místě „${k}“ (${[...kinds].join(', ')})`);
    assert.ok(activities.size >= 8, `málo různých činností: ${[...activities].join(', ')}`);
  });

  test('v noci všichni spí (Ondik v křesle), Bit je noční pták', () => {
    setRandom(seeded(3));
    const sim = new TownSim();
    run(sim, 300, ctx(23.5));
    const awake = sim.brains.filter((b) => !b.sleeping).map((b) => b.id);
    assert.deepEqual(awake, ['bit'], `ve 23:30 nespí: ${awake.join(', ')}`);
    for (const b of sim.brains.filter((x) => x.sleeping)) assert.equal(b.pose, b.id === 'ondik' ? 'sit' : 'lie', `${b.id} spí ve špatné poloze`);
    run(sim, 300, ctx(3));
    assert.ok(sim.brains.every((b) => b.sleeping), 've 3 ráno spí úplně všichni');
    // ráno vstanou
    run(sim, 60, ctx(7.5));
    assert.ok(sim.brains.filter((b) => b.sleeping).length === 0, 'v 7:30 už nikdo nespí');
    assert.ok(sim.brains.every((b) => b.pose !== 'lie'), 'po probuzení nikdo neleží');
  });

  test('oslava: všichni se sejdou u kašny, tancují a pak se rozejdou', () => {
    setRandom(seeded(11));
    const sim = new TownSim();
    run(sim, 30, ctx(15));
    let ended = false;
    sim.startParty(() => (ended = true), ctx(15));
    let danced = false;
    const prev = new Map(sim.brains.map((b) => [b.id, [...b.pos] as V2]));
    run(sim, 160, ctx(15), () => {
      // svolání uprostřed cesty: nikdo nesmí jít zkratkou přes boxy
      for (const b of sim.brains) {
        assert.equal(crossesWall(prev.get(b.id)!, b.pos), null, `${b.id} šel na oslavu přes zeď`);
        prev.set(b.id, [...b.pos] as V2);
      }
      if (sim.dancing) {
        danced = true;
        for (const b of sim.brains) assert.ok(Math.hypot(b.pos[0] - SOCIAL_CENTER[0], b.pos[1] - SOCIAL_CENTER[1]) < 2.6, `${b.id} tancuje mimo oslavu`);
      }
    });
    assert.ok(danced, 'tanec nezačal');
    run(sim, 120, ctx(15));
    assert.ok(ended, 'oslava neskončila');
    assert.ok(sim.brains.every((b) => !b.dancing && b.event === null));
  });

  test('porada: všichni dojdou na radnici a zase odejdou', () => {
    setRandom(seeded(5));
    const sim = new TownSim();
    run(sim, 20, ctx(10));
    let ended = false;
    sim.startMeeting(() => (ended = true));
    run(sim, 200, ctx(10));
    assert.ok(ended, 'porada neskončila');
  });

  test('donáška pro šéfa: robot koupí kafe a položí ho na stůl na radnici', () => {
    setRandom(seeded(9));
    const sim = new TownSim();
    run(sim, 10, ctx(10));
    const who = sim.bossErrand(0, ctx(10));
    assert.ok(who, 'nikdo nešel');
    let delivered = false;
    run(sim, 180, ctx(10), () => {
      if (sim.deskItem && !delivered) {
        delivered = true;
        const courier = sim.brains.find((b) => b.agent.name === who)!;
        assert.ok(Math.hypot(courier.pos[0] - CEO_DESK_DROP[0], courier.pos[1] - CEO_DESK_DROP[1]) < 1.6, 'kafe položil daleko od stolu');
      }
    });
    assert.ok(delivered, 'kafe nedorazilo');
    assert.equal(sim.deskItem?.item, 'kafe');
  });

  test('v dešti chodí ven méně a s deštníkem', () => {
    setRandom(seeded(21));
    const dry = new TownSim();
    let outDry = 0;
    run(dry, 1800, ctx(14), () => (outDry += dry.brains.filter((b) => ['park', 'pond', 'bench'].includes(b.loc.kind)).length));
    setRandom(seeded(21));
    const wet = new TownSim();
    let outWet = 0;
    let umbrellas = 0;
    run(wet, 1800, ctx(14, { weather: { kind: 'dest', temp: 9 } }), () => {
      outWet += wet.brains.filter((b) => ['park', 'pond', 'bench'].includes(b.loc.kind)).length;
      umbrellas += wet.brains.filter((b) => b.umbrella).length;
    });
    assert.ok(outWet < outDry * 0.7, `v dešti by měli být venku méně (${outWet} vs ${outDry})`);
    assert.ok(umbrellas > 0, 'nikdo neměl deštník');
  });

  test('kamarádství roste, když se potkávají, a dá se uložit', () => {
    setRandom(seeded(13));
    const sim = new TownSim();
    const before = JSON.stringify(sim.friendsJson());
    run(sim, 2400, ctx(12));
    const after = sim.friendsJson();
    assert.notEqual(JSON.stringify(after), before);
    const again = new TownSim({ friends: after });
    assert.deepEqual(again.friendsJson(), after, 'uložené kamarádství se nenačetlo');
  });

  test('pozdrav po kliknutí: zamává a řekne větu (i se skutečnými daty)', () => {
    setRandom(() => 0.1);
    const sim = new TownSim();
    sim.greet('kasa', ctx(10));
    const kasa = sim.byId('kasa')!;
    assert.ok(kasa.waving);
    assert.equal(kasa.bubble, 'Šéfe, Štandera dluží 33 740 Kč.');
  });
});
