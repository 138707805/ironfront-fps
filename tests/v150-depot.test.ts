import { describe, expect, it } from 'vitest';
import { foesOf } from '../src/core/bunkermap';
import { CQB, CQB_TOTAL, CqbMission, sectorAt, type CqbEvent } from '../src/core/cqb';
import { buildDepot, DEPOT_PLAN } from '../src/core/depotmap';
import { idleInput, makeNav, Sim } from '../src/core/sim';
import { blocked } from '../src/core/solids';

const map = buildDepot();
const nav = makeNav(map);
const DT = 1 / 30;
const raid = () => {
  const m = new CqbMission(undefined, DEPOT_PLAN);
  const s = new Sim(map, nav, 5, false, undefined, 0, m);
  m.setup(s);
  const go = (sec: number): CqbEvent[] => {
    const out: CqbEvent[] = [];
    for (let t = 0; t < sec - 1e-6; t += DT) {
      s.step(DT, { ...idleInput(), yaw: s.player.yaw });
      out.push(...m.events.splice(0));
      s.events.length = 0;
    }
    return out;
  };
  return { m, s, go };
};
const { doors, sectors } = DEPOT_PLAN;

describe('대테러 작전의 건물', () => {
  it('네 구역에 문이 열 개가 넘고 적이 저마다 자기 구역에 선다', () => {
    expect(sectors.map((q) => q.name)).toEqual(['로비', '사무 구역', '창고', '기계실']);
    expect(doors.length).toBeGreaterThanOrEqual(10);
    expect(foesOf(DEPOT_PLAN)).toBe(sectors.reduce((n, q) => n + q.foes.length, 0));
    for (const q of sectors) for (const f of q.foes) expect(sectorAt(f, sectors)?.no).toBe(q.no);
  });
  it('적과 시작 자리는 걸어서 닿고 벽 속이 아니다', () => {
    const from = nav.nearest(map.bases.ally);
    for (const q of sectors) for (const p of [...q.foes, q.start]) {
      const n = nav.nearest({ x: p.x, y: 0, z: p.z });
      expect(Math.hypot(nav.nodes[n]!.x - p.x, nav.nodes[n]!.z - p.z), `${q.name} ${p.x},${p.z}`).toBeLessThan(0.8);
      expect(nav.path(from, n).length).toBeGreaterThan(0);
    }
  });
  it('문마다 벽이 뚫려 있고, 구역의 경계 셋만 잠겨 있다', () => {
    for (const d of doors) {
      const along = d.axis === 'z' ? { x: 1, z: 0 } : { x: 0, z: 1 };
      const [a, b] = [-0.6, 0.6].map((k) => ({ x: d.x + along.x * k, y: 1.2, z: d.z + along.z * k })) as [{ x: number; y: number; z: number }, { x: number; y: number; z: number }];
      expect(blocked(a, b, map.solids), d.id).toBe(false);
    }
    expect(doors.flatMap((d) => d.gate ?? [])).toEqual([1, 2, 3]);
    expect(new Set(doors.map((d) => d.id)).size).toBe(doors.length);
  });
});

describe('대테러 작전의 진행', () => {
  it('닫힌 문은 막고, 열면 지나갈 수 있고, 잠긴 문은 안 열린다', () => {
    const { m, s, go } = raid();
    const entry = m.doors.find((d) => d.def.id === 'entry')!;
    expect([entry.state, entry.passable]).toEqual(['closed', false]);
    expect(m.openDoor(s, 'entry')).toBe(entry);
    go(1.5);
    expect([entry.state, entry.passable]).toEqual(['open', true]);
    expect(m.openDoor(s, 'gate-1')).toBeNull();
  });
  it('구역을 비우면 다음 경계 문이 풀리고 체크포인트가 남는다', () => {
    const { m, s, go } = raid();
    expect(m.doors.find((d) => d.def.gate === 1)!.locked).toBe(true);
    m.kill(s, 99);
    go(0.3);
    expect(m.secured).toBe(1);
    expect(m.doors.find((d) => d.def.gate === 1)!.locked).toBe(false);
    expect(m.doors.find((d) => d.def.gate === 2)!.locked).toBe(true);
  });
  it('네 구역을 비우면 이기고, 제압 수는 건물의 적 전원이다', () => {
    const { m, s, go } = raid();
    for (let i = 0; i < 4; i++) {
      expect(m.done).toBe(false);
      m.skip(s);
      go(0.2);
    }
    go(CQB.outro + 0.2);
    expect([m.done, m.judge(s)]).toEqual([true, 'ally']);
    expect(m.record().kills).toBe(foesOf(DEPOT_PLAN));
  });
  it('쓰러지면 진다', () => {
    const { m, s, go } = raid();
    s.player.spawnAt = -99;
    s.damage(s.player, 9999, m.foes[0]!.who, false, 'rifle');
    go(0.2);
    expect(m.judge(s)).toBe('enemy');
  });
  it('제9막의 벙커는 그대로다', () => {
    const m = new CqbMission();
    expect(m.plan).not.toBe(DEPOT_PLAN);
    expect(foesOf(m.plan)).toBe(CQB_TOTAL);
  });
});
