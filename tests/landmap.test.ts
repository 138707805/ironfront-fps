import { describe, expect, it } from 'vitest';
import { CLIFF, SHORE, WADE } from '../src/core/landmap';
import { CRAFTS } from '../src/core/landing';
import { HALF_X, HALF_Z } from '../src/core/layout';
import { chestOf, covers } from '../src/core/pillbox';
import { Radio } from '../src/core/radio';
import { rayWorld, topAt } from '../src/core/solids';
import { DAWN, RADIO } from '../src/story';
import { coast, coastNav, quietCoast } from './coast';
import { of, place, run } from './helpers';

const spawns = coast.coast!.spawns;
/** 자리의 바닥 높이 */
const floorAt = (x: number, z: number, from: number): number => {
  const h = rayWorld({ x, y: from, z }, { x: 0, y: -1, z: 0 }, from, coast.solids);
  return h ? from - h.t : 0;
};
/** 첫 스폰에서 걸어서 닿는 모든 칸 */
const walked = (() => {
  const seen = new Set([coastNav.nearest(spawns[0]!.ally)]);
  for (const n of seen) for (const m of coastNav.neighbors(n)) seen.add(m);
  return [...seen].map((n) => coastNav.nodes[n]!);
})();
const steps = (p: { x: number; y: number; z: number }) => walked.filter((n) => Math.hypot(n.x - p.x, n.z - p.z) < 1.6 && Math.abs(n.y - p.y) < 0.6).length;

describe('해안 맵', () => {
  it('서쪽 바다에서 동쪽 절벽으로 거점이 차례로 놓인다', () => {
    const [a, b, c] = coast.points;
    expect(coast.mode).toBe('landing');
    expect([a!.id, b!.id, c!.id]).toEqual(['A', 'B', 'C']);
    expect(CRAFTS[0].x).toBeLessThan(SHORE);
    expect(SHORE).toBeLessThan(a!.x);
    expect(a!.x).toBeLessThan(b!.x);
    expect(b!.x).toBeLessThan(CLIFF.x);
    expect(CLIFF.x).toBeLessThan(c!.x);
    expect(c!.y).toBe(CLIFF.y);
  });
  it('거점과 모든 단계의 스폰은 걸을 수 있는 바닥 위에 있다', () => {
    for (const p of [...coast.points, ...spawns.flatMap((s) => [s.ally, s.enemy])]) {
      expect(steps(p)).toBeGreaterThan(0);
      // 거점 한가운데에는 깃대가 서 있어 한 걸음 옆을 잰다
      expect(floorAt(p.x + 1.5, p.z + 1.5, p.y + 1.2)).toBeCloseTo(p.y, 1);
    }
  });
  it('봇의 길찾기가 모든 스폰에서 모든 거점까지 이어진다', () => {
    for (const s of spawns) for (const from of [s.ally, s.enemy]) for (const p of coast.points) {
      const end = coastNav.path(coastNav.nearest(from), coastNav.nearest(p)).at(-1)!;
      expect(Math.hypot(end.x - p.x, end.z - p.z)).toBeLessThan(2);
      expect(Math.abs(end.y - p.y)).toBeLessThan(0.6);
    }
  });
  it('해변에서 절벽까지 걸어서 이어지지만, 깊은 바다와 맵 밖으로는 나갈 수 없다', () => {
    expect(walked.length).toBeGreaterThan(8000);
    expect(walked.some((n) => n.x < SHORE - 4)).toBe(true);
    for (const n of walked) {
      expect(n.x).toBeGreaterThan(WADE);
      expect(Math.abs(n.x)).toBeLessThan(HALF_X);
      expect(Math.abs(n.z)).toBeLessThan(HALF_Z);
    }
  });
  it('엄폐물은 땅에 닿아 있고 전장 안에 있다', () => {
    expect(coast.covers.length).toBeGreaterThan(40);
    for (const kind of ['crate', 'sandbag', 'barrel']) expect(coast.covers.some((c) => c.kind === kind)).toBe(true);
    for (const { solid: s } of coast.covers) {
      const [x, z] = [(s.x0 + s.x1) / 2, (s.z0 + s.z1) / 2];
      expect(Math.abs(x)).toBeLessThan(HALF_X);
      expect(Math.abs(z)).toBeLessThan(HALF_Z);
      const under = Math.max(0, ...coast.solids.filter((o) => o !== s && x > o.x0 && x < o.x1 && z > o.z0 && z < o.z1).map((o) => topAt(o, x, z)).filter((y) => y <= s.y0 + 0.05));
      expect(s.y0 - under).toBeLessThan(0.05);
    }
  });
  it('토치카의 총구는 자기 몸체 밖에 있고, 첫 전선은 사선으로 덮인다', () => {
    const { pillboxes } = coast.coast!;
    for (const d of pillboxes) {
      const { solid: s } = d;
      expect(d.x > s.x0 && d.x < s.x1 && d.z > s.z0 && d.z < s.z1).toBe(false);
    }
    const a = coast.points[0]!;
    let seen = 0;
    for (let i = 0; i < 64; i++) {
      const r = (i % 4) * 2 + 1;
      const man = { x: a.x + Math.cos(i) * r, y: 0, z: a.z + Math.sin(i) * r, height: 1.8 };
      if (pillboxes.some((d) => covers(d, man, coast.solids))) seen++;
    }
    // 전부 보이면 점령할 수 없고, 하나도 안 보이면 있으나 마나다
    expect(seen).toBeGreaterThan(8);
    expect(seen).toBeLessThan(56);
  });
  it('첫 스폰에 선 순간에는 어떤 토치카에도 잡히지 않는다', () => {
    const { ally } = spawns[0]!;
    for (let i = 0; i < 24; i++) {
      const man = { x: ally.x + Math.cos(i) * 5, y: 0, z: ally.z + Math.sin(i) * 5, height: 1.8 };
      for (const d of coast.coast!.pillboxes) expect(covers(d, man, coast.solids), `${d.id} ${chestOf(man).x}`).toBe(false);
    }
  });
  it('철조망에 걸리면 느려지고 조금 다친다', () => {
    const s = quietCoast();
    s.pillboxes.forEach((b) => (b.active = false));
    const w = coast.coast!.wires[0]!;
    place(s.player, (w.x0 + w.x1) / 2, (w.z0 + w.z1) / 2);
    expect(s.paceOf(s.player)).toBeLessThan(s.player.loadout.def.pace / 2);
    const ev = run(s, 1);
    expect(of(ev, 'wire').length).toBeGreaterThan(0);
    expect(s.player.hp).toBeLessThan(100);
    expect(s.player.hp).toBeGreaterThan(80);
    place(s.player, -44, 0);
    expect(s.paceOf(s.player)).toBe(s.player.loadout.def.pace);
  });
});

describe('해안 작전의 글과 무전', () => {
  it('거점 이름이 맵과 같고, 새로 쓴 글에 외부 고유명사가 없다', () => {
    expect(DAWN.places.map((p) => [p.id, p.name])).toEqual(coast.points.map((p) => [p.id, p.name]));
    const text = JSON.stringify(DAWN);
    const english = text.replace(/"[a-z]+":/g, '').match(/[A-Za-z]+/g) ?? [];
    expect(english.filter((w) => !['A', 'B', 'C'].includes(w))).toEqual([]);
  });
  it('브리핑은 세 컷이고 8~10초다', () => {
    expect(DAWN.briefing).toHaveLength(3);
    const sec = DAWN.briefing.reduce((n, c) => n + c.sec, 0);
    expect(sec).toBeGreaterThanOrEqual(8);
    expect(sec).toBeLessThanOrEqual(10);
  });
  it('전선이 열리면 노바가 다음 목표를 알리고, 점령 무전과 겹치지 않는다', () => {
    const s = quietCoast();
    const r = new Radio(DAWN.places);
    s.captureStage();
    for (const e of s.events) r.hear(e, s);
    const said = [];
    for (let t = 0; t < 12; t += 0.1) {
      const toast = r.update(t);
      if (toast) said.push(toast);
    }
    expect(said.map((t) => t.kind)).toEqual(['breachOpen']);
    expect(said[0]!.text).toContain('돌파구');
  });
  it('토치카를 부수면 무전이 온다', () => {
    const s = quietCoast();
    const r = new Radio(DAWN.places);
    const b = s.pillboxes[0]!;
    s.damagePillbox(b, b.hp, s.player, b.def);
    for (const e of s.events) r.hear(e, s);
    expect(r.update(0)?.kind).toBe('pillboxDown');
    expect(RADIO.pillboxDown.length).toBeGreaterThan(0);
  });
});
