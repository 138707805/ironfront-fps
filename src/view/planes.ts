import * as THREE from 'three';
import { plated } from '../render/pbr';
import { mulberry32, noise2 } from '../core/math';
import { GeoBuilder, NOISE_GLSL } from './build';
import { glow } from './searchlights';
import { canvasTexture } from './textures';

/** 새 막들에 나오는 기체. 모두 가상의 저폴리 모양이고 기수가 -z다. */
export type Hull = 'fighter' | 'raider' | 'bomber' | 'transport' | 'kamikaze' | 'quad';
type Station = readonly [at: number, a: number, b: number, offA?: number, offB?: number];
type Axis = 'x' | 'y' | 'z';

/** 축을 따라 놓은 타원 단면들을 매끈하게 잇는다. z축이면 a가 좌우·b가 위아래, x축(날개)이면 a가 앞뒤·b가 두께, y축(꼬리날개)이면 a가 앞뒤·b가 두께다. */
export function loft(axis: Axis, stations: readonly Station[], seg: number): THREE.BufferGeometry {
  const put = (t: number, a: number, b: number): [number, number, number] => (axis === 'z' ? [a, b, t] : axis === 'x' ? [t, b, a] : [b, t, a]);
  const p: number[] = [];
  const idx: number[] = [];
  for (const [t, a, b, oa = 0, ob = 0] of stations) {
    for (let i = 0; i < seg; i++) {
      const k = (i / seg) * Math.PI * 2;
      p.push(...put(t, Math.cos(k) * a + oa, Math.sin(k) * b + ob));
    }
  }
  const n = stations.length;
  // 면이 밖을 보도록 감는 방향을 맞춘다
  const flip = (axis === 'z') === stations[n - 1]![0] > stations[0]![0];
  const tri = (a: number, b: number, c: number): void => void (flip ? idx.push(a, b, c) : idx.push(a, c, b));
  for (let s = 0; s < n - 1; s++) {
    for (let i = 0; i < seg; i++) {
      const [q, r] = [s * seg + i, s * seg + ((i + 1) % seg)];
      tri(q, r, q + seg);
      tri(r, r + seg, q + seg);
    }
  }
  for (const s of [0, n - 1]) {
    const [t, , , oa = 0, ob = 0] = stations[s]!;
    const c = p.length / 3;
    p.push(...put(t, oa, ob));
    for (let i = 0; i < seg; i++) {
      const [q, r] = [s * seg + i, s * seg + ((i + 1) % seg)];
      if (s) tri(q, r, c);
      else tri(r, q, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
const I = new THREE.Matrix4();

/** 바탕색 면에만 위장 얼룩과 밝은 배를 입힌다 */
function paint(g: THREE.BufferGeometry, base: number, dark: number, belly: number, scale: number): THREE.BufferGeometry {
  const [p, n, c] = ['position', 'normal', 'color'].map((k) => g.getAttribute(k) as THREE.BufferAttribute) as [THREE.BufferAttribute, THREE.BufferAttribute, THREE.BufferAttribute];
  const [b, d, u, q] = [base, dark, belly, 0].map((h) => new THREE.Color(h)) as [THREE.Color, THREE.Color, THREE.Color, THREE.Color];
  for (let i = 0; i < p.count; i++) {
    if (Math.abs(c.getX(i) - b.r) + Math.abs(c.getY(i) - b.g) + Math.abs(c.getZ(i) - b.b) > 0.02) continue;
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
    q.copy(n.getY(i) < -0.25 ? u : noise2(x * scale + 7, z * scale + y * 0.2 + 3) > 0.52 ? d : b);
    c.setXYZ(i, q.r, q.g, q.b);
  }
  return g;
}

/** 큰 기체의 도장. 위장과 패널 이음매, 그을음은 셰이더가 그려 정점 수와 상관없이 또렷하다. */
interface Livery {
  base: number;
  dark: number;
  third: number;
  belly: number;
  glass: number;
  metal: number;
}
const LIVERY: Partial<Record<Hull, Livery>> = {
  bomber: { base: 0x59705c, dark: 0x3c4a35, third: 0x7a7a58, belly: 0x8f9ca0, glass: 0x5d8496, metal: 0x7d8480 },
  transport: { base: 0x5d6a70, dark: 0x465358, third: 0x6f7462, belly: 0x8c979b, glass: 0x5d8496, metal: 0x7d8480 },
};
/** 항법등. 이 색의 면은 스스로 빛난다. */
const [NAV_L, NAV_R, NAV_T] = [0xff2a1c, 0x22ff6a, 0xfff2d8];
/** 면마다 x: 도장(1)인지, y: 매끈한 정도, z: 스스로 빛나는지 */
function skin(g: THREE.BufferGeometry, l: Livery): THREE.BufferGeometry {
  const c = g.getAttribute('color') as THREE.BufferAttribute;
  const near = (i: number, hex: number): boolean => {
    const q = new THREE.Color(hex);
    return Math.abs(c.getX(i) - q.r) + Math.abs(c.getY(i) - q.g) + Math.abs(c.getZ(i) - q.b) < 0.02;
  };
  const a = new Float32Array(c.count * 3);
  for (let i = 0; i < c.count; i++) a.set(near(i, l.base) ? [1, 0.3, 0] : near(i, l.glass) ? [0, 1, 0] : near(i, l.metal) ? [0, 0.62, 0] : [NAV_L, NAV_R, NAV_T].some((h) => near(i, h)) ? [0, 0, 1] : [0, 0.15, 0], i * 3);
  g.setAttribute('aSkin', new THREE.BufferAttribute(a, 3));
  return g;
}
function airframe(l: Livery): THREE.Material {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true });
  const [uDark, uThird, uBelly] = [l.dark, l.third, l.belly].map((h) => ({ value: new THREE.Color(h) }));
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { uDark, uThird, uBelly });
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aSkin; varying vec3 vSkin, vHull, vFace;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSkin = aSkin; vHull = position; vFace = normal;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', /* glsl */ `#include <common>
        varying vec3 vSkin, vHull, vFace; uniform vec3 uDark, uThird, uBelly;
        ${NOISE_GLSL}
        // 간격 step마다 지나는 가는 줄. 멀어지면 번지지 않고 사라진다.
        float seam(float v, float gap) {
          float w = fwidth(v);
          float d = abs(fract(v / gap + 0.5) - 0.5) * gap;
          return (1.0 - smoothstep(0.009, 0.009 + w * 1.2, d)) * (1.0 - smoothstep(0.05, 0.22, w));
        }`)
      .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
        if (vSkin.x > 0.5) {
          vec2 q = vHull.xz * 0.3 + vHull.y * 0.12;
          float n = sNoise(q + 4.0) * 0.72 + sNoise(q * 3.1) * 0.28;
          float e = fwidth(n) + 0.012;
          vec3 c = mix(diffuseColor.rgb, uDark, smoothstep(0.53 - e, 0.53 + e, n));
          c = mix(c, uThird, smoothstep(0.36 + e, 0.36 - e, n));
          c = mix(c, uBelly, smoothstep(-0.2, -0.34, vFace.y + (sNoise(vHull.xz * 1.3) - 0.5) * 0.16));
          // 긁히고 바랜 자국은 앞에서 뒤로 흐른다
          c *= 0.9 + 0.2 * sNoise(vec2(vHull.x * 5.0 + vHull.y * 5.0, vHull.z * 0.8));
          float wing = step(1.7, abs(vHull.x));
          float line = max(seam(vHull.z, wing > 0.5 ? 1.15 : 1.9), wing * seam(vHull.x, 1.9));
          diffuseColor.rgb = mix(c, c * 0.5, line * 0.7);
        }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(0.86, 0.1, vSkin.y);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = smoothstep(0.4, 1.0, vSkin.y) * 0.72;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vColor.rgb * vSkin.z * 3.2;');
  };
  return m;
}

/** 패널 이음매를 따라 두 줄로 박힌 리벳. 재질이 이미 가진 셰이더 위에 덧그리고, 멀어지면 사라진다. */
export function rivet(m: THREE.Material): void {
  const was = m.onBeforeCompile;
  m.customProgramCacheKey = () => `rivet${was}`;
  m.onBeforeCompile = (s, r) => {
    was.call(m, s, r);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vPlate;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvPlate = position;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', /* glsl */ `#include <common>
        varying vec3 vPlate;
        // q.x를 따라 촘촘히, q.y는 이음매마다
        float studs(vec2 q, float gap) {
          vec2 d = (fract(q / vec2(0.15, gap) + 0.5) - 0.5) * vec2(0.15, gap);
          float w = max(fwidth(q.x), fwidth(q.y));
          return (1.0 - smoothstep(0.016, 0.016 + w, length(vec2(d.x, abs(d.y) - 0.055)))) * (1.0 - smoothstep(0.02, 0.07, w));
        }`)
      .replace('#include <alphamap_fragment>', /* glsl */ `#include <alphamap_fragment>
        {
          float girth = abs(vPlate.x) + abs(vPlate.y);
          float k = max(studs(vec2(girth, vPlate.z), 1.15), step(1.7, abs(vPlate.x)) * studs(vPlate.zx, 1.9));
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.5 + 0.06, k * 0.8);
        }`);
  };
}

/** 폭격기의 가상 표식: 날개와 옆구리의 파란 마름모·쉐브론, 기체마다 다른 번호 */
const NUMBERS = ['27', '14', '31', '46', '58'] as const;
function markGeo(): THREE.BufferGeometry {
  const p: number[] = [];
  const uv: number[] = [];
  // o: 가운데, r: 글자의 오른쪽, u: 글자의 위. num이면 번호, 아니면 문양.
  const quad = (o: readonly number[], r: readonly number[], u: readonly number[], num: boolean): void => {
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]] as const) {
      p.push(...[0, 1, 2].map((k) => o[k]! + r[k]! * a + u[k]! * b));
      uv.push((num ? 0.75 : 0.25) + a * 0.245, 0.5 + b * 0.49);
    }
  };
  for (const s of [-1, 1]) {
    // 날개 윗면: 끝으로 갈수록 들린 만큼 함께 기운다
    quad([s * 7.6, 0.475, -0.9], [1.25, s * 0.095, 0], [0, 0, -1.25], s > 0);
    // 동체 옆: 꼬리로 갈수록 좁아지는 만큼 튼다. 왼쪽에서 보면 앞(-z)이 왼쪽이다.
    quad([s * 1.045, 0.35, 7.9], [s * 0.075, 0, -s * 0.62], [0, 0.62, 0], false);
    quad([s * 0.86, 0.42, 9.35], [s * 0.075, 0, -s * 0.62], [0, 0.56, 0], true);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  g.setAttribute('aRow', new THREE.InstancedBufferAttribute(new Float32Array(NUMBERS.map((_, i) => i)), 1));
  return g;
}
const markMap = (): THREE.Texture => canvasTexture(256, 128 * NUMBERS.length, (c) => {
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.font = '900 92px "Arial Narrow", Arial, sans-serif';
  NUMBERS.forEach((n, i) => {
    const y = i * 128 + 64;
    const kite = (r: number, fill: string): void => {
      c.fillStyle = fill;
      c.beginPath();
      c.moveTo(64, y - r);
      c.lineTo(64 + r, y);
      c.lineTo(64, y + r);
      c.lineTo(64 - r, y);
      c.fill();
    };
    kite(60, '#e6e3d6');
    kite(51, '#2f74b8');
    // 낮게 벌어진 쉐브론 하나. 변과 나란하면 멀리서 글자로 읽힌다.
    c.strokeStyle = '#e6e3d6';
    c.lineWidth = 13;
    c.beginPath();
    c.moveTo(31, y + 11);
    c.lineTo(64, y - 7);
    c.lineTo(97, y + 11);
    c.stroke();
    c.fillStyle = '#e6e3d6';
    c.fillText(n, 192, y + 4);
  });
});
/** 폭격기 편대의 표식. 자리는 편대의 인스턴스 행렬을 그대로 나눠 쓴다. */
export function marksOf(fleet: Fleet): THREE.InstancedMesh {
  const mat = new THREE.MeshLambertMaterial({ map: markMap(), transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, opacity: 0.94 });
  mat.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aRow;')
      .replace('#include <uv_vertex>', `#include <uv_vertex>\nvMapUv = vec2(uv.x, 1.0 - (aRow + 1.0 - uv.y) / ${NUMBERS.length}.0);`);
  };
  const m = new THREE.InstancedMesh(markGeo(), mat, NUMBERS.length);
  m.instanceMatrix = fleet.mesh.instanceMatrix;
  m.frustumCulled = false;
  m.renderOrder = 1;
  return m;
}

/** 프로펠러 원반의 자리와 반지름 */
export const PROPS: Record<Hull, readonly (readonly [x: number, y: number, z: number, r: number])[]> = {
  fighter: [[0, 0, -4.2, 1.75]],
  raider: [[0, 0, -4.1, 1.7]],
  bomber: [[-10, 0.35, -5.1, 2], [-5.2, 0.15, -5.5, 2], [5.2, 0.15, -5.5, 2], [10, 0.35, -5.1, 2]],
  transport: [[-4.4, 0, -4.7, 2], [4.4, 0, -4.7, 2]],
  kamikaze: [[0, 0.06, 1.62, 0.62]],
  quad: [],
};

/** 자폭 드론 「말벌」을 그리는 배율. 전장 거리에서도 세모꼴이 읽히게 제 크기의 2.8배로 키운다. 맞는 판정은 규칙이 따로 정한다. */
export const HORNET = 2.8;
/** 자폭 드론: 세모꼴 날개, 뭉툭한 탄두, 등 뒤에서 미는 프로펠러 */
export function kamikazeGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(false, 0.2);
  const [P, D] = [0x8d9086, 0x41464a];
  b.tube(0, 0, -0.1, 0.27, 2.5, P, 8, 0.22).tube(0, 0, -1.55, 0.26, 0.5, 0xa8482c, 8, 0.1).tube(0, 0.06, 1.36, 0.16, 0.42, D, 8);
  for (const s of [-1, 1]) {
    // 뒤로 크게 젖힌 날개를 세 조각으로 쌓는다
    b.b(s * 0.55, 0, 0.5, 0.9, 0.09, 1.7, P, 0, -s * 0.42).b(s * 1.2, 0, 0.9, 1, 0.07, 1, P, 0, -s * 0.5).b(s * 1.72, 0.24, 1.2, 0.07, 0.62, 0.62, D);
    // 도장: 말벌의 노란 띠와 어두운 앞전, 배기구
    b.b(s * 1.18, 0.045, 0.92, 0.34, 0.03, 0.9, 0xd9a52c, 0, -s * 0.5).b(s * 0.62, 0.02, -0.28, 0.94, 0.1, 0.1, D, 0, -s * 0.78).b(s * 0.2, 0.2, 0.7, 0.09, 0.1, 0.4, D);
  }
  b.tube(0, 0, -0.72, 0.285, 0.2, 0xd9a52c, 8).tube(0, 0, -0.38, 0.285, 0.1, 0xd9a52c, 8);
  return b.build();
}
/** 네 날개 드론. 몸통 아래에 탄두를 매달았고 원반 넷이 돈다. */
function quadGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(false, 0.2);
  b.b(0, 0, 0, 0.3, 0.13, 0.5, 0x33383f).b(0, 0.1, 0.05, 0.18, 0.08, 0.26, 0x565e68).tube(0, -0.14, -0.12, 0.075, 0.56, 0xb8552c, 8, 0.03);
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
    b.b(x * 0.22, 0.02, z * 0.22, 0.06, 0.04, 0.62, 0x262a30, 0, x * z > 0 ? 0.785 : -0.785);
    b.cyl({ x: x * 0.42, y: 0.05, z: z * 0.42, r0: 0.05, r1: 0.05, h: 0.12, c: 0x1d2126, seg: 6 });
    // 비스듬히 봐도 도는 날개가 보이게 얇은 원반을 몸에 붙인다
    b.cyl({ x: x * 0.42, y: 0.13, z: z * 0.42, r0: 0.3, r1: 0.3, h: 0.012, c: 0x5b636c, seg: 12 });
  }
  return b.build();
}

function fighterGeo(foe: boolean): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const [P, D, G, T] = foe ? [0x6b5a45, 0x2b2724, 0x9fb0b2, 0xd8582c] : [0x5f7f9b, 0x2c3338, 0xa9cbdb, 0xf0ede2];
  const add = (axis: Axis, s: readonly Station[], c: number, seg = 10): void => void b.geo(loft(axis, s, seg), I, c, 1, true);
  // 동체: 굵은 엔진에서 가는 꼬리까지
  add('z', [[-3.7, 0.5, 0.52], [-3.2, 0.66, 0.68], [-1.4, 0.68, 0.74], [0.4, 0.6, 0.78, 0, 0.04], [2.4, 0.4, 0.56, 0, 0.1], [4.6, 0.14, 0.26, 0, 0.2]], P, 12);
  add('z', [[-4.5, 0.02, 0.02], [-4.25, 0.26, 0.26], [-3.95, 0.4, 0.4], [-3.68, 0.46, 0.46]], T, 12);
  if (foe) add('z', [[-3.72, 0.52, 0.54], [-3.1, 0.69, 0.71], [-2.8, 0.7, 0.72]], T, 12);
  // 날개: 끝으로 갈수록 좁고 살짝 들린다. 적기는 한 번 꺾였다.
  for (const s of [-1, 1]) {
    add('x', foe
      ? [[s * 0.3, 1.25, 0.16, -0.5, -0.3], [s * 1.9, 1.12, 0.14, -0.45, -0.62], [s * 4.2, 0.78, 0.09, -0.3, 0.05], [s * 5.1, 0.42, 0.05, -0.2, 0.2]]
      : [[s * 0.3, 1.3, 0.17, -0.6, -0.35], [s * 2.6, 1.12, 0.13, -0.5, -0.16], [s * 4.6, 0.8, 0.08, -0.36, 0.06], [s * 5.4, 0.4, 0.05, -0.26, 0.14]], P);
    add('x', [[s * 0.1, 0.62, 0.07, 4.1, 0.28], [s * 1.5, 0.46, 0.05, 4.2, 0.32], [s * 2, 0.24, 0.03, 4.3, 0.34]], P, 8);
    // 날개 끝 띠와 기총
    add('x', [[s * 3.5, foe ? 0.9 : 0.98, 0.115, -0.38, foe ? -0.17 : -0.05], [s * 4, foe ? 0.82 : 0.91, 0.105, -0.34, foe ? -0.02 : 0]], T, 8);
    b.tube(s * 2.6, foe ? -0.42 : -0.18, -1.9, 0.05, 0.9, D, 6);
    b.b(s * 0.62, -0.3, -2.7, 0.14, 0.14, 1, D);
  }
  add('y', [[0.3, 0.62, 0.07, 4.05], [1.2, 0.46, 0.05, 4.25], [1.75, 0.22, 0.03, 4.4]], foe ? T : P, 8);
  // 조종석 덮개
  if (foe) {
    add('z', [[-1.05, 0.05, 0.05, 0, 0.6], [-0.6, 0.34, 0.36, 0, 0.72], [0.5, 0.34, 0.38, 0, 0.72], [1.6, 0.16, 0.16, 0, 0.62]], G, 8);
    for (const z of [-0.55, 0, 0.5]) b.b(0, 1.08, z, 0.5, 0.04, 0.05, D);
  } else {
    add('z', [[-0.95, 0.05, 0.05, 0, 0.62], [-0.4, 0.36, 0.42, 0, 0.74], [0.4, 0.36, 0.44, 0, 0.74], [1.3, 0.05, 0.08, 0, 0.72]], G, 10);
    b.b(0, 1.17, -0.3, 0.06, 0.05, 0.9, D).b(0, 0.95, -0.42, 0.66, 0.05, 0.05, D);
  }
  add('z', [[0.4, 0.2, 0.24, 0, -0.62], [1.6, 0.26, 0.24, 0, -0.52], [2.2, 0.1, 0.1, 0, -0.4]], D, 8);
  return paint(b.build(), P, foe ? 0x4a4436 : 0x47627b, foe ? 0x9a9384 : 0xb9c9d3, 0.5);
}

/** 네 발 폭격기. 등 위의 회전 터렛 자리는 비워 둔다. */
function bomberGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const { base: P, glass: G, metal: S } = LIVERY.bomber!;
  const [D, L] = [0x2b3032, 0x3f79ad];
  const add = (axis: Axis, s: readonly Station[], c: number, seg = 14): void => void b.geo(loft(axis, s, seg), I, c, 1, true);
  add('z', [[-9.6, 1.1, 1.05, 0, -0.1], [-8, 1.36, 1.38, 0, 0], [-3, 1.46, 1.52], [3, 1.44, 1.5], [7, 1.05, 1.22, 0, 0.16], [11, 0.55, 0.72, 0, 0.42], [13.4, 0.42, 0.5, 0, 0.5]], P, 18);
  // 유리 코와 창살, 조종석, 꼬리 총좌
  add('z', [[-11.4, 0.08, 0.08, 0, -0.2], [-11, 0.62, 0.6, 0, -0.18], [-10.3, 0.95, 0.92, 0, -0.14], [-9.58, 1.08, 1.03, 0, -0.1]], G, 14);
  for (let i = 0; i < 6; i++) b.b(Math.cos((i / 6) * 6.28) * 0.92, Math.sin((i / 6) * 6.28) * 0.9 - 0.14, -10.35, 0.06, 0.06, 1.2, D, Math.sin((i / 6) * 6.28) * 0.35, -Math.cos((i / 6) * 6.28) * 0.35);
  add('z', [[-7.6, 0.4, 0.1, 0, 1.3], [-6.9, 0.95, 0.62, 0, 1.36], [-5.2, 0.98, 0.72, 0, 1.4], [-4.2, 0.4, 0.2, 0, 1.4]], G, 10);
  for (const z of [-6.9, -6.05, -5.2]) b.b(0, 2.06, z, 1.4, 0.08, 0.08, D);
  b.b(0, 2.1, -6, 0.08, 0.08, 1.9, D);
  add('z', [[13.3, 0.5, 0.56, 0, 0.5], [14.1, 0.5, 0.52, 0, 0.5], [14.7, 0.16, 0.18, 0, 0.46]], G, 10);
  for (const s of [-0.16, 0.16]) b.tube(s, 0.44, 15.1, 0.05, 1.2, D, 6);
  for (const s of [-1, 1]) {
    // 주날개: 뒤로 살짝 젖혀 끝이 들린다
    add('x', [[s * 0.8, 2.7, 0.44, -1.5, -0.3], [s * 5.2, 2.35, 0.36, -1.5, -0.05], [s * 11, 1.75, 0.22, -1.2, 0.4], [s * 15.4, 1.1, 0.12, -0.8, 0.8], [s * 16.2, 0.5, 0.06, -0.6, 0.88]], P, 12);
    add('x', [[s * 12.4, 1.6, 0.21, -1.08, 0.52], [s * 13.6, 1.42, 0.18, -0.98, 0.63]], L, 12);
    b.b(s * 8.4, 0.24, 0.62, 5.4, 0.05, 0.08, D).b(s * 13.4, 0.72, 0.22, 3, 0.05, 0.08, D);
    // 엔진
    for (const [x, y, z] of [[5.2, 0.15, -3.6], [10, 0.35, -3.2]] as const) {
      add('z', [[z - 1.6, 0.52, 0.52, s * x, y], [z - 1.35, 0.8, 0.8, s * x, y], [z - 0.2, 0.82, 0.84, s * x, y], [z + 2.6, 0.5, 0.52, s * x, y - 0.05], [z + 4, 0.1, 0.12, s * x, y - 0.1]], P, 14);
      add('z', [[z - 1.62, 0.7, 0.7, s * x, y], [z - 1.36, 0.83, 0.83, s * x, y], [z - 1.2, 0.84, 0.84, s * x, y]], S, 14);
      add('z', [[z - 2.2, 0.03, 0.03, s * x, y], [z - 1.9, 0.24, 0.24, s * x, y], [z - 1.55, 0.3, 0.3, s * x, y]], D, 10);
      b.b(s * (x + 0.7), y - 0.42, z + 0.6, 0.16, 0.16, 1.6, 0x6a4a36);
    }
    // 두 장의 꼬리날개
    add('x', [[s * 0.2, 1.25, 0.16, 11.9, 0.7], [s * 5, 0.95, 0.1, 12, 0.86]], P, 10);
    add('y', [[-0.7, 0.7, 0.08, 12.2, s * 5], [0.9, 1.3, 0.12, 12, s * 5], [2.6, 1, 0.09, 12.2, s * 5], [3.4, 0.4, 0.05, 12.4, s * 5]], P, 10);
    add('y', [[1.5, 1.24, 0.125, 12.05, s * 5], [2.2, 1.1, 0.11, 12.13, s * 5]], L, 10);
    b.b(s * 1.4, 0.35, 5.4, 0.1, 0.8, 1.3, D).tube(s * 2.1, 0.35, 5.2, 0.05, 1.5, D, 6);
  }
  // 등줄기의 이음매와 터렛 받침, 안테나
  for (const z of [-3, -1, 1, 6]) b.geo(new THREE.TorusGeometry(z > 5 ? 1.2 : 1.49, 0.02, 4, 22), new THREE.Matrix4().makeScale(1, 1.02, 1).setPosition(0, z > 5 ? 0.12 : 0, z), 0x46594a);
  b.cyl({ x: 0, y: 1.6, z: 3.4, r0: 1.02, r1: 1.16, h: 0.34, c: D, seg: 20 }, 1, true);
  b.b(0, 2.05, -2.6, 0.06, 0.9, 0.12, D).b(0, 1.55, 0.2, 0.5, 0.1, 0.7, G);
  // 날개 끝 항법등: 왼쪽 붉은색, 오른쪽 초록색, 꼬리 흰색
  b.ball(-16.15, 0.92, -0.7, 0.13, NAV_L, 6).ball(16.15, 0.92, -0.7, 0.13, NAV_R, 6).ball(0, 1.12, 13.1, 0.1, NAV_T, 6);
  return skin(b.build(), LIVERY.bomber!);
}

/** 두 발 수송기. 왼쪽(-x) 뒤에 낙하 문이 있다. */
function transportGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const { base: P, glass: G, metal: S } = LIVERY.transport!;
  const D = 0x2b3032;
  const add = (axis: Axis, s: readonly Station[], c: number, seg = 12): void => void b.geo(loft(axis, s, seg), I, c, 1, true);
  add('z', [[-8.6, 0.12, 0.12, 0, -0.3], [-8, 0.8, 0.8, 0, -0.2], [-6.4, 1.3, 1.36], [3, 1.34, 1.42], [7.5, 0.7, 0.95, 0, 0.3], [10.4, 0.16, 0.3, 0, 0.7]], P);
  add('z', [[-7.6, 0.3, 0.1, 0, 0.6], [-6.8, 0.92, 0.52, 0, 0.86], [-5.6, 0.7, 0.42, 0, 1.05]], G, 8);
  for (const s of [-1, 1]) {
    add('x', [[s * 0.8, 2.1, 0.36, -1.2, -0.5], [s * 4.6, 1.9, 0.28, -1.2, -0.36], [s * 11, 1.1, 0.13, -0.6, 0.3], [s * 14, 0.4, 0.06, -0.2, 0.56]], P, 10);
    add('z', [[-4.5, 0.6, 0.6, s * 4.4, -0.1], [-4.2, 0.82, 0.82, s * 4.4, -0.1], [-2, 0.74, 0.74, s * 4.4, -0.15], [0.8, 0.12, 0.14, s * 4.4, -0.2]], S, 12);
    add('x', [[s * 0.1, 1.1, 0.1, 9, 0.8], [s * 4.4, 0.6, 0.06, 9.2, 0.9]], P, 8);
  }
  add('y', [[0.7, 1.5, 0.1, 8.7], [2.4, 1, 0.08, 9.2], [3.6, 0.5, 0.04, 9.6]], P, 8);
  b.b(-1.3, 0, 3.4, 0.16, 1.7, 1.2, 0x191d20);
  for (let i = 0; i < 5; i++) for (const s of [-1, 1]) b.b(s * 1.32, 0.35, -4 + i * 1.3, 0.06, 0.34, 0.4, D);
  b.ball(-13.95, 0.6, -0.3, 0.12, NAV_L, 6).ball(13.95, 0.6, -0.3, 0.12, NAV_R, 6).ball(0, 1.02, 10.45, 0.1, NAV_T, 6);
  return skin(b.build(), LIVERY.transport!);
}
const GEO: Record<Hull, () => THREE.BufferGeometry> = { fighter: () => fighterGeo(false), raider: () => fighterGeo(true), bomber: bomberGeo, transport: transportGeo, kamikaze: kamikazeGeo, quad: quadGeo };

const m4 = new THREE.Matrix4();
const local = new THREE.Matrix4();
const pos = new THREE.Vector3();
const quat = new THREE.Quaternion();
const euler = new THREE.Euler(0, 0, 0, 'YXZ');
const size = new THREE.Vector3();

/** 회전하는 프로펠러: 번진 날 세 줄이 비치는 원반. 한 화면의 모든 기체가 하나를 나눠 쓴다. */
export class Discs {
  readonly mesh: THREE.InstancedMesh;
  constructor(max: number) {
    const map = canvasTexture(128, 128, (c) => {
      const g = c.createRadialGradient(64, 64, 6, 64, 64, 63);
      g.addColorStop(0, 'rgba(40,44,46,.55)');
      g.addColorStop(0.3, 'rgba(40,44,46,.16)');
      g.addColorStop(0.9, 'rgba(60,64,66,.2)');
      g.addColorStop(0.94, 'rgba(236,196,92,.42)');
      g.addColorStop(1, 'rgba(236,196,92,0)');
      c.fillStyle = g;
      c.fillRect(0, 0, 128, 128);
      c.translate(64, 64);
      for (let i = 0; i < 3; i++) {
        c.rotate((Math.PI * 2) / 3);
        for (let k = 0; k < 7; k++) {
          c.fillStyle = `rgba(24,27,29,${0.22 - k * 0.028})`;
          c.beginPath();
          c.moveTo(0, 0);
          c.arc(0, 0, 60, k * 0.09, k * 0.09 + 0.12);
          c.fill();
        }
      }
    });
    this.mesh = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 20), new THREE.MeshBasicMaterial({ map, transparent: true, side: THREE.DoubleSide, depthWrite: false }), max);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
  }
  begin(): void {
    this.mesh.count = 0;
  }
  /** dead: 멎은 프로펠러의 차례 */
  add(hull: THREE.Matrix4, kind: Hull, spin: number, dead = -1): void {
    for (const [i, [x, y, z, r]] of PROPS[kind].entries()) {
      if (this.mesh.count >= this.mesh.instanceMatrix.count) return;
      if (i === dead) continue;
      local.makeRotationZ(spin + x).scale(size.setScalar(r)).setPosition(x, y, z);
      this.mesh.setMatrixAt(this.mesh.count++, m4.multiplyMatrices(hull, local));
    }
  }
  end(): void {
    this.mesh.visible = this.mesh.count > 0;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

export interface Pose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch?: number;
  /** 왼쪽으로 기울면 + */
  bank?: number;
}
/** 같은 기체 여럿을 한 번에 그린다 */
export class Fleet {
  readonly mesh: THREE.InstancedMesh;
  private readonly at = new THREE.Matrix4();

  constructor(private readonly kind: Hull, max: number, private readonly discs: Discs, surface?: (m: THREE.Material) => void) {
    const livery = LIVERY[kind];
    const mat = livery ? airframe(livery) : new THREE.MeshLambertMaterial({ vertexColors: true, emissive: 0x0c0e11 });
    if (surface) surface(mat);
    else if (mat instanceof THREE.MeshLambertMaterial) plated(mat, { grime: 0.3 });
    this.mesh = new THREE.InstancedMesh(GEO[kind](), mat, max);
    this.mesh.frustumCulled = false;
  }
  begin(): void {
    this.mesh.count = 0;
  }
  /** spin: 프로펠러의 각도. 멈춘 기체면 null. */
  put({ x, y, z, yaw, pitch = 0, bank = 0 }: Pose, spin: number | null, scale = 1, dead = -1): void {
    if (this.mesh.count >= this.mesh.instanceMatrix.count) return;
    this.at.compose(pos.set(x, y, z), quat.setFromEuler(euler.set(pitch, yaw, bank)), size.setScalar(scale));
    this.mesh.setMatrixAt(this.mesh.count++, this.at);
    if (spin !== null) this.discs.add(this.at, this.kind, spin, dead);
  }
  end(): void {
    this.mesh.visible = this.mesh.count > 0;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

/** 드론마다 깜빡이는 항법등 셋(왼쪽 붉은색, 오른쪽 초록색, 꼬리 흰색). 한 번에 그린다. */
export class Lamps {
  readonly points: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  private static readonly AT = [[-1.76, 0.5, 1.2], [1.76, 0.5, 1.2], [0, 0.34, 1.3]] as const;
  private n = 0;
  private time = 0;

  constructor(private readonly max: number) {
    const g = new THREE.BufferGeometry();
    for (const k of ['position', 'color']) g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(max * 9), 3).setUsage(THREE.DynamicDrawUsage));
    this.points = new THREE.Points(g, new THREE.PointsMaterial({ map: glow(), size: 5, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false }));
    this.points.frustumCulled = false;
    this.points.renderOrder = 6;
  }
  begin(time: number): void {
    this.n = 0;
    this.time = time;
  }
  put({ x, y, z, yaw, pitch = 0, bank = 0 }: Pose, scale: number, phase: number): void {
    if (this.n >= this.max * 3) return;
    const { position, color } = this.points.geometry.attributes as Record<'position' | 'color', THREE.BufferAttribute>;
    quat.setFromEuler(euler.set(pitch, yaw, bank));
    // 초마다 짧게 두 번 반짝인다
    const t = (this.time * 1.1 + phase) % 1;
    const k = t < 0.09 || (t > 0.2 && t < 0.29) ? 1 : 0.16;
    Lamps.AT.forEach(([ax, ay, az], i) => {
      pos.set(ax, ay, az).multiplyScalar(scale).applyQuaternion(quat);
      position.setXYZ(this.n, x + pos.x, y + pos.y, z + pos.z);
      color.setXYZ(this.n++, i === 1 ? 0.1 * k : k, i === 0 ? 0.12 * k : k, i === 2 ? k : 0.2 * k);
    });
  }
  end(): void {
    const { position, color } = this.points.geometry.attributes as Record<'position' | 'color', THREE.BufferAttribute>;
    position.needsUpdate = color.needsUpdate = true;
    this.points.geometry.setDrawRange(0, this.n);
    this.points.visible = this.n > 0;
  }
}

/** 멀리서 본 수송기: 모양만 남긴 저폴리. 크기와 색은 가까운 기체와 같다. */
export function farTransportGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const { base: P, dark: D, metal: S } = LIVERY.transport!;
  const add = (axis: Axis, s: readonly Station[], c: number, seg = 6): void => void b.geo(loft(axis, s, seg), I, c, 1, true);
  add('z', [[-8.6, 0.3, 0.3, 0, -0.2], [-6.4, 1.3, 1.36], [3, 1.34, 1.42], [10.4, 0.16, 0.3, 0, 0.7]], P);
  for (const s of [-1, 1]) {
    add('x', [[s * 0.8, 2.1, 0.36, -1.2, -0.5], [s * 14, 0.5, 0.07, -0.2, 0.56]], D, 4);
    add('x', [[s * 0.1, 1.1, 0.1, 9, 0.8], [s * 4.4, 0.6, 0.06, 9.2, 0.9]], P, 4);
    b.b(s * 4.4, -0.1, -2.8, 1.4, 1.4, 4, S);
  }
  add('y', [[0.7, 1.5, 0.1, 8.7], [3.6, 0.5, 0.04, 9.6]], P, 4);
  // 항법등은 멀어도 점으로 남게 크게 단다
  return b.b(-14, 0.6, -0.3, 0.8, 0.5, 0.8, NAV_L).b(14, 0.6, -0.3, 0.8, 0.5, 0.8, NAV_R).b(0, 1.1, 10.6, 0.6, 0.6, 0.6, NAV_T).build();
}
/** 지평선의 수송기: 동체와 날개, 꼬리만 남긴 윤곽과 항법등 */
export function specTransportGeo(): THREE.BufferGeometry {
  const { base: P, dark: D } = LIVERY.transport!;
  return new GeoBuilder().b(0, 0.1, 0, 2.6, 2.7, 17, P).b(0, 0.6, -1.2, 27, 0.4, 2.6, D).b(0, 1, 9.2, 9, 0.2, 1.7, P).b(0, 2.3, 9, 0.3, 2.8, 1.7, P)
    .b(-14, 0.6, -0.3, 1.1, 0.8, 1.1, NAV_L).b(14, 0.6, -0.3, 1.1, 0.8, 1.1, NAV_R).build();
}
/** 지평선의 낙하산: 여섯 모 고깔 천과 매달린 병사 */
export function specChuteGeo(cloth: number): THREE.BufferGeometry {
  const { r, rim, top } = CHUTE;
  return new GeoBuilder().geo(new THREE.ConeGeometry(r, top - rim, 6, 1, true), new THREE.Matrix4().makeTranslation(0, (rim + top) / 2, 0), 0xffffff, 1, true).b(0, 0.95, 0, 0.55, 1.8, 0.45, cloth).build();
}
/** 멀리서 본 낙하산: 여덟 폭 천과 줄 넷, 매달린 병사를 한 덩이로. 원점은 발밑이다. */
export function farChuteGeo(cloth: number): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const { r, rim, top } = CHUTE;
  b.geo(new THREE.SphereGeometry(r, 8, 3, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, (top - rim) / r, 1), new THREE.Matrix4().makeTranslation(0, rim, 0), 0xffffff, 1, true);
  for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) b.limb(x * 0.2, 1.6, 0, x * r, rim, z * r, 0.03, 0.03, 0x6d6a62, 3, 0);
  return b.b(0, 1.1, 0, 0.5, 0.9, 0.4, cloth).b(0, 0.42, 0, 0.36, 0.84, 0.3, cloth).b(0, 1.68, 0, 0.3, 0.3, 0.3, 0x2f2a26).build();
}
/**
 * 멀리 있는 것 여럿: 간략한 모양 하나를 되풀이해 드로우콜 한 번에 그린다.
 * haze: 거리 안개의 배율(먼 대형이 안개에 다 묻히지 않게 줄인다), lamps: 가장 밝은 면이 스스로 빛나는 정도
 */
export class Swarm {
  readonly mesh: THREE.InstancedMesh;
  constructor(geo: THREE.BufferGeometry, max: number, { emissive = 0x0c0e11, haze = 1, lamps = 0, side = THREE.FrontSide as THREE.Side } = {}) {
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true, emissive, side });
    mat.onBeforeCompile = (s) => {
      s.fragmentShader = s.fragmentShader
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\ntotalEmissiveRadiance += vColor.rgb * step(0.98, max(vColor.r, vColor.g)) * ${lamps.toFixed(2)};`)
        .replace('#include <fog_fragment>', `#ifdef USE_FOG\ngl_FragColor.rgb = mix(gl_FragColor.rgb, hazeColor(normalize(vFogRay)), hazeAmount(vFogRay * ${haze.toFixed(2)}));\n#endif`);
    };
    mat.customProgramCacheKey = () => `swarm:${haze}:${lamps}`;
    this.mesh = new THREE.InstancedMesh(geo, mat, max);
    this.mesh.frustumCulled = false;
  }
  begin(): void {
    this.mesh.count = 0;
  }
  /** w, h: 옆과 위로 늘이는 배율. 접힌 천과 주저앉은 천에 쓴다. */
  put({ x, y, z, yaw, pitch = 0, bank = 0 }: Pose, w = 1, h = 1, color?: THREE.Color): void {
    if (this.mesh.count >= this.mesh.instanceMatrix.count) return;
    this.mesh.setMatrixAt(this.mesh.count, m4.compose(pos.set(x, y, z), quat.setFromEuler(euler.set(pitch, yaw, bank)), size.set(w, h, w)));
    if (color) this.mesh.setColorAt(this.mesh.count, color);
    this.mesh.count++;
  }
  end(): void {
    this.mesh.visible = this.mesh.count > 0;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
}

/** 날아가는 탄: 꼬리를 끄는 빛줄기 */
export class Shots {
  readonly mesh: THREE.InstancedMesh;
  constructor(max: number, private readonly length: number, color = 0xffc766) {
    this.mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.13, 0.13, 1), new THREE.MeshBasicMaterial({ color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false }), max);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
  }
  /** near: 총구를 막 떠난 탄이 화면을 가리지 않게 줄이는 거리 */
  update(list: readonly { x: number; y: number; z: number; vx: number; vy: number; vz: number }[], from: { x: number; y: number; z: number }, lift = 0): void {
    const n = Math.min(list.length, this.mesh.instanceMatrix.count);
    for (let i = 0; i < n; i++) {
      const s = list[i]!;
      const d = Math.hypot(s.x - from.x, s.y - from.y, s.z - from.z);
      quat.setFromEuler(euler.set(Math.atan2(s.vy, Math.hypot(s.vx, s.vz)), Math.atan2(-s.vx, -s.vz), 0));
      const w = 1 + d / 130;
      this.mesh.setMatrixAt(i, m4.compose(pos.set(s.x, s.y + lift, s.z), quat, size.set(w, w, Math.min(this.length, d * 0.8 + 0.5))));
    }
    this.mesh.count = n;
    this.mesh.visible = n > 0;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

/** 낙하산: 열두 폭 천과 줄. 원점은 매달린 병사의 발밑이다. */
export const CHUTE = { r: 3.2, rim: 6.1, top: 7.9 } as const;
export function chuteGeo(lines = true): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const G = 12;
  const rows = [0, 0.3, 0.58, 0.8, 0.94, 1];
  const { r, rim, top } = CHUTE;
  // 폭마다 가운데가 부풀고 이음매가 파인다
  const at = (k: number, i: number): THREE.Vector3 => {
    const a = (i / (G * 2)) * Math.PI * 2;
    const w = Math.sin((k * Math.PI) / 2) * r * (i % 2 ? 1.05 : 0.95);
    return new THREE.Vector3(Math.cos(a) * w, rim + (top - rim) * Math.cos((k * Math.PI) / 2) + (i % 2 && k === 1 ? 0.22 : 0), Math.sin(a) * w);
  };
  for (let g = 0; g < G * 2; g++) {
    const p: number[] = [];
    const ix: number[] = [];
    rows.forEach((k) => p.push(...at(k, g).toArray(), ...at(k, g + 1).toArray()));
    for (let s = 0; s < rows.length - 1; s++) ix.push(s * 2, s * 2 + 1, s * 2 + 2, s * 2 + 1, s * 2 + 3, s * 2 + 2);
    const q = new THREE.BufferGeometry();
    q.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    q.setIndex(ix);
    q.computeVertexNormals();
    b.geo(q, I, g % 4 < 2 ? 0xffffff : 0xdadada, 1, true);
  }
  if (lines) {
    for (let i = 0; i < G; i++) {
      const e = at(1, i * 2);
      const s = i < G / 4 || i >= (G * 3) / 4 ? 0.2 : -0.2;
      b.limb(s, 1.5, 0, e.x, e.y, e.z, 0.012, 0.012, 0x6d6a62, 3, 0);
    }
  }
  return b.build();
}
/** 멀리 매달린 병사: 두 팔을 들고 다리를 모은 실루엣. 원점은 발밑. */
export function dollGeo(cloth: number, gear: number): THREE.BufferGeometry {
  const b = new GeoBuilder();
  b.ball(0, 1.62, 0, 0.17, gear, 8).b(0, 1.2, 0, 0.42, 0.56, 0.26, cloth).b(0, 1.2, 0.22, 0.36, 0.46, 0.2, gear).b(0, 0.86, 0, 0.36, 0.2, 0.24, gear);
  for (const s of [-1, 1]) b.limb(s * 0.24, 1.42, 0, s * 0.24, 1.86, -0.06, 0.07, 0.05, cloth, 5).limb(s * 0.11, 0.82, 0, s * 0.12, 0.42, -0.16, 0.1, 0.08, cloth, 5).limb(s * 0.12, 0.42, -0.16, s * 0.1, 0.04, 0.02, 0.08, 0.07, gear, 5);
  return b.build();
}
/** 여러 낙하산을 한 번에 그린다 */
export class Chutes {
  readonly mesh: THREE.InstancedMesh;
  private readonly tint = new THREE.Color();
  constructor(max: number) {
    this.mesh = new THREE.InstancedMesh(chuteGeo(), new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, emissive: 0x14161a }), max);
    this.mesh.frustumCulled = false;
    for (let i = 0; i < max; i++) this.mesh.setColorAt(i, this.tint.setHex(0xffffff));
  }
  begin(): void {
    this.mesh.count = 0;
  }
  /** open: 펴진 정도 0..1, flat: 주저앉은 정도 0..1 */
  put(x: number, y: number, z: number, yaw: number, lean: { x: number; z: number }, open: number, flat: number, color: number): void {
    const i = this.mesh.count;
    if (i >= this.mesh.instanceMatrix.count) return;
    const w = 0.22 + 0.78 * open;
    m4.compose(pos.set(x, y, z), quat.setFromEuler(euler.set(lean.x, yaw, lean.z)), size.set(w * (1 + flat * 0.1), (0.62 + 0.38 * open) * (1 - flat * 0.95), w * (1 - flat * 0.25)));
    this.mesh.setMatrixAt(i, m4);
    this.mesh.setColorAt(i, this.tint.setHex(color));
    this.mesh.count++;
  }
  end(): void {
    this.mesh.visible = this.mesh.count > 0;
    this.mesh.instanceMatrix.needsUpdate = this.mesh.instanceColor!.needsUpdate = true;
  }
}
/** 낙하산 천의 빛깔: 번호마다 정해진다 */
export const clothOf = (id: number, foe: boolean): number => {
  const k = mulberry32(id * 7 + (foe ? 1 : 2))();
  return foe ? (k < 0.4 ? 0xc9bfa2 : k < 0.75 ? 0x9b8f6c : 0xb8a58a) : k < 0.5 ? 0xb9c8d6 : 0x8fa7bb;
};
