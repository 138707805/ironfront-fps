import { describe, expect, it } from 'vitest';
import { buildBunker } from '../src/core/bunkermap';
import { buildDepot, DEPOT_PLAN } from '../src/core/depotmap';
import { OFFICE, OUTAGE, UNDERGROUND } from '../src/core/environment';
import { GLARE, glareOf, lampDim } from '../src/core/glare';
import type { Layout } from '../src/core/layout';
import { makeNav } from '../src/core/sim';
// @ts-expect-error node의 형식 정의는 이 저장소에 없다. 파일을 읽는 데만 쓴다.
import { readFileSync } from 'node:fs';

const read = (p: string): string => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8') as string;
const EDGE = -40.5;
const depot = buildDepot();
const bunker = buildBunker();
/** 고치기 전의 문 옆 등 */
const OLD = { halo: 1.6, emissive: 1.5 };
const bright = (c: number): number => Math.max(c >> 16, (c >> 8) & 255, c & 255) / 255;

describe('문 밖의 후광과 발광', () => {
  const g = glareOf(depot, OFFICE, EDGE);
  it('사무동 문 옆에는 등이 둘 있고 문의 양쪽에 선다', () => {
    const door = g.lamps.filter((l) => l.x > -42.5);
    expect(door.map((l) => Math.sign(l.z)).sort()).toEqual([-1, 1]);
  });
  it('가장 큰 후광도 상한을 넘지 않고, 예전의 3분의 1보다 작다', () => {
    expect(g.maxGlow).toBeGreaterThan(0);
    expect(g.maxGlow).toBeLessThanOrEqual(GLARE.halo);
    expect(g.maxGlow).toBeLessThan(OLD.halo / 3);
  });
  it('발광면은 흰색까지 타지 않는다', () => {
    expect(g.emissive).toBeGreaterThan(0.3);
    expect(g.emissive).toBeLessThanOrEqual(GLARE.emissive);
    expect(g.emissive).toBeLessThan(OLD.emissive * 0.6);
  });
  it('벽을 비추는 등불도 함께 어두워진다', () => {
    expect(g.street).toBeGreaterThan(0);
    expect(g.street).toBeLessThan(OFFICE.street * 0.35);
  });
  it('주변광과 노출은 환경의 값 그대로다', () => expect([g.ambient, g.exposure]).toEqual([OFFICE.ambient.power, OFFICE.exposure]));
  it.each(depot.lamps.filter((l) => l.x < EDGE).map((l) => [l.x, l.z, l.s] as const))('문 밖의 등 (%d, %d)의 후광 %d은 상한 안이다', (_x, _z, s) => expect(s).toBeLessThanOrEqual(GLARE.halo));
  it.each(depot.boxes.filter((b) => b.glow && b.x < EDGE).map((b) => [b.x, b.z, b.c] as const))('문 밖의 발광면 (%d, %d)은 색이 있어 하얗게 날지 않는다', (_x, _z, c) => {
    expect(bright(c) * 1.5).toBeLessThanOrEqual(GLARE.emissive);
    // 따뜻한 색: 붉은 몫이 파란 몫보다 훨씬 크다
    expect(c >> 16).toBeGreaterThan((c & 255) * 2);
  });
  // 후광은 화면에서 거리에 반비례한다. 등과 문 가운데는 3m 떨어져 있다.
  it.each([['시작 지점', -49.5], ['문 4m 앞', -44.75], ['문 1.8m 앞', -42.55]] as const)('%s에서 후광이 문 가운데를 덮지 않는다', (_n, x) => {
    for (const l of depot.lamps.filter((q) => q.x < EDGE && q.x > -42.5)) {
      const d = Math.hypot(l.x - x, l.z);
      const edge = Math.abs(Math.atan2(l.z, l.x - x));
      expect(Math.atan2(l.s * OFFICE.lamp * 0.5, d)).toBeLessThan(edge * 0.5);
    }
  });
  it('실내의 작업등은 그대로 밝다', () => {
    const inner = depot.lamps.filter((l) => l.x >= EDGE);
    expect(inner.length).toBeGreaterThan(8);
    expect(Math.max(...inner.map((l) => l.s))).toBeGreaterThan(0.6);
  });
});

describe('제9막 벙커의 정문', () => {
  const g = glareOf(bunker, UNDERGROUND, -46.5);
  it('같은 기준으로 낮췄다', () => {
    expect(g.lamps.length).toBeGreaterThan(0);
    expect(g.maxGlow).toBeLessThanOrEqual(GLARE.halo);
    expect(g.emissive).toBeLessThanOrEqual(GLARE.emissive);
  });
});

describe('환경의 비율은 그대로다', () => {
  it('사무동이 지하보다 밝고, 정전은 훨씬 어둡다', () => {
    expect(OFFICE.ambient.power).toBeGreaterThan(UNDERGROUND.ambient.power);
    expect(OFFICE.street / OUTAGE.street).toBeGreaterThan(5);
    expect(OFFICE.sky.power / OUTAGE.sky.power).toBeGreaterThan(10);
  });
  it('지하의 고정값', () => expect(UNDERGROUND).toMatchObject({ label: '지하 벙커', exposure: 1.1, lamp: 1, street: 0.22 }));
});

describe('셈', () => {
  it.each([[0.9, 1], [1.6, 1], [0.45, 0.25], [0, 0]] as const)('후광 %d의 등은 둘레를 %d배로 비춘다', (s, k) => expect(lampDim(s)).toBeCloseTo(k, 6));
  it('문 밖의 등이 없으면 모두 0이다', () => {
    const none = glareOf({ lamps: [], boxes: [] } as unknown as Layout, OFFICE, EDGE);
    expect([none.lamps.length, none.maxGlow, none.emissive, none.street]).toEqual([0, 0, 0, 0]);
  });
  it('어두운 환경에서는 후광도 줄어든다', () => expect(glareOf(depot, OUTAGE, EDGE).maxGlow).toBeLessThanOrEqual(glareOf(depot, OFFICE, EDGE).maxGlow));
  it('등은 어두워져도 길은 이어져 있다', () => {
    const nav = makeNav(depot);
    const path = nav.path(nav.nearest({ x: -49.5, y: 0, z: 0 }), nav.nearest({ x: -38, y: 0, z: 0 }));
    expect(path.length).toBeGreaterThan(0);
  });
});

describe('배선', () => {
  it('화면은 후광의 크기로 등불의 세기를 줄인다', () => expect(read('src/view/world.ts')).toContain('lampDim'));
  it('판의 상태와 훅이 같은 셈을 내보인다', () => {
    expect(read('src/missions/ct.ts')).toContain('glareOf(this.game.layout, this.game.env, SITE.inside)');
    expect(read('src/game.ts')).toMatch(/ctGlare: \(/);
  });
  it('문의 계획은 손대지 않았다', () => expect(DEPOT_PLAN.sectors.length).toBeGreaterThan(1));
});
