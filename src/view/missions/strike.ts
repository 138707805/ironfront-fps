import * as THREE from 'three';
import { Artillery } from '../../core/artillery';
import { mulberry32, type Vec3 } from '../../core/math';
import { MissileRaid, MSL } from '../../core/missile';
import { AIR, BASE, EYE, SITES, type SiteKind, type Strike } from '../../core/strike';
import { SWARM } from '../../core/swarm';
import { SwarmAuto } from '../../core/swarmauto';
import { GeoBuilder } from '../build';
import { pool } from '../front';
import { ballisticGeo, cruiseGeo, flakGeo, launcherGeo, place, poseOf, samGeo, shellGeo, Terrain } from '../ordnance';
import { Discs, Fleet, HORNET, Lamps, Swarm } from '../planes';
import { beamMaterial, glow } from '../searchlights';

const [WALL, ROOF, DARK, RUST, SAND] = [0x8b8472, 0x5a5f50, 0x3b3f42, 0x8a4a34, 0x9d855a];
/** 표적의 생김새. 원점은 바닥 가운데. */
const BUILD: Record<SiteKind, (b: GeoBuilder) => void> = {
  fuel: (b) => {
    for (const [x, z] of [[-3.6, -2.4], [3.6, -2.4], [0, 3.4]] as const) b.cyl({ x, y: 2.4, z, r0: 2.7, r1: 2.7, h: 4.8, c: 0xb9b4a2, seg: 14 }).cyl({ x, y: 5, z, r0: 0.3, r1: 2.7, h: 0.6, c: RUST, seg: 14 });
    b.b(0, 0.9, -2.4, 5, 0.3, 0.3, RUST).b(0, 0.7, -6.2, 15, 1.4, 0.6, SAND).b(0, 0.7, 7, 15, 1.4, 0.6, SAND);
  },
  ammo: (b) => {
    for (const x of [-4.6, 4.6]) b.b(x, 1.6, 0, 7.4, 3.2, 10, 0x6b6a55).b(x, 3.6, 0, 7.8, 0.8, 10.4, ROOF).b(x, 1.4, -5.05, 3, 2.6, 0.2, RUST);
    for (let i = 0; i < 6; i++) b.b(-4 + i * 1.6, 0.6, 7.4, 1.3, 1.2, 1.3, 0x6f5638);
    for (const [x, z, w, d] of [[0, 9.4, 20, 1.4], [-10, 0, 1.4, 18], [10, 0, 1.4, 18]] as const) b.b(x, 1.2, z, w, 2.4, d, SAND);
  },
  command: (b) => {
    b.b(0, 2.2, 0, 13, 4.4, 9, WALL).b(0, 4.7, 0, 14, 0.7, 10, DARK).b(1.5, 6.2, 0, 6, 2.6, 5, WALL).b(1.5, 7.8, 0, 6.8, 0.5, 5.8, DARK);
    for (let i = 0; i < 5; i++) b.b(-5 + i * 2.5, 2.4, 4.55, 1.3, 1.1, 0.12, 0xffd890).b(-5 + i * 2.5, 2.4, -4.55, 1.3, 1.1, 0.12, 0xffd890);
    b.cyl({ x: -4.5, y: 9, z: 0, r0: 0.08, r1: 0.2, h: 8.6, c: DARK, seg: 6 }).b(-4.5, 12, 0, 2.4, 0.1, 0.1, DARK).b(-4.5, 10.8, 0, 1.6, 0.1, 0.1, DARK);
  },
  radar: (b) => {
    b.b(0, 1.4, 0, 5, 2.8, 5, 0x5d6b4c).cyl({ x: 0, y: 4.4, z: 0, r0: 0.5, r1: 0.9, h: 3.4, c: DARK, seg: 8 }).b(0, 8, 0.2, 9.4, 4, 0.4, 0x9aa19a, -0.2).b(0, 8, 0.55, 9.8, 0.3, 0.3, DARK, -0.2).b(0, 8, 0.55, 0.3, 4.2, 0.3, DARK, -0.2);
  },
  hangar: (b) => {
    b.geo(new THREE.CylinderGeometry(8, 8, 18, 14, 1, false, 0, Math.PI), new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(Math.PI / 2, 0, Math.PI / 2, 'XYZ')).setPosition(0, 0.2, 0), 0x7c8378);
    b.b(9.1, 3, 0, 0.3, 6, 9, DARK).b(-9.1, 3, 0, 0.3, 6, 9, DARK);
  },
  barracks: (b) => {
    for (const z of [-4.6, 0, 4.6]) b.b(0, 1.3, z, 13, 2.6, 3.4, WALL).b(0, 2.9, z - 0.95, 13.4, 0.2, 2.2, ROOF, 0.42).b(0, 2.9, z + 0.95, 13.4, 0.2, 2.2, ROOF, -0.42);
  },
  trucks: (b) => {
    for (const [x, z] of [[-5, -2.5], [0, -2.5], [5, -2.5], [-5, 4], [0, 4], [5, 4]] as const) b.b(x, 1.6, z + 0.8, 2.3, 2.2, 3.8, 0x5d6b4c).b(x, 1.3, z - 2, 2.1, 1.6, 1.6, 0x4d5548).b(x, 0.45, z, 2.4, 0.7, 5.2, 0x24282b);
  },
};
/** 진지의 바닥과 길, 울타리, 표적이 아닌 건물 */
function groundGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  b.b(0, 0.02, 0, 196, 0.1, 150, 0x6f6250).b(0, 0.06, 0, 190, 0.1, 9, 0x8a7d66).b(8, 0.07, 20, 8, 0.1, 110, 0x8a7d66).b(-40, 0.08, 6, 7, 0.1, 96, 0x857860);
  for (const s of SITES) b.b(s.x - BASE.x, 0.1, s.z - BASE.z, s.r * 2.9, 0.12, s.r * 2.7, 0x7d7362);
  for (const z of [-75, 75]) for (let x = -96; x < 97; x += 6) b.b(x, 1.2, z, 0.2, 2.4, 0.2, DARK).b(x, 1.7, z, 6, 0.08, 0.08, DARK).b(x, 0.9, z, 6, 0.08, 0.08, DARK);
  for (const x of [-98, 98]) for (let z = -72; z < 73; z += 6) b.b(x, 1.2, z, 0.2, 2.4, 0.2, DARK).b(x, 1.7, z, 0.08, 0.08, 6, DARK).b(x, 0.9, z, 0.08, 0.08, 6, DARK);
  for (const [x, z] of [[-94, -70], [94, -70], [-94, 70], [94, 70]] as const) {
    for (const [p, q] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) b.b(x + p, 4, z + q, 0.24, 8, 0.24, 0x5b4632);
    b.b(x, 8.4, z, 3, 1.2, 3, 0x6f5638).b(x, 10.4, z, 3.6, 0.2, 3.6, 0x4d5548);
  }
  return b.build();
}
/** 관측 고지의 능선: 모래주머니와 바위, 삼각대에 올린 관측경 */
function hillGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(false, 0.15);
  const rng = mulberry32(9);
  b.cyl({ x: 0, y: -26, z: 14, r0: 22, r1: 120, h: 52, c: 0x55603c, seg: 26 }, 1, true);
  for (let i = -6; i <= 6; i++) for (const row of [0, 1]) b.b(i * 0.86 + row * 0.4, 0.1 + row * 0.27, -3.1 + Math.abs(i) * 0.07, 0.84, 0.27, 0.48, i % 2 ? SAND : 0xb39a6c, 0, rng() * 0.2 - 0.1);
  for (let i = 0; i < 9; i++) b.ball((i % 2 ? 1 : -1) * (13 + rng() * 9), -0.5, -6 - rng() * 6, 0.6 + rng() * 0.8, 0x6d6a5c, 6, 1.3, 0.7, 1);
  for (const a of [0.4, 2.5, 4.6]) b.limb(2.2, 1.1, -2.4, 2.2 + Math.cos(a) * 0.55, 0, -2.4 + Math.sin(a) * 0.55, 0.03, 0.03, DARK, 5);
  b.b(2.2, 1.24, -2.4, 0.34, 0.24, 0.42, 0x46523c).tube(2.1, 1.28, -2.75, 0.07, 0.34, DARK, 8).tube(2.3, 1.28, -2.75, 0.07, 0.34, DARK, 8);
  return b.build();
}
function rubbleGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const rng = mulberry32(3);
  for (let i = 0; i < 22; i++) b.b((rng() - 0.5) * 1.7, rng() * 0.12, (rng() - 0.5) * 1.6, 0.2 + rng() * 0.34, 0.1 + rng() * 0.2, 0.16 + rng() * 0.3, i % 4 ? 0x34302c : 0x57504a, rng() * 0.7, rng() * 6, rng() * 0.7);
  for (let i = 0; i < 4; i++) b.b(-0.7 + i * 0.46, 0.26, (rng() - 0.5) * 1.2, 0.05, 0.6 + rng() * 0.3, 0.05, 0x211e1c, rng() * 0.6, 0, rng() * 0.6);
  return b.build();
}
const BEAMS = 4;
const FLARES = 64;

/** 공습 세 단계의 화면: 관측 고지, 적 진지, 날아가는 탄과 방공망 */
export class StrikeView {
  readonly group = new THREE.Group();
  private readonly terrain = new Terrain(620, AIR.craters, (rng) => ({ x: (rng() - 0.5) * 760, z: 420 - rng() * 1150 }), (x, z) => Math.hypot(x - BASE.x, z - BASE.z) > 128 && Math.hypot(x, z) > 100 && (Math.abs(x) > 26 || z < -540));
  private readonly hill: THREE.Mesh;
  private readonly sites = new Map<string, THREE.Mesh>();
  private readonly rubble: THREE.InstancedMesh;
  private readonly flaks: THREE.InstancedMesh;
  private readonly racks: THREE.InstancedMesh;
  private readonly shells = new Swarm(shellGeo(), 12, { haze: 0.5 });
  private readonly cruises = new Swarm(cruiseGeo(), MSL.air + 1, { haze: 0.4, emissive: 0x20262c });
  private readonly ballistics = new Swarm(ballisticGeo(), MSL.air + 1, { haze: 0.4, emissive: 0x20262c });
  private readonly sams = new Swarm(samGeo(), AIR.max, { haze: 0.4, emissive: 0x2c2620 });
  private readonly discs = new Discs(SWARM.count);
  private readonly drones = new Fleet('kamikaze', SWARM.count, this.discs);
  private readonly lamps = new Lamps(SWARM.count);
  /** 조준한 자리와 표적으로 잡은 자리의 고리 */
  private readonly rings: THREE.InstancedMesh;
  private readonly beams = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.03, 0.004, 1, 20, 1, true).translate(0, 0.5, 0), beamMaterial(), BEAMS);
  /** 추진 불꽃: 탄마다 빛 한 점 */
  private readonly flares: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  private spin = 0;

  constructor() {
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const ground = new THREE.Mesh(groundGeo(), mat);
    ground.position.set(BASE.x, 0, BASE.z);
    this.hill = new THREE.Mesh(hillGeo(), mat);
    this.hill.position.set(EYE.x, EYE.y - 1.75, EYE.z);
    for (const s of SITES) {
      const b = new GeoBuilder(true);
      BUILD[s.kind](b);
      const mesh = new THREE.Mesh(b.build(), mat);
      mesh.position.set(s.x, 0.1, s.z);
      this.sites.set(s.id, mesh);
      this.group.add(mesh);
    }
    this.rubble = pool(this.group, rubbleGeo(), mat, SITES.length, false);
    this.flaks = pool(this.group, flakGeo(), mat, 6, false);
    this.racks = pool(this.group, launcherGeo(), mat, 2, false);
    this.rings = pool(this.group, new THREE.RingGeometry(0.86, 1, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, fog: false, toneMapped: false }), 2, false);
    this.rings.renderOrder = 6;
    this.rings.setColorAt(0, new THREE.Color(0xffc24a));
    this.rings.setColorAt(1, new THREE.Color(0xff5a3a));
    for (let i = 0; i < BEAMS; i++) this.beams.setColorAt(i, new THREE.Color(0xe6efff).multiplyScalar(1.1));
    this.beams.frustumCulled = false;
    this.beams.renderOrder = 5;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(FLARES * 3), 3).setUsage(THREE.DynamicDrawUsage));
    this.flares = new THREE.Points(g, new THREE.PointsMaterial({ map: glow(), color: 0xffb45a, size: 9, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false }));
    this.flares.frustumCulled = false;
    this.flares.renderOrder = 6;
    this.group.add(this.lamps.points, this.terrain.group, ground, this.hill, this.beams, this.flares, this.shells.mesh, this.cruises.mesh, this.ballistics.mesh, this.sams.mesh, this.drones.mesh, this.discs.mesh);
  }

  private flare(list: readonly Vec3[]): void {
    const at = this.flares.geometry.getAttribute('position') as THREE.BufferAttribute;
    const n = Math.min(FLARES, list.length);
    for (let i = 0; i < n; i++) at.setXYZ(i, list[i]!.x, list[i]!.y, list[i]!.z);
    at.needsUpdate = true;
    this.flares.geometry.setDrawRange(0, n);
    this.flares.visible = n > 0;
  }

  update(s: Strike, dt: number, night: number): void {
    const { field } = s;
    this.spin += dt * 34;
    this.terrain.update(night, field.craters);
    let k = 0;
    for (const q of field.sites) {
      this.sites.get(q.id)!.visible = q.alive;
      if (!q.alive) this.rubble.setMatrixAt(k++, place(q.x, 0.1, q.z, q.x, q.r * 1.15, 0, 0, q.r * 0.8));
    }
    this.rubble.count = k;
    this.rubble.instanceMatrix.needsUpdate = true;
    let [f, r] = [0, 0];
    for (const g of field.guns) {
      if (!g.alive) continue;
      if (g.kind === 'gun') this.flaks.setMatrixAt(f++, place(g.x, 0, g.z, Math.PI + Math.sin(s.time * 0.5 + g.x) * 0.5));
      else this.racks.setMatrixAt(r++, place(g.x, 0, g.z, Math.PI));
    }
    [this.flaks.count, this.racks.count] = [f, r];
    this.flaks.instanceMatrix.needsUpdate = this.racks.instanceMatrix.needsUpdate = true;

    const missiles = s instanceof MissileRaid ? s.missiles : [];
    this.shells.begin();
    if (s instanceof Artillery) for (const p of s.shells) this.shells.put(poseOf(p), 3, 3);
    this.shells.end();
    this.cruises.begin();
    this.ballistics.begin();
    for (const m of missiles) (m.kind === 'cruise' ? this.cruises : this.ballistics).put(poseOf(m));
    this.cruises.end();
    this.ballistics.end();
    this.sams.begin();
    for (const m of field.sams) this.sams.put(poseOf(m), 1.8, 1.8);
    this.sams.end();
    this.discs.begin();
    this.drones.begin();
    this.lamps.begin(s.time);
    if (s instanceof SwarmAuto) for (const d of s.drones) {
      const pose = poseOf(d, Math.sin(d.t * 2.3 + d.phase) * 0.3);
      this.drones.put(pose, this.spin + d.phase, HORNET);
      this.lamps.put(pose, HORNET, d.phase);
    }
    this.drones.end();
    this.lamps.end();
    this.discs.end();
    this.flare([...missiles, ...field.sams, ...(s instanceof MissileRaid ? s.decoys : s instanceof Artillery ? s.shells : [])].map((m) => {
      const v = Math.hypot(m.vx, m.vy, m.vz) || 1;
      return { x: m.x - (m.vx / v) * 3, y: m.y - (m.vy / v) * 3, z: m.z - (m.vz / v) * 3 };
    }));

    const pulse = 1 + Math.sin(s.time * 5) * 0.06;
    this.rings.setMatrixAt(0, place(s.aim.x, 0.6, s.aim.z, 0, 9 * pulse));
    const mark = s instanceof Artillery && s.mark && s.shells.length ? s.laid : null;
    this.rings.setMatrixAt(1, mark ? place(mark.x, 0.7, mark.z, 0, 15) : place(0, -99, 0, 0, 0));
    this.rings.visible = !s.over;
    this.rings.instanceMatrix.needsUpdate = true;

    // 경보가 울리면 탐조등 넷이 하늘을 훑는다
    this.beams.visible = field.siren && night > 0.5;
    if (!this.beams.visible) return;
    for (let i = 0; i < BEAMS; i++) {
      const a = s.time * (0.22 + i * 0.05) + i * 1.9;
      this.beams.setMatrixAt(i, place(BASE.x + (i - 1.5) * 52, 2, BASE.z + (i % 2 ? 40 : -34), 0, 420, 0.5 * Math.sin(a) + 0.25, 0.6 * Math.cos(a * 0.8)));
    }
    this.beams.instanceMatrix.needsUpdate = true;
  }
}
