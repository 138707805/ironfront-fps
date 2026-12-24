import * as THREE from 'three';

/** 태양 방향 (전장 북동쪽 낮은 고도) */
export const SUN = new THREE.Vector3(0.62, 0.32, -0.7).normalize();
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
  return mix(c, vec3(1.0, 0.80, 0.53), smoothstep(0.72, 1.0, s));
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
  uniform float fogDensity;
  ${HAZE_GLSL}
#endif`;
  c.fog_fragment = /* glsl */ `
#ifdef USE_FOG
  float fogD = length(vFogRay) * fogDensity;
  gl_FragColor.rgb = mix(gl_FragColor.rgb, hazeColor(normalize(vFogRay)), 1.0 - exp(-fogD * fogD));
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
      void main() {
        vec3 d = normalize(vDir);
        float h = max(d.y, 0.0);
        float s = max(dot(d, SUN), 0.0);
        float east = dot(normalize(d.xz + 1e-4), normalize(SUN.xz)) * 0.5 + 0.5;
        vec3 mid = mix(vec3(0.50, 0.50, 0.74), vec3(0.90, 0.56, 0.52), east);
        vec3 c = mix(hazeColor(d), mid, smoothstep(0.02, 0.30, h));
        c = mix(c, vec3(0.20, 0.31, 0.60), smoothstep(0.14, 0.75, h));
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
        c += (hash(gl_FragCoord.xy) - 0.5) / 255.0;
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 24), mat);
  m.frustumCulled = false;
  m.renderOrder = -10;
  return m;
}
