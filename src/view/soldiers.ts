import * as THREE from 'three';
import type { Sim, Soldier } from '../core/sim';
import { clamp, damp, smooth, type Team } from '../core/math';
import { PHYS } from '../core/physics';
import { BOT_NADE } from '../core/ai';
import type { WeaponId } from '../core/weapons';
import { GeoBuilder } from './build';

const MAX = 18;
const HIP = 0.86;
const THIGH = 0.42;

type Part = 'torso' | 'head' | 'arms' | 'thigh' | 'shin';
interface Palette {
  cloth: number;
  cloth2: number;
  vest: number;
  pouch: number;
  helmet: number;
  accent: number;
  skin: number;
}
const PAL: Record<Team, Palette> = {
  ally: { cloth: 0x5b7c9c, cloth2: 0x48688a, vest: 0x2c3f5a, pouch: 0x3a5273, helmet: 0x385880, accent: 0x36a4ff, skin: 0xe0ab82 },
  enemy: { cloth: 0xa06a4c, cloth2: 0x88543c, vest: 0x54302a, pouch: 0x6d3f34, helmet: 0x8a372a, accent: 0xff4630, skin: 0xcf9a74 },
};

/** 쓰러질 때 튀는 장구 조각 색 */
export const gearColors = (t: Team): number[] => [PAL[t].helmet, PAL[t].vest, PAL[t].accent];

/** 오른손에 쥔 총. 원점은 팔과 같은 어깨 관절. */
const gunGeo = (): THREE.BufferGeometry =>
  new GeoBuilder()
    .b(0.1, -0.06, -0.34, 0.055, 0.1, 0.42, 0x2c2e33)
    .b(0.1, -0.07, -0.02, 0.05, 0.11, 0.24, 0x33363b)
    .b(0.1, -0.06, -0.66, 0.05, 0.07, 0.26, 0x5a4a36)
    .b(0.1, -0.05, -0.88, 0.026, 0.026, 0.22, 0x1a1b1e)
    .b(0.1, -0.19, -0.39, 0.04, 0.2, 0.08, 0x1f2023, -0.2)
    .b(0.1, 0.03, -0.32, 0.045, 0.06, 0.12, 0x17181b)
    .build();
/** 총열 길이로 총기를 구분한다 */
const GUN_LEN: Record<WeaponId, number> = { rifle: 1, dmr: 1.2, shotgun: 1.06, smg: 0.74 };

/** 각 부위 원점은 관절 위치, 정면은 -z */
function parts(p: Palette): Record<Part, THREE.BufferGeometry> {
  const torso = new GeoBuilder()
    .b(0, 0.02, 0, 0.36, 0.2, 0.24, p.cloth2)
    .b(0, 0.12, 0, 0.4, 0.07, 0.28, 0x2b2622)
    .b(0, 0.12, -0.145, 0.09, 0.08, 0.02, 0xb9a26a)
    .b(0, 0.35, 0, 0.42, 0.44, 0.25, p.cloth)
    .b(0, 0.37, 0, 0.45, 0.38, 0.31, p.vest)
    .b(0, 0.54, 0, 0.3, 0.08, 0.32, p.vest)
    .b(-0.13, 0.25, -0.18, 0.11, 0.15, 0.08, p.pouch).b(0, 0.25, -0.18, 0.11, 0.15, 0.08, p.pouch).b(0.13, 0.25, -0.18, 0.11, 0.15, 0.08, p.pouch)
    .b(-0.11, 0.44, -0.17, 0.14, 0.07, 0.05, p.accent)
    .b(0.13, 0.46, -0.17, 0.07, 0.12, 0.05, 0x23211f)
    .b(0, 0.36, 0.24, 0.34, 0.4, 0.18, p.pouch)
    .b(0, 0.3, 0.345, 0.26, 0.2, 0.05, p.vest)
    .b(0, 0.6, 0.22, 0.36, 0.11, 0.13, 0xb39a6e)
    .b(0.14, 0.68, 0.24, 0.02, 0.42, 0.02, 0x1d1d1f)
    .b(-0.26, 0.5, 0, 0.13, 0.15, 0.19, p.accent).b(0.26, 0.5, 0, 0.13, 0.15, 0.19, p.accent)
    .b(0, 0.6, 0, 0.13, 0.08, 0.13, p.skin)
    .build();
  const head = new GeoBuilder()
    .b(0, 0.11, 0, 0.2, 0.22, 0.21, p.skin)
    .b(0, 0.05, -0.02, 0.215, 0.1, 0.2, p.cloth2)
    .b(0, 0.13, -0.105, 0.18, 0.06, 0.04, 0x16181d)
    .b(0, 0.135, -0.126, 0.14, 0.035, 0.012, p.accent)
    .b(0, 0.24, 0.01, 0.28, 0.13, 0.3, p.helmet)
    .b(0, 0.32, 0.01, 0.21, 0.05, 0.23, p.helmet)
    .b(0, 0.185, -0.155, 0.25, 0.03, 0.07, p.helmet)
    .b(-0.14, 0.13, 0.03, 0.04, 0.14, 0.15, 0x23242a).b(0.14, 0.13, 0.03, 0.04, 0.14, 0.15, 0x23242a)
    .b(0, 0.23, 0.01, 0.29, 0.035, 0.31, p.accent)
    .build();
  // 두 팔을 한 덩어리로 (조준 피치에 맞춰 회전)
  const arms = new GeoBuilder()
    .b(0.25, -0.1, -0.03, 0.12, 0.28, 0.13, p.cloth, 0.35)
    .b(0.2, -0.21, -0.17, 0.1, 0.1, 0.26, p.cloth2, 0.1, 0.35)
    .b(0.13, -0.17, -0.3, 0.09, 0.1, 0.1, 0x25221f)
    .b(-0.23, -0.06, -0.13, 0.12, 0.12, 0.3, p.cloth, -0.25, -0.25)
    .b(-0.1, -0.12, -0.36, 0.1, 0.1, 0.32, p.cloth2, 0.05, -0.75)
    .b(0.04, -0.13, -0.55, 0.09, 0.09, 0.11, 0x25221f)
    .build();
  const thigh = new GeoBuilder()
    .b(0, -0.2, 0, 0.17, 0.44, 0.19, p.cloth)
    .b(0.09, -0.18, 0, 0.04, 0.16, 0.13, p.pouch)
    .build();
  const shin = new GeoBuilder()
    .b(0, -0.18, 0.01, 0.145, 0.38, 0.16, p.cloth2)
    .b(0, 0.0, -0.09, 0.14, 0.14, 0.05, p.vest)
    .b(0, -0.38, -0.03, 0.155, 0.12, 0.28, 0x2a241f)
    .build();
  return { torso, head, arms, thigh, shin };
}

const base = new THREE.Matrix4();
const body = new THREE.Matrix4();
const a = new THREE.Matrix4();
const b = new THREE.Matrix4();
const e = new THREE.Euler();
const q = new THREE.Quaternion();
const p = new THREE.Vector3();
const one = new THREE.Vector3(1, 1, 1);
const HIDE = new THREE.Matrix4().makeScale(0, 0, 0);
const flash = new THREE.Color();
const trs = (m: THREE.Matrix4, x: number, y: number, z: number, rx: number, ry: number, rz: number): THREE.Matrix4 =>
  m.compose(p.set(x, y, z), q.setFromEuler(e.set(rx, ry, rz)), one);

interface Pose {
  phase: number;
  run: number;
  crouch: number;
  x: number;
  z: number;
  /** 쓰러지며 놓친 총 */
  drop: { p: THREE.Vector3; v: THREE.Vector3; ry: number; roll: number; spin: number } | null;
}

/** 두 팀 병사 전원을 부위별 InstancedMesh 5개와 총 1개로 그린다. 팀 색은 셰이더에서 고른다. */
export class SoldierView {
  readonly group = new THREE.Group();
  private readonly meshes: Record<Part, THREE.InstancedMesh>;
  private readonly teams: THREE.InstancedBufferAttribute[] = [];
  private readonly poses = new Map<number, Pose>();
  private readonly marks: THREE.InstancedMesh;
  private readonly guns: THREE.InstancedMesh;

  constructor() {
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const skin = mat.clone();
    skin.onBeforeCompile = (s) => {
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec3 aFoe; attribute float aTeam;')
        .replace('#include <color_vertex>', '#include <color_vertex>\nvColor.rgb = mix(color, aFoe, aTeam) * instanceColor;');
    };
    const [own, foe] = [parts(PAL.ally), parts(PAL.enemy)];
    this.meshes = Object.fromEntries((Object.keys(own) as Part[]).map((key) => {
      const geo = own[key];
      const n = key === 'thigh' || key === 'shin' ? MAX * 2 : MAX;
      const team = new THREE.InstancedBufferAttribute(new Float32Array(n), 1);
      this.teams.push(team);
      geo.setAttribute('aFoe', foe[key].getAttribute('color'));
      geo.setAttribute('aTeam', team);
      const m = new THREE.InstancedMesh(geo, skin, n);
      m.castShadow = m.receiveShadow = true;
      m.frustumCulled = false;
      for (let i = 0; i < n; i++) m.setColorAt(i, flash.setScalar(1));
      this.group.add(m);
      return [key, m];
    })) as unknown as Record<Part, THREE.InstancedMesh>;
    this.guns = new THREE.InstancedMesh(gunGeo(), mat, MAX);
    this.guns.castShadow = true;
    this.guns.frustumCulled = false;
    this.group.add(this.guns);
    // 아군 머리 위 표식
    const tri = new THREE.BufferGeometry();
    tri.setAttribute('position', new THREE.Float32BufferAttribute([-0.13, 0.16, 0, 0, 0, 0, 0.13, 0.16, 0, -0.13, 0.2, 0, 0.13, 0.2, 0, 0.13, 0.16, 0, -0.13, 0.2, 0, 0.13, 0.16, 0, -0.13, 0.16, 0], 3));
    this.marks = new THREE.InstancedMesh(tri, new THREE.MeshBasicMaterial({ color: 0x5cc0ff, side: THREE.DoubleSide, fog: false, toneMapped: false, depthTest: false, transparent: true, opacity: 0.85 }), MAX);
    this.marks.frustumCulled = false;
    this.marks.renderOrder = 8;
    this.group.add(this.marks);
  }

  /** 3인칭 병사의 총구 위치 */
  muzzle(s: Soldier, out: THREE.Vector3): THREE.Vector3 {
    const y = s.y + HIP * (s.height / PHYS.height) + 0.46;
    out.set(0.1, 0, -1).applyEuler(e.set(s.pitch, 0, 0));
    const c = Math.cos(s.yaw);
    const n = Math.sin(s.yaw);
    return out.set(s.x + out.x * c + out.z * n, y + out.y, s.z - out.x * n + out.z * c);
  }

  update(sim: Sim, dt: number, camera: THREE.Camera): void {
    const mesh = this.meshes;
    let count = 0;
    let mark = 0;
    for (const s of sim.soldiers) {
      // 1인칭인 플레이어는 쓰러졌을 때만 보인다
      if (!s.brain && (s.alive || sim.demo)) continue;
      const i = count++;
      for (const t of this.teams) for (let j = i * (t.count / MAX); j < (i + 1) * (t.count / MAX); j++) t.setX(j, s.team === 'enemy' ? 1 : 0);
      let o = this.poses.get(s.id);
      if (!o) this.poses.set(s.id, (o = { phase: s.id, run: 0, crouch: 0, x: s.x, z: s.z, drop: null }));
      const dead = !s.alive;
      const since = sim.time - s.diedAt;
      const moved = Math.min(1, Math.hypot(s.x - o.x, s.z - o.z));
      o.x = s.x;
      o.z = s.z;
      const speed = dt > 0 ? moved / dt : 0;
      const k = damp(10, dt);
      o.phase += moved * 2.35;
      o.run += (clamp(speed / PHYS.sprint, 0, 1) - o.run) * k;
      o.crouch += ((s.height < 1.6 && !dead ? 1 : 0) - o.crouch) * k;

      // 쓰러짐: 뒤로 넘어간 뒤 바닥으로 가라앉는다
      const fall = dead ? smooth(0, 0.45, since) : 0;
      const sink = dead ? smooth(3.4, 4.8, since) * 0.6 : 0;
      const bob = Math.abs(Math.sin(o.phase)) * 0.05 * o.run;
      const hip = HIP - o.crouch * 0.36 + bob;
      trs(base, s.x, s.y - sink, s.z, 0, s.yaw, 0);
      trs(a, 0, fall * 0.13, 0, fall * 1.5, fall * 0.4 * (s.id % 2 ? 1 : -1), 0);
      base.multiply(a);

      // 피격 경직: 상체가 뒤로 젖혀졌다 돌아온다
      const hit = clamp((sim.time - s.hurtAt) / 0.36, 0, 1);
      const flinch = dead ? 0 : Math.sin(Math.PI * Math.pow(hit, 0.55));
      const turn = s.id % 2 ? 1 : -1;
      const lean = -o.run * 0.24 - o.crouch * 0.16 + flinch * 0.36;
      trs(body, 0, hip, 0, lean, Math.sin(o.phase) * 0.09 * o.run + flinch * 0.42 * turn, flinch * 0.1 * turn).premultiply(base);
      mesh.torso.setMatrixAt(i, body);

      trs(a, 0, 0.62, 0, s.pitch * 0.7 - lean + fall * 0.4 + flinch * 0.3, -flinch * 0.3 * turn, 0).premultiply(body);
      mesh.head.setMatrixAt(i, a);
      // 달릴 때는 총을 내리고, 재장전 중엔 기울인다
      const reload = s.loadout.reloadT > 0 ? 0.5 : 0;
      const kick = Math.max(0, 1 - (sim.time - s.shotAt) * 12) * 0.05;
      // 수류탄 투척 준비: 팔을 치켜든다
      const wind = s.brain && s.brain.windT > 0 && !dead ? Math.sin(Math.PI * (1 - s.brain.windT / BOT_NADE.windup) * 0.75) : 0;
      trs(a, 0, 0.5, kick, s.pitch - lean - o.run * (1 - s.ads) * 0.55 - reload - fall * 0.8 + wind * 1.5 - flinch * 0.35, o.run * (1 - s.ads) * 0.5 - wind * 0.5, reload * 0.6).premultiply(body);
      mesh.arms.setMatrixAt(i, a);
      if (!dead) o.drop = null;
      else if (!o.drop) {
        p.set(0.1, 0, -0.3).applyMatrix4(a);
        o.drop = { p: p.clone(), v: new THREE.Vector3((Math.random() - 0.5) * 2.4, 1.6 + Math.random(), (Math.random() - 0.5) * 2.4), ry: s.yaw, roll: 0, spin: 6 * turn };
      }
      if (o.drop) this.drop(o.drop, s.y, dt);
      // 떨어진 총은 옆으로 누워 있다가 시신과 함께 사라진다
      const g = o.drop;
      if (g) trs(a, g.p.x, g.p.y - sink, g.p.z, 0, g.ry, g.roll);
      a.multiply(b.makeScale(1, 1, GUN_LEN[s.loadout.def.id]));
      this.guns.setMatrixAt(i, a);

      for (const side of [0, 1]) {
        const w = Math.sin(o.phase + side * Math.PI);
        const thigh = w * 0.85 * o.run + o.crouch * (side ? 1.25 : 0.35) + fall * (side ? 0.3 : -0.1);
        const knee = -Math.max(0, -Math.cos(o.phase + side * Math.PI)) * 1.25 * o.run - o.crouch * (side ? 1.35 : 1.5) - fall * 0.25;
        trs(a, side ? 0.1 : -0.1, hip, 0, thigh, 0, (side ? 1 : -1) * 0.04).premultiply(base);
        mesh.thigh.setMatrixAt(i * 2 + side, a);
        trs(b, 0, -THIGH, 0, knee, 0, 0).premultiply(a);
        mesh.shin.setMatrixAt(i * 2 + side, b);
      }
      // 피격 섬광
      const hurt = 1 + Math.max(0, 1 - (sim.time - s.hurtAt) * 9) * 2.4;
      flash.setScalar(hurt);
      mesh.torso.setColorAt(i, flash);
      mesh.head.setColorAt(i, flash);
      mesh.arms.setColorAt(i, flash);

      if (s.team === 'ally' && s.brain && s.alive && !sim.demo) {
        const d = camera.position.distanceTo(p.set(s.x, s.y, s.z));
        a.compose(p.set(s.x, s.y + 2.05 + d * 0.012, s.z), camera.quaternion, one.setScalar(clamp(d / 13, 0.7, 3.4)));
        one.setScalar(1);
        this.marks.setMatrixAt(mark++, a);
      }
    }
    for (const [key, m] of Object.entries(mesh)) {
      m.count = count * (key === 'thigh' || key === 'shin' ? 2 : 1);
      m.instanceMatrix.needsUpdate = m.instanceColor!.needsUpdate = true;
    }
    for (const t of this.teams) t.needsUpdate = true;
    this.guns.count = count;
    this.guns.instanceMatrix.needsUpdate = true;
    for (let i = mark; i < MAX; i++) this.marks.setMatrixAt(i, HIDE);
    this.marks.instanceMatrix.needsUpdate = true;
  }

  private drop(g: NonNullable<Pose['drop']>, floor: number, dt: number): void {
    g.v.y -= 12 * dt;
    g.p.addScaledVector(g.v, dt);
    g.ry += g.spin * dt * 0.6;
    g.roll += clamp(Math.sign(g.spin) * 1.5 - g.roll, -7 * dt, 7 * dt);
    const lo = floor + 0.06;
    if (g.p.y > lo) return;
    g.p.y = lo;
    g.v.multiplyScalar(0.4);
    g.v.y = g.v.y < -0.5 ? -g.v.y * 0.7 : 0;
    g.spin *= 0.35;
  }
}
