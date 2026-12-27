import { describe, expect, it } from 'vitest';
import { hurtJammer, JAMMER, JAMMERS, jamming, makeJammer } from '../src/core/jammer';
import { HALF_X, HALF_Z } from '../src/core/layout';
import { yawTo } from '../src/core/math';
import { makeNav, Sim } from '../src/core/sim';
import { layout, nav, of, place, run } from './helpers';

const actNav = makeNav(layout, JAMMERS.map((j) => j.solid));
const act2 = (): Sim => {
  const s = new Sim(layout, actNav, 1, false, undefined, 2);
  for (const b of s.soldiers) if (b.brain) Object.assign(b, { alive: false, respawnT: Infinity });
  s.player.spawnAt = -9;
  return s;
};

describe('차단 중계기', () => {
  it('피해가 쌓이고, 0이 되는 순간 한 번만 부서졌다고 알린다', () => {
    const j = makeJammer(JAMMERS[0]!);
    expect(hurtJammer(j, JAMMER.hp - 1)).toBe(false);
    expect([j.hp, j.alive]).toEqual([1, true]);
    expect(hurtJammer(j, 50)).toBe(true);
    expect([j.hp, j.alive]).toEqual([0, false]);
    expect(hurtJammer(j, 50)).toBe(false);
  });
  it('전파 방해는 남은 수에 비례하고, 중계기가 없는 맵에서는 0이다', () => {
    const list = JAMMERS.map(makeJammer);
    expect(jamming(list)).toBe(1);
    hurtJammer(list[0]!, 999);
    expect(jamming(list)).toBeCloseTo(2 / 3);
    list.forEach((j) => hurtJammer(j, 999));
    expect(jamming(list)).toBe(0);
    expect(jamming([])).toBe(0);
  });
  it('세 기가 맵 안에 서로 떨어져 서 있고 다른 입체와 겹치지 않는다', () => {
    expect(JAMMERS).toHaveLength(3);
    for (const { id, x, z, solid: a } of JAMMERS) {
      expect(Math.abs(x) < HALF_X - 5 && Math.abs(z) < HALF_Z - 5, id).toBe(true);
      expect(layout.solids.some((b) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 + 0.05 < b.y1 && a.y1 > b.y0 && a.z0 < b.z1 && a.z1 > b.z0), id).toBe(false);
      for (const o of JAMMERS) if (o.id !== id) expect(Math.hypot(o.x - x, o.z - z)).toBeGreaterThan(40);
    }
  });
  it('아군 본부에서 모든 중계기 앞까지 걸어갈 수 있다', () => {
    for (const j of JAMMERS) {
      const to = actNav.nearest({ x: j.x, y: 0, z: j.z });
      const path = actNav.path(actNav.nearest(layout.bases.ally), to);
      expect(path.length, j.id).toBeGreaterThan(0);
      expect(Math.hypot(path.at(-1)!.x - j.x, path.at(-1)!.z - j.z)).toBeLessThan(4);
    }
  });
  it('2막에만 서 있다', () => {
    expect(new Sim(layout, nav, 1).jammers).toHaveLength(0);
    expect(new Sim(layout, nav, 1).jam).toBe(0);
    expect(act2().jammers.map((j) => j.def.id)).toEqual(['J1', 'J2', 'J3']);
    expect(act2().jam).toBe(1);
  });
  it('총으로 쏘면 부서지고, 그 자리의 충돌도 사라진다', () => {
    const s = act2();
    const j = s.jammers[0]!;
    const { x, z, solid } = j.def;
    place(s.player, x - 6, z);
    const yaw = yawTo(6, 0);
    const n = s.solids.length;
    const ev = of(run(s, 8, { fire: true, yaw, pitch: 0, reload: false }), 'jammer');
    expect(ev.filter((e) => e.broke)).toHaveLength(1);
    expect(ev.length).toBeGreaterThan(3);
    expect(ev[0]!.by).toBe(s.player);
    expect(s.solids).toHaveLength(n - 1);
    expect(s.solids.includes(solid)).toBe(false);
  });
  it('폭발은 멀리까지 닿고, 아군 폭발에만 다친다', () => {
    const s = act2();
    const { x, z } = s.jammers[1]!.def;
    s.explode({ x: x + 2, y: 1, z }, s.soldiers.find((b) => b.team === 'enemy')!, 'grenade');
    expect(s.jammers[1]!.hp).toBe(JAMMER.hp);
    s.explode({ x: x + 2, y: 1, z }, s.player, 'grenade');
    expect(s.jammers[1]!.hp).toBeLessThan(JAMMER.hp);
    expect(s.jammers[0]!.hp).toBe(JAMMER.hp);
  });
  it('이미 부서진 중계기는 더 부서지지 않는다', () => {
    const s = act2();
    const j = s.jammers[2]!;
    s.damageJammer(j, 999, s.player, j.def);
    const n = s.solids.length;
    s.events.length = 0;
    s.damageJammer(j, 999, s.player, j.def);
    expect(s.events).toEqual([]);
    expect(s.solids).toHaveLength(n);
  });
});
