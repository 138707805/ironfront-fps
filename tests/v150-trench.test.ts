import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../src/core/math';
import { idleInput, makeNav, Sim } from '../src/core/sim';
import { coverAt, REACTIONS, runnerAt, SPOTS, TANK, tankAt, TRENCH, TrenchMission, turretAt, type Reaction, type TrenchEvent } from '../src/core/trench';
import { buildTrench, CUTS, DEPTH, DUGOUTS, inTrench, LINE, slabs, STEPS, underRoof } from '../src/core/trenchmap';

const layout = buildTrench();
const nav = makeNav(layout);
const DT = 1 / 30;
function field(seed = 5): { m: TrenchMission; sim: Sim } {
  const m = new TrenchMission(seed);
  const sim = new Sim(layout, nav, 7, false, undefined, 0, m);
  m.setup(sim);
  sim.player.spawnAt = -99;
  return { m, sim };
}
/** 규칙만 돌린다. 플레이어는 그 자리에 선다. */
function run(m: TrenchMission, sim: Sim, sec: number): TrenchEvent[] {
  const log: TrenchEvent[] = [];
  for (let t = 0; t < sec; t += DT) {
    m.step(sim, DT);
    log.push(...m.events.splice(0));
  }
  return log;
}
const put = (sim: Sim, x: number, y: number, z: number): void => void Object.assign(sim.player, { x, y, z });

describe('참호의 땅', () => {
  it('꺾이는 곳이 열여섯이라 한 칸도 끝까지 곧지 않다', () => {
    expect(LINE.length - 2).toBe(16);
    for (let i = 1; i < LINE.length; i++) expect(Math.hypot(LINE[i]![0] - LINE[i - 1]![0], LINE[i]![1] - LINE[i - 1]![1])).toBeLessThanOrEqual(20);
  });
  it('흙판은 참호를 비우고 나머지를 빈틈없이 덮는다', () => {
    const rects = slabs(CUTS);
    const rng = mulberry32(3);
    for (let i = 0; i < 4000; i++) {
      const [x, z] = [(rng() * 2 - 1) * 79.9, (rng() * 2 - 1) * 55.9];
      expect(rects.filter((r) => x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1).length, `${x} ${z}`).toBe(inTrench(x, z) ? 0 : 1);
    }
  });
  it('엄폐호 여덟 곳은 모두 참호와 이어지고 천장이 있다', () => {
    expect(DUGOUTS).toHaveLength(8);
    for (const d of DUGOUTS) {
      const [x, z] = [(d.x0 + d.x1) / 2, (d.z0 + d.z1) / 2];
      expect(layout.solids.some((s) => s.y0 > 1.9 && s.y1 < 3 && x > s.x0 && x < s.x1 && z > s.z0 && z < s.z1), d.id).toBe(true);
      expect(CUTS.some((c) => !DUGOUTS.includes(c as never) && c.x0 < d.x1 && c.x1 > d.x0 && c.z0 < d.z1 && c.z1 > d.z0), d.id).toBe(true);
    }
  });
  it('시작점에서 마지막 엄폐호까지 참호만 따라 걸어갈 수 있다', () => {
    const { m, sim } = field();
    const way = [...LINE.slice(1, -1), [61, 0], [61, 3]] as (readonly [number, number])[];
    const p = sim.player;
    let i = 0;
    for (let t = 0; t < 120 && i < way.length; t += DT) {
      const [x, z] = way[i]!;
      if (Math.hypot(x - p.x, z - p.z) < 0.5) i++;
      p.hp = 100;
      sim.step(DT, { ...idleInput(), yaw: Math.atan2(p.x - x, p.z - z), mz: 1, sprint: true });
      expect(p.y, `${p.x.toFixed(1)} ${p.z.toFixed(1)}`).toBeLessThan(0.9);
    }
    expect(i).toBe(way.length);
    expect(m.seen.size).toBeGreaterThan(0);
  });
  it('사격 발판에 서면 눈이 들판 위로 나온다', () => {
    for (const s of STEPS) expect(inTrench((s.x0 + s.x1) / 2, (s.z0 + s.z1) / 2)).toBe(true);
    expect(0.45 + 1.62).toBeGreaterThan(DEPTH + 0.4);
  });
});

describe('엄폐 상태', () => {
  it('들판은 노출, 참호는 참호, 덮개 아래는 덮개 밑이다', () => {
    expect(coverAt({ x: -60, y: DEPTH, z: -10 })).toBe('open');
    expect(coverAt({ x: -60, y: 0, z: 0 })).toBe('trench');
    expect(coverAt({ x: -61, y: 0, z: 3.5 })).toBe('roof');
  });
  it('엄폐호 지붕 위에 올라서면 노출이다', () => {
    expect(underRoof(-61, 3.5)).toBe(true);
    expect(coverAt({ x: -61, y: 2.64, z: 3.5 })).toBe('open');
  });
  it('직격은 노출일 때 크고, 참호에서 숙이면 작고, 덮개 밑이면 없다', () => {
    const hurt = (x: number, y: number, z: number, crouch = false): number => {
      const { m, sim } = field();
      put(sim, x, y, z);
      sim.player.crouch = crouch;
      m.strike(sim, { x, y: y + 0.6, z });
      return 100 - sim.player.hp;
    };
    const [open, trench, low, roof] = [hurt(-60, DEPTH, -10), hurt(-60, 0, 0), hurt(-60, 0, 0, true), hurt(-61, 0, 3.5)];
    expect(open).toBeGreaterThan(70);
    expect(trench).toBeGreaterThan(low);
    expect(low).toBeGreaterThan(0);
    expect(roof).toBe(0);
  });
});

describe('드론의 네 가지 반응', () => {
  it.each(REACTIONS)('%s 장면은 몇 번을 돌려도 똑같다', (kind) => {
    const once = (): string => {
      const { m, sim } = field(9);
      put(sim, -61, 0, 3.5);
      m.play(kind);
      return JSON.stringify(run(m, sim, 7).filter((e) => e.t !== 'hunter'));
    };
    expect(once()).toBe(once());
  });
  const play = (kind: Reaction): { m: TrenchMission; log: TrenchEvent[] } => {
    const { m, sim } = field();
    put(sim, -61, 0, 3.5);
    m.play(kind);
    return { m, log: run(m, sim, SPOTS[kind].sec + 0.5) };
  };
  it('① 도망: 두 병사가 들판에서 달려 참호를 지나 엄폐호로 들어간다', () => {
    const [from, to] = [runnerAt(0, 0), runnerAt(0, 6)];
    expect(coverAt(from)).toBe('open');
    expect(coverAt(to)).toBe('roof');
    expect(runnerAt(0, 1).moving).toBe(true);
    expect(to.moving).toBe(false);
    const { m, log } = play('flee');
    expect(m.count.fled).toBe(2);
    expect(log.some((e) => e.t === 'blast')).toBe(true);
  });
  it('① 도망: 달리는 동안 순간이동하지 않는다', () => {
    for (const i of [0, 1]) for (let t = 0; t < 6; t += DT) {
      const [a, b] = [runnerAt(i, t), runnerAt(i, t + DT)];
      expect(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z)).toBeLessThan(0.75);
    }
  });
  it('② 소총 요격: 예광탄을 쏟아부은 끝에 드론이 떨어진다', () => {
    const { m, log } = play('rifle');
    expect(log.filter((e) => e.t === 'shot').length).toBeGreaterThan(15);
    expect([m.count.shotDown, m.downed]).toEqual([1, 1]);
    expect(log.findIndex((e) => e.t === 'down')).toBeGreaterThan(log.findIndex((e) => e.t === 'shot'));
  });
  it('③ 전파총: 빔이 켜지고, 비틀거리다, 떨어지고, 빔이 꺼진다', () => {
    const { m, sim } = field();
    put(sim, -61, 0, 3.5);
    m.play('jammer');
    run(m, sim, 4);
    expect(m.jamming).toBe(true);
    const d = m.drones.find((q) => q.role === 'jammer')!;
    expect(d.mode).toBe('jam');
    expect(d.wobble).toBeGreaterThan(0.4);
    const log = run(m, sim, 4.5);
    expect(m.jamming).toBe(false);
    expect(m.count.jammed).toBe(1);
    expect(log.map((e) => e.t)).toEqual(expect.arrayContaining(['down', 'jam', 'blast']));
  });
  it('④ 전차 피폭: 멈춘 전차가 위에서 맞고 뒤이어 유폭한다', () => {
    const { m, log } = play('tank');
    expect(m.count.tankHits).toBe(1);
    const [hit, cook] = [log.findIndex((e) => e.t === 'blast' && e.big), log.findIndex((e) => e.t === 'cook')];
    expect(hit).toBeGreaterThanOrEqual(0);
    expect(cook).toBeGreaterThan(hit);
    expect(m.burning).toBeGreaterThan(4);
    expect(tankAt(0).x).toBe(TANK.from);
    expect(tankAt(20)).toEqual({ x: TANK.to, z: TANK.z, speed: 0 });
  });
  it('④ 유폭하면 포탑이 솟았다 차체 옆 땅에 거꾸로 떨어진다', () => {
    expect(turretAt(-1).y).toBe(0);
    expect(turretAt(0.8).y).toBeGreaterThan(3);
    expect(turretAt(9)).toEqual(turretAt(3));
    expect(turretAt(9).y).toBeLessThan(0);
    expect(turretAt(9).x).toBeGreaterThan(3);
  });
  it('본 장면은 끝난 뒤에도 잔해가 남고, 다시 부르면 되감긴다', () => {
    const { m } = play('tank');
    const { t } = m.scenes.get('tank')!;
    expect([m.scenes.get('tank')!.over, m.seen.has('tank')]).toEqual([true, true]);
    m.play('tank');
    expect(m.scenes.get('tank')!.t).toBeLessThan(t);
    expect(m.running).toBe('tank');
  });
});

describe('나를 노리는 드론', () => {
  it('한곳에 서 있으면 덮개 밑에서는 살고, 들판에서는 쓰러진다', () => {
    const last = (x: number, y: number, z: number): boolean => {
      const { m, sim } = field();
      put(sim, x, y, z);
      run(m, sim, 60);
      return sim.player.alive;
    };
    expect(last(-61, 0, 3.5)).toBe(true);
    expect(last(-60, DEPTH, -10)).toBe(false);
  });
  it('노출되면 더 자주 온다', () => {
    const count = (x: number, y: number, z: number): number => {
      const { m, sim } = field();
      put(sim, x, y, z);
      sim.player.hp = 1e6;
      return run(m, sim, 50).filter((e) => e.t === 'hunter').length;
    };
    expect(count(-60, DEPTH, -10)).toBeGreaterThan(count(-61, 0, 3.5));
  });
  it('쏘아 맞히면 떨어뜨릴 수 있다', () => {
    const { m, sim } = field();
    const p = sim.player;
    const d = m.hunt(p);
    let got = false;
    for (let t = 0; t < 12 && !got; t += DT) {
      const eye = sim.eye(p);
      const [dx, dy, dz] = [d.x - eye.x, d.y - eye.y, d.z - eye.z];
      sim.step(DT, { ...idleInput(), yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)), fire: Math.hypot(dx, dz) < 40, ads: true });
      p.hp = 100;
      got = m.count.player > 0;
    }
    expect(got).toBe(true);
  });
  it('떨어진 드론은 치워져 쌓이지 않는다', () => {
    const { m, sim } = field();
    sim.player.hp = 1e9;
    run(m, sim, 200);
    expect(m.spawned).toBeGreaterThan(8);
    expect(m.drones.length).toBeLessThanOrEqual(TRENCH.hunt.max);
  });
});

describe('참호전의 끝', () => {
  it('네 반응을 다 보고 마지막 엄폐호에 닿으면 이긴다', () => {
    const { m, sim } = field();
    put(sim, 61, 0, 3.5);
    run(m, sim, 1);
    expect(m.done).toBe(false);
    for (const r of REACTIONS) m.seen.add(r);
    run(m, sim, 0.1);
    expect(m.done).toBe(true);
    expect(m.judge(sim)).toBeNull();
    run(m, sim, TRENCH.outro + 0.1);
    expect(m.judge(sim)).toBe('ally');
  });
  it('쓰러지면 진다', () => {
    const { m, sim } = field();
    sim.player.alive = false;
    const log = run(m, sim, 0.1);
    expect(m.judge(sim)).toBe('enemy');
    expect(log.some((e) => e.t === 'fail')).toBe(true);
  });
});
