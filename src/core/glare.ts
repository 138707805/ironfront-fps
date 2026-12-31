import type { Environment } from './environment';
import type { Layout } from './layout';

/** 문 밖의 등이 넘지 말아야 할 선: 후광의 크기와, 발광면의 밝기(1이면 흰색) */
export const GLARE = { halo: 0.5, emissive: 0.8 } as const;
/** 후광이 이보다 작은 등은 둘레도 그만큼 덜 비춘다 */
export const lampDim = (size: number): number => Math.min(1, size / 0.9) ** 2;

/** 건물 바깥(x가 edge보다 서쪽)의 등이 눈을 부시게 하는 정도 */
export function glareOf({ lamps, boxes }: Pick<Layout, 'lamps' | 'boxes'>, env: Environment, edge: number) {
  const out = lamps.filter((l) => l.x < edge);
  const bright = (c: number): number => Math.max(c >> 16, (c >> 8) & 255, c & 255) / 255;
  return {
    lamps: out.map(({ x, z, s }) => ({ x, z, size: s })),
    maxGlow: Math.max(0, ...out.map((l) => l.s)) * env.lamp,
    // 발광면은 화면에서 1.5배로 띄운다(view/world)
    emissive: Math.max(0, ...boxes.filter((b) => b.glow && b.x < edge).map((b) => bright(b.c))) * 1.5 * env.window,
    ambient: env.ambient.power, exposure: env.exposure, street: env.street * Math.max(0, ...out.map((l) => lampDim(l.s))),
  };
}
