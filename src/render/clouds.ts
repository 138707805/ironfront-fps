import { clamp, lerp, smooth, type Rng, type Vec3 } from '../core/math';

/** 구름의 빛과 속. 그리는 셰이더와 규칙이 같은 값을 쓴다. */
export const CLOUD_LIGHT = {
  /** 해를 등진 가장자리의 은테 */
  silver: 0.55,
  /** 속에서 화면을 덮는 김의 짙기 */
  veil: 0.86,
  /** 이보다 짙으면 구름 속이다 */
  inside: 0.35,
  /** 구름 속의 안개 밀도. 보이는 거리는 대략 이것의 역수(m)다. */
  fog: 0.0105,
} as const;

/** 구름 덩이 하나: 가운데와 크기(m) */
export interface Bank extends Vec3 {
  s: number;
}
export interface Puffs {
  banks: Bank[];
  /** 송이마다 덩이의 가운데(xyz)와 거기서 벗어난 자리·크기(xyzw) */
  center: number[];
  puff: number[];
}
/** 덩이마다 송이 다섯에서 여덟을 흩는다. 가운데일수록 크고 높다. */
export function scatter(rng: Rng, count: number, span: number, y: readonly [number, number], size: readonly [number, number]): Puffs {
  const out: Puffs = { banks: [], center: [], puff: [] };
  for (let i = 0; i < count; i++) {
    const c = [rng() * span, y[0] + rng() * (y[1] - y[0]), rng() * span] as const;
    const s = size[0] + rng() * rng() * (size[1] - size[0]);
    const n = 5 + Math.floor(rng() * 4);
    out.banks.push({ x: c[0], y: c[1], z: c[2], s });
    for (let k = 0; k < n; k++) {
      const a = rng() * 6.28;
      const r = Math.sqrt(rng()) * s * 0.9;
      const up = rng() * rng();
      out.center.push(...c);
      out.puff.push(Math.cos(a) * r, up * s * 0.42, Math.sin(a) * r * 0.7, s * (0.95 - (r / s) * 0.45));
    }
  }
  return out;
}
/** span마다 되풀이되는 상자에서 가장 가까운 쪽으로 접은 차이 */
export const fold = (d: number, span: number): number => (((d % span) + span * 1.5) % span) - span / 2;
/** 그 자리의 짙기 0..1. drift: 바람에 밀린 만큼 */
export function densityAt(banks: readonly Bank[], span: number, p: Vec3, drift: Vec3 = { x: 0, y: 0, z: 0 }): number {
  let best = 0;
  for (const b of banks) {
    const dy = (p.y - b.y - drift.y - b.s * 0.12) / (b.s * 0.5);
    if (Math.abs(dy) >= 1) continue;
    const q = Math.hypot(fold(p.x - b.x - drift.x, span) / b.s, dy, fold(p.z - b.z - drift.z, span) / (b.s * 0.8));
    best = Math.max(best, 1 - smooth(0.45, 1, q));
  }
  return best;
}

/** 하늘을 덮은 구름층 하나 */
export interface Deck {
  base: number;
  top: number;
}
/** 구름층 속의 짙기 0..1. 위아래 가장자리에서 옅어진다. */
export const deckAt = (d: Deck, y: number): number => smooth(d.base - 40, d.base + 50, y) * (1 - smooth(d.top - 60, d.top + 40, y));

/** 구름 속에 든 동안의 눈앞 */
export interface Veil {
  /** 화면을 덮는 김, 흐르는 물방울 0..1 */
  mist: number;
  streak: number;
  /** 안개 밀도 */
  fog: number;
}
/** density: 지금 짙기, speed: 0..1로 고른 빠르기, clear: 맑은 하늘의 안개 밀도 */
export const veilOf = (density: number, speed: number, clear: number, k = 1): Veil => {
  const d = clamp(density * k, 0, 1);
  return { mist: d * CLOUD_LIGHT.veil, streak: d * clamp(0.25 + speed * 0.75, 0, 1), fog: lerp(clear, Math.max(clear, CLOUD_LIGHT.fog), d * d) };
};

/** 송이 하나의 음영: 화면을 보는 판을 공처럼 부풀려 해를 받게 한다. q: 판 안의 자리(-1..1), sun: 판을 기준으로 본 해의 방향 */
export const PUFF_GLSL = /* glsl */ `
float puffLight(vec2 q, vec3 sun, float a) {
  vec3 n = normalize(vec3(q, sqrt(max(0.08, 1.0 - dot(q, q)))));
  // 두꺼운 속은 스스로 그늘지고, 얇은 겉은 빛이 비쳐 든다
  return clamp(dot(n, sun) * 0.5 + 0.5, 0.0, 1.0) * mix(1.0, 0.82, a) + (1.0 - a) * 0.16;
}
// 덩이 전체의 볼록함으로 받는 빛
float bankLight(vec3 o) { return clamp(dot(normalize(o), SUN) * 0.5 + 0.5, 0.0, 1.0); }
`;
