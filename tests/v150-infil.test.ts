import { describe, expect, it } from 'vitest';
import type { Vec3 } from '../src/core/math';
import { buildCamp, buildLaunch, CAMP, LAUNCH, TEL_LOOP, TEL_ROAD, TEL_STOPS, telAt } from '../src/core/opsmap';
import { idleInput, makeNav, Sim, type Mission } from '../src/core/sim';
import { BOMB, StealthMission, type StealthEvent } from '../src/core/stealth';
import { TEL, TelMission, type TelEvent } from '../src/core/tel';
import { lightAt, WATCH, type Watch } from '../src/core/watch';

const DT = 1 / 30;
const camp = buildCamp();
const launch = buildLaunch();
const navs = { camp: makeNav(camp), launch: makeNav(launch) };
const start = <M extends Mission & { setup(s: Sim): void }>(kind: 'camp' | 'launch', m: M): { m: M; sim: Sim } => {
  const sim = new Sim(kind === 'camp' ? camp : launch, navs[kind], 7, false, undefined, 0, m);
  m.setup(sim);
  sim.player.spawnAt = -99;
  return { m, sim };
};
const infil = () => start('camp', new StealthMission(camp.lamps));
const scout = () => start('launch', new TelMission(launch.lamps));
const put = (sim: Sim, x: number, z: number): void => void Object.assign(sim.player, { x, y: 0, z, vx: 0, vz: 0 });
function run<E>(m: Mission & { events: E[] }, sim: Sim, sec: number, each: () => void = () => {}): E[] {
  const log: E[] = [];
  for (let t = 0; t < sec; t += DT) {
    each();
    m.step(sim, DT);
    log.push(...m.events.splice(0));
  }
  return log;
}
/** 보초 앞에 세운다. 보초는 제자리에서 정면을 본다. */
function face(watch: Watch, sim: Sim, dist: number, side = 1): void {
  const g = watch.guards[0]!;
  g.wait = 99;
  g.who.yaw = 0;
  put(sim, g.who.x, g.who.z - dist * side);
}

describe('경계 게이지', () => {
  it('보초는 여덟과 여섯, 순찰길은 벽과 가구를 지나지 않는다', () => {
    for (const [layout, routes] of [[camp, CAMP.routes], [launch, LAUNCH.routes]] as const) for (const r of routes) for (let i = 0; i < r.length; i++) {
      const [a, b] = [r[i]!, r[(i + 1) % r.length]!];
      for (let k = 0; k <= 1; k += 0.05) {
        const [x, z] = [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
        const hit = layout.solids.find((s) => s.y0 < 1.6 && x > s.x0 - 0.2 && x < s.x1 + 0.2 && z > s.z0 - 0.2 && z < s.z1 + 0.2);
        expect(hit, `${layout.mode} ${x.toFixed(1)} ${z.toFixed(1)}`).toBeUndefined();
      }
    }
    expect([infil().m.watch.left, scout().m.watch.left]).toEqual([8, 6]);
  });
  it('눈앞에 서면 오르고, 벗어나면 잠시 뒤 식는다', () => {
    const { m, sim } = infil();
    face(m.watch, sim, 9);
    run(m, sim, 0.6);
    const top = m.watch.level;
    expect(top).toBeGreaterThan(5);
    put(sim, CAMP.start.x, CAMP.start.z);
    run(m, sim, 0.8);
    expect(m.watch.level).toBeCloseTo(top, 0);
    run(m, sim, 3);
    expect(m.watch.level).toBeLessThan(top);
  });
  const rate = (dist: number, set: (sim: Sim) => void = () => {}, side = 1): number => {
    const { m, sim } = infil();
    face(m.watch, sim, dist, side);
    run(m, sim, 0.4, () => set(sim));
    return m.watch.level;
  };
  it('멀수록, 숙일수록 천천히 오른다', () => {
    expect(rate(6)).toBeGreaterThan(rate(14));
    expect(rate(8, (s) => (s.player.crouch = true))).toBeLessThan(rate(8) * 0.7);
  });
  it('등 뒤에 있으면 보이지 않는다', () => {
    expect(rate(5, () => {}, -1)).toBe(0);
  });
  it('뛰면 등 뒤에서도 들리고, 숙여 걸으면 들리지 않는다', () => {
    expect(rate(5, (s) => (s.player.vx = 7.5), -1)).toBeGreaterThan(0);
    expect(rate(5, (s) => Object.assign(s.player, { vx: 2.5, crouch: true }), -1)).toBe(0);
  });
  it('등불 곁은 밝고 숲속은 어둡다', () => {
    const l = camp.lamps[0]!;
    expect(lightAt({ x: l.x, y: 0, z: l.z }, camp.lamps)).toBe(1);
    expect(lightAt({ ...CAMP.start, y: 0 }, camp.lamps)).toBe(0);
  });
  it('반쯤 오르면 보초가 그쪽을 돌아본다', () => {
    const { m, sim } = infil();
    face(m.watch, sim, 9, -1);
    m.watch.last = { x: sim.player.x, y: 0, z: sim.player.z };
    m.watch.level = 60;
    run(m, sim, 1.2);
    expect(Math.abs(m.watch.guards[0]!.who.yaw)).toBeGreaterThan(1.5);
    expect(m.watch.events.some((e) => e.t === 'wary')).toBe(true);
  });
  it('가득 차면 발각되고, 보초가 총을 들고 몰려온다', () => {
    const { m, sim } = infil();
    expect(sim.frozen).toBe(true);
    m.watch.raise(100, sim);
    expect([m.watch.alarm, sim.frozen, m.watch.level]).toEqual([true, false, 100]);
    run(m, sim, 1);
    expect(m.watch.guards.every((g) => g.who.brain!.post)).toBe(true);
    expect(m.watch.events.filter((e) => e.t === 'alarm')).toHaveLength(1);
  });
  it('소음기를 단 총성은 맨 총성보다 훨씬 덜 들린다', () => {
    expect(WATCH.noise.muffled.r).toBeLessThan(WATCH.noise.shot.r / 4);
    expect(WATCH.noise.muffled.up).toBeLessThan(WATCH.noise.shot.up / 3);
  });
  it('등 뒤에서만 조용히 쓰러뜨릴 수 있다', () => {
    const { m, sim } = infil();
    face(m.watch, sim, 1.3);
    expect(m.watch.takedown(sim)).toBe(false);
    face(m.watch, sim, 1.3, -1);
    expect(m.watch.takedown(sim)).toBe(true);
    expect([m.watch.left, m.watch.takedowns, m.watch.alarm]).toEqual([7, 1, false]);
  });
});

describe('은밀 침투 · 폭탄 설치', () => {
  const planted = (): { m: StealthMission; sim: Sim } => {
    const s = infil();
    s.m.watch.guards.forEach((g) => (g.who.alive = false));
    put(s.sim, s.m.at.x, s.m.at.z);
    s.m.holding = true;
    return s;
  };
  it('설치는 손이 닿는 곳에서 E를 누르고 있는 동안만 찬다', () => {
    const { m, sim } = planted();
    put(sim, CAMP.start.x, CAMP.start.z);
    run(m, sim, 1);
    expect(m.plant).toBe(0);
    put(sim, m.at.x, m.at.z);
    run(m, sim, 1);
    expect(m.plant).toBeCloseTo(1 / BOMB.plant, 1);
    m.holding = false;
    run(m, sim, 0.5);
    expect(m.plant).toBeLessThan(1 / BOMB.plant);
  });
  it('다 심으면 멀리서만 터뜨릴 수 있고, 터지면 기지가 깨어난다', () => {
    const { m, sim } = planted();
    const log = run(m, sim, BOMB.plant + 0.2);
    expect(log.map((e) => e.t)).toEqual(['planting', 'planted']);
    expect([m.phase, m.canBlow(sim), m.use(sim)]).toEqual(['armed', false, false]);
    put(sim, m.at.x - BOMB.safe - 2, m.at.z);
    expect(m.use(sim)).toBe(true);
    expect([m.phase, m.watch.alarm, sim.player.alive]).toEqual(['exfil', true, true]);
  });
  it('도화선이 다 타면 저절로 터지고, 곁에 있으면 휘말린다', () => {
    const { m, sim } = planted();
    run(m, sim, BOMB.plant + 0.2);
    m.fuse = 0.05;
    const log: StealthEvent[] = run(m, sim, 0.2);
    expect(log.some((e) => e.t === 'blown')).toBe(true);
    expect(sim.player.alive).toBe(false);
    expect(m.judge(sim)).toBe('enemy');
  });
  it('터뜨리고 빠져나가면 이긴다', () => {
    const { m, sim } = planted();
    m.arm();
    put(sim, CAMP.exit.x, CAMP.exit.z);
    run(m, sim, 0.1);
    expect(m.phase).toBe('armed');
    m.blow(sim);
    run(m, sim, 0.1);
    expect(m.phase).toBe('done');
    run(m, sim, BOMB.outro + 0.1);
    expect(m.judge(sim)).toBe('ally');
  });
  it('들킨 채 시간을 끌면 봉쇄되어 진다', () => {
    const { m, sim } = infil();
    m.watch.sound(sim);
    m.lockdown = 0.1;
    const log = run(m, sim, 0.3);
    expect(log).toContainEqual({ t: 'fail', why: 'lockdown' });
  });
  it('탄약고와 탈출 지점까지 걸어갈 길이 있다', () => {
    const { m } = infil();
    for (const [a, b] of [[CAMP.start, m.at], [m.at, CAMP.exit]] as const) expect(navs.camp.path(navs.camp.nearest({ ...a, y: 0 }), navs.camp.nearest({ ...b, y: 0 })).length).toBeGreaterThan(4);
  });
});

/** 발사대가 트여 보이는 자리에 선다 */
function stand(m: TelMission, sim: Sim, d = 26): void {
  for (let a = 0; a < 6.28; a += 0.1) {
    put(sim, m.at.x + Math.cos(a) * d, m.at.z + Math.sin(a) * d);
    if (Math.abs(sim.player.x) < 78 && Math.abs(sim.player.z) < 54 && m.clear(sim)) return look(m, sim);
  }
  throw new Error('트인 자리가 없다');
}
function look(m: TelMission, sim: Sim): void {
  const p = sim.player;
  const e = sim.eye(p);
  p.yaw = Math.atan2(p.x - m.at.x, p.z - m.at.z);
  p.pitch = Math.atan2(m.at.y - e.y, Math.hypot(m.at.x - p.x, m.at.z - p.z));
}
describe('이동식 발사대 정찰 · 화력 유도', () => {
  const found = (): { m: TelMission; sim: Sim } => {
    const s = scout();
    s.m.watch.guards.forEach((g) => (g.who.alive = false));
    stand(s.m, s.sim);
    run(s.m, s.sim, TEL.spot + 0.1);
    return s;
  };
  it('길은 닫힌 고리이고 숨는 자리는 셋이다', () => {
    expect(TEL_STOPS).toHaveLength(3);
    const [a, b] = [telAt(0), telAt(TEL_LOOP)];
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeLessThan(0.01);
    expect([a.x, a.z]).toEqual([...TEL_ROAD[0]!]);
  });
  it('길 위에는 나무도 구조물도 없다', () => {
    for (let s = 0; s < TEL_LOOP; s += 0.5) {
      const { x, z } = telAt(s);
      expect(launch.solids.find((q) => q.y0 < 2 && q.y1 < 39 && x > q.x0 - 1.4 && x < q.x1 + 1.4 && z > q.z0 - 1.4 && z < q.z1 + 1.4), `${x.toFixed(0)} ${z.toFixed(0)}`).toBeUndefined();
    }
  });
  it('보이는 곳에서 바라보면 찾고, 등지면 찾지 못한다', () => {
    const { m, sim } = scout();
    stand(m, sim);
    sim.player.yaw += Math.PI;
    run(m, sim, 2);
    expect(m.phase).toBe('search');
    look(m, sim);
    expect(run(m, sim, TEL.spot + 0.1).some((e) => e.t === 'found')).toBe(true);
    expect(m.phase).toBe('mark');
  });
  it('숨는 시간이 끝나면 다음 자리로 옮긴다', () => {
    const { m, sim } = scout();
    const from = m.at;
    m.hideT = 0.1;
    const log: TelEvent[] = run(m, sim, 30);
    expect(log.filter((e) => e.t === 'moving').map((e) => (e.t === 'moving' ? e.on : null))).toEqual([true, false]);
    expect(Math.hypot(m.at.x - from.x, m.at.z - from.z)).toBeGreaterThan(20);
    expect(m.run % TEL_LOOP).toBeCloseTo(TEL_STOPS[1]!, 1);
  });
  it('레이저를 대고 있어야 잠기고, 비껴가면 풀린다', () => {
    const { m, sim } = found();
    run(m, sim, 1);
    expect(m.lock).toBe(0);
    m.holding = true;
    run(m, sim, 1);
    expect([m.lasing, m.lock > 0.25]).toEqual([true, true]);
    const { lock } = m;
    sim.player.yaw += 0.6;
    run(m, sim, 0.5);
    expect([m.lasing, m.lock < lock]).toEqual([false, true]);
  });
  it('끝까지 비추면 항공기가 와서 부순다', () => {
    const { m, sim } = found();
    m.holding = true;
    const log = run(m, sim, TEL.lock + TEL.inbound + TEL.drop + 0.5, () => look(m, sim));
    expect(log.map((e) => e.t).filter((t) => t !== 'moving')).toEqual(['lock', 'inbound', 'drop', 'hit']);
    expect([m.destroyed, m.phase]).toEqual([true, 'exfil']);
  });
  it('오는 동안 놓치면 공습이 취소되고, 세 번이면 진다', () => {
    const { m, sim } = found();
    let aborts = 0;
    for (let i = 0; i < TEL.sorties; i++) {
      m.holding = true;
      run(m, sim, TEL.lock + 0.2, () => look(m, sim));
      expect(m.phase).toBe('inbound');
      m.holding = false;
      aborts += run(m, sim, 1 / TEL.slip + 0.3, () => look(m, sim)).filter((e) => e.t === 'abort').length;
    }
    expect(aborts).toBe(3);
    expect(m.phase).toBe('failed');
  });
  it('시간이 다 되면 발사관이 서고 특수탄두가 발사돼 진다', () => {
    const { m, sim } = scout();
    m.countdown = TEL.erect / 2;
    expect(m.erect).toBeCloseTo(0.5);
    m.countdown = 0.05;
    const log = run(m, sim, 0.2);
    expect(log.map((e) => e.t)).toEqual(['launch', 'fail']);
  });
  it('부순 뒤 빠져나가면 이긴다', () => {
    const { m, sim } = scout();
    m.strike();
    put(sim, LAUNCH.exit.x, LAUNCH.exit.z);
    run(m, sim, 0.1);
    expect(m.phase).toBe('done');
    run(m, sim, TEL.outro + 0.1);
    expect(m.judge(sim)).toBe('ally');
  });
  it('발사대는 총알과 몸을 막는 단단한 상자다', () => {
    const { m, sim } = scout();
    expect(sim.solids).toContain(m.solid);
    const at: Vec3 = m.at;
    expect(at.x > m.solid.x0 && at.x < m.solid.x1 && at.z > m.solid.z0 && at.z < m.solid.z1).toBe(true);
    put(sim, m.solid.x0 - 1.5, at.z);
    sim.player.hp = 1e6;
    for (let i = 0; i < 60; i++) sim.step(DT, { ...idleInput(), yaw: -Math.PI / 2, mz: 1 });
    expect(sim.player.x).toBeLessThan(m.solid.x0);
  });
});
