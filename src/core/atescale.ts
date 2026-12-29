/**
 * 제10막의 3단계 전술: 드론 → 원거리 대전차 로켓 → 지뢰와 소이탄.
 * 단계는 파도가 실제로 나올 때 오르고(core/antitank의 flow), 여기서는 그 단계의 보정만 계산한다.
 * 기본 수치(ROCKET·DRONE·MINE·FIRE·VEHICLES)는 건드리지 않고 배율로만 곱한다.
 */
export type StageNo = 1 | 2 | 3;
export interface Stage {
  no: StageNo;
  label: string;
  /** 무엇으로 막아야 하는지 한 줄 */
  tactic: string;
  /** 단계가 바뀔 때 뜨는 경고. 1단계는 경고할 것이 없다. */
  alert: string;
  /** 재밍 세기 0..1 */
  jam: number;
  /** 요격망이 탄두를 일찍 터뜨려 줄어든 드론 피해의 배율 */
  drone: number;
  /** 이 단계에 나오는 전차가 중장갑·반응장갑을 두르는지 */
  heavy: boolean;
}
export const ESCALATION: readonly Stage[] = [
  { no: 1, label: '1단계 · 드론', tactic: '드론으로 처리하세요', alert: '', jam: 0, drone: 1, heavy: false },
  { no: 2, label: '2단계 · 재밍', tactic: '드론 제한 — 원거리 대전차 로켓으로 측면·후면을 노리세요', alert: '재밍 감지 · 드론 제한', jam: 0.85, drone: 0.35, heavy: false },
  { no: 3, label: '3단계 · 중장갑·반응장갑', tactic: '지뢰를 묻고 소이탄 불길로 막으세요', alert: '중장갑 전차 · 로켓 효과 감소', jam: 0.5, drone: 0.35, heavy: true },
];
/** 재밍이 가장 셀 때(1) 드론에 걸리는 몫: 배터리가 더 닳는 비율, 락 거리와 추적이 줄어드는 비율 */
export const JAM = { drain: 0.9, range: 0.6, turn: 0.6 } as const;
/** 중장갑 전차 */
export const HEAVY = {
  label: '적 중장갑 전차',
  /** 성한 반응장갑이 첫 측·후면 명중에서 걷어 내는 몫 */
  absorb: 0.9,
  /** 반응장갑이 벗겨진 뒤에도 두꺼운 장갑이 남기는 로켓 피해 */
  rocket: 0.6,
  /** 지뢰에 궤도가 끊겨 멈추는 시간의 배율 */
  track: 1.75,
  /** 불길 피해의 배율과, 불이 반응장갑을 다 태우기까지(초) */
  fire: 1.5, strip: 1.5,
} as const;

/** 파도 번호 → 단계. 범위를 벗어나거나 숫자가 아니면 가까운 끝으로 붙인다. */
export const stageOf = (n: number): Stage => ESCALATION[Math.min(3, Math.max(1, Math.floor(n) || 1)) - 1]!;

/** 재밍 속에서 배터리가 닳는 빠르기, 표적을 잡는 거리, 돌진할 때 기수가 끌려가는 빠르기의 배율 */
export const drainOf = (jam: number): number => 1 + JAM.drain * jam;
export const lockOf = (jam: number): number => 1 - JAM.range * jam;
export const turnOf = (jam: number): number => 1 - JAM.turn * jam;

/** 차의 장갑. era: 남은 반응장갑 0..1 */
export interface Plating {
  heavy: boolean;
  era: number;
}
/** 성형 폭약(로켓·드론)이 측면·후면·상단에 맞았을 때 실제로 들어가는 피해. 남은 반응장갑만큼 걷어 낸다. */
export const pierceOf = (v: Plating, damage: number): number => damage * (1 - HEAVY.absorb * v.era);
/** 로켓은 벗겨진 중장갑에도 덜 듣는다 */
export const rocketOf = (v: Plating, damage: number): number => pierceOf(v, damage) * (v.heavy ? HEAVY.rocket : 1);
export const fireOf = (v: Plating, damage: number): number => damage * (v.heavy ? HEAVY.fire : 1);
export const trackOf = (v: Plating, sec: number): number => sec * (v.heavy ? HEAVY.track : 1);
/** 불길에 dt초 닿은 뒤 남은 반응장갑 */
export const scorch = (v: Plating, dt: number): number => Math.max(0, v.era - dt / HEAVY.strip);
