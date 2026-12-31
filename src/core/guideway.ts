import { clamp, type Vec3 } from './math';
import type { Nav } from './nav';

/** 목표까지 걸어갈 길 안내 */
export const WAY = {
  /** 이만큼 다가서면 다음 굽이로 넘어간다(m) */
  reach: 2.6,
  /** 길에서 이만큼 벗어나거나 목표가 이만큼 움직이면 길을 다시 찾는다 */
  stray: 5,
  moved: 2.5,
  /** 길을 다시 찾는 가장 짧은 틈(초) */
  every: 0.8,
  /** 도착으로 치는 거리 */
  arrive: 4,
  /** 바닥 화살표의 수와 사이(m) */
  marks: 12,
  gap: 2.2,
} as const;

type Spot = { x: number; z: number };
const gap = (a: Spot, b: Spot): number => Math.hypot(a.x - b.x, a.z - b.z);
/** 점에서 토막까지의 거리 */
function off(p: Spot, a: Spot, b: Spot): number {
  const [vx, vz] = [b.x - a.x, b.z - a.z];
  const t = clamp(((p.x - a.x) * vx + (p.z - a.z) * vz) / (vx * vx + vz * vz || 1), 0, 1);
  return Math.hypot(a.x + vx * t - p.x, a.z + vz * t - p.z);
}

/** 내비게이션 그물 위에서 찾은 길. 걸으면 지나온 굽이를 지우고, 벗어나면 다시 찾는다. */
export class Guideway {
  /** 앞으로 지날 굽이들. 마지막이 목표다. */
  path: Vec3[] = [];
  goal: Vec3 | null = null;
  arrived = false;
  /** 길을 찾은 횟수 */
  finds = 0;
  /** 방금 도착했다 */
  private flash = false;
  private wait = 0;
  private from: Spot = { x: 0, z: 0 };

  reset(): void {
    [this.path, this.goal, this.arrived, this.flash, this.wait] = [[], null, false, false, 0];
  }
  /** toll: 피해 갈 곳의 값. 있으면 우회로를 찾는다. */
  update(nav: Nav, me: Vec3, goal: Vec3 | null, dt: number, toll?: (p: Vec3) => number): void {
    if (!goal) return this.reset();
    this.wait -= dt;
    const fresh = !this.goal || gap(this.goal, goal) > WAY.moved;
    while (this.path.length > 1 && gap(me, this.path[0]!) < WAY.reach) this.from = this.path.shift()!;
    const lost = !!this.path.length && Math.min(off(me, this.from, this.path[0]!), gap(me, this.path[0]!)) > WAY.stray;
    if (fresh || (lost && this.wait <= 0)) {
      this.wait = WAY.every;
      this.finds++;
      this.goal = { ...goal };
      this.from = { x: me.x, z: me.z };
      const [a, b] = [nav.nearest(me), nav.nearest(goal)];
      const found = nav.path(a, b, toll);
      // 마지막은 그물 위의 칸이 아니라 목표 그 자리다
      this.path = found.length ? [...found.slice(0, -1), { ...goal }] : [];
    }
    const near = gap(me, goal) < WAY.arrive;
    if (near && !this.arrived) this.flash = true;
    this.arrived = near;
  }
  /** 도착한 순간 한 번만 참이다 */
  took(): boolean {
    const was = this.flash;
    this.flash = false;
    return was;
  }
  /** 길을 따라 남은 거리(m) */
  left(me: Spot): number {
    return this.path.reduce((s, p) => {
      const d = s.d + gap(s.at, p);
      return { d, at: p };
    }, { d: 0, at: me }).d;
  }
  /** 다음 굽이로 나아가는 쪽 */
  heading(me: Spot): Spot | null {
    const p = this.path[0];
    const d = p ? gap(me, p) : 0;
    return p && d > 0.01 ? { x: (p.x - me.x) / d, z: (p.z - me.z) / d } : null;
  }
  /** 나에게서 길을 따라 일정한 사이로 놓인 화살표 */
  marks(me: Spot): { x: number; z: number; dx: number; dz: number }[] {
    const out: { x: number; z: number; dx: number; dz: number }[] = [];
    let [at, rest]: [Spot, number] = [me, WAY.gap * 1.4];
    for (const p of this.path) {
      const d = gap(at, p);
      if (d < 0.01) continue;
      const [dx, dz] = [(p.x - at.x) / d, (p.z - at.z) / d];
      for (; rest <= d; rest += WAY.gap) {
        if (out.length >= WAY.marks) return out;
        out.push({ x: at.x + dx * rest, z: at.z + dz * rest, dx, dz });
      }
      rest -= d;
      at = p;
    }
    return out;
  }
}
