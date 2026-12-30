import { NO_POINTS } from './bunkermap';
import { Builder, grassiness, HALF_X, HALF_Z, shade, type Layout, type Rect } from './layout';
import type { Post } from './watch';

/** 밤에 숨어드는 두 작전의 땅: 적 진영(camp)과 숲속 발사 진지(launch) */
const HESCO = 0x9b8a66;
const CANVAS = 0x5d6b4c;

export interface Ground {
  start: { x: number; z: number };
  /** 빠져나갈 자리 */
  exit: { x: number; z: number };
  routes: readonly Post[];
}
/* ---------- 적 진영 ---------- */
export const CAMP: Ground & { ammo: { x: number; z: number } } = {
  start: { x: -70, z: 33 },
  exit: { x: -68, z: -36 },
  ammo: { x: 44, z: -14 },
  routes: [
    [[-24, 8], [-24, -14]],
    [[-8, -28], [22, -28]],
    [[52, -6], [52, -26], [36, -26], [52, -26]],
    [[4, 2], [30, 2]],
    [[14, 28], [46, 28]],
    [[62, 20], [62, -20]],
    [[-6, 14], [-6, 30], [8, 30], [-6, 30]],
    [[34, 12], [54, 12]],
  ],
};
const WALLS: readonly (readonly ['x' | 'z', number, number, number])[] = [
  ['z', -18, -38, -5], ['z', -18, 5, 38], ['z', 68, -38, 38], ['x', -38, -18, 12], ['x', -38, 17, 68], ['x', 38, -18, 26], ['x', 38, 31, 68],
];
/** 흙 상자 담. 키보다 높아 몸을 가린다. */
function hesco(b: Builder, a: 'x' | 'z', fixed: number, from: number, to: number): void {
  const [mid, len] = [(from + to) / 2, to - from];
  b.axSolid(a, a === 'x' ? mid : fixed, 0, a === 'x' ? fixed : mid, 0, 0, len, 2.3, 1.1, 'sand');
  for (let l = from + 0.75; l < to; l += 1.5) {
    const [x, z] = a === 'x' ? [l, fixed] : [fixed, l];
    b.ax(a, x, 0, z, 0, 0, 1.42, 1.15, 1.08, shade(HESCO, 0.86 + b.rng() * 0.16));
    b.ax(a, x, 1.17, z, 0, 0, 1.42, 1.12, 1.02, shade(HESCO, 0.92 + b.rng() * 0.16));
  }
}
/** 망루: 사다리는 없고 등불만 비춘다 */
function tower(b: Builder, x: number, z: number): void {
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
    b.solid(x + sx, 0, z + sz, 0.24, 5, 0.24, 'wood');
    b.vis(x + sx, 0, z + sz, 0.2, 5, 0.2, 0x5b4632);
  }
  b.block(x, 5, z, 2.8, 0.2, 2.8, 0x6f5638, 'wood');
  b.vis(x, 5.2, z, 2.8, 0.8, 0.1, 0x6f5638);
  b.vis(x, 7.1, z, 3.2, 0.16, 3.2, 0x4d5548);
  for (const s of [-1.3, 1.3]) b.vis(x + s, 5.2, z, 0.1, 1.9, 2.8, 0x6f5638);
  b.vis(x, 5.4, z + 1.4, 0.5, 0.4, 0.2, 0xfff0c4, { glow: true });
  b.out.lamps.push({ x, y: 5.6, z: z + 1.5, s: 2.4, r: 0, kind: 0 });
}
function rim(b: Builder): void {
  for (const s of [-1, 1]) {
    b.solid(0, 0, s * (HALF_Z - 0.3), HALF_X * 2, 40, 0.6, 'concrete');
    b.solid(s * (HALF_X - 0.3), 0, 0, 0.6, 40, HALF_Z * 2, 'concrete');
  }
}
/** 숲과 풀. keep: 비워 둘 자리 */
function wood(b: Builder, n: number, open: (x: number, z: number) => boolean, tufts: number): void {
  const still = b.out.solids.filter((s) => s.y0 < 0.5 && s.y1 < 39);
  const free = (x: number, z: number, m: number): boolean => open(x, z) && !still.some((s) => x > s.x0 - m && x < s.x1 + m && z > s.z0 - m && z < s.z1 + m);
  for (let i = 0, k = 0; i < n * 14 && k < n; i++) {
    const [x, z] = [(b.rng() * 2 - 1) * (HALF_X - 4), (b.rng() * 2 - 1) * (HALF_Z - 3)];
    if (!free(x, z, 1.6)) continue;
    b.tree(x, z, 0.9 + b.rng() * 0.7, b.rng() < 0.62 ? 0 : 1);
    k++;
  }
  for (let i = 0; i < 7000 && b.out.tufts.length < tufts; i++) {
    const [x, z] = [(b.rng() * 2 - 1) * (HALF_X - 1), (b.rng() * 2 - 1) * (HALF_Z - 1)];
    if (grassiness(x, z) < 0.4 || !free(x, z, 0)) continue;
    b.out.tufts.push({ x, y: 0, z, s: 0.7 + b.rng() * 0.7, r: b.rng() * 6.28, kind: 0 });
  }
  for (let i = 0; i < 210; i++) {
    const a = b.rng() * Math.PI * 2;
    const r = 1.28 + b.rng() * 0.7;
    b.tree(Math.cos(a) * HALF_X * r * 1.12, Math.sin(a) * HALF_Z * r * 1.3, 1.1 + b.rng() * 1.1, b.rng() < 0.7 ? 0 : 1, false);
  }
}
export const CAMP_LANES: readonly Rect[] = [{ x0: -80, z0: -2.4, x1: 60, z1: 2.4 }, { x0: 26, z0: -34, x1: 30, z1: 34 }];
export function buildCamp(): Layout {
  const b = new Builder();
  Object.assign(b.out, { mode: 'camp', points: NO_POINTS, bases: { ally: { ...CAMP.start, y: 0 }, enemy: { x: 28, y: 0, z: 0 } } } satisfies Partial<Layout>);
  for (const w of WALLS) hesco(b, ...w);
  // 막사 줄, 창고 컨테이너, 차량
  for (const [x, z] of [[-6, -20], [4, -20], [14, -20], [2, 20], [22, 20], [36, 20]] as const) b.tent(x, z, 'z', CANVAS);
  b.container(24, -10, 0, 'x', 0x6a7a58);
  b.container(16, -10, 0, 'x', 0x8a6a4a);
  b.container(16, -10, 1, 'x', 0x5a6a7a);
  b.container(56, 24, 0, 'z', 0x6a7a58);
  b.container(-10, 7, 0, 'x', 0x7a6a58, 6, true);
  b.truck(8, 9, 'x', 0x55604a, 0x5d6b4c);
  b.truck(44, 6.5, 'x', 0x55604a, 0x5d6b4c, -1);
  b.car(-32, 9, 'z', 0x59624e);
  for (const [x, z, a, len] of [[-14, -6, 'z', 4], [-14, 5.5, 'z', 3], [34, -4, 'x', 5], [33, -22, 'z', 5], [48, 18, 'x', 4], [20, 8, 'x', 4]] as const) b.sandbags(x, z, a, len, 4);
  for (const [x, z, s] of [[-3, -8, 1.2], [-1.8, -8.2, 1], [30.5, -31, 1.2], [38, 30, 1.2], [39.2, 30.2, 0.9], [10, 16, 1], [58, -8, 1.2], [58, -9.4, 1.1], [12, -31, 1.2]] as const) b.crate(x, z, s);
  // 탄약고: 세 벽과 지붕, 안에 상자 더미
  const { x, z } = CAMP.ammo;
  b.block(x + 4, 0, z, 0.4, 3, 9, 0x7c776a);
  for (const s of [-1, 1]) b.block(x, 0, z + s * 4.3, 8, 3, 0.4, 0x7c776a);
  b.block(x, 3, z, 9, 0.3, 9.6, 0x5a6048);
  for (const [dx, dz, y] of [[2.6, -2.6, 0], [2.6, -1.3, 0], [2.6, 2.6, 0], [2.6, 1.4, 0], [2.6, -2, 1.1], [2.6, 2, 1.1]] as const) b.crate(x + dx, z + dz, 1.1, y);
  for (const s of [-1, 1]) b.barrel(x - 2.6, z + s * 3.3);
  b.vis(x, 2.7, z, 0.4, 0.12, 0.4, 0xffc46b, { glow: true });
  b.out.lamps.push({ x: x - 1, y: 2.6, z, s: 1.4, r: 0, kind: 0 });
  // 등불 사이에 어두운 길이 남는다
  for (const [lx, lz, dx, dz] of [[-15, -3.4, 1, 0], [20, 3.4, 0, -1], [34, -10, 1, 0], [6, -30, 0, 1], [30, 32, 0, -1], [60, 2, -1, 0]] as const) b.lamp(lx, lz, dx, dz);
  tower(b, 64, -33);
  tower(b, -13, 33);
  for (const [rx, rz, s] of [[-46, 22, 1.6], [-38, -20, 1.8], [-52, -4, 1.4], [-30, 30, 1.7], [-28, -32, 1.5], [-60, 14, 1.3]] as const) b.rock(rx, rz, s);
  rim(b);
  b.out.smokes.push({ x: 110, y: 5, z: -40, s: 4.6, r: 0, kind: 0 });
  wood(b, 46, (px, pz) => px < -21 && Math.abs(pz) > 4 && Math.hypot(px - CAMP.start.x, pz - CAMP.start.z) > 4 && Math.hypot(px - CAMP.exit.x, pz - CAMP.exit.z) > 4 && !CAMP.routes[0]!.some(([gx]) => Math.abs(px - gx) < 2), 1500);
  return b.out;
}

/* ---------- 발사 진지 ---------- */
/** 이동식 발사대가 도는 길과 멈춰 숨는 자리(점 번호) */
export const TEL_ROAD: readonly (readonly [x: number, z: number])[] = [[30, -30], [34, -12], [22, 2], [26, 20], [46, 28], [60, 14], [56, -10], [48, -26]];
export const TEL_HIDES = [0, 3, 5] as const;
export const LAUNCH: Ground = {
  start: { x: -70, z: 30 },
  exit: { x: -70, z: -34 },
  routes: [
    [[-20, -16], [2, -24]],
    [[-14, 20], [8, 30]],
    [[12, -8], [12, 12]],
    [[40, 4], [48, -4]],
    [[36, 38], [54, 40]],
    [[66, -30], [66, 2]],
  ],
};
/** 길 위의 자리와 나아가는 쪽. s: 길을 따라 잰 거리(m). 고리처럼 돈다. */
export function telAt(s: number): { x: number; z: number; dx: number; dz: number } {
  let left = ((s % TEL_LOOP) + TEL_LOOP) % TEL_LOOP;
  for (let i = 0; i < TEL_ROAD.length; i++) {
    const [a, b] = [TEL_ROAD[i]!, TEL_ROAD[(i + 1) % TEL_ROAD.length]!];
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (left <= d) return { x: a[0] + ((b[0] - a[0]) * left) / d, z: a[1] + ((b[1] - a[1]) * left) / d, dx: (b[0] - a[0]) / d, dz: (b[1] - a[1]) / d };
    left -= d;
  }
  return { x: TEL_ROAD[0]![0], z: TEL_ROAD[0]![1], dx: 0, dz: 1 };
}
const legs = TEL_ROAD.map((a, i) => {
  const b = TEL_ROAD[(i + 1) % TEL_ROAD.length]!;
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
});
export const TEL_LOOP = legs.reduce((n, d) => n + d, 0);
/** 숨는 자리까지의 거리 */
export const TEL_STOPS: readonly number[] = TEL_HIDES.map((i) => legs.slice(0, i).reduce((n, d) => n + d, 0));
const roadGap = (x: number, z: number): number => Math.min(...TEL_ROAD.map(([ax, az], i) => {
  const [bx, bz] = TEL_ROAD[(i + 1) % TEL_ROAD.length]!;
  const [vx, vz] = [bx - ax, bz - az];
  const t = Math.min(1, Math.max(0, ((x - ax) * vx + (z - az) * vz) / (vx * vx + vz * vz)));
  return Math.hypot(x - ax - vx * t, z - az - vz * t);
}));
export const LAUNCH_TRACKS = [[...TEL_ROAD, TEL_ROAD[0]!].flatMap(([x, z], i, all) => {
  const n = all[i + 1];
  return n ? Array.from({ length: 8 }, (_, k) => [x + ((n[0] - x) * k) / 8, z + ((n[1] - z) * k) / 8] as const) : [[x, z] as const];
})];
export function buildLaunch(): Layout {
  const b = new Builder();
  Object.assign(b.out, { mode: 'launch', points: NO_POINTS, bases: { ally: { ...LAUNCH.start, y: 0 }, enemy: { x: 30, y: 0, z: -4 } } } satisfies Partial<Layout>);
  // 숨는 자리마다 위장망 기둥과 등불
  for (const [i, k] of TEL_HIDES.entries()) {
    const [x, z] = TEL_ROAD[k]!;
    b.lamp(x + (i === 1 ? -7 : 7), z + (i === 2 ? 5 : -5), i === 1 ? 1 : -1, 0);
    for (const [dx, dz] of [[-9, 6], [-9.8, 7], [-8.8, 7.4]] as const) b.crate(x + (i === 2 ? -dx : dx), z + dz, 1.1);
  }
  for (const [x, z] of [[8, -36], [16, -36], [40, 12]] as const) b.tent(x, z, 'x', CANVAS);
  b.truck(4, -8, 'x', 0x55604a, 0x5d6b4c);
  b.container(44, 45, 0, 'x', 0x6a7a58);
  for (const [x, z, a, len] of [[6, 4, 'z', 5], [16, 26, 'x', 5], [-2, -30, 'z', 4], [52, 6, 'x', 5]] as const) b.sandbags(x, z, a, len, 4);
  // 내려다보기 좋은 바위 턱
  for (const [x, z, s] of [[-12, 6, 2.2], [-14, 8.4, 1.7], [-6, -14, 2], [4, 36, 1.9], [-34, 16, 1.7], [-40, -14, 1.9], [-52, 24, 1.5], [-56, -22, 1.6], [-26, 34, 1.6], [-24, -34, 1.7], [14, -20, 1.6], [70, 34, 1.9]] as const) b.rock(x, z, s);
  rim(b);
  b.out.smokes.push({ x: 120, y: 6, z: 50, s: 4.6, r: 0, kind: 0 });
  const near = (x: number, z: number): boolean => LAUNCH.routes.some((r) => {
    const [[ax, az], [bx, bz]] = [r[0]!, r[1]!];
    const t = Math.min(1, Math.max(0, ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / ((bx - ax) ** 2 + (bz - az) ** 2)));
    return Math.hypot(x - ax - (bx - ax) * t, z - az - (bz - az) * t) < 1.8;
  });
  wood(b, 92, (x, z) => roadGap(x, z) > 8 && !near(x, z) && [LAUNCH.start, LAUNCH.exit].every((p) => Math.hypot(x - p.x, z - p.z) > 4), 1900);
  return b.out;
}
