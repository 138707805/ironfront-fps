import { describe, expect, it } from 'vitest';
import { clamp } from '../src/core/math';
import { PHYS } from '../src/core/physics';
import { makeNav } from '../src/core/sim';
import { blocked, type Solid } from '../src/core/solids';
import { coverAt } from '../src/core/trench';
import { GUARD_TANK, PATH, pathAt } from '../src/core/trenchcuas';
import { buildTrench, CUTS, DEPTH, DUGOUTS, faces, inTrench, LANES, LINE, PARKED, RAMPS, rimAt, ROOF_TOP, roomAt, scorchAt, STEPS, underRoof } from '../src/core/trenchmap';
import { TrenchWar, WAR } from '../src/core/trenchwar';

const layout = buildTrench();
const nav = makeNav(layout);
const EYE = PHYS.height - 0.2;
const LOW = PHYS.crouchHeight - 0.2;
const bends = LINE.map(([x, z], i) => [i, x, z] as const);
const hits = (s: Solid, x0: number, x1: number, z0: number, z1: number): boolean => s.x0 < x1 && s.x1 > x0 && s.z0 < z1 && s.z1 > z0;

describe('폭발 자국과 구덩이는 참호를 덮지 않는다', () => {
  it.each(DUGOUTS)('덮개 $id에 떨어진 것은 지붕 위에 남는다', (d) => {
    const [x, z] = [(d.x0 + d.x1) / 2, (d.z0 + d.z1) / 2];
    expect(scorchAt(x, ROOF_TOP, z)).toEqual({ y: ROOF_TOP, r: 1.2 });
    expect(scorchAt(x, 0, z).y).toBeLessThan(0.2);
  });
  it('참호 바닥의 자국은 바닥에 깔린다', () => expect(scorchAt(0, 0, 0)).toEqual({ y: 0.08, r: 2.3 }));
  it.each([[0, -1.6], [-26, -8], [11, 5], [44, 3], [-60, -3], [0, -20]])('들판 (%d, %d)의 자국은 참호 가장자리에서 멎는다', (x, z) => {
    const { y, r } = scorchAt(x, DEPTH, z);
    expect(y).toBe(DEPTH);
    expect(r).toBeCloseTo(roomAt(x, z));
    // 자국의 둘레 어디도 참호 안이 아니다
    for (let a = 0; a < 6.28; a += 0.2) expect(inTrench(x + Math.cos(a) * r * 0.98, z + Math.sin(a) * r * 0.98)).toBe(false);
  });
  it('roomAt은 참호 안에서 0이고 밖에서는 거리다', () => {
    expect(roomAt(0, 0)).toBe(0);
    expect(roomAt(0, -51)).toBeGreaterThan(20);
  });
  it.each([1, 2, 3, 4, 5, 9])('씨앗 %d: 처음 패인 구덩이의 흙 테두리가 참호 위로 나오지 않는다', (seed) => {
    const m = new TrenchWar(seed);
    expect(m.craters.length).toBeGreaterThan(8);
    for (const c of m.craters) expect(c.r * 1.25).toBeLessThanOrEqual(roomAt(c.x, c.z) + 1e-6);
  });
});

describe('참호 벽에 틈이 없다', () => {
  const planks = layout.boxes.filter((b) => b.y < DEPTH && Math.min(b.w, b.d) < 0.07 && b.h > 0.3);
  it('참호와 맞닿은 변은 모두 흙과 판자로 덮인다', () => {
    let seen = 0;
    for (const s of layout.terraces!) for (const [axis, fixed, from, to, dir] of [['x', s.z0, s.x0, s.x1, -1], ['x', s.z1, s.x0, s.x1, 1], ['z', s.x0, s.z0, s.z1, -1], ['z', s.x1, s.z0, s.z1, 1]] as const) {
      for (const [p, q] of faces(axis, fixed, from, to, dir)) for (let l = p + 0.05; l < q; l += 0.35) {
        const [x, z] = axis === 'x' ? [l, fixed] : [fixed, l];
        const cover = planks.filter((b) => Math.abs(b.x - x) <= b.w / 2 + 0.08 && Math.abs(b.z - z) <= b.d / 2 + 0.08);
        // 흙판 하나와 판자 석 장
        expect(cover.length, `${axis} ${x.toFixed(2)} ${z.toFixed(2)}`).toBeGreaterThanOrEqual(4);
        expect(cover.some((b) => b.h >= DEPTH - 0.01)).toBe(true);
        seen++;
      }
    }
    expect(seen).toBeGreaterThan(500);
  });
  it('faces는 참호가 닿는 구간만 돌려준다', () => {
    for (const s of layout.terraces!) for (const [p, q] of faces('x', s.z1, s.x0, s.x1, 1)) {
      expect(q).toBeGreaterThan(p);
      expect(inTrench((p + q) / 2, s.z1 + 0.1)).toBe(true);
    }
  });
});

describe('길이 읽힌다', () => {
  it.each(bends.slice(1, -1))('%d번 모퉁이에 흰 띠 말뚝이 서 있다', (_, x, z) => {
    const post = layout.boxes.find((b) => Math.hypot(b.x - x, b.z - z) < 2.2 && Math.abs(b.w - 0.18) < 1e-6 && Math.abs(b.h - 0.34) < 1e-6);
    expect(post).toBeDefined();
    // 말뚝은 벽 쪽에 붙어 길을 막지 않는다
    expect(Math.hypot(post!.x - x, post!.z - z)).toBeGreaterThan(0.8);
  });
  it.each(STEPS.map((s, i) => [i, s] as const))('%d번 사격 발판에 사다리가 서 있다', (_, s) => {
    const rungs = layout.boxes.filter((b) => Math.abs(b.w - 0.52) < 1e-6 && Math.abs(b.h - 0.05) < 1e-6 && b.x > s.x0 && b.x < s.x1 && Math.abs(b.z - s.z0) < 0.3);
    expect(rungs.length).toBeGreaterThanOrEqual(4);
  });
  it.each(DUGOUTS)('덮개 $id의 드나드는 쪽에 흰 문틀이 있다', (d) => {
    const lintel = layout.boxes.filter((b) => Math.abs(b.h - 0.2) < 1e-6 && Math.abs(b.y - 2.14) < 1e-6 && b.x > d.x0 - 0.6 && b.x < d.x1 + 0.6 && b.z > d.z0 - 0.7 && b.z < d.z1 + 0.1);
    expect(lintel.length).toBeGreaterThanOrEqual(1);
  });
  it('모든 덮개는 서로 걸어서 닿는다', () => {
    const at = DUGOUTS.map((d) => nav.nearest({ x: (d.x0 + d.x1) / 2, y: 0, z: d.z0 < 0 || d.z0 > 2 ? (d.z0 + d.z1) / 2 : d.z0 + 1.2 }));
    for (const to of at.slice(1)) expect(nav.path(at[0]!, to).length).toBeGreaterThan(0);
  });
});

describe('서기와 숙이기, 발판의 높낮이', () => {
  it('바닥에 선 눈은 들판 바로 위, 숙인 눈은 들판 아래다', () => {
    expect(EYE).toBeGreaterThan(DEPTH);
    expect(EYE - DEPTH).toBeLessThan(WAR.sniper.above);
    expect(LOW).toBeLessThan(DEPTH);
  });
  it.each(STEPS.map((s, i) => [i, s] as const))('%d번 발판에 서면 내다보이고 숙이면 가린다', (_, s) => {
    const [x, z] = [(s.x0 + s.x1) / 2, (s.z0 + s.z1) / 2];
    const step = layout.solids.find((q) => q.y1 === 0.45 && x > q.x0 && x < q.x1 && z > q.z0 && z < q.z1)!;
    expect(step).toBeDefined();
    const far = { x, y: DEPTH + 1.3, z: z - 30 };
    expect(blocked({ x, y: step.y1 + EYE, z }, far, layout.solids.filter((q) => q.mat === 'dirt' || q.mat === 'sand'))).toBe(false);
    expect(step.y1 + LOW).toBeLessThan(DEPTH);
  });
  it('참호 바닥에서 뛰어올라도 드러난 것이 아니다', () => {
    const apex = PHYS.jumpSpeed ** 2 / (2 * PHYS.gravity);
    expect(apex).toBeLessThan(rimAt(0, 0));
    expect(coverAt({ x: 0, y: apex, z: 0 })).toBe('trench');
    expect(coverAt({ x: 0, y: 0.45 + 0.9, z: -0.8 })).toBe('trench');
    expect(coverAt({ x: 0, y: DEPTH, z: 0 })).toBe('open');
  });
  it.each(RAMPS.map((r, i) => [i, r] as const))('%d번 비탈은 오르는 도중부터 드러난다', (_, r) => {
    const [x, z] = [(r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2];
    expect(rimAt(x, z)).toBe(0.9);
    expect([coverAt({ x, y: 0.4, z }), coverAt({ x, y: 1.1, z })]).toEqual(['trench', 'open']);
  });
  it('inTrench의 여유는 가장자리를 뺀다', () => {
    const c = CUTS[0]!;
    const [x, z] = [(c.x0 + c.x1) / 2, c.z0 + 0.1];
    expect([inTrench(x, z), inTrench(x, z, 0.3)]).toEqual([true, false]);
  });
});

describe('들판의 소품은 전차의 길을 비켜 선다', () => {
  const solids = layout.solids.filter((s) => s.y1 > DEPTH + 0.1 && s.y1 < 30);
  it.each(LANES)('x=%d의 길에 모래주머니도 차도 없다', (x) => {
    const stop = TrenchWar.stopAt(x);
    // 차체의 앞은 멈춘 자리에서 3미터 나온다
    expect(solids.filter((s) => hits(s, x - 1.6, x + 1.6, WAR.tank.from, stop + 2.9))).toEqual([]);
    expect(layout.rocks.filter((r) => Math.abs(r.x - x) < 1.6 + r.s && r.z < stop)).toEqual([]);
  });
  it.each(LANES)('x=%d의 길에서 철조망이 끊겨 있다', (x) => {
    const wire = layout.boxes.filter((b) => b.h === 0.03 && b.w === 4 && Math.abs(b.z + 31) < 0.1);
    expect(wire.length).toBeGreaterThan(10);
    expect(wire.filter((b) => Math.abs(b.x - x) < b.w / 2 + 1.5)).toEqual([]);
  });
  it.each(LANES)('x=%d의 전차는 참호 바로 앞, 들판 위에 멈춘다', (x) => {
    const z = TrenchWar.stopAt(x);
    expect(inTrench(x, z + 2.9)).toBe(false);
    expect(roomAt(x, z + 3)).toBeLessThan(4);
  });
  it('전쟁의 길과 지도의 길이 같다', () => expect(WAR.tank.lanes).toBe(LANES));
  it.each(PARKED.map((p, i) => [i, p] as const))('아군 전차 %d에는 보이는 자리에 충돌 상자가 있다', (_, p) => {
    const body = layout.solids.filter((s) => s.mat === 'metal' && Math.abs((s.x0 + s.x1) / 2 - p.x) < 0.01 && Math.abs((s.z0 + s.z1) / 2 - p.z) < 0.01);
    expect(body).toHaveLength(1);
    expect(body[0]!.y0).toBe(DEPTH);
    expect(inTrench(p.x, p.z)).toBe(false);
  });
  it('아군 전차의 자리는 규칙과 그림이 같다', () => {
    expect([GUARD_TANK.x, GUARD_TANK.z]).toEqual([PARKED[0].x, PARKED[0].z]);
    expect(WAR.ally.posts.map(([x, z]) => ({ x, z }))).toEqual(PARKED.slice(1));
  });
  it('길 위의 어디에도 소품의 상자가 튀어나오지 않는다', () => {
    const props = layout.solids.filter((s) => s.y0 < 1.2 && s.y1 > 0.5 && (s.mat === 'wood' || s.mat === 'metal' || s.mat === 'sand'));
    for (let s = 1; s < PATH - 1; s += 0.5) {
      const p = pathAt(s);
      expect(props.filter((q) => Math.hypot(clamp(p.x, q.x0, q.x1) - p.x, clamp(p.z, q.z0, q.z1) - p.z) < PHYS.radius), `s=${s}`).toEqual([]);
    }
  });
  it('덮개의 윗면은 규칙이 아는 높이다', () => {
    for (const d of DUGOUTS) {
      const [x, z] = [(d.x0 + d.x1) / 2, (d.z0 + d.z1) / 2];
      const top = Math.max(...layout.solids.filter((s) => s.y0 >= DEPTH && s.y1 < 4 && x > s.x0 && x < s.x1 && z > s.z0 && z < s.z1).map((s) => s.y1));
      expect(Math.abs(top - ROOF_TOP), d.id).toBeLessThan(0.05);
      expect(underRoof(x, z)).toBe(true);
    }
  });
});
