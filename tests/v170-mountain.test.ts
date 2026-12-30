import { describe, expect, it } from 'vitest';
import { stepGrenade } from '../src/core/explosion';
import { mulberry32 } from '../src/core/math';
import { DOOR, FAIL_TEXT, heloAt, mistAt, MOUNT, MountainStealth, MountainTel, RADIO, sweepAt, type HeloState, type MountainOp, type MountEvent } from '../src/core/mountain';
import { buildMountain, massif, PATROLS, PEAK, peakAt, SITE, TEL_TRAIL, TRAIL_LEN, TRAIL_STOPS, trail, trailAt } from '../src/core/mountmap';
import { groundUnder, makeBody, stepBody } from '../src/core/physics';
import { makeNav, Sim } from '../src/core/sim';
import { blocked, rayWorld, type Solids } from '../src/core/solids';
import { OPS } from '../src/core/special';
import { BOMB } from '../src/core/stealth';
import { TEL } from '../src/core/tel';
import { altText, arrowTo, exfilText, lzText, PHASE_NAME } from '../src/ui/opshud';

const DT = 1 / 30;
const land = massif();
const layout = buildMountain();
const nav = makeNav(layout);
const solids: Solids = Object.assign([...layout.solids], { land });
const start = <M extends MountainOp>(make: (rng: () => number) => M, seed = 7): { m: M; sim: Sim } => {
  const m = make(mulberry32(seed));
  const sim = new Sim(layout, nav, 7, false, undefined, 0, m);
  m.setup(sim);
  sim.player.spawnAt = -99;
  return { m, sim };
};
const stealth = (seed?: number) => start((rng) => new MountainStealth(land, layout.lamps, rng), seed);
const tel = (seed?: number) => start((rng) => new MountainTel(land, layout.lamps, rng), seed);
const put = (sim: Sim, x: number, z: number): void => void Object.assign(sim.player, { x, y: land.height(x, z), z, vx: 0, vy: 0, vz: 0 });
/** 하늘에서는 fly, 땅에서는 step을 부른다. 화면이 하는 것과 같다. */
function run(m: MountainOp, sim: Sim, sec: number, each: () => void | boolean = () => {}): MountEvent[] {
  const log: MountEvent[] = [];
  for (let t = 0; t < sec; t += DT) {
    if (each() === false) break;
    if (m.aloft) m.fly(sim, DT);
    else m.step(sim, DT);
    log.push(...m.events.splice(0));
  }
  return log;
}
/** 지점을 향해 줄을 당기고, 땅이 가까우면 속도를 줄인다 */
const pilot = (m: MountainOp) => (): boolean => {
  const { mark, lz } = m;
  const [dx, dz] = [lz.x - mark.x, lz.z - mark.z];
  const d = Math.hypot(dx, dz) || 1;
  const k = Math.min(1, d / 12);
  m.steer((dx / d) * k, (dz / d) * k, m.alt < 60);
  return m.phase === 'drop';
};
const down = <M extends MountainOp>({ m, sim }: { m: M; sim: Sim }): { m: M; sim: Sim } => {
  run(m, sim, 120, pilot(m));
  return { m, sim };
};
const heard = (log: MountEvent[]): string[] => log.flatMap((e) => (e.t === 'radio' ? [e.line] : []));
/** 경계를 끄고 규칙만 본다 */
const calm = (m: MountainOp): void => void (m.watch.guards.length = 0);

describe('산악 지형', () => {
  it('같은 자리의 높이는 언제나 같다', () => {
    for (let i = 0; i < 40; i++) {
      const [x, z] = [Math.sin(i * 3.1) * 90, Math.cos(i * 1.7) * 66];
      expect(peakAt(x, z)).toBe(peakAt(x, z));
      expect(land.height(x, z)).toBe(massif().height(x, z));
    }
  });
  it('봉우리와 계곡: 안쪽도 30m 넘게 오르내리고 둘레는 훨씬 높다', () => {
    const near = [...land.near.y];
    const [lo, hi] = [Math.min(...near), Math.max(...near)];
    expect(hi - lo).toBeGreaterThan(30);
    expect(Math.max(...land.far.y)).toBeGreaterThan(hi * 2);
  });
  it('침식된 결: 고르지 않고, 이웃 칸과는 이어진다', () => {
    const { y, nx } = land.near;
    let [sum, rough] = [0, 0];
    for (let i = nx + 1; i < y.length - nx - 1; i += 7) {
      const bend = Math.abs(y[i - 1]! + y[i + 1]! + y[i - nx]! + y[i + nx]! - 4 * y[i]!);
      sum++;
      if (bend > 0.02) rough++;
      expect(Number.isFinite(y[i]!)).toBe(true);
    }
    expect(rough / sum).toBeGreaterThan(0.5);
  });
  it('높이는 끊기지 않는다: 0.1m를 옮기면 0.6m 넘게 튀지 않는다', () => {
    for (let x = -90; x < 90; x += 0.9) expect(Math.abs(land.height(x + 0.1, x * 0.6) - land.height(x, x * 0.6)), `${x}`).toBeLessThan(0.6);
  });
  it('가파른 벼랑과 걸을 만한 비탈이 모두 있다', () => {
    let steep = 0;
    let all = 0;
    for (let x = -90; x <= 90; x += 3) for (let z = -66; z <= 66; z += 3) {
      all++;
      if (land.steep(x, z)) steep++;
    }
    expect(steep / all).toBeGreaterThan(0.12);
    expect(steep / all).toBeLessThan(0.75);
  });
  it('길 위는 벼랑이 아니고, 길에서 멀면 gap이 커진다', () => {
    for (let s = 0; s < TRAIL_LEN; s += 2) {
      const { x, z } = trailAt(s);
      expect(land.steep(x, z), `${s}`).toBe(false);
      expect(trail(x, z).gap).toBeLessThan(0.5);
    }
    expect(trail(0, -66).gap).toBeGreaterThan(5);
  });
  it('작전의 자리는 그 높이에 서 있고 벼랑이 아니다', () => {
    for (const [k, p] of Object.entries(SITE)) {
      expect(Math.abs(land.height(p.x, p.z) - p.y), k).toBeLessThan(1.2);
      expect(land.steep(p.x, p.z), k).toBe(false);
    }
  });
  it.each([['착지 지점에서 탄약고', SITE.drop, SITE.depot], ['착지 지점에서 망보는 능선', SITE.drop, SITE.overlook], ['탄약고에서 퇴출 지점', SITE.depot, SITE.lz], ['능선에서 퇴출 지점', SITE.overlook, SITE.lz]] as const)('%s까지 걸어갈 길이 있다', (_, a, b) => {
    const path = nav.path(nav.nearest({ ...a, x: a === SITE.depot ? a.x - 7 : a.x }), nav.nearest({ ...b, x: b === SITE.depot ? b.x - 7 : b.x }));
    const end = path!.at(-1)!;
    expect(path!.length).toBeGreaterThan(2);
    expect(Math.hypot(end.x - b.x, end.z - b.z)).toBeLessThan(9);
  });
  it('순찰길은 모두 걸을 수 있는 땅이다', () => {
    for (const routes of Object.values(PATROLS)) for (const r of routes) for (const [x, z] of r) {
      const n = nav.nodes[nav.nearest({ x, y: land.height(x, z), z })]!;
      expect(Math.hypot(n.x - x, n.z - z), `${x},${z}`).toBeLessThan(1.6);
    }
  });
  it('바위와 상자와 나무는 저마다의 땅 높이에 놓인다', () => {
    for (const t of layout.trees.slice(0, 120)) expect(Math.abs((t.y ?? 0) - peakAt(t.x, t.z)), `${t.x},${t.z}`).toBeLessThan(2.5);
    expect(layout.rocks.length).toBeGreaterThan(40);
    expect(layout.solids.length).toBeGreaterThan(100);
    expect(layout.mode).toBe('mountain');
  });
  it('안쪽 격자는 1m, 먼 산은 성기게 깔린다', () => {
    expect([land.near.cell, land.far.cell]).toEqual([PEAK.cell, PEAK.far.cell]);
    expect(land.near.y.length + land.far.y.length).toBeLessThan(60_000);
  });
});

describe('비탈을 걷는 몸', () => {
  const walk = (x: number, z: number, yaw: number, sec: number) => {
    const b = makeBody(x, land.height(x, z), z);
    for (let t = 0; t < sec; t += 1 / 60) stepBody(b, { dirX: -Math.sin(yaw), dirZ: -Math.cos(yaw), sprint: false, ads: false, jump: false, slide: false }, 1 / 60, solids);
    return b;
  };
  it('발은 늘 땅 높이에 붙는다', () => {
    let moved = 0;
    for (let i = 0; i < 16; i++) {
      const b = walk(SITE.drop.x, SITE.drop.z, (i / 16) * Math.PI * 2, 2.4);
      expect(Math.abs(b.y - groundUnder(b.x, b.z, b.y + 0.4, solids)), `${i}`).toBeLessThan(0.35);
      moved = Math.max(moved, Math.hypot(b.x - SITE.drop.x, b.z - SITE.drop.z));
    }
    expect(moved).toBeGreaterThan(6);
  });
  it('벼랑은 걸어서 오를 수 없다', () => {
    let checked = 0;
    for (let z = -60; z < 60; z += 6) for (let x = -88; x < 88; x += 4) {
      if (land.steep(x, z) || !land.steep(x + 2, z) || land.height(x + 4, z) - land.height(x, z) < 3.4) continue;
      const b = walk(x, z, -Math.PI / 2, 1.6);
      checked++;
      expect(land.steep(b.x, b.z) && b.y > land.height(x, z) + 3, `${x},${z}`).toBe(false);
    }
    expect(checked).toBeGreaterThan(3);
  });
  it('총알과 시선은 능선에 막힌다', () => {
    const [a, b] = [{ x: -62, y: 18, z: 30 }, { x: 50, y: 25, z: -42 }];
    expect(blocked(a, b, solids)).toBe(true);
    const bare: Solids = Object.assign([], { land });
    for (const [x, z] of [[0, 0], [-62, 30], [40, -20], [-80, -50]] as const) expect(90 - rayWorld({ x, y: 90, z }, { x: 0, y: -1, z: 0 }, 200, bare)!.t).toBeCloseTo(land.height(x, z), 0);
  });
  it('수류탄은 비탈 위에 멎는다', () => {
    const g = { x: SITE.drop.x, y: SITE.drop.y + 3, z: SITE.drop.z, vx: 3, vy: 1, vz: 2 } as Parameters<typeof stepGrenade>[0];
    for (let i = 0; i < 240; i++) stepGrenade(g, 1 / 60, solids);
    expect(g.y).toBeGreaterThan(land.height(g.x, g.z) - 0.3);
    expect(g.y).toBeLessThan(land.height(g.x, g.z) + 0.6);
  });
  it('높이표가 없는 평지 맵은 바닥이 0이다', () => {
    expect(groundUnder(0, 0, 2, [])).toBe(0);
  });
});

describe('고공침투', () => {
  it.each([1, 2, 3, 4, 5, 6])('시드 %i: 고도 600~900m, 착지 지점에서 떨어진 곳에서 뛰어내린다', (seed) => {
    const { m } = stealth(seed);
    expect(m.phase).toBe('drop');
    expect(m.alt).toBeGreaterThanOrEqual(600);
    expect(m.alt).toBeLessThanOrEqual(900);
    expect(m.lzDist(m)).toBeGreaterThanOrEqual(MOUNT.away[0] - 1);
    expect(m.lzDist(m)).toBeLessThanOrEqual(MOUNT.away[1] + 1);
  });
  it('자유 낙하로 빨라지다가 낙하산이 펴지면 느려진다', () => {
    const { m, sim } = stealth();
    let top = 0;
    run(m, sim, MOUNT.open - 0.1, () => void (top = Math.max(top, m.descent)));
    expect(top).toBeGreaterThan(30);
    expect(m.canopy).toBeLessThan(0.1);
    const log = run(m, sim, 4);
    expect(log.some((e) => e.t === 'canopy')).toBe(true);
    expect(m.canopy).toBe(1);
    expect(m.descent).toBeCloseTo(MOUNT.sink, 0);
  });
  it('줄을 당기면 절반쯤으로 느려진다', () => {
    const { m, sim } = stealth();
    run(m, sim, 7);
    m.steer(0, 0, true);
    run(m, sim, 3);
    expect(m.descent).toBeCloseTo(MOUNT.brake, 0);
  });
  it('당긴 쪽으로 흐른다', () => {
    const go = (x: number, z: number) => {
      const { m, sim } = stealth();
      run(m, sim, 6);
      const from = { x: m.x, z: m.z };
      m.steer(x, z);
      run(m, sim, 5);
      return { x: m.x - from.x, z: m.z - from.z };
    };
    expect(go(1, 0).x - go(-1, 0).x).toBeGreaterThan(60);
    expect(go(0, 1).z - go(0, -1).z).toBeGreaterThan(60);
  });
  it('바람은 높은 곳에서 세다', () => {
    const { m, sim } = stealth();
    const high = Math.hypot(m.wind.x, m.wind.z);
    run(m, sim, 200, () => (m.steer(...home(m)), m.alt > 30 && m.phase === 'drop'));
    expect(high).toBeGreaterThan(Math.hypot(m.wind.x, m.wind.z));
  });
  const home = (m: MountainOp): [number, number] => {
    const d = m.lzDist(m) || 1;
    return [(m.lz.x - m.x) / d, (m.lz.z - m.z) / d];
  };
  it('스무 시드 모두 원 안에 내려앉을 수 있다', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const { m } = down(stealth(seed));
      expect(m.phase, `${seed}`).toBe('infil');
      expect(m.inside, `${seed}: ${m.error.toFixed(1)}m`).toBe(true);
    }
  });
  it('내려앉으면 침투가 시작되고, 표적을 보고 땅을 딛고 선다', () => {
    const { m, sim } = stealth(3);
    const log = run(m, sim, 120, pilot(m));
    const hit = log.find((e) => e.t === 'land')!;
    expect(hit).toMatchObject({ inside: true });
    expect(hit.t === 'land' && hit.speed).toBeLessThan(MOUNT.hard);
    expect(sim.player.y).toBeCloseTo(land.height(sim.player.x, sim.player.z), 0);
    expect(sim.player.hp).toBe(100);
    expect([m.alt, m.descent]).toEqual([0, 0]);
    expect(heard(log).slice(-2)).toEqual([RADIO.land[1], RADIO.approach[1]]);
  });
  it('줄을 당기지 않고 내리면 다치지만 죽지는 않는다', () => {
    const { m, sim } = stealth(4);
    Object.assign(m, { x: SITE.drop.x, z: SITE.drop.z, y: SITE.drop.y + 40, vy: -MOUNT.sink, vx: 0, vz: 0, t: 6, canopy: 1 });
    run(m, sim, 12);
    expect(sim.player.hp).toBeLessThan(95);
    expect(sim.player.hp).toBeGreaterThanOrEqual(40);
  });
  it('빗나가 내려도 가까운 길에 서서 이어 간다', () => {
    const { m, sim } = stealth(5);
    Object.assign(m, { x: -20, z: -40, y: land.height(-20, -40) + 1, vy: -9, vx: 0, vz: 0, t: 6 });
    const log = run(m, sim, 1);
    expect(m.inside).toBe(false);
    expect(m.error).toBeGreaterThan(50);
    expect(land.steep(sim.player.x, sim.player.z)).toBe(false);
    expect(heard(log)).toContain(RADIO.wide[1]);
  });
  it('산줄기 밖으로 벗어나면 떠받쳐져 다시 잡을 수 있다', () => {
    const { m, sim } = stealth(6);
    Object.assign(m, { x: -330, z: 200, y: land.height(-330, 200) + 120, t: 6, vx: 0, vz: 0 });
    const log = run(m, sim, 12, () => m.steer(-1, 1));
    expect(m.lost).toBe(true);
    expect(m.phase).toBe('drop');
    expect(log.filter((e) => e.t === 'lost')).toHaveLength(1);
    run(m, sim, 150, pilot(m));
    expect(m.phase).toBe('infil');
    expect(m.inside).toBe(true);
  });
  it('강하 중에는 보초도 시계도 멈춰 있다', () => {
    const { m, sim } = stealth();
    const { x, z } = m.watch.guards[0]!.who;
    m.step(sim, 5);
    expect([m.watch.guards[0]!.who.x, m.watch.guards[0]!.who.z]).toEqual([x, z]);
    expect(m.phase).toBe('drop');
  });
});

describe('산악 은밀 침투', () => {
  const landed = () => down(stealth(2));
  it('보초 여덟이 서고, 붙어서 E를 누르고 있으면 4초 만에 설치된다', () => {
    const { m, sim } = landed();
    expect(m.watch.left).toBe(PATROLS.depot.length);
    calm(m);
    put(sim, m.at.x - BOMB.reach + 0.6, m.at.z);
    m.holding = true;
    run(m, sim, BOMB.plant - 0.3);
    expect(m.stage).toBe('infil');
    const log = run(m, sim, 0.6);
    expect(m.stage).toBe('armed');
    expect(heard(log)).toContain(RADIO.planted[1]);
  });
  it('손을 떼면 풀리고, 멀리서는 설치할 수 없다', () => {
    const { m, sim } = landed();
    calm(m);
    put(sim, m.at.x - 1.5, m.at.z);
    m.holding = true;
    run(m, sim, 2);
    const { plant } = m;
    m.holding = false;
    run(m, sim, 0.6);
    expect(m.plant).toBeLessThan(plant);
    put(sim, m.at.x - 12, m.at.z);
    m.holding = true;
    run(m, sim, 5);
    expect(m.plant).toBe(0);
  });
  it('물러나 E를 누르면 터지고 퇴출이 열린다', () => {
    const { m, sim } = landed();
    calm(m);
    m.arm();
    put(sim, m.at.x - 5, m.at.z);
    expect(m.use(sim)).toBe(false);
    put(sim, SITE.overlook.x, SITE.overlook.z);
    expect(m.use(sim)).toBe(true);
    expect(m.phase).toBe('exfil');
    expect(m.events.map((e) => e.t)).toEqual(expect.arrayContaining(['blown', 'exfil']));
    expect(sim.player.hp).toBe(100);
  });
  it('시한이 다 되면 저절로 터진다. 곁에 있으면 휘말린다', () => {
    const { m, sim } = landed();
    calm(m);
    m.arm();
    m.fuse = 0.2;
    put(sim, m.at.x - 2, m.at.z);
    run(m, sim, 0.5);
    expect(sim.player.hp).toBeLessThan(40);
  });
  it('들키면 경계가 차고, 봉쇄 시간이 지나면 진다', () => {
    const { m, sim } = landed();
    m.watch.raise(100, sim);
    calm(m);
    m.lockdown = 0.3;
    const log = run(m, sim, 1);
    expect([m.phase, m.why]).toEqual(['failed', 'lockdown']);
    expect(log.at(-1)).toEqual({ t: 'fail', why: 'lockdown' });
    expect(m.judge(sim)).toBe('enemy');
  });
  it('탐조등이 비추면 밝다', () => {
    const { m, sim } = landed();
    calm(m);
    let bright = 0;
    run(m, sim, 20, () => {
      put(sim, m.spot.x, m.spot.z);
      bright = Math.max(bright, m.watch.light);
    });
    expect(bright).toBeGreaterThan(0.5);
  });
});

describe('산악 정찰 · 화력 유도', () => {
  const landed = () => {
    const s = down(tel(2));
    calm(s.m);
    return s;
  };
  /** 발사대가 트여 보이는 가까운 자리에 서서 겨눈다 */
  const aim = (m: MountainTel, sim: Sim): boolean => {
    for (let r = 12; r < 60; r += 4) for (let a = 0; a < Math.PI * 2; a += 0.3) {
      const [x, z] = [m.at.x + Math.cos(a) * r, m.at.z + Math.sin(a) * r];
      if (Math.abs(x) > 90 || Math.abs(z) > 66 || land.steep(x, z)) continue;
      put(sim, x, z);
      if (m.open(sim)) return look(m, sim);
    }
    return false;
  };
  const look = (m: MountainTel, sim: Sim): boolean => {
    const eye = sim.eye(sim.player);
    const [dx, dy, dz] = [m.at.x - eye.x, m.at.y - eye.y, m.at.z - eye.z];
    Object.assign(sim.player, { yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)) });
    return true;
  };
  it('발사대는 길을 따라 숨는 자리를 옮겨 다닌다', () => {
    const { m, sim } = landed();
    const seen = new Set<number>();
    run(m, sim, 150, () => {
      expect(trail(m.at.x, m.at.z).gap).toBeLessThan(1);
      if (!m.moving) seen.add(Math.round(m.run % TRAIL_LEN));
    });
    expect(seen.size).toBeGreaterThanOrEqual(3);
    for (const s of seen) expect(Math.min(...TRAIL_STOPS.map((t) => Math.abs(t - s)))).toBeLessThan(1);
  });
  it('착지한 자리에서는 아직 보이지 않는다', () => {
    const { m, sim } = landed();
    put(sim, SITE.drop.x, SITE.drop.z);
    look(m, sim);
    run(m, sim, 3);
    expect(m.stage).toBe('search');
  });
  it('찾고, 비추고, 항공기를 불러 부순다', () => {
    const { m, sim } = landed();
    expect(aim(m, sim)).toBe(true);
    const log = run(m, sim, 1.2, () => void look(m, sim));
    expect(m.stage).toBe('mark');
    m.holding = true;
    log.push(...run(m, sim, TEL.lock + TEL.inbound + TEL.drop + 1, () => void look(m, sim)));
    expect(m.destroyed).toBe(true);
    expect(m.phase).toBe('exfil');
    expect(log.map((e) => e.t).filter((t) => ['found', 'lock', 'inbound', 'drop', 'hit', 'exfil'].includes(t))).toEqual(['found', 'lock', 'inbound', 'drop', 'hit', 'exfil']);
    expect(heard(log)).toEqual([RADIO.found[1], RADIO.inbound[1], RADIO.bombs[1], RADIO.hit[1]]);
  });
  it('놓치면 항공기가 돌아가고, 세 번 놓치면 진다', () => {
    const { m, sim } = landed();
    aim(m, sim);
    run(m, sim, 1.2, () => void look(m, sim));
    for (let i = 1; i <= TEL.sorties; i++) {
      Object.assign(m, { stage: 'mark', lock: 0.99 });
      m.holding = true;
      run(m, sim, 0.4, () => void look(m, sim));
      expect(m.stage).toBe('inbound');
      m.holding = false;
      run(m, sim, 1 / TEL.slip + 0.5);
      expect(m.sorties).toBe(TEL.sorties - i);
    }
    expect([m.phase, m.why]).toEqual(['failed', 'spent']);
  });
  it('시간이 다 되면 발사하고, 그 전에 발사관이 선다', () => {
    const { m, sim } = landed();
    m.countdown = TEL.erect / 2;
    expect(m.erect).toBeCloseTo(0.5, 1);
    m.countdown = 0.2;
    const log = run(m, sim, 0.5);
    expect(log.some((e) => e.t === 'launch')).toBe(true);
    expect([m.phase, m.why]).toEqual(['failed', 'launch']);
  });
  it('계곡 길을 절반 넘게 굽어볼 능선이 여러 군데 있다', () => {
    const { m, sim } = landed();
    let good = 0;
    for (let i = 0; i < nav.nodes.length; i += 5) {
      const n = nav.nodes[i]!;
      if (n.y < 18 || !nav.path(nav.nearest(SITE.drop), i)) continue;
      put(sim, n.x, n.z);
      const seen = TEL_TRAIL.filter(([x, z, y]) => !blocked(sim.eye(sim.player), { x, y: y + 1.7, z }, solids)).length;
      if (seen >= 5) good++;
    }
    expect(good).toBeGreaterThan(8);
    expect(m.stage).toBe('search');
  });
});

describe('퇴출', () => {
  const ready = (seed = 2) => {
    const { m, sim } = down(stealth(seed));
    calm(m);
    m.arm();
    put(sim, SITE.overlook.x, SITE.overlook.z);
    m.blow(sim);
    return { m, sim };
  };
  it('지점까지의 거리는 다가갈수록 줄고, 6m 안에 들어야 헬기가 온다', () => {
    const { m, sim } = ready();
    const far = m.lzDist(sim.player);
    put(sim, SITE.lz.x - MOUNT.lz - 1, SITE.lz.z);
    expect(m.lzDist(sim.player)).toBeLessThan(far);
    run(m, sim, 1);
    expect(m.helo).toBe('none');
    put(sim, SITE.lz.x - MOUNT.lz + 0.4, SITE.lz.z);
    const log = run(m, sim, 0.2);
    expect(MOUNT.lz).toBe(6);
    expect(m.helo).toBe('inbound');
    expect(heard(log)).toEqual(['퇴출 지점 도착, 헬기 접근 중.']);
  });
  it('접근 → 호버 → 착륙 → 탑승 → 이륙 → 이탈 → 성공', () => {
    const { m, sim } = ready();
    put(sim, SITE.lz.x, SITE.lz.z);
    const log = run(m, sim, MOUNT.inbound + MOUNT.hover + MOUNT.settle + 0.5);
    expect(m.helo).toBe('ready');
    expect(m.canBoard(sim)).toBe(false);
    put(sim, DOOR.x - 1.5, DOOR.z);
    expect(m.use(sim)).toBe(true);
    expect(m.aboard).toBe(true);
    log.push(...run(m, sim, MOUNT.lift + MOUNT.clearing + 0.5));
    expect(log.flatMap((e) => (e.t === 'helo' ? [e.state] : []))).toEqual(['inbound', 'hover', 'landing', 'ready', 'lift', 'away']);
    expect(m.phase).toBe('done');
    expect(log.filter((e) => e.t === 'done')).toHaveLength(1);
    expect(m.radio.at(-1)).toEqual({ speaker: '하늘눈', line: RADIO.done[1] });
  });
  it('헬기가 앉기 전에는 탈 수 없다', () => {
    const { m, sim } = ready();
    put(sim, DOOR.x - 1, DOOR.z);
    m.call();
    run(m, sim, 4);
    expect(m.board(sim)).toBe(false);
    expect(m.call()).toBe(false);
  });
  it('늦으면 헬기가 떠난다', () => {
    const { m, sim } = ready();
    m.left = 0.2;
    run(m, sim, 0.5);
    expect([m.phase, m.why]).toEqual(['failed', 'late']);
  });
  it('쓰러지면 진다', () => {
    const { m, sim } = ready();
    sim.damage(sim.player, 999, sim.player, false, 'grenade');
    run(m, sim, 0.2);
    expect([m.phase, m.why]).toEqual(['failed', 'down']);
    expect(m.judge(sim)).toBe('enemy');
  });
  it('끝난 뒤에는 결과가 바뀌지 않는다', () => {
    const { m } = ready();
    m.finish();
    m.fail('late');
    expect(m.phase).toBe('done');
  });
  it('헬기는 땅과 봉우리에 닿지 않는다', () => {
    const span: [HeloState, number][] = [['inbound', MOUNT.inbound], ['hover', MOUNT.hover], ['landing', MOUNT.settle], ['lift', MOUNT.lift], ['away', MOUNT.way]];
    for (const [state, sec] of span) for (let t = 0; t <= sec; t += 0.1) {
      const p = heloAt(state, t);
      expect(p.y, `${state} ${t.toFixed(1)}`).toBeGreaterThan(land.height(p.x, p.z) - 0.6);
      if (Math.hypot(p.x - SITE.pad.x, p.z - SITE.pad.z) > 30) expect(p.y - land.height(p.x, p.z), `${state} ${t.toFixed(1)}`).toBeGreaterThan(8);
    }
  });
  it('헬기의 길은 단계 사이에서 끊기지 않는다', () => {
    const at = (s: HeloState, t: number): number[] => {
      const { x, y, z } = heloAt(s, t);
      return [x, y, z];
    };
    const joint = (a: number[], b: number[]): number => Math.hypot(...a.map((v, i) => v - b[i]!));
    expect(joint(at('inbound', MOUNT.inbound), at('hover', 0))).toBeLessThan(0.6);
    expect(joint(at('hover', MOUNT.hover), at('landing', 0))).toBeLessThan(0.1);
    expect(joint(at('landing', MOUNT.settle), at('ready', 0))).toBeLessThan(0.1);
    expect(joint(at('ready', 9), at('lift', 0))).toBeLessThan(0.1);
    expect(joint(at('lift', MOUNT.lift), at('away', 0))).toBeLessThan(0.1);
  });
  it('발사대 작전도 같은 길로 끝난다', () => {
    const { m, sim } = down(tel(3));
    calm(m);
    m.strike();
    put(sim, SITE.lz.x, SITE.lz.z);
    run(m, sim, 16);
    put(sim, DOOR.x - 1.5, DOOR.z);
    m.use(sim);
    run(m, sim, 11);
    expect(m.phase).toBe('done');
  });
});

describe('안개 · 탐조등 · 무전', () => {
  it('안개는 낮을수록, 시간이 갈수록 짙다', () => {
    expect(mistAt(8, 0)).toBeGreaterThan(mistAt(24, 0));
    expect(mistAt(8, 240)).toBeGreaterThan(mistAt(8, 0));
    expect(mistAt(60, 240)).toBe(0);
  });
  it('탐조등은 전장 안을 이어서 훑는다', () => {
    for (let t = 0; t < 90; t += 0.1) {
      const [a, b] = [sweepAt(t), sweepAt(t + 0.1)];
      expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeLessThan(1.5);
      expect(Math.abs(a.x)).toBeLessThan(PEAK.hx);
      expect(Math.abs(a.z)).toBeLessThan(PEAK.hz);
    }
  });
  it('무전은 세 사람의 짧은 말이고 로그에 차례로 남는다', () => {
    expect(new Set(Object.values(RADIO).map(([who]) => who))).toEqual(new Set(['매-1', '하늘눈', '기장']));
    for (const [, line] of Object.values(RADIO)) expect(line.length).toBeLessThanOrEqual(26);
    const { m, sim } = stealth(2);
    const log = run(m, sim, 120, pilot(m));
    expect(m.radio.map((r) => r.line)).toEqual(heard(log));
  });
  it('지는 까닭마다 문구와 무전이 있다', () => {
    for (const why of Object.keys(FAIL_TEXT) as (keyof typeof FAIL_TEXT)[]) {
      expect(FAIL_TEXT[why]).toMatch(/니다$/);
      expect(RADIO[why]).toBeDefined();
    }
  });
});

describe('산악 HUD의 문구', () => {
  it('화살표는 보는 쪽을 기준으로 돈다', () => {
    expect(arrowTo(0, -10, 0)).toBe('↑');
    expect(arrowTo(10, 0, 0)).toBe('→');
    expect(arrowTo(-10, 0, 0)).toBe('←');
    expect(arrowTo(0, 10, 0)).toBe('↓');
    expect(arrowTo(10, 0, -Math.PI / 2)).toBe('↑');
    expect(arrowTo(7, -7, 0)).toBe('↗');
  });
  it('단계마다 고도·거리·퇴출 칸이 바뀐다', () => {
    const { m, sim } = stealth(2);
    expect(altText(m, 0)).toMatch(/^고도 \d{3}m ↓\d+$/);
    expect(lzText(m, m, 0)).toMatch(/^착지 지점 .\s?\d+m$/u);
    expect(exfilText(m)).toBe('');
    down({ m, sim });
    expect(altText(m, 16)).toBe('표고 16m');
    expect(lzText(m, sim.player, 0)).toBe('');
    m.arm();
    put(sim, SITE.overlook.x, SITE.overlook.z);
    m.blow(sim);
    expect(exfilText(m)).toBe('남은 시간 3:00');
    expect(lzText(m, sim.player, 0)).toMatch(/^퇴출 지점 .\s?\d+m$/u);
    m.call();
    expect(exfilText(m)).toBe('헬기 접근 중');
    expect(PHASE_NAME.drop).toBe('고공침투');
  });
  it('두 작전의 목표는 산악에 맞고 42자를 넘지 않는다', () => {
    for (const id of ['special-op-stealth', 'special-op-tel']) {
      const { goal } = OPS.find((o) => o.id === id)!;
      expect(goal).toMatch(/산속|계곡/);
      expect(goal.length).toBeLessThan(42);
    }
    expect(OPS.map((o) => o.title)).toContain('폭탄 설치');
  });
});
