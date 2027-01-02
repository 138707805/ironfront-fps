import { clamp, type Vec3 } from './math';

/** 면이 높아지는 방향 */
export type RampDir = 'x+' | 'x-' | 'z+' | 'z-';
export type Material = 'concrete' | 'metal' | 'wood' | 'sand' | 'dirt';

/** 충돌·탄도 공용 축정렬 입체. ramp가 있으면 윗면이 기울어진 쐐기. */
export interface Solid {
  x0: number;
  y0: number;
  z0: number;
  x1: number;
  y1: number;
  z1: number;
  mat: Material;
  ramp?: RampDir;
}

/** 평평하지 않은 땅. 산악 맵에만 있고, 입체 목록에 붙어 다닌다. */
export interface Land {
  height(x: number, z: number): number;
  /** 걸어 오를 수 없는 암벽인지 */
  steep(x: number, z: number): boolean;
}
/** 땅(y=0)보다 낮게 파낸 네모. y는 그 바닥의 높이다. */
export interface Pit {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  y: number;
}
/** land가 없으면 땅은 y=0이고, 파낸 자리에서만 그 아래다 */
export type Solids = readonly Solid[] & { land?: Land | undefined; pits?: readonly Pit[] | undefined };
export const floorAt = (x: number, z: number, pits: readonly Pit[] = []): number => pits.find((p) => x > p.x0 && x < p.x1 && z > p.z0 && z < p.z1)?.y ?? 0;
/** 내려가는 광선이 땅에 닿는 거리. 파낸 자리로 들어간 것은 그 바닥까지 간다. */
function rayFloor(o: Vec3, d: Vec3, pits: readonly Pit[] | undefined): number | null {
  if (d.y >= -1e-9) return null;
  const t = -o.y / d.y;
  if (!pits) return t > 0 ? t : null;
  const y = t > 0 ? floorAt(o.x + d.x * t, o.z + d.z * t, pits) : floorAt(o.x, o.z, pits);
  const deep = (y - o.y) / d.y;
  return deep > 0 ? deep : null;
}

export function topAt(s: Solid, x: number, z: number): number {
  let u: number;
  switch (s.ramp) {
    case undefined:
      return s.y1;
    case 'x+':
      u = (x - s.x0) / (s.x1 - s.x0);
      break;
    case 'x-':
      u = (s.x1 - x) / (s.x1 - s.x0);
      break;
    case 'z+':
      u = (z - s.z0) / (s.z1 - s.z0);
      break;
    case 'z-':
      u = (s.z1 - z) / (s.z1 - s.z0);
      break;
  }
  return s.y0 + (s.y1 - s.y0) * clamp(u, 0, 1);
}

export interface RayHit {
  t: number;
  nx: number;
  ny: number;
  nz: number;
  mat: Material;
  /** 맞은 입체 (지면이면 없음) */
  solid?: Solid;
}

/** 광선 vs 입체. 시작점이 내부면 null (벽에 붙은 총구가 자기 벽을 맞히지 않게). */
export function raySolid(o: Vec3, d: Vec3, s: Solid, maxT: number): RayHit | null {
  let tmin = 0;
  let tmax = maxT;
  let nx = 0;
  let ny = 0;
  let nz = 0;
  const axes: [number, number, number, number, number][] = [
    [o.x, d.x, s.x0, s.x1, 0],
    [o.y, d.y, s.y0, s.y1, 1],
    [o.z, d.z, s.z0, s.z1, 2],
  ];
  for (const [p, v, lo, hi, axis] of axes) {
    if (Math.abs(v) < 1e-9) {
      if (p < lo || p > hi) return null;
      continue;
    }
    let a = (lo - p) / v;
    let b = (hi - p) / v;
    if (a > b) [a, b] = [b, a];
    if (a > tmin) {
      tmin = a;
      const sign = v > 0 ? -1 : 1;
      nx = axis === 0 ? sign : 0;
      ny = axis === 1 ? sign : 0;
      nz = axis === 2 ? sign : 0;
    }
    if (b < tmax) tmax = b;
    if (tmin > tmax) return null;
  }
  if (s.ramp) {
    // 경사면 아래쪽 반공간으로 한 번 더 클리핑: y - base <= k * run
    const alongX = s.ramp[0] === 'x';
    const up = s.ramp[1] === '+';
    const run = alongX ? s.x1 - s.x0 : s.z1 - s.z0;
    const k = ((s.y1 - s.y0) / run) * (up ? 1 : -1);
    const p = alongX ? o.x : o.z;
    const v = alongX ? d.x : d.z;
    const base = alongX ? (up ? s.x0 : s.x1) : up ? s.z0 : s.z1;
    const f = o.y - s.y0 - k * (p - base);
    const fd = d.y - k * v;
    if (Math.abs(fd) < 1e-9) {
      if (f > 0) return null;
    } else {
      const t = -f / fd;
      if (fd < 0) {
        if (t > tmin) {
          tmin = t;
          const l = Math.hypot(k, 1);
          nx = alongX ? -k / l : 0;
          ny = 1 / l;
          nz = alongX ? 0 : -k / l;
        }
      } else if (t < tmax) tmax = t;
      if (tmin > tmax) return null;
    }
  }
  return tmin > 0 ? { t: tmin, nx, ny, nz, mat: s.mat } : null;
}

/** 광선 구간의 바운딩 박스와 겹치지 않으면 정밀 검사를 건너뛴다. */
function near(o: Vec3, d: Vec3, t: number, s: Solid): boolean {
  const ex = o.x + d.x * t;
  const ey = o.y + d.y * t;
  const ez = o.z + d.z * t;
  return (
    (o.x < s.x1 || ex < s.x1) &&
    (o.x > s.x0 || ex > s.x0) &&
    (o.z < s.z1 || ez < s.z1) &&
    (o.z > s.z0 || ez > s.z0) &&
    (o.y < s.y1 || ey < s.y1) &&
    (o.y > s.y0 || ey > s.y0)
  );
}

/** 광선 vs 산악 지형. 떠 있는 높이만큼 성큼성큼 나아가다 파묻히면 되짚어 좁힌다. */
export function rayLand(o: Vec3, d: Vec3, maxT: number, land: Land): RayHit | null {
  const gap = (t: number): number => o.y + d.y * t - land.height(o.x + d.x * t, o.z + d.z * t);
  let g = gap(0);
  // 흙에 묻힌 총구에서는 밖으로 나올 때까지 맞지 않는다
  for (let t = 0, out = g > 0; t < maxT; ) {
    const from = t;
    t = Math.min(maxT, t + clamp(g * 0.4, 0.35, 9));
    g = gap(t);
    if (!out) out = g > 0;
    else if (g <= 0) {
      let [a, b] = [from, t];
      for (let i = 0; i < 6; i++) {
        const m = (a + b) / 2;
        if (gap(m) > 0) a = m;
        else b = m;
      }
      const [x, z] = [o.x + d.x * a, o.z + d.z * a];
      const [nx, nz] = [land.height(x - 0.5, z) - land.height(x + 0.5, z), land.height(x, z - 0.5) - land.height(x, z + 0.5)];
      const l = Math.hypot(nx, 1, nz);
      return { t: a, nx: nx / l, ny: 1 / l, nz: nz / l, mat: 'dirt' };
    }
  }
  return null;
}

/** 지면(y=0이나 산악 지형) 포함, 가장 가까운 충돌. shortcut: 전체 선형 탐색(입체 ~600개), 수천 개로 늘면 격자 색인 필요. */
export function rayWorld(o: Vec3, d: Vec3, maxT: number, solids: Solids): RayHit | null {
  let best: RayHit | null = solids.land ? rayLand(o, d, maxT, solids.land) : null;
  let t = best?.t ?? maxT;
  if (!solids.land) {
    const g = rayFloor(o, d, solids.pits);
    if (g !== null && g < t) {
      t = g;
      best = { t: g, nx: 0, ny: 1, nz: 0, mat: 'dirt' };
    }
  }
  for (const s of solids) {
    if (!near(o, d, t, s)) continue;
    const h = raySolid(o, d, s, t);
    if (h && h.t < t) {
      t = h.t;
      best = h;
      h.solid = s;
    }
  }
  return best;
}

/** 두 점 사이가 막혔는지 (시야·폭발 차폐 판정) */
export function blocked(a: Vec3, b: Vec3, solids: Solids): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-6) return false;
  const d = { x: dx / len, y: dy / len, z: dz / len };
  for (const s of solids) if (near(a, d, len, s) && raySolid(a, d, s, len)) return true;
  return !!solids.land && !!rayLand(a, d, len, solids.land);
}
