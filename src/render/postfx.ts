import { splitTone, type Look, type Tone } from '../core/grading';
import { clamp, lerp } from '../core/math';

/** 모션 블러. 화면 한 장을 가운데에서 바깥으로(속도), 또 도는 쪽으로(선회) 끌어 번지게 한다. */
export const BLUR = {
  /** 가장 셀 때 가장자리의 화소가 끌리는 거리(화면 폭의 비율) */
  max: 0.085,
  taps: 8,
  /** 휴대폰은 덜 읽는다 */
  tapsLite: 5,
  /** 가운데의 또렷한 자리 */
  clear: 0.16,
} as const;
export interface Rush {
  /** 가장 느릴 때 0, 부스트로 가장 빠를 때 1 */
  speed: number;
  boost?: boolean;
  /** 초당 도는 각(라디안). 왼쪽과 위가 + */
  yaw?: number;
  pitch?: number;
  /** 급강하의 세기 0..1 */
  dive?: number;
}
export interface Smear {
  /** 바깥으로 번지는 세기 0..1 */
  radial: number;
  /** 도는 쪽으로 쓸리는 양 */
  x: number;
  y: number;
}
export const STILL: Smear = { radial: 0, x: 0, y: 0 };
/** 빠르기와 선회를 번짐으로 옮긴다. 순항에서는 거의 없고 부스트와 급강하에서 뚜렷하다. */
export function smearOf({ speed, boost = false, yaw = 0, pitch = 0, dive = 0 }: Rush, k = 1): Smear {
  const s = clamp(speed, 0, 1);
  return {
    radial: clamp((s * s * 0.42 + (boost ? 0.34 : 0) + clamp(dive, 0, 1) * 0.3) * k, 0, 1),
    x: clamp(yaw * 0.32 * k, -0.5, 0.5),
    y: clamp(pitch * 0.32 * k, -0.5, 0.5),
  };
}
/** 상태와 HUD에 적는 한 숫자 */
export const smearSize = (s: Smear): number => clamp(s.radial + Math.hypot(s.x, s.y) * 0.6, 0, 1);

export const TONE = { curve: 'ACESFilmic' } as const;
/** ACES 필름 곡선의 근사 (나르코비치). 렌더러의 톤매핑과 같은 모양이다. */
export const aces = (x: number): number => clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0, 1);
/** 아무 효과도 없는 화면 */
export const PLAIN: Look = { bloom: 0, saturation: 1, contrast: 1, grain: 0, vignette: 0, splitShadow: 0x808080, splitLight: 0x808080, split: 0, rays: 0 };
/** 현대전의 화면: 먼바다의 새벽. 그늘은 청록, 햇살은 호박색으로 더 갈라 세운다. */
export const MODERN_LOOK: Look = { bloom: 0.2, saturation: 0.94, contrast: 1.08, grain: 0.035, vignette: 0.42, splitShadow: 0x1f6690, splitLight: 0xf0cda8, split: 0.2, rays: 0.6 };
/** 색보정의 세기를 조절한다. 1이면 원래 톤 그대로다. */
export function gradeBy(look: Look, k: number): Look {
  if (k === 1) return look;
  const by = (a: number, b: number): number => lerp(a, b, k);
  return { ...look, bloom: by(0, look.bloom), saturation: by(1, look.saturation), contrast: by(1, look.contrast), grain: by(0, look.grain), vignette: by(0, look.vignette), split: by(0, look.split), rays: by(0, look.rays) };
}
export const tonesOf = (k: Look): { shadow: Tone; light: Tone } => ({ shadow: splitTone(k.splitShadow, k.split), light: splitTone(k.splitLight, k.split) });

/** 화면을 읽는 함수 둘. smear: 번진 화면, veil: 구름 속의 김과 물방울 */
export const MOTION_GLSL = /* glsl */ `
uniform vec3 uSmear; // x 바깥으로, yz 도는 쪽으로
uniform vec3 uVeil;  // x 김, y 물방울, z 시간
uniform vec3 uVeilColor;
vec3 smearFrame(sampler2D map, vec2 uv, float seed) {
  vec2 d = uv - 0.5;
  float r = length(d);
  vec2 pull = d * smoothstep(${BLUR.clear.toFixed(3)}, 0.62, r) * uSmear.x * ${(BLUR.max * 2).toFixed(4)} + uSmear.yz * 0.05 * (0.35 + r);
  if (dot(pull, pull) < 4e-7) return texture2D(map, uv).rgb;
  vec3 c = vec3(0.0);
  float w = 0.0;
  for (int i = 0; i < SMEAR_TAPS; i++) {
    float k = (float(i) + seed) / float(SMEAR_TAPS);
    float q = 1.0 - k * 0.55;
    c += texture2D(map, uv - pull * k).rgb * q;
    w += q;
  }
  return c / w;
}
float vHash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
float vNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(vHash(i), vHash(i + vec2(1, 0)), f.x), mix(vHash(i + vec2(0, 1)), vHash(i + vec2(1, 1)), f.x), f.y);
}
/** 유리에 맺혀 뒤로 끌리는 물방울이 화면을 비트는 양 */
vec2 beadShift(vec2 uv, float aspect) {
  if (uVeil.y < 0.01) return vec2(0.0);
  vec2 d = (uv - 0.5) * vec2(aspect, 1.0);
  float a = atan(d.y, d.x);
  float r = length(d);
  vec2 g = vec2(a * 14.0, log(r + 0.05) * 7.0 - uVeil.z * 1.7);
  vec2 cell = floor(g);
  vec2 f = fract(g) - 0.5 - (vec2(vHash(cell), vHash(cell + 7.0)) - 0.5) * 0.5;
  float bead = smoothstep(0.24, 0.05, length(f * vec2(1.0, 0.55))) * step(0.62, vHash(cell + 3.0)) * smoothstep(0.18, 0.5, r);
  return f * bead * uVeil.y * 0.045;
}
/** 가장자리부터 밀려드는 김. 가운데에서 바깥으로 흐른다. */
float veilAmount(vec2 uv, float aspect) {
  if (uVeil.x < 0.004) return 0.0;
  vec2 d = (uv - 0.5) * vec2(aspect, 1.0);
  float r = length(d);
  float a = atan(d.y, d.x) * 2.2;
  float n = vNoise(vec2(a * 2.0, log(r + 0.08) * 4.0 - uVeil.z * 2.6)) * 0.6 + vNoise(vec2(a * 5.0 + 9.0, log(r + 0.08) * 9.0 - uVeil.z * 4.4)) * 0.4;
  return clamp(uVeil.x * (0.34 + smoothstep(0.1, 0.75, r) * 0.6 + (n - 0.5) * 0.55), 0.0, 0.94);
}
`;
