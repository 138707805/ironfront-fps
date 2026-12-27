import { leadPoint } from './aa';
import { clamp, type Vec3 } from './math';

/** 하늘의 두 막(폭격기 사수·전투기)이 함께 쓰는 계산 */
export interface Round extends Vec3 {
  vx: number;
  vy: number;
  vz: number;
  /** 사라지기까지(초) */
  left: number;
}
export interface Mover extends Vec3 {
  vx: number;
  vy: number;
  vz: number;
}
export const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
export const len = (a: Vec3): number => Math.hypot(a.x, a.y, a.z);
export const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
export const gap = (a: Vec3, b: Vec3): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
export const unit = (a: Vec3): Vec3 => {
  const l = len(a) || 1;
  return { x: a.x / l, y: a.y / l, z: a.z / l };
};
export const anglesTo = (from: Vec3, to: Vec3): { yaw: number; pitch: number } => {
  const d = sub(to, from);
  return { yaw: Math.atan2(-d.x, -d.z), pitch: Math.atan2(d.y, Math.hypot(d.x, d.z)) };
};
/** 두 방향 사이의 각(라디안) */
export const angleOf = (a: Vec3, b: Vec3): number => Math.acos(clamp(dot(unit(a), unit(b)), -1, 1));

/** 방향 d를 want 쪽으로 최대 max 라디안만큼 돌린다 */
export function turnToward(d: Vec3, want: Vec3, max: number): Vec3 {
  const [a, b] = [unit(d), unit(want)];
  const ang = angleOf(a, b);
  if (ang <= max || ang < 1e-6) return b;
  // 정반대를 보고 있으면 옆으로 한 바퀴 돈다
  if (Math.PI - ang < 1e-3) return unit({ x: a.x + a.z * Math.tan(max), y: a.y, z: a.z - a.x * Math.tan(max) });
  const [p, q] = [Math.sin(ang - max) / Math.sin(ang), Math.sin(max) / Math.sin(ang)];
  return { x: a.x * p + b.x * q, y: a.y * p + b.y * q, z: a.z * p + b.z * q };
}

/** 탄 하나를 dt만큼 보내며, 그동안 r 안으로 지나친 첫 표적을 찾는다. 한 틱에 수십 m를 가도 뚫고 지나가지 않는다. */
export function flyRound<T extends Mover>(s: Round, dt: number, targets: readonly T[], r: (t: T) => number): T | null {
  const hit = targets.find((p) => {
    const [x, y, z] = [s.x - p.x, s.y - p.y, s.z - p.z];
    const [vx, vy, vz] = [s.vx - p.vx, s.vy - p.vy, s.vz - p.vz];
    const t = clamp(-(x * vx + y * vy + z * vz) / (vx * vx + vy * vy + vz * vz || 1), 0, dt);
    return Math.hypot(x + vx * t, y + vy * t, z + vz * t) <= r(p);
  });
  s.x += s.vx * dt;
  s.y += s.vy * dt;
  s.z += s.vz * dt;
  s.left -= dt;
  return hit ?? null;
}
/** 탄속 speed로 맞히려면 지금 겨눠야 할 점 */
export const leadOf = (from: Vec3, p: Mover, speed: number): (Vec3 & { t: number }) | null => leadPoint(from, p, { x: p.vx, y: p.vy, z: p.vz }, speed);

/** yaw(0 = 앞, 왼쪽이 +)를 시계 방향으로 읽는다. 앞이 열두 시다. */
export const clockAt = (yaw: number): number => ((Math.round(12 - (yaw * 6) / Math.PI) % 12) + 12) % 12 || 12;
