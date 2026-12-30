import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { FLANK_GUNS, TROOPERS, type Trooper, type TrooperPose } from '../core/landingassault';
import { GeoBuilder } from './build';

const [CLOTH, VEST, HELMET, SKIN, ACCENT, IRON] = [0x566a7e, 0x262f3b, 0x34465a, 0xd6a27c, 0x2f9dff, 0x23272c];
/** 엎드린 몸이 눕는 각 */
const LIE = 1.46;

/** 저폴리 병사 한 명. 발밑이 원점, 앞이 +x. aLimb: 0 몸통, ±1 다리, 2 팔과 총, 3 머리. */
function troopGeo(): THREE.BufferGeometry {
  const part = (limb: number, draw: (b: GeoBuilder) => void): THREE.BufferGeometry => {
    const b = new GeoBuilder();
    draw(b);
    const g = b.build();
    return g.setAttribute('aLimb', new THREE.Float32BufferAttribute(new Float32Array(g.getAttribute('position').count).fill(limb), 1));
  };
  return mergeGeometries([
    part(0, (b) => b.b(0, 1.14, 0, 0.27, 0.66, 0.42, CLOTH).b(0.02, 1.2, 0, 0.34, 0.44, 0.48, VEST).b(-0.27, 1.22, 0, 0.2, 0.46, 0.36, 0x5a5644)),
    ...[-1, 1].map((s) => part(s, (b) => b.b(0, 0.53, s * 0.12, 0.19, 0.7, 0.18, CLOTH).b(0.04, 0.12, s * 0.12, 0.28, 0.24, 0.17, IRON))),
    part(2, (b) => b.b(0.24, 1.3, 0.2, 0.5, 0.13, 0.13, CLOTH, 0, 0.35, -0.2).b(0.3, 1.27, -0.16, 0.56, 0.13, 0.13, CLOTH, 0, -0.35, -0.2).b(0.08, 1.36, 0.25, 0.16, 0.14, 0.09, ACCENT).b(0.72, 1.33, 0.03, 0.94, 0.08, 0.06, IRON)),
    part(3, (b) => b.b(0.03, 1.58, 0, 0.2, 0.2, 0.18, SKIN).ball(0, 1.69, 0, 0.175, HELMET, 6, 1.1, 0.8, 1)),
  ])!;
}

const m4 = new THREE.Matrix4();
const pos = new THREE.Vector3();
const quat = new THREE.Quaternion();
const euler = new THREE.Euler();
const one = new THREE.Vector3(1, 1, 1);

/** 상륙정의 병력 전부를 드로우콜 하나로 그린다. 다리는 셰이더가 흔들고, 엎드리면 총과 머리를 앞으로 세운다. */
export class TroopView {
  readonly mesh: THREE.InstancedMesh;
  /** 다리를 벌린 각, 엎드린 정도 */
  private readonly pose = new THREE.InstancedBufferAttribute(new Float32Array(TROOPERS.length * 2), 2);

  constructor() {
    const geo = troopGeo().setAttribute('aPose', this.pose);
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true, emissive: 0x0c0e11 });
    mat.onBeforeCompile = (s) => {
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aLimb; attribute vec2 aPose;')
        .replace('#include <beginnormal_vertex>', /* glsl */ `#include <beginnormal_vertex>
          float turn = aLimb > 1.5 ? aPose.y * (aLimb > 2.5 ? 0.9 : ${LIE}) : aLimb * aPose.x;
          vec2 hinge = vec2(0.0, aLimb > 1.5 ? 1.4 : 0.86);
          mat2 bend = mat2(cos(turn), sin(turn), -sin(turn), cos(turn));
          objectNormal.xy = bend * objectNormal.xy;`)
        .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed.xy = hinge + bend * (transformed.xy - hinge);');
    };
    this.mesh = new THREE.InstancedMesh(geo, mat, TROOPERS.length);
    this.mesh.frustumCulled = false;
  }
  begin(): void {
    this.mesh.count = 0;
  }
  /** hull: 탄 배의 자세. 내리기 전에는 배와 함께 기운다. */
  put(q: Trooper, p: TrooperPose, hull: THREE.Matrix4, time: number): void {
    const i = this.mesh.count++;
    if (p.state === 'aboard') {
      this.pose.setXY(i, 0, 0);
      return void this.mesh.setMatrixAt(i, m4.makeTranslation(q.seat.x, p.y, q.seat.z).premultiply(hull));
    }
    const run = p.state === 'charge';
    // 쏘는 사람은 엎드리거나, 다리를 벌리고 몸을 낮춘다
    const swing = (run ? Math.sin(time * 11 + q.phase) * 0.75 : 0.95) * (1 - p.prone);
    const y = p.y + 0.86 * (Math.cos(swing) - 1) + 0.17 * p.prone;
    this.pose.setXY(i, swing, p.prone);
    this.mesh.setMatrixAt(i, m4.compose(pos.set(p.x, y, p.z), quat.setFromEuler(euler.set(0, p.yaw, -LIE * p.prone - (run ? 0.2 * (1 - p.prone) : 0))), one));
  }
  end(): void {
    this.mesh.visible = this.mesh.count > 0;
    this.mesh.instanceMatrix.needsUpdate = this.pose.needsUpdate = true;
  }
}

/** 옆 모래밭의 적진: 비탈의 토치카와 참호 벽, 모래주머니, 물가의 삼각 장애물 */
export function flankGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(true);
  const [CON, SAND] = [0x9b958a, 0xa58c62];
  for (const { x, y, z } of FLANK_GUNS) {
    const cx = x + 2.7;
    b.b(cx, y - 2.6, z, 4.6, 4.4, 5, CON).b(cx + 0.2, y, z, 4.2, 0.8, 4.6, 0x15171b).b(cx, y + 0.75, z, 4.6, 0.75, 5, CON).b(cx, y + 1.3, z, 5.1, 0.35, 5.5, 0x7f7a70);
    for (const s of [-1, 1]) b.b(cx, y, z + s * 2, 4.6, 0.8, 1.1, CON);
    b.b(x + 0.1, y, z, 0.9, 0.12, 0.12, 0x2a2d31);
  }
  for (const s of [-1, 1]) {
    for (let z = 60; z < 122; z += 2) if (!FLANK_GUNS.some((g) => Math.abs(Math.abs(g.z) - z) < 4)) b.b(-11.6 + Math.sin(z) * 0.3, 1.5, s * z, 0.9, 1.5, 1.9, z % 4 ? 0x7a5e40 : 0x6d5137).b(-12 + Math.sin(z) * 0.3, 2.4, s * z, 0.6, 0.34, 1.8, SAND);
    // 배와 배 사이의 줄에만 세워 병력의 길을 막지 않는다
    for (let i = 0; i < 8; i++) for (let k = 0; k < 3; k++) b.b(i % 2 ? -44 : -34.5, 0.5, s * (65.75 + i * 7.5), 2.1, 0.17, 0.17, k ? 0x5d4a3f : 0x6b5344, 0, i + (k * Math.PI * 2) / 3, 0.72);
  }
  return b.build();
}
