import * as THREE from 'three';
import type { VBox, VCyl } from '../core/layout';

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

/** 정점 색 박스·메시를 하나의 지오메트리로 합친다. 바닥 근처와 아랫면을 어둡게 해 AO를 흉내낸다. */
export class GeoBuilder {
  private p: number[] = [];
  private n: number[] = [];
  private c: number[] = [];
  private idx: number[] = [];
  /** 그림자를 드리우지 않는 잔부품의 인덱스 */
  private fine: number[] = [];

  constructor(private readonly ao = false) {}

  private vert(x: number, y: number, z: number, nx: number, ny: number, nz: number, k: number): void {
    if (this.ao) {
      k *= 0.6 + 0.4 * Math.min(1, Math.max(0, y) / 1.1);
      if (ny < -0.5) k *= 0.62;
    }
    this.p.push(x, y, z);
    this.n.push(nx, ny, nz);
    this.c.push(col.r * k, col.g * k, col.b * k);
  }

  /** hidden: 다른 박스에 완전히 가려 그릴 필요가 없는 면 (FACES 순서 비트) */
  box(b: VBox, gain = 1, hidden = 0): this {
    col.setHex(b.c);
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
        this.vert(v.x, v.y, v.z, nrm.x, nrm.y, nrm.z, tint * (q[1]! < 0 ? 0.88 : 1.02));
      }
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    });
    return this;
  }

  /** 짧은 표기: 중심 좌표 + 크기 + 색 + 회전 */
  b(x: number, y: number, z: number, w: number, h: number, d: number, c: number, rx = 0, ry = 0, rz = 0): this {
    return this.box({ x, y, z, w, h, d, c, rx, ry, rz });
  }

  geo(g: THREE.BufferGeometry, m: THREE.Matrix4, c: number, gain = 1): this {
    const src = g.index ? g.toNonIndexed() : g;
    src.computeVertexNormals();
    const gp = src.getAttribute('position');
    const gn = src.getAttribute('normal');
    col.setHex(c);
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

  cyl(q: VCyl, gain = 1): this {
    eul.set(q.rx ?? 0, 0, q.rz ?? 0);
    const m = new THREE.Matrix4().compose(new THREE.Vector3(q.x, q.y, q.z), new THREE.Quaternion().setFromEuler(eul), one);
    return this.geo(new THREE.CylinderGeometry(q.r0, q.r1, q.h, q.seg), m, q.c, gain);
  }
  /** z축 방향 원통 (총열·조준경용) */
  tube(x: number, y: number, z: number, r: number, len: number, c: number, seg = 10, r1 = r): this {
    return this.cyl({ x, y, z, r0: r1, r1: r, h: len, c, seg, rx: -Math.PI / 2 });
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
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

/** 월드 좌표 기반 픽셀 결 노이즈. 단색 면에 질감을 주고, 멀어지면 사라져 반짝임을 막는다. */
export function addGrain(m: THREE.Material, amount: number, scale = 7): void {
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGp; varying vec3 vGn;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGp = (modelMatrix * vec4(transformed, 1.0)).xyz; vGn = mat3(modelMatrix) * normal;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', /* glsl */ `#include <common>
        varying vec3 vGp; varying vec3 vGn;
        float gHash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }`)
      .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
        {
          vec3 a = abs(vGn);
          vec2 uv = a.y > max(a.x, a.z) ? vGp.xz : (a.x > a.z ? vGp.zy : vGp.xy);
          vec2 fw = fwidth(uv) * ${scale.toFixed(1)};
          float fade = 1.0 - smoothstep(0.25, 0.9, max(fw.x, fw.y));
          float g1 = gHash(floor(uv * ${scale.toFixed(1)}));
          float g2 = gHash(floor(uv * ${(scale / 5).toFixed(2)}) + 3.7);
          diffuseColor.rgb *= 1.0 + ((g1 - 0.5) * fade + (g2 - 0.5) * 0.45) * ${amount.toFixed(3)};
        }`);
  };
  m.customProgramCacheKey = () => `grain${amount}-${scale}`;
}
