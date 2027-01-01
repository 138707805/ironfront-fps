import { mulberry32 } from '../src/core/math';
import type { OpId } from '../src/mp/ops';
import type { ClientMsg } from '../src/mp/protocol';
import { buildSnap, startRound, tickRound, validateMsg, type Out } from '../src/mp/roomcore';
import { ORDERS } from '../src/mp/squad';
import { aimOf, seat, T0 } from './v250-room';

/**
 * 전술 모드 방의 120초를 정해진 대본으로 돌려 서버가 낸 모든 글자를 모은다.
 * v0.26.0의 코드에서 얻은 것과 한 글자도 다르지 않아야 한다. 사람마다 다른 id와 열쇠만 자리 이름으로 바꾼다.
 */
export function replayOp(op: OpId): string {
  const s = seat(4);
  const rng = mulberry32(91);
  const lines: string[] = [];
  const note = (out: Out[]): void => void (out.length && lines.push(JSON.stringify(out)));
  const say = (i: number, m: ClientMsg, now: number): void => {
    const got = validateMsg(JSON.stringify(m));
    lines.push(JSON.stringify(got));
    if (got) note(s.say(i, got, now));
  };
  say(0, { t: 'op', op }, T0);
  note(startRound(s.room, T0));
  for (let n = 1; n <= 1200 && s.room.phase === 'playing'; n++) {
    const now = T0 + n * 100;
    const i = Math.floor(rng() * 4);
    const p = s.p[i]!;
    const k = rng();
    const foe = s.room.bots!.find((b) => b.alive && b.team !== p.team && b.state !== 'drop');
    const tank = s.room.tanks!.find((t) => t.alive && t.team === p.team && !t.rider);
    if (k < 0.3) say(i, { t: 'state', x: p.x + (rng() - 0.5) * 0.4, y: p.y, z: p.z + (rng() - 0.5) * 0.4, yaw: rng() * 6 - 3, pitch: 0 }, now);
    else if (k < 0.55 && foe) say(i, { t: 'strike', ...aimOf(p, foe), hits: [[foe.id, +(rng() < 0.3), 1]] }, now);
    else if (k < 0.6 && tank) {
      Object.assign(p, { x: tank.x + 2, z: tank.z + 1 });
      say(i, { t: 'board', tank: tank.id }, now);
    } else if (k < 0.72) say(i, { t: 'drive', f: rng() * 2 - 0.4, r: rng() * 2 - 1 }, now);
    else if (k < 0.8 && foe) say(i, { t: 'cannon', ...aimOf(p, foe) }, now);
    else if (k < 0.85 && foe) say(i, { t: 'rocket', ...aimOf(p, foe) }, now);
    else if (k < 0.9 && foe) say(i, { t: 'throw', ...aimOf(p, foe) }, now);
    else if (k < 0.94) say(i, { t: 'order', order: ORDERS[Math.floor(rng() * 3)]! }, now);
    else if (k < 0.95) say(i, { t: 'board', tank: null }, now);
    for (const r of s.room.players) r.lastSeen = now;
    note(tickRound(s.room, now));
    if (s.room.phase === 'playing') lines.push(JSON.stringify(buildSnap(s.room, now)));
  }
  say(1, { t: 'again' }, T0 + 200_000);
  say(0, { t: 'op', op: 'none' }, T0 + 200_000);
  lines.push(JSON.stringify(s.room));
  return s.p.reduce((all, p, i) => all.replaceAll(p.id, `<${i}>`).replaceAll(p.token, `<열쇠${i}>`), lines.join('\n'));
}
