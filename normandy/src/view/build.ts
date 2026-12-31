import * as THREE from 'three';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { VBox, VCyl } from '../core/layout';
import { DETAIL_GLSL, detailUniforms } from './detail';

const FACES: [number[], number[][]][] = [
  [[1, 0, 0], [[1, -1, 1], [1, -1, -1], [1, 1, -1], [1, 1, 1]]],
  [[-1, 0, 0], [[-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]]],
  [[0, 1, 0], [[-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1]]],
  [[0, -1, 0], [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]]],
  [[0, 0, 1], [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]]],
  [[0, 0, -1], [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]]],
];

const col = new THREE.Color();
const v = new THREE.Vector3();
const nrm = new THREE.Vector3();
const mat = new THREE.Matrix4();
const nmat = new THREE.Matrix3();
const eul = new THREE.Euler();
const quat = new THREE.Quaternion();
const one = new THREE.Vector3(1, 1, 1);
const pos = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
function roundRect(w: number, h: number, r: number): THREE.Shape {
  const [x, y, q] = [w / 2 - r, h / 2 - r, Math.PI / 2];
  return new THREE.Shape().absarc(x, y, r, 0, q).absarc(-x, y, r, q, q * 2).absarc(-x, -y, r, q * 2, q * 3).absarc(x, -y, r, q * 3, q * 4) as THREE.Shape;
}

/**
 * 정점 색 박스·메시를 하나의 지오메트리로 합친다. 바닥 근처와 아랫면을 어둡게 해 AO를 흉내낸다.
 * bevel을 주면 박스 법선을 모서리 쪽으로 기울여, 면을 늘리지 않고도 모서리가 둥글게 깎인 듯 빛을 받는다.
 */
export class GeoBuilder {
  private p: number[] = [];
  private n: number[] = [];
  private c: number[] = [];
  /** 정점마다 벽돌 벽인지 (1) 아닌지 (0) */
  private k: number[] = [];
  private idx: number[] = [];
  /** 그림자를 드리우지 않는 잔부품의 인덱스 */
  private fine: number[] = [];

  private kind = 0;

  /** lean: 둥근 부품의 면 수에 곱하는 비율. 폰에서 멀리 있는 병사에 쓴다. */
  constructor(private readonly ao = false, private readonly bevel = 0, private readonly lean = 1) {}

  private seg(n: number): number {
    return this.lean === 1 ? n : Math.max(5, Math.round(n * this.lean));
  }

  private vert(x: number, y: number, z: number, nx: number, ny: number, nz: number, k: number): void {
    if (this.ao) {
      k *= 0.6 + 0.4 * Math.min(1, Math.max(0, y) / 1.1);
      if (ny < -0.5) k *= 0.62;
    }
    this.p.push(x, y, z);
    this.n.push(nx, ny, nz);
    this.c.push(col.r * k, col.g * k, col.b * k);
    this.k.push(this.kind);
  }

  /** hidden: 다른 박스에 완전히 가려 그릴 필요가 없는 면 (FACES 순서 비트) */
  box(b: VBox, gain = 1, hidden = 0): this {
    col.setHex(b.c);
    this.kind = b.brick ? 1 : 0;
    eul.set(b.rx ?? 0, b.ry ?? 0, b.rz ?? 0);
    mat.compose(pos.set(b.x, b.y, b.z), quat.setFromEuler(eul), one);
    // 박스마다 미세한 명도 차이 → 같은 색이라도 면이 구분된다
    const j = Math.sin(b.x * 12.9898 + b.y * 4.1 + b.z * 78.233) * 43758.5453;
    const tint = gain * (0.96 + (j - Math.floor(j)) * 0.08);
    const dims = [b.w, b.h, b.d].sort((p, q) => q - p);
    // 가는 테두리·리브의 그림자는 본체 그림자에 묻힌다. 기둥과 긴 난간은 남긴다.
    const idx = dims[1]! >= 0.3 || b.h >= 2.7 || dims[0]! >= 10 || !this.ao ? this.idx : this.fine;
    FACES.forEach(([fn, corners], face) => {
      if (hidden & (1 << face)) return;
      nrm.set(fn[0]!, fn[1]!, fn[2]!).applyQuaternion(quat);
      const base = this.p.length / 3;
      for (const q of corners) {
        v.set((q[0]! * b.w) / 2, (q[1]! * b.h) / 2, (q[2]! * b.d) / 2).applyMatrix4(mat);
        const y = q[1]!;
        if (this.bevel) nrm.set(fn[0]! + q[0]! * this.bevel, fn[1]! + y * this.bevel, fn[2]! + q[2]! * this.bevel).normalize().applyQuaternion(quat);
        this.vert(v.x, v.y, v.z, nrm.x, nrm.y, nrm.z, tint * (y < 0 ? 0.88 : 1.02));
      }
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    });
    return this;
  }

  /** 짧은 표기: 중심 좌표 + 크기 + 색 + 회전 */
  b(x: number, y: number, z: number, w: number, h: number, d: number, c: number, rx = 0, ry = 0, rz = 0): this {
    return this.box({ x, y, z, w, h, d, c, rx, ry, rz });
  }

  /** smooth: 원래 법선을 살려 둥글게 보이게 한다 (기본은 면마다 각진 법선) */
  geo(g: THREE.BufferGeometry, m: THREE.Matrix4, c: number, gain = 1, smooth = false): this {
    const src = g.index ? g.toNonIndexed() : g;
    if (!smooth) src.computeVertexNormals();
    const gp = src.getAttribute('position');
    const gn = src.getAttribute('normal');
    col.setHex(c);
    this.kind = 0;
    nmat.getNormalMatrix(m);
    const base = this.p.length / 3;
    for (let i = 0; i < gp.count; i++) {
      v.fromBufferAttribute(gp, i).applyMatrix4(m);
      nrm.fromBufferAttribute(gn, i).applyMatrix3(nmat).normalize();
      this.vert(v.x, v.y, v.z, nrm.x, nrm.y, nrm.z, gain);
      this.idx.push(base + i);
    }
    return this;
  }

  cyl(q: VCyl, gain = 1, smooth = false): this {
    eul.set(q.rx ?? 0, 0, q.rz ?? 0);
    const m = new THREE.Matrix4().compose(new THREE.Vector3(q.x, q.y, q.z), new THREE.Quaternion().setFromEuler(eul), one);
    return this.geo(new THREE.CylinderGeometry(q.r0, q.r1, q.h, this.seg(q.seg)), m, q.c, gain, smooth);
  }
  /** 두 관절을 잇는 둥근 팔다리: 굵기가 변하는 원통 + 끝의 구 (caps: 1 시작, 2 끝, 3 양쪽) */
  limb(ax: number, ay: number, az: number, bx: number, by: number, bz: number, r0: number, r1: number, c: number, seg = 8, caps = 3): this {
    const up = v.set(bx - ax, by - ay, bz - az);
    const len = up.length();
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2),
      new THREE.Quaternion().setFromUnitVectors(UP, up.normalize()),
      one,
    );
    this.geo(new THREE.CylinderGeometry(r1, r0, len, this.seg(seg), 1, true), m, c, 1, true);
    if (caps & 1) this.ball(ax, ay, az, r0, c, seg);
    if (caps & 2) this.ball(bx, by, bz, r1, c, seg);
    return this;
  }
  /** 구 (sx·sy·sz로 눌러 타원체로) */
  ball(x: number, y: number, z: number, r: number, c: number, seg = 8, sx = 1, sy = 1, sz = 1): this {
    return this.geo(new THREE.SphereGeometry(r, this.seg(seg), Math.max(this.lean < 1 ? 3 : 4, this.seg(seg) >> 1)), new THREE.Matrix4().makeScale(sx, sy, sz).setPosition(x, y, z), c, 1, true);
  }
  /**
   * z축으로 뽑은 둥근 모서리 막대 (총몸·손잡이·개머리판용). 양 끝 모서리도 살짝 깎는다.
   * r: 단면 모서리 반지름, wall: 주면 속이 빈 틀 (끝단은 깎지 않는다), taper: +z 끝의 단면 배율.
   * 세로로 세울 때는 rx에 반 바퀴의 반(π/2)을 더한다. 그러면 +z 끝이 아래로 간다.
   */
  bar(x: number, y: number, z: number, w: number, h: number, d: number, c: number, r = Math.min(w, h) * 0.25, rx = 0, wall = 0, taper = 1): this {
    // 구멍이 있으면 ExtrudeGeometry의 끝단 깎기가 구멍을 메워 버린다
    const cut = wall ? 0 : Math.min(r * 0.5, d * 0.2, 0.003);
    const shape = roundRect(w, h, r);
    if (wall) shape.holes.push(roundRect(w - wall * 2, h - wall * 2, Math.max(r - wall, 0.001)));
    const g = new THREE.ExtrudeGeometry(shape, { depth: d - cut * 2, curveSegments: r > Math.min(w, h) * 0.4 ? 6 : 3, bevelEnabled: cut > 0, bevelThickness: cut, bevelSize: cut, bevelOffset: -cut, bevelSegments: 1 });
    g.translate(0, 0, cut - d / 2);
    const gp = g.getAttribute('position');
    if (taper !== 1) for (let i = 0; i < gp.count; i++) {
      const k = 1 + (taper - 1) * (gp.getZ(i) / d + 0.5);
      gp.setXY(i, gp.getX(i) * k, gp.getY(i) * k);
    }
    eul.set(rx, 0, 0);
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(eul), one);
    // 둥근 모서리는 매끈하게, 깎은 끝단과 평평한 마구리는 각지게
    return this.geo(toCreasedNormals(g, 0.6), m, c, 1, true);
  }
  /**
   * 옆모습(z, y)을 그려 x축으로 두께 w만큼 뽑은 판. 가장자리를 둥글게 깎아 개머리판처럼 배가 부른 나무와 총몸을 만든다.
   * soft: 가장자리를 깎는 폭 (두께의 반을 넘을 수 없다)
   */
  slab(outline: readonly (readonly [number, number])[], w: number, c: number, soft = w * 0.3, x = 0, y = 0, round = 4): this {
    const e = Math.min(soft, w * 0.49);
    const g = new THREE.ExtrudeGeometry(new THREE.Shape(outline.map(([z, y]) => new THREE.Vector2(z, y))), {
      depth: w - e * 2, bevelEnabled: true, bevelThickness: e, bevelSize: e * 0.8, bevelOffset: -e * 0.8, bevelSegments: round,
    });
    // 그림의 (z, y, 두께)를 (두께, y, z)로 돌린다
    const m = new THREE.Matrix4().set(0, 0, -1, x + w / 2 - e, 0, 1, 0, y, 1, 0, 0, 0, 0, 0, 0, 1);
    return this.geo(toCreasedNormals(g, 0.75), m, c, 1, true);
  }
  /** y축을 두른 회전체: [반지름, 높이]의 옆선을 돌리고 앞뒤로 sz만큼 누른다. 옷자락과 철모처럼 굽이치는 모양에 쓴다. */
  lathe(profile: readonly (readonly [number, number])[], seg: number, c: number, sz = 1, x = 0, y = 0, z = 0): this {
    const g = new THREE.LatheGeometry(profile.map(([r, h]) => new THREE.Vector2(r, h)), this.seg(seg));
    return this.geo(g, new THREE.Matrix4().makeScale(1, 1, sz).setPosition(x, y, z), c, 1, true);
  }
  /** 점들을 잇는 둥근 철사: 방아쇠울과 고리 */
  wire(points: readonly (readonly [number, number, number])[], r: number, c: number, seg = 6): this {
    for (let i = 1; i < points.length; i++) this.limb(...points[i - 1]!, ...points[i]!, r, r, c, seg, i === points.length - 1 ? 3 : 1);
    return this;
  }
  /** z축 방향 원통 (총열·조준경용) */
  tube(x: number, y: number, z: number, r: number, len: number, c: number, seg = 10, r1 = r): this {
    return this.cyl({ x, y, z, r0: r1, r1: r, h: len, c, seg, rx: -Math.PI / 2 }, 1, true);
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    if (this.k.includes(1)) g.setAttribute('aKind', new THREE.Float32BufferAttribute(this.k, 1));
    g.setIndex([...this.idx, ...this.fine]);
    g.userData.casters = this.idx.length;
    g.computeBoundingSphere();
    return g;
  }
}

/** 그림자 패스에서는 지오메트리의 일부 인덱스 구간만 그린다. */
export function shadowRange(m: THREE.Mesh, start: number, count: number, main = Infinity): void {
  const g = m.geometry;
  g.setDrawRange(0, main);
  m.onBeforeShadow = () => g.setDrawRange(start, count);
  m.onAfterShadow = () => g.setDrawRange(0, main);
}

const EPS = 0.004;
/** 축정렬 박스마다, 이웃 박스 속이나 땅에 파묻혀 절대 보이지 않는 면을 찾는다. */
export function hiddenFaces(boxes: readonly VBox[]): number[] {
  const turned = (b: VBox): boolean => !!(b.rx || b.ry || b.rz);
  const lo = (b: VBox): number[] => [b.x - b.w / 2, b.y - b.h / 2, b.z - b.d / 2];
  const hi = (b: VBox): number[] => [b.x + b.w / 2, b.y + b.h / 2, b.z + b.d / 2];
  // 큰 불투명 박스만 가림막 후보로 삼고 x로 정렬해 후보를 줄인다
  const walls = boxes.filter((b) => !turned(b) && !b.glow && b.w * b.h * b.d > 0.15).map((b) => ({ lo: lo(b), hi: hi(b) })).sort((p, q) => p.lo[0]! - q.lo[0]!);
  return boxes.map((b) => {
    if (turned(b)) return 0;
    const [l, h] = [lo(b), hi(b)];
    let bits = l[1]! < 0.02 ? 8 : 0;
    for (const w of walls) {
      if (w.lo[0]! > h[0]! + EPS) break;
      if (w.hi[0]! < l[0]! - EPS || w.hi[2]! < l[2]! - EPS || w.lo[2]! > h[2]! + EPS || w.hi[1]! < l[1]! - EPS || w.lo[1]! > h[1]! + EPS) continue;
      for (let f = 0; f < 6; f++) {
        const a = f >> 1;
        const [p, q] = [(a + 1) % 3, (a + 2) % 3];
        if (w.lo[p]! > l[p]! + EPS || w.hi[p]! < h[p]! - EPS || w.lo[q]! > l[q]! + EPS || w.hi[q]! < h[q]! - EPS) continue;
        // 면 바로 바깥이 가림막 속이면 보이지 않는다
        const out = f % 2 ? l[a]! - EPS * 2 : h[a]! + EPS * 2;
        if (w.lo[a]! < out && w.hi[a]! > out) bits |= 1 << f;
      }
    }
    return bits;
  });
}

/** 젖은 정도 0..1. 표면 재질이 모두 함께 본다. */
export const WET = { value: 0 };

const SURFACE_GLSL = `varying vec3 vGp; varying vec3 vGn; varying float vKind;\nuniform float uWet;${DETAIL_GLSL}`;

/**
 * 월드 좌표 기반 표면 질감: 큰 얼룩, 때와 빗물 자국, 잔요철, 젖은 바닥의 물웅덩이.
 * 단색 면에 쓰임새의 흔적을 입힌다. 잔결은 멀어지면 사라져 반짝이지 않는다.
 * ground는 MeshStandardMaterial이어야 한다 (거칠기와 하늘 반사를 건드린다).
 */
export function addSurface(m: THREE.Material, ground = false, fine = true, contact?: { map: THREE.Texture; hx: number; hz: number }, bump = 1): void {
  m.onBeforeCompile = (s) => {
    detailUniforms(s.uniforms);
    s.uniforms.uWet = WET;
    if (contact) s.uniforms.uContact = { value: contact.map };
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGp; varying vec3 vGn; attribute float aKind; varying float vKind;')
      .replace('#include <begin_vertex>', /* glsl */ `#include <begin_vertex>
        vKind = aKind;
        vec4 sWp = vec4(transformed, 1.0);
        vec3 sWn = objectNormal;
        #ifdef USE_INSTANCING
          sWp = instanceMatrix * sWp;
          sWn = mat3(instanceMatrix) * sWn;
        #endif
        vGp = (modelMatrix * sWp).xyz; vGn = mat3(modelMatrix) * sWn;`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${SURFACE_GLSL}${contact ? '\nuniform sampler2D uContact;' : ''}`)
      .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
        vec3 sA = abs(vGn);
        bool sUp = sA.y > max(sA.x, sA.z);
        vec2 sUv = sUp ? vGp.xz : (sA.x > sA.z ? vGp.zy : vGp.xy);
        // 화소 하나가 덮는 거리(m). 잔결은 그보다 굵을 때만 그린다.
        float sPx = max(fwidth(sUv.x), fwidth(sUv.y));
        float sNear = 1.0 - smoothstep(0.012, 0.07, sPx);
        float sBig = sNoise(sUv * 0.37 + 11.0);
        float sMid = sNoise(sUv * 2.1 + sBig * 2.0);
        float sFine = ${fine ? 'sNoise(sUv * 17.0) * 0.6 + sNoise(sUv * 43.0) * 0.4' : 'sNoise(sUv * 17.0)'};
        float sHeight = sMid * 0.6 + sFine * 0.4 * sNear;
        float sTone = (sBig - 0.5) * 0.26 + (sMid - 0.5) * 0.2 + (sFine - 0.5) * 0.15 * sNear;
        float sPuddle = 0.0;
        if (sUp) {
          // 물이 고이는 낮은 자리. 풀밭에는 고이지 않는다.
          float sHard = 1.0 - smoothstep(0.0, 0.05, diffuseColor.g - max(diffuseColor.r, diffuseColor.b));
          sPuddle = smoothstep(0.54, 0.68, sNoise(sUv * 0.19 + 40.0) * 0.75 + sMid * 0.25) * uWet * sHard;
          sTone -= uWet * (0.1 + sHard * 0.12) + sPuddle * 0.18;
        } else {
          // 벽: 흘러내린 자국과 바닥에서 튄 흙
          float sStreak = smoothstep(0.5, 0.95, sNoise(vec2(sUv.x * 2.7, sUv.y * 0.16 + sBig * 3.0)));
          float sDirt = smoothstep(1.3, 0.0, vGp.y) * (0.55 + sMid * 0.45);
          sTone -= sStreak * (0.13 + uWet * 0.1) + uWet * 0.08;
          if (vKind > 0.5) {
            // 엇갈려 쌓은 벽돌: 줄눈은 가까이서만, 벽돌마다 다른 색은 멀리서도 보인다
            vec2 sB = sUv / vec2(0.46, 0.21);
            sB.x += step(1.0, mod(sB.y, 2.0)) * 0.5;
            vec2 sIn = fract(sB);
            float sJoint = 1.0 - smoothstep(0.03, 0.1, min(min(sIn.x, 1.0 - sIn.x) * 2.2, min(sIn.y, 1.0 - sIn.y)));
            sJoint *= 1.0 - smoothstep(0.012, 0.05, sPx);
            sTone += (sHash(floor(sB)) - 0.5) * 0.2 * (1.0 - smoothstep(0.05, 0.2, sPx)) - sJoint * 0.24;
            sHeight -= sJoint * 0.9;
          }
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.6, 0.52, 0.44), sDirt * ${(0.55 * bump).toFixed(3)});
        }
        diffuseColor.rgb = mix(vec3(dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11))), diffuseColor.rgb, 0.84) * (1.0 + sTone);${contact ? `
        // 물건이 땅에 닿은 자리의 그늘
        diffuseColor.rgb *= 0.4 + 0.6 * texture2D(uContact, vGp.xz / vec2(${(contact.hx * 2).toFixed(1)}, ${(contact.hz * 2).toFixed(1)}) + 0.5).r;` : ''}`)
      .replace('#include <normal_fragment_maps>', /* glsl */ `#include <normal_fragment_maps>
        {
          // 높이 차이를 법선으로 옮긴다 (물웅덩이는 평평하다)
          vec3 sX = dFdx(-vViewPosition), sY = dFdy(-vViewPosition);
          vec3 r1 = cross(sY, normal), r2 = cross(normal, sX);
          float det = dot(sX, r1);
          vec3 grad = sign(det) * (dFdx(sHeight) * r1 + dFdy(sHeight) * r2);
          normal = normalize(abs(det) * normal - grad * ${(ground ? 0.03 : 0.035 * bump).toFixed(4)} * (1.0 - sPuddle));
        }`);
    if (!ground) return;
    s.fragmentShader = s.fragmentShader
      .replace('#include <roughnessmap_fragment>', /* glsl */ `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor - sFine * 0.2 * sNear, 0.07, max(sPuddle, uWet * 0.22));`)
      .replace('#include <fog_fragment>', /* glsl */ `
        #ifdef USE_FOG
        {
          // 물웅덩이에 비친 하늘
          vec3 sV = normalize(vFogRay);
          vec3 sR = reflect(sV, normalize(vec3((sFine - 0.5) * 0.06, 1.0, (sMid - 0.5) * 0.06)));
          float sF = 0.03 + 0.97 * pow(1.0 - max(-sV.y, 0.0), 5.0);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, hazeColor(sR) * 0.85, sF * sPuddle * 0.85);
        }
        #endif
        #include <fog_fragment>`);
  };
  m.customProgramCacheKey = () => `surface${ground}${fine}${!!contact}${bump}`;
}
