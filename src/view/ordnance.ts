import * as THREE from 'three';
import { mulberry32, type Vec3 } from '../core/math';
import { GeoBuilder } from './build';
import { pool } from './front';
import { craterGeo } from './naval';
import type { Pose } from './planes';
import { LandDisc } from './sky';

/** 공습과 방어가 함께 쓰는 탄과 땅. 기수가 -z다. */
export const poseOf = (p: Vec3 & { vx: number; vy: number; vz: number }, bank = 0): Pose => ({ x: p.x, y: p.y, z: p.z, yaw: Math.atan2(-p.vx, -p.vz), pitch: Math.atan2(p.vy, Math.hypot(p.vx, p.vz)), bank });

/** 포탄. 멀리서도 보이게 실제보다 크다. */
export const shellGeo = (): THREE.BufferGeometry => new GeoBuilder().tube(0, 0, 0.3, 0.5, 1.6, 0x5a5348, 8).tube(0, 0, -1, 0.5, 1, 0x7c6a3c, 8, 0.05).tube(0, 0, 1.14, 0.56, 0.12, 0xb8863a, 8).build();
/** 순항 미사일: 짧은 날개와 등의 흡입구 */
export function cruiseGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const [P, D] = [0x99a09c, 0x4b5256];
  b.tube(0, 0, 0, 0.42, 5, P, 10).tube(0, 0, -2.9, 0.42, 0.8, D, 10, 0.08).tube(0, 0, 2.7, 0.34, 0.4, D, 10).b(0, -0.42, 0.9, 0.4, 0.3, 1, D);
  for (const s of [-1, 1]) b.b(s * 1.3, 0, 0.2, 2.1, 0.09, 0.7, P, 0, -s * 0.22);
  for (const a of [0, 1, 2]) b.b(Math.cos(a * 2.094 + 1.571) * 0.6, Math.sin(a * 2.094 + 1.571) * 0.6, 2.2, 0.9, 0.07, 0.6, D, 0, 0, a * 2.094 + 1.571);
  return b.build();
}
/** 탄도 미사일: 굵고 길다 */
export function ballisticGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const [P, D] = [0x7d8468, 0x3d4238];
  b.tube(0, 0, 0.4, 0.62, 6.4, P, 10).tube(0, 0, -3.8, 0.62, 2, D, 10, 0.05).tube(0, 0, -1.6, 0.64, 0.3, 0xb8552c, 10);
  for (const a of [0, 1, 2, 3]) b.b(Math.cos(a * 1.571) * 0.95, Math.sin(a * 1.571) * 0.95, 3.1, 0.9, 0.09, 1.1, D, 0, 0, a * 1.571);
  return b.build();
}
export function samGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder().tube(0, 0, 0, 0.26, 3.4, 0xb9b4a4, 8).tube(0, 0, -2, 0.26, 0.7, 0xa8482c, 8, 0.03);
  for (const a of [0, 1]) b.b(0, 0, 1.4, 1.3, 0.06, 0.6, 0x4b5256, 0, 0, a * 1.571).b(0, 0, -0.5, 0.9, 0.05, 0.4, 0x4b5256, 0, 0, a * 1.571);
  return b.build();
}
/** 요격탄 발사대: 비스듬히 선 네 발사관 */
export function launcherGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(true).b(0, 0.7, 0, 3, 1.2, 4.6, 0x5a6048).b(0, 1.6, 0.6, 2, 0.8, 1.6, 0x454a3a);
  for (const x of [-0.8, 0.8]) for (const y of [0, 1]) b.b(x, 2.7 + y * 1.05, -0.4 + y * 0.6, 0.9, 0.9, 4.4, y ? 0x6f7658 : 0x666c52, 0.62);
  return b.build();
}
/** 멀리서 본 대공포: 쌍열과 모래주머니 */
export function flakGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(true).cyl({ x: 0, y: 0.5, z: 0, r0: 2.6, r1: 3.1, h: 1, c: 0x9d855a, seg: 12 }).cyl({ x: 0, y: 1.2, z: 0, r0: 0.7, r1: 0.9, h: 1, c: 0x3a4045, seg: 8 });
  for (const s of [-0.5, 0.5]) b.b(s, 2.6, 1.6, 0.18, 0.18, 4, 0x2b3035, -0.6).b(s, 1.7, 0.2, 0.4, 0.6, 1, 0x4a5257);
  return b.build();
}
/** 두 겹 원뿔 침엽수 */
export const pineGeo = (): THREE.BufferGeometry => new GeoBuilder().cyl({ x: 0, y: 0.6, z: 0, r0: 0.16, r1: 0.22, h: 1.2, c: 0x4a3826, seg: 5 }).cyl({ x: 0, y: 2.4, z: 0, r0: 0.55, r1: 1.7, h: 2.8, c: 0x2f4630, seg: 7 }).cyl({ x: 0, y: 4.5, z: 0, r0: 0, r1: 1.15, h: 2.6, c: 0x39543a, seg: 7 }).build();

const m4 = new THREE.Matrix4();
const pos = new THREE.Vector3();
const quat = new THREE.Quaternion();
const euler = new THREE.Euler(0, 0, 0, 'YXZ');
const scl = new THREE.Vector3();
export const place = (x: number, y: number, z: number, ry = 0, s = 1, rx = 0, rz = 0, sy = s): THREE.Matrix4 => m4.compose(pos.set(x, y, z), quat.setFromEuler(euler.set(rx, ry, rz)), scl.set(s, sy, s));

/** 하늘에서 내려다보는 땅: 들판과 나무, 구덩이. 나무는 free가 참인 곳에만 선다. */
export class Terrain {
  readonly group = new THREE.Group();
  private readonly land: LandDisc;
  private readonly pits: THREE.InstancedMesh;
  private dug: readonly object[] = [];
  private last: object | undefined;

  constructor(trees: number, pits: number, spread: (rng: () => number) => { x: number; z: number }, free: (x: number, z: number) => boolean) {
    this.land = new LandDisc(3400);
    // 강과 마을이 없는 들판 쪽을 깐다
    this.land.at.set(560, 900);
    this.land.mesh.position.y = -0.06;
    const lambert = new THREE.MeshLambertMaterial({ vertexColors: true });
    const wood = pool(this.group, pineGeo(), lambert, trees, false);
    wood.receiveShadow = false;
    const rng = mulberry32(41);
    for (let i = 0, k = 0; i < trees * 5 && k < trees; i++) {
      const { x, z } = spread(rng);
      if (!free(x, z)) continue;
      wood.setMatrixAt(k++, place(x, 0, z, rng() * 6.28, 0.75 + rng() * 0.55));
    }
    this.pits = pool(this.group, craterGeo(), lambert, pits, false);
    this.pits.count = 0;
    const dirt = new THREE.Color(0x5a4836);
    for (let i = 0; i < pits; i++) this.pits.setColorAt(i, dirt);
    this.group.add(this.land.mesh);
  }
  update(night: number, craters: readonly { x: number; z: number; r: number }[]): void {
    this.land.mesh.material.uniforms.uNight!.value = night;
    // 구덩이가 늘거나 새 판이 될 때만 다시 놓는다
    if (craters === this.dug && craters.at(-1) === this.last) return;
    this.dug = craters;
    this.last = craters.at(-1);
    this.pits.count = Math.min(craters.length, this.pits.instanceMatrix.count);
    for (let i = 0; i < this.pits.count; i++) {
      const c = craters[i]!;
      this.pits.setMatrixAt(i, place(c.x, 0, c.z, i * 1.7, c.r, 0, 0, c.r * 0.7));
    }
    this.pits.instanceMatrix.needsUpdate = true;
  }
}
