import * as THREE from 'three';
import type { AntitankMission, Vehicle, VehicleKind } from '../../core/antitank';
import { ARMOR_TOTAL, WAVES } from '../../core/antitank';
import { MINE, mineProgress } from '../../core/atmine';
import { ESCORT } from '../../core/counterdrone';
import { ROAD_HALF, ROUTES } from '../../core/crossmap';
import { HALF_X } from '../../core/layout';
import { smooth, wrapAngle } from '../../core/math';
import { GeoBuilder } from '../build';
import { Figures, FOE_GARB } from '../figures';
import { pool } from '../front';
import { carGeo, hullGeo, THEIRS, trackGeo, trackMaterial, turretGeo } from '../tank';

const body = new THREE.Matrix4();
const top = new THREE.Matrix4();
const m4 = new THREE.Matrix4();
const pos = new THREE.Vector3();
const quat = new THREE.Quaternion();
const euler = new THREE.Euler(0, 0, 0, 'YXZ');
const one = new THREE.Vector3(1, 1, 1);
const size = new THREE.Vector3();
const none = new THREE.Matrix4().makeScale(0, 0, 0);
const color = new THREE.Color();
const HEAVY_TINT = new THREE.Color(0.62, 0.72, 0.8);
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
/** 대전차 지뢰: 흩어진 흙 위에 놓인 원반 */
function mineGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(false, 0.2);
  b.cyl({ x: 0, y: 0.005, z: 0, r0: 0.62, r1: 0.5, h: 0.03, c: 0x6d5438, seg: 9 });
  b.cyl({ x: 0, y: 0.03, z: 0, r0: MINE.size, r1: MINE.size * 0.94, h: 0.1, c: 0x4a5540, seg: 14 });
  b.cyl({ x: 0, y: 0.12, z: 0, r0: 0.15, r1: 0.13, h: 0.04, c: 0x2c3230, seg: 10 });
  return b.build();
}
/** 공격 드론: 납작한 몸통, 네 팔과 모터, 앞을 향한 탄두 */
function droneGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(false, 0.2);
  b.b(0, 0, 0, 0.26, 0.1, 0.42, 0x3a4048).b(0, 0.08, 0.05, 0.16, 0.07, 0.24, 0x59616c);
  b.tube(0, -0.09, -0.2, 0.05, 0.4, 0xb8552c, 8);
  for (const [x, z] of ARMS) {
    b.b(x / 2, 0.02, z / 2, 0.05, 0.035, 0.5, 0x2b3036, 0, x * z > 0 ? 0.785 : -0.785);
    b.cyl({ x, y: 0, z, r0: 0.045, r1: 0.04, h: 0.1, c: 0x20242a, seg: 8 });
  }
  return b.build();
}
/** 반응장갑: 전차 겉에 벽돌처럼 붙인 폭약 상자. 차체와 포탑에 따로 붙는다. */
function brickGeo(part: 'hull' | 'turret'): THREE.BufferGeometry {
  const b = new GeoBuilder(false, 0.3);
  const brick = (x: number, y: number, z: number, w: number, h: number, d: number, rx = 0, ry = 0): void => void b.b(x, y, z, w, h, d, 0x5f6650, rx, ry).b(x, y, z, w * 0.5, h * 1.04, d * 1.04, 0x3e4436, rx, ry);
  for (const s of [-1, 1]) {
    if (part === 'hull') for (let i = 0; i < 6; i++) brick(s * 1.56, 1.02, -2 + i * 0.82, 0.18, 0.5, 0.74);
    else for (const z of [-0.6, 0.12, 0.84]) brick(s, 0.4, z, 0.2, 0.46, 0.62, 0, s * 0.14);
  }
  if (part === 'hull') for (const x of [-0.7, 0, 0.7]) {
    for (const k of [0, 1]) brick(x, 1.42 - k * 0.3, -1.95 - k * 0.48, 0.62, 0.16, 0.5, -0.56);
    brick(x, 1.2, 2.72, 0.62, 0.46, 0.16);
  }
  return b.build();
}
const ARMS = [[-0.32, -0.32], [0.32, -0.32], [-0.32, 0.32], [0.32, 0.32]] as const;
const MINES = MINE.count + WAVES.length - 1;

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
  /** 반응장갑이 붙은 전차만큼만 그린다: 차체와 포탑 */
  private readonly bricks: readonly [THREE.InstancedMesh, THREE.InstancedMesh];
  private readonly rolls = new THREE.InstancedBufferAttribute(new Float32Array(TANKS * 2), 1);
  private readonly rockets: THREE.InstancedMesh;
  private readonly shells: THREE.InstancedMesh;
  private readonly mines: THREE.InstancedMesh;
  private readonly lamps: THREE.InstancedMesh;
  private readonly drone: THREE.InstancedMesh;
  private readonly rotors: THREE.InstancedMesh;
  private readonly rolled = new Map<number, number>();
  /** 대열의 보병과 해치 위의 승무원 */
  private readonly guards = new Figures(ARMOR_TOTAL * (ESCORT.length + 1), FOE_GARB);

  constructor() {
    const { group } = this;
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const cars = ARMOR_TOTAL - TANKS;
    this.hulls = { car: pool(group, carGeo(), mat, cars), tank: pool(group, hullGeo(THEIRS, 2.9, 5.9, 1.3), mat, TANKS) };
    this.tops = { car: pool(group, turretGeo(THEIRS, 0.6, 1.5), mat, cars), tank: pool(group, turretGeo(THEIRS, 0.82, 2.5), mat, TANKS) };
    const track = trackGeo();
    track.setAttribute('aRoll', this.rolls);
    this.tracks = pool(group, track, trackMaterial(), TANKS * 2, false);
    this.bricks = [pool(group, brickGeo('hull'), mat, TANKS, false), pool(group, brickGeo('turret'), mat, TANKS, false)];
    this.rockets = pool(group, rocketGeo(), mat, ROCKETS, false);
    this.shells = pool(group, new THREE.CylinderGeometry(0.06, 0.12, 2.2, 6).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 1.7, 0.6), fog: false }), SHELLS, false);
    this.mines = pool(group, mineGeo(), mat, MINES, false);
    this.lamps = pool(group, new THREE.IcosahedronGeometry(0.05, 0), new THREE.MeshBasicMaterial({ fog: false }), MINES, false);
    this.drone = pool(group, droneGeo(), mat, 1);
    this.rotors = pool(group, new THREE.CylinderGeometry(0.24, 0.24, 0.012, 14), new THREE.MeshBasicMaterial({ color: 0x20262e, transparent: true, opacity: 0.42, depthWrite: false }), ARMS.length, false);
    const road = new THREE.Mesh(roadGeo(), new THREE.MeshLambertMaterial({ color: 0x9a835c, side: THREE.DoubleSide }));
    road.receiveShadow = true;
    group.add(road, this.guards.group);
  }

  update(m: AntitankMission, dt: number, time: number): void {
    const used = { car: 0, tank: 0 };
    for (const mesh of this.bricks) mesh.count = 0;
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
    this.gear(m, time);
    for (const mesh of this.group.children) {
      if (!(mesh instanceof THREE.InstancedMesh)) continue;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    this.rolls.needsUpdate = true;
    this.escort(m, time);
  }
  private escort({ guard }: AntitankMission, time: number): void {
    this.guards.begin();
    for (const s of guard?.shooters ?? []) {
      const fall = s.alive ? 0 : smooth(0, 0.5, guard!.time - s.diedAt);
      // 부서진 차의 승무원은 해치 안으로 사라진다
      if (s.kind === 'gun' && fall) continue;
      const walk = s.kind === 'rifle' && s.alive && !s.firing && s.of.speed > 0.4;
      this.guards.put({ x: s.x, y: s.kind === 'gun' ? s.y - 1.42 : 0, z: s.z, yaw: s.yaw, aim: s.pitch, stride: walk ? time * 8 + s.id * 1.7 : 0, fall });
    }
    this.guards.end();
  }

  /** 묻은 지뢰와 떠 있는 공격 드론 */
  private gear({ mines, drone: q }: AntitankMission, time: number): void {
    let n = 0;
    for (const b of mines.mines) {
      if ((b.state !== 'placing' && b.state !== 'armed') || n >= MINES) continue;
      this.mines.setMatrixAt(n, at(m4, b.x, b.y + 0.12 * (1 - mineProgress(b)), b.z, 0, b.id));
      // 등은 장전되기 전에는 노랗게 켜져 있고, 장전되면 붉게 깜빡인다
      const on = !b.armed || Math.sin(time * 9 + b.id) > 0;
      this.lamps.setMatrixAt(n, on ? at(m4, b.x, b.y + 0.19, b.z) : none);
      this.lamps.setColorAt(n++, b.armed ? color.setRGB(3.4, 0.35, 0.2) : color.setRGB(2.4, 1.7, 0.3));
    }
    this.mines.count = this.lamps.count = n;
    this.drone.count = q.active ? 1 : 0;
    this.rotors.count = q.active ? ARMS.length : 0;
    if (!q.active) return;
    // 드론의 눈으로 볼 때 화면 가장자리에 팔과 날개가 걸린다
    at(body, q.x, q.y - 0.3, q.z, q.pitch, q.yaw);
    body.scale(size.setScalar(1.5));
    this.drone.setMatrixAt(0, body);
    ARMS.forEach(([x, z], i) => this.rotors.setMatrixAt(i, at(m4, x, 0.11, z, 0, time * 60).premultiply(body)));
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
    if (v.era > 0) {
      // 불에 탈수록 검붉어진다
      color.setRGB(1, 0.35 + v.era * 0.65, 0.25 + v.era * 0.75);
      this.bricks.forEach((mesh, k) => {
        mesh.setMatrixAt(mesh.count, k ? top : body);
        mesh.setColorAt(mesh.count++, color);
      });
    }
    // 맞은 순간 번쩍이고, 타 버리면 검게 그을린다
    const hot = Math.max(0, 1 - (m.time - v.hurtAt) * 6);
    color.setScalar(v.alive ? 1 + hot * 1.5 : 0.2 + Math.max(0, 0.6 - age * 0.3));
    // 중장갑은 한 톤 어둡고 차갑다
    if (v.heavy) color.multiply(HEAVY_TINT);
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
    this.mines.count = this.lamps.count = this.drone.count = this.rotors.count = 0;
    for (const mesh of this.bricks) mesh.count = 0;
    for (const mesh of [...Object.values(this.hulls), ...Object.values(this.tops), this.tracks]) {
      for (let i = 0; i < mesh.instanceMatrix.count; i++) mesh.setMatrixAt(i, none);
      mesh.count = 0;
    }
  }
}
