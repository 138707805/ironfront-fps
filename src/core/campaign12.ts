import { CAMPAIGN12, type ActNo, type GroundNo, type Scene, type Stage10No, type Stage12No, type StageBrief } from '../story';
import {
  isSky, PAR10, readProgress10, record10, recordRows10, STAGES10, stageScore10, FIELDS10,
  type Phase10, type Record10, type StageKey10,
} from './campaign10';
import { clock, type Final, type StageStatus } from './campaign6';
import type { Dialogue } from './dialogue';

export type { GroundNo, Stage12No };
export type StageKey12 = StageKey10 | 'cqb' | 'antitank';
export interface Stage12 extends Pick<StageBrief, 'title' | 'code' | 'time' | 'place'> {
  id: Stage12No;
  key: StageKey12;
  no: string;
  blurb: string;
  /** 작전 일지가 열리는 기존 막 번호 */
  act: ActNo | null;
  /** 열 막 캠페인에서의 번호. 새 막이면 null. */
  old: Stage10No | null;
  lock: string;
}
/** 새 막 둘은 절벽(옛 9번) 바로 앞에 낀다 */
export const isGround = (n: number): n is GroundNo => n === 9 || n === 10;
const oldOf = (n: number): Stage10No | null => (isGround(n) ? null : ((n === 11 ? 9 : n) as Stage10No));
/** 열두 막. 기존 열 막의 제목·코드·시각은 그대로다. */
export const STAGES12: readonly Stage12[] = CAMPAIGN12.stages.map(({ no, day, blurb }, i) => {
  const old = oldOf(i);
  const lock = i ? `${CAMPAIGN12.stages[i - 1]!.no}을 끝내면 열림` : '';
  if (old !== null) return { ...STAGES10[old]!, id: i as Stage12No, no, old, lock };
  const { title, code, place, time } = CAMPAIGN12.briefs[i as GroundNo];
  return { id: i as Stage12No, key: i === 9 ? 'cqb' : 'antitank', no, title, code, time: `${day} ${time}`, place, blurb, act: null, old, lock };
});
const LAST = (STAGES12.length - 1) as Stage12No;
const KEYS = STAGES12.map((s) => s.key);
export const stageName12 = (n: Stage12No): string => `${STAGES12[n]!.no} ${STAGES12[n]!.title}`;
export const isStage12 = (n: unknown): n is Stage12No => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= LAST;

/* ---------- 막마다의 기록 ---------- */
const GROUND_FIELDS: Record<GroundNo, readonly string[]> = {
  9: ['sectors', 'kills', 'accuracy', 'smokes', 'crossed', 'retries', 'sec'],
  10: ['kills', 'total', 'side', 'rear', 'bounced', 'fired', 'hp', 'sec'],
};
export const FIELDS12: readonly (readonly string[])[] = STAGES12.map((s) => (s.old === null ? GROUND_FIELDS[s.id as GroundNo] : FIELDS10[s.old]));
export type Record12 = Record10;
/** 빈칸과 이상한 값을 0으로 채워 그 막의 칸만 남긴다 */
export function record12(stage: Stage12No, raw: unknown): Record12 {
  const { old } = STAGES12[stage]!;
  if (old !== null) return record10(old, raw);
  const v = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return Object.fromEntries(FIELDS12[stage]!.map((k) => {
    const n = v[k];
    return [k, typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.min(1e6, Math.round(n * 100) / 100) : 0];
  }));
}
/** 이 시간(초) 안에 끝낸 만큼 막마다 점수가 붙는다 */
export const PAR12: readonly number[] = STAGES12.map((s) => (s.old === null ? (s.id === 9 ? 420 : 300) : PAR10[s.old]!));
const SCORE: Record<GroundNo, (r: Record12) => number> = {
  9: (r) => r.sectors! * 250 + r.kills! * 20 + r.accuracy! * 400 + (r.crossed ? 200 : 0) - Math.min(r.retries!, 5) * 60,
  10: (r) => r.kills! * 150 + r.side! * 40 + r.rear! * 90 + r.hp! * 3 - r.bounced! * 25,
};
/** 막 하나의 점수. 기록이 없으면 0. */
export function stageScore12(stage: Stage12No, r: Record12 | null | undefined): number {
  if (!r) return 0;
  const { old } = STAGES12[stage]!;
  if (old !== null) return stageScore10(old, r);
  const full = record12(stage, r);
  return Math.max(0, Math.round(SCORE[stage as GroundNo](full) + (full.sec ? Math.max(0, PAR12[stage]! - full.sec) * 2 : 0)));
}
type Records = readonly (Record12 | null | undefined)[];
export const totalSec12 = (records: Records): number => STAGES12.reduce((n, s) => n + (records[s.id]?.sec ?? 0), 0);
/** 열두 막의 점수에, 모두 끝냈다면 한 시간 안에 마친 만큼의 시간 점수를 더한다 */
export function total12(records: Records): number {
  const sum = STAGES12.reduce((n, s) => n + stageScore12(s.id, records[s.id]), 0);
  return sum + (STAGES12.every((s) => records[s.id]) ? Math.max(0, Math.round(3600 - totalSec12(records))) : 0);
}
/** 기록 카드에 적는 줄 */
export function recordRows12(stage: Stage12No, raw: Record12 | null): [label: string, value: string][] {
  const { old } = STAGES12[stage]!;
  if (old !== null || !raw) return recordRows10(old ?? 0, raw);
  const r = record12(stage, raw) as Record<string, number>;
  const time: [string, string] = ['시간', clock(r.sec!)];
  if (stage === 9) return [['확보 구역', `${r.sectors}/4`], ['처치', `${r.kills}`], ['명중률', `${Math.round(r.accuracy! * 100)}%`], ['연막', `${r.smokes}${r.crossed ? ' · 통로 돌파' : ''}`], time];
  return [['격파', `${r.kills}/${r.total}`], ['측면·후면', `${r.side}·${r.rear}`], ['도탄', `${r.bounced}`], ['체력', `${r.hp}`], time];
}

/* ---------- 저장되는 진행 ---------- */
export interface Progress12 {
  /** 다음에 시작할 막 */
  next: Stage12No;
  cleared: Stage12No[];
  records: (Record12 | null)[];
  /** 끝까지 마친 최고 총점과 가장 빠른 시간(초). 아직이면 0. */
  best: { score: number; sec: number };
}
export const freshProgress12 = (): Progress12 => ({ next: 0, cleared: [], records: STAGES12.map(() => null), best: { score: 0, sec: 0 } });
export const isDone12 = (p: Progress12): boolean => p.cleared.length === STAGES12.length;
export const isFresh12 = (p: Progress12): boolean => !p.cleared.length && p.next === 0;
/** 첫 막은 늘 열려 있고, 나머지는 바로 앞 막을 끝내면 열린다. 이어받은 완료 막도 다시 할 수 있다. */
export const isUnlocked12 = (p: Progress12, stage: number): boolean =>
  isStage12(stage) && (stage === 0 || p.cleared.includes(stage) || p.cleared.includes((stage - 1) as Stage12No));
/** 지금 브리핑을 펼 수 있는 막. beta: 베타 테스트용 챕터 선택기를 켜면 진행과 상관없이 열두 막 모두다. 진행(Progress12)은 읽기만 한다. */
export const canBrief12 = (p: Progress12, stage: number, beta = false): stage is Stage12No => isStage12(stage) && (beta || isUnlocked12(p, stage));
/** 아직 끝내지 않은 첫 막. 모두 끝냈으면 서막. */
const open = (p: Progress12): Stage12No => STAGES12.find((s) => !p.cleared.includes(s.id))?.id ?? 0;

/**
 * 열 막 저장(없으면 여섯 막 저장)을 이어받는다: 0~8은 그대로, 마지막 신호(옛 9)는 제11막으로.
 * 총점의 잣대가 달라 최고 기록은 새로 시작한다. 옛 저장은 읽기만 한다.
 */
export function fromProgress10(raw: string | null, older: string | null = null): Progress12 {
  const old = readProgress10(raw, older);
  const p = freshProgress12();
  for (const s of STAGES12) {
    if (s.old === null || !old.cleared.includes(s.old)) continue;
    p.cleared.push(s.id);
    p.records[s.id] = old.records[s.old] ?? null;
  }
  const at = STAGES12.find((s) => s.old === old.next)!.id;
  p.next = old.next > 0 && isUnlocked12(p, at) && !p.cleared.includes(at) ? at : open(p);
  return p;
}
/** 저장된 글을 읽는다. 새 저장이 없으면 옛 저장에서 이어받고, 망가진 값은 칸마다 기본값으로 되돌린다. */
export function readProgress12(raw: string | null, old10: string | null = null, old6: string | null = null): Progress12 {
  if (raw === null) return fromProgress10(old10, old6);
  const p = freshProgress12();
  let v: Record<string, unknown> | null;
  try {
    v = JSON.parse(raw);
  } catch {
    return p;
  }
  if (!v || typeof v !== 'object') return p;
  const { cleared, records } = v;
  if (Array.isArray(cleared)) p.cleared = STAGES12.map((s) => s.id).filter((n) => cleared.includes(n));
  if (Array.isArray(records)) p.records = STAGES12.map(({ id }) => (records[id] && typeof records[id] === 'object' && p.cleared.includes(id) ? record12(id, records[id]) : null));
  const best = (v.best ?? {}) as Record<string, unknown>;
  const n = (x: unknown): number => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? Math.min(1e6, Math.floor(x)) : 0);
  p.best = { score: n(best.score), sec: n(best.sec) };
  p.next = isStage12(v.next) && isUnlocked12(p, v.next) ? v.next : open(p);
  return p;
}

/** 막을 끝냈다. 기록을 남기고 다음 막을 연다. 앞 막을 다시 해도 갈 곳은 되돌아가지 않고, 이어받은 완료 막은 건너뛴다. */
export function markCleared12(p: Progress12, stage: Stage12No, record: unknown): Progress12 {
  const replay = isDone12(p);
  if (!p.cleared.includes(stage)) p.cleared = [...p.cleared, stage].sort((a, b) => a - b);
  p.records[stage] = record12(stage, record);
  if (replay) p.next = ((stage + 1) % STAGES12.length) as Stage12No;
  else if (isDone12(p)) p.next = 0;
  else {
    const after = Math.max(p.next, stage === LAST ? 0 : stage + 1) as Stage12No;
    p.next = p.cleared.includes(after) ? open(p) : after;
  }
  return p;
}
/** 마지막 막을 끝낸 뒤의 총평. 열두 막을 모두 끝냈을 때만 최고 기록을 고친다. */
export function settle12(p: Progress12): Final {
  const [score, sec] = [total12(p.records), Math.round(totalSec12(p.records))];
  if (!isDone12(p)) return { score, sec, best: false };
  const best = score > p.best.score;
  p.best = { score: Math.max(score, p.best.score), sec: p.best.sec && sec ? Math.min(p.best.sec, sec) : p.best.sec || sec };
  return { score, sec, best };
}
/** 타이틀과 캠페인 시트의 이어 하기 문구 */
export function continueLabel12(p: Progress12): string {
  if (p.next > 0) return `이어 하기 · ${stageName12(p.next)}`;
  return isDone12(p) ? '완료 — 다시 하기' : '서막부터';
}
/** 시트의 막 카드에 적는 상태 */
export function stageStatus12(p: Progress12, stage: Stage12No): StageStatus {
  if (!isUnlocked12(p, stage)) return 'locked';
  if (stage === p.next && !isDone12(p)) return 'next';
  return p.cleared.includes(stage) ? 'cleared' : 'open';
}

/* ---------- 새 막의 무전 ---------- */
/** 장면마다의 조건을 받아, 지금 틀 장면을 고르는 함수를 만든다. 놓인 순서가 곧 급한 순서다. */
export function cues12<T extends { time: number }>(when: Readonly<Record<string, (m: T) => boolean>>): (m: T, d: Dialogue) => Scene | null {
  const list = Object.keys(when).map((id) => CAMPAIGN12.scenes.find((s) => s.id === id)!);
  return (m, d) => list.find((s) => d.ready(s, m.time) && when[s.id]!(m)) ?? null;
}

/* ---------- 상태 기계 ---------- */
export type Phase12 = Phase10 | 'cqb' | 'antitank';
/** 막마다 처음 들어가는 단계 */
export const ENTRY12: readonly Phase12[] = KEYS.map((k) => (k === 'tank' ? 'tank-intro' : k));

/** 열 막의 흐름을 그대로 잇고 새 막 둘을 절벽 앞에 끼운다. 서막→제1막→제2막만 카드 없이 이어진다. */
export class Flow12 {
  phase: Phase12 = 'idle';
  stage: Stage12No = 0;
  /** 이 단계에 들어온 뒤의 시간 */
  elapsed = 0;

  get active(): boolean {
    return this.phase !== 'idle';
  }
  /** 카드 다음에 이어질 막 */
  get after(): Stage12No {
    return Math.min(this.stage + 1, LAST) as Stage12No;
  }
  /** 지금 갈 수 있는 단계. 어디서든 reset으로 나갈 수 있다. */
  get exits(): readonly Phase12[] {
    switch (this.phase) {
      case 'idle': return ENTRY12;
      case 'naval': return ['assault'];
      case 'assault': return ['aa', 'failed'];
      case 'tank-intro': return ['tank'];
      case 'card': return [ENTRY12[this.after]!];
      // 실패한 막만 다시 할 수 있다
      case 'failed': return [KEYS[this.stage]!];
      case 'cliff': return ['ending', 'failed'];
      case 'ending': return ['naval'];
      default: return ['card', 'failed'];
    }
  }
  go(to: Phase12): boolean {
    if (!this.exits.includes(to)) return false;
    const n = to === 'tank-intro' ? 3 : KEYS.indexOf(to as StageKey12);
    if (n >= 0) this.stage = n as Stage12No;
    this.phase = to;
    this.elapsed = 0;
    return true;
  }
  reset(): void {
    this.phase = 'idle';
    this.elapsed = 0;
  }
}
export { isSky };
