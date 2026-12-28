import { describe, expect, it } from 'vitest';
import { AttackDrone, DRONE, SPOT_TEXT, weakSpotOf, type DroneEvent, type DroneStick } from '../src/core/atdrone';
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
  it('들이받으면 전차까지 한 방이고, 바로 옆에 떨어지면 전차는 버틴다', () => {
    expect(DRONE.damage).toBeGreaterThan(VEHICLES.tank.hp);
    expect(DRONE.damage / 2).toBeLessThan(VEHICLES.tank.hp);
    expect(DRONE.damage / 2).toBeGreaterThan(VEHICLES.car.hp);
    expect([SPOT_TEXT.top, SPOT_TEXT.rear]).toEqual(['상단 엔진', '후면 엔진']);
  });
});

describe('직접 모는 비행', () => {
  const still: DroneStick = { mx: 0, mz: 0, sprint: false };
  const ahead: DroneStick = { mx: 0, mz: 1, sprint: false };
  const fly = (d: AttackDrone, sec: number, stick = still, cars: Vehicle[] = [], solids: Parameters<AttackDrone['step']>[3] = []): DroneEvent | null => {
    for (let t = 0; t < sec - 1e-6; t += DT) {
      const e = d.step(DT, stick, cars, solids);
      if (e) return e;
    }
    return null;
  };
  const up = (yaw = 0, z = 0): AttackDrone => {
    const d = new AttackDrone();
    d.launch({ x: 0, y: 1.6, z }, yaw);
    return d;
  };
  it('세 기를 들고 나가고, 떠 있는 동안에는 또 띄우지 못한다', () => {
    const d = new AttackDrone();
    expect([d.count, d.phase]).toEqual([3, 'idle']);
    expect(d.launch({ x: 0, y: 1.6, z: 0 }, 0)).toBe(true);
    expect(d.launch({ x: 0, y: 1.6, z: 0 }, 0)).toBe(false);
    expect([d.count, d.phase, d.battery]).toEqual([2, 'fly', DRONE.battery]);
  });
  it('띄우면 저절로 솟은 뒤 그 자리에 뜬다', () => {
    const d = up();
    fly(d, 3);
    expect(d.y).toBeGreaterThan(5);
    const y = d.y;
    fly(d, 2);
    expect(Math.abs(d.y - y)).toBeLessThan(0.3);
    expect(Math.hypot(d.x, d.z)).toBeLessThan(1);
  });
  it('보는 쪽이 앞이다. 고개를 들고 밀면 오르고, 달리기를 누르면 빨라진다', () => {
    const d = up(-Math.PI / 2);
    fly(d, 3, ahead);
    expect(d.x).toBeGreaterThan(30);
    expect(Math.abs(d.z)).toBeLessThan(1);
    expect(d.speed).toBeCloseTo(DRONE.cruise, 0);
    const y = d.y;
    d.pitch = 0.6;
    fly(d, 2, { ...ahead, sprint: true });
    expect(d.y).toBeGreaterThan(y + 10);
    expect(d.speed).toBeGreaterThan(DRONE.cruise + 5);
  });
  it('불러들이면 한 기를 돌려받고, 돌진하는 중에는 되돌리지 못한다', () => {
    const d = up();
    expect(d.recall()).toBe(true);
    expect([d.count, d.active]).toEqual([3, false]);
    d.launch({ x: 0, y: 1.6, z: 0 }, 0);
    d.dive();
    expect(d.recall()).toBe(false);
    expect(d.count).toBe(2);
  });
  it('배터리가 다하면 떨어진다', () => {
    const d = up();
    expect(fly(d, DRONE.battery - 1)).toBeNull();
    expect(fly(d, 2)?.t).toBe('expire');
    expect(d.active).toBe(false);
  });
  it('조준선에 든 차만 잡고, 등지면 놓친다', () => {
    const v = car();
    const d = up(Math.PI, -60);
    fly(d, 2, still, [v]);
    expect(d.target).toBe(v);
    d.yaw = 0;
    fly(d, DT, still, [v]);
    expect(d.target).toBeNull();
  });
  it('조금 빗나가게 돌진해도 잡은 차로 휘어 들어가고, 달리는 차의 앞을 겨눈다', () => {
    for (const speed of [0, VEHICLES.car.speed]) {
      const v = Object.assign(car('car', -Math.PI / 2), { speed });
      const d = up(Math.PI + 0.16, -60);
      fly(d, 2, still, [v]);
      expect(d.target).toBe(v);
      expect(d.dive()).toBe(true);
      let hit: DroneEvent | null = null;
      for (let t = 0; !hit && t < 5; t += DT) {
        v.x += speed * DT;
        hit = d.step(DT, still, [v], []);
      }
      expect(hit).toMatchObject({ t: 'hit', v });
    }
  });
  it('표적 없이 돌진하면 눈앞의 벽이나 땅에서 터진다', () => {
    const wall = { x0: -9, y0: 0, z0: -31, x1: 9, y1: 30, z1: -30, mat: 'concrete' } as const;
    const d = up();
    fly(d, 2);
    d.dive();
    const e = fly(d, 5, still, [], [wall]);
    expect(e).toMatchObject({ t: 'crash' });
    expect(e!.at.z).toBeCloseTo(-30, 0);
    const g = up();
    fly(g, 2);
    g.pitch = -0.7;
    g.dive();
    expect(fly(g, 5)).toMatchObject({ t: 'crash' });
  });
  it('몰다가 벽이나 땅을 스치면 튕길 뿐 터지지 않는다', () => {
    const wall = { x0: -9, y0: 0, z0: -11, x1: 9, y1: 30, z1: -10, mat: 'concrete' } as const;
    const d = up();
    expect(fly(d, 6, ahead, [], [wall])).toBeNull();
    expect(d.z).toBeGreaterThan(-10);
    d.pitch = -1.2;
    expect(fly(d, 4, ahead, [], [wall])).toBeNull();
    expect(d.y).toBeGreaterThanOrEqual(DRONE.floor);
  });
  it('전파가 닿는 거리와 천장을 넘지 못한다', () => {
    const d = up(-Math.PI / 2);
    d.pitch = 0.2;
    fly(d, DRONE.battery - 1, { ...ahead, sprint: true });
    expect(Math.hypot(d.x, d.z)).toBeLessThanOrEqual(DRONE.range + 1e-6);
    expect(d.y).toBeLessThanOrEqual(DRONE.ceiling);
  });
});

describe('대열을 상대로', () => {
  it('전차와 장갑차를 한 방에 부수고 격파로 센다', () => {
    for (const kind of ['tank', 'car'] as const) {
      const { m, s, go } = front();
      const v = park(m, kind, 30, 0);
      m.launch(s);
      go(2);
      expect(m.dive(v)).toBe(true);
      const ev = go(4);
      expect(v.alive).toBe(false);
      expect(m.kills).toEqual({ front: 0, side: 0, rear: 0, other: 1 });
      expect([m.drone.kills, m.drone.dives, m.killed]).toEqual([1, 1, 1]);
      expect(ev.some((e) => e.t === 'wreck' && e.by === 'drone')).toBe(true);
    }
  });
  it('조종간과 시선으로 몰아 들이받을 수 있다', () => {
    const { m, s, go } = front();
    const v = park(m, 'tank', 60, 0, 0);
    m.launch(s);
    m.stick = { mx: 0, mz: 1, sprint: false };
    m.drone.yaw = Math.atan2(-(v.x - m.drone.x), -(v.z - m.drone.z));
    go(2.5);
    m.drone.pitch = -Math.atan2(m.drone.y - 1, Math.hypot(v.x - m.drone.x, v.z - m.drone.z));
    go(DT);
    expect(m.drone.target).toBe(v);
    expect(m.dive()).toBe(true);
    expect(drones(go(4)).at(-1)!.ev).toBe('hit');
    expect(v.alive).toBe(false);
  });
  it('같은 키로 띄우고, 다시 누르면 불러들여 한 기를 돌려받는다', () => {
    const { m, s, go } = front();
    const ev: AtkEvent[] = [];
    expect(m.useDrone(s)).toBe(true);
    ev.push(...go(2));
    expect(m.useDrone(s)).toBe(true);
    ev.push(...go(1));
    expect(drones(ev).map((e) => e.ev)).toEqual(['launch', 'back']);
    expect([m.drone.phase, m.drone.count]).toEqual(['idle', DRONE.count]);
  });
  it('모는 동안 몸은 숙이고, 내려놓으면 띄우기 전의 자세로 돌아온다', () => {
    for (const low of [false, true]) {
      const { m, s, go } = front();
      s.player.crouch = low;
      m.launch(s);
      go(0.5);
      expect(s.player.crouch).toBe(true);
      m.recall();
      m.stand(s);
      expect(s.player.crouch).toBe(low);
    }
  });
  it('차 바로 옆에 떨어지면 절반이 들어가고, 멀면 다치지 않는다', () => {
    for (const [off, want] of [[4.5, VEHICLES.tank.hp - DRONE.damage / 2], [14, VEHICLES.tank.hp]] as const) {
      const { m, s, go } = front();
      const v = park(m, 'tank', 30, 0);
      m.launch(s);
      Object.assign(m.drone, { x: 30, y: 9, z: off, vx: 0, vz: 0, pitch: -1.5 });
      m.drone.dive(null);
      expect(drones(go(2)).at(-1)!.ev).toBe('crash');
      expect(v.hp).toBe(want);
    }
  });
  it('배터리가 다하면 아무도 다치지 않고 한 기가 줄어든다', () => {
    const { m, s, go } = front();
    const v = park(m, 'tank', 30, 0);
    m.launch(s);
    const ev = go(DRONE.battery + 0.2);
    expect(drones(ev).at(-1)!.ev).toBe('expire');
    expect([v.hp, m.drone.count]).toEqual([VEHICLES.tank.hp, DRONE.count - 1]);
  });
  it('다 쓰면 띄우지 못하고, 파도 하나를 막으면 두 기를 더 받는다', () => {
    const { m, s } = front(false);
    m.drone.count = 0;
    expect(m.launch(s)).toBe(false);
    expect(drones(m.events).at(-1)!.ev).toBe('empty');
    m.kill(s, 2);
    expect(m.drone.count).toBe(DRONE.supply);
    // 한 번쯤 빗나가도 드론만으로 끝낼 수 있다
    expect(DRONE.count + DRONE.supply * (WAVES.length - 1)).toBeGreaterThan(ARMOR_TOTAL);
  });
  it('격파 수와 남은 수와 기록이 로켓 격파와 함께 맞아떨어진다', () => {
    const { m, s, go } = front(false);
    m.kill(s, 1);
    m.rouse(s);
    const v = m.nearest(s)!;
    m.launch(s);
    m.dive(v);
    for (let t = 0; t < 20 && v.alive; t += 1) go(1);
    expect(m.kills).toMatchObject({ side: 1, other: 1 });
    expect([m.killed, m.left]).toEqual([2, ARMOR_TOTAL - 2]);
    expect(m.record()).toMatchObject({ kills: 2, side: 1, rear: 0, fired: 0 });
  });
});
