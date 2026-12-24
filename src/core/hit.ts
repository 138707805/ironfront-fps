import type { Vec3 } from './math';

export type HitPart = 'head' | 'body';
export interface Target extends Vec3 {
  /** 현재 키 (슬라이딩·엄폐 시 낮아짐). 발밑이 원점. */
  height: number;
}
export const HEAD_RADIUS = 0.2;
export const BODY_RADIUS = 0.33;
const NECK = 0.38;

export const headCenterY = (s: Target): number => s.y + s.height - HEAD_RADIUS;

/** 광선 vs 병사 히트박스 (머리=구, 몸통=수직 원기둥). d는 단위 벡터. */
export function raySoldier(
  o: Vec3,
  d: Vec3,
  s: Target,
  maxT: number,
): { t: number; part: HitPart } | null {
  const mx = o.x - s.x;
  const mz = o.z - s.z;
  let hit: { t: number; part: HitPart } | null = null;

  const my = o.y - headCenterY(s);
  const hb = mx * d.x + my * d.y + mz * d.z;
  const hc = mx * mx + my * my + mz * mz - HEAD_RADIUS * HEAD_RADIUS;
  const hd = hb * hb - hc;
  if (hd >= 0) {
    const t = -hb - Math.sqrt(hd);
    if (t >= 0 && t <= maxT) hit = { t, part: 'head' };
  }

  const a = d.x * d.x + d.z * d.z;
  const b = mx * d.x + mz * d.z;
  const c = mx * mx + mz * mz - BODY_RADIUS * BODY_RADIUS;
  let t0 = 0;
  let t1 = maxT;
  if (a < 1e-9) {
    if (c > 0) return hit;
  } else {
    const disc = b * b - a * c;
    if (disc < 0) return hit;
    const q = Math.sqrt(disc);
    t0 = Math.max(t0, (-b - q) / a);
    t1 = Math.min(t1, (-b + q) / a);
  }
  const lo = s.y;
  const hi = s.y + s.height - NECK;
  if (Math.abs(d.y) < 1e-9) {
    if (o.y < lo || o.y > hi) return hit;
  } else {
    const ya = (lo - o.y) / d.y;
    const yb = (hi - o.y) / d.y;
    t0 = Math.max(t0, Math.min(ya, yb));
    t1 = Math.min(t1, Math.max(ya, yb));
  }
  if (t0 <= t1 && (!hit || t0 < hit.t)) hit = { t: t0, part: 'body' };
  return hit;
}
