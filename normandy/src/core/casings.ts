import type { Vec3 } from './math';
import type { WeaponId } from './weapons';

export const MAX_CASINGS = 64;
export const CASING_LIFE = 2.4;
const GRAVITY = 14;

/** 총기별 탄피: 배출 속도, 위로 튀는 힘, 반지름·길이(m), 색 */
export const CASING: Record<WeaponId, { out: number; up: number; r: number; len: number; color: number }> = {
  rifle: { out: 2.6, up: 2, r: 0.008, len: 0.046, color: 0xe8b64a },
  dmr: { out: 2.1, up: 2.5, r: 0.01, len: 0.066, color: 0xdba63c },
  shotgun: { out: 1.7, up: 1.7, r: 0.015, len: 0.07, color: 0xc93a26 },
  smg: { out: 3.3, up: 1.7, r: 0.007, len: 0.026, color: 0xf2c65c },
  garand: { out: 2.4, up: 2.6, r: 0.0095, len: 0.062, color: 0xdba63c },
  thompson: { out: 2.6, up: 1.8, r: 0.0085, len: 0.024, color: 0xe8b64a },
  kar98k: { out: 1.6, up: 1.8, r: 0.0095, len: 0.058, color: 0xdba63c },
  mp40: { out: 2.6, up: 1.8, r: 0.007, len: 0.022, color: 0xe8b64a },
  mg42: { out: 1.2, up: 0.4, r: 0.0095, len: 0.058, color: 0xdba63c },
};

export interface Casing {
  id: WeaponId;
  p: Vec3;
  v: Vec3;
  /** 회전축과 각도, 각속도 */
  axis: Vec3;
  spin: number;
  rot: number;
  floor: number;
  life: number;
  bounces: number;
}

/** 고정 크기 탄피 풀: 가득 차면 가장 오래된 것부터 재사용한다. */
export class CasingPool {
  readonly items: Casing[] = Array.from({ length: MAX_CASINGS }, () => ({
    id: 'rifle', p: { x: 0, y: 0, z: 0 }, v: { x: 0, y: 0, z: 0 }, axis: { x: 0, y: 1, z: 0 }, spin: 0, rot: 0, floor: 0, life: 0, bounces: 0,
  }));
  private head = 0;

  get live(): number {
    return this.items.filter((c) => c.life > 0).length;
  }

  /** right: 배출 방향(단위 벡터), carry: 사수의 이동 속도 */
  eject(id: WeaponId, at: Vec3, right: Vec3, carry: { vx: number; vz: number }, floor: number, rng: () => number): Casing {
    const c = this.items[this.head]!;
    this.head = (this.head + 1) % MAX_CASINGS;
    const d = CASING[id];
    const out = d.out * (0.8 + rng() * 0.4);
    const j = (): number => (rng() - 0.5) * 0.7;
    c.id = id;
    Object.assign(c.p, { x: at.x, y: at.y, z: at.z });
    Object.assign(c.v, { x: right.x * out + carry.vx + j(), y: d.up * (0.8 + rng() * 0.4), z: right.z * out + carry.vz + j() });
    const a = { x: rng() - 0.5, y: rng() - 0.5, z: rng() - 0.5 };
    const l = Math.hypot(a.x, a.y, a.z) || 1;
    Object.assign(c.axis, { x: a.x / l, y: a.y / l, z: a.z / l });
    c.spin = 18 + rng() * 16;
    c.rot = rng() * 6;
    c.floor = floor;
    c.life = CASING_LIFE;
    c.bounces = 0;
    return c;
  }

  step(dt: number): void {
    for (const c of this.items) {
      if (c.life <= 0) continue;
      c.life = Math.max(0, c.life - dt);
      c.v.y -= GRAVITY * dt;
      c.p.x += c.v.x * dt;
      c.p.y += c.v.y * dt;
      c.p.z += c.v.z * dt;
      c.rot += c.spin * dt;
      const lo = c.floor + CASING[c.id].r;
      if (c.p.y >= lo) continue;
      c.p.y = lo;
      c.bounces++;
      // 바닥에 튕길 때마다 힘을 잃고 눕는다
      c.v.y = c.v.y < -0.8 ? -c.v.y * 0.38 : 0;
      c.v.x *= 0.55;
      c.v.z *= 0.55;
      c.spin *= 0.5;
    }
  }
}
