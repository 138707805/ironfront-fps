import { describe, expect, it } from 'vitest';
import { AntitankMission, buildCrossroads, makeVehicle, VEHICLES, type AtkEvent, type VehicleKind } from '../src/core/antitank';
import { FIRE, FireField } from '../src/core/incendiary';
import { idleInput, makeNav, Sim } from '../src/core/sim';
import type { Solid } from '../src/core/solids';
import { of, place, quiet, run } from './helpers';

const O = { x: 0, y: 0, z: 0 };
const wall: Solid = { x0: 1, y0: 0, z0: -5, x1: 1.3, y1: 3, z1: 5, mat: 'concrete' };
const map = buildCrossroads();
const nav = makeNav(map);

describe('불길', () => {
  it('7초 동안 타고 꺼진다', () => {
    const f = new FireField();
    f.addZone(O);
    f.step(FIRE.life - 0.1);
    expect(f.zones).toHaveLength(1);
    expect(f.step(0.2).map((e) => e.t)).toEqual(['done']);
    expect(f.idle).toBe(true);
  });
  it('반경 안에서만 뜨겁고, 겹쳐도 더 뜨거워지지 않는다', () => {
    const f = new FireField();
    f.addZone(O);
    f.addZone(O);
    expect(f.dpsAt({ x: 3.5, y: 0, z: 0 })).toBe(FIRE.foot);
    expect(f.dpsAt({ x: 3.7, y: 0, z: 0 })).toBe(0);
    expect(f.dpsAt({ x: 3.7, y: 0, z: 0 }, 'armor', 1.35)).toBe(FIRE.armor);
  });
  it('위층과 벽 너머에는 닿지 않는다', () => {
    const f = new FireField([wall]);
    f.addZone(O);
    expect(f.dpsAt({ x: 0, y: 3, z: 0 })).toBe(0);
    expect(f.dpsAt({ x: 2, y: 0, z: 0 })).toBe(0);
    expect(f.dpsAt({ x: -2, y: 0, z: 0 })).toBe(FIRE.foot);
  });
  it('여섯 곳까지만 타고, 한꺼번에 끌 수 있다', () => {
    const f = new FireField();
    for (let i = 0; i < 9; i++) f.addZone({ x: i * 10, y: 0, z: 0 });
    expect(f.zones).toHaveLength(FIRE.max);
    f.clear();
    expect(f.idle).toBe(true);
  });
  it('바닥에 떨어지면 바로 그 자리에 번진다', () => {
    const f = new FireField();
    f.throw({ x: 0, y: 1.6, z: 0, vx: 10, vy: 3, vz: 0 });
    let t = 0;
    while (f.idle && t < 5) {
      f.step(1 / 60);
      t += 1 / 60;
    }
    expect(t).toBeLessThan(1.1);
    expect(f.zones[0]!.x).toBeGreaterThan(5);
    expect(f.zones[0]!.y).toBeLessThan(0.2);
  });
  it('벽에 먼저 맞으면 1.2초 안에 그 아래 바닥에 번진다', () => {
    const f = new FireField([{ ...wall, x0: 4, x1: 4.3, y1: 12 }]);
    f.throw({ x: 0, y: 6, z: 0, vx: 14, vy: 6, vz: 0 });
    let hit = -1;
    let lit = -1;
    for (let t = 0; t < 4 && lit < 0; t += 1 / 60) {
      for (const e of f.step(1 / 60)) {
        if (e.t === 'bounce' && hit < 0) hit = t;
        if (e.t === 'pop') lit = t;
      }
    }
    expect(hit).toBeGreaterThan(0);
    expect(lit - hit).toBeLessThanOrEqual(FIRE.fuse + 0.05);
    expect(f.zones[0]!.y).toBeLessThan(0.3);
    expect(f.zones[0]!.x).toBeLessThan(4);
  });
});

describe('불 속의 보병', () => {
  it('적은 초당 26씩 다치고, 끝내 쓰러지면 플레이어의 처치로 남는다', () => {
    const s = quiet();
    const foe = s.soldiers.find((q) => q.team === 'enemy')!;
    place(foe, 0, 0);
    s.fire.addZone(foe);
    s.frozen = true;
    const hits = of(run(s, 3.21), 'hit').filter((e) => e.victim === foe);
    expect((100 - foe.hp) / 3.2).toBeCloseTo(FIRE.foot);
    // 명중음이 쏟아지지 않게 1초에 네 번까지만 모아 준다
    expect(hits.length).toBeLessThanOrEqual(13);
    expect(hits.every((e) => e.cause === 'fire')).toBe(true);
    const kill = of(run(s, 4), 'kill');
    expect(kill.map((e) => [e.by === s.player, e.victim === foe, e.cause])).toEqual([[true, true, 'fire']]);
  });
  it('불 밖의 적과 아군과 플레이어는 다치지 않는다', () => {
    const s = quiet();
    const foe = s.soldiers.find((q) => q.team === 'enemy')!;
    const ally = s.soldiers.find((q) => q.brain && q.team === 'ally')!;
    s.frozen = true;
    s.fire.addZone(O);
    place(s.player, 0, 0.5);
    place(ally, 0, -0.5);
    place(foe, 0, 9);
    run(s, 0.6);
    expect([s.player.hp, ally.hp, foe.hp]).toEqual([100, 100, 100]);
  });
  it('던져서 번지기까지의 사건이 차례로 남는다', () => {
    const s = quiet();
    s.solids.length = 0;
    place(s.player, 0, 0);
    s.throwable = 'incendiary';
    const ev = run(s, 0.02, { throw: true });
    ev.push(...run(s, 10));
    expect(of(ev, 'fire').map((e) => e.ev)).toEqual(['ignite', 'pop', 'done']);
  });
});

const front = (): { m: AntitankMission; s: Sim; go: (sec: number) => AtkEvent[] } => {
  const m = new AntitankMission();
  const s = new Sim(map, nav, 5, false, undefined, 0, m);
  m.setup(s);
  // 다음 파도를 미뤄 두고 직접 세운 차만 본다
  m.wave = 3;
  s.player.hp = 1e6;
  return { m, s, go: (sec) => {
    const out: AtkEvent[] = [];
    for (let t = 0; t < sec - 1e-6; t += 1 / 30) {
      s.step(1 / 30, idleInput());
      out.push(...m.events.splice(0));
    }
    return out;
  } };
};
/** 도로 위에 세워 둔 차 */
const park = (m: AntitankMission, kind: VehicleKind, x = 30, z = -6) => {
  const v = Object.assign(makeVehicle(m.vehicles.length, kind, 'north'), { x, z, held: 0, heldT: 1e6 });
  m.vehicles.push(v);
  return v;
};

describe('불 속의 차량', () => {
  it('초당 34씩 타고, 벗어나도 4초 동안 12씩 더 탄다', () => {
    const f = new FireField();
    f.addZone(O);
    const v = { x: 0, z: 0, burnT: 0 };
    expect(f.burn(v, 0.5)).toBeCloseTo(17);
    expect(v.burnT).toBe(FIRE.burn);
    v.x = 20;
    let after = 0;
    for (let t = 0; t < 6; t += 0.1) after += f.burn(v, 0.1);
    expect(after).toBeCloseTo(FIRE.after * FIRE.burn);
    expect(v.burnT).toBe(0);
  });
  it('불에 닿은 적이 없으면 타지 않는다', () => {
    const v = { x: 0, z: 0, burnT: 0 };
    expect(new FireField().burn(v, 1)).toBe(0);
  });
  it('장갑차는 불길 안에서 3초쯤 만에 부서진다', () => {
    const { m, s, go } = front();
    const v = park(m, 'car');
    s.fire.addZone(v);
    go(2.5);
    expect(v.alive).toBe(true);
    go(1);
    expect(v.alive).toBe(false);
  });
  it('전차는 7초의 불길을 버티지만 남은 화상에 부서진다', () => {
    const { m, s, go } = front();
    const v = park(m, 'tank');
    s.fire.addZone(v);
    go(6.95);
    expect(v.alive).toBe(true);
    expect(v.burnT).toBeGreaterThan(3.8);
    go(4);
    expect(s.fire.idle).toBe(true);
    expect(v.alive).toBe(false);
  });
  it('불이 스치기만 한 전차는 화상을 입고 살아남는다', () => {
    const { m, s, go } = front();
    const v = park(m, 'tank');
    s.fire.addZone(v, 3, 1);
    go(8);
    expect(v.hp).toBeCloseTo(VEHICLES.tank.hp - FIRE.armor - FIRE.after * FIRE.burn, -1);
    expect([v.alive, v.burnT]).toEqual([true, 0]);
  });
  it('타서 부서진 차도 격파로 세고, 잔해가 엄폐물로 남는다', () => {
    const { m, s, go } = front();
    const v = park(m, 'car');
    const solids = s.solids.length;
    s.fire.addZone(v);
    const ev = go(4);
    expect(m.kills).toEqual({ front: 0, side: 0, rear: 0, other: 1 });
    expect([m.killed, m.record().kills, m.record().fired]).toEqual([1, 1, 0]);
    expect(s.solids).toHaveLength(solids + 1);
    expect(ev.filter((e) => e.t === 'wreck').map((e) => e.t === 'wreck' && e.by)).toEqual(['fire']);
  });
});
