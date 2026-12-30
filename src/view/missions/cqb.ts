import * as THREE from 'three';
import type { CqbPlan } from '../../core/bunkermap';
import type { CqbMission } from '../../core/cqb';
import { GeoBuilder } from '../build';
import { DoorsView } from '../doors';

/** 총안 위에 얹은 기관총. 총구가 -x를 본다. */
function gunGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(true, 0.25);
  b.b(0.45, 0, 0, 0.62, 0.13, 0.11, 0x2b2e34).b(-0.02, 0.02, 0, 0.5, 0.09, 0.09, 0x3b4048).cyl({ x: -0.42, y: 0.02, z: 0, r0: 0.022, r1: 0.022, h: 0.5, c: 0x17181c, seg: 8, rz: Math.PI / 2 });
  b.b(0.4, -0.05, 0.16, 0.24, 0.2, 0.16, 0x55614a).b(0.86, -0.01, 0, 0.22, 0.1, 0.07, 0x17181c);
  for (const s of [-1, 1]) b.b(0.28, -0.3, s * 0.12, 0.05, 0.56, 0.05, 0x3b4048, s * 0.3);
  return b.build();
}

/** 제9막의 움직이는 것: 여닫히는 철문, 거치된 기관총, 총에 단 손전등 */
export class BunkerView {
  readonly group = new THREE.Group();
  private readonly doors: DoorsView;
  /** 감쇠를 낮춰 코앞의 벽은 덜 타고 통로 끝까지는 닿는다 */
  private readonly torch = new THREE.SpotLight(0xffeed2, 13, 32, 0.56, 0.9, 0.7);

  constructor({ doors, nest }: CqbPlan) {
    this.doors = new DoorsView(this.group, doors);
    if (nest) {
      const gun = new THREE.Mesh(gunGeo(), new THREE.MeshLambertMaterial({ vertexColors: true }));
      gun.position.set(nest.x, nest.y, nest.z);
      this.group.add(gun);
    }
    this.group.add(this.torch, this.torch.target);
  }

  update(m: CqbMission, cam: THREE.PerspectiveCamera, lit: boolean): void {
    this.doors.update(m.doors, cam.position);
    this.torch.visible = lit;
    this.torch.position.copy(cam.position);
    cam.getWorldDirection(this.torch.target.position).multiplyScalar(6).add(cam.position);
  }
}
