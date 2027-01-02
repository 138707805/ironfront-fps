import { clamp, wrapAngle } from '../core/math';
import { ARCS, CAMP, isAct, isBlows, isMark, isWorld, leadOf, openerOf, type ArcId, type Camp } from './camp';
import { setCoop } from './coopwar';
import type { CampSnap, ClientMsg } from './protocol';
import { all, cm, findPlayer, RULES, type Out, type Player, type Room } from './roomcore';

/**
 * 실제 캠페인을 함께 깨는 방의 규칙. 전장은 앞장선 사람의 기기에 있고, 여기서는 누가 쓰러졌고 누가 살렸는지,
 * 어느 막의 어느 국면인지, 이겼는지 졌는지만 쥔다. 전장 소식은 꼴과 보낸 사람만 보고 그대로 넘긴다.
 */
const gone = (p: Player, now: number): boolean => !p.alive && now - p.downAt >= CAMP.graceMs;
const fresh = (now: number): NonNullable<Room['run']> => ({ stage: 0, prog: 0, name: '', revives: 0, won: false, heard: now });

/** 캠페인을 켜거나 끈다. 켜면 모두 한편이 되고, 끄면 온 차례대로 두 편으로 갈라진다. 세우는 일은 부른 쪽이 한다. */
export function setCamp(room: Room, pick: { arc: ArcId; act: number } | null, now: number): void {
  setCoop(room, null, now);
  delete room.camp;
  delete room.run;
  for (const p of room.players) for (const k of ['revives', 'v'] as const) delete p[k];
  if (!pick) return;
  for (const p of room.players) Object.assign(p, { team: 0, revives: 0 });
  Object.assign(room, { camp: { ...pick, done: [] } satisfies Camp, run: fresh(now), map: room.map ?? 'yard', roundSec: CAMP.timeSec });
}
/** 막이 시작되거나 다음 막으로 넘어간다 */
export function resetCamp(room: Room, now: number): void {
  const { revives } = room.run!;
  room.run = { ...fresh(now), revives };
  room.camp!.lead = openerOf(room.players, room.camp)?.id;
  // 여기서 쌓는 점수는 함께 끝낸 막의 수다
  room.scores = [room.camp!.done.length, 0];
  room.roundEnd = now + CAMP.timeSec * 1000;
  for (const p of room.players) Object.assign(p, { alive: true, hp: RULES.hp, v: false });
}
/** 모두를 일으킨다. 국면이 바뀌면 때를 놓친 사람도 돌아온다. */
function rally(room: Room): Out[] {
  return room.players.filter((p) => !p.alive).map((p) => raise(p, ''));
}
function raise(p: Player, by: string): Out {
  Object.assign(p, { alive: true, hp: CAMP.hp });
  return all({ t: 'revived', id: p.id, by, hp: p.hp, x: cm(p.x), z: cm(p.z) });
}
export function endCamp(room: Room, win: boolean): Out[] {
  const { camp, run } = room;
  run!.won = win;
  if (win && !camp!.done.includes(camp!.act)) camp!.done.push(camp!.act);
  room.scores = [camp!.done.length, 0];
  room.phase = 'ended';
  return [all({ t: 'end', scores: [...room.scores], winner: win ? 0 : 1 })];
}
/** 한 박자: 앞장선 사람이 조용하면 전장을 다음 사람에게 넘기고, 아무도 서 있지 않거나 때가 지났으면 진다 */
export function campTick(room: Room, now: number): { out: Out[]; moved: boolean } {
  const { camp, run } = room;
  const lead = leadOf(room.players, camp);
  // 막을 여는 동안에는 첫 소식 뒤에도 그림을 굽느라 한참 멎는다
  const young = now < room.roundEnd - CAMP.timeSec * 1000 + CAMP.loadMs;
  const quiet = now - run!.heard > (run!.name && !young ? CAMP.hushMs : CAMP.loadMs);
  const heir = lead?.id !== camp!.lead ? lead : quiet ? room.players.find((p) => p.connected && p !== lead) : undefined;
  if (heir) Object.assign(camp!, { lead: heir.id });
  if (heir || quiet) run!.heard = now;
  const moved = !!heir;
  const here = room.players.filter((p) => p.connected);
  const lost = (here.length > 0 && !here.some((p) => p.alive)) || now >= room.roundEnd;
  return { out: lost ? endCamp(room, false) : [], moved };
}
/** 내 전장에서의 자리와 체력. 막마다 땅이 달라 꼴과 크기만 본다. */
export function campState(p: Player, m: Extract<ClientMsg, { t: 'state' }>): void {
  const far = (v: number): number => clamp(v, -CAMP.reach, CAMP.reach);
  Object.assign(p, { x: far(m.x), y: far(m.y ?? 0), z: far(m.z), yaw: wrapAngle(m.yaw), pitch: clamp(m.pitch, -1.5, 1.5), c: !!m.c, a: !!m.a, s: !!m.s, v: !!m.v });
  if (p.alive) p.hp = clamp(Math.round(m.life ?? p.hp), 1, RULES.hp);
}
export function fall(p: Player, now: number): Out[] {
  Object.assign(p, { alive: false, hp: 0, downAt: now, deaths: p.deaths + 1 });
  return [all({ t: 'down', id: p.id, by: '' })];
}
/** 곁의 동료를 일으킨다. 포탑이나 조종석에 앉은 막에서는 저마다 떨어져 있으므로 거리를 보지 않는다. */
export function campRevive(room: Room, p: Player, to: string, now: number): Out[] {
  const q = findPlayer(room, to);
  if (!q || q.alive || gone(q, now)) return [];
  if (!p.v && !q.v && Math.hypot(p.x - q.x, (p.y ?? 0) - (q.y ?? 0), p.z - q.z) > CAMP.range) return [];
  room.run!.revives++;
  p.revives = (p.revives ?? 0) + 1;
  p.score++;
  return [raise(q, p.id)];
}
/** 앞장선 사람의 전장을 나머지에게 넘긴다. 막이나 국면이 앞으로 나아갔으면 방의 것도 옮긴다. */
export function campWorld(room: Room, p: Player, m: Extract<ClientMsg, { t: 'world' }>, now: number): { out: Out[]; moved: boolean } {
  const { camp, run } = room;
  if (leadOf(room.players, camp) !== p || (m.act !== camp!.act && m.act !== camp!.act + 1) || !isAct(camp!.arc, m.act)) return { out: [], moved: false };
  const out: Out[] = [];
  const moved = m.act > camp!.act;
  if (moved) {
    // 카드 없이 이어지는 막(함포 → 상륙 → 대공포)이다
    if (!camp!.done.includes(camp!.act)) camp!.done.push(camp!.act);
    camp!.act = m.act;
    out.push(...rally(room));
    resetCamp(room, now);
  } else if (m.stage > run!.stage) out.push(...rally(room));
  Object.assign(room.run!, { stage: Math.max(moved ? 0 : run!.stage, m.stage), prog: clamp(Math.round(m.prog), 0, 100), name: m.name, heard: now });
  out.push({ to: 'others', msg: { ...m, by: p.id } });
  return { out, moved };
}
/** 끝난 뒤의 다음 차례: 이겼으면 다음 막, 졌으면 같은 막. 마지막 막을 이겼으면 false. */
export function campNext(room: Room): boolean {
  const { camp, run } = room;
  if (!run!.won) return true;
  if (camp!.act >= ARCS[camp!.arc]) return false;
  camp!.act++;
  return true;
}
export function campSnap(room: Room, now: number): { camp: CampSnap } {
  const { stage, prog, name, revives } = room.run!;
  const who = (f: (p: Player) => boolean): string[] => room.players.filter(f).map((p) => p.id);
  return { camp: { stage, prog, name, revives, revive: who((p) => !p.alive && !gone(p, now)), gone: who((p) => gone(p, now)) } };
}
/** 캠페인 방의 글. 하나라도 어긋나면 null. */
export function validateCamp(m: Record<string, unknown>): ClientMsg | null {
  switch (m.t) {
    case 'camp':
      return m.arc === 'none' ? { t: 'camp', arc: 'none', act: 0 } : typeof m.arc === 'string' && Object.hasOwn(ARCS, m.arc) && isAct(m.arc as ArcId, m.act) ? { t: 'camp', arc: m.arc as ArcId, act: m.act } : null;
    case 'world':
      return isMark(m) && isWorld(m.w) ? { t: 'world', act: m.act as number, stage: m.stage as number, prog: m.prog as number, name: m.name as string, w: m.w } : null;
    case 'foe':
      return isBlows(m.hits) ? { t: 'foe', hits: m.hits } : null;
    case 'verdict':
      return typeof m.win === 'boolean' ? { t: 'verdict', win: m.win } : null;
    default:
      return null;
  }
}
