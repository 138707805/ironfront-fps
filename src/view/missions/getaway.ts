import * as THREE from 'three';
import type { CarPose, Getaway } from '../../core/getaway';
import { GeoBuilder } from '../build';
import { ALLY_GARB, FOE_GARB, Figures } from '../figures';
import { glow } from '../searchlights';

/** 뒷자리에서 뒤를 보는 눈(차 기준, 기수는 -z) */
export const GUNNER = { y: 2.25, z: 0.75 } as const;
/** 지붕 없는 전술 차량. 바퀴 사이 땅이 원점이다. */
function carGeo(paint: number, mark: number): THREE.BufferGeometry {
  const b = new GeoBuilder(false, 0.3);
  const [D, T] = [0x1c1f20, 0x15171a];
  b.b(0, 0.72, 0, 1.9, 0.34, 4.3, paint).b(0, 1.06, -1.5, 1.78, 0.42, 1.3, paint).b(0, 0.92, -2.18, 1.7, 0.4, 0.12, D).b(0, 0.6, -2.3, 1.9, 0.2, 0.18, D);
  // 앞창 틀과 굴림대, 짐칸 옆판
  for (const s of [-1, 1]) {
    b.limb(s * 0.82, 1.25, -0.84, s * 0.78, 1.86, -0.62, 0.04, 0.04, D, 6, 0).limb(s * 0.84, 0.9, 0.34, s * 0.8, 2.02, 0.34, 0.045, 0.045, D, 6, 0);
    b.b(s * 0.92, 1.06, 1.2, 0.08, 0.5, 1.9, paint).b(s * 0.92, 0.98, -0.3, 0.07, 0.34, 1, paint).b(s * 0.965, 1.1, 1.2, 0.02, 0.18, 1.1, mark);
    for (const z of [-1.42, 1.42]) b.geo(new THREE.CylinderGeometry(0.47, 0.47, 0.32, 14).rotateZ(Math.PI / 2), new THREE.Matrix4().makeTranslation(s * 0.88, 0.47, z), T).geo(new THREE.CylinderGeometry(0.22, 0.22, 0.34, 10).rotateZ(Math.PI / 2), new THREE.Matrix4().makeTranslation(s * 0.88, 0.47, z), 0x4c5355).b(s * 0.88, 1, z, 0.4, 0.07, 1.16, paint);
    b.b(s * 0.62, 1.08, -2.18, 0.24, 0.2, 0.06, 0xfff2cc).b(s * 0.75, 0.86, 2.17, 0.16, 0.1, 0.05, 0xff3018).b(s * 0.42, 1.0, -0.2, 0.5, 0.14, 0.5, 0x2c3130).b(s * 0.42, 1.32, 0.08, 0.5, 0.56, 0.12, 0x2c3130);
  }
  b.b(0, 1.86, -0.62, 1.6, 0.05, 0.05, D).b(0, 2.02, 0.34, 1.66, 0.07, 0.07, D).b(0, 0.96, 2.14, 1.8, 0.34, 0.08, paint).b(0, 0.88, 1.2, 1.76, 0.05, 1.8, 0x35393a);
  return b.build();
}
/** 뒤를 보는 거치 기관총. 받침의 꼭대기가 원점이고 -z를 겨눈다. */
export function mountGeo(): THREE.BufferGeometry {
  return new GeoBuilder().b(0, 0, 0.1, 0.13, 0.17, 0.62, 0x24292b).tube(0, 0.02, -0.62, 0.032, 0.9, 0x2d3335, 8).tube(0, 0.02, -1.06, 0.05, 0.14, 0x15181a, 8).b(0.17, -0.05, 0.02, 0.18, 0.2, 0.26, 0x4a5236).b(0, 0.12, -0.12, 0.03, 0.05, 0.36, 0x15181a).b(-0.09, -0.03, 0.46, 0.04, 0.14, 0.05, 0x15181a).b(0.09, -0.03, 0.46, 0.04, 0.14, 0.05, 0x15181a).build();
}
const m4 = new THREE.Matrix4();
const pos = new THREE.Vector3();
const quat = new THREE.Quaternion();
const euler = new THREE.Euler(0, 0, 0, 'YXZ');
const one = new THREE.Vector3(1, 1, 1);

/** 차량 퇴출: 내 차와 뒤쫓는 두 대, 그 위의 사람들과 전조등 */
export class CarView {
  readonly group = new THREE.Group();
  private readonly mine: THREE.Mesh;
  private readonly foes: THREE.InstancedMesh;
  private readonly gun: THREE.Mesh;
  private readonly crew = new Figures(2, ALLY_GARB);
  private readonly thugs = new Figures(4, FOE_GARB);
  private readonly lamps: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  /** 총구가 튀는 정도 */
  kick = 0;

  constructor(foes: number) {
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true, emissive: 0x0c0f12 });
    this.mine = new THREE.Mesh(carGeo(0x4a5a5e, 0x2f9dff), mat);
    this.mine.castShadow = true;
    this.mine.rotation.order = 'YXZ';
    this.foes = new THREE.InstancedMesh(carGeo(0x5e5140, 0xff7a2f), mat, foes);
    this.foes.castShadow = true;
    this.foes.frustumCulled = false;
    this.gun = new THREE.Mesh(mountGeo(), mat);
    this.gun.rotation.order = 'YXZ';
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(foes * 6), 3).setUsage(THREE.DynamicDrawUsage));
    this.lamps = new THREE.Points(g, new THREE.PointsMaterial({ map: glow(), size: 2.6, color: 0xfff0c8, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false }));
    this.lamps.frustumCulled = false;
    this.group.add(this.mine, this.foes, this.gun, this.crew.group, this.thugs.group, this.lamps);
  }
  /** 차 안의 한 점을 월드로 */
  static at(p: CarPose, x: number, y: number, z: number): THREE.Vector3 {
    return pos.set(x, y, z).applyQuaternion(quat.setFromEuler(euler.set(p.pitch, p.yaw, p.roll))).add({ x: p.x, y: p.y, z: p.z } as THREE.Vector3).clone();
  }
  /** aim: 타고 있을 때 총이 보는 쪽 */
  update(w: Getaway, aim: { yaw: number; pitch: number } | null, dt: number, time: number): void {
    const p = w.pose;
    this.kick = Math.max(0, this.kick - dt * 9);
    const jog = w.on ? Math.sin(time * 23) * 0.018 : 0;
    this.mine.position.set(p.x, p.y + jog, p.z);
    this.mine.rotation.set(p.pitch, p.yaw, p.roll);
    const seat = (v: CarPose, x: number, y: number, z: number, turn: number) => ({ ...xyz(CarView.at(v, x, y, z)), yaw: v.yaw + turn });
    this.crew.begin();
    this.crew.put({ ...seat(p, -0.42, 0.72, 0, 0), sit: 1 });
    if (!w.on) this.crew.put({ ...seat(p, 0.6, 0.9, 1.3, 2.2), aim: -0.3 });
    this.crew.end();
    this.gun.visible = !!aim;
    if (aim) {
      this.gun.position.copy(CarView.at(p, 0, GUNNER.y - 0.34, GUNNER.z + 0.62));
      this.gun.rotation.set(aim.pitch + this.kick * 0.03, aim.yaw, 0);
      this.gun.translateZ(this.kick * 0.05);
    }
    this.thugs.begin();
    const lamp = this.lamps.geometry.getAttribute('position') as THREE.BufferAttribute;
    this.foes.count = w.foes.length;
    w.foes.forEach((f, i) => {
      const v = w.foePose(f);
      const wreck = f.down >= 0;
      // 부서진 차는 앞이 들렸다 옆으로 기운다
      if (wreck) Object.assign(v, { roll: v.roll + Math.min(1, f.down * 2.2) * 0.5, y: v.y + 0.18 });
      this.foes.setMatrixAt(i, m4.compose(pos.set(v.x, v.y, v.z), quat.setFromEuler(euler.set(v.pitch, v.yaw, v.roll)), one));
      for (const [j, s] of [-1, 1].entries()) {
        const l = wreck ? { x: 0, y: -50, z: 0 } : CarView.at(v, s * 0.62, 1.08, -2.3);
        lamp.setXYZ(i * 2 + j, l.x, l.y, l.z);
      }
      if (wreck) return;
      this.thugs.put({ ...seat(v, -0.42, 0.72, 0, 0), sit: 1 });
      this.thugs.put({ ...seat(v, 0.1, 0.9, 0.9, 0), aim: 0.02 });
    });
    this.foes.visible = this.foes.count > 0;
    this.foes.instanceMatrix.needsUpdate = lamp.needsUpdate = true;
    this.lamps.geometry.setDrawRange(0, w.foes.length * 2);
    this.lamps.visible = this.foes.visible;
    this.thugs.end();
  }
}
const xyz = ({ x, y, z }: THREE.Vector3) => ({ x, y, z });
/** 총을 쏘는 자리 */
export const muzzleOf = (p: CarPose, aim: { yaw: number; pitch: number }): THREE.Vector3 => CarView.at(p, 0, GUNNER.y - 0.32, GUNNER.z + 0.62).add(new THREE.Vector3(-Math.sin(aim.yaw) * Math.cos(aim.pitch), Math.sin(aim.pitch), -Math.cos(aim.yaw) * Math.cos(aim.pitch)).multiplyScalar(1.15));
