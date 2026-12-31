import { describe, expect, it } from 'vitest';
import { boundsOf, CABIN_PARTS, CAR, HEAD_PARTS, HULL_PARTS, LAMPS, MATE_PARTS, MATES, nodAt, RAMP_DOWN, RAMP_PARTS, RAMP_SHUT, rampAngle, WHEELS, type Part, type Tag } from '../src/core/assaultcar';
import { SEAT } from '../src/core/landfall';
import { CRAFT, CRAFTS } from '../src/core/landing';
import { BREAKERS, MORTAR, WALL, WRECKS } from '../src/core/landmap';
import { PHYS } from '../src/core/physics';
import { blocked } from '../src/core/solids';
import { carGeo, carRampGeo, farCarGeo, partsGeo } from '../src/view/assaultcar';
import { coast, coastNav } from './coast';

const ALL: Record<string, readonly Part[]> = { 겉차체: HULL_PARTS, 램프: RAMP_PARTS, 실내: CABIN_PARTS, 분대원: MATE_PARTS, 머리: HEAD_PARTS };
const of = (list: readonly Part[], tag: Tag): Part[] => list.filter((p) => p.tag === tag);
/** 부품 하나의 한가운데 z */
const zOf = (p: Part): number => (p.k === 'prism' ? (p.z0 + p.z1) / 2 : p.z);

/** 그 자리에 선 몸(반지름 없이 한가운데 기둥)이 단단한 것에 박히는지 */
const stuck = (x: number, y: number, z: number, h: number): boolean => coast.solids.some((s) => !s.ramp && x > s.x0 && x < s.x1 && z > s.z0 && z < s.z1 && y + h > s.y0 && y + 0.45 < s.y1);

describe('수륙양용 상륙돌격장갑차의 겉모습', () => {
  it.each([['경사 철갑', 'glacis', 2], ['궤도', 'track', 20], ['바퀴', 'wheel', 20], ['앞 유도날', 'vane', 4], ['해치', 'hatch', 3], ['첨탑', 'turret', 4], ['배기', 'exhaust', 2], ['안테나', 'mast', 2], ['푸른 띠', 'band', 2]] as [string, Tag, number][])('%s이(가) 있다', (_, tag, n) => expect(of(HULL_PARTS, tag).length).toBeGreaterThanOrEqual(n));
  it('밑굴림바퀴는 한쪽에 여섯이고 고르게 놓였다', () => {
    expect(WHEELS).toHaveLength(6);
    const gaps = WHEELS.slice(1).map((x, i) => x - WHEELS[i]!);
    for (const g of gaps) expect(g).toBeCloseTo(gaps[0]!, 6);
  });
  it('궤도와 바퀴는 좌우가 같다', () => {
    for (const tag of ['track', 'wheel', 'band'] as Tag[]) {
      const side = (s: number): string[] => of(HULL_PARTS, tag).filter((p) => zOf(p) * s > 0).map((p) => `${p.k} ${p.k === 'prism' ? '' : `${p.x.toFixed(2)} ${p.y.toFixed(2)}`} ${Math.abs(zOf(p)).toFixed(3)}`);
      expect(side(1), tag).toEqual(side(-1));
    }
  });
  it('궤도는 차체 옆 철갑 바깥에 붙어 땅까지 닿는다', () => {
    const b = boundsOf(of(HULL_PARTS, 'track'));
    expect(b.z1).toBeCloseTo(CAR.track, 1);
    expect(b.y0).toBeLessThan(0.03);
    expect(b.x0).toBeLessThan(-5);
    expect(b.x1).toBeGreaterThan(5);
  });
  it('뱃머리 철갑은 위로 갈수록 뒤로 눕는다', () => {
    const [plate] = of(HULL_PARTS, 'glacis');
    if (plate?.k !== 'prism') throw new Error('경사판이 아니다');
    const front = plate.pts.filter(([x]) => x < CAR.bulkhead).sort((a, b) => a[1] - b[1]);
    expect(front.at(-1)![1]).toBeLessThan(CAR.top);
    expect(plate.pts.some(([x, y]) => x === CAR.bulkhead && y === CAR.top)).toBe(true);
  });
  it('유도날은 뱃머리보다 앞에 나와 있다', () => {
    const b = boundsOf(of(HULL_PARTS, 'vane'));
    expect(b.x0).toBeLessThan(CAR.nose - 0.5);
    expect(b.z1 - b.z0).toBeGreaterThan(4);
  });
  it('머리 위가 막힌 밀폐형 차체다', () => {
    const roof = HULL_PARTS.filter((p) => p.k === 'box' && p.tag === 'hull' && p.d > CAR.inner * 2 - 0.1 && p.y > CAR.roof);
    expect(roof.length).toBeGreaterThan(0);
    expect(boundsOf(roof).x1).toBeCloseTo(CAR.lip, 0);
  });
  it('먼 차에서는 잔부품과 바퀴를 빼 삼각형이 1/3 아래로 준다', () => {
    const tris = (g: { index: { count: number } | null; attributes: Record<string, { count: number }> }): number => (g.index?.count ?? g.attributes.position!.count) / 3;
    expect(tris(farCarGeo() as never)).toBeLessThan(tris(carGeo() as never) / 3);
  });
});

describe('후방 램프', () => {
  it('닫히면 지붕 끝에 닿고 열리면 모래에 눕는다', () => {
    expect(rampAngle(0)).toBe(RAMP_SHUT);
    expect(rampAngle(1)).toBeCloseTo(RAMP_DOWN, 9);
    const tip = (a: number): [number, number] => [CRAFT.len / 2 + Math.cos(a) * CRAFT.ramp, CRAFT.deck + Math.sin(a) * CRAFT.ramp];
    const [x, y] = tip(RAMP_SHUT);
    expect(y).toBeCloseTo(CAR.top - 0.12, 2);
    expect(Math.abs(x - CAR.lip)).toBeLessThan(0.3);
    expect(tip(RAMP_DOWN)[1]).toBeCloseTo(0, 2);
  });
  it('열리는 동안 각도는 한쪽으로만 간다', () => {
    for (let k = 0.05; k <= 1; k += 0.05) expect(rampAngle(k)).toBeLessThan(rampAngle(k - 0.05));
  });
  it('차체 안쪽 폭에 꼭 맞고, 미끄럼막이 턱이 있다', () => {
    const b = boundsOf(RAMP_PARTS);
    expect(b.z1).toBeLessThanOrEqual(CAR.inner);
    expect(b.x1).toBeCloseTo(CRAFT.ramp, 1);
    expect(RAMP_PARTS.length).toBeGreaterThan(8);
  });
});

describe('실내', () => {
  it.each([['긴 의자', 'bench', 8], ['갈비', 'rib', 12], ['대갈못', 'rivet', 30], ['배관', 'pipe', 6], ['사슬', 'chain', 12], ['손잡이 끈', 'strap', 20], ['무전기', 'radio', 3], ['유압 실린더', 'piston', 4], ['벽', 'wall', 4]] as [string, Tag, number][])('%s이(가) 있다', (_, tag, n) => expect(of(CABIN_PARTS, tag).length).toBeGreaterThanOrEqual(n));
  it('붉은 실내등 셋이 천장에 한 줄로 켜져 있다', () => {
    expect(LAMPS).toHaveLength(3);
    const red = CABIN_PARTS.filter((p) => p.tag === 'lamp' && (p.glow ?? 0) > 3);
    expect(red).toHaveLength(3);
    for (const p of red) {
      if (p.k !== 'box') throw new Error('상자가 아니다');
      expect(p.y).toBeGreaterThan(2.4);
      expect(p.z).toBe(0);
      const [r, g, b] = [p.c >> 16, (p.c >> 8) & 255, p.c & 255];
      expect(r).toBeGreaterThan(g * 3);
      expect(r).toBeGreaterThan(b * 3);
    }
  });
  it('모든 부품이 철갑 안에 들어 있어 밖으로 비치지 않는다', () => {
    const b = boundsOf(CABIN_PARTS);
    expect(b.z1).toBeLessThan(CAR.outer);
    expect(b.z0).toBeGreaterThan(-CAR.outer);
    expect(b.y1).toBeLessThanOrEqual(CAR.roof + 0.05);
    expect(b.x0).toBeGreaterThanOrEqual(CAR.bulkhead - 0.05);
    expect(b.x1).toBeLessThanOrEqual(CRAFT.len / 2 + 0.2);
  });
  it('의자는 양쪽에서 마주 보고, 사이로 지나갈 통로가 있다', () => {
    const z = of(CABIN_PARTS, 'bench').filter((p) => p.k === 'box' && p.w > 5).map(zOf);
    expect(z.filter((q) => q > 0).length).toBe(z.filter((q) => q < 0).length);
    expect(CAR.bench.z0 * 2).toBeGreaterThan(PHYS.radius * 4);
  });
});

describe('마주 앉은 분대원', () => {
  it('아홉 명이 양쪽에 앉고 플레이어의 자리는 비어 있다', () => {
    expect(MATES).toHaveLength(9);
    expect(MATES.filter((m) => m.side < 0)).toHaveLength(5);
    expect(MATES.filter((m) => m.side > 0)).toHaveLength(4);
    expect(MATES.some((m) => m.side > 0 && Math.abs(m.x - SEAT.x) < 0.9)).toBe(false);
  });
  it('서로 어깨가 겹치지 않고 의자 위에 앉는다', () => {
    for (const a of MATES) {
      expect(a.x).toBeGreaterThan(CAR.bench.x0);
      expect(a.x).toBeLessThan(CAR.bench.x1);
      for (const b of MATES) if (a !== b && a.side === b.side) expect(Math.abs(a.x - b.x)).toBeGreaterThan(0.75);
    }
  });
  it('소총을 무릎 사이에 세워 들고 헬멧을 썼다', () => {
    const gun = boundsOf(of(MATE_PARTS, 'rifle'));
    expect(gun.y1 - gun.y0).toBeGreaterThan(1.2);
    expect(gun.x1 - gun.x0).toBeLessThan(0.2);
    const legs = boundsOf(of(MATE_PARTS, 'leg'));
    expect(gun.x0).toBeGreaterThan(legs.x0);
    expect(gun.x1).toBeLessThan(legs.x1);
    expect(of(HEAD_PARTS, 'head').length).toBeGreaterThanOrEqual(6);
  });
  it('고개를 끄덕이되 저마다 박자가 다르고, 목이 꺾이지 않는다', () => {
    const line = (i: number): number[] => Array.from({ length: 200 }, (_, k) => nodAt(MATES[i]!, k * 0.1).pitch);
    for (let i = 0; i < MATES.length; i++) {
      const p = line(i);
      expect(Math.max(...p) - Math.min(...p)).toBeGreaterThan(0.1);
      expect(Math.max(...p.map(Math.abs))).toBeLessThan(0.6);
    }
    expect(line(0)).not.toEqual(line(1));
  });
  it('충격에는 고개를 더 숙인다', () => expect(nodAt(MATES[0]!, 1, 1).pitch).toBeGreaterThan(nodAt(MATES[0]!, 1).pitch + 0.3));
  it('이따금 옆 사람을 본다', () => {
    const yaw = Array.from({ length: 400 }, (_, k) => Math.abs(nodAt(MATES[2]!, k * 0.1).yaw));
    expect(yaw.filter((y) => y === 0).length).toBeGreaterThan(200);
    expect(Math.max(...yaw)).toBeGreaterThan(0.3);
  });
});

describe('부품표와 지오메트리', () => {
  it.each(Object.entries(ALL))('%s: 값이 모두 수고, 크기가 0보다 크다', (_, parts) => {
    for (const p of parts) {
      if (p.k === 'prism') {
        expect(p.pts.length).toBeGreaterThanOrEqual(4);
        expect(p.pts.flat().every(Number.isFinite)).toBe(true);
        expect(p.z1).toBeGreaterThan(p.z0);
      } else for (const v of p.k === 'box' ? [p.w, p.h, p.d] : [p.r, p.len]) expect(v).toBeGreaterThan(0);
      expect(p.c).toBeGreaterThanOrEqual(0);
      expect(p.c).toBeLessThanOrEqual(0xffffff);
    }
  });
  it.each(Object.entries(ALL))('%s: 한 덩어리로 굽히고 NaN이 없다', (_, parts) => {
    const g = partsGeo(parts);
    const at = g.attributes.position!.array as Float32Array;
    expect(at.length).toBeGreaterThan(0);
    expect(at.every(Number.isFinite)).toBe(true);
    expect(g.attributes.color!.count).toBe(g.attributes.position!.count);
  });
  it('차 한 대는 삼각형 1만 개 아래다', () => {
    for (const g of [carGeo(), carRampGeo(), partsGeo(CABIN_PARTS)]) expect((g.index?.count ?? g.attributes.position!.count) / 3).toBeLessThan(10000);
  });
});

describe('해변에 멈춰 선 장갑차와 방파제 블록', () => {
  const west = (z: number, x: number): { x: number; y: number; z: number } => ({ x, y: 1.1, z });
  it('장갑차 세 대와 블록 여섯이 물가와 방벽 사이에 있다', () => {
    expect(WRECKS).toHaveLength(3);
    expect(BREAKERS.length).toBeGreaterThanOrEqual(5);
    for (const { x } of [...WRECKS, ...BREAKERS]) {
      expect(x).toBeGreaterThan(-50);
      expect(x).toBeLessThan(0);
    }
  });
  it.each(WRECKS.map((w) => [w.x, w.z] as const))('(%d, %d)의 장갑차는 총알과 눈길을 막는다', (x, z) => {
    expect(blocked(west(z, x + 9), west(z, x - 9), coast.solids)).toBe(true);
    expect(stuck(x, 0, z, PHYS.height)).toBe(true);
  });
  it.each(BREAKERS.map((b) => [b.x, b.z] as const))('(%d, %d)의 블록은 앉은 사람을 가리고 선 사람의 총은 막지 않는다', (x, z) => {
    const low = { y: 0.9 };
    expect(blocked({ ...west(z, x + 3), ...low }, { ...west(z, x - 3), ...low }, coast.solids)).toBe(true);
    const s = coast.solids.find((q) => q.mat === 'concrete' && Math.abs((q.x0 + q.x1) / 2 - x) < 0.01 && Math.abs((q.z0 + q.z1) / 2 - z) < 0.01)!;
    expect(s.y1).toBeGreaterThan(PHYS.crouchHeight);
    expect(s.y1).toBeLessThan(1.6);
  });
  it('보이는 차체와 충돌체가 20cm 안에서 맞는다', () => {
    const w = WRECKS[0]!;
    const mine = coast.solids.filter((s) => s.mat === 'metal' && Math.abs((s.x0 + s.x1) / 2 - w.x) < 7.2 && Math.abs((s.z0 + s.z1) / 2 - w.z) < 3 && s.y0 < 2.9);
    const [z0, z1] = [Math.min(...mine.map((s) => s.z0)), Math.max(...mine.map((s) => s.z1))];
    expect(Math.abs(z1 - z0 - CAR.track * 2)).toBeLessThan(0.2);
    expect(Math.abs(Math.max(...mine.map((s) => s.y1)) - CAR.top)).toBeLessThan(0.2);
  });
  it('서로 파묻히지 않는다', () => {
    for (const w of WRECKS) for (const b of BREAKERS) expect(Math.abs(w.x - b.x) > 6.5 || Math.abs(w.z - b.z) > CAR.track + 1.1).toBe(true);
    for (const a of WRECKS) for (const b of WRECKS) if (a !== b) expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(8);
  });
  it('내린 자리에서 방벽 너머까지 걸어갈 길이 있다', () => {
    const to = coastNav.nearest({ x: WALL.x1 + 3, y: 0, z: 0 });
    for (const c of CRAFTS) expect(coastNav.path(coastNav.nearest({ x: c.x + 10, y: 0, z: c.z }), to).length).toBeGreaterThan(5);
  });
  it('박격포는 방벽 뒤에 있다', () => expect(MORTAR.x).toBeGreaterThan(WALL.x1 + 10));
  it('봇의 길목은 어느 것도 새 구조물에 박혀 있지 않다', () => {
    for (const n of coastNav.nodes) expect(stuck(n.x, n.y, n.z, 1), `${n.x},${n.z}`).toBe(false);
  });
});
