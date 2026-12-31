import { clamp, lerp, type Vec3 } from './math';
import { chestOf } from './pillbox';
import { blocked } from './solids';
import type { Sim, Soldier } from './sim';

/** 적이 어디 있는지 알리는 규칙. 쏘거나 맞붙은 적, 눈에 보이는 적만 알리고 벽 너머는 알리지 않는다. */
export const THREAT = {
  /** 보이면 지도에 뜨는 거리와, 머리 위에 표시가 서는 거리(m) */
  sense: 55,
  los: 65,
  /** 거리와 높이 차에 따라 옅어지는 기준(m) */
  far: 65,
  high: 22,
  /** 쏜 뒤, 내가 맞힌 뒤 드러나 있는 시간(초) */
  fire: 2.5,
  hit: 3,
  /** 시선이 연막에 이만큼 가리거나 눈이 이만큼 멀면 보이지 않는 것으로 친다 */
  veil: 0.6,
  blind: 0.4,
  /** 한꺼번에 서는 머리 위 표시 */
  markers: 8,
  /** 지도 점의 반경(px)과 불투명도: 약할 때, 셀 때 */
  r: [3, 5.5],
  alpha: [0.45, 1],
  /** 쏘는 적의 고리가 한 번 퍼지는 시간(초) */
  pulse: 0.7,
} as const;

export type ThreatState = 'firing' | 'engaged' | 'sensed';
/** 병사가 아닌 것의 지도 표시: 전차, 침투 보병, 드론, 떨어질 포탄, 부른 포격, 아군 전차 */
export interface Pip {
  kind: 'tank' | 'raider' | 'drone' | 'shell' | 'strike' | 'friend';
  x: number;
  z: number;
}

export interface Clues {
  /** 마지막으로 쏜 지, 내가 맞힌 지 지난 시간(초) */
  shotAgo: number;
  tagAgo: number;
  /** 나를 노리는 중 */
  hunting: boolean;
  dist: number;
  /** 내 눈에서 가슴까지 트였다 */
  open: boolean;
}
/** 드러난 까닭. 드러나지 않았으면 null. */
export function classify(c: Clues): ThreatState | null {
  if (c.shotAgo <= THREAT.fire) return 'firing';
  if (c.hunting || c.tagAgo <= THREAT.hit) return 'engaged';
  return c.open && c.dist <= THREAT.sense ? 'sensed' : null;
}

/** 위협의 세기 0..1. 멀수록, 층이 다를수록 약하다. */
export const strengthOf = (dist: number, dy: number): number =>
  clamp(1 - dist / THREAT.far, 0.25, 1) * clamp(1 - Math.abs(dy) / THREAT.high, 0.35, 1);
export const dotRadius = (strength: number): number => lerp(...THREAT.r, clamp(strength, 0, 1));
export const dotAlpha = (strength: number, state: ThreatState): number => (state === 'firing' ? 1 : lerp(...THREAT.alpha, clamp(strength, 0, 1)));
/** 쏘는 적을 두른 고리의 퍼짐 0..1 */
export const pulseAt = (time: number): number => (time % THREAT.pulse) / THREAT.pulse;

/** 가까울수록 크고 또렷한 머리 위 표시 */
export const markerSize = (dist: number): number => lerp(16, 10, clamp(dist / THREAT.los, 0, 1));
export const markerAlpha = (dist: number): number => lerp(0.9, 0.45, clamp(dist / THREAT.los, 0, 1));

/** 내 눈에서 그 점까지 벽도 짙은 연막도 없다 */
export const inView = (sim: Pick<Sim, 'solids' | 'smoke'>, eye: Vec3, at: Vec3): boolean =>
  !blocked(eye, at, sim.solids) && (sim.smoke.idle || Math.max(sim.smoke.coverage(eye, at), sim.smoke.conceal(at)) < THREAT.veil);

export interface Dot extends Vec3 {
  id: number;
  dist: number;
  /** 나보다 높으면 + */
  dy: number;
  state: ThreatState;
  strength: number;
  alpha: number;
  r: number;
}
/** 머리가 보이는 적 */
export interface Seen {
  id: number;
  dist: number;
  dy: number;
  state: ThreatState;
  /** 표시가 설 자리: 머리 조금 위 */
  top: Vec3;
}

/** 나를 표적으로 잡고 보고 있거나, 총성을 듣고 경계하는 중 */
const hunting = (s: Soldier, me: Soldier): boolean => !!s.brain && s.brain.target === me && (s.brain.visible || s.brain.alertT > 0 || s.brain.seenT > 0);
/** 되살아나면 hurtAt이 지워지므로, 앞선 목숨에서 맞힌 것은 세지 않는다 */
const tagAgo = (s: Soldier, time: number): number => (s.hurtAt < s.taggedAt ? Infinity : time - s.taggedAt);

/** 지도에 찍을 적과 머리 위에 표시를 세울 적 */
export function scan(sim: Sim): { dots: Dot[]; seen: Seen[] } {
  const me = sim.player;
  const dots: Dot[] = [];
  const seen: Seen[] = [];
  if (!me.alive) return { dots, seen };
  const eye = sim.eye(me);
  const blind = sim.flash.blindAt(eye) >= THREAT.blind;
  for (const s of sim.soldiers) {
    if (!s.alive || !s.brain || s.team === me.team) continue;
    const dy = s.y - me.y;
    const dist = Math.hypot(s.x - me.x, dy, s.z - me.z);
    const open = !blind && dist <= THREAT.sense && inView(sim, eye, chestOf(s));
    const state = classify({ shotAgo: sim.time - s.shotAt, tagAgo: tagAgo(s, sim.time), hunting: hunting(s, me), dist, open });
    if (state) {
      const strength = strengthOf(dist, dy);
      dots.push({ id: s.id, x: s.x, y: s.y, z: s.z, dist, dy, state, strength, alpha: dotAlpha(strength, state), r: dotRadius(strength) });
    }
    if (!blind && dist <= THREAT.los && inView(sim, eye, sim.eye(s))) seen.push({ id: s.id, dist, dy, state: state ?? 'sensed', top: { x: s.x, y: s.y + s.height + 0.22, z: s.z } });
  }
  return { dots, seen };
}

export interface Spot {
  visible: boolean;
  screenX: number;
  screenY: number;
}
/** 정규 좌표(-1..1)와 카메라 앞쪽 깊이를 화면 픽셀로. 뒤에 있거나 화면을 벗어나면 보이지 않는다. */
export function toScreen(x: number, y: number, depth: number, W: number, H: number): Spot {
  return { visible: depth > 0.1 && Math.abs(x) <= 1 && Math.abs(y) <= 1, screenX: (x * 0.5 + 0.5) * W, screenY: (-y * 0.5 + 0.5) * H };
}

export type Marker = Omit<Seen, 'top'> & Spot;
/** 화면에 드는 적을 먼저, 그 안에서는 가까운 적을 먼저 고른다 */
export function markersOf(seen: readonly Seen[], project: (at: Vec3) => Spot): Marker[] {
  return seen
    .map(({ top, ...s }) => ({ ...s, ...project(top) }))
    .sort((a, b) => Number(b.visible) - Number(a.visible) || a.dist - b.dist)
    .slice(0, THREAT.markers);
}
