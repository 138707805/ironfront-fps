import { CRAFT } from './landing';
import { LANDING_ACT } from './landingact';
import { ANCHORS, boatAt, LSTS, PACE, TOUCH, WAVE_BOATS, WAVE_LOSS, type BoatPose } from './landingwave';
import { clamp, lerp, mulberry32, smooth, type Vec3 } from './math';

/**
 * 모래에 닿은 상륙정에서 쏟아져 나온 병력: 램프 → 돌격 → 엎드려 사격. 물결(core/landingwave)과 같은 상륙 시계의 순수 함수다.
 * 화면에만 쓴다. 싸움터(±56) 밖에서만 뛰고, 몸·총알·점수·승패·게임 난수에는 끼지 않는다.
 */
/** 램프: 닿고 나서 기다리는 시간과 다 내려오는 데 걸리는 시간(초). big은 대형 상륙함. */
export const RAMP = { wait: 0.5, sec: 1.4, big: 4, len: CRAFT.ramp } as const;
/** 배 한 척의 병력과 소형정의 병력, 뛰는 빠르기(램프 위와 모래, m/s), 첫 엄폐에서 엎드려 쏘는 시간 */
export const ASSAULT = { squad: 8, ferry: 4, wade: 3.2, run: 4.8, pause: [2.4, 4.6], shots: 60 } as const;
/** 엎드리며 표적 쪽으로, 일어나며 뛰는 쪽으로 몸을 돌리는 시간(초) */
const SWING = 0.45;
/** 병력이 뛰는 모래밭: 싸움터의 옆 울타리보다 바깥이고, 비탈의 진지 앞에서 멈춘다 */
export const BEACHHEAD = { z: 58, x: -21 } as const;
/** 옆 모래밭 비탈의 토치카. 병력과 서로 쏜다. */
export const FLANK_GUNS: readonly Vec3[] = [68, 90, 111].flatMap((z) => [-z, z].map((q) => ({ x: -13.4, y: 2.7, z: q })));
/** 토치카가 쏘기 시작하는 때 */
const GUNS_FROM = LANDING_ACT.lights[0];

/* ---------- 배와 램프 ---------- */
/** 대형 상륙함의 뱃머리 문에서 나온 소형정. 닻을 내린 배의 램프가 내려온 뒤 떠난다. */
export const FERRIES = LSTS.map((s, lst) => ({ lst, z: s.z, land: [-138, 128, -124][lst]!, at: ANCHORS[lst]!.at + RAMP.wait + RAMP.big + 1 }));
/** 소형정이 나서는 자리와 해변까지 가는 데 걸리는 시간 */
const FERRY = { from: 24, sec: 12 } as const;
export const LANDERS = WAVE_BOATS.length + FERRIES.length;
/** 한 척의 지금. 앞의 열여덟은 물결의 상륙정, 뒤의 셋은 소형정이다. */
export function landerAt(i: number, t: number, time = 0): BoatPose {
  const f = FERRIES[i - WAVE_BOATS.length];
  if (!f) return boatAt(i, t, time);
  const k = clamp((t - f.at) / FERRY.sec, 0, 1);
  const from = ANCHORS[f.lst]!.x + FERRY.from;
  const way = k > 0 && k < 1 ? Math.min(1, (1 - k) * 5) : 0;
  return {
    x: lerp(from, homeOf(i), k), y: 0.12 + Math.sin(time * 1.2 + i) * 0.08 * way, z: lerp(f.z, f.land, k), yaw: k < 1 ? -Math.atan2(f.land - f.z, homeOf(i) - from) : 0,
    pitch: 0.035 * smooth(0.9, 1, k), roll: Math.sin(time * 0.9 + i) * 0.03 * way, wake: way * 0.8, burning: -1, gone: t < f.at,
  };
}
const homeOf = (i: number): number => WAVE_BOATS[i]?.home ?? -57;
const bowOf = (i: number): number => homeOf(i) + CRAFT.len / 2;
const landOf = (i: number): number => WAVE_BOATS[i]?.land ?? FERRIES[i - WAVE_BOATS.length]!.land;
/** 뱃머리가 모래에 닿는 때. 닿기 전에 맞은 배는 끝내 닿지 못한다. */
export function touchAt(i: number): number {
  const f = FERRIES[i - WAVE_BOATS.length];
  if (f) return f.at + FERRY.sec;
  const at = TOUCH + WAVE_BOATS[i]!.lag / PACE;
  return WAVE_LOSS.some((l) => l.boat === i && l.at < at) ? Infinity : at;
}
const TOUCHES = Array.from({ length: LANDERS }, (_, i) => touchAt(i));
const lower = (at: number, sec: number, t: number): number => (at === Infinity ? 0 : smooth(at + RAMP.wait, at + RAMP.wait + sec, t));
/** 램프가 내려온 정도 0..1 */
export const rampAt = (i: number, t: number): number => lower(TOUCHES[i]!, RAMP.sec, t);
export const lstRampAt = (i: number, t: number): number => lower(ANCHORS[i]!.at, RAMP.big, t);

/* ---------- 병력 ---------- */
export interface Trooper {
  /** 탄 배와 배 안의 자리(배 한가운데에서) */
  lander: number;
  seat: { x: number; z: number };
  /** 자리를 떠나는 때. 내리지 못하면 Infinity. */
  leave: number;
  /** 램프 끝, 첫 엄폐, 사격선 */
  path: readonly { x: number; z: number }[];
  /** 첫 엄폐에서 엎드려 쏘는 시간 */
  pause: number;
  /** 사격선에서의 자세 */
  prone: boolean;
  phase: number;
}
export const TROOPERS: readonly Trooper[] = (() => {
  const rng = mulberry32(143);
  return Array.from({ length: LANDERS }, (_, lander) => {
    const n = lander < WAVE_BOATS.length ? ASSAULT.squad : ASSAULT.ferry;
    const land = landOf(lander);
    // 모래에 올라앉은 채 맞는 배는 앞의 절반만 내린 것으로 친다
    const out = WAVE_LOSS.some((l) => l.boat === lander) ? n / 2 : n;
    return Array.from({ length: n }, (_, i): Trooper => {
      const side = i % 2 ? 1 : -1;
      const seat = { x: 4.2 - (i >> 1) * 1.7, z: side * 1.05 };
      // 저마다 한 줄을 맡아 뛰어도 서로 겹치지 않는다
      const z = land + ((i * 5) % n) * (6.6 / (n - 1)) - 3.3;
      const [cover, line] = [-41 + rng() * 5, BEACHHEAD.x - rng() * 7];
      return {
        lander, seat, leave: i < out ? TOUCHES[lander]! + RAMP.wait + RAMP.sec * 0.85 + (i >> 1) * 0.5 + rng() * 0.25 : Infinity,
        path: [{ x: bowOf(lander) + RAMP.len + 0.3, z: land + side * 1.2 }, { x: cover, z: lerp(land + side * 1.2, z, 0.6) }, { x: line, z }],
        pause: lerp(...ASSAULT.pause, rng()), prone: rng() < 0.6, phase: rng() * 10,
      };
    });
  }).flat();
})();
export type TroopState = 'aboard' | 'charge' | 'fire';
export interface TrooperPose extends Vec3 {
  state: TroopState;
  /** 나아가는 방향 */
  yaw: number;
  /** 엎드린 정도 0..1 */
  prone: number;
}
export function trooperAt(i: number, t: number): TrooperPose {
  const q = TROOPERS[i]!;
  let u = t - q.leave;
  if (!(u >= 0)) return { x: homeOf(q.lander) + q.seat.x, y: CRAFT.deck, z: landOf(q.lander) + q.seat.z, state: 'aboard', yaw: 0, prone: 0 };
  let from = { x: homeOf(q.lander) + q.seat.x, z: landOf(q.lander) + q.seat.z };
  // 후방 램프(+x)를 정면으로 보고 앞으로 뛰어내려, 엄폐할 때마다 맡은 토치카 쪽으로 돌아선다
  let was = 0;
  for (const [leg, to] of q.path.entries()) {
    const sec = Math.hypot(to.x - from.x, to.z - from.z) / (leg ? ASSAULT.run : ASSAULT.wade);
    const yaw = -Math.atan2(to.z - from.z, to.x - from.x);
    if (u < sec) {
      const x = lerp(from.x, to.x, u / sec);
      return { x, y: CRAFT.deck * clamp(1 - (x - bowOf(q.lander)) / RAMP.len, 0, 1), z: lerp(from.z, to.z, u / sec), state: 'charge', yaw: lerp(was, yaw, smooth(0, SWING, u)), prone: leg ? smooth(sec - 0.35, sec, u) * (leg > 1 && !q.prone ? 0 : 1) : 0 };
    }
    u -= sec;
    const hold = leg === 1 ? q.pause : leg ? Infinity : 0;
    was = hold ? aim(q, to) : yaw;
    if (u < hold) return { x: to.x, y: 0, z: to.z, state: 'fire', yaw: lerp(yaw, was, smooth(0, SWING, u)), prone: leg > 1 && !q.prone ? 0 : 1 - smooth(hold - 0.5, hold, u) };
    u -= Math.min(u, hold);
    from = to;
  }
  throw new Error('사격선에서는 끝없이 머문다');
}
/** 맡은 토치카: 같은 쪽에서 가장 가까운 것 */
const targetOf = (z: number): Vec3 => FLANK_GUNS.reduce((a, b) => (Math.abs(b.z - z) < Math.abs(a.z - z) ? b : a));
const aim = (q: Trooper, at: { x: number; z: number }): number => {
  const g = targetOf(landOf(q.lander));
  return -Math.atan2(g.z - at.z, g.x - at.x);
};

/* ---------- 사격 ---------- */
/** 날아가는 예광탄. k: 총구에서 표적까지 0..1 */
export interface Tracer {
  from: Vec3;
  to: Vec3;
  k: number;
  foe: boolean;
}
/** 총구 불빛이 보이는 동안(k) */
export const FLASH_K = 0.3;
/** 한 번에 쏘는 발수, 발 사이, 탄이 나는 시간(초) */
const BURST = { ally: 3, foe: 6, gap: 0.12, fly: 0.16 } as const;
/** 지금 나는 탄. time은 화면의 시계라, 상륙 시계가 멈춘 타이틀에서도 총성이 이어진다. */
export function tracersAt(t: number, time: number, poses = TROOPERS.map((_, i) => trooperAt(i, t))): Tracer[] {
  const out: Tracer[] = [];
  const fire = (from: Vec3, to: Vec3, u: number, n: number, foe: boolean): void => {
    for (let s = 0; s < n; s++) {
      const k = (u - s * BURST.gap) / BURST.fly;
      if (k >= 0 && k < 1) out.push({ from, to, k, foe });
    }
  };
  // 토치카가 먼저다: 한도에 걸려도 적의 불줄기는 남는다
  const ashore = poses.filter((p) => p.state !== 'aboard');
  if (t >= GUNS_FROM) {
    FLANK_GUNS.forEach((g, i) => {
      const beat = time / 2.3 + i * 0.37;
      const near = ashore.filter((p) => Math.abs(p.z - g.z) < 14);
      const p = near[Math.floor(beat) % Math.max(1, near.length)];
      fire(g, p ? { x: p.x - 1, y: 0.3, z: p.z + Math.sin(beat * 9) * 1.4 } : { x: -47, y: 0, z: g.z + Math.sin(beat * 5) * 6 }, (beat % 1) * 2.3, BURST.foe, true);
    });
  }
  poses.forEach((p, i) => {
    if (p.state === 'aboard') return;
    // 뛰면서는 드물게 한 발, 엎드려서는 세 발씩 끊어 쏜다
    const run = p.state === 'charge';
    const [q, every] = [TROOPERS[i]!, run ? 3.1 : 1.9];
    if (run && p.x < bowOf(q.lander) + RAMP.len) return;
    const g = targetOf(landOf(q.lander));
    const s = Math.sin(q.phase * 7 + Math.floor(time / every + q.phase));
    fire({ x: p.x + lerp(0.9, 2, p.prone), y: lerp(1.32, 0.34, p.prone), z: p.z }, { x: g.x, y: g.y + s * 0.8, z: g.z + s * 2.6 }, ((time / every + q.phase) % 1) * every, run ? 1 : BURST.ally, false);
  });
  return out.slice(0, ASSAULT.shots);
}

/* ---------- 상태 ---------- */
/** approach 아직 바다, assault 배가 닿고 병력이 뛰는 중, hold 모두 사격선에 붙어 매치 내내 교전 */
export type AssaultPhase = 'approach' | 'assault' | 'hold';
export interface AssaultState {
  phase: AssaultPhase;
  /** 모래에 닿은 배, 다 내려온 램프, 닻을 내린 대형 상륙함 */
  landed: number;
  ramps: number;
  anchored: number;
  /** 배에서 내린 병력 = 뛰는 병력 + 쏘는 병력 */
  troops: number;
  charging: number;
  firing: number;
}
export const NO_ASSAULT: AssaultState = { phase: 'approach', landed: 0, ramps: 0, anchored: 0, troops: 0, charging: 0, firing: 0 };
/** 마지막 병력이 사격선에 닿는 때 */
export const HOLD_AT = Math.max(...TROOPERS.filter((q) => q.leave < Infinity).map((q) => {
  let [sec, from] = [q.leave + q.pause, { x: homeOf(q.lander) + q.seat.x, z: landOf(q.lander) + q.seat.z }];
  q.path.forEach((to, leg) => {
    sec += Math.hypot(to.x - from.x, to.z - from.z) / (leg ? ASSAULT.run : ASSAULT.wade);
    from = to;
  });
  return sec;
}));
export function assaultAt(t: number, poses = TROOPERS.map((_, i) => trooperAt(i, t))): AssaultState {
  const landed = TOUCHES.filter((at) => t >= at).length;
  const of = (s: TroopState): number => poses.filter((p) => p.state === s).length;
  const [charging, firing] = [of('charge'), of('fire')];
  return {
    phase: !landed ? 'approach' : t >= HOLD_AT ? 'hold' : 'assault', landed, ramps: TOUCHES.filter((_, i) => rampAt(i, t) === 1).length,
    anchored: ANCHORS.filter((a) => t >= a.at).length, troops: charging + firing, charging, firing,
  };
}
/** 그 사이에 뱃머리가 닿은 자리. 램프 소리에 쓴다. */
export const landingsIn = (from: number, to: number): Vec3[] => TOUCHES.flatMap((at, i) => (at + RAMP.wait > from && at + RAMP.wait <= to ? [{ x: bowOf(i), y: 1, z: landOf(i) }] : []));
