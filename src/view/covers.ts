import * as THREE from 'three';
import { COVER_HP, stageOf, type Cover } from '../core/covers';
import type { CoverDef, CoverKind } from '../core/layout';
import type { Sim } from '../core/sim';
import { GeoBuilder, shadowRange } from './build';

const WOOD = 0x9c6f42;
const WOOD2 = 0x70502f;
const SHAKE = 0.3;

const o = new THREE.Object3D();
const col = new THREE.Color();
const HIDE = new THREE.Matrix4().makeScale(0, 0, 0);
const hash = (n: number): number => {
  const h = Math.sin(n * 91.73) * 43758.5453;
  return h - Math.floor(h);
};

export function crateGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(true);
  b.b(0, 0.5, 0, 0.94, 0.94, 0.94, WOOD);
  const t = 0.1;
  const e = (1 - t) / 2;
  // 널빤지 틈
  for (const y of [0.31, 0.5, 0.69]) b.b(0, y, 0, 0.947, 0.014, 0.947, 0x4d3520);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) b.b(sx * e, 0.5, sz * e, t + 0.05, 1.02, t + 0.05, WOOD2);
    for (const y of [t / 2, 1 - t / 2]) b.b(sx * e, y, 0, t + 0.04, t, 0.82, WOOD2).b(0, y, sx * e, 0.82, t, t + 0.04, WOOD2);
    // 대각 보강목
    b.b(sx * 0.475, 0.5, 0, 0.05, 0.09, 1.06, WOOD2, 0.78 * sx).b(0, 0.5, sx * 0.475, 1.06, 0.09, 0.05, WOOD2, 0, 0, 0.78 * sx);
  }
  return b.build();
}
function barrelGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(true);
  const c = (y: number, r: number, h: number, color: number, seg = 12): void => {
    b.cyl({ x: 0, y, z: 0, r0: r, r1: r, h, c: color, seg });
  };
  c(0.45, 0.3, 0.9, 0xc8301f);
  c(0.29, 0.322, 0.045, 0x8f2417);
  c(0.62, 0.322, 0.045, 0x8f2417);
  // 노란 위험 띠
  c(0.455, 0.306, 0.17, 0xf0b428);
  c(0.9, 0.315, 0.04, 0x5a1a12);
  b.cyl({ x: 0.13, y: 0.93, z: 0, r0: 0.05, r1: 0.05, h: 0.05, c: 0x3a3d42, seg: 6 });
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    b.b(Math.sin(a) * 0.3, 0.455, Math.cos(a) * 0.3, 0.08, 0.17, 0.02, 0x241a14, 0, a, 0.5);
  }
  return b.build();
}
/** 낮은 폴리 자루. 뒤쪽 인덱스 구간에는 그림자용 상자를 함께 담는다. */
export function bagGeo(): { geo: THREE.BufferGeometry; main: number; shadow: number } {
  const pos: number[] = [];
  const ring = (x: number, ry: number, rz: number): THREE.Vector3[] =>
    Array.from({ length: 6 }, (_, i) => new THREE.Vector3(x, Math.sin((i / 6) * 6.2832) * ry, Math.cos((i / 6) * 6.2832) * rz));
  const rings = [ring(-0.31, 0.06, 0.11), ring(-0.17, 0.135, 0.185), ring(0.17, 0.135, 0.185), ring(0.31, 0.06, 0.11)];
  const tri = (...v: THREE.Vector3[]): void => v.forEach((p) => pos.push(p.x, p.y, p.z));
  for (let k = 0; k < 3; k++) {
    for (let i = 0; i < 6; i++) {
      const [a, b, c, d] = [rings[k]![i]!, rings[k + 1]![i]!, rings[k + 1]![(i + 1) % 6]!, rings[k]![(i + 1) % 6]!];
      tri(a, b, c);
      tri(a, c, d);
    }
  }
  const main = pos.length / 3;
  const box = new THREE.BoxGeometry(0.6, 0.27, 0.3).toNonIndexed().getAttribute('position').array;
  // 상자의 윗면과 옆면만 (z축 앞뒤 + 위)
  for (const f of [2, 4, 5]) pos.push(...box.slice(f * 18, f * 18 + 18));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  g.setAttribute('color', new THREE.Float32BufferAttribute(pos.flatMap((_, i) => (i % 3 ? [] : [0.47, 0.32, 0.146].map((v) => v * (0.8 + pos[i + 1]! * 1.5)))), 3));
  g.setIndex(Array.from({ length: pos.length / 3 }, (_, i) => i));
  return { geo: g, main, shadow: pos.length / 3 - main };
}

/** 손상도(aDmg)에 따라 표면에 금이 번지는 재질. 드로우콜을 늘리지 않는다. */
function crackMaterial(freq: number, dark: number): THREE.Material {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true });
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aDmg; varying float vDmg; varying vec3 vCp; varying vec3 vCn;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDmg = aDmg; vCn = normal; vCp = position + fract(instanceMatrix[3].xyz * 0.37) * 9.0;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', /* glsl */ `#include <common>
        varying float vDmg; varying vec3 vCp; varying vec3 vCn;
        vec2 cHash(vec2 p) { return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5453); }`)
      .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
        if (vDmg > 0.01) {
          vec3 a = abs(vCn);
          vec2 uv = (a.y > max(a.x, a.z) ? vCp.xz : (a.x > a.z ? vCp.zy : vCp.xy)) * ${freq.toFixed(1)};
          vec2 ip = floor(uv), fp = fract(uv);
          float d1 = 9.0, d2 = 9.0; vec2 id = vec2(0.0);
          for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
            vec2 g = vec2(float(i), float(j));
            vec2 r = g + cHash(ip + g) * 0.86 - fp;
            float d = dot(r, r);
            if (d < d1) { d2 = d1; d1 = d; id = ip + g; } else if (d < d2) d2 = d;
          }
          float edge = sqrt(d2) - sqrt(d1);
          float crack = 1.0 - smoothstep(0.02 + 0.07 * vDmg, 0.05 + 0.12 * vDmg, edge);
          // 일부 조각은 떨어져 나가 어두운 속이 드러난다
          float chip = step(cHash(id + 4.7).x, vDmg * 0.42 - 0.12);
          diffuseColor.rgb *= (1.0 - 0.28 * vDmg) * (1.0 - max(crack * 0.86, chip * 0.62) * ${dark.toFixed(2)});
        }`);
  };
  m.customProgramCacheKey = () => `crack${freq}`;
  return m;
}

interface Batch {
  mesh: THREE.InstancedMesh;
  dmg: THREE.InstancedBufferAttribute;
}

/** 파괴 가능한 엄폐물 전부를 종류별 InstancedMesh 3개로 그린다. */
export class CoverView {
  readonly group = new THREE.Group();
  private readonly batch: Record<CoverKind, Batch>;
  /** 엄폐물 번호 → 배치 안에서의 첫 인스턴스 번호 */
  private readonly at: number[] = [];
  private readonly drawn: string[] = [];
  private sim: Sim | null = null;

  constructor(defs: readonly CoverDef[]) {
    const n = { crate: 0, sandbag: 0, barrel: 0 };
    for (const d of defs) {
      this.at.push(n[d.kind]);
      n[d.kind] += d.kind === 'sandbag' ? d.bags.length : 1;
    }
    const make = (geo: THREE.BufferGeometry, freq: number, dark: number, count: number): Batch => {
      const mesh = new THREE.InstancedMesh(geo, crackMaterial(freq, dark), count);
      const dmg = new THREE.InstancedBufferAttribute(new Float32Array(count), 1);
      geo.setAttribute('aDmg', dmg);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      for (let i = 0; i < count; i++) mesh.setColorAt(i, col.setScalar(1));
      this.group.add(mesh);
      return { mesh, dmg };
    };
    const bag = bagGeo();
    this.batch = { crate: make(crateGeo(), 3.4, 1, n.crate), sandbag: make(bag.geo, 4, 0.5, n.sandbag), barrel: make(barrelGeo(), 5, 0.9, n.barrel) };
    shadowRange(this.batch.sandbag.mesh, bag.main, bag.shadow, bag.main);
  }

  update(sim: Sim): void {
    const fresh = sim !== this.sim;
    this.sim = sim;
    for (const c of sim.covers) {
      const shake = Math.max(0, 1 - (sim.time - c.hitAt) / SHAKE);
      const key = `${c.broken ? 'x' : c.hp.toFixed(0)}${shake > 0 && !c.broken ? sim.time : ''}${c.fuse > 0 ? sim.time : ''}`;
      if (!fresh && this.drawn[c.id] === key) continue;
      this.drawn[c.id] = key;
      this.place(c, shake, sim.time);
    }
  }

  private place(c: Cover, shake: number, time: number): void {
    const { def } = c;
    const { mesh, dmg } = this.batch[def.kind];
    const first = this.at[c.id]!;
    const stage = stageOf(c);
    const hurt = c.broken ? 0 : stage ? 0.45 + (1 - c.hp / COVER_HP[def.kind]) * 0.55 : 0;
    const wob = shake * shake * Math.sin(time * 62 + c.id) * 0.055;
    const put = (i: number): void => {
      if (c.broken) mesh.setMatrixAt(i, HIDE);
      else {
        o.updateMatrix();
        mesh.setMatrixAt(i, o.matrix);
      }
      dmg.setX(i, hurt);
    };
    if (def.kind === 'sandbag') {
      def.bags.forEach((b, j) => {
        const h = hash(c.id * 57 + j);
        const high = (b.y - def.y) / 1.05;
        // 손상될수록 위쪽 자루가 흐트러지고 일부가 사라진다
        const slump = stage * high;
        o.position.set(b.x + (h - 0.5) * slump * 0.13 + wob * high * 1.6, b.y - slump * h * 0.045, b.z + (hash(j + 3) - 0.5) * slump * 0.13);
        o.rotation.set((h - 0.5) * slump * 0.3, b.r + (h - 0.5) * slump * 0.55, wob + (hash(j * 3) - 0.5) * slump * 0.3);
        o.scale.setScalar(stage === 2 && high > 0.6 && h > 0.6 ? 0 : b.s);
        put(first + j);
        mesh.setColorAt(first + j, col.setScalar((0.86 + ((b.r * 9 + b.s * 31) % 1) * 0.2) * (1 + shake * 0.35)));
      });
    } else {
      o.position.set(def.x, def.y, def.z);
      o.rotation.set(wob, def.r, wob * 0.7);
      o.scale.setScalar(def.s);
      put(first);
      // 터지기 직전의 드럼통은 달아오른다
      const heat = c.fuse > 0 ? 2.6 : 1;
      const tone = (0.9 + hash(c.id) * 0.2) * (1 + shake * 0.4);
      mesh.setColorAt(first, col.setRGB(tone * heat, tone * (heat > 1 ? 1.5 : 1), tone));
    }
    mesh.instanceMatrix.needsUpdate = dmg.needsUpdate = mesh.instanceColor!.needsUpdate = true;
  }
}
