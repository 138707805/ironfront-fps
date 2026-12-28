import * as THREE from 'three';
import { DOORS, NEST } from '../../core/bunkermap';
import type { CqbMission } from '../../core/cqb';
import { smooth } from '../../core/math';
import { GeoBuilder } from '../build';
import { pool } from '../front';

const m4 = new THREE.Matrix4();
const pos = new THREE.Vector3();
const quat = new THREE.Quaternion();
const euler = new THREE.Euler();
const size = new THREE.Vector3();
const color = new THREE.Color();
const LAMP = { locked: 0xff3a24, shut: 0xffb04a, open: 0x6dffa0 } as const;

/** 너비 1m짜리 철문. 원점은 경첩, 문짝이 +x로 뻗는다. */
function leafGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(false, 0.25);
  b.b(0.5, 1.14, 0, 0.99, 2.26, 0.07, 0x5b676c);
  for (const s of [-1, 1]) {
    for (const y of [0.14, 1.14, 2.14]) b.b(0.5, y, s * 0.045, 0.95, 0.1, 0.03, 0x46525a);
    for (const x of [0.06, 0.94]) b.b(x, 1.14, s * 0.045, 0.08, 2.2, 0.03, 0x46525a);
    b.b(0.5, 1.68, s * 0.045, 0.34, 0.12, 0.03, 0x15191d).b(0.5, 0.62, s * 0.045, 0.62, 0.07, 0.02, 0xc98a34);
    b.b(0.84, 1.08, s * 0.075, 0.05, 0.3, 0.05, 0xb9b3a4).b(0.84, 1.08, s * 0.05, 0.1, 0.12, 0.04, 0x2a3036);
  }
  for (const y of [0.4, 1.9]) b.cyl({ x: 0.01, y, z: 0, r0: 0.05, r1: 0.05, h: 0.2, c: 0x2a3036, seg: 8 });
  return b.build();
}
/** 총안 위에 얹은 기관총. 총구가 -x를 본다. */
function gunGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(true, 0.25);
  b.b(0.45, 0, 0, 0.62, 0.13, 0.11, 0x2b2e34).b(-0.02, 0.02, 0, 0.5, 0.09, 0.09, 0x3b4048).cyl({ x: -0.42, y: 0.02, z: 0, r0: 0.022, r1: 0.022, h: 0.5, c: 0x17181c, seg: 8, rz: Math.PI / 2 });
  b.b(0.4, -0.05, 0.16, 0.24, 0.2, 0.16, 0x55614a).b(0.86, -0.01, 0, 0.22, 0.1, 0.07, 0x17181c);
  for (const s of [-1, 1]) b.b(0.28, -0.3, s * 0.12, 0.05, 0.56, 0.05, 0x3b4048, s * 0.3);
  return b.build();
}

/** 제9막의 움직이는 것: 여닫히는 철문과 그 자물쇠 등, 거치된 기관총, 총에 단 손전등 */
export class BunkerView {
  readonly group = new THREE.Group();
  private readonly leaves: THREE.InstancedMesh;
  private readonly locks: THREE.InstancedMesh;
  /** 감쇠를 낮춰 코앞의 벽은 덜 타고 통로 끝까지는 닿는다 */
  private readonly torch = new THREE.SpotLight(0xffeed2, 13, 32, 0.56, 0.9, 0.7);

  constructor() {
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.leaves = pool(this.group, leafGeo(), mat, DOORS.length);
    this.locks = pool(this.group, new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial(), DOORS.length, false);
    DOORS.forEach((def, i) => {
      // 문틀 위 양쪽으로 비치는 작은 등
      const [w, d] = def.axis === 'x' ? [0.34, 0.44] : [0.44, 0.34];
      this.locks.setMatrixAt(i, m4.makeScale(w, 0.07, d).setPosition(def.x, 2.36, def.z));
    });
    const gun = new THREE.Mesh(gunGeo(), mat);
    gun.position.set(NEST.x, NEST.y, NEST.z);
    this.group.add(gun, this.torch, this.torch.target);
  }

  update(m: CqbMission, cam: THREE.PerspectiveCamera, lit: boolean): void {
    m.doors.forEach((d, i) => {
      const { x, z, w, axis } = d.def;
      const swing = smooth(0, 1, d.t) * 1.72;
      // 경첩은 벽을 따라 d.hinge 쪽 끝에 있고, 문짝은 거기서 반대쪽 끝을 향하다가 d.swings 쪽으로 돈다
      const [along, out] = [-Math.cos(swing) * d.hinge, Math.sin(swing) * d.swings];
      const [dx, dz] = axis === 'z' ? [out, along] : [along, out];
      const end = (d.hinge * w) / 2;
      m4.compose(pos.set(axis === 'z' ? x : x + end, 0, axis === 'z' ? z + end : z), quat.setFromEuler(euler.set(0, Math.atan2(-dz, dx), 0)), size.set(w, 1, 1));
      this.leaves.setMatrixAt(i, m4);
      this.locks.setColorAt(i, color.setHex(LAMP[d.locked ? 'locked' : d.passable ? 'open' : 'shut']));
    });
    this.leaves.instanceMatrix.needsUpdate = this.locks.instanceColor!.needsUpdate = true;
    this.torch.visible = lit;
    this.torch.position.copy(cam.position);
    cam.getWorldDirection(this.torch.target.position).multiplyScalar(6).add(cam.position);
  }
}
