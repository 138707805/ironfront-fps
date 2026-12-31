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
export type PlantPhase = 'idle' | PlantStep | 'armed';
export const PLANT_NAME: Record<PlantStep, string> = { kneel: '무릎', place: '거치', wire: '결선', arm: '점등' };

export interface PlantMotion {
  phase: PlantPhase;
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
export const IDLE_MOTION: PlantMotion = { phase: 'idle', progress: 0, t: 0, vulnerable: false, kneeling: false, sink: 0, led: false };

/** on: 지금 손을 대고 있는지, armed: 다 놓았는지, time: 등이 깜빡이는 시계 */
export function plantMotion(progress: number, on: boolean, armed: boolean, time = 0): PlantMotion {
  const p = clamp(progress, 0, 1);
  const lit = Math.sin(time * PLANT.blink * Math.PI * 2) > 0;
  if (armed) return { ...IDLE_MOTION, phase: 'armed', progress: 1, t: 1, led: lit };
  if (!on) return { ...IDLE_MOTION, progress: p };
  const phase = PLANT_ORDER.find((k) => p < PLANT.steps[k][1]) ?? 'arm';
  const [a, b] = PLANT.steps[phase];
  return { phase, progress: p, t: clamp((p - a) / (b - a), 0, 1), vulnerable: true, kneeling: true, sink: smooth(0, PLANT.steps.kneel[1], p), led: phase === 'arm' && lit };
}
/** 네 칸짜리 단계 표시 */
export const plantSteps = (m: PlantMotion): ('' | 'on' | 'done')[] => {
  const at = m.phase === 'armed' ? 4 : PLANT_ORDER.indexOf(m.phase as PlantStep);
  return PLANT_ORDER.map((_, i) => (i < at ? 'done' : i === at ? 'on' : ''));
};
/** 손이 묶인 동안의 조작: 쏘지도 겨누지도 뛰지도 못하고 기듯이 움직인다. 그사이 눌린 단추는 버린다. */
export function tied(i: PlayerInput): PlayerInput {
  Object.assign(i, { jump: false, reload: false, grenade: false, smoke: false, throw: false, weapon: -1 });
  return { ...i, mx: i.mx * PLANT.creep, mz: i.mz * PLANT.creep, sprint: false, dash: false, fire: false, ads: false };
}
