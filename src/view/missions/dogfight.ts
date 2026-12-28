import * as THREE from 'three';
import type { Craft, Dogfight } from '../../core/dogfight';
import type { Vec3 } from '../../core/math';
import { Discs, Fleet, Shots, type Pose } from '../planes';
import { Clouds, LandDisc } from '../sky';

/** 기체를 실제보다 조금 크게 그려 멀리서도 알아보게 한다 */
const FOE = 1.5;

/** 제8막의 하늘: 들판과 해안 위의 공중전 */
export class DuelView {
  readonly group = new THREE.Group();
  private readonly discs = new Discs(14);
  private readonly allies = new Fleet('fighter', 5, this.discs);
  private readonly foes = new Fleet('raider', 9, this.discs);
  private readonly shots = new Shots(80, 13);
  private readonly land = new LandDisc(4000);
  private readonly clouds: Clouds;
  private readonly at = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler(0, 0, 0, 'YXZ');
  private spin = 0;

  constructor(mobile: boolean) {
    this.clouds = new Clouds(mobile ? 20 : 34, 1900, [250, 470], [55, 140], 0.86);
    this.group.add(this.land.mesh, this.clouds.mesh, this.allies.mesh, this.foes.mesh, this.discs.mesh, this.shots.mesh);
  }

  point(p: Vec3): THREE.Vector3 {
    return new THREE.Vector3(p.x, p.y, p.z);
  }
  /** 날개 기총의 총구 */
  gun(c: Craft, side: 1 | -1): THREE.Vector3 {
    this.at.compose(this.point(c), this.q.setFromEuler(this.e.set(c.pitch, c.yaw, c.bank)), new THREE.Vector3(1, 1, 1));
    return new THREE.Vector3(side * 2.6, -0.18, -2.6).applyMatrix4(this.at);
  }

  update(g: Dogfight, dt: number, time: number, camera: THREE.Camera): void {
    this.land.follow(camera.position, 0);
    this.clouds.drift.x = (this.clouds.drift.x + dt * 5) % 1900;
    this.spin += dt * (14 + g.me.speed * 0.2);
    this.discs.begin();
    this.allies.begin();
    this.foes.begin();
    for (const c of [g.me, ...g.crafts]) {
      if (c.state === 'gone') continue;
      const pose: Pose = { x: c.x, y: c.y, z: c.z, yaw: c.yaw, pitch: c.pitch, bank: c.bank };
      const spin = c.state === 'falling' ? null : c === g.me ? this.spin : time * 25 + c.id;
      if (c.side === 'enemy') this.foes.put(pose, spin, FOE);
      else this.allies.put(pose, spin, c === g.me ? 1 : FOE);
    }
    this.allies.end();
    this.foes.end();
    this.discs.end();
    this.shots.update(g.rounds, g.me);
  }
}
