import { climbOf, PASS, type Pass } from './battery';
import { DROP } from './drop';
import { mulberry32, smooth, type Vec3 } from './math';

/**
 * 하늘을 채우는 대규모 편대와 낙하산 무리. 화면에만 쓰고 추락·판정·점수에는 끼지 않는다.
 * 자리는 모두 자체 시드로 한 번 정해지고 시간의 순수 함수로 움직여, 게임의 난수를 건드리지 않는다.
 */
export type Tier = 'near' | 'mid' | 'far';
/** 편대 속 한 자리: 앞(+x)뒤, 위(+y)아래, 남(+z)북으로 떨어진 거리 */
export interface Slot extends Vec3 {
  tier: Tier;
  /** 셋씩 짝지은 쐐기의 번호와 흔들리는 박자 */
  vic: number;
  phase: number;
}
/** 쐐기의 선두에서 두 날개 기체까지: 뒤로, 위로, 옆으로 */
const WEDGE = { back: 30, up: 4, side: 30 } as const;
/** 쐐기의 선두들. 가까운 열은 문밖 바로 옆, 먼 열은 지평선 쪽에 있고, 뒤의 물결은 뛰어내린 뒤 머리 위를 지난다. */
const VICS: readonly (readonly [Tier, x: number, y: number, z: number])[] = [
  ['near', 62, -16, -150], ['near', -58, 30, -196], ['near', -210, -10, -160],
  ['mid', 150, 26, -250], ['mid', 6, -36, -280], ['mid', -330, 20, -260], ['mid', -520, 52, 130],
  ['far', 270, 44, -420], ['far', 70, -52, -450], ['far', -180, 32, -480], ['far', -430, -30, -430], ['far', -780, 36, -210],
];
const slots = (seed: number): Slot[] => {
  const rng = mulberry32(seed);
  const j = (k: number): number => (rng() - 0.5) * k;
  return VICS.flatMap(([tier, x, y, z], vic) =>
    [0, -1, 1].map((s) => ({ tier, vic, x: x - Math.abs(s) * WEDGE.back + j(6), y: y + Math.abs(s) * WEDGE.up + j(5), z: z + s * WEDGE.side + j(6), phase: rng() * 6.28 })));
};
/** 제7막: 내 기체와 WINGS에 더해 같은 하늘을 나는 수송기 */
export const ARMADA: readonly Slot[] = slots(1420);
export const NEAR = ARMADA.filter((s) => s.tier === 'near');
/** 간략한 모양으로 그리는 중거리와 원거리 */
export const DISTANT = ARMADA.filter((s) => s.tier !== 'near');

export interface SkyPose extends Vec3 {
  bank: number;
}
/** planeX: 내 기체가 지금 있는 x. 편대는 줄을 지킨 채 함께 나아간다. */
export function armadaAt(s: Slot, planeX: number, time: number): SkyPose {
  return { x: planeX + s.x, y: DROP.alt + s.y + Math.sin(time * 0.5 + s.phase) * 0.9, z: DROP.plane.z + s.z, bank: Math.sin(time * 0.4 + s.phase) * 0.025 };
}

/** 낙하산 무리: 수, 떨어지는 빠르기, 천이 땅에 누워 있는 시간(초), 비워 두는 싸움터의 반폭 */
export const FIELD = { count: 140, sink: 6, lie: 24, top: [130, 225], clear: { x: 110, z: 90 }, wind: { x: 1.6, z: 0.7 } } as const;
export interface Drift {
  x: number;
  z: number;
  /** 펴지는 높이, 한 바퀴의 어디서 시작하는지(초) */
  top: number;
  phase: number;
  yaw: number;
}
/** 땅에 닿기까지, 그리고 한 바퀴의 길이(초). ground: 내려앉을 자리의 땅 높이. */
export const airTime = (d: Drift, ground = 0): number => (d.top - ground) / FIELD.sink;
export const cycleOf = (d: Drift, ground = 0): number => airTime(d, ground) + FIELD.lie;
/** 바람에 밀려 내려앉는 자리 */
export const landingOf = (d: Drift): { x: number; z: number } => ({ x: d.x + FIELD.wind.x * airTime(d), z: d.z + FIELD.wind.z * airTime(d) });
/** 비행로를 따라 내 발밑에서 지평선까지 흩어진 무리 */
export const DRIFTS: readonly Drift[] = (() => {
  const rng = mulberry32(142);
  const out: Drift[] = [];
  while (out.length < FIELD.count) {
    // 가까울수록 촘촘하다
    const far = 70 + rng() ** 1.5 * 880;
    const a = rng() * Math.PI * 2;
    const [x, z] = [Math.cos(a) * far * 1.1, Math.sin(a) * far - 60];
    const top = FIELD.top[0] + rng() * (FIELD.top[1] - FIELD.top[0]);
    const d = { x, z, top, phase: 0, yaw: rng() * 6.28 };
    d.phase = rng() * cycleOf(d);
    // 바람에 밀려 내려앉는 자리까지 싸움터 밖이어야 한다
    if ([d, landingOf(d)].some((p) => Math.abs(p.x) < FIELD.clear.x && Math.abs(p.z) < FIELD.clear.z)) continue;
    out.push(d);
  }
  return out;
})();
export interface DriftPose extends Vec3 {
  /** 이번에 뛰어내린 뒤 지난 시간 */
  age: number;
  /** 천이 펴진 정도와 땅에 주저앉은 정도 0..1 */
  open: number;
  flat: number;
}
export function driftAt(d: Drift, time: number, ground = 0): DriftPose {
  const age = (time + d.phase) % cycleOf(d, ground);
  const air = Math.min(age, airTime(d, ground));
  return { x: d.x + FIELD.wind.x * air, y: Math.max(ground, d.top - FIELD.sink * age), z: d.z + FIELD.wind.z * air, age, open: smooth(0, 1.4, age), flat: smooth(0, 1.6, age - airTime(d, ground)) };
}

/** 제5막: 적 편대(TRIO)를 따라오는 호위와 후속 수송기. x 옆, y 위, z 앞(+)뒤. near는 자세한 모양으로 그린다. */
export const ESCORTS: readonly (Vec3 & { near: boolean })[] = ([
  [-62, 16, -22, true], [60, 20, -30, true], [-44, 34, -92, true], [46, 30, -104, true],
  [-104, 40, -70, false], [128, 34, -64, false], [150, 44, -96, false], [-78, 58, -210, false], [176, 38, -150, false], [104, 62, -236, false],
] as const).map(([x, y, z, near]) => ({ x, y, z, near }));
/** 맨 뒤의 기체까지 남쪽 하늘로 사라지는 때(초) */
export const ESCORT_LIFE = PASS.life + 5;
export function escortAt(i: number, t: number, time = 0, way: Pass = PASS): SkyPose {
  const e = ESCORTS[i]!;
  const z = way.from + t * way.speed + e.z;
  return { x: e.x, y: way.y + e.y + climbOf(way, z) + Math.sin(time * 0.6 + i * 1.7) * 0.8, z, bank: Math.sin(time * 0.5 + i) * 0.03 };
}
/** 호위의 시계. 앞선 셋이 하늘을 떠난 뒤에도 꼬리가 다 지나갈 때까지 이어진다. 하늘이 비면 -1. */
export function escortClock(was: number, battery: number, dt: number, life = ESCORT_LIFE): number {
  if (battery >= 0) return battery;
  return was < 0 || was + dt > life ? -1 : was + dt;
}

/** 제5막: 마을 너머로 내려오는 먼 낙하산 무리 */
export const HORIZON = { count: 96, x: [190, 430], z: 330, top: 150, sink: 2.6, drift: 0.16 } as const;
const far5: readonly (Vec3 & { seed: number })[] = (() => {
  const rng = mulberry32(51);
  return Array.from({ length: HORIZON.count }, () => ({ x: HORIZON.x[0] + rng() * (HORIZON.x[1] - HORIZON.x[0]), y: rng() * HORIZON.top, z: (rng() - 0.5) * 2 * HORIZON.z, seed: rng() * 100 }));
})();
/** 땅 밑으로 다 사라지면 다시 위에서 내려온다 */
export function horizonAt(i: number, time: number): Vec3 & { seed: number; sway: number } {
  const f = far5[i]!;
  const y = HORIZON.top - ((HORIZON.top - f.y + time * HORIZON.sink) % (HORIZON.top + 8));
  return { x: f.x - (HORIZON.top - y) * HORIZON.drift, y, z: f.z, seed: f.seed, sway: Math.sin(time * 0.9 + f.seed) * 0.11 };
}
