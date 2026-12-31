import type { Vec3 } from './math';

/** 포좌의 회전축 높이 */
export const AXIS_Y = 1.75;
/** 총열 그림(view/aa의 barrelGeo)에서 총구가 있는 자리: 회전축 아래로, 앞으로 */
export const MOUTH = { y: -0.56, z: -3.35 } as const;
/** 아군 포대는 해변의 대공포를 이만큼 줄여 쓰고, 두 총열이 가운데서 이만큼 벌어진다 */
export const PIT = { scale: 0.72, side: 0.36 } as const;
/** 플레이어가 앉는 세 문의 총열 굵기와 길이의 배율. 88mm는 하나가 길고 굵다. */
export const TUBE = [[0.62, 0.66], [1.12, 1.7], [0.62, 0.6]] as const;

export interface Tube {
  /** 회전축에서 벗어난 자리와 굵기·길이의 배율 */
  x: number;
  y: number;
  w: number;
  l: number;
}
/** 아군 포대의 왼쪽(0)·오른쪽(1) 총열 */
export const tubeOfGun = (side: number): Tube => ({ x: (side * 2 - 1) * PIT.side, y: 0, w: PIT.scale, l: PIT.scale });
/** 그쪽을 겨눈 총열의 총구. 그림이 쓰는 회전(YXZ)을 그대로 셈해, 그린 총구와 늘 같은 자리다. */
export function mouthOf(at: { x: number; z: number }, yaw: number, pitch: number, t: Tube): Vec3 {
  const y0 = t.y + MOUTH.y * t.w;
  const z0 = MOUTH.z * t.l;
  const [cp, sp, cy, sy] = [Math.cos(pitch), Math.sin(pitch), Math.cos(yaw), Math.sin(yaw)];
  const y = y0 * cp - z0 * sp;
  const z = y0 * sp + z0 * cp;
  return { x: at.x + t.x * cy + z * sy, y: AXIS_Y + y, z: at.z - t.x * sy + z * cy };
}
