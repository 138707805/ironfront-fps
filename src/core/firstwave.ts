import { CRAFTS, LANDING_SEC } from './landing';
import { smooth, type Vec3 } from './math';

/** 첫 파도의 이름 없는 전우. out에 뛰기 시작해 falls에 쓰러진다. 시계는 상륙 연출의 시작부터 이어진다. */
export interface Runner {
  readonly x: number;
  readonly z: number;
  readonly out: number;
  readonly falls: number;
}
const PACE = 4.6;
/** 장애물·철조망·둔덕을 비켜 곧게 뛰는 길. 앞의 셋은 램프가 내려오는 동안 눈앞에서 쓰러진다. */
export const RUNNERS: readonly Runner[] = [
  { x: -50, z: -6.2, out: 0, falls: 1.5 },
  { x: -50, z: 8.8, out: 0, falls: 2.7 },
  { x: -51, z: -8.4, out: 0, falls: 3.4 },
  { x: -54, z: 10.2, out: 2.4, falls: 5.7 },
  { x: -53, z: -22.8, out: 3.6, falls: 7.2 },
  { x: -53, z: 23.6, out: 5.4, falls: 9 },
  { x: -58, z: 3, out: 7, falls: 11.9 },
  { x: -58, z: -3, out: 11.5, falls: 16.8 },
];

export interface BoatPlan {
  /** CRAFTS의 차례. 0은 플레이어가 탄 배라 맞지 않는다. */
  readonly id: 1 | 2;
  readonly hit: number;
  readonly sunk: number;
  /** 기우는 쪽 */
  readonly side: 1 | -1;
}
/** 왼쪽 배는 상륙 도중 눈앞에서, 오른쪽 배는 돌격이 한창일 때 맞는다 */
export const BOATS: readonly BoatPlan[] = [
  { id: 1, hit: 0.9, sunk: 14, side: -1 },
  { id: 2, hit: 23, sunk: 38, side: 1 },
];
/** 카메라가 맞은 배를 돌아보는 구간 */
const GLANCE = [0.3, 0.8, 1.45, 2.2] as const;

export type WaveEvent = { t: 'fall'; i: number; at: Vec3 } | { t: 'hit' | 'sunk'; id: 1 | 2; at: Vec3 };
export interface Wreck {
  /** 0 떠 있음 .. 1 가라앉음 */
  k: number;
  drop: number;
  roll: number;
  pitch: number;
  /** 램프가 다 내려오지 못한 채 멈춘 정도의 한계 */
  ramp: number;
}

/** 첫 파도의 정해진 희생: 전우가 쓰러지는 때와 옆 배가 맞고 가라앉는 때. 같은 시계면 늘 같은 모습이다. */
export class FirstWave {
  clock = 0;

  /** 지나온 시간 사이에 일어난 일 */
  step(dt: number): WaveEvent[] {
    const from = this.clock;
    this.clock += dt;
    const now = (t: number): boolean => t > from && t <= this.clock;
    return [
      ...RUNNERS.flatMap((r, i): WaveEvent[] => (now(r.falls) ? [{ t: 'fall', i, at: this.runner(i) }] : [])),
      ...BOATS.flatMap(({ id, hit, sunk }): WaveEvent[] => {
        const at = { x: CRAFTS[id].x, y: 1.4, z: CRAFTS[id].z };
        return [...(now(hit) ? [{ t: 'hit' as const, id, at }] : []), ...(now(sunk) ? [{ t: 'sunk' as const, id, at }] : [])];
      }),
    ];
  }
  /** 연출을 건너뛰었다: 그동안의 일은 이미 벌어져 있다 */
  skip(): void {
    this.clock = Math.max(this.clock, LANDING_SEC);
  }

  runner(i: number): Vec3 {
    const r = RUNNERS[i]!;
    return { x: r.x + PACE * Math.max(0, Math.min(this.clock, r.falls) - r.out), y: 0, z: r.z };
  }
  /** 아직 물속에 엎드려 기다리는 사람은 그리지 않는다 */
  seen(i: number): boolean {
    return this.clock >= RUNNERS[i]!.out;
  }
  down(i: number): boolean {
    return this.clock >= RUNNERS[i]!.falls;
  }
  get fallen(): number {
    return RUNNERS.filter((_, i) => this.down(i)).length;
  }
  /** 맞은 배의 모습. 멀쩡하면 null. */
  wreck(id: number): Wreck | null {
    const b = BOATS.find((q) => q.id === id);
    if (!b || this.clock < b.hit) return null;
    const k = smooth(b.hit + 0.8, b.sunk, this.clock);
    // 물이 얕아 조타실과 뱃전 한쪽은 끝까지 물 위에 남는다
    return { k, drop: 1.25 * k, roll: b.side * (0.06 + 0.32 * k), pitch: 0.13 * k, ramp: b.hit < LANDING_SEC ? 0.3 : 1 };
  }
  /** 상륙 도중 카메라가 맞은 배를 돌아보는 정도 0..1 */
  get glance(): number {
    const [a, b, c, d] = GLANCE;
    return smooth(a, b, this.clock) * (1 - smooth(c, d, this.clock));
  }
  boats(): { id: number; hit: boolean; sunk: boolean }[] {
    return BOATS.map(({ id, hit, sunk }) => ({ id, hit: this.clock >= hit, sunk: this.clock >= sunk }));
  }
}
