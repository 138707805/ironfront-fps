import { clamp, lerp, smooth, type Vec3 } from './math';

export type LandingPhase = 'idle' | 'ramp' | 'charge' | 'done' | 'skipped';
/** 상륙정이 해변에 닿는 자리(중심). 첫 척에 플레이어와 분대가 탄다. */
export const CRAFTS = [{ x: -59, z: 0 }, { x: -59, z: -28 }, { x: -59, z: 28 }] as const;
export const CRAFT = { len: 12, wid: 5, deck: 0.3, wall: 1.9, ramp: 3 } as const;
/** 해안까지 미끄러져 오는 거리와 시간, 램프가 다 내려오는 때, 돌격이 끝나는 때 (초) */
const APPROACH = 13;
const BEACHED = 1.2;
const RAMP_DOWN = 2.2;
/** 5초보다 짧아야 PLAY를 누른 클릭의 효력이 남아 끝나자마자 커서를 잠글 수 있다 */
export const LANDING_SEC = 4.6;
/** 앞줄부터 뛰어나간다 */
const ROW_DELAY = 0.22;

export interface Shot {
  x: number;
  y: number;
  z: number;
  lx: number;
  ly: number;
  lz: number;
}

/** 라운드를 여는 상륙 연출. 매치는 멈춰 있고 자기 시계로만 흐른다. */
export class Landing {
  phase: LandingPhase = 'idle';
  elapsed = 0;

  get active(): boolean {
    return this.phase === 'ramp' || this.phase === 'charge';
  }
  start(): void {
    this.phase = 'ramp';
    this.elapsed = 0;
  }
  reset(): void {
    this.phase = 'idle';
    this.elapsed = 0;
  }
  skip(): boolean {
    if (!this.active) return false;
    this.phase = 'skipped';
    return true;
  }
  /** 이번 걸음에 끝났으면 true */
  step(dt: number): boolean {
    if (!this.active) return false;
    this.elapsed = Math.min(LANDING_SEC, this.elapsed + dt);
    this.phase = this.elapsed >= LANDING_SEC ? 'done' : this.elapsed >= RAMP_DOWN ? 'charge' : 'ramp';
    return this.phase === 'done';
  }

  private get over(): boolean {
    return this.phase === 'done' || this.phase === 'skipped';
  }
  /** 램프가 내려온 정도. 시작 전 0, 끝난 뒤 1. */
  get ramp(): number {
    return this.over ? 1 : smooth(BEACHED - 0.3, RAMP_DOWN, this.elapsed);
  }
  /** 해변까지 남은 거리 */
  get offshore(): number {
    return this.over ? 0 : APPROACH * Math.pow(1 - clamp(this.elapsed / BEACHED, 0, 1), 2);
  }
  get craft(): { x: number; z: number } {
    return { x: CRAFTS[0].x - this.offshore, z: CRAFTS[0].z };
  }

  /** 배 안의 자리(두 줄, 앞에서부터). 마지막은 맨 뒤 가운데의 플레이어다. */
  seat(i: number): { x: number; z: number } {
    const c = this.craft;
    return i > 5 ? { x: c.x - 2.2, z: c.z } : { x: c.x + 3.6 - (i >> 1) * 1.7, z: c.z + (i % 2 ? 1.1 : -1.1) };
  }
  /** i번째 대원이 지금 있을 곳. spot은 연출이 끝나고 서 있을 자리다. */
  place(i: number, spot: Vec3): Vec3 {
    if (this.over) return spot;
    const from = this.seat(i);
    const row = i > 5 ? 3 : i >> 1;
    const k = clamp((this.elapsed - RAMP_DOWN - row * ROW_DELAY) / (LANDING_SEC - RAMP_DOWN - row * ROW_DELAY), 0, 1);
    const x = lerp(from.x, spot.x, k);
    // 램프를 벗어난 뒤에야 옆으로 퍼진다
    const exit = CRAFTS[0].x + CRAFT.len / 2 + CRAFT.ramp;
    const z = lerp(from.z, spot.z, smooth(exit - 1, Math.max(exit, spot.x), x));
    return { x, y: CRAFT.deck * clamp((exit - x) / CRAFT.ramp, 0, 1), z };
  }
  /** 카메라: 조타실 위에서 분대 너머 해변을 보다가 플레이어의 눈으로 내려앉는다 */
  camera(spot: Vec3): Shot {
    const c = this.craft;
    const me = this.place(6, spot);
    const a = smooth(0, RAMP_DOWN, this.elapsed);
    const b = smooth(RAMP_DOWN, LANDING_SEC, this.elapsed);
    return {
      x: lerp(c.x - lerp(9.5, 4.8, a), me.x, b), y: lerp(lerp(6.2, 4.5, a), me.y + 1.6, b), z: lerp(c.z + lerp(4.4, 0.7, a), me.z, b),
      lx: lerp(c.x + 14, me.x + 20, b), ly: lerp(lerp(0.6, 1.4, a), 1.6, b), lz: lerp(c.z, me.z, b),
    };
  }
  state(): { active: boolean; phase: LandingPhase; elapsed: number; duration: number; ramp: number; craft: { x: number; z: number } } {
    return { active: this.active, phase: this.phase, elapsed: this.elapsed, duration: LANDING_SEC, ramp: this.ramp, craft: this.craft };
  }
}
