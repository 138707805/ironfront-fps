import { describe, expect, it } from 'vitest';
import { arc, Artillery, fireData, HOW } from '../src/core/artillery';
import { mulberry32, type Vec3 } from '../src/core/math';
import { MissileRaid, MSL, RACK } from '../src/core/missile';
import { AIR, BASE, Compound, SITES, type Strike, type StrikeEvent, type Threat } from '../src/core/strike';
import { buzz, SWARM, SwarmRaid } from '../src/core/swarm';

const DT = 1 / 30;
const site = (id: string): Vec3 => {
  const s = SITES.find((q) => q.id === id)!;
  return { x: s.x, y: 0, z: s.z };
};
/** 조건이 될 때까지 돌리고 그동안의 사건을 모은다 */
function run(s: Strike, until: () => boolean, max = 90, each: () => void = () => {}): StrikeEvent[] {
  const log: StrikeEvent[] = [];
  for (let t = 0; t < max && !until(); t += DT) {
    each();
    s.step(DT);
    log.push(...s.field.events.splice(0));
  }
  return log;
}
const threat = (over: Partial<Threat> = {}): Threat => ({ id: 1, x: 0, y: 60, z: -300, vx: 0, vy: 0, vz: 0, alive: true, seen: 1, lockable: true, ...over });

/** 관측자가 하는 대로: 한 발 쏘고, 오차만큼 되돌리고, 집중 사격한다 */
function gunner(seed: number, correct = true): Artillery {
  const a = new Artillery(mulberry32(seed));
  for (const id of ['fuel-1', 'ammo', 'command']) {
    a.aim = site(id);
    a.alt();
    if (correct && a.fire()) {
      run(a, () => a.phase === 'adjust' || a.over);
      const { right, over } = a.last ?? { right: 0, over: 0 };
      a.corr.right -= right;
      a.corr.over -= over;
    }
    a.act();
    run(a, () => a.phase === 'adjust' || a.over);
  }
  while (!a.over && a.act()) run(a, () => a.phase === 'adjust' || a.over);
  run(a, () => a.over, 3);
  return a;
}

describe('사격 제원', () => {
  it('포대보다 멀수록 거리가 길고, 오른쪽이면 방위가 커진다', () => {
    const [near, far] = [fireData({ x: 0, y: 0, z: -380 }), fireData({ x: 0, y: 0, z: -480 })];
    expect(far.range).toBeGreaterThan(near.range + 90);
    expect(fireData({ x: 60, y: 0, z: -430 }).bearing).toBeGreaterThan(fireData({ x: -60, y: 0, z: -430 }).bearing);
  });
  it('고각은 45도를 넘지 않고 가까울수록 높다', () => {
    const [a, b] = [fireData({ x: 0, y: 0, z: -330 }).elevation, fireData({ x: 0, y: 0, z: -530 }).elevation];
    expect(a).toBeGreaterThan(b);
    expect(a).toBeLessThan(60);
  });
  it('아치는 두 끝에서 땅에 닿고 가운데가 가장 높다', () => {
    const [a, b] = [{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -100 }];
    expect(arc(a, b, 300, 0).y).toBe(0);
    expect(arc(a, b, 300, 1).y).toBeCloseTo(0);
    expect(arc(a, b, 300, 0.5)).toEqual({ x: 0, y: 300, z: -50 });
  });
});

describe('1단계 곡사포 포격', () => {
  it('시험탄은 한 발이고, 날아가는 동안에는 다시 쏠 수 없다', () => {
    const a = new Artillery(mulberry32(1));
    expect(a.fire()).toBe(true);
    expect(a.phase).toBe('flight');
    expect(a.shells).toHaveLength(1);
    expect([a.fire(), a.act(), a.alt()]).toEqual([false, false, false]);
  });
  it('포탄은 화면 밖 포대에서 높은 아치를 그린다', () => {
    const a = new Artillery(mulberry32(2));
    a.fire();
    let top = 0;
    run(a, () => a.phase === 'adjust', 20, () => (top = Math.max(top, a.shells[0]?.y ?? 0)));
    expect(top).toBeGreaterThan(HOW.apex * 0.97);
    expect(HOW.battery.z).toBeGreaterThan(400);
  });
  it('첫 발은 표적을 크게 벗어나고 그 오차가 알려진다', () => {
    const a = new Artillery(mulberry32(3));
    a.aim = site('ammo');
    a.fire();
    const log = run(a, () => a.phase === 'adjust', 20);
    expect(log.some((e) => e.t === 'splash')).toBe(true);
    expect(Math.hypot(a.last!.right, a.last!.over)).toBeGreaterThan(25);
  });
  it('오차만큼 되돌리면 다음 시험탄은 표적 곁에 떨어진다', () => {
    const a = new Artillery(mulberry32(4));
    a.aim = site('ammo');
    a.fire();
    run(a, () => a.phase === 'adjust', 20);
    a.corr.right -= a.last!.right;
    a.corr.over -= a.last!.over;
    a.fire();
    run(a, () => a.phase === 'adjust', 20);
    expect(Math.hypot(a.last!.right, a.last!.over)).toBeLessThan(12);
  });
  it('보정 다이얼은 한도 안에서만 돈다', () => {
    const a = new Artillery(mulberry32(5));
    for (let i = 0; i < 600; i++) a.dial(1, -1, DT);
    expect(a.corr).toEqual({ right: HOW.limit, over: -HOW.limit });
  });
  it('집중 사격은 흩어진 탄착군과 그만큼의 구덩이를 남긴다', () => {
    const a = new Artillery(mulberry32(6));
    a.aim = { x: -10, y: 0, z: -500 };
    a.act();
    run(a, () => a.phase === 'adjust', 30);
    expect(a.fired).toBe(HOW.volley);
    const { craters } = a.field;
    expect(craters.length).toBeGreaterThanOrEqual(HOW.volley - 2);
    const xs = craters.map((c) => c.x);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(5);
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(70);
  });
  it('연료고가 터지면 옆 연료고까지 번진다', () => {
    const c = new Compound(mulberry32(7), ['fuel-1']);
    c.blast(site('fuel-1'), 10, 999);
    for (let i = 0; i < 60; i++) c.step(DT, []);
    expect(c.sites.find((s) => s.id === 'fuel-2')!.alive).toBe(false);
    expect(c.chains).toBeGreaterThan(0);
    expect(c.events.some((e) => e.t === 'site' && e.chain)).toBe(true);
  });
  it.each([11, 12, 13, 14, 15, 16])('보정하며 쏘면 이긴다 (시드 %i)', (seed) => {
    expect(gunner(seed).done).toBe(true);
  });
  it('보정 없이 쏘면 대부분 진다', () => {
    const lost = [21, 22, 23, 24, 25, 26, 27, 28].filter((s) => gunner(s, false).failed).length;
    expect(lost).toBeGreaterThanOrEqual(5);
  });
});

describe('적 방공망', () => {
  it('첫 폭발에 사이렌이 한 번 울린다', () => {
    const c = new Compound(mulberry32(1), ['command']);
    c.step(1, [threat()]);
    expect([c.siren, c.tracers]).toEqual([false, 0]);
    c.blast({ x: 0, y: 0, z: -430 }, 8, 1);
    c.blast({ x: 0, y: 0, z: -430 }, 8, 1);
    expect(c.siren).toBe(true);
    expect(c.events.filter((e) => e.t === 'siren')).toHaveLength(1);
  });
  it('사이렌 뒤에는 예광탄과 요격탄이 함께 올라온다', () => {
    const c = new Compound(mulberry32(2), ['command']);
    c.alarm();
    const t = threat({ seen: 0.01 });
    for (let i = 0; i < 40; i++) c.step(DT, [t]);
    expect(c.tracers).toBeGreaterThan(10);
    expect(c.samsFired).toBeGreaterThan(0);
    const kinds = new Set(c.events.map((e) => e.t));
    expect(kinds.has('tracer') && kinds.has('sam')).toBe(true);
  });
  it('요격탄은 낮은 표적을 노리지 못한다', () => {
    const c = new Compound(mulberry32(3), ['command']);
    c.alarm();
    for (let i = 0; i < 90; i++) c.step(DT, [threat({ y: AIR.sam.floor - 6, seen: 0 })]);
    expect(c.samsFired).toBe(0);
  });
  it('레이더를 부수면 요격탄이 뜸해진다', () => {
    const count = (kill: boolean): number => {
      const c = new Compound(mulberry32(4), ['command']);
      if (kill) c.blast(site('radar'), 5, 999);
      c.alarm();
      for (let i = 0; i < 600; i++) c.step(DT, [threat({ id: i, seen: 0, z: -200, y: 400 })]);
      return c.samsFired;
    };
    expect(count(true)).toBeLessThan(count(false) * 0.75);
  });
  it('구덩이는 한도까지만 남기고 수는 계속 센다', () => {
    const c = new Compound(mulberry32(5), ['command']);
    for (let i = 0; i < AIR.craters + 20; i++) c.blast({ x: i, y: 0, z: -600 }, 5, 0);
    expect(c.craters).toHaveLength(AIR.craters);
    expect(c.impacts).toBe(AIR.craters + 20);
  });
});

/** 표적을 차례로 지시한다. dodge: 요격탄이 붙으면 낮게 날고 흩어진다. */
function raider(seed: number, dodge: boolean): MissileRaid {
  const m = new MissileRaid(mulberry32(seed));
  let cool = 0;
  run(m, () => m.over, 240, () => {
    const goal = m.field.goals.find((s) => s.alive);
    if (goal) m.aim = { x: goal.x, y: 0, z: goal.z };
    cool -= DT;
    if (dodge && !m.low) m.act();
    if (dodge && m.chased !== null && m.missiles.some((q) => q.y > 60) && cool <= 0 && m.alt()) cool = 4;
    if (m.missiles.length < 2) m.fire();
  });
  return m;
}
describe('2단계 미사일 공습', () => {
  it('차례대로 순항과 탄도 미사일을 쏜다', () => {
    const m = new MissileRaid(mulberry32(1));
    expect(m.next).toBe('cruise');
    expect(m.fire()).toBe(true);
    expect(m.fire()).toBe(false);
    expect(m.left).toBe(RACK.length - 1);
    expect(new Set(RACK)).toEqual(new Set(['cruise', 'ballistic']));
  });
  it('순항 미사일은 저고도를 켜면 땅에 붙어 난다', () => {
    const fly = (low: boolean): number => {
      const m = new MissileRaid(mulberry32(2));
      if (low) m.act();
      m.fire();
      run(m, () => m.time > 3);
      return m.missiles[0]!.y;
    };
    expect(fly(false)).toBeGreaterThan(MSL.cruise.high * 0.8);
    expect(fly(true)).toBeLessThan(AIR.sam.floor);
  });
  it('탄도 미사일은 높이 솟았다 떨어진다', () => {
    const m = new MissileRaid(mulberry32(3));
    m.launched = 2;
    m.aim = site('command');
    m.fire();
    let top = 0;
    run(m, () => !m.missiles.length, 20, () => (top = Math.max(top, m.missiles[0]?.y ?? 0)));
    expect(top).toBeGreaterThan(300);
  });
  it('조준점을 옮기면 나는 중인 순항 미사일이 따라 꺾는다', () => {
    const m = new MissileRaid(mulberry32(4));
    m.aim = { x: 0, y: 0, z: -430 };
    m.fire();
    run(m, () => m.time > 2);
    const before = m.missiles[0]!.vx;
    m.aim = { x: 200, y: 0, z: -430 };
    run(m, () => m.time > 3);
    expect(m.missiles[0]!.vx).toBeGreaterThan(before + 5);
  });
  it('다가가면 사이렌이 울리고 요격탄이 떠 경보가 잡힌다', () => {
    const m = new MissileRaid(mulberry32(5));
    m.aim = site('radar');
    m.fire();
    let warned = false;
    run(m, () => !m.missiles.length, 20, () => (warned ||= m.chased !== null));
    expect(m.field.siren).toBe(true);
    expect(warned).toBe(true);
  });
  it('분산하면 기만체가 흩어지고 요격탄이 그쪽을 문다', () => {
    const m = new MissileRaid(mulberry32(6));
    expect(m.alt()).toBe(false);
    m.aim = site('radar');
    m.fire();
    run(m, () => m.chased !== null, 20);
    const id = m.missiles[0]!.id;
    const on = (): number => m.field.sams.filter((s) => s.target === id).length;
    const before = on();
    expect(m.alt()).toBe(true);
    expect(m.decoys).toHaveLength(MSL.split);
    expect(m.chaff).toBe(MSL.decoys - 1);
    expect(on()).toBeLessThanOrEqual(before);
  });
  it('피하며 쏘면 대부분 이기고, 그대로 밀어붙이면 자주 진다', () => {
    const seeds = Array.from({ length: 12 }, (_, i) => 31 + i);
    const wins = (dodge: boolean): number => seeds.filter((s) => raider(s, dodge).done).length;
    const [smart, plain] = [wins(true), wins(false)];
    expect(smart).toBeGreaterThanOrEqual(9);
    expect(plain).toBeLessThanOrEqual(smart - 4);
  });
});

/** 낮게 붙어 표적마다 떼어 보낸다 */
function pilot(seed: number, low: boolean): SwarmRaid {
  const s = new SwarmRaid(mulberry32(seed));
  run(s, () => s.over, 120, () => {
    const goal = s.field.goals.find((g) => g.alive);
    if (!goal) return;
    s.aim = { x: goal.x, y: 0, z: goal.z };
    s.steer(Math.atan2(s.lead.x - goal.x, s.lead.z - goal.z), low ? -1 : 1, DT);
    const d = Math.hypot(s.lead.x - goal.x, s.lead.z - goal.z);
    if (low && s.field.siren && d < 260) s.act();
    // 앞서 보낸 것이 닿을 때까지 기다린다
    if (d < 170 && !s.diving) s.fire();
  });
  return s;
}
describe('3단계 자폭 드론 편대', () => {
  it('스물네 대가 편대를 이뤄 낮게 들어온다', () => {
    const s = new SwarmRaid(mulberry32(1));
    expect(s.left).toBe(24);
    s.alt();
    run(s, () => s.time > 4);
    expect(s.flying.length).toBe(24);
    expect(Math.max(...s.flying.map((d) => d.y))).toBeLessThan(20);
  });
  it('기수를 돌리면 편대가 따라온다', () => {
    const s = new SwarmRaid(mulberry32(2));
    run(s, () => s.time > 3, 10, () => s.steer(0.8, 0, DT));
    expect(s.lead.x).toBeLessThan(-15);
    expect(s.flying.reduce((n, d) => n + d.x, 0) / s.flying.length).toBeLessThan(-8);
  });
  it('높이는 정해진 범위를 벗어나지 않는다', () => {
    const s = new SwarmRaid(mulberry32(3));
    run(s, () => s.time > 8, 10, () => s.steer(0, 1, DT));
    expect(s.lead.alt).toBe(SWARM.alt.max);
    run(s, () => s.time > 16, 10, () => s.steer(0, -1, DT));
    expect(s.lead.alt).toBe(SWARM.alt.min);
  });
  it('네 대씩 돌입하고 돌입한 드론은 돌아오지 않는다', () => {
    const s = new SwarmRaid(mulberry32(4));
    s.aim = site('trucks');
    expect(s.fire()).toBe(true);
    expect(s.fire()).toBe(false);
    expect([s.diving, s.flying.length]).toEqual([4, 20]);
  });
  it('산개하면 벌어졌다가 다시 모인다', () => {
    const s = new SwarmRaid(mulberry32(5));
    expect(s.act()).toBe(true);
    expect(s.act()).toBe(false);
    run(s, () => s.time > 2);
    expect(s.spread).toBeGreaterThan(1.9);
    run(s, () => s.time > 8);
    expect(s.spread).toBeLessThan(1.1);
  });
  it('다가가면 사이렌이 울리고 방공망이 쏜다', () => {
    const s = new SwarmRaid(mulberry32(6));
    expect(s.field.siren).toBe(false);
    run(s, () => s.lead.z < BASE.z + 200, 30);
    expect(s.field.siren).toBe(true);
    expect(s.field.tracers).toBeGreaterThan(0);
  });
  it('낮게 붙으면 대부분 이기고, 높이 날면 자주 진다', () => {
    const seeds = Array.from({ length: 12 }, (_, i) => 41 + i);
    const wins = (low: boolean): number => seeds.filter((q) => pilot(q, low).done).length;
    const [smart, plain] = [wins(true), wins(false)];
    expect(smart).toBeGreaterThanOrEqual(9);
    expect(plain).toBeLessThanOrEqual(smart - 4);
  });
  it('윙윙거림은 수가 많고 가까울수록 크다', () => {
    const ear = { x: 0, y: 0, z: 0 };
    const at = (n: number, d: number): Vec3[] => Array.from({ length: n }, () => ({ x: d, y: 0, z: 0 }));
    expect(buzz(at(20, 10), ear)).toBeGreaterThan(buzz(at(4, 10), ear));
    expect(buzz(at(8, 10), ear)).toBeGreaterThan(buzz(at(8, 90), ear));
    expect(buzz([], ear)).toBe(0);
  });
});

describe('공습의 끝', () => {
  it.each([[1, () => new Artillery(mulberry32(1))], [2, () => new MissileRaid(mulberry32(1))], [3, () => new SwarmRaid(mulberry32(1))]] as const)('%i단계를 바로 끝내면 표적이 모두 무너지고 완료된다', (_, make) => {
    const s = make();
    expect(s.complete()).toBe(true);
    expect([s.done, s.failed, s.field.cleared]).toEqual([true, false, true]);
    expect(s.field.events.some((e) => e.t === 'done')).toBe(true);
    expect([s.complete(), s.fire(), s.act(), s.alt()]).toEqual([false, false, false, false]);
  });
});
