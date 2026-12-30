import * as THREE from 'three';
import { DEF, type Defense } from '../../core/defense';
import { SHIELD } from '../../core/shield';
import { barrelGeo, pitGeo, yoke } from '../aa';
import { GeoBuilder } from '../build';
import { pool } from '../front';
import { ballisticGeo, cruiseGeo, place, poseOf, samGeo, shellGeo, Terrain } from '../ordnance';
import { Discs, Fleet, HORNET, Lamps, Shots, Swarm } from '../planes';


const [SAND, SAND2, LOG, DARK, CANVAS] = [0xb39a6c, 0x9d855a, 0x5b4632, 0x33393d, 0x5d6b4c];

/** 진지 뒤의 엄폐호: 통나무 지붕과 흙, 앞은 눈높이만큼 틔운다 */
function shelterGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(true);
  for (let i = 0; i < 9; i++) b.cyl({ x: 0, y: 1.72, z: 2.7 + i * 0.36, r0: 0.17, r1: 0.17, h: 5.4, c: i % 2 ? LOG : 0x6a5139, seg: 7, rz: Math.PI / 2 });
  b.b(0, 2.05, 4.2, 5.6, 0.5, 3.6, 0x5f5138).b(0, 2.36, 4.3, 4.6, 0.24, 2.8, 0x55603c);
  for (const s of [-1, 1]) {
    b.b(s * 2.55, 0.8, 4.2, 0.3, 1.6, 3.4, SAND2).b(s * 2.3, 0.8, 2.75, 0.22, 1.6, 0.22, LOG);
    for (let row = 0; row < 3; row++) b.b(s * 1.7, 0.14 + row * 0.26, 2.7, 1.1, 0.25, 0.5, row % 2 ? SAND : SAND2, 0, s * 0.06);
  }
  b.b(0, 0.8, 5.95, 5.4, 1.6, 0.2, 0x4a3c2c).b(0, 0.02, 4.2, 5, 0.06, 3.4, 0x4a3c2c);
  return b.build();
}
/** 지키는 진지: 천막, 창고, 무전탑, 요격탄 발사대 */
function campGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(true);
  b.b(0, 0.01, 0, 26, 0.05, 24, 0x6f6250).b(0, 0.02, 30, 9, 0.05, 60, 0x7b6d55);
  for (const [x, z] of [[-24, -8], [-26, 6], [27, 4], [24, 18], [-22, 20]] as const) {
    b.b(x, 1.1, z, 6, 2.2, 8, CANVAS).b(x - 1.55, 2.75, z, 3.7, 0.12, 8.4, 0x6a7a56, 0, 0, 0.5).b(x + 1.55, 2.75, z, 3.7, 0.12, 8.4, 0x6a7a56, 0, 0, -0.5);
  }
  for (const [x, z, c] of [[20, -12, 0x7a5a48], [23, -14, 0x4f6470], [-14, 26, 0x5a6048]] as const) b.b(x, 1.3, z, 2.5, 2.6, 6, c);
  // 요격탄 발사대
  b.b(5.6, 0.5, 3.6, 2.4, 1, 3.2, 0x4d5548);
  for (const s of [-0.5, 0.5]) for (const y of [0, 1]) b.b(5.6 + s, 1.6 + y * 0.72, 3.2 + y * 0.4, 0.62, 0.62, 3, y ? 0x6f7658 : 0x666c52, 0.6);
  // 무전탑
  for (const [p, q] of [[-0.8, -0.8], [0.8, -0.8], [-0.8, 0.8], [0.8, 0.8]] as const) b.b(-13 + p * 0.6, 7, -16 + q * 0.6, 0.16, 14, 0.16, DARK);
  for (let y = 1.5; y < 14; y += 2) b.b(-13, y, -16, 1.1, 0.1, 1.1, DARK);
  b.b(-13, 14.4, -16, 0.1, 2.4, 0.1, 0xc9402c);
  for (const [x, z, r] of [[-9, -8, 0.3], [9, -9, -0.35], [-12, 3, 1.4], [12, 6, 1.7]] as const) for (let row = 0; row < 3; row++) for (let i = -2; i <= 2; i++) b.b(x + Math.cos(r) * i * 0.98, 0.16 + row * 0.29, z - Math.sin(r) * i * 0.98, 0.95, 0.3, 0.5, (i + row) % 2 ? SAND : SAND2, 0, r);
  return b.build();
}

/** 「철우산」 발사대: 트레일러 위에 세워 묶은 발사관 여섯 */
function umbrellaGeo(): THREE.BufferGeometry {
  const { x, z } = SHIELD.at;
  const b = new GeoBuilder(true).b(x, 0.55, z, 2.6, 0.5, 3.4, 0x4d5548);
  for (const p of [-1, 1]) for (const q of [-1.1, 1.1]) b.b(x + p * 1.6, 0.2, z + q, 0.9, 0.16, 0.3, DARK).cyl({ x: x + p, y: 0.32, z: z + q, r0: 0.34, r1: 0.34, h: 0.3, c: 0x1d2126, seg: 10, rz: Math.PI / 2 });
  for (let i = 0; i < 6; i++) b.cyl({ x: x - 0.7 + (i % 3) * 0.7, y: 2, z: z - 0.4 + Math.floor(i / 3) * 0.8, r0: 0.3, r1: 0.3, h: 2.6, c: i % 2 ? 0x6f7658 : 0x666c52, seg: 10, rx: -0.2 }).cyl({ x: x - 0.7 + (i % 3) * 0.7, y: 3.28, z: z - 0.66 + Math.floor(i / 3) * 0.8, r0: 0.31, r1: 0.31, h: 0.1, c: 0xc9402c, seg: 10, rx: -0.2 });
  return b.build();
}
/** 도는 레이더: 기둥 위의 휜 판. 원점이 회전축이다. */
function dishGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(false, 0.1).cyl({ x: 0, y: -1.6, z: 0, r0: 0.16, r1: 0.3, h: 3.2, c: DARK, seg: 8 }).b(0, 0, 0.3, 0.4, 0.4, 0.7, DARK);
  for (let i = -3; i <= 3; i++) b.b(i * 0.52, 0.35, -0.1 - (9 - i * i) * 0.045, 0.54, 1.5, 0.08, i % 2 ? 0x9aa19a : 0x8b928b, 0, -i * 0.09);
  return b.b(0, 0.35, -1.15, 0.1, 0.1, 0.5, 0xc9402c).build();
}

/** 공습 방어의 화면: 대공포, 엄폐호, 진지와 날아오는 것들 */
export class DefenseView {
  readonly group = new THREE.Group();
  private readonly terrain = new Terrain(420, 28, (rng) => {
    const a = rng() * 6.2832;
    const r = 62 + rng() * rng() * 430;
    return { x: Math.cos(a) * r, z: Math.sin(a) * r };
  }, (x, z) => Math.abs(x) > 7 || z < 0);
  private readonly mount: THREE.Mesh;
  private readonly guns: THREE.InstancedMesh;
  private readonly kick = [0, 0];
  private side = 0;
  private readonly shells = new Swarm(shellGeo(), 18, { haze: 0.5, emissive: 0x241a10 });
  private readonly cruises = new Swarm(cruiseGeo(), 8, { haze: 0.5, emissive: 0x20262c });
  private readonly ballistics = new Swarm(ballisticGeo(), 8, { haze: 0.5, emissive: 0x20262c });
  private readonly sams = new Swarm(samGeo(), DEF.sam.count, { emissive: 0x2c2620 });
  private readonly discs = new Discs(18);
  private readonly drones = new Fleet('kamikaze', 18, this.discs);
  private readonly lamps = new Lamps(18);
  private readonly umbrellas = new Swarm(samGeo(), SHIELD.tubes, { emissive: 0x4a4438 });
  private readonly dish: THREE.Mesh;
  /** 낙탄 예상 지점의 고리 */
  private readonly marks: THREE.InstancedMesh;
  private readonly shots = new Shots(24, 11);
  private readonly tip = new THREE.Vector3();
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly one = new THREE.Vector3(1, 1, 1);

  constructor() {
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const still = [pitGeo(), shelterGeo(), campGeo(), umbrellaGeo()].map((g) => new THREE.Mesh(g, mat));
    for (const s of still) s.castShadow = s.receiveShadow = true;
    // 모래주머니 둘레의 문이 엄폐호 쪽을 보게 돌린다
    still[0]!.rotation.y = -Math.PI / 2;
    this.mount = new THREE.Mesh(yoke().build(), mat);
    this.guns = pool(this.group, barrelGeo(), mat, 2, false);
    this.dish = new THREE.Mesh(dishGeo(), mat);
    this.dish.position.set(-6.4, 3.4, 5.2);
    this.marks = pool(this.group, new THREE.RingGeometry(0.8, 1, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xff4a2a, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, fog: false, toneMapped: false }), 6, false);
    this.marks.renderOrder = 6;
    this.group.add(this.dish, this.lamps.points, this.umbrellas.mesh, this.terrain.group, ...still, this.mount, this.shells.mesh, this.cruises.mesh, this.ballistics.mesh, this.sams.mesh, this.drones.mesh, this.discs.mesh, this.shots.mesh);
  }
  /** 쏜 총열을 뒤로 밀고 총구의 자리를 돌려준다 */
  fired(): THREE.Vector3 {
    this.side ^= 1;
    this.kick[this.side] = 1;
    this.guns.getMatrixAt(this.side, this.m);
    return this.tip.set(0, -0.56, -3.35).applyMatrix4(this.m);
  }
  update(d: Defense, dt: number, night: number): void {
    this.terrain.update(night, d.craters);
    this.mount.rotation.y = d.yaw;
    this.q.setFromEuler(this.e.set(d.pitch, d.yaw, 0));
    [-1, 1].forEach((s, i) => {
      const k = (this.kick[i] = Math.max(0, this.kick[i]! - dt * 13));
      this.tip.set(s * 0.72, 0, k * 0.2).applyQuaternion(this.q);
      this.guns.setMatrixAt(i, this.m.compose(this.tip.add(DEF.eye as THREE.Vector3), this.q, this.one));
    });
    this.guns.instanceMatrix.needsUpdate = true;
    const sets = { shell: this.shells, cruise: this.cruises, ballistic: this.ballistics };
    for (const s of Object.values(sets)) s.begin();
    this.discs.begin();
    this.drones.begin();
    this.lamps.begin(d.time);
    for (const f of d.foes) {
      if (f.kind === 'drone') {
        const pose = poseOf(f, Math.sin(d.time * 2 + f.phase) * 0.2);
        this.drones.put(pose, d.time * 34 + f.phase, HORNET);
        this.lamps.put(pose, HORNET, f.phase);
      }
      else sets[f.kind].put(poseOf(f));
    }
    for (const s of Object.values(sets)) s.end();
    this.drones.end();
    this.lamps.end();
    this.discs.end();
    this.sams.begin();
    for (const m of d.missiles) this.sams.put(poseOf(m));
    this.sams.end();
    this.umbrellas.begin();
    for (const m of d.shield.up) this.umbrellas.put(poseOf(m), 1.3, 1.3);
    this.umbrellas.end();
    this.dish.rotation.y = -d.time * 2.4;
    // 떨어질 때가 가까울수록 고리가 조여든다
    const { incoming } = d.shield;
    this.marks.count = Math.min(incoming.length, this.marks.instanceMatrix.count);
    this.marks.visible = this.marks.count > 0;
    for (let i = 0; i < this.marks.count; i++) this.marks.setMatrixAt(i, place(incoming[i]!.x, 0.12, incoming[i]!.z, 0, 2.4 + Math.min(incoming[i]!.eta, 6) * 1.1 + Math.sin(d.time * 12) * 0.2));
    this.marks.instanceMatrix.needsUpdate = true;
    this.shots.update(d.rounds, DEF.eye);
  }
}
