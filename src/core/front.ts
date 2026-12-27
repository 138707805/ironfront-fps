import type { VBox, VCyl } from './layout';
import { clamp, lerp, mulberry32, noise2, smooth } from './math';
import type { Solid } from './solids';

/**
 * 전차 전선: 제3막만 쓰는 넓은 맵. 서쪽 물가 → 해변 → 방벽 돌파구 → 밭과 마을 → 능선 고갯길 → 골짜기 → 전선 관문.
 * 상륙 맵과 달리 땅에 높낮이가 있어 충돌·탄도·그래픽이 모두 이 파일의 높이표 하나를 본다.
 */
export const FRONT = { x0: -60, x1: 264, z0: -76, z1: 76, cell: 2 } as const;
/** 전차가 모래에 내려선 자리 */
export const START = { x: -44, z: 0 } as const;
/** 확보해야 할 전선 관문 */
export const GATE = { x: 238, z: 0, r: 13 } as const;
/** 전차가 돌아다닐 수 있는 범위. 서쪽은 물이 깊어지는 곳까지다. */
export const BOUNDS = { x0: -51, x1: 254, z: 64 } as const;
/** 지나갈 틈이 좁은 곳(x). 돌파구, 고갯길, 관문. */
export const CHOKES = [2, 118, 222] as const;
const SEAWALL = 1;
const GATEWALL = 226;

/** 길의 가운데(z). 돌파구와 관문에서는 곧고 그 사이에서 세 번 굽는다. */
export const roadZ = (x: number): number =>
  13 * Math.sin(((x - 20) / 194) * Math.PI * 3) * smooth(20, 50, x) * (1 - smooth(184, 212, x));
/** 길을 따라 오르내리는 높이 */
const roadY = (x: number): number =>
  2.4 * smooth(16, 58, x) - 1.4 * smooth(62, 90, x) + 3.6 * smooth(92, 118, x) - 3.4 * smooth(122, 160, x) + 3.8 * smooth(178, 212, x);

/** 높이표를 만들기 전의 땅 모양. 맵 밖의 먼 산도 이 식이 잇는다. */
export function shape(x: number, z: number): number {
  // 물가부터는 바다 밑으로 완만하게 잠긴다
  if (x < -49) return Math.max(-3, (x + 49) * 0.06);
  const land = smooth(12, 46, x);
  const side = Math.abs(z);
  const dune = noise2(x * 0.11 + 4, z * 0.09) * 0.7 * smooth(-46, -30, x) * (1 - land);
  const roll = (noise2(x * 0.026 + 3, z * 0.03 + 7) * 9 - 3.4 + noise2(x * 0.09, z * 0.09 + 30) * 1.3) * land;
  // 전선을 가로지르는 능선. 길이 지나는 곳만 깎여 고갯길이 된다.
  const ridge = 9.5 * Math.exp(-(((x - 118) / 11) ** 2));
  const open = roadY(x) + roll * (1 - smooth(196, 214, x)) + ridge + dune;
  const off = Math.abs(z - roadZ(x));
  const flat = lerp(roadY(x) + dune * 0.4, open, smooth(9, 21, off));
  // 양옆은 가파른 언덕, 관문 너머는 시가지 쪽으로 오르는 산
  const rim = smooth(58, 84, side) * 13 + smooth(84, 260, side) * (26 + noise2(x * 0.015, z * 0.015) * 46);
  const far = smooth(262, 480, x) * (20 + noise2(x * 0.02, z * 0.02 + 9) * 34);
  return flat + rim * smooth(-49, 10, x) + far;
}

const NX = Math.round((FRONT.x1 - FRONT.x0) / FRONT.cell) + 1;
const NZ = Math.round((FRONT.z1 - FRONT.z0) / FRONT.cell) + 1;
let table: Float32Array | null = null;
function heights(): Float32Array {
  if (table) return table;
  table = new Float32Array(NX * NZ);
  for (let i = 0; i < NX; i++) for (let j = 0; j < NZ; j++) table[i * NZ + j] = shape(FRONT.x0 + i * FRONT.cell, FRONT.z0 + j * FRONT.cell);
  return table;
}
/** 땅의 높이 */
export function groundY(x: number, z: number): number {
  const u = (x - FRONT.x0) / FRONT.cell;
  const v = (z - FRONT.z0) / FRONT.cell;
  if (u < 0 || v < 0 || u >= NX - 1 || v >= NZ - 1) return shape(x, z);
  const h = heights();
  const [i, j] = [Math.floor(u), Math.floor(v)];
  const [a, b] = [u - i, v - j];
  const k = i * NZ + j;
  return lerp(lerp(h[k]!, h[k + 1]!, b), lerp(h[k + NZ]!, h[k + NZ + 1]!, b), a);
}
/** 틈이 좁은 곳에서 0, 트인 곳에서 1 */
export const openness = (x: number): number => Math.min(...CHOKES.map((c) => smooth(12, 30, Math.abs(x - c))));
/** 아군 전차가 달리는 길: 트인 곳에서는 길 양옆으로 벌리고, 좁은 곳에서는 길 안으로 모인다 */
export const laneZ = (x: number, side: number): number => roadZ(x) + side * lerp(4.4, 12, openness(x));

/* ---------- 부서지는 것들 ---------- */
export type PropKind = 'wall' | 'sandbag' | 'fence' | 'barrel' | 'hedgehog' | 'house' | 'tree';
/** soft: 전차가 밀고 지나갈 수 있다. drag: 그때 남는 속도의 비율. */
export const PROPS: Record<PropKind, { hp: number; soft: boolean; drag: number }> = {
  wall: { hp: 40, soft: true, drag: 0.6 },
  sandbag: { hp: 30, soft: true, drag: 0.75 },
  fence: { hp: 8, soft: true, drag: 0.95 },
  barrel: { hp: 20, soft: true, drag: 0.9 },
  hedgehog: { hp: 70, soft: false, drag: 0 },
  house: { hp: 170, soft: false, drag: 0 },
  tree: { hp: 24, soft: true, drag: 0.8 },
};
export interface FrontProp {
  id: number;
  kind: PropKind;
  x: number;
  y: number;
  z: number;
  /** 0이면 긴 쪽이 z축, 1이면 x축 */
  turn: 0 | 1;
  /** 모양을 조금씩 달리하는 값 0..1 */
  seed: number;
  solid: Solid;
}

/* ---------- 적 ---------- */
export interface BarricadeDef {
  id: string;
  name: string;
  x: number;
  z: number;
  /** 길을 가로지르는 길이 */
  len: number;
}
export type EnemyKind = 'light' | 'car' | 'gun';
export interface EnemyDef {
  id: string;
  kind: EnemyKind;
  /** 깨어난 뒤 오가는 자리. 첫 자리에서 기다린다. */
  path: readonly (readonly [number, number])[];
  /** 아군이 이 x를 넘으면 거리와 상관없이 움직인다 */
  wakeX: number;
}
export const BARRICADES: readonly BarricadeDef[] = [
  { id: 'R1', name: '해변 입구', x: -16, z: 0, len: 17 },
  { id: 'R2', name: '방벽 돌파구', x: 2, z: 0, len: 17 },
  { id: 'R3', name: '능선 고갯길', x: 118, z: -13, len: 19 },
  { id: 'R4', name: '관문 앞', x: 216, z: 0, len: 20 },
];
export const ENEMIES: readonly EnemyDef[] = [
  { id: 'G1', kind: 'gun', path: [[36, -17]], wakeX: -34 },
  { id: 'T1', kind: 'light', path: [[70, 25], [58, 9], [74, 1]], wakeX: -4 },
  { id: 'C1', kind: 'car', path: [[92, -20], [80, -6], [98, 10]], wakeX: 24 },
  { id: 'G2', kind: 'gun', path: [[116, 20]], wakeX: 40 },
  { id: 'T2', kind: 'light', path: [[150, 12], [140, -6], [156, -12]], wakeX: 88 },
  { id: 'C2', kind: 'car', path: [[196, -34], [178, -6], [168, 6]], wakeX: 128 },
  { id: 'T3', kind: 'light', path: [[204, 36], [188, 20], [176, 4]], wakeX: 140 },
  { id: 'G3', kind: 'gun', path: [[206, -13]], wakeX: 126 },
  { id: 'T4', kind: 'light', path: [[246, 6], [240, -4], [234, 4]], wakeX: 176 },
];
/** 적 보병이 엎드린 자리 */
export const FOES: readonly (readonly [number, number])[] = [
  [32, -11], [33, -23], [40, -13], [56, -12], [84, 14], [110, 13], [112, 25], [160, 18], [184, -8], [200, -8], [204, 9], [232, -9],
];

export interface Front {
  solids: Solid[];
  props: FrontProp[];
  /** 움직이지도 부서지지도 않는 배경 */
  boxes: VBox[];
  cyls: VCyl[];
  flags: { x: number; y: number; z: number; team: 'ally' | 'enemy' }[];
  /** 처음부터 불타고 있는 자리 */
  smokes: { x: number; y: number; z: number; s: number }[];
}

const CONCRETE = 0x9b958a;
const tone = (c: number, k: number): number =>
  [16, 8, 0].reduce((n, s) => n | (clamp(Math.round(((c >> s) & 255) * k), 0, 255) << s), 0);

/** 물건의 크기 [길이, 높이, 폭] */
export const SIZE: Record<PropKind, readonly [number, number, number]> = {
  wall: [4, 1.15, 0.6], sandbag: [3.4, 1.05, 0.8], fence: [4, 1.1, 0.16], barrel: [0.7, 1, 0.7],
  hedgehog: [1.5, 1.3, 1.5], house: [10, 6.2, 8], tree: [0.5, 5, 0.5],
};

export function buildFront(): Front {
  const rng = mulberry32(8260);
  const out: Front = { solids: [], props: [], boxes: [], cyls: [], flags: [], smokes: [] };
  const vis = (x: number, y: number, z: number, w: number, h: number, d: number, c: number, extra: Partial<VBox> = {}): void => {
    out.boxes.push({ x, y: y + h / 2, z, w, h, d, c, ...extra });
  };
  const solid = (x: number, z: number, w: number, h: number, d: number, y = groundY(x, z)): Solid => {
    const s: Solid = { x0: x - w / 2, y0: y - 2, z0: z - d / 2, x1: x + w / 2, y1: y + h, z1: z + d / 2, mat: 'concrete' };
    out.solids.push(s);
    return s;
  };
  const prop = (kind: PropKind, x: number, z: number, turn: 0 | 1 = 0): void => {
    const [len, h, wid] = SIZE[kind];
    const [w, d] = turn ? [len, wid] : [wid, len];
    const y = groundY(x, z);
    const mat = kind === 'tree' || kind === 'fence' ? 'wood' : kind === 'sandbag' ? 'sand' : kind === 'barrel' || kind === 'hedgehog' ? 'metal' : 'concrete';
    out.props.push({ id: out.props.length, kind, x, y, z, turn, seed: rng(), solid: { x0: x - w / 2, y0: y - 0.6, z0: z - d / 2, x1: x + w / 2, y1: y + h, z1: z + d / 2, mat } });
  };

  // --- 해변: 장애물 줄과 버려진 모래주머니 ---
  for (const s of [-1, 1]) {
    for (const [x, z] of [[-37, 13], [-33, 21], [-36, 30], [-30, 39], [-35, 48], [-24, 15], [-23, 26], [-25, 36], [-22, 46]] as const) prop('hedgehog', x + rng() - 0.5, s * z + rng() - 0.5);
    for (const [x, z] of [[-29, 11], [-20, 14], [-12, 14], [-12, 22], [-10, 32]] as const) prop('sandbag', x, s * z);
    for (const [x, z] of [[-11, 17.4], [-10.4, 18.3], [-19, 20]] as const) prop('barrel', x, s * z);
  }
  // --- 방벽: 가운데가 뚫린 콘크리트 벽과 불탄 토치카 ---
  for (const s of [-1, 1]) {
    for (let z = 9; z < 72; z += 9) {
      const y = Math.min(groundY(SEAWALL, s * z), groundY(SEAWALL, s * (z + 9)));
      const c = tone(CONCRETE, 0.94 + rng() * 0.1);
      solid(SEAWALL, s * (z + 4.5), 2, 3.6, 9, y);
      vis(SEAWALL, y - 2, s * (z + 4.5), 2, 5.6, 9, c, { brick: true });
      vis(SEAWALL - 0.2, y + 3.6, s * (z + 4.5), 2.8, 0.35, 9, tone(c, 0.84));
      for (const o of [1.5, 6]) vis(SEAWALL - 1.1, y, s * (z + o), 0.3, 3.4, 0.5, tone(c, 0.88));
    }
    vis(SEAWALL, groundY(SEAWALL, s * 8.4) - 0.4, s * 8.4, 1.8, 2.2, 1.2, tone(CONCRETE, 0.86), { rz: s * 0.1 });
    // 함포에 무너진 토치카
    const [px, pz] = [-7, s * 27];
    solid(px, pz, 5, 2.4, 5.4);
    vis(px, groundY(px, pz) - 0.4, pz, 5, 2, 5.4, 0x4d4844, { rz: 0.05 });
    vis(px + 0.6, groundY(px, pz) + 1.5, pz - 0.6, 3.4, 0.5, 4.6, 0x37322f, { rz: -0.3, rx: 0.14 });
    out.smokes.push({ x: px, y: groundY(px, pz) + 1.8, z: pz, s: 1 });
  }

  // --- 밭: 돌담과 울타리, 길가의 나무 ---
  for (const [x0, x1, z, kind] of [[16, 48, -30, 'wall'], [20, 44, 26, 'wall'], [86, 106, 34, 'wall'], [60, 84, -36, 'fence'], [134, 160, 34, 'fence'], [130, 158, -36, 'wall'], [164, 184, -28, 'fence'], [168, 200, 30, 'wall']] as const) {
    for (let x = x0; x < x1; x += 4.2) if (rng() < 0.88) prop(kind, x + 2, z, 1);
  }
  for (const [x, z0, z1, kind] of [[14, 14, 38, 'wall'], [50, -44, -24, 'fence'], [48, 26, 46, 'wall'], [86, 16, 34, 'fence'], [162, -36, -14, 'wall'], [134, 14, 34, 'wall'], [202, 14, 30, 'fence']] as const) {
    for (let z = z0; z < z1; z += 4.2) if (rng() < 0.88) prop(kind, x, z + 2);
  }
  // 길을 가로막는 낮은 담: 전차로 밀고 간다
  for (const x of [28, 76, 142, 190]) for (const o of [-6.4, -2.2, 2.2, 6.4]) prop(x % 4 ? 'sandbag' : 'wall', x, roadZ(x) + o);

  // --- 마을 둘과 외딴 집 ---
  for (const [x, z, t] of [
    [28, -42, 0], [60, -30, 1], [74, -24, 0], [44, 40, 1], [60, 40, 0], [98, 44, 1], [88, -42, 1],
    [146, 40, 1], [148, -40, 0], [168, 42, 0], [176, -38, 1], [186, 44, 1], [192, -50, 0], [170, -18, 0], [206, 50, 0], [208, -36, 1],
  ] as const) prop('house', x, z, t);
  for (const [x, z] of [[66, -22], [67, -23], [101, 36], [144, 32], [174, -30], [175, -31], [196, 40], [198, -16], [212, 14], [213, 13], [38, -20]] as const) prop('barrel', x, z);
  // 진지마다 둘러친 모래주머니
  for (const [x, z] of [[33, -17], [113, 20], [203, -13]] as const) {
    prop('sandbag', x, z);
    for (const s of [-1, 1]) prop('sandbag', x + 2, z + s * 2.8, 1);
  }
  for (const [x, z] of [[181, -8], [197, 9], [229, -9], [229, 9], [107, 13], [81, 14]] as const) prop('sandbag', x, z);

  // --- 관문: 두 망루와 그 사이의 틈 ---
  for (const s of [-1, 1]) {
    const y = groundY(GATEWALL, s * 14);
    solid(GATEWALL, s * 12.5, 6, 12, 6, y);
    vis(GATEWALL, y - 2, s * 12.5, 6, 12.5, 6, 0x8f8a80, { brick: true });
    vis(GATEWALL, y + 10.5, s * 12.5, 7.4, 1.1, 7.4, 0x5d5a55);
    vis(GATEWALL - 3.05, y + 7.2, s * 12.5, 0.1, 0.8, 3.6, 0xffc46b, { glow: true });
    vis(GATEWALL - 3.08, y + 2.4, s * 12.5, 0.1, 3.6, 2.6, 0xa83223);
    vis(GATEWALL, y + 11.6, s * 12.5, 0.5, 0.5, 0.5, 0xff4a30, { glow: true });
    out.flags.push({ x: GATEWALL, y: y + 15, z: s * 12.5, team: 'enemy' });
    out.cyls.push({ x: GATEWALL, y: y + 13.8, z: s * 12.5, r0: 0.07, r1: 0.1, h: 5, c: 0xcfcac0, seg: 6 });
    for (let z = 15.5; z < 72; z += 9) {
      const h0 = Math.min(groundY(GATEWALL, s * z), groundY(GATEWALL, s * (z + 9)));
      solid(GATEWALL, s * (z + 4.5), 2.4, 5.4, 9, h0);
      vis(GATEWALL, h0 - 3, s * (z + 4.5), 2.4, 8.4, 9, tone(0x8f8a80, 0.93 + rng() * 0.12), { brick: true });
      vis(GATEWALL, h0 + 5.4, s * (z + 4.5), 3, 0.4, 9, 0x5d5a55);
    }
    for (const x of [238, 248]) {
      const q = groundY(x, s * 24);
      solid(x, s * 24, 7, 3.4, 9, q);
      vis(x, q - 1, s * 24, 7, 4.4, 9, 0x7d7a70, { brick: true });
      vis(x, q + 3.4, s * 24, 7.6, 0.4, 9.6, 0x55524d);
      vis(x - 3.55, q + 1.4, s * 24, 0.1, 0.8, 5, 0xffc46b, { glow: true });
    }
  }
  // 부서진 함교 잔해, 바위
  for (const [x, z, k] of [[20, 54, 2.6], [52, -56, 3], [104, -44, 3.4], [128, 48, 3], [132, -48, 2.8], [100, 56, 2.4], [160, 56, 3], [190, -60, 3]] as const) {
    solid(x, z, k * 1.5, k * 0.9, k * 1.5);
    for (let i = 0; i < 3; i++) vis(x + (rng() - 0.5) * k * 0.7, groundY(x, z) - 0.6, z + (rng() - 0.5) * k * 0.7, k * (0.8 + rng() * 0.5), k * (0.7 + rng() * 0.6), k * (0.8 + rng() * 0.5), tone(0x857663, 0.85 + rng() * 0.3), { ry: rng() * 3, rz: (rng() - 0.5) * 0.5 });
  }
  // 관문 너머 솔바크 시가지의 윤곽
  for (let i = 0; i < 24; i++) {
    const [w, h, d] = [10 + rng() * 9, 18 + rng() * 26, 10 + rng() * 9];
    const [x, z] = [300 + (i % 3) * 22 + rng() * 8, -118 + i * 10 + rng() * 5];
    const y = groundY(x, z) - 4;
    vis(x, y, z, w, h, d, [0x8c7a68, 0x75808a, 0x9a8468, 0x7f7468][i % 4]!);
    for (let k = 12; k < h - 2; k += 4) vis(x - w / 2, y + k, z + (rng() - 0.5) * d * 0.4, 0.2, 1.5, d * (0.2 + rng() * 0.4), 0xffc46b, { glow: true });
  }
  vis(318, groundY(318, 6) - 4, 6, 9, 52, 9, 0xb0664a);
  out.cyls.push({ x: 318, y: groundY(318, 6) + 53, z: 6, r0: 0.05, r1: 7, h: 9, c: 0x3d6b73, seg: 4 });

  // --- 나무: 길과 진지, 집을 비켜 심는다 ---
  const busy = (x: number, z: number): boolean =>
    Math.abs(z - roadZ(x)) < 18 || Math.abs(x - GATEWALL) < 8 || x > 218 ||
    ENEMIES.some((e) => e.path.some(([a, b]) => Math.hypot(a - x, b - z) < 9)) ||
    [...out.solids, ...out.props.map((p) => p.solid)].some((s) => x > s.x0 - 3 && x < s.x1 + 3 && z > s.z0 - 3 && z < s.z1 + 3);
  for (let i = 0, n = 0; i < 900 && n < 96; i++) {
    const [x, z] = [10 + rng() * 205, (rng() * 2 - 1) * 60];
    if (busy(x, z)) continue;
    prop('tree', x, z);
    n++;
  }
  for (const [x, z, s] of [[52, -58, 1.6], [104, 62, 1.8], [158, -62, 2], [262, 40, 2.6], [270, -52, 3], [292, 14, 3.4], [214, 60, 1.8]] as const) out.smokes.push({ x, y: groundY(x, z), z, s });
  return out;
}
