import { CAMPAIGN, DIARIES, LOGS, type Act, type ActNo, type Scene } from '../story';
import type { Dialogue } from './dialogue';
import { JAMMERS } from './jammer';
import type { Sim } from './sim';

export const ACTS = CAMPAIGN.acts;
export const actOf = (no: ActNo): Act => ACTS[no - 1]!;
export const SCENES: readonly (Scene & { act: ActNo })[] = ACTS.flatMap((a) => a.scenes.map((s) => ({ ...s, act: a.no })));
/** 해금되는 글 전부: 작전 일지와 분대원의 기록 */
export const JOURNAL: readonly { id: string; act: ActNo; on: string }[] = [...LOGS, ...DIARIES.map((d) => ({ ...d, on: 'clear' }))];

/* ---------- 저장되는 진행 ---------- */
export interface Progress {
  /** 다음에 시작할 막 */
  act: ActNo;
  cleared: ActNo[];
  /** 들은 장면과 열린 일지 */
  scenes: string[];
  journal: string[];
}
export const freshProgress = (): Progress => ({ act: 1, cleared: [], scenes: [], journal: [] });
const isAct = (n: unknown): n is ActNo => n === 1 || n === 2 || n === 3;

/** 저장된 글을 읽는다. 망가졌거나 모르는 값은 버리고, 읽을 수 없으면 처음부터다. */
export function readProgress(raw: string | null): Progress {
  let v: Partial<Record<keyof Progress, unknown>> | null;
  try {
    v = JSON.parse(raw ?? 'null');
  } catch {
    return freshProgress();
  }
  const known = <T>(list: unknown, all: readonly T[]): T[] => (Array.isArray(list) ? all.filter((x) => list.includes(x)) : []);
  return {
    act: isAct(v?.act) ? v.act : 1,
    cleared: known(v?.cleared, ACTS.map((a) => a.no)),
    scenes: known(v?.scenes, SCENES.map((s) => s.id)),
    journal: known(v?.journal, JOURNAL.map((j) => j.id)),
  };
}
export function progressLabel(p: Progress): string {
  if (p.act > 1) return `이어하기 · 제${p.act}막`;
  return p.cleared.length === ACTS.length ? '완료 — 다시 보기' : '제1막부터';
}
export const isFresh = (p: Progress): boolean => p.act === 1 && !p.cleared.length && !p.scenes.length;

/** 조건이 맞는 일지를 연다. 새로 열린 것의 id를 돌려준다. */
function unlock(p: Progress, open: (j: (typeof JOURNAL)[number]) => boolean): string[] {
  const ids = JOURNAL.filter((j) => open(j) && !p.journal.includes(j.id)).map((j) => j.id);
  p.journal.push(...ids);
  return ids;
}
/** 장면을 들었다. 그 장면에 묶인 일지가 함께 열린다. */
export function hearScene(p: Progress, id: string): string[] {
  if (!p.scenes.includes(id)) p.scenes.push(id);
  return unlock(p, (j) => j.on === id);
}
/** 막을 끝냈다. 못 들은 장면에 묶인 것까지 그 막의 일지가 모두 열리고, 다음 막으로 넘어간다. */
export function clearAct(p: Progress, act: ActNo): string[] {
  if (!p.cleared.includes(act)) p.cleared = [...p.cleared, act].sort();
  p.act = act === 3 ? 1 : ((act + 1) as ActNo);
  return unlock(p, (j) => j.act === act);
}
export const unlockAll = (p: Progress): string[] => {
  p.scenes = SCENES.map((s) => s.id);
  return unlock(p, () => true);
};
/** 잠긴 글 옆에 적는 해금 조건 */
export function lockHint(act: ActNo, on: string): string {
  const scene = SCENES.find((s) => s.id === on);
  return scene ? `제${act}막 전투 중 무전 「${scene.title}」에서 열림` : `제${act}막을 끝내면 열림`;
}

/* ---------- 막의 목표 ---------- */
export interface Objective {
  id: string;
  /** HUD 칸에 들어가는 짧은 이름 */
  short: string;
  label: string;
  done: boolean;
  /** 0..1 */
  progress: number;
  optional?: true;
}
const SOLO_KILLS = 8;

/** sim이 없으면 아직 시작하지 않은 막의 목표다 (브리핑 카드) */
export function objectives(act: ActNo, sim: Sim | null): Objective[] {
  const stage = (n: number, short: string, label: string): Objective => {
    const s = sim?.front?.stages()[n];
    return { id: s?.id ?? `stage-${n + 1}`, short, label, done: s?.status === 'captured', progress: s?.progress ?? 0 };
  };
  const extra = (id: string, short: string, label: string, have: number, need: number): Objective =>
    ({ id, short, label, done: have >= need, progress: Math.min(1, have / need), optional: true });
  if (act === 1) {
    return [
      stage(0, 'A', '해변 교두보 A 점령'),
      stage(1, 'B', '방벽 돌파구 B 점령'),
      extra('bunker', '토치카', '토치카 1기 이상 파괴', sim?.pillboxes.filter((b) => !b.alive).length ?? 0, 1),
    ];
  }
  if (act === 2) {
    const b = sim?.points[1];
    const down = sim?.jammers.filter((j) => !j.alive).length ?? 0;
    return [
      { id: 'tower', short: 'B', label: '시계탑 광장 B 점령', done: b?.owner === 'ally', progress: b ? (b.value + 1) / 2 : 0 },
      { id: 'jammers', short: `중계기 ${down}/${JAMMERS.length}`, label: '차단 중계기 3기 파괴', done: down === JAMMERS.length, progress: down / JAMMERS.length },
      extra('solo', '처치', `적 ${SOLO_KILLS}명 직접 처치`, sim?.player.kills ?? 0, SOLO_KILLS),
    ];
  }
  const up = sim?.uplink;
  return [
    stage(2, 'C', '절벽 관측소 C 점령'),
    { id: 'uplink', short: '송신', label: '지원 요청 송신', done: !!up?.done, progress: up?.progress ?? 0 },
    extra('cobra', '코브라', '코브라 저지', sim?.soldiers.find((s) => s.name === '코브라')?.deaths ?? 0, 1),
  ];
}

/* ---------- 장면이 나오는 때 ---------- */
export interface Beat {
  sim: Sim;
  /** 그 장면이 끝난 뒤 지난 시간. 아직이면 -1. */
  since: (id: string) => number;
}
const near = (i: number, r: number) => ({ sim: { player: p, points, front } }: Beat): boolean => {
  const q = points[i]!;
  return p.alive && (!front || front.stage === i + 1) && Math.hypot(q.x - p.x, q.z - p.z) < q.r + r;
};
const tickets = (over: number, upTo: number) => ({ sim }: Beat): boolean => sim.tickets.ally > over && sim.tickets.ally <= upTo;
const down = (n: number) => ({ sim }: Beat): boolean => sim.jammers.filter((j) => !j.alive).length === n;
const goal = ({ sim }: Beat): boolean => sim.goalMet;
const start = (): boolean => true;

/** 장면마다의 조건. 놓인 순서가 곧 급한 순서다. 그 순간에만 참이라, 때를 놓친 장면은 나오지 않는다. */
export const WHEN: Readonly<Record<string, (b: Beat) => boolean>> = {
  'a1-start': start,
  'a1-take-a': ({ sim }) => sim.front!.stage === 2,
  'a1-end': goal,
  'a1-ally50': tickets(0, 50),
  'a1-ally100': tickets(50, 100),
  'a1-near-a': near(0, 6),
  'a1-pinned': ({ sim, since }) => since('a1-water') > 0 && sim.time - sim.pinnedAt < 8,
  'a1-water': ({ sim }) => sim.front!.stage === 1 && sim.player.x < -34,
  'a1-wire': ({ sim }) => sim.front!.stage === 1 && sim.player.x > -41,
  'a1-smoke': ({ sim, since }) => sim.front!.stage === 1 && since('a1-start') > 14,
  'a1-bunker': ({ sim }) => sim.pillboxes.some((b) => !b.alive),
  'a1-flank': ({ sim }) => sim.front!.stage === 2 && sim.pillboxes[1]!.alive,
  'a1-near-b': near(1, 7),
  'a1-lead': ({ sim }) => sim.front!.stage === 2 && sim.player.x > -14,
  'a1-wiretap': ({ sim, since }) => sim.front!.stage === 2 && since('a1-lead') > 0,

  'a2-start': start,
  'a2-end': goal,
  'a2-jam1': down(1),
  'a2-jam2': down(2),
  'a2-jam3': down(3),
  'a2-ally50': tickets(0, 50),
  'a2-ally100': tickets(50, 100),
  'a2-take-b': ({ sim }) => sim.points[1]!.owner === 'ally' && sim.jam > 0,
  'a2-near-b': near(1, 12),
  'a2-static': ({ sim }) => sim.jam > 0,
  'a2-map': ({ sim, since }) => sim.jam > 0 && since('a2-static') > 12,
  'a2-taunt': ({ since }) => since('a2-map') > 18,

  'a3-start': start,
  'a3-take-c': ({ sim }) => sim.front!.done,
  'a3-uplink': ({ sim }) => sim.uplink.active,
  'a3-end': goal,
  'a3-remind': ({ sim, since }) => since('a3-take-c') > 9 && !sim.uplink.active && !sim.uplink.done,
  'a3-ally50': tickets(0, 50),
  'a3-ally100': tickets(50, 100),
  'a3-near-c': near(2, 9),
  'a3-climb': ({ sim }) => !sim.front!.done && sim.player.x > 24,
  'a3-cobra': ({ sim, since }) => !sim.front!.done && since('a3-start') > 22,
  'a3-line': ({ sim, since }) => !sim.front!.done && since('a3-cobra') > 20,
};
const URGENT = Object.keys(WHEN).map((id) => SCENES.find((s) => s.id === id)!);
/** 지금 틀 장면 */
export function nextScene(act: ActNo, sim: Sim, d: Dialogue): Scene | null {
  const beat: Beat = { sim, since: (id) => d.since(id, sim.time) };
  return URGENT.find((s) => s.act === act && d.ready(s, sim.time) && WHEN[s.id]!(beat)) ?? null;
}
