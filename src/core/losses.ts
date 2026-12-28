/** 편대에서 떨어져 나가는 기체의 정해진 운명. 폭격기 편대(6막)와 수송기 편대(7막)가 함께 쓴다. */
export interface LossPlan {
  readonly id: number;
  /** 맞는 때(초) */
  readonly at: number;
  /** 기우는 쪽: 왼쪽이 1 */
  readonly side: 1 | -1;
}
/** 불붙은 채 줄을 지키는 시간, 떨어져 터지기까지의 시간 */
export const BURN = 3.2;
export const DIVE = 7.4;
export type LossEvent = { t: 'hit' | 'fall' | 'blast'; id: number };
/** 제자리에서 벗어난 만큼. +z가 뒤쪽이다. */
export interface Tumble {
  stage: 'burning' | 'falling' | 'gone';
  /** 맞은 뒤 지난 시간 */
  age: number;
  x: number;
  y: number;
  z: number;
  pitch: number;
  bank: number;
}
const STEPS = [['hit', 0], ['fall', BURN], ['blast', BURN + DIVE]] as const;

export class Losses {
  clock = 0;
  private readonly struck = new Map<number, number>();

  constructor(readonly plan: readonly LossPlan[]) {}

  /** 지나온 시간 사이에 일어난 일을 돌려준다 */
  step(dt: number): LossEvent[] {
    const was = this.clock;
    this.clock += dt;
    for (const { id, at } of this.plan) if (!this.struck.has(id) && at <= this.clock) this.struck.set(id, Math.max(at, was));
    return [...this.struck].flatMap(([id, from]) => STEPS.filter(([, t]) => was <= from + t && this.clock > from + t).map(([t]) => ({ t, id })));
  }
  /** 아직 성한 다음 기체를 지금 맞힌다. 없으면 null. */
  strike(): number | null {
    const next = this.plan.find(({ id }) => !this.struck.has(id));
    if (!next) return null;
    this.struck.set(next.id, this.clock);
    return next.id;
  }

  hit(id: number): boolean {
    return this.struck.has(id);
  }
  down(id: number): boolean {
    return this.tumble(id)?.stage === 'gone';
  }
  /** 맞은 기체 수 */
  get lost(): number {
    return this.struck.size;
  }
  tumble(id: number): Tumble | null {
    const from = this.struck.get(id);
    if (from === undefined) return null;
    const side = this.plan.find((p) => p.id === id)!.side;
    const age = this.clock - from;
    const b = Math.min(age, BURN);
    const f = Math.min(Math.max(0, age - BURN), DIVE);
    return {
      stage: age < BURN ? 'burning' : age < BURN + DIVE ? 'falling' : 'gone', age,
      // 버티는 동안 조금씩 처지다가, 날개가 꺾이면 기운 쪽으로 미끄러지며 곤두박질친다
      x: -side * (0.12 * b * b + 3 * f + 0.9 * f * f),
      y: -0.22 * b * b - 6 * f - 2.8 * f * f,
      z: 0.4 * b * b + 7 * f + 1.5 * f * f,
      pitch: -Math.min(0.95, 0.03 * b + 0.17 * f),
      bank: side * (0.05 * b + Math.min(2.7, 0.22 * f + 0.11 * f * f)) + Math.sin(age * 5) * 0.03,
    };
  }
}
