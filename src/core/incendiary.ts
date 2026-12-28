import { stepGrenade, type Grenade } from './explosion';
import type { Vec3 } from './math';
import type { Canister } from './smoke';
import { blocked, rayWorld, type Solid } from './solids';

export const FIRE = {
  count: 2,
  cooldown: 1,
  /** 바닥에 닿으면 바로 번지고, 벽에 먼저 맞으면 이만큼 뒤에 번진다 */
  fuse: 1.2,
  limit: 6,
  radius: 3.6,
  life: 7,
  /** 불이 닿는 높이 */
  height: 2.2,
  /** 초당 피해: 보병, 차량, 그리고 불을 벗어난 뒤의 엔진 화상 */
  foot: 26,
  armor: 34,
  after: 12,
  burn: 4,
  /** 보병의 피해를 모아 주는 간격(초) */
  tick: 0.25,
  max: 6,
} as const;

export interface FireZone extends Vec3 {
  id: number;
  r: number;
  age: number;
  life: number;
}
export type FireEvent = { t: 'bounce' | 'pop' | 'done'; at: Vec3 };

/** 한 판의 불: 날아가는 소이탄과 타고 있는 자리 */
export class FireField {
  readonly zones: FireZone[] = [];
  readonly cans: Canister[] = [];
  private ids = 0;

  constructor(private readonly solids: readonly Solid[] = []) {}

  get idle(): boolean {
    return !this.zones.length;
  }

  throw(g: Omit<Grenade, 'fuse'>): void {
    this.cans.push({ ...g, fuse: FIRE.limit, landed: false });
  }
  addZone(at: Vec3, r: number = FIRE.radius, life: number = FIRE.life): FireZone {
    const f = { x: at.x, y: Math.max(0, at.y), z: at.z, id: ++this.ids, r: Math.max(0.5, r), age: 0, life: Math.max(0.1, life) };
    this.zones.push(f);
    if (this.zones.length > FIRE.max) this.zones.shift();
    return f;
  }
  clear(): void {
    this.zones.length = this.cans.length = 0;
  }

  step(dt: number): FireEvent[] {
    const out: FireEvent[] = [];
    for (let i = this.zones.length - 1; i >= 0; i--) {
      const f = this.zones[i]!;
      if ((f.age += dt) < f.life) continue;
      this.zones.splice(i, 1);
      out.push({ t: 'done', at: { x: f.x, y: f.y, z: f.z } });
    }
    for (let i = this.cans.length - 1; i >= 0; i--) {
      const g = this.cans[i]!;
      const falling = g.vy < 0;
      if (stepGrenade(g, dt, this.solids)) {
        // 떨어지다 솟으면 바닥이다. 병이 깨져 바로 번진다.
        if (falling && g.vy > 0) g.fuse = 0;
        else out.push({ t: 'bounce', at: { x: g.x, y: g.y, z: g.z } });
        if (!g.landed) g.fuse = Math.min(g.fuse, FIRE.fuse);
        g.landed = true;
      }
      if (g.fuse > 0) continue;
      this.cans.splice(i, 1);
      // 공중에서 터졌으면 바로 아래 바닥에 번진다
      const drop = rayWorld(g, { x: 0, y: -1, z: 0 }, g.y + 1, this.solids)?.t ?? g.y;
      const { x, y, z } = this.addZone({ x: g.x, y: g.y - drop, z: g.z });
      out.push({ t: 'pop', at: { x, y, z } });
    }
    return out;
  }

  /** 그 자리의 초당 피해. 겹친 불이 더 뜨겁지는 않다. pad: 차체의 반폭만큼 넓게 닿는다. */
  dpsAt(p: Vec3, who: 'foot' | 'armor' = 'foot', pad = 0): number {
    const hot = this.zones.some((f) =>
      Math.hypot(p.x - f.x, p.z - f.z) < f.r + pad && Math.abs(p.y - f.y) < FIRE.height &&
      // 불은 담을 넘지 못한다. 차체는 그 자리의 담보다 크다.
      (who === 'armor' || !blocked({ x: f.x, y: f.y + 1.2, z: f.z }, { x: p.x, y: p.y + 1.2, z: p.z }, this.solids)));
    return hot ? FIRE[who] : 0;
  }
  /** 차 한 대가 dt초 동안 입는 피해. 불에 들어서면 엔진이 옮겨붙어, 벗어난 뒤에도 얼마간 탄다. */
  burn(v: { x: number; z: number; burnT: number }, dt: number, pad = 0): number {
    const dps = this.dpsAt({ x: v.x, y: 0, z: v.z }, 'armor', pad);
    if (dps) {
      v.burnT = FIRE.burn;
      return dps * dt;
    }
    const t = Math.min(dt, v.burnT);
    v.burnT -= t;
    return FIRE.after * t;
  }
}
