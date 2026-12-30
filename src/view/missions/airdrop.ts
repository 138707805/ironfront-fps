import * as THREE from 'three';
import { AA_KINDS, AA_POSTS, AA_SEAT, AA_SPECS, type AaNo, type AaPlayer } from '../../core/aaplayer';
import type { Airdrop, Jumper } from '../../core/airdrop';
import { escortAt, escortClock, ESCORTS, HORIZON, horizonAt } from '../../core/armada';
import { GUNS, GUN_Y, TRIO, type Battery } from '../../core/battery';
import { clamp, smooth, type Vec3 } from '../../core/math';
import { barrelGeo, pitGeo, Tracers, yoke } from '../aa';
import { Chutes, clothOf, Discs, farChuteGeo, farTransportGeo, Fleet, Swarm } from '../planes';

/** 상륙 해변의 대공포(view/aa)를 줄여 쓴다: 크기, 총열 하나가 가운데서 벌어진 거리 */
const PIT = { scale: 0.72, side: 0.36 } as const;
/** 플레이어가 앉는 세 문의 총열 굵기와 길이. 88mm는 하나가 길고 굵다. */
const TUBE = [[0.62, 0.66], [1.12, 1.7], [0.62, 0.6]] as const;
/** 총열들이 한 묶음 안에서 시작하는 차례 */
const FIRST = AA_KINDS.map((_, i) => GUNS.length * 2 + AA_KINDS.slice(0, i).reduce((n, k) => n + AA_SPECS[k].barrels.length, 0));
const TUBES = FIRST[2]! + AA_SPECS.quad.barrels.length;
/** 좌석에 앉은 사수. 회전부와 한 덩이라 표적을 따라 함께 돈다. */
function seatGeo(): THREE.BufferGeometry {
  const b = yoke();
  const [COAT, GEAR, SKIN] = [0x35566f, 0x2c3238, 0xb98b69];
  b.b(0, 1.78, 0.86, 0.5, 0.72, 0.32, COAT).b(0, 1.72, 1.06, 0.4, 0.5, 0.16, GEAR).ball(0, 2.34, 0.8, 0.16, SKIN, 8).ball(0, 2.41, 0.82, 0.21, GEAR, 8, 1, 0.8, 1.1);
  for (const s of [-1, 1]) b.limb(s * 0.28, 2.04, 0.84, s * 0.42, 1.76, 0.42, 0.08, 0.07, COAT, 5).limb(s * 0.42, 1.76, 0.42, s * 0.34, 1.9, 0.02, 0.07, 0.05, SKIN, 5).limb(s * 0.14, 1.42, 0.8, s * 0.24, 1.44, 0.24, 0.11, 0.09, GEAR, 5).limb(s * 0.24, 1.44, 0.24, s * 0.26, 0.92, 0.1, 0.09, 0.08, GEAR, 5);
  return b.build();
}
/** 셋과 함께 자세한 모양으로 그리는 호위의 수 */
const CLOSE = ESCORTS.filter((e) => e.near).length;
/** 주저앉은 낙하산이 남아 있는 시간 */
const LIE = 26;

/** 제5막의 하늘: 수송기 편대와 낙하산 무리. 병사는 보병 전장이 그린다. */
export class AirdropView {
  readonly group = new THREE.Group();
  private readonly discs = new Discs(2 * (TRIO.length + CLOSE));
  private readonly fleet = new Fleet('transport', TRIO.length + CLOSE, this.discs);
  /** 뒤따르는 수송기와 마을 너머로 내려오는 먼 무리: 싸움에는 끼지 않는다 */
  private readonly tail = new Swarm(farTransportGeo(), ESCORTS.length - CLOSE, { haze: 0.6, lamps: 1 });
  private readonly horizon = new Swarm(farChuteGeo(0x5a4e3c), HORIZON.count, { emissive: 0x14161a, side: THREE.DoubleSide });
  /** 플레이어 포의 예광탄 */
  private readonly tracers = new Tracers();
  private escortT = -1;
  private up = 0;
  private readonly chutes = new Chutes(64);
  private readonly lying: { x: number; z: number; yaw: number; color: number; t: number }[] = [];
  private readonly known = new Set<number>();
  private readonly pits: THREE.InstancedMesh;
  private readonly seats: THREE.InstancedMesh;
  private readonly barrels: THREE.InstancedMesh;
  /** 플레이어가 앉는 세 문의 빈 회전부 */
  private readonly mounts: THREE.InstancedMesh;
  private readonly kick = Array.from({ length: TUBES }, () => 0);
  private readonly pose = AA_POSTS.map(() => ({ yaw: -Math.PI / 2, pitch: 0.5 }));
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly tint = new THREE.Color();
  private readonly unit = new THREE.Vector3().setScalar(PIT.scale);

  constructor() {
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const inst = (g: THREE.BufferGeometry, n: number): THREE.InstancedMesh => {
      const m = new THREE.InstancedMesh(g, mat, n);
      m.frustumCulled = false;
      m.castShadow = true;
      return m;
    };
    const spots = [...GUNS, ...AA_POSTS];
    [this.pits, this.seats, this.barrels, this.mounts] = [inst(pitGeo(), spots.length), inst(seatGeo(), GUNS.length), inst(barrelGeo(), TUBES), inst(yoke().build(), AA_POSTS.length)];
    // shortcut: 진지는 몸과 총알을 막지 않는다, 엄폐물로 쓰게 하려면 fieldmap의 solids에 넣는다
    spots.forEach(({ x, z }, i) => this.pits.setMatrixAt(i, this.m.makeScale(PIT.scale, PIT.scale, PIT.scale).setPosition(x, 0, z)));
    this.pits.receiveShadow = true;
    this.group.add(this.fleet.mesh, this.discs.mesh, this.tail.mesh, this.horizon.mesh, this.chutes.mesh, this.pits, this.seats, this.barrels, this.mounts, this.tracers.group);
  }

  /** 새 판이면 땅에 남은 천부터 걷는다 */
  clear(): void {
    this.lying.length = 0;
    this.escortT = -1;
  }
  /** 지금 하늘에 함께 있는 수: 떨어뜨릴 수 있는 수송기, 화면에만 있는 호위와 후속, 먼 낙하산 */
  get sky(): { planes: number; escorts: number; farChutes: number } {
    return { planes: this.up, escorts: this.escortT < 0 ? 0 : ESCORTS.length, farChutes: this.horizon.mesh.count };
  }
  /** 수송기가 얼마나 가까운지 0..1. 하늘에 없으면 null. */
  planes(ear: Vec3, battery: Battery): number | null {
    if (battery.t < 0) return null;
    const { y, z } = battery.plane(0);
    return clamp(1 - Math.hypot(ear.x, y - ear.y, z - ear.z) / 330, 0, 1);
  }
  fired(gun: number): void {
    this.kick[gun * 2] = this.kick[gun * 2 + 1] = 1;
  }
  /** 총구의 자리. 두 총열이 번갈아 쏜다. */
  muzzle(gun: number, side: number, out: THREE.Vector3): THREE.Vector3 {
    return this.mouth(gun * 2 + side, out);
  }
  /** 플레이어의 포가 한 발 쏜다. 그 총구의 자리를 돌려준다. */
  shoot(gun: AaNo, barrel: number, out: THREE.Vector3): THREE.Vector3 {
    this.kick[FIRST[gun]! + barrel] = 1;
    return this.mouth(FIRST[gun]! + barrel, out);
  }
  private mouth(tube: number, out: THREE.Vector3): THREE.Vector3 {
    this.barrels.getMatrixAt(tube, this.m);
    return out.set(0, -0.56, -3.35).applyMatrix4(this.m);
  }
  /** 총열 하나를 놓는다. x, y는 회전축에서 벗어난 자리, w와 l은 굵기와 길이의 배율. */
  private tube(i: number, p: { x: number; z: number }, x: number, y: number, back: number, w: number, l: number, dt: number): void {
    const k = (this.kick[i] = Math.max(0, this.kick[i]! - dt * (back > 0.3 ? 3 : 12)));
    const at = new THREE.Vector3(x, y, k * back).applyQuaternion(this.q);
    this.barrels.setMatrixAt(i, this.m.compose(at.add(new THREE.Vector3(p.x, GUN_Y, p.z)), this.q, new THREE.Vector3(w, w, l)));
  }

  update(drop: Airdrop, battery: Battery, aa: AaPlayer, dt: number, time: number, eye: THREE.Vector3): void {
    const seat = AA_POSTS[aa.gun ?? 0]!;
    this.tracers.update(aa.rounds, eye, { x: seat.x, y: AA_SEAT.eye, z: seat.z });
    this.discs.begin();
    this.fleet.begin();
    if (battery.t >= 0) battery.slots.forEach(([x], id) => {
      const t = battery.tumble(id);
      if (t?.stage === 'gone') return;
      const p = battery.plane(id);
      this.fleet.put({ ...p, y: p.y + Math.sin(time * 0.7 + x) * 0.8, yaw: Math.PI, pitch: t?.pitch ?? 0, bank: Math.sin(time * 0.5 + x) * 0.03 + (t?.bank ?? 0) }, (time * 21 + id) * (t ? 0.35 : 1));
    });
    this.up = this.fleet.mesh.count;
    this.escortT = escortClock(this.escortT, battery.t, dt, battery.way.life + 5);
    this.tail.begin();
    // 표적이 되는 호위는 위에서 수송기와 함께 그렸다
    const armed = battery.slots.length > TRIO.length;
    if (this.escortT >= 0) ESCORTS.forEach(({ near }, i) => {
      if (near && armed) return;
      const p = { ...escortAt(i, this.escortT, time, battery.way), yaw: Math.PI };
      if (near) this.fleet.put(p, time * 21 + i * 2);
      else this.tail.put(p);
    });
    this.tail.end();
    this.fleet.end();
    this.discs.end();
    battery.guns.forEach((g, i) => {
      this.seats.setMatrixAt(i, this.m.compose(new THREE.Vector3(g.x, 0, g.z), this.q.setFromEuler(new THREE.Euler(0, g.yaw, 0)), this.unit));
      this.q.setFromEuler(new THREE.Euler(g.pitch, g.yaw, 0, 'YXZ'));
      for (const s of [0, 1]) this.tube(i * 2 + s, g, (s * 2 - 1) * PIT.side, 0, 0.14, PIT.scale, PIT.scale, dt);
    });
    AA_POSTS.forEach((g, i) => {
      const pose = this.pose[i]!;
      if (aa.gun === i) Object.assign(pose, { yaw: aa.yaw, pitch: aa.pitch });
      this.mounts.setMatrixAt(i, this.m.compose(new THREE.Vector3(g.x, 0, g.z), this.q.setFromEuler(new THREE.Euler(0, pose.yaw, 0)), this.unit));
      this.q.setFromEuler(new THREE.Euler(pose.pitch, pose.yaw, 0, 'YXZ'));
      const [w, l] = TUBE[i]!;
      // 총열은 회전축 아래에 달려 있어, 굵게 키운 만큼 들어 올린다
      AA_SPECS[AA_KINDS[i]!].barrels.forEach(([x, y], n) => this.tube(FIRST[i]! + n, g, x, y + 0.56 * (w - PIT.scale), i === 1 ? 0.7 : 0.14, w, l, dt));
    });
    this.seats.instanceMatrix.needsUpdate = this.barrels.instanceMatrix.needsUpdate = this.mounts.instanceMatrix.needsUpdate = true;

    this.chutes.begin();
    for (const j of drop.jumpers) this.hang(j, time);
    for (const l of this.lying) {
      l.t += dt;
      this.chutes.put(l.x, 0.05 - smooth(LIE - 3, LIE, l.t) * 0.5, l.z, l.yaw, { x: 0, z: 0 }, 1, smooth(0, 1.6, l.t), l.color);
    }
    while (this.lying[0] && this.lying[0].t > LIE) this.lying.shift();
    this.chutes.end();
    this.horizon.begin();
    for (let i = 0; i < HORIZON.count; i++) {
      const { x, y, z, seed, sway } = horizonAt(i, time);
      this.horizon.put({ x, y, z, yaw: seed, pitch: sway, bank: sway * 0.7 }, 1, 1, this.tint.setHex(clothOf(i, true)));
    }
    this.horizon.end();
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
