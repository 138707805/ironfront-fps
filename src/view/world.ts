import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { HALF_X, HALF_Z, STREAM, type Layout, type PointDef, type Prop, type Rect } from '../core/layout';
import { FLANK, flankRise, SEABED } from '../core/landmap';
import { CROSS_PLOTS, roadGap, ROUTES } from '../core/crossmap';
import { LANES, PLOTS, RIVER } from '../core/fieldmap';
import { CAMP_LANES, LAUNCH_TRACKS } from '../core/opsmap';
import { DEPTH, slabs, TANK_ROAD, TRENCH_PLOTS } from '../core/trenchmap';
import type { Sim } from '../core/sim';
import { lampDim } from '../core/glare';
import { DEFAULT_ENV, ENVIRONMENTS, type Environment } from '../core/environment';
import { damp, lerp, noise2, smooth } from '../core/math';
import type { Mode } from '../core/mode';
import { AIR, HAZE_GLSL, makeSky, makeSunGlow, setAir, SUN } from './atmosphere';
import { addSurface, GeoBuilder, hiddenFaces, NOISE_GLSL, shadowRange, WET } from './build';
import { CoastView } from './coast';
import { CoverView } from './covers';
import { coastTexture, fieldTexture, flagAtlas, groundTexture, softDot, type Land } from './textures';
import { Weather } from './weather';

export const TEAM_COLOR = { ally: 0x3c9dff, enemy: 0xff4c38, neutral: 0xd2d3d6 } as const;
const LAMP = 0xffb566;
/** 풀밭 위에 펼치는 맵마다의 밭과 길. 벙커는 철문 앞마당만 보인다. */
const LANDS: Partial<Record<Mode, Land>> = {
  field: { plots: PLOTS, lanes: LANES, river: RIVER },
  bunker: { plots: [], lanes: [{ x0: -66, z0: -2.6, x1: -44, z1: 2.6 }] },
  crossroads: { plots: CROSS_PLOTS, lanes: [], tracks: Object.values(ROUTES) },
  depot: { plots: [], lanes: [{ x0: -60, z0: -2.6, x1: -40, z1: 2.6 }] },
  trench: { plots: TRENCH_PLOTS, lanes: TANK_ROAD },
  camp: { plots: [], lanes: CAMP_LANES },
  launch: { plots: [], lanes: [], tracks: LAUNCH_TRACKS },
};
const CHUNK = 40;
/** 남북 구획 경계를 옮겨 세 줄로 떨어지게 한다 */
const CHUNK_Z = 60;

const dummy = new THREE.Object3D();
const tmpColor = new THREE.Color();

function instanced(
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  props: readonly Prop[],
  place: (p: Prop, o: THREE.Object3D) => void,
  tint?: (p: Prop, c: THREE.Color) => void,
): THREE.InstancedMesh {
  const m = new THREE.InstancedMesh(geo, mat, props.length);
  props.forEach((p, i) => {
    dummy.position.set(p.x, p.y, p.z);
    dummy.rotation.set(0, p.r, 0);
    dummy.scale.setScalar(p.s);
    place(p, dummy);
    dummy.updateMatrix();
    m.setMatrixAt(i, dummy.matrix);
    if (tint) {
      tint(p, tmpColor);
      m.setColorAt(i, tmpColor);
    }
  });
  m.computeBoundingSphere();
  return m;
}

const place = (x: number, y: number, z: number, sy = 1, ry = 0): THREE.Matrix4 =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)), new THREE.Vector3(1, sy, 1));

/** 모든 나무가 함께 쓰는 줄기 (침엽수는 잎이 아래까지 덮는다) */
const trunkGeo = (): THREE.BufferGeometry =>
  new GeoBuilder()
    .geo(new THREE.CylinderGeometry(0.12, 0.23, 1.95, 6, 1, true), place(0, 0.95, 0), 0x65462f)
    .b(0.35, 1.8, 0, 0.8, 0.12, 0.12, 0x6b4a31, 0, 0, 0.7)
    .build();

/** 잎 뭉치. far: 맵 밖 배경용 (면 수를 줄이고 줄기까지 한 덩어리) */
export function leafGeo(pine: boolean, far: boolean): THREE.BufferGeometry {
  const b = new GeoBuilder();
  if (far) b.geo(new THREE.CylinderGeometry(0.12, 0.23, 1.95, 4, 1, true), place(0, 0.95, 0), 0x65462f);
  if (pine) {
    const tiers = far
      ? ([[1.9, 1.7, 1.9, 0x2f5a3a], [3.2, 1.25, 1.8, 0x3b6b41], [4.4, 0.75, 1.7, 0x4b7d47]] as const)
      : ([[1.75, 1.7, 1.5, 0x2f5a3a], [2.75, 1.35, 1.5, 0x38683f], [3.65, 1.0, 1.5, 0x437645], [4.45, 0.62, 1.5, 0x528449]] as const);
    tiers.forEach(([y, r, h, c], i) => b.geo(lumpy(new THREE.ConeGeometry(r, h, far ? 6 : 9, far ? 1 : 2, far), 0.14), place(0, y, 0, 1, i * 0.7), c, 1, true));
  } else {
    // 밝기만 담고 색은 인스턴스마다 물들인다 (초록·단풍 공용)
    const blobs = [[0, 2.9, 0, 1.25, 0xc4c4c4], [0.75, 2.45, 0.3, 0.85, 0xdadada], [-0.7, 2.5, -0.35, 0.9, 0xacacac], [0.1, 3.7, 0.1, 0.8, 0xf4f4f4]] as const;
    for (const [x, y, z, r, c] of far ? [blobs[0], blobs[1], blobs[3]] : blobs) b.geo(lumpy(new THREE.IcosahedronGeometry(r, far ? 0 : 1), 0.2), place(x, y, z, 0.83, x * 3), c, 1, !far);
  }
  return b.build();
}

/** 꼭짓점을 들쭉날쭉 밀어 잎 뭉치의 윤곽을 흩뜨린다. 법선은 둥근 그대로 두어 부드럽게 빛을 받는다. */
function lumpy(g: THREE.BufferGeometry, amount: number): THREE.BufferGeometry {
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
    const k = 1 + (noise2(x * 2.7 + y * 1.9, z * 2.7 - y * 1.3) - 0.5) * 2 * amount;
    p.setXYZ(i, x * k, y, z * k);
  }
  return g;
}

/** 잎사귀 결: 뭉치마다 밝고 어두운 얼룩이 생겨 한 덩어리로 보이지 않는다 */
export function addLeaves(m: THREE.Material): void {
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLeaf;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLeaf = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vLeaf;${NOISE_GLSL}`)
      .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
        float leaf = sNoise(vLeaf.xz * 4.3 + vLeaf.y * 2.9) * 0.55 + sNoise(vLeaf.xy * 11.0 + vLeaf.z * 7.0) * 0.45;
        diffuseColor.rgb *= 0.5 + leaf * 0.85;`);
  };
}

/** 맵 좌표가 곧 바닥 그림의 좌표인 평지 한 장 */
function floor({ x0, z0, x1, z1 }: Rect, y: number): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(x1 - x0, z1 - z0).rotateX(-Math.PI / 2).translate((x0 + x1) / 2, y, (z0 + z1) / 2);
  const p = g.getAttribute('position');
  const uv = g.getAttribute('uv');
  for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / (HALF_X * 2) + 0.5, 0.5 - p.getZ(i) / (HALF_Z * 2));
  return g;
}

/** 해안 맵의 옆 울타리 너머로 이어지는 모래밭. 맵의 바닥 그림을 울타리에서 접어 되비춰 쓴다. */
function flankFloors(): THREE.BufferGeometry[] {
  const fold = HALF_Z * 3;
  return [-1, 1].flatMap((s) => ([[HALF_Z, fold, 1], [fold, FLANK.z, -1]] as const).map(([a, b, dir]) => {
    const g = floor({ x0: SEABED, x1: FLANK.x1, z0: Math.min(s * a, s * b), z1: Math.max(s * a, s * b) }, 0);
    const [p, uv] = [g.getAttribute('position'), g.getAttribute('uv')];
    for (let i = 0; i < p.count; i++) uv.setY(i, 0.5 - (s * (dir > 0 ? HALF_Z * 2 - Math.abs(p.getZ(i)) : Math.abs(p.getZ(i)) - HALF_Z * 4)) / (HALF_Z * 2));
    return g;
  }));
}

/** 맵 밖 땅이 얼마나 솟는지 0..1. 교차로는 큰길을 따라 골짜기를 틔운다(지형 삼각형 한 변보다 넓게). */
const rise = (mode: Mode, x: number, z: number): number => (mode === 'crossroads' ? smooth(66, 118, roadGap(x, z)) : 1);
/** sea: 서쪽 산을 바다 밑으로 가라앉힌다 */
function hills(sea: boolean, mode: Mode): THREE.BufferGeometry {
  // 맵을 두르는 극좌표 지형: 안쪽은 평지와 이어지고 바깥으로 갈수록 산이 된다
  const seg = 84;
  const rings = [1.02, 1.3, 1.65, 2.05, 2.5, 3.0, 3.6, 4.4];
  const pos: number[] = [];
  const colr: number[] = [];
  const at = (i: number, k: number): THREE.Vector3 => {
    const a = (i / seg) * Math.PI * 2;
    const ring = rings[k]!;
    // 안쪽 고리는 맵 사각형을 정확히 감싸도록 초타원
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const sq = 1 / Math.max(Math.abs(ca), Math.abs(sa));
    const m = Math.min(1, k / 3);
    const f = sq * (1 - m) + 1.15 * m;
    const x = ca * f * HALF_X * ring;
    const z = sa * f * (HALF_Z + (HALF_X - HALF_Z) * m) * ring;
    const n = noise2(x * 0.018 + 30, z * 0.018 + 11);
    const n2 = noise2(x * 0.06, z * 0.06 + 50);
    const y = k === 0 ? -0.06 : Math.pow((k - 0.3) / (rings.length - 1), 1.5) * (22 + n * 62) + n2 * k * 1.3 - 0.5;
    if (sea) {
      const beach = (1 - smooth(-6, 10, x)) * (1 - smooth(122, 165, Math.abs(z)));
      return new THREE.Vector3(x, lerp(y, flankRise(x), beach) - smooth(-28, -110, x) * 120, z);
    }
    return new THREE.Vector3(x, lerp(-0.06, y, rise(mode, x, z)), z);
  };
  const c = new THREE.Color();
  const low = new THREE.Color(0xa39154);
  const mid = new THREE.Color(0x6f7f48);
  const high = new THREE.Color(0x7a6a72);
  for (let i = 0; i < seg; i++) {
    for (let k = 0; k < rings.length - 1; k++) {
      const [a, b, d, e] = [at(i, k), at(i + 1, k), at(i + 1, k + 1), at(i, k + 1)];
      for (const tri of (i + k) % 2 ? [[a, b, d], [a, d, e]] : [[a, b, e], [b, d, e]]) {
        const y = (tri[0]!.y + tri[1]!.y + tri[2]!.y) / 3;
        c.copy(low).lerp(mid, Math.min(1, y / 9)).lerp(high, Math.min(1, Math.max(0, (y - 20) / 34)));
        const j = 0.88 + noise2(tri[0]!.x * 1.7, tri[2]!.z * 1.3) * 0.24;
        for (const p of tri) {
          pos.push(p.x, p.y, p.z);
          colr.push(c.r * j, c.g * j, c.b * j);
        }
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3));
  g.computeVertexNormals();
  return g;
}

/** 낙하산에서 내려다보면 밭이 맵 밖 비탈까지 이어진다 */
function farmland(m: THREE.Material): void {
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vFp;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvFp = position;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vFp;\n${NOISE_GLSL}`).replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
      vec2 fW = vFp.xz + (vec2(sNoise(vFp.xz * 0.02), sNoise(vFp.xz * 0.02 + 9.0)) - 0.5) * 14.0;
      vec2 fG = fW / vec2(27.0, 23.0);
      fG.x += floor(fG.y) * 0.4;
      float fH = sHash(floor(fG));
      vec3 fC = fH < 0.25 ? vec3(0.36, 0.25, 0.07) : fH < 0.45 ? vec3(0.16, 0.1, 0.05) : fH < 0.75 ? vec3(0.1, 0.16, 0.045) : vec3(0.15, 0.17, 0.06);
      vec2 fE = min(fract(fG), 1.0 - fract(fG)) * vec2(27.0, 23.0);
      fC = mix(fC * (0.8 + 0.4 * sNoise(vFp.xz * 0.3)), vec3(0.06, 0.09, 0.03), 1.0 - smoothstep(0.5, 1.5, min(fE.x, fE.y)));
      diffuseColor.rgb = mix(fC, diffuseColor.rgb, smoothstep(4.0, 20.0, vFp.y));`);
  };
}

/** 후광 점: 가로등·경고등·태양빛 */
function glows(props: Prop[], colors: number[], time: { value: number }): THREE.Points {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(props.flatMap((p) => [p.x, p.y, p.z]), 3));
  g.setAttribute('aSize', new THREE.Float32BufferAttribute(props.map((p) => p.s), 1));
  g.setAttribute('aBlink', new THREE.Float32BufferAttribute(props.map((p) => p.kind), 1));
  const c = new THREE.Color();
  g.setAttribute('color', new THREE.Float32BufferAttribute(props.flatMap((p) => c.setHex(colors[p.kind]!, THREE.LinearSRGBColorSpace).toArray()), 3));
  const m = new THREE.Points(g, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexColors: true,
    uniforms: { map: { value: softDot() }, uTime: time, uScale: { value: 600 }, uGain: { value: 0.7 }, uMain: { value: 1 } },
    vertexShader: /* glsl */ `
      attribute float aSize; attribute float aBlink; varying vec3 vC; uniform float uTime, uScale, uMain;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vC = color * mix(uMain, step(0.55, fract(uTime * 0.7 + position.x)), aBlink);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = min(220.0, aSize * uScale / -mv.z);
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D map; uniform float uGain; varying vec3 vC;
      void main() { gl_FragColor = vec4(vC * texture2D(map, gl_PointCoord).a * uGain, 1.0); }`,
  }));
  m.frustumCulled = false;
  return m;
}

function waterMaterial(time: { value: number }, at: Rect): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    uniforms: { uTime: time, uAir: AIR },
    vertexShader: /* glsl */ `
      varying vec3 vP;
      void main() { vP = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0); }`,
    fragmentShader: /* glsl */ `
      ${HAZE_GLSL}
      varying vec3 vP; uniform float uTime;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
      }
      void main() {
        vec3 ray = vP - cameraPosition;
        float dist = length(ray);
        vec3 V = ray / dist;
        vec2 uv = vP.xz * vec2(0.9, 0.55);
        float a = noise(uv * 2.0 + vec2(0.0, -uTime * 0.9)) - 0.5;
        float b = noise(uv * 4.3 + vec2(uTime * 0.3, -uTime * 1.3)) - 0.5;
        vec3 N = normalize(vec3((a + b) * 0.28, 1.0, (a - b) * 0.28));
        vec3 R = reflect(V, N);
        float fres = 0.12 + 0.88 * pow(1.0 - max(dot(-V, N), 0.0), 3.0);
        vec3 sky = mix(hazeColor(R), AIR_WATER_SKY, smoothstep(0.08, 0.7, R.y));
        vec3 c = mix(AIR_WATER_DEEP, sky, fres);
        c += AIR_GLINT * pow(max(dot(R, SUN), 0.0), 90.0);
        float edge = min(vP.x - ${at.x0.toFixed(1)}, ${at.x1.toFixed(1)} - vP.x);
        float foam = smoothstep(0.62, 0.75, noise(uv * 3.0 + vec2(0.0, -uTime * 0.7)) + smoothstep(1.4, 0.0, edge) * 0.3);
        c = mix(c, AIR_FOAM, foam * 0.35);
        c = mix(c, hazeColor(V), hazeAmount(ray));
        gl_FragColor = vec4(c, 0.86 * smoothstep(-0.2, 0.9, edge));
      }`,
  });
}

/** 맵이 바뀌어도 이어지는 화면 시계 */
const TIME = { value: 0 };

export class World {
  readonly scene = new THREE.Scene();
  readonly time = TIME;
  readonly coast: CoastView | null;
  /** 맵을 두른 언덕 */
  readonly hills: THREE.Mesh;
  readonly sun: THREE.DirectionalLight;
  private readonly sky: THREE.Mesh;
  private readonly glow: THREE.Points;
  /** 거점 깃발 3장 뒤에 기지 깃발이 이어지는 한 배치 */
  private flags!: THREE.InstancedMesh;
  private readonly flagAt: { x: number; y: number; z: number; y0: number; color: THREE.Color }[] = [];
  private readonly covers: CoverView;
  private readonly sunGlow = makeSunGlow();
  /** 카메라가 닫힌 차 안에 있다. 벽 너머로 해의 광휘가 비치지 않게 한다. */
  indoors = false;
  /** 점령 구역 원통. ringOf[i] = i번 원통이 속한 거점 번호 */
  private zones!: THREE.InstancedMesh;
  private readonly ringOf: number[] = [];
  private env!: Environment;
  private readonly hemi = new THREE.HemisphereLight();
  private readonly ambient = new THREE.AmbientLight();
  /** 그늘면의 형태를 살리는 약한 역방향 보조광 (그림자 없음) */
  private readonly fill = new THREE.DirectionalLight();
  private readonly windows = new THREE.MeshBasicMaterial({ vertexColors: true });
  private readonly street: THREE.PointLight[];
  private dead = false;
  private readonly posts: { x: number; y: number; z: number; point: number; dim: number }[];
  private readonly weather: Weather;
  /** 이 맵에만 있는 것들 */
  private readonly own: readonly THREE.Object3D[];
  private covered = false;

  constructor(layout: Layout, points: readonly PointDef[], mobile: boolean) {
    const scene = this.scene;
    this.weather = new Weather(this.time, mobile);
    // 색과 밀도는 교체한 fog 청크가 uAir에서 읽는다. 여기서는 안개를 켜기만 한다.
    scene.fog = new THREE.FogExp2(0xffffff);

    // --- 조명: 직사광 + 하늘/지면 반구광 + 약한 환경광. 색과 세기는 setEnvironment가 정한다. ---
    this.sun = new THREE.DirectionalLight();
    this.sun.castShadow = true;
    const size = mobile ? 1024 : 2048;
    this.sun.shadow.mapSize.set(size, size);
    const r = mobile ? 38 : 52;
    const cam = this.sun.shadow.camera;
    cam.left = cam.bottom = -r;
    cam.right = cam.top = r;
    cam.near = 1;
    cam.far = 220;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.05;
    scene.add(this.sun, this.sun.target, this.hemi, this.ambient);

    this.fill.position.set(-0.7, 0.45, 0.6);
    scene.add(this.fill);

    this.sky = makeSky(this.time);
    scene.add(this.sky, this.sunGlow);

    // --- 정적 구조물: 구역 단위로 병합해 드로콜을 줄이고 절두체 컬링을 살린다 ---
    const solidMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    addSurface(solidMat, false, !mobile);
    const chunks = new Map<string, GeoBuilder>();
    const lit = new GeoBuilder();
    const bucket = (x: number, z: number): GeoBuilder => {
      // 맵 밖 먼 배경은 한 덩어리로 묶는다. 참호의 앞뒤 들판에는 물건이 드물어 그것도 함께 묶는다.
      const k = Math.abs(x) > HALF_X + 4 || (layout.mode === 'trench' && Math.abs(z) > CHUNK_Z - CHUNK) ? 'far' : `${Math.floor(x / CHUNK)},${Math.floor((z + CHUNK_Z) / CHUNK)}`;
      let g = chunks.get(k);
      if (!g) chunks.set(k, (g = new GeoBuilder(true)));
      return g;
    };
    const hidden = hiddenFaces(layout.boxes);
    layout.boxes.forEach((b, i) => (b.glow ? lit : bucket(b.x, b.z)).box(b, b.glow ? 1.5 : 1, hidden[i]));
    for (const c of layout.cyls) (c.glow ? lit : bucket(c.x, c.z)).cyl(c, c.glow ? 1.4 : 1);
    for (const b of chunks.values()) {
      const m = new THREE.Mesh(b.build(), solidMat);
      shadowRange(m, 0, m.geometry.userData.casters as number);
      m.castShadow = m.receiveShadow = true;
      m.matrixAutoUpdate = false;
      scene.add(m);
    }
    scene.add(new THREE.Mesh(lit.build(), this.windows));

    // --- 바닥 ---
    const gmat = new THREE.MeshStandardMaterial({ map: layout.land ? null : layout.coast ? coastTexture() : layout.mode === 'city' ? groundTexture() : fieldTexture(LANDS[layout.mode]!), roughness: 0.94, metalness: 0 });
    addSurface(gmat, true, !mobile);
    const ground = new THREE.Mesh(mergeGeometries([
      // 대피굴을 판 자리에는 바닥을 뚫어 둔다
      ...(layout.pits ? slabs(layout.pits) : [{ x0: layout.coast ? SEABED : -HALF_X, z0: -HALF_Z, x1: HALF_X, z1: HALF_Z }]).map((r) => floor(r, 0)),
      ...(layout.coast?.terraces ?? layout.terraces ?? []).map((t) => floor(t, t.y)),
      ...(layout.coast ? flankFloors() : []),
    ]), gmat);
    ground.receiveShadow = true;
    // 산악의 땅은 그 작전의 화면이 따로 그린다
    if (!layout.land) scene.add(ground);
    const hillMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    if (layout.mode !== 'city' && !layout.coast) farmland(hillMat);
    this.hills = new THREE.Mesh(layout.land ? undefined : hills(!!layout.coast, layout.mode), hillMat);
    // 참호 맵의 땅은 바닥보다 한 길 높다
    if (layout.terraces) this.hills.position.y = DEPTH;
    scene.add(this.hills);

    this.coast = layout.coast && new CoastView(layout.coast, this.time);
    if (this.coast) scene.add(this.coast.group);
    else if (layout.mode === 'field' || layout.mode === 'city') {
      const at = layout.mode === 'field' ? RIVER : { ...STREAM, z1: HALF_Z };
      const water = new THREE.Mesh(new THREE.PlaneGeometry(at.x1 - at.x0, at.z1 - at.z0).rotateX(-Math.PI / 2), waterMaterial(this.time, at));
      water.position.set((at.x0 + at.x1) / 2, 0.05, (at.z0 + at.z1) / 2);
      scene.add(water);
    }

    // --- 인스턴스 소품 ---
    const propMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const add = (m: THREE.InstancedMesh, cast = true): void => {
      m.castShadow = cast;
      m.receiveShadow = true;
      scene.add(m);
    };
    // 맵 안 나무: 줄기 / 침엽 / 활엽. 맵 밖 숲: 단순화한 침엽 / 활엽 (그림자 없음)
    const inside = (t: Prop): boolean => Math.abs(t.x) < HALF_X && Math.abs(t.z) < HALF_Z;
    const near = layout.trees.filter(inside);
    const outer = layout.trees.filter((t) => !inside(t));
    const stand = (p: Prop, o: THREE.Object3D): void => {
      o.position.y = layout.land || inside(p) ? (p.y > 1 ? p.y : 0) : this.outerHeight(p.x, p.z) * rise(layout.mode, p.x, p.z) - 0.4;
      o.scale.set(p.s, p.s * (0.9 + ((p.r * 7) % 1) * 0.3), p.s);
    };
    const tint = (p: Prop, c: THREE.Color): void => {
      const [u, v] = [(p.r * 3) % 1, (p.r * 11) % 1];
      if (p.kind === 0) c.setHSL(0.08 + u * 0.06, 0.3, 0.8 + v * 0.12);
      else if (p.kind === 1) c.setHSL(0.225 + u * 0.05, 0.46, 0.33 + v * 0.07);
      else c.setHSL(0.06 + u * 0.035, 0.68, 0.42 + v * 0.05);
    };
    const leafMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    addLeaves(leafMat);
    add(instanced(trunkGeo(), propMat, near, stand));
    for (const [set, far] of [[near, false], [outer, true]] as const) {
      for (const pine of [true, false]) add(instanced(leafGeo(pine, far), leafMat, set.filter((t) => (t.kind === 0) === pine), stand, tint), !far);
    }
    const rock = new GeoBuilder().geo(new THREE.IcosahedronGeometry(0.85, 0), new THREE.Matrix4().makeScale(1, 0.75, 0.9), 0x93897c).build();
    add(instanced(rock, propMat, layout.rocks, (p, o) => o.rotation.set(p.r, p.r * 2, p.r * 0.5), (p, c) => c.setScalar(0.85 + ((p.r * 5) % 1) * 0.3)));

    this.covers = new CoverView(layout.covers);
    scene.add(this.covers.group);

    const tuft = new THREE.BufferGeometry();
    const tv: number[] = [];
    const tc: number[] = [];
    const lo = new THREE.Color(0x5d6b2e);
    const hi = new THREE.Color(0xc0b45a);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const [x, z] = [Math.cos(a) * 0.1, Math.sin(a) * 0.1];
      const [dx, dz] = [-Math.sin(a) * 0.05, Math.cos(a) * 0.05];
      tv.push(x - dx, 0, z - dz, x + dx, 0, z + dz, x * 2.6, 0.34 + (i % 3) * 0.1, z * 2.6);
      for (const c of [lo, lo, hi]) tc.push(c.r, c.g, c.b);
    }
    tuft.setAttribute('position', new THREE.Float32BufferAttribute(tv, 3));
    tuft.setAttribute('color', new THREE.Float32BufferAttribute(tc, 3));
    // 법선을 위로 고정해 바닥과 같은 밝기로 보이게 한다
    tuft.setAttribute('normal', new THREE.Float32BufferAttribute(tv.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    const tufts = mobile ? layout.tufts.filter((_, i) => i % 2) : layout.tufts;
    add(instanced(tuft, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), tufts, () => {}, (p, c) =>
      c.setHex(p.kind ? 0xffd9a0 : 0xffffff)), false);

    // 밤에만 켜는 점광원. 전장의 등불 전부가 아니라 가까운 몇 개만 옮겨 다니며 비춘다.
    this.posts = [
      ...layout.lamps.filter((l) => l.kind === 0).map(({ x, y, z, s }) => ({ x, y: y - 0.4, z, point: -1, dim: lampDim(s) })),
      ...points.map(({ x, y, z }, point) => ({ x, y: y + 5, z, point, dim: 1 })),
    ];
    this.street = Array.from({ length: mobile ? 2 : 4 }, () => new THREE.PointLight(LAMP, 0, layout.mode === 'bunker' || layout.mode === 'depot' ? 15 : 24, 1.5));
    scene.add(...this.street, this.weather.mesh);

    this.glow = glows(layout.lamps, [0xffb65c, 0xff3a22], this.time);
    scene.add(this.glow);

    this.addFlags(layout, points);
    const stay: readonly THREE.Object3D[] = [this.sun, this.sun.target, this.hemi, this.ambient, this.fill, this.sky, this.sunGlow, this.weather.mesh, ...this.street];
    this.own = scene.children.filter((o) => !stay.includes(o) && o !== this.coast?.group);
    this.setEnvironment(ENVIRONMENTS[DEFAULT_ENV]);
  }

  /** 이 맵 위에 다른 전장을 펼친다: 하늘·빛·바다만 남기고 맵의 것은 모두 감춘다 */
  cover(on: boolean): void {
    this.covered = on;
    for (const o of this.own) o.visible = !on;
    this.coast?.bare(on);
  }

  /** 전기를 넣고 끊는다. 끊기면 작업등이 죽고 붉은 비상등만 남는다. */
  power(on: boolean): void {
    this.dead = !on;
    this.windows.color.setScalar(on ? this.env.window : 0.03);
    (this.glow.material as THREE.ShaderMaterial).uniforms.uMain!.value = on ? 1 : 0;
  }
  /** soft: 환경맵이 대신하는 만큼 반구광과 환경광을 줄이는 배율 */
  setEnvironment(e: Environment, soft = 1): void {
    this.env = e;
    setAir(e, !!this.coast);
    this.sun.color.setHex(e.sun.color);
    this.sun.intensity = e.sun.power;
    this.sun.shadow.intensity = e.shadow.depth;
    this.sun.shadow.radius = e.shadow.blur;
    this.hemi.color.setHex(e.sky.top);
    this.hemi.groundColor.setHex(e.sky.ground);
    this.hemi.intensity = e.sky.power * soft;
    this.ambient.color.setHex(e.ambient.color);
    this.ambient.intensity = e.ambient.power * soft;
    this.fill.color.setHex(e.fill.color);
    this.fill.intensity = e.fill.power;
    this.windows.color.setScalar(e.window);
    this.sunGlow.material.opacity = e.glare;
    this.sunGlow.visible = e.glare > 0;
    (this.glow.material as THREE.ShaderMaterial).uniforms.uGain!.value = e.lamp;
    for (const l of this.street) l.visible = e.street > 0;
    WET.value = Math.max(e.rain, e.mist * 0.45);
    this.weather.set(e);
  }

  /** 초점에서 가까운 등불부터 점광원을 하나씩 맡긴다. 순위가 바뀌는 거리에서는 꺼져 있어 튀지 않는다. */
  private lightStreet(focus: THREE.Vector3, sim: Sim): void {
    if (!this.env.street) return;
    const near = this.posts.map((p) => ({ p, d: Math.hypot(p.x - focus.x, p.z - focus.z) })).sort((a, b) => a.d - b.d);
    const edge = near[this.street.length]!.d;
    this.street.forEach((l, i) => {
      // 다른 전장에는 이 맵의 가로등이 없다
      if (this.covered) return void (l.intensity = 0);
      const { p, d } = near[i]!;
      const owner = sim.points[p.point]?.owner;
      l.position.set(p.x, p.y, p.z);
      l.color.setHex(this.dead ? 0xff2e16 : owner ? TEAM_COLOR[owner] : LAMP);
      l.intensity = this.env.street * (owner ? 60 : 85) * p.dim * (1 - smooth(edge * 0.75, edge, d));
    });
  }

  private outerHeight(x: number, z: number): number {
    // hills()의 안쪽 경사를 대략 따라간다 (숲이 뜨거나 묻히지 않을 정도)
    const m = Math.max(Math.abs(x) / HALF_X, Math.abs(z) / HALF_Z);
    return Math.max(0, m - 1.12) * 7;
  }

  private addFlags(layout: Layout, points: readonly PointDef[]): void {
    const cloth = new THREE.PlaneGeometry(3.4, 2.1, 12, 5).translate(1.7, 0, 0);
    const total = points.length + layout.flags.length;
    const mat = new THREE.MeshLambertMaterial({ map: flagAtlas([...points.map((p) => p.id), '']), side: THREE.DoubleSide });
    mat.onBeforeCompile = (s) => {
      s.uniforms.uTime = this.time;
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uTime; attribute float aCell;')
        .replace('#include <uv_vertex>', `#include <uv_vertex>\nvMapUv.x = (vMapUv.x + aCell) / ${(points.length + 1).toFixed(1)};`)
        .replace('#include <begin_vertex>', /* glsl */ `#include <begin_vertex>
          float wx = position.x / 3.4;
          float ph = uTime * 6.0 + aCell - position.x * 2.4;
          transformed.z += sin(ph) * 0.34 * wx + sin(ph * 1.7 + position.y) * 0.1 * wx;
          transformed.y -= wx * wx * 0.28 - sin(ph * 0.8) * 0.05 * wx;`);
      s.fragmentShader = s.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vColor.rgb * 0.22;');
    };
    this.flags = new THREE.InstancedMesh(cloth, mat, total);
    this.flags.castShadow = true;
    this.flags.frustumCulled = false;
    cloth.setAttribute('aCell', new THREE.InstancedBufferAttribute(Float32Array.from({ length: total }, (_, i) => Math.min(i, points.length)), 1));
    this.scene.add(this.flags);
    const pole = new GeoBuilder()
      .cyl({ x: 0, y: 4.6, z: 0, r0: 0.07, r1: 0.1, h: 9.2, c: 0xe3ded2, seg: 8 })
      .cyl({ x: 0, y: 0.2, z: 0, r0: 0.3, r1: 0.42, h: 0.4, c: 0x5b5c60, seg: 8 })
      .geo(new THREE.IcosahedronGeometry(0.17, 1), new THREE.Matrix4().makeTranslation(0, 9.3, 0), 0xf1c04a)
      .build();
    const poleMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const poles = new THREE.InstancedMesh(pole, poleMat, points.length);
    poles.castShadow = true;
    poles.frustumCulled = false;
    this.scene.add(poles);
    const at = (x: number, y: number, z: number, sx = 1, sy = 1): THREE.Matrix4 => new THREE.Matrix4().makeScale(sx, sy, sx).setPosition(x, y, z);

    points.forEach((p, i) => {
      poles.setMatrixAt(i, at(p.x, p.y, p.z));
      this.flagAt.push({ x: p.x + 0.08, y: p.y + 8, z: p.z, y0: p.y, color: new THREE.Color(TEAM_COLOR.neutral) });
      // 철교는 다리 위와 아래 양쪽에 구역을 표시한다
      for (let k = p.y > 2 && !layout.coast ? 2 : 1; k > 0; k--) this.ringOf.push(i);
    });

    const ring = new THREE.CylinderGeometry(1, 1, 1, 72, 1, true).translate(0, 0.5, 0);
    this.zones = new THREE.InstancedMesh(ring, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      uniforms: { uTime: this.time },
      // aState: 진행 중 여부, 게이지
      vertexShader: /* glsl */ `
        attribute vec2 aState; varying vec2 vUv, vState; varying vec3 vColor;
        void main() {
          vUv = uv; vState = aState; vColor = instanceColor;
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vUv, vState; varying vec3 vColor; uniform float uTime;
        void main() {
          float up = pow(1.0 - vUv.y, 2.2);
          float base = smoothstep(0.10, 0.0, vUv.y);
          float dash = step(0.35, fract(vUv.x * 36.0 + uTime * vState.x * 1.2));
          float fill = step(vUv.x, vState.y);
          float wave = smoothstep(0.12, 0.0, abs(fract(vUv.y - uTime * 0.7) - 0.5)) * vState.x;
          float a = up * (0.16 + 0.12 * vState.x) + base * dash * (0.35 + fill * 0.65) + wave * up * 0.35;
          gl_FragColor = vec4(vColor * a, 1.0);
        }`,
    }), this.ringOf.length);
    ring.setAttribute('aState', new THREE.InstancedBufferAttribute(new Float32Array(this.ringOf.length * 2), 2));
    this.zones.frustumCulled = false;
    this.ringOf.forEach((i, k) => {
      const p = points[i]!;
      this.zones.setMatrixAt(k, at(p.x, this.ringOf[k - 1] === i || layout.coast ? p.y + 0.06 : 0.06, p.z, p.r, 1.7));
      this.zones.setColorAt(k, tmpColor.set(0xffffff));
    });
    this.scene.add(this.zones);

    layout.flags.forEach((q, i) => {
      this.flags.setMatrixAt(points.length + i, at(q.x, q.y - 0.8, q.z, 0.72, 0.72));
      this.flags.setColorAt(points.length + i, tmpColor.setHex(TEAM_COLOR[q.team]));
    });
    // 거점이 없는 맵은 거점을 땅속에 묻어 둔다. 묻힌 것까지 그리지 않는다.
    if (points.every((p) => p.y < -10)) {
      this.zones.visible = poles.visible = false;
      this.flags.visible = layout.flags.length > 0;
    }
  }

  update(dt: number, sim: Sim, camera: THREE.PerspectiveCamera, focus: THREE.Vector3, viewH: number): void {
    this.time.value += dt;
    this.covers.update(sim);
    this.sky.position.copy(camera.position);
    this.sunGlow.position.copy(camera.position).addScaledVector(SUN, 420);
    this.sunGlow.visible = !this.indoors && this.sunGlow.material.opacity > 0;
    this.lightStreet(focus, sim);
    (this.glow.material as THREE.ShaderMaterial).uniforms.uScale!.value = (viewH * camera.projectionMatrix.elements[5]!) / 2;

    // 그림자 카메라를 텍셀 단위로 스냅해 움직일 때 가장자리가 떨리지 않게 한다
    const cam = this.sun.shadow.camera;
    const texel = (cam.right - cam.left) / this.sun.shadow.mapSize.x;
    right.crossVectors(UP, SUN).normalize();
    up2.crossVectors(SUN, right);
    const a = Math.round(focus.dot(right) / texel) * texel;
    const b = Math.round(focus.dot(up2) / texel) * texel;
    const c = focus.dot(SUN);
    const t = this.sun.target.position;
    t.set(0, 0, 0).addScaledVector(right, a).addScaledVector(up2, b).addScaledVector(SUN, c);
    this.sun.position.copy(t).addScaledVector(SUN, 110);

    const state = this.zones.geometry.getAttribute('aState') as THREE.InstancedBufferAttribute;
    sim.points.forEach((p, i) => {
      const f = this.flagAt[i]!;
      const lead = p.value > 0 ? 'ally' : p.value < 0 ? 'enemy' : 'neutral';
      const k = damp(5, dt);
      tmpColor.setHex(p.owner === 'neutral' && Math.abs(p.value) < 0.05 ? TEAM_COLOR.neutral : TEAM_COLOR[lead]);
      if (p.owner === 'neutral') tmpColor.lerp(NEUTRAL, 0.55);
      f.color.lerp(tmpColor, k);
      // 게이지만큼 깃발이 오르내린다
      const y = f.y0 + 3.4 + Math.max(0.12, Math.abs(p.value)) * 4.6;
      f.y += (y - f.y) * k;
      this.flags.setMatrixAt(i, FLAG_TURN.setPosition(f.x, f.y, f.z));
      this.flags.setColorAt(i, f.color);
      this.ringOf.forEach((q, n) => {
        if (q !== i) return;
        // 아직 열리지 않았거나 이미 끝난 단계의 구역은 희미하게만 남긴다
        this.zones.setColorAt(n, sim.live.includes(p) ? f.color : tmpColor.copy(f.color).multiplyScalar(0.18));
        state.setXY(n, state.getX(n) + ((p.capturing || p.contested ? 1 : 0) - state.getX(n)) * k, Math.abs(p.value));
      });
    });
    this.flags.instanceMatrix.needsUpdate = this.flags.instanceColor!.needsUpdate = true;
    this.zones.instanceColor!.needsUpdate = state.needsUpdate = true;
  }
}
const FLAG_TURN = new THREE.Matrix4().makeRotationY(-0.5);
const UP = new THREE.Vector3(0, 1, 0);
const right = new THREE.Vector3();
const up2 = new THREE.Vector3();
const NEUTRAL = new THREE.Color(TEAM_COLOR.neutral);
