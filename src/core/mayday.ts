import { MATES } from './bomber';
import { diveOf, type LossEvent, type LossPlan, type Tumble } from './losses';
import { smooth, type Vec3 } from './math';

/** 가까운 동료 넷을 감싸는 바깥 편대: 내 기체에서 본 자리. MATES와 합쳐 열여덟 대가 한 상자를 이룬다. */
export const BOX: readonly Vec3[] = [
  { x: -66, y: 12, z: -44 }, { x: 68, y: 6, z: -30 }, { x: -74, y: -8, z: 8 }, { x: 66, y: -9, z: 24 }, { x: -62, y: 9, z: 62 }, { x: 60, y: 20, z: 72 }, { x: 2, y: -12, z: -66 },
  { x: -32, y: 17, z: -84 }, { x: 38, y: 10, z: -80 }, { x: -4, y: -14, z: 76 }, { x: -106, y: 3, z: -14 }, { x: 104, y: 14, z: -4 }, { x: -26, y: 24, z: 108 },
];
/** 나와 가까운 동료까지 합친 편대의 기체 수 */
export const FORMATION = MATES.length + BOX.length + 1;
/** 바깥 편대의 운명. sink: 처지는 높이(m), fall: 이만큼(초) 버티다 떨어진다. 없으면 낮은 고도에서 끝까지 버틴다. */
export interface Cripple extends LossPlan {
  readonly sink: number;
  readonly fall?: number;
}
/** 번호는 MATES 다음부터 센다. 첫 파도가 나타난 뒤의 시각이고, 모두 내 쪽 반대편으로 기운다. */
export const CRIPPLED: readonly Cripple[] = ([[1, 15, 42], [4, 33, 30, 12], [2, 48, 52], [8, 66, 28, 11], [10, 84, 46], [3, 102, 34, 12]] as const)
  .map(([i, at, sink, fall]) => ({ id: MATES.length + i, at, side: BOX[i]!.x < 0 ? 1 : -1, sink, ...(fall && { fall }) }) as const);
export const MAYDAY = {
  /** 맞고 나서 구조 요청이 들리기까지(초) */
  call: 1.3,
  /** 바깥 기체 하나가 맞을 때 편대 내구도가 줄어드는 만큼 */
  cost: 2,
  text: '메이데이! 메이데이! 메이데이! 고도가 내려가고 있다! 구조대 지원 바람!',
} as const;
const DIVE = diveOf(0, 190);
/** 다 처지기까지(초) */
const SINK = 20;
export type MaydayEvent = { t: LossEvent['t'] | 'mayday'; id: number };

/** 바깥 편대의 피격과 강하. Losses와 같은 모양이라 화면과 불길이 함께 읽는다. */
export class Mayday {
  readonly plan = CRIPPLED;
  clock = 0;
  private readonly struck = new Map<number, number>();

  step(dt: number): MaydayEvent[] {
    const was = this.clock;
    this.clock += dt;
    for (const { id, at } of this.plan) if (!this.struck.has(id) && at <= this.clock) this.struck.set(id, Math.max(at, was));
    return [...this.struck].flatMap(([id, from]) => {
      const fall = this.of(id).fall ?? Infinity;
      const steps = [['hit', from], ['mayday', from + MAYDAY.call], ['fall', from + fall], ['blast', from + fall + DIVE]] as const;
      return steps.filter(([, at]) => was <= at && this.clock > at).map(([t]) => ({ t, id }));
    });
  }
  private of(id: number): Cripple {
    return this.plan.find((p) => p.id === id)!;
  }
  /** 다음 기체를 지금 맞힌다. 없으면 null. */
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
  /** 구조 요청을 보낸 기체 수 */
  get calls(): number {
    return [...this.struck.values()].filter((at) => this.clock >= at + MAYDAY.call).length;
  }
  /** 불붙은 채 고도를 잃고 있는 기체와 잃은 높이(m) */
  get sinking(): { id: number; lost: number }[] {
    return [...this.struck.keys()].map((id) => ({ id, t: this.tumble(id)! })).filter(({ t }) => t.stage !== 'gone').map(({ id, t }) => ({ id, lost: -t.y }));
  }
  tumble(id: number): Tumble | null {
    const from = this.struck.get(id);
    if (from === undefined) return null;
    const { side, sink, fall = Infinity } = this.of(id);
    const age = this.clock - from;
    const b = Math.min(age, fall);
    const f = Math.min(Math.max(0, age - fall), DIVE);
    const k = smooth(0, SINK, b);
    return {
      stage: f >= DIVE ? 'gone' : f ? 'falling' : 'burning', age,
      // 기수를 들려고 버티며 서서히 가라앉다가, 날개가 꺾이면 곤두박질친다
      x: -side * (13 * k + 3 * f + 0.9 * f * f),
      y: -sink * k - 6 * f - 2.8 * f * f,
      z: 54 * k + 7 * f + 1.5 * f * f,
      pitch: -Math.min(0.95, 0.1 * smooth(0, 3, b) * (1 - 0.5 * k) + 0.17 * f),
      bank: side * (0.17 * smooth(0, 2.5, b) + Math.min(2.7, 0.22 * f + 0.11 * f * f)) + Math.sin(age * 3.1) * 0.035,
    };
  }
}
