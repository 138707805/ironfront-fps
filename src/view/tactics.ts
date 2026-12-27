import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { ASSAULT } from '../core/assault';
import { ENEMY_BOTS, type Sim } from '../core/sim';

/** 셰이더가 부위마다 다르게 움직인다 */
const BEAM = 0;
const FALL = 1;
const WAVE = 2;
const FLAG = 3;
/** 인스턴스 종류 */
const SCAN = 0;
const GOAL = 1;
const RALLY = 2;

const part = (g: THREE.BufferGeometry, id: number): THREE.BufferGeometry => {
  const f = g.index ? g.toNonIndexed() : g;
  const n = f.getAttribute('position').count;
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', f.getAttribute('position'));
  out.setAttribute('aPart', new THREE.Float32BufferAttribute(new Float32Array(n).fill(id), 1));
  return out;
};
const m4 = new THREE.Matrix4();
const col = new THREE.Color();

/**
 * 드론 스캔 핑과 분대 명령 표시. 빛기둥·내려오는 고리·번지는 고리·깃발을 한 덩어리로 묶어,
 * 적 전원과 명령 지점을 드로우콜 하나로 그린다. 깊이 검사를 꺼 벽 뒤에서도 보인다.
 */
export class Tactics {
  readonly mesh: THREE.InstancedMesh;
  private readonly kind: THREE.InstancedBufferAttribute;

  constructor(time: { value: number }) {
    const max = ENEMY_BOTS + ASSAULT.garrison + 1;
    const ring = (inner: number): THREE.BufferGeometry => new THREE.RingGeometry(inner, 1, 40).rotateX(-Math.PI / 2);
    const flag = new THREE.BufferGeometry();
    flag.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1.9, 0.62, 0, 0, 1.24, 0], 3));
    const geo = mergeGeometries([
      part(new THREE.CylinderGeometry(1, 1, 1, 8, 1, true).translate(0, 0.5, 0), BEAM), part(ring(0.86), FALL), part(ring(0.9), WAVE), part(flag, FLAG),
    ]);
    this.kind = new THREE.InstancedBufferAttribute(new Float32Array(max), 1);
    geo.setAttribute('aKind', this.kind);
    this.mesh = new THREE.InstancedMesh(geo, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide,
      uniforms: { uTime: time },
      vertexShader: /* glsl */ `
        attribute float aPart, aKind; uniform float uTime; varying float vA; varying vec3 vC;
        void main() {
          vec3 o = instanceMatrix[3].xyz;
          float r = instanceMatrix[0].x;
          float scan = 1.0 - step(0.5, aKind);
          float rally = step(1.5, aKind);
          float d = distance(o, cameraPosition);
          float t = fract(uTime * mix(0.55, 0.95, scan) + o.x * 0.13 * (1.0 - rally));
          vec3 p = position;
          vA = 1.0;
          if (aPart < 0.5) {
            float w = (0.035 + d * 0.0022) * mix(1.7, 1.0, scan);
            vA = (1.0 - p.y) * mix(0.75, 0.62, scan) * (1.0 - rally);
            p = vec3(p.x * w, p.y * mix(20.0, 9.0, scan), p.z * w);
          } else if (aPart < 1.5) {
            p = p * r * mix(1.0, 1.25 - 0.4 * t, scan) + vec3(0.0, mix(8.0, 0.1, t), 0.0);
            vA = smoothstep(0.0, 0.15, t) * smoothstep(1.0, 0.8, t) * (1.0 - rally);
          } else if (aPart < 2.5) {
            p = p * r * (0.35 + t * 0.95) + vec3(0.0, 0.08, 0.0);
            vA = (1.0 - t) * mix(0.8, 0.45, rally);
          } else {
            // 깃발은 늘 카메라를 향한다
            vec3 side = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
            float k = 1.0 + d * 0.022;
            p = side * p.x * k + vec3(0.0, 11.5 + p.y * k + sin(uTime * 5.0 + p.x * 2.0) * 0.1 * p.x, 0.0);
            vA = (1.0 - scan) * (1.0 - rally) * 0.9;
          }
          vC = instanceColor;
          gl_Position = projectionMatrix * viewMatrix * vec4(o + p, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        varying float vA; varying vec3 vC;
        void main() { gl_FragColor = vec4(vC, vA); }`,
    }), max);
    this.mesh.setColorAt(0, col);
    this.mesh.frustumCulled = this.mesh.visible = false;
    this.mesh.renderOrder = 7;
  }

  update(sim: Sim): void {
    let n = 0;
    const put = (x: number, y: number, z: number, r: number, kind: number, color: number): void => {
      this.mesh.setMatrixAt(n, m4.makeScale(r, r, r).setPosition(x, y, z));
      this.mesh.setColorAt(n, col.setHex(color, THREE.LinearSRGBColorSpace));
      this.kind.setX(n++, kind);
    };
    for (const e of sim.drone.scans(sim.soldiers)) put(e.x, e.y, e.z, 1.1, SCAN, 0xff4630);
    const goal = sim.points.find((p) => p.id === sim.order?.point);
    if (goal) put(goal.x, goal.y, goal.z, 4.5, GOAL, 0x4fb0ff);
    else if (sim.order && sim.player.alive) put(sim.player.x, sim.player.y, sim.player.z, 2.6, RALLY, 0x4fb0ff);
    this.mesh.count = n;
    this.mesh.visible = n > 0;
    this.mesh.instanceMatrix.needsUpdate = this.mesh.instanceColor!.needsUpdate = this.kind.needsUpdate = true;
  }
}
