import { CODE_ALPHABET, CODE_LEN, isValidCode, type MODE } from './roomcore';

/** 0번 팀은 왼쪽, 1번 팀은 오른쪽 진영이다 */
export type TeamNo = 0 | 1;
export const TEAM_NAMES = ['블루가드', '아이언크라운'] as const;
export type Phase = 'lobby' | 'playing' | 'ended';
export type ErrorCode = 'full' | 'not_found' | 'bad_msg' | 'rate';

/** 모두에게 보이는 사람 하나 */
export interface PlayerInfo {
  id: string;
  name: string;
  team: TeamNo;
  /** 0·2는 0번 팀, 1·3은 1번 팀 */
  slot: number;
  connected: boolean;
  x: number;
  z: number;
  yaw: number;
  pitch: number;
  hp: number;
  alive: boolean;
  kills: number;
  deaths: number;
  score: number;
  pingMs: number;
}
export interface RoomInfo {
  code: string;
  mode: typeof MODE;
  max: number;
  phase: Phase;
  scores: [number, number];
  target: number;
  roundSec: number;
  /** 시작까지 남은 초. 세고 있지 않으면 0. */
  countdown: number;
  /** 판이 끝나는 때와 지금. 둘 다 서버의 시각(ms)이다. */
  roundEnd: number;
  ts: number;
}
/** [id, x, z, yaw, pitch, hp, alive, kills] */
export type SnapRow = [id: string, x: number, z: number, yaw: number, pitch: number, hp: number, alive: 0 | 1, kills: number];

export type ClientMsg =
  | { t: 'join'; name: string; token?: string }
  | { t: 'state'; x: number; z: number; yaw: number; pitch: number }
  | { t: 'fire'; dx: number; dy: number; dz: number }
  | { t: 'hit'; to: string; dmg: number }
  | { t: 'respawn' }
  /** c: 보낸 시각, ms: 지난번에 잰 왕복 시간. 로비에서 서로의 핑을 보여 주려고 싣는다. */
  | { t: 'ping'; c: number; ms?: number }
  | { t: 'start' }
  | { t: 'again' }
  | { t: 'leave' };
export type ServerMsg =
  | { t: 'welcome'; you: { id: string; token: string; name: string; team: TeamNo; slot: number }; room: RoomInfo; players: PlayerInfo[]; seq: number }
  | { t: 'snap'; seq: number; ts: number; players: SnapRow[] }
  /** 새로 온 사람이거나, 이미 있던 사람의 연결·팀이 바뀐 것이다 */
  | { t: 'joined'; player: PlayerInfo }
  | { t: 'left'; id: string }
  | { t: 'shot'; id: string; dx: number; dy: number; dz: number }
  | { t: 'hit'; by: string; to: string; dmg: number; hp: number }
  | { t: 'down'; id: string; by: string }
  | { t: 'respawn'; id: string; x: number; z: number }
  | ({ t: 'phase' } & Pick<RoomInfo, 'phase' | 'scores' | 'countdown' | 'roundEnd' | 'ts'>)
  | { t: 'end'; scores: [number, number]; winner: TeamNo | null }
  | { t: 'pong'; c: number; pings: [id: string, ms: number][] }
  | { t: 'error'; code: ErrorCode };

export const encode = (m: ClientMsg | ServerMsg): string => JSON.stringify(m);
/** 서버의 글을 푼다. 서버를 믿으므로 꼴만 본다. */
export function decode(raw: unknown): ServerMsg | null {
  try {
    const m = JSON.parse(raw as string);
    return m && typeof m === 'object' && typeof m.t === 'string' ? m : null;
  } catch {
    return null;
  }
}

/** 손으로 친 코드를 다듬는다: 대문자로, 쓰지 않는 글자는 빼고, 네 자까지 */
export const normalizeCode = (s: string): string => [...s.toUpperCase()].filter((c) => CODE_ALPHABET.includes(c)).slice(0, CODE_LEN).join('');
/** 공유 링크. origin과 pathname만 쓰므로 어느 주소에 올려도 맞는다. */
export const shareLink = (code: string, at: { origin: string; pathname: string }): string => `${at.origin}${at.pathname}#mp=${code}`;
/** 주소의 #mp=ABCD에서 코드를 읽는다. 다른 해시거나 꼴이 틀리면 null. */
export function linkCode(hash: string): string | null {
  const code = /^#mp=([^&]*)$/i.exec(hash)?.[1]?.toUpperCase();
  return isValidCode(code) ? code : null;
}
/** GET /rooms/:code의 답인가. 중간의 다른 서버가 준 글을 방으로 여기지 않는다. */
export function isRoomInfo(r: unknown): r is { exists: boolean; players?: unknown[]; max?: number } {
  const m = r as { ok?: unknown; exists?: unknown; players?: unknown; max?: unknown } | null;
  return m?.ok === true && (m.exists === false || (m.exists === true && Array.isArray(m.players) && typeof m.max === 'number'));
}
