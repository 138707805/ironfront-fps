import { clamp, smooth } from './math';
import type { PlayerInput } from './sim';

/** 폭약을 놓는 몸짓. 규칙이 세는 진행(0..1)에서 자세와 손동작을 그대로 뽑아낸다. */
export const PLANT = {
  /** 무릎을 꿇고, 가방을 내려놓고, 선을 잇고, 등을 켜 확인한다 */
  steps: { kneel: [0, 0.16], place: [0.16, 0.42], wire: [0.42, 0.8], arm: [0.8, 1] },
  /** 낮아지는 눈높이(m)와 내려다보는 각 */
  sink: 0.68,
  gaze: -0.72,
  /** 손이 묶인 동안 맞으면: 되돌아가는 진행, 손을 놓치는 시간(초), 더 아픈 몫 */
  back: 0.35,
  stun: 0.9,
  extra: 0.35,
  /** 손이 묶인 동안 걷는 빠르기의 배율 */
  creep: 0.22,
  /** 등이 깜빡이는 빠르기(초당) */
  blink: 5,
} as const;
export const PLANT_ORDER = ['kneel', 'place', 'wire', 'arm'] as const;
export type PlantStep = (typeof PLANT_ORDER)[number];
export const PLANT_NAME: Record<PlantStep, string> = { kneel: '무릎', place: '거치', wire: '결선', arm: '점등' };

/** 발전기 같은 동력에 시한 교란기를 붙이는 몸짓. 폭약을 놓는 자세를 이어받되 손에 든 것과 끝맺음이 다르다: 붙이고, 배선하고, 타이머를 돌려 놓고 물러난다 */
export const RIG = {
  steps: { crouch: [0, 0.14], attach: [0.14, 0.4], route: [0.4, 0.68], timer: [0.68, 1] },
  sink: 0.6,
  gaze: -0.66,
} as const;
export const RIG_ORDER = ['crouch', 'attach', 'route', 'timer'] as const;
export type RigStep = (typeof RIG_ORDER)[number];
export const RIG_NAME: Record<RigStep, string> = { crouch: '무릎', attach: '부착', route: '배선', timer: '타이머' };

/** 전자 장비(중계기·레이더)를 해킹하는 몸짓: 서서 단말을 꺼내 포트에 케이블을 꽂고, 화면을 두드리고, 접속 등을 확인한다 */
export const HACK = {
  steps: { device: [0, 0.18], cable: [0.18, 0.4], code: [0.4, 0.84], access: [0.84, 1] },
  sink: 0.16,
  gaze: -0.34,
} as const;
export const HACK_ORDER = ['device', 'cable', 'code', 'access'] as const;
export type HackStep = (typeof HACK_ORDER)[number];
export const HACK_NAME: Record<HackStep, string> = { device: '단말', cable: '케이블', code: '해킹', access: '접속' };

/** 기계 장치(대공 진지)를 못 쓰게 만드는 몸짓: 서서 허리만 굽혀 덮개를 열고, 레버를 돌려 동력을 끊고, 신관을 뽑고, 차단기를 내린다 */
export const TAMPER = {
  steps: { open: [0, 0.22], cut: [0.22, 0.62], pull: [0.62, 0.86], check: [0.86, 1] },
  sink: 0.3,
  gaze: -0.5,
} as const;
export const TAMPER_ORDER = ['open', 'cut', 'pull', 'check'] as const;
export type TamperStep = (typeof TAMPER_ORDER)[number];
export const TAMPER_NAME: Record<TamperStep, string> = { open: '덮개', cut: '레버', pull: '신관', check: '차단' };

/** 지도 같은 것을 손에 넣는 몸짓: 손을 뻗어 집고, 들어 올려 접고, 품에 넣는다 */
export const TAKE = {
  steps: { reach: [0, 0.3], lift: [0.3, 0.6], fold: [0.6, 0.86], stow: [0.86, 1] },
  sink: 0.2,
  gaze: -0.4,
} as const;
export const TAKE_ORDER = ['reach', 'lift', 'fold', 'stow'] as const;
export type TakeStep = (typeof TAKE_ORDER)[number];
export const TAKE_NAME: Record<TakeStep, string> = { reach: '집기', lift: '들기', fold: '접기', stow: '넣기' };

/** 두 손으로 하는 일의 갈래: 폭탄 설치, 시한 교란기 부착, 전자 장비 해킹, 기계 장치 무력화, 물건 확보 */
export type WorkKind = 'bomb' | 'rig' | 'hack' | 'tamper' | 'take';
export type WorkStep = PlantStep | RigStep | HackStep | TamperStep | TakeStep;
export type PlantPhase = 'idle' | PlantStep | 'armed';
export type WorkPhase = 'idle' | WorkStep | 'armed';

export interface WorkSpec {
  order: readonly WorkStep[];
  steps: Record<string, readonly [number, number]>;
  /** 몸을 낮추는 눈높이(m), 내려다보는 각 */
  sink: number;
  gaze: number;
  /** 무릎까지 꿇는지 */
  kneel: boolean;
  /** 확인 등이 깜빡이는 자세 */
  lamp?: WorkStep;
}
export const WORK: Record<WorkKind, WorkSpec> = {
  bomb: { order: PLANT_ORDER, steps: PLANT.steps, sink: PLANT.sink, gaze: PLANT.gaze, kneel: true, lamp: 'arm' },
  rig: { order: RIG_ORDER, steps: RIG.steps, sink: RIG.sink, gaze: RIG.gaze, kneel: true, lamp: 'timer' },
  hack: { order: HACK_ORDER, steps: HACK.steps, sink: HACK.sink, gaze: HACK.gaze, kneel: false, lamp: 'access' },
  tamper: { order: TAMPER_ORDER, steps: TAMPER.steps, sink: TAMPER.sink, gaze: TAMPER.gaze, kneel: false },
  take: { order: TAKE_ORDER, steps: TAKE.steps, sink: TAKE.sink, gaze: TAKE.gaze, kneel: false },
};
/** 네 칸 표시에 적는 자세의 이름 */
export const WORK_NAMES: Record<WorkKind, readonly string[]> = {
  bomb: PLANT_ORDER.map((k) => PLANT_NAME[k]),
  rig: RIG_ORDER.map((k) => RIG_NAME[k]),
  hack: HACK_ORDER.map((k) => HACK_NAME[k]),
  tamper: TAMPER_ORDER.map((k) => TAMPER_NAME[k]),
  take: TAKE_ORDER.map((k) => TAKE_NAME[k]),
};

export const workNames = (kind: WorkKind): readonly string[] => WORK_NAMES[kind];

export interface PlantMotion {
  /** 어떤 일의 몸짓인지. 폭탄 설치만 'bomb'이다 */
  kind: WorkKind;
  phase: WorkPhase;
  /** 전체 진행과 지금 자세 안에서의 진행 0..1 */
  progress: number;
  t: number;
  /** 총을 쏘지 못하고 맞으면 손을 놓친다 */
  vulnerable: boolean;
  kneeling: boolean;
  /** 몸을 낮춘 정도 0..1 */
  sink: number;
  /** 확인 등이 켜져 있는지 */
  led: boolean;
}
export const IDLE_MOTION: PlantMotion = { kind: 'bomb', phase: 'idle', progress: 0, t: 0, vulnerable: false, kneeling: false, sink: 0, led: false };

/** on: 지금 손을 대고 있는지, armed: 다 놓았는지, time: 등이 깜빡이는 시계 */
export function plantMotion(progress: number, on: boolean, armed: boolean, time = 0): PlantMotion {
  const p = clamp(progress, 0, 1);
  const lit = Math.sin(time * PLANT.blink * Math.PI * 2) > 0;
  if (armed) return { ...IDLE_MOTION, kind: 'bomb', phase: 'armed', progress: 1, t: 1, led: lit };
  if (!on) return { ...IDLE_MOTION, kind: 'bomb', progress: p };
  const phase = PLANT_ORDER.find((k) => p < PLANT.steps[k][1]) ?? 'arm';
  const [a, b] = PLANT.steps[phase];
  return { kind: 'bomb', phase, progress: p, t: clamp((p - a) / (b - a), 0, 1), vulnerable: true, kneeling: true, sink: smooth(0, PLANT.steps.kneel[1], p), led: phase === 'arm' && lit };
}
/** 갈래에 맞는 몸짓. 'bomb'은 plantMotion과 똑같고, 나머지는 저마다 다른 자세다 */
export function workMotion(kind: WorkKind, progress: number, on: boolean, armed: boolean, time = 0): PlantMotion {
  if (kind === 'bomb') return plantMotion(progress, on, armed, time);
  const spec = WORK[kind];
  const p = clamp(progress, 0, 1);
  if (armed) return { ...IDLE_MOTION, kind, phase: 'armed', progress: 1, t: 1 };
  if (!on) return { ...IDLE_MOTION, kind, progress: p };
  const order = spec.order;
  const phase = order.find((k) => p < spec.steps[k]![1]) ?? order[order.length - 1]!;
  const [a, b] = spec.steps[phase]!;
  return { kind, phase, progress: p, t: clamp((p - a) / (b - a), 0, 1), vulnerable: true, kneeling: spec.kneel, sink: smooth(0, spec.steps[order[0]!]![1], p), led: phase === spec.lamp && Math.sin(time * PLANT.blink * Math.PI * 2) > 0 };
}
/** 네 칸짜리 단계 표시 */
export function workSteps(m: PlantMotion): ('' | 'on' | 'done')[] {
  const order = WORK[m.kind].order;
  const at = m.phase === 'armed' ? order.length : order.indexOf(m.phase as WorkStep);
  return order.map((_, i) => (i < at ? 'done' : i === at ? 'on' : ''));
}
export const plantSteps = (m: PlantMotion): ('' | 'on' | 'done')[] => workSteps(m);
/** 지금 자세가 몇 번째 칸인지 (다 되면 4) */
export const workPhaseIndex = (m: PlantMotion): number => (m.phase === 'armed' ? 4 : WORK[m.kind].order.indexOf(m.phase as WorkStep));
/** 자세에 맞는 손 소리의 차례: 0 손을 풀거나 문을 열기, 1 둔탁하게 놓기·뽑기, 2 선을 끊거나 접기, 3 눌러 확인. 다 되면 -1 */
const SOUND_ORDER: Record<WorkKind, readonly WorkStep[]> = {
  bomb: PLANT_ORDER,
  rig: RIG_ORDER,
  hack: ['device', 'access', 'cable', 'code'],
  tamper: ['open', 'pull', 'cut', 'check'],
  take: TAKE_ORDER,
};
export const workSound = (m: PlantMotion): number => (m.phase === 'armed' ? -1 : SOUND_ORDER[m.kind].indexOf(m.phase as WorkStep));
/** 몸을 낮춘 눈높이(m)와 내려다보는 각. 플레이어 카메라가 쓴다 */
export const workSink = (m: PlantMotion): number => m.sink * WORK[m.kind].sink;
export const workGaze = (m: PlantMotion): number => WORK[m.kind].gaze;
/** 손이 묶인 동안의 조작: 쏘지도 겨누지도 뛰지도 못하고 기듯이 움직인다. 그사이 눌린 단추는 버린다. */
export function tied(i: PlayerInput): PlayerInput {
  Object.assign(i, { jump: false, reload: false, grenade: false, smoke: false, throw: false, weapon: -1 });
  return { ...i, mx: i.mx * PLANT.creep, mz: i.mz * PLANT.creep, sprint: false, dash: false, fire: false, ads: false };
}
