import { NO_POINTS } from './bunkermap';
import { Builder, grassiness, HALF_X, HALF_Z, LIT, shade, type Layout, type Rect } from './layout';

/**
 * 참호전의 땅. 높이 1.5m의 흙판을 깔고 그 사이를 비워 지그재그 참호를 낸다. 판 위가 들판, 바닥(y=0)이 참호다.
 * 꺾인 참호라 폭발이 한 칸을 넘지 못한다.
 */
export const DEPTH = 1.5;
/** 참호 폭의 절반 */
const W = 1.15;
/** 참호의 중심선. 서쪽 끝에서 동쪽 끝까지 */
export const LINE: readonly (readonly [x: number, z: number])[] = [
  [-66, 0], [-52, 0], [-52, 9], [-38, 9], [-38, 0], [-24, 0], [-24, -9], [-10, -9], [-10, 0], [4, 0], [4, 9], [18, 9], [18, 0], [32, 0], [32, -8], [46, -8], [46, 0], [66, 0],
];
/** 천장 덮개가 있는 엄폐호. 참호 옆구리를 넓히거나 참호 위를 덮는다. */
export interface Dugout extends Rect {
  id: string;
  /** 들보가 놓인 방향 */
  beam: 'x' | 'z';
}
export const DUGOUTS: readonly Dugout[] = [
  { id: 'west', x0: -64, z0: 1, x1: -58, z1: 6, beam: 'z' },
  { id: 'flee', x0: -34, z0: 1, x1: -28, z1: 6.2, beam: 'z' },
  { id: 'cover-1', x0: -20, z0: -10.4, x1: -14, z1: -7.6, beam: 'z' },
  { id: 'rifle', x0: -4, z0: 1, x1: 1, z1: 5.8, beam: 'z' },
  { id: 'cover-2', x0: 8, z0: 7.6, x1: 13, z1: 10.4, beam: 'z' },
  { id: 'jammer', x0: 22, z0: 1, x1: 27, z1: 5.8, beam: 'z' },
  { id: 'tank', x0: 36, z0: -9.4, x1: 41, z1: -6.6, beam: 'z' },
  { id: 'goal', x0: 58, z0: 1, x1: 64.5, z1: 6.4, beam: 'z' },
];
/** 사격 발판: 딛고 서면 들판이 내다보인다 */
export const STEPS: readonly Rect[] = [
  { x0: -36, z0: -1.15, x1: -26, z1: -0.5 }, { x0: -8, z0: -1.15, x1: 2, z1: -0.5 }, { x0: 20, z0: -1.15, x1: 30, z1: -0.5 }, { x0: 41.5, z0: -9.15, x1: 45.6, z1: -8.5 }, { x0: 48, z0: -1.15, x1: 57, z1: -0.5 },
];
/** 참호 밖으로 나가는 비탈 */
export const RAMPS: readonly (Rect & { dir: 'x+' | 'x-' | 'z+' | 'z-' })[] = [
  { x0: -70, z0: -1.15, x1: -66, z1: 1.15, dir: 'x-' }, { x0: 66, z0: -1.15, x1: 70, z1: 1.15, dir: 'x+' },
];

/** 파낸 자리 전부 */
export const CUTS: readonly Rect[] = [
  ...LINE.slice(1).map(([x, z], i) => {
    const [px, pz] = LINE[i]!;
    return { x0: Math.min(px, x) - W, z0: Math.min(pz, z) - W, x1: Math.max(px, x) + W, z1: Math.max(pz, z) + W };
  }),
  ...DUGOUTS, ...RAMPS.map(({ x0, z0, x1, z1 }) => ({ x0, z0, x1, z1 })),
];
const within = (r: Rect, x: number, z: number, m = 0): boolean => x > r.x0 - m && x < r.x1 + m && z > r.z0 - m && z < r.z1 + m;
/** m: 가장자리에서 이만큼 안쪽까지만 참호로 친다 */
export const inTrench = (x: number, z: number, m = 0): boolean => CUTS.some((r) => within(r, x, z, -m));
export const underRoof = (x: number, z: number): boolean => DUGOUTS.some((r) => within(r, x, z));
/** 덮개 윗면의 높이 */
export const ROOF_TOP = 2.64;
/** 발이 이 높이를 넘으면 참호 밖이다. 비탈은 오르는 도중부터 몸이 드러난다. */
export const rimAt = (x: number, z: number): number => (RAMPS.some((r) => within(r, x, z)) ? 0.9 : DEPTH - 0.1);
/** 가장 가까운 파낸 자리까지의 거리. 참호 안이면 0이다. */
export const roomAt = (x: number, z: number): number => CUTS.reduce((n, r) => Math.min(n, Math.hypot(Math.max(r.x0 - x, 0, x - r.x1), Math.max(r.z0 - z, 0, z - r.z1))), Infinity);
/** 폭발이 닿는 바닥의 높이와, 그 위에 남길 자국의 반지름. 들판의 자국은 참호 위로 뻗지 않는다. */
export function scorchAt(x: number, y: number, z: number): { y: number; r: number } {
  if (underRoof(x, z) && y > 2) return { y: ROOF_TOP, r: 1.2 };
  if (inTrench(x, z)) return { y: 0.08, r: 2.3 };
  return { y: DEPTH, r: roomAt(x, z) };
}
/** 적 전차가 밀고 오는 세로 길. 철조망은 이 자리만 끊겨 있다. */
export const LANES = [-17, 12, 39, -31] as const;
/** 들판에 세워 둔 아군 전차: 철망을 쓴 한 대와 뒤에서 쏘는 두 대 */
export const PARKED = [{ x: -42, z: 17 }, { x: -24, z: 19 }, { x: 30, z: 18 }] as const;

/** 파낸 자리를 뺀 땅을 겹치지 않는 판으로 나눈다 */
export function slabs(cuts: readonly Rect[]): Rect[] {
  const xs = [...new Set([-HALF_X, HALF_X, ...cuts.flatMap((c) => [c.x0, c.x1])])].filter((x) => Math.abs(x) <= HALF_X).sort((a, b) => a - b);
  const out: Rect[] = [];
  for (let i = 1; i < xs.length; i++) {
    const [x0, x1] = [xs[i - 1]!, xs[i]!];
    const mid = (x0 + x1) / 2;
    let z = -HALF_Z;
    for (const c of cuts.filter((r) => mid > r.x0 && mid < r.x1).sort((a, b) => a.z0 - b.z0)) {
      if (c.z0 > z) out.push({ x0, z0: z, x1, z1: c.z0 });
      z = Math.max(z, c.z1);
    }
    if (z < HALF_Z) out.push({ x0, z0: z, x1, z1: HALF_Z });
  }
  return out;
}
const BASES = { ally: { x: -61, y: 0, z: 0 }, enemy: { x: 62, y: 0, z: 0 } } as const;
const EARTH = 0x6f5a42;
const PLANK = 0x86684a;
/** 덮개의 문틀과 모퉁이 말뚝에 바른 흰 칠 */
const PALE = 0xd9cfb4;
/** 참호 바깥에서 전차가 달리는 길 */
export const TANK_ROAD: readonly Rect[] = [{ x0: 24, z0: -27, x1: 80, z1: -21 }];
export const TRENCH_PLOTS: readonly (Rect & { kind: number })[] = [
  { x0: -76, z0: 20, x1: -40, z1: 50, kind: 1 }, { x0: -30, z0: 22, x1: 14, z1: 50, kind: 0 }, { x0: 24, z0: 22, x1: 74, z1: 50, kind: 1 }, { x0: -76, z0: -52, x1: -44, z1: -24, kind: 0 },
];

/** 판의 한 변에서 참호와 맞닿은 구간들 */
export function faces(axis: 'x' | 'z', fixed: number, from: number, to: number, dir: number): [number, number][] {
  const ends = CUTS.flatMap((c) => (axis === 'x' ? [c.x0, c.x1] : [c.z0, c.z1])).filter((v) => v > from && v < to);
  const marks = [...new Set([from, ...ends, to])].sort((p, q) => p - q);
  return marks.slice(1).map((v, i): [number, number] => [marks[i]!, v]).filter(([p, q]) => {
    const l = (p + q) / 2;
    return q - p > 0.01 && (axis === 'x' ? inTrench(l, fixed + dir * 0.1) : inTrench(fixed + dir * 0.1, l));
  });
}
/** 참호 벽의 흙과 널빤지, 버팀목, 바닥의 발판 */
function revet(b: Builder): void {
  // 판의 가장자리 가운데 참호에 닿는 변만 판자를 댄다
  for (const s of b.out.terraces!) {
    for (const [a, fixed, from, to, dir] of [['x', s.z0, s.x0, s.x1, -1], ['x', s.z1, s.x0, s.x1, 1], ['z', s.x0, s.z0, s.z1, -1], ['z', s.x1, s.z0, s.z1, 1]] as const) {
      const put = (l: number, off: number, y: number, size: number, h: number, thick: number, c: number): void => b.ax(a, a === 'x' ? l : fixed + dir * off, y, a === 'x' ? fixed + dir * off : l, 0, 0, size, h, thick, c);
      for (const [p, q] of faces(a, fixed, from, to, dir)) {
        // 판자 틈으로 하늘이나 들판이 비치지 않게 뒤를 흙으로 막는다
        put((p + q) / 2, 0.01, 0, q - p, DEPTH, 0.02, shade(EARTH, 0.62));
        const n = Math.max(1, Math.round(q - p));
        const size = (q - p) / n;
        for (let i = 0; i < n; i++) {
          const l = p + (i + 0.5) * size;
          for (const [y, h] of [[0, 0.52], [0.56, 0.44], [1.04, 0.38]] as const) put(l, 0.03, y, size, h, 0.06, shade(PLANK, 0.78 + b.rng() * 0.3));
          if (i % 2 === 0) put(l, 0.09, 0, 0.12, 1.66, 0.1, shade(PLANK, 0.6));
        }
      }
    }
  }
  for (const c of CUTS) {
    const wide = c.x1 - c.x0 > c.z1 - c.z0;
    b.vis((c.x0 + c.x1) / 2, 0, (c.z0 + c.z1) / 2, c.x1 - c.x0, 0.02, c.z1 - c.z0, shade(EARTH, 0.72));
    const [len, w] = wide ? [c.x1 - c.x0, c.z1 - c.z0] : [c.z1 - c.z0, c.x1 - c.x0];
    for (let l = -len / 2 + 0.3; l < len / 2; l += 0.46) b.ax(wide ? 'x' : 'z', (c.x0 + c.x1) / 2, 0.02, (c.z0 + c.z1) / 2, l, 0, 0.34, 0.05, Math.min(1.2, w * 0.6), shade(PLANK, 0.72 + ((l * 7) % 1) * 0.12));
  }
}
/** 길을 읽게 하는 것: 모퉁이마다의 흰 띠 말뚝과, 발판 끝의 사다리 */
function signs(b: Builder): void {
  for (let i = 1; i < LINE.length - 1; i++) {
    const [[px, pz], [x, z], [nx, nz]] = [LINE[i - 1]!, LINE[i]!, LINE[i + 1]!];
    const k = W - 0.08;
    const [cx, cz] = [x + (Math.sign(px - x) + Math.sign(nx - x)) * k, z + (Math.sign(pz - z) + Math.sign(nz - z)) * k];
    b.vis(cx, 0, cz, 0.16, 1.95, 0.16, shade(PLANK, 0.55));
    b.vis(cx, 1.2, cz, 0.18, 0.34, 0.18, PALE);
  }
  for (const s of STEPS) {
    // 사다리는 발판 위에 서 있고, 오르는 자리는 실제로 뛰어 넘을 수 있는 높이다
    const [x, z] = [s.x1 - 0.5, s.z0 + 0.12];
    for (const k of [-0.26, 0.26]) b.vis(x + k, 0.45, z, 0.07, 1.7, 0.07, shade(PLANK, 1.12));
    for (let y = 0.65; y < 2; y += 0.3) b.vis(x, y, z, 0.52, 0.05, 0.05, shade(PLANK, 1.2));
  }
}
/** 통나무와 흙 자루를 얹은 천장. 드론이 뚫지 못한다. */
function roof(b: Builder, d: Dugout): void {
  const [x, z, w, l] = [(d.x0 + d.x1) / 2, (d.z0 + d.z1) / 2, d.x1 - d.x0, d.z1 - d.z0];
  b.solid(x, 2.02, z, w + 0.8, 0.62, l + 0.8, 'sand');
  for (let i = -w / 2 - 0.2; i <= w / 2 + 0.2; i += 0.34) b.cyl(x + i, 2.17 - (l + 0.9) / 2, z, 0.15, 0.15, l + 0.9, shade(PLANK, 0.7 + ((i * 13) % 1) * 0.1), 6, { rx: Math.PI / 2 });
  b.vis(x, 2.28, z, w + 0.7, 0.3, l + 0.7, EARTH);
  b.vis(x + 0.3, 2.52, z - 0.2, w * 0.7, 0.16, l * 0.6, shade(EARTH, 0.86));
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
    b.solid(x + sx * (w / 2 - 0.1), 0, z + sz * (l / 2 - 0.1), 0.2, 2.02, 0.2, 'wood');
    b.vis(x + sx * (w / 2 - 0.1), 0, z + sz * (l / 2 - 0.1), 0.22, 2.02, 0.22, shade(PLANK, 0.62));
  }
  // 들판과 천장 사이를 흙으로 메운다. 참호와 이어지는 쪽은 비워 둔다.
  const over = d.z0 < 0 || d.z0 > 2;
  const skirts: (readonly [number, number, number, number])[] = over ? [[x, d.z0 - 0.2, w + 0.8, 0.4], [x, d.z1 + 0.2, w + 0.8, 0.4]] : [[x, d.z1 + 0.2, w + 0.8, 0.4], [d.x0 - 0.2, z, 0.4, l], [d.x1 + 0.2, z, 0.4, l]];
  for (const [sx, sz, sw, sl] of skirts) b.block(sx, DEPTH, sz, sw, 0.55, sl, shade(EARTH, 0.92), 'dirt');
  // 드나드는 쪽의 흰 문틀이 멀리서도 덮개를 알린다
  const doors: (readonly [number, number, number, number])[] = over ? [[d.x0 - 0.44, z, 0.08, l], [d.x1 + 0.44, z, 0.08, l]] : [[x, d.z0 - 0.5, w, 0.08]];
  for (const [dx, dz, dw, dl] of doors) b.vis(dx, 2.04, dz, dw, 0.2, dl, PALE);
  b.vis(x, 1.8, z, 0.24, 0.16, 0.24, LIT, { glow: true });
  b.out.lamps.push({ x, y: 1.75, z, s: 1.1, r: 0, kind: 0 });
}
export function buildTrench(): Layout {
  const b = new Builder();
  const terraces = slabs(CUTS).map((r) => ({ ...r, y: DEPTH }));
  Object.assign(b.out, { mode: 'trench', points: NO_POINTS, bases: BASES, terraces } satisfies Partial<Layout>);
  for (const r of terraces) b.solid((r.x0 + r.x1) / 2, 0, (r.z0 + r.z1) / 2, r.x1 - r.x0, DEPTH, r.z1 - r.z0, 'dirt');
  revet(b);
  signs(b);
  for (const d of DUGOUTS) roof(b, d);
  for (const s of STEPS) b.block((s.x0 + s.x1) / 2, 0, (s.z0 + s.z1) / 2, s.x1 - s.x0, 0.45, s.z1 - s.z0, shade(PLANK, 0.8), 'wood');
  for (const r of RAMPS) {
    b.solid((r.x0 + r.x1) / 2, 0, (r.z0 + r.z1) / 2, r.x1 - r.x0, DEPTH, r.z1 - r.z0, 'dirt', r.dir);
    const s = r.dir === 'x+' ? 1 : -1;
    b.vis((r.x0 + r.x1) / 2, DEPTH / 2 - 0.13, 0, Math.hypot(4, DEPTH), 0.16, 2.3, shade(EARTH, 0.9), { rz: s * Math.atan(DEPTH / 4) });
  }
  // 흉벽: 발판이 없는 곳에만 쌓아 내다볼 틈을 남긴다
  for (const [x, z, a, len] of [[-47, -1.9, 'x', 6], [-45, 7, 'x', 9], [-19, -10.9, 'x', 7], [-17, -6.9, 'x', 5], [11, 6.9, 'x', 9], [-12, -1.9, 'x', 3], [18, -1.9, 'x', 3.4], [38, -10.4, 'x', 6], [61, -1.9, 'x', 7]] as const) b.sandbags(x, z, a, len, 2, DEPTH);
  for (const [x, z, a, len] of [[-31, -1.75, 'x', 9], [-3, -1.75, 'x', 9], [25, -1.75, 'x', 9], [52.5, -1.75, 'x', 8]] as const) b.sandbags(x, z, a, len, 1, DEPTH);
  // 엄폐호의 상자와 침상
  for (const [x, z, s] of [[-63.2, 5.2, 0.9], [-33.2, 5.4, 0.9], [-3.3, 5, 0.9], [22.8, 5, 0.9], [63.6, 5.5, 1], [59, 5.6, 0.9]] as const) b.crate(x, z, s);
  // 들판: 말라 죽은 나무, 철조망 말뚝, 부서진 차
  for (const [x, z] of [[-70, -12], [-44, -14], [-20, -22], [8, -14], [30, -34], [66, -12], [-60, 16], [-6, 18], [40, 14], [70, 18]] as const) {
    b.cyl(x, DEPTH, z, 0.1, 0.26, 3.4 + b.rng() * 2, 0x4a3f36, 6, { rz: (b.rng() - 0.5) * 0.2 });
    b.cyl(x + 0.4, DEPTH + 2.2, z, 0.05, 0.1, 1.5, 0x4a3f36, 5, { rz: -0.9 });
  }
  for (let x = -70; x < 76; x += 4) {
    if (x > 20 && x < 76) continue;
    b.vis(x, DEPTH, -31, 0.08, 1.1, 0.08, 0x5a5048);
    if (LANES.some((l) => l + 2 > x && l - 2 < x + 4)) continue;
    b.vis(x + 2, DEPTH + 0.5, -31, 4, 0.03, 0.03, 0x6d6a66, { rz: 0.09 });
    b.vis(x + 2, DEPTH + 0.8, -31, 4, 0.03, 0.03, 0x6d6a66, { rz: -0.09 });
  }
  b.car(-50, -20, 'x', 0x5a5550, true, DEPTH);
  b.car(12, 26, 'z', 0x5a5550, true, DEPTH);
  for (const [x, z, s] of [[-36, -17, 1.1], [-12, -28, 1.4], [16, -22, 1], [52, -36, 1.3], [-66, 26, 1.2]] as const) b.out.rocks.push({ x, y: DEPTH + s * 0.22, z, s, r: s * 3, kind: 0 });
  for (const { x, z } of PARKED) b.solid(x, DEPTH, z, 3.2, 2.5, 6, 'metal');
  for (const s of [-1, 1]) {
    b.solid(0, 0, s * (HALF_Z - 0.3), HALF_X * 2, 40, 0.6, 'concrete');
    b.solid(s * (HALF_X - 0.3), 0, 0, 0.6, 40, HALF_Z * 2, 'concrete');
  }
  b.out.smokes.push({ x: 70, y: 4, z: -70, s: 5, r: 0, kind: 0 }, { x: -96, y: 5, z: -40, s: 4.6, r: 0, kind: 0 }, { x: 120, y: 6, z: 30, s: 5.4, r: 0, kind: 0 });
  for (let i = 0; i < 6000 && b.out.tufts.length < 1300; i++) {
    const [x, z] = [(b.rng() * 2 - 1) * (HALF_X - 1), (b.rng() * 2 - 1) * (HALF_Z - 1)];
    if (grassiness(x, z) < 0.5 || CUTS.some((r) => within(r, x, z, 0.5)) || TANK_ROAD.some((r) => within(r, x, z, 0.4))) continue;
    b.out.tufts.push({ x, y: DEPTH, z, s: 0.5 + b.rng() * 0.6, r: b.rng() * 6.28, kind: b.rng() < 0.4 ? 1 : 0 });
  }
  for (let i = 0; i < 150; i++) {
    const a = b.rng() * Math.PI * 2;
    const r = 1.3 + b.rng() * 0.7;
    b.tree(Math.cos(a) * HALF_X * r * 1.12, Math.sin(a) * HALF_Z * r * 1.3, 1.1 + b.rng() * 1.1, b.rng() < 0.6 ? 0 : 1, false);
  }
  return b.out;
}
