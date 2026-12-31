/** 화질 단계. 뒤로 갈수록 곱고 무겁다. */
export interface Tier {
  /** 화면 배율의 상한 */
  dpr: number;
  /** 그림자 그림의 한 변(화소)과, 몇 프레임마다 다시 그릴지 */
  shadow: number;
  shadowEvery: number;
  /** 빛 번짐, 그리고 선명화·색수차·빛줄기 */
  bloom: boolean;
  film: boolean;
  /** 풀을 그리는 거리(m)와 성긴 정도(몇 포기마다 하나) */
  grass: number;
  sparse: number;
}
export const TIERS: readonly Tier[] = [
  { dpr: 1, shadow: 512, shadowEvery: 4, bloom: false, film: false, grass: 0, sparse: 1 },
  { dpr: 1.25, shadow: 1024, shadowEvery: 3, bloom: true, film: false, grass: 16, sparse: 2 },
  { dpr: 1.5, shadow: 1024, shadowEvery: 2, bloom: true, film: false, grass: 26, sparse: 1 },
  { dpr: 1.5, shadow: 2048, shadowEvery: 2, bloom: true, film: true, grass: 42, sparse: 1 },
];

const SLOW = 1 / 48;
const FAST = 1 / 57;
/** 이만큼 느린 프레임이 쌓이면 낮추고, 이만큼 빠른 프레임이 이어지면 높인다 */
const LOWER_AFTER = 30;
const RAISE_AFTER = 420;
const MAX_RAISES = 3;
const STEP = 0.15;

/**
 * 프레임 시간을 보고 화질을 맞춘다. 먼저 해상도를 조금씩 낮추고, 바닥에 닿으면 단계를 하나 내리며 해상도를 되돌린다.
 * 오르내림을 되풀이하지 않도록 높이는 횟수에 한도를 둔다.
 */
export class Governor {
  dpr: number;
  private slow = 0;
  private fast = 0;
  private raises = 0;
  /** 프레임 시간의 평균과 흔들림 */
  private mean = 1 / 60;
  private jitter = 0;

  constructor(public level: number, private readonly screen: number) {
    this.level = Math.min(TIERS.length - 1, Math.max(0, Math.floor(level) || 0));
    this.dpr = this.ceiling;
  }

  get tier(): Tier {
    return TIERS[this.level]!;
  }
  private get ceiling(): number {
    return Math.min(this.screen, this.tier.dpr);
  }

  /** 절전 모드처럼 화면이 30Hz로 묶여 고르게 느린 상태. 화질을 낮춰도 빨라지지 않는다. */
  private get capped(): boolean {
    return Math.abs(this.mean - 1 / 30) < 0.001 && this.jitter < 0.0015;
  }

  /** 화질이 바뀌었으면 true */
  step(dt: number): boolean {
    this.jitter += (Math.abs(dt - this.mean) - this.jitter) * 0.1;
    this.mean += (dt - this.mean) * 0.1;
    this.slow = dt > SLOW ? this.slow + 1 : Math.max(0, this.slow - 1);
    this.fast = dt < FAST ? this.fast + 1 : 0;
    const [was, level] = [this.dpr, this.level];
    if (this.slow > LOWER_AFTER && this.capped) this.slow = 0;
    if (this.slow > LOWER_AFTER) {
      const floor = Math.min(1, this.screen, this.ceiling * 0.7);
      if (this.dpr > floor + 0.01) this.dpr = Math.max(floor, this.dpr - STEP);
      else if (this.level > 0) {
        this.level--;
        this.dpr = Math.min(this.ceiling, 1);
      }
    } else if (this.fast > RAISE_AFTER && this.dpr < this.ceiling && this.raises < MAX_RAISES) {
      this.dpr = Math.min(this.ceiling, this.dpr + STEP);
      this.raises++;
    } else return false;
    this.slow = this.fast = 0;
    return Math.abs(this.dpr - was) > 0.01 || this.level !== level;
  }
}
