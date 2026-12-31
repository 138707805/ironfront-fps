import * as THREE from 'three';
import type { Vec3 } from '../core/math';
import { AIR, HAZE_GLSL } from './atmosphere';

/** 연기의 종류: [수명(초), 처음 크기, 다 퍼진 크기, 짙기, 밝기] */
const KINDS = { missile: [3.4, 1.1, 7, 0.62, 0.95], sam: [6, 2.4, 17, 0.7, 0.9], flare: [2.2, 0.9, 5.5, 0.4, 1], damage: [2.6, 1.6, 8, 0.6, 0.16], jet: [0.9, 0.6, 3, 0.16, 0.9], slbm: [11, 9, 52, 0.85, 0.95], bubble: [2.6, 0.4, 2.8, 0.5, 0.99] } as const;
export type Smoke = keyof typeof KINDS;

/**
 * 연기 궤적. 태어난 자리와 때만 적어 두면 셰이더가 나이를 셈해 퍼지고 옅어진다.
 * 고정된 칸을 돌려 쓰므로 할당이 없고, 드로우콜 한 번에 그린다.
 */
export class Trails {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly born: THREE.InstancedBufferAttribute;
  private readonly look: THREE.InstancedBufferAttribute;
  private readonly time = { value: 0 };
  private readonly last = new Map<number, Vec3>();
  private head = 0;
  private from = Infinity;
  private to = -1;

  constructor(private readonly max: number) {
    const g = new THREE.InstancedBufferGeometry();
    const plane = new THREE.PlaneGeometry(2, 2);
    g.index = plane.index;
    g.attributes.position = plane.attributes.position!;
    this.born = new THREE.InstancedBufferAttribute(new Float32Array(max * 4).fill(-999), 4).setUsage(THREE.DynamicDrawUsage);
    this.look = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aBorn', this.born);
    g.setAttribute('aLook', this.look);
    g.instanceCount = max;
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { uAir: AIR, uTime: this.time },
      vertexShader: /* glsl */ `
        attribute vec4 aBorn; attribute vec4 aLook; uniform float uTime;
        varying vec2 vQ; varying vec3 vRay; varying vec2 vK; varying float vSeed;
        void main() {
          float k = (uTime - aBorn.w) / aLook.x;
          vQ = position.xy;
          vSeed = fract(aBorn.w * 7.31 + aBorn.x * 0.37);
          vec4 v = viewMatrix * vec4(aBorn.xyz + vec3(vSeed - 0.5, 0.3, fract(vSeed * 9.0) - 0.5) * k * 5.0, 1.0);
          float s = k < 0.0 || k > 1.0 ? 0.0 : mix(aLook.y, aLook.z, sqrt(k));
          // 눈앞을 덮지 않게, 코앞의 연기는 옅다
          vK = vec2((1.0 - k) * (1.0 - k) * smoothstep(3.0, 26.0, -v.z), aLook.w);
          v.xy += position.xy * s;
          vRay = (inverse(viewMatrix) * v).xyz - cameraPosition;
          gl_Position = projectionMatrix * v;
        }`,
      fragmentShader: /* glsl */ `
        ${HAZE_GLSL}
        varying vec2 vQ; varying vec3 vRay; varying vec2 vK; varying float vSeed;
        void main() {
          float r = dot(vQ, vQ);
          if (r > 1.0) discard;
          float lump = 0.82 + 0.18 * sin(vQ.x * 5.0 + vSeed * 40.0) * sin(vQ.y * 6.0 + vSeed * 23.0);
          float shade = 0.72 + 0.28 * clamp(dot(vec3(vQ, sqrt(1.0 - r)), normalize(vec3(0.4, 0.8, 0.4))), 0.0, 1.0);
          float dark = fract(vK.y), a = floor(vK.y) / 100.0;
          vec3 c = mix(AIR_CLOUD, AIR_HAZE_E, 0.3) * shade * dark;
          gl_FragColor = vec4(mix(c, hazeColor(normalize(vRay)), hazeAmount(vRay)), (1.0 - r) * lump * vK.x * a);
        }`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
  }
  private write(kind: Smoke, p: Vec3): void {
    const [life, a, b, alpha, light] = KINDS[kind];
    const i = this.head;
    this.head = (i + 1) % this.max;
    this.born.setXYZW(i, p.x, p.y, p.z, this.time.value);
    // 짙기와 밝기를 한 수에 담는다
    this.look.setXYZW(i, life, a, b, Math.floor(alpha * 100) + light * 0.99);
    this.from = Math.min(this.from, i);
    this.to = Math.max(this.to, i);
  }
  /** id의 지난 자리에서 지금 자리까지 gap(m)마다 하나씩 남긴다 */
  lay(id: number, kind: Smoke, p: Vec3, gap: number): void {
    const was = this.last.get(id);
    if (!was) return void this.last.set(id, { x: p.x, y: p.y, z: p.z });
    const [dx, dy, dz] = [p.x - was.x, p.y - was.y, p.z - was.z];
    const d = Math.hypot(dx, dy, dz);
    const n = Math.min(12, Math.floor(d / gap));
    if (!n) return;
    for (let i = 1; i <= n; i++) this.write(kind, { x: was.x + (dx * i) / n, y: was.y + (dy * i) / n, z: was.z + (dz * i) / n });
    Object.assign(was, { x: p.x, y: p.y, z: p.z });
  }
  /** 사라진 것의 자취를 잊는다 */
  forget(alive: ReadonlySet<number>): void {
    for (const id of this.last.keys()) if (!alive.has(id)) this.last.delete(id);
  }
  update(dt: number): void {
    this.time.value += dt;
    if (this.to < 0) return;
    for (const a of [this.born, this.look]) {
      a.clearUpdateRanges();
      a.addUpdateRange(this.from * 4, (this.to - this.from + 1) * 4);
      a.needsUpdate = true;
    }
    [this.from, this.to] = [Infinity, -1];
  }
  clear(): void {
    (this.born.array as Float32Array).fill(-999);
    this.last.clear();
    [this.from, this.to] = [0, this.max - 1];
  }
}
