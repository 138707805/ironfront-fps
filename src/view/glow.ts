import * as THREE from 'three';
import type { Vec3 } from '../core/math';
import { canvasTexture } from './textures';

/** 셈할 때마다 새로 만들지 않고 돌려 쓰는 값들 */
export const m4 = new THREE.Matrix4();
export const pos = new THREE.Vector3();
export const quat = new THREE.Quaternion();
export const euler = new THREE.Euler(0, 0, 0, 'YXZ');
export const size = new THREE.Vector3();
export const pose = (p: Vec3, yaw: number, pitch: number, bank: number, s = 1): THREE.Matrix4 => m4.compose(pos.set(p.x, p.y, p.z), quat.setFromEuler(euler.set(pitch, yaw, bank)), size.setScalar(s));

export const inst = (g: THREE.BufferGeometry, m: THREE.Material, n: number, group: THREE.Group): THREE.InstancedMesh => {
  const mesh = new THREE.InstancedMesh(g, m, n);
  mesh.frustumCulled = false;
  mesh.count = 0;
  group.add(mesh);
  return mesh;
};

/** 빛 알갱이: 열원과 미사일의 꽁무니. 크기는 화면에서 끝을 두어 해처럼 번지지 않는다. */
export class Lights {
  readonly mesh: THREE.Points;
  private readonly at: THREE.BufferAttribute;
  constructor(private readonly max: number) {
    this.at = new THREE.BufferAttribute(new Float32Array(max * 4), 4);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(max * 3), 3));
    g.setAttribute('aAt', this.at);
    const map = canvasTexture(64, 64, (c) => {
      const q = c.createRadialGradient(32, 32, 0, 32, 32, 32);
      for (const [k, a] of [[0, 1], [0.12, 0.95], [0.3, 0.32], [1, 0]] as const) q.addColorStop(k, `rgba(255,255,255,${a})`);
      c.fillStyle = q;
      c.fillRect(0, 0, 64, 64);
    });
    this.mesh = new THREE.Points(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { map: { value: map }, uView: { value: 800 } },
      vertexShader: 'attribute vec4 aAt; uniform float uView; void main() { vec4 v = viewMatrix * vec4(aAt.xyz, 1.0); gl_Position = projectionMatrix * v; gl_PointSize = clamp(aAt.w * uView / max(-v.z, 1.0), 3.0, 170.0); }',
      fragmentShader: 'uniform sampler2D map; void main() { float a = texture2D(map, gl_PointCoord).a; gl_FragColor = vec4(mix(vec3(1.0, 0.5, 0.18), vec3(1.0, 0.96, 0.86), a) * a, 1.0); }',
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }
  update(list: readonly (Vec3 & { s: number })[], height: number): void {
    const n = Math.min(list.length, this.max);
    for (let i = 0; i < n; i++) this.at.setXYZW(i, list[i]!.x, list[i]!.y, list[i]!.z, list[i]!.s);
    this.at.needsUpdate = true;
    this.mesh.geometry.setDrawRange(0, n);
    this.mesh.visible = n > 0;
    (this.mesh.material as THREE.ShaderMaterial).uniforms.uView!.value = height;
  }
}
