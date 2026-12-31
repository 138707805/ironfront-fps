import { beforeEach, describe, expect, it } from 'vitest';
import { mulberry32 } from '../src/core/math';
import { MountainStealth } from '../src/core/mountain';
import { buildMountain, massif } from '../src/core/mountmap';
import { IDLE_MOTION, PLANT, PLANT_NAME, PLANT_ORDER, plantMotion, plantSteps, tied } from '../src/core/plantmotion';
import { idleInput, makeNav, Sim, type Soldier } from '../src/core/sim';
import { blocked } from '../src/core/solids';
import { Bodies, BODY, C4, LURE, Lures, MARK, Scout, SCOUT, sighted, THERMAL, Thermal, Trigger, type BodyEvent } from '../src/core/tactics';

const DT = 1 / 30;
const land = massif();
const layout = buildMountain();
const nav = makeNav(layout);
const field = () => {
  const m = new MountainStealth(land, layout.lamps, mulberry32(7));
  const sim = new Sim(layout, nav, 7, false, undefined, 0, m);
  m.setup(sim);
  sim.player.spawnAt = -99;
  const put = (x: number, z: number, yaw = 0): void => void Object.assign(sim.player, { x, y: land.height(x, z), z, yaw, pitch: 0 });
  return { m, sim, watch: m.watch, put };
};
const kill = (sim: Sim, who: Soldier): void => void Object.assign(who, { alive: false, hp: 0, diedAt: sim.time });

describe('폭약을 놓는 몸짓', () => {
  it.each([[0.01, 'kneel'], [0.15, 'kneel'], [0.17, 'place'], [0.41, 'place'], [0.43, 'wire'], [0.79, 'wire'], [0.81, 'arm'], [1, 'arm']] as const)('진행 %d에서는 %s 자세다', (p, phase) => expect(plantMotion(p, true, false).phase).toBe(phase));
  it('네 자세가 빈틈없이 이어진다', () => {
    expect(PLANT_ORDER.map((k) => PLANT.steps[k][0])).toEqual([0, ...PLANT_ORDER.slice(0, -1).map((k) => PLANT.steps[k][1])]);
    expect(PLANT.steps.arm[1]).toBe(1);
  });
  it.each([0.05, 0.3, 0.6, 0.9])('진행 %d에서는 무릎을 꿇고 있고 취약하다', (p) => expect(plantMotion(p, true, false)).toMatchObject({ kneeling: true, vulnerable: true, progress: p }));
  it('자세 안의 진행은 0에서 1로 오른다', () => {
    for (const k of PLANT_ORDER) {
      const [a, b] = PLANT.steps[k];
      expect(plantMotion(a + 1e-6, true, false).t).toBeCloseTo(0, 3);
      expect(plantMotion((a + b) / 2, true, false).t).toBeCloseTo(0.5, 3);
    }
  });
  it('몸은 무릎을 꿇는 동안 낮아져 그대로 머문다', () => {
    const at = [0, 0.04, 0.08, 0.12, 0.16, 0.5, 1].map((p) => plantMotion(p, true, false).sink);
    expect(at[0]).toBe(0);
    for (let i = 1; i < at.length; i++) expect(at[i]).toBeGreaterThanOrEqual(at[i - 1]!);
    expect(at.slice(4)).toEqual([1, 1, 1]);
  });
  it('손을 떼면 일어서되 진행은 남는다', () => expect(plantMotion(0.5, false, false)).toEqual({ ...IDLE_MOTION, progress: 0.5 }));
  it('다 놓으면 armed이고 더는 취약하지 않다', () => expect(plantMotion(1, false, true)).toMatchObject({ phase: 'armed', progress: 1, vulnerable: false, kneeling: false }));
  it('확인 등은 점등 자세부터 깜빡인다', () => {
    const lit = (p: number, armed = false): number => Array.from({ length: 60 }, (_, i) => +plantMotion(p, true, armed, i / 60).led).reduce((a, b) => a + b, 0);
    expect(lit(0.5)).toBe(0);
    expect(lit(0.9)).toBeGreaterThan(20);
    expect(lit(0.9)).toBeLessThan(40);
    expect(lit(1, true)).toBeGreaterThan(20);
  });
  it.each([[0.1, ['on', '', '', '']], [0.3, ['done', 'on', '', '']], [0.6, ['done', 'done', 'on', '']], [0.9, ['done', 'done', 'done', 'on']]] as const)('진행 %d의 네 칸', (p, want) => expect(plantSteps(plantMotion(p, true, false))).toEqual(want));
  it('다 놓으면 네 칸이 모두 찬다', () => expect(plantSteps(plantMotion(1, false, true))).toEqual(['done', 'done', 'done', 'done']));
  it.each([['kneel', '무릎'], ['place', '거치'], ['wire', '결선'], ['arm', '점등']] as const)('%s의 이름은 %s', (k, name) => expect(PLANT_NAME[k]).toBe(name));
  it.each(['sprint', 'dash', 'fire', 'ads', 'jump', 'reload', 'grenade', 'smoke', 'throw'] as const)('손이 묶이면 %s를 할 수 없다', (k) => {
    const i = { ...idleInput(), [k]: true };
    expect(tied(i)[k]).toBe(false);
  });
  it('걸음은 느려지고 무기는 바꾸지 못한다', () => {
    const out = tied({ ...idleInput(), mx: 1, mz: -1, weapon: 2, yaw: 1.2, pitch: -0.3 });
    expect([out.mx, out.mz, out.weapon, out.yaw, out.pitch]).toEqual([PLANT.creep, -PLANT.creep, -1, 1.2, -0.3]);
  });
  it('묶인 동안 누른 점프는 풀린 뒤에 되살아나지 않는다', () => {
    const i = { ...idleInput(), jump: true };
    tied(i);
    expect(i.jump).toBe(false);
  });
});

describe('열상', () => {
  it('켜 두면 전지가 닳고 끄면 되찬다', () => {
    const t = new Thermal();
    t.toggle();
    for (let i = 0; i < 10; i++) t.step(1);
    expect([t.on, t.battery]).toEqual([true, THERMAL.battery - 10]);
    t.toggle();
    for (let i = 0; i < 10; i++) t.step(1);
    expect(t.battery).toBeCloseTo(THERMAL.battery - 10 + 10 * THERMAL.charge, 6);
  });
  it('다 닳는 순간 한 번 알리고 꺼진다', () => {
    const t = new Thermal();
    t.toggle(true);
    const flat = Array.from({ length: 90 }, () => t.step(1));
    expect(flat.filter(Boolean)).toHaveLength(1);
    expect(t.on).toBe(false);
  });
  it('바닥난 직후에는 켜지지 않고, 조금 차면 켜진다', () => {
    const t = new Thermal();
    t.battery = 0;
    expect(t.toggle(true)).toBe(false);
    for (let i = 0; i < THERMAL.min / THERMAL.charge; i++) t.step(1);
    expect(t.toggle(true)).toBe(true);
  });
  it('가득 차면 더 차지 않는다', () => {
    const t = new Thermal();
    t.step(100);
    expect(t.battery).toBe(THERMAL.battery);
  });
  it('값을 주면 그대로, 비우면 뒤집는다', () => {
    const t = new Thermal();
    t.toggle(false);
    expect(t.on).toBe(false);
    t.toggle();
    expect(t.on).toBe(true);
    t.toggle(true);
    expect(t.on).toBe(true);
  });
});

describe('정찰 드론', () => {
  const from = { x: -40, y: land.height(-40, -4), z: -4 };
  const fly = (to: { x: number; z: number }) => {
    const s = new Scout();
    s.launch(from, to);
    const log: { x: number; y: number; z: number }[] = [];
    let back = 0;
    for (let t = 0; t < SCOUT.air + 1; t += DT) {
      if (s.step(DT, land)) back++;
      if (s.up) log.push({ ...s.at });
    }
    return { s, log, back };
  };
  it('손에서 떠올라 둘레를 돌고 손으로 돌아온다', () => {
    const { log, back } = fly({ x: -10, z: 0 });
    expect(back).toBe(1);
    for (const p of [log[0]!, log.at(-1)!]) expect(Math.hypot(p.x - from.x, p.z - from.z)).toBeLessThan(3);
    expect(Math.max(...log.map((p) => p.y - from.y))).toBeGreaterThan(SCOUT.high * 0.8);
  });
  it('땅에 부딪히지 않는다', () => {
    for (const to of [{ x: 10, z: 10 }, { x: 30, z: -30 }, { x: -60, z: 30 }]) for (const p of fly(to).log.slice(60, -90)) expect(p.y - land.height(p.x, p.z)).toBeGreaterThan(4);
  });
  it('멀리 보내도 닿는 데까지만 간다', () => {
    const { log } = fly({ x: 90, z: -4 });
    expect(Math.max(...log.map((p) => Math.hypot(p.x - from.x, p.z - from.z)))).toBeLessThan(SCOUT.ahead + SCOUT.ring + 1);
  });
  it('두 번 띄울 수 있고, 사이에는 충전한다', () => {
    const { s } = fly({ x: 0, z: 0 });
    expect([s.left, s.ready, s.launch(from, { x: 0, z: 0 })]).toEqual([SCOUT.flights - 1, false, false]);
    s.step(SCOUT.cool, land);
    expect(s.launch(from, { x: 0, z: 0 })).toBe(true);
    expect(s.launch(from, { x: 0, z: 0 })).toBe(false);
    for (let i = 0; i < 40; i++) s.step(1, land);
    expect([s.left, s.ready]).toEqual([0, false]);
  });
  it('아래로 지나는 것만 보고, 내려와 있으면 보지 못한다', () => {
    const s = new Scout();
    expect(s.sees(from)).toBe(false);
    s.launch(from, { x: 0, z: 0 });
    expect(s.sees({ x: s.at.x + SCOUT.see - 1, z: s.at.z })).toBe(true);
    expect(s.sees({ x: s.at.x + SCOUT.see + 1, z: s.at.z })).toBe(false);
  });
});

describe('돌 던지기', () => {
  it.each([[-1.2, LURE.range[0]], [-0.5, LURE.range[0]], [0.3, LURE.range[1]], [1.2, LURE.range[1]]] as const)('고개 %d에서 %dm를 던진다', (pitch, r) => expect(Lures.reach(pitch)).toBeCloseTo(r, 6));
  it('고개를 들수록 멀리 간다', () => expect(Lures.reach(0.1)).toBeGreaterThan(Lures.reach(-0.2)));
  it('포물선으로 날아가 땅에 떨어진다', () => {
    const l = new Lures();
    const from = { x: 0, y: land.height(0, 0) + 1.6, z: 0 };
    expect(l.toss(from, { x: 12, z: 4 }, land)).toBe(true);
    let bow = 0;
    let at = null;
    for (let t = 0; t < 2 && !at; t += DT) {
      at = l.step(DT);
      // 손과 떨어질 자리를 이은 곧은 줄보다 높이 난다
      if (l.flying) bow = Math.max(bow, l.flying.y - (from.y + ((land.height(12, 4) - from.y) * l.flying.x) / 12));
    }
    expect(at).toEqual({ x: 12, y: land.height(12, 4), z: 4 });
    expect(bow).toBeGreaterThan(2);
    expect(l.last).toEqual(at);
  });
  it('다섯 개뿐이다', () => {
    const l = new Lures();
    const thrown = Array.from({ length: LURE.stones + 3 }, () => {
      const ok = l.toss({ x: 0, y: 9, z: 0 }, { x: 5, z: 5 }, land);
      l.step(2);
      return ok;
    });
    expect(thrown.filter(Boolean)).toHaveLength(LURE.stones);
    expect([l.left, l.ready]).toEqual([0, false]);
  });
  it('앞의 돌이 날고 있으면 던지지 못한다', () => {
    const l = new Lures();
    l.toss({ x: 0, y: 9, z: 0 }, { x: 5, z: 5 }, land);
    expect(l.toss({ x: 0, y: 9, z: 0 }, { x: 5, z: 5 }, land)).toBe(false);
  });
});

describe('순찰이 소리에 끌린다', () => {
  let f: ReturnType<typeof field>;
  beforeEach(() => {
    f = field();
    f.put(-62, 30);
  });
  const walk = (sec: number): void => {
    for (let t = 0; t < sec; t += DT) {
      f.sim.time += DT;
      f.watch.step(f.sim, DT);
    }
  };
  it('들리는 거리 안의 보초만, 셋까지 끌린다', () => {
    const g = f.watch.guards[0]!.who;
    const near = f.watch.guards.filter((q) => Math.hypot(q.who.x - g.x, q.who.z - g.z) < LURE.hear).length;
    expect(f.watch.lure({ x: g.x + 3, z: g.z }, f.sim, LURE.hear, LURE.hold)).toBe(Math.min(3, near));
    expect(f.watch.lure({ x: -90, z: 60 }, f.sim, 5, LURE.hold)).toBe(0);
  });
  it('소리가 난 자리로 걸어갔다가 제 길로 돌아간다', () => {
    const g = f.watch.guards[0]!;
    const n = nav.nodes[nav.nearest({ x: g.who.x + 9, y: g.who.y, z: g.who.z + 6 })]!;
    expect(f.watch.lure(n, f.sim, 40, LURE.hold, 1)).toBeGreaterThan(0);
    const mine = f.watch.guards.find((q) => q.pull)!;
    let best = Infinity;
    for (let i = 0; i < 40; i++) {
      walk(0.5);
      best = Math.min(best, Math.hypot(mine.who.x - n.x, mine.who.z - n.z));
    }
    expect(best).toBeLessThan(3);
    walk(60);
    expect(mine.pull ?? null).toBeNull();
    // 제 순찰길의 어느 토막 가까이에 있다
    const gap = Math.min(...mine.route.map((a, i) => {
      const b = mine.route[(i + 1) % mine.route.length]!;
      const [vx, vz] = [b[0] - a[0], b[1] - a[1]];
      const k = Math.max(0, Math.min(1, ((mine.who.x - a[0]) * vx + (mine.who.z - a[1]) * vz) / (vx * vx + vz * vz || 1)));
      return Math.hypot(a[0] + vx * k - mine.who.x, a[1] + vz * k - mine.who.z);
    }));
    expect(gap).toBeLessThan(3);
  });
  it('들킨 뒤에는 통하지 않는다', () => {
    f.watch.alarm = true;
    const g = f.watch.guards[0]!.who;
    expect(f.watch.lure(g, f.sim, 40, LURE.hold)).toBe(0);
  });
  it('쓰러진 보초는 끌리지 않는다', () => {
    for (const { who } of f.watch.guards) kill(f.sim, who);
    expect(f.watch.lure(f.watch.guards[0]!.who, f.sim, 400, LURE.hold, 9)).toBe(0);
  });
});

describe('시체', () => {
  const night = () => {
    const f = field();
    const bodies = new Bodies();
    const g = f.watch.guards[0]!.who;
    kill(f.sim, g);
    // 나머지는 멀리 세워 둔다
    f.watch.guards.slice(1).forEach(({ who }) => Object.assign(who, { x: -80, z: -60, yaw: 0 }));
    f.put(g.x + 1, g.z);
    const run = (sec: number, drag = false): BodyEvent[] => {
      const out: BodyEvent[] = [];
      for (let t = 0; t < sec - 1e-6; t += DT) {
        f.sim.time += DT;
        out.push(...bodies.step(f.sim, f.watch, drag, DT));
      }
      return out;
    };
    return { ...f, bodies, g, run };
  };
  it('F를 누르고 있으면 숨긴다', () => {
    const n = night();
    expect(n.run(BODY.hide - 0.3, true)).toEqual([]);
    expect(n.bodies.hold).toBeGreaterThan(0.8);
    expect(n.run(0.5, true)).toEqual(['hidden']);
    expect(n.bodies.hidden).toBe(1);
  });
  it('손을 떼면 처음부터다', () => {
    const n = night();
    n.run(BODY.hide - 0.3, true);
    n.run(0.1);
    expect(n.bodies.hold).toBe(0);
    expect(n.run(0.5, true)).toEqual([]);
  });
  it('멀리서는 숨기지 못한다', () => {
    const n = night();
    n.put(n.g.x + BODY.reach + 2, n.g.z);
    expect(n.run(BODY.hide * 2, true)).toEqual([]);
  });
  it('숨긴 시체는 화면에서도 사라진다', () => {
    const n = night();
    n.run(BODY.hide + 0.2, true);
    expect(n.sim.time - n.g.diedAt).toBeGreaterThan(5);
  });
  it('남겨 둔 시체는 누워 있다', () => {
    const n = night();
    n.run(6);
    expect(n.sim.time - n.g.diedAt).toBeLessThan(3.4);
  });
  it('방치하면 동료가 확인하러 온다', () => {
    const n = night();
    expect(n.run(BODY.call - 1)).toEqual([]);
    expect(n.run(2)).toEqual(['called']);
  });
  it('눈에 띄면 경보가 울린다', () => {
    const n = night();
    const eye = n.watch.guards[1]!.who;
    Object.assign(eye, { x: n.g.x + 5, z: n.g.z, y: land.height(n.g.x + 5, n.g.z), yaw: Math.PI / 2 });
    expect(n.run(BODY.notice + 0.5)).toEqual(['found']);
    expect(n.watch.alarm).toBe(true);
  });
  it('등지고 있으면 보지 못한다', () => {
    const n = night();
    Object.assign(n.watch.guards[1]!.who, { x: n.g.x + 5, z: n.g.z, y: land.height(n.g.x + 5, n.g.z), yaw: -Math.PI / 2 });
    expect(n.run(BODY.notice + 0.5)).toEqual([]);
  });
  it('숨긴 시체는 아무도 찾지 못한다', () => {
    const n = night();
    n.run(BODY.hide + 0.2, true);
    Object.assign(n.watch.guards[1]!.who, { x: n.g.x + 3, z: n.g.z, y: land.height(n.g.x + 3, n.g.z), yaw: Math.PI / 2 });
    expect(n.run(BODY.call + 5)).toEqual([]);
    expect(n.watch.alarm).toBe(false);
  });
});

describe('기폭 방식', () => {
  it('30 → 45 → 60 → 원격 → 30으로 돈다', () => {
    const c = new Trigger();
    c.set(30);
    const seen = [c.label];
    for (let i = 0; i < 4; i++) {
      c.cycle();
      seen.push(c.label);
    }
    expect(seen).toEqual(['30초', '45초', '60초', '원격', '30초']);
  });
  it.each([[30, true], [45, true], [60, true], [10, false], [0, false]] as const)('%d초로 맞추기: %s', (d, ok) => expect(new Trigger().set(d)).toBe(ok));
  it('처음은 45초 지연이다', () => expect(new Trigger()).toMatchObject({ mode: 'delay', delay: 45 }));
  it('원격만 거리를 따진다', () => {
    const c = new Trigger();
    expect(c.reaches(500)).toBe(true);
    c.set('remote');
    expect([c.reaches(C4.range), c.reaches(C4.range + 1)]).toEqual([true, false]);
    c.set('delay');
    expect(c.reaches(500)).toBe(true);
  });
});

describe('표식', () => {
  /** 내려선 자리에서 막힘없이 보이는 쪽으로 d미터 떨어진 것 */
  const see = (d: number, ads: boolean, off = 0): boolean => {
    const f = field();
    f.put(-62, 30);
    const eye = f.sim.eye(f.sim.player);
    const at = Array.from({ length: 48 }, (_, i) => ({ x: eye.x + Math.cos(i * 0.131) * d, y: eye.y + 3, z: eye.z - Math.sin(i * 0.131) * d })).find((q) => !blocked(eye, q, f.sim.solids))!;
    Object.assign(f.sim.player, { yaw: Math.atan2(-(at.x - eye.x), -(at.z - eye.z)) + off, pitch: Math.atan2(at.y - eye.y, Math.hypot(at.x - eye.x, at.z - eye.z)) });
    return sighted(f.sim, at, ads);
  };
  it('코앞의 것은 겨누지 않아도 알아본다', () => expect(see(6, false)).toBe(true));
  it('등 뒤의 것은 알아보지 못한다', () => expect(see(6, false, Math.PI)).toBe(false));
  it('먼 것은 조준경으로만 알아본다', () => {
    const x = MARK.close + 3;
    expect([see(x, false), see(x, true)]).toEqual([false, true]);
  });
  it('겨눈 각을 벗어나면 알아보지 못한다', () => expect(see(MARK.close + 3, true, 0.3)).toBe(false));
  it('너무 멀면 조준경으로도 안 된다', () => expect(see(MARK.range + 5, true)).toBe(false));
});
