import * as THREE from 'three';
import { CRAFT } from '../core/landing';
import { ASSAULT, assaultAt, FLASH_K, LANDERS, landerAt, lstRampAt, NO_ASSAULT, RAMP, rampAt, touchAt, tracersAt, trooperAt, TROOPERS, type AssaultState } from '../core/landingassault';
import { farther } from '../core/landingrush';
import { boatAt, burstsAt, FAR_SHIPS, flashesAt, lstAt, LSTS, PACE, POOL, smokeAt, WAVE_BOATS, WAVE_LOSS } from '../core/landingwave';
import { rampAngle } from '../core/assaultcar';
import { lerp, smooth } from '../core/math';
import { flankGeo, TroopView } from './assault';
import { carRampGeo, farCarGeo } from './assaultcar';
import { AIR, HAZE_GLSL } from './atmosphere';
import { GeoBuilder, NOISE_GLSL } from './build';
import { Shots, Swarm } from './planes';

/** 뭍에 닿기 이만큼(초) 앞에서 돌기 시작한다 */
const SPIN = 3;
const [HULL, DARK, TRIM, DECK, GLASS, BLUE] = [0x5f7480, 0x48596a, 0x7d929c, 0x50565a, 0x24323d, 0x3c86d6];

/** 옆에서 본 뱃전: 앞뒤가 치켜 올라간 선체 */
function hullOf(b: GeoBuilder, len: number, wid: number, high: number, bow: number): void {
  const [h, w] = [len / 2, wid / 2];
  b.b(-h * 0.1, high / 2 - 0.6, 0, len * 0.8, high + 1.2, wid, HULL).b(-h * 0.1, 0.1, 0, len * 0.8, 0.9, wid + 0.1, 0x5a3a34);
  b.b(h * 0.76, high / 2 + (bow - high) / 4, 0, len * 0.14, (high + bow) / 2 + 1, w * 1.5, HULL).b(h * 0.93, bow / 2, 0, len * 0.08, bow + 0.6, w * 0.7, HULL);
  b.b(-h * 0.95, high / 2, 0, len * 0.06, high, w * 1.7, HULL).b(-h * 0.1, high + 0.06, 0, len * 0.8, 0.14, wid - 0.6, DECK);
}
/**
 * 대형 상륙함: 열린 뱃머리 문 두 짝, 앞갑판의 포탑, 함교와 연돌, 레이더 마스트, 구명정과 난간.
 * 램프는 닻을 내린 뒤 따로 내려온다.
 */
function lstGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  b.b(-3, 3.4, 0, 60, 8.4, 14, HULL).b(-3, 0.1, 0, 60.2, 1, 14.2, 0x5a3a34).b(-3, 7.7, 0, 60, 0.2, 13.2, DECK).b(-32, 4.4, 0, 6, 6.4, 12, HULL);
  // 뱃머리 문은 양옆으로 열리고 그 사이의 어두운 문으로 램프가 내려온다
  b.b(27.2, 2.6, 0, 0.3, 5.6, 9.4, 0x15191d);
  for (const s of [-1, 1]) {
    b.b(30, 3.2, s * 6.6, 7, 7.6, 0.6, HULL, 0, s * -0.42).b(-2, 8.4, s * 6.8, 56, 1.1, 0.2, HULL).b(4, 5.6, s * 7.06, 30, 1, 0.1, BLUE);
    // 뱃전 난간: 기둥과 두 줄 난간대
    for (let x = -30; x <= 24; x += 3) b.b(x, 9.5, s * 6.76, 0.08, 1.1, 0.08, DARK);
    b.b(-3, 10.05, s * 6.76, 54, 0.08, 0.06, DARK).b(-3, 9.6, s * 6.76, 54, 0.05, 0.05, DARK);
    // 구명정 네 척과 그 뒤의 크레인, 닻 넣는 구멍
    for (const x of [-25, -18, -11, 12]) b.cyl({ x, y: 8.8, z: s * 5.4, r0: 0.6, r1: 0.6, h: 1.5, c: 0xd9d3c4, seg: 8 });
    b.cyl({ x: 22.5, y: 5.2, z: s * 6.5, r0: 0.42, r1: 0.42, h: 0.3, c: 0x15171a, seg: 8 });
    // 함교 옆 날개와 현수막처럼 늘인 돛, 연막통
    b.b(-20, 12.4, s * 5.6, 2.6, 2.1, 1.2, TRIM).b(-19.2, 13.1, s * 6.24, 1.4, 0.6, 0.08, GLASS);
  }
  // 큰 포문 셋: 앞갑판의 연장포 둘과 뒤의 하나. 포신이 길게 앞을 겨눈다
  for (const [x, y] of [[19, 8], [9, 8], [-31, 8]] as const) {
    b.cyl({ x, y: y + 0.7, z: 0, r0: 1.9, r1: 2.2, h: 1.4, c: DARK, seg: 8 }).b(x + 0.2, y + 2, 0, 3, 1.5, 3, TRIM).b(x + 3.6, y + 2.3, 0.7, 5, 0.34, 0.34, DARK).b(x + 3.6, y + 2.3, -0.7, 5, 0.34, 0.34, DARK);
    b.b(x - 1.2, y + 2.6, 0, 1.4, 0.22, 3.4, HULL);
  }
  // 덮개를 씌운 차량과 갑판 위 화물
  for (const [x, z] of [[-1, -3], [-1, 3], [-8, -3], [-8, 3]] as const) b.b(x, 9, z, 5.4, 2.2, 2.8, 0x55614c);
  b.b(4.5, 8.4, -4.4, 4.6, 1.3, 1.7, 0x4d5a3c).b(4.5, 8.4, 4.4, 4.6, 1.3, 1.7, 0x4d5a3c);
  // 함교: 층층이 오르는 창과 현창, 레이더 마스트와 구형 안테나
  b.b(-20, 10.6, 0, 9, 5.8, 10, HULL).b(-19, 14.6, 0, 6, 2.6, 8, TRIM).b(-15.9, 14.9, 0, 0.12, 1, 7, GLASS).b(-15.4, 11.6, 0, 0.12, 0.9, 8, GLASS);
  b.b(-17.2, 17, 0, 3.4, 2.2, 5.2, TRIM).b(-15.45, 17.2, 0, 0.1, 0.7, 4.2, GLASS).b(-18.9, 17.6, 0, 0.1, 0.55, 4.4, GLASS);
  b.cyl({ x: -26.5, y: 11.8, z: 0, r0: 1.6, r1: 1.9, h: 7.6, c: HULL, seg: 8 }).cyl({ x: -26.5, y: 15.8, z: 0, r0: 1.7, r1: 1.7, h: 1.2, c: 0x23282c, seg: 8 });
  b.b(-17.4, 21.6, 0, 0.5, 7.2, 0.5, DARK).b(-17.4, 24.2, 0, 0.3, 0.3, 8.4, DARK).b(-17.4, 25.8, 0, 0.9, 0.8, 0.9, TRIM);
  b.cyl({ x: -14.2, y: 20.4, z: 0, r0: 1.4, r1: 1.4, h: 0.28, c: 0x9aa3a8, seg: 12, rx: Math.PI / 2 });
  return b.b(-20, 19, 0, 0.4, 7, 0.4, DARK).b(-20, 21, 0, 0.24, 0.24, 6, DARK).b(-20, 22.8, 0, 0.6, 0.6, 0.6, 0xff5a3c).build();
}
/** 수평선의 구축함: 낮고 긴 선체에 포탑 셋, 연돌 둘, 어뢰 발사관과 폭뢰 거치대, 높은 마스트와 레이더 */
function escortGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  hullOf(b, 86, 9.6, 4.6, 7.4);
  for (const [x, y, s] of [[25, 5, 1], [17, 7, 1], [-29, 5, -1]] as const) {
    b.b(x, y + 1, 0, 4.6, 2.2, 4.4, TRIM).b(x + s * 4.6, y + 1.4, 0, 5.4, 0.4, 1.8, DARK);
    b.b(x + s * 2.6, y + 2.3, 0, 1.2, 0.25, 2, HULL);
  }
  // 함교와 연돌 둘, 그 사이의 보트
  b.b(6, 8.2, 0, 11, 6.6, 7, HULL).b(5, 12.6, 0, 7, 2.4, 6, TRIM).b(8.6, 12.8, 0, 0.12, 0.9, 5, GLASS);
  b.b(2.4, 12.6, 0, 0.1, 0.6, 5.4, GLASS);
  for (const x of [-4, -14]) b.b(x, 8.6, 0, 3.4, 7.6, 3, HULL).b(x, 12.6, 0, 3.6, 0.9, 3.2, 0x23282c);
  for (const s of [-1, 1]) {
    // 어뢰 발사관 다섯 관과 폭뢰 투하틀
    for (let i = 0; i < 3; i++) b.cyl({ x: -8, y: 6.4, z: s * 2.6, r0: 0.32, r1: 0.32, h: 3.4, c: DARK, seg: 8, rz: Math.PI / 2 - s * 0.12 });
    for (let i = 0; i < 4; i++) b.cyl({ x: -22 - i * 0.9, y: 5.8, z: s * 1.3, r0: 0.36, r1: 0.36, h: 0.72, c: 0x3c4148, seg: 8 });
    for (let x = -33; x <= 30; x += 4) b.b(x, 5.5, s * 4.76, 0.08, 0.9, 0.08, DARK);
    b.b(-1, 6.0, s * 4.76, 64, 0.07, 0.05, DARK);
    b.b(-2.2, 9.4, s * 3.1, 3.6, 1.1, 1.3, 0xb8b4a6);
  }
  b.cyl({ x: -18, y: 10.4, z: 0, r0: 0.8, r1: 0.8, h: 1.6, c: 0xa7aeb2, seg: 8 });
  return b.b(1, 19, 0, 0.4, 12, 0.4, DARK).b(1, 22, 0, 0.3, 0.3, 7, DARK).b(1, 25.2, 0, 0.7, 0.7, 0.7, 0xff5a3c).b(1, 18.4, 0, 0.24, 0.24, 5.6, 0x9aa3a8).b(-22, 6.4, 0, 6, 2.6, 5, HULL).build();
}
/** 수평선의 수송선: 높은 뱃전, 가운데 선실과 굵은 연돌, 앞뒤의 기중기 기둥과 화물, 해치 덮개 */
function cargoGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  hullOf(b, 74, 13, 7.4, 10.4);
  b.b(-2, 11, 0, 17, 7, 11, 0x8c9aa0).b(-1, 15.8, 0, 12, 2.8, 9.4, TRIM).b(5.1, 16, 0, 0.12, 1, 8, GLASS).cyl({ x: -4, y: 20, z: 0, r0: 1.9, r1: 2.1, h: 7, c: HULL, seg: 8 }).cyl({ x: -4, y: 23.4, z: 0, r0: 2, r1: 2, h: 1.2, c: 0x23282c, seg: 8 });
  for (const x of [20, -20]) {
    b.b(x, 14.5, 0, 0.6, 14, 0.6, DARK).b(x, 19.5, 0, 0.4, 0.4, 7, DARK).b(x + 4, 12.5, 0, 9.5, 0.4, 0.4, DARK, 0, 0, 0.6).b(x, 8.4, 0, 9, 1.4, 7, 0x55614c);
    // 해치 덮개와 위에 쌓은 짐(판자·통·자재)
    b.b(x + 9.5, 8.4, 0, 3.6, 0.9, 6.4, 0x6b6354).b(x - 9, 8.3, 0, 3.2, 0.8, 5.8, 0x6b6354);
    b.b(x + 9.5, 9.5, -1.6, 2.4, 1.3, 1.5, 0x4d5a3c).b(x + 9.5, 9.5, 1.6, 2.4, 1.3, 1.5, 0x5a4636).b(x - 9, 9.4, 1.2, 2.2, 1.1, 2, 0x566070);
    b.b(x + 4, 12.5, 2.2, 0.06, 4.4, 0.06, DARK).b(x + 4, 10.6, 2.2, 4.2, 0.2, 0.2, DARK);
  }
  for (const s of [-1, 1]) {
    for (let x = -30; x <= 28; x += 4) b.b(x, 9.2, s * 6.3, 0.08, 1, 0.08, DARK);
    b.b(-1, 9.7, s * 6.3, 58, 0.07, 0.05, DARK);
    b.b(2.6, 13.6, s * 4.9, 2.4, 1.2, 1.4, 0xb8b4a6);
  }
  return b.build();
}
/** 배꼬리에서 벌어지는 물살과 뱃머리의 흰 물보라. 색의 네 번째 값이 투명도다. */
function wakeGeo(): THREE.BufferGeometry {
  const p: number[] = [];
  const c: number[] = [];
  const strip = (x0: number, z0: number, w0: number, a0: number, x1: number, z1: number, w1: number, a1: number): void => {
    for (const [x, z, a] of [[x0, z0 - w0, 0], [x1, z1 - w1, 0], [x0, z0, a0], [x0, z0, a0], [x1, z1 - w1, 0], [x1, z1, a1], [x0, z0, a0], [x1, z1, a1], [x0, z0 + w0, 0], [x0, z0 + w0, 0], [x1, z1, a1], [x1, z1 + w1, 0]] as const) {
      p.push(x, 0, z);
      c.push(1, 1, 1, a);
    }
  };
  for (const s of [-1, 1]) {
    // 꼬리 물살: 안쪽의 짙은 띠와 바깥으로 갈라지는 두 갈래
    strip(6.6, s * 0.6, 0.8, 0.9, -5, s * 3.4, 1.1, 0.55);
    strip(-5, s * 3.4, 1.1, 0.55, -30, s * 8, 2, 0);
    strip(5.2, s * 1.4, 0.55, 0.75, -12, s * 5.2, 0.8, 0.35);
    strip(-12, s * 5.2, 0.8, 0.35, -42, s * 11, 1.6, 0);
    strip(7.4, s * 2.6, 0.32, 0.7, 2, s * 4.6, 0.5, 0.3);
    // 뱃머리가 밀어 올린 물벽: 흰 마루가 양옆으로 활처럼 휘어 오른다
    for (const [x, y, z, a] of [[7, 0.7, 1.1, 0], [7, 0, 1.6, 0.8], [-3.5, 0, 3.8, 0.4], [7, 0.7, 1.1, 0], [-3.5, 0, 3.8, 0.4], [-3.5, 0.4, 3, 0]] as const) {
      p.push(x, y, s * z);
      c.push(1, 1, 1, a);
    }
    for (const [x, y, z, a] of [[5.4, 0.9, 2.4, 0.7], [1, 0.4, 4, 0.3], [5.4, 0.9, 2.4, 0.7], [1, 0.4, 4, 0.3], [1, 0.2, 3.2, 0.2], [1, 0.2, 3.2, 0.2]] as const) {
      p.push(x, y, s * z);
      c.push(1, 1, 1, a);
    }
  }
  strip(-5, 0, 2.6, 0.95, -20, 0, 2.6, 0.4);
  strip(-20, 0, 2.6, 0.4, -44, 0, 3.6, 0);
  // 꼬리 바로 뒤에 남는 거품 얼룩
  strip(-6, 0, 3.2, 0.7, -16, 0, 3.4, 0.25);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(c, 4));
  return g;
}

/** 연기와 불빛의 판. 미리 곱한 색을 써서 가리는 연기와 더해지는 빛을 드로우콜 하나로 그린다. */
function puffMesh(time: { value: number }): THREE.InstancedMesh {
  const geo = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
  // aPuff: 종류(0 연기, 1 불빛, 2 불길), 씨앗, 세기
  geo.setAttribute('aPuff', new THREE.InstancedBufferAttribute(new Float32Array(POOL.puffs * 3), 3));
  const m = new THREE.InstancedMesh(geo, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, side: THREE.DoubleSide, uniforms: { uAir: AIR, uTime: time },
    vertexShader: /* glsl */ `
      attribute vec3 aPuff; varying vec3 vA; varying vec2 vUv; varying vec3 vP; varying float vTall;
      void main() {
        vA = aPuff; vUv = uv;
        vec3 c = instanceMatrix[3].xyz;
        vec2 s = vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz));
        vTall = s.y / s.x;
        vec2 r = normalize(vec2(cameraPosition.z - c.z, c.x - cameraPosition.x) + 1e-4);
        vP = c + vec3(r.x, 0.0, r.y) * position.x * s.x + vec3(0.0, position.y * s.y, 0.0);
        // 높이 오를수록 뭍 쪽으로 눕는다
        if (aPuff.x < 0.5) vP += vec3(0.42, 0.0, 0.16) * uv.y * uv.y * s.y * step(1.0, vTall);
        gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      ${HAZE_GLSL}
      ${NOISE_GLSL}
      uniform float uTime; varying vec3 vA; varying vec2 vUv; varying vec3 vP; varying float vTall;
      void main() {
        vec2 q = vec2(vUv.x - 0.5, vUv.y);
        vec3 ray = vP - cameraPosition;
        if (vA.x > 0.5 && vA.x < 1.5) {
          float d = length(vec2(q.x, q.y - 0.5)) * 2.0;
          float g = pow(max(1.0 - d, 0.0), 2.2) * vA.z * (1.0 - 0.6 * hazeAmount(ray));
          gl_FragColor = vec4(mix(vec3(1.0, 0.46, 0.14), vec3(1.0, 0.9, 0.66), g) * g * 1.8, 0.0);
          return;
        }
        float rise = uTime * (vTall > 1.0 ? 0.32 : 0.1);
        float n = sNoise(vec2(q.x * 3.0 + vA.y, q.y * 3.0 * max(vTall, 0.5) - rise * 3.0)) * 0.6 + sNoise(vec2(q.x * 8.0 - vA.y, q.y * 8.0 * max(vTall, 0.5) - rise * 7.0)) * 0.4;
        if (vA.x > 1.5) {
          float a = smoothstep(0.1, 0.55, n + 0.42 - q.y * 0.85 - abs(q.x) * 1.5) * vA.z;
          gl_FragColor = vec4(mix(vec3(1.0, 0.3, 0.05), vec3(1.0, 0.82, 0.4), a * (1.0 - q.y)) * a * 1.5, a * 0.35);
          return;
        }
        // 기둥은 위로 갈수록 퍼지고, 연막은 처음부터 넓다
        float w = vTall > 1.0 ? mix(0.12, 0.42, sqrt(q.y)) : 0.44;
        float a = smoothstep(w + 0.06, w * 0.35, abs(q.x) + (n - 0.5) * 0.34) * (1.0 - smoothstep(0.45, 1.0, q.y + (n - 0.5) * 0.4)) * smoothstep(0.0, 0.04, q.y);
        a *= vA.z * (vTall > 1.0 ? 0.82 : 0.6) * (0.55 + 0.45 * n);
        vec3 c = mix(AIR_DUST * (vTall > 1.0 ? 0.2 : 0.42), AIR_CLOUD * 0.4, n * (vTall > 1.0 ? 0.4 : 0.6));
        // 밑동은 불빛에 물든다
        c += vec3(1.0, 0.36, 0.08) * 0.5 * step(1.0, vTall) * smoothstep(0.16, 0.0, q.y) * n;
        c = mix(c, hazeColor(normalize(ray)), hazeAmount(ray) * 0.7);
        gl_FragColor = vec4(c * a, a);
      }`,
  }), POOL.puffs);
  m.frustumCulled = false;
  m.renderOrder = 3;
  return m;
}

/** 화면에 함께 있는 상륙정, 대형 상륙함, 먼 배, 물기둥, 연막의 수 */
export type WaveCounts = Record<'boats' | 'lst' | 'farShips' | 'splashes' | 'smoke', number>;
const NO_WAVE: WaveCounts = { boats: 0, lst: 0, farShips: 0, splashes: 0, smoke: 0 };

const m4 = new THREE.Matrix4();
const quat = new THREE.Quaternion();
const pos = new THREE.Vector3();
const size = new THREE.Vector3();
const euler = new THREE.Euler();
const hull = new THREE.Matrix4();
const sight = new THREE.Frustum();
const body = new THREE.Sphere();
/** 대형 상륙함의 램프: 문턱의 자리, 길이와 폭의 배율 */
const BIG = { x: 27.4, y: 1.7, long: 2.7, wide: 1.8 } as const;
/** 예광탄의 굵기를 정하는 눈의 자리 (해변 한가운데) */
const EYE = { x: -60, y: 4, z: 0 } as const;

/** 상륙정 물결, 대형 상륙함과 먼 함대, 연막과 물보라 (core/landingwave). 규칙에는 끼지 않는다. */
export class LandingWaveView {
  readonly group = new THREE.Group();
  /** 램프, 병력과 예광탄, 옆 모래밭의 적진 */
  readonly shore = new THREE.Group();
  private readonly boats = new Swarm(farCarGeo(), LANDERS);
  private readonly lsts = new Swarm(lstGeo(), LSTS.length, { haze: 0.55 });
  private readonly escorts = new Swarm(escortGeo(), FAR_SHIPS.length, { haze: 0.42 });
  private readonly cargos = new Swarm(cargoGeo(), FAR_SHIPS.length, { haze: 0.42 });
  private readonly wakes: THREE.InstancedMesh;
  private readonly puffs: THREE.InstancedMesh;
  private readonly ramps = new Swarm(carRampGeo(), LANDERS + LSTS.length);
  private readonly troops = new TroopView();
  private readonly shots = new Shots(ASSAULT.shots, 8);
  private smokes = 0;
  private splashes = 0;
  private afloat = 0;
  private state: AssaultState = NO_ASSAULT;
  /** 물결의 바다가 넓어진 배율 (core/landingrush). 상륙 전선이 켠다. */
  stretch = 1;
  /** 마지막으로 그린 상륙 시계 */
  clock = 0;

  /** splash: 물기둥을 세우는 메시(view/coast의 splashMesh) */
  constructor(time: { value: number }, private readonly splash: THREE.InstancedMesh) {
    this.wakes = new THREE.InstancedMesh(wakeGeo(), new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, opacity: 0.9, side: THREE.DoubleSide }), LANDERS + LSTS.length);
    this.wakes.frustumCulled = false;
    this.puffs = puffMesh(time);
    const flank = new THREE.Mesh(flankGeo(), new THREE.MeshLambertMaterial({ vertexColors: true }));
    this.group.add(this.boats.mesh, this.lsts.mesh, this.escorts.mesh, this.cargos.mesh, this.wakes, this.puffs, splash);
    // 소총탄이라 공중전의 탄보다 가늘다
    this.shots.mesh.geometry.scale(0.5, 0.5, 1);
    this.shore.add(this.ramps.mesh, this.troops.mesh, this.shots.mesh, flank);
  }
  /** 지금 화면에 함께 있는 수 */
  get counts(): WaveCounts {
    if (!this.group.visible) return NO_WAVE;
    return { boats: this.afloat, lst: this.lsts.mesh.count, farShips: this.escorts.mesh.count + this.cargos.mesh.count, splashes: this.splashes, smoke: this.smokes };
  }
  /** 닿은 배와 내린 램프, 뛰는 병력과 쏘는 병력 (core/landingassault) */
  get assault(): AssaultState {
    return this.group.visible ? this.state : NO_ASSAULT;
  }
  /** 판 하나: 밑변 가운데의 자리와 크기 */
  private puff(kind: 0 | 1 | 2, x: number, y: number, z: number, w: number, h: number, seed: number, k: number): void {
    const i = this.puffs.count;
    if (i >= POOL.puffs) return;
    this.puffs.setMatrixAt(i, m4.makeScale(w, h, 1).setPosition(x, y, z));
    (this.puffs.geometry.getAttribute('aPuff') as THREE.InstancedBufferAttribute).setXYZ(i, kind, seed, k);
    this.puffs.count++;
  }

  /** t: 상륙 시계(core/landingwave의 waveClock). live: 시계가 흐르는 중이라 물기둥과 섬광도 그린다. eye: 화면 밖의 병력과 램프는 그리지 않는다. */
  update(t: number, time: number, live: boolean, eye?: THREE.Camera): void {
    if (eye) sight.setFromProjectionMatrix(m4.multiplyMatrices(eye.projectionMatrix, eye.matrixWorldInverse));
    const seen = (p: { x: number; y: number; z: number }, r: number): boolean => !eye || sight.intersectsSphere(body.set(pos.set(p.x, p.y + 0.9, p.z), r));
    this.puffs.count = this.wakes.count = 0;
    this.clock = t;
    const wake = (x: number, z: number, yaw: number, k: number, big = 1): void => {
      if (k > 0.05) this.wakes.setMatrixAt(this.wakes.count++, m4.compose(pos.set(x, 0.5, z), quat.setFromAxisAngle(size.set(0, 1, 0), yaw), size.set(k * big, 1, (0.6 + 0.4 * k) * big)));
    };
    const { mesh: ramps } = this.ramps;
    const far = (x: number): number => farther(x, this.stretch);
    const poses = TROOPERS.map((_, i) => trooperAt(i, t));
    this.boats.begin();
    this.ramps.begin();
    this.troops.begin();
    for (let i = 0, seat = 0; i < LANDERS; i++) {
      const p = landerAt(i, t, time);
      if (i < WAVE_BOATS.length) p.x = far(p.x);
      const from = seat;
      while (TROOPERS[seat]?.lander === i) seat++;
      if (i === WAVE_BOATS.length) this.afloat = this.boats.mesh.count;
      if (!p.gone) {
        // 물 위에서는 뱃머리(-x)로 달리다가, 닿기 직전에 돌아서 후방 램프를 뭍으로 댄다
        const touch = touchAt(i);
        const turn = touch === Infinity ? 1 : 1 - smooth(touch - SPIN, touch + RAMP.wait, t);
        const yaw = p.yaw + Math.PI * turn;
        const lean = Math.cos(Math.PI * turn);
        // Swarm의 pitch는 x축, bank는 z축을 돈다
        this.boats.put({ x: p.x, y: p.y, z: p.z, yaw, pitch: p.roll * lean, bank: p.pitch * lean });
        wake(p.x, p.z, p.yaw, p.wake);
        hull.makeRotationFromEuler(euler.set(p.roll, yaw, p.pitch * lean)).setPosition(p.x, p.y, p.z);
        if (seen(p, CRAFT.len)) ramps.setMatrixAt(ramps.count++, m4.makeRotationZ(rampAngle(rampAt(i, t))).setPosition(CRAFT.len / 2, CRAFT.deck, 0).premultiply(hull));
      }
      for (let k = from; k < seat; k++) if (poses[k]!.state === 'aboard' ? !p.gone && seen(p, CRAFT.len / 2) : seen(poses[k]!, 2)) this.troops.put(TROOPERS[k]!, poses[k]!, hull, time);
    }
    this.lsts.begin();
    // 큰 배들도 물결에 뜬다: 옆으로 기우는 롤과 뱃머리가 오르내리는 피치, 앞뒤로 흔들리는 멍에
    const bobs = (i: number, k: number): { y: number; roll: number; pitch: number } => ({
      y: Math.sin(time * 0.5 + i * 2) * k, roll: Math.sin(time * 0.47 + i * 1.3) * 0.05 * (k / 0.22), pitch: Math.sin(time * 0.39 + i * 0.9) * 0.018 * (k / 0.22),
    });
    LSTS.forEach((_, i) => {
      const { speed, ...s } = lstAt(i, t);
      const { y, roll, pitch } = bobs(i, 0.22);
      this.lsts.put({ ...s, y, pitch: roll, bank: pitch });
      wake(s.x + 14, s.z, s.yaw, speed / PACE, 2.4);
      hull.makeRotationFromEuler(euler.set(roll, s.yaw, pitch)).setPosition(s.x, y, s.z);
      ramps.setMatrixAt(ramps.count++, m4.makeRotationZ(lerp(Math.PI / 2, -0.2, lstRampAt(i, t))).scale(size.set(BIG.long, 1, BIG.wide)).setPosition(BIG.x, BIG.y, 0).premultiply(hull));
    });
    this.lsts.end();
    this.boats.end();
    this.ramps.end();
    this.troops.end();
    this.wakes.visible = this.wakes.count > 0;
    this.wakes.instanceMatrix.needsUpdate = true;
    this.state = assaultAt(t, poses);
    const tracers = tracersAt(t, time, poses);
    this.shots.update(tracers.map(({ from: a, to: b, k }) => ({ x: lerp(a.x, b.x, k), y: lerp(a.y, b.y, k), z: lerp(a.z, b.z, k), vx: b.x - a.x, vy: b.y - a.y, vz: b.z - a.z })), EYE);
    this.escorts.begin();
    this.cargos.begin();
    FAR_SHIPS.forEach((s, i) => {
      const { y, roll, pitch } = bobs(i + 5, 0.3);
      this[s.kind === 'escort' ? 'escorts' : 'cargos'].put({ ...s, y, pitch: roll, bank: pitch });
    });
    this.escorts.end();
    this.cargos.end();

    const smoke = smokeAt(t, time);
    this.smokes = smoke.length;
    for (const s of smoke) this.puff(0, s.kind === 'boat' ? far(s.x) : s.x, s.y, s.z, s.w, s.h, s.seed, s.k);
    for (const l of WAVE_LOSS) {
      const p = boatAt(l.boat, t, time);
      if (p.burning >= 0 && !p.gone) this.puff(2, far(p.x) - 1, p.y + 1.2, p.z, 5.4, 5.8, l.boat, Math.min(1, p.burning * 2));
    }
    if (live) for (const f of flashesAt(t)) this.puff(1, f.x, f.y - f.size / 2, f.z, f.size, f.size, 0, f.k);
    // 총구의 불빛은 남은 판에만 얹는다
    for (const s of tracers) if (s.k < FLASH_K) this.puff(1, s.from.x, s.from.y - (s.foe ? 1.1 : 0.5), s.from.z, s.foe ? 2.2 : 1, s.foe ? 2.2 : 1, 0, 1 - s.k / FLASH_K);
    this.puffs.visible = this.puffs.count > 0;
    this.puffs.instanceMatrix.needsUpdate = this.puffs.geometry.getAttribute('aPuff').needsUpdate = true;

    const bursts = live ? burstsAt(t) : [];
    this.splashes = this.splash.count = bursts.length;
    const life = this.splash.geometry.getAttribute('aLife') as THREE.InstancedBufferAttribute;
    bursts.forEach((b, i) => {
      this.splash.setMatrixAt(i, m4.makeRotationY(b.x * 3).scale(size.setScalar(b.size)).setPosition(far(b.x), b.y, b.z));
      life.setXY(i, Math.min(0.999, b.age), b.kind === 'sand' ? 1 : b.kind === 'fire' ? 2 : 0);
    });
    this.splash.visible = bursts.length > 0;
    this.splash.instanceMatrix.needsUpdate = life.needsUpdate = true;
  }
}
