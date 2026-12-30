import * as THREE from 'three';
import { DEFAULT_ENV, ENVIRONMENTS, type Air, type Environment } from '../core/environment';
import { HDRI, paintsSky, SKY_TONE } from '../core/hdri';
import { mulberry32 } from '../core/math';
import { RIDGE_GLSL } from '../render/erosion';
import { gfxDefines, graphics, TAIL } from '../render/graphics';
import { SCATTER, SCATTER_GLSL } from '../render/scattering';
import { canvasTexture } from './textures';

/** 태양(밤에는 달) 방향. 전장 북동쪽이고, 높이는 프리셋이 정한다. */
export const SUN = new THREE.Vector3();

/** 셰이더 안의 이름 → uAir 배열의 칸 */
const COLORS: Record<keyof Air, string> = {
  hazeW: 'HAZE_W', haze: 'HAZE', hazeE: 'HAZE_E', midW: 'MID_W', midE: 'MID_E', highW: 'HIGH_W', highE: 'HIGH_E', zenith: 'ZENITH',
  cirrusW: 'CIRRUS_W', cirrusE: 'CIRRUS_E', rockW: 'ROCK_W', rockE: 'ROCK_E', halo: 'HALO',
  waterSky: 'WATER_SKY', waterDeep: 'WATER_DEEP', glint: 'GLINT', foam: 'FOAM', dust: 'DUST',
};
const NAMES = Object.keys(COLORS) as (keyof Air)[];
/**
 * 모든 재질이 이 배열 하나를 함께 본다. three는 재질마다 유니폼을 복제하지만 형식화 배열은 참조로 넘기므로,
 * 여기만 고치면 셰이더를 다시 만들지 않고 하늘·안개·물·먼지가 한꺼번에 바뀐다.
 */
export const AIR = { value: new Float32Array((NAMES.length + 5 + TAIL) * 3) };
// 공용 그래픽의 세기는 배열 끝에 얹어, 재질마다 유니폼을 더 달지 않는다. setAir는 앞쪽만 쓴다.
graphics.bind(AIR.value, (NAMES.length + 5) * 3);
const cloud = new THREE.Color();

/** 노을 HDRI. 하늘을 그리는 셰이더들이 함께 본다. x: 하늘에 섞는 정도(0이면 절차적 하늘) */
const HDR_MAP = { value: null as THREE.Texture | null };
const HDR_MIX = { value: 0 };
/** HDRI의 수평선에서 읽은 안개색. 하늘과 안개와 지평선이 이어진다. */
let horizon: Partial<Air> | null = null;
/** 다음 setAir부터 이 하늘을 쓴다. 비우면 절차적 하늘로 돌아간다. */
export function useHdri(map: THREE.Texture | null, air: Partial<Air> | null): void {
  HDR_MAP.value = map;
  horizon = map && air;
}

/** sea: 서쪽이 바다인 맵. 그쪽 하늘의 산줄기를 걷어 수평선을 낸다. 'all'이면 높은 하늘이라 사방의 산줄기를 걷는다. */
export function setAir(e: Environment, sea: boolean | 'all' = false): void {
  SUN.set(0.62, e.sunY, -0.7).normalize();
  // 구름 색도 다른 하늘색처럼 화면(sRGB) 값 그대로 쓴다. 비가 오면 하늘을 거의 다 덮는다.
  cloud.setHex(e.cloud.color, THREE.LinearSRGBColorSpace);
  const painted = horizon && paintsSky(e.id);
  HDR_MIX.value = painted ? e.paint ?? 1 : 0;
  const air = painted ? { ...e.air, ...horizon } : e.air;
  AIR.value.set([
    ...SUN.toArray(), e.fog, e.lowFog, e.stars, e.disc, e.crater, e.cirrus,
    ...cloud.toArray(), e.rain ? 0.8 : 0.5, e.cloud.opacity, sea === 'all' ? 2 : sea ? 1 : 0, ...NAMES.flatMap((k) => air[k]),
  ]);
}
setAir(ENVIRONMENTS[DEFAULT_ENV]);

/**
 * 하늘과 안개가 같은 함수를 쓰므로 먼 산·건물이 하늘에 자연스럽게 녹아든다.
 * 안개는 three가 톤매핑·sRGB 변환 뒤에 섞으므로 여기 색은 모두 화면(sRGB) 기준이다.
 */
export const AIR_GLSL = /* glsl */ `
uniform vec3 uAir[${NAMES.length + 5 + TAIL}];
#define SUN uAir[0]
#define AIR_FOG uAir[1]
#define AIR_SKY uAir[2]
#define AIR_CLOUD uAir[3]
#define AIR_COVER uAir[4]
${NAMES.map((k, i) => `#define AIR_${COLORS[k]} uAir[${i + 5}]`).join('\n')}
${gfxDefines(NAMES.length + 5)}
`;
export const HAZE_GLSL = /* glsl */ `${AIR_GLSL}${SCATTER_GLSL}
float airInside() { return smoothstep(0.0012, 0.007, AIR_FOG.x) * smoothstep(60.0, 120.0, cameraPosition.y) * min(GFX_VOLUMETRIC, 1.0); }
vec3 hazeColor(vec3 dir) {
  float mu = dot(normalize(vec3(dir.x, max(dir.y, 0.0), dir.z)), SUN);
  float s = clamp(mu * 0.5 + 0.5, 0.0, 1.0);
  vec3 c = mix(AIR_HAZE_W, AIR_HAZE, smoothstep(0.15, 0.8, s));
  c = mix(c, AIR_HAZE_E, smoothstep(0.72, 1.0, s));
  // 오를수록 지평선이 하늘의 중간 색으로 깊어지고, 해 쪽에는 앞으로 흩어진 빛이 고인다
  float up = airLift(cameraPosition.y) * GFX_ATMOSPHERE;
  c = mix(c, mix(AIR_MID_W, AIR_MID_E, s), min(up * ${SCATTER.deep.toFixed(2)}, 0.9));
  // 구름 속의 안개는 지평선이 아니라 구름의 색이다. 땅의 짙은 안개는 건드리지 않는다.
  float inside = airInside();
  c = mix(c, AIR_CLOUD * (0.8 + 0.2 * s), inside * 0.8);
  return c + AIR_HALO * vec3(1.0, 0.66, 0.38) * airMie(mu) * ${SCATTER.mie.toFixed(3)} * GFX_ATMOSPHERE;
}
/** 거리 안개 + 땅에 깔린 먼지 안개. ray는 카메라에서 그 점까지의 벡터. */
float hazeAmount(vec3 ray) {
  float dist = length(ray);
  float far = dist * AIR_FOG.x;
  float low = 0.5 * (exp(-max(cameraPosition.y, 0.0) / 5.0) + exp(-max(cameraPosition.y + ray.y, 0.0) / 5.0));
  // 높은 곳의 공기는 옅다. 땅에서는 전과 같다.
  float thin = 1.0 + (airMean(cameraPosition.y, cameraPosition.y + ray.y) - 1.0) * min(GFX_ATMOSPHERE, 1.0);
  return 1.0 - exp(-far * far * thin - max(dist - 14.0, 0.0) * low * AIR_FOG.y);
}
`;

/** 월드 방향 → HDRI의 색(선형). core/hdri의 skyUv와 같은 식이다. */
const HDR_GLSL = /* glsl */ `
uniform sampler2D uHdr;
uniform float uHdrMix;
vec3 hdrSky(vec3 d) {
  float az = acos(clamp(dot(normalize(d.xz + 1e-4), normalize(SUN.xz)), -1.0, 1.0));
  float k = sqrt(az * az + 0.01) - 0.1;
  float up = pow(asin(clamp(d.y, 0.0, 1.0)) / 1.570796, ${HDRI.bend.toFixed(3)});
  return texture2D(uHdr, vec2(${HDRI.sunU.toFixed(5)} - (${HDRI.skip.toFixed(4)} + k * ${(HDRI.clean / Math.PI).toFixed(5)}) / 6.283185, 0.5 + mix(${HDRI.floor.toFixed(4)}, 1.570796, up) / 3.141593)).rgb;
}
`;

/** 기본 fog 청크를 태양 방향 산란 안개로 교체. 재질을 만들기 전에 한 번 호출. */
export function installFog(): void {
  for (const s of Object.values(THREE.ShaderLib)) if (s.uniforms.fogColor) s.uniforms.uAir = AIR;
  const c = THREE.ShaderChunk as Record<string, string>;
  c.fog_pars_vertex = /* glsl */ `
#ifdef USE_FOG
  varying vec3 vFogRay;
#endif`;
  c.fog_vertex = /* glsl */ `
#ifdef USE_FOG
  vFogRay = transpose(mat3(viewMatrix)) * mvPosition.xyz;
#endif`;
  c.fog_pars_fragment = /* glsl */ `
#ifdef USE_FOG
  varying vec3 vFogRay;
  ${HAZE_GLSL}
#endif`;
  c.fog_fragment = /* glsl */ `
#ifdef USE_FOG
  gl_FragColor.rgb = mix(gl_FragColor.rgb, hazeColor(normalize(vFogRay)), hazeAmount(vFogRay));
#endif`;
}

export function makeSky(time: { value: number }): THREE.Mesh {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: { uTime: time, uAir: AIR, uHdr: HDR_MAP, uHdrMix: HDR_MIX },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        gl_Position = projectionMatrix * mat4(mat3(modelViewMatrix)) * vec4(position, 1.0);
        gl_Position.z = gl_Position.w * 0.99999;
      }`,
    fragmentShader: /* glsl */ `
      ${HAZE_GLSL}${HDR_GLSL}
      varying vec3 vDir;
      uniform float uTime;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
      }
      // 꺾인 선분으로 이어지는 로우폴리 능선 높이 (방위각 a, 산 하나의 폭 1/n)
      float ridge(float a, float n, float seed) {
        float x = a * n;
        float i = floor(x);
        float f = x - i;
        float big = mix(hash(vec2(mod(i, n), seed)), hash(vec2(mod(i + 1.0, n), seed)), f);
        x *= 3.0;
        i = floor(x);
        return big + mix(hash(vec2(mod(i, n * 3.0), seed + 5.0)), hash(vec2(mod(i + 1.0, n * 3.0), seed + 5.0)), x - i) * 0.34;
      }
      ${RIDGE_GLSL}
      void main() {
        vec3 d = normalize(vDir);
        float h = max(d.y, 0.0);
        float s = max(dot(d, SUN), 0.0);
        float east = dot(normalize(d.xz + 1e-4), normalize(SUN.xz)) * 0.5 + 0.5;
        vec3 mid = mix(AIR_MID_W, AIR_MID_E, east);
        vec3 c = mix(hazeColor(d), mid, smoothstep(0.02, 0.30, h));
        c = mix(c, mix(AIR_HIGH_W, AIR_HIGH_E, east), smoothstep(0.16, 0.42, h));
        c = mix(c, AIR_ZENITH, smoothstep(0.30, 0.85, h));
        if (uHdrMix > 0.0) {
          // 노을 사진을 화면 색으로 눌러 담는다. 수평선에서는 같은 사진에서 읽은 안개색으로 녹아든다.
          vec3 q = pow(1.0 - exp(-hdrSky(d) * ${SKY_TONE.exposure.toFixed(3)}), vec3(${SKY_TONE.gamma.toFixed(3)}));
          q = clamp(mix(vec3(dot(q, vec3(0.299, 0.587, 0.114))), q, ${SKY_TONE.saturation.toFixed(3)}), 0.0, 1.0);
          c = mix(c, mix(hazeColor(d), q, smoothstep(0.0, 0.14, h)), uHdrMix);
        }
        if (AIR_FOG.z > 0.0) {
          vec2 g = vec2(atan(d.z, d.x) * 58.0, d.y * 72.0);
          vec2 cell = floor(g);
          vec2 at = fract(g) - 0.5 - (vec2(hash(cell), hash(cell + 9.0)) - 0.5) * 0.7;
          float lum = hash(cell + 4.0);
          c += vec3(0.80, 0.88, 1.0) * smoothstep(0.10, 0.02, length(at)) * step(0.70, lum) * lum * AIR_FOG.z * smoothstep(0.12, 0.4, h);
        }
        // 새털구름
        vec2 uv = d.xz / (h + 0.18) * vec2(1.1, 2.6) + vec2(uTime * 0.004, 0.0);
        float n = noise(uv) * 0.5 + noise(uv * 2.3 + 7.0) * 0.3 + noise(uv * 5.1) * 0.2;
        float cirrus = smoothstep(0.52, 0.86, n) * smoothstep(0.05, 0.25, h);
        c = mix(c, mix(AIR_CIRRUS_W, AIR_CIRRUS_E, east), cirrus * AIR_SKY.z);
        // 구름 속에 들면 하늘도 김에 묻힌다
        c = mix(c, hazeColor(d), airInside());
        // 태양: 넓은 빛번짐 + 코로나 + 원반
        // 노을 사진에는 넓은 빛번짐이 이미 담겨 있다
        c += AIR_HALO * vec3(1.0, 0.52, 0.20) * pow(s, 7.0) * 0.26 * (1.0 - uHdrMix * 0.75);
        c += AIR_HALO * vec3(1.0, 0.72, 0.36) * pow(s, 60.0) * 0.26;
        c += AIR_HALO * vec3(1.0, 0.86, 0.60) * pow(s, 500.0) * 0.28;
        c = mix(c, vec3(1.0, 1.0, 0.94) * (1.0 - AIR_SKY.y * smoothstep(0.35, 0.75, noise(d.xy * 48.0))), smoothstep(0.9987, 0.9990, s) * AIR_SKY.x);
        // 뭉게구름: 하늘 평면에 투영한 여러 겹 노이즈. 태양 쪽으로 한 걸음 옮긴 밀도와 견주어 볕 드는 면을 밝힌다.
        vec2 q = d.xz / (h + 0.11) * 0.5 + vec2(uTime * 0.006, uTime * 0.002);
        float puff = noise(q) * 0.5 + noise(q * 2.03 + 3.1) * 0.25 + noise(q * 4.1 + 7.7) * 0.125 + noise(q * 8.3 + 1.3) * 0.0625;
        vec2 q2 = q + normalize(SUN.xz) * 0.22;
        float toSun = noise(q2) * 0.5 + noise(q2 * 2.03 + 3.1) * 0.25 + noise(q2 * 4.1 + 7.7) * 0.125;
        float thin = 1.0 - AIR_COVER.x;
        float dens = smoothstep(thin * 0.9375, thin * 0.9375 + 0.2, puff);
        float lit = clamp(0.55 + (puff - toSun - 0.03) * 3.2, 0.0, 1.0);
        vec3 puffC = AIR_CLOUD * mix(0.5, 1.02, lit) * mix(vec3(0.86, 0.9, 1.0), vec3(1.0), lit);
        puffC += AIR_HALO * vec3(1.0, 0.62, 0.34) * pow(s, 5.0) * 0.5 * (1.0 - dens * 0.6);
        float rise = smoothstep(0.015, 0.2, h);
        c = mix(c, mix(hazeColor(d), puffC, rise), dens * AIR_COVER.y * smoothstep(0.0, 0.05, h));
        // 겹겹의 먼 능선 실루엣: 뒤로 갈수록 하늘색에 녹는다
        float az = atan(d.z, d.x) / 6.28318 + 0.5;
        for (int k = 0; k < 3; k++) {
          float fk = float(k);
          float top = 0.235 - fk * 0.045 + ridge(az, 13.0 + fk * 8.0, 3.0 + fk * 11.0) * (0.10 - fk * 0.012) - 0.05;
          // 깎인 잔마루. 폭을 정수로 나눠 방위가 한 바퀴 돌아도 이어진다.
          top += (erodedRidge(az * (38.0 + fk * 17.0), 21.0 + fk * 13.0) - 0.42) * (0.036 - fk * 0.006) * GFX_EROSION;
          top -= min(AIR_COVER.z, 1.0) * smoothstep(0.35, -0.25, d.x) * 0.4 + max(AIR_COVER.z - 1.0, 0.0);
          float edge = smoothstep(0.0, 0.0025, top - d.y);
          vec3 rock = mix(AIR_ROCK_W, AIR_ROCK_E, east);
          // 산 아래쪽은 먼지에 잠긴다
          vec3 body = mix(rock, hazeColor(d), 0.62 - fk * 0.14 + smoothstep(top, top - 0.13, d.y) * 0.32);
          body += AIR_HALO * vec3(1.0, 0.55, 0.22) * pow(s, 18.0) * 0.22;
          c = mix(c, body, edge * 0.94);
        }
        c += (hash(gl_FragCoord.xy) - 0.5) / 255.0;
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 24), mat);
  m.frustumCulled = false;
  m.renderOrder = -10;
  return m;
}

/** 환경맵을 굽는 하늘: HDRI의 빛을 프리셋의 빛깔로 물들이고, 아래쪽은 땅에서 튀어 오르는 빛으로 채운다 */
export function makeLightDome(): { mesh: THREE.Mesh; set(tint: readonly number[], warmth: number, ground: number): void } {
  const uniforms = { uAir: AIR, uHdr: HDR_MAP, uHdrMix: HDR_MIX, uTint: { value: new THREE.Vector4() }, uGround: { value: new THREE.Color() } };
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 24), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false, uniforms,
    vertexShader: 'varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */ `
      ${HAZE_GLSL}${HDR_GLSL}
      varying vec3 vDir; uniform vec4 uTint; uniform vec3 uGround;
      void main() {
        vec3 d = normalize(vDir);
        vec3 c = hdrSky(d);
        c = mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, uTint.w) * uTint.rgb;
        gl_FragColor = vec4(mix(c * uGround * 0.6, c, smoothstep(-0.12, 0.04, d.y)), 1.0);
      }`,
  }));
  mesh.frustumCulled = false;
  return {
    mesh,
    set(tint, warmth, ground) {
      uniforms.uTint.value.set(tint[0]!, tint[1]!, tint[2]!, warmth);
      uniforms.uGround.value.setHex(ground);
    },
  };
}

/** 태양 주변 광휘: 건물 윤곽 위로도 번지는 큰 빌보드 */
export function makeSunGlow(): THREE.Sprite {
  const map = canvasTexture(256, 256, (c) => {
    const g = c.createRadialGradient(128, 128, 0, 128, 128, 128);
    g.addColorStop(0, 'rgba(255,214,150,.62)');
    g.addColorStop(0.12, 'rgba(255,186,110,.4)');
    g.addColorStop(0.4, 'rgba(255,140,70,.13)');
    g.addColorStop(1, 'rgba(255,110,50,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, 256, 256);
    // 옅은 빛살
    c.translate(128, 128);
    const rng = mulberry32(21);
    for (let i = 0; i < 22; i++) {
      c.rotate(0.2856 + (rng() - 0.5) * 0.2);
      const l = 60 + rng() * 66;
      const r = c.createLinearGradient(12, 0, l, 0);
      r.addColorStop(0, 'rgba(255,214,150,.1)');
      r.addColorStop(1, 'rgba(255,190,120,0)');
      c.fillStyle = r;
      c.beginPath();
      c.moveTo(8, 0);
      c.lineTo(l, -5 - rng() * 6);
      c.lineTo(l, 5 + rng() * 6);
      c.fill();
    }
  });
  const m = new THREE.Sprite(new THREE.SpriteMaterial({ map, blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false, transparent: true, fog: false, toneMapped: false }));
  m.scale.setScalar(330);
  m.renderOrder = 6;
  return m;
}
