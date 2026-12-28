import { Builder, GLASS, grassiness, HALF_X, HALF_Z, LIT, shade, STEEL, type Layout, type PointDef, type Rect } from './layout';
import { mulberry32, type Vec3 } from './math';

/** 솔바크 동쪽 들판: 서쪽의 방어선, 가운데 밭과 얕은 강, 동쪽의 마을. 공중에서 내려다보는 막과 보병 막이 함께 쓴다. */
export const LINE_X = -44;
export const FIELD_POINTS: readonly PointDef[] = [
  { id: 'A', name: '들판 방어선', x: LINE_X, y: 0, z: 0, r: 9 },
  { id: 'B', name: '강나루', x: 6, y: 0, z: 0, r: 9 },
  { id: 'C', name: '절벽 뒤 마을', x: 52, y: 0, z: 0, r: 10 },
];
const BASES = { ally: { x: -56, y: 0, z: 0 }, enemy: { x: 70, y: 0, z: 0 } } as const;
export const RIVER: Rect = { x0: 18, z0: -HALF_Z, x1: 28, z1: HALF_Z };
/** 흙길: 방어선에서 강나루를 건너 마을까지, 그리고 방어선 뒤의 길 */
export const LANES: readonly Rect[] = [
  { x0: -80, z0: -2.6, x1: 80, z1: 2.6 },
  { x0: -56, z0: -56, x1: -52, z1: 56 },
  { x0: 50, z0: -40, x1: 54, z1: 40 },
];
/** 밭 구획. kind: 0 밀, 1 갈아엎은 흙, 2 풀 */
export const PLOTS: readonly (Rect & { kind: number })[] = [
  { x0: -36, z0: -52, x1: -14, z1: -28, kind: 0 }, { x0: -12, z0: -52, x1: 15, z1: -30, kind: 1 },
  { x0: -36, z0: 28, x1: -10, z1: 52, kind: 1 }, { x0: -8, z0: 30, x1: 15, z1: 52, kind: 0 },
  { x0: -8, z0: 6, x1: 15, z1: 26, kind: 2 }, { x0: -8, z0: -26, x1: 15, z1: -6, kind: 0 },
  { x0: 31, z0: 32, x1: 48, z1: 52, kind: 0 }, { x0: 31, z0: -52, x1: 48, z1: -34, kind: 1 },
];
const STRAW = 0xc9a552;
const EARTH = 0x7a6248;
const PLANK = 0x8a6a48;

const inRect = (r: Rect, x: number, z: number, m = 0): boolean => x > r.x0 - m && x < r.x1 + m && z > r.z0 - m && z < r.z1 + m;

/** 참호: 앞뒤의 흙 둔덕과 널빤지 벽. 사이의 통로에서 가슴까지 가려진다. */
function trench(b: Builder, z0: number, z1: number): void {
  const len = z1 - z0;
  const z = (z0 + z1) / 2;
  const x = LINE_X + 5;
  // 앞 둔덕은 낮아서 위로 쏘고 넘을 수 있다
  b.solid(x + 1.5, 0, z, 1.1, 1, len, 'sand');
  b.vis(x + 1.9, 0, z, 1.9, 0.62, len, EARTH, { rz: -0.32 });
  b.vis(x + 1.5, 0, z, 1.1, 0.98, len - 0.1, shade(EARTH, 0.92));
  b.solid(x - 1.6, 0, z, 0.5, 0.7, len, 'sand');
  b.vis(x - 1.7, 0, z, 0.9, 0.7, len, shade(EARTH, 0.85));
  for (const s of [0.9, -1.3]) b.vis(x + s, 0.05, z, 0.1, s > 0 ? 0.86 : 0.6, len - 0.2, PLANK);
  for (let q = z0 + 1; q < z1; q += 2) for (const s of [0.82, -1.22]) b.vis(x + s, 0, q, 0.12, s > 0 ? 1.05 : 0.75, 0.14, shade(PLANK, 0.75));
  // 바닥의 발판
  b.vis(x - 0.2, 0, z, 1.5, 0.06, len, shade(PLANK, 0.85));
}
/** 눕힌 둥근 건초더미. up이면 두 단으로 쌓는다. */
export function hay(b: Builder, x: number, z: number, turned: boolean, up = false): void {
  b.solid(x, 0, z, 1.7, 1.5, 1.7, 'wood');
  b.cyl(x, 0.1, z, 0.82, 0.82, 1.5, STRAW, 12, turned ? { rx: Math.PI / 2 } : { rz: Math.PI / 2 });
  b.cyl(x, 0.1, z, 0.5, 0.5, 1.53, shade(STRAW, 0.82), 10, turned ? { rx: Math.PI / 2 } : { rz: Math.PI / 2 });
  if (up) b.cyl(x + 0.1, 1.45, z, 0.7, 0.7, 1.4, shade(STRAW, 1.06), 12, turned ? { rz: Math.PI / 2 } : { rx: Math.PI / 2 });
}
/** 나무 울타리 한 줄. 두 가로대 사이로 쏠 수 있어 통로만 막는다. */
export function fence(b: Builder, a: 'x' | 'z', x: number, z: number, len: number): void {
  for (const y of [0.45, 0.85]) b.ax(a, x, y, z, 0, 0, len, 0.1, 0.06, PLANK);
  for (let l = -len / 2; l <= len / 2; l += 2) b.ax(a, x, 0, z, l, 0, 0.14, 1.1, 0.14, shade(PLANK, 0.8));
  b.axSolid(a, x, 0.4, z, 0, 0, len, 0.55, 0.1, 'wood');
}

export function line(b: Builder): void {
  // 방어선: 길을 비워 두고 좌우로 참호와 모래주머니가 늘어선다
  trench(b, -34, -5);
  trench(b, 5, 34);
  for (const z of [-3.9, 3.9]) b.sandbags(LINE_X + 7.4, z, 'z', 2.6, 4);
  for (const z of [-28, -18, -9, 9, 18, 28]) b.sandbags(LINE_X + 6.5, z, 'z', 3.4, 5);
  for (const z of [-24, 24]) b.sandbags(LINE_X - 3, z, 'x', 3.2);
  // 깃발선
  for (let z = -36; z <= 36; z += 12) {
    b.cyl(LINE_X + 2.4, 0, z, 0.05, 0.07, 5.4, 0xcfcac0, 6);
    b.out.flags.push({ x: LINE_X + 2.4, y: 5.2, z, team: 'ally' });
  }
  for (const z of [-21, -7, 7, 21]) b.lamp(LINE_X - 0.6, z, 1, 0);
  b.tent(-64, -20, 'z', 0x4b83b8);
  b.tent(-64, 20, 'z', 0x4b83b8);
  b.truck(-62, 8, 'x', 0x3f6f9e, 0x35597a, 1);
  b.crate(-49, -8, 1.1);
  b.crate(-49.9, -6.9, 0.9);
  b.crate(-49, 9, 1.1);
  for (const [x, z] of [[-48, -12], [-48.7, -12.4], [-48, 13]] as const) b.barrel(x, z);
}
function fields(b: Builder): void {
  for (const [x, z, t, up] of [
    [-22, -14, 0, 1], [-20, -12.4, 1, 0], [-24, 13, 1, 1], [-15, 20, 0, 0], [-28, -23, 1, 0], [-30, 22, 0, 0], [-4, -16, 1, 0], [4, 14, 0, 1], [10, -21, 0, 0],
    [11, 22, 1, 0], [-18, 37, 0, 1], [-26, -40, 1, 1], [2, 40, 1, 0], [-2, -41, 0, 0], [34, 20, 1, 0], [35.5, -21, 0, 1],
  ] as const) hay(b, x, z, !!t, !!up);
  // 울타리: 밭 가장자리를 따라 끊겨 있다
  for (const [a, x, z, len] of [
    ['z', -13, -40, 18], ['z', -9, 40, 18], ['x', -25, -27, 14], ['x', -24, 27, 14], ['x', 3, -28, 12], ['x', 4, 28, 12], ['z', 15.6, -16, 12], ['z', 15.6, 16, 12], ['z', 30.4, 42, 14], ['z', 30.4, -43, 14],
  ] as const) fence(b, a, x, z, len);
  // 강나루의 나무다리와 물레방아 곳간
  b.solid(23, 0, 0, 12, 0.18, 5.6, 'wood');
  for (let x = 17.4; x < 29; x += 0.62) b.vis(x, 0.02, 0, 0.56, 0.16, 5.6, x % 1.2 < 0.6 ? PLANK : shade(PLANK, 1.12));
  for (const z of [-2.8, 2.8]) b.vis(23, 0.75, z, 12, 0.1, 0.1, shade(PLANK, 0.8));
  for (const x of [17.6, 21, 25, 28.4]) for (const z of [-2.8, 2.8]) b.vis(x, 0, z, 0.18, 0.95, 0.18, shade(PLANK, 0.75));
  b.sandbags(-2, -6, 'z', 3.4);
  b.sandbags(12, 6, 'z', 3.4);
  b.rock(-10, -8, 1.1);
  b.rock(-11, 10, 0.9);
}
function village(b: Builder): void {
  b.house(42, -16, 12, 10, 0xd3b483, 0x6e8f74, ['s', 'w'], 'n');
  b.house(42, 16, 12, 10, 0xb7715a, 0xe8d8b6, ['n', 'w'], 's');
  b.tower(63, -14, 9, 9, 2, 0x8fa2a0, 0xe5dcc6, 'gable');
  b.tower(63, 14, 9, 9, 2, 0xd0a96c, 0xf0e4c8, 'gable');
  b.tower(62, -31, 10, 8, 2, 0xbd8a5f, 0xefe0c2, 'gable');
  b.tower(62, 31, 10, 8, 2, 0x86a0ae, 0xe9e2d0, 'gable');
  b.tower(42, -31, 8, 8, 1, 0x9a7f62, 0xe0d2b4, 'gable');
  b.tower(42, 31, 8, 8, 1, 0xa08a6c, 0xe0d2b4, 'gable');
  // 광장의 우물
  b.solid(52, 0, 0, 2.2, 0.9, 2.2, 'concrete');
  b.cyl(52, 0, 0, 1.15, 1.2, 0.9, 0x9b958b, 12);
  b.cyl(52, 0.86, 0, 0.9, 0.9, 0.06, 0x1d2a33, 12);
  for (const s of [-1, 1]) b.vis(52, 0, s * 1.05, 0.14, 2.3, 0.14, PLANK);
  b.vis(52, 2.3, 0, 1.6, 0.14, 2.8, 0x8a3e2a);
  for (const [x, z] of [[47.4, -7.4], [57, 7.4], [57.4, -7], [47, 7.6]] as const) b.crate(x, z, 1);
  for (const [x, z, a] of [[45, -3.8, 'z'], [45, 3.8, 'z'], [58, 0, 'z'], [52, -9, 'x'], [52, 9, 'x']] as const) b.sandbags(x, z, a, 3.4);
  b.truck(68, -4, 'x', 0x9e4436, 0x7d3529, -1);
  for (const [x, z] of [[56, -10.4], [48.6, 10.6]] as const) b.barrel(x, z);
  for (const [x, z, s] of [[48.6, -10.6, 1], [55.6, 10.6, -1], [49.2, -26, 1], [55, 26, -1]] as const) b.lamp(x, z, 0, s);
  for (const z of [-6, 6]) {
    b.cyl(66, 0, z, 0.06, 0.08, 7, 0xcfcac0, 6);
    b.out.flags.push({ x: 66, y: 6.8, z, team: 'enemy' });
  }
}

/** 둘레: 보이지 않는 벽과 낮은 돌담 */
function rim(b: Builder): void {
  for (const s of [-1, 1]) {
    b.solid(0, 0, s * (HALF_Z - 0.3), HALF_X * 2, 40, 0.6, 'concrete');
    b.solid(s * (HALF_X - 0.3), 0, 0, 0.6, 40, HALF_Z * 2, 'concrete');
    for (let x = -HALF_X + 2; x < HALF_X; x += 4) if (!inRect(RIVER, x, 0, 2)) b.vis(x, 0, s * (HALF_Z - 0.4), 3.8, 0.9 + b.rng() * 0.25, 0.7, 0x857d72);
    for (let z = -HALF_Z + 2; z < HALF_Z; z += 4) if (Math.abs(z) > 3) b.vis(s * (HALF_X - 0.4), 0, z, 0.7, 0.9 + b.rng() * 0.25, 3.8, 0x857d72);
  }
  // 멀리 보이는 농가와 풍차
  for (const [x, z, h] of [[104, -44, 6], [112, 30, 7], [-104, 48, 6], [98, 70, 5], [-110, -52, 6]] as const) {
    b.vis(x, 0, z, 9, h, 7, 0xa89373);
    b.vis(x, h, z, 10, 1.6, 8, 0x7b4436);
    for (const s of [-2.4, 2.4]) b.vis(x - Math.sign(x) * 4.6, 2, z + s, 0.1, 1.3, 1.1, b.rng() < 0.7 ? LIT : GLASS, { glow: true });
  }
  b.cyl(106, 0, -8, 2.4, 3.4, 13, 0xcdbf9f, 8);
  b.cyl(106, 13, -8, 0.2, 2.8, 2.6, 0x7b4436, 8);
  for (let i = 0; i < 4; i++) b.vis(103, 12 - 0.4, -8, 0.16, 0.8, 15, 0xe0d2b4, { rx: (i * Math.PI) / 2 + 0.4 });
  b.vis(103.6, 12.2, -8, 1.6, 0.4, 0.4, STEEL);
}

export function buildField(): Layout {
  const b = new Builder();
  Object.assign(b.out, { mode: 'field', points: FIELD_POINTS, bases: BASES } satisfies Partial<Layout>);
  line(b);
  fields(b);
  village(b);
  rim(b);
  b.out.smokes.push({ x: 118, y: 6, z: -62, s: 4.4, r: 0, kind: 0 }, { x: -126, y: 6, z: 34, s: 5, r: 0, kind: 0 });

  // 나무와 풀: 길·강·밭·건물을 피해 놓는다
  const still = b.out.solids.filter((s) => s.y0 < 0.5 && s.y1 < 39);
  const free = (x: number, z: number, m: number): boolean =>
    !LANES.some((r) => inRect(r, x, z, m)) && !inRect(RIVER, x, z, m) &&
    !still.some((s) => x > s.x0 - m && x < s.x1 + m && z > s.z0 - m && z < s.z1 + m) && !FIELD_POINTS.some((p) => Math.hypot(p.x - x, p.z - z) < p.r + m);
  for (let i = 0, n = 0; i < 700 && n < 40; i++) {
    const x = (b.rng() * 2 - 1) * (HALF_X - 4);
    const z = (b.rng() * 2 - 1) * (HALF_Z - 3);
    // 방어선 앞은 쏘는 길이라 비워 둔다
    if (!free(x, z, 2) || PLOTS.some((p) => inRect(p, x, z)) || (x > LINE_X && x < -8 && Math.abs(z) < 34)) continue;
    b.tree(x, z, 0.85 + b.rng() * 0.6, b.rng() < 0.4 ? 0 : 1);
    n++;
  }
  for (let i = 0; i < 9000 && b.out.tufts.length < 2200; i++) {
    const x = (b.rng() * 2 - 1) * (HALF_X - 1);
    const z = (b.rng() * 2 - 1) * (HALF_Z - 1);
    const plot = PLOTS.find((p) => inRect(p, x, z));
    if (plot?.kind === 1 || (!plot && grassiness(x, z) < 0.42) || !free(x, z, 0.3)) continue;
    b.out.tufts.push({ x, y: 0, z, s: (plot?.kind === 0 ? 1.1 : 0.6) + b.rng() * 0.6, r: b.rng() * 6.28, kind: plot?.kind === 0 ? 1 : 0 });
  }
  for (let i = 0; i < 180; i++) {
    const a = b.rng() * Math.PI * 2;
    const r = 1.28 + b.rng() * 0.7;
    b.tree(Math.cos(a) * HALF_X * r * 1.12, Math.sin(a) * HALF_Z * r * 1.3, 1.1 + b.rng() * 1.1, b.rng() < 0.6 ? 0 : 1, false);
  }
  return b.out;
}

/** 낙하산이 내려앉을 만한 들판의 빈자리 */
export function landingSpots(n: number, seed: number, area: Rect, solids: Layout['solids']): Vec3[] {
  const rng = mulberry32(seed);
  const out: Vec3[] = [];
  for (let i = 0; i < 4000 && out.length < n; i++) {
    const x = area.x0 + rng() * (area.x1 - area.x0);
    const z = area.z0 + rng() * (area.z1 - area.z0);
    if (!solids.some((s) => s.y1 < 39 && x > s.x0 - 1.4 && x < s.x1 + 1.4 && z > s.z0 - 1.4 && z < s.z1 + 1.4)) out.push({ x, y: 0, z });
  }
  return out;
}
