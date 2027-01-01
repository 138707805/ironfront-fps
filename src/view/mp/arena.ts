import * as THREE from 'three';
import { fitFov, type Vec3 } from '../../core/math';
import type { CoopId } from '../../mp/coop';
import type { Pose } from '../../mp/interp';
import type { Gun, GunId } from '../../mp/loadout';
import type { MapId } from '../../mp/maps2';
import type { OpId } from '../../mp/ops';
import { EYE, type Shot } from '../../mp/match';
import { zoomFov } from '../../mp/motion';
import type { TeamNo } from '../../mp/protocol';
import { BOT } from '../../mp/squad';
import type { SeenTank } from '../../mp/warplay';
import { makeSky, setAir, SUN } from '../atmosphere';
import { GeoBuilder } from '../build';
import { Figures, type Garb } from '../figures';
import { Fx } from '../fx';
import { canvasTexture } from '../textures';
import { CoopMarks, coopScape, coopStageOf } from './coopstage';
import { HandsView, SideArms, type Grip } from './guns';
import { buildStage, stageOf } from './stage';
import { WarStage, warStageOf } from './warstage';

const FOV = 74;
/** 멀리서도 편을 가를 수 있게 팔띠뿐 아니라 옷과 철모까지 다르게 입힌다 */
const GARBS: readonly [Garb, Garb] = [
  { cloth: 0x3f6d9c, vest: 0x21354a, helmet: 0x2c62a0, accent: 0x5cc0ff },
  { cloth: 0x9c553a, vest: 0x45211a, helmet: 0xa83a28, accent: 0xff7a4a },
];
const [IRON, SKIN] = [0x2b2f35, 0xc99871];
const NADES = 8;
/** 협동 작전의 한 편에 그릴 수 있는 사람과 병사 */
const CREW = 9;
const dummy = new THREE.Object3D();
const right = new THREE.Vector3();
const muzzle = new THREE.Vector3();

export interface Seen extends Pose {
  id: string;
  name: string;
  team: TeamNo;
  alive: boolean;
  /** 걸은 거리에서 나온 걸음(라디안). 서 있으면 0. */
  stride: number;
  /** 쓰러진 정도 0..1 */
  fall: number;
  /** 맵을 고른 방에서 든 총과, 질주하는지 */
  gun?: GunId;
  run?: boolean;
  /** 낙하산에 매달려 내려온다 */
  chute?: true;
}
/** 내 눈. 맵을 고른 방이면 눈높이와 든 총까지 온다. */
export interface Eye extends Pose {
  fall: number;
  pace: number;
  eyeY?: number;
  grip?: Grip & { zoom: number };
  /** 전차에 앉아 있어 손과 총이 보이지 않는다 */
  seat?: true;
}
/** 화면에 들고 있는 소총. 벽에 붙어도 파묻히지 않게 깊이를 앞쪽으로 눌러 그린다. */
function gunMesh(team: TeamNo): THREE.Mesh {
  const sleeve = GARBS[team].vest;
  const geo = new GeoBuilder()
    .b(0, 0, -0.1, 0.055, 0.085, 0.42, IRON).b(0, 0.055, -0.12, 0.03, 0.022, 0.3, 0x3c4148).b(0, -0.1, -0.12, 0.038, 0.16, 0.07, 0x23272c, 0.16).b(0, -0.085, 0.07, 0.038, 0.13, 0.05, 0x33271c, -0.35)
    .b(0, -0.012, 0.2, 0.046, 0.1, 0.22, 0x5b4128).b(0, -0.005, -0.4, 0.06, 0.065, 0.24, 0x5b4128).tube(0, 0.008, -0.63, 0.013, 0.26, 0x1a1d21, 8).tube(0, 0.008, -0.78, 0.019, 0.07, 0x1a1d21, 8)
    .b(0, 0.088, -0.02, 0.012, 0.03, 0.02, 0x1a1d21).b(0, 0.075, -0.5, 0.008, 0.045, 0.012, 0x1a1d21)
    // 두 손과 소매
    .b(0.012, -0.075, 0.085, 0.075, 0.07, 0.085, SKIN).b(-0.012, -0.055, -0.4, 0.085, 0.06, 0.1, SKIN).limb(-0.035, -0.09, -0.37, -0.22, -0.42, 0.06, 0.042, 0.062, sleeve, 7).limb(0.03, -0.1, 0.12, 0.14, -0.4, 0.4, 0.042, 0.062, sleeve, 7)
    .build();
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, fog: false });
  mat.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\ngl_Position.z = gl_Position.z * 0.04 - gl_Position.w * 0.96;');
  };
  const m = new THREE.Mesh(geo, mat);
  m.frustumCulled = false;
  return m;
}
const nameTag = (name: string, team: TeamNo, foe: boolean): THREE.Sprite => {
  const map = canvasTexture(256, 64, (c) => {
    c.font = '800 30px "Apple SD Gothic Neo", "Malgun Gothic", sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.lineWidth = 6;
    c.strokeStyle = 'rgba(10,12,18,.8)';
    c.strokeText(name, 128, 32, 236);
    c.fillStyle = team ? '#ffc0b4' : '#bfe4ff';
    c.fillText(name, 128, 32, 236);
  });
  // 우리 편은 벽 너머로도 보이고, 상대는 눈에 보일 때만 보인다
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map, depthTest: foe, depthWrite: false, transparent: true, fog: false, toneMapped: false }));
  s.renderOrder = 7;
  return s;
};

/** 「참호 마당」의 화면. 열 때 렌더러를 만들고 닫을 때 GPU 자원을 모두 돌려준다. */
export class ArenaView {
  readonly camera = new THREE.PerspectiveCamera(FOV, 1, 0.05, 260);
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly fx = new Fx();
  private readonly teams: [Figures, Figures];
  private readonly tags = new Map<string, { key: string; sprite: THREE.Sprite }>();
  /** 옛 규칙의 총 한 자루, 또는 맵을 고른 방의 다섯 자루 */
  private readonly gun: THREE.Mesh | null = null;
  private readonly hands: HandsView | null = null;
  private readonly arms: SideArms | null = null;
  private readonly lobbed = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.09, 1), new THREE.MeshLambertMaterial({ color: 0x4d5a3a, emissive: 0x3a2410 }), NADES);
  /** 전술 모드의 전장과 전차 */
  private readonly field: WarStage | null = null;
  /** 협동 작전의 단계 표시와 쓰러진 동료의 기둥 */
  private readonly marks: CoopMarks | null = null;
  private chutes: readonly Vec3[] = [];
  private readonly time = { value: 0 };
  private kick = 0;
  private sway = 0;

  constructor(private readonly canvas: HTMLCanvasElement, team: TeamNo, private readonly mobile: boolean, map: MapId | null = null, op: OpId | null = null, coop: CoopId | null = null) {
    const stage = coop ? coopStageOf(coop) : op ? warStageOf(op) : stageOf(map);
    const { light } = stage;
    const span = stage.half * 1.5;
    const r = (this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' }));
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = light.exposure;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    setAir(light);

    const { scene } = this;
    const men = coop ? CREW : op ? 2 + BOT.count : 2;
    this.teams = [new Figures(men, GARBS[0], 0x1a1c20, !!map), new Figures(men, GARBS[1], 0x1a1c20, !!map)];
    scene.fog = new THREE.Fog(0xffffff);
    scene.add(makeSky(this.time), this.fx.group, ...this.teams.map((t) => t.group));
    const sun = new THREE.DirectionalLight(light.sun.color, light.sun.power);
    sun.position.copy(SUN).multiplyScalar(60);
    sun.castShadow = true;
    sun.shadow.mapSize.setScalar(mobile ? 1024 : 2048);
    Object.assign(sun.shadow.camera, { left: -span, right: span, top: span, bottom: -span, near: 5, far: 130 });
    sun.shadow.bias = -0.0008;
    sun.shadow.normalBias = 0.05;
    sun.shadow.intensity = 0.85;
    const fill = new THREE.DirectionalLight(light.fill.color, light.fill.power);
    fill.position.set(-0.7, 0.45, 0.6);
    scene.add(sun, fill, new THREE.HemisphereLight(light.sky.top, light.sky.ground, light.sky.power), new THREE.AmbientLight(light.ambient.color, light.ambient.power));

    scene.add(...buildStage(stage, mobile), this.lobbed);
    this.lobbed.count = 0;
    this.lobbed.frustumCulled = false;
    if (map) {
      this.hands = new HandsView();
      this.arms = new SideArms(men * 2);
      scene.add(this.arms.group);
      this.camera.add(this.hands.root);
    } else this.camera.add((this.gun = gunMesh(team)));
    if (op) scene.add((this.field = new WarStage(op, mobile, this.time)).group);
    if (coop) {
      this.field = new WarStage(coopScape(coop), mobile, this.time);
      this.marks = new CoopMarks(coop, this.field);
      scene.add(this.field.group, this.marks.group);
    }
    this.camera.rotation.order = 'YXZ';
    scene.add(this.camera);
  }

  /** 총구의 자리. 궤적이 눈이 아니라 총에서 나간다. */
  private get tip(): THREE.Vector3 {
    return this.hands ? this.hands.muzzle(muzzle) : this.gun!.localToWorld(muzzle.set(0, 0.01, -0.84));
  }
  /** 내가 쏜 한 발 */
  shoot(s: Shot): void {
    this.kick = 1;
    const p = this.tip;
    this.fx.muzzle(p, 0.42, 9);
    this.fx.tracerLine(p, s.at, 0xffe0a0);
    this.land(s);
  }
  /** 다섯 자루의 한 발. 산탄이면 알마다 궤적이 난다. */
  fire(shots: readonly Shot[], g: Gun, feet: { x: number; y: number; z: number; vx: number; vz: number }): void {
    const p = this.tip.clone();
    this.hands!.fired();
    // 스코프 안에서는 총구가 보이지 않는다
    const seen = this.hands!.root.visible;
    this.fx.muzzle(p, seen ? (g.key === 'shotgun' ? 0.6 : g.key === 'pistol' ? 0.26 : 0.4) : 0, 9);
    right.setFromMatrixColumn(this.camera.matrixWorld, 0);
    if (seen) this.fx.casing(g.id, p.clone().lerp(this.camera.position, 0.55).addScaledVector(right, 0.06), right, feet, feet.y);
    shots.forEach((s, i) => {
      if (i % 3 === 0) this.fx.tracerLine(p, s.at, 0xffe0a0, g.key === 'dmr' ? 1.5 : 1);
      this.land(s);
    });
  }
  /** 남이 다섯 자루로 쏜 한 발 */
  volley3(from: Vec3, d: Vec3, shots: readonly Shot[], team: TeamNo): void {
    this.volley(from, d, shots[0]!, team);
    for (const s of shots.slice(1)) this.land(s);
  }
  threw(): void {
    this.hands?.threw();
  }
  /** 날아가는 수류탄들. 꽁무니에 옅은 연기를 단다. */
  nades(list: readonly Vec3[], dt: number): void {
    this.lobbed.count = Math.min(NADES, list.length);
    for (let i = 0; i < this.lobbed.count; i++) {
      const { x, y, z } = list[i]!;
      dummy.position.set(x, y, z);
      dummy.rotation.set(this.time.value * 9, i, 0);
      dummy.updateMatrix();
      this.lobbed.setMatrixAt(i, dummy.matrix);
      if ((this.time.value * 25) % 1 < dt * 25) this.fx.emit({ x, y, z, life: 0.5, size: 0.12, grow: 1.4, color: 0xe8dcc6, alpha: 0.4, drag: 2 });
    }
    this.lobbed.instanceMatrix.needsUpdate = true;
  }
  boom({ x, y, z }: Vec3, onGround: boolean): void {
    this.fx.explosion(x, y, z, onGround, false, 0.8);
  }
  /** 전술 모드의 한 프레임: 전차와 낙하산과 거점 */
  war(dt: number, tanks: readonly SeenTank[], hold: number): void {
    this.field!.update(dt, tanks, this.chutes, hold, this.fx);
  }
  /** 협동 작전의 한 프레임: 지금 단계의 거점과 쓰러진 동료의 자리 */
  coop(stage: number, fallen: readonly Pose[]): void {
    this.marks!.update(stage, fallen, this.time.value);
  }
  /** 주포 한 발: 포구의 불길과 연기, 떨어진 곳까지의 궤적. 내가 탄 전차면 시점도 들썩인다. */
  shell(at: Pose, tur: number, hit: Vec3, mine: boolean): void {
    if (mine) this.kick = 3;
    const p = WarStage.mouth(at, tur, muzzle);
    this.fx.muzzle(p, 2.2, 40, 0.09);
    this.fx.tracerLine(p, hit, 0xffc070, 3);
    for (let i = 0; i < 9; i++) this.fx.emit({ x: p.x, y: p.y, z: p.z, vx: -Math.sin(tur) * (2 + i), vy: 0.5, vz: -Math.cos(tur) * (2 + i), life: 0.7 + i * 0.1, size: 0.5, grow: 1.6, color: 0xcfc6b8, alpha: 0.45, drag: 2.6 });
  }
  /** 로켓: 지나간 길에 연기가 남는다 */
  rocket(from: Vec3, to: Vec3): void {
    const [dx, dy, dz] = [to.x - from.x, to.y - from.y, to.z - from.z];
    const n = Math.min(26, Math.ceil(Math.hypot(dx, dy, dz) / 1.5));
    this.fx.tracerLine(muzzle.set(from.x, from.y - 0.15, from.z), to, 0xffb060, 2.4);
    for (let i = 1; i <= n; i++) this.fx.emit({ x: from.x + (dx * i) / n, y: from.y - 0.15 + (dy * i) / n, z: from.z + (dz * i) / n, vy: 0.3, life: 0.8 + i * 0.02, size: 0.28, grow: 1.5, color: 0xe6e0d4, alpha: 0.42, drag: 2 });
  }
  /** 포탄과 로켓과 전차가 터진다 */
  blast({ x, y, z }: Vec3, onGround: boolean): void {
    this.fx.explosion(x, y, z, onGround, true, 1);
  }
  /** 남이 쏜 한 발 */
  volley(from: Vec3, d: Vec3, s: Shot, team: TeamNo): void {
    const p = muzzle.set(from.x + d.x * 0.9 - d.z * 0.12, from.y - 0.22 + d.y * 0.9, from.z + d.z * 0.9 + d.x * 0.12);
    this.fx.muzzle(p, 0.75, 9, 0.07);
    this.fx.tracerLine(p, s.at, team ? 0xff9a70 : 0x9fd6ff, 1.4);
    this.land(s);
  }
  private land({ at, wall, id }: Shot): void {
    if (wall) this.fx.impact(at.x, at.y, at.z, wall.nx, wall.ny, wall.nz, wall.mat);
    else if (id) this.fx.impact(at.x, at.y, at.z, 0, 0.4, 0, 'flesh');
  }
  /** 쓰러진 자리의 먼지 */
  down(x: number, z: number, y = 0): void {
    for (let i = 0; i < 6; i++) this.fx.emit({ x, y: y + 0.3, z, vx: Math.sin(i) * 1.4, vy: 0.5, vz: Math.cos(i) * 1.4, life: 0.8, size: 0.4, grow: 1.4, color: 0xb99765, alpha: 0.4, drag: 3 });
  }

  resize(): void {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    if (!w || !h) return;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, this.mobile ? 1.5 : 2));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.zoom(1);
  }
  private zoom(k: number): void {
    this.camera.fov = fitFov(zoomFov(FOV, k, 1), this.camera.aspect);
    this.camera.updateProjectionMatrix();
  }
  /** eye: 눈의 자리와 방향. fall: 쓰러진 정도. pace: 걷는 빠르기 0..1. foe: 상대 팀. */
  draw(dt: number, eye: Eye, others: readonly Seen[], mine: TeamNo): void {
    this.time.value += dt;
    this.kick = Math.max(0, this.kick - dt * 9);
    this.sway += dt * 9 * eye.pace;
    const { camera, gun, hands, arms, teams } = this;
    const { grip } = eye;
    camera.position.set(eye.x, Math.max((eye.y ?? 0) + 0.35, (eye.eyeY ?? EYE) - eye.fall * 1.15) + Math.sin(this.sway * 2) * 0.02 * eye.pace * (1 - (grip?.ads ?? 0)), eye.z);
    camera.rotation.set(eye.pitch + this.kick * 0.012, eye.yaw, eye.fall * 0.9);
    if (gun) {
      gun.visible = eye.fall < 0.2;
      gun.position.set(0.2 + Math.sin(this.sway) * 0.012 * eye.pace, -0.2 - eye.fall - Math.abs(Math.cos(this.sway)) * 0.012 * eye.pace, -0.5 + this.kick * 0.055);
      gun.rotation.set(this.kick * 0.05, 0.035, 0);
    }
    if (hands && grip) {
      this.zoom(grip.zoom);
      hands.update(grip, dt, camera.fov, camera.aspect);
      hands.root.visible &&= eye.fall < 0.2 && !eye.seat;
    }
    if (this.field) this.chutes = others.filter((p) => p.chute).map(({ x, y = 0, z }) => ({ x, y, z }));
    camera.updateMatrixWorld(true);

    for (const t of teams) t.begin();
    arms?.begin();
    for (const p of others) {
      // 앉은 키가 맞는 상자와 같아지게 낮춘다. 조준하면 총을 눈까지 올리고, 달리면 내린다.
      const c = p.c ?? 0;
      const held = teams[p.team].put({ x: p.x, y: (p.y ?? 0) - c * 0.39, z: p.z, yaw: p.yaw, aim: p.run ? -0.75 : p.pitch - (p.gun ? 0.16 * (1 - (p.a ?? 0)) : 0), stride: p.stride, fall: p.fall, sit: c });
      if (held && p.gun) arms?.put(p.gun, held);
      if (p.name) this.tag(p, p.team !== mine);
    }
    for (const t of teams) t.end();
    arms?.end();
    for (const [id, t] of this.tags) if (!others.some((p) => p.id === id)) this.dropTag(id, t.sprite);
    this.fx.update(dt, camera, this.renderer.domElement.height);
    this.renderer.render(this.scene, camera);
  }
  private tag(p: Seen, foe: boolean): void {
    const key = `${p.name}/${p.team}/${foe}`;
    let t = this.tags.get(p.id);
    if (t && t.key !== key) {
      this.dropTag(p.id, t.sprite);
      t = undefined;
    }
    if (!t) {
      this.tags.set(p.id, (t = { key, sprite: nameTag(p.name, p.team, foe) }));
      this.scene.add(t.sprite);
    }
    const { sprite } = t;
    sprite.visible = p.alive;
    // 멀어져도 읽히게 조금씩 키운다
    const k = Math.max(1, Math.hypot(p.x - this.camera.position.x, p.z - this.camera.position.z) / 9);
    sprite.position.set(p.x, (p.y ?? 0) + 2.08 - (p.c ?? 0) * 0.75 + 0.12 * k, p.z);
    sprite.scale.set(1.5 * k, 0.375 * k, 1);
  }
  private dropTag(id: string, s: THREE.Sprite): void {
    this.tags.delete(id);
    s.removeFromParent();
    s.material.map!.dispose();
    s.material.dispose();
  }

  /** 지난 프레임의 드로우콜과 삼각형. 그림자 패스까지 센다. */
  get stats(): { calls: number; triangles: number } {
    const { calls, triangles } = this.renderer.info.render;
    return { calls, triangles };
  }
  /** 문맥째 버리면 그 위의 버퍼와 텍스처가 모두 풀린다. 잃은 문맥은 되살릴 수 없으니 캔버스도 새것으로 바꿔 둔다. */
  dispose(): void {
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.canvas.replaceWith(this.canvas.cloneNode());
  }
}
