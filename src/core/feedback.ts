import { clamp, wrapAngle, yawTo } from './math';

/** 시선 기준 방위각(도). 0 = 정면, +90 = 오른쪽, ±180 = 뒤. */
export const bearing = (yaw: number, dx: number, dz: number): number => (-wrapAngle(yawTo(dx, dz) - yaw) * 180) / Math.PI;

export const ARC_TIME = 1.2;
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

/** 쓰러지지 않고 이만큼 처치할 때마다 '연승'이다. 4초 안의 연속 처치(에이스)와는 따로 센다. */
export const WIN_STREAK = 5;
export const winLabel = (run: number): string => (run >= WIN_STREAK ? '연승' : '');

/** 맞히거나 쓰러뜨린 순간 시간이 멎는 길이(ms) */
export const HITSTOP = { hit: 30, kill: 50 } as const;
/** 연사로 계속 맞혀도 게임이 느려지지 않게, 명중 히트스톱은 이 간격(ms)을 둔다 */
const HITSTOP_GAP = 240;
/** 멎은 동안에도 흐르는 시간의 비율 */
const CREEP = 0.1;

/** 짧은 시간 정지. 실제 프레임 시간을 받아 게임에 흘려보낼 시간을 돌려준다. */
export class Hitstop {
  left = 0;
  /** 마지막으로 건 길이와, 그 뒤로 흐른 시간(ms) */
  last = 0;
  since = Infinity;

  add(kill: boolean): void {
    if (!kill && this.since < HITSTOP_GAP) return;
    this.left = this.last = kill ? HITSTOP.kill : HITSTOP.hit;
    this.since = 0;
  }
  step(dt: number): number {
    const stop = Math.min(this.left, dt * 1000);
    this.left -= stop;
    this.since += dt * 1000;
    return dt - (stop / 1000) * (1 - CREEP);
  }
}

/** 이 거리 안의 적을 맞히면 화면이 흔들린다 */
export const CLOSE_RANGE = 8;
/** 근접 명중의 흔들림 0..0.55. 코앞일수록 크다. */
export const closeShake = (dist: number): number => (dist > CLOSE_RANGE ? 0 : 0.25 + 0.3 * clamp(1 - dist / CLOSE_RANGE, 0, 1));
