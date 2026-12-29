import { smooth } from './math';

/** 뱃전을 훑는 기관총과 숙이기. 시각은 상륙 대본의 초다. */
export const DUCK = {
  /** 기관총이 우리 배를 노리는 구간 */
  fire: [[32, 36], [44, 48], [66, 69], [78, 81]],
  /** 경고가 뜬 뒤 첫 발까지와, 이어지는 발의 간격 */
  lead: 0.7,
  every: 0.45,
  /** 서서 맞은 한 발이 깎는 출력 */
  damage: 0.05,
  /** 숙이면 이만큼만 남는다: 70% 감소 */
  keep: 0.3,
} as const;

export class LandingDuck {
  down = false;
  /** 서서 맞은 수와, 숙여서 막은 수 */
  hits = 0;
  blocked = 0;
  private t = 0;

  /** 지금 숙여야 한다 */
  get warn(): boolean {
    return DUCK.fire.some(([a, b]) => this.t >= a && this.t < b);
  }
  /** 탐조등이 배에 달라붙은 정도 0..1. 사격보다 조금 먼저 모이고 천천히 흩어진다. */
  get lock(): number {
    return Math.max(...DUCK.fire.map(([a, b]) => smooth(a - 1.2, a, this.t) * (1 - smooth(b, b + 1.5, this.t))));
  }
  toggle(on = !this.down): void {
    this.down = on;
  }
  /** 대본의 시각 t까지 왔다. 그동안 날아온 발마다 막았는지를 돌려준다. */
  step(t: number): boolean[] {
    const from = this.t;
    this.t = t;
    const out: boolean[] = [];
    for (const [a, b] of DUCK.fire) {
      for (let at = a + DUCK.lead; at < b; at += DUCK.every) if (at > from && at <= t) out.push(this.down);
    }
    for (const saved of out) saved ? this.blocked++ : this.hits++;
    return out;
  }
  seek(t: number): void {
    this.t = t;
  }
  /** 자세에 따라 실제로 입는 피해 */
  take(n: number): number {
    return this.down ? n * DUCK.keep : n;
  }
}
