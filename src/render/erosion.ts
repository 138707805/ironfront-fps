import { clamp, lerp, mulberry32, smooth } from '../core/math';

/** 물과 바람에 깎인 땅. 같은 씨앗이면 언제나 같은 땅이 나온다. */
export const ERODE = { seed: 1604, octaves: 6, gain: 0.5, lacunarity: 2.03, /** 가파를수록 잔결이 눌리는 정도 */ wash: 1.15, /** 이보다 가파르면 흙이 흘러내린다(칸마다의 높이 차) */ talus: 0.022 } as const;

const hash = (x: number, y: number, seed: number): number => {
  const h = Math.imul(x * 374761393 + y * 668265263 + seed * 1442695041, 1274126177);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
};
/** 값 노이즈와 그 기울기 [값 0..1, d/dx, d/dy] */
export function noiseD(x: number, y: number, seed: number): [number, number, number] {
  const [xi, yi] = [Math.floor(x), Math.floor(y)];
  const [fx, fy] = [x - xi, y - yi];
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const [du, dv] = [30 * fx * fx * (fx * (fx - 2) + 1), 30 * fy * fy * (fy * (fy - 2) + 1)];
  const [a, b, c, d] = [hash(xi, yi, seed), hash(xi + 1, yi, seed), hash(xi, yi + 1, seed), hash(xi + 1, yi + 1, seed)];
  const k = a - b - c + d;
  return [a + (b - a) * u + (c - a) * v + k * u * v, du * (b - a + k * v), dv * (c - a + k * u)];
}
/** 여러 겹 노이즈 0..1 */
export function fbm(x: number, y: number, seed: number = ERODE.seed, octaves: number = ERODE.octaves): number {
  let [sum, amp, all] = [0, 0.5, 0];
  for (let i = 0; i < octaves; i++) {
    sum += noiseD(x, y, seed + i)[0] * amp;
    all += amp;
    amp *= ERODE.gain;
    [x, y] = [x * ERODE.lacunarity + 17.3, y * ERODE.lacunarity - 9.1];
  }
  return sum / all;
}
/** 산등성이: 골이 둥글고 마루가 날카롭다 0..1 */
export function ridged(x: number, y: number, seed: number = ERODE.seed, octaves: number = ERODE.octaves): number {
  let [sum, amp, all, carry] = [0, 0.5, 0, 1];
  for (let i = 0; i < octaves; i++) {
    const n = (1 - Math.abs(noiseD(x, y, seed + 31 + i)[0] * 2 - 1)) ** 2;
    sum += n * amp * carry;
    all += amp;
    // 마루 위에만 잔마루가 얹힌다
    carry = clamp(n * 1.6, 0, 1);
    amp *= ERODE.gain;
    [x, y] = [x * ERODE.lacunarity - 5.7, y * ERODE.lacunarity + 13.9];
  }
  return sum / all;
}
/** 물길이 난 땅 0..1: 가파른 곳일수록 잔결을 덜 얹어, 비탈은 매끈하게 씻기고 평지와 마루에 결이 남는다. */
export function washed(x: number, y: number, seed: number = ERODE.seed, octaves: number = ERODE.octaves): number {
  let [sum, amp, all, gx, gy] = [0, 0.5, 0, 0, 0];
  for (let i = 0; i < octaves; i++) {
    const [n, dx, dy] = noiseD(x, y, seed + 71 + i);
    gx += dx * amp;
    gy += dy * amp;
    sum += (n * amp) / (1 + ERODE.wash * (gx * gx + gy * gy));
    all += amp;
    amp *= ERODE.gain;
    [x, y] = [x * 1.62 - y * 1.22, x * 1.22 + y * 1.62];
  }
  return sum / all;
}

export interface Isle {
  /** 가운데와 반지름(m), 꼭대기 높이 */
  x: number;
  z: number;
  r: number;
  h: number;
  seed: number;
  /** 이쪽(라디안, x축에서 z축으로)은 바다로 곧게 떨어지는 절벽 */
  cliff: number;
}
/** 섬의 높이(m). 물 밑은 음수다: 여울이 얕게 이어지다 깊어지고, 둘레에 암초가 드문드문 솟는다. */
export function isleHeight(s: Isle, x: number, z: number): number {
  const [dx, dz] = [(x - s.x) / s.r, (z - s.z) / s.r];
  // 둘레를 비틀어 곶과 만을 만든다
  const wx = dx + (fbm(dx * 2.3, dz * 2.3, s.seed, 4) - 0.5) * 0.75;
  const wz = dz + (fbm(dx * 2.3 + 40, dz * 2.3 - 11, s.seed, 4) - 0.5) * 0.75;
  const d = Math.hypot(wx, wz);
  const face = Math.max(0, Math.cos(Math.atan2(wz, wx) - s.cliff));
  const shore = 1 - d;
  if (shore < 0) {
    const reef = Math.max(0, ridged(dx * 9, dz * 9, s.seed + 5, 3) - 0.62) * 46 * smooth(-0.34, -0.05, shore);
    return shore * 60 - 1.5 + reef;
  }
  const rise = lerp(smooth(0, 0.9, shore), Math.min(1, 0.32 + shore * 0.9) * smooth(0, 0.05, shore), face ** 1.5);
  const body = 0.3 + 0.75 * ridged(dx * 1.9 + 3, dz * 1.9, s.seed, 5) ** 1.15;
  const cut = (washed(dx * 5.2, dz * 5.2, s.seed, 5) - 0.32) * 0.34;
  return Math.max(0.4, s.h * rise * (body + cut * smooth(0.02, 0.3, shore)));
}
/** n×n 칸의 높이표. 한 변이 size(m)이고 가운데가 섬의 가운데다. */
export function isleField(s: Isle, n: number, size: number): Float32Array {
  const f = new Float32Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) f[j * n + i] = isleHeight(s, s.x + (i / (n - 1) - 0.5) * size, s.z + (j / (n - 1) - 0.5) * size);
  return f;
}
/** 흘러내림: 너무 가파른 칸의 흙을 가장 낮은 이웃으로 옮긴다. 전체의 양은 그대로다. talus: 한 칸에 버티는 높이 차(m) */
export function slump(f: Float32Array, n: number, talus: number, times = 4): Float32Array {
  for (let k = 0; k < times; k++) {
    for (let j = 1; j < n - 1; j++) {
      for (let i = 1; i < n - 1; i++) {
        const c = j * n + i;
        const low = [c - 1, c + 1, c - n, c + n].reduce((a, b) => (f[b]! < f[a]! ? b : a));
        const over = f[c]! - f[low]! - talus;
        if (over <= 0) continue;
        f[c]! -= over * 0.25;
        f[low]! += over * 0.25;
      }
    }
  }
  return f;
}
/** 빗방울: 비탈을 따라 구르며 깎고, 느려지면 쌓는다. 골이 이어진 물길이 난다. */
export function rain(f: Float32Array, n: number, drops: number, seed: number = ERODE.seed): Float32Array {
  const rng = mulberry32(seed);
  for (let d = 0; d < drops; d++) {
    let [x, y, vx, vy, load] = [1 + rng() * (n - 3), 1 + rng() * (n - 3), 0, 0, 0];
    for (let s = 0; s < 40; s++) {
      const c = Math.floor(y) * n + Math.floor(x);
      const [gx, gy] = [f[c + 1]! - f[c]!, f[c + n]! - f[c]!];
      [vx, vy] = [vx * 0.6 - gx, vy * 0.6 - gy];
      const v = Math.hypot(vx, vy);
      if (v < 1e-4) break;
      const [nx, ny] = [x + vx / v, y + vy / v];
      if (nx < 1 || ny < 1 || nx > n - 2 || ny > n - 2 || f[c]! < 0) break;
      const drop = f[c]! - f[Math.floor(ny) * n + Math.floor(nx)]!;
      // 빠르면 더 싣고, 오르막이나 평지에서는 내려놓는다
      const want = Math.max(drop, 0) * 0.5;
      const move = load > want ? (want - load) * 0.3 : Math.min((want - load) * 0.12, Math.max(drop, 0) * 0.5);
      f[c]! -= move;
      load += move;
      [x, y] = [nx, ny];
    }
  }
  return f;
}
/** 이웃한 칸끼리의 높이 차의 흩어진 정도. 매끈한 원뿔은 작고 깎인 능선은 크다. */
export function roughness(f: Float32Array, n: number): number {
  let [s, q, m] = [0, 0, 0];
  for (let j = 1; j < n - 1; j++) {
    for (let i = 1; i < n - 1; i++) {
      const c = j * n + i;
      const lap = f[c - 1]! + f[c + 1]! + f[c - n]! + f[c + n]! - 4 * f[c]!;
      s += lap;
      q += lap * lap;
      m++;
    }
  }
  return Math.sqrt(Math.max(0, q / m - (s / m) ** 2));
}

/** 하늘 돔의 먼 능선에 얹는 잔마루. hash()가 있는 셰이더에 붙인다. */
export const RIDGE_GLSL = /* glsl */ `
float erodedRidge(float x, float seed) {
  float sum = 0.0, amp = 0.5, carry = 1.0;
  for (int i = 0; i < 4; i++) {
    float c = floor(x), f = x - c;
    f = f * f * (3.0 - 2.0 * f);
    float n = 1.0 - abs(mix(hash(vec2(c, seed)), hash(vec2(c + 1.0, seed)), f) * 2.0 - 1.0);
    n *= n;
    sum += n * amp * carry;
    carry = clamp(n * 1.6, 0.0, 1.0);
    amp *= 0.5; x = x * 2.03 + 7.1; seed += 3.0;
  }
  return sum;
}
`;
