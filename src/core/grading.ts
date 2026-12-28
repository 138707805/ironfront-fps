import type { EnvId } from './environment';

/** 화면 톤. 프리셋마다 다른 필름 느낌을 낸다. 색은 모두 화면(sRGB) 값이다. */
export interface Look {
  bloom: number;
  saturation: number;
  contrast: number;
  grain: number;
  /** 가장자리가 어두워지는 정도 0..1 */
  vignette: number;
  /** 스플릿 톤: 어두운 곳과 밝은 곳이 끌려가는 색과 그 세기 */
  splitShadow: number;
  splitLight: number;
  split: number;
  /** 태양 빛줄기 세기 */
  rays: number;
}

/** 어두운 곳은 청록, 밝은 곳은 호박색. 세 프리셋이 한 영화처럼 보이게 방향은 같고 세기만 다르다. */
export const LOOKS: Record<EnvId, Look> = {
  overcast: { bloom: 0.26, saturation: 0.82, contrast: 1.08, grain: 0.034, vignette: 0.4, splitShadow: 0x3c749c, splitLight: 0xffdcb0, split: 0.3, rays: 0 },
  dusk: { bloom: 0.34, saturation: 0.9, contrast: 1.1, grain: 0.038, vignette: 0.44, splitShadow: 0x2c6c9c, splitLight: 0xffc68a, split: 0.36, rays: 1 },
  night: { bloom: 0.6, saturation: 0.86, contrast: 1.1, grain: 0.046, vignette: 0.44, splitShadow: 0x3c749c, splitLight: 0xffd2a0, split: 0.26, rays: 0.3 },
};

export type Tone = readonly [number, number, number];
/** 밝기는 그대로 두고 색만 옮기도록, 곱하는 색의 밝기를 1로 맞춘다 */
export function splitTone(hex: number, k: number): Tone {
  const c = [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255].map((v) => v / 255);
  const l = c[0]! * 0.299 + c[1]! * 0.587 + c[2]! * 0.114;
  return c.map((v) => 1 + (v / l - 1) * k) as unknown as Tone;
}
const css = (hex: number): string => `#${hex.toString(16).padStart(6, '0')}`;
/** 자동 검증용 상태. 끄면 효과가 하나도 걸리지 않은 값이다. */
export const gradingState = (k: Look, enabled: boolean) => ({
  enabled, bloom: enabled ? k.bloom : 0, splitShadow: css(enabled ? k.splitShadow : 0xffffff), splitLight: css(enabled ? k.splitLight : 0xffffff),
  vignette: enabled ? k.vignette : 0, grain: enabled ? k.grain : 0,
});
