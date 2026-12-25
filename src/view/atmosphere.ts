import * as THREE from 'three';
import { mulberry32 } from '../core/math';
import { canvasTexture } from './textures';

/** 태양 방향 (전장 북동쪽 낮은 고도) */
export const SUN = new THREE.Vector3(0.62, 0.27, -0.7).normalize();
export const FOG_DENSITY = 0.0058;

/**
 * 하늘과 안개가 같은 함수를 쓰므로 먼 산·건물이 하늘에 자연스럽게 녹아든다.
 * 안개는 three가 톤매핑·sRGB 변환 뒤에 섞으므로 여기 색은 모두 화면(sRGB) 기준이다.
 */
export const HAZE_GLSL = /* glsl */ `
const vec3 SUN = vec3(${SUN.x.toFixed(5)}, ${SUN.y.toFixed(5)}, ${SUN.z.toFixed(5)});
vec3 hazeColor(vec3 dir) {
  float s = clamp(dot(normalize(vec3(dir.x, max(dir.y, 0.0), dir.z)), SUN) * 0.5 + 0.5, 0.0, 1.0);
  vec3 c = mix(vec3(0.58, 0.56, 0.70), vec3(0.93, 0.66, 0.53), smoothstep(0.15, 0.8, s));
  return mix(c, vec3(1.0, 0.79, 0.50), smoothstep(0.72, 1.0, s));
}
/** 거리 안개 + 땅에 깔린 먼지 안개. ray는 카메라에서 그 점까지의 벡터. */
float hazeAmount(vec3 ray) {
  float dist = length(ray);
  float far = dist * ${FOG_DENSITY.toFixed(5)};
  float low = 0.5 * (exp(-max(cameraPosition.y, 0.0) / 5.0) + exp(-max(cameraPosition.y + ray.y, 0.0) / 5.0));
  return 1.0 - exp(-far * far - max(dist - 14.0, 0.0) * low * 0.0042);
}
`;

/** 기본 fog 청크를 태양 방향 산란 안개로 교체. 재질을 만들기 전에 한 번 호출. */
export function installFog(): void {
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
    uniforms: { uTime: time },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        gl_Position = projectionMatrix * mat4(mat3(modelViewMatrix)) * vec4(position, 1.0);
        gl_Position.z = gl_Position.w * 0.99999;
      }`,
    fragmentShader: /* glsl */ `
      ${HAZE_GLSL}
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
      void main() {
        vec3 d = normalize(vDir);
        float h = max(d.y, 0.0);
        float s = max(dot(d, SUN), 0.0);
        float east = dot(normalize(d.xz + 1e-4), normalize(SUN.xz)) * 0.5 + 0.5;
        vec3 mid = mix(vec3(0.49, 0.47, 0.74), vec3(0.96, 0.53, 0.46), east);
        vec3 c = mix(hazeColor(d), mid, smoothstep(0.02, 0.30, h));
        c = mix(c, mix(vec3(0.36, 0.34, 0.66), vec3(0.58, 0.38, 0.62), east), smoothstep(0.16, 0.42, h));
        c = mix(c, vec3(0.13, 0.21, 0.50), smoothstep(0.30, 0.85, h));
        // 새털구름
        vec2 uv = d.xz / (h + 0.18) * vec2(1.1, 2.6) + vec2(uTime * 0.004, 0.0);
        float n = noise(uv) * 0.5 + noise(uv * 2.3 + 7.0) * 0.3 + noise(uv * 5.1) * 0.2;
        float cirrus = smoothstep(0.52, 0.86, n) * smoothstep(0.05, 0.25, h);
        c = mix(c, mix(vec3(0.80, 0.62, 0.72), vec3(1.0, 0.82, 0.62), east), cirrus * 0.55);
        // 태양: 넓은 빛번짐 + 코로나 + 원반
        c += vec3(1.0, 0.52, 0.20) * pow(s, 7.0) * 0.26;
        c += vec3(1.0, 0.72, 0.36) * pow(s, 60.0) * 0.26;
        c += vec3(1.0, 0.86, 0.60) * pow(s, 500.0) * 0.28;
        c = mix(c, vec3(1.0, 1.0, 0.94), smoothstep(0.9987, 0.9990, s));
        // 겹겹의 먼 능선 실루엣: 뒤로 갈수록 하늘색에 녹는다
        float az = atan(d.z, d.x) / 6.28318 + 0.5;
        for (int k = 0; k < 3; k++) {
          float fk = float(k);
          float top = 0.235 - fk * 0.045 + ridge(az, 13.0 + fk * 8.0, 3.0 + fk * 11.0) * (0.10 - fk * 0.012) - 0.05;
          float edge = smoothstep(0.0, 0.0025, top - d.y);
          vec3 rock = mix(vec3(0.36, 0.30, 0.52), vec3(0.72, 0.40, 0.40), east);
          // 산 아래쪽은 먼지에 잠긴다
          vec3 body = mix(rock, hazeColor(d), 0.62 - fk * 0.14 + smoothstep(top, top - 0.13, d.y) * 0.32);
          body += vec3(1.0, 0.55, 0.22) * pow(s, 18.0) * 0.22;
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
