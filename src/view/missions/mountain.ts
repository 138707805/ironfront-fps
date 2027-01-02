import * as THREE from 'three';
import { clamp, lerp, noise2, smooth, yawTo, type Vec3 } from '../../core/math';
import { GARAGE, GETAWAY } from '../../core/getaway';
import { WAY, type Guideway } from '../../core/guideway';
import { DOOR, MOUNT, type MountainOp, type MountainStealth, type MountainTel } from '../../core/mountain';
import { massif, SITE, TOWER, trail, type Massif, type Sheet } from '../../core/mountmap';
import { NESTS, nests } from '../../core/offzone';
import { AIR, HAZE_GLSL } from '../atmosphere';
import { GeoBuilder, NOISE_GLSL } from '../build';
import { Nests } from '../nests';
import { chuteGeo, Discs, Fleet } from '../planes';
import { beamMaterial, glow } from '../searchlights';
import { eyeZ, RampCabin } from './cabin';
import { CarView, muzzleOf } from './getaway';
import { StealthView, TelView } from './infil';
import { RaidView } from './raid';

/** 착지할 때부터 캐노피가 주저앉아 접히기까지(초) */
const FOLD = 2.4;
const DUST = new THREE.Color(0x7d6a4c);
const TURF = new THREE.Color(0x56603a);
const CLIFF = new THREE.Color(0x6f6a66);
const SCREE = new THREE.Color(0x8b867e);
const SNOW = new THREE.Color(0xc9d2de);

/* ---------- 땅 ---------- */
/** 높이표를 그물로. 안쪽과 먼 산을 한 장으로 합쳐 한 번에 그린다. */
function terrainGeo(m: Massif): THREE.BufferGeometry {
  const [pos, col, idx]: [number[], number[], number[]] = [[], [], []];
  const c = new THREE.Color();
  const lay = (s: Sheet, hole: Sheet | null): void => {
    const base = pos.length / 3;
    const reach = Math.max(1, Math.round(6 / s.cell));
    const at = (i: number, j: number): number => s.y[clamp(j, 0, s.nz - 1) * s.nx + clamp(i, 0, s.nx - 1)]!;
    for (let j = 0; j < s.nz; j++) for (let i = 0; i < s.nx; i++) {
      const [x, y, z] = [i * s.cell - s.hx, at(i, j), j * s.cell - s.hz];
      pos.push(x, y, z);
      const slope = Math.hypot(at(i + 1, j) - at(i - 1, j), at(i, j + 1) - at(i, j - 1)) / (2 * s.cell);
      // 길은 밟혀 흙이 드러나고, 가파르면 바위, 높으면 너덜과 잔설이다
      const n = noise2(x * 0.11 + 7, z * 0.11);
      c.copy(TURF).lerp(SCREE, smooth(16, 52, y + n * 16));
      if (!hole) c.lerp(DUST, 1 - smooth(-0.4, 1.8, trail(x, z).gap - n * 0.8));
      // 막힌 벼랑은 드러난 바위, 걸을 수 있는 비탈은 풀빛이 남는다
      c.lerp(CLIFF, hole ? smooth(0.6, 0.95, slope) : m.steep(x, z) ? 1 : smooth(0.6, 0.95, slope) * 0.3).lerp(SNOW, smooth(96, 170, y + n * 40) * (1 - smooth(0.7, 1.3, slope)));
      // 둘레보다 낮은 골은 어둡다
      const round = (at(i + reach, j) + at(i - reach, j) + at(i, j + reach) + at(i, j - reach)) / 4;
      const k = clamp(1 - ((round - y) / (reach * s.cell)) * 0.55, 0.5, 1.15) * (0.9 + n * 0.2);
      col.push(c.r * k, c.g * k, c.b * k);
    }
    for (let j = 0; j < s.nz - 1; j++) for (let i = 0; i < s.nx - 1; i++) {
      const [x, z] = [(i + 0.5) * s.cell - s.hx, (j + 0.5) * s.cell - s.hz];
      if (hole && Math.abs(x) < hole.hx && Math.abs(z) < hole.hz) continue;
      const a = base + j * s.nx + i;
      idx.push(a, a + s.nx, a + 1, a + 1, a + s.nx, a + s.nx + 1);
    }
  };
  lay(m.near, null);
  lay(m.far, m.near);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
/** 바위의 결: 벼랑에는 비스듬한 지층, 완만한 땅에는 자갈 얼룩 */
function strata(m: THREE.Material): void {
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec4 vRk;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvRk = vec4(position, objectNormal.y);');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec4 vRk;\n${NOISE_GLSL}`).replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
      float rNear = 1.0 - smoothstep(0.02, 0.16, fwidth(vRk.x) + fwidth(vRk.z));
      float rBig = sNoise(vRk.xz * 0.21);
      float rMid = sNoise(vRk.xz * 1.3 + rBig * 3.0);
      float rFine = mix(0.5, sNoise(vRk.xz * 7.0 + vRk.y * 3.0) * 0.6 + sNoise(vRk.xz * 19.0) * 0.4, rNear);
      float rBand = sNoise(vec2(vRk.y * 1.5 + rBig * 5.0, (vRk.x + vRk.z) * 0.13));
      float rCliff = 1.0 - smoothstep(0.66, 0.84, vRk.w);
      diffuseColor.rgb *= mix(0.62 + rMid * 0.34 + rFine * 0.42, 0.52 + rBand * 0.5 + rFine * 0.42, rCliff);`);
  };
}
let ground: THREE.Mesh | null = null;
/** 두 작전이 함께 쓰는 산. 처음 한 번만 만든다. */
function terrain(): THREE.Mesh {
  if (ground) return ground;
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  strata(mat);
  ground = new THREE.Mesh(terrainGeo(massif()), mat);
  ground.receiveShadow = true;
  ground.matrixAutoUpdate = false;
  return ground;
}

/** 땅에 눕힌 꺾쇠. −z가 앞이다. */
function chevronGeo(): THREE.BufferGeometry {
  const s = new THREE.Shape([[0, 0.42], [0.46, -0.08], [0.46, -0.34], [0, 0.14], [-0.46, -0.34], [-0.46, -0.08]].map(([x, y]) => new THREE.Vector2(x, y)));
  return new THREE.ShapeGeometry(s).rotateX(-Math.PI / 2);
}
const DUMMY = new THREE.Object3D();

/* ---------- 안개 ---------- */
/** 계곡에 고인 안개의 높이들과, 강하 때 뚫고 내려오는 낮은 구름 */
const BANKS = [8, 10.5, 13.5, 17, 21.5, 27, 286, 306] as const;
const VALLEY = 6;
const HALF = 360;
/** 겹겹이 깔린 안개. 땅에 닿는 가장자리와 눈앞에서는 옅어져 종이처럼 잘려 보이지 않는다. */
class Mist {
  readonly mesh: THREE.InstancedMesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  constructor(time: { value: number }) {
    const { height } = massif();
    const g = new THREE.PlaneGeometry(HALF * 2, HALF * 2, 60, 60).rotateX(-Math.PI / 2);
    const p = g.getAttribute('position');
    g.setAttribute('aLand', new THREE.Float32BufferAttribute(Array.from({ length: p.count }, (_, i) => height(p.getX(i), p.getZ(i))), 1));
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { uTime: time, uAir: AIR, uK: { value: 1 } },
      vertexShader: 'attribute float aLand; varying vec3 vW; varying float vH; varying vec2 vU; void main() { vec4 w = instanceMatrix * vec4(position, 1.0); vW = w.xyz; vU = position.xz; vH = w.y > 100.0 ? 20.0 : w.y - aLand; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: /* glsl */ `
        ${HAZE_GLSL}${NOISE_GLSL}
        uniform float uTime, uK; varying vec3 vW; varying float vH; varying vec2 vU;
        void main() {
          vec3 ray = vW - cameraPosition;
          float cloud = step(100.0, vW.y);
          vec2 q = vU * mix(0.021, 0.013, cloud) + vec2(uTime * 0.011, uTime * 0.004) + vW.y * 0.37;
          float n = sNoise(q) * 0.55 + sNoise(q * 2.7 + 5.0) * 0.3 + sNoise(q * 6.1 - uTime * 0.02) * 0.15;
          float a = smoothstep(mix(0.16, 0.42, cloud), 0.76, n) * smoothstep(0.0, 5.0, vH);
          a *= mix((1.0 - smoothstep(8.0, 38.0, vW.y)) * uK, 0.95, cloud);
          a *= smoothstep(mix(2.0, 8.0, cloud), mix(26.0, 60.0, cloud), length(ray)) * (1.0 - smoothstep(${(HALF * 0.7).toFixed(1)}, ${(HALF * 0.97).toFixed(1)}, length(vU)));
          gl_FragColor = vec4(hazeColor(normalize(ray)) * 1.3 + vec3(0.33, 0.41, 0.51) * (0.5 + n), a * 0.9);
        }`,
    });
    this.mesh = new THREE.InstancedMesh(g, mat, BANKS.length);
    BANKS.forEach((y, i) => this.mesh.setMatrixAt(i, new THREE.Matrix4().makeScale(y > 100 ? 2 : 1, 1, y > 100 ? 2 : 1).setPosition(0, y, 0)));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }
  /** k: 짙기 0..1, high: 하늘에 있어 구름층이 보이는지 */
  update(k: number, high: boolean): void {
    this.mesh.material.uniforms.uK!.value = k;
    this.mesh.count = high ? BANKS.length : VALLEY;
  }
}
/** 낮은 구름 속의 짙기 0..1 */
export const cloudAt = (y: number): number => smooth(262, 284, y) * (1 - smooth(304, 330, y));

/* ---------- 헬기 ---------- */
/** 기수가 -z, 원점은 땅에 닿은 썰매 사이. 옆문은 열려 있어 안에서도 밖이 보인다. */
function heloGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(false, 0.25);
  const [H, D, S, F] = [0x3c4a50, 0x20282c, 0x3f7fd0, 0x59646a];
  b.b(0, 0.6, 0.1, 2.3, 0.16, 4.9, D).b(0, 2.5, 0.1, 2.24, 0.18, 4.7, H).b(0, 1.55, 2.4, 2.2, 1.9, 0.14, H).b(0, 0.72, 0.1, 2.0, 0.04, 4.5, F);
  // 앞: 조종석과 창
  b.b(0, 1.2, -3.1, 2.1, 1.1, 1.7, H).b(0, 0.95, -4.15, 1.6, 0.7, 0.8, H, 0.25).b(0, 2.02, -3.05, 1.9, 0.72, 1.5, 0x182229).b(0, 2.36, -2.9, 2.0, 0.1, 1.6, H).b(0, 1.55, -2.2, 2.1, 1.8, 0.08, D);
  for (const s of [-1, 1]) {
    b.b(s * 1.08, 1.55, -2.1, 0.14, 1.9, 0.5, H).b(s * 1.08, 1.55, 2.05, 0.14, 1.9, 0.8, H).b(s * 1.14, 1.9, 2.05, 0.05, 0.3, 0.7, S).b(s * 1.13, 1.4, -3.1, 0.05, 0.26, 1.5, S);
    // 뒤로 밀어 연 문
    b.b(s * 1.22, 1.55, 3.1, 0.06, 1.7, 1.7, H);
    b.limb(s * 1.15, 0.12, -2.4, s * 1.15, 0.12, 2.4, 0.07, 0.07, D, 6).limb(s * 1.15, 0.12, -2.4, s * 1.15, 0.36, -2.9, 0.07, 0.05, D, 6);
    for (const z of [-1.4, 1.4]) b.limb(s * 1.15, 0.12, z, s * 0.8, 0.6, z, 0.05, 0.05, D, 6, 0);
    b.b(s * 0.02, 1.02, 1.7 + s * 0.02, 1.9, 0.07, 0.5, 0x6d5a3a);
  }
  // 엔진과 축, 꼬리
  b.b(0, 2.95, 0.5, 1.4, 0.74, 3, H).tube(0, 2.95, 2.1, 0.3, 0.6, D, 10).cyl({ x: 0, y: 3.45, z: 0, r0: 0.11, r1: 0.16, h: 0.6, c: D, seg: 8 });
  b.limb(0, 2.1, 2.3, 0, 2.55, 8.2, 0.62, 0.22, H, 10).b(0, 3.3, 8.4, 0.12, 1.8, 0.95, H, 0.35).b(0, 2.6, 7.5, 2.7, 0.08, 0.6, H);
  return b.build();
}
const ROTOR = { r: 6.4, y: 3.75, tail: { x: 0.24, y: 3.7, z: 8.6, k: 0.19 } } as const;
class Helo {
  readonly group = new THREE.Group();
  private readonly body = new THREE.Mesh(heloGeo(), new THREE.MeshLambertMaterial({ vertexColors: true, emissive: 0x0b0e12 }));
  private readonly blades: THREE.InstancedMesh;
  private readonly blur: THREE.InstancedMesh;
  private readonly lights: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  private readonly m = new THREE.Matrix4();
  private readonly tail = new THREE.Matrix4().makeRotationZ(Math.PI / 2).scale(new THREE.Vector3().setScalar(ROTOR.tail.k)).setPosition(ROTOR.tail.x, ROTOR.tail.y, ROTOR.tail.z);

  constructor() {
    this.body.castShadow = true;
    const b = new GeoBuilder();
    for (let i = 0; i < 4; i++) b.b(Math.cos(i * 1.5708) * ROTOR.r * 0.52, 0, -Math.sin(i * 1.5708) * ROTOR.r * 0.52, ROTOR.r * 0.94, 0.05, 0.3, 0x1b2125, 0, i * 1.5708);
    this.blades = new THREE.InstancedMesh(b.build(), new THREE.MeshLambertMaterial({ vertexColors: true }), 2);
    this.blur = new THREE.InstancedMesh(new THREE.RingGeometry(ROTOR.r * 0.12, ROTOR.r, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x8fa3b4, transparent: true, opacity: 0.09, side: THREE.DoubleSide, depthWrite: false }), 2);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1.3, 1.1, -0.4, 1.3, 1.1, -0.4, 0, 2.4, 8.9, 0, 0.6, -3.9], 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute([1, 0.1, 0.06, 0.1, 1, 0.3, 1, 1, 1, 1, 0.92, 0.75], 3));
    this.lights = new THREE.Points(g, new THREE.PointsMaterial({ map: glow(), size: 1.6, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false }));
    this.group.rotation.order = 'YXZ';
    this.group.add(this.body, this.blades, this.blur, this.lights);
    for (const o of [this.blades, this.blur]) o.frustumCulled = false;
  }
  update(m: MountainOp, time: number): void {
    this.group.visible = m.helo !== 'none';
    if (!this.group.visible) return;
    const p = m.bird;
    this.group.position.set(p.x, p.y, p.z);
    this.group.rotation.set(p.pitch, p.yaw, p.bank);
    const spin = (o: THREE.InstancedMesh, k: number): void => {
      o.setMatrixAt(0, this.m.makeRotationY(time * 34 * k).setPosition(0, ROTOR.y, 0));
      o.setMatrixAt(1, new THREE.Matrix4().makeRotationY(time * 61 * k).premultiply(this.tail));
      o.instanceMatrix.needsUpdate = true;
    };
    spin(this.blades, 1);
    spin(this.blur, 0);
    this.lights.material.opacity = 0.65 + 0.35 * Math.sin(time * 9);
  }
}

/* ---------- 머리 위의 낙하산 ---------- */
/** 눈앞 위쪽에 걸리는 캐노피 자락과 줄. 카메라에 붙어 바람에 흔들린다. */
function overheadGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const N = 9;
  const edge = (i: number): [number, number] => {
    const k = (i / N) * 2 - 1;
    return [k * 1.9, 0.94 - 0.24 * k * k];
  };
  for (let i = 0; i < N; i++) {
    const [[ax, ay], [bx, by]] = [edge(i), edge(i + 1)];
    // 폭마다 가장자리가 처진다
    const shape = new THREE.Shape([new THREE.Vector2(ax, ay), ...[0.25, 0.5, 0.75].map((t) => new THREE.Vector2(lerp(ax, bx, t), lerp(ay, by, t) + Math.sin(t * Math.PI) * 0.07)), new THREE.Vector2(bx, by), new THREE.Vector2(bx * 1.08, by + 0.8), new THREE.Vector2(ax * 1.08, ay + 0.8)]);
    b.geo(new THREE.ShapeGeometry(shape), new THREE.Matrix4(), i % 2 ? 0x2c3b4c : 0x223040);
  }
  for (let i = 0; i <= N; i++) {
    const [x, y] = edge(i);
    const s = i <= N / 2 ? -1 : 1;
    b.limb(x, y, 0, s * 1.02, 0.16, 0.42, 0.004, 0.005, 0x9aa4ad, 4, 0);
  }
  for (const s of [-1, 1]) b.limb(s * 1.02, 0.16, 0.42, s * 0.9, -1.5, 0.75, 0.01, 0.014, 0x39463a, 6, 0);
  return b.build();
}

const UP = new THREE.Vector3(0, 1, 0);
const additive = { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false } as const;
/** 산악 작전의 화면. 산과 안개, 낙하산, 헬기는 함께 쓰고 표적만 작전마다 다르다. */
export class MountainView {
  readonly group = new THREE.Group();
  private readonly time = { value: 0 };
  private readonly ground = terrain();
  private readonly mist = new Mist(this.time);
  private readonly helo = new Helo();
  private readonly chute = new THREE.Mesh(chuteGeo(), new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, color: 0x8ea5ba, emissive: 0x10151c }));
  private readonly over = new THREE.Mesh(overheadGeo(), new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, fog: false, depthTest: false, transparent: true }));
  /** 내려앉을 자리와 탈 자리를 알리는 고리와 빛기둥 */
  private readonly ring: THREE.Mesh;
  private readonly column: THREE.Mesh;
  private readonly beam: THREE.InstancedMesh;
  private readonly pool: THREE.Mesh;
  private readonly bulb = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow(), color: 0xe6f0ff, ...additive }));
  /** 방금 뛰어내린 수송기. 은밀 강하라 한 대뿐이다. */
  private readonly discs = new Discs(4);
  private readonly plane = new Fleet('transport', 1, this.discs);
  /** 구역을 벗어난 낙하산을 노리는 땅의 총좌 */
  private readonly nests = new Nests(NESTS.length);
  private readonly cabin = new RampCabin();
  private readonly car = new CarView(GETAWAY.foes);
  /** 늘린 임무의 시설과 표식, 헬기의 교전 */
  private readonly raid = new RaidView();
  /** 다음 굽이로 이끄는 바닥의 화살표 */
  private readonly marks = new THREE.InstancedMesh(chevronGeo(), new THREE.MeshBasicMaterial({ color: 0x5dffa0, transparent: true, opacity: 0.62, depthWrite: false, side: THREE.DoubleSide }), WAY.marks);
  /** 기다리는 차를 알리는 고리 */
  private readonly spot: THREE.Mesh;
  /** 멀어지는 수송기의 타는 엔진. 성하면 null. */
  wake: Vec3 | null = null;
  /** 수송기가 나아가는 쪽 */
  private course = 0;
  private readonly left = new THREE.Vector3();
  private jumped: MountainOp | null = null;
  readonly stealth: StealthView | null;
  readonly tel: TelView | null;
  private readonly q = new THREE.Quaternion();
  private readonly dir = new THREE.Vector3();
  private readonly from = new THREE.Vector3(TOWER.x, massif().height(TOWER.x, TOWER.z) + TOWER.h + 1.5, TOWER.z);

  constructor(op: 'stealth' | 'tel') {
    this.stealth = op === 'stealth' ? new StealthView({ x: SITE.depot.x + 2, z: SITE.depot.z }) : null;
    this.tel = op === 'tel' ? new TelView(130) : null;
    this.stealth?.group.position.setY(SITE.depot.y);
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.93, 1, 64).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x6dffa8, opacity: 0.4, side: THREE.DoubleSide, ...additive }));
    this.spot = new THREE.Mesh(this.ring.geometry, this.ring.material);
    this.column = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 40, 1, true).translate(0, 0.5, 0), new THREE.ShaderMaterial({
      ...additive, side: THREE.DoubleSide,
      vertexShader: 'varying float vY; varying vec3 vN; varying vec3 vE; void main() { vY = position.y; vec4 p = modelViewMatrix * vec4(position, 1.0); vN = normalMatrix * normal; vE = p.xyz; gl_Position = projectionMatrix * p; }',
      // 비껴 보이는 가장자리에서는 스러지고, 안에 서면 눈앞을 가리지 않게 사라진다
      fragmentShader: 'varying float vY; varying vec3 vN; varying vec3 vE; void main() { gl_FragColor = vec4(vec3(0.3, 1.0, 0.6) * pow(1.0 - vY, 2.2) * 0.3 * pow(abs(dot(normalize(vN), normalize(vE))), 1.6) * smoothstep(9.0, 26.0, length(vE)), 1.0); }',
    }));
    this.beam = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.12, 0.012, 1, 24, 1, true).translate(0, 0.5, 0), beamMaterial(), 1);
    this.beam.setColorAt(0, new THREE.Color(0xdce9ff));
    this.beam.frustumCulled = false;
    this.beam.renderOrder = 5;
    // 비친 자리: 땅의 굴곡을 따라 눕는 둥근 빛
    const pool = new THREE.RingGeometry(0.01, 1, 20, 5).rotateX(-Math.PI / 2);
    const p = pool.getAttribute('position');
    pool.userData.base = Float32Array.from(p.array);
    pool.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: p.count }, (_, i) => (1 - smooth(0.35, 1, Math.hypot(p.getX(i), p.getZ(i)))) * 0.34).flatMap((k) => [k * 0.86, k * 0.93, k]), 3));
    this.pool = new THREE.Mesh(pool, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, ...additive }));
    this.pool.frustumCulled = false;
    this.bulb.position.copy(this.from);
    this.bulb.scale.setScalar(2.4);
    this.chute.rotation.order = 'YXZ';
    this.over.frustumCulled = false;
    this.over.renderOrder = 9;
    this.group.add(this.ground, this.mist.mesh, this.helo.group, this.chute, this.over, this.ring, this.column, this.beam, this.pool, this.bulb, this.plane.mesh, this.discs.mesh, this.nests.mesh, this.cabin.group, this.car.group, this.raid.group, this.spot, this.marks);
    this.marks.frustumCulled = false;
    this.marks.visible = false;
    for (const v of [this.stealth, this.tel]) if (v) this.group.add(v.group);
  }

  /** thick: 계곡 안개의 짙기, rise: 내려선 뒤 지난 시간 */
  update(m: MountainOp, camera: THREE.PerspectiveCamera, eye: { yaw: number; pitch: number }, rise: number, thick: number, dt: number, time: number): void {
    this.time.value = time;
    // 두 작전의 화면이 한 산을 나눠 쓴다. 지금 화면이 데려온다.
    if (this.ground.parent !== this.group) this.group.add(this.ground);
    const drop = m.phase === 'drop';
    this.mist.update(thick, drop);
    this.helo.update(m, time);
    this.leave(m, time);
    this.nests.update(drop && m.halo ? nests() : [], m);
    this.cabin.group.visible = m.cabin;
    if (m.cabin) this.cabin.update(m.halo!, m, this.course + Math.PI, dt);
    // 차는 길섶에서 기다리다가, 타고 나면 산을 빠져나간다
    this.car.group.visible = !!m.wheels && !drop && m.phase !== 'failed' && !(m.aboard && !m.riding);
    if (this.car.group.visible) this.car.update(m.wheels!, m.riding ? eye : null, dt, time);
    this.canopy(m, camera, rise, time);
    this.marker(m, time);
    this.search(m);
    this.raid.marked = m.watch.guards.map((g) => g.who);
    this.raid.update(m, camera, eye, dt, time);
    if (this.stealth) this.plant(m as MountainStealth, time);
    if (this.tel) this.launcher(m as MountainTel, camera, eye, dt, time);
  }
  /** 걸어갈 길을 땅에 비춘다. 물결치듯 앞으로 흐른다. */
  guide(r: Guideway, me: Vec3, time: number): void {
    const { height } = massif();
    const all = r.path.length && !r.arrived ? r.marks(me) : [];
    this.marks.visible = !!all.length;
    this.marks.count = all.length;
    all.forEach((p, i) => {
      const y = height(p.x, p.z);
      const k = 0.72 + 0.28 * Math.max(0, Math.sin(time * 5 - i * 0.7));
      DUMMY.position.set(p.x, y + 0.16, p.z);
      DUMMY.rotation.set(-Math.atan2(y - height(p.x + p.dx, p.z + p.dz), 1), Math.atan2(-p.dx, -p.dz), 0, 'YXZ');
      DUMMY.scale.setScalar(k);
      DUMMY.updateMatrix();
      this.marks.setMatrixAt(i, DUMMY.matrix);
    });
    this.marks.instanceMatrix.needsUpdate = true;
  }
  /** 기내에서 내 눈의 자리 */
  eye(m: MountainOp): THREE.Vector3 {
    this.cabin.group.position.set(m.x, m.y, m.z);
    this.cabin.group.updateMatrixWorld();
    return this.cabin.indoors(0, 1.62, eyeZ(m.halo!));
  }
  /** 차에서 쏘는 총구. 쏠 때마다 총이 튄다. */
  muzzle(m: MountainOp, aim: { yaw: number; pitch: number }): THREE.Vector3 {
    this.car.kick = 1;
    return muzzleOf(m.wheels!.pose, aim);
  }
  /** 헬기의 문가에서 쏘는 총구 */
  doorMuzzle(eye: Vec3, aim: { yaw: number; pitch: number }): Vec3 {
    return this.raid.muzzle(eye, aim);
  }
  /** 내 기체 말고 하늘에 그린 수송기의 수. 은밀 단독 강하라 늘 0이다. */
  get escort(): number {
    return Math.max(0, this.plane.mesh.count - 1);
  }
  /** 수송기는 뛰어내린 자리에서 앞으로 멀어진다 */
  private leave(m: MountainOp, time: number): void {
    this.discs.begin();
    this.plane.begin();
    this.wake = null;
    if (m.cabin) {
      this.course = yawTo(m.vx, m.vz);
    } else if (this.jumped !== m) {
      this.jumped = m;
      this.left.set(m.x, m.y + (m.halo ? 1.4 : 5), m.z);
    }
    if (m.phase === 'drop' && !m.cabin && m.t < (m.halo ? 16 : 10)) {
      const yaw = m.halo ? this.course : yawTo(m.lz.x - this.left.x, m.lz.z - this.left.z);
      // 처음에는 몸도 기체의 빠르기를 지니고 있어 천천히 멀어진다
      const d = 15 + (62 * m.t * m.t) / (m.t + 2);
      // 엔진 하나가 멎은 기체는 왼쪽으로 기운 채 처지며 불꼬리를 끈다
      const lame = !!m.halo?.hit.hit;
      const at = { x: this.left.x - Math.sin(yaw) * d, y: this.left.y + m.t * (lame ? -1.6 : 2), z: this.left.z - Math.cos(yaw) * d };
      this.plane.put({ ...at, yaw, pitch: lame ? -0.04 : 0.05, bank: lame ? 0.2 : 0 }, time * 21, 1, lame ? 0 : -1);
      if (lame) this.wake = { x: at.x - Math.cos(yaw) * 6.4, y: at.y + 0.4, z: at.z + Math.sin(yaw) * 6.4 };
    }
    this.plane.end();
    this.discs.end();
  }
  private canopy(m: MountainOp, camera: THREE.PerspectiveCamera, rise: number, time: number): void {
    const drop = m.phase === 'drop';
    const flat = smooth(0, FOLD, rise);
    // 강하 중에는 눈앞의 자락이 낙하산을 대신한다
    this.chute.visible = !drop && m.error >= 0 && rise < 45;
    const sway = (1 - flat) * 0.06;
    // 내려앉으면 등 뒤로 넘어가 접힌다. 줄이 눈앞을 가리지 않는다.
    const { lz } = m;
    const back = 5 / Math.hypot(lz.x - m.x, lz.z - m.z);
    this.chute.position.set(m.x - (lz.x - m.x) * back, m.y - flat * 0.04, m.z - (lz.z - m.z) * back);
    this.chute.rotation.set(Math.sin(time * 0.8) * sway, 0, Math.cos(time * 0.7) * sway);
    this.chute.scale.set(1 - flat * 0.35, 1 - flat * 0.95, 1 - flat * 0.45);
    // 눈앞의 자락은 화면 비율에 맞춰 늘 위쪽 가장자리에 걸린다
    // 찢긴 천은 반쯤만 걸려 미친 듯이 펄럭인다
    const wild = drop ? m.halo?.wild ?? 0 : 0;
    const cloth = Math.max(m.canopy, wild * 0.62);
    this.over.visible = drop && cloth > 0.02;
    if (!this.over.visible) return;
    const h = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * 1.6;
    const pull = clamp((m.vx * Math.cos(camera.rotation.y) - m.vz * Math.sin(camera.rotation.y)) * 0.008, -0.12, 0.12);
    const drag = m.braking ? 0.05 : 0;
    this.over.scale.set((h * camera.aspect) / 1.72, h / 1.1, 1);
    this.over.position.set(Math.sin(time * 0.9) * 0.03 - pull, (1 - cloth) * 0.9 - drag * h + Math.sin(time * 1.3) * 0.012 + Math.sin(time * 31) * 0.05 * wild, -1.6).applyQuaternion(camera.quaternion).add(camera.position);
    this.over.quaternion.copy(camera.quaternion).multiply(this.q.setFromAxisAngle(this.dir.set(0, 0, 1), pull * 0.7 + Math.sin(time * 0.7) * 0.02 + wild * (0.34 + Math.sin(time * 17) * 0.09)));
  }
  private marker(m: MountainOp, time: number): void {
    const drop = m.phase === 'drop';
    const on = (drop && !m.cabin) || (m.phase === 'exfil' && !m.aboard);
    this.spot.visible = m.phase === 'exfil' && !!m.wheels && !m.aboard && m.helo === 'none';
    if (this.spot.visible) {
      const r = 2.9 + Math.sin(time * 3) * 0.08;
      this.spot.position.set(GARAGE.x, massif().height(GARAGE.x, GARAGE.z) + 0.3, GARAGE.z);
      this.spot.scale.set(r, 1, r);
    }
    this.ring.visible = this.column.visible = on;
    if (!on) return;
    const board = m.helo === 'ready';
    const [x, y, z] = board ? [DOOR.x, SITE.pad.y, DOOR.z] : [m.lz.x, m.lz.y, m.lz.z];
    const r = (drop ? MOUNT.ring : board ? 1.3 : MOUNT.lz) * (1 + Math.sin(time * 3) * 0.02);
    this.ring.position.set(x, y + 0.22, z);
    this.ring.scale.set(r, 1, r);
    this.column.position.set(x, y, z);
    this.column.scale.set(r, drop ? 90 : board ? 4 : 26, r);
  }
  private search(m: MountainOp): void {
    // 발전기가 멎으면 탐조등도 꺼진다
    this.beam.visible = this.pool.visible = this.bulb.visible = m.lit;
    if (!m.lit) return;
    const { height } = massif();
    const { x, z } = m.spot;
    this.dir.set(x, height(x, z), z).sub(this.from);
    const len = this.dir.length();
    this.beam.setMatrixAt(0, new THREE.Matrix4().compose(this.from, this.q.setFromUnitVectors(UP, this.dir.normalize()), new THREE.Vector3(len, len * 1.12, len)));
    this.beam.instanceMatrix.needsUpdate = true;
    const p = this.pool.geometry.getAttribute('position') as THREE.BufferAttribute;
    const base = this.pool.geometry.userData.base as Float32Array;
    for (let i = 0; i < p.count; i++) {
      const [px, pz] = [x + base[i * 3]! * 6, z + base[i * 3 + 2]! * 6];
      p.setXYZ(i, px, height(px, pz) + 0.16, pz);
    }
    p.needsUpdate = true;
  }
  private plant(m: MountainStealth, time: number): void {
    const phase = m.phase === 'infil' ? m.stage : m.phase === 'drop' ? 'infil' : 'exfil';
    this.stealth!.wreck(phase === 'exfil' && m.plant >= 1);
    this.stealth!.update({ at: m.at, phase, plant: m.plant, fuse: m.fuse }, time);
  }
  private launcher(m: MountainTel, camera: THREE.PerspectiveCamera, eye: { yaw: number; pitch: number }, dt: number, time: number): void {
    // 발사대가 선 땅을 0으로 삼아 평지에서 쓰던 화면을 그대로 들어 올린다
    const { x, y, z } = m.at;
    const base = y - 1.7;
    this.tel!.group.position.setY(base);
    const c = camera.position;
    const phase = m.phase === 'failed' ? 'failed' : m.phase === 'infil' ? ({ search: 'search', mark: 'mark', inbound: 'inbound', bomb: 'drop', clear: 'exfil' } as const)[m.stage] : m.phase === 'drop' ? 'search' : 'exfil';
    this.tel!.update({ at: { x, y: 1.7, z }, phase, destroyed: m.destroyed, countdown: m.countdown, moving: m.moving, yaw: m.yaw, heading: m.heading, traveled: m.traveled, erect: m.erect, holding: m.holding, lasing: m.lasing, eta: m.eta }, { x: c.x, y: c.y - base, z: c.z, ...eye }, dt, time);
  }
  /** 솟아오르는 미사일의 꼬리 (땅 위 좌표로) */
  get plume(): Vec3 | null {
    const p = this.tel?.plume;
    return p ? { x: p.x, y: p.y + this.tel!.group.position.y, z: p.z } : null;
  }
}
