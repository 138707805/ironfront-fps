import * as THREE from 'three';
import { groundY } from '../core/front';
import { damp, dirFromAngles, wrapAngle } from '../core/math';
import { TANK, type Enemy, type TankBattle, type Vehicle } from '../core/tank';
import { GeoBuilder } from './build';
import { pool } from './front';

const hull = new THREE.Matrix4();
const top = new THREE.Matrix4();
const m4 = new THREE.Matrix4();
const pos = new THREE.Vector3();
const quat = new THREE.Quaternion();
const euler = new THREE.Euler(0, 0, 0, 'YXZ');
const one = new THREE.Vector3(1, 1, 1);
const color = new THREE.Color();
const at = (m: THREE.Matrix4, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): THREE.Matrix4 =>
  m.compose(pos.set(x, y, z), quat.setFromEuler(euler.set(rx, ry, rz)), one);

/** 색 넷: 차체, 어두운 차체, 밝은 차체, 식별 띠 */
export type Paint = readonly [body: number, dark: number, light: number, mark: number];
export const OURS: Paint = [0x55697a, 0x3d4d5b, 0x6c8294, 0x3c9dff];
export const THEIRS: Paint = [0x7a5a48, 0x563d31, 0x94705a, 0xff4c38];
const STEEL = 0x25282b;

/* 원점은 땅에 닿는 바닥 가운데, 앞쪽이 -z */
/** 궤도 위의 차체: 경사 장갑, 흙받기, 바퀴, 공구함, 견인 고리, 배기관 */
export function hullGeo(p: Paint, w: number, len: number, h: number): THREE.BufferGeometry {
  const b = new GeoBuilder(true, 0.25);
  const [B, D, L, M] = p;
  const f = len / 2;
  b.b(0, 0.82, 0.1, w - 1.1, 0.72, len - 0.7, D).b(0, h, 0.3, w - 0.9, 0.52, len - 1.7, B);
  // 앞의 경사 장갑 두 장과 뒤판
  b.b(0, h - 0.02, -f + 0.75, w - 0.96, 0.14, 1.36, L, -0.56).b(0, 0.76, -f + 0.36, w - 1.02, 0.14, 0.95, B, 0.72).b(0, h - 0.12, f - 0.44, w - 1, 0.78, 0.2, D, 0.1);
  for (const s of [-1, 1]) {
    const x = s * (w / 2 - 0.3);
    // 흙받기와 옆치마
    b.b(x, h - 0.1, 0.05, 0.68, 0.08, len - 0.1, B).b(x, h - 0.26, -f + 0.02, 0.66, 0.3, 0.08, D, -0.4).b(x + s * 0.32, h - 0.36, 0.1, 0.05, 0.46, len - 1.5, L);
    // 보기륜과 앞뒤의 큰 바퀴
    for (let i = 0; i < 5; i++) b.cyl({ x: x, y: 0.42, z: -f + 1.25 + (i * (len - 2.5)) / 4, r0: 0.36, r1: 0.36, h: 0.42, c: D, seg: 10, rz: Math.PI / 2 }).cyl({ x: x + s * 0.22, y: 0.42, z: -f + 1.25 + (i * (len - 2.5)) / 4, r0: 0.14, r1: 0.14, h: 0.06, c: L, seg: 8, rz: Math.PI / 2 });
    for (const z of [-f + 0.52, f - 0.52]) b.cyl({ x: x, y: 0.72, z, r0: 0.34, r1: 0.34, h: 0.44, c: B, seg: 10, rz: Math.PI / 2 });
    // 식별 띠, 공구함, 전조등, 견인 고리
    b.b(x + s * 0.35, h - 0.3, 0.9, 0.03, 0.22, 1.1, M).b(x, h + 0.08, f - 1.3, 0.5, 0.28, 1.1, D).b(s * (w / 2 - 0.62), h + 0.02, -f + 0.52, 0.2, 0.2, 0.16, 0xffe2a8).b(s * 0.5, 0.72, -f + 0.06, 0.16, 0.2, 0.18, STEEL);
    b.cyl({ x: s * 0.62, y: h + 0.1, z: f - 0.3, r0: 0.1, r1: 0.1, h: 0.62, c: STEEL, seg: 8, rx: 1.2 });
  }
  // 엔진 덮개의 창살, 앞기관총, 예비 궤도
  for (let i = 0; i < 6; i++) b.b(0, h + 0.28, f - 1.95 + i * 0.2, w - 1.6, 0.05, 0.09, D);
  b.b(0.62, h - 0.02, -f + 1.02, 0.26, 0.2, 0.2, D).b(-0.3, h + 0.02, -f + 0.84, 1.1, 0.12, 0.34, STEEL, -0.56);
  return b.build();
}
/** 회전 포탑. 원점은 회전축, 포신은 따로 붙는다(ally) 또는 함께 굳어 있다(적). */
export function turretGeo(p: Paint, k: number, gun: number): THREE.BufferGeometry {
  const b = new GeoBuilder(false, 0.25);
  const [B, D, L, M] = p;
  b.cyl({ x: 0, y: 0.04, z: 0, r0: 0.98 * k, r1: 1.04 * k, h: 0.14, c: D, seg: 16 });
  b.geo(new THREE.CylinderGeometry(0.92, 1.24, 0.72, 8, 1).rotateY(Math.PI / 8).scale(k, k, 1.28 * k), new THREE.Matrix4().makeTranslation(0, 0.44 * k, 0.08), B);
  b.b(0, 0.42 * k, 1.42 * k, 1.5 * k, 0.5 * k, 0.8 * k, D).b(0, 0.7 * k, 1.42 * k, 1.56 * k, 0.05, 0.86 * k, L);
  // 포방패, 해치, 잠망경, 안테나, 식별 띠
  b.b(0, 0.46 * k, -1.26 * k, 0.92 * k, 0.6 * k, 0.34, L);
  b.cyl({ x: -0.36 * k, y: 0.86 * k, z: 0.3 * k, r0: 0.34 * k, r1: 0.37 * k, h: 0.18, c: D, seg: 12 }).cyl({ x: -0.36 * k, y: 0.98 * k, z: 0.3 * k, r0: 0.3 * k, r1: 0.3 * k, h: 0.06, c: L, seg: 12 });
  b.b(0.4 * k, 0.88 * k, -0.2 * k, 0.22, 0.16, 0.26, STEEL).cyl({ x: 0.62 * k, y: 1.75 * k, z: 1.1 * k, r0: 0.012, r1: 0.024, h: 1.9, c: STEEL, seg: 5 });
  for (const s of [-1, 1]) b.b(s * 1.02 * k, 0.42 * k, 0.5 * k, 0.05, 0.24 * k, 0.86 * k, M, 0, s * 0.1);
  if (gun) b.tube(0, 0.44 * k, -1.3 * k - gun / 2, 0.075, gun, D, 10).tube(0, 0.44 * k, -1.2 * k - gun, 0.11, 0.32, STEEL, 10);
  return b.build();
}
/** 주포. 원점은 상하 회전축, 포구가 -z. */
function gunGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(false, 0.2);
  const [B, D, L] = OURS;
  const len = TANK.muzzle.len;
  b.tube(0, 0, -1.7, 0.17, 0.9, B, 12, 0.13).tube(0, 0, -(1.6 + len) / 2, 0.1, len - 1.6, D, 12, 0.085).tube(0, 0, -3.1, 0.135, 0.62, L, 12);
  // 포구 제퇴기
  b.tube(0, 0, -len + 0.18, 0.15, 0.46, STEEL, 12).b(0, 0, -len + 0.18, 0.36, 0.1, 0.12, 0x15171a).b(0, 0, -len + 0.04, 0.36, 0.1, 0.1, 0x15171a);
  return b.tube(0.34, 0.02, -1.62, 0.035, 0.7, STEEL, 7).build();
}
/** 바퀴 여섯의 장갑차 */
export function carGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(true, 0.25);
  const [B, D, L, M] = THEIRS;
  b.b(0, 1.08, 0.1, 2.1, 0.78, 4.6, B).b(0, 1.52, 0.5, 1.8, 0.3, 3.2, L).b(0, 1.18, -2.2, 2, 0.12, 1.1, L, -0.62).b(0, 1.28, -1.62, 1.3, 0.34, 0.1, 0x1b2026, -0.5);
  for (const s of [-1, 1]) {
    for (const z of [-1.5, 0.35, 1.7]) b.cyl({ x: s * 1.08, y: 0.52, z, r0: 0.52, r1: 0.52, h: 0.42, c: 0x1f1f21, seg: 12, rz: Math.PI / 2 }).cyl({ x: s * 1.31, y: 0.52, z, r0: 0.22, r1: 0.22, h: 0.04, c: D, seg: 8, rz: Math.PI / 2 });
    b.b(s * 1.12, 1.16, 0.1, 0.34, 0.08, 4.5, D).b(s * 1.07, 1.3, 0.9, 0.03, 0.2, 1, M).b(s * 0.7, 1.2, -2.5, 0.18, 0.18, 0.1, 0xffe2a8);
  }
  return b.b(0, 1.72, 1.7, 1.3, 0.16, 0.8, D).build();
}
/** 방패와 갈라진 받침다리가 달린 대전차포 */
function atGunGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(true, 0.2);
  const [B, D, L, M] = THEIRS;
  b.b(0, 1.05, -0.35, 1.9, 1, 0.09, B, -0.16).b(0, 1.62, -0.42, 1.2, 0.3, 0.08, L, -0.16).b(0.7, 1.15, -0.44, 0.3, 0.2, 0.05, M, -0.16);
  b.tube(0, 1.1, -1.7, 0.08, 2.7, D, 10).tube(0, 1.1, -3, 0.12, 0.34, STEEL, 10).b(0, 1.06, 0.2, 0.36, 0.36, 0.9, D);
  for (const s of [-1, 1]) {
    b.cyl({ x: s * 0.92, y: 0.46, z: 0, r0: 0.46, r1: 0.46, h: 0.16, c: 0x1f1f21, seg: 12, rz: Math.PI / 2 }).b(s * 0.62, 0.34, 1.35, 0.14, 0.14, 2.5, D, -0.12, s * 0.28);
  }
  for (const [x, z] of [[1.6, 1.2], [1.6, 1.8], [-1.7, 1.5]] as const) b.b(x, 0.24, z, 0.5, 0.36, 0.9, 0x5c5a44, 0, x);
  return b.build();
}
/** 궤도 한 줄. 옆에서 본 고리를 따라 aPath가 늘고, 셰이더가 그 값으로 마디를 흘린다. */
export function trackGeo(): THREE.BufferGeometry {
  // 옆모습: 땅에 닿는 바닥, 앞뒤의 큰 바퀴를 감는 비탈, 윗면
  const loop = [[-2.1, 0.02], [2.1, 0.02], [2.75, 0.42], [2.95, 0.74], [2.72, 1.06], [0, 1.0], [-2.72, 1.06], [-2.95, 0.74], [-2.75, 0.42]] as const;
  const p: number[] = [];
  const path: number[] = [];
  let run = 0;
  loop.forEach(([z, y], i) => {
    const [z1, y1] = loop[(i + 1) % loop.length]!;
    const len = Math.hypot(z1 - z, y1 - y);
    const quad = (a: number[][], s: number[]): void => {
      for (const k of [0, 1, 2, 0, 2, 3]) {
        p.push(...a[k]!);
        path.push(s[k]!);
      }
    };
    const w = 0.27;
    quad([[-w, y, z], [w, y, z], [w, y1, z1], [-w, y1, z1]], [run, run, run + len, run + len]);
    // 옆면: 고리 안쪽으로 얇게 접힌 띠
    for (const s of [-1, 1]) {
      const [iy, iz, iy1, iz1] = [y + (0.54 - y) * 0.2, z * 0.955, y1 + (0.54 - y1) * 0.2, z1 * 0.955];
      const q = [[s * w, y, z], [s * w, iy, iz], [s * w, iy1, iz1], [s * w, y1, z1]];
      quad(s > 0 ? q : q.reverse(), s > 0 ? [run, run, run + len, run + len] : [run + len, run + len, run, run]);
    }
    run += len;
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('aPath', new THREE.Float32BufferAttribute(path, 1));
  g.computeVertexNormals();
  return g;
}
export function trackMaterial(): THREE.Material {
  const m = new THREE.MeshLambertMaterial({ color: 0x3b3834, side: THREE.DoubleSide });
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aPath; attribute float aRoll; varying float vPath;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPath = aPath * 3.1 - aRoll * 3.1;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vPath;').replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
      float link = fract(vPath);
      diffuseColor.rgb *= 0.55 + smoothstep(0.08, 0.2, link) * smoothstep(0.74, 0.6, link) * 0.95;`);
  };
  return m;
}

const SHELLS = 14;
interface Look {
  /** 왼쪽·오른쪽 궤도가 구른 거리 */
  roll: [number, number];
  heading: number;
  /** 날아간 포탑의 자리 */
  pop: number;
}

/** 전차·장갑차·대전차포와 날아가는 포탄 */
export class TankView {
  readonly group = new THREE.Group();
  private readonly hulls: THREE.InstancedMesh;
  private readonly turrets: THREE.InstancedMesh;
  private readonly guns: THREE.InstancedMesh;
  private readonly foeHulls: THREE.InstancedMesh;
  private readonly foeTurrets: THREE.InstancedMesh;
  private readonly cars: THREE.InstancedMesh;
  private readonly carTurrets: THREE.InstancedMesh;
  private readonly field: THREE.InstancedMesh;
  private readonly tracks: THREE.InstancedMesh;
  private readonly rolls: THREE.InstancedBufferAttribute;
  private readonly shells: THREE.InstancedMesh;
  private looks = new Map<Vehicle, Look>();
  private shown: TankBattle | null = null;

  constructor(battle: TankBattle) {
    const { group } = this;
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const n = (k: Enemy['kind']): number => battle.enemies.filter((e) => e.kind === k).length;
    const ours = 1 + battle.mates.length;
    this.hulls = pool(group, hullGeo(OURS, 3.3, 6.3, 1.42), mat, ours);
    this.turrets = pool(group, turretGeo(OURS, 1, 0), mat, ours);
    this.guns = pool(group, gunGeo(), mat, ours);
    this.foeHulls = pool(group, hullGeo(THEIRS, 2.9, 5.9, 1.3), mat, n('light'));
    this.foeTurrets = pool(group, turretGeo(THEIRS, 0.82, 2.5), mat, n('light'));
    this.cars = pool(group, carGeo(), mat, n('car'));
    this.carTurrets = pool(group, turretGeo(THEIRS, 0.6, 1.5), mat, n('car'));
    this.field = pool(group, atGunGeo(), mat, n('gun'));
    const geo = trackGeo();
    this.rolls = new THREE.InstancedBufferAttribute(new Float32Array((ours + n('light')) * 2), 1);
    geo.setAttribute('aRoll', this.rolls);
    this.tracks = pool(group, geo, trackMaterial(), (ours + n('light')) * 2, false);
    this.shells = pool(group, new THREE.CylinderGeometry(0.05, 0.13, 2.6, 6).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 1.7, 0.6), fog: false }), SHELLS, false);
  }

  update(b: TankBattle, dt: number): void {
    if (b !== this.shown) {
      this.shown = b;
      this.looks.clear();
    }
    let track = 0;
    const paint = (m: THREE.InstancedMesh, i: number, v: Vehicle): void => {
      // 맞은 순간 번쩍이고, 타 버리면 검게 그을린다
      const hot = Math.max(0, 1 - (b.time - v.hurtAt) * 6);
      m.setColorAt(i, v.alive ? color.setScalar(1 + hot * 1.6) : color.setScalar(0.2 + Math.max(0, 0.5 - (b.time - v.diedAt) * 0.3)));
    };
    const body = (v: Vehicle, tracks: number): Look => {
      let o = this.looks.get(v);
      if (!o) this.looks.set(v, (o = { roll: [0, 0], heading: v.heading, pop: 0 }));
      const kick = v.alive ? Math.max(0, 1 - (b.time - v.firedAt) * 3.2) : 0;
      // 쏘면 포신 반대쪽으로 차체가 들린다
      const rel = wrapAngle(v.turretYaw - v.heading);
      at(hull, v.x, v.y - (v.alive ? 0 : 0.12), v.z, v.tilt + Math.cos(rel) * kick * kick * 0.05, v.heading, v.roll - Math.sin(rel) * kick * kick * 0.05);
      const turn = wrapAngle(v.heading - o.heading);
      o.heading = v.heading;
      if (tracks) {
        for (const s of [-1, 1]) {
          const k = s > 0 ? 1 : 0;
          o.roll[k] += v.speed * dt + s * turn * 1.35;
          this.rolls.setX(track, o.roll[k]);
          this.tracks.setMatrixAt(track, at(m4, s * tracks, 0, 0).premultiply(hull));
          this.tracks.setColorAt(track++, color.setScalar(v.alive ? 1 : 0.4));
        }
      }
      return o;
    };
    /** 포탑의 행렬. 격파되면 솟구쳤다가 옆으로 처박힌다. */
    const crown = (v: Vehicle, h: number, pop: boolean): THREE.Matrix4 => {
      at(top, 0, h, 0.1, 0, v.turretYaw - v.heading);
      if (v.alive || !pop) return top.premultiply(hull);
      const t = Math.min(b.time - v.diedAt, 1.5);
      const x = v.x + t * 2.3;
      const z = v.z + t * 2.1 * (v.z > 0 ? 1 : -1);
      return at(top, x, Math.max(groundY(x, z) + 0.35, v.y + h + 9 * t - 8.4 * t * t), z, t * 1.9, v.turretYaw + t * 2, t * 1.7);
    };

    [b.me, ...b.mates].forEach((v, i) => {
      body(v, 1.36);
      this.hulls.setMatrixAt(i, hull);
      crown(v, 1.68, v !== b.me);
      this.turrets.setMatrixAt(i, top);
      const recoil = v.alive ? Math.max(0, 1 - (b.time - v.firedAt) * 2.4) ** 2 * 0.62 : 0;
      this.guns.setMatrixAt(i, at(m4, 0, 0.5, recoil, v.alive ? v.pitch - v.tilt * Math.cos(v.turretYaw - v.heading) : -0.2).premultiply(top));
      for (const m of [this.hulls, this.turrets, this.guns]) paint(m, i, v);
    });
    const seen = { light: 0, car: 0, gun: 0 };
    for (const e of b.enemies) {
      const i = seen[e.kind]++;
      if (e.kind === 'gun') {
        // 진지의 포는 통째로 돌아간다
        this.field.setMatrixAt(i, e.alive ? at(m4, e.x, e.y, e.z, e.pitch, e.turretYaw) : at(m4, e.x, e.y - 0.1, e.z, -0.35, e.turretYaw + 0.5, 0.7));
        paint(this.field, i, e);
        continue;
      }
      body(e, e.kind === 'light' ? 1.16 : 0);
      const [h, t] = e.kind === 'light' ? [this.foeHulls, this.foeTurrets] : [this.cars, this.carTurrets];
      h.setMatrixAt(i, hull);
      t.setMatrixAt(i, crown(e, e.kind === 'light' ? 1.54 : 1.66, true));
      paint(h, i, e);
      paint(t, i, e);
    }
    this.shells.count = Math.min(SHELLS, b.rounds.length);
    b.rounds.slice(0, SHELLS).forEach((r, i) => this.shells.setMatrixAt(i, at(m4, r.x, r.y, r.z, Math.atan2(r.vy, Math.hypot(r.vx, r.vz)), Math.atan2(-r.vx, -r.vz))));
    for (const m of this.group.children as THREE.InstancedMesh[]) {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
    this.rolls.needsUpdate = true;
  }
}

/** 전투를 보는 카메라의 흔들림과 시야각. 자리는 규칙의 eye를 그대로 따른다. */
export class TankCamera {
  private fov = 68;
  private y = 0;
  private kick = 0;
  static readonly wide = 68;
  static readonly zoomed = (Math.atan(Math.tan((TankCamera.wide * Math.PI) / 360) / TANK.zoom) * 360) / Math.PI;

  fired(): void {
    this.kick = 1;
  }
  reset(): void {
    this.y = NaN;
    this.kick = 0;
    this.fov = TankCamera.wide;
  }
  /** 시야각을 돌려준다. shake: 흔들림 0..1 */
  pose(c: THREE.PerspectiveCamera, b: TankBattle, dt: number, shake: number, wall: number): number {
    const { eye } = b;
    // 울퉁불퉁한 땅이 화면을 떨게 하지 않도록 높이만 부드럽게 따라간다
    this.y = Number.isNaN(this.y) || b.zoomed ? eye.y : this.y + (eye.y - this.y) * damp(9, dt);
    this.kick = Math.max(0, this.kick - dt * 2.6);
    const back = dirFromAngles(b.yaw, 0);
    const jolt = this.kick ** 2 * (b.zoomed ? 0.12 : 0.5);
    const t = wall * 38;
    const k = this.fov / TankCamera.wide;
    c.position.set(eye.x - back.x * jolt + Math.sin(t * 0.9) * shake * 0.14, this.y + Math.sin(t * 1.2 + 1) * shake * 0.12, eye.z - back.z * jolt + Math.sin(t * 1.05 + 3) * shake * 0.14);
    c.rotation.set(b.look + this.kick ** 2 * 0.018 * k + Math.sin(t * 1.1) * shake * 0.03 * k, b.yaw + Math.sin(t * 0.83 + 2) * shake * 0.025 * k, Math.sin(t * 1.27 + 4) * shake * 0.03, 'YXZ');
    this.fov += ((b.zoomed ? TankCamera.zoomed : TankCamera.wide) - this.fov) * (dt ? damp(13, dt) : 0);
    return this.fov;
  }
}
