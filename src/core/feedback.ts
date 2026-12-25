import { wrapAngle, yawTo } from './math';

/** 시선 기준 방위각(도). 0 = 정면, +90 = 오른쪽, ±180 = 뒤. */
export const bearing = (yaw: number, dx: number, dz: number): number => (-wrapAngle(yawTo(dx, dz) - yaw) * 180) / Math.PI;

export const ARC_TIME = 1;
export const MAX_ARCS = 3;
const MERGE_DEG = 28;
export const HEAVY_DAMAGE = 25;

export interface HitArc {
  x: number;
  z: number;
  at: number;
  heavy: boolean;
}

/** 최근 피격 방향 최대 3개. 비슷한 방향이면 새로 만들지 않고 갱신한다. */
export class HitArcs {
  list: HitArc[] = [];

  add(me: { x: number; z: number }, from: { x: number; z: number }, time: number, heavy: boolean): void {
    this.update(time);
    const dir = (a: { x: number; z: number }): number => bearing(0, a.x - me.x, a.z - me.z);
    const same = this.list.find((a) => Math.abs(((dir(a) - dir(from) + 540) % 360) - 180) < MERGE_DEG);
    if (same) this.list.splice(this.list.indexOf(same), 1);
    this.list.push({ x: from.x, z: from.z, at: time, heavy: heavy || !!same?.heavy });
    if (this.list.length > MAX_ARCS) this.list.shift();
  }
  update(time: number): void {
    this.list = this.list.filter((a) => time - a.at < ARC_TIME);
  }
}

export const STREAK_WINDOW = 4;
export const streakLabel = (n: number): string => (n >= 5 ? '에이스' : ['', '', '더블킬', '트리플킬', '멀티킬'][n]!);

/** 제한 시간 안에 이어진 처치 수 */
export class KillStreak {
  private count = 0;
  private last = -Infinity;

  add(time: number): number {
    this.count = this.at(time) + 1;
    this.last = time;
    return this.count;
  }
  /** 지금 유효한 연속 처치 수 (시간이 지나면 0) */
  at(time: number): number {
    return time - this.last <= STREAK_WINDOW ? this.count : 0;
  }
  /** 연속 처치를 이어갈 수 있는 남은 시간 */
  left(time: number): number {
    return Math.max(0, STREAK_WINDOW - (time - this.last));
  }
}
