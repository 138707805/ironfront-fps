import * as THREE from 'three';
import { BACKLIGHT } from '../../core/backlight';
import { BOMBER, MATES, type Bomber } from '../../core/bomber';
import type { Fates } from '../../core/drophit';
import { POSTS } from '../../core/gunners';
import { damp, lerp, mulberry32, wrapAngle, type Vec3 } from '../../core/math';
import { BOX } from '../../core/mayday';
import { GeoBuilder } from '../build';
import { Discs, farTransportGeo, Fleet, marksOf, rivet, Shots, Swarm, type Pose } from '../planes';
import { Clouds, CloudSea } from '../sky';

const RAIDERS = 9;
const BOMBS = 5;
/** 가까운 동료와 바깥 편대를 한 줄로 */
const WINGS: readonly Vec3[] = [...MATES, ...BOX];
/** 그 너머에 떠 있는 다른 상자 편대의 윤곽: 네 무리에 열두 대씩. 적기가 오는 정면 위는 비운다. */
const rng = mulberry32(6);
const FAR: readonly Vec3[] = ([[-330, -24, -210], [360, -40, -90], [-290, 34, 300], [310, 30, 360]] as const).flatMap(([x, y, z]) =>
  Array.from({ length: 12 }, (_, i) => ({ x: x + ((i % 3) - 1) * 46 + rng() * 8, y: y + Math.floor(i / 6) * 15 + rng() * 4, z: z + (Math.floor(i / 3) % 4) * 52 + Math.abs((i % 3) - 1) * 24 })));
const { iron: IRON, edge: EDGE, bolt: BOLT } = BACKLIGHT.gun;
/** 역광에서 도장과 리벳이 읽히게 기체의 그늘면을 살짝 띄운다 */
const lift = (hex: number) => (m: THREE.Material): void => {
  (m as THREE.MeshStandardMaterial).emissive.setHex(hex);
  rivet(m);
};
/** 눈의 앞과 옆에서 그늘을 채우는 빛. 터렛에 매달려 함께 돈다. */
const fillLight = ({ color, power, at }: { color: number; power: number; at: readonly [number, number, number] }): THREE.Object3D[] => {
  const l = new THREE.DirectionalLight(color, power);
  l.position.set(...at);
  return [l, l.target];
};

/** 쌍열 기관총과 터렛 뼈대. 원점이 눈이고 -z가 총구 쪽이다. */
function gunGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  for (const s of [-1, 1]) {
    const x = s * 0.4;
    // 몸통, 덮개, 구멍 뚫린 방열통, 총열, 소염기
    b.b(x, -0.45, -1.28, 0.13, 0.15, 0.62, IRON).b(x, -0.365, -1.3, 0.09, 0.04, 0.5, EDGE).b(x, -0.45, -0.95, 0.1, 0.1, 0.08, EDGE);
    b.tube(x, -0.4, -1.95, 0.062, 1.15, EDGE, 10).tube(x, -0.4, -2.65, 0.036, 0.6, IRON, 8).tube(x, -0.4, -2.98, 0.052, 0.14, IRON, 8, 0.04);
    for (let i = 0; i < 6; i++) b.tube(x, -0.4, -1.5 - i * 0.17, 0.071, 0.045, IRON, 10);
    // 바깥으로 나가는 탄띠와 탄통
    for (let i = 0; i < 6; i++) b.b(x + s * (0.1 + i * 0.042), -0.45 - i * i * 0.012, -1.25, 0.035, 0.05, 0.16, i % 2 ? 0xb58a3c : 0x8c6a2e, 0, 0, -s * i * 0.12);
    b.b(x + s * 0.44, -0.82, -1.25, 0.2, 0.3, 0.4, 0x4a5a48);
    b.b(x * 0.55, -0.6, -1.15, 0.3, 0.05, 0.07, EDGE);
    // 덮개와 몸통의 볼트, 장전 손잡이
    for (const z of [-1.08, -1.3, -1.52]) b.b(x, -0.342, z, 0.018, 0.012, 0.018, BOLT).b(x - s * 0.067, -0.42, z, 0.012, 0.018, 0.018, BOLT).b(x - s * 0.067, -0.49, z, 0.012, 0.018, 0.018, BOLT);
    b.b(x - s * 0.085, -0.455, -1.17, 0.05, 0.026, 0.09, EDGE);
    for (const y of [-0.42, -0.48]) for (const w of [-0.03, 0.03]) b.b(x + w, y, -0.907, 0.013, 0.013, 0.012, BOLT);
  }
  b.b(0, -0.64, -1.1, 0.62, 0.08, 0.14, IRON).b(0, -0.76, -1.05, 0.1, 0.26, 0.1, IRON);
  for (let i = -3; i <= 3; i++) b.b(i * 0.085, -0.62, -1.026, 0.014, 0.014, 0.012, BOLT).b(i * 0.085, -0.597, -1.1, 0.014, 0.012, 0.014, BOLT);
  return b.build();
}
/** 눈을 감싸는 유리 덮개의 살: 화면 가운데는 비우고 가장자리만 지난다 */
function frameGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const R = 1.55;
  const rib = (yaw: number, from: number, to: number): void => {
    const n = 7;
    for (let i = 0; i < n; i++) {
      const [p, q] = [lerp(from, to, i / n), lerp(from, to, (i + 1) / n)];
      const at = (a: number): [number, number, number] => [Math.sin(yaw) * Math.cos(a) * R, Math.sin(a) * R, -Math.cos(yaw) * Math.cos(a) * R];
      b.limb(...at(p), ...at(q), 0.026, 0.026, IRON, 5);
    }
  };
  for (const yaw of [-0.98, 0.98, -2.3, 2.3]) rib(yaw, -0.62, 1.15);
  const ring = (pitch: number): void => {
    const n = 30;
    for (let i = 0; i < n; i++) {
      const at = (k: number): [number, number, number] => [Math.sin((k / n) * 6.2832) * Math.cos(pitch) * R, Math.sin(pitch) * R, -Math.cos((k / n) * 6.2832) * Math.cos(pitch) * R];
      b.limb(...at(i), ...at(i + 1), 0.03, 0.03, IRON, 5);
    }
  };
  ring(-0.62);
  ring(1.15);
  return b.build();
}
/** 동료 기체의 총좌: 유리 덮개와 쌍열. 원점이 도는 축이고 -z가 총구 쪽이다. */
function postGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder().ball(0, 0.06, 0.1, 0.62, 0x5d8496, 9, 1, 0.8, 1).b(0, -0.1, -0.25, 0.5, 0.2, 0.7, IRON);
  for (const s of [-0.17, 0.17]) b.tube(s, 0, -1.1, 0.055, 1.5, IRON, 6).tube(s, 0, -1.82, 0.085, 0.18, EDGE, 6);
  return b.build();
}
const bombGeo = (): THREE.BufferGeometry => {
  const b = new GeoBuilder().ball(0, 0, 0, 0.34, 0x3c4540, 8, 1, 1, 2.2);
  for (const a of [0, Math.PI / 2]) b.b(0, 0, 0.92, 0.62, 0.03, 0.4, 0x2a302d, 0, 0, a);
  return b.build();
};

/** 제6막의 하늘: 구름 바다 위를 나는 편대와 터렛. 앞이 -z이고 구름이 뒤로 흐른다. */
export class BomberView {
  readonly group = new THREE.Group();
  private readonly discs = new Discs(4 * (WINGS.length + 1) + RAIDERS);
  private readonly bombers = new Fleet('bomber', WINGS.length + 1, this.discs, lift(BACKLIGHT.hull.bomber));
  private readonly marks = marksOf(this.bombers);
  private readonly far = new Swarm(farTransportGeo(), FAR.length, { emissive: BACKLIGHT.hull.bomber, haze: 0.6 });
  private readonly raiders = new Fleet('raider', RAIDERS, this.discs, lift(BACKLIGHT.hull.raider));
  private readonly shots = new Shots(90, 15);
  /** 동료 사수들의 총열과 탄. 꼬리가 총구 뒤로 삐져나오지 않게 짧다. */
  private readonly posts = new Swarm(postGeo(), MATES.length * POSTS.length, { emissive: BACKLIGHT.hull.bomber });
  private readonly wing = new Shots(110, 8, 0xffb04a);
  private readonly sea: CloudSea;
  readonly clouds: Clouds;
  private readonly turret = new THREE.Group();
  private readonly guns = new THREE.Mesh(gunGeo(), new THREE.MeshStandardMaterial({ vertexColors: true, emissive: BACKLIGHT.gun.emissive, roughness: BACKLIGHT.gun.roughness, metalness: BACKLIGHT.gun.metalness }));
  private readonly bombs = new THREE.InstancedMesh(bombGeo(), new THREE.MeshLambertMaterial({ vertexColors: true }), BOMBS * (WINGS.length + 1));
  private readonly bank = new Map<number, { yaw: number; bank: number }>();
  private kick = 0;
  private fallT = -1;
  private readonly tip = new THREE.Vector3();
  private readonly m = new THREE.Matrix4();

  constructor(mobile: boolean) {
    this.sea = new CloudSea(4600, mobile);
    this.sea.mesh.position.y = -240;
    this.clouds = new Clouds(mobile ? 16 : 26, 1500, [420, 520], [60, 150], 0.9);
    this.turret.add(this.guns, new THREE.Mesh(frameGeo(), this.guns.material));
    this.turret.position.set(BOMBER.eye.x, BOMBER.eye.y, BOMBER.eye.z);
    this.turret.rotation.order = 'YXZ';
    this.turret.add(...fillLight(BACKLIGHT.front), ...fillLight(BACKLIGHT.side));
    this.group.add(new THREE.HemisphereLight(BACKLIGHT.hemi.sky, BACKLIGHT.hemi.ground, BACKLIGHT.hemi.power));
    this.bombs.frustumCulled = false;
    this.bombs.visible = false;
    this.group.add(this.sea.mesh, this.clouds.mesh, this.bombers.mesh, this.marks, this.far.mesh, this.raiders.mesh, this.discs.mesh, this.shots.mesh, this.posts.mesh, this.wing.mesh, this.turret, this.bombs);
  }

  point(p: Vec3): THREE.Vector3 {
    return new THREE.Vector3(p.x, p.y, p.z);
  }
  /** 총구의 월드 좌표 */
  muzzle(side: 1 | -1): THREE.Vector3 {
    return this.turret.localToWorld(this.tip.set(side * 0.4, -0.4, -3.2));
  }
  recoil(_side: 1 | -1): void {
    this.kick = 1;
  }
  release(): void {
    this.fallT = 0;
  }

  /** 동료 폭격기가 지금 떠 있는 자리와 자세. 맞은 기체는 줄에서 벗어나 떨어진다. */
  mate(i: number, b: Bomber, losses: Fates, time: number): Pose {
    const p = WINGS[i]!;
    const t = losses.tumble(i);
    // 편대는 줄에 매단 듯 조금씩 오르내린다. 많이 깎이면 뒤처진 기체가 기운다.
    const hurt = i === 2 ? 1 - Math.min(1, b.formation / 60) : 0;
    return {
      x: p.x + Math.sin(time * 0.31 + i * 2) * 0.8 + (t?.x ?? 0), y: p.y + Math.sin(time * 0.43 + i * 1.7) * 0.9 - hurt * 2 + (t?.y ?? 0), z: p.z + Math.sin(time * 0.23 + i) * 1.2 + (t?.z ?? 0),
      yaw: Math.sin(time * 0.2 + i) * 0.012, pitch: t?.pitch ?? 0, bank: Math.sin(time * 0.37 + i * 2.2) * 0.025 + hurt * 0.12 + (t?.bank ?? 0),
    };
  }
  update(b: Bomber, dt: number, time: number, alt: number, losses: Fates): void {
    this.group.position.y = alt;
    // 새 판이면 떨어지던 폭탄을 걷는다
    if (!b.bombed) this.fallT = -1;
    this.sea.at.y -= 74 * dt;
    this.sea.gap.value = lerp(this.sea.gap.value, b.wave >= 3 ? 1 : 0.25, damp(0.4, dt));
    this.clouds.drift.z = (this.clouds.drift.z + 74 * dt) % 1500;

    this.kick = Math.max(0, this.kick - dt * 14);
    this.turret.rotation.set(b.pitch, b.yaw, 0);
    this.guns.position.z = this.kick * 0.05;

    this.discs.begin();
    this.bombers.begin();
    this.bombers.put({ x: 0, y: 0, z: 0, yaw: 0 }, time * 23);
    WINGS.forEach((_, i) => {
      const t = losses.tumble(i);
      // 번호가 자리마다 정해져 있어, 터진 기체도 차례는 지키고 크기만 없앤다
      this.bombers.put(this.mate(i, b, losses, time), t?.stage === 'gone' ? null : (time * 23 + i) * (t ? 0.35 : 1), t?.stage === 'gone' ? 1e-4 : 1);
    });
    this.bombers.end();
    this.marks.count = this.bombers.mesh.count;
    this.far.begin();
    FAR.forEach((p, i) => this.far.put({ ...p, y: p.y + Math.sin(time * 0.3 + i) * 1.4, yaw: 0, bank: Math.sin(time * 0.27 + i * 1.3) * 0.02 }));
    this.far.end();
    this.raiders.begin();
    for (const p of b.raiders) {
      if (p.state === 'gone') continue;
      const yaw = Math.atan2(-p.vx, -p.vz);
      const pitch = Math.atan2(p.vy, Math.hypot(p.vx, p.vz));
      const was = this.bank.get(p.id) ?? { yaw, bank: 0 };
      const turn = dt ? wrapAngle(yaw - was.yaw) / dt : 0;
      const bank = p.state === 'falling' ? was.bank + dt * 3.4 : lerp(was.bank, Math.max(-1.25, Math.min(1.25, turn * 1.5)), damp(5, dt));
      this.bank.set(p.id, { yaw, bank });
      this.raiders.put({ x: p.x, y: p.y, z: p.z, yaw, pitch, bank }, p.state === 'falling' ? null : time * 27 + p.id, 1.25);
    }
    this.raiders.end();
    this.discs.end();
    this.shots.update(b.rounds, BOMBER.eye);
    const w = b.gunners;
    this.posts.begin();
    for (const g of w?.crew ?? []) if (!b.gone.has(g.mate)) this.posts.put({ ...w!.pivot(g), yaw: g.yaw, pitch: g.pitch });
    this.posts.end();
    this.wing.update(w?.rounds ?? [], BOMBER.eye);

    if (this.fallT >= 0) this.rain(dt, losses);
    this.bombs.visible = this.fallT >= 0;
  }
  private rain(dt: number, losses: Fates): void {
    this.fallT += dt;
    if (this.fallT > 8) this.fallT = -1;
    [{ x: 0, y: 0, z: 0 }, ...WINGS].forEach((p, i) => {
      for (let k = 0; k < BOMBS; k++) {
        const t = Math.max(0, this.fallT - k * 0.22 - (i % 5) * 0.12);
        const s = t && !(i && losses.hit(i - 1)) ? 1 : 0.0001;
        this.m.makeRotationX(-Math.min(1.35, t * 0.5)).scale(new THREE.Vector3(s, s, s)).setPosition(p.x + (k % 2 ? 0.5 : -0.5), p.y - 1.4 - 12 * t * t, p.z + t * t * 2.2);
        this.bombs.setMatrixAt(i * BOMBS + k, this.m);
      }
    });
    this.bombs.instanceMatrix.needsUpdate = true;
  }
}
