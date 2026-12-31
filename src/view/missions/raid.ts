import * as THREE from 'three';
import { clamp, dirFromAngles, type Vec3 } from '../../core/math';
import type { MountainOp } from '../../core/mountain';
import type { RaidSite, SiteId } from '../../core/raid';
import { GeoBuilder } from '../build';
import { Figures, FOE_GARB } from '../figures';
import { Nests } from '../nests';
import { glow } from '../searchlights';
import { mountGeo } from './getaway';

const [STEEL, DARK, DRAB, CANVAS, RUST] = [0x59636a, 0x23282b, 0x565f45, 0x6b6a4c, 0xb8552c];
/** 통신 중계기: 다리 셋 달린 격자 기둥과 접시 둘 */
function relayGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(true, 0.2);
  b.b(0, 0.5, 0, 1.3, 1, 1, DRAB).b(0, 1.03, 0, 1.4, 0.08, 1.1, DARK).b(0.3, 0.6, 0.52, 0.5, 0.5, 0.04, DARK);
  b.tube(0, 0, 0, 0.01, 0.01, DARK, 6);
  for (const [x, z] of [[-0.35, -0.3], [0.35, -0.3], [0, 0.35]] as const) b.limb(x, 1, z, x * 0.3, 6.6, z * 0.3, 0.05, 0.035, STEEL, 6);
  for (let i = 0; i < 6; i++) b.b(0, 1.7 + i * 0.85, 0, 0.62 - i * 0.08, 0.05, 0.62 - i * 0.08, STEEL, 0, i * 0.5);
  b.cyl({ x: 0.36, y: 4.9, z: 0, r0: 0.46, r1: 0.3, h: 0.16, c: 0x8d969c, seg: 14, rz: Math.PI / 2 }).cyl({ x: -0.3, y: 5.7, z: 0.1, r0: 0.34, r1: 0.22, h: 0.14, c: 0x8d969c, seg: 12, rz: -Math.PI / 2 });
  return b.limb(0, 6.6, 0, 0, 7.6, 0, 0.02, 0.012, DARK, 5).build();
}
/** 발전기: 궤짝 같은 몸, 배기관, 연료통 */
function generatorGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(true, 0.2);
  b.b(0, 0.2, 0, 2.3, 0.24, 1.5, DARK).b(0, 0.92, 0, 2.1, 1.2, 1.3, DRAB).b(0, 1.56, 0, 2.2, 0.1, 1.4, STEEL);
  for (let i = 0; i < 6; i++) b.b(-0.62 + i * 0.13, 0.95, 0.66, 0.05, 0.8, 0.04, DARK);
  return b.b(0.62, 1, 0.67, 0.55, 0.6, 0.05, 0x8d969c).b(0.62, 1.1, 0.71, 0.36, 0.16, 0.03, RUST).cyl({ x: -0.8, y: 1.95, z: -0.3, r0: 0.09, r1: 0.09, h: 0.8, c: RUST, seg: 8 }).cyl({ x: 1.5, y: 0.45, z: 0.3, r0: 0.3, r1: 0.3, h: 0.9, c: 0x8a4a2c, seg: 12 }).build();
}
/** 방공 레이더의 받침. 도는 접시는 따로 그린다. */
function radarGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(true, 0.2).b(0, 0.5, 0, 2.5, 0.9, 1.9, DRAB).b(0, 1, 0, 2.6, 0.12, 2, DARK).cyl({ x: 0, y: 1.7, z: 0, r0: 0.32, r1: 0.24, h: 1.4, c: STEEL, seg: 10 });
  for (const s of [-1, 1]) b.b(s * 1.5, 0.12, 0, 0.7, 0.16, 0.3, DARK).b(s * 0.8, 0.62, 0.97, 0.6, 0.44, 0.05, 0x8d969c);
  return b.build();
}
const dishGeo = (): THREE.BufferGeometry => {
  const b = new GeoBuilder(true, 0.2).b(0, 0, 0.16, 0.5, 0.5, 0.4, DARK).b(0, 0.1, -0.1, 3.1, 1.2, 0.1, 0x8d969c);
  for (let i = 0; i < 7; i++) b.b(-1.35 + i * 0.45, 0.1, -0.18, 0.05, 1.2, 0.08, STEEL);
  return b.b(0, 0.1, -0.9, 0.16, 0.16, 0.2, RUST).limb(0, -0.4, -0.15, 0, 0.05, -0.85, 0.03, 0.03, DARK, 5).build();
};
/** 지휘 천막: 천 지붕 아래 지도를 펼친 탁자 */
function tentGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(true, 0.2);
  for (const s of [-1, 1]) {
    b.b(s * 0.95, 2.35, 0, 2.15, 0.07, 3.4, CANVAS, 0, 0, s * -0.42).b(s * 1.86, 0.98, 0, 0.06, 1.96, 3.4, CANVAS);
    for (const z of [-1.6, 1.6]) b.cyl({ x: s * 1.82, y: 1, z, r0: 0.04, r1: 0.04, h: 2, c: DARK, seg: 6 });
  }
  b.b(0, 0.86, 0, 1.2, 0.07, 0.8, 0x7a5a38).b(0, 0.91, 0, 0.92, 0.015, 0.6, 0xd9cfa8).b(0.36, 1, -0.2, 0.2, 0.18, 0.16, DARK);
  for (const [x, z] of [[-0.5, -0.3], [0.5, -0.3], [-0.5, 0.3], [0.5, 0.3]] as const) b.b(x, 0.42, z, 0.07, 0.84, 0.07, 0x5e4429);
  return b.build();
}
/** 소형 정찰 드론: 무기 없는 네 날개와 아래의 눈 */
function quadGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(false, 0.2).b(0, 0, 0, 0.26, 0.1, 0.36, 0x33383f).ball(0, -0.09, -0.12, 0.06, 0x9fb8c0, 8);
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) b.limb(0, 0.02, 0, x * 0.34, 0.05, z * 0.34, 0.025, 0.02, DARK, 5).cyl({ x: x * 0.34, y: 0.1, z: z * 0.34, r0: 0.24, r1: 0.24, h: 0.012, c: 0x5b636c, seg: 12 });
  return b.build();
}
const GEO: Partial<Record<SiteId, () => THREE.BufferGeometry>> = { relay: relayGeo, generator: generatorGeo, radar: radarGeo, intel: tentGeo };
/** 살아 있는 동안 깜빡이는 등이 붙은 높이 */
const LAMP: Record<SiteId, number> = { relay: 7.7, generator: 1.85, radar: 1.4, intel: 2.7, aa1: 1.7, aa2: 1.7 };
const [MARK_FOE, MARK_SITE] = [new THREE.Color(0xff5a34), new THREE.Color(0xffc24a)];
const COLD = 0x0c0f12;
const MARKS = 20;
const m4 = new THREE.Matrix4();
const pos = new THREE.Vector3();
const one = new THREE.Vector3();

/** 늘린 임무의 화면: 새 시설, 표식, 드론과 돌, 헬기의 문에 단 총과 땅의 저항 */
export class RaidView {
  readonly group = new THREE.Group();
  private readonly mat = new THREE.MeshLambertMaterial({ vertexColors: true, emissive: COLD });
  /** 멎은 시설은 그을려 어둡다 */
  private readonly dead = new THREE.MeshLambertMaterial({ vertexColors: true, color: 0x4a4540 });
  private readonly sites = new Map<SiteId, THREE.Mesh>();
  private readonly dish = new THREE.Mesh(dishGeo(), this.mat);
  private readonly nests = new Nests(3);
  private readonly foes = new Figures(5, FOE_GARB);
  private readonly quad = new THREE.Mesh(quadGeo(), this.mat);
  private readonly stone = new THREE.Mesh(new THREE.IcosahedronGeometry(0.09, 0), new THREE.MeshLambertMaterial({ color: 0x9a948a, emissive: 0x22201d }));
  private readonly gun = new THREE.Mesh(mountGeo(), new THREE.MeshLambertMaterial({ vertexColors: true, emissive: 0x20262b }));
  /** 표식한 것 위에 뜨는 쐐기. 지형에 가려도 보인다. */
  private readonly marks: THREE.InstancedMesh;
  private readonly lamps: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  private raid: MountainOp['raid'] = null;
  /** 총구가 튀는 정도 */
  private kick = 0;

  constructor() {
    const tip = new THREE.ConeGeometry(0.16, 0.26, 4).rotateX(Math.PI);
    this.marks = new THREE.InstancedMesh(tip, new THREE.MeshBasicMaterial({ fog: false, toneMapped: false, depthTest: false, transparent: true, opacity: 0.9 }), MARKS);
    this.marks.setColorAt(0, MARK_FOE);
    this.marks.renderOrder = 8;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6 * 3), 3).setUsage(THREE.DynamicDrawUsage));
    this.lamps = new THREE.Points(g, new THREE.PointsMaterial({ map: glow(), size: 0.9, color: 0xff5230, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false }));
    this.lamps.frustumCulled = this.marks.frustumCulled = false;
    this.gun.rotation.order = 'YXZ';
    this.quad.rotation.order = 'YXZ';
    this.group.add(this.dish, this.nests.mesh, this.foes.group, this.quad, this.stone, this.gun, this.marks, this.lamps);
  }
  /** 판이 새로 시작되면 그 판의 시설을 세운다 */
  private build(sites: readonly RaidSite[]): void {
    for (const m of this.sites.values()) {
      this.group.remove(m);
      m.geometry.dispose();
    }
    this.sites.clear();
    for (const s of sites) {
      const geo = GEO[s.id];
      if (!geo) continue;
      const mesh = new THREE.Mesh(geo(), this.mat);
      mesh.position.set(s.x, s.y - 0.05, s.z);
      mesh.castShadow = mesh.receiveShadow = true;
      this.sites.set(s.id, mesh);
      this.group.add(mesh);
    }
  }
  /** 문의 총이 불을 뿜는 자리. 개인화기를 들었으면 그 총구다. 쏠 때마다 총이 튄다. */
  muzzle(eye: Vec3, aim: { yaw: number; pitch: number }): Vec3 {
    this.kick = 1;
    const d = dirFromAngles(aim.yaw, aim.pitch);
    return { x: eye.x + d.x * 1.9, y: eye.y - 0.28 + d.y * 1.9, z: eye.z + d.z * 1.9 };
  }
  update(m: MountainOp, camera: THREE.PerspectiveCamera, eye: { yaw: number; pitch: number }, dt: number, time: number): void {
    const { raid } = m;
    this.group.visible = !!raid;
    if (!raid) return;
    if (this.raid !== raid) {
      this.raid = raid;
      this.build(raid.sites);
    }
    // 열상에서는 달아오른 것만 떠오른다
    const hot = raid.thermal.on;
    for (const f of [this.foes.group]) f.children.forEach((c) => ((c as THREE.Mesh).material as THREE.MeshLambertMaterial).emissive.setHex(hot ? 0xffe0b0 : COLD));
    const lamp = this.lamps.geometry.getAttribute('position') as THREE.BufferAttribute;
    raid.sites.forEach((s, i) => {
      const mesh = this.sites.get(s.id);
      if (mesh) mesh.material = s.done && s.id !== 'intel' ? this.dead : this.mat;
      const lit = !s.done && (s.fuse >= 0 ? Math.sin(time * 14) > 0 : Math.sin(time * 3 + i) > 0.2);
      lamp.setXYZ(i, s.x, lit ? s.y + LAMP[s.id] : -60, s.z);
    });
    this.lamps.geometry.setDrawRange(0, raid.sites.length);
    lamp.needsUpdate = true;
    const radar = raid.site('radar');
    this.dish.visible = !!radar;
    if (radar) {
      this.dish.position.set(radar.x, radar.y + (radar.done ? 1.7 : 2.6), radar.z);
      if (!radar.done) this.dish.rotation.set(0, time * 0.9, 0);
      else this.dish.rotation.set(0.6, this.dish.rotation.y, 0.5);
      this.dish.material = radar.done ? this.dead : this.mat;
    }
    const { fight } = raid;
    const p = m.bird;
    this.nests.update(fight ? fight.threats.filter((t) => t.kind === 'aa') : raid.sites.filter((s) => s.id.startsWith('aa')), fight ? p : { x: 0, z: 200 });
    this.foes.begin();
    for (const t of fight?.threats ?? []) {
      if (t.kind !== 'rifle') continue;
      const d = Math.hypot(p.x - t.x, p.z - t.z);
      this.foes.put({ x: t.x, y: t.y, z: t.z, yaw: Math.atan2(t.x - p.x, t.z - p.z), aim: t.alive && !t.quiet ? Math.atan2(p.y - t.y, d) : -0.2, sit: t.quiet > 0 && t.alive ? 0.5 : 0, fall: t.alive ? 0 : 1 });
    }
    this.foes.end();
    this.things(raid, camera, time);
    this.door(m, eye, camera, dt);
  }
  /** 드론과 돌, 표식 */
  private things(raid: NonNullable<MountainOp['raid']>, camera: THREE.PerspectiveCamera, time: number): void {
    const { scout, lures } = raid;
    this.quad.visible = scout.up;
    if (scout.up) {
      this.quad.position.set(scout.at.x, scout.at.y + Math.sin(time * 5) * 0.06, scout.at.z);
      this.quad.rotation.set(Math.sin(time * 1.7) * 0.12, time * 0.7, Math.cos(time * 2.1) * 0.12);
      this.quad.scale.setScalar(1.6);
    }
    const { flying } = lures;
    this.stone.visible = !!flying;
    if (flying) this.stone.position.set(flying.x, flying.y, flying.z);
    let n = 0;
    const put = (x: number, y: number, z: number, c: THREE.Color): void => {
      if (n >= MARKS) return;
      const k = clamp(camera.position.distanceTo(pos.set(x, y, z)) / 13, 0.8, 4);
      this.marks.setMatrixAt(n, m4.makeRotationY(time * 1.5).scale(one.setScalar(k)).setPosition(x, y + k * 0.2, z));
      this.marks.setColorAt(n++, c);
    };
    if (!raid.fight) {
      for (const who of this.marked) if (who.alive && raid.marks.has(who.id)) put(who.x, who.y + 2.15, who.z, MARK_FOE);
      for (const s of raid.sites) if (!s.done && raid.marks.has(s.id)) put(s.x, s.y + LAMP[s.id] + 0.7, s.z, MARK_SITE);
    }
    this.marks.count = n;
    this.marks.visible = n > 0;
    this.marks.instanceMatrix.needsUpdate = this.marks.instanceColor!.needsUpdate = true;
  }
  /** 표식할 수 있는 보초. 부르는 쪽이 채운다. */
  marked: readonly { id: number; alive: boolean; x: number; y: number; z: number }[] = [];
  /** 문에 단 총. 눈앞에서 보는 쪽을 따라 돈다. */
  private door(m: MountainOp, eye: { yaw: number; pitch: number }, camera: THREE.PerspectiveCamera, dt: number): void {
    this.kick = Math.max(0, this.kick - dt * 11);
    this.gun.visible = m.aboard && !m.riding && !m.over && !!m.raid?.fight?.mounted;
    if (!this.gun.visible) return;
    this.gun.rotation.set(eye.pitch + this.kick * 0.02, eye.yaw, 0);
    this.gun.position.set(0.05, -0.36, -1.3 + this.kick * 0.05).applyEuler(this.gun.rotation).add(camera.position);
  }
}
