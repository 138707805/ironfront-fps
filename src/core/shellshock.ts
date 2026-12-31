import { AT, HATCH, IMPACT, LANDFALL, PIVOT } from './landfall';
import { smooth } from './math';

/**
 * 램프가 열린 뒤의 쉘쇼크: 귀와 화면이 받는 충격을 연출 시계의 함수로 적어 둔다.
 * 소리는 꺾은선(시각, 값)이라 Web Audio의 일정표에 그대로 올라가고, 화면은 프레임마다 값을 읽는다.
 */
type Line = readonly (readonly [time: number, value: number])[];
export const SHOCK = {
  sec: LANDFALL.shock,
  /** 귀가 먹먹해지는 로우패스의 차단 주파수(Hz) */
  cut: [[0, 20000], [0.04, 420], [1.05, 560], [LANDFALL.shock, 20000]] as Line,
  /** 전장과 무전이 물러나는 정도(배율) */
  duck: [[0, 1], [0.05, 0.3], [1.1, 0.42], [LANDFALL.shock, 1]] as Line,
  /** 이명: 여린 사인 한 줄기. 잡음은 섞지 않는다. */
  ring: { hz: 3100, level: [[0, 0], [0.06, 0.045], [0.9, 0.03], [LANDFALL.shock, 0]] as Line },
  /** 심장이 두 번씩 뛰는 때와 숨을 들이쉬고 내쉬는 때 */
  heart: [0.1, 0.3, 0.78, 0.98, 1.44, 1.62],
  breath: [{ at: 0.24, sec: 0.5, out: false }, { at: 0.84, sec: 0.7, out: true }],
} as const;
/** 꺾은선에서 한때의 값을 읽는다 */
export function valueAt(line: Line, t: number): number {
  const i = line.findIndex(([at]) => at > t);
  if (i < 0) return line.at(-1)![1];
  if (!i) return line[0]![1];
  const [[a, x], [b, y]] = [line[i - 1]!, line[i]!];
  return x + ((y - x) * (t - a)) / (b - a);
}
/** 닫힌 차체 안에서 바깥 소리가 뭉개지는 정도(Hz) */
export const CABIN_CUT = 1500;
/** 조작이 돌아온 뒤 렌즈의 물방울과 흙먼지가 마르는 시간(초). 손에는 영향이 없다. */
export const DRY = 1.8;

export interface Screen {
  /** 흰 섬광과 어둠 0..1 */
  flash: number;
  dark: number;
  /** 화면이 번지는 정도(post) */
  shock: number;
  /** 화각에 더하는 값(도) */
  fov: number;
  /** 위치 흔들림의 세기 0..1과 회전 흔들림(rad) */
  shake: number;
  roll: number;
  /** 렌즈의 물방울과 흙먼지 0..1 */
  drops: number;
  dust: number;
}
const decay = (s: number, rate: number): number => (s < 0 ? 0 : Math.exp(-s * rate));

/** clock: 연출 시계. 끝난 뒤에는 AT.end부터 이어 센 시각. still: 움직임 줄이기. */
export function screenAt(clock: number, still = false): Screen {
  const t = Math.min(clock, AT.end + DRY);
  const open = t - AT.slow;
  const blast = open - 0.18;
  const near = t - HATCH.near;
  const hit = t - IMPACT;
  // 조작이 시작되기 직전에 손과 눈에 걸리는 것은 모두 0이 된다
  const free = 1 - smooth(AT.end - 0.45, AT.end - 0.05, t);
  const turn = smooth(PIVOT[0], PIVOT[0] + 0.3, t) * (1 - smooth(PIVOT[1] - 0.2, PIVOT[1] + 0.2, t));
  const kick = still ? 0 : 1;
  const shaking = 0.75 * decay(blast, 1.6) * free + 0.9 * decay(hit, 2.2) * (t < AT.ramp ? 1 : 0) + 0.7 * decay(near, 3.5) * (t < HATCH.shut ? 1 : 0) + 0.16 * turn;
  return {
    flash: (still ? 0.55 : 1) * Math.max(smooth(HATCH.up - 0.3, HATCH.up, t) * (1 - smooth(HATCH.up + 0.05, HATCH.up + 0.9, t)), smooth(-0.2, 0.05, open) * (1 - smooth(0.14, 0.85, open))),
    dark: Math.max(1 - smooth(0.1, 1, t), smooth(HATCH.shut - 0.14, HATCH.shut, t) * (1 - smooth(HATCH.shut + 0.2, HATCH.shut + 0.9, t))),
    shock: kick * 0.9 * decay(blast, 1.3) * free,
    fov: kick * (13 * decay(open, 3.2) * smooth(-0.02, 0.04, open) - 5 * smooth(0, 0.5, blast) * free),
    shake: kick * Math.min(1, shaking),
    roll: kick * (0.1 * Math.sin(blast * 9.5) * decay(blast, 1.5) * free + 0.05 * Math.sin(hit * 11) * decay(hit, 2.4) * (t < AT.ramp ? 1 : 0)),
    drops: Math.max(smooth(0, 0.12, near) * (t < HATCH.shut ? 1 : 0), smooth(0, 0.15, blast) * (1 - smooth(AT.end, AT.end + DRY, t))),
    dust: smooth(0.05, 0.4, blast) * 0.85 * (1 - smooth(AT.end - 0.3, AT.end + DRY * 0.8, t)),
  };
}
