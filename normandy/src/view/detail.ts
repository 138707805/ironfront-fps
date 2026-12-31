import * as THREE from 'three';
import { mulberry32 } from '../core/math';
import type { Solid } from '../core/solids';

const S = 256;
/** 한 장에 들어가는 값 노이즈의 격자 수와 자갈 수 (가로) */
const LATTICE = 64;
const STONES = 20;

const wrap = (v: number, n: number): number => ((v % n) + n) % n;
/** 이어 붙여도 이음매가 없는 값 노이즈 */
function lattice(n: number, seed: number): (u: number, v: number) => number {
  const rng = mulberry32(seed);
  const g = Float32Array.from({ length: n * n }, rng);
  return (u, v) => {
    const [x, y] = [u * n, v * n];
    const [i, j] = [Math.floor(x), Math.floor(y)];
    let [f, k] = [x - i, y - j];
    f = f * f * (3 - 2 * f);
    k = k * k * (3 - 2 * k);
    const at = (a: number, b: number): number => g[wrap(b, n) * n + wrap(a, n)]!;
    return (at(i, j) * (1 - f) + at(i + 1, j) * f) * (1 - k) + (at(i, j + 1) * (1 - f) + at(i + 1, j + 1) * f) * k;
  };
}

function texture(data: Uint8Array, w: number, h: number, repeat: boolean): THREE.DataTexture {
  const t = new THREE.DataTexture(data, w, h);
  t.wrapS = t.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = repeat ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  t.generateMipmaps = repeat;
  t.anisotropy = 1;
  t.needsUpdate = true;
  return t;
}

/**
 * 셰이더가 화소마다 계산하던 잡음을 처음 한 번만 그려 두는 무늬 두 장. 폰에서 훨씬 싸고, 멀어지면 저절로 뭉개져 반짝이지 않는다.
 * tone: R 뭉게뭉게한 큰 얼룩, G 자갈의 높이, B 자갈마다 다른 밝기, A 격자 64칸짜리 값 노이즈
 * bump: RG 잔 알갱이의 기울기, BA 자갈의 기울기
 */
function draw(): { tone: THREE.DataTexture; bump: THREE.DataTexture } {
  const n = S * S;
  const octaves = [4, 8, 16, 32, 64].map((c, i) => lattice(c, 11 + i));
  const grains = [48, 96, 128].map((c, i) => lattice(c, 31 + i));
  const cell = lattice(LATTICE, 71);
  const rng = mulberry32(97);
  const seeds = Array.from({ length: STONES * STONES }, () => [0.15 + rng() * 0.7, 0.15 + rng() * 0.7, rng()] as const);
  const [cloud, grain, stone, id] = [0, 1, 2, 3].map(() => new Float32Array(n)) as [Float32Array, Float32Array, Float32Array, Float32Array];
  let [lo, hi] = [9, -9];
  for (let j = 0; j < S; j++) {
    for (let i = 0; i < S; i++) {
      const k = j * S + i;
      const [u, v] = [i / S, j / S];
      let sum = 0;
      octaves.forEach((f, o) => (sum += f(u, v) / (1 << (o + 1))));
      cloud[k] = sum;
      lo = Math.min(lo, sum);
      hi = Math.max(hi, sum);
      grain[k] = grains[0]!(u, v) * 0.45 + grains[1]!(u, v) * 0.35 + grains[2]!(u, v) * 0.2;
      // 자갈: 가장 가까운 두 씨앗까지의 거리 차가 돌 사이의 틈이 된다
      const [x, y] = [u * STONES, v * STONES];
      let [d1, d2, tone] = [9, 9, 0];
      for (let b = Math.floor(y) - 1; b <= y + 1; b++) {
        for (let a = Math.floor(x) - 1; a <= x + 1; a++) {
          const q = seeds[wrap(b, STONES) * STONES + wrap(a, STONES)]!;
          const d = Math.hypot(a + q[0] - x, b + q[1] - y);
          if (d < d1) [d2, d1, tone] = [d1, d, q[2]];
          else if (d < d2) d2 = d;
        }
      }
      stone[k] = Math.sqrt(Math.min(1, (d2 - d1) * 1.9));
      id[k] = tone;
    }
  }
  const tone = new Uint8Array(n * 4);
  const bump = new Uint8Array(n * 4);
  const slope = (h: Float32Array, i: number, j: number, dx: number, dy: number, gain: number): number =>
    Math.max(0, Math.min(255, 127.5 + (h[wrap(j + dy, S) * S + wrap(i + dx, S)]! - h[wrap(j - dy, S) * S + wrap(i - dx, S)]!) * gain));
  for (let j = 0; j < S; j++) {
    for (let i = 0; i < S; i++) {
      const k = j * S + i;
      tone.set([Math.max(0, Math.min(1, ((cloud[k]! - lo) / (hi - lo) - 0.5) * 1.15 + 0.5)) * 255, stone[k]! * 255, id[k]! * 255, cell(i / S, j / S) * 255], k * 4);
      bump.set([slope(grain, i, j, 1, 0, 210), slope(grain, i, j, 0, 1, 210), slope(stone, i, j, 1, 0, 170), slope(stone, i, j, 0, 1, 170)], k * 4);
    }
  }
  return { tone: texture(tone, S, S, true), bump: texture(bump, S, S, true) };
}

let made: ReturnType<typeof draw> | null = null;
const maps = (): ReturnType<typeof draw> => (made ??= draw());
/** 비스듬히 보이는 땅의 무늬를 또렷하게 한다. 폰에는 비싸다. */
export function sharpen(on: boolean): void {
  for (const t of Object.values(maps())) {
    if (t.anisotropy === (on ? 4 : 1)) continue;
    t.anisotropy = on ? 4 : 1;
    t.needsUpdate = true;
  }
}

/** 셰이더에 무늬 두 장을 넘긴다. DETAIL_GLSL을 쓰는 재질은 모두 이것을 거쳐야 한다. */
export function detailUniforms(u: Record<string, THREE.IUniform>): Record<string, THREE.IUniform> {
  u.uTone = { value: maps().tone };
  u.uBump = { value: maps().bump };
  return u;
}

/** sNoise는 격자 한 칸이 1인 값 노이즈, sCloud는 무늬 한 장이 1인 뭉게뭉게한 얼룩 */
export const DETAIL_GLSL = /* glsl */ `
uniform sampler2D uTone, uBump;
float sHash(vec2 p) { p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
float sNoise(vec2 p) { return texture2D(uTone, p / ${LATTICE.toFixed(1)}).a; }
float sCloud(vec2 p) { return texture2D(uTone, p).r; }`;
/** 화면에 드러난 높이 h의 기울기만큼 법선을 비튼다. uv가 없는 모형에도 결을 새길 수 있다. */
export const BEND_GLSL = /* glsl */ `
vec3 sBend(vec3 n, vec3 at, float h, float k) {
  vec3 sX = dFdx(at), sY = dFdy(at);
  vec3 r1 = cross(sY, n), r2 = cross(n, sX);
  float det = dot(sX, r1);
  return normalize(abs(det) * n - sign(det) * (dFdx(h) * r1 + dFdy(h) * r2) * k);
}`;

/**
 * 물건이 땅에 닿은 자리의 그늘. 위에서 내려다본 그림 한 장이라 물건이 아무리 많아도 값이 같다.
 * R: 1이면 트인 땅, 0이면 물건 바로 밑.
 */
export function contactMap(solids: readonly Solid[], heightAt: (x: number, z: number) => number, hx: number, hz: number, perMeter = 4): THREE.DataTexture {
  const [w, h] = [hx * 2 * perMeter, hz * 2 * perMeter];
  let a = new Float32Array(w * h);
  for (const s of solids) {
    const y = heightAt((s.x0 + s.x1) / 2, (s.z0 + s.z1) / 2);
    const tall = s.y1 - y;
    // 땅을 이루는 입체와 맵 가장자리의 보이지 않는 벽, 공중에 뜬 것은 뺀다
    if (tall < 0.35 || tall > 30 || s.y0 > y + 1 || (s.x1 - s.x0) * (s.z1 - s.z0) > 900) continue;
    const k = Math.min(1, 0.45 + tall * 0.4) * (s.open ? 0.35 : 1);
    const [i0, i1] = [s.x0, s.x1].map((v) => Math.round((v + hx) * perMeter));
    const [j0, j1] = [s.z0, s.z1].map((v) => Math.round((v + hz) * perMeter));
    for (let j = Math.max(0, j0!); j < Math.min(h, j1!); j++) for (let i = Math.max(0, i0!); i < Math.min(w, i1!); i++) a[j * w + i] = Math.max(a[j * w + i]!, k);
  }
  // 상자 흐림을 가로세로로 두 번씩: 모서리에서 밖으로 약 0.8m까지 번진다
  const r = Math.max(1, Math.round(perMeter * 0.4));
  for (let pass = 0; pass < 4; pass++) {
    const b = new Float32Array(w * h);
    const [len, rows, step, skip] = pass % 2 ? [h, w, w, 1] : [w, h, 1, w];
    for (let q = 0; q < rows; q++) {
      let sum = 0;
      for (let i = -r; i < len; i++) {
        if (i + r < len) sum += a[q * skip + (i + r) * step]!;
        if (i - r - 1 >= 0) sum -= a[q * skip + (i - r - 1) * step]!;
        if (i >= 0) b[q * skip + i * step] = sum / (r * 2 + 1);
      }
    }
    a = b;
  }
  const out = new Uint8Array(w * h * 4);
  a.forEach((v, i) => out.fill(255 * (1 - Math.min(1, v)), i * 4, i * 4 + 4));
  return texture(out, w, h, false);
}
