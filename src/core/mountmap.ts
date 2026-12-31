import { fbm, ridged, washed } from '../render/erosion';
import { NO_POINTS } from './bunkermap';
import { Builder, HALF_X, HALF_Z, type Layout } from './layout';
import { clamp, lerp, smooth, type Vec3 } from './math';
import type { Land } from './solids';
import type { Post } from './watch';

/** 고공침투 두 작전의 산: 침식 노이즈로 깎은 높이표 위에 능선 길과 계곡 길을 낸다 */
export const PEAK = {
  seed: 7311,
  /** 걸어 다니는 안쪽의 칸과 반쪽 폭(m), 먼 산의 칸과 반쪽 폭 */
  cell: 1,
  hx: 96,
  hz: 72,
  far: { cell: 12, half: 720 },
  /** 길이 끝나고 산으로 바뀌는 폭(m) */
  blend: 10,
  /** 이보다 가파르면 암벽이다(1m마다 오르는 높이) */
  climb: 0.82,
  /** 이보다 작고(칸) 낮은(m) 가파른 조각은 벼랑이 아니라 밟고 넘는 턱이다 */
  crumb: 30,
  ledge: 3,
  /** 길에서 이만큼까지는 가팔라도 다져진 길이다(m) */
  worn: 0.6,
} as const;

type Way = readonly (readonly [x: number, z: number, y: number])[];
const flat = (x: number, z: number, y: number): { x: number; y: number; z: number } => ({ x, y, z });
export const SITE = {
  /** 낙하산으로 내려앉을 자리와 퇴출 지점, 헬기가 앉을 자리 */
  drop: flat(-62, 30, 16),
  lz: flat(50, -42, 24),
  pad: flat(59, -43, 24),
  /** 탄약고가 선 마당 */
  depot: flat(34, 4, 10),
  /** 계곡이 내려다보이는 능선 */
  overlook: flat(-4, -12, 33),
} as const;
/** 평평하게 고른 자리 */
const PADS: readonly { x: number; y: number; z: number; r: number }[] = [
  { ...SITE.drop, r: 10 }, { ...SITE.lz, r: 9 }, { ...SITE.pad, r: 9 }, { ...SITE.depot, r: 11 }, { ...SITE.overlook, r: 4 },
];
const RIDGE: Way = [[-62, 30, 16], [-61, 14, 19], [-54, 0, 24], [-42, -9, 28], [-24, -13, 32], [-4, -12, 33], [10, -19, 29], [24, -24, 23], [36, -20, 17], [36, -8, 11]];
const VALLEY: Way = [[-62, 30, 16], [-48, 24, 12], [-32, 28, 8], [-14, 24, 6]];
/** 능선에서 계곡 쪽으로 튀어나온 전망 바위 */
const NOSE: Way = [[-4, -12, 33], [-3, -4, 30.6]];
const EXIT: Way = [[40, 0, 10], [50, -8, 14], [60, -18, 18], [60, -30, 22], [55, -40, 24]];
/** 이동식 발사대가 도는 계곡 길과 멈춰 숨는 자리(점 번호) */
export const TEL_TRAIL: Way = [[-14, 24, 6], [0, 33, 6], [18, 37, 6.5], [38, 34, 7.5], [54, 24, 9], [50, 9, 10], [32, 13, 9.5], [12, 14, 7.5], [-4, 14, 6.5]];
export const TRAIL_HIDES = [0, 3, 6, 7] as const;
const LOOP: Way = [...TEL_TRAIL, TEL_TRAIL[0]!];
const STEPS = TEL_TRAIL.map(([x, z], i) => Math.hypot(LOOP[i + 1]![0] - x, LOOP[i + 1]![1] - z));
export const TRAIL_LEN = STEPS.reduce((n, d) => n + d, 0);
/** 숨는 자리까지 길을 따라 잰 거리 */
export const TRAIL_STOPS: readonly number[] = TRAIL_HIDES.map((i) => STEPS.slice(0, i).reduce((n, d) => n + d, 0));
/** 길 위의 자리와 나아가는 쪽. s: 길을 따라 잰 거리(m). 고리처럼 돈다. */
export function trailAt(s: number): { x: number; z: number; dx: number; dz: number } {
  let left = ((s % TRAIL_LEN) + TRAIL_LEN) % TRAIL_LEN;
  const i = Math.max(0, STEPS.findIndex((d) => left <= d || void (left -= d)));
  const [a, b, d] = [LOOP[i]!, LOOP[i + 1]!, STEPS[i]!];
  const [dx, dz] = [(b[0] - a[0]) / d, (b[1] - a[1]) / d];
  return { x: a[0] + dx * left, z: a[1] + dz * left, dx, dz };
}
const WAYS: readonly { way: Way; w: number }[] = [{ way: RIDGE, w: 2.6 }, { way: VALLEY, w: 3.4 }, { way: NOSE, w: 1.8 }, { way: EXIT, w: 2.8 }, { way: LOOP, w: 3.6 }];
/** 길의 토막들. 자리(PADS)는 길이가 없는 토막이다. */
const LEGS: readonly (readonly number[])[] = [
  ...WAYS.flatMap(({ way, w }) => way.slice(1).map((b, i) => { const a = way[i]!; return [a[0], a[1], a[2], b[0] - a[0], b[1] - a[1], b[2] - a[2], w]; })),
  ...PADS.map((p) => [p.x, p.z, p.y, 0, 0, 0, p.r]),
];

/** 가장 가까운 길까지의 거리와 그 높이. 갈림길에서는 가까운 만큼 섞어 턱이 지지 않는다. */
export function trail(x: number, z: number): { gap: number; y: number } {
  let [gap, sum, all] = [Infinity, 0, 0];
  for (const [ax, az, ay, vx, vz, vy, w] of LEGS as readonly [number, number, number, number, number, number, number][]) {
    const l = vx * vx + vz * vz;
    const t = l ? clamp(((x - ax) * vx + (z - az) * vz) / l, 0, 1) : 0;
    const [dx, dz] = [x - ax - vx * t, z - az - vz * t];
    const d = Math.max(0, Math.sqrt(dx * dx + dz * dz) - w);
    const q = d * d + 0.08;
    const k = 1 / (q * Math.sqrt(q));
    if (d < gap) gap = d;
    sum += (ay + vy * t) * k;
    all += k;
  }
  return { gap, y: sum / all };
}
/** 사람 손이 닿지 않은 산. 계곡이 동서로 굽이치고, 북쪽 능선과 남쪽 벽이 솟고, 멀수록 높은 봉우리가 둘러선다. */
function wild(px: number, pz: number): number {
  const ring = Math.sqrt((px / 1.35) ** 2 + pz * pz);
  const out = smooth(70, 300, ring);
  // 먼 산일수록 크게 비틀어 능선이 곧지 않게 한다
  const x = px + (fbm(px / 90, pz / 90, PEAK.seed + 3, 2) - 0.5) * 90 * out;
  const z = pz + (fbm(px / 90 + 9, pz / 90, PEAK.seed + 4, 2) - 0.5) * 90 * out;
  const axis = Math.abs(z - 24 - 9 * Math.sin(x / 46) - 70 * Math.sin(x / 190) * smooth(90, 340, Math.abs(x)));
  const south = z > 24;
  const spine = 25 * Math.exp(-(((z + 13 + 5 * Math.sin(x / 24)) / 15) ** 2)) * smooth(-86, -52, x) * smooth(66, 24, x);
  const wall = (south ? 50 * smooth(16, 62, axis) : 14 * smooth(52, 76, axis)) + 92 * smooth(70, 330, axis);
  // 계곡의 양 끝은 무너져 내린 너덜이 막는다
  const end = 26 * smooth(66, 92, Math.abs(px) + (fbm(px / 17, pz / 17, PEAK.seed + 6, 2) - 0.5) * 22) * smooth(200, 100, Math.abs(px)) * smooth(70, 34, axis);
  const rough = lerp(15, 118, smooth(60, 330, ring)) * smooth(-4, 34, axis);
  const scale = lerp(58, 210, out);
  const crest = ridged(x / scale + 3.1, z / scale - 1.7, PEAK.seed, out > 0.5 ? 3 : 5);
  return Math.max(2.2, 6 + spine + wall + end + (crest - 0.24) * rough + (washed(x / lerp(26, 120, out), z / lerp(26, 120, out), PEAK.seed, out > 0.5 ? 3 : 4) - 0.32) * lerp(13, 60, out) + (fbm(x / 9, z / 9, PEAK.seed, 3) - 0.5) * 3.4 * (1 - out));
}
/** 그 자리의 땅 높이(m). 같은 자리면 언제나 같다. */
export function peakAt(x: number, z: number): number {
  const { gap, y } = trail(x, z);
  const grit = (fbm(x / 3.1, z / 3.1, PEAK.seed + 9, 2) - 0.5) * 0.24;
  return gap <= 0 ? y + grit : lerp(y + grit, wild(x, z), smooth(0, PEAK.blend, gap));
}

/** 네모난 높이표. 한 칸이 cell(m)이고 가운데가 원점이다. */
export interface Sheet {
  cell: number;
  /** 반쪽 폭(m)과 가로줄의 점 수 */
  hx: number;
  hz: number;
  nx: number;
  nz: number;
  y: Float32Array;
}
function sheet(cell: number, hx: number, hz: number, at: (x: number, z: number) => number): Sheet {
  const [nx, nz] = [(hx * 2) / cell + 1, (hz * 2) / cell + 1];
  const y = new Float32Array(nx * nz);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) y[j * nx + i] = at(i * cell - hx, j * cell - hz);
  return { cell, hx, hz, nx, nz, y };
}
/** 그물의 삼각형 위의 높이. 화면의 땅과 발밑의 땅이 어긋나지 않는다. */
function rest(s: Sheet, x: number, z: number): number {
  const [u, v] = [clamp((x + s.hx) / s.cell, 0, s.nx - 1.001), clamp((z + s.hz) / s.cell, 0, s.nz - 1.001)];
  const [i, j] = [Math.floor(u), Math.floor(v)];
  const [p, q] = [u - i, v - j];
  const c = j * s.nx + i;
  const [a, b, d, e] = [s.y[c]!, s.y[c + 1]!, s.y[c + s.nx]!, s.y[c + s.nx + 1]!];
  return p + q <= 1 ? a + (b - a) * p + (d - a) * q : e + (d - e) * (1 - p) + (b - e) * (1 - q);
}
export interface Massif extends Land {
  /** 걸어 다니는 안쪽의 촘촘한 그물과 먼 산의 성긴 그물 */
  near: Sheet;
  far: Sheet;
}
let made: Massif | null = null;
/** 산 한 채. 처음 부를 때 한 번만 깎는다. */
export function massif(): Massif {
  if (made) return made;
  const { cell, far: { cell: wide, half }, hx, hz } = PEAK;
  const far = sheet(wide, half, half, (x, z) => (Math.abs(x) < hx - wide && Math.abs(z) < hz - wide ? 0 : wild(x, z)));
  // 안쪽 그물의 가장자리는 먼 산의 삼각형에 맞춰 이음매를 없앤다
  const near = sheet(cell, hx, hz, (x, z) => {
    const k = Math.max(smooth(HALF_X, hx - 1, Math.abs(x)), smooth(HALF_Z, hz - 1, Math.abs(z)));
    return k >= 1 ? rest(far, x, z) : k > 0 ? lerp(peakAt(x, z), rest(far, x, z), k) : peakAt(x, z);
  });
  const height = (x: number, z: number): number => rest(Math.abs(x) < hx && Math.abs(z) < hz ? near : far, x, z);
  const sheer = (x: number, z: number): boolean => {
    const [gx, gz] = [height(x + 0.6, z) - height(x - 0.6, z), height(x, z + 0.6) - height(x, z - 0.6)];
    return gx * gx + gz * gz > (PEAK.climb * 1.2) ** 2;
  };
  return (made = { near, far, height, steep: cliffs(height, sheer) });
}
/**
 * 막는 벼랑. 외따로 떨어진 작은 턱과 길바닥은 뺀다: 풀밭에서 이유 없이 막히는 투명한 벽이 된다.
 * 길찾기 그물과 같은 1m 칸으로 가른다. 칸 안에서 다시 가르면 길 안내가 보이지 않는 귀퉁이에 걸린다.
 */
function cliffs(height: Land['height'], sheer: Land['steep']): Land['steep'] {
  const [w, h] = [HALF_X * 2, HALF_Z * 2];
  const mid = (c: number): [number, number] => [(c % w) + 0.5 - HALF_X, Math.floor(c / w) + 0.5 - HALF_Z];
  const raw = Uint8Array.from({ length: w * h }, (_, c) => +sheer(...mid(c)));
  const out = new Uint8Array(w * h);
  const around = (c: number): number[] => {
    const [i, j] = [c % w, Math.floor(c / w)];
    const all: number[] = [];
    for (let b = Math.max(0, j - 1); b <= Math.min(h - 1, j + 1); b++) for (let a = Math.max(0, i - 1); a <= Math.min(w - 1, i + 1); a++) all.push(b * w + a);
    return all;
  };
  const seen = new Uint8Array(w * h);
  for (let c = 0; c < raw.length; c++) {
    if (!raw[c] || seen[c]) continue;
    seen[c] = 1;
    const patch = [c];
    let [lo, hi] = [Infinity, -Infinity];
    for (const k of patch) {
      const y = height(...mid(k));
      [lo, hi] = [Math.min(lo, y), Math.max(hi, y)];
      for (const n of around(k)) if (raw[n] && !seen[n]) patch.push((seen[n] = 1, n));
    }
    if (patch.length <= PEAK.crumb && hi - lo < PEAK.ledge) continue;
    for (const k of patch) out[k] = 1;
  }
  for (let c = 0; c < out.length; c++) if (out[c] && trail(...mid(c)).gap <= PEAK.worn) out[c] = 0;
  return (x, z) => (Math.abs(x) >= HALF_X || Math.abs(z) >= HALF_Z ? sheer(x, z) : !!out[Math.floor(z + HALF_Z) * w + Math.floor(x + HALF_X)]);
}

/* ---------- 산 위에 세운 것들 ---------- */
export const PATROLS = {
  /** 탄약고 둘레와 두 길목 */
  depot: [
    [[-34, 27], [-20, 26]],
    [[-12, -13], [0, -12]],
    [[27, -3], [27, 11]],
    [[42, 9], [42, -3]],
    [[2, 33], [18, 37]],
    [[14, 14], [28, 13]],
    [[24, -23], [35, -20]],
    [[55, -13], [60, -24]],
  ],
  /** 발사대가 도는 길 */
  trail: [
    [[-34, 27], [-20, 26]],
    [[2, 33], [18, 37]],
    [[41, 9], [27, 11]],
    [[24, -23], [35, -20]],
    [[52, 22], [51, 11]],
    [[55, -13], [60, -24]],
  ],
} as const satisfies Record<string, readonly Post[]>;
/** 깃발이 선 자리 */
export const PENNANTS: readonly Vec3[] = [{ x: 26, y: 0, z: -4 }, { x: 44, y: 0, z: 12 }, { x: 45, y: 0, z: -36 }];
/** 탐조등을 단 망루 */
export const TOWER = { x: 43, z: 12, h: 5.2 } as const;

const KEYS = ['solids', 'boxes', 'cyls', 'trees', 'rocks', 'covers', 'tufts', 'lamps', 'flags'] as const;
/** 평지처럼 지은 것을 그 자리의 땅 높이로 들어 올린다 */
function raise(b: Builder, y: number, build: () => void): void {
  const from = KEYS.map((k) => b.out[k].length);
  build();
  KEYS.forEach((k, i) => {
    for (const it of b.out[k].slice(from[i])) {
      if ('y0' in it) [it.y0, it.y1] = [it.y0 + y, it.y1 + y];
      else it.y += y;
      if ('bags' in it) for (const p of it.bags) p.y += y;
    }
  });
}
function depot(b: Builder, x: number, z: number): void {
  b.block(x + 4, 0, z, 0.4, 3, 9, 0x7c776a);
  for (const s of [-1, 1]) b.block(x, 0, z + s * 4.3, 8, 3, 0.4, 0x7c776a);
  b.block(x, 3, z, 9, 0.3, 9.6, 0x5a6048);
  for (const [dx, dz, y] of [[2.6, -2.6, 0], [2.6, -1.3, 0], [2.6, 2.6, 0], [2.6, 1.4, 0], [2.6, -2, 1.1], [2.6, 2, 1.1]] as const) b.crate(x + dx, z + dz, 1.1, y);
  b.vis(x, 2.7, z, 0.4, 0.12, 0.4, 0xffc46b, { glow: true });
  b.out.lamps.push({ x: x - 1, y: 2.6, z, s: 1.4, r: 0, kind: 0 });
}
function tower(b: Builder, x: number, z: number, h: number): void {
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
    b.solid(x + sx, 0, z + sz, 0.24, h, 0.24, 'wood');
    b.vis(x + sx, 0, z + sz, 0.2, h, 0.2, 0x5b4632);
  }
  b.block(x, h, z, 2.8, 0.2, 2.8, 0x6f5638, 'wood');
  for (const s of [-1.35, 1.35]) b.vis(x + s, h + 0.2, z, 0.1, 0.8, 2.8, 0x6f5638);
  b.vis(x, h + 0.2, z, 0.5, 1.1, 0.5, 0x3a3f42);
}
export function buildMountain(): Layout {
  const land = massif();
  const b = new Builder();
  const at = (x: number, z: number): number => land.height(x, z);
  const here = (x: number, z: number, build: () => void): void => raise(b, at(x, z), build);
  Object.assign(b.out, { mode: 'mountain', land, points: NO_POINTS, bases: { ally: SITE.drop, enemy: { ...SITE.depot, x: SITE.depot.x - 7 } } } satisfies Partial<Layout>);
  // 탄약고 마당
  raise(b, SITE.depot.y, () => {
    depot(b, SITE.depot.x + 2, SITE.depot.z);
    for (const [x, z, s] of [[29, -4.4, 1.2], [30.2, -4.6, 0.9], [41.6, 1, 1.2], [26, 10.4, 1.1]] as const) b.crate(x, z, s);
    b.sandbags(24.6, 3, 'z', 4);
    b.barrel(33, 10.6);
    b.lamp(25, 9, 1, 0);
    b.lamp(41, -5, 0, 1);
  });
  here(TOWER.x, TOWER.z, () => tower(b, TOWER.x, TOWER.z, TOWER.h));
  // 길목의 천막과 엄폐물, 숨는 자리의 위장망 기둥
  for (const [x, z, a] of [[-30, 22.4, 'x'], [8, 27, 'x'], [22, 42, 'x']] as const) here(x, z, () => b.tent(x, z, a, 0x5d6b4c));
  for (const [x, z, a, len] of [[-24, 30, 'x', 4], [-8, -10, 'x', 3], [21, 33, 'x', 4], [57, 16, 'z', 4], [57, -22, 'x', 3], [44, -39, 'z', 4]] as const) here(x, z, () => b.sandbags(x, z, a, len, 4));
  for (const [x, z, s] of [[-26, 24, 1.1], [10, 33, 1], [36, 38.4, 1.2], [37.2, 38.6, 0.9], [-11, 29, 1.1], [50, -48, 1.1]] as const) here(x, z, () => b.crate(x, z, s));
  // 계곡을 따라 드문드문 선 등불
  for (const [x, z, dx, dz] of [[-37, 30.4, 0, -1], [-15, 29, 0, -1], [10, 39.6, 0, -1], [40, 38, 0, -1], [58, 22, -1, 0], [16, 10, 0, 1], [44, -46, 1, 0]] as const) here(x, z, () => b.lamp(x, z, dx, dz));
  for (const { x, z } of PENNANTS) here(x, z, () => {
    b.solid(x, 0, z, 0.16, 6, 0.16, 'metal');
    b.vis(x, 0, z, 0.1, 6.4, 0.1, 0xd8d2c4);
    b.out.flags.push({ x, y: 5.6, z, team: 'enemy' });
  });
  dress(b, land);
  fence(b, land);
  // 작전 구역의 가장자리. 걸어서 닿는 곳에는 철조망(fence)이 서 있다.
  for (const s of [-1, 1]) {
    b.solid(0, 0, s * (HALF_Z - 0.3), HALF_X * 2, 140, 0.6, 'concrete');
    b.solid(s * (HALF_X - 0.3), 0, 0, 0.6, 140, HALF_Z * 2, 'concrete');
  }
  return b.out;
}
/** 걸어서 닿는 가장자리의 철조망. 보이지 않는 벽 앞에 왜 막혔는지 보이는 것을 세운다. */
export const FENCE = { gap: 3, inset: 0.9 } as const;
function fence(b: Builder, land: Land): void {
  const run = (len: number, at: (s: number) => [number, number]): void => {
    for (let s = -len; s < len; s += FENCE.gap) {
      const [[x, z], [u, v]] = [at(s), at(Math.min(len, s + FENCE.gap))];
      if (land.steep(x, z) && land.steep(u, v)) continue;
      const [y, w] = [land.height(x, z), land.height(u, v)];
      b.vis(x, y - 0.4, z, 0.12, 2.1, 0.12, 0x4a4036);
      // 기운 땅을 따라 가로줄을 몇 토막으로 나눠 단다
      const n = Math.max(1, Math.ceil(Math.abs(w - y) / 0.22));
      for (let i = 0; i < n; i++) {
        const k = (i + 0.5) / n;
        for (const h of [0.45, 0.95, 1.45]) b.vis(lerp(x, u, k), lerp(y, w, k) + h, lerp(z, v, k), Math.max(0.05, Math.abs(u - x) / n), 0.05, Math.max(0.05, Math.abs(v - z) / n), 0x9a9fa3);
      }
    }
  };
  for (const s of [-1, 1]) {
    run(HALF_X - FENCE.inset, (x) => [x, s * (HALF_Z - FENCE.inset)]);
    run(HALF_Z - FENCE.inset, (z) => [s * (HALF_X - FENCE.inset), z]);
  }
}
/** 비탈의 소나무와 너덜, 마른풀 */
function dress(b: Builder, land: Land): void {
  const { rng, out } = b;
  const still = [...out.solids];
  const clear = (x: number, z: number, m: number): boolean => !still.some((s) => x > s.x0 - m && x < s.x1 + m && z > s.z0 - m && z < s.z1 + m);
  const spot = (hx: number, hz: number): [number, number] => [(rng() * 2 - 1) * hx, (rng() * 2 - 1) * hz];
  const stand = (x: number, z: number, build: () => void, sink = 0): void => raise(b, land.height(x, z) - sink, build);
  for (let i = 0, n = 0; i < 2600 && n < 120; i++) {
    const [x, z] = spot(HALF_X - 3, HALF_Z - 3);
    const y = land.height(x, z);
    if (trail(x, z).gap < 1.6 || !clear(x, z, 1.4) || rng() < smooth(24, 46, y)) continue;
    stand(x, z, () => b.tree(x, z, 0.8 + rng() * 0.8, 0), 0.2);
    n++;
  }
  for (let i = 0, n = 0; i < 1600 && n < 84; i++) {
    const [x, z] = spot(HALF_X - 3, HALF_Z - 3);
    const { gap } = trail(x, z);
    if (gap < 0.6 || !clear(x, z, 1.2)) continue;
    // 길가의 바위 뒤에는 몸을 숨길 수 있다
    stand(x, z, () => {
      const s = gap < 5 ? 1.2 + rng() * 0.8 : 1 + rng() * 2.2;
      b.rock(x, z, s, false);
      // 네모 하나로는 모서리가 둥근 바위 밖으로 튀어나와 헛것에 걸린다. 두 장을 엇걸어 귀를 깎는다.
      b.solid(x, 0, z, s * 1.4, s * 0.85, s * 0.8, 'concrete');
      b.solid(x, 0, z, s * 0.8, s * 0.85, s * 1.4, 'concrete');
    }, 0.15);
    n++;
  }
  for (let i = 0; i < 5000 && out.tufts.length < 1300; i++) {
    const [x, z] = spot(HALF_X - 2, HALF_Z - 2);
    if (land.steep(x, z) || !clear(x, z, 0.1)) continue;
    out.tufts.push({ x, y: land.height(x, z), z, s: 0.7 + rng() * 0.7, r: rng() * 6.28, kind: 0 });
  }
  for (let i = 0, n = 0; i < 3000 && n < 260; i++) {
    const a = rng() * Math.PI * 2;
    const r = 1.05 + rng() ** 1.6 * 2.6;
    const [x, z] = [Math.cos(a) * HALF_X * r, Math.sin(a) * HALF_Z * r * 1.25];
    if (Math.abs(x) < HALF_X + 1 && Math.abs(z) < HALF_Z + 1) continue;
    const y = land.height(x, z);
    if (rng() < smooth(34, 90, y)) continue;
    stand(x, z, () => b.tree(x, z, 1.2 + rng() * 1.4, 0, false), 0.4);
    n++;
  }
}
