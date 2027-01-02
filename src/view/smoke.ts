import * as THREE from 'three';
import { mulberry32, type Vec3 } from '../core/math';
import { cloudDensity, cloudRadius, SMOKE, type Cloud, type SmokeField } from '../core/smoke';
import { rayWorld, type Solid } from '../core/solids';
import { AIR, HAZE_GLSL } from './atmosphere';
import { NOISE_GLSL } from './build';

/** 구름 하나를 이루는 덩어리 수 */
const PUFFS = 26;
const N = SMOKE.max * PUFFS;

interface Puff {
  /** 구름 가운데에서 덩어리까지: 방향과 다 부풀었을 때의 거리(반경에 대한 비) */
  dir: Vec3;
  far: number;
  size: number;
  rot: number;
  spin: number;
  seed: number;
  /** 벽에 막히지 않고 뻗을 수 있는 거리 */
  reach: number;
}

/** 연막 구름. 모든 구름의 덩어리를 한 번에 그리는 카메라 정면 판이라 드로우콜이 하나다. */
export class SmokeView {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly at = new THREE.InstancedBufferAttribute(new Float32Array(N * 4), 4).setUsage(THREE.DynamicDrawUsage);
  private readonly look = new THREE.InstancedBufferAttribute(new Float32Array(N * 4), 4).setUsage(THREE.DynamicDrawUsage);
  private readonly puffs = new Map<number, Puff[]>();
  private castT = 0;
  /** 덩어리마다의 값 여덟과 눈까지의 거리, 먼 차례. 프레임마다 다시 쓴다. */
  private readonly buf = new Float32Array(N * 8);
  private readonly far = new Float32Array(N);
  private readonly order: number[] = [];
  private readonly byFar = (a: number, b: number): number => this.far[b]! - this.far[a]!;

  constructor() {
    const plane = new THREE.PlaneGeometry(1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.index = plane.index;
    g.setAttribute('position', plane.getAttribute('position'));
    g.setAttribute('aAt', this.at);
    g.setAttribute('aLook', this.look);
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: { uAir: AIR },
      vertexShader: /* glsl */ `
        attribute vec4 aAt; attribute vec4 aLook;
        varying vec2 vUv; varying vec3 vLook; varying vec3 vRay; varying float vNear; varying vec2 vUp;
        void main() {
          float c = cos(aLook.x), s = sin(aLook.x);
          vec2 q = position.xy;
          vUv = q * 2.0;
          vUp = vec2(-s, c);
          vec4 mv = viewMatrix * vec4(aAt.xyz, 1.0);
          mv.xy += vec2(c * q.x - s * q.y, s * q.x + c * q.y) * aAt.w;
          vNear = smoothstep(0.35, 2.1, -mv.z);
          vRay = (vec4(mv.xyz, 0.0) * viewMatrix).xyz;
          vLook = aLook.yzw;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        ${HAZE_GLSL}
        ${NOISE_GLSL}
        varying vec2 vUv; varying vec3 vLook; varying vec3 vRay; varying float vNear; varying vec2 vUp;
        void main() {
          float d = length(vUv);
          vec2 n = vUv * 1.7 + vLook.z;
          float lump = sNoise(n) * 0.6 + sNoise(n * 2.3 + 7.0) * 0.4;
          float a = smoothstep(1.0, 0.3, d + (lump - 0.5) * 0.75) * vLook.x * vNear;
          if (a < 0.004) discard;
          // 위쪽과 태양 쪽이 밝고 아래로 갈수록 어둡다
          float light = clamp(0.62 + dot(vUv, vUp) * 0.2 + (lump - 0.5) * 0.34 + vLook.y * 0.26, 0.0, 1.15);
          vec3 c = mix(vec3(0.34, 0.35, 0.38), vec3(0.93, 0.93, 0.92), light) * AIR_DUST;
          c = mix(c, hazeColor(normalize(vRay)), hazeAmount(vRay));
          gl_FragColor = vec4(c * a, a);
        }`,
    }));
    this.mesh.frustumCulled = this.mesh.visible = false;
    this.mesh.renderOrder = 4;
  }

  private make(c: Cloud): Puff[] {
    const rng = mulberry32(c.id * 7919);
    return Array.from({ length: PUFFS }, (_, i) => {
      const a = i * 2.39996 + rng() * 0.5;
      const d = Math.sqrt((i + 0.5) / PUFFS) * 0.8;
      const y = 0.1 + rng() * 0.5 * (1 - d * d * 0.8);
      const l = Math.hypot(d, y);
      return { dir: { x: (Math.cos(a) * d) / l, y: y / l, z: (Math.sin(a) * d) / l }, far: l, size: 0.62 + rng() * 0.3, rot: rng() * 6.28, spin: (rng() - 0.5) * 0.5, seed: rng() * 60, reach: Infinity };
    });
  }

  update(field: SmokeField, solids: readonly Solid[], camera: THREE.Camera, time: number, dt: number): void {
    this.mesh.visible = !field.idle;
    if (field.idle) return void this.puffs.clear();
    // 벽과 문틈: 덩어리가 막힌 곳 너머로 나가지 않는다. 문이 여닫힐 수 있어 가끔 다시 잰다.
    const cast = (this.castT -= dt) <= 0;
    if (cast) this.castT = 0.3;
    const eye = camera.position;
    const { buf, far, order } = this;
    let n = 0;
    for (const c of field.clouds) {
      let puffs = this.puffs.get(c.id);
      const fresh = !puffs;
      if (!puffs) this.puffs.set(c.id, (puffs = this.make(c)));
      const o = { x: c.x, y: c.y + 0.5, z: c.z };
      const r = cloudRadius(c);
      const alpha = cloudDensity(c);
      const thin = 1 - alpha;
      for (const p of puffs) {
        if (fresh || cast) p.reach = Math.max(0.2, (rayWorld(o, p.dir, c.r, solids)?.t ?? Infinity) - 0.35);
        const k = Math.min(p.far * r, p.reach);
        const sway = Math.sin(time * 0.6 + p.seed) * 0.22;
        const x = o.x + p.dir.x * k + sway;
        // 옅어지며 조금 더 떠오른다
        const y = o.y + p.dir.y * k * (SMOKE.height / (c.r * 0.72)) + thin * 0.5 * Math.min(1, c.age / 4);
        const z = o.z + p.dir.z * k + Math.cos(time * 0.5 + p.seed) * 0.22;
        if (n >= N) break;
        const j = n * 8;
        buf[j] = x;
        buf[j + 1] = y;
        buf[j + 2] = z;
        buf[j + 3] = p.size * r * (1 + thin * 0.25);
        buf[j + 4] = p.rot + time * p.spin;
        buf[j + 5] = alpha * 0.86;
        buf[j + 6] = p.dir.y;
        buf[j + 7] = p.seed;
        far[n++] = (x - eye.x) ** 2 + (y - eye.y) ** 2 + (z - eye.z) ** 2;
      }
    }
    for (const id of this.puffs.keys()) if (!field.clouds.some((c) => c.id === id)) this.puffs.delete(id);
    // 먼 덩어리부터 그려야 겹침이 자연스럽다
    order.length = n;
    for (let i = 0; i < n; i++) order[i] = i;
    order.sort(this.byFar);
    for (let i = 0; i < n; i++) {
      const j = order[i]! * 8;
      for (let k = 0; k < 4; k++) {
        this.at.array[i * 4 + k] = buf[j + k]!;
        this.look.array[i * 4 + k] = buf[j + 4 + k]!;
      }
    }
    this.mesh.geometry.instanceCount = n;
    this.at.needsUpdate = this.look.needsUpdate = true;
  }
}
