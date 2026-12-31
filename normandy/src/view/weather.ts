import * as THREE from 'three';
import type { Environment } from '../core/environment';
import { mulberry32 } from '../core/math';
import { AIR, HAZE_GLSL } from './atmosphere';

/**
 * 비 줄기 또는 떠다니는 안개. 판 한 장을 인스턴싱해 드로우콜 하나로 그리고, 움직임은 모두 셰이더가 맡는다.
 * 입자는 카메라를 둘러싼 상자 안에서 되감긴다.
 */
// shortcut: 지붕 밑이나 실내에도 비가 내린다, 들어갈 수 있는 실내가 생기면 높이 지도로 가린다
export class Weather {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly counts: { rain: number; mist: number };

  constructor(time: { value: number }, mobile: boolean) {
    this.counts = mobile ? { rain: 420, mist: 18 } : { rain: 850, mist: 34 };
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    const rng = mulberry32(77);
    geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(Float32Array.from({ length: this.counts.rain * 3 }, () => rng()), 3));
    this.mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { uTime: time, uAir: AIR, uMist: { value: 0 }, uAlpha: { value: 0 } },
      vertexShader: /* glsl */ `
        attribute vec3 aSeed; uniform float uTime, uMist; varying vec2 vUv; varying float vA; varying vec3 vRay;
        void main() {
          vUv = position.xy;
          vec3 box = mix(vec3(24.0, 14.0, 24.0), vec3(76.0, 5.0, 76.0), uMist);
          vec3 p = aSeed * box + uTime * mix(vec3(1.5, -17.0 - aSeed.x * 6.0, 0.8), vec3(0.6, 0.0, 0.35), uMist);
          vec3 around = mix(cameraPosition, vec3(cameraPosition.x, 2.6, cameraPosition.z), uMist);
          p = mod(p - around + box * 0.5, box) - box * 0.5 + around;
          float d = distance(p.xz, cameraPosition.xz);
          vec3 fwd = p - cameraPosition;
          vec3 dir = normalize(mix(vec3(0.085, -1.0, 0.045), vec3(0.0, 1.0, 0.0), uMist));
          vec3 side = normalize(cross(dir, fwd));
          float w = mix(0.0045 + d * 0.0007, 6.0 + aSeed.y * 4.0, uMist);
          float h = mix(0.32 + aSeed.z * 0.22, 1.7 + aSeed.z, uMist);
          vec3 at = p + side * position.x * w + dir * position.y * h;
          vA = mix(smoothstep(0.6, 2.0, d) * smoothstep(12.0, 8.0, d) * step(0.0, p.y), smoothstep(5.0, 13.0, d) * smoothstep(38.0, 26.0, d), uMist);
          vRay = at - cameraPosition;
          gl_Position = projectionMatrix * viewMatrix * vec4(at, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        ${HAZE_GLSL}
        uniform float uMist, uAlpha; varying vec2 vUv; varying float vA; varying vec3 vRay;
        void main() {
          float streak = (1.0 - vUv.x * vUv.x) * smoothstep(1.0, 0.3, abs(vUv.y));
          float puff = smoothstep(1.0, 0.0, length(vUv));
          vec3 haze = hazeColor(normalize(vRay));
          gl_FragColor = vec4(mix(haze * 1.15 + 0.06, haze * 1.25 + 0.03, uMist), mix(streak, puff * puff, uMist) * vA * uAlpha);
        }`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
  }

  set(e: Environment): void {
    const mist = e.mist > 0;
    const { mesh } = this;
    mesh.visible = mist || e.rain > 0;
    mesh.geometry.instanceCount = mist ? this.counts.mist : this.counts.rain;
    mesh.material.uniforms.uMist!.value = mist ? 1 : 0;
    mesh.material.uniforms.uAlpha!.value = mist ? e.mist * 0.3 : e.rain * 0.5;
  }
}
