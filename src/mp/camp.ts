/**
 * 혼자 하던 캠페인을 그대로 함께 깨는 방의 약속. 맵도 적도 새로 만들지 않는다: 저마다의 기기가 같은 막을 진짜로 열고,
 * 앞장선 사람(lead)의 전장이 곧 모두의 전장이다. 방 서버가 읽으므로 글이 많은 story는 들이지 않는다 (이름은 campnames.ts).
 */
export const ARCS = { lastlight: 12, normandy: 6 } as const;
export type ArcId = keyof typeof ARCS;
export const ARC_IDS = Object.keys(ARCS) as ArcId[];
export interface Camp {
  arc: ArcId;
  /** 1부터 */
  act: number;
  /** 이 방에서 함께 끝낸 막 */
  done: number[];
  /** 전장을 쥔 사람의 id. 비었으면 방장이다. */
  lead?: string;
}
export const CAMP = {
  /** 한 막의 제한 시간(초) */
  timeSec: 1800,
  /** 이 안에 살리지 않으면 다음 국면까지 지켜만 본다 */
  graceMs: 30_000,
  hp: 60,
  range: 3.4,
  /** 전장 소식의 간격과, 한 번에 보낼 수 있는 크기 */
  worldMs: 160,
  worldBytes: 24_000,
  /** 앞장선 사람이 이만큼 아무 소식도 없으면 다음 사람이 전장을 잇는다. 막을 여는 동안에는 더 기다린다. */
  hushMs: 7_000,
  loadMs: 25_000,
  /** 한 번에 실을 수 있는 병사와 명중의 수 */
  rows: 120,
  hits: 32,
  /** 전장의 끝. 하늘의 막까지 담는다(m). */
  reach: 4000,
} as const;
export const isArc = (v: unknown): v is ArcId => typeof v === 'string' && Object.hasOwn(ARCS, v);
export const isAct = (arc: ArcId, n: unknown): n is number => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= ARCS[arc];
/** 전장을 쥔 사람. 서버가 넘기기 전에는 잠깐 끊겨도 그대로다 (노르망디로 페이지를 옮기는 사이가 그렇다). */
export const leadOf = <T extends { id: string; connected: boolean }>(players: readonly T[], camp: Camp | undefined): T | undefined =>
  players.find((p) => p.id === camp?.lead) ?? players.find((p) => p.connected);
/** 막이 끝난 뒤 다음 막을 여는 사람. 앞장선 사람이 나가고 없으면 남은 첫 사람이다. */
export const openerOf = <T extends { id: string; connected: boolean }>(players: readonly T[], camp: Camp | undefined): T | undefined =>
  players.find((p) => p.connected && p.id === camp?.lead) ?? players.find((p) => p.connected);

/** 병사 한 줄: [번호, x, y, z, yaw, hp, 표시]. 표시는 FLAG의 합이다. */
export type FoeRow = number[];
export const FLAG = { alive: 1, chute: 2, fire: 4, crouch: 8 } as const;
/** 수, 글, 참거짓과 그것만 담은 얕은 꾸러미. 전장의 물건을 그대로 옮겨 적은 것이다. */
export type Scalar = number | string | boolean | null;
export type Packed = Record<string, Scalar | Record<string, Scalar>>;
/** 앞장선 사람이 본 전장 */
export interface World {
  /** 병사들 */
  s?: FoeRow[];
  /** 막마다 다른 물건들: 이름마다 한 묶음 */
  g?: Record<string, Packed[]>;
  /** 동료가 입은 피해: [누구, 얼마, 쏜 자리 x, z] */
  h?: [string, number, number, number][];
}
/** 동료가 앞장선 사람의 전장에 준 것: [무엇, 몇 번, 피해]. 문을 여는 것처럼 피해가 없는 일은 0이다. */
export type Blow = [kind: string, id: number, dmg: number];
/** 지금 국면. stage는 막 안의 차례(늘기만 한다), prog는 0..100. */
export interface Mark {
  act: number;
  stage: number;
  prog: number;
  name: string;
}

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const key = (v: unknown): v is string => typeof v === 'string' && /^[a-z0-9]{1,12}$/i.test(v);
const scalar = (v: unknown): boolean => v === null || typeof v === 'boolean' || num(v) || (typeof v === 'string' && v.length <= 40);
const plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const packed = (v: unknown): v is Packed => plain(v) && Object.values(v).every((q) => scalar(q) || (plain(q) && Object.values(q).every(scalar)));
export const isMark = (m: Record<string, unknown>): boolean => Number.isInteger(m.act) && Number.isInteger(m.stage) && (m.stage as number) >= 0 && num(m.prog) && typeof m.name === 'string' && m.name.length <= 60;
export const isWorld = (w: unknown): w is World =>
  plain(w) &&
  (w.s === undefined || (Array.isArray(w.s) && w.s.length <= CAMP.rows && w.s.every((r) => Array.isArray(r) && r.length === 7 && r.every(num)))) &&
  (w.g === undefined || (plain(w.g) && Object.entries(w.g).every(([k, list]) => key(k) && Array.isArray(list) && list.length <= CAMP.rows && list.every(packed)))) &&
  (w.h === undefined || (Array.isArray(w.h) && w.h.length <= CAMP.hits && w.h.every((h) => Array.isArray(h) && h.length === 4 && typeof h[0] === 'string' && h.slice(1).every(num))));
export const isBlows = (v: unknown): v is Blow[] => Array.isArray(v) && v.length > 0 && v.length <= CAMP.hits && v.every((b) => Array.isArray(b) && b.length === 3 && key(b[0]) && Number.isInteger(b[1]) && num(b[2]) && b[2] >= 0 && b[2] <= 2000);
