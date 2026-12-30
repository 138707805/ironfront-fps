import type { Point, PointId } from './conquest';
import type { Vec3 } from './math';
import type { Sim, Soldier } from './sim';

export type OrderType = 'follow' | 'attack' | 'defend';
export interface Order {
  type: OrderType;
  /** 집결이면 null */
  point: PointId | null;
  /** 명령한 매치 시각 */
  since: number;
}
export type OrderId = 'follow' | 'attack-a' | 'attack-b' | 'attack-c' | 'defend';
/** 명령 패널의 순서이자 숫자키 1~5 */
export const ORDERS: readonly { id: OrderId; type: OrderType; point?: PointId; label: string }[] = [
  { id: 'follow', type: 'follow', label: '집결' },
  { id: 'attack-a', type: 'attack', point: 'A', label: 'A 공격' },
  { id: 'attack-b', type: 'attack', point: 'B', label: 'B 공격' },
  { id: 'attack-c', type: 'attack', point: 'C', label: 'C 공격' },
  { id: 'defend', type: 'defend', label: '방어' },
];
/** 숫자키 1~5 → 명령, 다른 키는 undefined */
export const orderOfKey = (code: string): (typeof ORDERS)[number] | undefined => ORDERS[/^Digit[1-5]$/.test(code) ? Number(code[5]) - 1 : -1];
export const orderText = (o: Order): string => (o.type === 'follow' ? '집결' : `${o.point} ${o.type === 'attack' ? '공격' : '방어'}`);

/** 집결 중 플레이어에게서 이만큼 벌어지면 따라붙는다 */
export const FOLLOW_RANGE = 7;

/**
 * 명령이 가리킬 거점. 직접 고른 거점 → (방어면) 마지막 명령 거점 → 가장 가까운 거점 순서다.
 * 방어는 아군·중립 거점을, 공격은 아직 아군 것이 아닌 거점을 먼저 찾는다.
 */
export function targetPoint(type: OrderType, pick: PointId | undefined, last: PointId | null, points: readonly Point[], me: Vec3): PointId | null {
  if (type === 'follow') return null;
  if (pick) return pick;
  if (type === 'defend' && last) return last;
  const avoid = type === 'defend' ? 'enemy' : 'ally';
  const cost = (p: Point): number => Math.hypot(p.x - me.x, p.z - me.z) + (p.owner === avoid ? 1e3 : 0);
  return points.reduce((a, b) => (cost(b) < cost(a) ? b : a)).id;
}

export interface Area extends Vec3 {
  r: number;
}
/** 명령을 받은 분대원이 머물 자리. 명령이 없거나 적이면 null이고, 봇이 스스로 거점을 고른다. */
export function areaOf(sim: Sim, s: Soldier): Area | null {
  if (s.brain?.post) return s.brain.post;
  const { order: o, player: p } = sim;
  if (!o || s.team !== 'ally' || !s.brain) return null;
  if (o.type === 'follow') return { x: p.x, y: p.y, z: p.z, r: FOLLOW_RANGE };
  return sim.points.find((q) => q.id === o.point)!;
}
export const astray = (a: Area, s: Vec3): boolean => Math.hypot(s.x - a.x, s.z - a.z) > a.r;

export type MemberState = 'down' | 'fight' | 'move' | 'follow' | 'capture' | 'hold' | 'free';
export const STATE_TEXT: Record<MemberState, string> = {
  down: '쓰러짐', fight: '교전', move: '이동', follow: '집결', capture: '점령', hold: '수비', free: '자율',
};
export interface Member {
  callsign: string;
  alive: boolean;
  state: MemberState;
}
export function memberState(sim: Sim, s: Soldier): MemberState {
  if (!s.alive) return 'down';
  if (s.brain?.target && s.brain.visible) return 'fight';
  const area = areaOf(sim, s);
  if (!area) return 'free';
  if (astray(area, s)) return 'move';
  if (sim.order?.type === 'follow') return 'follow';
  return (area as Point).owner === 'ally' ? 'hold' : 'capture';
}
export const squadOf = (sim: Sim): Member[] =>
  sim.soldiers.filter((s) => s.brain && s.team === 'ally').map((s) => ({ callsign: s.name, alive: s.alive, state: memberState(sim, s) }));
