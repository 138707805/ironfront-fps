import { clamp, type Vec3 } from './math';
import { blocked, topAt, type Solid } from './solids';

export const GRENADE = {
  fuse: 2.1,
  radius: 8.5,
  damage: 150,
  /** 이 거리 안은 최대 피해 */
  core: 2,
  throwSpeed: 17,
  gravity: 16,
  bounce: 0.42,
  size: 0.09,
} as const;

/** 핵심 반경 안은 최대, 이후 가장자리까지 선형 감소. 엄폐물에 가리면 0. */
export function blastDamage(dist: number, covered = false): number {
  if (covered) return 0;
  const k = clamp((dist - GRENADE.core) / (GRENADE.radius - GRENADE.core), 0, 1);
  return GRENADE.damage * (1 - k);
}

/** 가슴과 머리 중 하나라도 보이면 맞은 것으로 본다. */
export function blastAt(c: Vec3, s: Vec3 & { height: number }, solids: readonly Solid[]): number {
  const chest = { x: s.x, y: s.y + s.height * 0.6, z: s.z };
  const head = { x: s.x, y: s.y + s.height * 0.95, z: s.z };
  const dist = Math.hypot(c.x - chest.x, c.y - chest.y, c.z - chest.z);
  if (dist >= GRENADE.radius) return 0;
  return blastDamage(dist, blocked(c, chest, solids) && blocked(c, head, solids));
}

export interface Grenade extends Vec3 {
  vx: number;
  vy: number;
  vz: number;
  fuse: number;
}

/** 튕기면 true. 터지면 fuse <= 0. */
export function stepGrenade(g: Grenade, dt: number, solids: readonly Solid[]): boolean {
  g.fuse -= dt;
  g.vy -= GRENADE.gravity * dt;
  let bounced = false;
  const r = GRENADE.size;
  const inside = (x: number, y: number, z: number): Solid | undefined =>
    solids.find(
      (s) =>
        x > s.x0 - r && x < s.x1 + r && z > s.z0 - r && z < s.z1 + r && y > s.y0 - r && y < topAt(s, x, z) + r,
    );
  // 축별 이동: 막힌 축만 반사
  for (const [p, v] of [['x', 'vx'], ['z', 'vz'], ['y', 'vy']] as const) {
    const prev = g[p];
    g[p] += g[v] * dt;
    if ((p === 'y' && g.y < r) || inside(g.x, g.y, g.z)) {
      g[p] = p === 'y' ? Math.max(r, prev) : prev;
      if (Math.abs(g[v]) > 1.5) bounced = true;
      g[v] *= -GRENADE.bounce;
      if (p === 'y') {
        g.vx *= 0.7;
        g.vz *= 0.7;
      }
    }
  }
  return bounced;
}
