import * as THREE from 'three';
import type { LandingAct } from '../core/landingact';
import { smooth, type Vec3 } from '../core/math';
import { canvasTexture } from './textures';

export const beamMaterial = (): THREE.ShaderMaterial => new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
  vertexShader: /* glsl */ `
    varying float vL; varying vec3 vN; varying vec3 vE; varying vec3 vC;
    void main() {
      vL = position.y;
      mat4 m = modelViewMatrix * instanceMatrix;
      vN = normalize(mat3(m) * normal);
      vec4 p = m * vec4(position, 1.0);
      vE = p.xyz;
      vC = instanceColor;
      gl_Position = projectionMatrix * p;
    }`,
  fragmentShader: /* glsl */ `
    varying float vL; varying vec3 vN; varying vec3 vE; varying vec3 vC;
    void main() {
      float edge = pow(abs(dot(normalize(vN), normalize(vE))), 1.7);
      float a = edge * pow(1.0 - vL, 1.3) * smoothstep(0.0, 0.01, vL) * 0.42 * smoothstep(1.0, 16.0, length(vE));
      gl_FragColor = vec4(vC * a, 1.0);
    }`,
});
export const glow = (): THREE.Texture => canvasTexture(64, 64, (c) => {
  const g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.18, 'rgba(255,255,255,.75)');
  g.addColorStop(0.5, 'rgba(255,255,255,.16)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = g;
  c.fillRect(0, 0, 64, 64);
});

/** 절벽 위 탐조등 셋의 자리 */
export const LAMPS: readonly Vec3[] = [-26, 6, 34].map((z) => ({ x: 42, y: 9.5, z }));
const LONG = 320;
const UP = new THREE.Vector3(0, 1, 0);

/** 상륙정을 훑는 탐조등: 빛줄기 셋, 눈부신 등알, 갑판을 실제로 비추는 스포트라이트 하나 */
export class Searchlights {
  readonly group = new THREE.Group();
  private readonly beams = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.019, 0.002, 1, 24, 1, true).translate(0, 0.5, 0), beamMaterial(), LAMPS.length);
  private readonly bulbs: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  /** 처음부터 0으로 켜 둔다. 도중에 광원을 더하면 모든 재질을 다시 굽느라 화면이 멎는다. */
  private readonly spot = new THREE.SpotLight(0xdfe9ff, 0, 0, 0.034, 0.7, 0);
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly dir = new THREE.Vector3();
  private readonly at = new THREE.Vector3();
  private readonly tint = new THREE.Color();
  /** 빛줄기가 눈을 정면으로 비추는 정도 0..1 */
  glare = 0;

  constructor() {
    LAMPS.forEach((_, i) => this.beams.setColorAt(i, this.tint.setHex(0xe6efff).multiplyScalar(1.15)));
    this.beams.frustumCulled = false;
    this.beams.renderOrder = 5;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(LAMPS.flatMap(({ x, y, z }) => [x, y, z]), 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(new Array(LAMPS.length * 3).fill(0), 3));
    this.bulbs = new THREE.Points(g, new THREE.PointsMaterial({ map: glow(), size: 26, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false }));
    this.bulbs.frustumCulled = false;
    this.bulbs.renderOrder = 6;
    this.beams.visible = this.bulbs.visible = false;
    this.group.add(this.beams, this.bulbs, this.spot, this.spot.target);
  }

  /** craft: 우리 배의 자리. act가 없으면 꺼진다. */
  update(act: LandingAct | null, craft: Vec3, camera: THREE.Vector3): void {
    const n = act?.lights ?? 0;
    this.beams.visible = this.bulbs.visible = n > 0;
    this.spot.intensity = this.glare = 0;
    if (!act || !n) return;
    // 램프가 내려오면 함포가 하나씩 지운다
    const out = 1 - smooth(1.2, 3.6, act.landed);
    // 옆 모래밭을 돌아보는 동안에는 빛줄기가 병력을 하얗게 덮지 않게 낮춘다
    const dim = 1 - 0.85 * Math.abs(act.aside);
    const color = this.bulbs.geometry.getAttribute('color') as THREE.BufferAttribute;
    LAMPS.forEach((l, i) => {
      const on = i < n ? out : 0;
      const b = act.beam(i);
      this.at.set(craft.x + b.x, 1.6, craft.z + b.z);
      this.dir.copy(this.at).sub(l as THREE.Vector3).normalize();
      this.q.setFromUnitVectors(UP, this.dir);
      this.beams.setColorAt(i, this.tint.setHex(0xe6efff).multiplyScalar(1.15 * dim));
      this.beams.setMatrixAt(i, this.m.compose(l as THREE.Vector3, this.q, new THREE.Vector3(LONG, LONG, LONG).multiplyScalar(on || 1e-6)));
      // 빛줄기의 축에서 눈이 벗어난 만큼 덜 부시다
      const away = this.at.copy(camera).sub(l as THREE.Vector3);
      const reach = away.length();
      const hit = on * dim * (1 - smooth(0.012, 0.075, away.normalize().angleTo(this.dir)));
      this.glare = Math.max(this.glare, hit);
      const k = on * (0.85 + 1.2 * hit);
      color.setXYZ(i, k * 0.9, k * 0.95, k);
      if (i === 1) {
        this.spot.position.copy(l as THREE.Vector3);
        this.spot.target.position.set(craft.x + b.x, 1.6, craft.z + b.z);
        this.spot.intensity = on * 5 * (reach > 40 ? 1 : 0.4);
      }
    });
    color.needsUpdate = this.beams.instanceColor!.needsUpdate = this.beams.instanceMatrix.needsUpdate = true;
  }
}
