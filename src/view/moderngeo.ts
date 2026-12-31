import * as THREE from 'three';
import { BOAT, ISLE, SHIP, SITES } from '../core/modern';
import { fbm, isleField, noiseD, rain, slump } from '../render/erosion';
import { DECK, dress, RAILS, SKIN, type Skin } from '../render/pbr';
import { GeoBuilder } from './build';
import { loft } from './planes';

export type Rib = readonly [z: number, low: number, high: number];
const I = new THREE.Matrix4();
export const GLASS = 0x1c2830;
export const [STEEL, DARK, LAMP, WARM, RED, GREEN, EMBER] = [0xa4adb2, 0x2a3035, 0xfff1cf, 0xffb35a, 0xff3426, 0x34ff7c, 0xd8571c];
/** 배와 기체가 함께 쓰는 색마다의 겉면 */
export const COMMON: Record<number, Skin> = {
  [STEEL]: [SKIN.steel.rough, SKIN.steel.metal], [DARK]: [0.42, 0.75], [GLASS]: [0.08, 0.5],
  [LAMP]: [0.5, 0, 1], [WARM]: [0.5, 0, 1], [RED]: [0.5, 0, 1.4], [GREEN]: [0.5, 0, 1.2], [EMBER]: [0.6, 0, 0.5],
};
/** 가장자리를 잇는 네모 면 */
export const quad = (b: GeoBuilder, p: readonly (readonly [number, number, number])[], c: number): void => {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([0, 1, 2, 0, 2, 3].flatMap((i) => p[i]!), 3));
  b.geo(g, I, c);
};
/** 마디마다 물에 닿는 폭과 윗폭이 다른 배의 옆구리. 뱃머리는 -z. bands: [아래 높이, 위 높이, 색] */
export function sides(b: GeoBuilder, ribs: readonly Rib[], bottom: number, top: number, bands: readonly (readonly [number, number, number])[]): void {
  const w = (r: Rib, y: number): number => r[1] + (r[2] - r[1]) * Math.max(0, (y - bottom) / (top - bottom)) ** 1.4;
  for (let i = 0; i < ribs.length - 1; i++) {
    const [p, q] = [ribs[i]!, ribs[i + 1]!];
    for (const [y0, y1, c] of bands) {
      for (const s of [1, -1]) {
        const f = [[s * w(p, y0), y0, p[0]], [s * w(q, y0), y0, q[0]], [s * w(q, y1), y1, q[0]], [s * w(p, y1), y1, p[0]]] as const;
        quad(b, s < 0 ? f : [...f].reverse(), c);
      }
    }
  }
  const end = ribs.at(-1)!;
  quad(b, [[-w(end, bottom), bottom, end[0]], [w(end, bottom), bottom, end[0]], [w(end, top), top, end[0]], [-w(end, top), top, end[0]]], bands[0]![2]);
}

/* ---------- 전투기 ---------- */
export interface JetPaint {
  base: number;
  dark: number;
  nose: number;
  mark: number;
}
export const OURS: JetPaint = { base: 0x8a97a2, dark: 0x66737e, nose: 0x4b535b, mark: 0x3c86d6 };
export const THEIRS: JetPaint = { base: 0x6d655e, dark: 0x4d4641, nose: 0x34302d, mark: 0xc23a2c };
/** 두 꼬리의 제트 전투기. 기수는 -z, 길이 17m. foe면 갈매기처럼 꺾인 날개를 단다. */
export function jetGeo(p: JetPaint, foe = false): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const add = (axis: 'x' | 'y' | 'z', s: Parameters<typeof loft>[1], c: number, seg = 14, m = I): void => void b.geo(loft(axis, s, seg), m, c, 1, true);
  add('z', [[-9.4, 0.03, 0.03, 0, -0.12], [-8.6, 0.2, 0.2, 0, -0.1], [-7.4, 0.42, 0.42, 0, -0.05]], p.nose, 16);
  add('z', [[-7.4, 0.42, 0.42, 0, -0.05], [-6, 0.62, 0.62], [-4.4, 0.8, 0.82, 0, 0.06], [-2, 0.95, 0.86, 0, 0.04], [1.5, 1.05, 0.78], [5, 0.95, 0.66], [7.4, 0.55, 0.44]], p.base, 18);
  // 등줄기와 흡입구
  add('z', [[-3.2, 0.36, 0.3, 0, 0.72], [-1, 0.5, 0.42, 0, 0.62], [4, 0.36, 0.3, 0, 0.5], [7.2, 0.12, 0.1, 0, 0.36]], p.base, 12);
  for (const s of [-1, 1]) {
    add('z', [[-3.1, 0.46, 0.58, s * 1.22, -0.12], [-1.4, 0.56, 0.64, s * 1.24, -0.1], [3, 0.62, 0.6, s * 1.05, -0.04], [6.6, 0.62, 0.6, s * 0.78, 0]], p.dark, 12);
    b.b(s * 1.22, -0.12, -3.13, 0.72, 0.92, 0.06, 0x101316);
    // 날개
    if (foe) {
      add('x', [[s * 1.2, 2.5, 0.2, 1.2, 0.1], [s * 3.2, 1.75, 0.13, 1.9, 0.85]], p.base, 12);
      add('x', [[s * 3.2, 1.75, 0.13, 1.9, 0.85], [s * 6.4, 0.55, 0.05, 3.5, 0.35]], p.base, 12);
      add('x', [[s * 5.5, 0.85, 0.075, 3.05, 0.49], [s * 6.1, 0.68, 0.07, 3.36, 0.4]], p.mark, 10);
    } else {
      add('x', [[s * 1.2, 2.9, 0.2, 1, 0.02], [s * 3.4, 1.9, 0.12, 2.05, -0.02], [s * 5.9, 0.72, 0.05, 3.2, -0.06]], p.base, 14);
      add('x', [[s * 4.1, 1.6, 0.115, 2.35, -0.03], [s * 4.5, 1.42, 0.105, 2.53, -0.035]], p.mark, 10);
      b.b(s * 5.95, -0.06, 3.1, 0.12, 0.13, 2.5, p.dark);
    }
    // 앞날개 뿌리
    add('x', [[s * 0.7, 1.7, 0.07, -2.6, 0.12], [s * 1.5, 0.7, 0.04, -1.4, 0.1]], p.dark, 8);
    // 수평 꼬리와 기울어진 수직 꼬리
    add('x', [[s * 0.9, 1.35, 0.11, 6.7, 0], [s * 3.5, 0.55, 0.04, 7.9, -0.04]], p.base, 10);
    const cant = new THREE.Matrix4().makeRotationZ(-s * 0.4).setPosition(s * 0.95, 0.35, 0);
    add('y', [[0, 1.55, 0.09, 5.3], [2.7, 0.62, 0.04, 6.8]], p.base, 10, cant);
    add('y', [[1.75, 1, 0.075, 6.25], [2.05, 0.88, 0.068, 6.42]], p.mark, 8, cant);
    // 노즐
    b.tube(s * 0.78, 0, 7.5, 0.56, 1.5, DARK, 16, 0.62).tube(s * 0.78, 0, 8.24, 0.44, 0.06, EMBER, 14);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      b.b(s * 0.78 + Math.cos(a) * 0.57, Math.sin(a) * 0.57, 7.9, 0.06, 0.06, 0.6, STEEL);
    }
    // 날개 밑의 미사일과 받침
    for (const x of foe ? [2.6] : [2.6, 3.9]) {
      const y = foe ? 0.22 : -0.28;
      b.b(s * x, y, 1.9, 0.12, 0.36, 1.6, p.dark).tube(s * x, y - 0.3, 1.6, 0.13, 3, 0xd8dcde, 8).tube(s * x, y - 0.3, 0, 0.02, 0.35, 0xd8dcde, 8, 0.13);
      b.b(s * x, y - 0.3, 2.9, 0.62, 0.03, 0.4, 0xb8bec2).b(s * x, y - 0.3, 2.9, 0.03, 0.62, 0.4, 0xb8bec2);
    }
    b.b(s * (foe ? 6.4 : 5.95), foe ? 0.35 : -0.04, foe ? 3.2 : 1.75, 0.14, 0.12, 0.2, s < 0 ? RED : GREEN);
  }
  // 조종석 안: 등받이와 헬멧, 계기
  b.b(0, 0.92, -4.1, 0.5, 0.5, 0.22, 0x1d2226, 0.2).ball(0, 1.22, -4.45, 0.19, foe ? 0x2a2320 : 0xdfe3e4, 10).b(0, 1.2, -4.62, 0.26, 0.12, 0.08, GLASS).b(0, 0.92, -5.35, 0.56, 0.2, 0.3, 0x14181b);
  b.tube(0.5, 0.42, -5.6, 0.07, 1.4, DARK, 8);
  return dress(b.build(), { ...COMMON, [p.nose]: [0.62, 0.05], [0xd8dcde]: [0.45, 0.1], [0xb8bec2]: [0.4, 0.5] });
}
/** 물방울 모양의 덮개 */
export const canopyGeo = (): THREE.BufferGeometry => loft('z', [[-6.5, 0.05, 0.03, 0, 0.52], [-6, 0.34, 0.36, 0, 0.62], [-5, 0.46, 0.68, 0, 0.72], [-4.2, 0.46, 0.7, 0, 0.72], [-3.2, 0.34, 0.46, 0, 0.76], [-2.6, 0.1, 0.12, 0, 0.86]], 20);
/** 내린 바퀴와 사출 막대, 착함 갈고리 */
export function gearGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  b.limb(0, -0.5, -5.2, 0, -1.9, -5.4, 0.1, 0.08, 0xdfe3e4, 8).limb(0, -1.8, -5.4, 0, -2.2, -6.2, 0.05, 0.05, STEEL, 6);
  for (const s of [-1, 1]) {
    b.geo(new THREE.CylinderGeometry(0.34, 0.34, 0.2, 14).rotateZ(Math.PI / 2), new THREE.Matrix4().makeTranslation(s * 0.18, -1.95, -5.4), 0x15171a);
    b.limb(s * 1, -0.5, 2.2, s * 1.5, -1.75, 2.5, 0.12, 0.1, 0xdfe3e4, 8);
    b.geo(new THREE.CylinderGeometry(0.46, 0.46, 0.32, 16).rotateZ(Math.PI / 2), new THREE.Matrix4().makeTranslation(s * 1.62, -1.84, 2.5), 0x15171a);
  }
  return dress(b.limb(0, -0.4, 5.6, 0, -1.6, 8.6, 0.06, 0.06, STEEL, 6).build(), COMMON);
}
/** 미사일. 앞은 -z. */
export function missileGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  b.tube(0, 0, 0, 0.17, 3.2, 0xe4e7e8, 10).tube(0, 0, -1.85, 0.02, 0.5, 0x3a4046, 10, 0.17);
  for (const a of [0, Math.PI / 2]) b.b(0, 0, 1.3, 0.95, 0.04, 0.5, 0xc4cace, 0, 0, a).b(0, 0, -0.7, 0.66, 0.04, 0.34, 0xc4cace, 0, 0, a);
  return b.build();
}

/* ---------- 항공모함 ---------- */
const GREY = 0x76848e;
/** 위에서 본 갑판의 가장자리 (x, z) */
const EDGE: readonly (readonly [number, number])[] = [[-17, -140], [17, -140], [24, -122], [30, -70], [35, -12], [35, 74], [31, 118], [27, 140], [-20, 140], [-33, 118], [-36, 60], [-36, -8], [-32, -52], [-23, -104]];
/** 갑판 윗면. 무늬가 도면과 맞도록 좌표를 그대로 편다. */
export function flightDeckGeo(): THREE.BufferGeometry {
  const g = new THREE.ShapeGeometry(new THREE.Shape(EDGE.map(([x, z]) => new THREE.Vector2(x, -z)))).rotateX(-Math.PI / 2);
  const p = g.getAttribute('position');
  g.setAttribute('uv', new THREE.Float32BufferAttribute(Array.from({ length: p.count }, (_, i) => [(p.getX(i) + DECK.x) / (DECK.x * 2), 1 - (p.getZ(i) + DECK.z) / (DECK.z * 2)]).flat(), 2));
  return g.translate(0, BOAT.deck, 0);
}
/** 선체와 갑판 옆, 함교, 레일, 등. 원점은 물 위의 배 한가운데다. */
export function carrierGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  sides(b, [[-151, 0.6, 7], [-136, 7, 15], [-104, 13.5, 20], [-50, 17, 24], [40, 18, 25], [112, 17, 23], [138, 13, 20]], -4, 14.2, [[-4, 1.6, 0x5c3330], [1.6, 2.6, 0x23282c], [2.6, 9, GREY], [9, 14.2, 0x6c7983]]);
  // 갑판 옆구리와 밑으로 좁아지는 턱
  EDGE.forEach(([x, z], i) => {
    const [u, w] = EDGE[(i + 1) % EDGE.length]!;
    const y = BOAT.deck;
    quad(b, [[x, y, z], [u, y, w], [u, y - 1.7, w], [x, y - 1.7, z]], 0x59656e);
    quad(b, [[x, y - 1.7, z], [u, y - 1.7, w], [u * 0.68, 13.6, w * 0.985], [x * 0.68, 13.6, z * 0.985]], 0x4a555d);
    // 가장자리의 등과 그물 받침
    const n = Math.ceil(Math.hypot(u - x, w - z) / 9);
    for (let k = 0; k < n; k++) b.b(x + ((u - x) * k) / n, y + 0.1, z + ((w - z) * k) / n, 0.3, 0.22, 0.3, i > 9 || i < 1 ? GREEN : LAMP);
  });
  // 승강기 자리와 배꼬리의 열린 격납고
  for (const z of [-24, 74, 104]) b.b(z === 104 ? 30.5 : 35.4, 16.6, z, 1.4, 0.7, 15, 0x4a555d);
  b.b(0, 9, 138.4, 22, 7, 0.5, 0x14181b).b(-7, 11.4, 138.9, 0.5, 0.4, 0.3, WARM).b(7, 11.4, 138.9, 0.5, 0.4, 0.3, WARM);
  // 레일과 틈
  for (const r of RAILS) {
    const [z, l] = [(r.z0 + r.z1) / 2, r.z0 - r.z1];
    b.b(r.x, 18.02, z, 1.3, 0.05, l, 0x33393d);
    for (const s of [-1, 1]) b.b(r.x + s * 0.36, 18.05, z, 0.42, 0.06, l, STEEL);
  }
  // 착함 줄 넷
  for (let i = 0; i < 4; i++) b.b(3.2 - i * 2, 18.16, 116 - i * 12, 24, 0.07, 0.1, STEEL, 0, 0.16);
  // 착함 유도등: 왼쪽 가장자리의 초록 줄과 가운데의 공
  b.b(-33, 19.6, 46, 0.6, 3, 3.6, DARK);
  for (let i = -3; i <= 3; i++) b.b(-33, 19.8, 47.9, 0.5, i ? 0.3 : 0.8, 0.12, i ? GREEN : WARM).b(-33 + i * 0.7, 19.8, 47.95, 0.4, 0.3, 0.12, i ? GREEN : WARM);
  // 함교 섬
  const X = 25.6;
  b.b(X, 22.4, 33, 9, 9, 34, GREY).b(X, 28.6, 27, 8.4, 4, 18, 0x7f8d97).b(X, 32.4, 25, 7.4, 3.8, 13, GREY).b(X + 0.2, 36, 27, 5, 4, 7, 0x7f8d97);
  // 창: 앞과 왼쪽으로 길게 돌아간다
  for (const [y, z0, w, l] of [[28.9, 18, 8.4, 18], [32.8, 18.5, 7.4, 13]] as const) {
    b.b(X, y, z0 - 0.06, w - 0.5, 1.2, 0.12, GLASS).b(X - w / 2 - 0.05, y, z0 + l / 2 - 0.4, 0.12, 1.2, l - 1.4, GLASS);
    b.b(X, y - 1.1, z0 + l / 2 - 0.4, w + 1.6, 0.18, l + 1.6, 0x59656e);
  }
  // 굴뚝, 돛대, 판 모양 레이다
  b.b(X, 29.5, 43, 6, 6.6, 9, 0x67747d, -0.1).b(X, 33.1, 43.4, 5, 0.8, 7.6, DARK, -0.1);
  b.cyl({ x: X, y: 44, z: 27.5, r0: 0.28, r1: 0.8, h: 13, c: 0x67747d, seg: 8 }).b(X, 42.5, 27.5, 7.4, 0.3, 0.3, 0x67747d).b(X, 46.5, 27.5, 4.6, 0.24, 0.24, 0x67747d);
  b.b(X - 3.2, 43.4, 27.5, 0.5, 1.8, 0.5, 0xdfe3e4).b(X + 3.2, 43.4, 27.5, 0.5, 1.8, 0.5, 0xdfe3e4).ball(X, 39.4, 31.4, 1.5, 0xdfe3e4, 12).ball(X, 51, 27.5, 0.35, RED, 8);
  b.b(X, 39.6, 23.4, 5.6, 2.6, 0.5, 0x4a555d, -0.2).b(X - 2.62, 36.2, 27, 0.14, 2.6, 3.4, 0x4a555d);
  // 번호와 푸른 띠, 갑판을 비추는 등
  b.b(X - 4.56, 24.6, 33, 0.1, 1, 30, 0x3c86d6);
  for (const z of [19, 27, 35, 43, 49]) b.b(X - 4.6, 27.4, z, 0.3, 0.3, 0.7, WARM);
  for (const [x, z] of [[X - 2, 18], [X + 2, 18]] as const) b.b(x, 26.6, z - 1.1, 0.5, 0.3, 0.3, WARM);
  // 견인차와 소방차
  for (const [x, z, c] of [[16, 8, 0xd9b23a], [13.5, 74, 0xd9b23a], [19, -6, 0xb8402f]] as const) {
    b.b(x, 18.85, z, 2, 0.9, 3.6, c).b(x, 19.5, z + 0.9, 1.7, 0.7, 1.3, 0x2a3035);
    for (const [u, w] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) b.b(x + u * 0.9, 18.4, z + w * 1.2, 0.4, 0.7, 0.7, 0x15171a);
  }
  return dress(b.build(), { ...COMMON, [0x33393d]: [0.6, 0.8], [0xdfe3e4]: [0.35, 0.1] }, [SKIN.hull.rough, SKIN.hull.metal]);
}
/** 배기를 막는 판. 원점은 경첩이고 눕혔을 때 -z로 뻗는다. */
export function shieldGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  b.b(0, 0.08, -2.6, 9.6, 0.18, 5.2, 0x59656e);
  for (let i = -2; i <= 2; i++) b.b(i * 1.9, 0.19, -2.6, 0.12, 0.06, 5, DARK).limb(i * 1.9, 0, -3.6, i * 1.9, -2.6, -1, 0.09, 0.09, STEEL, 6, 0);
  return dress(b.build(), COMMON);
}
/** 레일을 달리는 셔틀 */
export const shuttleGeo = (): THREE.BufferGeometry => dress(new GeoBuilder().b(0, 0.16, 0, 0.7, 0.3, 1.8, STEEL).b(0, 0.36, -0.5, 0.3, 0.3, 0.7, 0xd9b23a).build(), COMMON);
/** 갑판 요원: 조끼 색은 인스턴스 색으로 칠한다. 원점은 발밑. */
export function crewGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  b.b(0, 1.18, 0, 0.5, 0.62, 0.32, 0xffffff).ball(0, 1.68, 0, 0.17, 0xffffff, 8).limb(0.27, 1.42, 0, 0.62, 1.12, -0.25, 0.08, 0.07, 0xffffff, 6).limb(-0.27, 1.42, 0, -0.5, 1.86, -0.12, 0.08, 0.07, 0xffffff, 6);
  for (const s of [-1, 1]) b.limb(s * 0.12, 0.88, 0, s * 0.18, 0.06, s * 0.08, 0.1, 0.09, 0x3a4048, 6);
  return b.build();
}

/* ---------- 섬과 발사대, 발사함 ---------- */
export const FIELD = ISLE.r * 3;
/** 깎인 섬의 높이표 */
export const isleTable = (n: number): Float32Array => rain(slump(isleField(ISLE, n, FIELD), n, (FIELD / n) * 1.25, 3), n, n * 70, ISLE.seed);
/** 높이표에서 물 밑을 덜어 낸 땅. 비탈과 높이에 따라 바위·풀·모래를 칠한다. */
export function isleGeo(f: Float32Array, n: number): THREE.BufferGeometry {
  const step = FIELD / (n - 1);
  const p = new Float32Array(n * n * 3);
  const c = new Float32Array(n * n * 3);
  const col = new THREE.Color();
  const mix = new THREE.Color();
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const k = j * n + i;
      const y = f[k]!;
      p.set([ISLE.x + (i / (n - 1) - 0.5) * FIELD, y, ISLE.z + (j / (n - 1) - 0.5) * FIELD], k * 3);
      const at = (u: number, w: number): number => f[Math.min(n - 1, Math.max(0, j + w)) * n + Math.min(n - 1, Math.max(0, i + u))]!;
      const slope = Math.hypot(at(1, 0) - at(-1, 0), at(0, 1) - at(0, -1)) / (2 * step);
      const v = noiseD(i * 0.31, j * 0.31, 9)[0];
      col.setHex(y < 7 ? 0xb8a581 : 0x5b6644).lerp(mix.setHex(0x3f4d33), v * 0.8);
      // 가파르면 바위가 드러나고, 마루는 볕에 바랜다
      col.lerp(mix.setHex(0x7a6c60), Math.min(1, Math.max(0, slope - 0.34) * 2.6)).lerp(mix.setHex(0x9a8c7c), Math.min(0.7, Math.max(0, y - 210) / 300));
      const shade = 0.82 + fbm(i * 0.17, j * 0.17, 3, 3) * 0.4;
      c.set([col.r * shade, col.g * shade, col.b * shade], k * 3);
    }
  }
  const idx: number[] = [];
  for (let j = 0; j < n - 1; j++) {
    for (let i = 0; i < n - 1; i++) {
      const a = j * n + i;
      if (Math.max(f[a]!, f[a + 1]!, f[a + n]!, f[a + n + 1]!) < -3) continue;
      idx.push(a, a + n, a + 1, a + 1, a + n, a + n + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
/** 해안 발사대 둘: 콘크리트 받침, 기운 발사관, 돌아가는 접시 */
export function sitesGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  for (const s of SITES) {
    b.b(s.x, s.y - 3, s.z, 44, 8, 44, 0x857c6e).b(s.x, s.y + 1.6, s.z, 12, 1.4, 18, 0x4d4641);
    for (const u of [-3, 0, 3]) b.b(s.x + u, s.y + 6, s.z, 2.2, 2.2, 13, 0x6d655e, 0.75).b(s.x + u, s.y + 10.5, s.z + 4.9, 1.6, 1.6, 0.4, 0x101316, 0.75);
    b.b(s.x + 15, s.y + 4, s.z - 12, 5, 6, 5, 0x6d655e).b(s.x + 15, s.y + 9, s.z - 9.4, 7, 5, 0.6, 0x4d4641, -0.3).ball(s.x + 15, s.y + 13, s.z - 12, 0.7, RED, 8).b(s.x - 14, s.y + 2.6, s.z + 12, 9, 3.4, 5, 0x5a5148);
  }
  return dress(b.build(), COMMON, [0.8, 0.1]);
}
/** 적 발사함. 원점은 물 위 한가운데, 뱃머리는 -z. */
export function shipGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const [H, T] = [0x5c5a5a, 0x716d6b];
  const ribs: Rib[] = [[-66, 0.4, 2.6], [-54, 4, 7], [-30, 7, 9], [20, 8, 9.4], [58, 6.6, 8.6]];
  sides(b, ribs, -3, 7, [[-3, 1, 0x4a2220], [1, 7, H]]);
  for (let i = 0; i < ribs.length - 1; i++) {
    const [p, q] = [ribs[i]!, ribs[i + 1]!];
    quad(b, [[-p[2], 7, p[0]], [-q[2], 7, q[0]], [q[2], 7, q[0]], [p[2], 7, p[0]]], 0x3d3c3c);
  }
  b.b(0, 11, -8, 12, 8, 18, T).b(0, 17, -9, 9, 4.4, 12, H).b(0, 17.6, -15.1, 7.6, 1.2, 0.12, GLASS).b(0, 11, 20, 9, 8, 14, T).b(0, 16.4, 21, 5, 4, 6, 0x23282c, -0.12);
  b.cyl({ x: 0, y: 27, z: -6, r0: 0.3, r1: 1, h: 16, c: H, seg: 8 }).b(0, 28, -6, 8, 0.4, 0.4, H).b(0, 24, -8, 5, 3.4, 0.5, 0x3d3c3c, -0.15).ball(0, 35.4, -6, 0.6, RED, 8);
  // 발사관 칸
  for (const z of [-36, -29, 40, 47]) for (const x of [-3, 0, 3]) b.b(x, 7.6, z, 2.4, 1.2, 5.6, 0x34302d).b(x, 8.24, z, 1.8, 0.1, 4.8, 0xc23a2c);
  b.b(0, 8.6, -48, 5, 3, 6, T).tube(0, 9.4, -54, 0.35, 7, 0x23282c, 10).b(0, 5.4, 0, 18.8, 0.7, 60, 0xc23a2c);
  return dress(b.build(), COMMON, [0.6, 0.4]);
}
export const SHIP_BOX = { x: SHIP.x, z: SHIP.z, half: 9, long: 66, tall: 20 } as const;
