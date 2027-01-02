import * as THREE from 'three';
import { armadaAt, DISTANT, driftAt, DRIFTS, FIELD, landingOf, NEAR } from '../../core/armada';
import type { Crisis } from '../../core/crisis';
import { DROP, LIGHTS, WINGS, type Drop } from '../../core/drop';
import { NET, PLANE_HIT, type Fates, type PlaneHit } from '../../core/drophit';
import { stickAt, STICKS, SWARM, swarmAt } from '../../core/horde';
import { clamp, damp, lerp, smooth, type Vec3 } from '../../core/math';
import { GeoBuilder } from '../build';
import { Nests } from '../nests';
import { Chutes, chuteGeo, clothOf, Discs, dollGeo, farChuteGeo, farTransportGeo, Fleet, PROPS, specChuteGeo, specTransportGeo, Swarm, type Pose } from '../planes';
import { LandDisc } from '../sky';
import { beamMaterial, glow } from '../searchlights';
import { bake } from './cabin';

const BEAM = 330;
/** 함께 뛰는 분대: 나와의 거리와 높이 차. 착지하면 둘레에 모인다. */
const SQUAD = [[-15, 9, 7], [-29, -7, 13], [-44, 12, 19], [13, -11, -8], [25, 8, -14], [38, -5, -19], [-58, 2, 27]] as const;

/** 내 앞에서 차례로 뛰는 대원: 줄 선 자리, 초록 불 뒤 문으로 나서는 때(초), 공중에서 벌어지는 쪽 */
const STICK = [{ x: -1.35, z: 0.5, at: 0.25, out: -7 }, { x: -2.2, z: 0.62, at: 0.85, out: 5 }, { x: -3.1, z: 0.55, at: 1.45, out: -12 }] as const;
/** 줄에서 문턱까지 걸리는 시간(초) */
const RUN_OUT = 0.5;

/** 수송기 안: +x가 기수, 문은 -z 벽에 있다. 등불 하나가 비추는 명암을 꼭짓점에 구워 넣는다. */
function cabinGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const [W, R, F] = [0x6d7672, 0x545d5a, 0x4a4f4c];
  b.b(0, -0.05, 0.75, 9, 0.1, 3.1, F);
  for (let i = -8; i <= 8; i++) b.b(i * 0.5, 0.012, 0.75, 0.05, 0.03, 3, 0x3b403d);
  // 문이 난 벽: 문 양옆과 위
  b.b(-2.65, 1.25, -0.86, 3.7, 2.5, 0.08, W).b(2.65, 1.25, -0.86, 3.7, 2.5, 0.08, W).b(0, 2.27, -0.86, 1.62, 0.36, 0.08, W);
  b.b(0, 1.25, 2.3, 9, 2.5, 0.08, W).b(0, 2.46, 0.75, 9, 0.08, 3.1, W);
  for (let x = -4; x <= 4; x += 1) {
    if (Math.abs(x) > 0.9) b.b(x, 1.1, -0.78, 0.09, 2.2, 0.1, R);
    b.b(x, 1.1, 2.22, 0.09, 2.2, 0.1, R).b(x, 2.38, 0.75, 0.09, 0.1, 3, R);
  }
  b.b(-4.5, 1.2, 0.75, 0.1, 2.5, 3.1, W).b(4.5, 1.2, 0.75, 0.1, 2.5, 3.1, W).b(4.44, 1, 0.75, 0.04, 1.9, 0.85, R);
  // 문틀과 손잡이
  for (const s of [-1, 1]) b.b(s * 0.8, 1.05, -0.84, 0.1, 2.1, 0.16, R).b(s * 0.745, 1.05, -0.8, 0.014, 2.04, 0.05, 0xd9b23a).b(s * 0.92, 1.15, -0.72, 0.04, 0.7, 0.05, 0xc7ccc8);
  b.b(0, 2.08, -0.84, 1.7, 0.1, 0.16, R).b(0, 2.025, -0.8, 1.48, 0.014, 0.05, 0xd9b23a).b(0, 0.02, -0.84, 1.6, 0.05, 0.2, 0xb59a3e);
  // 긴 의자와 등받이 끈, 머리 위 고리줄
  for (const x of [-2.8, 2.8]) b.b(x, 0.45, -0.52, 2.9, 0.06, 0.5, 0x7a6a4a);
  b.b(0, 0.45, 1.96, 8.4, 0.06, 0.5, 0x7a6a4a);
  for (let x = -4; x <= 4; x += 0.8) b.b(x, 1.1, 2.18, 0.05, 1.2, 0.03, 0x8d7b52);
  b.b(0, 2.12, 0.55, 8.8, 0.02, 0.02, 0xd2d6d2);
  for (const x of [-0.5, 0.35, 1.1, -1.4]) b.b(x, 1.94, 0.55, 0.03, 0.34, 0.05, 0xc9a23a).b(x, 1.62, 0.72, 0.025, 0.5, 0.02, 0xd9c070, 0.5);
  // 문 옆의 신호등 상자
  b.b(1.12, 1.62, -0.76, 0.2, 0.46, 0.1, 0x25292b);
  return b.build();
}
const RED = new THREE.Color(1, 0.36, 0.28);
const GREEN = new THREE.Color(0.1, 0.62, 0.5);
/** 신호등 알의 색. 번짐 뒤에도 빛깔이 남게 진하다. */
const BULB = { red: new THREE.Color(0.95, 0.05, 0.03), green: new THREE.Color(0.04, 0.9, 0.2) } as const;
/** 서치라이트 곁과 예광탄 그물의 자리에 선 대공 총좌 */
export const GUNS: readonly Vec3[] = [...LIGHTS.map(({ x, z }) => ({ x: x + 3, y: 0, z })), ...NET.map(({ x, z }) => ({ x, y: 0, z }))];
const FLASH = new THREE.Color(1.5, 1.2, 0.8);
const UP = new THREE.Vector3(0, 1, 0);
/** 내 기체의 배율. 동체의 창과 문짝 사이가 기내의 문과 꼭 맞는다. */
const MINE = 1.15;

/** 제7막의 하늘: 수송기 문, 밤 들판, 낙하산, 서치라이트 */
export class DropView {
  readonly group = new THREE.Group();
  private readonly cabin = new THREE.Group();
  private readonly shell: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private readonly door: THREE.Mesh;
  private readonly lamp: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private readonly land = new LandDisc(2500, 0.86);
  private readonly discs = new Discs(2 * (WINGS.length + 1 + NEAR.length));
  private readonly fleet = new Fleet('transport', WINGS.length + 1 + NEAR.length, this.discs);
  /** 중거리와 원거리의 수송기, 지평선까지 흩어진 낙하산 무리 */
  private readonly armada = new Swarm(farTransportGeo(), DISTANT.length, { emissive: 0x3a4a5c, haze: 0.3, lamps: 2.4 });
  private readonly field = new Swarm(farChuteGeo(0x3d4b5c), FIELD.count, { emissive: 0x1c2228, haze: 0.5, side: THREE.DoubleSide });
  /** 그 너머 사방의 하늘을 끝없이 메우는 편대와 한 줄로 늘어진 낙하산 */
  private readonly horde = new Swarm(specTransportGeo(), SWARM.length, { emissive: 0x33424f, haze: 0.24, lamps: 2.8 });
  private readonly sticks = new Swarm(specChuteGeo(0x3d4b5c), STICKS.length, { emissive: 0x1a2026, haze: 0.4, side: THREE.DoubleSide });
  /** 예광탄이 솟는 땅의 대공 총좌 */
  private readonly nests = new Nests(GUNS.length);
  private planeY: number = DROP.alt;
  /** 낙하산이 저마다 내려앉을 자리의 땅 높이 */
  private readonly floor = DRIFTS.map(() => 0);
  private clock = 0;
  /** 내가 내린 뒤 지난 시간 */
  private since = 0;
  private lain = 0;
  /** 내가 뛰어내린 문에서 새어 나오는 초록 불. 편대에서 내 기체를 가려 준다. */
  private readonly exit = new THREE.Mesh(new THREE.BoxGeometry(0.2, 1.6, 1.1).translate(-1.36, 0, 3.4), new THREE.MeshBasicMaterial({ color: 0x2cff7a, fog: false, toneMapped: false }));
  /** 내가 탄 기체의 바깥. 문밖으로 왼쪽 날개와 엔진이 보인다. */
  private readonly mine = new THREE.Group();
  /** 멎어 가는 왼쪽 프로펠러의 날 */
  private readonly blades: THREE.Mesh;
  private readonly own: THREE.Mesh;
  private readonly chutes = new Chutes(SQUAD.length + STICK.length + 1);
  private readonly dolls = new THREE.InstancedMesh(dollGeo(0x3d4b5c, 0x23282d), new THREE.MeshLambertMaterial({ vertexColors: true }), SQUAD.length + STICK.length);
  private readonly beams: THREE.InstancedMesh;
  private readonly zone = new THREE.Group();
  /** 하늘에서 집결지를 알려 주는 빛기둥 */
  private readonly column: THREE.Mesh;
  private readonly lights: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly tint = new THREE.Color();
  private planeX = 0;
  /** 문으로 나서는 대원과, 저마다 문턱을 넘은 때와 자리 */
  private readonly runners: THREE.InstancedMesh;
  private readonly leaps: (Vec3 & { at: number })[] = [];
  private greenAt = -1;

  /** 먼저 뛰어내린 대원 수 */
  get leapt(): number {
    return this.leaps.length;
  }

  constructor() {
    const lamps = [{ at: { x: 1.12, y: 1.7, z: -0.55 }, k: 1.5 }, { at: { x: -2.6, y: 2.2, z: 0.8 }, k: 1 }, { at: { x: 3, y: 2.2, z: 0.8 }, k: 0.8 }];
    this.shell = new THREE.Mesh(bake(cabinGeo(), lamps, 0.07), new THREE.MeshBasicMaterial({ vertexColors: true, fog: false }));
    const door = new GeoBuilder().b(0, 1.05, -0.92, 1.6, 2.1, 0.05, 0x67716c).b(0, 1.35, -0.9, 0.5, 0.36, 0.07, 0x1d2830).b(0, 0.55, -0.89, 1.3, 0.05, 0.05, 0x4f5854).b(0.6, 1, -0.88, 0.05, 0.3, 0.06, 0xc7ccc8);
    this.door = new THREE.Mesh(bake(door.build(), lamps, 0.07), this.shell.material);
    this.lamp = new THREE.Mesh(new THREE.SphereGeometry(0.062, 12, 8), new THREE.MeshBasicMaterial({ fog: false, toneMapped: false }));
    // 문 양옆에서 차례를 기다리는 분대
    const crew = new GeoBuilder();
    this.cabin.add(this.shell, this.door, this.lamp);
    const mate = dollGeo(0x5b6b78, 0x3b4146);
    this.runners = new THREE.InstancedMesh(bake(new GeoBuilder().geo(mate, new THREE.Matrix4(), 0x5a6670).build(), lamps, 0.09), this.shell.material, STICK.length);
    this.runners.frustumCulled = false;
    this.cabin.add(this.runners);
    for (const [x, z, r] of [[2.1, 0.75, -1.2], [1.7, 1.75, 3], [-0.7, 1.86, 3.1]] as const) crew.geo(mate, new THREE.Matrix4().makeRotationY(r).setPosition(x, 0, z), 0x5a6670);
    this.cabin.add(new THREE.Mesh(bake(crew.build(), lamps, 0.09), this.shell.material));

    const blades = new GeoBuilder();
    for (let i = 0; i < 3; i++) blades.limb(0, 0, 0, Math.cos(i * 2.094) * 1.9, Math.sin(i * 2.094) * 1.9, 0, 0.16, 0.09, 0x2b3032, 5, 0);
    this.blades = new THREE.Mesh(blades.build(), new THREE.MeshLambertMaterial({ vertexColors: true }));
    const [px, py, pz] = PROPS.transport[0]!;
    this.blades.position.set(px, py, pz);
    this.mine.rotation.order = 'YXZ';
    this.mine.scale.setScalar(MINE);
    this.mine.add(this.blades, this.exit);
    this.own = new THREE.Mesh(chuteGeo(), new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, color: 0xa9bccd, emissive: 0x10141a }));
    this.beams = new THREE.InstancedMesh(new THREE.CylinderGeometry(Math.tan(DROP.beam), 0.004, 1, 28, 1, true).translate(0, 0.5, 0), beamMaterial(), 3);
    this.beams.frustumCulled = false;
    this.beams.renderOrder = 5;
    for (let i = 0; i < 3; i++) this.beams.setColorAt(i, this.tint.setHex(0xffffff));
    this.dolls.frustumCulled = false;

    // 집결지: 땅의 불빛 고리와 하늘로 솟은 옅은 빛
    const { x, z, r } = DROP.zone;
    const ring = new THREE.Mesh(new THREE.RingGeometry(r - 0.55, r + 0.35, 64).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x6dffa8, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false }));
    const column = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 60, 48, 1, true).translate(0, 30, 0), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      vertexShader: 'varying float vY; varying vec3 vN; varying vec3 vE; void main() { vY = position.y / 60.0; vec4 p = modelViewMatrix * vec4(position, 1.0); vN = normalMatrix * normal; vE = p.xyz; gl_Position = projectionMatrix * p; }',
      // 옆면이 비껴 보이는 가장자리에서는 스러져 네모나게 보이지 않는다
      fragmentShader: 'varying float vY; varying vec3 vN; varying vec3 vE; void main() { gl_FragColor = vec4(vec3(0.3, 1.0, 0.6) * pow(1.0 - vY, 2.4) * 0.3 * pow(abs(dot(normalize(vN), normalize(vE))), 1.6), 1.0); }',
    }));
    this.column = column;
    this.zone.add(ring, column);
    this.zone.position.set(x, 0.14, z);
    // 고리의 등불, 마을의 창, 멀리 흩어진 집들
    const at: number[] = [];
    const hue: number[] = [];
    const put = (px: number, py: number, pz: number, c: number, k: number): void => {
      this.tint.setHex(c).multiplyScalar(k);
      at.push(px, py, pz);
      hue.push(this.tint.r, this.tint.g, this.tint.b);
    };
    for (let i = 0; i < 16; i++) put(x + Math.cos((i / 16) * 6.2832) * r, 0.5, z + Math.sin((i / 16) * 6.2832) * r, 0x9dffc4, 1.4);
    for (let i = 0; i < 150; i++) {
      const a = i * 2.39996;
      const d = 110 + Math.sqrt(i) * 78;
      put(Math.cos(a) * d + Math.sin(i * 7.1) * 40, 2, Math.sin(a) * d + Math.cos(i * 3.7) * 40, i % 5 ? 0xffc27a : 0xfff0d0, 0.55 + (i % 4) * 0.16);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(hue, 3));
    this.lights = new THREE.Points(g, new THREE.PointsMaterial({ map: glow(), size: 3.4, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false }));
    this.lights.frustumCulled = false;
    this.group.add(this.land.mesh, this.cabin, this.fleet.mesh, this.discs.mesh, this.armada.mesh, this.field.mesh, this.horde.mesh, this.sticks.mesh, this.nests.mesh, this.mine, this.own, this.chutes.mesh, this.dolls, this.beams, this.zone, this.lights);
  }

  /** 지금 화면의 하늘에 함께 있는 수. chutes에는 이미 내려앉은 landed도 든다. */
  get formation(): { planes: number; farPlanes: number; chutes: number; landed: number; horde: number; sticks: number } {
    const far = this.armada.mesh.count + this.horde.mesh.count;
    return { planes: this.fleet.mesh.count + far, farPlanes: far, chutes: this.field.mesh.count + this.sticks.mesh.count, landed: this.lain, horde: this.horde.mesh.count, sticks: this.sticks.mesh.count };
  }

  point(p: Vec3): THREE.Vector3 {
    return new THREE.Vector3(p.x, p.y, p.z);
  }

  /** 편대의 다른 수송기가 지금 떠 있는 자리와 자세. 맞은 기체는 북쪽으로 기울며 처진다. */
  transport(i: number, losses: Fates, time: number): Pose {
    const p = WINGS[i]!;
    const t = losses.tumble(i);
    return {
      x: this.planeX + p.x - (t?.z ?? 0) * 0.45, y: DROP.alt + p.y + Math.sin(time * 0.6 + p.z) * 0.6 * (t ? 0 : 1) + (t?.y ?? 0), z: DROP.plane.z + p.z + (t?.x ?? 0),
      yaw: -Math.PI / 2, pitch: t?.pitch ?? 0, bank: Math.sin(time * 0.5 + p.z) * 0.02 + (t?.bank ?? 0),
    };
  }

  /** 내 기체의 왼쪽 엔진 */
  engine(): THREE.Vector3 {
    return this.mine.localToWorld(new THREE.Vector3(-4.4, 0.1, -2.6));
  }
  /** 기내의 한 점(문 앞 바닥이 원점, +x가 기수)을 월드로 */
  indoors(x: number, y: number, z: number): THREE.Vector3 {
    return this.cabin.localToWorld(new THREE.Vector3(x, y, z));
  }

  /** rise: 땅에 닿은 뒤 지난 시간. 하늘에 있으면 0. */
  update(drop: Drop, dt: number, time: number, rise: number, camera: THREE.Camera, losses: Fates, hit: PlaneHit, crisis: Crisis): void {
    const crash = drop.phase === 'crash';
    const plane = drop.phase === 'plane' || (crash && !drop.wrecked);
    const down = drop.phase === 'ground';
    const { roll, nose } = drop.spin;
    this.land.mesh.visible = !down || rise < 1.5;
    this.land.follow(camera.position, -1.2);
    this.cabin.visible = plane;
    this.column.visible = !down;
    if (plane) [this.planeX, this.planeY] = [drop.x, drop.alt];
    else this.planeX += dt * 30;
    // 맞은 뒤에는 문이 난 왼쪽으로 기울며 기수를 숙인다
    this.cabin.position.set(this.planeX, this.planeY, DROP.plane.z);
    this.cabin.rotation.set(-hit.tilt - roll, 0, -hit.nose - nose);
    this.cabin.updateMatrixWorld();
    // 뛰어내린 몸이 동체에 걸리지 않게 비켜 난다
    this.mine.position.copy(this.indoors(2.41, 1.3, lerp(0.66, 1.9, plane ? 0 : smooth(0, 0.4, drop.t))));
    this.mine.rotation.set(-hit.nose - nose, -Math.PI / 2, hit.tilt + roll);
    this.blades.visible = hit.hit && !down && !drop.wrecked;
    this.blades.rotation.z += dt * 24 * hit.engine;
    this.mine.updateMatrixWorld();
    if (plane) {
      this.door.position.x = drop.door * -1.72;
      this.lamp.position.set(1.12, drop.green ? 1.5 : 1.74, -0.7);
      this.lamp.material.color.copy(drop.green ? BULB.green : BULB.red);
      // 경보등이 돌면 기내가 붉게 깜박이고, 전기가 나간 벽등은 떤다
      const beat = crash ? (drop.t / 0.3) % 1 < 0.5 : hit.alarm && (hit.t / PLANE_HIT.beep) % 1 < 0.5;
      const dim = crisis.dark ? 0.5 : hit.hit ? (Math.sin(hit.t * 47) * Math.sin(hit.t * 13) > 0.55 ? 0.35 : 0.82) : 1;
      this.shell.material.color.lerp(this.tint.copy(beat ? RED : drop.green ? GREEN : RED).lerp(new THREE.Color(1, 0.94, 0.84), beat ? 0.05 : 0.34).multiplyScalar((beat ? 1.25 : drop.green ? 0.6 : 1) * dim), damp(beat ? 30 : 9, dt));
      // 문밖에서 포탄이 터지는 순간 기내가 하얗게 드러난다
      if (crisis.shock > 0.7) this.shell.material.color.lerp(FLASH, smooth(0.7, 1, crisis.shock));
    }

    // 타고 온 수송기와 편대. 맞은 기체는 프로펠러가 느려지고, 터지면 사라진다.
    this.discs.begin();
    this.fleet.begin();
    this.exit.visible = drop.phase === 'fall';
    if (!down) {
      const { x, y, z } = this.mine.position;
      if (!drop.wrecked) this.fleet.put({ x, y, z, yaw: -Math.PI / 2, pitch: -hit.nose - nose, bank: hit.tilt + roll }, time * 21, MINE, hit.hit ? 0 : -1);
      WINGS.forEach((_, i) => !losses.down(i) && this.fleet.put(this.transport(i, losses, time), (time * 21 + i) * (losses.hit(i) ? 0.35 : 1)));
      NEAR.forEach((s) => this.fleet.put({ ...armadaAt(s, this.planeX, time), yaw: -Math.PI / 2 }, time * 21 + s.phase));
    }
    this.fleet.end();
    this.discs.end();
    this.armada.begin();
    if (!down) for (const s of DISTANT) this.armada.put({ ...armadaAt(s, this.planeX, time), yaw: -Math.PI / 2 });
    this.armada.end();
    this.horde.begin();
    if (!down) for (const s of SWARM) this.horde.put({ ...swarmAt(s, this.planeX, drop.x, time), yaw: -Math.PI / 2 });
    this.horde.end();
    this.nests.update(rise < 9 ? GUNS : [], drop);
    this.multitude(dt, time, down);

    // 내 낙하산: 펴지면 머리 위를 덮고, 내린 뒤에는 뒤로 주저앉는다
    const open = down ? 1 : drop.canopy;
    this.own.visible = open > 0.01 && rise < 40;
    const flat = smooth(0, 1.4, rise);
    this.own.position.set(drop.x - flat * 2.2, drop.alt - (down ? lerp(0, -0.05, flat) : 0), drop.z + flat * 1.6);
    this.own.rotation.set(Math.sin(time * 0.8) * 0.05 * (1 - flat), down ? this.own.rotation.y : camera.rotation.y, Math.cos(time * 0.7) * 0.05 * (1 - flat));
    this.own.scale.set(0.2 + 0.8 * open, (0.6 + 0.4 * open) * (1 - flat * 0.95), 0.2 + 0.8 * open);
    this.file(drop);
    this.squad(drop, time, rise);

    drop.lights.forEach((l, i) => {
      this.q.setFromUnitVectors(UP, new THREE.Vector3(l.dir.x, l.dir.y, l.dir.z).normalize());
      this.beams.setMatrixAt(i, this.m.compose(new THREE.Vector3(l.x, l.y, l.z), this.q, new THREE.Vector3(BEAM, BEAM, BEAM)));
      this.beams.setColorAt(i, this.tint.setHex(l.tracking ? 0xffd9a8 : 0xcfe4ff).multiplyScalar(l.tracking ? 1.5 : 1));
    });
    this.beams.instanceMatrix.needsUpdate = this.beams.instanceColor!.needsUpdate = true;
    // 땅에 내린 뒤에는 빛줄기와 집결지 불빛이 잦아든다
    this.beams.visible = rise < 14;
    this.zone.visible = rise < 9;
    const beat = 1 + Math.sin(time * 3) * 0.02;
    this.zone.scale.set(beat, 1 - smooth(1, 8, rise), beat);
    this.lights.material.size = 3.4 + clamp(drop.alt / 60, 0, 3);
    this.lights.visible = rise < 9;
  }

  /** 맵을 두른 언덕의 높이를 재어 두어 낙하산이 비탈에도 내려앉는다 */
  settle(ground: THREE.Object3D): void {
    const ray = new THREE.Raycaster();
    DRIFTS.forEach((d, i) => {
      const { x, z } = landingOf(d);
      ray.set(new THREE.Vector3(x, 500, z), new THREE.Vector3(0, -1, 0));
      this.floor[i] = Math.max(0, ray.intersectObject(ground, false)[0]?.point.y ?? 0);
    });
  }
  /** 내 발밑에서 지평선까지 이어지는 낙하산 무리. 내가 내린 뒤에는 새로 뛰어내리지 않는다. */
  private multitude(dt: number, time: number, down: boolean): void {
    this.clock += dt;
    this.since = down ? this.since + dt : 0;
    this.lain = 0;
    this.field.begin();
    DRIFTS.forEach((d, i) => {
      const p = driftAt(d, this.clock, this.floor[i]);
      if (down && p.age < this.since) return;
      if (p.y <= this.floor[i]!) this.lain++;
      const sway = Math.sin(time * 0.9 + d.yaw) * 0.1 * (1 - p.flat);
      this.field.put({ x: p.x, y: p.y, z: p.z, yaw: d.yaw, pitch: sway, bank: sway * 0.7 }, 0.2 + 0.8 * p.open + p.flat * 0.25, (0.6 + 0.4 * p.open) * (1 - p.flat * 0.88), this.tint.setHex(clothOf(i, false)));
    });
    this.field.end();
    this.sticks.begin();
    STICKS.forEach((d, i) => {
      const p = stickAt(d, this.clock);
      if ((down && p.age < this.since) || p.flat >= 1) return;
      const sway = Math.sin(time * 0.8 + d.yaw) * 0.09;
      this.sticks.put({ x: p.x, y: p.y, z: p.z, yaw: d.yaw, pitch: sway, bank: sway }, 0.25 + 0.75 * p.open, (0.6 + 0.4 * p.open) * (1 - p.flat * 0.9), this.tint.setHex(clothOf(i, false)));
    });
    this.sticks.end();
  }
  /** 초록 불에 앞선 대원들이 줄에서 문으로 달려가 차례로 뛰어내린다 */
  private file(drop: Drop): void {
    if (drop.time < this.greenAt || !drop.green) {
      this.greenAt = Infinity;
      this.leaps.length = 0;
    }
    if (drop.green && this.greenAt === Infinity) this.greenAt = drop.time;
    const t = drop.green ? drop.time - this.greenAt : 0;
    // 기체가 무너지면 남은 대원도 문까지 가지 못한다
    const stuck = drop.phase === 'crash';
    STICK.forEach(({ x, z, at }, i) => {
      const k = stuck ? 0 : clamp((t - at) / RUN_OUT, 0, 1);
      if (k === 1 && this.leaps.length === i) {
        const p = this.indoors(-0.5, 0, -0.9);
        this.leaps.push({ x: p.x, y: p.y, z: p.z, at: drop.time });
      }
      const gone = this.leaps.length > i;
      // 문 왼쪽 가장자리로 빠져나가 문 앞에 선 나와 겹치지 않는다
      this.runners.setMatrixAt(i, this.m.makeRotationFromEuler(new THREE.Euler(-0.3 * k, 0.5 - k * 0.5, 0)).setPosition(lerp(x, -0.5, k), gone ? -99 : Math.abs(Math.sin(k * 9)) * 0.05, lerp(z, -0.8, k)));
    });
    this.runners.instanceMatrix.needsUpdate = true;
  }
  /** 앞서거니 뒤서거니 내려오는 분대의 낙하산 */
  private squad(drop: Drop, time: number, rise: number): void {
    this.chutes.begin();
    const down = drop.phase === 'ground';
    const T = drop.phase === 'fall' ? drop.t : down ? 99 : 0;
    let n = 0;
    SQUAD.forEach(([dx, dz, dy], i) => {
      // 먼저 뛴 분대원은 문이 열렸을 때부터 창밖에 보인다
      const t = T + (dy < 0 ? 2.4 : -dy * 0.12);
      if (t <= 0 || drop.phase === 'plane' || drop.phase === 'crash') return;
      const k = down ? 0.55 : lerp(1, 0.55, clamp(1 - drop.alt / DROP.alt, 0, 1));
      const y = Math.max(0, drop.alt + dy * (0.35 + 0.65 * k));
      const x = drop.x + dx * k;
      const z = drop.z + dz * k + Math.sin(i * 2.2) * 4;
      const open = smooth(0.8, 2, t);
      const flat = down ? smooth(0, 1.6, rise - Math.max(0, dy) * 0.02) : y <= 0 ? 1 : 0;
      const sway = { x: Math.sin(time * 0.8 + i * 1.9) * 0.1 * (1 - flat), z: Math.cos(time * 0.7 + i) * 0.09 * (1 - flat) };
      if (rise < 30) this.chutes.put(x, y, z, i * 1.3, sway, open, flat, clothOf(i, false));
      if (down && rise > 0.3) return;
      this.dolls.setMatrixAt(n++, this.m.makeRotationFromEuler(new THREE.Euler(sway.x, i * 1.3, sway.z)).setPosition(x, y, z));
    });
    // 내 앞에서 뛴 대원: 잠깐 곤두박질치다 낙하산이 펴지고, 곁에서 함께 내려온다
    this.leaps.forEach((p, i) => {
      const t = drop.time - p.at + (down ? drop.t : 0);
      const open = smooth(1.3, 2.2, t);
      const y = Math.max(0, p.y - (t < 1.7 ? 5.4 * t * t : 15.6 + (t - 1.7) * DROP.sink));
      const out = STICK[i]!.out * smooth(0.6, 5, t);
      const x = p.x + 9 * (1 - Math.exp(-0.5 * t)) + out;
      const z = p.z - 2.4 * Math.min(t, 1.6) + out * 0.7;
      const flat = y ? 0 : 1;
      const roll = (1 - open) * t;
      if (open && rise < 30) this.chutes.put(x, y, z, i * 2.1, { x: Math.sin(time + i) * 0.1 * (1 - flat), z: 0 }, open, flat, clothOf(i, false));
      if (y) this.dolls.setMatrixAt(n++, this.m.makeRotationFromEuler(new THREE.Euler(-0.9 * roll, i * 2.1, 0.5 * roll)).setPosition(x, y, z));
    });
    this.dolls.count = n;
    this.dolls.visible = n > 0;
    this.dolls.instanceMatrix.needsUpdate = true;
    this.chutes.end();
  }
}
