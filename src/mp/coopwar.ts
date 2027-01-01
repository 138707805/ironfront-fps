import { clamp, mulberry32 } from '../core/math';
import { groundUnder, PHYS } from '../core/physics';
import { CHIEF_ID, COOP, COOPS, reach, REVIVE, STAGES, type CoopId, type CoopStage } from './coop';
import { buried } from './maps2';
import type { GoalInfo } from './protocol';
import { freshTrack, remember } from './referee';
import { all, cm, findPlayer, RULES, type Out, type Player, type Room } from './roomcore';
import { makeBot, plant } from './squad';
import { makeTank, shoved, TANK } from './tank';
import { crown, fieldOf, fight, holders, planOf, setOp, warSnap } from './war';

/**
 * 협동 캠페인의 방 규칙: 단계, 부활, 승패. roomcore가 room.coop이 있는 방에서만 부른다.
 * 전차와 병사는 war.ts의 솜씨를 그대로 쓰고, 여기서는 언제 무엇이 나오고 무엇으로 끝나는지만 정한다.
 */
const stageOf = (room: Room): CoopStage => planOf(room) as CoopStage;
const gone = (p: Player, now: number): boolean => !p.alive && now - p.downAt >= REVIVE.graceMs;

/** 작전을 켜거나(id) 끈다(null). 켜면 모두 블루가드가 되고, 끄면 온 차례대로 두 편으로 갈라진다. 세우는 일은 부른 쪽이 한다. */
export function setCoop(room: Room, id: CoopId | null, now: number): void {
  setOp(room, null, now);
  if (id) {
    // 자리 번호는 이미 모두 다르다
    for (const p of room.players) p.team = 0;
    Object.assign(room, { coop: id, map: room.map ?? 'yard', roundSec: COOP.timeSec });
    return resetCoop(room, now);
  }
  for (const k of ['coop', 'stage', 'coopRevives'] as const) delete room[k];
  room.roundSec = RULES.roundSec;
  room.players.forEach((p, i) => {
    Object.assign(p, { slot: i, team: i % 2 });
    for (const k of ['revives', 'wrecks'] as const) delete p[k];
  });
}
/** 작전이 처음부터 시작된다 */
export function resetCoop(room: Room, now: number): void {
  const { tanks } = COOPS[room.coop!];
  Object.assign(room, { stage: 0, coopRevives: 0, seed: 1, ticks: 0, tickAt: now, leads: [null, null], bots: [] });
  // 지휘 전차는 마지막 단계에 나온다. 나머지 적 전차는 진영에서 제 단계를 기다린다.
  room.tanks = tanks.slice(0, STAGES).map((s, i) => ({ ...makeTank(s, i, now), auto: !s.team }));
  for (const p of room.players) p.revives = p.wrecks = 0;
  deploy(room, now);
}
/** 지금 단계의 적을 세우고 쓰러진 아군 병사를 다시 불러온다 */
function deploy(room: Room, now: number): void {
  const s = stageOf(room);
  const rng = mulberry32(room.seed! * 1_000_003 + room.ticks!);
  const put = (team: 0 | 1, no: number, at: { x: number; z: number }) => {
    const b = makeBot(team, no);
    plant(s, b, at, now, rng);
    return Object.assign(b, { yaw: COOPS[room.coop!].yaw + (team ? Math.PI : 0) });
  };
  const allies = COOPS[room.coop!].allies.map((at, i) => {
    const b = room.bots!.find((q) => q.id === `b0-${i + 1}` && q.alive);
    return b ? Object.assign(b, { wp: 0 }) : put(0, i + 1, at);
  });
  room.bots = [...allies, ...s.foes.map((f) => put(1, f.no, f))];
  const chief = room.bots.find((b) => b.id === CHIEF_ID);
  if (chief) chief.hp = COOP.chiefHp;
  Object.assign(room, { hold: 0, orders: [...s.orders] });
  for (const i of s.hulls) {
    if (!room.tanks![i]) room.tanks!.push({ ...makeTank(s.tanks[i]!, i, now), hp: COOP.bossHp });
    Object.assign(room.tanks![i]!, { auto: true, driveAt: now - TANK.crewWaitMs + COOP.rollMs });
  }
}
/** 지금 단계가 찬 정도 0..1 */
function done(room: Room): number {
  const s = stageOf(room);
  const share = (list: readonly { alive: boolean }[]): number => list.filter((v) => !v.alive).length / list.length;
  if (s.kind === 'hold') return room.hold! / s.holdSec;
  if (s.kind === 'wave') return share(room.bots!.filter((b) => b.team));
  if (s.kind === 'tanks') return share(s.hulls.map((i) => room.tanks![i]!));
  const [hp, full] = s.hulls.length ? [room.tanks![s.hulls[0]!]!.hp, COOP.bossHp] : [room.bots!.find((b) => b.id === CHIEF_ID)!.hp, COOP.chiefHp];
  return 1 - hp / full;
}
/** 협동 작전의 한 박자: 싸움, 단계, 승패의 차례다 */
export function coopTick(room: Room, now: number): Out[] {
  const [out, dt] = fight(room, now);
  const s = stageOf(room);
  if (s.kind === 'hold') {
    const [own, foe] = holders(room, s.zone);
    room.hold = clamp(room.hold! + (own ? (foe ? 0 : dt) : -dt / 2), 0, s.holdSec);
  }
  if (done(room) >= 1) {
    if (room.stage === STAGES - 1) return [...out, ...crown(room, 0)];
    room.stage!++;
    deploy(room, now);
    out.push(all({ t: 'coopstage', stage: room.stage!, name: stageOf(room).name, total: STAGES }));
  }
  const wiped = room.players.some((p) => p.connected) && !room.players.some((p) => p.alive);
  return wiped || now >= room.roundEnd ? [...out, ...crown(room, 1)] : out;
}
/** 쓰러진 동료를 살린다. 쓰러진 자리에서 일어나고, 총과 탄약은 들고 있던 그대로다. */
export function revive(room: Room, p: Player, to: string, now: number): Out[] {
  const q = findPlayer(room, to);
  if (p.tank || !q || q.alive || q.team !== p.team || gone(q, now) || reach(p, q) > REVIVE.range) return [];
  const { solids } = fieldOf(room);
  // 그 위에 전차가 서 있으면 옆으로 비켜 일어난다
  for (const t of room.tanks!) {
    const at = t.alive ? shoved(t, q, PHYS.radius) : null;
    if (at && !buried(solids, at.x, q.y!, at.z)) Object.assign(q, at);
  }
  Object.assign(q, { alive: true, hp: REVIVE.hp, c: false, a: false, s: false, y: groundUnder(q.x, q.z, q.y! + PHYS.step, solids), track: freshTrack(now) });
  q.track!.base = q.y!;
  remember(q.track!, { x: q.x, y: q.y!, z: q.z }, PHYS.height, now);
  room.coopRevives!++;
  p.revives!++;
  p.score++;
  return [all({ t: 'revived', id: q.id, by: p.id, hp: q.hp, x: cm(q.x), z: cm(q.z) })];
}
/** 전술 모드의 칸에 단계와 부활을 덧붙인다 */
export function coopSnap(room: Room, now: number): ReturnType<typeof warSnap> {
  const snap = warSnap(room);
  const who = (f: (p: Player) => boolean): number[] => room.players.flatMap((p, i) => (f(p) ? [i] : []));
  const more: Partial<GoalInfo> = { stage: room.stage!, name: stageOf(room).name, prog: Math.floor(done(room) * 100), revives: room.coopRevives!, revive: who((p) => !p.alive && !gone(p, now)), gone: who((p) => gone(p, now)) };
  return { ...snap, obj: { ...snap.obj, ...more } };
}
