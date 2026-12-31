import { clamp, wrapAngle, type Rng } from '../core/math';
import type { ClientMsg, ErrorCode, Phase, PlayerInfo, RoomInfo, ServerMsg, SnapRow, TeamNo } from './protocol';

/**
 * 방 하나의 규칙. 소켓도 저장소도 모르고 시각과 난수를 밖에서 받는다.
 * worker/src/index.ts가 그대로 돌리고, 클라이언트와 vitest도 같은 모듈을 쓴다.
 */
export const VERSION = '0.21.0';
export const MODE = '2v2';
export const MAX_PLAYERS = 4;
export const RULES = {
  hp: 100,
  /** 소총 한 발. 세 발이면 쓰러진다. */
  dmg: 34,
  dmgMin: 10,
  dmgMax: 60,
  target: 15,
  roundSec: 180,
  countdownMs: 3000,
  respawnMs: 3000,
  hitGapMs: 120,
  snapMs: 100,
  /** 끊긴 자리를 비워 두는 시간 */
  graceMs: 45_000,
  /** 판이 도는데 이만큼 아무 말이 없으면 끊긴 것으로 본다. 잠든 휴대전화는 닫는다는 말도 없이 사라진다. */
  silentMs: 10_000,
  /** 아무 말도 오가지 않는 방을 지우기까지, 그리고 방의 최대 수명 */
  idleMs: 120_000,
  lifeMs: 2 * 3600_000,
  /** 소켓 하나가 1초에 보내는 메시지: 넘으면 무시, 더 넘으면 끊는다 */
  rateDrop: 40,
  rateClose: 80,
  maxBytes: 1024,
} as const;
/** 닫는 까닭 */
export const CLOSE = { gone: 1001, replaced: 4000, full: 4001, silent: 4002, rate: 4008 } as const;
/** 마당의 절반 길이와 팀마다의 두 스폰 자리. 0번 팀은 왼쪽(-x), 1번 팀은 오른쪽이다. */
export const HALF = 18;
export const SPAWNS: readonly [readonly { x: number; z: number }[], readonly { x: number; z: number }[]] = [
  [{ x: -15, z: -4 }, { x: -15, z: 4 }],
  [{ x: 15, z: 4 }, { x: 15, z: -4 }],
];

export interface Player extends PlayerInfo {
  /** 재접속 열쇠. 본인에게만 준다. */
  token: string;
  lastSeen: number;
  downAt: number;
  hitAt: number;
  shotAt: number;
}
export interface Room {
  code: string;
  mode: typeof MODE;
  phase: Phase;
  createdAt: number;
  lastActivity: number;
  /** 카운트다운이 끝나는 때. 0이면 세고 있지 않다. */
  startAt: number;
  roundStart: number;
  roundEnd: number;
  scores: [number, number];
  target: number;
  roundSec: number;
  seq: number;
  players: Player[];
}
/** 소켓 하나. id는 join이 끝나야 생기고, win·n은 이번 1초에 받은 수다. */
export interface Session {
  id: string | null;
  win: number;
  n: number;
}
/** 내보낼 것. me: 보낸 소켓, others: 나머지, all: 모두. close가 있으면 그 소켓을 닫는다. */
export interface Out {
  to: 'me' | 'others' | 'all';
  msg?: ServerMsg;
  close?: { code: number; reason: string };
}
const all = (msg: ServerMsg): Out => ({ to: 'all', msg });
const fail = (code: ErrorCode): Out => ({ to: 'me', msg: { t: 'error', code } });

/* ---------- 코드와 이름 ---------- */
/** 0/O, 1/I처럼 헷갈리는 글자를 뺀 32자 */
export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const CODE_LEN = 4;
/** 씨앗 없이 쓰는 난수. 코드와 재접속 열쇠는 짐작할 수 없어야 한다. */
export const secureRng: Rng = () => crypto.getRandomValues(new Uint32Array(1))[0]! / 2 ** 32;
const pick = <T>(list: ArrayLike<T>, rng: Rng): T => list[Math.floor(rng() * list.length)]!;
export const makeCode = (rng: Rng = secureRng): string => Array.from({ length: CODE_LEN }, () => pick(CODE_ALPHABET, rng)).join('');
export const isValidCode = (s: unknown): s is string => typeof s === 'string' && s.length === CODE_LEN && [...s].every((c) => CODE_ALPHABET.includes(c));
export const makeToken = (rng: Rng = secureRng): string => Array.from({ length: 32 }, () => pick('0123456789abcdef', rng)).join('');
export const isToken = (s: unknown): s is string => typeof s === 'string' && /^[0-9a-f]{16,32}$/i.test(s);

export const CALLSIGNS = ['참호', '정찰', '선봉', '철벽', '새벽', '화살', '바위', '번개', '횃불', '늑대', '매', '파도'] as const;
export const NICK_MAX = 12;
export const defaultNick = (rng: Rng = secureRng): string => `${pick(CALLSIGNS, rng)}-${String(Math.floor(rng() * 100)).padStart(2, '0')}`;
/** 제어 문자와 꺾쇠를 지우고 12자로 자른다. 남는 것이 없으면 빈 글이다. */
export const cleanNick = (s: unknown): string => (typeof s === 'string' ? [...s.replace(/[\p{C}<>]/gu, '').trim()].slice(0, NICK_MAX).join('').trim() : '');

/* ---------- 메시지 검사 ---------- */
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
/** 받은 글을 믿을 수 있는 메시지로 바꾼다. 하나라도 어긋나면 null. */
export function validateMsg(raw: string): ClientMsg | null {
  let m: Record<string, unknown>;
  try {
    m = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!m || typeof m !== 'object') return null;
  switch (m.t) {
    case 'join':
      return { t: 'join', name: cleanNick(m.name), ...(isToken(m.token) && { token: m.token.toLowerCase() }) };
    case 'state':
      return [m.x, m.z, m.yaw, m.pitch].every(num) ? { t: 'state', x: m.x as number, z: m.z as number, yaw: m.yaw as number, pitch: m.pitch as number } : null;
    case 'fire': {
      if (![m.dx, m.dy, m.dz].every(num)) return null;
      const [dx, dy, dz] = [m.dx, m.dy, m.dz] as [number, number, number];
      const len = Math.hypot(dx, dy, dz);
      return len > 0.01 && len < 100 ? { t: 'fire', dx: dx / len, dy: dy / len, dz: dz / len } : null;
    }
    case 'hit': {
      const dmg = m.dmg ?? RULES.dmg;
      return typeof m.to === 'string' && Number.isInteger(dmg) && (dmg as number) >= RULES.dmgMin && (dmg as number) <= RULES.dmgMax ? { t: 'hit', to: m.to, dmg: dmg as number } : null;
    }
    case 'ping':
      return num(m.c) ? { t: 'ping', c: m.c, ...(num(m.ms) && { ms: Math.round(clamp(m.ms, 0, 9999)) }) } : null;
    case 'respawn':
    case 'start':
    case 'again':
    case 'leave':
      return { t: m.t };
    default:
      return null;
  }
}
/** 소켓의 빠르기를 잰다. 'drop'이면 무시하고 'close'면 끊는다. */
export function countRate(who: Session, now: number): 'ok' | 'drop' | 'close' {
  if (now - who.win >= 1000 || now < who.win) [who.win, who.n] = [now, 0];
  who.n++;
  return who.n > RULES.rateClose ? 'close' : who.n > RULES.rateDrop ? 'drop' : 'ok';
}

/* ---------- 방과 자리 ---------- */
export const makeRoom = (code: string, now: number): Room => ({
  code, mode: MODE, phase: 'lobby', createdAt: now, lastActivity: now, startAt: 0, roundStart: 0, roundEnd: 0, scores: [0, 0], target: RULES.target, roundSec: RULES.roundSec, seq: 0, players: [],
});
export const makeSession = (id: string | null = null): Session => ({ id, win: 0, n: 0 });
export const findPlayer = (room: Room, id: string | null): Player | undefined => room.players.find((p) => p.id === id);
export const connectedCount = (room: Room): number => room.players.filter((p) => p.connected).length;
/** 열쇠를 뺀, 모두에게 보여도 되는 것 */
export const publicPlayer = ({ token: _t, lastSeen: _l, downAt: _d, hitAt: _h, shotAt: _s, ...p }: Player): PlayerInfo => p;
export const roomInfo = (r: Room, now: number): RoomInfo => ({
  code: r.code, mode: r.mode, max: MAX_PLAYERS, phase: r.phase, scores: [...r.scores], target: r.target, roundSec: r.roundSec,
  countdown: r.startAt ? Math.max(0, r.startAt - now) / 1000 : 0, roundEnd: r.roundEnd, ts: now,
});
/** 사람이 적은 팀. 같으면 0번이다. */
export function pickTeam(room: Room): TeamNo {
  const n = [0, 0];
  for (const p of room.players) n[p.team]!++;
  return n[1]! < n[0]! ? 1 : 0;
}
/** 자리 번호의 홀짝이 곧 팀이다: 0·2는 0번 팀, 1·3은 1번 팀 */
const freeSlot = (room: Room, team: TeamNo): number => [team, team + 2].find((s) => !room.players.some((p) => p.slot === s))!;
export const spawnOf = (p: Pick<Player, 'team' | 'slot'>): { x: number; z: number } => SPAWNS[p.team][p.slot >> 1]!;
/** 팀 스폰에서 마당 한가운데를 보고 선다 */
function stand(p: Player): void {
  Object.assign(p, spawnOf(p), { yaw: p.team ? Math.PI / 2 : -Math.PI / 2, pitch: 0, hp: RULES.hp, alive: true });
}

/** 빈자리에 앉힌다. 끊겨서 비워 둔 자리도 찬 자리다. 가득 찼으면 null. */
export function addPlayer(room: Room, now: number, name: string, id: string, rng: Rng = secureRng): Player | null {
  if (room.players.length >= MAX_PLAYERS) return null;
  const team = pickTeam(room);
  const p: Player = {
    id, token: makeToken(rng), name: cleanNick(name) || defaultNick(rng), team, slot: freeSlot(room, team), connected: true, x: 0, z: 0, yaw: 0, pitch: 0, hp: RULES.hp, alive: true,
    kills: 0, deaths: 0, score: 0, pingMs: 0, lastSeen: now, downAt: 0, hitAt: 0, shotAt: 0,
  };
  stand(p);
  room.players.push(p);
  room.lastActivity = now;
  return p;
}
export function removePlayer(room: Room, id: string): boolean {
  const at = room.players.findIndex((p) => p.id === id);
  if (at < 0) return false;
  room.players.splice(at, 1);
  return true;
}
/** 같은 열쇠로 돌아온 사람에게 자리·팀·점수를 그대로 돌려준다 */
export function reconnect(room: Room, token: string | undefined, now: number): Player | null {
  const p = token ? room.players.find((q) => q.token === token) : undefined;
  if (!p) return null;
  p.connected = true;
  p.lastSeen = room.lastActivity = now;
  return p;
}
/** 소켓이 끊겼다. 자리는 graceMs 동안 남겨 둔다. */
export function disconnect(room: Room, id: string, now: number): Out[] {
  const p = findPlayer(room, id);
  if (!p?.connected) return [];
  p.connected = false;
  p.lastSeen = room.lastActivity = now;
  return [all({ t: 'joined', player: publicPlayer(p) }), ...abortCount(room, now)];
}
/** 비워 둔 시간이 지난 자리를 치운다 */
export function sweep(room: Room, now: number): Out[] {
  const late = room.players.filter((p) => !p.connected && now - p.lastSeen >= RULES.graceMs);
  return late.flatMap((p) => {
    removePlayer(room, p.id);
    return [all({ t: 'left', id: p.id })];
  });
}

/* ---------- 판 ---------- */
const phaseMsg = (room: Room, now: number): Out => {
  const { phase, scores, countdown, roundEnd, ts } = roomInfo(room, now);
  return all({ t: 'phase', phase, scores, countdown, roundEnd, ts });
};
/** 둘이 남지 않으면 세던 것을 멈춘다 */
function abortCount(room: Room, now: number): Out[] {
  if (!room.startAt || connectedCount(room) >= 2) return [];
  room.startAt = 0;
  return [phaseMsg(room, now)];
}
/** 떠난 사람 때문에 한쪽으로 쏠렸으면 나중에 온 사람을 옮긴다. 상대가 없는 판은 열리지 않는다. */
function rebalance(room: Room): Out[] {
  const side = (t: TeamNo): Player[] => room.players.filter((p) => p.team === t);
  const from: TeamNo = side(0).length > side(1).length ? 0 : 1;
  const to: TeamNo = from ? 0 : 1;
  if (side(from).length - side(to).length < 2) return [];
  const p = side(from).at(-1)!;
  p.slot = freeSlot(room, to);
  p.team = to;
  return [all({ t: 'joined', player: publicPlayer(p) })];
}
const wipeScores = (room: Room): void => {
  room.scores = [0, 0];
  for (const p of room.players) {
    p.kills = p.deaths = p.score = 0;
    stand(p);
  }
};
const respawnMsg = (p: Player): Out => all({ t: 'respawn', id: p.id, x: p.x, z: p.z });
export function startRound(room: Room, now: number): Out[] {
  const moved = rebalance(room);
  wipeScores(room);
  room.phase = 'playing';
  room.startAt = 0;
  room.roundStart = now;
  room.roundEnd = now + room.roundSec * 1000;
  return [...moved, phaseMsg(room, now), ...room.players.map(respawnMsg)];
}
/** 이긴 팀. 비겼으면 null. */
export const winnerOf = ([a, b]: readonly [number, number]): TeamNo | null => (a === b ? null : a > b ? 0 : 1);
export function endRound(room: Room): Out[] {
  room.phase = 'ended';
  return [all({ t: 'end', scores: [...room.scores], winner: winnerOf(room.scores) })];
}
export function respawn(room: Room, id: string, now: number): Out[] {
  const p = findPlayer(room, id);
  if (room.phase !== 'playing' || !p || p.alive || now - p.downAt < RULES.respawnMs) return [];
  stand(p);
  return [respawnMsg(p)];
}
/** 명중 보고 하나. 맞을 수 없는 상대거나 너무 잦으면 아무 일도 없다. */
export function applyHit(room: Room, from: string, to: string, dmg: number, now: number): Out[] {
  const [a, b] = [findPlayer(room, from), findPlayer(room, to)];
  if (room.phase !== 'playing' || !a?.alive || !b?.alive || a.team === b.team || now - a.hitAt < RULES.hitGapMs) return [];
  a.hitAt = now;
  b.hp = Math.max(0, b.hp - dmg);
  const out = [all({ t: 'hit', by: from, to, dmg, hp: b.hp })];
  if (b.hp > 0) return out;
  b.alive = false;
  b.downAt = now;
  b.deaths++;
  a.kills++;
  a.score++;
  room.scores[a.team]++;
  out.push(all({ t: 'down', id: to, by: from }));
  return room.scores[a.team] >= room.target ? [...out, ...endRound(room)] : out;
}
/** 시간이 하는 일: 카운트다운, 부활, 판의 끝, 빈자리 치우기. 끊긴 사람은 돌아와야 일어난다. */
export function tickRound(room: Room, now: number): Out[] {
  const out = sweep(room, now);
  if (room.startAt && now >= room.startAt) out.push(...startRound(room, now));
  if (room.phase !== 'playing') return out;
  if (now >= room.roundEnd) return [...out, ...endRound(room)];
  return [...out, ...room.players.filter((p) => p.connected).flatMap((p) => respawn(room, p.id, now))];
}
/** 100ms 시계가 돌아야 하는 때 */
export const isLive = (room: Room): boolean => room.phase === 'playing' || room.startAt > 0;

const cm = (v: number): number => Math.round(v * 100) / 100;
const mrad = (v: number): number => Math.round(v * 1000) / 1000;
/** 10Hz 스냅샷 */
export function buildSnap(room: Room, now: number): Extract<ServerMsg, { t: 'snap' }> {
  return { t: 'snap', seq: ++room.seq, ts: now, players: room.players.map((p): SnapRow => [p.id, cm(p.x), cm(p.z), mrad(p.yaw), mrad(p.pitch), p.hp, p.alive ? 1 : 0, p.kills]) };
}

/* ---------- 방의 수명 ---------- */
export const shouldExpire = (room: Room, now: number): boolean => now - room.lastActivity >= RULES.idleMs || now - room.createdAt >= RULES.lifeMs;
/** 다음에 살펴볼 때: 방이 지워질 때와 비워 둔 자리가 풀릴 때 가운데 이른 쪽 */
export const nextCheck = (room: Room): number =>
  Math.min(room.lastActivity + RULES.idleMs, room.createdAt + RULES.lifeMs, ...room.players.filter((p) => !p.connected).map((p) => p.lastSeen + RULES.graceMs));

/* ---------- 메시지 하나 ---------- */
function join(room: Room, who: Session, now: number, msg: Extract<ClientMsg, { t: 'join' }>, rng: Rng): Out[] {
  if (who.id) return [fail('bad_msg')];
  const out = sweep(room, now);
  const p = reconnect(room, msg.token, now) ?? addPlayer(room, now, msg.name, makeToken(rng).slice(0, 8), rng);
  if (!p) return [...out, { ...fail('full'), close: { code: CLOSE.full, reason: 'full' } }];
  who.id = p.id;
  const you = { id: p.id, token: p.token, name: p.name, team: p.team, slot: p.slot };
  return [...out, { to: 'me', msg: { t: 'welcome', you, room: roomInfo(room, now), players: room.players.map(publicPlayer), seq: room.seq } }, { to: 'others', msg: { t: 'joined', player: publicPlayer(p) } }];
}
/** 메시지 하나로 방을 바꾸고 내보낼 것을 돌려준다. who: 그 메시지를 보낸 소켓. */
export function applyMessage(room: Room, who: Session, now: number, msg: ClientMsg, rng: Rng = secureRng): Out[] {
  if (msg.t === 'join') return join(room, who, now, msg, rng);
  const p = findPlayer(room, who.id);
  if (!p) return [fail('bad_msg')];
  p.lastSeen = room.lastActivity = now;
  switch (msg.t) {
    case 'state':
      // 쓰러졌거나 판이 아니면 서버가 정한 자리에 있는다
      if (room.phase === 'playing' && p.alive) Object.assign(p, { x: clamp(msg.x, -HALF, HALF), z: clamp(msg.z, -HALF, HALF), yaw: wrapAngle(msg.yaw), pitch: clamp(msg.pitch, -1.5, 1.5) });
      return [];
    case 'fire':
      if (room.phase !== 'playing' || !p.alive || now - p.shotAt < RULES.hitGapMs) return [];
      p.shotAt = now;
      return [{ to: 'others', msg: { t: 'shot', id: p.id, dx: mrad(msg.dx), dy: mrad(msg.dy), dz: mrad(msg.dz) } }];
    case 'hit':
      return applyHit(room, p.id, msg.to, msg.dmg, now);
    case 'respawn':
      return respawn(room, p.id, now);
    case 'ping':
      if (msg.ms !== undefined) p.pingMs = msg.ms;
      return [{ to: 'me', msg: { t: 'pong', c: msg.c, pings: room.players.map((q) => [q.id, q.pingMs]) } }];
    case 'start':
      if (room.phase !== 'lobby' || room.startAt || connectedCount(room) < 2) return [];
      room.startAt = now + RULES.countdownMs;
      return [phaseMsg(room, now)];
    case 'again':
      if (room.phase !== 'ended') return [];
      room.phase = 'lobby';
      room.roundEnd = 0;
      wipeScores(room);
      return [phaseMsg(room, now)];
    case 'leave':
      removePlayer(room, p.id);
      who.id = null;
      return [all({ t: 'left', id: p.id }), ...abortCount(room, now), { to: 'me', close: { code: 1000, reason: 'leave' } }];
  }
}
