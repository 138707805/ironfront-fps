import { clamp, lerp, smooth } from './math';

/** 대테러 작전의 정전과 야간투시경. 총싸움과 문은 core/cqb 그대로이고, 여기서는 전기와 눈만 맡는다. */
export const BLACKOUT = {
  /** 첫 구역을 비운 뒤, 또는 건물에 들어와 이만큼 지나면 전기가 나간다(초) */
  delay: 2.4,
  inside: 95,
  /** 전등이 깜빡이다 죽는 시간과, 눈이 어둠에 익는 시간 */
  flicker: 0.9,
  adapt: 5,
  /** 야간투시경이 켜지는 시간과 빛을 키우는 배율 */
  warm: 0.45,
  gain: 17,
} as const;
export type BlackoutEvent = 'out' | 'on' | 'off' | 'locked';

export class Blackout {
  /** 전기가 나갔는지. 나간 뒤에는 돌아오지 않는다. */
  out = false;
  /** 야간투시경을 썼는지 */
  on = false;
  /** 정전 뒤 지난 시간 */
  sec = 0;
  /** 야간투시경을 켜거나 끈 뒤 지난 시간 */
  since = Infinity;
  events: BlackoutEvent[] = [];
  private inside = 0;
  private cleared = 0;

  /** dark: 이미 첫 구역을 비우고 다시 시작하는 판이면 처음부터 어둡다 */
  constructor(dark = false) {
    this.out = dark;
    if (dark) this.sec = BLACKOUT.flicker + BLACKOUT.adapt;
  }
  /** 정전 전에는 잠겨 있다 */
  get available(): boolean {
    return this.out;
  }
  /** secured: 확보한 구역 수, inside: 건물 안에 있는지 */
  step(dt: number, secured: number, inside: boolean): void {
    this.since += dt;
    if (this.out) return void (this.sec += dt);
    if (inside) this.inside += dt;
    if (secured) this.cleared += dt;
    if (this.cleared >= BLACKOUT.delay || this.inside >= BLACKOUT.inside) this.cut();
  }
  /** 전기를 끊는다. 이미 나갔으면 false. */
  cut(): boolean {
    if (this.out) return false;
    this.out = true;
    this.sec = 0;
    this.events.push('out');
    return true;
  }
  /** 쓰고 벗는다. 정전 전이면 잠겨 있어 false. */
  toggle(on = !this.on): boolean {
    if (!this.out) {
      this.events.push('locked');
      return false;
    }
    if (on === this.on) return true;
    this.on = on;
    this.since = 0;
    this.events.push(on ? 'on' : 'off');
    return true;
  }
  /** 화면을 덮는 인광의 세기 0..1 */
  get tube(): number {
    return this.on ? smooth(0, BLACKOUT.warm, this.since) : 0;
  }
  /** 노출에 곱하는 값: 깜빡임 → 캄캄함 → 익은 눈, 투시경을 쓰면 증폭 */
  get exposure(): number {
    if (!this.out) return 1;
    // 켜는 순간 눈부시게 치솟았다가 자리를 잡는다
    if (this.on) return lerp(1, BLACKOUT.gain, this.tube) * (1 + 0.9 * clamp(1 - this.since / 0.7, 0, 1));
    if (this.sec < BLACKOUT.flicker) return Math.sin(this.sec * 47) + Math.sin(this.sec * 91) > 0.5 ? 7 : 0.4;
    return lerp(0.4, 1, smooth(0, BLACKOUT.adapt, this.sec - BLACKOUT.flicker));
  }
}
