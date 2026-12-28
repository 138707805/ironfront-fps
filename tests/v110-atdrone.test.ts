import { describe, expect, it } from 'vitest';
import { AttackDrone, DRONE, droneDamage, DRONE_MULT, pickSpot, SPOT_TEXT, spotAt, weakSpotOf } from '../src/core/atdrone';
import { AntitankMission, ARMOR_TOTAL, buildCrossroads, forwardOf, makeVehicle, VEHICLES, WAVES, type AtkEvent, type Vehicle, type VehicleKind } from '../src/core/antitank';
import { idleInput, makeNav, Sim } from '../src/core/sim';

const map = buildCrossroads();
const nav = makeNav(map);
const DT = 1 / 30;
/** 북쪽(-z)을 보고 선 차 */
const car = (kind: VehicleKind = 'tank', heading = 0): Vehicle => Object.assign(makeVehicle(0, kind, 'north'), { x: 0, z: 0, heading });
/** 차의 정면에서 d도 돌아간 자리 */
const around = (v: Vehicle, d: number, r = 20, y = 3) => {
  const a = v.heading + (d * Math.PI) / 180;
  const f = forwardOf(a);
  return { x: v.x + f.x * r, y, z: v.z + f.z * r };
};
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
const park = (m: AntitankMission, kind: VehicleKind, x: number, z: number, heading = Math.PI / 2) => {
  const v = Object.assign(makeVehicle(m.vehicles.length, kind, 'north'), { x, z, heading, held: heading, heldT: 1e6 });
  m.vehicles.push(v);
  return v;
};
const drones = (ev: AtkEvent[]) => ev.filter((e): e is Extract<AtkEvent, { t: 'drone' }> => e.t === 'drone');

describe('약점 판정', () => {
  it('뒤쪽 ±45° 안에서 오면 후면 엔진이다', () => {
    expect([180, 140, -140].map((d) => weakSpotOf(car(), around(car(), d)))).toEqual(['rear', 'rear', 'rear']);
    expect(weakSpotOf(car(), around(car(), 130))).toBe('side');
  });
  it('앞과 옆은 장갑이다', () => {
    expect(weakSpotOf(car(), around(car(), 0))).toBe('front');
    expect([90, -90, 60].map((d) => weakSpotOf(car(), around(car(), d)))).toEqual(['side', 'side', 'side']);
  });
  it('가파르게 내려다보면 어느 쪽에서든 상단 엔진이고, 자리를 비우면 바로 위에서 본 것이다', () => {
    for (const d of [0, 90, 180]) expect(weakSpotOf(car(), around(car(), d, 3, 14))).toBe('top');
    expect(weakSpotOf(car())).toBe('top');
  });
  it('차가 돌아서도 상대 각도만 따진다', () => {
    for (const h of [0.7, 2, -2.6]) expect(weakSpotOf(car('car', h), around(car('car', h), 175))).toBe('rear');
  });
  it('뒤가 보이면 후면을 먼저 고르고, 앞이나 가려진 뒤라면 상단을 고른다', () => {
    const v = car();
    expect(pickSpot(v, around(v, 180))).toBe('rear');
    expect(pickSpot(v, around(v, 0))).toBe('top');
    const wall = { x0: -4, y0: 0, z0: 9, x1: 4, y1: 5, z1: 10, mat: 'concrete' } as const;
    expect(pickSpot(v, around(v, 180), [wall])).toBe('top');
  });
  it('약점의 자리는 차체 뒤와 상판 위다', () => {
    const v = car();
    expect(spotAt(v, 'rear').z).toBeCloseTo(VEHICLES.tank.l);
    expect(spotAt(v, 'top').y).toBe(VEHICLES.tank.h);
  });
  it('엔진은 260 그대로, 옆은 0.35배, 앞은 0.15배다', () => {
    expect(DRONE_MULT).toEqual({ top: 1, rear: 1, side: 0.35, front: 0.15 });
    expect(droneDamage('top')).toBe(DRONE.engineDamage);
    expect(droneDamage('rear')).toBeGreaterThan(VEHICLES.tank.hp);
    expect(droneDamage('side')).toBeLessThan(VEHICLES.car.hp);
    expect([SPOT_TEXT.top, SPOT_TEXT.rear]).toEqual(['상단 엔진', '후면 엔진']);
  });
});

describe('비행과 배터리', () => {
  const none = (): null => null;
  it('두 기를 들고 나가고, 떠 있는 동안에는 또 띄우지 못한다', () => {
    const d = new AttackDrone();
    expect([d.count, d.phase]).toEqual([2, 'idle']);
    expect(d.launch({ x: 0, y: 1.6, z: 0 }, 0, null)).toBe(true);
    expect(d.launch({ x: 0, y: 1.6, z: 0 }, 0, null)).toBe(false);
    expect([d.count, d.phase, d.battery]).toEqual([1, 'fly', DRONE.battery]);
  });
  it('12초가 지나면 배터리가 다해 떨어진다', () => {
    const d = new AttackDrone();
    d.launch({ x: 0, y: 1.6, z: 0 }, 0, null);
    let end = 0;
    for (let t = DT; !end && t < 20; t += DT) if (d.step(DT, none, [])?.t === 'expire') end = t;
    expect(end).toBeCloseTo(DRONE.battery, 0);
    expect(d.active).toBe(false);
  });
  it('띄우면 표적의 뒤쪽 하늘로 돌아가 후면 엔진을 잡는다', () => {
    const v = car();
    const d = new AttackDrone();
    d.launch({ x: 0, y: 1.6, z: -40 }, Math.PI, v);
    d.step(DT, none, []);
    expect(d.spot).toBe('top');
    for (let t = 0; t < 5; t += DT) d.step(DT, none, []);
    expect(d.z).toBeGreaterThan(8);
    expect(d.y).toBeGreaterThan(6);
    expect(d.spot).toBe('rear');
  });
  it('표적이 없으면 돌진하지 못한다', () => {
    const d = new AttackDrone();
    expect(d.dive()).toBe(false);
    d.launch({ x: 0, y: 1.6, z: 0 }, 0, null);
    expect(d.dive()).toBe(false);
    expect(d.dives).toBe(0);
  });
  it('앞에서 바로 돌진하면 위로 넘어가 상단 엔진을 친다', () => {
    for (const speed of [0, 11]) {
      const v = car('car');
      const d = new AttackDrone();
      d.launch({ x: 0, y: 1.6, z: -60 }, Math.PI, v);
      d.step(DT, none, []);
      expect(d.dive()).toBe(true);
      let hit = null;
      for (let t = 0; !hit && t < 9; t += DT) {
        v.z -= speed * DT;
        hit = d.step(DT, none, []);
      }
      expect(hit).toMatchObject({ t: 'hit', spot: 'top' });
    }
  });
  it('돌진하던 표적이 먼저 부서지면 다시 떠서 다음 차를 쫓는다', () => {
    const [a, b] = [car(), Object.assign(car(), { x: 30 })];
    const d = new AttackDrone();
    d.launch({ x: 0, y: 1.6, z: -60 }, Math.PI, a);
    d.dive();
    a.alive = false;
    d.step(DT, () => b, []);
    expect([d.phase, d.target]).toEqual(['fly', b]);
  });
});

describe('대열을 상대로', () => {
  it('조준 중인 차를 먼저, 아니면 가장 가까운 차를 쫓는다', () => {
    const { m, s } = front();
    const near = park(m, 'car', -10, 30);
    const far = park(m, 'tank', 50, 7);
    s.player.yaw = -Math.PI / 2;
    expect(m.launch(s)).toBe(true);
    expect(m.drone.target).toBe(far);
    const other = front();
    const n = park(other.m, 'car', -10, 30);
    park(other.m, 'tank', 50, 7);
    other.s.player.yaw = Math.PI / 2;
    other.m.launch(other.s);
    expect(other.m.drone.target).toBe(n);
    expect(near.alive).toBe(true);
  });
  it('전차와 장갑차를 엔진 한 방에 부수고 격파로 센다', () => {
    for (const kind of ['tank', 'car'] as const) {
      const { m, s, go } = front();
      const v = park(m, kind, 30, 0);
      m.launch(s);
      go(3);
      expect(m.dive()).toBe(true);
      const ev = go(3);
      expect(v.alive).toBe(false);
      expect(m.kills).toEqual({ front: 0, side: 0, rear: 0, other: 1 });
      expect([m.drone.kills, m.drone.dives, m.killed]).toEqual([1, 1, 1]);
      expect(ev.some((e) => e.t === 'wreck' && e.by === 'drone')).toBe(true);
    }
  });
  it('같은 키로 띄우고, 다시 누르면 돌진한다', () => {
    const { m, s, go } = front();
    park(m, 'tank', 30, 0);
    const ev: AtkEvent[] = [];
    expect(m.useDrone(s)).toBe(true);
    ev.push(...go(2));
    expect(m.useDrone(s)).toBe(true);
    ev.push(...go(3));
    expect(drones(ev).map((e) => e.ev)).toEqual(['launch', 'dive', 'hit']);
    expect(m.drone.phase).toBe('idle');
  });
  it('배터리가 다하면 아무도 다치지 않고 한 기가 줄어든다', () => {
    const { m, s, go } = front();
    const v = park(m, 'tank', 30, 0);
    m.launch(s);
    const ev = go(DRONE.battery + 0.2);
    expect(drones(ev).at(-1)!.ev).toBe('expire');
    expect([v.hp, m.drone.count]).toEqual([VEHICLES.tank.hp, 1]);
  });
  it('따라붙을 차가 아직 없으면 돌진하지 않고 떠 있으며, 그렇다고 알린다', () => {
    const { m, s } = front();
    expect(m.launch(s)).toBe(true);
    expect(m.useDrone(s)).toBe(false);
    expect(drones(m.events).map((e) => e.ev)).toEqual(['launch', 'empty']);
    expect([m.drone.phase, m.drone.dives, m.drone.count]).toEqual(['fly', 0, 1]);
  });
  it('다 쓰면 띄우지 못하고, 파도 하나를 막으면 하나 더 받는다', () => {
    const { m, s } = front(false);
    m.drone.count = 0;
    expect(m.launch(s)).toBe(false);
    expect(drones(m.events).at(-1)!.ev).toBe('empty');
    m.kill(s, 2);
    expect(m.drone.count).toBe(1);
  });
  it('격파 수와 남은 수와 기록이 로켓 격파와 함께 맞아떨어진다', () => {
    const { m, s, go } = front(false);
    m.kill(s, 1);
    m.rouse(s);
    const v = m.nearest(s)!;
    m.launch(s);
    m.dive();
    for (let t = 0; t < 11 && v.alive; t += 1) go(1);
    expect(m.kills).toMatchObject({ side: 1, other: 1 });
    expect([m.killed, m.left]).toEqual([2, ARMOR_TOTAL - 2]);
    expect(m.record()).toMatchObject({ kills: 2, side: 1, rear: 0, fired: 0 });
  });
});
