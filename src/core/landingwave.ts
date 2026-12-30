import { CRAFT, CRAFTS, LANDING_SEC } from './landing';
import { LANDING_ACT } from './landingact';
import { CLIFF, SHORE, WADE, WALL } from './landmap';
import { clamp, lerp, mulberry32, smooth, type Vec3 } from './math';
import { NESTS } from './resistance';

/**
 * 플레이어의 상륙정 둘레를 채우는 대규모 상륙 물결. 화면에만 쓰고 몸·총알·점수에는 끼지 않는다.
 * 모든 자리와 일정은 상륙 시계 T 하나의 순수 함수다: 0 출발 → 90 매치 시작 → 그 뒤는 매치 시계가 잇는다.
 */
/** 뱃머리가 모래에 닿는 때. 상륙 90초 대본(core/landingact)과 같다. */
export const TOUCH = LANDING_ACT.ramp + 1.2;
/** 물결이 나아가는 빠르기(m/s): 우리 배의 기준 속도와 같다 */
export const PACE = LANDING_ACT.far / TOUCH;
/** 다 닿고 난 뒤의 시계 (타이틀의 해변) */
export const SETTLED = 1e4;
/** 지금 장면의 상륙 시계. act: 90초 대본의 시각, away: 바다에서 기다리는 거리, elapsed: 짧은 상륙 연출의 시각, sim: 매치 시각 */
export function waveClock(q: { act?: number | null; away?: number; phase: 'idle' | 'ramp' | 'charge' | 'done' | 'skipped'; elapsed: number; sim: number }): number {
  if (q.act != null) return q.act;
  if (q.away !== undefined) return TOUCH * (1 - q.away / LANDING_ACT.far);
  if (q.phase === 'idle') return SETTLED;
  return q.phase === 'ramp' || q.phase === 'charge' ? LANDING_ACT.sec - LANDING_SEC + q.elapsed : LANDING_ACT.sec + q.sim;
}

/* ---------- 상륙정 ---------- */
export type Wing = 'left' | 'right' | 'rear';
export interface WaveBoat {
  wing: Wing;
  /** 바다를 건너는 줄(왼쪽 -z)과 우리 배보다 뒤진 거리(앞서면 음수) */
  z: number;
  lag: number;
  /** 뱃머리를 모래에 대는 자리: 배 한가운데의 x와 싸움터 밖 모래밭의 줄 */
  home: number;
  land: number;
  phase: number;
}
/** 옆 줄: 바깥으로 갈수록 앞서 나가는 제대 [줄, 뒤진 거리, 대는 줄]. 먼저 닿는 배가 싸움터(±56)에 붙은 모래밭을 잡고, 뒤에 오는 배가 바깥으로 벌어진다. */
const FLANK = [[41, -62, 77], [41, -22, 99.5], [41, 22, 107], [60, -86, 62], [60, -44, 92], [76, -110, 69.5], [76, -88, 84.5]] as const;
/** 뒤 줄 둘: 우리 배와 양옆 배의 사이를 따라오다 비어 있는 자리로 벌어진다 */
const REAR = [[-14, 24, -62], [14, 30, 62], [-14, 48, -92], [14, 54, 69.5]] as const;
/** 바닥이 모래에 걸려 뱃머리가 물가를 넘기 직전에 멈춘 자리 */
const AGROUND = -57;
export const WAVE_BOATS: readonly WaveBoat[] = (() => {
  const rng = mulberry32(90);
  const boat = (wing: Wing, z: number, lag: number, land: number): WaveBoat => ({ wing, z: z + (rng() - 0.5) * 2, lag: lag + (rng() - 0.5) * 3, home: AGROUND + Math.sin(land) * 0.7, land, phase: rng() * 6.28 });
  return [
    ...FLANK.map(([z, lag, land]) => boat('left', -z, lag, -land)),
    ...FLANK.map(([z, lag, land]) => boat('right', z, lag + 5, land)),
    ...REAR.map(([z, lag, land]) => boat('rear', z, lag, land)),
  ];
})();

export interface WaveLoss {
  /** WAVE_BOATS의 차례 */
  boat: number;
  at: number;
  /** 가라앉는 데 걸리는 시간. 0이면 기운 채 떠서 탄다. */
  sinks: number;
  side: 1 | -1;
}
/** 정해진 때에 포탄을 맞는 배. 첫 척은 맞은 왼쪽 배를 돌아보는 눈앞에서 맞는다. */
export const WAVE_LOSS: readonly WaveLoss[] = [
  { boat: 3, at: 12.5, sinks: 13, side: -1 },
  { boat: 12, at: 33, sinks: 15, side: 1 },
  { boat: 10, at: 44, sinks: 14, side: -1 },
  { boat: 5, at: 53, sinks: 0, side: 1 },
  { boat: 16, at: 76, sinks: 0, side: -1 },
];
export interface BoatPose extends Vec3 {
  yaw: number;
  /** 앞뒤와 옆으로 기운 정도 */
  pitch: number;
  roll: number;
  /** 항적의 세기 0..1. 멈추면 0. */
  wake: number;
  /** 맞은 뒤 지난 시간. 맞지 않았으면 -1. */
  burning: number;
  /** 다 가라앉아 보이지 않는다 */
  gone: boolean;
}
const off = (b: WaveBoat, t: number): number => Math.max(0, PACE * (TOUCH - t) + b.lag);
/** 해변까지 far만큼 남은 배의 줄. 대는 자리로 벌어지는 일은 닿기 NEAR m 앞에서 끝난다. */
const NEAR = 22;
const rowOf = (b: WaveBoat, far: number): number => lerp(b.land, b.z, smooth(NEAR, NEAR + Math.max(90, 2.4 * Math.abs(b.land - b.z)), far));
export function boatAt(i: number, t: number, time = 0): BoatPose {
  const b = WAVE_BOATS[i]!;
  const loss = WAVE_LOSS.find((l) => l.boat === i);
  const burning = loss && t >= loss.at ? t - loss.at : -1;
  // 맞은 배는 조금 더 밀려가다 선다
  const run = loss && burning >= 0 ? loss.at + 2.2 * (1 - Math.exp(-burning / 2.2)) : t;
  const far = off(b, run);
  const k = loss && burning >= 0 ? (loss.sinks ? smooth(0.6, loss.sinks, burning) : smooth(0.4, 5, burning) * 0.3) : 0;
  const way = far > 0 ? clamp(far / 6, 0, 1) * (burning >= 0 ? Math.exp(-burning / 1.6) : 1) : 0;
  // 뱃머리가 모래에 올라앉으면 흔들림이 잦아들고 앞이 조금 들린다
  const up = 1 - smooth(0, 5, far);
  const swell = (0.35 + 0.65 * way) * (1 - 0.7 * up);
  return {
    x: b.home - far, y: 0.3 * swell + 0.12 * up + Math.sin(time * 1.2 + b.phase) * 0.12 * swell - 4.4 * k, z: rowOf(b, far) + Math.sin(run * 0.35 + b.phase) * 1.1 * way,
    yaw: -Math.cos(run * 0.35 + b.phase) * 0.06 * way - Math.atan(rowOf(b, far) - rowOf(b, far + 1)), pitch: Math.sin(time * 1.05 + b.phase) * 0.03 * swell + 0.035 * up + 0.26 * k, roll: Math.sin(time * 0.9 + b.phase * 2) * 0.035 * swell + (loss?.side ?? 1) * 0.75 * k,
    wake: way, burning, gone: k >= 1,
  };
}

/* ---------- 큰 배 ---------- */
export interface Moored extends Vec3 {
  yaw: number;
}
/** 대형 상륙함이 출발하는 자리: 뱃머리 문과 램프를 해안(+x)으로 두고 물결의 바깥에 늘어선다 */
export const LSTS: readonly Moored[] = [{ x: -158, y: 0, z: -146, yaw: 0.1 }, { x: -186, y: 0, z: 142, yaw: -0.08 }, { x: -286, y: 0, z: -116, yaw: 0.04 }];
/** 물이 얕아 더 들어가지 못하고 닻을 내리는 x와 그때 */
export const ANCHORS = [{ x: -106, at: 60 }, { x: -110, at: 72 }, { x: -116, at: 96 }] as const;
/** 천천히 다가오다 닻 앞에서 느려진다. speed: 지금의 빠르기(m/s) */
export function lstAt(i: number, t: number): Moored & { speed: number } {
  const [s, a] = [LSTS[i]!, ANCHORS[i]!];
  const left = 1 - clamp(t / a.at, 0, 1);
  return { ...s, x: a.x - (a.x - s.x) * left ** 1.3, speed: ((a.x - s.x) / a.at) * 1.3 * left ** 0.3 };
}
export type FarKind = 'escort' | 'cargo';
/** 수평선의 구축함과 수송선. 옆모습이 보이게 저마다 비스듬히 선다. */
export const FAR_SHIPS: readonly (Moored & { kind: FarKind })[] = ([
  ['escort', -196, -214, 0.5], ['cargo', -262, -196, 0.9], ['cargo', -338, -150, 0.3], ['escort', -352, -74, 0.2],
  ['escort', -214, 224, -0.55], ['cargo', -276, 188, -0.85], ['cargo', -330, 132, -0.35], ['escort', -350, 66, -0.2], ['cargo', -356, 236, -0.6],
] as const).map(([kind, x, z, yaw]) => ({ kind, x, y: 0, z, yaw }));

/* ---------- 연막·물보라·포격 ---------- */
export type SmokeKind = 'column' | 'screen' | 'boat';
export interface Smoke extends Vec3 {
  kind: SmokeKind;
  w: number;
  h: number;
  /** 짙은 정도 0..1 */
  k: number;
  seed: number;
}
interface SmokePlan extends Omit<Smoke, 'k'> {
  from: number;
  to: number;
}
/** 싸움터 안의 연막은 매치가 시작되기 전에 걷혀 시야를 가리지 않는다. 밖의 연기 기둥은 전투 내내 남는다. */
const CLEARED = LANDING_ACT.sec - 1;
export const SMOKES: readonly SmokePlan[] = ([
  // 기둥: 해변과 방벽 너머에서 하나씩 더 오른다
  ['column', -24, 0, -74, 15, 46, 2, Infinity], ['column', -8, 0, 82, 17, 54, 9, Infinity], ['column', 20, 6, -96, 20, 60, 24, Infinity], ['column', -30, 0, 108, 14, 42, 40, Infinity],
  ['column', -16, 0, -36, 10, 34, 27, CLEARED], ['column', 4, 0, 40, 12, 38, 44, CLEARED], ['column', -34, 0, 20, 8, 24, 62, CLEARED],
  // 연막통: 물가를 따라 낮고 넓게 깔린다
  ['screen', -50, 0, -30, 30, 9, 30, 80], ['screen', -47, 0, 34, 32, 9, 34, 82], ['screen', -52, 0, -64, 34, 11, 26, CLEARED], ['screen', -52, 0, 70, 36, 11, 38, CLEARED],
] as const).map(([kind, x, y, z, w, h, from, to], i) => ({ kind, x, y, z, w, h, from, to, seed: i * 3.7 + 1 }));
export function smokeAt(t: number, time = 0): Smoke[] {
  const out: Smoke[] = SMOKES.filter((s) => t > s.from && t < s.to).map(({ from, to, ...s }) => ({ ...s, k: smooth(from, from + 6, t) * (to === Infinity ? 1 : 1 - smooth(to - 7, to, t)) }));
  WAVE_LOSS.forEach((l, i) => {
    const p = boatAt(l.boat, t, time);
    // 가라앉은 자리에도 한동안 연기가 남는다
    const k = p.burning < 0 ? 0 : smooth(0, 2.5, p.burning) * (l.sinks ? 1 - smooth(l.sinks + 8, l.sinks + 20, p.burning) : 1 - smooth(LANDING_ACT.sec + 20, LANDING_ACT.sec + 60, t));
    if (k > 0) out.push({ kind: 'boat', x: p.x - 1, y: Math.max(0.2, p.y + 1.4), z: p.z, w: 8, h: 26, k, seed: 50 + i * 5 });
  });
  return out;
}

export type BurstKind = 'water' | 'sand' | 'fire' | 'gun';
/** 한 번의 물기둥·모래기둥·불기둥·기관총 물보라. 크기는 배율이다. */
export interface Burst extends Vec3 {
  kind: BurstKind;
  at: number;
  size: number;
}
/** 종류마다 화면에 남는 시간(초) */
export const BURST_SEC: Record<BurstKind, number> = { water: 1.9, sand: 1.7, fire: 1.4, gun: 0.7 };
/** 함께 그리는 물기둥, 연기와 섬광의 한도 */
export const POOL = { bursts: 18, puffs: 44 } as const;
/** 우리 배가 지나는 물길의 반폭: 이 안에는 떨어지지 않는다 */
export const LANE = 9;
/** 막마다 포탄과 기관총 줄기의 간격(초) */
const BEAT = [{ to: 25, shell: 1.7, gun: 6 }, { to: 60, shell: 0.85, gun: 1.5 }, { to: CLEARED, shell: 0.62, gun: 1.1 }] as const;
const beat = (t: number): (typeof BEAT)[number] => BEAT.find((b) => t < b.to) ?? BEAT[2];
export const BURSTS: readonly Burst[] = (() => {
  const rng = mulberry32(2589);
  const out: Burst[] = [];
  const lane = (span: number): number => (rng() < 0.5 ? -1 : 1) * (LANE + rng() * span);
  // 배의 앞쪽 바다. 해안에 가까워질수록 좁은 물에 몰린다.
  const water = (t: number): number => lerp(Math.min(-62, CRAFTS[0].x - PACE * (TOUCH - t) + 12), SHORE - 4, rng());
  for (let t = 1.5; t < CLEARED; t += beat(t).shell * (0.6 + rng() * 0.8)) {
    const r = rng();
    if (r < 0.62) out.push({ kind: 'water', at: t, x: water(t), y: 0, z: lane(80), size: 0.75 + rng() * 0.6 });
    else out.push({ kind: r < 0.84 ? 'sand' : 'fire', at: t, x: lerp(SHORE + 6, WALL.x0 - 4, rng()), y: 0, z: lane(86), size: 0.7 + rng() * 0.6 });
  }
  // 기관총: 한 줄기에 다섯 발이 물 위를 달려온다
  for (let t = 9; t < CLEARED; t += beat(t).gun * (0.6 + rng() * 0.8)) {
    const [x, z, dx, dz] = [water(t), lane(46), -2.2 - rng() * 1.6, (rng() - 0.5) * 2.4];
    for (let i = 0; i < 5; i++) {
      const at = z + dz * i;
      out.push({ kind: 'gun', at: t + i * 0.09, x: x + dx * i, y: 0, z: Math.sign(z) * Math.max(LANE, Math.abs(at)), size: 0.13 + rng() * 0.07 });
    }
  }
  // 배가 맞는 순간의 물기둥과 불기둥
  for (const l of WAVE_LOSS) {
    const p = boatAt(l.boat, l.at);
    out.push({ kind: 'fire', at: l.at, x: p.x + 1, y: 0.6, z: p.z, size: 1 }, { kind: 'water', at: l.at + 0.05, x: p.x + 2, y: 0, z: p.z + l.side * 4, size: 1.35 });
  }
  return out.sort((a, b) => a.at - b.at);
})();
/** 지금 서 있는 기둥과 그 나이 0..1. 한도를 넘으면 먼저 선 것부터 거둔다. */
export function burstsAt(t: number): (Burst & { age: number })[] {
  return BURSTS.filter((b) => t >= b.at && t < b.at + BURST_SEC[b.kind]).map((b) => ({ ...b, age: (t - b.at) / BURST_SEC[b.kind] })).slice(-POOL.bursts);
}

/** 해안의 섬광: 토치카와 진지의 총구 불빛, 방벽을 따라 잇따르는 폭발 */
export interface Flash extends Vec3 {
  at: number;
  sec: number;
  size: number;
}
/** 불을 뿜는 총안: 토치카 셋과 방벽 위 기관총 진지 */
export const MUZZLES: readonly Vec3[] = [{ x: -8, y: 1.7, z: -20 }, { x: -8, y: 1.7, z: 22 }, { x: CLIFF.x - 0.6, y: CLIFF.y + 1.7, z: 20 }, ...NESTS.map((n) => ({ x: n.x - 1.6, y: n.y + 0.7, z: n.z }))];
/** 연쇄 폭발이 시작되는 때 */
export const CHAINS: readonly number[] = [22, 34.5, 45, 56, 66, 74, 81];
export const FLASHES: readonly Flash[] = (() => {
  const rng = mulberry32(6060);
  const out: Flash[] = [];
  // 총구: 2막부터 한 자리에서 여섯 발씩
  for (let t = LANDING_ACT.lights[0] - 6; t < CLEARED; t += 0.35 + rng() * 0.6) {
    const m = MUZZLES[Math.floor(rng() * MUZZLES.length)]!;
    for (let i = 0; i < 6; i++) out.push({ ...m, at: t + i * 0.11, sec: 0.06, size: 1.6 + rng() * 0.8 });
  }
  // 먼 포격: 절벽 너머가 번쩍인다
  for (let t = 2; t < CLEARED; t += 1.1 + rng() * 2) out.push({ x: 62 + rng() * 60, y: 9 + rng() * 6, z: (rng() - 0.5) * 220, at: t, sec: 0.32, size: 16 + rng() * 14 });
  for (const at of CHAINS) {
    const [z, dir] = [(rng() - 0.5) * 60, rng() < 0.5 ? -1 : 1];
    for (let i = 0; i < 6; i++) out.push({ x: lerp(-12, 26, rng()), y: 2.5 + rng() * 3, z: z + dir * i * 9, at: at + i * 0.21, sec: 0.55, size: 8 + rng() * 5 });
  }
  return out.sort((a, b) => a.at - b.at);
})();
export function flashesAt(t: number): (Flash & { k: number })[] {
  return FLASHES.filter((f) => t >= f.at && t < f.at + f.sec).map((f) => ({ ...f, k: 1 - (t - f.at) / f.sec }));
}
/** 두 시각 사이에 들리는 큰 폭발: 배가 맞은 자리와 연쇄 폭발의 머리 */
export function boomsIn(from: number, to: number): Vec3[] {
  const now = (at: number): boolean => at > from && at <= to;
  return [
    ...WAVE_LOSS.filter((l) => now(l.at)).map(({ boat, at }) => { const { x, y, z } = boatAt(boat, at); return { x, y, z }; }),
    ...CHAINS.filter(now).map((at) => { const { x, y, z } = FLASHES.find((f) => f.at === at && f.sec === 0.55)!; return { x, y, z }; }),
  ];
}
/** 모래에 댄 배가 싸움터 밖에 있는지: 옆 울타리 너머이거나, 뱃머리가 걸어 나갈 수 있는 물에 못 미친다 */
export const clearOfPlay = (b: WaveBoat, halfZ: number): boolean => Math.abs(b.land) - CRAFT.wid / 2 > halfZ || b.home + CRAFT.len / 2 < WADE;
