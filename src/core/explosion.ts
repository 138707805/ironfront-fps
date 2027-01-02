import { clamp, type Vec3 } from './math';
import { blocked, topAt, type Solid, type Solids, floorAt } from './solids';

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

export interface Blast {
  radius: number;
  damage: number;
  core: number;
}
/** 빨간 드럼통 폭발 */
export const BARREL_BLAST: Blast = { radius: 7, damage: 130, core: 1.8 };

/** 핵심 반경 안은 최대, 이후 가장자리까지 선형 감소. 엄폐물에 가리면 0. */
export function blastDamage(dist: number, covered = false, b: Blast = GRENADE): number {
  if (covered) return 0;
  const k = clamp((dist - b.core) / (b.radius - b.core), 0, 1);
  return b.damage * (1 - k);
}

/** 가슴과 머리 중 하나라도 보이면 맞은 것으로 본다. */
export function blastAt(c: Vec3, s: Vec3 & { height: number }, solids: readonly Solid[], b: Blast = GRENADE): number {
  const chest = { x: s.x, y: s.y + s.height * 0.6, z: s.z };
  const head = { x: s.x, y: s.y + s.height * 0.95, z: s.z };
  const dist = Math.hypot(c.x - chest.x, c.y - chest.y, c.z - chest.z);
  if (dist >= b.radius) return 0;
  return blastDamage(dist, blocked(c, chest, solids) && blocked(c, head, solids), b);
}

export interface Grenade extends Vec3 {
  vx: number;
  vy: number;
  vz: number;
  fuse: number;
}

/** 튕기면 true. 터지면 fuse <= 0. */
export function stepGrenade(g: Grenade, dt: number, solids: Solids): boolean {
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
    const floor = solids.land?.height(g.x, g.z) ?? floorAt(g.x, g.z, solids.pits);
    if (g.y < floor + (p === 'y' ? r : -0.3) || inside(g.x, g.y, g.z)) {
      g[p] = p === 'y' ? Math.max(floor + r, prev) : prev;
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

/** from에서 to까지 t초 만에 닿는 포물선 초속도 */
export function lob(from: Vec3, to: Vec3, t: number): { vx: number; vy: number; vz: number } {
  return {
    vx: (to.x - from.x) / t,
    vy: (to.y - from.y) / t + (GRENADE.gravity * t) / 2,
    vz: (to.z - from.z) / t,
  };
}

/** 튕김까지 미리 굴려 본 폭발 지점 */
export function predictBlast(g: Grenade, solids: Solids): Vec3 {
  const p = { ...g };
  while (p.fuse > 0) stepGrenade(p, 1 / 60, solids);
  return { x: p.x, y: p.y, z: p.z };
}
