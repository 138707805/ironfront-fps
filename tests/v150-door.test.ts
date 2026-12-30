import { describe, expect, it } from 'vitest';
import { DOOR_H } from '../src/core/bunkermap';
import { BUNKER_PLAN, buildBunker, CQB, CqbMission, Door, type CqbPlan, type DoorDef } from '../src/core/cqb';
import { buildDepot, DEPOT_PLAN } from '../src/core/depotmap';
import { arrowOf, doorPrompt, LAMP, lampOf, LEAF, leafPose, SIGN_TEXT, signOf } from '../src/core/doorleaf';
import type { Layout } from '../src/core/layout';
import { idleInput, makeNav, Sim } from '../src/core/sim';

const SITES: readonly [string, CqbPlan, Layout][] = [['벙커', BUNKER_PLAN, buildBunker()], ['대테러 건물', DEPOT_PLAN, buildDepot()]];
const STEPS = Array.from({ length: 21 }, (_, i) => i / 20);
/** 벽을 따라 잰 자리와 벽에서 떨어진 거리 */
const local = (d: DoorDef, p: { x: number; z: number }) => (d.axis === 'z' ? { along: p.z - d.z, out: p.x - d.x } : { along: p.x - d.x, out: p.z - d.z });
/** 문짝의 네 귀퉁이 */
const corners = (d: DoorDef, swings: 1 | -1, t: number) => {
  const { pivot, tip, len } = leafPose(d, swings, t);
  const [ux, uz] = [(tip.x - pivot.x) / len, (tip.z - pivot.z) / len];
  const h = LEAF.thick / 2;
  return [pivot, tip].flatMap((p) => [-h, h].map((k) => local(d, { x: p.x - uz * k, z: p.z + ux * k })));
};

describe.each(SITES)('%s의 경첩', (_, plan, layout) => {
  it('경첩 축은 문틀 안쪽 모서리에 있고 여닫는 내내 제자리다', () => {
    for (const d of plan.doors) for (const s of [1, -1] as const) {
      const { pivot } = leafPose(d, s, 0);
      expect(local(d, pivot).out).toBeCloseTo(0);
      expect(local(d, pivot).along).toBeCloseTo(d.hinge * (d.w / 2 - LEAF.thick / 2));
      for (const t of STEPS) expect(leafPose(d, s, t).pivot, d.id).toEqual(pivot);
    }
  });
  it('닫히면 문틀을 꼭 채운다', () => {
    for (const d of plan.doors) {
      const p = leafPose(d, 1, 0);
      expect(p.angle).toBe(0);
      expect(local(d, p.tip).out).toBeCloseTo(0);
      expect(Math.abs(local(d, p.tip).along + (d.hinge * d.w) / 2), d.id).toBeLessThan(0.02);
    }
  });
  it('다 열리면 벽과 직각이고, 길이는 변하지 않는다', () => {
    for (const d of plan.doors) for (const s of [1, -1] as const) {
      const p = leafPose(d, s, 1);
      expect(p.angle).toBeCloseTo(Math.PI / 2);
      expect(local(d, p.tip).out).toBeCloseTo(s * p.len);
      for (const t of STEPS) {
        const q = leafPose(d, s, t);
        expect(Math.hypot(q.tip.x - q.pivot.x, q.tip.z - q.pivot.z)).toBeCloseTo(p.len);
      }
    }
  });
  it('도는 동안 문틀을 파고들지 않고, 반대쪽으로 꺾이지 않는다', () => {
    for (const d of plan.doors) for (const s of [1, -1] as const) for (const t of STEPS) {
      for (const c of corners(d, s, t)) expect(Math.abs(c.along), `${d.id} ${t}`).toBeLessThanOrEqual(d.w / 2 + 1e-9);
      expect(local(d, leafPose(d, s, t).tip).out * s).toBeGreaterThanOrEqual(0);
    }
  });
  it('쓸고 지나가는 자리에 벽도 가구도 없다', () => {
    for (const d of plan.doors) for (const s of [1, -1] as const) for (const t of STEPS) {
      const { pivot, tip } = leafPose(d, s, t);
      for (let k = 0.1; k <= 1; k += 0.05) {
        const [x, z] = [pivot.x + (tip.x - pivot.x) * k, pivot.z + (tip.z - pivot.z) * k];
        const hit = layout.solids.find((q) => q.y0 < 2 && x > q.x0 && x < q.x1 && z > q.z0 && z < q.z1);
        expect(hit, `${d.id} 쪽 ${s} 정도 ${t}`).toBeUndefined();
      }
    }
  });
  it('충돌 입체는 바닥에서 문 높이까지다', () => {
    for (const def of plan.doors) expect([new Door(def).solid.y0, new Door(def).solid.y1]).toEqual([0, DOOR_H]);
  });
  it('문틀마다 경첩 기둥이 다른 색으로 서 있다', () => {
    for (const d of plan.doors) {
      const post = (s: number) => layout.boxes.find((b) => Math.abs(b.h - DOOR_H) < 1e-6 && Math.abs(local(d, b).along - s * (d.w / 2 + 0.05)) < 1e-6 && Math.abs(local(d, b).out) < 1e-6);
      expect(post(1), d.id).toBeDefined();
      expect(post(-1), d.id).toBeDefined();
      expect(post(d.hinge)!.c).not.toBe(post(-d.hinge)!.c);
    }
  });
});

describe('회전 방향', () => {
  const def = BUNKER_PLAN.doors[0]!;
  it('누가 어디서 밀고 당겨도 경첩은 바뀌지 않고 도는 쪽만 바뀐다', () => {
    const seen = new Set<string>();
    for (const x of [-48, -45]) for (const z of [-0.6, 0.6]) for (const dir of ['push', 'pull'] as const) {
      const d = new Door(def);
      d.set(true, dir, { x, z });
      expect(d.hinge).toBe(def.hinge);
      seen.add(`${x} ${dir} ${d.swings}`);
    }
    expect([...seen].sort()).toEqual(['-45 pull 1', '-45 push -1', '-48 pull -1', '-48 push 1']);
  });
  it('밀면 손잡이 끝이 여는 사람에게서 멀어지고, 당기면 다가온다', () => {
    const me = { x: def.x - 1.5, z: def.z };
    for (const dir of ['push', 'pull'] as const) {
      const d = new Door(def);
      d.set(true, dir, me);
      const dist = (t: number): number => Math.abs(leafPose(def, d.swings, t).tip.x - me.x);
      if (dir === 'push') expect(dist(1)).toBeGreaterThan(dist(0));
      else expect(leafPose(def, d.swings, 1).tip.x).toBeLessThan(def.x);
    }
  });
  it('모형의 회전값은 문짝이 뻗은 쪽과 같다', () => {
    for (const d of BUNKER_PLAN.doors) for (const t of STEPS) {
      const { pivot, tip, ry, len } = leafPose(d, 1, t);
      expect(pivot.x + Math.cos(ry) * len).toBeCloseTo(tip.x);
      expect(pivot.z - Math.sin(ry) * len).toBeCloseTo(tip.z);
    }
  });
  it('범위를 벗어난 열림 정도는 끝에서 멈춘다', () => {
    expect(leafPose(def, 1, -1)).toEqual(leafPose(def, 1, 0));
    expect(leafPose(def, 1, 3)).toEqual(leafPose(def, 1, 1));
  });
});

describe('표시', () => {
  const def = BUNKER_PLAN.doors[0]!;
  const gate = BUNKER_PLAN.doors.find((d) => d.gate)!;
  it('상태는 열림·닫힘·잠김 셋이고 여닫는 중에는 가려는 쪽을 적는다', () => {
    const d = new Door(def);
    expect(SIGN_TEXT[signOf(d)]).toBe('닫힘');
    d.set(true);
    expect([d.state, SIGN_TEXT[signOf(d)]]).toEqual(['opening', '열림']);
    d.step(9);
    d.set(false);
    expect([d.state, SIGN_TEXT[signOf(d)]]).toEqual(['closing', '닫힘']);
    expect(SIGN_TEXT[signOf(new Door(gate))]).toBe('잠김');
  });
  it('램프는 잠김 빨강, 닫힘 주황, 지나갈 수 있으면 초록이다', () => {
    const d = new Door(def);
    expect(lampOf(d)).toBe(LAMP.closed);
    d.set(true);
    d.step(CQB.swing * 0.2);
    expect(lampOf(d)).toBe(LAMP.closed);
    d.step(9);
    expect(lampOf(d)).toBe(LAMP.open);
    expect(lampOf(new Door(gate))).toBe(LAMP.locked);
    expect(new Set(Object.values(LAMP)).size).toBe(3);
  });
  it('문틈은 열릴수록 넓어진다', () => {
    const gaps = STEPS.map((t) => leafPose(def, 1, t).gap);
    expect(gaps[0]).toBe(0);
    for (let i = 1; i < gaps.length; i++) expect(gaps[i]!).toBeGreaterThan(gaps[i - 1]!);
    expect(gaps.at(-1)).toBeCloseTo(def.w);
  });
  it('안내는 상태에 따라 여는 쪽이나 닫기를 적는다', () => {
    const d = new Door(def);
    expect(doorPrompt(d, true, false)).toBe('E 문 열기 — 안쪽으로 · Q 바깥쪽으로');
    expect(doorPrompt(d, true, true)).toBe('문 열기 — 안쪽으로 · 바깥쪽으로');
    d.set(true);
    d.step(9);
    expect(doorPrompt(d, false, false)).toBe('E 문 닫기');
    expect(doorPrompt(new Door(gate), false, false)).toContain('잠김');
  });
  it('바닥 화살표는 닫힌 문에서는 밀 쪽, 열린 문에서는 열린 쪽을 가리킨다', () => {
    const d = new Door(def);
    expect(arrowOf(d, { x: def.x - 2, z: 0 })).toBe(1);
    expect(arrowOf(d, { x: def.x + 2, z: 0 })).toBe(-1);
    d.set(true, 'pull', { x: def.x - 2, z: 0 });
    d.step(9);
    for (const x of [-2, 2]) expect(arrowOf(d, { x: def.x + x, z: 0 })).toBe(-1);
  });
});

describe('기존 규칙은 그대로다', () => {
  it('구역을 비우면 그 구역의 문이 풀리고, 열린 문만 길이 된다', () => {
    const map = buildBunker();
    const m = new CqbMission();
    const s = new Sim(map, makeNav(map), 3, false, undefined, 0, m);
    m.setup(s);
    const g = m.doors.find((d) => d.def.id === 'gate-1')!;
    expect([g.locked, s.solids.includes(g.solid)]).toEqual([true, true]);
    m.kill(s, 99);
    s.step(1 / 30, idleInput());
    expect(g.locked).toBe(false);
    expect(m.openDoor(s, 'gate-1')).toBe(g);
    for (let i = 0; i < 30; i++) s.step(1 / 30, idleInput());
    expect([g.state, s.solids.includes(g.solid)]).toEqual(['open', false]);
  });
});
