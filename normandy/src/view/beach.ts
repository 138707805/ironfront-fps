import * as THREE from 'three';
import { mulberry32, noise2 } from '../core/math';
import type { Mission } from '../core/mission';
import { backdrop, BEACH_X, BEACH_Z, DECK, DUNE, flank, SEA, SITE, TRENCH, wireRun, type Beach } from '../core/normandy';
import { Builder } from '../core/layout';
import type { Ground, Terrain } from '../core/terrain';
import { AIR, HAZE_GLSL } from './atmosphere';
import { addSurface, GeoBuilder } from './build';
import { contactMap, DETAIL_GLSL, detailUniforms } from './detail';

const KINDS: readonly Ground[] = ['sand', 'grass', 'shingle', 'dirt'];

/**
 * 해변의 땅. 꼭짓점에는 무엇으로 덮였는지(aMat: 풀, 자갈, 흙)와 그늘(aShade)만 담고, 색과 결은 화소마다 무늬에서 읽는다.
 * 물가의 모래는 젖어 어둡고 매끈하며, 낮은 자리에는 물이 고여 하늘이 비친다.
 */
function soilMaterial(contact: THREE.Texture): THREE.Material {
  const m = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 });
  m.onBeforeCompile = (s) => {
    detailUniforms(s.uniforms);
    s.uniforms.uContact = { value: contact };
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aMat; attribute float aShade; varying vec3 vMat, vGp, vGn; varying float vShade;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMat = aMat; vShade = aShade; vGp = position; vGn = normal;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', /* glsl */ `#include <common>
        varying vec3 vMat, vGp, vGn; varying float vShade; uniform sampler2D uContact;
        ${DETAIL_GLSL}`)
      .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
        vec3 gN = normalize(vGn);
        vec2 gP = abs(gN.y) > 0.5 ? vGp.xz : (abs(gN.x) > abs(gN.z) ? vGp.zy : vGp.xy);
        vec4 gBig = texture2D(uTone, gP * 0.037);
        vec4 gMid = texture2D(uTone, gP * 0.23 + 0.31);
        vec4 gFine = texture2D(uTone, gP * 1.35 + 0.17);
        vec4 gSt = texture2D(uTone, gP * 0.62);
        float gJit = gMid.r - 0.5;
        float gGrass = smoothstep(0.32, 0.68, vMat.x + gJit * 0.8);
        float gStone = smoothstep(0.3, 0.7, vMat.y + gJit * 0.6);
        // 모래 위에 드문드문 드러난 자갈과 조개껍데기
        float gLoose = step(0.9, gSt.b) * smoothstep(0.45, 0.8, gSt.g) * smoothstep(0.55, 0.7, gBig.r + gJit * 0.3) * (1.0 - gGrass);
        float gMud = clamp(vMat.z + gJit * 0.5 * step(0.05, vMat.z), 0.0, 1.0) * (1.0 - gStone);
        float gSand = (1.0 - gGrass) * (1.0 - gStone) * (1.0 - gMud);
        // 물가의 젖은 모래와, 낮은 자리에 고인 물
        float gLow = vGp.y + (gBig.r - 0.5) * 0.7;
        float gDamp = (1.0 - smoothstep(0.6, 1.35, gLow)) * step(vGp.x, 0.0);
        float gPool = gDamp * smoothstep(0.62, 0.7, gBig.r * 0.62 + texture2D(uTone, gP * 0.095 + 0.6).r * 0.38 + vMat.z * 0.3) * step(0.9, gN.y + 0.06);
        // 밀물이 남긴 물결 자국
        float gWave = (gP.x + gMid.r * 1.5 + sin(gP.y * 0.7 + gBig.r * 9.0) * 0.35) * 14.0;
        float gRip = gDamp * gSand * smoothstep(0.35, 0.6, gBig.a + gJit) * (1.0 - smoothstep(0.03, 0.12, fwidth(gP.x)));
        vec3 cSand = mix(vec3(0.29, 0.225, 0.15), vec3(0.42, 0.345, 0.24), gBig.r * 0.6 + gMid.r * 0.4) * (0.82 + gFine.r * 0.36);
        cSand *= 1.0 - gRip * (0.5 + 0.5 * sin(gWave)) * 0.1;
        vec3 cGrass = mix(vec3(0.075, 0.105, 0.032), vec3(0.2, 0.2, 0.075), gBig.r * 0.55 + gMid.r * 0.45) * (0.62 + gFine.r * 0.4 + texture2D(uTone, gP * 2.9).a * 0.36);
        vec3 cStone = mix(vec3(0.2, 0.19, 0.175), vec3(0.42, 0.39, 0.34), gSt.b) * (0.25 + gSt.g * 0.85);
        vec3 cMud = mix(vec3(0.13, 0.092, 0.058), vec3(0.27, 0.2, 0.135), gMid.r * 0.6 + gFine.r * 0.4);
        diffuseColor.rgb = cSand;
        diffuseColor.rgb = mix(diffuseColor.rgb, cMud, gMud);
        diffuseColor.rgb = mix(diffuseColor.rgb, cGrass, gGrass);
        diffuseColor.rgb = mix(diffuseColor.rgb, cStone, max(gStone, gLoose * 0.55));
        diffuseColor.rgb *= mix(vec3(1.0), vec3(0.47, 0.5, 0.54), gDamp * (0.75 + gPool * 0.25));
        diffuseColor.rgb *= vShade * (0.35 + 0.65 * texture2D(uContact, vGp.xz / vec2(${(BEACH_X * 2).toFixed(1)}, ${(BEACH_Z * 2).toFixed(1)}) + 0.5).r);`)
      .replace('#include <normal_fragment_maps>', /* glsl */ `#include <normal_fragment_maps>
        {
          vec4 g1 = texture2D(uBump, gP * 0.62) - 0.5;
          vec2 g2 = texture2D(uBump, gP * 0.17 + 0.4).rg - 0.5;
          vec2 slope = (g1.rg * 0.55 + g2 * 0.7) * (0.45 + gMud * 0.7 + gGrass * 0.6) + g1.ba * max(gStone, gLoose) * 1.5;
          slope.x += cos(gWave) * gRip * 0.2;
          slope *= 1.0 - gPool;
          vec3 bent = abs(gN.y) > 0.5 ? vec3(slope.x, 0.0, slope.y) : (abs(gN.x) > abs(gN.z) ? vec3(0.0, slope.y, slope.x) : vec3(slope, 0.0));
          normal = normalize((viewMatrix * vec4(gN - bent, 0.0)).xyz);
        }`)
      .replace('#include <roughnessmap_fragment>', /* glsl */ `#include <roughnessmap_fragment>
        roughnessFactor = mix(mix(0.97, 0.62, gDamp * gSand), 0.05, gPool);`)
      .replace('#include <fog_fragment>', /* glsl */ `
        #ifdef USE_FOG
        {
          // 고인 물과 젖은 모래에 비친 하늘
          vec3 sV = normalize(vFogRay);
          vec3 sR = reflect(sV, normalize(gN + vec3((gFine.r - 0.5) * 0.05, 0.0, (gFine.a - 0.5) * 0.05)));
          float sF = 0.04 + 0.96 * pow(1.0 - max(-sV.y, 0.0), 4.0);
          vec3 sSky = mix(hazeColor(sR), AIR_WATER_SKY * 1.12, smoothstep(0.05, 0.7, sR.y));
          gl_FragColor.rgb = mix(gl_FragColor.rgb, sSky, sF * max(gPool * 0.95, gDamp * gSand * 0.34));
        }
        #endif
        #include <fog_fragment>`);
  };
  return m;
}

/** 포탄 자국: 눈에만 보이는 얕은 구덩이 */
const CRATERS = ((): { x: number; z: number; r: number }[] => {
  const rng = mulberry32(606);
  return Array.from({ length: 85 }, () => ({ x: -92 + rng() * 118, z: (rng() * 2 - 1) * BEACH_Z * 1.8, r: 1.1 + rng() * 1.7 })).concat(
    Array.from({ length: 26 }, () => ({ x: 38 + rng() * 85, z: (rng() * 2 - 1) * BEACH_Z * 1.4, r: 1.3 + rng() * 1.6 })),
  );
})();

/** x를 4m씩 나눈 칸마다 닿을 수 있는 구덩이만 모아 둔다 */
const NEAR = new Map<number, typeof CRATERS>();
for (const k of CRATERS) {
  for (let i = Math.floor((k.x - k.r * 1.35) / 4); i <= Math.floor((k.x + k.r * 1.35) / 4); i++) NEAR.set(i, [...(NEAR.get(i) ?? []), k]);
}

/** 화면 높이: 규칙의 높이에 잔굴곡과 포탄 자국을 얹는다. 발이 묻히지 않게 주로 아래로만 깎는다. */
function dent(x: number, z: number, y: number): number {
  if (Math.abs(y - TRENCH) < 0.02) return 0;
  let d = (noise2(x * 0.55, z * 0.55) - 0.75) * 0.17;
  for (const k of NEAR.get(Math.floor(x / 4)) ?? []) {
    if (Math.abs(z - k.z) > k.r * 1.35) continue;
    const r = Math.hypot(x - k.x, z - k.z) / k.r;
    if (r < 1.35) d += r < 1 ? (r * r - 1) * 0.34 : (1.35 - r) * 0.2;
  }
  return d;
}

/** 1m 칸마다 윗면을 깔고, 높이가 다른 이웃과는 수직 벽으로 잇는다. */
function ground(t: Terrain): THREE.BufferGeometry[] {
  const line = (a: number, b: number, s: number): number[] => Array.from({ length: Math.round((b - a) / s) }, (_, i) => a + i * s);
  const xs = [...line(-150, -112, 38), ...line(-112, -26, 2), ...line(-26, 56, 1), ...line(56, 130, 2), ...line(130, 250, 10), 250];
  const zs = [...line(-164, -84, 10), ...line(-84, -44, 5), ...line(-44, 44, 1), ...line(44, 84, 5), ...line(84, 164, 10), 164];
  const h = (cx: number, cz: number, x: number, z = cz): number => {
    if (cx > BEACH_X) return backdrop(x, z);
    if (cx < -112) return ((x + 112) / 38) * 2.4;
    const p = t.patchAt(cx, Math.max(-BEACH_Z + 0.5, Math.min(BEACH_Z - 0.5, cz)));
    if (!p) return 0;
    return (p.to === undefined ? p.y : p.y + ((p.to - p.y) * (x - p.x0)) / (p.x1 - p.x0)) + flank(x, z);
  };
  const out: THREE.BufferGeometry[] = [];
  let pos: number[] = [];
  let nor: number[] = [];
  let mat: number[] = [];
  let sh: number[] = [];
  const n = new THREE.Vector3();
  const flush = (): void => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('aMat', new THREE.Float32BufferAttribute(mat, 3));
    g.setAttribute('aShade', new THREE.Float32BufferAttribute(sh, 1));
    g.computeBoundingSphere();
    out.push(g);
    [pos, nor, mat, sh] = [[], [], [], []];
  };
  const vert = (x: number, y: number, z: number, m: readonly number[], k: number): void => {
    pos.push(x, y, z);
    nor.push(n.x, n.y, n.z);
    mat.push(m[1]!, m[2]!, m[3]!);
    sh.push(k);
  };
  const kindAt = (x: number, z: number): Ground => (x < -112 ? 'sand' : x > BEACH_X ? 'grass' : (t.patchAt(x, Math.max(-43.5, Math.min(43.5, z)))?.ground ?? 'sand'));
  /** 꼭짓점을 둘러싼 네 칸을 섞어, 풀과 모래의 경계가 칸 모양으로 끊기지 않게 한다 */
  const blend = (x: number, z: number): number[] => {
    const w = [0, 0, 0, 0];
    for (const a of [-0.6, 0.6]) for (const b of [-0.6, 0.6]) w[KINDS.indexOf(kindAt(x + a, z + b))]! += 0.25;
    return w;
  };
  for (let i = 0; i + 1 < xs.length; i++) {
    const [x0, x1] = [xs[i]!, xs[i + 1]!];
    const cx = (x0 + x1) / 2;
    for (let j = 0; j + 1 < zs.length; j++) {
      const [z0, z1] = [zs[j]!, zs[j + 1]!];
      const cz = (z0 + z1) / 2;
      const at = (x: number, z: number): number => {
        const y = h(cx, cz, x, z);
        return y + dent(x, z, y);
      };
      const q = [[x0, z0], [x0, z1], [x1, z1], [x1, z0]] as const;
      const deep = Math.abs(h(cx, cz, cx) - TRENCH) < 0.02;
      for (const k of [0, 1, 2, 0, 2, 3]) {
        const [x, z] = q[k]!;
        const y = at(x, z);
        const e = 0.5;
        n.set(at(x - e, z) - at(x + e, z), 2 * e, at(x, z - e) - at(x, z + e)).normalize();
        const w = deep ? [0, 0, 0, 1] : blend(x, z);
        // 풀은 군데군데 벗겨지고, 구덩이는 흙이 드러난다
        const bare = w[1]! * Math.max(0, noise2(x * 0.21 + 9, z * 0.21) - 0.55) * 1.6;
        const pit = Math.max(0, -dent(x, z, y) - 0.12) * 3.2;
        w[1] = w[1]! * (1 - Math.min(1, bare + pit * 1.6));
        w[3] = Math.min(1, w[3]! + bare + pit);
        const shade = (deep ? 0.66 : 1) * (0.9 + noise2(x * 0.9 + 3, z * 0.9) * 0.2) * (1 - Math.min(0.25, pit * 0.3));
        vert(x, y, z, w, shade);
      }
      // 벽: 이웃 칸이 더 높으면 그 사이를 막는다
      const wall = (ax: number, az: number, bx: number, bz: number, ox: number, oz: number, nx: number, nz: number): void => {
        const [la, lb] = [h(cx, cz, ax, az), h(cx, cz, bx, bz)];
        const [ha, hb] = [h(ox, oz, ax, az), h(ox, oz, bx, bz)];
        if (ha - la < 0.05 && hb - lb < 0.05) return;
        n.set(nx, 0.15, nz).normalize();
        const w = la > 8 ? [0, 0, 0, 1] : [0.4, 0, 0, 0.6];
        const p = [[ax, la - 0.3, az], [bx, lb - 0.3, bz], [bx, hb + dent(bx, bz, hb), bz], [ax, ha + dent(ax, az, ha), az]] as const;
        for (const k of [0, 1, 2, 0, 2, 3]) vert(p[k]![0], p[k]![1], p[k]![2], w, k > 1 ? 0.95 : 0.45);
      };
      if (cx < -112) continue;
      wall(x0, z1, x0, z0, x0 - 0.5, cz, 1, 0);
      wall(x1, z0, x1, z1, x1 + 0.5, cz, -1, 0);
      if (Math.abs(cz) > BEACH_Z) continue;
      wall(x0, z0, x1, z0, cx, z0 - 0.5, 0, 1);
      wall(x1, z1, x0, z1, cx, z1 + 0.5, 0, -1);
    }
    if (pos.length > 130000) flush();
  }
  flush();
  return out;
}

/** 바다: 먼바다는 너울지고, 물가에서는 거품 띠가 밀려왔다 빠진다. */
function sea(time: { value: number }, hulls: { value: THREE.Vector2[] }): THREE.Mesh {
  const g = new THREE.PlaneGeometry(1, 1, 90, 60).rotateX(-Math.PI / 2);
  const p = g.getAttribute('position');
  // 물가 쪽을 촘촘히: 0..1 → -900..-58
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i) + 0.5;
    p.setXYZ(i, -58 - 840 * Math.pow(1 - u, 3), 0, p.getZ(i) * (300 + 1500 * Math.pow(1 - u, 2)));
  }
  const m = new THREE.Mesh(g, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: detailUniforms({ uTime: time, uAir: AIR, uHull: hulls }),
    vertexShader: /* glsl */ `
      uniform float uTime; varying vec3 vP;
      void main() {
        vP = position;
        float k = smoothstep(-95.0, -170.0, vP.x);
        vP.y = ${SEA.toFixed(2)} + (sin(vP.x * 0.16 - uTime * 1.3 + vP.z * 0.05) * 0.26 + sin(vP.z * 0.21 + uTime * 0.9 + vP.x * 0.07) * 0.14) * k
             + sin(vP.x * 0.35 - uTime * 1.5) * 0.05 * (1.0 - k);
        gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      ${HAZE_GLSL}
      varying vec3 vP; uniform float uTime; uniform vec2 uHull[${1 + SITE.others.length}];
      ${DETAIL_GLSL}
      void main() {
        // 배 안으로는 물이 들어오지 않는다
        float wake = 0.0;
        for (int i = 0; i < ${1 + SITE.others.length}; i++) {
          vec2 d = abs(vP.xz - uHull[i]);
          if (d.x < 5.6 && d.y < 1.66) discard;
          wake = max(wake, smoothstep(1.3, 0.0, length(max(d - vec2(5.6, 1.66), 0.0))));
        }
        vec3 ray = vP - cameraPosition;
        float dist = length(ray);
        vec3 V = ray / dist;
        vec2 uv = vP.xz;
        float near = smoothstep(130.0, 20.0, dist);
        float a = sCloud(uv * vec2(0.09, 0.04) - vec2(uTime * 0.016, 0.0)) - 0.5;
        // 너울 위에 잔물결 두 겹을 엇갈려 흘린다
        vec2 g1 = texture2D(uBump, uv * vec2(0.075, 0.045) - vec2(uTime * 0.035, uTime * 0.008)).rg - 0.5;
        vec2 g2 = texture2D(uBump, uv * vec2(0.21, 0.15) + vec2(-uTime * 0.05, uTime * 0.03)).rg - 0.5;
        float swell = cos(uv.x * 0.35 - uTime * 1.5 + a * 3.0) * 0.12;
        vec3 N = normalize(vec3(g1.x * 0.95 + g2.x * near * 0.8 + swell, 1.0, g1.y * 0.7 + g2.y * near * 0.6));
        vec3 R = reflect(V, N);
        float fres = 0.05 + 0.95 * pow(1.0 - max(dot(-V, N), 0.0), 4.0);
        vec3 c = mix(mix(AIR_WATER_DEEP * 1.25, vec3(0.36, 0.42, 0.38), smoothstep(1.2, 0.1, ${SEA.toFixed(2)} - (vP.x + 112.0) / 86.0 * 1.6) * 0.5), mix(hazeColor(R), AIR_WATER_SKY, smoothstep(0.05, 0.6, R.y)), fres);
        // 물 깊이: 해변이 고르게 기울어 있어 x만으로 정해진다
        float bed = (vP.x + 112.0) / 86.0 * 1.6;
        float swash = sin(uTime * 0.55 + vP.z * 0.045) * 0.045 + sin(uTime * 0.31 + vP.z * 0.11) * 0.03 + a * 0.05;
        float depth = ${SEA.toFixed(2)} + swash - bed;
        float line = fract(depth * 3.2 + uTime * 0.16 + a * 0.35);
        float froth = sCloud(uv * 0.24 + vec2(uTime * 0.025, 0.0)) * 0.55 + sCloud(uv * 0.83 - vec2(uTime * 0.03, 0.0)) * 0.45;
        float surf = smoothstep(0.55, 0.0, depth) * smoothstep(0.62, 0.95, line) * 0.9;
        float edge = smoothstep(0.10, 0.0, depth);
        float caps = smoothstep(0.66, 0.8, sCloud(uv * vec2(0.05, 0.021) - vec2(uTime * 0.05, 0.0))) * smoothstep(0.6, 1.4, depth) * 0.6;
        float foam = clamp((surf + edge + caps + wake * 0.8) * smoothstep(0.36, 0.6, froth), 0.0, 1.0);
        c = mix(c, AIR_FOAM, foam * 0.85);
        c = mix(c, hazeColor(V), hazeAmount(ray));
        gl_FragColor = vec4(c, clamp(smoothstep(0.0, 0.05, depth) * (0.62 + smoothstep(0.1, 0.9, depth) * 0.36) + foam * 0.4 * step(0.0, depth), 0.0, 1.0));
      }`,
  }));
  m.frustumCulled = false;
  return m;
}

const HULL = 0x6a6f66;
const HULL2 = 0x585d55;
/** 상륙정: 합판 뱃전, 강철 램프, 뒤쪽 조타석. 원점은 배 가운데의 물에 닿는 바닥. */
function hull(): THREE.BufferGeometry {
  const b = new GeoBuilder(false, 0.2);
  const [x0, x1, z, top] = [DECK.x0, DECK.x1, DECK.z, DECK.wall];
  b.b(0, 0.22, 0, x1 - x0, 0.26, z * 2, 0x5a4c3a);
  for (let i = 0; i < 9; i++) b.b(x0 + 0.55 + i, 0.365, 0, 0.07, 0.03, z * 2, 0x45392b);
  for (const s of [-1, 1]) {
    b.b(0, top / 2 - 0.25, s * (z + 0.1), x1 - x0 + 0.2, top + 0.5, 0.14, HULL);
    b.b(0, top + 0.02, s * (z + 0.12), x1 - x0 + 0.3, 0.1, 0.26, HULL2);
    b.b(0, 0.85, s * (z + 0.02), x1 - x0, 0.09, 0.07, HULL2);
    for (let i = 0; i < 8; i++) b.b(x0 + 0.6 + i * 1.15, top / 2 + 0.2, s * (z + 0.01), 0.09, top - 0.4, 0.06, HULL2);
    b.b(x1 - 0.05, top / 2 + 0.35, s * (z + 0.12), 0.24, top + 0.7, 0.24, HULL2);
    // 뱃전 바깥 흰 번호
    b.b(1.8, 1.15, s * (z + 0.18), 1.5, 0.34, 0.012, 0xd9d8cc);
  }
  // 기관실과 조타석, 기관총 자리
  b.b(x0 - 0.75, 0.95, 0, 1.5, 1.9, z * 2 + 0.3, HULL).b(x0 - 1.7, 0.55, 0, 0.6, 1.5, z * 2, HULL2);
  b.b(x0 - 0.35, 2.15, 0.85, 0.5, 0.6, 0.9, HULL2).b(x0 - 0.75, 2.05, -0.75, 0.9, 0.35, 1.1, HULL2);
  b.b(x0 - 0.75, 2.25, -0.75, 0.7, 0.1, 0.85, 0x2b2c28);
  b.tube(x0 - 0.1, 2.3, -0.75, 0.03, 0.01, 0x222222);
  return b.build();
}
function rampGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(false, 0.2);
  const w = DECK.z * 2 - 0.05;
  b.b(0, 1.12, 0, 0.12, 2.25, w, HULL2);
  for (let i = 0; i < 7; i++) b.b(-0.08, 0.2 + i * 0.32, 0, 0.05, 0.06, w - 0.2, 0x3d413b);
  for (const s of [-1, 1]) b.b(-0.08, 1.12, s * (w / 2 - 0.1), 0.07, 2.2, 0.12, 0x3d413b);
  return b.build();
}

/** 수평선의 함대: 거리에 묻히는 실루엣 */
function fleet(): THREE.BufferGeometry {
  const b = new GeoBuilder(false);
  const c = 0x4c545c;
  const rng = mulberry32(5);
  for (let i = 0; i < 13; i++) {
    const [x, z] = [-300 - rng() * 190, -420 + i * 68 + rng() * 34];
    const s = 0.8 + rng() * 0.9;
    b.b(x, 2.2 * s, z, 6 * s, 5 * s, 44 * s, c).b(x, 5 * s, z + 23 * s, 4 * s, 3.4 * s, 7 * s, c, 0.4);
    b.b(x, 7.5 * s, z + 5 * s, 5 * s, 6 * s, 9 * s, c).b(x, 11 * s, z + 6 * s, 3.5 * s, 3 * s, 5 * s, c);
    b.b(x, 9 * s, z - 6 * s, 3 * s, 7 * s, 3.4 * s, c).b(x, 16 * s, z + 6 * s, 0.5 * s, 10 * s, 0.5 * s, c);
    for (const k of [-15, 15]) b.b(x, 6 * s, z + k * s, 3 * s, 2 * s, 4 * s, c).b(x + 3 * s, 6.4 * s, z + k * s, 5 * s, 0.5 * s, 0.5 * s, c);
  }
  // 방공 풍선
  for (let i = 0; i < 9; i++) {
    const [x, y, z] = [-190 - rng() * 170, 48 + rng() * 26, -250 + i * 62 + rng() * 25];
    b.ball(x, y, z, 5, 0x7d858a, 10, 1, 0.8, 1.9).ball(x, y + 0.5, z - 9, 2.4, 0x737b80, 6, 1.8, 0.5, 1).b(x, y / 2, z, 0.09, y, 0.09, 0x5d6468);
  }
  return b.build();
}

/** 병사들이 놓친 장비: 철모, 배낭, 소총, 구명대 */
function litter(b: Builder, t: Terrain): void {
  const rng = mulberry32(16);
  for (let i = 0; i < 64; i++) {
    const x = i < 44 ? -95 + rng() * 68 : -25.5 + rng() * 3.5;
    const z = (rng() * 2 - 1) * 40;
    b.lift = t.heightAt(x, z);
    const r = rng() * 6;
    const kind = i % 4;
    if (kind === 0) b.cyl(x, 0, z, 0.06, 0.15, 0.13, 0x565a3f, 9);
    else if (kind === 1) b.vis(x, 0, z, 0.42, 0.24, 0.34, 0x8a7f5c, { ry: r, rx: 0.2 });
    else if (kind === 2) {
      b.vis(x, 0.02, z, 1.05, 0.05, 0.05, 0x5d3f28, { ry: r });
      b.vis(x, 0.03, z, 0.3, 0.09, 0.045, 0x5d3f28, { ry: r });
    } else b.cyl(x, 0, z, 0.24, 0.24, 0.09, 0x77806a, 10);
  }
  b.lift = 0;
}

/** 폭약통을 지고 오다 쓰러진 자리와 통나무처럼 묶인 긴 관 */
function chargeGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(false, 0.3);
  for (const [y, z] of [[0.06, -0.07], [0.06, 0.07], [0.18, 0]] as const) b.cyl({ x: 0, y, z, r0: 0.055, r1: 0.055, h: 1.7, c: 0x5c6040, seg: 8, rz: Math.PI / 2 }, 1, true);
  for (const x of [-0.5, 0, 0.5]) b.b(x, 0.11, 0, 0.07, 0.28, 0.3, 0xb7a77a);
  return b.build();
}

/** 임무 지도의 땅, 바다, 상륙정과, 임무가 진행되며 바뀌는 것들 */
export class BeachView {
  readonly group = new THREE.Group();
  private readonly boats: { root: THREE.Group; ramp: THREE.Mesh; dx: number }[];
  private readonly hulls: { value: THREE.Vector2[] };
  private readonly wire: THREE.Mesh;
  private readonly pack: THREE.Mesh;
  private readonly glow: THREE.Mesh;

  constructor(map: Beach, time: { value: number }, mobile: boolean) {
    const soil = soilMaterial(contactMap(map.solids, (x, z) => map.terrain.heightAt(x, z), BEACH_X, BEACH_Z, mobile ? 3 : 4));
    for (const g of ground(map.terrain)) {
      const m = new THREE.Mesh(g, soil);
      m.receiveShadow = true;
      this.group.add(m);
    }
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    addSurface(mat, false, !mobile, undefined, 0.25);
    const add = (g: THREE.BufferGeometry, cast = true): THREE.Mesh => {
      const m = new THREE.Mesh(g, mat);
      m.castShadow = cast;
      m.receiveShadow = true;
      this.group.add(m);
      return m;
    };
    add(fleet(), false).frustumCulled = false;
    const extra = new Builder();
    litter(extra, map.terrain);
    const junk = new GeoBuilder(false, 0.2);
    for (const q of extra.out.boxes) junk.box(q);
    for (const q of extra.out.cyls) junk.cyl(q, 1, true);
    add(junk.build());

    const coil = new Builder();
    wireRun(coil, -2, 2);
    const strands = new GeoBuilder();
    for (const q of coil.out.boxes) strands.box(q);
    this.wire = add(strands.build());
    this.pack = add(chargeGeo());
    this.glow = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffc46a, toneMapped: false }));
    this.group.add(this.glow);

    const [h, r] = [hull(), rampGeo()];
    this.boats = [SITE.boat, ...SITE.others].map(({ x, z }) => {
      const root = new THREE.Group();
      const body = new THREE.Mesh(h, mat);
      const ramp = new THREE.Mesh(r, mat);
      body.castShadow = ramp.castShadow = body.receiveShadow = ramp.receiveShadow = true;
      ramp.position.set(DECK.x1 + 0.05, 0.22, 0);
      root.add(body, ramp);
      root.position.z = z;
      this.group.add(root);
      return { root, ramp, dx: x - SITE.boat.x };
    });
    this.hulls = { value: this.boats.map(() => new THREE.Vector2()) };
    this.group.add(sea(time, this.hulls));
  }

  update(m: Mission | null, time: number): void {
    this.boats.forEach(({ root, ramp, dx }, i) => {
      const b = m?.boat ?? { x: SITE.boat.x, bob: 0, ramp: 1 };
      const sail = Math.min(1, Math.max(0, (SITE.boat.x - b.x) / 40));
      const bob = i ? Math.sin(time * 1.5 + i * 2) * 0.16 * sail : b.bob;
      root.position.set(b.x + dx, bob, root.position.z);
      this.hulls.value[i]!.set(b.x + dx - 0.7, root.position.z);
      root.rotation.set(Math.sin(time * 1.1 + i) * 0.03 * sail, 0, Math.sin(time * 1.7 + i) * 0.035 * sail);
      // 램프는 앞으로 넘어가 물에 닿는다
      ramp.rotation.z = -Math.min(1, b.ramp * b.ramp) * 1.72;
    });
    this.wire.visible = !m?.open;
    const f = m?.fuse;
    const stage = m?.stage ?? 0;
    this.pack.visible = f?.kind === 'gun' || (stage <= 2 && !m?.carrying && !m?.open);
    if (f) {
      this.pack.position.set(f.x + (f.kind === 'wire' ? -0.2 : 0), f.kind === 'wire' ? DUNE + 0.02 : f.y, f.z);
      this.pack.rotation.y = 0;
    } else {
      this.pack.position.set(SITE.charge.x, SITE.charge.y, SITE.charge.z);
      this.pack.rotation.y = 0.7;
    }
    this.glow.visible = !!f && Math.sin(time * 40) > -0.4;
    if (f) this.glow.position.set(this.pack.position.x - 0.9, this.pack.position.y + 0.2, f.z);
  }
}
