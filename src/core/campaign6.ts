import { CAMPAIGN6, type ActNo, type Scene, type StageBrief, type StageNo } from '../story';
import { actOf } from './campaign';
import type { Dialogue } from './dialogue';
import { clamp, lerp, smooth } from './math';
import type { TankBattle } from './tank';

export type { StageNo };
export type StageKey = 'naval' | 'assault' | 'aa' | 'tank' | 'city' | 'cliff';
export interface Stage6 extends Pick<StageBrief, 'title' | 'code' | 'time' | 'place'> {
  id: StageNo;
  key: StageKey;
  /** "서막", "제3막" */
  no: string;
  blurb: string;
  /** 그대로 가져온 기존 막. 작전 일지도 이 번호로 열린다. */
  act: ActNo | null;
  /** 이 막을 여는 조건 */
  lock: string;
}
const KEYS: readonly StageKey[] = ['naval', 'assault', 'aa', 'tank', 'city', 'cliff'];
const ACT: readonly (ActNo | null)[] = [null, 1, null, null, 2, 3];
/** 여섯 막. 글은 story.ts에서 온다. */
export const STAGES6: readonly Stage6[] = CAMPAIGN6.stages.map(({ no, blurb }, i) => {
  const id = i as StageNo;
  const act = ACT[i]!;
  const { title, code, time, place } = act ? actOf(act) : CAMPAIGN6.briefs[id as 0 | 2 | 3];
  return { id, key: KEYS[i]!, no, title, code, time, place, blurb, act, lock: i ? `${CAMPAIGN6.stages[i - 1]!.no}을 끝내면 열림` : '' };
});
export const stageName = (n: StageNo): string => `${STAGES6[n]!.no} ${STAGES6[n]!.title}`;
export const isStage = (n: unknown): n is StageNo => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n < STAGES6.length;

/* ---------- 막마다의 기록 ---------- */
/** 막마다 적어 두는 숫자. sec는 걸린 시간(초). */
export const FIELDS = {
  0: ['fired', 'hits', 'bunkers', 'sec'],
  1: ['points', 'kills', 'deaths', 'sec'],
  2: ['kills', 'total', 'accuracy', 'streak', 'sec'],
  3: ['barricades', 'barricadeAll', 'enemies', 'enemyAll', 'gate', 'shots', 'hits', 'hp', 'mates', 'sec'],
  4: ['jammers', 'point', 'kills', 'deaths', 'sec'],
  5: ['uplink', 'kills', 'deaths', 'sec'],
} as const satisfies Record<StageNo, readonly string[]>;
export type Record6 = Readonly<Record<string, number>>;
type Records = (Record6 | null)[];
/** 빈칸과 이상한 값을 0으로 채워 그 막의 칸만 남긴다 */
export function record6(stage: StageNo, raw: unknown): Record6 {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return Object.fromEntries(FIELDS[stage].map((k) => {
    const n = v[k];
    return [k, typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.min(1e6, Math.round(n * 100) / 100) : 0];
  }));
}

/** 이 시간(초) 안에 끝낸 만큼 막마다 점수가 붙는다 */
export const PAR: readonly number[] = [120, 300, 180, 300, 420, 300];
const SCORE: Record<StageNo, (r: Record6) => number> = {
  0: (r) => r.bunkers! * 200 + rate(r.hits!, r.fired!) * 400,
  1: (r) => r.points! * 300 + r.kills! * 40 - Math.min(r.deaths!, 8) * 40,
  2: (r) => r.kills! * 50 + r.accuracy! * 500 + r.streak! * 30,
  3: (r) => r.barricades! * 100 + r.enemies! * 100 + r.gate! * 300 + rate(r.hits!, r.shots!) * 300 + r.hp! * 3 + r.mates! * 100,
  4: (r) => r.jammers! * 200 + r.point! * 300 + r.kills! * 40 - Math.min(r.deaths!, 8) * 40,
  5: (r) => r.uplink! * 800 + r.kills! * 40 - Math.min(r.deaths!, 8) * 40,
};
const rate = (a: number, b: number): number => (b > 0 ? Math.min(1, a / b) : 0);
/** 막 하나의 점수. 기록이 없으면 0. */
export function stageScore(stage: StageNo, r: Record6 | null | undefined): number {
  if (!r) return 0;
  const full = record6(stage, r);
  return Math.max(0, Math.round(SCORE[stage](full) + (full.sec ? Math.max(0, PAR[stage]! - full.sec) * 2 : 0)));
}
/** 여섯 막의 점수에, 모두 끝냈다면 30분 안에 마친 만큼의 시간 점수를 더한다 */
export function total6(records: readonly (Record6 | null | undefined)[]): number {
  const sum = STAGES6.reduce((n, s) => n + stageScore(s.id, records[s.id]), 0);
  return sum + (STAGES6.every((s) => records[s.id]) ? Math.max(0, Math.round(1800 - totalSec(records))) : 0);
}
export const totalSec = (records: readonly (Record6 | null | undefined)[]): number => STAGES6.reduce((n, s) => n + (records[s.id]?.sec ?? 0), 0);

export const clock = (sec: number): string => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
/** 기록 카드에 적는 줄 */
export function recordRows(stage: StageNo, raw: Record6 | null): [label: string, value: string][] {
  if (!raw) return [['기록', '없음']];
  const r = record6(stage, raw) as Record<string, number>;
  const time: [string, string] = ['시간', clock(r.sec!)];
  const pct = (k: number): string => `${Math.round(k * 100)}%`;
  switch (stage) {
    case 0: return [['토치카', `${r.bunkers}/3`], ['명중/발사', `${r.hits}/${r.fired}`], time];
    case 1: return [['A · B 점령', `${r.points}/2`], ['처치', `${r.kills}`], ['사망', `${r.deaths}`], time];
    case 2: return [['격추', `${r.kills}/${r.total}`], ['명중률', pct(r.accuracy!)], ['최고 연속', `${r.streak}`], time];
    case 3: return [['바리케이드', `${r.barricades}/${r.barricadeAll}`], ['적 차량·진지', `${r.enemies}/${r.enemyAll}`], ['관문', r.gate ? '확보' : '미확보'], ['명중/발사', `${r.hits}/${r.shots}`], ['내구도', `${r.hp}`], time];
    case 4: return [['중계기', `${r.jammers}/3`], ['시계탑 B', r.point ? '점령' : '미점령'], ['처치', `${r.kills}`], time];
    default: return [['송신', r.uplink ? '완료' : '미완료'], ['처치', `${r.kills}`], ['사망', `${r.deaths}`], time];
  }
}

/* ---------- 저장되는 진행 ---------- */
export interface Progress6 {
  /** 다음에 시작할 막 */
  next: StageNo;
  cleared: StageNo[];
  records: Records;
  /** 끝까지 마친 최고 총점과 가장 빠른 시간(초). 아직이면 0. */
  best: { score: number; sec: number };
}
export const freshProgress6 = (): Progress6 => ({ next: 0, cleared: [], records: STAGES6.map(() => null), best: { score: 0, sec: 0 } });
export const isDone = (p: Progress6): boolean => p.cleared.length === STAGES6.length;
export const isFresh6 = (p: Progress6): boolean => !p.cleared.length && p.next === 0;
/** 첫 막은 늘 열려 있고, 나머지는 바로 앞 막을 끝내면 열린다 */
export const isUnlocked = (p: Progress6, stage: number): boolean =>
  isStage(stage) && (stage === 0 || p.cleared.includes(stage) || p.cleared.includes((stage - 1) as StageNo));

/** 저장된 글을 읽는다. 망가진 값은 칸마다 기본값으로 되돌리고, 잠긴 막을 가리키면 열린 막으로 옮긴다. */
export function readProgress6(raw: string | null): Progress6 {
  let v: Record<string, unknown> | null;
  try {
    v = JSON.parse(raw ?? 'null');
  } catch {
    return freshProgress6();
  }
  if (!v || typeof v !== 'object') return freshProgress6();
  const p = freshProgress6();
  const { cleared, records } = v;
  if (Array.isArray(cleared)) p.cleared = STAGES6.map((s) => s.id).filter((n) => cleared.includes(n));
  if (Array.isArray(records)) p.records = STAGES6.map(({ id }) => (records[id] && typeof records[id] === 'object' && p.cleared.includes(id) ? record6(id, records[id]) : null));
  const best = (v.best ?? {}) as Record<string, unknown>;
  const n = (x: unknown): number => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? Math.min(1e6, Math.floor(x)) : 0);
  p.best = { score: n(best.score), sec: n(best.sec) };
  p.next = isStage(v.next) && isUnlocked(p, v.next) ? v.next : open(p);
  return p;
}
/** 아직 끝내지 않은 첫 막. 모두 끝냈으면 서막. */
const open = (p: Progress6): StageNo => STAGES6.find((s) => !p.cleared.includes(s.id))?.id ?? 0;

/** 막을 끝냈다. 기록을 남기고 다음 막을 연다. 다 끝낸 뒤의 재도전이 아니라면 앞 막을 다시 해도 갈 곳은 되돌아가지 않는다. */
export function markCleared(p: Progress6, stage: StageNo, record: unknown): Progress6 {
  const replay = isDone(p);
  if (!p.cleared.includes(stage)) p.cleared = [...p.cleared, stage].sort((a, b) => a - b);
  p.records[stage] = record6(stage, record);
  const after = ((stage + 1) % STAGES6.length) as StageNo;
  p.next = replay ? after : isDone(p) ? 0 : (Math.max(p.next, after) as StageNo);
  return p;
}
export interface Final {
  score: number;
  sec: number;
  /** 최고 총점을 갈아 치웠는지 */
  best: boolean;
}
/** 마지막 막을 끝낸 뒤의 총평. 최고 기록을 고친다. */
export function settle6(p: Progress6): Final {
  const [score, sec] = [total6(p.records), Math.round(totalSec(p.records))];
  const best = score > p.best.score;
  p.best = { score: Math.max(score, p.best.score), sec: p.best.sec && sec ? Math.min(p.best.sec, sec) : p.best.sec || sec };
  return { score, sec, best };
}
/** 타이틀과 캠페인 시트의 이어 하기 문구 */
export function continueLabel(p: Progress6): string {
  if (p.next > 0) return `이어 하기 · ${stageName(p.next)}`;
  return isDone(p) ? '완료 — 다시 하기' : '서막부터';
}
export type StageStatus = 'cleared' | 'next' | 'open' | 'locked';
/** 시트의 막 카드에 적는 상태 */
export function stageStatus(p: Progress6, stage: StageNo): StageStatus {
  if (!isUnlocked(p, stage)) return 'locked';
  if (stage === p.next && !isDone(p)) return 'next';
  return p.cleared.includes(stage) ? 'cleared' : 'open';
}

/* ---------- 상태 기계 ---------- */
export type Phase6 = 'idle' | StageKey | 'tank-intro' | 'card' | 'failed' | 'ending';
/** 여기서 갈 수 있는 다음 단계. 어디서든 idle로 나갈 수 있고, idle에서는 막의 첫 단계로만 들어간다. */
const NEXT6: Record<Phase6, readonly Phase6[]> = {
  idle: ['naval', 'assault', 'aa', 'tank-intro', 'city', 'cliff'],
  naval: ['assault'],
  assault: ['aa', 'failed'],
  aa: ['card', 'failed'],
  'tank-intro': ['tank'],
  tank: ['card', 'failed'],
  card: ['tank-intro', 'city', 'cliff'],
  city: ['card', 'failed'],
  cliff: ['ending', 'failed'],
  failed: ['assault', 'aa', 'tank', 'city', 'cliff'],
  ending: ['naval'],
};
/** 막마다 처음 들어가는 단계 */
export const ENTRY: readonly Phase6[] = ['naval', 'assault', 'aa', 'tank-intro', 'city', 'cliff'];

/* ---------- 전차에 오르는 컷신 ---------- */
type At6 = readonly [x: number, y: number, z: number, lx: number, ly: number, lz: number];
/** 물가의 전차 셋 → 뒤를 따라 방벽으로 → 밭과 마을 위를 날아 능선으로 → 전선 관문 */
export const INTRO: readonly { sec: number; from: At6; to: At6 }[] = [
  { sec: 4.6, from: [-27, 2.6, 9, -45, 1.2, -1], to: [-30, 4.8, -13, -45, 1.4, 0] },
  { sec: 4.4, from: [-64, 5.5, 5, 0, 4, 0], to: [-55, 8, 2, 20, 4, 0] },
  { sec: 6, from: [14, 17, 12, 64, 4, -4], to: [98, 30, 10, 150, 6, -4] },
  { sec: 4, from: [180, 21, 20, 226, 7, 0], to: [198, 15, 9, 232, 7, 0] },
];
export const INTRO_SEC = INTRO.reduce((n, c) => n + c.sec, 0);
/** 컷신의 그 순간 구도 */
export function introView(time: number): At6 {
  let t = clamp(time, 0, INTRO_SEC);
  let i = 0;
  while (i < INTRO.length - 1 && t >= INTRO[i]!.sec) t -= INTRO[i++]!.sec;
  const { sec, from, to } = INTRO[i]!;
  const k = smooth(0, sec, t);
  return from.map((v, n) => lerp(v, to[n]!, k)) as unknown as At6;
}

/* ---------- 전차 전선의 무전 ---------- */
/** 장면마다의 조건. 놓인 순서가 곧 급한 순서다. 지나간 자리의 이야기는 다시 나오지 않는다. */
const WHEN6: Readonly<Record<string, (b: TankBattle) => boolean>> = {
  'c6-secured': (b) => b.gate.secured,
  'c6-open': (b) => b.gateOpen && !b.gate.secured,
  'c6-low': (b) => b.me.alive && b.me.hp <= 35,
  'c6-mate': (b) => b.mates.some((m) => !m.alive),
  'c6-gate': (b) => b.barricades[3]!.destroyed && !b.gateOpen,
  'c6-reserve': (b) => b.me.x > 142 && !b.gateOpen,
  'c6-pass': (b) => b.me.x > 121 && b.me.x < 160,
  'c6-ridge': (b) => b.me.x > 80 && b.me.x < 118 && b.enemies.some((e) => e.id === 'G2' && e.alive),
  'c6-village': (b) => b.me.x > 50 && b.me.x < 84,
  'c6-breach': (b) => b.me.x > 7 && b.me.x < 50,
  'c6-beach': (b) => b.barricades[0]!.destroyed && b.me.x < 2,
  'c6-start': (b) => b.me.x < 2,
};
const CUES = Object.keys(WHEN6).map((id) => CAMPAIGN6.scenes.find((s) => s.id === id)!);
/** 전차에서 지금 틀 장면 */
export const nextScene6 = (b: TankBattle, d: Dialogue): Scene | null => CUES.find((s) => d.ready(s, b.time) && WHEN6[s.id]!(b)) ?? null;

export class Flow6 {
  phase: Phase6 = 'idle';
  stage: StageNo = 0;
  /** 이 단계에 들어온 뒤의 시간 */
  elapsed = 0;

  get active(): boolean {
    return this.phase !== 'idle';
  }
  /** 맵을 바꾸기 전에 쉬어 가는 카드에서 이어질 막 */
  get after(): StageNo {
    return Math.min(this.stage + 1, STAGES6.length - 1) as StageNo;
  }
  go(to: Phase6): boolean {
    if (!NEXT6[this.phase].includes(to)) return false;
    // 실패한 막만 다시 할 수 있고, 카드 다음은 바로 뒤의 막이다
    if (this.phase === 'failed' && to !== STAGES6[this.stage]!.key) return false;
    if (this.phase === 'card' && to !== ENTRY[this.after]) return false;
    const n = STAGES6.findIndex((s) => s.key === to);
    if (n >= 0) this.stage = n as StageNo;
    else if (to === 'tank-intro') this.stage = 3;
    this.phase = to;
    this.elapsed = 0;
    return true;
  }
  reset(): void {
    this.phase = 'idle';
    this.elapsed = 0;
  }
}
