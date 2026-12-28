import { describe, expect, it } from 'vitest';
import { AntitankMission, buildCrossroads, makeVehicle, rayVehicle, VEHICLES, WAVES, type AtkEvent, type VehicleKind } from '../src/core/antitank';
import { DRONE } from '../src/core/atdrone';
import { CQB } from '../src/core/cqb';
import { FIRE } from '../src/core/incendiary';
import { makeBody, PHYS, stepBody, type Body, type MoveInput } from '../src/core/physics';
import { idleInput, makeNav, Sim } from '../src/core/sim';
import type { Solid } from '../src/core/solids';
import { spreadOf, WEAPONS } from '../src/core/weapons';

const DT = 1 / 60;
const map = buildCrossroads();
const nav = makeNav(map);

describe('숙이기', () => {
  const idle: MoveInput = { dirX: 0, dirZ: 0, jump: false, sprint: false, ads: false, slide: false };
  const run = (b: Body, sec: number, i: Partial<MoveInput> = {}, solids: Solid[] = []): Body => {
    for (let t = 0; t < sec; t += DT) stepBody(b, { ...idle, ...i }, DT, solids);
    return b;
  };
  const tap = (b: Body, i: Partial<MoveInput> = {}, solids: Solid[] = []): void => void stepBody(b, { ...idle, ...i, slide: true }, DT, solids);

  it('멈춰 서서 누르면 숙이고, 다시 누르면 일어선다', () => {
    const b = makeBody(0, 0, 0);
    tap(b);
    run(b, 0.6);
    expect([b.crouch, b.height]).toEqual([true, PHYS.crouchHeight]);
    tap(b);
    run(b, 0.6);
    expect([b.crouch, b.height]).toEqual([false, PHYS.height]);
  });
  it('숙인 채로는 느리게 걷고, 걷다가 눌러도 미끄러지지 않고 숙인다', () => {
    const b = run(makeBody(0, 0, 0), 1, { dirZ: 1 });
    tap(b, { dirZ: 1 });
    expect([b.crouch, b.slideT]).toEqual([true, 0]);
    run(b, 1, { dirZ: 1 });
    expect(Math.hypot(b.vx, b.vz)).toBeLessThanOrEqual(PHYS.crouch + 0.01);
  });
  it('달리다가 누르면 예전처럼 미끄러진다', () => {
    const b = run(makeBody(0, 0, 0), 1, { dirZ: 1, sprint: true });
    tap(b, { dirZ: 1, sprint: true });
    expect(b.slideT).toBeGreaterThan(0);
    expect(b.crouch).toBe(false);
  });
  it('뛰거나 달리면 먼저 일어선다', () => {
    for (const i of [{ jump: true }, { sprint: true, dirZ: 1 }]) {
      const b = makeBody(0, 0, 0);
      tap(b);
      run(b, 0.3);
      stepBody(b, { ...idle, ...i }, DT, []);
      expect(b.crouch).toBe(false);
      expect(b.vy).toBeLessThanOrEqual(0);
    }
  });
  it('낮은 천장 아래에서는 일어서지 못한다', () => {
    const roof: Solid = { x0: -5, y0: 1.4, z0: -5, x1: 5, y1: 2, z1: 5, mat: 'concrete' };
    const b = makeBody(0, 0, 0);
    tap(b);
    run(b, 0.6);
    tap(b, {}, [roof]);
    run(b, 0.5, {}, [roof]);
    expect([b.crouch, b.height]).toEqual([true, PHYS.crouchHeight]);
  });
  it('숙이면 총이 덜 퍼지고 발소리가 작다', () => {
    const at = { ads: 0, speed: 0, airborne: false, bloom: 0 };
    expect(spreadOf(WEAPONS.rifle, { ...at, crouch: true })).toBeLessThan(spreadOf(WEAPONS.rifle, at));
    expect(CQB.hear.crouch).toBeLessThan(CQB.hear.walk);
  });
});

const front = () => {
  const m = new AntitankMission();
  const s = new Sim(map, nav, 5, false, undefined, 0, m);
  m.setup(s);
  m.wave = WAVES.length;
  Object.assign(s.player, { hp: 1e6, spawnAt: -99 });
  const go = (sec: number): AtkEvent[] => {
    const out: AtkEvent[] = [];
    for (let t = 0; t < sec - 1e-6; t += 1 / 30) {
      s.step(1 / 30, { ...idleInput(), yaw: s.player.yaw, pitch: s.player.pitch });
      out.push(...m.events.splice(0));
    }
    return out;
  };
  const park = (kind: VehicleKind, x: number, z: number, heading = 0) => {
    const v = Object.assign(makeVehicle(m.vehicles.length, kind, 'north'), { x, z, heading, held: heading, heldT: 1e6 });
    m.vehicles.push(v);
    return v;
  };
  const lob = (yaw: number, pitch: number): void => {
    s.throwable = 'incendiary';
    s.step(1 / 30, { ...idleInput(), yaw, pitch, throw: true });
  };
  return { m, s, go, park, lob };
};

describe('전차에 던진 소이탄', () => {
  it('차체에 맞으면 그 자리에서 깨지고, 바로 다치고, 유효타를 알린다', () => {
    const { m, s, go, park, lob } = front();
    const v = park('tank', s.player.x + 14, s.player.z);
    lob(-Math.PI / 2, 0.05);
    const ev = go(1);
    expect(ev.filter((e) => e.t === 'ignite')).toHaveLength(1);
    expect(v.hp).toBeLessThanOrEqual(VEHICLES.tank.hp - FIRE.direct);
    expect(s.fire.cans).toHaveLength(0);
    expect(s.fire.zones[0]!.on).toBe(v);
    expect(m.kills.other).toBe(0);
  });
  it('한 병이면 전차도 끝내 타서 부서지고 화재 격파로 센다', () => {
    const { m, s, go, park, lob } = front();
    const v = park('tank', s.player.x + 14, s.player.z);
    lob(-Math.PI / 2, 0.05);
    const ev = go(FIRE.life + 1);
    expect(v.alive).toBe(false);
    expect(ev.some((e) => e.t === 'wreck' && e.by === 'fire')).toBe(true);
    expect(m.kills.other).toBe(1);
  });
  it('불은 달리는 차를 따라간다', () => {
    const { s, go, park, lob } = front();
    const v = park('tank', s.player.x + 14, s.player.z);
    lob(-Math.PI / 2, 0.05);
    go(1);
    v.x += 20;
    go(0.2);
    expect(s.fire.zones[0]!.x).toBeCloseTo(v.x, 0);
  });
  it('참호에서 던져 30m 가까이 닿는다', () => {
    const { s, go, lob } = front();
    const from = s.player.x;
    lob(-Math.PI / 2, 0.55);
    go(4);
    const z = s.fire.zones[0]!;
    expect(z.on).toBeUndefined();
    expect(z.x - from).toBeGreaterThan(26);
  });
  it('빗나가면 예전처럼 바닥에 불이 번지고 차는 그대로다', () => {
    const { s, go, park, lob } = front();
    const v = park('tank', s.player.x + 16, s.player.z + 14);
    lob(-Math.PI / 2, 0.05);
    const ev = go(1.5);
    expect(ev.some((e) => e.t === 'ignite')).toBe(false);
    expect(v.hp).toBe(VEHICLES.tank.hp);
  });
  it('차체 상자는 부풀린 만큼만 넓어진다', () => {
    const v = Object.assign(makeVehicle(0, 'tank', 'north'), { x: 0, z: 0, heading: 0 });
    const o = { x: VEHICLES.tank.w + 0.2, y: 0.8, z: -10 };
    expect(rayVehicle(o, { x: 0, y: 0, z: 1 }, v, 30)).toBeNull();
    expect(rayVehicle(o, { x: 0, y: 0, z: 1 }, v, 30, 0.3)).not.toBeNull();
  });
});

describe('빈 하늘로 돌진한 드론', () => {
  it('몇 초 안에 끝나 플레이어에게 시점을 돌려준다', () => {
    const { m, s, go } = front();
    m.launch(s);
    go(1.5);
    expect(m.dive()).toBe(true);
    const ev = go(DRONE.reach + 0.5);
    expect(m.drone.active).toBe(false);
    expect(ev.some((e) => e.t === 'drone' && (e.ev === 'expire' || e.ev === 'crash'))).toBe(true);
  });
});

describe('숙여서 숨기', () => {
  it('참호에서 숙이면 20m 밖의 차에서 보이지 않는다', () => {
    const { s, go, park } = front();
    const v = park('tank', 40, 7, Math.PI / 2);
    go(0.5);
    const up = v.sees;
    s.player.crouch = true;
    go(1);
    expect([up, v.sees]).toEqual([true, false]);
  });
});
