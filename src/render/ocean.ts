/** 파도 하나: 나아가는 방향(라디안), 물결 길이, 높이(m) */
export interface Wave {
  dir: number;
  len: number;
  amp: number;
}
export const SEA = {
  /** 너울에서 잔물결까지. 길이가 서로 나누어떨어지지 않아 무늬가 되풀이되지 않는다. */
  waves: [{ dir: 0.35, len: 118, amp: 0.95 }, { dir: 0.92, len: 67, amp: 0.55 }, { dir: -0.28, len: 37, amp: 0.3 }, { dir: 1.7, len: 19, amp: 0.13 }] as readonly Wave[],
  /** 물마루가 이만큼 솟으면 거품이 인다(파고 합에 대한 비율) */
  foam: 0.52,
  gravity: 9.8,
} as const;
/** 다 겹쳤을 때의 높이 */
export const CREST = SEA.waves.reduce((s, w) => s + w.amp, 0);

const parts = SEA.waves.map(({ dir, len, amp }, i) => {
  const k = (Math.PI * 2) / len;
  // 깊은 물에서는 긴 물결일수록 빠르다
  return { kx: Math.cos(dir) * k, kz: Math.sin(dir) * k, w: Math.sqrt(SEA.gravity * k), amp, phase: i * 1.7 };
});
/** 그 자리의 수면 높이와 기울기(해석적 미분) */
export function waveAt(x: number, z: number, t: number, scale = 1): { y: number; dx: number; dz: number } {
  let [y, dx, dz] = [0, 0, 0];
  for (const p of parts) {
    const a = x * p.kx + z * p.kz - p.w * t + p.phase;
    y += Math.sin(a) * p.amp;
    dx += Math.cos(a) * p.amp * p.kx;
    dz += Math.cos(a) * p.amp * p.kz;
  }
  return { y: y * scale, dx: dx * scale, dz: dz * scale };
}
/** 수면의 법선 (길이 1) */
export function waveNormal(x: number, z: number, t: number, scale = 1): [number, number, number] {
  const { dx, dz } = waveAt(x, z, t, scale);
  const l = Math.hypot(dx, 1, dz);
  return [-dx / l, 1 / l, -dz / l];
}
/** 비스듬히 볼수록 하늘을 많이 비춘다 (슐릭) */
export const fresnel = (cos: number, base = 0.02): number => base + (1 - base) * (1 - Math.min(1, Math.max(0, cos))) ** 5;
/** 그 높이에 거품이 이는 정도 0..1 */
export const foamAt = (y: number, scale = 1): number => {
  const t = Math.min(1, Math.max(0, (y / (CREST * scale || 1) - SEA.foam) / 0.3));
  return t * t * (3 - 2 * t);
};

const f = (n: number): string => n.toFixed(5);
/** waveAt과 같은 표에서 만든 셰이더. x: 높이, yz: 기울기 */
export const WAVE_GLSL = /* glsl */ `
vec3 oceanWave(vec2 p, float t) {
  vec3 o = vec3(0.0);
  float a;
${parts.map((p) => `  a = p.x * ${f(p.kx)} + p.y * ${f(p.kz)} - ${f(p.w)} * t + ${f(p.phase)}; o += vec3(sin(a), cos(a) * ${f(p.kx)}, cos(a) * ${f(p.kz)}) * ${f(p.amp)};`).join('\n')}
  return o;
}
float seaFresnel(float c) { return 0.02 + 0.98 * pow(1.0 - clamp(c, 0.0, 1.0), 5.0); }
`;
/** 물에 비친 하늘: 안개와 같은 색, 그 위의 푸른 하늘, 하늘 돔과 같은 식으로 흐르는 구름. HAZE_GLSL과 NOISE_GLSL 뒤에 붙인다. */
export const MIRROR_GLSL = /* glsl */ `
vec3 seaMirror(vec3 R, float t) {
  R.y = abs(R.y);
  float s = dot(normalize(R.xz + 1e-4), normalize(SUN.xz)) * 0.5 + 0.5;
  vec3 c = mix(hazeColor(R), mix(AIR_MID_W, AIR_MID_E, s), smoothstep(0.04, 0.32, R.y));
  c = mix(c, AIR_WATER_SKY, smoothstep(0.2, 0.75, R.y));
  vec2 q = R.xz / (R.y + 0.11) * 0.5 + vec2(t * 0.006, t * 0.002);
  float n = sNoise(q) * 0.55 + sNoise(q * 2.03 + 3.1) * 0.3 + sNoise(q * 4.1 + 7.7) * 0.15;
  float d = smoothstep(1.0 - AIR_COVER.x, 1.25 - AIR_COVER.x, n) * smoothstep(0.02, 0.2, R.y);
  return mix(c, AIR_CLOUD * 0.8, d * AIR_COVER.y * 0.5);
}
/** 해가 부서지는 길: 넓은 띠와 반짝이는 낱알 */
vec3 seaGlint(vec3 R, float grain) {
  float s = max(dot(R, SUN), 0.0);
  return AIR_GLINT * (pow(s, 180.0) * (0.4 + grain * 1.6) + pow(s, 26.0) * 0.16);
}
`;

/* ---------- 해안 셰이더의 거친 물결 ---------- */
/** 게르스트너식 물결 하나: 나아가는 방향(라디안), 길이, 높이(m), 마루를 모으는 정도(0..1) */
export interface Chop {
  dir: number;
  len: number;
  amp: number;
  chop: number;
}
/**
 * 해안(view/coast)과 함대 물살(view/landingwave)이 겹쳐 쓰는 잔물결·너울 표. SEA와 달리 마루를 가로로 모아
 * 뾰족하게 만들고, 골은 넓게 둔다. 규칙(core)과 소리에는 끼지 않는 그림 전용 표다.
 */
export const CHOP = {
  waves: [
    { dir: 0.05, len: 26, amp: 0.32, chop: 0.55 },
    { dir: 0.48, len: 14.5, amp: 0.19, chop: 0.7 },
    { dir: -0.36, len: 8.8, amp: 0.1, chop: 0.8 },
    { dir: 0.82, len: 5.3, amp: 0.055, chop: 0.9 },
    { dir: -0.7, len: 3.4, amp: 0.028, chop: 1 },
  ] as readonly Chop[],
} as const;
const chopParts = CHOP.waves.map(({ dir, len, amp, chop }, i) => {
  const k = (Math.PI * 2) / len;
  return { kx: Math.cos(dir) * k, kz: Math.sin(dir) * k, w: Math.sqrt(SEA.gravity * k), amp, chop, dx: Math.cos(dir), dz: Math.sin(dir), phase: i * 2.3 };
});
/** 그 자리의 거친 물결: 높이(y)와 기울기(dx·dz), 마루 쪽으로 당기는 가로 변위(px·pz) */
export function chopAt(x: number, z: number, t: number, scale = 1): { y: number; dx: number; dz: number; px: number; pz: number } {
  let [y, dx, dz, px, pz] = [0, 0, 0, 0, 0];
  for (const p of chopParts) {
    const a = x * p.kx + z * p.kz - p.w * t + p.phase;
    const [s, c] = [Math.sin(a), Math.cos(a)];
    y += s * p.amp;
    dx += c * p.amp * p.kx;
    dz += c * p.amp * p.kz;
    px += c * p.chop * p.amp * p.dx;
    pz += c * p.chop * p.amp * p.dz;
  }
  return { y: y * scale, dx: dx * scale, dz: dz * scale, px: px * scale, pz: pz * scale };
}
const g = (n: number): string => n.toFixed(5);
/** chopAt과 같은 표로 만든 셰이더. 정점은 가로로 당기고(choppy), 조각은 기울기로 법선을 세운다. */
export const CHOP_GLSL = /* glsl */ `
vec4 chopWave(vec2 p, float t) {
  vec4 acc = vec4(0.0);
  float a;
${chopParts.map((p) => `  a = p.x * ${g(p.kx)} + p.y * ${g(p.kz)} - ${g(p.w)} * t + ${g(p.phase)}; acc += vec4(sin(a) * ${g(p.amp)}, cos(a) * ${g(p.kx * p.amp)}, cos(a) * ${g(p.kz * p.amp)}, 0.0);`).join('\n')}
  return acc;
}
vec2 chopPull(vec2 p, float t) {
  vec2 acc = vec2(0.0);
  float a;
${chopParts.map((p) => `  a = p.x * ${g(p.kx)} + p.y * ${g(p.kz)} - ${g(p.w)} * t + ${g(p.phase)}; acc += vec2(${g(p.dx * p.chop * p.amp)}, ${g(p.dz * p.chop * p.amp)}) * cos(a);`).join('\n')}
  return acc;
}
`;
