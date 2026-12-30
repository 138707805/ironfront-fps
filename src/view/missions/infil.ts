import * as THREE from 'three';
import { clamp, dirFromAngles, lerp, mulberry32, type Vec3 } from '../../core/math';
import { CAMP } from '../../core/opsmap';
import { BOMB, type StealthMission } from '../../core/stealth';
import { TEL, type TelMission } from '../../core/tel';
import { GeoBuilder } from '../build';
import { ballisticGeo } from '../ordnance';
import { Discs, Fleet } from '../planes';
import { glow } from '../searchlights';

const lambert = (): THREE.Material => new THREE.MeshLambertMaterial({ vertexColors: true });
const haloMat = (color: number): THREE.SpriteMaterial => new THREE.SpriteMaterial({ map: glow(), color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false });

/** 설치한 폭탄: 묶은 덩이와 시계, 깜빡이는 등 */
function bombGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(false, 0.2);
  for (const x of [-0.14, 0, 0.14]) b.b(x, 0.12, 0, 0.12, 0.2, 0.34, 0x9a5a3a);
  return b.b(0, 0.13, 0, 0.46, 0.04, 0.05, 0x23282d).b(0, 0.27, 0, 0.24, 0.1, 0.18, 0x2c3238).b(0, 0.3, 0.095, 0.16, 0.05, 0.01, 0xff6a3a).build();
}
/** 불탄 탄약고: 원래 벽과 지붕을 살짝 크게 덮는 그을음과 무너진 더미. 원점은 탄약고 가운데 바닥. */
function wreckGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(true);
  const [C, D] = [0x26211d, 0x3a332c];
  b.b(4, 1.5, 0, 0.5, 3.04, 9.1, C).b(0, 3.14, 0, 9.12, 0.4, 9.72, C);
  for (const s of [-1, 1]) b.b(0, 1.5, s * 4.3, 8.1, 3.04, 0.5, C);
  const rng = mulberry32(12);
  for (let i = 0; i < 34; i++) b.b(-2 + rng() * 5.4, 0.2 + rng() * 0.8, (rng() - 0.5) * 7.6, 0.4 + rng() * 1.1, 0.24 + rng() * 0.5, 0.4 + rng() * 0.9, i % 3 ? C : D, rng(), rng() * 6, rng());
  for (let i = 0; i < 7; i++) b.b(-3 + i, 3.6, (rng() - 0.5) * 7, 1.4, 0.2, 1.2, D, rng() * 0.8, rng() * 6, rng() * 0.8);
  return b.build();
}
/** 은밀 침투의 화면: 폭탄과 설치할 자리의 표시, 폭파한 뒤의 탄약고 */
export class StealthView {
  readonly group = new THREE.Group();
  private readonly bomb = new THREE.Mesh(bombGeo(), lambert());
  private readonly led = new THREE.Sprite(haloMat(0xff3a22));
  private readonly ring = new THREE.Mesh(new THREE.RingGeometry(0.62, 0.7, 36).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffc24a, transparent: true, opacity: 0.8, depthWrite: false, fog: false }));

  private readonly ruin = new THREE.Mesh(wreckGeo(), lambert());

  /** ammo: 탄약고 가운데 */
  constructor(ammo: { x: number; z: number } = CAMP.ammo) {
    this.bomb.castShadow = true;
    this.ruin.position.set(ammo.x, 0, ammo.z);
    this.group.add(this.bomb, this.led, this.ring, this.ruin);
  }
  wreck(on: boolean): void {
    this.ruin.visible = on;
  }
  update(m: Pick<StealthMission, 'at' | 'phase' | 'plant' | 'fuse'>, time: number): void {
    const { at, phase, plant } = m;
    const infil = phase === 'infil';
    this.ring.visible = infil;
    this.ring.position.set(at.x, 0.06, at.z);
    this.ring.scale.setScalar(1 + Math.sin(time * 4) * 0.08);
    this.bomb.visible = plant > 0 && (infil || phase === 'armed');
    this.bomb.position.set(at.x, 0, at.z);
    this.bomb.scale.setScalar(infil ? 0.4 + plant * 0.6 : 1);
    // 터질 때가 가까울수록 빨리 깜빡인다
    const rate = phase === 'armed' ? lerp(18, 4, m.fuse / BOMB.fuse) : 3;
    this.led.visible = this.bomb.visible && Math.sin(time * rate) > 0;
    this.led.position.set(at.x, 0.42, at.z);
    this.led.scale.setScalar(0.5);
  }
}

/** 발사대 차체: 여덟 바퀴와 앞 운전칸, 버팀다리. 원점은 땅, 앞이 -z다. */
function carrierGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(true, 0.2);
  const [P, D, L] = [0x59634a, 0x23282b, 0x6d785a];
  b.b(0, 1.05, 0.3, 2.5, 0.42, 9, P).b(0, 1.75, -3.7, 2.6, 1.6, 1.7, L).b(0, 2.1, -4.57, 2.2, 0.62, 0.06, 0x9fb8c0).b(0, 1.2, -4.62, 2.4, 0.34, 0.16, D);
  for (const s of [-1, 1]) {
    for (const z of [-3.3, -1.7, 1.4, 3]) b.cyl({ x: s * 1.18, y: 0.56, z, r0: 0.56, r1: 0.56, h: 0.42, c: D, seg: 14, rz: Math.PI / 2 }).cyl({ x: s * 1.4, y: 0.56, z, r0: 0.24, r1: 0.24, h: 0.04, c: L, seg: 8, rz: Math.PI / 2 });
    b.b(s * 1.1, 1.5, 0.2, 0.3, 0.5, 2.6, L).b(s * 0.95, 1.38, -4.62, 0.26, 0.18, 0.1, 0xffe2a8).b(s * 1.34, 0.8, 4.4, 0.22, 1.2, 0.26, D);
  }
  for (const s of [-1, 1]) b.b(s * 0.62, 1.42, 3.6, 0.22, 0.5, 1, D);
  return b.build();
}
/** 발사관과 받침대. 원점은 차 뒤쪽의 회전축, 누웠을 때 앞(-z)으로 뻗는다. */
function tubeGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(false, 0.2);
  b.tube(0, 0.5, -3.3, 0.78, 7.4, 0x6d785a, 14).tube(0, 0.5, -7.02, 0.8, 0.14, 0xb8552c, 14).tube(0, 0.5, 0.42, 0.7, 0.2, 0x23282b, 14);
  for (const z of [-0.6, -2.6, -4.6, -6.4]) b.tube(0, 0.5, z, 0.83, 0.14, 0x454c3a, 14);
  return b.b(0, -0.28, -3, 0.7, 0.24, 6, 0x23282b).build();
}
/** 정찰과 화력 유도의 화면: 이동식 발사대, 레이저, 항공기와 폭탄 */
export class TelView {
  readonly group = new THREE.Group();
  private readonly tel = new THREE.Group();
  private readonly tube = new THREE.Mesh(tubeGeo(), lambert());
  private readonly body: THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>;
  private readonly laser = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 1, 6, 1, true).translate(0, 0.5, 0), new THREE.MeshBasicMaterial({ color: 0xff2a1a, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false }));
  private readonly dot = new THREE.Sprite(haloMat(0xff3a22));
  private readonly discs = new Discs(4);
  private readonly plane = new Fleet('raider', 1, this.discs);
  private readonly bomb = new THREE.Mesh(new GeoBuilder().tube(0, 0, 0, 0.3, 2, 0x3c4540, 8).tube(0, 0, -1.25, 0.3, 0.6, 0xa8482c, 8, 0.05).b(0, 0, 0.9, 1.1, 0.05, 0.5, 0x2a302d).b(0, 0, 0.9, 0.05, 1.1, 0.5, 0x2a302d).build(), lambert());
  private readonly missile = new THREE.Mesh(ballisticGeo(), lambert());
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly dir = new THREE.Vector3();
  /** 발사대가 발사된 뒤 지난 시간 */
  private rise = 0;
  /** 폭격을 마치고 지나간 시간 */
  private passed = 0;

  /** high: 항공기가 지나는 높이(m). 산에서는 능선 위로 난다. */
  constructor(private readonly high = 40) {
    this.body = new THREE.Mesh(carrierGeo(), new THREE.MeshLambertMaterial({ vertexColors: true }));
    this.tube.position.set(0, 1.5, 4.1);
    this.body.castShadow = this.tube.castShadow = this.body.receiveShadow = true;
    this.tel.add(this.body, this.tube);
    this.laser.renderOrder = this.dot.renderOrder = 6;
    this.group.add(this.tel, this.laser, this.dot, this.plane.mesh, this.discs.mesh, this.bomb, this.missile);
  }
  /** 항공기의 자리: 표적 뒤 남서쪽에서 들어와 폭탄이 닿는 순간 머리 위를 지난다. t: 명중까지 남은 시간(지나면 음수) */
  static fly(at: Vec3, t: number, high = 40): { x: number; y: number; z: number; yaw: number } {
    const [dx, dz] = [0.94, -0.34];
    const run = -t * 62 + 34;
    return { x: at.x + dx * run, y: high + Math.max(0, -t) * high * 0.125, z: at.z + dz * run, yaw: Math.atan2(-dx, -dz) };
  }
  update(m: Pick<TelMission, 'at' | 'phase' | 'destroyed' | 'countdown' | 'moving' | 'yaw' | 'erect' | 'holding' | 'lasing' | 'eta'>, eye: Vec3 & { yaw: number; pitch: number }, dt: number, time: number): void {
    const { at, phase, destroyed } = m;
    const launched = phase === 'failed' && m.countdown <= 0;
    this.tel.position.set(at.x, m.moving ? Math.abs(Math.sin(time * 13)) * 0.02 : 0, at.z);
    this.tel.rotation.set(0, m.yaw, destroyed ? 0.12 : 0);
    this.tube.rotation.x = destroyed ? 0.34 : -m.erect * (Math.PI / 2 - 0.06);
    // 부서진 뒤에는 그을린다
    for (const mesh of [this.body, this.tube]) (mesh.material as THREE.MeshLambertMaterial).color.setHex(destroyed ? 0x33291f : 0xffffff);

    // 레이저: 눈 오른쪽 아래에서 발사대까지. 비껴가면 허공으로 뻗는다.
    const aiming = m.holding && (phase === 'mark' || phase === 'inbound');
    this.laser.visible = this.dot.visible = aiming;
    if (aiming) {
      const d = dirFromAngles(eye.yaw, eye.pitch);
      const reach = m.lasing ? Math.hypot(at.x - eye.x, at.z - eye.z) : 90;
      const from = new THREE.Vector3(eye.x + Math.cos(eye.yaw) * 0.24, eye.y - 0.2, eye.z - Math.sin(eye.yaw) * 0.24);
      const to = m.lasing ? new THREE.Vector3(at.x, at.y + 0.5, at.z) : new THREE.Vector3(eye.x + d.x * reach, eye.y + d.y * reach, eye.z + d.z * reach);
      this.dir.subVectors(to, from);
      const len = this.dir.length();
      this.laser.position.copy(from);
      this.laser.quaternion.setFromUnitVectors(this.up, this.dir.normalize());
      this.laser.scale.set(1 + len * 0.02, len, 1 + len * 0.02);
      this.dot.position.copy(to);
      this.dot.scale.setScalar((m.lasing ? 1.5 : 0.7) + Math.sin(time * 30) * 0.15);
    }

    // 항공기: 부른 뒤로 다가와 폭탄을 떨어뜨리고 지나간다
    const left = phase === 'inbound' ? m.eta + TEL.drop : phase === 'drop' ? m.eta : null;
    if (left !== null) this.passed = 0;
    else if (destroyed) this.passed += dt;
    this.discs.begin();
    this.plane.begin();
    if (left !== null || (destroyed && this.passed < 7)) {
      const p = TelView.fly(at, left ?? -this.passed, this.high);
      this.plane.put({ ...p, bank: clamp(this.passed * 0.3, 0, 0.6) }, time * 24, 1.3);
    }
    this.plane.end();
    this.discs.end();
    this.bomb.visible = phase === 'drop';
    if (phase === 'drop') {
      const k = clamp(1 - m.eta / TEL.drop, 0, 1);
      const p = TelView.fly(at, TEL.drop, this.high);
      this.bomb.position.set(lerp(p.x, at.x, k), lerp(p.y, at.y, k * k), lerp(p.z, at.z, k));
      this.bomb.rotation.set(-0.3 - k, p.yaw, 0, 'YXZ');
    }

    this.rise = launched ? this.rise + dt : 0;
    this.missile.visible = launched;
    if (launched) {
      this.missile.position.set(at.x, 4 + this.rise ** 2 * 11, at.z);
      this.missile.rotation.x = Math.PI / 2;
    }
  }
  /** 솟아오르는 미사일의 꼬리 */
  get plume(): Vec3 | null {
    return this.missile.visible ? this.missile.position : null;
  }
}
