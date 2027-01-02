import { clamp, lerp, smooth } from './math';

export type EnvId = 'overcast' | 'dusk' | 'night';
export type Rgb = readonly [number, number, number];

/**
 * 하늘·안개·물 셰이더가 함께 쓰는 색. 톤매핑을 거치지 않은 화면(sRGB) 값이다.
 * W는 태양 반대편, E는 태양 쪽.
 */
export interface Air {
  hazeW: Rgb;
  haze: Rgb;
  hazeE: Rgb;
  midW: Rgb;
  midE: Rgb;
  highW: Rgb;
  highE: Rgb;
  zenith: Rgb;
  cirrusW: Rgb;
  cirrusE: Rgb;
  rockW: Rgb;
  rockE: Rgb;
  /** 태양 빛번짐에 곱하는 색 */
  halo: Rgb;
  waterSky: Rgb;
  waterDeep: Rgb;
  glint: Rgb;
  foam: Rgb;
  /** 연기와 먼지에 곱하는 밝기 */
  dust: Rgb;
}
interface Light {
  color: number;
  power: number;
}
export interface Environment {
  id: EnvId;
  label: string;
  about: string;
  /** 비의 세기 0..1 */
  rain: number;
  /** 떠다니는 안개 덩이의 짙기 0..1 */
  mist: number;
  /** 거리 안개 밀도와, 땅에 깔린 안개의 짙기 */
  fog: number;
  lowFog: number;
  /** 태양(달)의 높이. 방위는 모든 프리셋이 같아 화면 구도가 유지된다. */
  sunY: number;
  /** 원반이 보이는 정도, 얼룩, 별, 새털구름의 양 */
  disc: number;
  crater: number;
  stars: number;
  cirrus: number;
  sun: Light;
  sky: { top: number; ground: number; power: number };
  ambient: Light;
  fill: Light;
  /** 그림자의 짙기와 번짐 */
  shadow: { depth: number; blur: number };
  exposure: number;
  cloud: { color: number; opacity: number };
  /** 태양 광휘, 가로등 후광, 켜진 창문의 밝기 */
  glare: number;
  lamp: number;
  window: number;
  /** 가로등·거점 점광원의 세기. 0이면 광원을 아예 끈다. */
  street: number;
  /** 지붕 아래의 전장 */
  roofed?: true;
  /** 노을 사진을 하늘에 섞는 정도. 비우면 다 섞는다. */
  paint?: number;
  air: Air;
}

export const DEFAULT_ENV: EnvId = 'dusk';
export const ENVIRONMENTS: Record<EnvId, Environment> = {
  overcast: {
    id: 'overcast', label: '주간 흐림', about: '밝은 잿빛 하늘과 부드러운 그림자, 가는 비',
    rain: 1, mist: 0, fog: 0.0078, lowFog: 0.003, sunY: 1.1, disc: 0, crater: 0, stars: 0, cirrus: 0.85,
    sun: { color: 0xf4f7ff, power: 1.9 }, sky: { top: 0xdde8f6, ground: 0x9b9488, power: 2.5 },
    ambient: { color: 0xe4ebf5, power: 0.75 }, fill: { color: 0xc9d6ea, power: 0.4 },
    shadow: { depth: 0.55, blur: 5 }, exposure: 0.92, cloud: { color: 0xd3d9e2, opacity: 0.95 },
    glare: 0.12, lamp: 0.3, window: 0.75, street: 0,
    air: {
      hazeW: [0.62, 0.66, 0.71], haze: [0.7, 0.73, 0.76], hazeE: [0.78, 0.8, 0.81],
      midW: [0.6, 0.64, 0.7], midE: [0.71, 0.74, 0.77], highW: [0.54, 0.59, 0.66], highE: [0.64, 0.68, 0.73], zenith: [0.47, 0.53, 0.62],
      cirrusW: [0.8, 0.83, 0.87], cirrusE: [0.88, 0.9, 0.92], rockW: [0.4, 0.44, 0.5], rockE: [0.47, 0.51, 0.55],
      halo: [0.25, 0.42, 0.9], waterSky: [0.53, 0.59, 0.66], waterDeep: [0.16, 0.27, 0.3], glint: [0.22, 0.24, 0.27],
      foam: [0.88, 0.92, 0.95], dust: [0.93, 0.96, 1],
    },
  },
  dusk: {
    id: 'dusk', label: '황혼', about: '낮게 걸린 해와 노을, 떠다니는 먼지',
    rain: 0, mist: 0, fog: 0.0058, lowFog: 0.0042, sunY: 0.27, disc: 1, crater: 0, stars: 0, cirrus: 0.55,
    sun: { color: 0xffab60, power: 4.7 }, sky: { top: 0xa2b2ff, ground: 0xc08a5c, power: 1.85 },
    ambient: { color: 0xffdcc6, power: 0.5 }, fill: { color: 0xc3b6ff, power: 0.75 },
    shadow: { depth: 1, blur: 2 }, exposure: 0.92, cloud: { color: 0xffe6da, opacity: 0.9 },
    glare: 1, lamp: 0.7, window: 1, street: 0,
    air: {
      hazeW: [0.58, 0.56, 0.7], haze: [0.93, 0.66, 0.53], hazeE: [1, 0.79, 0.5],
      midW: [0.49, 0.47, 0.74], midE: [0.96, 0.53, 0.46], highW: [0.36, 0.34, 0.66], highE: [0.58, 0.38, 0.62], zenith: [0.13, 0.21, 0.5],
      cirrusW: [0.8, 0.62, 0.72], cirrusE: [1, 0.82, 0.62], rockW: [0.36, 0.3, 0.52], rockE: [0.72, 0.4, 0.4],
      halo: [1, 1, 1], waterSky: [0.33, 0.42, 0.68], waterDeep: [0.1, 0.27, 0.3], glint: [1.4, 1.092, 0.63],
      foam: [1, 0.9, 0.8], dust: [1, 1, 1],
    },
  },
  night: {
    id: 'night', label: '야간', about: '짙은 남색 하늘과 달, 가로등 불빛과 옅은 안개',
    rain: 0, mist: 1, fog: 0.0072, lowFog: 0.0056, sunY: 0.29, disc: 1, crater: 0.2, stars: 1, cirrus: 0.3,
    sun: { color: 0x9dbcff, power: 1.7 }, sky: { top: 0x6f8fe0, ground: 0x343a58, power: 1.35 },
    ambient: { color: 0x6b7fc0, power: 0.7 }, fill: { color: 0x7f8fd8, power: 0.35 },
    shadow: { depth: 0.9, blur: 2 }, exposure: 1.05, cloud: { color: 0x8c8796, opacity: 0.8 },
    glare: 0, lamp: 1.1, window: 1, street: 1,
    air: {
      hazeW: [0.08, 0.11, 0.21], haze: [0.12, 0.16, 0.29], hazeE: [0.21, 0.27, 0.43],
      midW: [0.06, 0.09, 0.2], midE: [0.11, 0.15, 0.31], highW: [0.035, 0.055, 0.15], highE: [0.055, 0.085, 0.21], zenith: [0.015, 0.027, 0.09],
      cirrusW: [0.13, 0.17, 0.3], cirrusE: [0.26, 0.32, 0.48], rockW: [0.04, 0.06, 0.13], rockE: [0.07, 0.1, 0.19],
      halo: [0.16, 0.42, 1.5], waterSky: [0.05, 0.08, 0.19], waterDeep: [0.02, 0.06, 0.1], glint: [0.5, 0.62, 0.9],
      foam: [0.32, 0.4, 0.55], dust: [0.34, 0.4, 0.56],
    },
  },
};
/** 캠페인의 새 막에서만 쓰는 하늘. 고르는 프리셋이 아니다. */
/** 제6막: 해를 바라보고 나는 새벽. 적기가 묻히지 않게 빛번짐을 줄인다. */
export const DAWNLIGHT: Environment = { ...ENVIRONMENTS.dusk, label: '새벽', glare: 0.35, air: { ...ENVIRONMENTS.dusk.air, halo: [0.4, 0.42, 0.5] } };
/** 현대전: 해가 막 오르는 먼바다. 공기가 맑아 멀리까지 보이고, 물이 하늘을 비춘다. */
export const SEA_DAWN: Environment = {
  ...ENVIRONMENTS.dusk, label: '새벽 바다', fog: 0.00026, lowFog: 0, glare: 0.4, paint: 0.5, sunY: 0.24,
  air: { ...ENVIRONMENTS.dusk.air, halo: [0.5, 0.47, 0.5], waterSky: [0.36, 0.47, 0.72], waterDeep: [0.045, 0.13, 0.19], glint: [1.5, 1.1, 0.64] },
};
/** 제7막: 위에서 내려다보아도 들판과 마을이 읽히는 달밤 */
export const MOONLIT: Environment = {
  ...ENVIRONMENTS.night, label: '달밤', sun: { color: 0xa9c4ff, power: 3 }, sky: { top: 0x7f9cf0, ground: 0x4a5478, power: 2.1 }, ambient: { color: 0x7f92d0, power: 1.25 },
  // 물은 조명을 받지 않고 제 색을 낸다. 땅만 달빛에 밝히면 하늘에서 본 강이 검은 띠가 된다.
  air: { ...ENVIRONMENTS.night.air, waterDeep: [0.08, 0.19, 0.34], waterSky: [0.2, 0.33, 0.6] },
};
/** 제8막: 맑은 오후 */
export const CLEAR: Environment = {
  ...ENVIRONMENTS.overcast, label: '맑음', rain: 0, sunY: 0.62, disc: 1, cirrus: 0.5, sun: { color: 0xfff0d6, power: 3.6 }, sky: { top: 0x9cc4f4, ground: 0x8f9a7c, power: 2 },
  ambient: { color: 0xdfeaf8, power: 0.55 }, shadow: { depth: 0.9, blur: 2 }, cloud: { color: 0xf6f8fb, opacity: 0.9 }, glare: 0.7,
  air: {
    hazeW: [0.62, 0.75, 0.87], haze: [0.72, 0.82, 0.9], hazeE: [0.93, 0.92, 0.86],
    midW: [0.42, 0.62, 0.85], midE: [0.56, 0.73, 0.89], highW: [0.24, 0.45, 0.75], highE: [0.33, 0.55, 0.81], zenith: [0.13, 0.31, 0.62],
    cirrusW: [0.86, 0.91, 0.96], cirrusE: [0.97, 0.97, 0.95], rockW: [0.36, 0.48, 0.6], rockE: [0.45, 0.55, 0.62],
    halo: [0.5, 0.72, 0.95], waterSky: [0.36, 0.55, 0.76], waterDeep: [0.05, 0.24, 0.36], glint: [1.2, 1.1, 0.9],
    foam: [0.95, 0.98, 1], dust: [1, 1, 1],
  },
};
/** 해전 제2막: 맑은 한낮의 먼바다 */
export const SEA_NOON: Environment = { ...CLEAR, label: '한낮 바다', fog: 0.00026, lowFog: 0, glare: 0.35, air: { ...CLEAR.air, waterSky: [0.4, 0.6, 0.82], waterDeep: [0.02, 0.14, 0.25] } };
/** 해전 제3·4막의 물속. 안개가 물빛이고, 해 대신 수면에서 빛이 내려온다. */
export const ABYSS: Environment = {
  ...ENVIRONMENTS.overcast, label: '물속', rain: 0, mist: 0, fog: 0.0029, lowFog: 0, sunY: 1.7, cirrus: 0, sun: { color: 0xa6e6ff, power: 1.7 }, sky: { top: 0x86d8ee, ground: 0x1d4a58, power: 2 },
  ambient: { color: 0x6fb4c8, power: 0.7 }, fill: { color: 0x5fa8c4, power: 0.3 }, shadow: { depth: 0.35, blur: 4 }, exposure: 1.02, cloud: { color: 0xc4ecf4, opacity: 0 }, glare: 0, lamp: 0.6, window: 0, street: 0,
};
/** 깊이(m)마다의 물빛. 얕으면 청록, 깊으면 검푸르다. */
export function abyssAt(depth: number): Air {
  const k = Math.min(1, Math.max(0, depth / 260)) ** 0.7;
  const mix = (a: Rgb, b: Rgb): Rgb => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
  const haze = mix([0.11, 0.4, 0.47], [0.012, 0.05, 0.085]);
  const mid = mix([0.18, 0.52, 0.58], [0.016, 0.075, 0.12]);
  const high = mix([0.34, 0.7, 0.72], [0.026, 0.12, 0.18]);
  return { ...ABYSS.air, hazeW: haze, haze, hazeE: haze, midW: mid, midE: mid, highW: high, highE: high, zenith: mix([0.62, 0.9, 0.88], [0.045, 0.19, 0.27]), halo: [0, 0, 0], dust: mix([0.7, 0.9, 0.94], [0.32, 0.5, 0.58]) };
}
/** 제3막의 시야: 이 깊이까지는 물속이 훤하고, full부터는 코앞만 보인다. fog·deep: 흐릴 때의 안개와 바닥까지 더해지는 안개 */
export const MURK = { clear: 18, full: 55, fog: 0.0125, deep: 0.0055 } as const;
/** 깊이(m)에서의 안개와 물빛, 빛이 남은 비율 dim, 윤곽이 겨우 남는 거리 sight(m) */
export function murkAt(depth: number): { fog: number; dim: number; sight: number; air: Air } {
  const k = smooth(MURK.clear, MURK.full, depth);
  const deep = clamp(depth / 260, 0, 1);
  const fog = lerp(ABYSS.fog, MURK.fog + deep * MURK.deep, k);
  const dim = 1 - k * (0.26 + 0.42 * deep);
  const air = abyssAt(depth);
  for (const c of ['hazeW', 'haze', 'hazeE', 'midW', 'midE', 'highW', 'highE', 'zenith', 'dust'] as const) air[c] = [air[c][0] * dim, air[c][1] * dim, air[c][2] * dim];
  return { fog, dim, sight: 1.73 / fog, air };
}
/** 제9막: 비상등과 작업등뿐인 땅 밑. 지붕이 해를 막아 하늘빛만 줄이면 어두워진다. */
export const UNDERGROUND: Environment = {
  ...ENVIRONMENTS.night, label: '지하 벙커', roofed: true, mist: 0, fog: 0.009, lowFog: 0, sun: { color: 0xff9a58, power: 3 }, sky: { top: 0x8f9cc0, ground: 0x6a5b4c, power: 1.7 },
  ambient: { color: 0xa8b0c4, power: 1.25 }, fill: { color: 0x8f9ac8, power: 0.3 }, exposure: 1.1, lamp: 1, street: 0.22,
  // 땅 밑의 먼지와 연막이 하얗게 뜨지 않게 어둡힌다
  air: { ...ENVIRONMENTS.night.air, haze: [0.17, 0.16, 0.17], hazeW: [0.13, 0.13, 0.15], hazeE: [0.22, 0.2, 0.19], dust: [0.5, 0.48, 0.45] },
};
/** 대테러 작전: 형광등이 켜진 평소의 사무동과, 전기가 끊겨 비상등만 남은 같은 건물 */
export const OFFICE: Environment = { ...UNDERGROUND, label: '점거된 건물', sky: { top: 0xdfe6ea, ground: 0x8a7c6a, power: 2.5 }, ambient: { color: 0xe6e8e6, power: 1.9 }, fill: { color: 0xc8d2dc, power: 0.4 }, street: 0.3 };
export const OUTAGE: Environment = {
  ...UNDERGROUND, label: '정전된 건물', sun: { ...UNDERGROUND.sun, power: 0.5 }, sky: { ...UNDERGROUND.sky, power: 0.22 }, ambient: { color: 0x8794b4, power: 0.19 }, fill: { ...UNDERGROUND.fill, power: 0.03 }, lamp: 0.8, street: 0.035,
  air: { ...UNDERGROUND.air, haze: [0.012, 0.012, 0.016], hazeW: [0.01, 0.01, 0.014], hazeE: [0.016, 0.014, 0.014], dust: [0.05, 0.05, 0.05] },
};
/** 제10막: 먼 도로의 차까지 보이게 안개를 덜어 낸 저녁 */
export const EVENING: Environment = { ...ENVIRONMENTS.dusk, label: '교차로의 저녁', fog: 0.0038, lowFog: 0.0026, glare: 0.7 };
export const ENV_IDS = ['overcast', 'dusk', 'night'] as const satisfies readonly EnvId[];
/** 저장된 값이나 자동 검증에서 온 이름. 모르는 이름이면 기본(황혼)이다. */
export const readEnv = (raw: string | null): EnvId => ENV_IDS.find((id) => id === raw) ?? DEFAULT_ENV;
