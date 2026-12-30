import * as THREE from 'three';
import type { Vec3 } from '../../core/math';
import { GUNNER, TANK, tankAt, turretAt, type TrenchMission } from '../../core/trench';
import { DEPTH } from '../../core/trenchmap';
import { GeoBuilder } from '../build';
import { pool } from '../front';
import { place, poseOf } from '../ordnance';
import { Discs, Fleet } from '../planes';
import { hullGeo, OURS, trackGeo, trackMaterial, turretGeo } from '../tank';

const DRONES = 8;
/** 전파총: 넓적한 상자 몸통과 앞으로 뻗은 안테나 살. 원점은 손, 총구가 -z다. */
function jammerGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(false, 0.2);
  b.b(0, 0, 0.05, 0.14, 0.2, 0.62, 0x3c444c).b(0, -0.16, 0.12, 0.07, 0.2, 0.1, 0x23282d).b(0, 0.13, 0.1, 0.07, 0.07, 0.26, 0x596470).b(0, 0, -0.5, 0.05, 0.05, 0.62, 0x23282d);
  for (let i = 0; i < 5; i++) b.b(0, 0, -0.34 - i * 0.12, 0.46 - i * 0.055, 0.03, 0.03, 0x9aa4ad).b(0, 0, -0.34 - i * 0.12, 0.03, 0.3 - i * 0.04, 0.03, 0x9aa4ad);
  return b.b(0.075, 0.03, 0.2, 0.012, 0.05, 0.1, 0x4cd8ff).build();
}
/** 부채꼴로 퍼지는 전파. 축을 따라 물결이 나아간다. */
const waveMaterial = (time: { value: number }): THREE.ShaderMaterial => new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { uTime: time },
  vertexShader: 'varying float vL; varying vec3 vN, vE; void main() { vL = -position.z; vN = normalize(normalMatrix * normal); vec4 p = modelViewMatrix * vec4(position, 1.0); vE = p.xyz; gl_Position = projectionMatrix * p; }',
  fragmentShader: /* glsl */ `
    uniform float uTime; varying float vL; varying vec3 vN, vE;
    void main() {
      float ring = smoothstep(0.55, 1.0, sin(vL * 62.0 - uTime * 30.0) * 0.5 + 0.5);
      float jag = 0.7 + 0.3 * sin(vL * 210.0 + uTime * 71.0);
      float rim = 1.0 - abs(dot(normalize(vN), normalize(vE)));
      float a = (0.1 + ring * 0.7 * jag) * (0.35 + rim * 0.65) * smoothstep(0.0, 0.06, vL) * (1.0 - vL * 0.55);
      gl_FragColor = vec4(vec3(0.25, 0.85, 1.0) * a, 1.0);
    }`,
});

/** 참호전의 드론과 전파총, 전차. 병사는 보병 화면(TroopView)의 단역으로 선다. */
export class TrenchView {
  readonly group = new THREE.Group();
  private readonly drones = new Fleet('quad', DRONES, new Discs(1));
  private readonly gun = new THREE.Mesh(jammerGeo(), new THREE.MeshLambertMaterial({ vertexColors: true }));
  private readonly time = { value: 0 };
  private readonly wave = new THREE.Mesh(new THREE.ConeGeometry(0.17, 1, 28, 1, true).translate(0, -0.5, 0).rotateX(Math.PI / 2), waveMaterial(this.time));
  private readonly hull: THREE.InstancedMesh;
  private readonly turret: THREE.InstancedMesh;
  private readonly tracks: THREE.InstancedMesh;
  private readonly rolls = new THREE.InstancedBufferAttribute(new Float32Array(2), 1);
  private readonly char = new THREE.Color();
  private readonly to = new THREE.Vector3();
  private readonly m = new THREE.Matrix4();
  private readonly turn = new THREE.Matrix4();

  constructor() {
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.hull = pool(this.group, hullGeo(OURS, 2.9, 5.9, 1.3), mat, 1);
    this.turret = pool(this.group, turretGeo(OURS, 0.82, 2.5), mat, 1);
    const track = trackGeo();
    track.setAttribute('aRoll', this.rolls);
    this.tracks = pool(this.group, track, trackMaterial(), 2, false);
    this.gun.castShadow = true;
    this.wave.renderOrder = 5;
    this.wave.frustumCulled = false;
    this.group.add(this.drones.mesh, this.gun, this.wave);
  }

  /** hand: 전파총을 든 손의 자리 */
  update(m: TrenchMission, hand: Vec3 | null, target: Vec3 | null, time: number): void {
    this.time.value = time;
    this.drones.begin();
    for (const d of m.active) {
      // 비틀거리면 몸통째 흔들리고, 떨어질 때는 뱅뱅 돈다
      const w = d.wobble;
      const p = poseOf(d);
      this.drones.put({ ...p, pitch: -0.18 + Math.sin(time * 19) * w * 0.7, bank: Math.sin(time * 14 + d.id) * (0.08 + w * 1.1), yaw: p.yaw + (d.mode === 'fall' ? time * 13 : Math.sin(time * 11) * w) }, null, 1.5);
    }
    this.drones.end();

    this.gun.visible = !!hand;
    this.wave.visible = false;
    if (hand) {
      this.gun.position.set(hand.x, hand.y, hand.z);
      const to = target ?? { x: GUNNER.x + 2, y: hand.y + 4, z: hand.z - 9 };
      this.gun.lookAt(this.to.set(2 * hand.x - to.x, 2 * hand.y - to.y, 2 * hand.z - to.z));
      this.wave.visible = m.jamming && !!target;
      if (this.wave.visible) {
        this.wave.position.copy(this.gun.position);
        this.wave.quaternion.copy(this.gun.quaternion);
        this.wave.scale.setScalar(Math.hypot(to.x - hand.x, to.y - hand.y, to.z - hand.z) * 1.12);
      }
    }

    const scene = m.scenes.get('tank');
    const { x, z, speed } = tankAt(scene?.t ?? 0);
    const roll = TANK.from - x;
    // 유폭한 뒤에는 그을린 차체가 주저앉는다
    const burnt = m.cooked > 0;
    this.char.setHex(burnt ? 0x2c2724 : m.burning > 0 ? 0x8a7d74 : 0xffffff);
    this.hull.setMatrixAt(0, place(x, DEPTH - (burnt ? 0.12 : 0) + (speed ? Math.sin(time * 21) * 0.012 : 0), z, Math.PI / 2, 1, 0, burnt ? 0.05 : 0));
    this.hull.getMatrixAt(0, this.m);
    const fly = turretAt(m.cooked);
    this.turret.setMatrixAt(0, this.turn.makeTranslation(x + fly.x, DEPTH + 1.54 + fly.y, z + fly.z).multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(fly.rx, Math.PI / 2 + 0.35, fly.rz, 'XYZ'))));
    for (const [i, s] of [-1, 1].entries()) {
      this.tracks.setMatrixAt(i, this.turn.copy(this.m).multiply(place(s * 1.16, 0, 0)));
      this.rolls.setX(i, roll);
    }
    this.rolls.needsUpdate = true;
    for (const mesh of [this.hull, this.turret, this.tracks]) {
      mesh.setColorAt(0, this.char);
      if (mesh === this.tracks) mesh.setColorAt(1, this.char);
      mesh.instanceMatrix.needsUpdate = mesh.instanceColor!.needsUpdate = true;
    }
  }
}
