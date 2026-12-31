import * as THREE from 'three';
import { mergeVertices, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { HALF_X, HALF_Z, STREAM, type Layout, type Prop } from '../core/layout';
import type { Point } from '../core/conquest';
import type { Sim } from '../core/sim';
import type { Beach } from '../core/normandy';
import type { Tier } from '../core/quality';
import { DEFAULT_ENV, ENVIRONMENTS, type Environment } from '../core/environment';
import { damp, mulberry32, noise2, smooth } from '../core/math';
import { AIR, HAZE_GLSL, makeSky, makeSunGlow, setAir, SUN } from './atmosphere';
import { BeachView } from './beach';
import { addSurface, GeoBuilder, hiddenFaces, shadowRange, WET } from './build';
import { contactMap, DETAIL_GLSL, detailUniforms, sharpen } from './detail';
import { CoverView } from './covers';
import { flagAtlas, foliage, groundTexture, softDot } from './textures';
import { Weather } from './weather';

export const TEAM_COLOR = { ally: 0x3c9dff, enemy: 0xff4c38, neutral: 0xd2d3d6 } as const;
const LAMP = 0xffb566;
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

/** 모든 나무가 함께 쓰는 줄기와 굵은 가지 */
const trunkGeo = (): THREE.BufferGeometry =>
  new GeoBuilder()
    .geo(new THREE.CylinderGeometry(0.1, 0.21, 2.5, 8, 1, true), place(0, 1.2, 0), 0x57422f, 1, true)
    .geo(new THREE.CylinderGeometry(0.2, 0.36, 0.35, 8, 1, true), place(0, 0.12, 0), 0x4d3a29, 1, true)
    .limb(0, 1.7, 0, 0.62, 2.45, 0.2, 0.075, 0.035, 0x57422f, 6, 0)
    .limb(0, 1.85, 0, -0.55, 2.55, -0.28, 0.07, 0.03, 0x57422f, 6, 0)
    .build();

/**
 * 잎이 그려진 카드를 뭉치 겉에 흩어 꽂은 수관. 법선은 뭉치의 바깥을 향하게 해 덩어리째 부드럽게 빛을 받는다.
 * far: 맵 밖 배경용. 카드를 크게 줄이고 줄기까지 한 덩어리로 만든다.
 */
function leafGeo(pine: boolean, far: boolean): THREE.BufferGeometry {
  const rng = mulberry32(pine ? 5 : 9);
  const [pos, nor, col, uv]: number[][] = [[], [], [], []];
  const [v, n, side, up, out] = Array.from({ length: 5 }, () => new THREE.Vector3()) as [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3];
  /** 가운데(c)에서 up 쪽으로 h, side 쪽으로 w인 카드 한 장 */
  const card = (c: THREE.Vector3, w: number, h: number, u0: number, tone: (y: number) => number): void => {
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]] as const) {
      v.copy(c).addScaledVector(side, (a * w) / 2).addScaledVector(up, (b * h) / 2);
      pos.push(v.x, v.y, v.z);
      nor.push(n.x, n.y, n.z);
      const k = tone(v.y);
      col.push(k, k, k);
      // 무늬 맨 위 모서리는 줄기용 민무늬 조각(lump)이라 카드에서는 뺀다
      uv.push(u0 + (a + 1) / 4, (b + 1) * 0.465);
    }
  };
  /** 속을 메우거나 줄기로 쓰는 막힌 덩어리 */
  const lump = (g: THREE.BufferGeometry, at: THREE.Matrix4, c: readonly [number, number, number]): void => {
    const q = g.toNonIndexed();
    const [p, r] = [q.getAttribute('position'), q.getAttribute('normal')];
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(at);
      pos.push(v.x, v.y, v.z);
      nor.push(r.getX(i), r.getY(i), r.getZ(i));
      col.push(...c);
      uv.push(0.01, 0.98);
    }
  };
  const mid = new THREE.Vector3();
  if (far) lump(new THREE.CylinderGeometry(0.12, 0.22, 2, 4, 1, true), place(0, 0.95, 0), [0.3, 0.22, 0.15]);
  if (pine) {
    lump(new THREE.ConeGeometry(0.75, 4.4, far ? 5 : 7, 1, true), place(0, 3, 0), [0.16, 0.16, 0.16]);
    const tiers = far ? 3 : 6;
    for (let t = 0; t < tiers; t++) {
      const f = t / (tiers - 1);
      const [y, r, count] = [1.25 + f * 3.7, 1.75 * (1 - f) + 0.4, far ? 4 : 8];
      for (let i = 0; i < count; i++) {
        const a = ((i + (t % 2) / 2 + rng() * 0.3) / count) * Math.PI * 2;
        out.set(Math.cos(a), 0, Math.sin(a));
        // 가지는 밖으로 갈수록 처진다. 카드의 위쪽이 줄기에 붙는다.
        up.set(-out.x, 0.55 + f * 0.6, -out.z).normalize();
        side.set(-out.z, 0, out.x);
        n.set(out.x, 0.75, out.z).normalize();
        mid.set(out.x * r * 0.52, y - r * 0.12, out.z * r * 0.52);
        card(mid, r * 1.25, r * 1.35, 0.5, (q) => 0.42 + 0.58 * f + (q - y) * 0.12);
      }
    }
  } else {
    // 밝기만 담고 색은 인스턴스마다 물들인다 (초록·단풍 공용)
    const blobs = [[0, 2.85, 0, 1.15], [0.78, 2.4, 0.3, 0.82], [-0.72, 2.45, -0.35, 0.86], [0.1, 3.6, 0.1, 0.8], [-0.25, 2.3, 0.78, 0.7], [0.3, 2.35, -0.8, 0.7]] as const;
    for (const [x, y, z, r] of far ? blobs.slice(0, 4) : blobs) {
      const count = far ? 4 : 13;
      for (let i = 0; i < count; i++) {
        const h = 1 - (2 * (i + 0.5)) / count;
        const a = i * 2.4 + x * 5;
        const s = Math.sqrt(1 - h * h);
        out.set(Math.cos(a) * s, h, Math.sin(a) * s);
        mid.set(x, y, z).addScaledVector(out, r * 0.62);
        side.set(rng() - 0.5, rng() - 0.5, rng() - 0.5).cross(out).normalize();
        up.crossVectors(out, side);
        // 조금 비스듬히 꽂아 옆에서 보아도 비어 보이지 않게 한다
        up.addScaledVector(out, 0.5 + rng() * 0.6).normalize();
        n.set(mid.x, (mid.y - 2.6) * 1.1, mid.z).normalize().lerp(out, 0.45).normalize();
        const size = r * (far ? 2 : 1.45);
        card(mid, size, size, 0, (q) => 0.45 + Math.min(1, Math.max(0, (q - 1.5) / 2.6)) * 0.62);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  for (const [k, a, size] of [['position', pos, 3], ['normal', nor, 3], ['color', col, 3], ['uv', uv, 2]] as const) g.setAttribute(k, new THREE.Float32BufferAttribute(a, size));
  g.computeBoundingSphere();
  return g;
}

/** 잎이 바람에 일렁이고, 햇빛을 등지면 비쳐 보인다 */
function addLeaves(m: THREE.Material, time: { value: number }): void {
  m.onBeforeCompile = (s) => {
    detailUniforms(s.uniforms);
    s.uniforms.uTime = time;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLeaf; uniform float uTime;')
      .replace('#include <begin_vertex>', /* glsl */ `#include <begin_vertex>
        vLeaf = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
        transformed.xz += vec2(sin(uTime * 1.7 + vLeaf.x * 0.6 + position.y * 2.0), cos(uTime * 1.3 + vLeaf.z * 0.7 + position.x * 2.0)) * 0.035 * smoothstep(1.2, 3.5, position.y);`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vLeaf;${DETAIL_GLSL}`)
      .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
        diffuseColor.rgb *= 0.62 + sCloud(vLeaf.xz * 0.21 + vLeaf.y * 0.13) * 0.76;`)
      // 양면 재질은 뒷면의 법선을 뒤집지만, 수관은 앞뒤 없이 바깥을 향해야 한다
      .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;');
  };
}

/** 여러 평면으로 깎아 낸 바위. 모서리는 조금 무디다. */
function rockGeo(): THREE.BufferGeometry {
  const rng = mulberry32(23);
  const cuts = Array.from({ length: 15 }, () => [new THREE.Vector3(rng() - 0.5, (rng() - 0.5) * 0.8, rng() - 0.5).normalize(), 0.62 + rng() * 0.3] as const);
  const g = new THREE.IcosahedronGeometry(1, 4);
  const p = g.getAttribute('position');
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    let r = 1.05;
    for (const [n, d] of cuts) {
      const k = v.dot(n);
      if (k > 0.05) r = Math.min(r, d / k);
    }
    r *= 0.97 + noise2(v.x * 4 + v.y * 3 + 9, v.z * 4 + 5) * 0.09;
    p.setXYZ(i, v.x * r * 0.98, v.y * r * 0.76, v.z * r * 0.9);
  }
  g.deleteAttribute('uv');
  g.deleteAttribute('normal');
  const soft = toCreasedNormals(mergeVertices(g, 1e-3), 0.55);
  return new GeoBuilder().geo(soft, new THREE.Matrix4(), 0x8a8175, 1, true).build();
}

/** 풀 한 포기: 끝이 휘는 잎 여럿. 멀리서는 땅의 무늬에 묻힌다. */
function tuftGeo(): THREE.BufferGeometry {
  const rng = mulberry32(41);
  const [pos, col, nor]: number[][] = [[], [], []];
  const [lo, hi, dry] = [new THREE.Color(0x2c3914), new THREE.Color(0x737b36), new THREE.Color(0x9a8f55)];
  const c = new THREE.Color();
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * 6.283 + rng() * 0.7;
    const [r, h, w, bend] = [rng() * 0.16, 0.2 + rng() * 0.3, 0.013 + rng() * 0.012, 0.08 + rng() * 0.2];
    const [dx, dz] = [Math.cos(a), Math.sin(a)];
    const at = (t: number, k: number): [number, number, number] => [dx * (r + bend * t * t) - dz * w * k, h * t, dz * (r + bend * t * t) + dx * w * k];
    const tip = rng() < 0.3 ? dry : hi;
    for (const [t, k] of [[0, -1], [0, 1], [0.6, 0.7], [0, -1], [0.6, 0.7], [0.6, -0.7], [0.6, -0.7], [0.6, 0.7], [1, 0]] as const) {
      pos.push(...at(t, k));
      c.copy(lo).lerp(tip, t);
      col.push(c.r, c.g, c.b);
      nor.push(dx * 0.25, 1, dz * 0.25);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  // 법선을 위로 고정해 바닥과 같은 밝기로 보이게 한다
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  return g;
}
/** 넓은 풀밭: 카메라 둘레의 포기만 골라 그린다 */
class Meadow {
  readonly mesh: THREE.InstancedMesh;
  private readonly cells = new Map<string, number[]>();
  private readonly all: Float32Array;
  private readonly tint: Float32Array;
  private reach = 0;
  private sparse = 1;
  private at = '';

  constructor(mat: THREE.Material, props: readonly Prop[]) {
    const src = instanced(tuftGeo(), mat, props, (p, o) => o.scale.setScalar(p.s * 1.05), (p, c) => c.setHex(p.kind ? 0xffd9a0 : 0xffffff));
    this.all = src.instanceMatrix.array as Float32Array;
    this.tint = src.instanceColor!.array as Float32Array;
    this.mesh = new THREE.InstancedMesh(src.geometry, mat, props.length);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(props.length * 3), 3);
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    props.forEach((p, i) => {
      const k = Meadow.key(p.x, p.z);
      const c = this.cells.get(k);
      if (c) c.push(i);
      else this.cells.set(k, [i]);
    });
  }
  private static key(x: number, z: number): string {
    return `${Math.floor(x / 6)},${Math.floor(z / 6)}`;
  }
  setQuality(t: Tier): void {
    this.reach = t.grass;
    this.sparse = t.sparse;
    this.at = '';
  }
  /** 6m 칸을 넘어설 때만 다시 고른다 */
  update(eye: THREE.Vector3): void {
    const key = Meadow.key(eye.x, eye.z);
    if (key === this.at) return;
    this.at = key;
    const [to, col] = [this.mesh.instanceMatrix, this.mesh.instanceColor!];
    let n = 0;
    for (let x = eye.x - this.reach; x <= eye.x + this.reach; x += 6) {
      for (let z = eye.z - this.reach; z <= eye.z + this.reach; z += 6) {
        if (Math.hypot(x - eye.x, z - eye.z) > this.reach) continue;
        for (const i of this.cells.get(Meadow.key(x, z)) ?? []) {
          if (i % this.sparse) continue;
          (to.array as Float32Array).set(this.all.subarray(i * 16, i * 16 + 16), n * 16);
          (col.array as Float32Array).set(this.tint.subarray(i * 3, i * 3 + 3), n * 3);
          n++;
        }
      }
    }
    this.mesh.count = n;
    to.needsUpdate = col.needsUpdate = true;
  }
}
const sway = (m: THREE.Material, time: { value: number }): void => {
  m.onBeforeCompile = (s) => {
    s.uniforms.uTime = time;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;').replace('#include <begin_vertex>', /* glsl */ `#include <begin_vertex>
      vec3 gAt = instanceMatrix[3].xyz;
      transformed.xz += vec2(sin(uTime * 2.1 + gAt.x * 0.5), cos(uTime * 1.6 + gAt.z * 0.6)) * position.y * position.y * 0.28;`);
    s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;');
  };
};

function hills(): THREE.BufferGeometry {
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
    return new THREE.Vector3(x, y, z);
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
    uniforms: { map: { value: softDot() }, uTime: time, uScale: { value: 600 }, uGain: { value: 0.7 } },
    vertexShader: /* glsl */ `
      attribute float aSize; attribute float aBlink; varying vec3 vC; uniform float uTime, uScale;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vC = color * mix(1.0, step(0.55, fract(uTime * 0.7 + position.x)), aBlink);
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

function waterMaterial(time: { value: number }): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    uniforms: detailUniforms({ uTime: time, uAir: AIR }),
    vertexShader: /* glsl */ `
      varying vec3 vP;
      void main() { vP = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0); }`,
    fragmentShader: /* glsl */ `
      ${HAZE_GLSL}
      varying vec3 vP; uniform float uTime;
      ${DETAIL_GLSL}
      void main() {
        vec3 ray = vP - cameraPosition;
        float dist = length(ray);
        vec3 V = ray / dist;
        vec2 uv = vP.xz * vec2(0.9, 0.55);
        float a = sNoise(uv * 2.0 + vec2(0.0, -uTime * 0.9)) - 0.5;
        float b = sNoise(uv * 4.3 + vec2(uTime * 0.3, -uTime * 1.3)) - 0.5;
        vec3 N = normalize(vec3((a + b) * 0.28, 1.0, (a - b) * 0.28));
        vec3 R = reflect(V, N);
        float fres = 0.12 + 0.88 * pow(1.0 - max(dot(-V, N), 0.0), 3.0);
        vec3 sky = mix(hazeColor(R), AIR_WATER_SKY, smoothstep(0.08, 0.7, R.y));
        vec3 c = mix(AIR_WATER_DEEP, sky, fres);
        c += AIR_GLINT * pow(max(dot(R, SUN), 0.0), 90.0);
        float edge = min(vP.x - ${STREAM.x0.toFixed(1)}, ${STREAM.x1.toFixed(1)} - vP.x);
        float foam = smoothstep(0.62, 0.75, sNoise(uv * 3.0 + vec2(0.0, -uTime * 0.7)) + smoothstep(1.4, 0.0, edge) * 0.3);
        c = mix(c, AIR_FOAM, foam * 0.35);
        c = mix(c, hazeColor(V), hazeAmount(ray));
        gl_FragColor = vec4(c, 0.86 * smoothstep(-0.2, 0.9, edge));
      }`,
  });
}

export class World {
  readonly scene = new THREE.Scene();
  readonly time = { value: 0 };
  readonly sun: THREE.DirectionalLight;
  private readonly sky: THREE.Mesh;
  private readonly glow: THREE.Points;
  /** 거점 깃발 3장 뒤에 기지 깃발이 이어지는 한 배치 */
  private flags!: THREE.InstancedMesh;
  private readonly flagAt: { x: number; y: number; z: number; y0: number; color: THREE.Color }[] = [];
  private readonly covers: CoverView;
  private readonly sunGlow = makeSunGlow();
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
  private readonly posts: { x: number; y: number; z: number; point: number }[];
  private readonly weather: Weather;

  private readonly beach: BeachView | null = null;
  private readonly grass: Meadow;

  /** beach: 노르망디 지도. 주면 도시의 바닥·산·개울·깃발 대신 해변을 깐다. */
  constructor(layout: Layout, points: readonly Point[], mobile: boolean, beach?: Beach) {
    const scene = this.scene;
    this.weather = new Weather(this.time, mobile);
    // 색과 밀도는 교체한 fog 청크가 uAir에서 읽는다. 여기서는 안개를 켜기만 한다.
    scene.fog = new THREE.FogExp2(0xffffff);

    // --- 조명: 직사광 + 하늘/지면 반구광 + 약한 환경광. 색과 세기는 setEnvironment가 정한다. ---
    this.sun = new THREE.DirectionalLight();
    this.sun.castShadow = true;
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
      const k = `${Math.floor(x / CHUNK)},${Math.floor((z + CHUNK_Z) / CHUNK)}`;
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

    if (beach) {
      this.beach = new BeachView(beach, this.time, mobile);
      scene.add(this.beach.group);
    } else this.cityFloor(mobile, layout);

    // --- 인스턴스 소품 ---
    const propMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    addSurface(propMat, false, !mobile);
    const add = (m: THREE.InstancedMesh, cast = true): void => {
      m.castShadow = cast;
      m.receiveShadow = true;
      scene.add(m);
    };
    // 맵 안 나무: 줄기 / 침엽 / 활엽. 맵 밖 숲: 단순화한 침엽 / 활엽 (그림자 없음)
    const [hx, hz] = beach ? [105, 48] : [HALF_X, HALF_Z];
    const inside = (t: Prop): boolean => Math.abs(t.x) < hx && Math.abs(t.z) < hz;
    const near = layout.trees.filter(inside);
    const outer = layout.trees.filter((t) => !inside(t));
    const stand = (p: Prop, o: THREE.Object3D): void => {
      o.position.y = beach ? p.y : inside(p) ? 0 : this.outerHeight(p.x, p.z) - 0.4;
      o.scale.set(p.s, p.s * (0.9 + ((p.r * 7) % 1) * 0.3), p.s);
    };
    const tint = (p: Prop, c: THREE.Color): void => {
      const [u, v] = [(p.r * 3) % 1, (p.r * 11) % 1];
      if (p.kind === 0) c.setHSL(0.34 + u * 0.05, 0.3, 0.3 + v * 0.08);
      else if (p.kind === 1) c.setHSL(0.215 + u * 0.05, 0.42, 0.38 + v * 0.08);
      else c.setHSL(0.06 + u * 0.035, 0.66, 0.46 + v * 0.06);
    };
    const leafMat = new THREE.MeshLambertMaterial({ vertexColors: true, map: foliage(), alphaTest: 0.4, side: THREE.DoubleSide });
    addLeaves(leafMat, this.time);
    add(instanced(trunkGeo(), propMat, near, stand));
    for (const [set, far] of [[near, false], [outer, true]] as const) {
      for (const pine of [true, false]) add(instanced(leafGeo(pine, far), leafMat, set.filter((t) => (t.kind === 0) === pine), stand, tint), !far);
    }
    add(instanced(rockGeo(), propMat, layout.rocks, (p, o) => o.rotation.set(p.r, p.r * 2, p.r * 0.5), (p, c) => c.setScalar(0.85 + ((p.r * 5) % 1) * 0.3)));

    this.covers = new CoverView(layout.covers);
    scene.add(this.covers.group);

    const blade = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    sway(blade, this.time);
    this.grass = new Meadow(blade, layout.tufts);
    scene.add(this.grass.mesh);

    // 밤에만 켜는 점광원. 전장의 등불 전부가 아니라 가까운 몇 개만 옮겨 다니며 비춘다.
    this.posts = [
      ...layout.lamps.filter((l) => l.kind === 0).map(({ x, y, z }) => ({ x, y: y - 0.4, z, point: -1 })),
      ...points.map(({ x, y, z }, point) => ({ x, y: y + 5, z, point })),
    ];
    this.street = Array.from({ length: mobile ? 2 : 4 }, () => new THREE.PointLight(LAMP, 0, 24, 1.5));
    scene.add(...this.street, this.weather.mesh);

    this.glow = glows(layout.lamps, [0xffb65c, 0xff3a22], this.time);
    scene.add(this.glow);

    if (!beach) this.addFlags(layout, points);
    this.setEnvironment(ENVIRONMENTS[DEFAULT_ENV]);
  }

  /** 도시 전장의 바닥, 둘레 산, 개울 */
  private cityFloor(mobile: boolean, layout: Layout): void {
    const { scene } = this;
    const gmat = new THREE.MeshStandardMaterial({ map: groundTexture(), roughness: 0.94, metalness: 0 });
    addSurface(gmat, true, !mobile, { map: contactMap(layout.solids, () => 0, HALF_X, HALF_Z), hx: HALF_X, hz: HALF_Z });
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(HALF_X * 2, HALF_Z * 2).rotateX(-Math.PI / 2), gmat);
    ground.receiveShadow = true;
    scene.add(ground);
    const hillMesh = new THREE.Mesh(hills(), new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
    scene.add(hillMesh);

    const water = new THREE.Mesh(
      new THREE.PlaneGeometry(STREAM.x1 - STREAM.x0, HALF_Z - STREAM.z0).rotateX(-Math.PI / 2),
      waterMaterial(this.time),
    );
    water.position.set((STREAM.x0 + STREAM.x1) / 2, 0.05, (STREAM.z0 + HALF_Z) / 2);
    scene.add(water);
  }

  setQuality(t: Tier): void {
    const { shadow } = this.sun;
    if (shadow.mapSize.x !== t.shadow) {
      shadow.mapSize.set(t.shadow, t.shadow);
      shadow.map?.dispose();
      shadow.map = null;
    }
    this.grass.setQuality(t);
    sharpen(t.film);
  }

  setEnvironment(e: Environment): void {
    this.env = e;
    setAir(e);
    this.sun.color.setHex(e.sun.color);
    this.sun.intensity = e.sun.power;
    this.sun.shadow.intensity = e.shadow.depth;
    this.sun.shadow.radius = e.shadow.blur;
    this.hemi.color.setHex(e.sky.top);
    this.hemi.groundColor.setHex(e.sky.ground);
    this.hemi.intensity = e.sky.power;
    this.ambient.color.setHex(e.ambient.color);
    this.ambient.intensity = e.ambient.power;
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
      const { p, d } = near[i]!;
      const owner = sim.points[p.point]?.owner;
      l.position.set(p.x, p.y, p.z);
      l.color.setHex(owner ? TEAM_COLOR[owner] : LAMP);
      l.intensity = this.env.street * (owner ? 60 : 85) * (1 - smooth(edge * 0.75, edge, d));
    });
  }

  private outerHeight(x: number, z: number): number {
    // hills()의 안쪽 경사를 대략 따라간다 (숲이 뜨거나 묻히지 않을 정도)
    const m = Math.max(Math.abs(x) / HALF_X, Math.abs(z) / HALF_Z);
    return Math.max(0, m - 1.12) * 7;
  }

  private addFlags(layout: Layout, points: readonly Point[]): void {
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
      for (let k = p.y > 2 ? 2 : 1; k > 0; k--) this.ringOf.push(i);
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
      this.zones.setMatrixAt(k, at(p.x, this.ringOf[k - 1] === i ? p.y + 0.03 : 0.06, p.z, p.r, 1.7));
      this.zones.setColorAt(k, tmpColor.set(0xffffff));
    });
    this.scene.add(this.zones);

    layout.flags.forEach((q, i) => {
      this.flags.setMatrixAt(points.length + i, at(q.x, q.y - 0.8, q.z, 0.72, 0.72));
      this.flags.setColorAt(points.length + i, tmpColor.setHex(TEAM_COLOR[q.team]));
    });
  }

  update(dt: number, sim: Sim, camera: THREE.PerspectiveCamera, focus: THREE.Vector3, viewH: number): void {
    this.time.value += dt;
    this.covers.update(sim);
    this.grass.update(camera.position);
    this.sky.position.copy(camera.position);
    this.sunGlow.position.copy(camera.position).addScaledVector(SUN, 420);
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

    if (this.beach) return this.beach.update(sim.mission, this.time.value);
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
        this.zones.setColorAt(n, f.color);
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
