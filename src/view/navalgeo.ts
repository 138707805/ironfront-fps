import * as THREE from 'three';
import { DEPTH } from '../core/naval3';
import { mulberry32 } from '../core/math';
import { dress, SKIN } from '../render/pbr';
import { GeoBuilder } from './build';
import { COMMON, DARK, GLASS, LAMP, quad, RED, sides, STEEL, WARM, type Rib } from './moderngeo';
import { loft } from './planes';

const I = new THREE.Matrix4();
const hull = (b: GeoBuilder): THREE.BufferGeometry => dress(b.build(), COMMON, [SKIN.hull.rough, SKIN.hull.metal]);
/** 갑판: 마디 사이를 잇는 윗면 */
const planks = (b: GeoBuilder, ribs: readonly Rib[], y: number, c: number): void => {
  for (let i = 0; i < ribs.length - 1; i++) {
    const [p, q] = [ribs[i]!, ribs[i + 1]!];
    quad(b, [[-p[2], y, p[0]], [-q[2], y, q[0]], [q[2], y, q[0]], [p[2], y, p[0]]], c);
  }
};

/* ---------- 물 위의 배. 뱃머리는 -z, 원점은 물낯의 한가운데 ---------- */
interface Warship {
  /** 뱃머리와 배꼬리의 z, 반폭 */
  bow: number;
  stern: number;
  beam: number;
  /** 갑판 높이 */
  deck: number;
  paint: number;
  tone: number;
  floor: number;
  /** 옆구리 띠와 돛대 끝의 등 */
  mark: number;
  /** 상부 구조의 앞뒤 z와 높이 */
  tower: readonly [from: number, to: number, high: number];
  /** 수직 발사관 칸 */
  cells: readonly number[];
  /** 고정 포탑을 달지 (우리 배는 따로 돌린다) */
  gun: number | null;
}
const DAWN_SHIP: Warship = { bow: -76, stern: 76, beam: 9.6, deck: 8, paint: 0x8593a0, tone: 0x9aa8b3, floor: 0x59646d, mark: 0x3c86d6, tower: [-15, 20, 9.4], cells: [-31, -25.5], gun: null };
const FRIGATE: Warship = { bow: -60, stern: 60, beam: 7.6, deck: 7, paint: 0x5f5c5a, tone: 0x746f6b, floor: 0x403e3d, mark: 0xc23a2c, tower: [-18, 14, 9], cells: [22, 28], gun: -36 };
const FLAG: Warship = { bow: -86, stern: 86, beam: 11.4, deck: 9, paint: 0x3b3838, tone: 0x504b49, floor: 0x2c2a2a, mark: 0xd8402c, tower: [-26, 26, 13], cells: [-46, -39.5, 40, 46.5], gun: -60 };

function warshipGeo(s: Warship): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const { bow, stern, beam, deck } = s;
  const L = stern - bow;
  const ribs: Rib[] = [[bow, 0.3, 2], [bow + L * 0.09, beam * 0.36, beam * 0.62], [bow + L * 0.26, beam * 0.78, beam * 0.95], [bow + L * 0.55, beam * 0.92, beam], [stern - L * 0.1, beam * 0.86, beam * 0.96], [stern, beam * 0.72, beam * 0.86]];
  sides(b, ribs, -3, deck, [[-3, 0.8, 0x4a2220], [0.8, 1.5, 0x23282c], [1.5, deck, s.paint]]);
  planks(b, ribs, deck, s.floor);
  // 뱃머리의 물막이와 가장자리 난간
  for (const k of [-1, 1]) {
    b.b(k * beam * 0.99, deck + 0.75, (bow + stern) / 2 + L * 0.1, 0.08, 0.08, L * 0.66, STEEL);
    for (let z = bow + L * 0.3; z < stern - 6; z += 7) b.b(k * beam * 0.99, deck + 0.4, z, 0.08, 0.8, 0.08, STEEL);
    b.b(k * beam * 0.98, deck - 1.2, bow + L * 0.55, 0.3, 0.9, L * 0.4, s.mark);
  }
  b.b(0, deck + 0.5, bow + L * 0.13, beam * 1.1, 1, 0.3, s.paint, -0.3);
  // 계단처럼 물러나는 상부 구조
  const [z0, z1, high] = s.tower;
  const [mid, long] = [(z0 + z1) / 2, z1 - z0];
  b.b(0, deck + high * 0.24, mid, beam * 1.62, high * 0.48, long, s.tone).b(0, deck + high * 0.68, z0 + long * 0.3, beam * 1.3, high * 0.42, long * 0.52, s.paint).b(0, deck + high * 0.98, z0 + long * 0.26, beam * 1.05, high * 0.22, long * 0.3, s.tone);
  b.b(0, deck + high * 0.74, z0 + long * 0.04 - 0.1, beam * 1.18, 1.1, 0.14, GLASS).b(0, deck + high * 0.99, z0 + long * 0.11 - 0.1, beam * 0.95, 0.9, 0.14, GLASS);
  // 네 면의 레이더 판과 굴뚝, 돛대
  for (const k of [-1, 1]) b.b(k * beam * 0.67, deck + high * 0.7, z0 + long * 0.24, 0.2, high * 0.28, high * 0.3, 0x4a555d).b(k * beam * 0.75, deck + 2, mid + long * 0.2, 0.2, 0.7, long * 0.3, WARM);
  b.b(0, deck + high * 0.78, z1 - long * 0.22, beam * 0.7, high * 0.62, long * 0.22, s.paint, 0.1).b(0, deck + high * 1.1, z1 - long * 0.2, beam * 0.55, 0.5, long * 0.16, DARK, 0.1);
  const mast = z0 + long * 0.42;
  b.cyl({ x: 0, y: deck + high * 1.5, z: mast, r0: 0.22, r1: 0.9, h: high * 1.1, c: s.paint, seg: 8 }).b(0, deck + high * 1.62, mast, beam * 0.9, 0.24, 0.3, s.tone).b(0, deck + high * 1.86, mast, beam * 0.5, 0.2, 0.24, s.tone);
  b.b(0, deck + high * 1.36, mast - 1.2, beam * 0.62, 1.7, 0.3, 0x4a555d, -0.16).ball(0, deck + high * 1.24, mast + 2.4, 1.1, 0xdfe3e4, 10).ball(0, deck + high * 2.08, mast, 0.4, RED, 8);
  // 수직 발사관: 뚜껑이 줄지어 있다
  for (const z of s.cells) {
    b.b(0, deck + 0.35, z, beam * 1.02, 0.7, 5, s.tone);
    for (let i = -3; i <= 3; i++) for (const k of [-1.2, 1.2]) b.b((i * beam) / 7.4, deck + 0.74, z + k, beam / 9, 0.08, 1.9, i % 2 ? 0x59656e : DARK);
  }
  if (s.gun !== null) b.b(0, deck + 1.6, s.gun, 4.4, 3, 5.4, s.tone).tube(0, deck + 2.2, s.gun - 6, 0.3, 7.4, 0x23282c, 10);
  // 뒤쪽 격납고와 헬기 갑판
  b.b(0, deck + 2.7, z1 + 6, beam * 1.36, 5.4, 11, s.tone).b(0, deck + 2.4, z1 + 11.6, beam * 0.9, 4.2, 0.2, 0x2a3035);
  const pad = (z1 + 12 + stern) / 2;
  b.cyl({ x: 0, y: deck + 0.06, z: pad, r0: beam * 0.62, r1: beam * 0.62, h: 0.06, c: 0xd8dcd8, seg: 28 }).cyl({ x: 0, y: deck + 0.1, z: pad, r0: beam * 0.54, r1: beam * 0.54, h: 0.06, c: s.floor, seg: 28 });
  for (const k of [-1, 1]) b.b(k * 1.6, deck + 0.15, pad, 0.5, 0.04, 5, 0xd8dcd8);
  b.b(0, deck + 0.15, pad, 3, 0.04, 0.5, 0xd8dcd8);
  for (const [x, z] of [[-1, bow + L * 0.3], [1, bow + L * 0.3], [-1, stern - 3], [1, stern - 3]] as const) b.b(x * beam * 0.8, deck + 0.6, z, 0.5, 0.5, 0.5, LAMP);
  return hull(b);
}
export const destroyerGeo = (): THREE.BufferGeometry => warshipGeo(DAWN_SHIP);
export const frigateGeo = (): THREE.BufferGeometry => warshipGeo(FRIGATE);
export const flagGeo = (): THREE.BufferGeometry => warshipGeo(FLAG);
/** 물에 비칠 상자의 크기: 반폭, 반길이, 갑판과 탑의 높이 */
export const BOXES = { ours: [9.6, 76, 8, 24], frigate: [7.6, 60, 7, 22], flag: [11.4, 86, 9, 32] } as const;

/** 우리 주포의 포탑. 원점은 회전축이고 포신은 -z. */
export function turretGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  b.cyl({ x: 0, y: 0.2, z: 0, r0: 2.5, r1: 2.7, h: 0.5, c: 0x59646d, seg: 20 });
  b.b(0, 1.7, 0.5, 4.2, 2.6, 4.6, 0x9aa8b3).b(0, 1.5, -2.3, 3.6, 2.1, 1.6, 0x8593a0, -0.42).b(0, 3.05, 0.9, 3.2, 0.2, 3.4, 0x8593a0).b(0, 1.6, 2.9, 1.8, 1.7, 0.2, DARK);
  return hull(b.b(1.6, 3.4, 0.4, 0.5, 0.6, 0.8, GLASS));
}
/** 포신만 따로: 쏘면 뒤로 물러난다 */
export function barrelGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  return hull(b.tube(0, 0, -3.6, 0.2, 7.2, 0x4a555d, 12, 0.3).tube(0, 0, -7.3, 0.3, 0.9, 0x23282c, 12));
}
/** 근접포: 흰 머리와 여섯 총열. 원점은 회전축. */
export function ciwsGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  b.b(0, 0.6, 0.2, 1.7, 1.2, 1.9, 0x8593a0).b(0, 1.7, 0.1, 1.3, 1.2, 1.5, 0x9aa8b3).geo(new THREE.CapsuleGeometry(0.62, 0.9, 6, 14), new THREE.Matrix4().makeTranslation(0, 3, 0.3), 0xdfe3e4, 1, true);
  for (let i = 0; i < 6; i++) b.tube(Math.cos((i * Math.PI) / 3) * 0.16, 1.6 + Math.sin((i * Math.PI) / 3) * 0.16, -1.7, 0.055, 2.4, 0x23282c, 6);
  return hull(b.tube(0, 1.6, -0.9, 0.3, 0.9, DARK, 12));
}
/** 함교의 안쪽: 눈앞의 창틀과 계기대. 원점은 눈높이. */
export function bridgeGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const [W, D] = [3.6, 2.1];
  // 앞창은 바깥으로 기울어 있다
  // 한가운데는 조준선 자리라 살을 두지 않는다
  for (const x of [-3.6, -2.2, -0.86, 0.86, 2.2, 3.6]) b.b(x, 0.12, -D, 0.075, 1.9, 0.1, 0x39434b, 0.16);
  for (const s of [-1, 1]) for (let i = 0; i < 4; i++) b.b(s * W, 0.12, -D + 0.5 + i * 1.15, 0.09, 1.9, 0.075, 0x39434b);
  b.b(0, 1.12, -D + 0.1, W * 2 + 0.2, 0.26, 0.5, 0x2a3238).b(0, -0.92, -D - 0.02, W * 2 + 0.2, 0.2, 0.42, 0x4b5760).b(0, -1.2, -D + 0.42, W * 2, 0.5, 0.6, 0x39434b, 0.5);
  for (const s of [-1, 1]) b.b(s * W, 1.12, 0, 0.5, 0.26, D * 2.4, 0x2a3238).b(s * W, -0.98, 0, 0.42, 0.3, D * 2.4, 0x4b5760);
  // 계기대의 화면과 등
  for (let i = -2; i <= 2; i++) b.b(i * 1.3, -0.96, -D + 0.56, 0.9, 0.03, 0.34, i % 2 ? 0x0d3b36 : 0x12303d, 0.5).b(i * 1.3 + 0.55, -0.96, -D + 0.56, 0.05, 0.04, 0.05, i ? WARM : RED, 0.5);
  return dress(b.b(0, 1.32, 0.6, W * 2 + 0.6, 0.12, D * 3, 0x252c32).build(), { ...COMMON, 0x0d3b36: [0.35, 0.1, 0.3], 0x12303d: [0.35, 0.1, 0.3] }, [0.6, 0.4]);
}

/** 미사일 고속정: 낮고 각진 선체와 비스듬한 발사관 넷 */
export function boatGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const ribs: Rib[] = [[-24, 0.2, 1], [-16, 2, 3.4], [-4, 3.4, 4.4], [16, 3.6, 4.4], [23, 3.4, 4]];
  sides(b, ribs, -1.6, 3.4, [[-1.6, 0.5, 0x4a2220], [0.5, 3.4, 0x5f5c5a]]);
  planks(b, ribs, 3.4, 0x403e3d);
  b.b(0, 5, -3, 5.6, 3.2, 8, 0x746f6b).b(0, 7.2, -2.4, 4.4, 1.6, 5, 0x5f5c5a).b(0, 5.7, -7.05, 4.8, 0.9, 0.12, GLASS, -0.16).b(0, 7.3, -4.95, 3.8, 0.8, 0.12, GLASS, -0.16);
  b.cyl({ x: 0, y: 10, z: -1, r0: 0.12, r1: 0.34, h: 4.4, c: 0x5f5c5a, seg: 6 }).b(0, 10.6, -1, 2.8, 0.18, 0.2, 0x746f6b).ball(0, 12.4, -1, 0.28, RED, 6);
  for (const s of [-1, 1]) for (const z of [7, 12.5]) b.b(s * 2, 5, z, 1.7, 1.5, 5.6, 0x3b3838, 0.24, s * 0.22);
  b.b(0, 4.6, -13, 2, 1.8, 2.4, 0x746f6b).tube(0, 4.9, -15.6, 0.13, 3.4, 0x23282c, 8).b(0, 2.6, 0, 9, 0.5, 20, 0xc23a2c);
  return hull(b);
}
/** 수송선: 붉은 배밑, 뒤쪽의 흰 선루, 컨테이너 더미와 기중기 */
export function cargoGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const ribs: Rib[] = [[-58, 0.6, 3], [-46, 6, 8], [-24, 9.4, 10], [34, 9.6, 10], [54, 8, 9], [58, 7, 8.4]];
  sides(b, ribs, -3, 8, [[-3, 1.2, 0x7a2f28], [1.2, 8, 0x2f4a5e]]);
  planks(b, ribs, 8, 0x6a5a48);
  b.b(0, 14, 44, 16, 12, 12, 0xdfe3e4).b(0, 21, 41, 18, 2.6, 7, 0xe8ecec).b(0, 21.2, 37.4, 17, 1.2, 0.14, GLASS).b(0, 19, 50, 5, 9, 5, 0x3c86d6).b(0, 23.7, 50, 4.4, 0.6, 4.4, DARK);
  const rng = mulberry32(11);
  const paint = [0xa8483a, 0x3f7a5c, 0x3c6c9c, 0xc08a3a, 0x8a8f92];
  for (let z = -38; z <= 24; z += 12.6) for (let x = -2; x <= 2; x++) {
    const n = 1 + Math.floor(rng() * 3);
    for (let y = 0; y < n; y++) b.b(x * 3.5, 9.5 + y * 2.7, z, 3.2, 2.5, 11.6, paint[Math.floor(rng() * paint.length)]!);
  }
  for (const z of [-31.8, 5.6]) b.cyl({ x: 0, y: 16, z, r0: 0.6, r1: 0.9, h: 18, c: 0xe0b23c, seg: 8 }).b(0, 24, z - 5, 0.9, 0.9, 12, 0xe0b23c, 0.2);
  for (const s of [-1, 1]) b.b(s * 9.4, 22.6, 41, 0.6, 0.6, 0.6, s < 0 ? RED : 0x34ff7c);
  return hull(b.b(0, 26, 42, 0.4, 7, 0.4, 0xdfe3e4).ball(0, 29.8, 42, 0.45, LAMP, 8));
}
/** 대잠 헬기 「쇠제비」. 기수는 -z, 원점은 바퀴 밑에서 2m. */
export function heliGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const [P, D] = [0x9aa8b3, 0x59656e];
  b.geo(loft('z', [[-6.4, 0.2, 0.2, 0, -0.2], [-5.4, 0.9, 0.9, 0, -0.1], [-3.4, 1.35, 1.35], [2, 1.35, 1.4], [4.4, 0.8, 0.9, 0, 0.4], [10.4, 0.28, 0.36, 0, 0.9]], 14), I, P, 1, true);
  b.geo(loft('z', [[-5.9, 0.4, 0.3, 0, 0.3], [-4.6, 1.05, 0.85, 0, 0.45], [-3.2, 1.2, 0.95, 0, 0.45]], 14), I, GLASS, 1, true);
  b.b(0, 1.75, -0.2, 1.5, 0.9, 4.4, D).cyl({ x: 0, y: 2.6, z: -0.6, r0: 0.18, r1: 0.24, h: 1.1, c: DARK, seg: 8 }).b(0, 2.2, 10.4, 0.24, 2.6, 1.3, P, -0.4).b(0.1, 1.2, 9.6, 3.4, 0.12, 0.9, P);
  for (const s of [-1, 1]) b.b(s * 1.5, -0.9, 0.6, 0.5, 0.5, 2.2, D).b(s * 1.6, -1.6, -0.6, 0.3, 0.7, 0.7, 0x15171a).tube(s * 1.7, -0.7, 0.2, 0.18, 2.8, 0xe0b23c, 8).b(s * 1.36, 0.2, -0.8, 0.06, 1.1, 1.3, GLASS);
  b.b(0, -1.5, 7.4, 0.24, 0.6, 0.6, 0x15171a).b(0, 0.1, 0.4, 2.8, 0.3, 4, 0x3c86d6).ball(0, 3.4, 10.5, 0.2, RED, 6);
  return hull(b);
}
/** 도는 날개 넷. 원점은 축. */
export function rotorGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  for (let i = 0; i < 4; i++) b.b(Math.cos((i * Math.PI) / 2) * 3.9, 0, Math.sin((i * Math.PI) / 2) * 3.9, 7.4, 0.07, 0.42, 0x2a3035, 0, -(i * Math.PI) / 2);
  return hull(b.cyl({ x: 0, y: 0, z: 0, r0: 0.3, r1: 0.4, h: 0.4, c: STEEL, seg: 8 }));
}

/* ---------- 물 밑의 배. 뱃머리는 -z, 원점은 선체의 축 ---------- */
export type SubKind = 'whale' | 'viper' | 'crown';
interface Sub {
  long: number;
  r: number;
  paint: number;
  belly: number;
  mark: number;
  /** 사령탑의 z(뱃머리에서의 비율)와 높이 */
  fin: number;
  tall: number;
}
const SUBS: Record<SubKind, Sub> = {
  whale: { long: 78, r: 4.6, paint: 0x4b6272, belly: 0x33434e, mark: 0x6fc0ff, fin: 0.36, tall: 6.4 },
  viper: { long: 66, r: 4.1, paint: 0x3f3b38, belly: 0x2b2826, mark: 0xc23a2c, fin: 0.42, tall: 5.4 },
  crown: { long: 158, r: 7.6, paint: 0x35363a, belly: 0x232427, mark: 0xd8402c, fin: 0.27, tall: 8.6 },
};
/** 발사관 셋의 z와 등의 높이. 규칙의 CROWN.gap과 같은 간격이다. */
export const HATCH = { gap: 26, y: 10.2 } as const;
export function subGeo(kind: SubKind): THREE.BufferGeometry {
  const { long: L, r, paint, belly, mark, fin, tall } = SUBS[kind];
  const b = new GeoBuilder();
  const at = (k: number): number => -L / 2 + L * k;
  b.geo(loft('z', [[at(0), r * 0.12, r * 0.12], [at(0.012), r * 0.42, r * 0.42], [at(0.045), r * 0.76, r * 0.76], [at(0.11), r, r], [at(0.66), r, r], [at(0.84), r * 0.7, r * 0.7], [at(0.97), r * 0.2, r * 0.2]], 22), I, paint, 1, true);
  b.geo(loft('z', [[at(0.09), r * 0.5, r * 0.5, 0, -r * 0.56], [at(0.4), r * 0.72, r * 0.5, 0, -r * 0.58], [at(0.7), r * 0.5, r * 0.4, 0, -r * 0.52]], 14), I, belly, 1, true);
  // 사령탑과 잠망경, 옆의 날개
  const z = at(fin);
  b.geo(loft('y', [[r * 0.7, r * 1.5, r * 0.3, z], [r + tall * 0.9, r * 1.24, r * 0.25, z + 0.4], [r + tall, r * 1.1, r * 0.18, z + 0.5]], 16), I, paint, 1, true);
  b.b(0, r + tall * 0.72, z - r * 1.3, r * 0.32, 0.5, 0.2, GLASS);
  for (const [x, h] of [[-0.3, 3.4], [0.3, 2.3]] as const) b.cyl({ x, y: r + tall + h / 2, z: z + 0.6, r0: 0.16, r1: 0.2, h, c: STEEL, seg: 6 });
  for (const s of [-1, 1]) b.b(s * r * 0.95, r + tall * 0.55, z, r * 1.5, 0.3, r * 0.6, belly).b(s * (r + 0.02), r * 0.1, at(0.3), 0.14, 0.4, L * 0.36, mark);
  // 꼬리의 십자 날개와 스크루의 테
  for (const a of [0, Math.PI / 2]) b.b(0, 0, at(0.91), r * 3.3, 0.36, r * 0.74, paint, 0, 0, a);
  b.geo(new THREE.TorusGeometry(r * 0.72, r * 0.11, 8, 22), new THREE.Matrix4().makeTranslation(0, 0, at(0.985)), belly, 1, true);
  if (kind === 'crown') {
    // 등의 혹과 발사관 뚜껑 세 쌍
    b.geo(loft('z', [[-40, 2, 0.4, 0, r * 0.8], [-34, 4.8, 3, 0, r * 0.76], [38, 4.8, 3, 0, r * 0.76], [48, 2, 0.4, 0, r * 0.7]], 14), I, paint, 1, true);
    for (const i of [-1, 0, 1]) b.cyl({ x: 0, y: HATCH.y - 1.4, z: i * HATCH.gap, r0: 3.1, r1: 3.4, h: 1, c: belly, seg: 20 }).cyl({ x: 0, y: HATCH.y - 0.85, z: i * HATCH.gap, r0: 2.4, r1: 2.4, h: 0.14, c: 0x0c0d10, seg: 20 }).b(0, HATCH.y + 1.6, i * HATCH.gap + 3.5, 5, 5, 0.6, belly, -0.3);
  }
  return dress(b.build(), COMMON, [0.72, 0.18]);
}
/** 스크루: 일곱 날개. 원점은 축. */
export function screwGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  for (let i = 0; i < 7; i++) b.b(0.52 * Math.cos((i * Math.PI * 2) / 7), 0.52 * Math.sin((i * Math.PI * 2) / 7), 0, 0.9, 0.3, 0.05, 0xb08a4a, 0.5, 0, (i * Math.PI * 2) / 7);
  return dress(b.ball(0, 0, 0, 0.2, 0xb08a4a, 8, 1, 1, 1.6).build(), { ...COMMON, 0xb08a4a: [0.3, 0.9] });
}
/** 어뢰. 앞은 -z, 길이 6m. */
export const torpedoGeo = (): THREE.BufferGeometry => {
  const b = new GeoBuilder();
  b.geo(loft('z', [[-3, 0.06, 0.06], [-2.8, 0.2, 0.2], [-2.3, 0.27, 0.27], [2, 0.27, 0.27], [3, 0.1, 0.1]], 10), I, 0x8a97a2, 1, true);
  b.tube(0, 0, -1.7, 0.275, 0.5, 0xe0b23c, 10);
  for (const a of [0, Math.PI / 2]) b.b(0, 0, 2.6, 0.9, 0.04, 0.4, 0x4b535b, 0, 0, a);
  return b.build();
};
/** 폭뢰와 청음 부표, 기만기 */
export const chargeGeo = (): THREE.BufferGeometry => new GeoBuilder().tube(0, 0, 0, 0.62, 1.7, 0x4b4f52, 12).tube(0, 0, -0.5, 0.65, 0.16, 0xc23a2c, 12).tube(0, 0, 0.5, 0.65, 0.16, 0xc23a2c, 12).build();
export const buoyGeo = (): THREE.BufferGeometry => new GeoBuilder().cyl({ x: 0, y: 0, z: 0, r0: 1.1, r1: 1.1, h: 0.9, c: 0xe07a2c, seg: 14 }).cyl({ x: 0, y: -1.7, z: 0, r0: 0.34, r1: 0.34, h: 2.8, c: 0xd8dcd8, seg: 8 }).cyl({ x: 0, y: -26, z: 0, r0: 0.05, r1: 0.05, h: 46, c: 0x9aa8b3, seg: 4 }).cyl({ x: 0, y: -49, z: 0, r0: 0.5, r1: 0.5, h: 2, c: 0x23282c, seg: 8 }).b(0, 2.2, 0, 0.12, 3.6, 0.12, STEEL).build();
export const decoyGeo = (): THREE.BufferGeometry => new GeoBuilder().cyl({ x: 0, y: 0, z: 0, r0: 0.45, r1: 0.45, h: 2, c: 0xe0b23c, seg: 10 }).cyl({ x: 0, y: 1.3, z: 0, r0: 0.6, r1: 0.45, h: 0.7, c: 0x3a4046, seg: 10 }).build();
/** 물 밖으로 솟는 탄. 앞은 -z, 길이 13m. */
export function slbmGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  b.geo(loft('z', [[-6.6, 0.05, 0.05], [-6, 0.4, 0.4], [-4.8, 0.86, 0.86], [-4, 1, 1], [6.2, 1, 1]], 18), I, 0xdfe3e4, 1, true);
  for (const [z, d, c] of [[-3.4, 0.5, 0x23282c], [0.4, 0.7, 0xc23a2c], [3.2, 0.4, 0x23282c]] as const) b.tube(0, 0, z, 1.02, d, c, 18);
  return b.tube(0, 0, 6.6, 0.5, 0.9, 0x23282c, 14, 0.85).build();
}

/* ---------- 바다 밑 ---------- */
export const BED = { half: 860, z0: -2360, z1: 460 } as const;
/** 바닥의 높이: 두 벽 사이로 난 골짜기와 낮은 둔덕 */
export function bedAt(x: number, z: number): number {
  const roll = Math.sin(x * 0.011 + z * 0.006) * 14 + Math.sin(x * 0.027 - z * 0.017 + 2) * 8 + Math.sin(z * 0.043 + x * 0.031) * 3.6;
  const wall = Math.max(0, (Math.abs(x + Math.sin(z * 0.0045) * 70) - 560) / 220);
  return -DEPTH.floor - 14 + roll + Math.min(1, wall) ** 1.3 * (230 + Math.sin(z * 0.013 + Math.sign(x)) * 60 + roll * 2);
}
/** 골짜기 한 장. 비탈은 바위, 바닥은 모래. */
export function bedGeo(nx: number, nz: number): THREE.BufferGeometry {
  const { half, z0, z1 } = BED;
  const g = new THREE.PlaneGeometry(half * 2, z1 - z0, nx, nz).rotateX(-Math.PI / 2).translate(0, 0, (z0 + z1) / 2);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) p.setY(i, bedAt(p.getX(i), p.getZ(i)));
  g.computeVertexNormals();
  const n = g.getAttribute('normal');
  const c = new Float32Array(p.count * 3);
  const [sand, rock, tint] = [new THREE.Color(0x8f9a8a), new THREE.Color(0x3c4a4a), new THREE.Color()];
  for (let i = 0; i < p.count; i++) tint.copy(sand).lerp(rock, Math.min(1, Math.max(0, (0.97 - n.getY(i)) * 6))).multiplyScalar(0.84 + 0.3 * Math.abs(Math.sin(p.getX(i) * 0.37 + p.getZ(i) * 0.53))).toArray(c, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}
/** 바닥에 흩은 바위. 인스턴스마다 늘이고 돌린다. */
export function rockGeo(): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, 1);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const k = 0.78 + 0.3 * Math.abs(Math.sin(p.getX(i) * 5.1 + p.getY(i) * 7.7 + p.getZ(i) * 3.3));
    p.setXYZ(i, p.getX(i) * k, p.getY(i) * k * 0.8, p.getZ(i) * k);
  }
  g.computeVertexNormals();
  return g;
}
