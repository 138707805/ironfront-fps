import { clamp } from './math';
import type { Soldier } from './sim';

/** 호출에 필요한 게이지와 정찰 시간(초) */
export const DRONE_FULL = 3;
export const DRONE_TIME = 8;
export const GAIN = { kill: 1, point: 2 } as const;

/** 공중 정찰 드론: 처치와 거점으로 충전하고, 가득 차면 8초 동안 모든 적을 비춘다. */
export class Drone {
  charge = 0;
  remaining = 0;

  get active(): boolean {
    return this.remaining > 0;
  }
  get ready(): boolean {
    return this.charge >= DRONE_FULL && !this.active;
  }
  /** 정찰 중에 얻은 것도 다음 드론 몫으로 쌓인다 */
  gain(n: number): void {
    this.charge = clamp(this.charge + n, 0, DRONE_FULL);
  }
  launch(): boolean {
    if (!this.ready) return false;
    this.charge = 0;
    this.remaining = DRONE_TIME;
    return true;
  }
  /** 이번에 정찰이 끝났으면 true */
  update(dt: number): boolean {
    if (!this.active) return false;
    this.remaining = Math.max(0, this.remaining - dt);
    return !this.active;
  }
  /** 정찰 중에 보이는 적. 벽 뒤도 포함한다. */
  scans(soldiers: readonly Soldier[]): Soldier[] {
    return this.active ? soldiers.filter((s) => s.alive && s.team === 'enemy') : [];
  }
}
