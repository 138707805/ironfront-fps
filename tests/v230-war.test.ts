import { describe, expect, it } from 'vitest';
import { FPV, FpvDroner } from '../src/core/fpvdroner';
import { yawTo, type Vec3 } from '../src/core/math';
import { PHYS } from '../src/core/physics';
import { idleInput, makeNav, Sim, type PlayerInput } from '../src/core/sim';
import { blocked } from '../src/core/solids';
import { pathOf } from '../src/core/trenchcuas';
import { buildTrench, DEPTH, DUGOUTS, inTrench, LANES, ROOF_TOP, roomAt } from '../src/core/trenchmap';
import { groundOf, TrenchWar, WAR, WAR_PHASES, type WarEvent, type WarPhase } from '../src/core/trenchwar';

const layout = buildTrench();
const nav = makeNav(layout);
const DT = 1 / 30;
interface Field {
  m: TrenchWar;
  sim: Sim;
  go(sec: number, input?: Partial<PlayerInput>, each?: () => void): WarEvent[];
}
/** 참호선. tough면 플레이어가 쓰러지지 않아 규칙만 볼 수 있다. */
function field(phase: WarPhase | null = null, seed = 5, tough = true): Field {
  const m = new TrenchWar(seed);
  const sim = new Sim(layout, nav, seed, false, undefined, 0, m);
  m.setup(sim);
  sim.player.spawnAt = -99;
  if (phase) m.enterPhase(phase);
  const go: Field['go'] = (sec, input = {}, each = () => {}) => {
    const log: WarEvent[] = [];
    for (let t = 0; t < sec - 1e-6; t += DT) {
      if (tough) sim.player.hp = 100;
      sim.step(DT, { ...idleInput(), yaw: sim.player.yaw, pitch: sim.player.pitch, ...input });
      each();
      log.push(...m.news.splice(0));
      m.events.length = m.out.length = sim.events.length = 0;
    }
    return log;
  };
  return { m, sim, go };
}
const has = <T extends WarEvent['t']>(log: readonly WarEvent[], t: T): Extract<WarEvent, { t: T }>[] => log.filter((e): e is Extract<WarEvent, { t: T }> => e.t === t);
const put = (sim: Sim, x: number, z: number, y = 0): void => void Object.assign(sim.player, { x, y, z, vx: 0, vy: 0, vz: 0 });
const flat = (a: { x: number; z: number }, b: { x: number; z: number }): number => Math.hypot(a.x - b.x, a.z - b.z);
const SEEDS = [1, 2, 3, 5, 8, 9];

describe('국면을 건너뛰어도 앞 국면의 것이 남지 않는다', () => {
  it.each(WAR_PHASES)('총공세에서 %s로 바로 가면 깨끗한 들판에서 시작한다', (phase) => {
    const { m, go } = field('clear');
    go(6);
    m.enterPhase(phase);
    expect([m.tanks.length, m.shells.length, m.raiders.length, m.hot.length, m.battery.called]).toEqual([0, 0, 0, 0, null]);
    expect(m.fpv.foes.filter((f) => f.kind === 'tank')).toEqual([]);
  });
  it('여러 번 뛰어들어도 전차가 쌓이지 않는다', () => {
    const { m, sim, go } = field('armor');
    const was = sim.solids.length;
    for (let i = 0; i < 5; i++) {
      go(1);
      expect(m.tanks).toHaveLength(WAR.tank.waves[0]);
      m.enterPhase('armor');
    }
    expect(sim.solids.length).toBeLessThanOrEqual(was);
  });
  it('치운 보병은 전과로 세지 않고, 되살아나지도 않는다', () => {
    const { m, go } = field('infiltrate');
    go(1);
    const bodies = [...m.raiders];
    m.enterPhase('swarm');
    go(7);
    expect(m.war.infantry).toBe(0);
    expect(bodies.every((s) => !s.alive)).toBe(true);
  });
  it('이어지는 국면에서는 전차의 잔해가 남는다', () => {
    const { m, go } = field('armor');
    go(0.5);
    for (const t of m.armor) m.batter(t.foe, 999);
    go(16);
    for (const t of m.armor) m.batter(t.foe, 999);
    go(1);
    expect(m.phase).toBe('infiltrate');
    expect(m.tanks).toHaveLength(3);
    expect(m.war.armor).toBe(3);
  });
  it('자동 검증의 건너뛰기는 전과를 부풀리지 않는다', () => {
    const { m, go } = field('armor');
    go(1);
    m.skip();
    go(0.2);
    m.skip();
    expect([m.war.armor, m.war.infantry]).toEqual([0, 0]);
  });
});

describe('처음 전차 자리를 지우는 규칙', () => {
  it('전차가 없는 목록에서도 다른 적을 지우지 않는다', () => {
    const { m } = field();
    expect(m.fpv.foes.filter((f) => f.kind === 'tank')).toHaveLength(0);
    expect([m.fpv.foes.filter((f) => f.kind === 'nest').length, m.fpv.foes.filter((f) => f.kind === 'squad').length, m.guns]).toEqual([3, 7, 2]);
    for (let i = 0; i < 3; i++) m.enterPhase('armor');
    expect([m.fpv.foes.filter((f) => f.kind === 'nest').length, m.fpv.foes.filter((f) => f.kind === 'squad').length, m.guns]).toEqual([3, 7, 2]);
  });
});

describe('침투 보병', () => {
  it.each(SEEDS)('씨앗 %d: 두 조로 나뉘어 오고, 첫 6초 안에 코앞까지 몰려들지 않는다', (seed) => {
    const { m, sim, go } = field('infiltrate', seed);
    let near = 99;
    go(6, {}, () => (near = Math.min(near, ...m.raiders.filter((s) => s.alive).map((s) => flat(s, sim.player)))));
    expect(near).toBeGreaterThan(9);
  });
  it('뒤 조는 앞 조가 싸우는 동안 기다렸다가 한 번만 알리고 들어온다', () => {
    const { m, go } = field('infiltrate', 3);
    const log = go(WAR.foot.second + 1);
    expect(has(log, 'second')).toHaveLength(1);
    expect(has(log, 'second')[0]!.n).toBeGreaterThan(0);
    expect(m.raiders).toHaveLength(WAR.foot.count);
  });
  it('앞 조가 쓰러지면 뒤 조가 앞당겨 들어온다', () => {
    const { m, sim, go } = field('infiltrate', 3);
    go(0.5);
    for (const s of m.raiders.slice(0, 4)) sim.damage(s, 999, sim.player, false, 'rifle');
    expect(has(go(0.5), 'second')).toHaveLength(1);
  });
  it.each(SEEDS)('씨앗 %d: 덮개에 숨어 있어도 끝내 모두 플레이어에게 온다', (seed) => {
    const { m, sim, go } = field('infiltrate', seed);
    put(sim, -1.5, 3.6);
    const came = new Set<number>();
    go(75, {}, () => {
      for (const s of m.raiders) if (!s.alive || flat(s, sim.player) < 9) came.add(s.id);
    });
    expect(came.size).toBe(WAR.foot.count);
  });
  it('길에 걸려 자리에 닿지 못해도 다음 자리를 다시 받는다', () => {
    const { m, go } = field('infiltrate', 3);
    go(0.5);
    const s = m.raiders[0]!;
    const { x, z } = s;
    const stuck = { x: x + 12, y: 0, z, r: 1 };
    s.brain!.post = stuck;
    // 제자리에 묶어 둔다
    go(16, {}, () => Object.assign(s, { x, z, hp: 100 }));
    expect(s.alive).toBe(true);
    expect(s.brain!.post).not.toBe(stuck);
  });
  it('모두 참호 안에서 시작하고 참호 밖으로 나가지 않는다', () => {
    const { m, go } = field('infiltrate', 2);
    go(20, {}, () => {
      for (const s of m.raiders) if (s.alive) expect(inTrench(s.x, s.z)).toBe(true);
    });
  });
  it.each(SEEDS)('씨앗 %d: 발판에 서 있어도 다섯 숨 안에 쓰러뜨리지 않는다', (seed) => {
    const { sim, go } = field('infiltrate', seed, false);
    put(sim, -1, -0.8, 0.45);
    go(7);
    expect(sim.player.alive).toBe(true);
  });
  it('먼 적은 처음 몇 초 동안 플레이어를 쏘지 않는다', () => {
    const { sim, go } = field('infiltrate', 4);
    put(sim, -1, -0.8, 0.45);
    let shots = 0;
    // 들판의 저격은 여기서 보지 않는다
    go(WAR.foot.hush - 0.5, {}, () => {
      for (const e of sim.events) if (e.t === 'hit' && e.victim === sim.player && e.from.z > -30 && flat(e.from, sim.player) > WAR.foot.reach + 1) shots++;
    });
    expect(shots).toBe(0);
  });
  it('전과는 쓰러진 수와 같고 두 번 세지 않는다', () => {
    const { m, sim, go } = field('infiltrate', 6);
    go(0.5);
    for (const s of m.raiders.slice(0, 3)) sim.damage(s, 999, sim.player, false, 'rifle');
    go(1);
    expect(m.war.infantry).toBe(m.raiders.filter((s) => !s.alive).length);
    go(2);
    expect(m.war.infantry).toBe(m.raiders.filter((s) => !s.alive).length);
  });
  it('총공세의 보병도 앞 국면의 전과에 더해진다', () => {
    const { m, sim, go } = field('clear', 6);
    m.war.infantry = 8;
    go(0.3);
    for (const s of m.raiders) sim.damage(s, 999, sim.player, false, 'rifle');
    go(0.3);
    expect(m.war.infantry).toBe(8 + WAR.foot.clear);
  });
});

describe('몸이 겹치지 않는다', () => {
  it.each(SEEDS)('씨앗 %d: 곁의 병사가 플레이어 몸 안으로 들어오지 않는다', (seed) => {
    const { m, sim, go } = field('infiltrate', seed);
    let bad = 0;
    go(25, {}, () => {
      for (const s of sim.soldiers) if (s !== sim.player && s.alive && flat(s, sim.player) < PHYS.radius * 1.4 && Math.abs(s.y - sim.player.y) < 1.5) bad++;
    });
    expect(m.phase).toBeDefined();
    expect(bad).toBeLessThan(6);
  });
  it('같은 자리에 선 아군은 참호 안쪽으로 비켜선다', () => {
    const { sim, go } = field('barrage');
    const mate = sim.soldiers.find((s) => s.team === 'ally' && s.brain && s.alive)!;
    Object.assign(mate, { x: sim.player.x, y: 0, z: sim.player.z });
    go(0.1);
    expect(flat(mate, sim.player)).toBeGreaterThan(PHYS.radius * 1.5);
    expect(inTrench(mate.x, mate.z)).toBe(true);
  });
});

describe('곁을 지키는 아군', () => {
  it('쓰러진 아군은 멀리 되살아나 떠돌지 않는다', () => {
    const { m, sim, go } = field('infiltrate', 2);
    go(0.2);
    const mate = sim.soldiers.find((s) => s.team === 'ally' && s.brain && s.alive)!;
    sim.damage(mate, 999, m.raiders[0]!, false, 'rifle');
    go(8);
    expect(mate.alive).toBe(false);
  });
  it('다음 국면이 열리면 교대 병력이 제자리에 선다', () => {
    const { m, sim, go } = field('barrage');
    go(0.2);
    const mates = sim.soldiers.filter((s) => s.team === 'ally' && s.brain).slice(0, WAR.mates.length);
    for (const s of mates) Object.assign(s, { alive: false, hp: 0 });
    expect(m.report(sim.player).mates).toBe(0);
    m.enterPhase('armor');
    go(0.1);
    expect(m.report(sim.player).mates).toBe(WAR.mates.length);
    mates.forEach((s, i) => expect(Math.hypot(s.x - WAR.mates[i]![0], s.z - WAR.mates[i]![1])).toBeLessThan(1));
  });
  it('포탄이 떠 있는 동안 덮개 쪽으로 자리를 옮겼다가 돌아온다', () => {
    const { m, sim, go } = field('barrage', 7);
    go(0.2);
    const mates = sim.soldiers.filter((s) => s.team === 'ally' && s.brain && s.alive).slice(0, 3);
    m.rake(sim.player, true);
    go(0.1);
    for (const s of mates) {
      const { x, z } = s.brain!.post!;
      expect(DUGOUTS.some((d) => Math.abs(x - (d.x0 + d.x1) / 2) < 0.01 && Math.abs(z - (d.z0 + d.z1) / 2) < 0.01)).toBe(true);
    }
    m.shells.length = 0;
    go(0.1);
    mates.forEach((s, i) => expect([s.brain!.post!.x, s.brain!.post!.z]).toEqual([...WAR.mates[i]!]));
  });
});

describe('들판의 적 진지', () => {
  const aimAt = (sim: Sim, at: Vec3): void => {
    const eye = sim.eye(sim.player);
    Object.assign(sim.player, { yaw: yawTo(at.x - eye.x, at.z - eye.z), pitch: Math.atan2(at.y - eye.y, Math.hypot(at.x - eye.x, at.z - eye.z)) });
  };
  it.each(['squad', 'nest'] as const)('소총으로 %s를 쓰러뜨릴 수 있다', (kind) => {
    const { m, sim, go } = field('armor', 5);
    put(sim, -1, -0.8, 0.45);
    go(0.3);
    const foe = m.fpv.foes.filter((f) => f.kind === kind).sort((a, b) => flat(a, sim.player) - flat(b, sim.player))[0]!;
    const log: WarEvent[] = [];
    for (let i = 0; i < 60 && foe.hp > 0; i++) {
      sim.player.loadout.refill();
      aimAt(sim, { x: foe.x, y: foe.y + 0.95, z: foe.z });
      log.push(...go(0.4, { ads: true, fire: i % 3 !== 2, yaw: sim.player.yaw, pitch: sim.player.pitch }));
    }
    expect(foe.hp).toBe(0);
    expect(has(log, 'mark').at(-1)).toMatchObject({ kind, left: 0 });
    expect(m.war.posts).toBeGreaterThanOrEqual(1);
  });
  it('고개를 내민 채 서 있으면 저격이 오고, 숙이면 멎는다', () => {
    const { sim, go } = field('swarm', 5);
    put(sim, -1, -0.8, 0.45);
    expect(has(go(8), 'snipe').length).toBeGreaterThan(2);
    sim.step(DT, { ...idleInput(), slide: true });
    expect(sim.player.crouch).toBe(true);
    go(2);
    expect(has(go(6), 'snipe')).toEqual([]);
  });
  it('참호 바닥에 선 것만으로는 쏘지 않는다', () => {
    const { m, sim, go } = field('armor', 5);
    expect(m.exposed(sim.player)).toBe(false);
    expect(has(go(5), 'snipe')).toEqual([]);
  });
  it('첫 발까지는 숨을 틈이 있다', () => {
    const { sim, go } = field('armor', 5);
    put(sim, -1, -0.8, 0.45);
    expect(has(go(WAR.sniper.grace - 0.1), 'snipe')).toEqual([]);
  });
  it('덮개 밑에서는 드러난 것이 아니다', () => {
    const { m, sim } = field('armor');
    put(sim, -1.5, 3.6);
    expect(m.exposed(sim.player)).toBe(false);
  });
  it('저격에 맞은 것도 피격으로 센다', () => {
    const { m, sim, go } = field('armor', 5);
    put(sim, -1, -0.8, 0.45);
    const log = go(12);
    const landed = has(log, 'snipe').filter((e) => e.hit).length;
    expect(landed).toBeGreaterThan(0);
    expect(m.war.hurt).toBeGreaterThanOrEqual(landed);
  });
});

describe('포격 요청의 겨눔', () => {
  const trenchEye = (y: number): Vec3 => ({ x: 0, y, z: 0 });
  it.each([['바닥에 선', 1.6], ['발판에 선', 2.05], ['발판에 숙인', 1.3]] as const)('%s 눈에서도 고개를 들수록 멀어진다', (_, y) => {
    const far = [-0.05, 0, 0.05, 0.1, 0.2].map((p) => flat(groundOf(trenchEye(y), 0, p), trenchEye(y)));
    for (let i = 1; i < far.length; i++) expect(far[i]!).toBeGreaterThan(far[i - 1]!);
    // 시선이 조금 흔들려도 자리가 수십 미터씩 튀지 않는다
    expect(Math.abs(flat(groundOf(trenchEye(y), 0, 0.01), groundOf(trenchEye(y), 0, 0)))).toBeLessThan(3);
  });
  it('들판에 올라서면 보는 자리에 떨어진다', () => {
    const eye = trenchEye(3.1);
    const at = groundOf(eye, 0, -0.05);
    expect(-at.z).toBeCloseTo((3.1 - DEPTH) / Math.tan(0.05), 0);
  });
  it('들판의 끝에 걸려도 보는 방향을 지킨다', () => {
    const eye = { x: 60, y: 1.6, z: 0 };
    const yaw = -Math.PI / 4;
    const at = groundOf(eye, yaw, 0.3);
    expect(Math.abs(at.x)).toBeLessThanOrEqual(76);
    expect(Math.abs(yawTo(at.x - eye.x, at.z - eye.z) - yaw)).toBeLessThan(0.02);
  });
  it.each(LANES.slice(0, 3))('x=%d의 전차 쪽을 보기만 해도 그 전차를 잡는다', (lane) => {
    const { m, sim, go } = field('armor');
    go(0.3);
    const t = m.tanks[0]!;
    Object.assign(t.foe, { x: lane, z: -30 });
    t.lane = lane;
    m.tanks.length = 1;
    const eye = sim.eye(sim.player);
    const got = m.plot(eye, yawTo(lane - eye.x, -30 - eye.z) + 0.05, 0);
    expect(got.tank).toBe(true);
    expect(got.at.x).toBeCloseTo(lane, 0);
    expect(got.at.z).toBeLessThanOrEqual(TrenchWar.stopAt(lane) + 0.01);
  });
  it('전차가 없는 쪽을 보면 땅을 잡는다', () => {
    const { m, sim, go } = field('armor');
    go(0.3);
    expect(m.plot(sim.eye(sim.player), Math.PI / 2, 0).tank).toBe(false);
  });
  it('부른 포격은 한 번에 전차를 멈출 수 있다', () => {
    const { m, sim, go } = field('armor', 5);
    go(3);
    const f = m.armor[0]!.foe;
    const eye = sim.eye(sim.player);
    expect(m.call(sim.player, m.plot(eye, yawTo(f.x - eye.x, f.z - eye.z), 0).at)).toBe('ok');
    go(WAR.call.delay + 4);
    expect(f.hp).toBeLessThan(WAR.tank.hp * 0.35);
  });
});

describe('전차의 몸', () => {
  it('차체가 총알을 막고 전차와 함께 움직인다', () => {
    const { m, sim, go } = field('armor');
    go(0.5);
    const t = m.armor[0]!;
    const through = (): boolean => blocked({ x: t.foe.x - 6, y: DEPTH + 1, z: t.foe.z }, { x: t.foe.x + 6, y: DEPTH + 1, z: t.foe.z }, sim.solids);
    expect(through()).toBe(true);
    const was = t.foe.z;
    go(4);
    expect(t.foe.z).toBeGreaterThan(was + 5);
    expect(through()).toBe(true);
    expect(blocked({ x: t.foe.x - 6, y: DEPTH + 1, z: WAR.tank.from }, { x: t.foe.x + 6, y: DEPTH + 1, z: WAR.tank.from }, sim.solids)).toBe(false);
  });
  it('국면을 새로 열면 차체의 상자도 걷힌다', () => {
    const { m, sim, go } = field('armor');
    const was = sim.solids.length;
    go(1);
    expect(sim.solids.length).toBe(was + m.tanks.length);
    m.enterPhase('barrage');
    expect(sim.solids.length).toBe(was);
  });
  it('원래 지도는 건드리지 않는다', () => {
    const was = layout.solids.length;
    const { go } = field('armor');
    go(2);
    expect(layout.solids.length).toBe(was);
  });
  it.each(LANES)('x=%d의 전차는 참호를 밟지 않고 멈춘다', (lane) => {
    const { m, go } = field('armor');
    go(0.2);
    const t = m.tanks[0]!;
    m.tanks.length = 1;
    Object.assign(t, { lane });
    Object.assign(t.foe, { x: lane, hp: 1e6 });
    go(30);
    expect(t.breached).toBe(true);
    expect(roomAt(lane, t.foe.z + 2.9)).toBeGreaterThan(0);
  });
  it('공격 드론이 전차에 부딪히면 튕기지 않고 터진다', () => {
    const { m, sim, go } = field('armor');
    go(1);
    const f = m.armor[0]!.foe;
    const d: FpvDroner = m.fpv;
    expect(d.launch({ x: f.x, y: DEPTH, z: f.z + 14 }, 0)).toBe(true);
    const hp = f.hp;
    Object.assign(d, { x: f.x, y: DEPTH + 1.2, z: f.z + 6 });
    for (let i = 0; i < 60 && d.state === 'flying'; i++) {
      Object.assign(d, { x: f.x, y: Math.max(d.y, DEPTH + 1), vz: -12, vx: 0, vy: 0 });
      d.step(DT, { mx: 0, mz: 1, sprint: false }, sim.solids);
    }
    expect(FPV.touch).toBeLessThan(FPV.reach);
    expect(d.state).toBe('boom');
    expect(f.hp).toBeLessThan(hp);
  });
});

describe('포탄', () => {
  it('덮개에 떨어진 포탄은 지붕 위에서 터진다', () => {
    const { m, go } = field('barrage');
    const d = DUGOUTS[3]!;
    m.shells.push({ id: 9999, x: (d.x0 + d.x1) / 2, z: (d.z0 + d.z1) / 2, eta: 0.05, foe: true, told: true });
    expect(has(go(0.2), 'shell')[0]!.at.y).toBe(ROOF_TOP);
  });
  it('새로 패이는 구덩이도 참호를 덮지 않는다', () => {
    const { m, go } = field('barrage', 11);
    go(28);
    expect(m.war.impacts).toBeGreaterThan(20);
    for (const c of m.craters) expect(c.r * 1.25).toBeLessThanOrEqual(Math.max(0.0626, roomAt(c.x, c.z)) + 1e-6);
  });
  it.each(SEEDS)('씨앗 %d: 포탄에 쓰러져도 그 자리에서 실패로 적힌다', (seed) => {
    const { m, sim, go } = field('barrage', seed, false);
    go(40, {}, () => {
      if (m.phase !== 'barrage') return;
      if (!sim.player.alive) expect([m.failed, m.why]).toEqual([true, 'down']);
    });
    expect(sim.player.alive).toBe(false);
    expect([m.failed, m.why, m.over]).toEqual([true, 'down', true]);
    expect(m.reason).toContain('휘슬');
  });
  it('쓰러진 뒤에는 실패를 한 번만 알린다', () => {
    const { m, sim } = field('barrage', 2, false);
    sim.player.hp = 1;
    let fails = 0;
    for (let i = 0; i < 1500; i++) {
      sim.step(DT, idleInput());
      fails += m.events.splice(0).filter((e) => e.t === 'fail').length;
    }
    expect(fails).toBe(1);
  });
});

describe('지금 할 일 한마디', () => {
  it.each(WAR_PHASES)('%s의 형편이 열여섯 자 안의 한 줄로 나온다', (phase) => {
    const { m, sim, go } = field(phase);
    go(3);
    expect(m.status.length).toBeGreaterThan(3);
    expect(m.status.length).toBeLessThanOrEqual(16);
    expect(m.report(sim.player).status).toBe(m.status);
  });
  it('드론의 파도는 하나부터 셋까지 센다', () => {
    const { m, sim, go } = field('swarm');
    const seen: number[] = [];
    m.enterPhase('swarm');
    const log = go(0.1, {}, () => seen.push(...m.out.filter((e) => e.t === 'wave').map((e) => (e.t === 'wave' ? e.no : 0))));
    expect(has(log, 'phase')).toHaveLength(1);
    expect(seen).toEqual([1]);
    expect(m.report(sim.player)).toMatchObject({ wave: 1, waves: 3, status: '드론 1/3파' });
  });
  it('전차가 참호에 닿으면 그렇게 말한다', () => {
    const { m, go } = field('armor');
    go(0.2);
    for (const t of m.tanks) t.foe.z = TrenchWar.stopAt(t.lane);
    go(0.1);
    expect(m.status).toBe('전차가 참호에 닿음');
  });
  it('들판의 아군 전차는 셋이고 부서지면 하나가 빠진다', () => {
    const { m } = field();
    expect(m.guards).toHaveLength(3);
    m.tank.hp = 0;
    expect(m.guards).toHaveLength(2);
  });
});

describe('새 규칙의 주사위', () => {
  it('같은 씨앗이면 저격과 침투까지 똑같이 흐른다', () => {
    const run = (): string => {
      const { m, sim, go } = field('clear', 13);
      put(sim, -1, -0.8, 0.45);
      const log = go(10);
      return JSON.stringify([has(log, 'snipe'), m.raiders.map((s) => [s.x, s.z, s.hp]), m.line]);
    };
    expect(run()).toBe(run());
  });
  it('침투한 보병은 저마다의 자리를 향해 간다', () => {
    const { m, go } = field('infiltrate', 5);
    go(9);
    const spots = m.raiders.filter((s) => s.alive).map((s) => Math.round(pathOf(s.brain!.post!.x, s.brain!.post!.z).s));
    expect(new Set(spots).size).toBeGreaterThan(2);
  });
});
