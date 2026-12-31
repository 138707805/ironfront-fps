import type * as THREE from 'three';
import { mulberry32, type Vec3 } from '../core/math';
import { GeoBuilder } from './build';
import { Swarm } from './planes';

/** 총구까지의 높이와 앞으로 나온 거리(m). 예광탄은 여기서 솟는다. */
export const NEST_MUZZLE = { up: 3.1, out: 1.35 } as const;
/** 하늘에서 내려다보이는 쌍열 대공 총좌: 모래주머니 두른 자리와 비스듬히 치켜든 총열. 앞은 -z다. */
function nestGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const rng = mulberry32(77);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    b.b(Math.cos(a) * 2.3, 0.34, Math.sin(a) * 2.3, 1.15, 0.68 + rng() * 0.12, 0.5, 0x6d6248, 0.15, Math.PI / 2 - a);
  }
  b.cyl({ x: 0, y: 0.5, z: 0, r0: 0.55, r1: 0.4, h: 1, c: 0x39413b, seg: 8 }).b(0, 1.25, 0.1, 1.1, 0.7, 0.8, 0x424b44).b(0, 1.5, 0.62, 1.5, 0.9, 0.08, 0x4b554d);
  for (const s of [-0.26, 0.26]) b.limb(s, 1.5, -0.2, s, NEST_MUZZLE.up, -NEST_MUZZLE.out, 0.1, 0.06, 0x23282a, 6).b(s, NEST_MUZZLE.up, -NEST_MUZZLE.out, 0.17, 0.17, 0.17, 0x15191a);
  return b.build();
}
/** 땅의 대공 총좌 여럿을 한 번에 그린다 */
export class Nests {
  private readonly swarm: Swarm;
  constructor(max: number) {
    this.swarm = new Swarm(nestGeo(), max, { emissive: 0x14181c, haze: 0.5 });
  }
  get mesh(): THREE.InstancedMesh {
    return this.swarm.mesh;
  }
  /** 총열이 저마다 at 쪽을 본다 */
  update(list: readonly Vec3[], at: { x: number; z: number }): void {
    this.swarm.begin();
    for (const { x, y, z } of list) this.swarm.put({ x, y, z, yaw: Math.atan2(x - at.x, z - at.z) });
    this.swarm.end();
  }
}
/** 그 총좌의 총구. 예광탄이 떠나는 자리다. */
export function nestMuzzle({ x, y, z }: Vec3, at: { x: number; z: number }): Vec3 {
  const d = Math.hypot(at.x - x, at.z - z) || 1;
  return { x: x + ((at.x - x) / d) * NEST_MUZZLE.out, y: y + NEST_MUZZLE.up, z: z + ((at.z - z) / d) * NEST_MUZZLE.out };
}
