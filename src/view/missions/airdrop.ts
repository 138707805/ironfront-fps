import * as THREE from 'three';
import type { Airdrop, Jumper } from '../../core/airdrop';
import { GUNS, GUN_Y, TRIO, type Battery } from '../../core/battery';
import { clamp, mulberry32, smooth, type Vec3 } from '../../core/math';
import { barrelGeo, pitGeo, yoke } from '../aa';
import { Chutes, clothOf, Discs, dollGeo, Fleet } from '../planes';

/** 상륙 해변의 대공포(view/aa)를 줄여 쓴다: 크기, 총열 하나가 가운데서 벌어진 거리 */
const PIT = { scale: 0.72, side: 0.36 } as const;
/** 좌석에 앉은 사수. 회전부와 한 덩이라 표적을 따라 함께 돈다. */
function seatGeo(): THREE.BufferGeometry {
  const b = yoke();
  const [COAT, GEAR, SKIN] = [0x35566f, 0x2c3238, 0xb98b69];
  b.b(0, 1.78, 0.86, 0.5, 0.72, 0.32, COAT).b(0, 1.72, 1.06, 0.4, 0.5, 0.16, GEAR).ball(0, 2.34, 0.8, 0.16, SKIN, 8).ball(0, 2.41, 0.82, 0.21, GEAR, 8, 1, 0.8, 1.1);
  for (const s of [-1, 1]) b.limb(s * 0.28, 2.04, 0.84, s * 0.42, 1.76, 0.42, 0.08, 0.07, COAT, 5).limb(s * 0.42, 1.76, 0.42, s * 0.34, 1.9, 0.02, 0.07, 0.05, SKIN, 5).limb(s * 0.14, 1.42, 0.8, s * 0.24, 1.44, 0.24, 0.11, 0.09, GEAR, 5).limb(s * 0.24, 1.44, 0.24, s * 0.26, 0.92, 0.1, 0.09, 0.08, GEAR, 5);
  return b.build();
}
/** 마을 너머로 내려오는 먼 무리: 싸움에는 끼지 않는다 */
const FAR = 14;
/** 주저앉은 낙하산이 남아 있는 시간 */
const LIE = 26;

/** 제5막의 하늘: 수송기 편대와 낙하산 무리. 병사는 보병 전장이 그린다. */
export class AirdropView {
  readonly group = new THREE.Group();
  private readonly discs = new Discs(8);
  private readonly fleet = new Fleet('transport', TRIO.length, this.discs);
  private readonly chutes = new Chutes(64);
  private readonly dolls = new THREE.InstancedMesh(dollGeo(0x5a4e3c, 0x2f2a26), new THREE.MeshLambertMaterial({ vertexColors: true }), FAR);
  private readonly far: readonly (Vec3 & { seed: number })[];
  private readonly lying: { x: number; z: number; yaw: number; color: number; t: number }[] = [];
  private readonly known = new Set<number>();
  private readonly pits: THREE.InstancedMesh;
  private readonly seats: THREE.InstancedMesh;
  private readonly barrels: THREE.InstancedMesh;
  private readonly kick = GUNS.map(() => 0);
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly unit = new THREE.Vector3().setScalar(PIT.scale);

  constructor() {
    const rng = mulberry32(51);
    this.far = Array.from({ length: FAR }, () => ({ x: 190 + rng() * 150, y: rng() * 130, z: (rng() - 0.5) * 420, seed: rng() * 100 }));
    this.dolls.frustumCulled = false;
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const inst = (g: THREE.BufferGeometry, n: number): THREE.InstancedMesh => {
      const m = new THREE.InstancedMesh(g, mat, n);
      m.frustumCulled = false;
      m.castShadow = true;
      return m;
    };
    [this.pits, this.seats, this.barrels] = [inst(pitGeo(), GUNS.length), inst(seatGeo(), GUNS.length), inst(barrelGeo(), GUNS.length * 2)];
    // shortcut: 진지는 몸과 총알을 막지 않는다, 엄폐물로 쓰게 하려면 fieldmap의 solids에 넣는다
    GUNS.forEach(({ x, z }, i) => this.pits.setMatrixAt(i, this.m.makeScale(PIT.scale, PIT.scale, PIT.scale).setPosition(x, 0, z)));
    this.pits.receiveShadow = true;
    this.group.add(this.fleet.mesh, this.discs.mesh, this.chutes.mesh, this.dolls, this.pits, this.seats, this.barrels);
  }

  /** 새 판이면 땅에 남은 천부터 걷는다 */
  clear(): void {
    this.lying.length = 0;
  }
  /** 수송기가 얼마나 가까운지 0..1. 하늘에 없으면 null. */
  planes(ear: Vec3, battery: Battery): number | null {
    if (battery.t < 0) return null;
    const { y, z } = battery.plane(0);
    return clamp(1 - Math.hypot(ear.x, y - ear.y, z - ear.z) / 330, 0, 1);
  }
  fired(gun: number): void {
    this.kick[gun] = 1;
  }
  /** 총구의 자리. 두 총열이 번갈아 쏜다. */
  muzzle(gun: number, side: number, out: THREE.Vector3): THREE.Vector3 {
    this.barrels.getMatrixAt(gun * 2 + side, this.m);
    return out.set(0, -0.56, -3.35).applyMatrix4(this.m);
  }

  update(drop: Airdrop, battery: Battery, dt: number, time: number): void {
    this.discs.begin();
    this.fleet.begin();
    if (battery.t >= 0) TRIO.forEach(([x], id) => {
      const t = battery.tumble(id);
      if (t?.stage === 'gone') return;
      const p = battery.plane(id);
      this.fleet.put({ ...p, y: p.y + Math.sin(time * 0.7 + x) * 0.8, yaw: Math.PI, pitch: t?.pitch ?? 0, bank: Math.sin(time * 0.5 + x) * 0.03 + (t?.bank ?? 0) }, (time * 21 + id) * (t ? 0.35 : 1));
    });
    this.fleet.end();
    this.discs.end();
    battery.guns.forEach((g, i) => {
      this.seats.setMatrixAt(i, this.m.compose(new THREE.Vector3(g.x, 0, g.z), this.q.setFromEuler(new THREE.Euler(0, g.yaw, 0)), this.unit));
      this.q.setFromEuler(new THREE.Euler(g.pitch, g.yaw, 0, 'YXZ'));
      const k = (this.kick[i] = Math.max(0, this.kick[i]! - dt * 12));
      for (const s of [0, 1]) this.barrels.setMatrixAt(i * 2 + s, this.m.compose(new THREE.Vector3((s * 2 - 1) * PIT.side, 0, k * 0.14).applyQuaternion(this.q).add(new THREE.Vector3(g.x, GUN_Y, g.z)), this.q, this.unit));
    });
    this.seats.instanceMatrix.needsUpdate = this.barrels.instanceMatrix.needsUpdate = true;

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
