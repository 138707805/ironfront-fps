import { clamp, other, type Team, type Vec3 } from './math';

export type PointId = 'A' | 'B' | 'C';
export type Owner = Team | 'neutral';

export interface Point extends Vec3 {
  id: PointId;
  r: number;
  owner: Owner;
  /** 깃발 게이지: -1(적군 완전 점령) .. 0(중립) .. +1(아군 완전 점령) */
  value: number;
  contested: boolean;
  /** 지금 게이지를 밀고 있는 팀 */
  capturing: Team | null;
}
export type CaptureEvent = { kind: 'captured' | 'lost'; team: Team };

export const CAPTURE_RATE = 1 / 6.5;
export const MAX_CAPTURE_MULT = 2.5;
export const START_TICKETS = 200;
/** 보유 거점 1개가 초당 깎는 상대 티켓 */
export const DRAIN_PER_POINT = 0.22;

const sign = (t: Team): number => (t === 'ally' ? 1 : -1);

export function makePoint(id: PointId, x: number, y: number, z: number, r: number): Point {
  return { id, x, y, z, r, owner: 'neutral', value: 0, contested: false, capturing: null };
}
export const progressOf = (p: Point): number => Math.abs(p.value);
export const inZone = (p: Point, a: Vec3): boolean => Math.hypot(a.x - p.x, a.z - p.z) <= p.r;

/** 인원 우위만큼 빨라지되 상한이 있고, 교전 중이면 절반 속도. 동수면 정지. */
export function captureSpeed(allies: number, enemies: number): number {
  const net = allies - enemies;
  if (net === 0) return 0;
  const mult = Math.min(MAX_CAPTURE_MULT, 1 + 0.4 * (Math.abs(net) - 1));
  return Math.sign(net) * CAPTURE_RATE * mult * (allies > 0 && enemies > 0 ? 0.5 : 1);
}

export function stepPoint(p: Point, allies: number, enemies: number, dt: number): CaptureEvent | null {
  p.contested = allies > 0 && enemies > 0;
  let v = captureSpeed(allies, enemies) * dt;
  const pusher: Team | null = v > 0 ? 'ally' : v < 0 ? 'enemy' : null;
  p.capturing = pusher && p.value !== sign(pusher) ? pusher : null;

  if (allies === 0 && enemies === 0) {
    // 비어 있으면 소유 팀(중립이면 0)으로 서서히 복귀
    const rest = p.owner === 'neutral' ? 0 : sign(p.owner);
    v = clamp(rest - p.value, -CAPTURE_RATE * 0.5 * dt, CAPTURE_RATE * 0.5 * dt);
  }
  p.value = clamp(p.value + v, -1, 1);

  if (p.owner !== 'neutral' && p.value * sign(p.owner) <= 0) {
    const team = p.owner;
    p.owner = 'neutral';
    return { kind: 'lost', team };
  }
  if (Math.abs(p.value) === 1) {
    const team: Team = p.value > 0 ? 'ally' : 'enemy';
    if (p.owner !== team) {
      p.owner = team;
      p.capturing = null;
      return { kind: 'captured', team };
    }
  }
  return null;
}

export interface Tickets {
  ally: number;
  enemy: number;
}
export const makeTickets = (): Tickets => ({ ally: START_TICKETS, enemy: START_TICKETS });

export function drainTickets(t: Tickets, points: readonly Point[], dt: number): void {
  for (const p of points) {
    if (p.owner !== 'neutral') loseTickets(t, other(p.owner), DRAIN_PER_POINT * dt);
  }
}
export function loseTickets(t: Tickets, team: Team, n = 1): void {
  t[team] = Math.max(0, t[team] - n);
}
export function winnerOf(t: Tickets): Team | null {
  if (t.enemy <= 0) return 'ally';
  if (t.ally <= 0) return 'enemy';
  return null;
}

/** 봇 분대 배치 점수: 뺏기는 중 > 중립/적 거점 > 안전한 아군 거점. 멀거나 이미 많이 배정되면 감점. */
export function objectiveScore(p: Point, team: Team, dist: number, assigned: number): number {
  const mine = p.owner === team;
  const threatened = mine && (p.contested || p.capturing === other(team));
  let s = mine ? (threatened ? 72 : 8) : p.owner === 'neutral' ? 56 : 50;
  if (!mine && p.capturing === team) s += 14;
  return s - dist * 0.32 - assigned * 13;
}
