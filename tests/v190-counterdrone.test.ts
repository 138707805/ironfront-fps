import { describe, expect, it } from 'vitest';
import { AntitankMission, buildCrossroads, makeVehicle, type AtkEvent, type Vehicle } from '../src/core/antitank';
import { AttackDrone, DRONE } from '../src/core/atdrone';
import { DroneGuard, ESCORT, GUARD, wearOf, WEAR_TEXT, type GuardEvent } from '../src/core/counterdrone';
import { gap } from '../src/core/flight';
import { mulberry32, yawTo } from '../src/core/math';
import { idleInput, makeNav, Sim } from '../src/core/sim';
import audio from '../src/audio.ts?raw';
import front from '../src/missions/antitank.ts?raw';

type Plan = 'dive' | 'hover' | 'far';
const column = (kinds: readonly ('car' | 'tank')[], x = 60): Vehicle[] => kinds.map((k, i) => Object.assign(makeVehicle(i, k, 'north'), { x: x + i * 11, z: 5, heading: Math.PI / 2 }));
interface Run {
  end: string;
  t: number;
  g: DroneGuard;
  q: AttackDrone;
  ev: GuardEvent[];
}
const sortie = (seed: number, plan: Plan, kinds: readonly ('car' | 'tank')[] = ['car', 'car'], sight = 1): Run => {
  const g = new DroneGuard(mulberry32(seed));
  const q = new AttackDrone();
  const vs = column(kinds);
  const ev: GuardEvent[] = [];
  q.launch({ x: -39, y: 1.6, z: 7 }, yawTo(1, 0));
  let [t, end] = [0, 'flying'];
  for (; t < 26; t += 1 / 60) {
    const v = vs[0]!;
    const far = Math.hypot(v.x - q.x, v.z - q.z);
    q.yaw = yawTo(v.x - q.x, v.z - q.z);
    if (q.phase === 'fly') q.pitch = q.y < 14 ? 0.25 : -0.02;
    const near = { dive: 60, hover: 40, far: 108 }[plan];
    if (plan === 'dive' && far < near && q.phase === 'fly') q.dive(v);
    g.step(1 / 60, q, vs, [], () => sight);
    ev.push(...g.events.splice(0));
    if (!q.active) {
      end = 'down';
      break;
    }
    const e = q.step(1 / 60, { mx: 0, mz: far > near ? 1 : 0, sprint: true }, vs, []);
    if (e) {
      end = e.t;
      break;
    }
  }
  return { end, t, g, q, ev };
};

describe('대드론 사수', () => {
  it('차마다 소총 셋과 해치의 기관총 하나가 붙는다', () => {
    const g = new DroneGuard(mulberry32(1));
    const vs = column(['car', 'tank']);
    g.step(1 / 60, new AttackDrone(), vs, []);
    expect(g.shooters.map((s) => s.kind)).toEqual(['rifle', 'rifle', 'rifle', 'gun', 'rifle', 'rifle', 'rifle', 'gun']);
    expect(ESCORT).toHaveLength(3);
  });
  it('보병은 차 곁을 함께 걷고, 승무원은 해치 위에 선다', () => {
    const g = new DroneGuard(mulberry32(1));
    const [v] = column(['tank']);
    for (let i = 0; i < 300; i++) {
      v!.x -= 0.06;
      v!.speed = 3.6;
      g.step(1 / 60, new AttackDrone(), [v!], []);
    }
    for (const s of g.shooters) expect(Math.hypot(s.x - v!.x, s.z - v!.z), s.kind).toBeLessThan(6);
    expect(g.shooters.at(-1)!.y).toBeGreaterThan(2);
  });
  it('드론이 떠 있지 않으면 쏘지 않는다', () => {
    const g = new DroneGuard(mulberry32(1));
    for (let i = 0; i < 600; i++) g.step(1 / 60, new AttackDrone(), column(['car']), []);
    expect([g.shots, g.firing]).toEqual([0, 0]);
  });
  it('사거리 밖에서 맴도는 드론은 건드리지 못한다', () => {
    const { g, end } = sortie(2, 'far');
    expect([end, g.shots, g.hp]).toEqual(['flying', 0, GUARD.hp]);
  });
  it('가까이에서 맴돌면 몇 초 만에 떨어진다', () => {
    for (let s = 1; s <= 12; s++) {
      const r = sortie(s, 'hover');
      expect(r.end, `${s}`).toBe('down');
      expect(r.g.downs).toBe(1);
      expect(r.t).toBeGreaterThan(2.5);
    }
  });
  it('서둘러 다가가 멀리서 내리꽂으면 대개 뚫고 들어간다', () => {
    const ends = Array.from({ length: 40 }, (_, s) => sortie(s + 1, 'dive').end);
    expect(ends.filter((e) => e === 'hit').length).toBeGreaterThanOrEqual(34);
    // 그래도 상처 없이 들어가지는 못한다
    expect(sortie(3, 'dive').g.hits).toBeGreaterThan(0);
  });
  it('모든 탄은 쏜 사람의 총구에서, 드론 쪽으로 나간다', () => {
    const { ev, g } = sortie(4, 'hover');
    const shots = ev.filter((e) => e.t === 'shot');
    expect(shots.length).toBe(g.shots);
    expect(shots.length).toBeGreaterThan(20);
    for (const e of shots) if (e.t === 'shot') {
      expect(Math.hypot(e.from.x - e.by.of.x, e.from.z - e.by.of.z)).toBeLessThan(7);
      expect(e.from.y).toBeGreaterThan(1);
      expect(gap(e.from, e.to)).toBeGreaterThan(20);
    }
  });
  it('알아채고 총을 드는 동안은 쏘지 않으며, 알림은 띄울 때마다 한 번이다', () => {
    const { ev } = sortie(5, 'hover');
    expect(ev.filter((e) => e.t === 'alert')).toHaveLength(1);
    expect(ev.findIndex((e) => e.t === 'alert')).toBeLessThan(ev.findIndex((e) => e.t === 'shot'));
  });
  it('연막이 시야를 줄이면 쏘지 못한다', () => {
    const { g, end } = sortie(4, 'hover', ['car', 'car'], 0.2);
    expect([g.shots, end]).toEqual([0, 'flying']);
  });
  it('벽 뒤에서는 드론이 보이지 않는다', () => {
    const g = new DroneGuard(mulberry32(1));
    const q = new AttackDrone();
    Object.assign(q, { phase: 'fly', x: 30, y: 6, z: 5 });
    const wall = [{ x0: 44, x1: 46, y0: 0, y1: 30, z0: -40, z1: 50, mat: 'concrete' as const }];
    for (let i = 0; i < 240; i++) g.step(1 / 60, q, column(['car']), wall as never);
    expect(g.shots).toBe(0);
  });
  it('차가 부서지면 곁의 사수도 쓰러져 쏘지 않는다', () => {
    const g = new DroneGuard(mulberry32(1));
    const q = new AttackDrone();
    Object.assign(q, { phase: 'fly', x: 40, y: 8, z: 5 });
    const vs = column(['car']);
    g.step(1 / 60, q, vs, []);
    vs[0]!.alive = false;
    for (let i = 0; i < 240; i++) g.step(1 / 60, q, vs, []);
    expect([g.alive.length, g.shots]).toEqual([0, 0]);
  });
});

describe('드론의 상처', () => {
  it('깎인 만큼 정상 → 파손 → 반파 → 격추로 넘어간다', () => {
    expect([100, 66, 65, 33, 32, 1, 0].map(wearOf)).toEqual(['ok', 'ok', 'smoke', 'smoke', 'cripple', 'cripple', 'down']);
    expect(Object.values(WEAR_TEXT)).toEqual(['정상', '파손', '반파', '격추']);
  });
  it('반파된 드론은 스스로 가라앉는다', () => {
    const g = new DroneGuard(mulberry32(1));
    const q = new AttackDrone();
    Object.assign(q, { phase: 'fly', x: -200, y: 20, z: 0 });
    g.step(1 / 60, q, [], []);
    g.hurt(q, 75);
    for (let i = 0; i < 60; i++) g.step(1 / 60, q, [], []);
    expect(q.y).toBeCloseTo(20 - GUARD.sink, 1);
  });
  it('다시 띄운 드론은 성하다', () => {
    const g = new DroneGuard(mulberry32(1));
    const q = new AttackDrone();
    q.launch({ x: -200, y: 1, z: 0 }, 0);
    g.step(1 / 60, q, [], []);
    g.hurt(q, 999);
    expect([q.active, g.wear, g.downs]).toEqual([false, 'down', 1]);
    q.launch({ x: -200, y: 1, z: 0 }, 0);
    g.step(1 / 60, q, [], []);
    expect([q.active, g.hp]).toEqual([true, GUARD.hp]);
  });
});

const map = buildCrossroads();
const nav = makeNav(map);
const battle = (guarded: boolean): { sim: Sim; m: AntitankMission } => {
  const m = new AntitankMission();
  const sim = new Sim(map, nav, 5, false, undefined, 0, m);
  if (guarded) m.guard = new DroneGuard(mulberry32(3));
  m.setup(sim);
  return { sim, m };
};
const tick = (sim: Sim, m: AntitankMission, sec: number): AtkEvent[] => {
  const out: AtkEvent[] = [];
  for (let i = 0; i < sec * 60; i++) {
    sim.step(1 / 60, { ...idleInput(), yaw: sim.player.yaw, pitch: 0 });
    out.push(...m.events.splice(0));
  }
  return out;
};
describe('장갑 저지 속의 대드론 사격', () => {
  it('붙이지 않으면 예전 그대로 아무도 드론을 쏘지 않는다', () => {
    const { sim, m } = battle(false);
    m.rouse(sim);
    m.launch(sim);
    expect(m.guard).toBeNull();
    expect(tick(sim, m, 3).some((e) => e.t === 'guard')).toBe(false);
  });
  it('격추되면 남은 드론 하나를 다시 띄울 수 있고, 다 쓰면 띄우지 못한다', () => {
    const { sim, m } = battle(true);
    m.rouse(sim);
    for (let left = DRONE.count - 1; left >= 0; left--) {
      expect(m.launch(sim)).toBe(true);
      expect(m.drone.count).toBe(left);
      tick(sim, m, 0.1);
      m.guard!.hurt(m.drone, 999);
      expect(m.drone.active).toBe(false);
      expect(tick(sim, m, 0.1).some((e) => e.t === 'guard' && e.e.t === 'wear' && e.e.wear === 'down')).toBe(true);
    }
    expect(m.launch(sim)).toBe(false);
  });
  it('미션이 사수를 붙이고, 가짜 요격 예광탄은 사라졌다', () => {
    expect(front).toContain('guard = new DroneGuard(');
    expect(front).not.toContain('맞지는 않는 연출');
    for (const s of ['smallArms(', 'droneTick(', 'droneFall(']) expect(audio).toContain(`\n  ${s}`);
  });
});
