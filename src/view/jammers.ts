import * as THREE from 'three';
import { JAMMERS, type Jammer } from '../core/jammer';
import { GeoBuilder } from './build';

/** 붉은 등의 높이 */
export const LAMP_Y = 5.35;
const m = new THREE.Matrix4();

/** 차단 중계기: 받침, 배전함, 그 위의 돛대와 접시 */
function relayGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(true);
  const [H, D, R] = [0x5c6157, 0x33383a, 0xa83424];
  b.b(0, 0.12, 0, 1.5, 0.24, 1.5, 0x8d877b).b(0, 0.98, 0, 1.24, 1.5, 1.16, H).b(0, 1.79, 0, 1.36, 0.14, 1.28, D);
  for (const s of [-1, 1]) {
    b.b(0, 1.28, s * 0.6, 0.94, 0.5, 0.06, D).b(0, 0.62, s * 0.6, 0.94, 0.2, 0.05, R);
    for (let i = 0; i < 4; i++) b.b(0, 1.12 + i * 0.11, s * 0.64, 0.84, 0.035, 0.04, 0x757b72);
    b.b(s * 0.48, 2.45, 0, 0.09, 1.4, 0.09, D, 0, 0, s * 0.3).b(0, 2.45, s * 0.48, 0.09, 1.4, 0.09, D, -s * 0.3);
  }
  b.cyl({ x: 0, y: 3.5, z: 0, r0: 0.07, r1: 0.12, h: 3.5, c: 0x6b7274, seg: 8 });
  for (const [y, a] of [[3.2, 0], [3.95, Math.PI / 2], [4.6, Math.PI / 4]] as const) b.b(0, y, 0, 1.5 - (y - 3.2) * 0.4, 0.07, 0.07, D, 0, a);
  for (const s of [-1, 1]) b.cyl({ x: s * 0.42, y: 3.05, z: 0, r0: 0.44, r1: 0.12, h: 0.2, c: 0xb9b5a8, seg: 10, rz: -s * 1.35 });
  b.b(0, LAMP_Y, 0, 0.22, 0.24, 0.22, 0xff4a30);
  return b.build();
}

/** 중계기 세 기를 한 번에 그린다. 부서지면 옆으로 쓰러진다. */
export class JammerView {
  readonly mesh = new THREE.InstancedMesh(relayGeo(), new THREE.MeshLambertMaterial({ vertexColors: true }), JAMMERS.length);

  constructor() {
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = this.mesh.visible = false;
  }
  update(list: readonly Jammer[]): void {
    this.mesh.visible = list.length > 0;
    list.forEach(({ alive, def: { x, y, z } }, i) => {
      if (alive) m.identity();
      else m.makeRotationFromEuler(new THREE.Euler(0.12, i * 2, 1.32));
      this.mesh.setMatrixAt(i, m.setPosition(x, alive ? y : y + 0.55, z));
    });
    if (list.length) this.mesh.instanceMatrix.needsUpdate = true;
  }
}
