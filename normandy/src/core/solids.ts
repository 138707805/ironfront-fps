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
  /** 걸음만 막는다: 철조망처럼 총알과 시야는 지나간다 */
  open?: boolean;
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

/** 지면(y=0) 포함, 가장 가까운 충돌. shortcut: 전체 선형 탐색(입체 ~600개), 수천 개로 늘면 격자 색인 필요. */
export function rayWorld(o: Vec3, d: Vec3, maxT: number, solids: readonly Solid[]): RayHit | null {
  let best: RayHit | null = null;
  let t = maxT;
  if (d.y < -1e-9 && o.y > 0) {
    const g = -o.y / d.y;
    if (g < t) {
      t = g;
      best = { t: g, nx: 0, ny: 1, nz: 0, mat: 'dirt' };
    }
  }
  for (const s of solids) {
    if (s.open || !near(o, d, t, s)) continue;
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
export function blocked(a: Vec3, b: Vec3, solids: readonly Solid[]): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-6) return false;
  const d = { x: dx / len, y: dy / len, z: dz / len };
  for (const s of solids) if (!s.open && near(a, d, len, s) && raySolid(a, d, s, len)) return true;
  return false;
}
