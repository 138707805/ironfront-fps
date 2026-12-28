import { fence, hay, line, LINE_X } from './fieldmap';
import { NO_POINTS } from './bunkermap';
import { Builder, grassiness, HALF_X, HALF_Z, LIT, shade, type Layout, type Rect } from './layout';
import { lerp } from './math';

/**
 * 제10막의 교차로. 서쪽 방어선은 들판 맵의 것을 그대로 쓰고, 동쪽에서 굽어 온 큰길이 방어선 앞에서 남북으로 갈라진다.
 * 큰길은 맵 밖 270m까지 이어져 적 대열이 멀리서부터 보인다.
 */
type At = readonly [x: number, z: number];
export type Branch = 'north' | 'south';
export const CROSS = { x: 12, z: 0 } as const;
const MAIN: readonly At[] = [[274, -30], [236, -38], [200, -22], [164, 6], [128, 20], [96, 14], [68, -4], [42, -11], [24, -4], [CROSS.x, CROSS.z]];
const BRANCH: Record<Branch, readonly At[]> = {
  north: [[2, -5], [-5, -15], [-8, -28], [-6, -44]],
  south: [[2, 5], [-5, 15], [-8, 28], [-6, 44]],
};
/** 도로 폭의 절반 */
export const ROAD_HALF = 4;

/** 매끈한 곡선을 1m 간격의 점으로 */
function smoothPath(pts: readonly At[]): At[] {
  const dense: At[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const [a, b, c, d] = [pts[Math.max(0, i - 1)]!, pts[i]!, pts[i + 1]!, pts[Math.min(pts.length - 1, i + 2)]!];
    for (let k = 0; k < 40; k++) {
      const t = k / 40;
      const f = (n: 0 | 1): number => 0.5 * (2 * b[n] + (c[n] - a[n]) * t + (2 * a[n] - 5 * b[n] + 4 * c[n] - d[n]) * t * t + (3 * b[n] - a[n] - 3 * c[n] + d[n]) * t ** 3);
      dense.push([f(0), f(1)]);
    }
  }
  dense.push(pts.at(-1)!);
  const out: At[] = [dense[0]!];
  let left = 1;
  for (let i = 1; i < dense.length; i++) {
    let [px, pz] = dense[i - 1]!;
    const [x, z] = dense[i]!;
    let len = Math.hypot(x - px, z - pz);
    while (len >= left) {
      px = lerp(px, x, left / len);
      pz = lerp(pz, z, left / len);
      out.push([px, pz]);
      len -= left;
      left = 1;
    }
    left -= len;
  }
  return out;
}
/** 갈림길마다의 전체 길. 점 번호가 곧 달린 거리(m)다. */
export const ROUTES: Record<Branch, readonly At[]> = {
  north: smoothPath([...MAIN, ...BRANCH.north]),
  south: smoothPath([...MAIN, ...BRANCH.south]),
};
/** 도로 시작에서 교차로까지의 거리 */
export const CROSS_AT = ROUTES.north.reduce((best, [x, z], i, all) => (Math.hypot(x - CROSS.x, z - CROSS.z) < Math.hypot(all[best]![0] - CROSS.x, all[best]![1] - CROSS.z) ? i : best), 0);

/** 길 위 s미터 지점의 자리와 나아가는 방향 */
export function roadAt(branch: Branch, s: number): { x: number; z: number; dx: number; dz: number } {
  const path = ROUTES[branch];
  const at = Math.min(Math.max(s, 0), path.length - 1.001);
  const i = Math.floor(at);
  const [a, b] = [path[i]!, path[i + 1]!];
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  return { x: lerp(a[0], b[0], at - i), z: lerp(a[1], b[1], at - i), dx: (b[0] - a[0]) / l, dz: (b[1] - a[1]) / l };
}
export const roadLen = (branch: Branch): number => ROUTES[branch].length - 1;
/** 도로 중심선까지의 거리 */
export function roadGap(x: number, z: number): number {
  let best = Infinity;
  for (const path of [ROUTES.north, ROUTES.south]) for (let i = 0; i < path.length; i += 3) best = Math.min(best, Math.hypot(path[i]![0] - x, path[i]![1] - z));
  return best;
}

export const CROSS_PLOTS: readonly (Rect & { kind: number })[] = [
  { x0: 20, z0: -52, x1: 46, z1: -24, kind: 0 }, { x0: 18, z0: 12, x1: 44, z1: 36, kind: 1 }, { x0: 48, z0: 18, x1: 76, z1: 52, kind: 0 }, { x0: 52, z0: -50, x1: 76, z1: -20, kind: 2 },
  { x0: -34, z0: 38, x1: -14, z1: 53, kind: 2 }, { x0: -34, z0: -53, x1: -14, z1: -38, kind: 1 },
];
const BASES = { ally: { x: -56, y: 0, z: 0 }, enemy: { x: 74, y: 0, z: 30 } } as const;
const POLE = 0x5b4632;

/** 전신주. 다음 전신주까지 전선 세 가닥을 늘어뜨린다. */
function poles(b: Builder, at: readonly At[]): void {
  at.forEach(([x, z], i) => {
    b.solid(x, 0, z, 0.3, 7.4, 0.3, 'wood');
    b.cyl(x, 0, z, 0.1, 0.15, 7.4, POLE, 7);
    b.vis(x, 6.6, z, 0.12, 0.12, 2, shade(POLE, 0.8));
    const next = at[i + 1];
    if (!next) return;
    const [dx, dz] = [next[0] - x, next[1] - z];
    const len = Math.hypot(dx, dz);
    for (const s of [-0.85, 0.85]) b.vis(x + dx / 2, 6.55, z + dz / 2 + s, 0.03, 0.03, len, 0x1f1c1a, { ry: Math.atan2(dx, dz) });
  });
}
/** 부서진 담. 뒤에 서면 허리까지 가린다. */
function ruin(b: Builder, a: 'x' | 'z', x: number, z: number, len: number): void {
  b.axSolid(a, x, 0, z, 0, 0, len, 1.2, 0.4, 'concrete');
  for (let l = -len / 2 + 0.35; l < len / 2; l += 0.7) b.ax(a, x, 0, z, l, 0, 0.68, 1.05 + b.rng() * 0.5, 0.4, shade(0x9a8f80, 0.9 + b.rng() * 0.2));
}
function rim(b: Builder): void {
  for (const s of [-1, 1]) {
    b.solid(0, 0, s * (HALF_Z - 0.3), HALF_X * 2, 40, 0.6, 'concrete');
    b.solid(s * (HALF_X - 0.3), 0, 0, 0.6, 40, HALF_Z * 2, 'concrete');
    for (let x = -HALF_X + 2; x < HALF_X; x += 4) if (roadGap(x, s * HALF_Z) > 13) b.vis(x, 0, s * (HALF_Z - 0.4), 3.8, 0.9 + b.rng() * 0.25, 0.7, 0x857d72);
    for (let z = -HALF_Z + 2; z < HALF_Z; z += 4) if (roadGap(s * HALF_X, z) > 7) b.vis(s * (HALF_X - 0.4), 0, z, 0.7, 0.9 + b.rng() * 0.25, 3.8, 0x857d72);
  }
  // 불탄 농가와 멀리 켜진 창
  for (const [x, z, h] of [[118, -46, 6], [150, 48, 6], [-104, 48, 6], [-110, -52, 6]] as const) {
    b.vis(x, 0, z, 9, h, 7, 0x8d7c66);
    b.vis(x, h, z, 10, 1.6, 8, 0x5e3a30);
    b.vis(x - Math.sign(x) * 4.6, 2, z, 0.1, 1.3, 1.1, LIT, { glow: true });
  }
}

export function buildCrossroads(): Layout {
  const b = new Builder();
  Object.assign(b.out, { mode: 'crossroads', points: NO_POINTS, bases: BASES } satisfies Partial<Layout>);
  line(b);
  // 방어선 앞: 자리를 옮겨 가며 쏠 엄폐물
  for (const [x, z, a, len] of [[-28, -17, 'z', 3.4], [-28, 17, 'z', 3.4], [-26, -2.5, 'z', 3], [-24, 33, 'z', 3], [-24, -33, 'z', 3]] as const) b.sandbags(x, z, a, len, 5);
  for (const [x, z, a, len] of [[-22, -24, 'x', 6], [-21, 24, 'x', 6], [-18, 8, 'z', 5]] as const) ruin(b, a, x, z, len);
  for (const [x, z, t, up] of [[-32, -27, 0, 0], [-31, 27, 1, 0], [24, 18, 0, 1], [32, 27, 1, 0], [26, -32, 0, 0], [38, -40, 1, 1], [56, 28, 0, 0], [62, 40, 1, 1], [-20, 45, 0, 0], [-22, -46, 1, 0]] as const) hay(b, x, z, !!t, !!up);
  for (const [a, x, z, len] of [['x', 32, -22.6, 22], ['x', 30, 10.8, 20], ['z', 47, 34, 26], ['z', 50.6, -36, 22], ['z', -13, 46, 12], ['z', -13, -46, 12]] as const) fence(b, a, x, z, len);
  poles(b, [[78, 24], [52, 6], [26, 6], [-2, 0], [-28, -14]]);
  poles(b, [[-15, -20], [-16.5, -38], [-15, -53]]);
  poles(b, [[-16, 26], [-16.5, 38], [-15, 53]]);
  for (const [x, z, s] of [[15, 9.5, 1.2], [17, -11.5, 1], [-13.4, -9, 0.9], [44, 1.6, 1.3], [58, -13, 1]] as const) b.rock(x, z, s);
  // 이정표
  b.vis(-1.5, 0, -0.6, 0.14, 2.6, 0.14, POLE);
  for (const [y, r] of [[2.1, 0.5], [1.65, -0.5]] as const) b.vis(-1.5, y, -0.6, 1.5, 0.32, 0.06, 0xc9bd9c, { ry: r });
  rim(b);
  b.out.smokes.push({ x: 96, y: 4, z: -40, s: 4.4, r: 0, kind: 0 }, { x: 150, y: 6, z: 62, s: 5.4, r: 0, kind: 0 }, { x: -122, y: 6, z: 40, s: 4.6, r: 0, kind: 0 });

  const still = b.out.solids.filter((s) => s.y0 < 0.5 && s.y1 < 39);
  const free = (x: number, z: number, m: number): boolean => roadGap(x, z) > ROAD_HALF + 1 + m && !still.some((s) => x > s.x0 - m && x < s.x1 + m && z > s.z0 - m && z < s.z1 + m);
  for (let i = 0, n = 0; i < 700 && n < 30; i++) {
    const x = (b.rng() * 2 - 1) * (HALF_X - 4);
    const z = (b.rng() * 2 - 1) * (HALF_Z - 3);
    // 방어선에서 도로까지는 쏘는 길이라 비워 둔다
    if (!free(x, z, 2) || (x > LINE_X - 2 && x < 52 && Math.abs(z) < 42)) continue;
    b.tree(x, z, 0.85 + b.rng() * 0.6, b.rng() < 0.4 ? 0 : 1);
    n++;
  }
  for (let i = 0; i < 9000 && b.out.tufts.length < 2200; i++) {
    const x = (b.rng() * 2 - 1) * (HALF_X - 1);
    const z = (b.rng() * 2 - 1) * (HALF_Z - 1);
    const plot = CROSS_PLOTS.find((p) => x > p.x0 && x < p.x1 && z > p.z0 && z < p.z1);
    if (plot?.kind === 1 || (!plot && grassiness(x, z) < 0.42) || !free(x, z, 0)) continue;
    b.out.tufts.push({ x, y: 0, z, s: (plot?.kind === 0 ? 1.1 : 0.6) + b.rng() * 0.6, r: b.rng() * 6.28, kind: plot?.kind === 0 ? 1 : 0 });
  }
  for (let i = 0; i < 230; i++) {
    const a = b.rng() * Math.PI * 2;
    const r = 1.28 + b.rng() * 0.7;
    const [x, z] = [Math.cos(a) * HALF_X * r * 1.12, Math.sin(a) * HALF_Z * r * 1.3];
    if (roadGap(x, z) > 16) b.tree(x, z, 1.1 + b.rng() * 1.1, b.rng() < 0.6 ? 0 : 1, false);
  }
  return b.out;
}
