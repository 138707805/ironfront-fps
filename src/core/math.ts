export type Team = 'ally' | 'enemy';
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}
export type Rng = () => number;

export const other = (t: Team): Team => (t === 'ally' ? 'enemy' : 'ally');
export const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smooth = (a: number, b: number, v: number): number => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
/** 프레임레이트와 무관한 지수 감쇠 보간 계수 */
export const damp = (rate: number, dt: number): number => 1 - Math.exp(-rate * dt);
export const wrapAngle = (a: number): number => {
  const t = (a + Math.PI) % (Math.PI * 2);
  return (t < 0 ? t + Math.PI * 2 : t) - Math.PI;
};

export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** three.js 카메라 규약: yaw 0 = -z, yaw 증가 = 왼쪽 회전 */
export function dirFromAngles(yaw: number, pitch: number): Vec3 {
  const c = Math.cos(pitch);
  return { x: -Math.sin(yaw) * c, y: Math.sin(pitch), z: -Math.cos(yaw) * c };
}
export const yawTo = (dx: number, dz: number): number => Math.atan2(-dx, -dz);

const hash2 = (x: number, y: number): number => {
  const h = Math.imul(x * 374761393 + y * 668265263, 1274126177);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
};
/** 0..1 값 노이즈 (바닥 페인팅·식생 배치·지형 공용) */
export function noise2(x: number, y: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const u = smooth(0, 1, x - xi);
  const v = smooth(0, 1, y - yi);
  return lerp(
    lerp(hash2(xi, yi), hash2(xi + 1, yi), u),
    lerp(hash2(xi, yi + 1), hash2(xi + 1, yi + 1), u),
    v,
  );
}

/** 세로 화면에서도 확보할 최소 가로 시야 비율 */
const MIN_ASPECT = 0.62;
/** 좁은 화면에서 세로 화각을 넓혀 좌우 시야를 지킨다 */
export const fitFov = (fov: number, aspect: number): number => {
  const t = Math.tan((fov * Math.PI) / 360) * Math.max(1, MIN_ASPECT / aspect);
  return (Math.atan(t) * 360) / Math.PI;
};
