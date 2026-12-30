import { clamp } from '../core/math';

/**
 * 대기 산란. 실제 대기를 이 게임의 척도(1km 안팎)로 줄인 값이다.
 * 하늘 돔과 모든 재질의 안개가 같은 식을 쓰므로, 오를수록 지평선과 먼 산의 색이 함께 달라진다.
 */
export const SCATTER = {
  /** 이 높이마다 공기가 1/e로 옅어진다(m) */
  height: 850,
  /** 지평선 색이 깊어지는 빠르기(m) */
  lift: 1300,
  /** 앞으로 흩어지는 정도 (Mie) */
  g: 0.76,
  /** 해 쪽 안개에 얹는 빛 */
  mie: 0.09,
  /** 다 올랐을 때 지평선이 하늘의 중간 색으로 물드는 정도 */
  deep: 0.6,
} as const;

/** 그 높이의 공기 밀도. 땅에서 1. */
export const airDensity = (y: number): number => Math.exp(-Math.max(y, 0) / SCATTER.height);
/** y0에서 y1까지 곧게 본 길의 평균 밀도 */
export function meanDensity(y0: number, y1: number): number {
  const [a, b] = [Math.max(y0, 0), Math.max(y1, 0)];
  const d = (b - a) / SCATTER.height;
  return Math.abs(d) < 1e-3 ? airDensity((a + b) / 2) : (airDensity(a) - airDensity(b)) / d;
}
/** dist만큼 떨어진 것이 안개에 묻히는 정도 0..1. fog는 땅에서의 밀도다. */
export const fogAt = (dist: number, y0: number, y1: number, fog: number, k = 1): number =>
  1 - Math.exp(-((dist * fog) ** 2) * (1 + (meanDensity(y0, y1) - 1) * clamp(k, 0, 1)));
/** 오른 만큼 지평선이 깊어지는 정도 0..1 */
export const horizonLift = (y: number): number => 1 - Math.exp(-Math.max(y, 0) / SCATTER.lift);
/** 공기 분자의 산란. 앞뒤로 고르게 퍼진다. */
export const rayleigh = (mu: number): number => 0.75 * (1 + mu * mu);
/** 물방울과 먼지의 산란(헤니에이-그린스타인). 해 쪽(mu=1)에서 1이 되게 맞췄다. */
export const mie = (mu: number, g: number = SCATTER.g): number => ((1 - g) ** 2 / (1 + g * g - 2 * g * mu)) ** 1.5;

/** hazeColor와 hazeAmount가 쓰는 조각 */
export const SCATTER_GLSL = /* glsl */ `
float airMean(float y0, float y1) {
  float a = max(y0, 0.0), b = max(y1, 0.0);
  float d = (b - a) / ${SCATTER.height.toFixed(1)};
  float ea = exp(-a / ${SCATTER.height.toFixed(1)});
  return abs(d) < 1e-3 ? ea : (ea - exp(-b / ${SCATTER.height.toFixed(1)})) / d;
}
float airLift(float y) { return 1.0 - exp(-max(y, 0.0) / ${SCATTER.lift.toFixed(1)}); }
float airMie(float mu) { return pow(${((1 - SCATTER.g) ** 2).toFixed(5)} / (${(1 + SCATTER.g ** 2).toFixed(5)} - ${(2 * SCATTER.g).toFixed(5)} * mu), 1.5); }
`;
