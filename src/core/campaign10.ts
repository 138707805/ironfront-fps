import { CAMPAIGN10, type ActNo, type Scene, type SkyNo, type Stage10No, type StageBrief } from '../story';
import type { Airdrop } from './airdrop';
import type { Bomber } from './bomber';
import {
  clock, FIELDS as FIELDS6, isUnlocked as open6, PAR as PAR6, readProgress6, recordRows as rows6, STAGES6, stageScore as score6,
  type Final, type Record6, type StageKey, type StageNo, type StageStatus,
} from './campaign6';
import type { Dialogue } from './dialogue';
import type { Dogfight } from './dogfight';
import type { Drop } from './drop';

export type { SkyNo, Stage10No };
export type StageKey10 = StageKey | 'anti_airdrop' | 'bomber_gunner' | 'paratrooper_drop' | 'dogfight';
export interface Stage10 extends Pick<StageBrief, 'title' | 'code' | 'time' | 'place'> {
  id: Stage10No;
  key: StageKey10;
  /** "서막", "제3막" */
  no: string;
  blurb: string;
  /** 작전 일지가 열리는 기존 막 번호 */
  act: ActNo | null;
  /** 여섯 막 캠페인에서의 번호. 새 막이면 null. */
  old: StageNo | null;
  lock: string;
}
const KEYS: readonly StageKey10[] = ['naval', 'assault', 'aa', 'tank', 'city', 'anti_airdrop', 'bomber_gunner', 'paratrooper_drop', 'dogfight', 'cliff'];
const OLD: readonly (StageNo | null)[] = [0, 1, 2, 3, 4, null, null, null, null, 5];
/** 열 막. 글은 story.ts에서 오고, 기존 여섯 막의 제목·코드·시각은 그대로다. */
export const STAGES10: readonly Stage10[] = CAMPAIGN10.stages.map(({ no, day, blurb }, i) => {
  const old = OLD[i]!;
  const from = old === null ? CAMPAIGN10.briefs[i as SkyNo] : STAGES6[old]!;
  const { title, code, place, time } = from;
  return {
    id: i as Stage10No, key: KEYS[i]!, no, title, code, time: `${day} ${time}`, place, blurb, old,
    act: old === null ? null : STAGES6[old]!.act, lock: i ? `${CAMPAIGN10.stages[i - 1]!.no}을 끝내면 열림` : '',
  };
});
const LAST = (STAGES10.length - 1) as Stage10No;
export const stageName10 = (n: Stage10No): string => `${STAGES10[n]!.no} ${STAGES10[n]!.title}`;
export const isStage10 = (n: unknown): n is Stage10No => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= LAST;
export const isSky = (n: number): n is SkyNo => n >= 5 && n <= 8;

/* ---------- 막마다의 기록 ---------- */
export const FIELDS10: Record<Stage10No, readonly string[]> = {
  0: FIELDS6[0], 1: FIELDS6[1], 2: FIELDS6[2], 3: FIELDS6[3], 4: FIELDS6[4], 9: FIELDS6[5],
  5: ['downed', 'landed', 'total', 'line', 'accuracy', 'sec'],
  6: ['kills', 'total', 'formation', 'accuracy', 'sec', 'wing'],
  7: ['error', 'inside', 'kills', 'deaths', 'sec'],
  8: ['kills', 'total', 'hp', 'allies', 'accuracy', 'sec'],
};
export type Record10 = Record6;
/** 빈칸과 이상한 값을 0으로 채워 그 막의 칸만 남긴다 */
export function record10(stage: Stage10No, raw: unknown): Record10 {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return Object.fromEntries(FIELDS10[stage].map((k) => {
    const n = v[k];
    return [k, typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.min(1e6, Math.round(n * 100) / 100) : 0];
  }));
}
/** 이 시간(초) 안에 끝낸 만큼 막마다 점수가 붙는다 */
export const PAR10: readonly number[] = [...PAR6.slice(0, 5), 240, 210, 240, 180, PAR6[5]!];
const SCORE: Record<SkyNo, (r: Record10) => number> = {
  5: (r) => r.downed! * 40 + r.line! * 5 + r.accuracy! * 400,
  6: (r) => r.kills! * 30 + r.formation! * 6 + r.accuracy! * 500,
  7: (r) => Math.max(0, 600 - r.error! * 10) + r.inside! * 200 + r.kills! * 50 - Math.min(r.deaths!, 8) * 60,
  8: (r) => r.kills! * 100 + r.hp! * 4 + r.allies! * 100 + r.accuracy! * 400,
};
/** 막 하나의 점수. 기록이 없으면 0. */
export function stageScore10(stage: Stage10No, r: Record10 | null | undefined): number {
  if (!r) return 0;
  if (!isSky(stage)) return score6(STAGES10[stage]!.old!, r);
  const full = record10(stage, r);
  return Math.max(0, Math.round(SCORE[stage](full) + (full.sec ? Math.max(0, PAR10[stage]! - full.sec) * 2 : 0)));
}
type Records = readonly (Record10 | null | undefined)[];
export const totalSec10 = (records: Records): number => STAGES10.reduce((n, s) => n + (records[s.id]?.sec ?? 0), 0);
/** 열 막의 점수에, 모두 끝냈다면 50분 안에 마친 만큼의 시간 점수를 더한다 */
export function total10(records: Records): number {
  const sum = STAGES10.reduce((n, s) => n + stageScore10(s.id, records[s.id]), 0);
  return sum + (STAGES10.every((s) => records[s.id]) ? Math.max(0, Math.round(3000 - totalSec10(records))) : 0);
}
/** 기록 카드에 적는 줄 */
export function recordRows10(stage: Stage10No, raw: Record10 | null): [label: string, value: string][] {
  if (!raw) return [['기록', '없음']];
  if (!isSky(stage)) return rows6(STAGES10[stage]!.old!, raw);
  const r = record10(stage, raw) as Record<string, number>;
  const time: [string, string] = ['시간', clock(r.sec!)];
  const pct = (k: number): string => `${Math.round(k * 100)}%`;
  switch (stage) {
    case 5: return [['낙하 저지', `${r.downed}/${r.total}`], ['착지', `${r.landed}`], ['방어선', `${r.line}`], ['명중률', pct(r.accuracy!)], time];
    case 6: return [['격추', `${r.kills}/${r.total}`], ...(r.wing ? [['편대 사수', `${r.wing}기`] as [string, string]] : []), ['편대', `${r.formation}`], ['명중률', pct(r.accuracy!)], time];
    case 7: return [['착지 오차', `${r.error!.toFixed(1)}m`], ['집결지', r.inside ? '원 안' : '원 밖'], ['처치', `${r.kills}`], time];
    default: return [['격추', `${r.kills}/${r.total}`], ['내구도', `${r.hp}`], ['아군 생존', `${r.allies}/3`], ['명중률', pct(r.accuracy!)], time];
  }
}

/* ---------- 저장되는 진행 ---------- */
export interface Progress10 {
  /** 다음에 시작할 막 */
  next: Stage10No;
  cleared: Stage10No[];
  records: (Record10 | null)[];
  /** 끝까지 마친 최고 총점과 가장 빠른 시간(초). 아직이면 0. */
  best: { score: number; sec: number };
}
export const freshProgress10 = (): Progress10 => ({ next: 0, cleared: [], records: STAGES10.map(() => null), best: { score: 0, sec: 0 } });
export const isDone10 = (p: Progress10): boolean => p.cleared.length === STAGES10.length;
export const isFresh10 = (p: Progress10): boolean => !p.cleared.length && p.next === 0;
/** 첫 막은 늘 열려 있고, 나머지는 바로 앞 막을 끝내면 열린다 */
export const isUnlocked10 = (p: Progress10, stage: number): boolean =>
  isStage10(stage) && (stage === 0 || p.cleared.includes(stage) || p.cleared.includes((stage - 1) as Stage10No));
/** 아직 끝내지 않은 첫 막. 모두 끝냈으면 서막. */
const open = (p: Progress10): Stage10No => STAGES10.find((s) => !p.cleared.includes(s.id))?.id ?? 0;

/** 여섯 막 저장을 이어받는다: 앞의 다섯 막은 그대로, 마지막 신호는 제9막으로. 총점의 잣대가 달라 최고 기록은 새로 시작한다. */
export function fromProgress6(raw: string | null): Progress10 {
  const old = readProgress6(raw);
  const p = freshProgress10();
  for (const s of STAGES10) {
    if (s.old === null || !old.cleared.includes(s.old)) continue;
    p.cleared.push(s.id);
    p.records[s.id] = old.records[s.old] ?? null;
  }
  const at = STAGES10.find((s) => s.old === old.next)!.id;
  // 옛 제4막까지 끝낸 저장은 새 제5막에서 이어진다
  p.next = open6(old, old.next) && isUnlocked10(p, at) && !p.cleared.includes(at) ? at : open(p);
  return p;
}
/** 저장된 글을 읽는다. 새 저장이 없으면 여섯 막 저장에서 이어받고, 망가진 값은 칸마다 기본값으로 되돌린다. */
export function readProgress10(raw: string | null, old: string | null = null): Progress10 {
  if (raw === null) return fromProgress6(old);
  let v: Record<string, unknown> | null;
  try {
    v = JSON.parse(raw);
  } catch {
    return freshProgress10();
  }
  if (!v || typeof v !== 'object') return freshProgress10();
  const p = freshProgress10();
  const { cleared, records } = v;
  if (Array.isArray(cleared)) p.cleared = STAGES10.map((s) => s.id).filter((n) => cleared.includes(n));
  if (Array.isArray(records)) p.records = STAGES10.map(({ id }) => (records[id] && typeof records[id] === 'object' && p.cleared.includes(id) ? record10(id, records[id]) : null));
  const best = (v.best ?? {}) as Record<string, unknown>;
  const n = (x: unknown): number => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? Math.min(1e6, Math.floor(x)) : 0);
  p.best = { score: n(best.score), sec: n(best.sec) };
  p.next = isStage10(v.next) && isUnlocked10(p, v.next) ? v.next : open(p);
  return p;
}

/** 막을 끝냈다. 기록을 남기고 다음 막을 연다. 앞 막을 다시 해도 갈 곳은 되돌아가지 않고, 이어받은 완료 막은 건너뛴다. */
export function markCleared10(p: Progress10, stage: Stage10No, record: unknown): Progress10 {
  const replay = isDone10(p);
  if (!p.cleared.includes(stage)) p.cleared = [...p.cleared, stage].sort((a, b) => a - b);
  p.records[stage] = record10(stage, record);
  if (replay) p.next = ((stage + 1) % STAGES10.length) as Stage10No;
  else if (isDone10(p)) p.next = 0;
  else {
    const after = Math.max(p.next, stage === LAST ? 0 : stage + 1) as Stage10No;
    p.next = p.cleared.includes(after) ? open(p) : after;
  }
  return p;
}
/** 마지막 막을 끝낸 뒤의 총평. 열 막을 모두 끝냈을 때만 최고 기록을 고친다. */
export function settle10(p: Progress10): Final {
  const [score, sec] = [total10(p.records), Math.round(totalSec10(p.records))];
  if (!isDone10(p)) return { score, sec, best: false };
  const best = score > p.best.score;
  p.best = { score: Math.max(score, p.best.score), sec: p.best.sec && sec ? Math.min(p.best.sec, sec) : p.best.sec || sec };
  return { score, sec, best };
}
/** 타이틀과 캠페인 시트의 이어 하기 문구 */
export function continueLabel10(p: Progress10): string {
  if (p.next > 0) return `이어 하기 · ${stageName10(p.next)}`;
  return isDone10(p) ? '완료 — 다시 하기' : '서막부터';
}
/** 시트의 막 카드에 적는 상태 */
export function stageStatus10(p: Progress10, stage: Stage10No): StageStatus {
  if (!isUnlocked10(p, stage)) return 'locked';
  if (stage === p.next && !isDone10(p)) return 'next';
  return p.cleared.includes(stage) ? 'cleared' : 'open';
}

/* ---------- 새 막의 무전 ---------- */
/** 장면마다의 조건을 받아, 지금 틀 장면을 고르는 함수를 만든다. 놓인 순서가 곧 급한 순서다. */
function cues<T extends { time: number }>(when: Readonly<Record<string, (m: T) => boolean>>): (m: T, d: Dialogue) => Scene | null {
  const list = Object.keys(when).map((id) => CAMPAIGN10.scenes.find((s) => s.id === id)!);
  return (m, d) => list.find((s) => d.ready(s, m.time) && when[s.id]!(m)) ?? null;
}
export const airdropScene = cues<Airdrop>({
  'c10-air-done': (a) => a.done,
  'c10-air-low': (a) => a.lineHp <= 40 && !a.over,
  'c10-air-last': (a) => a.wave === a.waves && !a.over,
  'c10-air-land': (a) => a.landed > 0 && !a.over,
  'c10-air-start': (a) => a.wave > 0 && a.wave < 3,
});
export const bomberScene = cues<Bomber>({
  'c10-gun-done': (b) => b.done,
  'c10-gun-low': (b) => b.formation <= 35 && !b.over,
  'c10-gun-bomb': (b) => b.bombed && !b.over,
  'c10-gun-hurt': (b) => b.formation <= 75 && !b.over,
  'c10-gun-start': (b) => b.wave === 1,
});
/** won: 마을의 적 소대를 이겼는지 */
export const dropScene = cues<{ time: number; drop: Drop; won: boolean }>({
  'c10-drop-done': ({ won }) => won,
  'c10-drop-ground': ({ drop, won }) => drop.phase === 'ground' && !won,
  'c10-drop-lit': ({ drop }) => drop.phase === 'fall' && drop.expose > 0.5,
  'c10-drop-fall': ({ drop }) => drop.phase === 'fall' && drop.canopy === 1,
  'c10-drop-go': ({ drop }) => drop.green && drop.phase !== 'ground',
  'c10-drop-door': ({ drop }) => drop.phase === 'plane' && drop.door > 0,
});
export const duelScene = cues<Dogfight>({
  'c10-duel-done': (g) => g.done,
  'c10-duel-low': (g) => g.me.hp <= 40 && !g.over,
  'c10-duel-last': (g) => g.wave === g.waves && g.foes.length === 1 && !g.over,
  'c10-duel-more': (g) => g.wave > 1 && !g.over,
  'c10-duel-start': (g) => g.wave === 1,
});

/* ---------- 상태 기계 ---------- */
export type Phase10 = 'idle' | StageKey10 | 'tank-intro' | 'card' | 'failed' | 'ending';
/** 막마다 처음 들어가는 단계 */
export const ENTRY10: readonly Phase10[] = KEYS.map((k) => (k === 'tank' ? 'tank-intro' : k));

/** 여섯 막의 흐름을 그대로 잇고 새 막을 사이에 끼운다. 서막→제1막→제2막만 카드 없이 이어진다. */
export class Flow10 {
  phase: Phase10 = 'idle';
  stage: Stage10No = 0;
  /** 이 단계에 들어온 뒤의 시간 */
  elapsed = 0;

  get active(): boolean {
    return this.phase !== 'idle';
  }
  /** 카드 다음에 이어질 막 */
  get after(): Stage10No {
    return Math.min(this.stage + 1, LAST) as Stage10No;
  }
  /** 지금 갈 수 있는 단계. 어디서든 reset으로 나갈 수 있다. */
  get exits(): readonly Phase10[] {
    switch (this.phase) {
      case 'idle': return ENTRY10;
      case 'naval': return ['assault'];
      case 'assault': return ['aa', 'failed'];
      case 'tank-intro': return ['tank'];
      case 'card': return [ENTRY10[this.after]!];
      // 실패한 막만 다시 할 수 있다
      case 'failed': return [KEYS[this.stage]!];
      case 'cliff': return ['ending', 'failed'];
      case 'ending': return ['naval'];
      default: return ['card', 'failed'];
    }
  }
  go(to: Phase10): boolean {
    if (!this.exits.includes(to)) return false;
    const n = to === 'tank-intro' ? 3 : KEYS.indexOf(to as StageKey10);
    if (n >= 0) this.stage = n as Stage10No;
    this.phase = to;
    this.elapsed = 0;
    return true;
  }
  reset(): void {
    this.phase = 'idle';
    this.elapsed = 0;
  }
}
