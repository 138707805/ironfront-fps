import { wrapAngle, yawTo } from '../src/core/math';
import { tall } from '../src/mp/motion';
import type { OpId } from '../src/mp/ops';
import type { Aim } from '../src/mp/protocol';
import { startRound, tickRound, type Out, type Player, type Room } from '../src/mp/roomcore';
import type { Bot } from '../src/mp/squad';
import { TANK, type Tank } from '../src/mp/tank';
import { place, seat, T0, type Seat } from './v250-room';

export const OPS3 = ['beach', 'air', 'at'] as const satisfies readonly OpId[];
/** 오른쪽(+x)과 왼쪽을 보는 각 */
export const [EASTWARD, WESTWARD] = [-Math.PI / 2, Math.PI / 2];

/** 전술 모드로 막 시작한 판. 0·2번이 지키고 1·3번이 친다. */
export function front(op: OpId, n = 2): Seat {
  const s = seat(n, null);
  s.say(0, { t: 'op', op }, T0);
  startRound(s.room, T0);
  return s;
}
/** 병사도 승무원도 없는 판: 사람과 전차만 남는다 */
export function quiet(op: OpId, n = 2): Seat {
  const s = front(op, n);
  s.room.bots = [];
  for (const t of s.room.tanks!) t.auto = false;
  return s;
}
/** ms 동안 서버 시계를 돌린다. 0.1초마다 each를 먼저 부른다. 붙어 있는 사람은 계속 소식을 보내는 것으로 친다. */
export function run(room: Room, from: number, ms: number, each: (now: number) => void = () => {}): Out[] {
  const out: Out[] = [];
  for (let now = from + 100; now <= from + ms; now += 100) {
    for (const p of room.players) if (p.connected) p.lastSeen = now;
    each(now);
    out.push(...tickRound(room, now));
  }
  return out;
}
/** 전차를 그 자리에 세운다 */
export const park = (t: Tank, x: number, z: number, yaw = EASTWARD): Tank => Object.assign(t, { x, z, yaw, tur: yaw, v: 0, f: 0, r: 0 });
/** i번이 그 전차에 탄다 */
export function mount(s: Seat, i: number, t: Tank, now = T0): Player {
  place(s.p[i]!, { x: t.x, z: t.z + 2.4 }, now);
  s.say(i, { t: 'board', tank: t.id }, now);
  return s.p[i]!;
}
/** 눈높이 h에서 b의 가슴을 겨눈 것 */
export function sight(a: { x: number; y?: number; z: number }, h: number, b: { x: number; y?: number; z: number }, chest = tall(false) * 0.6): Aim {
  const [dx, dy, dz] = [b.x - a.x, (b.y ?? 0) + chest - (a.y ?? 0) - h, b.z - a.z];
  const l = Math.hypot(dx, dy, dz);
  return { x: a.x, y: a.y ?? 0, z: a.z, dx: dx / l, dy: dy / l, dz: dz / l };
}
/** 포탑을 그쪽으로 돌려 놓고 주포의 조준을 만든다 */
export function lay(t: Tank, p: Player, b: { x: number; y?: number; z: number }, h = 1): Aim {
  const a = sight(t, TANK.eye, b, h);
  t.tur = p.yaw = yawTo(a.dx, a.dz);
  return a;
}
export const gapOf = (a: { x: number; z: number }, b: { x: number; z: number }): number => Math.hypot(a.x - b.x, a.z - b.z);
export const turned = (a: number, b: number): number => Math.abs(wrapAngle(a - b));
/** 병사 하나만 남기고 그 자리에 세운다 */
export function lone(s: Seat, id: string, x: number, z: number, y = 0): Bot {
  const b = s.room.bots!.find((q) => q.id === id)!;
  s.room.bots = [b];
  return Object.assign(b, { x, y, z, state: 'go', target: null });
}
