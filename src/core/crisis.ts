import type { PlaneHit } from './drophit';
import { smooth } from './math';

/**
 * 맞은 수송기 안의 몇 초. 맞고 기우는 것은 PlaneHit이 맡고, 여기서는 그 뒤의 외침·두 번째 포탄·정전·고도 경고를 차례로 터뜨린다.
 * 제7막의 문 앞과 고공침투의 램프 앞이 같은 시간표를 쓴다.
 */
export const CRISIS = {
  /** 제7막의 초록 불과 스스로 떠밀리는 때(초). 규칙의 기본값(DROP)은 그대로 두고 막이 켠다. */
  drop: { green: 8.6, shove: 12.6 },
  /** 맞은 뒤 처지는 높이(m)와 다 처지기까지(초) */
  sag: 26,
  sink: 8,
  /** 가까운 폭발의 여운이 가시는 빠르기(초당) */
  calm: 0.9,
} as const;
/** 맞은 뒤 몇 초에 무엇이 오는지 */
export const BEATS = [[0.9, 'cry'], [2.3, 'burst'], [3.1, 'dark'], [3.9, 'low'], [5, 'burst']] as const;
export type CrisisEvent = (typeof BEATS)[number][1];
export const CRY = '엔진 피격! 빨리 뛰어!';

export class Crisis {
  /** 가까이서 터진 여운 0..1 */
  shock = 0;
  private was = -1;

  constructor(private readonly hit: PlaneHit) {}

  /** 벽등이 나가고 비상등만 도는지 */
  get dark(): boolean {
    return this.hit.hit && this.hit.t >= BEATS[2][0];
  }
  /** 맞은 뒤 처진 높이(m) */
  get lost(): number {
    return this.hit.hit ? CRISIS.sag * smooth(0.4, CRISIS.sink, this.hit.t) : 0;
  }
  /** inside: 아직 기내에 있는지. 뛰어내린 뒤에는 아무 일도 없다. */
  step(dt: number, inside: boolean): CrisisEvent[] {
    this.shock = Math.max(0, this.shock - CRISIS.calm * dt);
    if (!this.hit.hit || !inside) return [];
    const { t } = this.hit;
    if (this.was < 0) this.shock = 1;
    const out = BEATS.filter(([at]) => at > this.was && at <= t).map(([, e]) => e);
    if (out.includes('burst')) this.shock = Math.max(this.shock, 0.85);
    this.was = t;
    return out;
  }
}
