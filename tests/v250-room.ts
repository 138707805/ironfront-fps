import { mulberry32, type Vec3 } from '../src/core/math';
import type { MapId } from '../src/mp/maps2';
import { tall } from '../src/mp/motion';
import type { Aim, ClientMsg, ServerMsg } from '../src/mp/protocol';
import { freshTrack, remember } from '../src/mp/referee';
import { applyMessage, makeRoom, makeSession, startRound, type Out, type Player, type Room, type Session } from '../src/mp/roomcore';

export const T0 = 1_000_000;
/** 두 맵에서 서로 훤히 보이는 자리 */
export const OPEN: Record<MapId, [{ x: number; z: number }, { x: number; z: number }]> = { yard: [{ x: -4, z: -16 }, { x: 6, z: -16 }], cross: [{ x: -6, z: -4 }, { x: 5, z: -4 }] };

export interface Seat {
  room: Room;
  who: Session[];
  p: Player[];
  say: (i: number, m: ClientMsg, now: number) => Out[];
}
export function seat(n: number, map: MapId | null = 'yard'): Seat {
  const room = makeRoom('ABCD', T0);
  const rng = mulberry32(25);
  const who = Array.from({ length: n }, () => makeSession());
  const say = (i: number, m: ClientMsg, now: number): Out[] => applyMessage(room, who[i]!, now, m, rng);
  who.forEach((_, i) => say(i, { t: 'join', name: `호출-${i}` }, T0));
  if (map) say(0, { t: 'map', map }, T0);
  return { room, who, p: [...room.players], say };
}
/** 그 자리에 바로 세운다 */
export function place(p: Player, at: { x: number; z: number; y?: number }, now: number, crouch = false): void {
  Object.assign(p, { x: at.x, y: at.y ?? 0, z: at.z, c: crouch, track: freshTrack(now) });
  p.track!.base = p.y!;
  remember(p.track!, p as Vec3, tall(crouch), now);
}
/** 0번과 1번이 마주 보는 판. 0·2번이 한편이다. */
export function duel(map: MapId = 'yard', n = 2): Seat {
  const s = seat(n, map);
  startRound(s.room, T0);
  s.p.slice(0, 2).forEach((p, i) => place(p, OPEN[map][i]!, T0));
  return s;
}
/** a의 눈에서 b의 가슴을 겨눈 것 */
export function aimOf(a: Player, b: { x: number; y?: number; z: number; c?: boolean }, k = 0.6): Aim {
  const eye = a.y! + tall(!!a.c) - 0.18;
  const [dx, dy, dz] = [b.x - a.x, (b.y ?? 0) + tall(!!b.c) * k - eye, b.z - a.z];
  const l = Math.hypot(dx, dy, dz);
  return { x: a.x, y: a.y!, z: a.z, ...(a.c && { c: true }), dx: dx / l, dy: dy / l, dz: dz / l };
}
export const strike = (a: Player, b: Player, head = 0, body = 1): ClientMsg => ({ t: 'strike', ...aimOf(a, b), hits: [[b.id, head, body]] });
export const msgs = <K extends ServerMsg['t']>(out: Out[], t: K): Extract<ServerMsg, { t: K }>[] => out.flatMap((o) => (o.msg?.t === t ? [o.msg as Extract<ServerMsg, { t: K }>] : []));
