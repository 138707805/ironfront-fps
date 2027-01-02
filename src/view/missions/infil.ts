import * as THREE from 'three';
import { clamp, damp, dirFromAngles, lerp, mulberry32, wrapAngle, type Vec3 } from '../../core/math';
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

/** 발사대 차체: 앞 운전칸, 적재함, 버팀다리. 원점은 땅, 앞이 -z다. 바퀴는 따로 달아 굴린다. */
function carrierGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(true, 0.2);
  const [P, D, L] = [0x59634a, 0x23282b, 0x6d785a];
  b.b(0, 1.05, 0.3, 2.5, 0.42, 9, P).b(0, 1.75, -3.7, 2.6, 1.6, 1.7, L).b(0, 2.1, -4.57, 2.2, 0.62, 0.06, 0x9fb8c0).b(0, 1.2, -4.62, 2.4, 0.34, 0.16, D);
  for (const s of [-1, 1]) {
    b.b(s * 1.1, 1.5, 0.2, 0.3, 0.5, 2.6, L).b(s * 0.95, 1.38, -4.62, 0.26, 0.18, 0.1, 0xffe2a8).b(s * 1.34, 0.8, 4.4, 0.22, 1.2, 0.26, D);
  }
  for (const s of [-1, 1]) b.b(s * 0.62, 1.42, 3.6, 0.22, 0.5, 1, D);
  return b.build();
}
/** 발사대의 바퀴 여덟 개 자리와 조향·발사관의 빠르기 */
const TEL_RIG = {
  /** 바퀴 반지름(m) */
  r: 0.56,
  wheels: [-1, 1].flatMap((s) => [-3.3, -1.7, 1.4, 3].map((z) => ({ x: s * 1.18, z, front: z < 0 }))),
  /** 차체가 모퉁이를 돌 때 앞바퀴가 꺾이는 최대 각(라디안) */
  steer: 0.5,
  /** 엔진이 울기 시작하고 잦아드는 빠르기 */
  gear: 5,
  /** 발사관이 표적을 따라 도는 빠르기(라디안/초) */
  slew: 0.85,
} as const;
/** 바퀴 하나: 타이어와 양쪽 바퀴통, 굵은 흙막이 여섯. 원점은 바퀴 가운데라 굴리면 그대로 돈다 */
function wheelGeo(): THREE.BufferGeometry {
  const [D, L, T] = [0x23282b, 0x6d785a, 0x141719];
  const b = new GeoBuilder(false, 0.2).cyl({ x: 0, y: 0, z: 0, r0: 0.56, r1: 0.56, h: 0.42, c: D, seg: 14, rz: Math.PI / 2 });
  for (const s of [-1, 1]) b.cyl({ x: s * 0.21, y: 0, z: 0, r0: 0.24, r1: 0.24, h: 0.04, c: L, seg: 8, rz: Math.PI / 2 });
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3;
    b.b(0, Math.cos(a) * 0.56, Math.sin(a) * 0.56, 0.46, 0.07, 0.13, T, a);
  }
  return b.build();
}
/** 발사관과 받침대. 원점은 차 뒤쪽의 회전축, 누웠을 때 앞(-z)으로 뻗는다. */
function tubeGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(false, 0.2);
  b.tube(0, 0.5, -3.3, 0.78, 7.4, 0x6d785a, 14).tube(0, 0.5, -7.02, 0.8, 0.14, 0xb8552c, 14).tube(0, 0.5, 0.42, 0.7, 0.2, 0x23282b, 14);
  for (const z of [-0.6, -2.6, -4.6, -6.4]) b.tube(0, 0.5, z, 0.83, 0.14, 0x454c3a, 14);
  return b.b(0, -0.28, -3, 0.7, 0.24, 6, 0x23282b).build();
}
/** TelView가 받는 발사대의 형편 */
export interface TelPose {
  at: Vec3;
  phase: TelMission['phase'];
  destroyed: boolean;
  countdown: number;
  moving: boolean;
  /** 길이 나아가는 쪽(라디안) */
  yaw: number;
  /** 차체가 실제로 향한 쪽(라디안)과 바퀴가 굴러간 거리(m). 옛 규칙(tel.ts)에는 없어 없으면 yaw와 0을 쓴다 */
  heading?: number;
  traveled?: number;
  erect: number;
  /** 레이저를 켰는지. 시설을 무력화하느라 E를 누른 것은 들지 않는다 */
  beam: boolean;
  lasing: boolean;
  eta: number;
}
/** 정찰과 화력 유도의 화면: 이동식 발사대, 레이저, 항공기와 폭탄 */
export class TelView {
  readonly group = new THREE.Group();
  private readonly tel = new THREE.Group();
  private readonly paint = new THREE.MeshLambertMaterial({ vertexColors: true });
  private readonly tube = new THREE.Mesh(tubeGeo(), this.paint);
  private readonly body: THREE.Mesh;
  private readonly wheels: THREE.InstancedMesh;
  private readonly laser = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 1, 6, 1, true).translate(0, 0.5, 0), new THREE.MeshBasicMaterial({ color: 0xff2a1a, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false }));
  private readonly dot = new THREE.Sprite(haloMat(0xff3a22));
  private readonly discs = new Discs(4);
  private readonly plane = new Fleet('raider', 1, this.discs);
  private readonly bomb = new THREE.Mesh(new GeoBuilder().tube(0, 0, 0, 0.3, 2, 0x3c4540, 8).tube(0, 0, -1.25, 0.3, 0.6, 0xa8482c, 8, 0.05).b(0, 0, 0.9, 1.1, 0.05, 0.5, 0x2a302d).b(0, 0, 0.9, 0.05, 1.1, 0.5, 0x2a302d).build(), lambert());
  private readonly missile = new THREE.Mesh(ballisticGeo(), lambert());
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly dir = new THREE.Vector3();
  private readonly pos = new THREE.Vector3();
  private readonly one = new THREE.Vector3(1, 1, 1);
  private readonly mat4 = new THREE.Matrix4();
  private readonly quat = new THREE.Quaternion();
  private readonly euler = new THREE.Euler();
  /** 발사대가 발사된 뒤 지난 시간 */
  private rise = 0;
  /** 폭격을 마치고 지나간 시간 */
  private passed = 0;
  /** 바퀴가 굴러간 각(라디안), 앞바퀴의 꺾인 각 */
  private steer = 0;
  /** 엔진이 우는 정도 0..1. 멈추면 잦아들어 차체가 가만히 선다 */
  private rumble = 0;
  /** 차체를 기준 삼아 발사관이 돌아간 각(라디안) */
  private turret = 0;

  /** high: 항공기가 지나는 높이(m). 산에서는 능선 위로 난다. */
  constructor(private readonly high = 40) {
    this.body = new THREE.Mesh(carrierGeo(), this.paint);
    this.tube.position.set(0, 1.5, 4.1);
    this.tube.rotation.order = 'YXZ';
    this.wheels = new THREE.InstancedMesh(wheelGeo(), this.paint, TEL_RIG.wheels.length);
    this.wheels.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.wheels.frustumCulled = false;
    this.wheels.castShadow = true;
    this.tel.rotation.order = 'YXZ';
    this.tel.add(this.body, this.tube, this.wheels);
    this.body.castShadow = this.tube.castShadow = this.body.receiveShadow = true;
    this.laser.renderOrder = this.dot.renderOrder = 6;
    this.group.add(this.tel, this.laser, this.dot, this.plane.mesh, this.discs.mesh, this.bomb, this.missile);
  }
  /** 항공기의 자리: 표적 뒤 남서쪽에서 들어와 폭탄이 닿는 순간 머리 위를 지난다. t: 명중까지 남은 시간(지나면 음수) */
  static fly(at: Vec3, t: number, high = 40): { x: number; y: number; z: number; yaw: number } {
    const [dx, dz] = [0.94, -0.34];
    const run = -t * 62 + 34;
    return { x: at.x + dx * run, y: high + Math.max(0, -t) * high * 0.125, z: at.z + dz * run, yaw: Math.atan2(-dx, -dz) };
  }
  update(m: TelPose, eye: Vec3 & { yaw: number; pitch: number }, dt: number, time: number): void {
    const { at, phase, destroyed } = m;
    const launched = phase === 'failed' && m.countdown <= 0;
    const heading = m.heading ?? m.yaw;
    const traveled = m.traveled ?? 0;
    // 차체는 바퀴로 굴러간다. 사람처럼 출렁이지 않고, 엔진이 우는 만큼만 아주 조금 떨다가 멈추면 가만히 선다
    this.rumble += ((m.moving ? 1 : 0) - this.rumble) * damp(TEL_RIG.gear, dt);
    if (!m.moving && this.rumble < 0.002) this.rumble = 0;
    const shake = this.rumble;
    this.tel.position.set(at.x, shake * (Math.sin(time * 43) * 0.006 + Math.sin(time * 71) * 0.002), at.z);
    this.tel.rotation.set(shake * Math.sin(time * 37) * 0.002, heading, destroyed ? 0.12 : shake * Math.sin(time * 31) * 0.002);
    // 바퀴는 굴러간 거리만큼 돌고, 앞바퀴는 길이 꺾이는 쪽으로 꺾인다
    const spin = -traveled / TEL_RIG.r;
    const wantSteer = m.moving ? clamp(wrapAngle(m.yaw - heading), -TEL_RIG.steer, TEL_RIG.steer) : 0;
    this.steer += (wantSteer - this.steer) * damp(10, dt);
    TEL_RIG.wheels.forEach((w, i) => {
      this.euler.set(spin, w.front ? this.steer : 0, 0, 'YXZ');
      this.mat4.compose(this.pos.set(w.x, TEL_RIG.r, w.z), this.quat.setFromEuler(this.euler), this.one);
      this.wheels.setMatrixAt(i, this.mat4);
    });
    this.wheels.instanceMatrix.needsUpdate = true;
    // 발사관은 차체와 따로 돈다: 누워 있을 때는 레이저가 닿은 쪽을 향해 천천히 돌고, 때가 되면 하늘로 선다
    const traced = !destroyed && m.lasing && (phase === 'mark' || phase === 'inbound');
    const want = traced ? clamp(wrapAngle(Math.atan2(-(eye.x - at.x), -(eye.z - at.z)) - heading), -0.95, 0.95) : 0;
    this.turret = wrapAngle(this.turret + clamp(wrapAngle(want - this.turret), -TEL_RIG.slew * dt, TEL_RIG.slew * dt));
    this.tube.rotation.set(destroyed ? -0.14 : m.erect * (Math.PI / 2 - 0.06), this.turret, 0);
    // 부서진 뒤에는 그을린다
    this.paint.color.setHex(destroyed ? 0x33291f : 0xffffff);

    // 레이저: 눈 오른쪽 아래에서 발사대까지. 비껴가면 허공으로 뻗는다.
    const aiming = m.beam && (phase === 'mark' || phase === 'inbound');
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
