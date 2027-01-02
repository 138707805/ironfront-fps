import { blastAt, predictBlast } from '../core/explosion';
import { clamp, wrapAngle, type Rng } from '../core/math';
import { groundUnder, PHYS } from '../core/physics';
import { CAMP, leadOf, openerOf, type Camp } from './camp';
import { campNext, campRevive, campSnap, campState, campTick, campWorld, endCamp, fall, resetCamp, setCamp, validateCamp } from './campwar';
import { COOPS, isCoop, nextCoop, type CoopId } from './coop';
import { coopSnap, coopTick, resetCoop, revive, setCoop } from './coopwar';
import { fullKit, GUN_IDS, GUNS, isGun, NADE, NADE_BLAST, pull, startReload, swapTo, toss, tossOf, type Kit } from './loadout';
import { isMap, type MapId } from './maps2';
import { eyeAt, tall, type Tally } from './motion';
import type { Aim, AmmoInfo, ClientMsg, ErrorCode, MoreRow, Phase, PlayerInfo, RoomInfo, ServerMsg, SnapRow, TeamNo } from './protocol';
import { isOp, type OpId, type WarCause } from './ops';
import { checkAim, checkMove, freshTrack, REF, remember, strikeDamage, type Track } from './referee';
import { isBot, isOrder, type Bot, type Order } from './squad';
import type { Tank } from './tank';
import { board, command, covered, fieldOf, fireCannon, fireRocket, holdOut, nadeBurst, rearm, resetWar, setOp, steer, strikeBot, warSnap, warTick } from './war';

/**
 * 방 하나의 규칙. 소켓도 저장소도 모르고 시각과 난수를 밖에서 받는다.
 * worker/src/index.ts가 그대로 돌리고, 화면과 vitest도 같은 모듈을 쓴다.
 */
export const VERSION = '0.31.0';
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
  /** 실제 캠페인의 전장 소식만은 더 크다 */
  worldBytes: CAMP.worldBytes,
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
  /** 맵을 고른 방에만 있다. 탄약과 이동 기록이라 남에게 보이지 않는다. */
  kit?: Kit;
  track?: Track;
  /** 전술 모드에만 있다: 남은 로켓, 다음 로켓을 쏠 수 있는 때, 탄 전차 */
  rockets?: number;
  rocketAt?: number;
  tank?: string;
}
/** 날아가는 수류탄. 자리는 미리 셈해 둔 터질 곳이다. */
export interface Lob {
  id: number;
  by: string;
  at: number;
  x: number;
  y: number;
  z: number;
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
  /** 방장이 고른 맵. 없으면 옛 규칙(총 한 자루, 평지)으로 논다. */
  map?: MapId;
  nades?: Lob[];
  nadeNo?: number;
  /** 방장이 고른 전술 모드. 아래 칸은 모두 이것이 있을 때만 있다. */
  op?: OpId;
  tanks?: Tank[];
  bots?: Bot[];
  /** 팀마다의 명령과, 그것을 내린 사람 */
  orders?: [Order, Order];
  leads?: [string | null, string | null];
  /** 난수의 씨앗, 지나온 틱과 그 시각 */
  seed?: number;
  ticks?: number;
  tickAt?: number;
  /** 거점에 쌓인 점유(초)와 남은 낙하 병력 */
  hold?: number;
  troops?: number;
  /** 방장이 고른 협동 작전과 지금 단계(0부터), 살려 낸 횟수. 전차·병사의 칸은 전술 모드와 함께 쓴다. */
  coop?: CoopId;
  stage?: number;
  coopRevives?: number;
  /** 방장이 고른 실제 캠페인의 막과, 그 막의 지금 모습. heard: 앞장선 사람의 소식을 마지막으로 들은 때. */
  camp?: Camp;
  run?: { stage: number; prog: number; name: string; revives: number; won: boolean; heard: number };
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
export const all = (msg: ServerMsg): Out => ({ to: 'all', msg });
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
const flag = <K extends string>(m: Record<string, unknown>, ...keys: K[]): { [P in K]?: boolean } => Object.fromEntries(keys.filter((k) => typeof m[k] === 'boolean').map((k) => [k, m[k]])) as { [P in K]?: boolean };
/** 단위벡터로 고친 겨눈 쪽. 수가 아니거나 길이가 터무니없으면 null. */
function unit(m: Record<string, unknown>): { dx: number; dy: number; dz: number } | null {
  if (![m.dx, m.dy, m.dz].every(num)) return null;
  const [dx, dy, dz] = [m.dx, m.dy, m.dz] as [number, number, number];
  const len = Math.hypot(dx, dy, dz);
  return len > 0.01 && len < 100 ? { dx: dx / len, dy: dy / len, dz: dz / len } : null;
}
function aim(m: Record<string, unknown>): Aim | null {
  const d = unit(m);
  return d && [m.x, m.y, m.z].every(num) ? { x: m.x as number, y: m.y as number, z: m.z as number, ...flag(m, 'c'), ...d } : null;
}
const PELLETS = Math.max(...GUN_IDS.map((id) => GUNS[id].pellets));
const isCount = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= PELLETS;
const isTally = (h: unknown): h is Tally => Array.isArray(h) && h.length === 3 && typeof h[0] === 'string' && isCount(h[1]) && isCount(h[2]);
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
      return [m.x, m.z, m.yaw, m.pitch].every(num) ? { t: 'state', x: m.x as number, z: m.z as number, yaw: m.yaw as number, pitch: m.pitch as number, ...(num(m.y) && { y: m.y }), ...(num(m.life) && { life: m.life }), ...flag(m, 'c', 'a', 's', 'v') } : null;
    case 'fire': {
      const d = unit(m);
      return d && { t: 'fire', ...d };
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
    case 'reload':
    case 'next':
    case 'fell':
      return { t: m.t };
    case 'map':
      return isMap(m.map) ? { t: 'map', map: m.map } : null;
    case 'gear':
      return isGun(m.w) ? { t: 'gear', w: m.w } : null;
    case 'strike': {
      const a = aim(m);
      const { hits } = m;
      return a && Array.isArray(hits) && hits.length < MAX_PLAYERS && hits.every(isTally) ? { t: 'strike', ...a, hits } : null;
    }
    case 'throw': {
      const a = aim(m);
      return a && { t: 'throw', ...a };
    }
    case 'op':
      return m.op === 'none' || isOp(m.op) ? { t: 'op', op: m.op } : null;
    case 'order':
      return isOrder(m.order) ? { t: 'order', order: m.order } : null;
    case 'board':
      return m.tank === null || (typeof m.tank === 'string' && /^t\d$/.test(m.tank)) ? { t: 'board', tank: m.tank } : null;
    case 'drive':
      return num(m.f) && num(m.r) ? { t: 'drive', f: clamp(m.f, -1, 1), r: clamp(m.r, -1, 1) } : null;
    case 'cannon':
    case 'rocket': {
      const a = aim(m);
      return a && { t: m.t, ...a };
    }
    case 'coop':
      return m.coop === 'none' || isCoop(m.coop) ? { t: 'coop', coop: m.coop } : null;
    case 'revive':
      return typeof m.to === 'string' ? { t: 'revive', to: m.to } : null;
    default:
      return validateCamp(m);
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
export const publicPlayer = ({ token: _t, lastSeen: _l, downAt: _d, hitAt: _h, shotAt: _s, kit: _k, track: _r, rockets: _n, rocketAt: _a, tank: _v, ...p }: Player): PlayerInfo => p;
/** 맵을 고르는 사람: 붙어 있는 사람 가운데 가장 먼저 온 사람 */
export const hostOf = <T extends { connected: boolean }>(players: readonly T[]): T | undefined => players.find((p) => p.connected);
export const roomInfo = (r: Room, now: number): RoomInfo => ({
  code: r.code, mode: r.mode, max: MAX_PLAYERS, phase: r.phase, scores: [...r.scores], target: r.target, roundSec: r.roundSec,
  countdown: r.startAt ? Math.max(0, r.startAt - now) / 1000 : 0, roundEnd: r.roundEnd, ts: now, ...(r.map && { map: r.map }), ...(r.op && { op: r.op }), ...(r.coop && { coop: r.coop }), ...(r.camp && { camp: { ...r.camp, done: [...r.camp.done] } }),
});
/** 전차와 병사가 있는 방 */
const armed = (room: Room): boolean => !!(room.op ?? room.coop);
/** 모두 한편인 방 */
const united = (room: Room): boolean => !!(room.coop ?? room.camp);
/** 판을 여는 데 필요한 사람 수. 실제 캠페인은 AI 전우와 혼자서도 떠난다. */
export const quorum = (room: { camp?: Camp | undefined }): number => (room.camp ? 1 : 2);
/** 사람이 적은 팀. 같으면 0번이다. */
export function pickTeam(room: Room): TeamNo {
  if (united(room)) return 0;
  const n = [0, 0];
  for (const p of room.players) n[p.team]!++;
  return n[1]! < n[0]! ? 1 : 0;
}
/** 자리 번호의 홀짝이 곧 팀이다: 0·2는 0번 팀, 1·3은 1번 팀. 협동 작전은 모두 한편이라 앞자리부터 앉는다. */
const freeSlot = (room: Room, team: TeamNo): number => (united(room) ? [0, 1, 2, 3] : [team, team + 2]).find((s) => !room.players.some((p) => p.slot === s))!;
export const spawnOf = (p: Pick<Player, 'team' | 'slot'>): { x: number; z: number } => SPAWNS[p.team][p.slot >> 1]!;
/** 팀 스폰에서 마당 한가운데를 보고 선다. 맵을 고른 방이면 탄약도 새로 채운다. */
function stand(room: Room, p: Player, now: number): void {
  const coop = room.coop && COOPS[room.coop];
  // 실제 캠페인의 자리는 저마다의 전장이 정한다: 첫 소식이 올 때까지 비워 둔다
  const spot = room.camp ? { x: 0, z: 0 } : coop ? coop.spawns[p.slot]! : room.map ? fieldOf(room).spawns[p.team][p.slot >> 1]! : spawnOf(p);
  Object.assign(p, spot, { yaw: coop ? coop.yaw : p.team ? Math.PI / 2 : -Math.PI / 2, pitch: 0, hp: RULES.hp, alive: true });
  if (!room.map) return;
  p.w ??= 'rifle';
  Object.assign(p, { y: 0, c: false, a: false, s: false, kit: fullKit(p.w), track: freshTrack(now) });
  remember(p.track!, { x: p.x, y: 0, z: p.z }, PHYS.height, now);
  if (armed(room)) rearm(p);
  if (coop) Object.assign(p, { revives: p.revives ?? 0, wrecks: p.wrecks ?? 0 });
}

/** 빈자리에 앉힌다. 끊겨서 비워 둔 자리도 찬 자리다. 가득 찼으면 null. */
export function addPlayer(room: Room, now: number, name: string, id: string, rng: Rng = secureRng): Player | null {
  if (room.players.length >= MAX_PLAYERS) return null;
  const team = pickTeam(room);
  const p: Player = {
    id, token: makeToken(rng), name: cleanNick(name) || defaultNick(rng), team, slot: freeSlot(room, team), connected: true, x: 0, z: 0, yaw: 0, pitch: 0, hp: RULES.hp, alive: true,
    kills: 0, deaths: 0, score: 0, pingMs: 0, lastSeen: now, downAt: 0, hitAt: 0, shotAt: 0,
  };
  stand(room, p, now);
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
  const { phase, scores, countdown, roundEnd, ts, map, op, coop, camp } = roomInfo(room, now);
  return all({ t: 'phase', phase, scores, countdown, roundEnd, ts, ...(map && { map }), ...(op && { op }), ...(coop && { coop }), ...(camp && { camp }) });
};
/** 둘이 남지 않으면 세던 것을 멈춘다 */
function abortCount(room: Room, now: number): Out[] {
  if (!room.startAt || connectedCount(room) >= quorum(room)) return [];
  room.startAt = 0;
  return [phaseMsg(room, now)];
}
/** 떠난 사람 때문에 한쪽으로 쏠렸으면 나중에 온 사람을 옮긴다. 상대가 없는 판은 열리지 않는다. */
function rebalance(room: Room): Out[] {
  if (united(room)) return [];
  const side = (t: TeamNo): Player[] => room.players.filter((p) => p.team === t);
  const from: TeamNo = side(0).length > side(1).length ? 0 : 1;
  const to: TeamNo = from ? 0 : 1;
  if (side(from).length - side(to).length < 2) return [];
  const p = side(from).at(-1)!;
  p.slot = freeSlot(room, to);
  p.team = to;
  return [all({ t: 'joined', player: publicPlayer(p) })];
}
const wipeScores = (room: Room, now: number): void => {
  room.scores = [0, 0];
  if (room.nades) room.nades = [];
  for (const p of room.players) {
    p.kills = p.deaths = p.score = 0;
    stand(room, p, now);
  }
  if (room.op) resetWar(room, now);
  if (room.coop) resetCoop(room, now);
  if (room.camp) resetCamp(room, now);
};
const respawnMsg = (p: Player): Out => all({ t: 'respawn', id: p.id, x: p.x, z: p.z });
export function startRound(room: Room, now: number): Out[] {
  const moved = rebalance(room);
  wipeScores(room, now);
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
  if (united(room) || room.phase !== 'playing' || !p || p.alive || now - p.downAt < RULES.respawnMs) return [];
  stand(room, p, now);
  return [respawnMsg(p)];
}
/** 명중 보고 하나. 맞을 수 없는 상대거나 너무 잦으면 아무 일도 없다. */
export function applyHit(room: Room, from: string, to: string, dmg: number, now: number): Out[] {
  const [a, b] = [findPlayer(room, from), findPlayer(room, to)];
  if (room.phase !== 'playing' || !a?.alive || !b?.alive || a.team === b.team || now - a.hitAt < RULES.hitGapMs) return [];
  a.hitAt = now;
  return wound(room, a, b, dmg, now);
}
/** 살아 있는 상대의 체력을 깎고, 쓰러졌으면 점수를 센다. how: 무엇으로 어디를 맞혔는지. */
export function wound(room: Room, a: Pick<Player, 'id' | 'team' | 'kills' | 'score'>, b: Player, dmg: number, now: number, how: { w?: WarCause; hs?: true } = {}): Out[] {
  b.hp = Math.max(0, b.hp - dmg);
  const out = [all({ t: 'hit', by: a.id, to: b.id, dmg, hp: b.hp, ...how })];
  if (b.hp > 0) return out;
  b.alive = false;
  b.downAt = now;
  b.deaths++;
  a.kills++;
  a.score++;
  room.scores[a.team]++;
  out.push(all({ t: 'down', id: b.id, by: a.id, ...how }));
  // 전술 모드와 협동 작전의 판은 처치 수가 아니라 목표가 끝낸다
  return !armed(room) && room.scores[a.team] >= room.target ? [...out, ...endRound(room)] : out;
}

/* ---------- 맵을 고른 방 ---------- */
/** 옮겨 간 자리를 심판에게 묻고 받아들인다. 안 되면 마지막으로 믿은 자리의 발밑에 세운다. */
export function moveTo(room: Room, p: Player, to: { x: number; z: number; y?: number; c?: boolean }, now: number): Out[] {
  const map = fieldOf(room);
  const track = p.track!;
  const at = { x: clamp(to.x, -map.half, map.half), y: clamp(to.y ?? 0, 0, map.top + REF.jump), z: clamp(to.z, -map.half, map.half) };
  if (checkMove(map, track, { x: p.x, y: p.y!, z: p.z }, at, now)) {
    Object.assign(p, at, { c: !!to.c });
    remember(track, at, tall(p.c!), now);
    return [];
  }
  p.y = track.base = groundUnder(p.x, p.z, p.y! + PHYS.step, map.solids);
  track.airAt = 0;
  return [{ to: 'me', msg: { t: 'fix', x: p.x, y: p.y, z: p.z } }];
}
const ammoOf = ({ w, mags, left, nades }: Kit): AmmoInfo => ({ w, mags: [...mags], left: [...left], nades });
/** 방아쇠 한 번. 탄창과 연사와 자리를 보고, 박힌 알마다 든 총으로 피해를 셈한다. */
function strike(room: Room, p: Player, m: Extract<ClientMsg, { t: 'strike' }>, now: number): Out[] {
  const off = moveTo(room, p, m, now);
  if (off.length) return off;
  const kit = p.kit!;
  const shot = pull(kit, now, REF.slackMs);
  // 내 탄창이 빈 줄 모르는 사람에게는 알려 준다
  if (shot !== 'fire') return shot === 'dry' ? [{ to: 'me', msg: { t: 'ammo', ...ammoOf(kit) } }] : [];
  const g = GUNS[kit.w];
  const out: Out[] = [{ to: 'others', msg: { t: 'shot', id: p.id, dx: mrad(m.dx), dy: mrad(m.dy), dz: mrad(m.dz), w: kit.w } }];
  const eye = eyeAt({ x: p.x, y: p.y!, z: p.z, height: tall(p.c!) });
  let pellets: number = g.pellets;
  for (const [id, head, body] of m.hits) {
    const b = findPlayer(room, id);
    pellets -= head + body;
    if (armed(room) && isBot(id) && pellets >= 0 && head + body > 0) out.push(...strikeBot(room, p, id, { x: m.dx, y: m.dy, z: m.dz }, eye, g, head, body, now));
    if (room.phase !== 'playing' || pellets < 0 || head + body < 1 || !b?.alive || b.team === p.team || (armed(room) && covered(room, eye, b))) continue;
    const dist = checkAim(fieldOf(room), eye, { x: m.dx, y: m.dy, z: m.dz }, g, b.track!.trail, now);
    if (dist !== null) out.push(...wound(room, p, b, strikeDamage(g, dist, head, body), now, { w: kit.w, ...(head > 0 && { hs: true as const }) }));
  }
  return out;
}
function lob(room: Room, p: Player, m: Extract<ClientMsg, { t: 'throw' }>, now: number): Out[] {
  const off = moveTo(room, p, m, now);
  if (off.length || !toss(p.kit!, now, REF.slackMs)) return off;
  const g = { ...tossOf(eyeAt({ x: p.x, y: p.y!, z: p.z, height: tall(p.c!) }), { x: m.dx, y: m.dy, z: m.dz }), fuse: NADE.fuse };
  const id = (room.nadeNo = (room.nadeNo ?? 0) + 1);
  (room.nades ??= []).push({ id, by: p.id, at: now + NADE.fuse * 1000, ...predictBlast(g, fieldOf(room).solids) });
  return [all({ t: 'nade', id, by: p.id, ...g })];
}
/** 때가 된 수류탄을 터뜨린다. 던진 사람과 그 편은 다치지 않는다. */
function blasts(room: Room, now: number): Out[] {
  const due = room.nades?.filter((n) => now >= n.at) ?? [];
  if (due.length) room.nades = room.nades!.filter((n) => now < n.at);
  return due.flatMap((n) => {
    const a = findPlayer(room, n.by);
    const out = [all({ t: 'boom', id: n.id, x: cm(n.x), y: cm(n.y), z: cm(n.z) })];
    if (armed(room)) return [...out, ...nadeBurst(room, a, n, NADE_BLAST, now)];
    for (const b of room.players) {
      if (room.phase !== 'playing' || !a || !b.alive || b.team === a.team) continue;
      const dmg = Math.min(RULES.hp, Math.round(blastAt(n, { x: b.x, y: b.y!, z: b.z, height: tall(b.c!) }, fieldOf(room).solids, NADE_BLAST)));
      if (dmg > 0) out.push(...wound(room, a, b, dmg, now, { w: 'nade' }));
    }
    return out;
  });
}
/** 시간이 하는 일: 카운트다운, 부활, 판의 끝, 빈자리 치우기. 끊긴 사람은 돌아와야 일어난다. */
export function tickRound(room: Room, now: number): Out[] {
  const out = sweep(room, now);
  if (room.startAt && now >= room.startAt) out.push(...startRound(room, now));
  if (room.phase === 'playing') out.push(...blasts(room, now));
  if (room.coop && room.phase === 'playing') return [...out, ...coopTick(room, now)];
  if (room.camp && room.phase === 'playing') {
    const t = campTick(room, now);
    return [...out, ...(t.moved ? [phaseMsg(room, now)] : []), ...t.out];
  }
  if (room.op && room.phase === 'playing') out.push(...warTick(room, now));
  if (room.phase !== 'playing') return out;
  if (now >= room.roundEnd) return [...out, ...(room.op ? holdOut(room) : endRound(room))];
  return [...out, ...room.players.filter((p) => p.connected).flatMap((p) => respawn(room, p.id, now))];
}
/** 100ms 시계가 돌아야 하는 때 */
export const isLive = (room: Room): boolean => room.phase === 'playing' || room.startAt > 0;

export const cm = (v: number): number => Math.round(v * 100) / 100;
export const mrad = (v: number): number => Math.round(v * 1000) / 1000;
/** 10Hz 스냅샷 */
export function buildSnap(room: Room, now: number): Extract<ServerMsg, { t: 'snap' }> {
  return {
    t: 'snap', seq: ++room.seq, ts: now, players: room.players.map((p): SnapRow => [p.id, cm(p.x), cm(p.z), mrad(p.yaw), mrad(p.pitch), p.hp, p.alive ? 1 : 0, p.kills]),
    ...((room.map || room.camp) && { more: room.players.map((p): MoreRow => [cm(p.y ?? 0), +!!p.c + 2 * +!!p.a + 4 * +!!p.s + 8 * +!!p.v, GUN_IDS.indexOf(p.w!)]) }),
    ...(room.op && warSnap(room)),
    ...(room.coop && coopSnap(room, now)),
    ...(room.camp && campSnap(room, now)),
  };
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
  return [...out, { to: 'me', msg: { t: 'welcome', you, room: roomInfo(room, now), players: room.players.map(publicPlayer), seq: room.seq, ...(p.kit && { ammo: ammoOf(p.kit) }) } }, { to: 'others', msg: { t: 'joined', player: publicPlayer(p) } }];
}
/** 협동 작전을 켜거나(coop) 끈다(null). 편과 자리가 바뀌므로 모두를 다시 세우고 알린다. */
function muster(room: Room, coop: CoopId | null, now: number): Out[] {
  setCoop(room, coop, now);
  for (const p of room.players) stand(room, p, now);
  return room.players.map((p) => all({ t: 'joined', player: publicPlayer(p) }));
}
/** 실제 캠페인을 켜거나 끈다 */
function enlist(room: Room, pick: Parameters<typeof setCamp>[1], now: number): Out[] {
  setCamp(room, pick, now);
  for (const p of room.players) stand(room, p, now);
  return room.players.map((p) => all({ t: 'joined', player: publicPlayer(p) }));
}
/** 메시지 하나로 방을 바꾸고 내보낼 것을 돌려준다. who: 그 메시지를 보낸 소켓. */
export function applyMessage(room: Room, who: Session, now: number, msg: ClientMsg, rng: Rng = secureRng): Out[] {
  if (msg.t === 'join') return join(room, who, now, msg, rng);
  const p = findPlayer(room, who.id);
  if (!p) return [fail('bad_msg')];
  p.lastSeen = room.lastActivity = now;
  const live = room.phase === 'playing' && p.alive;
  const choosing = room.phase === 'lobby' && !room.startAt && hostOf(room.players) === p;
  // 다른 것을 고르면 캠페인부터 푼다
  if (room.camp && choosing && (msg.t === 'map' || msg.t === 'op' || msg.t === 'coop')) {
    const out = enlist(room, null, now);
    const rest = applyMessage(room, who, now, msg, rng);
    return [...out, ...(rest.length ? rest : [phaseMsg(room, now)])];
  }
  switch (msg.t) {
    case 'state':
      if (room.camp) {
        if (room.phase === 'playing') campState(p, msg);
        return [];
      }
      // 쓰러졌거나 판이 아니면 서버가 정한 자리에 있는다
      if (live && p.tank) {
        Object.assign(p, { yaw: wrapAngle(msg.yaw), pitch: clamp(msg.pitch, -1.5, 1.5) });
        return [];
      }
      if (live && room.map) {
        Object.assign(p, { yaw: wrapAngle(msg.yaw), pitch: clamp(msg.pitch, -1.5, 1.5), a: !!msg.a, s: !!msg.s });
        return moveTo(room, p, msg, now);
      }
      if (live) Object.assign(p, { x: clamp(msg.x, -HALF, HALF), z: clamp(msg.z, -HALF, HALF), yaw: wrapAngle(msg.yaw), pitch: clamp(msg.pitch, -1.5, 1.5) });
      return [];
    case 'fire':
      if (!live || room.map || now - p.shotAt < RULES.hitGapMs) return [];
      p.shotAt = now;
      return [{ to: 'others', msg: { t: 'shot', id: p.id, dx: mrad(msg.dx), dy: mrad(msg.dy), dz: mrad(msg.dz) } }];
    case 'hit':
      // 맵을 고른 방에서는 쏜 쪽이 피해를 정하지 못한다
      return room.map ? [] : applyHit(room, p.id, msg.to, msg.dmg, now);
    case 'respawn':
      return respawn(room, p.id, now);
    case 'ping':
      if (msg.ms !== undefined) p.pingMs = msg.ms;
      return [{ to: 'me', msg: { t: 'pong', c: msg.c, pings: room.players.map((q) => [q.id, q.pingMs]) } }];
    case 'start':
      if (room.phase !== 'lobby' || room.startAt || connectedCount(room) < quorum(room)) return [];
      room.startAt = now + RULES.countdownMs;
      return [phaseMsg(room, now)];
    case 'again':
      if (room.phase !== 'ended') return [];
      room.phase = 'lobby';
      room.roundEnd = 0;
      wipeScores(room, now);
      return [phaseMsg(room, now)];
    case 'map': {
      if (room.phase !== 'lobby' || room.startAt || hostOf(room.players) !== p || (room.map === msg.map && !room.coop)) return [];
      room.map = msg.map;
      if (room.coop) return [...muster(room, null, now), phaseMsg(room, now)];
      for (const q of room.players) stand(room, q, now);
      return [phaseMsg(room, now)];
    }
    case 'gear':
      if (!p.kit || p.w === msg.w) return [];
      p.w = msg.w;
      if (live) swapTo(p.kit, msg.w, now);
      else p.kit.w = msg.w;
      // 판이 도는 동안에는 스냅샷이 알린다
      return room.phase === 'playing' ? [] : [all({ t: 'joined', player: publicPlayer(p) })];
    case 'strike':
      return live && p.kit && !p.tank ? strike(room, p, msg, now) : [];
    case 'reload':
      if (live && p.kit) startReload(p.kit, now);
      return [];
    case 'throw':
      return live && p.kit && !p.tank ? lob(room, p, msg, now) : [];
    case 'op':
      if (room.phase !== 'lobby' || room.startAt || hostOf(room.players) !== p || (!room.coop && (room.op ?? 'none') === msg.op)) return [];
      if (room.coop) {
        setCoop(room, null, now);
        if (msg.op !== 'none') setOp(room, msg.op, now);
        for (const q of room.players) stand(room, q, now);
        return [...room.players.map((q) => all({ t: 'joined', player: publicPlayer(q) })), phaseMsg(room, now)];
      }
      setOp(room, msg.op === 'none' ? null : msg.op, now);
      if (room.map) for (const q of room.players) stand(room, q, now);
      return [phaseMsg(room, now)];
    case 'order':
      return room.op ? command(room, p, msg.order) : [];
    case 'board':
      return live && armed(room) ? board(room, p, msg.tank, now) : [];
    case 'drive':
      return live && armed(room) ? steer(room, p, msg, now) : [];
    case 'cannon':
      return live && armed(room) ? fireCannon(room, p, msg, now) : [];
    case 'rocket':
      return live && armed(room) ? fireRocket(room, p, msg, now) : [];
    case 'coop':
      if (room.phase !== 'lobby' || room.startAt || hostOf(room.players) !== p || (room.coop ?? 'none') === msg.coop) return [];
      return [...muster(room, msg.coop === 'none' ? null : msg.coop, now), phaseMsg(room, now)];
    case 'revive':
      return !live ? [] : room.coop ? revive(room, p, msg.to, now) : room.camp ? campRevive(room, p, msg.to, now) : [];
    case 'next':
      if (room.camp && room.phase === 'ended' && openerOf(room.players, room.camp) === p) {
        // 끝까지 갔으면 로비로, 아니면 기다리지 않고 바로 잇는다
        if (campNext(room)) return startRound(room, now);
        Object.assign(room, { phase: 'lobby', roundEnd: 0 });
        return [phaseMsg(room, now)];
      }
      if (room.phase !== 'ended' || !room.coop) return [];
      Object.assign(room, { coop: nextCoop(room.coop), phase: 'lobby', roundEnd: 0 });
      wipeScores(room, now);
      if (connectedCount(room) >= 2) room.startAt = now + RULES.countdownMs;
      return [phaseMsg(room, now)];
    case 'camp':
      if (!choosing || (room.camp ? room.camp.arc === msg.arc && room.camp.act === msg.act : msg.arc === 'none')) return [];
      return [...enlist(room, msg.arc === 'none' ? null : { arc: msg.arc, act: msg.act }, now), phaseMsg(room, now)];
    case 'world': {
      if (room.phase !== 'playing' || !room.camp) return [];
      const { out, moved } = campWorld(room, p, msg, now);
      return moved ? [phaseMsg(room, now), ...out] : out;
    }
    case 'foe':
      // 쓰러진 뒤에 닿은 마지막 탄도 친다. 앞장선 사람만 듣는다.
      return room.phase === 'playing' && room.camp ? [{ to: 'others', msg: { t: 'foe', by: p.id, hits: msg.hits } }] : [];
    case 'fell':
      return live && room.camp ? fall(p, now) : [];
    case 'verdict':
      return room.phase === 'playing' && room.camp && leadOf(room.players, room.camp) === p ? endCamp(room, msg.win) : [];
    case 'leave':
      removePlayer(room, p.id);
      who.id = null;
      return [all({ t: 'left', id: p.id }), ...abortCount(room, now), { to: 'me', close: { code: 1000, reason: 'leave' } }];
  }
}
