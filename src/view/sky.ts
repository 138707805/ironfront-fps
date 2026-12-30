import * as THREE from 'three';
import { mulberry32, type Vec3 } from '../core/math';
import { CLOUD_LIGHT, densityAt, PUFF_GLSL, scatter, type Bank } from '../render/clouds';
import { AIR, AIR_GLSL, HAZE_GLSL } from './atmosphere';
import { NOISE_GLSL } from './build';
import { canvasTexture } from './textures';

/** 높은 하늘의 구름 덩이. 카메라를 따라 접히는 상자 안에 흩어 놓아 어디로 날아도 끊기지 않는다. 한 번에 그린다. */
export class Clouds {
  readonly mesh: THREE.InstancedMesh;
  readonly drift = new THREE.Vector3();

  private readonly banks: Bank[];

  constructor(clouds: number, private readonly span: number, y: readonly [number, number], size: readonly [number, number], alpha: number, seed = 77) {
    const rng = mulberry32(seed);
    const { banks, center, puff } = scatter(rng, clouds, span, y, size);
    this.banks = banks;
    const g = new THREE.InstancedBufferGeometry();
    const plane = new THREE.PlaneGeometry(1, 1);
    g.index = plane.index;
    g.attributes.position = plane.attributes.position!;
    g.attributes.uv = plane.attributes.uv!;
    g.setAttribute('aCenter', new THREE.InstancedBufferAttribute(new Float32Array(center), 3));
    g.setAttribute('aPuff', new THREE.InstancedBufferAttribute(new Float32Array(puff), 4));
    const map = canvasTexture(128, 128, (c) => {
      for (let i = 0; i < 46; i++) {
        const a = rng() * 6.28;
        const r = Math.sqrt(rng()) * 30;
        const [px, py, w] = [64 + Math.cos(a) * r, 66 + Math.sin(a) * r * 0.8, 13 + rng() * 15];
        const q = c.createRadialGradient(px, py, 0, px, py, w);
        q.addColorStop(0, 'rgba(255,255,255,.2)');
        q.addColorStop(1, 'rgba(255,255,255,0)');
        c.fillStyle = q;
        c.fillRect(0, 0, 128, 128);
      }
    });
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { map: { value: map }, uAir: AIR, uSpan: { value: span }, uDrift: { value: this.drift }, uAlpha: { value: alpha } },
      vertexShader: /* glsl */ `
        ${AIR_GLSL}
        attribute vec3 aCenter; attribute vec4 aPuff;
        uniform float uSpan; uniform vec3 uDrift;
        varying vec2 vUv, vDisc; varying vec3 vRay, vSun, vBank; varying float vK; varying float vUp;
        void main() {
          vec3 c = aCenter + uDrift;
          c.xz = mod(c.xz - cameraPosition.xz + uSpan * 0.5, uSpan) - uSpan * 0.5 + cameraPosition.xz;
          vec3 p = c + aPuff.xyz;
          vec3 f = p - cameraPosition;
          float d = length(f);
          vec3 r = normalize(cross(f, vec3(0.0, 1.0, 1e-3)));
          vec3 u = normalize(cross(r, f));
          float a = aPuff.x * 0.13;
          vec2 q = mat2(cos(a), sin(a), -sin(a), cos(a)) * position.xy * aPuff.w * vec2(1.5, 1.0) * (1.0 + 0.34 * min(GFX_CLOUDS, 1.0));
          vUv = uv;
          vDisc = mat2(cos(a), sin(a), -sin(a), cos(a)) * position.xy * 2.0;
          vSun = vec3(dot(SUN, r), dot(SUN, u), dot(SUN, -f / d));
          vUp = position.y + 0.5 + aPuff.y / aPuff.w * 0.6;
          // 가까이 스치거나 상자 끝에서 접힐 때 튀지 않게 옅어진다
          vK = smoothstep(4.0, 46.0, d) * smoothstep(0.5, 0.4, length(c.xz - cameraPosition.xz) / uSpan);
          vec3 o = r * q.x + u * q.y;
          p += o;
          // 송이가 덩이 전체에서 차지하는 자리. 이웃한 송이끼리 음영이 이어져 한 덩어리로 보인다.
          float r0 = length(aPuff.xz * vec2(1.0, 1.43));
          vBank = (aPuff.xyz + o) / ((aPuff.w + 0.45 * r0) * 1.05) * vec3(1.0, 1.7, 1.2) - f / d * 0.55;
          vRay = p - cameraPosition;
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        ${HAZE_GLSL}
        ${NOISE_GLSL}
        ${PUFF_GLSL}
        uniform sampler2D map; uniform float uAlpha;
        varying vec2 vUv, vDisc; varying vec3 vRay, vSun, vBank; varying float vK; varying float vUp;
        void main() {
          float a = texture2D(map, vUv).a;
          float solid = min(GFX_CLOUDS, 1.0);
          // 가장자리를 노이즈로 뜯어 솜뭉치의 결을 낸다
          a *= mix(1.0, 0.5 + sNoise(vDisc * 3.1 + vRay.xy * 0.004) * 0.62 + sNoise(vDisc * 8.3 + 4.0) * 0.38, solid * (1.0 - a * 0.7));
          vec3 d = normalize(vRay);
          float s = max(dot(d, SUN), 0.0);
          float lit = clamp(vUp * 0.85 + (a - 0.5) * 0.25, 0.0, 1.0);
          lit = mix(lit, clamp(vUp * 0.22 + bankLight(vBank) * 0.6 + puffLight(vDisc, vSun, a) * 0.3 - 0.04, 0.0, 1.0), solid);
          vec3 c = AIR_CLOUD * mix(vec3(0.62, 0.68, 0.8), vec3(1.06), lit);
          c += AIR_HALO * vec3(1.0, 0.7, 0.42) * pow(s, 6.0) * 0.4 * (1.0 - a * 0.6);
          c += AIR_HALO * pow(s, 3.0) * (1.0 - smoothstep(0.05, 0.6, a)) * smoothstep(0.55, 1.15, length(vBank)) * ${CLOUD_LIGHT.silver.toFixed(2)} * GFX_CLOUDS * 0.45;
          c = mix(c, hazeColor(d), hazeAmount(vRay));
          gl_FragColor = vec4(c, smoothstep(0.02, mix(0.75, 0.95, solid), a) * vK * uAlpha);
        }`,
    });
    const n = puff.length / 4;
    this.mesh = new THREE.Mesh(g, mat) as unknown as THREE.InstancedMesh;
    g.instanceCount = n;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }
  /** 그 자리의 짙기 0..1. 그려진 덩이와 같은 자리다. */
  density(p: Vec3): number {
    return densityAt(this.banks, this.span, p, this.drift);
  }
}

const LAND_GLSL = /* glsl */ `
${NOISE_GLSL}
/** 들판 조각보: 밭, 울타리, 숲, 강, 마을, 서쪽 바다. 화면(sRGB) 색이고 a는 물이다. */
vec4 land(vec2 p, float px) {
  vec2 w = p + vec2(sNoise(p * 0.0042), sNoise(p * 0.0042 + 9.0)) * 120.0;
  vec2 g = w / vec2(82.0, 58.0);
  g.x += floor(g.y) * 0.37;
  vec2 cell = floor(g), f = fract(g);
  float h = sHash(cell);
  vec3 c = h < 0.26 ? vec3(0.71, 0.62, 0.36) : h < 0.52 ? vec3(0.42, 0.51, 0.28) : h < 0.76 ? vec3(0.5, 0.57, 0.33) : h < 0.9 ? vec3(0.53, 0.43, 0.32) : vec3(0.6, 0.62, 0.38);
  // 이랑과 얼룩, 밭둑의 울타리
  float row = sin((h < 0.5 ? w.x : w.y) * 1.3) * (1.0 - smoothstep(0.4, 1.6, px));
  c *= 0.94 + 0.06 * row + (sNoise(p * 0.05) - 0.5) * 0.16;
  vec2 e = min(f, 1.0 - f) * vec2(82.0, 58.0);
  float hedge = 1.0 - smoothstep(1.4, 3.2 + px, min(e.x, e.y));
  c = mix(c, vec3(0.2, 0.29, 0.17), hedge * 0.75);
  float wood = smoothstep(0.6, 0.64, sNoise(p * 0.0066 + 21.0) * 0.72 + sNoise(p * 0.031) * 0.28);
  c = mix(c, vec3(0.2, 0.31, 0.19) * (0.75 + 0.5 * sNoise(p * 0.21)), wood);
  // 길
  float road = 1.0 - smoothstep(2.0, 3.6 + px, abs(p.y + sin(p.x * 0.006) * 70.0 - 40.0));
  c = mix(c, vec3(0.68, 0.6, 0.47), road * (1.0 - wood) * 0.9);
  // 마을의 지붕
  vec2 t = p / 15.0;
  float town = smoothstep(0.7, 0.75, sNoise(p * 0.0045 + 60.0));
  vec2 q = abs(fract(t) - 0.5);
  float roof = step(max(q.x * 1.3, q.y), 0.3) * step(0.45, sHash(floor(t))) * town * (1.0 - wood);
  c = mix(c, mix(vec3(0.62, 0.36, 0.27), vec3(0.45, 0.42, 0.4), sHash(floor(t) + 3.0)), roof);
  float water = 1.0 - smoothstep(11.0, 14.0 + px, abs(p.x - 60.0 + sin(p.y * 0.0052) * 130.0 + sin(p.y * 0.017) * 22.0));
  // 해안: 모래톱과 부서지는 물결
  float shore = p.x + 620.0 + sNoise(p * 0.009) * 90.0;
  c = mix(c, vec3(0.8, 0.73, 0.57), 1.0 - smoothstep(0.0, 26.0, shore));
  water = max(water, 1.0 - smoothstep(-14.0, -6.0, shore));
  float foam = smoothstep(7.0, 0.0, abs(shore + 12.0 + sin(p.y * 0.05) * 3.0)) * 0.7;
  return vec4(mix(c, vec3(0.93), foam), water * (1.0 - foam));
}`;

/** 멀리 아래의 땅. night: 어둠에 잠긴 정도 */
export class LandDisc {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  readonly at = new THREE.Vector2();

  constructor(size: number, night = 0) {
    this.mesh = new THREE.Mesh(new THREE.CircleGeometry(size, 48).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
      uniforms: { uAir: AIR, uAt: { value: this.at }, uNight: { value: night } },
      vertexShader: 'varying vec3 vW; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: /* glsl */ `
        ${HAZE_GLSL}
        ${LAND_GLSL}
        uniform vec2 uAt; uniform float uNight; varying vec3 vW;
        void main() {
          vec3 ray = vW - cameraPosition;
          vec3 d = normalize(ray);
          vec2 p = vW.xz + uAt;
          vec4 l = land(p, max(fwidth(p.x), fwidth(p.y)));
          vec3 c = l.rgb * mix(vec3(1.0), vec3(0.15, 0.2, 0.3), uNight);
          // 물에 비친 하늘과 햇빛
          vec3 r = reflect(d, normalize(vec3((sNoise(p * 0.12) - 0.5) * 0.1, 1.0, (sNoise(p * 0.12 + 7.0) - 0.5) * 0.1)));
          vec3 sea = mix(AIR_WATER_DEEP, AIR_WATER_SKY, 0.2 + 0.7 * pow(1.0 - max(-d.y, 0.0), 3.0)) + AIR_GLINT * pow(max(dot(r, SUN), 0.0), 90.0) * 0.5;
          c = mix(c, sea, l.a);
          // 흘러가는 구름 그림자
          c *= 1.0 - 0.22 * smoothstep(0.55, 0.75, sNoise(vW.xz * 0.004 + 3.0)) * (1.0 - uNight);
          gl_FragColor = vec4(mix(c, hazeColor(d), hazeAmount(ray)), 1.0);
        }`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -5;
  }
  /** 카메라를 따라다녀 끝이 보이지 않게 한다 */
  follow(p: Vec3, y: number): void {
    this.mesh.position.set(p.x, y, p.z);
  }
}

/** 구름 바다: 갈라진 틈으로 먼 땅이 비친다. at을 밀면 편대가 앞으로 나아간다. */
export class CloudSea {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  readonly at = new THREE.Vector2();
  /** 구름이 걷힌 정도 0..1 */
  readonly gap = { value: 0 };

  constructor(size: number, mobile: boolean) {
    this.mesh = new THREE.Mesh(new THREE.CircleGeometry(size, 48).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
      defines: mobile ? { LITE: '' } : {},
      uniforms: { uAir: AIR, uAt: { value: this.at }, uGap: this.gap },
      vertexShader: 'varying vec3 vW; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: /* glsl */ `
        ${HAZE_GLSL}
        ${LAND_GLSL}
        uniform vec2 uAt; uniform float uGap; varying vec3 vW;
        float deck(vec2 p) {
          float n = sNoise(p) * 0.5 + sNoise(p * 2.1 + 3.7) * 0.26 + sNoise(p * 4.4 + 9.1) * 0.13;
          #ifndef LITE
          n += sNoise(p * 9.3 + 1.3) * 0.07 + sNoise(p * 19.0 + 5.0) * 0.035;
          #endif
          return n;
        }
        void main() {
          vec3 ray = vW - cameraPosition;
          vec3 d = normalize(ray);
          vec2 p = (vW.xz + uAt) * 0.0052;
          // 높은 봉우리가 앞을 가리도록 시선 방향으로 한 번 당겨 읽는다
          float h = deck(p);
          vec2 q = p - d.xz / max(-d.y, 0.16) * (h - 0.45) * 0.34;
          h = deck(q);
          float s = deck(q + normalize(SUN.xz) * 0.16);
          float dens = smoothstep(0.30 + uGap * 0.16, 0.44 + uGap * 0.16, h);
          float lit = clamp(0.5 + (h - s) * 3.6 + (h - 0.5) * 0.9, 0.0, 1.0);
          float to = max(dot(d, normalize(vec3(SUN.x, 0.0, SUN.z))), 0.0);
          vec3 c = AIR_CLOUD * mix(vec3(0.42, 0.47, 0.62), vec3(1.12, 1.08, 1.02), lit);
          c += AIR_HALO * vec3(1.0, 0.62, 0.34) * pow(to, 4.0) * (0.12 + lit * 0.3);
          vec2 g = (vW.xz + uAt * 0.4) * 1.7;
          vec3 under = land(g, 6.0).rgb * AIR_HAZE * 0.62;
          c = mix(mix(under, AIR_HAZE_W, 0.35), c, dens);
          gl_FragColor = vec4(mix(c, hazeColor(d), smoothstep(900.0, 3000.0, length(ray))), 1.0);
        }`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -5;
  }
}
