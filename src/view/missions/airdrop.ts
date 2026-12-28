import * as THREE from 'three';
import type { Airdrop, Jumper } from '../../core/airdrop';
import { clamp, mulberry32, smooth, type Vec3 } from '../../core/math';
import { Chutes, clothOf, Discs, dollGeo, Fleet } from '../planes';

/** 수송기가 지나는 높이와 빠르기, 줄지어 나는 자리 */
const PASS = { y: 96, speed: 64, from: -230, life: 11 } as const;
const LINE = [[-2, 0, 0], [-26, 5, -30], [24, 3, -34]] as const;
/** 마을 너머로 내려오는 먼 무리: 싸움에는 끼지 않는다 */
const FAR = 26;
/** 주저앉은 낙하산이 남아 있는 시간 */
const LIE = 26;

/** 제5막의 하늘: 수송기 편대와 낙하산 무리. 병사는 보병 전장이 그린다. */
export class AirdropView {
  readonly group = new THREE.Group();
  private readonly discs = new Discs(8);
  private readonly fleet = new Fleet('transport', 3, this.discs);
  private readonly chutes = new Chutes(64);
  private readonly dolls = new THREE.InstancedMesh(dollGeo(0x5a4e3c, 0x2f2a26), new THREE.MeshLambertMaterial({ vertexColors: true }), FAR);
  private readonly far: readonly (Vec3 & { seed: number })[];
  private readonly lying: { x: number; z: number; yaw: number; color: number; t: number }[] = [];
  private readonly known = new Set<number>();
  /** 이번 편대가 나타난 뒤 지난 시간. 없으면 -1. */
  private t = -1;
  private readonly m = new THREE.Matrix4();

  constructor() {
    const rng = mulberry32(51);
    this.far = Array.from({ length: FAR }, () => ({ x: 105 + rng() * 120, y: rng() * 130, z: (rng() - 0.5) * 230, seed: rng() * 100 }));
    this.dolls.frustumCulled = false;
    this.group.add(this.fleet.mesh, this.discs.mesh, this.chutes.mesh, this.dolls);
  }

  pass(no: number): void {
    // 새 판이면 땅에 남은 천부터 걷는다
    if (no === 1) this.lying.length = 0;
    if (this.t < 0) this.t = 0;
  }
  /** 수송기가 얼마나 가까운지 0..1. 하늘에 없으면 null. */
  planes(ear: Vec3): number | null {
    if (this.t < 0) return null;
    const z = PASS.from + this.t * PASS.speed;
    return clamp(1 - Math.hypot(ear.x, PASS.y - ear.y, z - ear.z) / 330, 0, 1);
  }

  update(drop: Airdrop, dt: number, time: number): void {
    // 무리가 뛰어내릴 즈음 머리 위에 오도록 미리 나타난다
    if (this.t < 0 && drop.wave < drop.waves && drop.next < 3.4 && !drop.over) this.t = 0;
    if (this.t >= 0 && (this.t += dt) > PASS.life) this.t = -1;
    this.discs.begin();
    this.fleet.begin();
    if (this.t >= 0) {
      const z = PASS.from + this.t * PASS.speed;
      for (const [x, y, back] of LINE) this.fleet.put({ x, y: PASS.y + y + Math.sin(time * 0.7 + x) * 0.8, z: z + back, yaw: Math.PI, bank: Math.sin(time * 0.5 + x) * 0.03 }, time * 21);
    }
    this.fleet.end();
    this.discs.end();

    this.chutes.begin();
    for (const j of drop.jumpers) this.hang(j, time);
    for (const l of this.lying) {
      l.t += dt;
      this.chutes.put(l.x, 0.05 - smooth(LIE - 3, LIE, l.t) * 0.5, l.z, l.yaw, { x: 0, z: 0 }, 1, smooth(0, 1.6, l.t), l.color);
    }
    while (this.lying[0] && this.lying[0].t > LIE) this.lying.shift();
    this.far.forEach((f, i) => {
      const y = 130 - ((130 - f.y + time * 2.6) % 136);
      const sway = Math.sin(time * 0.9 + f.seed) * 0.11;
      const x = f.x - (130 - y) * 0.16;
      this.chutes.put(x, y, f.z, f.seed, { x: sway, z: sway * 0.7 }, 1, 0, clothOf(i, true));
      this.dolls.setMatrixAt(i, this.m.makeRotationFromEuler(new THREE.Euler(sway, f.seed, sway * 0.7)).setPosition(x, y, f.z));
    });
    this.dolls.instanceMatrix.needsUpdate = true;
    this.chutes.end();
  }

  /** 병사에게 매달린 천. 맞으면 구겨지고 땅에 닿으면 주저앉는다. */
  private hang(j: Jumper, time: number): void {
    const color = clothOf(j.id, true);
    if (j.state === 'fall' || j.state === 'downed') {
      this.known.add(j.id);
      const open = j.state === 'fall' ? smooth(0, 1.1, j.t) : 1 - smooth(0, 0.7, j.t) * 0.72;
      const wild = j.state === 'fall' ? 1 : 3.2;
      this.chutes.put(j.x, j.y, j.z, j.sway + time * 0.08, { x: Math.sin(time * 1.1 * wild + j.sway) * 0.1 * wild, z: Math.cos(time * 0.9 * wild + j.sway) * 0.08 * wild }, open, 0, color);
      return;
    }
    if (!this.known.delete(j.id)) return;
    this.lying.push({ x: j.x + 1.6, z: j.z + j.wind.z * 0.3, yaw: j.sway, color, t: 0 });
  }
}
