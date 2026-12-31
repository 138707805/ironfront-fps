import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { GeoBuilder } from './build';

/** 편의 색: 옷, 조끼, 철모, 팔띠 */
export interface Garb {
  cloth: number;
  vest: number;
  helmet: number;
  accent: number;
}
export const FOE_GARB: Garb = { cloth: 0x6b5a48, vest: 0x34302b, helmet: 0x4a4238, accent: 0xff7a2f };
export const ALLY_GARB: Garb = { cloth: 0x566a7e, vest: 0x262f3b, helmet: 0x34465a, accent: 0x2f9dff };
export interface Stand {
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** 총을 겨눈 상하 각 */
  aim?: number;
  /** 걷는 걸음(라디안). 0이면 서 있다. */
  stride?: number;
  /** 쓰러진 정도 0..1 */
  fall?: number;
  /** 앉은 정도 0..1. 해치 위의 승무원은 허리 아래가 보이지 않는다. */
  sit?: number;
}
const HIP = 0.86;
const SHOULDER = 1.36;
const [SKIN, IRON, BOOT] = [0xd6a27c, 0x23272c, 0x2a2622];

/** 다리와 몸통, 머리. 발밑이 원점이고 앞이 -z다. aLeg: 다리 ±1, 몸통 0 */
function bodyGeo(g: Garb): THREE.BufferGeometry {
  const part = (leg: number, draw: (b: GeoBuilder) => void): THREE.BufferGeometry => {
    const b = new GeoBuilder();
    draw(b);
    const q = b.build();
    return q.setAttribute('aLeg', new THREE.Float32BufferAttribute(new Float32Array(q.getAttribute('position').count).fill(leg), 1));
  };
  return mergeGeometries([
    part(0, (b) => b.b(0, 1.12, 0, 0.42, 0.62, 0.26, g.cloth).b(0, 1.2, 0, 0.47, 0.42, 0.33, g.vest).b(0, 1.2, 0.25, 0.34, 0.44, 0.18, 0x5a5644).b(0.25, 1.32, 0, 0.09, 0.14, 0.2, g.accent).b(0, 1.57, -0.02, 0.18, 0.2, 0.2, SKIN).ball(0, 1.68, 0.01, 0.175, g.helmet, 6, 1, 0.8, 1.1)),
    ...[-1, 1].map((s) => part(s, (b) => b.b(s * 0.12, 0.52, 0, 0.18, 0.7, 0.19, g.cloth).b(s * 0.12, 0.12, -0.04, 0.17, 0.24, 0.28, BOOT))),
  ])!;
}
/** 어깨가 원점인 두 팔과 소총. -z를 겨눈다. bare: 총을 빼고 팔만. */
function armsGeo(g: Garb, bare: boolean): THREE.BufferGeometry {
  const b = new GeoBuilder().b(0.2, -0.05, -0.2, 0.13, 0.13, 0.46, g.cloth, 0.15, 0.3).b(-0.15, -0.07, -0.26, 0.13, 0.13, 0.52, g.cloth, 0.12, -0.35);
  if (bare) return b.build();
  return b
    .b(0.05, 0.02, -0.4, 0.06, 0.11, 0.62, IRON).b(0.05, -0.1, -0.34, 0.05, 0.18, 0.09, IRON).tube(0.05, 0.03, -0.86, 0.02, 0.36, IRON, 5).b(0.05, 0.02, -0.02, 0.06, 0.12, 0.2, 0x4a3a2a)
    .build();
}
const m4 = new THREE.Matrix4();
const base = new THREE.Matrix4();
const pos = new THREE.Vector3();
const quat = new THREE.Quaternion();
const euler = new THREE.Euler(0, 0, 0, 'YXZ');
const size = new THREE.Vector3();

/** 가까이에서 보는 저폴리 병사 여럿. 몸과 팔, 드로우콜 두 번이다. */
export class Figures {
  readonly group = new THREE.Group();
  private readonly body: THREE.InstancedMesh;
  private readonly arms: THREE.InstancedMesh;
  private readonly pose: THREE.InstancedBufferAttribute;

  constructor(max: number, garb: Garb, emissive = 0x0c0e11, bare = false) {
    this.pose = new THREE.InstancedBufferAttribute(new Float32Array(max), 1).setUsage(THREE.DynamicDrawUsage);
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true, emissive });
    mat.onBeforeCompile = (s) => {
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aLeg, aStep;')
        .replace('#include <beginnormal_vertex>', /* glsl */ `#include <beginnormal_vertex>
          float turn = aLeg * aStep;
          mat2 bend = mat2(cos(turn), sin(turn), -sin(turn), cos(turn));
          objectNormal.yz = bend * objectNormal.yz;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>\nvec2 hip = vec2(${HIP.toFixed(2)}, 0.0);\ntransformed.yz = hip + bend * (transformed.yz - hip);`);
    };
    mat.customProgramCacheKey = () => 'figures';
    this.body = new THREE.InstancedMesh(bodyGeo(garb).setAttribute('aStep', this.pose), mat, max);
    this.arms = new THREE.InstancedMesh(armsGeo(garb, bare), new THREE.MeshLambertMaterial({ vertexColors: true, emissive }), max);
    for (const m of [this.body, this.arms]) {
      m.frustumCulled = false;
      m.castShadow = true;
      m.count = 0;
      this.group.add(m);
    }
  }
  get count(): number {
    return this.body.count;
  }
  begin(): void {
    this.body.count = this.arms.count = 0;
  }
  /** 두 팔의 자리를 돌려준다. 다음에 부를 때까지만 쓴다. */
  put({ x, y, z, yaw, aim = 0, stride = 0, fall = 0, sit = 0 }: Stand): THREE.Matrix4 | null {
    const i = this.body.count;
    if (i >= this.body.instanceMatrix.count) return null;
    this.body.count = this.arms.count = i + 1;
    this.pose.setX(i, stride ? Math.sin(stride) * 0.65 : sit ? 0.9 * sit : 0.16);
    base.compose(pos.set(x, y - sit * 0.36 + fall * 0.16, z), quat.setFromEuler(euler.set(fall * 1.5, yaw, fall * 0.3)), size.setScalar(1));
    this.body.setMatrixAt(i, base);
    this.arms.setMatrixAt(i, m4.compose(pos.set(0, SHOULDER, 0), quat.setFromEuler(euler.set(aim, 0, 0)), size.setScalar(1)).premultiply(base));
    return m4;
  }
  end(): void {
    this.group.visible = this.body.count > 0;
    for (const m of [this.body, this.arms]) m.instanceMatrix.needsUpdate = true;
    this.pose.needsUpdate = true;
  }
}
