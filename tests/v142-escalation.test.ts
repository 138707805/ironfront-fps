import { describe, expect, it } from 'vitest';
import {
  AntitankMission, ARMOR_TOTAL, buildCrossroads, forwardOf, labelOf, launchRocket, makeVehicle, ROCKET, VEHICLES, WAVES, zoneDamage, type ArmorZone, type AtkEvent, type VehicleKind,
} from '../src/core/antitank';
import { AttackDrone, DRONE } from '../src/core/atdrone';
import { drainOf, ESCALATION, fireOf, HEAVY, JAM, lockOf, pierceOf, rocketOf, scorch, stageOf, trackOf, turnOf } from '../src/core/atescale';
import { MINE } from '../src/core/atmine';
import { FIRE } from '../src/core/incendiary';
import { yawTo } from '../src/core/math';
import { idleInput, makeNav, Sim } from '../src/core/sim';

const map = buildCrossroads();
const nav = makeNav(map);
const DT = 1 / 30;
/** still: 다음 파도를 미뤄 두고 직접 세운 차만 본다 */
const front = (still = true) => {
  const m = new AntitankMission();
  const s = new Sim(map, nav, 5, false, undefined, 0, m);
  m.setup(s);
  if (still) m.wave = WAVES.length;
  Object.assign(s.player, { hp: 1e6, spawnAt: -99 });
  const go = (sec: number): AtkEvent[] => {
    const out: AtkEvent[] = [];
    for (let t = 0; t < sec - 1e-6; t += DT) {
      s.step(DT, { ...idleInput(), yaw: s.player.yaw, pitch: s.player.pitch });
      out.push(...m.events.splice(0));
    }
    return out;
  };
  return { m, s, go };
};
type Front = ReturnType<typeof front>;
const NO_PLATE = { heavy: false, era: 0 };
const PLATED = { heavy: true, era: 1 };
const BARE = { heavy: true, era: 0 };
const park = (m: AntitankMission, kind: VehicleKind, plate = NO_PLATE, x = 30, z = -6) => {
  const v = Object.assign(makeVehicle(m.vehicles.length, kind, 'north'), { x, z, heading: 0, held: 0, heldT: 1e6 }, plate);
  m.vehicles.push(v);
  return v;
};
/** 그 부위를 향해 코앞에서 쏜다 */
const shoot = ({ m, go }: Front, v: ReturnType<typeof park>, zone: ArmorZone) => {
  const f = forwardOf(v.heading + { front: 0, side: Math.PI / 2, rear: Math.PI }[zone]);
  m.rockets.push(launchRocket({ x: v.x + f.x * 9, y: 1.1, z: v.z + f.z * 9 }, yawTo(-f.x, -f.z), 0));
  return go(0.3);
};
/** 띄워서 곧장 들이받는다 */
const ram = ({ m, s, go }: Front, v: ReturnType<typeof park>) => {
  m.launch(s);
  go(2);
  m.dive(v);
  return go(4);
};
const only = <T extends AtkEvent['t']>(ev: readonly AtkEvent[], t: T) => ev.filter((e): e is Extract<AtkEvent, { t: T }> => e.t === t);
/** 다음 파도가 나올 때까지 흘린다 */
const nextWave = ({ m, go }: Front): AtkEvent[] => {
  const out: AtkEvent[] = [];
  const was = m.wave;
  for (let i = 0; i < 60 && m.wave === was; i++) out.push(...go(0.5));
  return out;
};

describe('단계 표', () => {
  it('드론, 재밍, 중장갑의 세 단계다', () => {
    expect(ESCALATION.map((s) => s.no)).toEqual([1, 2, 3]);
    expect(ESCALATION).toHaveLength(WAVES.length);
    expect(ESCALATION.map((s) => s.label)).toEqual(['1단계 · 드론', '2단계 · 재밍', '3단계 · 중장갑·반응장갑']);
  });
  it('파도 번호를 단계로 바꾸고, 벗어난 값은 가까운 끝으로 붙인다', () => {
    expect([1, 2, 3].map((n) => stageOf(n).no)).toEqual([1, 2, 3]);
    expect([0, -4, NaN, 1.9, 9, Infinity].map((n) => stageOf(n).no)).toEqual([1, 1, 1, 1, 3, 3]);
  });
  it('1단계는 아무것도 깎지 않는다', () => {
    const s = stageOf(1);
    expect([s.jam, s.drone, s.heavy, s.alert]).toEqual([0, 1, false, '']);
    expect([drainOf(0), lockOf(0), turnOf(0)]).toEqual([1, 1, 1]);
  });
  it('재밍은 0에서 1 사이이고 2단계에 가장 세다', () => {
    for (const s of ESCALATION) expect(s.jam >= 0 && s.jam <= 1).toBe(true);
    expect(Math.max(...ESCALATION.map((s) => s.jam))).toBe(stageOf(2).jam);
  });
  it('중장갑은 3단계에만 나온다', () => {
    expect(ESCALATION.map((s) => s.heavy)).toEqual([false, false, true]);
  });
});

describe('보정 함수', () => {
  it('재밍이 셀수록 배터리가 빨리 닳고, 락이 짧고 무뎌진다', () => {
    expect(drainOf(1)).toBeCloseTo(1 + JAM.drain);
    expect(lockOf(1)).toBeCloseTo(1 - JAM.range);
    expect(turnOf(1)).toBeCloseTo(1 - JAM.turn);
    expect(drainOf(0.85)).toBeGreaterThan(drainOf(0.5));
    expect(lockOf(0.85)).toBeLessThan(lockOf(0.5));
    expect(turnOf(1)).toBeGreaterThan(0);
  });
  it('장갑이 없으면 어떤 피해도 바뀌지 않는다', () => {
    expect([pierceOf, rocketOf, fireOf, trackOf].map((f) => f(NO_PLATE, 100))).toEqual([100, 100, 100, 100]);
  });
  it('성한 반응장갑은 첫 명중을 거의 걷어 내고, 남은 만큼만 막는다', () => {
    expect(pierceOf(PLATED, 100)).toBeCloseTo(100 * (1 - HEAVY.absorb));
    expect(pierceOf({ heavy: true, era: 0.5 }, 100)).toBeCloseTo(100 * (1 - HEAVY.absorb / 2));
    expect(pierceOf(BARE, 100)).toBe(100);
  });
  it('벗겨진 중장갑에도 로켓은 덜 듣지만 0이 되지는 않는다', () => {
    expect(rocketOf(BARE, 100)).toBeCloseTo(100 * HEAVY.rocket);
    expect(rocketOf(PLATED, 100)).toBeGreaterThan(0);
  });
  it('불은 중장갑에 더 잘 듣고, 궤도는 더 오래 끊긴다', () => {
    expect(fireOf(PLATED, 10)).toBeCloseTo(10 * HEAVY.fire);
    expect(trackOf(PLATED, 2)).toBeCloseTo(2 * HEAVY.track);
    expect(HEAVY.fire).toBeGreaterThan(1);
  });
  it('불길은 정한 시간에 반응장갑을 다 태운다', () => {
    expect(scorch(PLATED, HEAVY.strip / 2)).toBeCloseTo(0.5);
    expect(scorch(PLATED, HEAVY.strip * 2)).toBe(0);
  });
});

describe('단계가 오르는 때', () => {
  it('시작은 1단계이고 재밍이 없다', () => {
    const { m } = front(false);
    expect([m.stage, m.drone.jam, m.wave]).toEqual([1, 0, 0]);
  });
  it('파도가 실제로 나올 때 파도 번호와 같은 단계가 된다', () => {
    const f = front(false);
    const seen: number[][] = [];
    for (let i = 0; i < WAVES.length; i++) {
      const ev = nextWave(f);
      seen.push([f.m.wave, f.m.stage, f.m.drone.jam]);
      expect(only(ev, 'stage').map((e) => [e.n, e.label])).toEqual([[i + 1, ESCALATION[i]!.label]]);
      f.go(8);
      f.m.kill(f.s, 2);
    }
    expect(seen).toEqual(ESCALATION.map((s) => [s.no, s.no, s.jam]));
  });
  it('파도를 막아도 다음 파도가 나오기 전에는 단계가 그대로다', () => {
    const f = front(false);
    nextWave(f);
    f.go(4);
    f.m.kill(f.s, 2);
    f.go(0.5);
    expect([f.m.wave, f.m.stage]).toEqual([1, 1]);
  });
  it('파도 번호만 옮기거나 차를 직접 세우면 단계가 오르지 않는다', () => {
    const { m, go } = front();
    const v = park(m, 'tank');
    expect(only(go(2), 'stage')).toEqual([]);
    expect([m.wave, m.stage, v.heavy, v.era]).toEqual([3, 1, false, 0]);
  });
  it('3파도의 전차만 중장갑으로 나오고, 장갑차와 앞선 파도의 전차는 그대로다', () => {
    const f = front(false);
    const plated: string[][] = [];
    for (let i = 0; i < WAVES.length; i++) {
      nextWave(f);
      f.go(8);
      plated.push(f.m.alive.map((v) => `${v.kind}${v.heavy ? '+' : ''}${v.era}`).sort());
      f.m.kill(f.s, 2);
    }
    expect(plated).toEqual([['car0', 'car0'], ['car0', 'tank0'], ['car0', 'tank+1']]);
  });
  it('중장갑이 붙어도 파도 구성과 체력과 총수는 같다', () => {
    expect(WAVES.flat().map(([k]) => k).sort()).toEqual(['car', 'car', 'car', 'car', 'tank', 'tank']);
    expect(ARMOR_TOTAL).toBe(6);
    expect(makeVehicle(0, 'tank', 'north').hp).toBe(VEHICLES.tank.hp);
  });
});

describe('2단계: 드론 제한', () => {
  it('1단계의 드론은 지금처럼 전차까지 한 방이다', () => {
    const f = front();
    const v = park(f.m, 'tank');
    expect(only(ram(f, v), 'drone').at(-1)).toMatchObject({ ev: 'hit', damage: DRONE.damage, killed: true });
    expect(v.alive).toBe(false);
  });
  it('2단계의 드론은 장갑차도 전차도 한 방에 부수지 못한다', () => {
    for (const kind of ['car', 'tank'] as const) {
      const f = front();
      f.m.force(2);
      const v = park(f.m, kind);
      expect(only(ram(f, v), 'drone').at(-1)).toMatchObject({ ev: 'hit', killed: false });
      expect(v.hp).toBeCloseTo(VEHICLES[kind].hp - DRONE.damage * stageOf(2).drone);
    }
  });
  it('그래도 헛되지는 않아, 장갑차는 두 번이면 부서진다', () => {
    const f = front();
    f.m.force(2);
    const v = park(f.m, 'car');
    ram(f, v);
    ram(f, v);
    expect(v.alive).toBe(false);
  });
  it('바로 옆에서 터질 때의 절반 피해도 함께 줄어든다', () => {
    const { m, s, go } = front();
    m.force(2);
    const v = Object.assign(park(m, 'tank', NO_PLATE, 30, 0), { heading: Math.PI / 2, held: Math.PI / 2 });
    m.launch(s);
    Object.assign(m.drone, { x: 30, y: 9, z: 4.5, vx: 0, vz: 0, pitch: -1.5 });
    m.drone.dive(null);
    go(2);
    expect(v.hp).toBeCloseTo(VEHICLES.tank.hp - (DRONE.damage * stageOf(2).drone) / 2);
  });
  it('재밍 속에서는 배터리가 더 빨리 다한다', () => {
    const life = (jam: number): number => {
      const d = Object.assign(new AttackDrone(), { jam });
      d.launch({ x: 0, y: 2, z: 0 }, 0);
      let t = 0;
      for (; d.active && t < 60; t += DT) d.step(DT, { mx: 0, mz: 0, sprint: false }, [], []);
      return t;
    };
    expect(life(0)).toBeCloseTo(DRONE.battery, 0);
    expect(life(0.85)).toBeCloseTo(DRONE.battery / drainOf(0.85), 0);
  });
  it('재밍 속에서는 먼 차를 잡지 못한다', () => {
    const target = (jam: number, far: number) => {
      const d = Object.assign(new AttackDrone(), { jam });
      d.launch({ x: 0, y: 2, z: 0 }, 0);
      d.step(DT, { mx: 0, mz: 0, sprint: false }, [Object.assign(makeVehicle(0, 'tank', 'north'), { x: 0, z: -far })], []);
      return d.target;
    };
    expect(target(0, 110)).not.toBeNull();
    expect(target(0.85, 110)).toBeNull();
    expect(target(0.85, 50)).not.toBeNull();
  });
  it('2단계에서도 로켓은 제 위력 그대로다', () => {
    const f = front();
    f.m.force(2);
    const v = park(f.m, 'tank');
    const [hit] = only(shoot(f, v, 'side'), 'hit');
    expect(hit).toMatchObject({ zone: 'side', damage: zoneDamage('side'), killed: false });
    expect(hit!.absorbed).toBeUndefined();
    expect(v.hp).toBe(VEHICLES.tank.hp - zoneDamage('side'));
  });
});

describe('3단계: 중장갑과 반응장갑', () => {
  it('첫 측면 명중은 반응장갑이 걷어 내고 벗겨진다', () => {
    const f = front();
    const v = park(f.m, 'tank', PLATED);
    const ev = shoot(f, v, 'side');
    expect(only(ev, 'hit')[0]).toMatchObject({ zone: 'side', absorbed: true, killed: false });
    expect(only(ev, 'era').map((e) => e.by)).toEqual(['rocket']);
    expect(v.era).toBe(0);
    expect(v.hp).toBeGreaterThan(VEHICLES.tank.hp * 0.9);
  });
  it('정면은 원래 튕겨 내므로 반응장갑이 남는다', () => {
    const f = front();
    const v = park(f.m, 'tank', PLATED);
    const ev = shoot(f, v, 'front');
    expect(only(ev, 'hit')[0]).toMatchObject({ zone: 'front', damage: zoneDamage('front') });
    expect([v.era, only(ev, 'era').length]).toEqual([1, 0]);
  });
  it('로켓만으로도 되풀이해 쏘면 격파된다', () => {
    for (const zone of ['side', 'rear'] as const) {
      const f = front();
      const v = park(f.m, 'tank', PLATED);
      let n = 0;
      while (v.alive && n < 20) {
        shoot(f, v, zone);
        n++;
      }
      expect(v.alive).toBe(false);
      expect(n).toBeGreaterThan(Math.ceil(VEHICLES.tank.hp / zoneDamage(zone)));
      expect(n).toBeLessThanOrEqual(ROCKET.count);
    }
  });
  it('드론은 요격망과 반응장갑에 두 번 막힌다', () => {
    const f = front();
    f.m.force(3);
    const v = park(f.m, 'tank', PLATED);
    const ev = ram(f, v);
    const hit = only(ev, 'drone').at(-1)!;
    expect(hit.ev === 'hit' && hit.damage).toBeCloseTo(DRONE.damage * stageOf(3).drone * (1 - HEAVY.absorb));
    expect(only(ev, 'era').map((e) => e.by)).toEqual(['drone']);
  });
  it('지뢰는 그대로 다 들어가고, 반응장갑을 벗기고, 궤도를 더 오래 끊는다', () => {
    const lay = (plate: typeof PLATED) => {
      const f = front();
      Object.assign(f.s.player, { x: -20, z: 0 });
      f.m.placeMine(f.s, { x: 30, z: -6 });
      f.go(1.6);
      const v = park(f.m, 'tank', plate);
      return { v, ev: f.go(DT) };
    };
    const [heavy, plain] = [lay(PLATED), lay(NO_PLATE)];
    expect(heavy.v.hp).toBeCloseTo(VEHICLES.tank.hp - MINE.damage);
    expect(plain.v.hp).toBeCloseTo(VEHICLES.tank.hp - MINE.damage);
    expect(heavy.v.era).toBe(0);
    expect(only(heavy.ev, 'era').map((e) => e.by)).toEqual(['mine']);
    expect(heavy.v.trackedT / plain.v.trackedT).toBeCloseTo(HEAVY.track, 1);
  });
  it('지뢰 뒤에는 로켓 한 발로 끝난다', () => {
    const f = front();
    Object.assign(f.s.player, { x: -20, z: 0 });
    f.m.placeMine(f.s, { x: 30, z: -6 });
    f.go(1.6);
    const v = park(f.m, 'tank', PLATED);
    f.go(0.1);
    expect(only(shoot(f, v, 'side'), 'hit')[0]!.killed).toBe(true);
  });
  it('불길은 정한 시간에 반응장갑을 태우고 사건을 한 번만 남긴다', () => {
    const f = front();
    const v = park(f.m, 'tank', PLATED);
    f.s.fire.addZone(v);
    f.go(HEAVY.strip * 0.6);
    expect(v.era > 0 && v.era < 1).toBe(true);
    const ev = f.go(HEAVY.strip);
    expect(v.era).toBe(0);
    expect(only(ev, 'era').map((e) => e.by)).toEqual(['fire']);
  });
  it('불길은 중장갑 전차를 여느 전차보다 빨리 태운다', () => {
    const left = (plate: typeof PLATED): number => {
      const f = front();
      const v = park(f.m, 'tank', plate);
      f.s.fire.addZone(v);
      f.go(3);
      return VEHICLES.tank.hp - v.hp;
    };
    expect(left(PLATED) / left(NO_PLATE)).toBeCloseTo(HEAVY.fire, 1);
  });
  it('지뢰와 소이탄 하나씩이면 로켓 없이도 격파된다', () => {
    const f = front();
    Object.assign(f.s.player, { x: -20, z: 0 });
    f.m.placeMine(f.s, { x: 30, z: -6 });
    f.go(1.6);
    const v = park(f.m, 'tank', PLATED);
    f.go(0.1);
    f.s.fire.addZone(v);
    f.go(2);
    expect(v.alive).toBe(false);
  });
  it('중장갑 전차만 이름이 바뀐다', () => {
    const { m } = front();
    expect(labelOf(park(m, 'tank', PLATED))).toBe(HEAVY.label);
    expect(labelOf(park(m, 'tank'))).toBe(VEHICLES.tank.label);
    expect(labelOf(park(m, 'car'))).toBe(VEHICLES.car.label);
  });
});

describe('단계 강제(검증용)', () => {
  it('파도는 그대로 두고 단계와 재밍과 서 있는 전차의 장갑만 맞춘다', () => {
    const { m } = front();
    const [tank, car] = [park(m, 'tank'), park(m, 'car')];
    m.force(3);
    expect([m.wave, m.stage, m.drone.jam]).toEqual([3, 3, stageOf(3).jam]);
    expect([tank.heavy, tank.era, car.heavy]).toEqual([true, 1, false]);
    m.force(1);
    expect([m.stage, m.drone.jam, tank.heavy, tank.era]).toEqual([1, 0, false, 0]);
  });
  it('억지로 올려도 다음 파도가 나오면 다시 파도를 따른다', () => {
    const f = front(false);
    f.m.force(3);
    nextWave(f);
    expect([f.m.wave, f.m.stage]).toEqual([1, 1]);
  });
});

describe('기존 무기의 고정값', () => {
  it('드론, 지뢰, 불, 로켓, 차량의 기본값은 그대로다', () => {
    expect([DRONE.damage, DRONE.count, DRONE.supply, DRONE.battery, DRONE.lock.range]).toEqual([260, 3, 2, 28, 140]);
    expect(MINE.damage).toBe(220);
    expect([FIRE.armor, FIRE.after, FIRE.burn, FIRE.direct]).toEqual([34, 12, 4, 60]);
    expect([ROCKET.damage, ROCKET.count]).toEqual([100, 6]);
    expect([VEHICLES.car.hp, VEHICLES.tank.hp]).toEqual([100, 250]);
  });
  it('단계가 올라도 상수는 바뀌지 않는다', () => {
    const was = JSON.stringify([DRONE, MINE, FIRE, ROCKET, VEHICLES, WAVES]);
    const { m } = front();
    for (const n of [1, 2, 3]) m.force(n);
    expect(JSON.stringify([DRONE, MINE, FIRE, ROCKET, VEHICLES, WAVES])).toBe(was);
  });
});
