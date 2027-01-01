import { COOPS, type CoopId, type CoopStage } from '../src/mp/coop';
import { startRound, tickRound, wound, type Out, type Player, type Room } from '../src/mp/roomcore';
import { place, seat, T0, type Seat } from './v250-room';

export const CO3 = ['coast', 'town', 'armor'] as const satisfies readonly CoopId[];
/** 단계 아홉: [작전, 단계 번호, 단계] */
export const STEPS = CO3.flatMap((id) => COOPS[id].stages.map((s, i) => [id, i, s] as [CoopId, number, CoopStage]));

/** 협동 작전을 고른 로비 */
export function gather(id: CoopId, n = 2): Seat {
  const s = seat(n, null);
  s.say(0, { t: 'coop', coop: id }, T0);
  return s;
}
/** 협동 작전으로 막 시작한 판 */
export function sortie(id: CoopId, n = 2): Seat {
  const s = gather(id, n);
  startRound(s.room, T0);
  return s;
}
/** 병사와 승무원이 쏘지 않는다. 서고 걷는 것은 그대로다. */
export function calm(room: Room): void {
  for (const b of room.bots!) b.fireAt = 9e15;
  for (const t of room.tanks!) if (!t.rider) t.shotAt = 9e15;
}
/** ms 동안 시계를 돌린다. hot이 아니면 아무도 쏘지 않는다. */
export function pass(room: Room, from: number, ms: number, { each, hot }: { each?: (now: number) => void; hot?: boolean } = {}): Out[] {
  const out: Out[] = [];
  for (let now = from + 100; now <= from + ms && room.phase === 'playing'; now += 100) {
    for (const p of room.players) if (p.connected) p.lastSeen = now;
    if (!hot) calm(room);
    each?.(now);
    out.push(...tickRound(room, now));
  }
  return out;
}
/** 적 병사에게 쓰러진다 */
export const fell = (room: Room, p: Player, now: number): Out[] => wound(room, { id: 'b1-1', team: 1, kills: 0, score: 0 }, p, 999, now, { w: 'rifle' });
/** 지금 단계의 적을 모두 쓰러뜨린다 */
export function rout(room: Room, now: number): void {
  const gone = { alive: false, hp: 0, downAt: now };
  for (const b of room.bots!) if (b.team) Object.assign(b, gone);
  for (const i of COOPS[room.coop!].stages[room.stage!]!.hulls) Object.assign(room.tanks![i]!, gone);
}
/** 지금 단계를 깬다. 단계가 넘어가거나 판이 끝난 때를 돌려준다. */
export function clear(s: Seat, from: number): { out: Out[]; now: number } {
  const { room } = s;
  const was = room.stage!;
  const { zone, kind, holdSec } = COOPS[room.coop!].stages[was]!;
  const up = s.p.filter((p) => p.alive);
  up.forEach((p, i) => place(p, { x: zone.x + i, z: zone.z + 2 }, from));
  rout(room, from);
  const out: Out[] = [];
  let now = from;
  for (const end = from + (kind === 'hold' ? holdSec * 1000 : 0) + 300; now < end && room.phase === 'playing' && room.stage === was; now += 100) out.push(...pass(room, now, 100));
  return { out, now };
}
