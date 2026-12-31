import { clamp, lerp, wrapAngle } from '../core/math';

/** 이만큼 지난 때를 그린다. 10Hz 스냅샷 사이가 늘 비지 않게 하는 여유다. */
export const DELAY_MS = 100;
/** 스냅샷이 끊기면 이만큼만 앞으로 밀고 멈춘다 */
export const EXTRA_MS = 150;
const KEEP = 12;

export interface Pose {
  x: number;
  z: number;
  yaw: number;
  pitch: number;
  /** 발 높이, 앉은 정도와 조준한 정도 0..1. 맵을 고른 방에만 있다. */
  y?: number;
  c?: number;
  a?: number;
}
export interface Frame extends Pose {
  seq: number;
  /** 받은 시각(ms) */
  at: number;
}
/** 짧은 쪽으로 도는 각의 보간 */
export const lerpAngle = (a: number, b: number, k: number): number => wrapAngle(a + wrapAngle(b - a) * k);
const mix = (a: Frame, b: Frame, k: number): Pose => ({
  x: lerp(a.x, b.x, k), z: lerp(a.z, b.z, k), yaw: lerpAngle(a.yaw, b.yaw, k), pitch: lerpAngle(a.pitch, b.pitch, k),
  // 앞으로 밀 때도 땅 밑으로 꺼지거나 넘치게 앉지 않는다
  ...(a.y !== undefined && b.y !== undefined && { y: Math.max(0, lerp(a.y, b.y, k)), c: clamp(lerp(a.c!, b.c!, k), 0, 1), a: clamp(lerp(a.a!, b.a!, k), 0, 1) }),
});

/** 새 스냅샷을 뒤에 쌓는다. 차례가 뒤집혔거나 이미 본 것이면 버리고 false. */
export function push(buf: Frame[], f: Frame): boolean {
  const last = buf.at(-1);
  if (last && f.seq <= last.seq) return false;
  buf.push(f);
  if (buf.length > KEEP) buf.shift();
  return true;
}
/** now에 그릴 자세. 받은 것이 없으면 null. */
export function sample(buf: readonly Frame[], now: number): Pose | null {
  if (!buf.length) return null;
  const t = now - DELAY_MS;
  const i = buf.findIndex((f) => f.at > t);
  if (i === 0) return mix(buf[0]!, buf[0]!, 0);
  if (i > 0) {
    const [a, b] = [buf[i - 1]!, buf[i]!];
    return mix(a, b, (t - a.at) / (b.at - a.at));
  }
  // 새 소식이 없다: 마지막 두 장의 빠르기로 조금만 더 간다
  const [a, b] = [buf.at(-2), buf.at(-1)!];
  if (!a || b.at <= a.at) return mix(b, b, 0);
  return mix(a, b, 1 + Math.min(t - b.at, EXTRA_MS) / (b.at - a.at));
}
