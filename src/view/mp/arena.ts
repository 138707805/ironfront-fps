import * as THREE from 'three';
import { EVENING, type Environment } from '../../core/environment';
import { fitFov, mulberry32, type Vec3 } from '../../core/math';
import type { Pose } from '../../mp/interp';
import { ARENA, EYE, type Block, type Prop, type Shot } from '../../mp/match';
import type { TeamNo } from '../../mp/protocol';
import { HALF, SPAWNS } from '../../mp/roomcore';
import { makeSky, setAir, SUN } from '../atmosphere';
import { addSurface, GeoBuilder, shadowRange } from '../build';
import { bagGeo, crateGeo } from '../covers';
import { Figures, type Garb } from '../figures';
import { Fx } from '../fx';
import { canvasTexture } from '../textures';

/** 해가 조금 높은 저녁. 낮은 담벼락 안이라 그림자가 마당을 다 덮지 않게 한다. */
const LIGHT: Environment = { ...EVENING, label: '참호 마당', sunY: 0.62, fog: 0.0022, lowFog: 0.001, ambient: { ...EVENING.ambient, power: 0.8 }, sky: { ...EVENING.sky, top: 0xb9c6f4, power: 2.2 }, sun: { color: 0xffcf9c, power: 3.7 } };
const FOV = 74;
/** 멀리서도 편을 가를 수 있게 팔띠뿐 아니라 옷과 철모까지 다르게 입힌다 */
const GARBS: readonly [Garb, Garb] = [
  { cloth: 0x3f6d9c, vest: 0x21354a, helmet: 0x2c62a0, accent: 0x5cc0ff },
  { cloth: 0x9c553a, vest: 0x45211a, helmet: 0xa83a28, accent: 0xff7a4a },
];
const TEAM_HEX = [0x4fb0ff, 0xff5b45] as const;
const [PLANK, PLANK2, POST, STONE, STONE2, EARTH, IRON, SKIN] = [0x8a6540, 0x74532f, 0x4e3822, 0x8d877c, 0x6f6a61, 0x6a5136, 0x2b2f35, 0xc99871];
const BAG = { w: 0.6, h: 0.235, d: 0.36 };
const dummy = new THREE.Object3D();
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
}
const each = (prop: Prop, f: (b: Block, w: number, d: number, x: number, z: number) => void): void =>
  ARENA.forEach((b) => b.prop === prop && f(b, b.x1 - b.x0, b.z1 - b.z0, (b.x0 + b.x1) / 2, (b.z0 + b.z1) / 2));

/** 움직이지 않는 것 전부: 담, 참호 벽, 벙커, 깃발. 지오메트리 하나로 합친다. */
function yardGeo(): THREE.BufferGeometry {
  const rng = mulberry32(0x3a7);
  const b = new GeoBuilder(true);
  each('edge', (s, w, d, x, z) => {
    const long = Math.max(w, d);
    const along = w > d;
    b.b(x, 1.4, z, w, 2.8, d, STONE).b(x, 2.9, z, w + (along ? 0 : 0.16), 0.2, d + (along ? 0.16 : 0), STONE2);
    for (let i = 0.75; i < long; i += 3.6) b.b(along ? s.x0 + i : x, 1.55, along ? z : s.z0 + i, along ? 0.5 : w + 0.24, 3.1, along ? d + 0.24 : 0.5, STONE2);
  });
  each('trench', (s, w, d, x, z) => {
    const along = w > d;
    const long = Math.max(w, d);
    b.b(x, 1.05, z, w - 0.16, 2.1, d - 0.16, EARTH);
    // 널빤지를 켜켜이 대고 기둥을 세운다
    for (let y = 0.2; y < 2.1; y += 0.42) b.b(x, y, z, w - (along ? 0.06 : 0.02), 0.37, d - (along ? 0.02 : 0.06), rng() < 0.5 ? PLANK : PLANK2);
    for (let i = 0.12; i < long + 0.1; i += (long - 0.24) / Math.max(1, Math.round(long / 1.7))) b.b(along ? s.x0 + i : x, 1.1, along ? z : s.z0 + i, along ? 0.16 : w + 0.1, 2.2, along ? d + 0.1 : 0.16, POST);
  });
  each('bags', (s, w, d, x, z) => b.b(x, s.y1 / 2 - 0.06, z, w - 0.3, s.y1 - 0.2, d - 0.3, 0x6d5a38));
  each('bunker', (s, w, d, x, z) => {
    b.b(x, 0.95, z, w, 1.9, d, STONE).b(x, 2.08, z, w + 0.24, 0.44, d + 0.24, STONE2);
    // 총안과 철문
    for (const k of [-1, 1]) b.b(x + k * (w / 2), 1.35, z, 0.05, 0.26, d - 1.1, 0x14161a).b(x, 1.35, z + k * (d / 2), w - 1.4, 0.26, 0.05, 0x14161a).b(x + k * 1.2, 3.4, z + k * 0.7, 0.06, 2.3, 0.06, IRON);
    b.b(x, 4.45, z, 2.6, 0.04, 0.04, IRON, 0, 0.5);
    void s;
  });
  // 진영마다 담에 건 깃발과 바닥의 발판. 어느 쪽이 우리 자리인지 한눈에 보인다.
  for (const t of [0, 1] as const) {
    const side = t ? 1 : -1;
    for (const z of [-6, 0, 6]) b.b(side * (HALF - 0.05), 1.95, z, 0.05, 1.5, 1, TEAM_HEX[t]).b(side * (HALF - 0.09), 1.95, z, 0.05, 0.22, 1, 0xf2ead8);
    for (const p of SPAWNS[t]) for (let i = -3; i <= 3; i++) b.b(p.x + i * 0.32, 0.03, p.z, 0.26, 0.05, 1.7, i % 2 ? PLANK : PLANK2, 0, rng() * 0.06 - 0.03);
  }
  for (let i = 0; i < 26; i++) {
    const [x, z] = [(rng() * 2 - 1) * (HALF - 2), (rng() * 2 - 1) * (HALF - 2)];
    b.b(x, 0.02, z, 0.3 + rng() * 0.9, 0.05, 0.18, rng() < 0.5 ? PLANK2 : EARTH, 0, rng() * 3);
  }
  // 담 너머로 보이는 무너진 굴뚝과 망루
  for (const [x, z, h] of [[-26, -30, 11], [31, -24, 8], [24, 33, 12], [-34, 22, 9]] as const) b.b(x, h / 2, z, 2.4, h, 2.4, STONE2).b(x + 0.4, h + 0.5, z, 1.3, 1.4, 2.2, STONE).b(x + 3.4, h * 0.3, z + 1, 5.2, h * 0.6, 4, STONE2);
  return b.build();
}
/** 모래주머니의 자리: 반 개씩 어긋나게 쌓는다 */
function bagSpots(): THREE.Matrix4[] {
  const rng = mulberry32(0x5b1);
  const out: THREE.Matrix4[] = [];
  const lay = (x0: number, z0: number, x1: number, z1: number, y0: number, rows: number, depth: number): void => {
    const along = x1 - x0 > z1 - z0;
    const long = along ? x1 - x0 : z1 - z0;
    const wide = along ? z1 - z0 : x1 - x0;
    const n = Math.floor(long / BAG.w);
    for (let r = 0; r < rows; r++) for (let q = 0; q < depth; q++) for (let i = 0; i < n - (r % 2); i++) {
      const a = (long - n * BAG.w) / 2 + BAG.w * (i + 0.5 + (r % 2) / 2);
      const c = depth > 1 ? BAG.d / 2 + q * (wide - BAG.d) / (depth - 1) : wide / 2;
      dummy.position.set(along ? x0 + a : x0 + c, y0 + BAG.h * (r + 0.5), along ? z0 + c : z0 + a);
      dummy.rotation.set(0, (along ? 0 : Math.PI / 2) + (rng() - 0.5) * 0.24, 0);
      dummy.scale.setScalar(0.96 + rng() * 0.12);
      dummy.updateMatrix();
      out.push(dummy.matrix.clone());
    }
  };
  each('bags', (s) => lay(s.x0, s.z0, s.x1, s.z1, 0, 5, 2));
  each('trench', (s) => lay(s.x0, s.z0, s.x1, s.z1, 2.12, 1, 1));
  return out;
}
/** 짓밟힌 흙바닥. 스폰에서 벙커로 난 길이 밝다. */
const mud = (): THREE.CanvasTexture => canvasTexture(512, 512, (c) => {
  const rng = mulberry32(0x91c);
  c.fillStyle = '#86694a';
  c.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 420; i++) {
    c.fillStyle = `rgba(${rng() < 0.5 ? '58,42,28' : '176,146,104'},${0.05 + rng() * 0.1})`;
    c.beginPath();
    c.ellipse(rng() * 512, rng() * 512, 6 + rng() * 46, 4 + rng() * 20, rng() * 3, 0, 7);
    c.fill();
  }
  c.strokeStyle = 'rgba(190,160,118,.16)';
  c.lineWidth = 34;
  for (const s of [-1, 1]) for (const k of [-1, 1]) {
    c.beginPath();
    c.moveTo(256 + s * 220, 256 + k * 56);
    c.quadraticCurveTo(256 + s * 120, 256 + k * 190, 256, 256 + k * 90);
    c.stroke();
  }
});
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
  private readonly teams = GARBS.map((g) => new Figures(2, g, 0x1a1c20)) as [Figures, Figures];
  private readonly tags = new Map<string, { key: string; sprite: THREE.Sprite }>();
  private readonly gun: THREE.Mesh;
  private readonly time = { value: 0 };
  private kick = 0;
  private sway = 0;

  constructor(private readonly canvas: HTMLCanvasElement, team: TeamNo, private readonly mobile: boolean) {
    const r = (this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' }));
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = LIGHT.exposure;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    setAir(LIGHT);

    const { scene } = this;
    scene.fog = new THREE.Fog(0xffffff);
    scene.add(makeSky(this.time), this.fx.group, ...this.teams.map((t) => t.group));
    const sun = new THREE.DirectionalLight(LIGHT.sun.color, LIGHT.sun.power);
    sun.position.copy(SUN).multiplyScalar(60);
    sun.castShadow = true;
    sun.shadow.mapSize.setScalar(mobile ? 1024 : 2048);
    Object.assign(sun.shadow.camera, { left: -27, right: 27, top: 27, bottom: -27, near: 5, far: 130 });
    sun.shadow.bias = -0.0008;
    sun.shadow.normalBias = 0.05;
    sun.shadow.intensity = 0.85;
    const fill = new THREE.DirectionalLight(LIGHT.fill.color, LIGHT.fill.power);
    fill.position.set(-0.7, 0.45, 0.6);
    scene.add(sun, fill, new THREE.HemisphereLight(LIGHT.sky.top, LIGHT.sky.ground, LIGHT.sky.power), new THREE.AmbientLight(LIGHT.ambient.color, LIGHT.ambient.power));

    const wood = new THREE.MeshLambertMaterial({ vertexColors: true });
    addSurface(wood, false, !mobile);
    const dirt = new THREE.MeshStandardMaterial({ map: mud(), roughness: 0.95 });
    addSurface(dirt, true, !mobile);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(HALF * 2 + 2, HALF * 2 + 2).rotateX(-Math.PI / 2), dirt);
    const yard = new THREE.Mesh(yardGeo(), wood);
    yard.castShadow = true;
    const spots = bagSpots();
    const bag = bagGeo();
    const bags = new THREE.InstancedMesh(bag.geo, new THREE.MeshLambertMaterial({ vertexColors: true }), spots.length);
    spots.forEach((m, i) => bags.setMatrixAt(i, m));
    shadowRange(bags, bag.main, bag.shadow, bag.main);
    const boxes = ARENA.filter((b) => b.prop === 'crate');
    const crates = new THREE.InstancedMesh(crateGeo(), wood, boxes.length);
    boxes.forEach((b, i) => {
      dummy.position.set((b.x0 + b.x1) / 2, 0, (b.z0 + b.z1) / 2);
      dummy.rotation.set(0, (i % 4) * (Math.PI / 2), 0);
      dummy.scale.setScalar(b.y1 / 1.02);
      dummy.updateMatrix();
      crates.setMatrixAt(i, dummy.matrix);
    });
    bags.castShadow = crates.castShadow = true;
    for (const m of [ground, yard, bags, crates]) {
      m.receiveShadow = true;
      scene.add(m);
    }
    this.gun = gunMesh(team);
    this.camera.add(this.gun);
    this.camera.rotation.order = 'YXZ';
    scene.add(this.camera);
  }

  /** 총구의 자리. 궤적이 눈이 아니라 총에서 나간다. */
  private get tip(): THREE.Vector3 {
    return this.gun.localToWorld(muzzle.set(0, 0.01, -0.84));
  }
  /** 내가 쏜 한 발 */
  shoot(s: Shot): void {
    this.kick = 1;
    const p = this.tip;
    this.fx.muzzle(p, 0.42, 9);
    this.fx.tracerLine(p, s.at, 0xffe0a0);
    this.land(s);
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
  down(x: number, z: number): void {
    for (let i = 0; i < 6; i++) this.fx.emit({ x, y: 0.3, z, vx: Math.sin(i) * 1.4, vy: 0.5, vz: Math.cos(i) * 1.4, life: 0.8, size: 0.4, grow: 1.4, color: 0xb99765, alpha: 0.4, drag: 3 });
  }

  resize(): void {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    if (!w || !h) return;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, this.mobile ? 1.5 : 2));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.fov = fitFov(FOV, w / h);
    this.camera.updateProjectionMatrix();
  }
  /** eye: 눈의 자리와 방향. fall: 쓰러진 정도. pace: 걷는 빠르기 0..1. foe: 상대 팀. */
  draw(dt: number, eye: Pose & { fall: number; pace: number }, others: readonly Seen[], mine: TeamNo): void {
    this.time.value += dt;
    this.kick = Math.max(0, this.kick - dt * 9);
    this.sway += dt * 9 * eye.pace;
    const { camera, gun, teams } = this;
    camera.position.set(eye.x, EYE - eye.fall * 1.15 + Math.sin(this.sway * 2) * 0.02 * eye.pace, eye.z);
    camera.rotation.set(eye.pitch + this.kick * 0.012, eye.yaw, eye.fall * 0.9);
    gun.visible = eye.fall < 0.2;
    gun.position.set(0.2 + Math.sin(this.sway) * 0.012 * eye.pace, -0.2 - eye.fall - Math.abs(Math.cos(this.sway)) * 0.012 * eye.pace, -0.5 + this.kick * 0.055);
    gun.rotation.set(this.kick * 0.05, 0.035, 0);
    camera.updateMatrixWorld(true);

    for (const t of teams) t.begin();
    for (const p of others) {
      teams[p.team].put({ x: p.x, y: 0, z: p.z, yaw: p.yaw, aim: p.pitch, stride: p.stride, fall: p.fall });
      this.tag(p, p.team !== mine);
    }
    for (const t of teams) t.end();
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
    sprite.position.set(p.x, 2.08 + 0.12 * k, p.z);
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
