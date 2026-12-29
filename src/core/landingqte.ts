import { clamp, lerp } from './math';

/** 기관실 배수·출력 QTE. 시각은 상륙 대본(core/landingact)의 초다. */
export const QTE = {
  from: 25,
  to: 85,
  /** 첫 창이 열리는 때, 박자의 간격, 창의 길이(초) */
  first: 26.2,
  every: 2.8,
  open: 0.85,
  /** 숙이지 않고 맞아 흔들리는 동안의 짧은 창과, 흔들림이 이어지는 시간 */
  shaken: 0.55,
  daze: 5,
  /** 출력의 시작값과, 성공·놓침·창 밖 누름이 바꾸는 양 */
  start: 0.5,
  hit: 0.1,
  miss: 0.09,
  stray: 0.06,
  /** 출력 0과 1에서의 속도 배율 */
  speed: [0.6, 1.4],
} as const;
export const QTE_BEATS = Math.floor((QTE.to - QTE.open - QTE.first) / QTE.every) + 1;

export type Press = 'hit' | 'stray';

export class LandingQte {
  output: number = QTE.start;
  beats = 0;
  hits = 0;
  /** 놓친 창과 창 밖에서 누른 수 */
  misses = 0;
  /** 지금 창이 열려 있고 아직 누르지 않았다 */
  window = false;
  private t = 0;
  /** 마지막으로 연 창의 차례와 그 길이 */
  private no = -1;
  private width: number = QTE.open;
  private dazed = 0;

  get active(): boolean {
    return this.t >= QTE.from && this.t < QTE.to;
  }
  get speed(): number {
    return lerp(...QTE.speed, this.output);
  }
  private get beat(): { i: number; into: number } {
    const i = Math.floor((this.t - QTE.first) / QTE.every);
    return { i, into: this.t - QTE.first - i * QTE.every };
  }
  /** 박자표 위의 바늘 0..1. 끝에서 QTE.open만큼이 창이 열리는 자리다. */
  get tempo(): number {
    return this.active ? ((this.beat.into + QTE.every - QTE.open) % QTE.every) / QTE.every : 0;
  }
  /** 이번(또는 다음) 창의 길이 */
  get span(): number {
    return this.window ? this.width : this.dazed ? QTE.shaken : QTE.open;
  }
  get prompt(): string {
    return !this.active ? '' : this.window ? '지금! 펌프' : '박자를 기다려';
  }

  /** 대본의 시각 t까지 왔다. 이번 걸음에 열리거나 놓친 창을 알린다. */
  step(t: number): ('open' | 'miss')[] {
    this.dazed = Math.max(0, this.dazed - Math.max(0, t - this.t));
    this.t = t;
    const { i, into } = this.beat;
    const out: ('open' | 'miss')[] = [];
    if (this.window && (i !== this.no || into >= this.width)) {
      this.judge(false);
      out.push('miss');
    }
    if (i > this.no && i >= 0 && i < QTE_BEATS && into < QTE.open) {
      this.no = i;
      this.width = this.dazed ? QTE.shaken : QTE.open;
      this.window = true;
      this.beats++;
      out.push('open');
    }
    return out;
  }
  /** 대본을 건너뛰었다. 지나친 창은 놓친 것으로 세지 않는다. */
  seek(t: number): void {
    this.window = false;
    this.t = t;
    const { i, into } = this.beat;
    this.no = into < QTE.open ? i - 1 : i;
    this.step(t);
  }
  /** 펌프를 한 번 밟았다. 이미 맞힌 창에서 더 두드린 것은 세지 않는다. */
  press(): Press | null {
    if (this.judge(true)) return 'hit';
    const { i, into } = this.beat;
    if (!this.active || (i === this.no && into < this.width)) return null;
    this.misses++;
    this.add(-QTE.stray);
    return 'stray';
  }
  /** 열린 창을 판정한다. 열린 창이 없으면 false. */
  judge(ok: boolean): boolean {
    if (!this.window) return false;
    this.window = false;
    if (ok) this.hits++;
    else this.misses++;
    this.add(ok ? QTE.hit : -QTE.miss);
    return true;
  }
  /** 맞아서 물이 들었다. daze: 몸이 휘청여 다음 창들이 짧아진다. */
  hurt(n: number, daze: boolean): void {
    this.add(-n);
    if (daze) this.dazed = QTE.daze;
  }
  private add(n: number): void {
    this.output = clamp(this.output + n, 0, 1);
  }
}
