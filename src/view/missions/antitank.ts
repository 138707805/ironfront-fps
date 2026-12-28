import * as THREE from 'three';
import type { AntitankMission, Vehicle, VehicleKind } from '../../core/antitank';
import { ARMOR_TOTAL, WAVES } from '../../core/antitank';
import { ROAD_HALF, ROUTES } from '../../core/crossmap';
import { HALF_X } from '../../core/layout';
import { smooth, wrapAngle } from '../../core/math';
import { GeoBuilder } from '../build';
import { pool } from '../front';
import { carGeo, hullGeo, THEIRS, trackGeo, trackMaterial, turretGeo } from '../tank';

const body = new THREE.Matrix4();
const top = new THREE.Matrix4();
const m4 = new THREE.Matrix4();
const pos = new THREE.Vector3();
const quat = new THREE.Quaternion();
const euler = new THREE.Euler(0, 0, 0, 'YXZ');
const one = new THREE.Vector3(1, 1, 1);
const none = new THREE.Matrix4().makeScale(0, 0, 0);
const color = new THREE.Color();
const at = (m: THREE.Matrix4, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): THREE.Matrix4 =>
  m.compose(pos.set(x, y, z), quat.setFromEuler(euler.set(rx, ry, rz)), one);

const ROCKETS = 6;
const SHELLS = 6;
const TANKS = WAVES.flat().filter(([k]) => k === 'tank').length;
/** 포탑이 얹히는 높이 */
const RING: Record<VehicleKind, number> = { car: 1.66, tank: 1.54 };

function rocketGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(false, 0.2);
  b.tube(0, 0, 0, 0.055, 0.5, 0x8c6d45, 10).tube(0, 0, -0.34, 0.02, 0.2, 0x3b4048, 10, 0.055);
  for (const [x, y] of [[1, 0], [0, 1]] as const) b.b(0, 0, 0.26, 0.05 + x * 0.24, 0.05 + y * 0.24, 0.14, 0x3b4048);
  return b.build();
}
/** 맵 밖으로 이어지는 큰길. 두 갈래가 갈라지기 전이라 한 줄이면 된다. */
function roadGeo(): THREE.BufferGeometry {
  const pts = ROUTES.north.filter(([x]) => x > HALF_X - 2).filter((_, i) => i % 3 === 0);
  const p: number[] = [];
  pts.slice(1).forEach(([x1, z1], i) => {
    const [x0, z0] = pts[i]!;
    const l = Math.hypot(x1 - x0, z1 - z0);
    const [nx, nz] = [(-(z1 - z0) / l) * ROAD_HALF, ((x1 - x0) / l) * ROAD_HALF];
    const q = [[x0 + nx, z0 + nz], [x0 - nx, z0 - nz], [x1 - nx, z1 - nz], [x1 + nx, z1 + nz]] as const;
    for (const k of [0, 1, 2, 0, 2, 3]) p.push(q[k]![0], 0.04, q[k]![1]);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(p.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  return g;
}

/** 제10막의 장갑 대열과 로켓, 포탄 */
export class ArmorView {
  readonly group = new THREE.Group();
  private readonly hulls: Record<VehicleKind, THREE.InstancedMesh>;
  private readonly tops: Record<VehicleKind, THREE.InstancedMesh>;
  private readonly tracks: THREE.InstancedMesh;
  private readonly rolls = new THREE.InstancedBufferAttribute(new Float32Array(TANKS * 2), 1);
  private readonly rockets: THREE.InstancedMesh;
  private readonly shells: THREE.InstancedMesh;
  private readonly rolled = new Map<number, number>();

  constructor() {
    const { group } = this;
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const cars = ARMOR_TOTAL - TANKS;
    this.hulls = { car: pool(group, carGeo(), mat, cars), tank: pool(group, hullGeo(THEIRS, 2.9, 5.9, 1.3), mat, TANKS) };
    this.tops = { car: pool(group, turretGeo(THEIRS, 0.6, 1.5), mat, cars), tank: pool(group, turretGeo(THEIRS, 0.82, 2.5), mat, TANKS) };
    const track = trackGeo();
    track.setAttribute('aRoll', this.rolls);
    this.tracks = pool(group, track, trackMaterial(), TANKS * 2, false);
    this.rockets = pool(group, rocketGeo(), mat, ROCKETS, false);
    this.shells = pool(group, new THREE.CylinderGeometry(0.06, 0.12, 2.2, 6).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 1.7, 0.6), fog: false }), SHELLS, false);
    const road = new THREE.Mesh(roadGeo(), new THREE.MeshLambertMaterial({ color: 0x9a835c, side: THREE.DoubleSide }));
    road.receiveShadow = true;
    group.add(road);
  }

  update(m: AntitankMission, dt: number, time: number): void {
    const used = { car: 0, tank: 0 };
    for (const v of m.vehicles) {
      const i = used[v.kind]++;
      this.place(m, v, i, dt, time);
    }
    for (const kind of ['car', 'tank'] as const) {
      for (const mesh of [this.hulls[kind], this.tops[kind]]) mesh.count = used[kind];
    }
    this.tracks.count = used.tank * 2;
    const fly = (mesh: THREE.InstancedMesh, list: readonly { x: number; y: number; z: number; vx: number; vy: number; vz: number }[], n: number): void => {
      mesh.count = Math.min(n, list.length);
      list.slice(0, n).forEach((r, i) => mesh.setMatrixAt(i, at(m4, r.x, r.y, r.z, Math.atan2(r.vy, Math.hypot(r.vx, r.vz)), Math.atan2(-r.vx, -r.vz))));
    };
    fly(this.rockets, m.rockets, ROCKETS);
    fly(this.shells, m.shells, SHELLS);
    for (const mesh of this.group.children) {
      if (!(mesh instanceof THREE.InstancedMesh)) continue;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    this.rolls.needsUpdate = true;
  }

  private place(m: AntitankMission, v: Vehicle, i: number, dt: number, time: number): void {
    const age = m.time - v.diedAt;
    const rel = wrapAngle(v.turretYaw - v.heading);
    const kick = v.alive && v.kind === 'tank' ? Math.max(0, 1 - (m.time - v.firedAt) * 3) ** 2 : 0;
    const rock = v.alive ? Math.min(1, v.speed / 6) * 0.012 : 0;
    // 쏘면 차체가 뒤로 들리고, 달리면 흔들리고, 부서지면 주저앉아 기운다
    at(body, v.x, v.alive ? 0 : -0.14 * smooth(0, 0.6, age), v.z, Math.cos(rel) * kick * 0.05 + Math.sin(time * 9 + v.id) * rock, v.heading, -Math.sin(rel) * kick * 0.05 + (v.alive ? Math.sin(time * 7 + v.id * 2) * rock : smooth(0, 0.5, age) * 0.06));
    this.hulls[v.kind].setMatrixAt(i, body);
    at(top, 0, RING[v.kind], 0.1, 0, rel).premultiply(body);
    if (!v.alive && v.kind === 'tank') {
      // 전차의 포탑은 솟구쳤다가 옆에 처박힌다
      const t = Math.min(age, 1.45);
      at(top, v.x + t * 1.9, Math.max(0.4, RING.tank + 8.6 * t - 8.2 * t * t), v.z + t * 1.7, t * 1.9, v.turretYaw + t * 1.6, t * 1.5);
    }
    this.tops[v.kind].setMatrixAt(i, top);
    // 맞은 순간 번쩍이고, 타 버리면 검게 그을린다
    const hot = Math.max(0, 1 - (m.time - v.hurtAt) * 6);
    color.setScalar(v.alive ? 1 + hot * 1.5 : 0.2 + Math.max(0, 0.6 - age * 0.3));
    this.hulls[v.kind].setColorAt(i, color);
    this.tops[v.kind].setColorAt(i, color);
    if (v.kind === 'car') return;
    const run = (this.rolled.get(v.id) ?? 0) + v.speed * dt;
    this.rolled.set(v.id, run);
    for (const s of [0, 1]) {
      this.rolls.setX(i * 2 + s, run);
      this.tracks.setMatrixAt(i * 2 + s, at(m4, s ? 1.16 : -1.16, 0, 0).premultiply(body));
      this.tracks.setColorAt(i * 2 + s, color.setScalar(v.alive ? 1 : 0.4));
    }
  }

  /** 새 판이면 지난 판의 차를 지운다 */
  reset(): void {
    this.rolled.clear();
    for (const mesh of [...Object.values(this.hulls), ...Object.values(this.tops), this.tracks]) {
      for (let i = 0; i < mesh.instanceMatrix.count; i++) mesh.setMatrixAt(i, none);
      mesh.count = 0;
    }
  }
}
