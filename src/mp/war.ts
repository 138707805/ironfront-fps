import { blastAt, blastDamage, type Blast } from '../core/explosion';
import { raySoldier } from '../core/hit';
import { clamp, mulberry32, wrapAngle, yawTo, type Rng, type Vec3 } from '../core/math';
import { PHYS } from '../core/physics';
import { blocked, rayWorld } from '../core/solids';
import { COOP, COOPS } from './coop';
import type { Gun } from './loadout';
import { MAPS } from './maps2';
import { eyeAt, tall } from './motion';
import { ATTACK, GUARD, OPS, OP_BONUS, ROCKET, ROCKET_BLAST, type Field, type Op, type OpId, type WarCause, type Zone } from './ops';
import type { Aim, BotRow, ClientMsg, GoalInfo, TankRow, TeamNo } from './protocol';
import { checkAim, freshTrack, remember, strikeDamage } from './referee';
import { all, cm, endRound, findPlayer, moveTo, mrad, RULES, wound, type Out, type Player, type Room } from './roomcore';
import { aimIn, beyondIn, BOT, chestOf, descend, firstOrders, gunEye, makeBots, marchIn, navFor, nudgeIn, ORDERS, pickIn, raise, standAt, type Bot, type Lead, type Mark, type Order } from './squad';
import { detour, drive, fits, floorAt, hullGap, makeTank, rayTank, SHELL_BLAST, shoved, stepOff, swing, TANK, type Tank } from './tank';

/**
 * 전술 모드의 방 규칙: 전차, AI 분대, 로켓, 거점. roomcore가 room.op이 있는 방에서만 부른다.
 * 전차와 분대의 솜씨는 협동 캠페인(room.coop)도 함께 쓴다. 단계와 부활은 coopwar.ts에 있다.
 * 상태는 모두 room 안의 평범한 값이라 그대로 저장되고, 난수는 씨앗과 틱 번호에서만 나온다.
 */
/** 점수를 받을 사람이나 병사나 승무원 */
type Hitman = Pick<Player, 'id' | 'team' | 'kills' | 'score'>;
const crew = ({ id, team }: { id: string; team: TeamNo }): Hitman => ({ id, team, kills: 0, score: 0 });
/** 지금 방의 전장. 협동 작전이나 전술 모드면 그것의 전장, 아니면 방장이 고른 맵이다. */
export const fieldOf = (room: Pick<Room, 'op' | 'map' | 'coop'>): Field => (room.coop ? COOPS[room.coop].field : room.op ? OPS[room.op].field : MAPS[room.map!]);
/** 지금 방의 임무 표: 협동 작전이면 지금 단계, 아니면 고른 전술 모드 */
export const planOf = (room: Pick<Room, 'op' | 'coop' | 'stage'>): Op => (room.coop ? COOPS[room.coop].stages[room.stage ?? 0]! : OPS[room.op!]);
const body = (p: Player): Vec3 & { height: number } => ({ x: p.x, y: p.y!, z: p.z, height: tall(p.c!) });
const tankOf = (room: Room, p: Player): Tank | undefined => room.tanks!.find((t) => t.id === p.tank && t.rider === p.id);

/** 모드를 켜거나(op) 끈다(null). 끄면 v0.25.0의 맵 방과 똑같은 꼴로 돌아간다. */
export function setOp(room: Room, op: OpId | null, now: number): void {
  if (op) {
    room.op = op;
    room.map ??= 'yard';
    return resetWar(room, now);
  }
  for (const k of ['op', 'tanks', 'bots', 'orders', 'leads', 'seed', 'ticks', 'tickAt', 'hold', 'troops'] as const) delete room[k];
  for (const p of room.players) for (const k of ['rockets', 'rocketAt', 'tank'] as const) delete p[k];
}
/** 판이 새로 시작된다: 전차와 병사를 세우고 명령과 거점을 처음으로 돌린다 */
export function resetWar(room: Room, now: number): void {
  const op = OPS[room.op!];
  Object.assign(room, { seed: 1, ticks: 0, tickAt: now, hold: 0, orders: firstOrders(op), leads: [null, null] });
  room.tanks = op.tanks.map((s, i) => makeTank(s, i, now));
  room.bots = makeBots(room.op!, now, mulberry32(room.seed!));
  if (op.troops) room.troops = op.troops - BOT.count;
  else delete room.troops;
}
/** 스폰에 서는 사람에게 로켓을 채우고 전차에서 내린 것으로 한다 */
export function rearm(p: Player): void {
  Object.assign(p, { rockets: ROCKET.count, rocketAt: 0 });
  delete p.tank;
}

/* ---------- 피해 ---------- */
function score(room: Room, a: Hitman, n: number): void {
  a.score += n;
  room.scores[a.team] += n;
}
/** 협동 작전의 아군 병사와 승무원은 거들기만 한다. 이기고 지는 일은 사람의 몫이다. */
const aided = (room: Room, a: Hitman, dmg: number): number => (room.coop && a.team === 0 && !findPlayer(room, a.id) ? Math.ceil(dmg * COOP.aid) : dmg);
/** 병사의 체력을 깎는다. 사람이 맞혔을 때만 맞힌 표시를 보낸다. */
function hurtBot(room: Room, a: Hitman, b: Bot, dmg: number, now: number, how: { w: WarCause; hs?: true }): Out[] {
  b.hp = Math.max(0, b.hp - aided(room, a, dmg));
  const out = findPlayer(room, a.id) ? [all({ t: 'hit', by: a.id, to: b.id, dmg, hp: b.hp, ...how })] : [];
  if (b.hp > 0) return out;
  Object.assign(b, { alive: false, downAt: now, state: 'down', target: null });
  a.kills++;
  score(room, a, 1);
  return [...out, all({ t: 'botdown', id: b.id, by: a.id, ...how })];
}
function hurtTank(room: Room, a: Hitman, t: Tank, raw: number, now: number, w: WarCause): Out[] {
  const dmg = aided(room, a, raw);
  t.hp = Math.max(0, t.hp - dmg);
  const out = [all({ t: 'tankhit', tank: t.id, dmg, hp: t.hp, by: a.id })];
  if (t.hp > 0) return out;
  const p = findPlayer(room, t.rider);
  Object.assign(t, { alive: false, downAt: now, rider: null, v: 0, f: 0, r: 0 });
  score(room, a, TANK.score);
  if (room.coop && 'wrecks' in a) (a as Player).wrecks!++;
  out.push(all({ t: 'tankdown', tank: t.id, by: a.id }));
  if (!p?.alive) return out;
  delete p.tank;
  return [...out, ...wound(room, a, p, p.hp, now, { w })];
}
/** 터진 것 하나: 사람, 병사, 전차를 모두 본다. 쏜 쪽과 그 편은 다치지 않는다. */
interface Burst {
  w: WarCause;
  blast: Blast;
  /** 바로 맞은 것과 그 피해 */
  hit?: { id: string; dmg: number };
  /** 전차 곁에서 터졌을 때의 피해. 없으면 사람과 같은 식으로 준다. */
  hull?: number;
}
function burst(room: Room, a: Hitman, at: Vec3, { w, blast, hit, hull }: Burst, now: number): Out[] {
  const { solids } = fieldOf(room);
  const out: Out[] = [];
  const dmgTo = (id: string, b: Vec3 & { height: number }): number => Math.round(hit?.id === id ? hit.dmg : blastAt(at, b, solids, blast));
  for (const p of room.players) {
    if (!p.alive || p.team === a.team || p.tank) continue;
    const dmg = Math.min(RULES.hp, dmgTo(p.id, body(p)));
    if (dmg > 0) out.push(...wound(room, a, p, dmg, now, { w }));
  }
  for (const b of room.bots!) {
    if (!b.alive || b.team === a.team) continue;
    const dmg = Math.min(BOT.hp, dmgTo(b.id, { ...b, height: BOT.height }));
    if (dmg > 0) out.push(...hurtBot(room, a, b, dmg, now, { w }));
  }
  for (const t of room.tanks!) {
    if (!t.alive || t.team === a.team) continue;
    const y = floorAt(fieldOf(room), t.x, t.z);
    const gap = hullGap(t, y, at);
    const near = gap < blast.radius && (gap === 0 || !blocked(at, { x: t.x, y: y + 1.2, z: t.z }, solids));
    const dmg = Math.round(hit?.id === t.id ? hit.dmg : !near ? 0 : hull ? (gap <= blast.radius / 2 ? hull : 0) : blastDamage(gap, false, blast));
    if (dmg > 0) out.push(...hurtTank(room, a, t, dmg, now, w));
  }
  return out;
}
const boomAt = (room: Room, at: Vec3): Out => all({ t: 'boom', id: (room.nadeNo = (room.nadeNo ?? 0) + 1), x: cm(at.x), y: cm(at.y), z: cm(at.z) });
/** 때가 된 수류탄. 전차에는 모드마다 정한 큰 피해를 준다. */
export const nadeBurst = (room: Room, a: Player | undefined, n: Vec3, blast: Blast, now: number): Out[] => (a && room.phase === 'playing' ? burst(room, a, n, { w: 'nade', blast, hull: planOf(room).nade }, now) : []);

/* ---------- 쏘기 ---------- */
/** 산 전차가 a와 b 사이를 가리는지. own은 셈하지 않는다. */
function screened(room: Room, a: Vec3, b: Vec3, own?: string): boolean {
  const [dx, dy, dz] = [b.x - a.x, b.y - a.y, b.z - a.z];
  const l = Math.hypot(dx, dy, dz);
  return l > 0.1 && room.tanks!.some((t) => t.alive && t.id !== own && rayTank(a, { x: dx / l, y: dy / l, z: dz / l }, t, floorAt(fieldOf(room), t.x, t.z), l) !== null);
}
/** 곧게 나가는 포탄이나 로켓이 처음 닿는 곳과 거기 있던 것. 같은 편은 지나치지 않고 막는다. */
function ray(room: Room, o: Vec3, d: Vec3, range: number, self: { id: string; tank?: string }): { at: Vec3; id: string | null; kind: 'tank' | 'body' | null } {
  const field = fieldOf(room);
  let t = rayWorld(o, d, range, field.solids)?.t ?? range;
  let [id, kind]: [string | null, 'tank' | 'body' | null] = [null, null];
  for (const k of room.tanks!) {
    const h = k.alive && k.id !== self.tank ? rayTank(o, d, k, floorAt(field, k.x, k.z), t) : null;
    if (h !== null) [t, id, kind] = [h, k.id, 'tank'];
  }
  for (const b of [...room.players.filter((p) => p.alive && !p.tank).map((p) => ({ id: p.id, ...body(p) })), ...room.bots!.filter((b) => b.alive).map((b) => ({ id: b.id, x: b.x, y: b.y, z: b.z, height: BOT.height }))]) {
    const h = b.id === self.id ? null : raySoldier(o, d, b, t);
    if (h) [t, id, kind] = [h.t, b.id, 'body'];
  }
  // 벽에 파묻혀 터지지 않게 조금 앞에서 멈춘다
  const s = Math.max(0, t - 0.08);
  return { at: { x: o.x + d.x * s, y: o.y + d.y * s, z: o.z + d.z * s }, id, kind };
}
/** 주포 한 발. 포탑이 보는 쪽으로 나가고, 위아래만 겨눈 대로다. */
function cannon(room: Room, t: Tank, a: Hitman, pitch: number, now: number): Out[] {
  t.shotAt = now;
  const p = clamp(pitch, -0.5, 0.5);
  const d = { x: -Math.sin(t.tur) * Math.cos(p), y: Math.sin(p), z: -Math.cos(t.tur) * Math.cos(p) };
  const hit = ray(room, { x: t.x, y: floorAt(fieldOf(room), t.x, t.z) + TANK.eye, z: t.z }, d, TANK.range, { id: a.id, tank: t.id });
  return [all({ t: 'shell', tank: t.id, x: cm(hit.at.x), y: cm(hit.at.y), z: cm(hit.at.z) }), boomAt(room, hit.at), ...burst(room, a, hit.at, { w: 'cannon', blast: SHELL_BLAST, ...(hit.id && { hit: { id: hit.id, dmg: hit.kind === 'tank' ? TANK.shell : TANK.body } }) }, now)];
}
/** 시점이 포탑보다 이만큼 앞서 있어도 겨눈 쪽으로 나간다. 소식 한 번 사이에 도는 각이다. */
const LEAD = 0.14;
export function fireCannon(room: Room, p: Player, m: Aim, now: number): Out[] {
  const t = tankOf(room, p);
  if (!t || now - t.shotAt < TANK.gapMs - RULES.snapMs) return [];
  p.yaw = yawTo(m.dx, m.dz);
  if (Math.abs(wrapAngle(p.yaw - t.tur)) < LEAD) t.tur = p.yaw;
  return cannon(room, t, p, Math.asin(clamp(m.dy, -1, 1)), now);
}
export function fireRocket(room: Room, p: Player, m: Aim, now: number): Out[] {
  if (p.tank) return [];
  const off = moveTo(room, p, m, now);
  if (off.length || !p.rockets || now < p.rocketAt! - RULES.snapMs) return off;
  p.rockets--;
  p.rocketAt = Math.max(p.rocketAt!, now) + ROCKET.gapMs;
  const hit = ray(room, eyeAt(body(p)), { x: m.dx, y: m.dy, z: m.dz }, ROCKET.range, p);
  return [all({ t: 'rocket', by: p.id, x: cm(hit.at.x), y: cm(hit.at.y), z: cm(hit.at.z) }), boomAt(room, hit.at), ...burst(room, p, hit.at, { w: 'rocket', blast: ROCKET_BLAST, ...(hit.id && { hit: { id: hit.id, dmg: hit.kind === 'tank' ? ROCKET.tank : ROCKET.body } }) }, now)];
}
/** 사람이 병사를 맞혔다는 말. 겨눈 선과 벽과 전차를 보고 피해를 셈한다. */
export function strikeBot(room: Room, p: Player, id: string, m: Vec3, eye: Vec3, g: Gun, head: number, hits: number, now: number): Out[] {
  const b = room.bots!.find((q) => q.id === id);
  if (!b?.alive || b.team === p.team || screened(room, eye, chestOf(b))) return [];
  const dist = checkAim(fieldOf(room), eye, m, g, [[now, b.x, b.y, b.z, BOT.height]], now);
  return dist === null ? [] : hurtBot(room, p, b, strikeDamage(g, dist, head, hits), now, { w: g.key, ...(head > 0 && { hs: true as const }) });
}
/** 전차 안에 있거나 전차에 가린 사람은 총에 맞지 않는다 */
export const covered = (room: Room, eye: Vec3, b: Player): boolean => !!b.tank || screened(room, eye, chestOf(b));

/* ---------- 타고 내리기 ---------- */
export function board(room: Room, p: Player, id: string | null, now: number): Out[] {
  if (id === null) return alight(room, p, now);
  const t = room.tanks!.find((q) => q.id === id);
  if (p.tank || !t?.alive || t.team !== p.team || t.rider || Math.hypot(t.x - p.x, t.z - p.z) > TANK.board) return [];
  Object.assign(t, { rider: p.id, auto: false, f: 0, r: 0 });
  Object.assign(p, { tank: t.id, c: false, a: false, s: false });
  ride(room, t, p);
  return [];
}
function alight(room: Room, p: Player, now: number): Out[] {
  const t = tankOf(room, p);
  delete p.tank;
  if (!t) return [];
  Object.assign(t, { rider: null, f: 0, r: 0, v: 0 });
  Object.assign(p, stepOff(fieldOf(room), t, room.tanks!), { track: freshTrack(now) });
  p.track!.base = p.y!;
  remember(p.track!, { x: p.x, y: p.y!, z: p.z }, PHYS.height, now);
  return [{ to: 'me', msg: { t: 'fix', x: p.x, y: p.y!, z: p.z } }];
}
const ride = (room: Room, t: Tank, p: Player): void => void Object.assign(p, { x: t.x, y: floorAt(fieldOf(room), t.x, t.z), z: t.z });
export function steer(room: Room, p: Player, m: Extract<ClientMsg, { t: 'drive' }>, now: number): Out[] {
  const t = tankOf(room, p);
  if (t) Object.assign(t, { f: m.f, r: m.r, driveAt: now });
  return [];
}
export function command(room: Room, p: Player, order: Order): Out[] {
  if (room.phase !== 'playing' || (room.orders![p.team] === order && room.leads![p.team] === p.id)) return [];
  room.orders![p.team] = order;
  room.leads![p.team] = p.id;
  for (const b of room.bots!) if (b.team === p.team) b.wp = 0;
  return [all({ t: 'order', team: p.team, by: p.id, order })];
}

/* ---------- 100ms마다 ---------- */
/** 전술 모드의 한 박자: 전차, 분대, 거점의 차례다 */
export function warTick(room: Room, now: number): Out[] {
  const [out, dt] = fight(room, now);
  return [...out, ...goalTick(room, dt)];
}
/** 전차와 분대가 한 박자 싸운다. 지나간 초도 돌려준다. */
export function fight(room: Room, now: number): [out: Out[], dt: number] {
  const dt = clamp(now - room.tickAt!, 0, 250) / 1000;
  const n = ++room.ticks!;
  room.tickAt = now;
  const rng = mulberry32(room.seed! * 1_000_003 + n);
  // 타고 있다는 말과 어긋난 자리를 정리한다: 떠났거나, 끊겼거나, 쓰러졌다
  for (const p of room.players) if (p.tank && !p.connected) alight(room, p, now);
  for (const t of room.tanks!) if (t.rider && findPlayer(room, t.rider)?.tank !== t.id) Object.assign(t, { rider: null, f: 0, r: 0, v: 0 });
  return [[...room.tanks!.flatMap((t) => tankTick(room, t, dt, now, rng)), ...squadTick(room, n, dt, now, rng)], dt];
}
/** 승무원이나 병사가 겨눌 수 있는 것 */
const marksOf = (room: Room): Mark[] => [...room.players.filter((p) => p.alive && !p.tank).map((p): Mark => ({ id: p.id, team: p.team, x: p.x, y: p.y!, z: p.z, c: !!p.c })), ...room.bots!.filter((b) => b.alive)];
function tankTick(room: Room, t: Tank, dt: number, now: number, rng: Rng): Out[] {
  const op = planOf(room);
  if (!t.alive) {
    // 협동 작전에서는 우리 전차만 다시 온다
    if (room.coop && t.team) return [];
    const back = makeTank(op.tanks[t.spawn]!, t.spawn, now);
    if ((op.lastTanks && t.team === op.attack) || now - t.downAt < TANK.respawnMs || !fits(op, back, back, room.tanks!) || room.tanks!.some((o) => o !== t && o.alive && Math.hypot(o.x - back.x, o.z - back.z) < TANK.halfL * 2)) return [];
    // 새로 나온 전차도 승무원이 사람을 기다렸다 떠난다
    Object.assign(t, back, { driveAt: now });
    return [all({ t: 'tankrespawn', tank: t.id, x: t.x, z: t.z, hp: t.hp })];
  }
  const p = findPlayer(room, t.rider);
  if (!p) return t.auto ? autoTank(room, t, op, dt, now, rng) : [];
  if (now - t.driveAt > TANK.staleMs) t.f = t.r = 0;
  drive(op, t, room.tanks!, dt);
  swing(t, p.yaw, dt);
  ride(room, t, p);
  return [];
}
/** 승무원이 모는 전차: 정한 길로 천천히 나아가며 가까운 적에게 쏜다 */
function autoTank(room: Room, t: Tank, op: Op, dt: number, now: number, rng: Rng): Out[] {
  const lane = op.tanks[t.spawn]!.lane!;
  const y = floorAt(op.field, t.x, t.z);
  const eye = { x: t.x, y: y + TANK.eye, z: t.z };
  while (t.leg < lane.length && Math.hypot(lane[t.leg]!.x - t.x, lane[t.leg]!.z - t.z) < 1.5) t.leg++;
  const foes = [...room.tanks!.filter((o) => o.alive && o.team !== t.team).map((o) => ({ x: o.x, y: floorAt(op.field, o.x, o.z) + 1, z: o.z, own: o.id })), ...marksOf(room).filter((m) => m.team !== t.team && m.y < 12).map((m) => ({ x: m.x, y: m.y + 0.4, z: m.z, own: undefined }))];
  const foe = foes.filter((m) => Math.hypot(m.x - t.x, m.z - t.z) < BOT.range).sort((a, b) => Math.hypot(a.x - t.x, a.z - t.z) - Math.hypot(b.x - t.x, b.z - t.z)).slice(0, 3).find((m) => !blocked(eye, { ...m, y: m.y + 0.6 }, op.field.solids));
  const to = lane[t.leg];
  const off = to ? wrapAngle(yawTo(to.x - t.x, to.z - t.z) - t.yaw) : 0;
  // 길을 먼저 바라보고 나아간다. 적이 보이면 늦춘다.
  t.r = clamp(-off * 2, -1, 1);
  t.f = to && now - Math.max(room.roundStart, t.driveAt) > TANK.crewWaitMs && Math.abs(off) < 0.35 ? TANK.crewPace * (foe ? 0.5 : 1) : 0;
  drive(op, t, room.tanks!, dt);
  const want = foe ? yawTo(foe.x - t.x, foe.z - t.z) : t.yaw;
  swing(t, want, dt);
  if (!foe || now - t.shotAt < TANK.crewGapMs || Math.abs(wrapAngle(want - t.tur)) > 0.06) return [];
  // 사람의 솜씨만큼 빗나간다
  const dist = Math.hypot(foe.x - t.x, foe.z - t.z);
  t.tur = wrapAngle(t.tur + ((rng() - 0.5) * 2.4) / Math.max(8, dist));
  return cannon(room, t, crew(t), Math.atan2(foe.y - eye.y, dist) - rng() * 0.03, now);
}
function squadTick(room: Room, n: number, dt: number, now: number, rng: Rng): Out[] {
  const op = planOf(room);
  const marks = marksOf(room);
  const out: Out[] = [];
  const leads = room.leads!.map((lead, team): Lead | null => {
    const p = lead === null ? undefined : findPlayer(room, lead);
    // 명령자가 떠났으면 처음 명령으로 돌아간다
    if (lead !== null && p?.team !== team) [room.orders![team as TeamNo], room.leads![team as TeamNo]] = [firstOrders(op)[team as TeamNo], null];
    return p?.team === team ? p : null;
  });
  const guides = op.lastTanks ? room.tanks!.filter((t) => t.alive && t.team === op.attack) : [];
  room.bots!.forEach((b, i) => {
    const order = room.orders![b.team];
    const lead = leads[b.team]!;
    if (!b.alive) {
      // 협동 작전의 병사는 단계가 바뀔 때만 새로 선다
      if (room.coop) return;
      if (now - b.downAt < BOT.backMs + (i % 3) * 1000) return;
      // 낙하 분대는 남은 수만큼만 다시 온다
      if (op.drops && b.team === op.attack && room.troops!-- <= 0) return void (room.troops = 0);
      return raise(room.op!, b, now, rng);
    }
    if (b.state === 'drop') return descend(room.op!, b, dt);
    if (n % BOT.think === i % BOT.think) {
      const spot = aimIn(op, b, order, lead, guides.length && b.team === op.attack ? guides[i % guides.length] : null);
      b.to = standAt(navFor(op.field), op, spot.x, spot.z);
      const m = pickIn(op, b, order, lead, marks, (a, c) => screened(room, a, c));
      b.target = m?.id ?? null;
      b.state = m ? 'fight' : 'go';
    }
    const m = b.target === null ? undefined : marks.find((q) => q.id === b.target);
    // 멈춰 쏜다. 돌격 중에는 쏘는 틈틈이 나아간다.
    if (!m || (order === 'assault' && (n + i * 7) % 20 >= 10)) marchIn(op, b, dt, m ? 0.7 : 1);
    if (!m) return;
    b.yaw = yawTo(m.x - b.x, m.z - b.z);
    if (now < b.fireAt) return;
    b.fireAt = now + BOT.gapMs[0] + rng() * (BOT.gapMs[1] - BOT.gapMs[0]);
    const [eye, c] = [gunEye(b), chestOf(m)];
    const dist = Math.hypot(c.x - eye.x, c.y - eye.y, c.z - eye.z);
    if (dist > BOT.range || blocked(eye, c, op.field.solids) || screened(room, eye, c)) return;
    const hit = rng() < clamp(0.62 - dist / 70, 0.2, 0.55);
    const miss = (): number => (hit ? 0 : (rng() - 0.5) * 0.12);
    out.push(all({ t: 'shot', id: b.id, dx: mrad((c.x - eye.x) / dist + miss()), dy: mrad((c.y - eye.y) / dist + miss()), dz: mrad((c.z - eye.z) / dist + miss()), w: 'rifle' }));
    const dmg = Math.round(BOT.dmg[0] + rng() * (BOT.dmg[1] - BOT.dmg[0]));
    const [foe, man] = [room.bots!.find((q) => q.id === m.id), findPlayer(room, m.id)];
    if (!hit) return;
    if (foe?.alive) out.push(...hurtBot(room, crew(b), foe, dmg, now, { w: 'rifle' }));
    else if (man?.alive && !man.tank) out.push(...wound(room, crew(b), man, room.coop ? Math.round(dmg * COOP.bite) : dmg, now, { w: 'rifle' }));
  });
  spread(room);
  return out;
}
/** 병사끼리, 그리고 전차와 겹치지 않게 벌린다 */
function spread(room: Room): void {
  const op = planOf(room);
  const up = room.bots!.filter((b) => b.alive && b.state !== 'drop');
  up.forEach((a, i) => {
    for (const b of up.slice(i + 1)) {
      const [dx, dz] = [b.x - a.x, b.z - a.z];
      const d = Math.hypot(dx, dz);
      if (d >= 0.9) continue;
      const [ux, uz] = d > 0.01 ? [dx / d, dz / d] : [1, 0];
      const k = (0.9 - d) * 0.25;
      nudgeIn(op, a, a.x - ux * k, a.z - uz * k);
      nudgeIn(op, b, b.x + ux * k, b.z + uz * k);
    }
    for (const t of room.tanks!) {
      const at = t.alive ? shoved(t, a, 0.45) : null;
      if (!at) continue;
      // 밀려나기만 하지 않게 모서리로 돌아간다. 다음에 길을 다시 살필 때까지다.
      // shortcut: 전차가 좁은 골목을 통째로 막으면 돌 길이 없어 기다린다, 골목이 좁은 전장을 더하면 전차를 넣고 길을 다시 셈한다.
      const out = beyondIn(op, a, (p) => !!shoved(t, p, 0.45));
      const by = out && detour(t, a, out);
      nudgeIn(op, a, at.x, at.z);
      if (by) a.to = standAt(navFor(op.field), op, by.x, by.z);
    }
  });
}
/** 거점 안에 있는 두 편의 수: 산 사람과 병사, 승무원이 모는 전차 */
export function holders(room: Room, { x, z, r }: Zone): [number, number] {
  const n: [number, number] = [0, 0];
  const count = (p: { team: TeamNo; x: number; z: number }): void => void (Math.hypot(p.x - x, p.z - z) <= r && n[p.team]++);
  room.players.filter((p) => p.alive && p.connected).forEach(count);
  room.bots!.filter((b) => b.alive && b.state !== 'drop').forEach(count);
  room.tanks!.filter((t) => t.alive && t.auto).forEach(count);
  return n;
}
/** 거점 점유와 모드마다의 승패 */
function goalTick(room: Room, dt: number): Out[] {
  const op = OPS[room.op!];
  const n = holders(room, op.zone);
  const [foe, own] = [n[op.attack], n[op.attack ? GUARD : ATTACK]];
  // 많은 쪽으로 기운다. 아무도 없으면 천천히 돌아간다.
  room.hold = clamp(room.hold! + (foe > own ? dt : foe ? 0 : -dt / 2), 0, op.holdSec);
  const mine = room.tanks!.filter((t) => t.team === op.attack && t.alive);
  const { exit } = op;
  if (room.hold >= op.holdSec || (exit && mine.some((t) => Math.hypot(t.x - exit.x, t.z - exit.z) <= exit.r))) return crown(room, op.attack);
  const wiped = op.drops && !room.troops && room.bots!.every((b) => b.team !== op.attack || !b.alive);
  return (op.lastTanks && !mine.length) || wiped ? crown(room, op.attack ? GUARD : ATTACK) : [];
}
/** 목표를 이룬 팀을 점수로 앞세우고 판을 끝낸다 */
export function crown(room: Room, team: TeamNo): Out[] {
  room.scores[team] = Math.max(...room.scores) + OP_BONUS;
  return endRound(room);
}
/** 시간이 다 됐다. 지킨 쪽이 이긴다. */
export const holdOut = (room: Room): Out[] => crown(room, OPS[room.op!].attack ? GUARD : ATTACK);

/* ---------- 스냅샷 ---------- */
/** 기존 스냅샷 뒤에 붙는 칸. 전술 모드와 협동 작전의 방에만 있다. */
export function warSnap(room: Room): { bots: BotRow[]; tanks: TankRow[]; obj: GoalInfo } {
  const op = planOf(room);
  return {
    bots: room.bots!.map((b): BotRow => [b.id, cm(b.x), cm(b.z), cm(b.yaw), b.hp, !b.alive ? 0 : b.state === 'drop' ? 2 : 1, cm(b.y)]),
    tanks: room.tanks!.map((t): TankRow => [t.id, cm(t.x), cm(t.z), mrad(t.yaw), mrad(t.tur), t.hp, t.alive ? 1 : 0, room.players.findIndex((p) => p.id === t.rider)]),
    obj: {
      sc: [...room.scores],
      hold: Math.round((room.hold! / op.holdSec) * 100), orders: [ORDERS.indexOf(room.orders![0]), ORDERS.indexOf(room.orders![1])],
      by: [0, 1].map((t) => room.players.findIndex((p) => p.id === room.leads![t])) as [number, number], rk: room.players.map((p) => p.rockets ?? 0),
      ...(room.troops !== undefined && { troops: room.troops + room.bots!.filter((b) => b.team === op.attack && b.alive).length }),
    },
  };
}
