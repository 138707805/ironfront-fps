import { mulberry32 } from '../src/core/math';
import { GUN_IDS } from '../src/mp/loadout';
import type { MapId } from '../src/mp/maps2';
import type { ClientMsg } from '../src/mp/protocol';
import { buildSnap, endRound, startRound, tickRound, validateMsg, type Out } from '../src/mp/roomcore';
import { aimOf, OPEN, place, seat, T0 } from './v250-room';

/**
 * 맵 없는 방이나 맵만 고른 방의 90초를 정해진 대본으로 돌려, 서버가 낸 모든 글자를 모은다.
 * v0.25.0의 코드에서 얻은 것과 한 글자도 다르지 않아야 한다. 사람마다 다른 id와 열쇠만 자리 이름으로 바꾼다.
 */
export function replay(map: MapId | null): string {
  const s = seat(4, map);
  const rng = mulberry32(77);
  const lines: string[] = [];
  const note = (out: Out[]): void => void (out.length && lines.push(JSON.stringify(out)));
  const say = (i: number, m: ClientMsg, now: number): void => {
    const got = validateMsg(JSON.stringify(m));
    lines.push(JSON.stringify(got));
    if (got) note(s.say(i, got, now));
  };
  say(1, { t: 'start' }, T0 - 4000);
  for (let now = T0 - 3900; now < T0; now += 100) note(tickRound(s.room, now));
  note(startRound(s.room, T0));
  if (map) s.p.forEach((p, i) => place(p, { x: OPEN[map][i & 1]!.x + (i >> 1), z: OPEN[map][i & 1]!.z + (i >> 1) }, T0));
  for (let n = 1; n <= 900; n++) {
    const now = T0 + n * 100;
    const i = Math.floor(rng() * 4);
    const [p, q] = [s.p[i]!, s.p[(i + 1 + 2 * Math.floor(rng() * 2)) % 4]!];
    const k = rng();
    if (!map) say(i, k < 0.5 ? { t: 'state', x: p.x + rng() - 0.5, z: p.z + rng() - 0.5, yaw: rng() * 6 - 3, pitch: 0 } : k < 0.9 ? { t: 'hit', to: q.id, dmg: 34 } : { t: 'fire', dx: 1, dy: 0, dz: 0 }, now);
    else if (k < 0.45) say(i, { t: 'strike', ...aimOf(p, q), hits: [[q.id, +(rng() < 0.2), 1]] }, now);
    else if (k < 0.75) say(i, { t: 'state', x: p.x + (rng() - 0.5) * 0.4, y: p.y, z: p.z + (rng() - 0.5) * 0.4, yaw: rng() * 6 - 3, pitch: 0, ...(rng() < 0.3 && { c: true }) } as ClientMsg, now);
    else if (k < 0.82) say(i, { t: 'throw', ...aimOf(p, q) }, now);
    else if (k < 0.9) say(i, { t: 'reload' }, now);
    else if (k < 0.96) say(i, { t: 'gear', w: GUN_IDS[Math.floor(rng() * 5)]! }, now);
    else say(i, { t: 'ping', c: now }, now);
    for (const r of s.room.players) r.lastSeen = now;
    note(tickRound(s.room, now));
    if (s.room.phase === 'playing') lines.push(JSON.stringify(buildSnap(s.room, now)));
  }
  note(endRound(s.room));
  s.p.forEach((_, i) => say(i, { t: 'again' }, T0 + 91_000));
  for (let now = T0 + 91_000; now < T0 + 96_000; now += 100) {
    for (const r of s.room.players) r.lastSeen = now;
    note(tickRound(s.room, now));
  }
  say(3, { t: 'leave' }, T0 + 96_000);
  lines.push(JSON.stringify(s.room));
  return s.p.reduce((all, p, i) => all.replaceAll(p.id, `<${i}>`).replaceAll(p.token, `<열쇠${i}>`), lines.join('\n'));
}
