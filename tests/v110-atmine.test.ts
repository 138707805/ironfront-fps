import { describe, expect, it } from 'vitest';
import { AntitankMission, ARMOR_TOTAL, buildCrossroads, makeVehicle, VEHICLES, type AtkEvent, type VehicleKind } from '../src/core/antitank';
import { aheadOf, MINE, MineField, mineProgress, mineSpot, under } from '../src/core/atmine';
import { CROSS_AT, roadAt } from '../src/core/crossmap';
import { idleInput, makeNav, Sim } from '../src/core/sim';
import type { Solid } from '../src/core/solids';

const map = buildCrossroads();
const nav = makeNav(map);
const DT = 1 / 30;
const front = (still = true) => {
  const m = new AntitankMission();
  const s = new Sim(map, nav, 5, false, undefined, 0, m);
  m.setup(s);
  if (still) m.wave = 3;
  Object.assign(s.player, { x: -20, z: 0, hp: 1e6, spawnAt: -99 });
  const go = (sec: number): AtkEvent[] => {
    const out: AtkEvent[] = [];
    for (let t = 0; t < sec - 1e-6; t += DT) {
      s.step(DT, { ...idleInput(), yaw: s.player.yaw });
      out.push(...m.events.splice(0));
    }
    return out;
  };
  return { m, s, go };
};
const park = (m: AntitankMission, kind: VehicleKind, x: number, z: number) => {
  const v = Object.assign(makeVehicle(m.vehicles.length, kind, 'north'), { x, z, held: 0, heldT: 1e6 });
  m.vehicles.push(v);
  return v;
};
const mines = (ev: AtkEvent[]) => ev.filter((e): e is Extract<AtkEvent, { t: 'mine' }> => e.t === 'mine');
const box: Solid = { x0: 1, y0: 0, z0: -1, x1: 2, y1: 2, z1: 1, mat: 'concrete' };

describe('지뢰 묻기', () => {
  it('0.6초 묻고 0.8초 뒤에 장전된다', () => {
    const f = new MineField();
    const m = f.place({ x: 0, y: 0, z: 0 })!;
    f.step(0.3, []);
    expect([m.state, m.armed, mineProgress(m)]).toEqual(['placing', false, 0.5]);
    f.step(0.35, []);
    expect([m.state, m.armed]).toEqual(['armed', false]);
    expect(f.step(0.5, [])).toEqual([]);
    expect(f.step(0.3, []).map((e) => e.t)).toEqual(['armed']);
    expect(m.armed).toBe(true);
  });
  it('세 개를 묻으면 더 없다', () => {
    const f = new MineField();
    expect([0, 1, 2, 3].map((x) => !!f.place({ x: x * 9, y: 0, z: 0 }))).toEqual([true, true, true, false]);
    expect(f.left).toBe(0);
  });
  it('바라보는 쪽 1.8m 앞에 묻는다', () => {
    const { m, s } = front();
    const mine = m.placeMine(s)!;
    expect(Math.hypot(mine.x - s.player.x, mine.z - s.player.z)).toBeCloseTo(MINE.ahead);
    expect(mine.x).toBeGreaterThan(s.player.x);
    expect(aheadOf({ x: 0, y: 0, z: 0, yaw: 0 }).z).toBeCloseTo(-MINE.ahead);
  });
  it('벽 속에는 묻지 못하고, 벽 너머로 손을 뻗지도 못한다', () => {
    expect(mineSpot(1.5, 0, [box])).toBeNull();
    expect(mineSpot(0.8, 0, [box])).toBeNull();
    expect(mineSpot(2.6, 0, [box], { x: 0.5, y: 0, z: 0 })).toBeNull();
    expect(mineSpot(2.6, 0, [box])).toEqual({ x: 2.6, y: 0, z: 0 });
  });
  it('못 묻으면 수가 줄지 않고, 안내할 사건이 남는다', () => {
    const { m, s } = front();
    const d = aheadOf(s.player);
    s.solids.push({ x0: s.player.x + 0.5, y0: 0, z0: d.z - 0.5, x1: d.x + 0.5, y1: 2, z1: d.z + 0.5, mat: 'wood' });
    expect(m.placeMine(s)).toBeNull();
    expect(m.mines.left).toBe(MINE.count);
    expect(mines(m.events).map((e) => e.ev)).toEqual(['bad']);
  });
  it('엄폐물이 1.8m 앞을 막고 있으면 그 앞까지 당겨 묻는다', () => {
    const { m, s } = front();
    const d = aheadOf(s.player);
    s.solids.push({ x0: d.x - 0.2, y0: 0, z0: d.z - 1, x1: d.x + 0.8, y1: 1.1, z1: d.z + 1, mat: 'wood' });
    const mine = m.placeMine(s)!;
    expect(mine.x - s.player.x).toBeGreaterThan(0.8);
    expect(mine.x).toBeLessThan(d.x - 0.2 - MINE.size);
  });
  it('묻는 동안에는 다음 것을 꺼내지 못한다', () => {
    const { m, s, go } = front();
    expect(m.placeMine(s)).not.toBeNull();
    expect(m.placeMine(s)).toBeNull();
    go(0.7);
    s.player.z += 3;
    expect(m.placeMine(s)).not.toBeNull();
  });
  it('묻고, 장전되고, 터지는 사건이 차례로 남는다', () => {
    const { m, s, go } = front();
    m.placeMine(s, { x: 30, z: -6 });
    const ev = [...m.events.splice(0), ...go(1.6)];
    park(m, 'car', 30, -6);
    ev.push(...go(0.1));
    expect(mines(ev).map((e) => e.ev)).toEqual(['place', 'armed', 'blast']);
  });
});

describe('밟은 차', () => {
  const step = (kind: VehicleKind, gap: number) => {
    const { m, s, go } = front();
    const mine = m.placeMine(s, { x: 30, z: -6 })!;
    go(1.6);
    const v = park(m, kind, 30 + gap, -6);
    const ev = go(0.2);
    return { m, s, go, mine, v, ev };
  };
  it('장갑차는 2.3m, 전차는 2.8m 안에 들면 터진다', () => {
    const at = { x: 0, z: 0 };
    expect([2.2, 2.4].map((x) => under(at, { x, z: 0, kind: 'car' }))).toEqual([true, false]);
    expect([2.7, 2.9].map((x) => under(at, { x, z: 0, kind: 'tank' }))).toEqual([true, false]);
    expect(step('car', 2.5).mine.state).toBe('armed');
    expect(step('tank', 2.5).mine.state).not.toBe('armed');
  });
  it('장갑차는 한 발에 부서지고 격파로 센다', () => {
    const { m, v, ev } = step('car', 0);
    expect(v.alive).toBe(false);
    expect([m.killed, m.kills.other, m.left]).toEqual([1, 1, ARMOR_TOTAL - 1]);
    expect(ev.some((e) => e.t === 'wreck' && e.by === 'mine')).toBe(true);
  });
  it('전차는 220을 입고 4초 동안 멈춘다', () => {
    const { v, m } = step('tank', 0);
    expect(v.hp).toBe(VEHICLES.tank.hp - MINE.damage);
    expect(v.alive).toBe(true);
    expect(v.trackedT).toBeGreaterThan(3.7);
    expect(m.killed).toBe(0);
  });
  it('궤도가 끊긴 전차는 4초 뒤에야 다시 달린다', () => {
    const { m, go } = front();
    const v = makeVehicle(0, 'tank', 'north');
    const at = roadAt('north', 60);
    m.vehicles.push(Object.assign(v, { s: 60, x: at.x, z: at.z, trackedT: MINE.track }));
    go(3.9);
    expect([v.s, v.speed]).toEqual([60, 0]);
    go(2);
    expect(v.s).toBeGreaterThan(62);
  });
  it('두 번째 지뢰를 밟은 전차는 부서진다', () => {
    const { m, s, go, v } = step('tank', 0);
    m.placeMine(s, { x: 30, z: -6 });
    go(1.6);
    expect([v.alive, m.kills.other]).toEqual([false, 1]);
  });
  it('장전되기 전에는 밟아도 터지지 않는다', () => {
    const { m, s, go } = front();
    const mine = m.placeMine(s, { x: 30, z: -6 })!;
    const v = park(m, 'car', 30, -6);
    go(1);
    expect([mine.armed, v.alive]).toEqual([false, true]);
    go(0.6);
    expect(v.alive).toBe(false);
  });
  it('한 번 터진 지뢰는 사라지고 다시 터지지 않는다', () => {
    const { m, go, mine } = step('car', 0);
    go(1);
    expect(mine.state).toBe('gone');
    const v = park(m, 'car', 30, -6);
    go(0.5);
    expect(v.alive).toBe(true);
  });
  it('사람이 곁에 있으면 함께 다친다', () => {
    const { m, s, go } = front();
    s.player.hp = 100;
    m.placeMine(s);
    go(1.6);
    expect(s.player.hp).toBe(100);
    expect(m.blastMine(s)).not.toBeNull();
    expect(s.player.hp).toBeLessThan(100);
  });
  it('플레이어가 밟아서는 터지지 않는다', () => {
    const { m, s, go } = front();
    const mine = m.placeMine(s)!;
    Object.assign(s.player, { x: mine.x, z: mine.z });
    go(2.5);
    expect(mine.armed).toBe(true);
  });
});

describe('교차로에서', () => {
  it('바로 터뜨리기는 장전된 가까운 것부터 고르고, 없으면 null이다', () => {
    const { m, s, go } = front();
    expect(m.blastMine(s)).toBeNull();
    const far = m.placeMine(s, { x: 30, z: -6 })!;
    const near = m.placeMine(s, { x: 4, z: 0 })!;
    expect(m.blastMine(s)).toBeNull();
    go(1.6);
    expect(m.blastMine(s, 99)).toBeNull();
    expect(m.blastMine(s)).toBe(near);
    expect(m.blastMine(s, far.id)).toBe(far);
  });
  it('파도 하나를 막으면 지뢰를 하나 더 받는다', () => {
    const { m, s } = front(false);
    m.kill(s, 1);
    expect(m.mines.left).toBe(MINE.count);
    m.kill(s, 1);
    expect(m.mines.left).toBe(MINE.count + 1);
  });
  it('큰길에 묻어 두면 제 길로 달려온 장갑차가 스스로 밟는다', () => {
    const { m, s, go } = front(false);
    // 갈림길 앞, 두 차로의 가운데
    const at = roadAt('north', CROSS_AT - 14);
    const mine = m.placeMine(s, { x: at.x, z: at.z })!;
    let t = 0;
    while (mine.state !== 'gone' && t < 60) {
      go(0.5);
      t += 0.5;
    }
    expect(mine.state).toBe('gone');
    expect(m.kills.other).toBe(1);
  });
  it('지뢰만으로 마지막 차를 부숴도 임무가 끝난다', () => {
    const { m, s, go } = front(false);
    m.kill(s, ARMOR_TOTAL - 1);
    expect(m.done).toBe(false);
    let v = m.alive[0];
    for (let t = 0; t < 12 && !v; t += 0.5) {
      go(0.5);
      v = m.alive[0];
    }
    Object.assign(v!, { x: 30, z: -6, held: 0, heldT: 1e6, hp: 100 });
    m.placeMine(s, { x: 30, z: -6 });
    const ev = go(2);
    expect([m.done, m.killed, m.left]).toEqual([true, ARMOR_TOTAL, 0]);
    expect(ev.some((e) => e.t === 'done')).toBe(true);
  });
});
