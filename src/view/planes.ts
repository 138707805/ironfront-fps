import * as THREE from 'three';
import { mulberry32, noise2 } from '../core/math';
import { GeoBuilder } from './build';
import { canvasTexture } from './textures';

/** 새 막들에 나오는 기체. 모두 가상의 저폴리 모양이고 기수가 -z다. */
export type Hull = 'fighter' | 'raider' | 'bomber' | 'transport';
type Station = readonly [at: number, a: number, b: number, offA?: number, offB?: number];
type Axis = 'x' | 'y' | 'z';

/** 축을 따라 놓은 타원 단면들을 매끈하게 잇는다. z축이면 a가 좌우·b가 위아래, x축(날개)이면 a가 앞뒤·b가 두께, y축(꼬리날개)이면 a가 앞뒤·b가 두께다. */
function loft(axis: Axis, stations: readonly Station[], seg: number): THREE.BufferGeometry {
  const put = (t: number, a: number, b: number): [number, number, number] => (axis === 'z' ? [a, b, t] : axis === 'x' ? [t, b, a] : [b, t, a]);
  const p: number[] = [];
  const idx: number[] = [];
  for (const [t, a, b, oa = 0, ob = 0] of stations) {
    for (let i = 0; i < seg; i++) {
      const k = (i / seg) * Math.PI * 2;
      p.push(...put(t, Math.cos(k) * a + oa, Math.sin(k) * b + ob));
    }
  }
  const n = stations.length;
  // 면이 밖을 보도록 감는 방향을 맞춘다
  const flip = (axis === 'z') === stations[n - 1]![0] > stations[0]![0];
  const tri = (a: number, b: number, c: number): void => void (flip ? idx.push(a, b, c) : idx.push(a, c, b));
  for (let s = 0; s < n - 1; s++) {
    for (let i = 0; i < seg; i++) {
      const [q, r] = [s * seg + i, s * seg + ((i + 1) % seg)];
      tri(q, r, q + seg);
      tri(r, r + seg, q + seg);
    }
  }
  for (const s of [0, n - 1]) {
    const [t, , , oa = 0, ob = 0] = stations[s]!;
    const c = p.length / 3;
    p.push(...put(t, oa, ob));
    for (let i = 0; i < seg; i++) {
      const [q, r] = [s * seg + i, s * seg + ((i + 1) % seg)];
      if (s) tri(q, r, c);
      else tri(r, q, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
const I = new THREE.Matrix4();

/** 바탕색 면에만 위장 얼룩과 밝은 배를 입힌다 */
function paint(g: THREE.BufferGeometry, base: number, dark: number, belly: number, scale: number): THREE.BufferGeometry {
  const [p, n, c] = ['position', 'normal', 'color'].map((k) => g.getAttribute(k) as THREE.BufferAttribute) as [THREE.BufferAttribute, THREE.BufferAttribute, THREE.BufferAttribute];
  const [b, d, u, q] = [base, dark, belly, 0].map((h) => new THREE.Color(h)) as [THREE.Color, THREE.Color, THREE.Color, THREE.Color];
  for (let i = 0; i < p.count; i++) {
    if (Math.abs(c.getX(i) - b.r) + Math.abs(c.getY(i) - b.g) + Math.abs(c.getZ(i) - b.b) > 0.02) continue;
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
    q.copy(n.getY(i) < -0.25 ? u : noise2(x * scale + 7, z * scale + y * 0.2 + 3) > 0.52 ? d : b);
    c.setXYZ(i, q.r, q.g, q.b);
  }
  return g;
}

/** 프로펠러 원반의 자리와 반지름 */
export const PROPS: Record<Hull, readonly (readonly [x: number, y: number, z: number, r: number])[]> = {
  fighter: [[0, 0, -4.2, 1.75]],
  raider: [[0, 0, -4.1, 1.7]],
  bomber: [[-10, 0.35, -5.1, 2], [-5.2, 0.15, -5.5, 2], [5.2, 0.15, -5.5, 2], [10, 0.35, -5.1, 2]],
  transport: [[-4.4, 0, -4.7, 2], [4.4, 0, -4.7, 2]],
};

function fighterGeo(foe: boolean): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const [P, D, G, T] = foe ? [0x6b5a45, 0x2b2724, 0x9fb0b2, 0xd8582c] : [0x5f7f9b, 0x2c3338, 0xa9cbdb, 0xf0ede2];
  const add = (axis: Axis, s: readonly Station[], c: number, seg = 10): void => void b.geo(loft(axis, s, seg), I, c, 1, true);
  // 동체: 굵은 엔진에서 가는 꼬리까지
  add('z', [[-3.7, 0.5, 0.52], [-3.2, 0.66, 0.68], [-1.4, 0.68, 0.74], [0.4, 0.6, 0.78, 0, 0.04], [2.4, 0.4, 0.56, 0, 0.1], [4.6, 0.14, 0.26, 0, 0.2]], P, 12);
  add('z', [[-4.5, 0.02, 0.02], [-4.25, 0.26, 0.26], [-3.95, 0.4, 0.4], [-3.68, 0.46, 0.46]], T, 12);
  if (foe) add('z', [[-3.72, 0.52, 0.54], [-3.1, 0.69, 0.71], [-2.8, 0.7, 0.72]], T, 12);
  // 날개: 끝으로 갈수록 좁고 살짝 들린다. 적기는 한 번 꺾였다.
  for (const s of [-1, 1]) {
    add('x', foe
      ? [[s * 0.3, 1.25, 0.16, -0.5, -0.3], [s * 1.9, 1.12, 0.14, -0.45, -0.62], [s * 4.2, 0.78, 0.09, -0.3, 0.05], [s * 5.1, 0.42, 0.05, -0.2, 0.2]]
      : [[s * 0.3, 1.3, 0.17, -0.6, -0.35], [s * 2.6, 1.12, 0.13, -0.5, -0.16], [s * 4.6, 0.8, 0.08, -0.36, 0.06], [s * 5.4, 0.4, 0.05, -0.26, 0.14]], P);
    add('x', [[s * 0.1, 0.62, 0.07, 4.1, 0.28], [s * 1.5, 0.46, 0.05, 4.2, 0.32], [s * 2, 0.24, 0.03, 4.3, 0.34]], P, 8);
    // 날개 끝 띠와 기총
    add('x', [[s * 3.5, foe ? 0.9 : 0.98, 0.115, -0.38, foe ? -0.17 : -0.05], [s * 4, foe ? 0.82 : 0.91, 0.105, -0.34, foe ? -0.02 : 0]], T, 8);
    b.tube(s * 2.6, foe ? -0.42 : -0.18, -1.9, 0.05, 0.9, D, 6);
    b.b(s * 0.62, -0.3, -2.7, 0.14, 0.14, 1, D);
  }
  add('y', [[0.3, 0.62, 0.07, 4.05], [1.2, 0.46, 0.05, 4.25], [1.75, 0.22, 0.03, 4.4]], foe ? T : P, 8);
  // 조종석 덮개
  if (foe) {
    add('z', [[-1.05, 0.05, 0.05, 0, 0.6], [-0.6, 0.34, 0.36, 0, 0.72], [0.5, 0.34, 0.38, 0, 0.72], [1.6, 0.16, 0.16, 0, 0.62]], G, 8);
    for (const z of [-0.55, 0, 0.5]) b.b(0, 1.08, z, 0.5, 0.04, 0.05, D);
  } else {
    add('z', [[-0.95, 0.05, 0.05, 0, 0.62], [-0.4, 0.36, 0.42, 0, 0.74], [0.4, 0.36, 0.44, 0, 0.74], [1.3, 0.05, 0.08, 0, 0.72]], G, 10);
    b.b(0, 1.17, -0.3, 0.06, 0.05, 0.9, D).b(0, 0.95, -0.42, 0.66, 0.05, 0.05, D);
  }
  add('z', [[0.4, 0.2, 0.24, 0, -0.62], [1.6, 0.26, 0.24, 0, -0.52], [2.2, 0.1, 0.1, 0, -0.4]], D, 8);
  return paint(b.build(), P, foe ? 0x4a4436 : 0x47627b, foe ? 0x9a9384 : 0xb9c9d3, 0.5);
}

/** 네 발 폭격기. 등 위의 회전 터렛 자리는 비워 둔다. */
function bomberGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const [P, D, G, S, L] = [0x59705c, 0x2b3032, 0x9fc0cc, 0x7d8480, 0x3f79ad];
  const add = (axis: Axis, s: readonly Station[], c: number, seg = 14): void => void b.geo(loft(axis, s, seg), I, c, 1, true);
  add('z', [[-9.6, 1.1, 1.05, 0, -0.1], [-8, 1.36, 1.38, 0, 0], [-3, 1.46, 1.52], [3, 1.44, 1.5], [7, 1.05, 1.22, 0, 0.16], [11, 0.55, 0.72, 0, 0.42], [13.4, 0.42, 0.5, 0, 0.5]], P, 18);
  // 유리 코와 창살, 조종석, 꼬리 총좌
  add('z', [[-11.4, 0.08, 0.08, 0, -0.2], [-11, 0.62, 0.6, 0, -0.18], [-10.3, 0.95, 0.92, 0, -0.14], [-9.58, 1.08, 1.03, 0, -0.1]], G, 14);
  for (let i = 0; i < 6; i++) b.b(Math.cos((i / 6) * 6.28) * 0.92, Math.sin((i / 6) * 6.28) * 0.9 - 0.14, -10.35, 0.06, 0.06, 1.2, D, Math.sin((i / 6) * 6.28) * 0.35, -Math.cos((i / 6) * 6.28) * 0.35);
  add('z', [[-7.6, 0.4, 0.1, 0, 1.3], [-6.9, 0.95, 0.62, 0, 1.36], [-5.2, 0.98, 0.72, 0, 1.4], [-4.2, 0.4, 0.2, 0, 1.4]], G, 10);
  for (const z of [-6.9, -6.05, -5.2]) b.b(0, 2.06, z, 1.4, 0.08, 0.08, D);
  b.b(0, 2.1, -6, 0.08, 0.08, 1.9, D);
  add('z', [[13.3, 0.5, 0.56, 0, 0.5], [14.1, 0.5, 0.52, 0, 0.5], [14.7, 0.16, 0.18, 0, 0.46]], G, 10);
  for (const s of [-0.16, 0.16]) b.tube(s, 0.44, 15.1, 0.05, 1.2, D, 6);
  for (const s of [-1, 1]) {
    // 주날개: 뒤로 살짝 젖혀 끝이 들린다
    add('x', [[s * 0.8, 2.7, 0.44, -1.5, -0.3], [s * 5.2, 2.35, 0.36, -1.5, -0.05], [s * 11, 1.75, 0.22, -1.2, 0.4], [s * 15.4, 1.1, 0.12, -0.8, 0.8], [s * 16.2, 0.5, 0.06, -0.6, 0.88]], P, 12);
    add('x', [[s * 12.4, 1.6, 0.21, -1.08, 0.52], [s * 13.6, 1.42, 0.18, -0.98, 0.63]], L, 12);
    b.b(s * 8.4, 0.24, 0.62, 5.4, 0.05, 0.08, D).b(s * 13.4, 0.72, 0.22, 3, 0.05, 0.08, D);
    // 엔진
    for (const [x, y, z] of [[5.2, 0.15, -3.6], [10, 0.35, -3.2]] as const) {
      add('z', [[z - 1.6, 0.52, 0.52, s * x, y], [z - 1.35, 0.8, 0.8, s * x, y], [z - 0.2, 0.82, 0.84, s * x, y], [z + 2.6, 0.5, 0.52, s * x, y - 0.05], [z + 4, 0.1, 0.12, s * x, y - 0.1]], P, 14);
      add('z', [[z - 1.62, 0.7, 0.7, s * x, y], [z - 1.36, 0.83, 0.83, s * x, y], [z - 1.2, 0.84, 0.84, s * x, y]], S, 14);
      add('z', [[z - 2.2, 0.03, 0.03, s * x, y], [z - 1.9, 0.24, 0.24, s * x, y], [z - 1.55, 0.3, 0.3, s * x, y]], D, 10);
      b.b(s * (x + 0.7), y - 0.42, z + 0.6, 0.16, 0.16, 1.6, 0x6a4a36);
    }
    // 두 장의 꼬리날개
    add('x', [[s * 0.2, 1.25, 0.16, 11.9, 0.7], [s * 5, 0.95, 0.1, 12, 0.86]], P, 10);
    add('y', [[-0.7, 0.7, 0.08, 12.2, s * 5], [0.9, 1.3, 0.12, 12, s * 5], [2.6, 1, 0.09, 12.2, s * 5], [3.4, 0.4, 0.05, 12.4, s * 5]], P, 10);
    add('y', [[1.5, 1.24, 0.125, 12.05, s * 5], [2.2, 1.1, 0.11, 12.13, s * 5]], L, 10);
    b.b(s * 1.4, 0.35, 5.4, 0.1, 0.8, 1.3, D).tube(s * 2.1, 0.35, 5.2, 0.05, 1.5, D, 6);
  }
  // 등줄기의 이음매와 터렛 받침, 안테나
  for (const z of [-3, -1, 1, 6]) b.geo(new THREE.TorusGeometry(z > 5 ? 1.2 : 1.49, 0.02, 4, 22), new THREE.Matrix4().makeScale(1, 1.02, 1).setPosition(0, z > 5 ? 0.12 : 0, z), 0x46594a);
  b.cyl({ x: 0, y: 1.6, z: 3.4, r0: 1.02, r1: 1.16, h: 0.34, c: D, seg: 20 }, 1, true);
  b.b(0, 2.05, -2.6, 0.06, 0.9, 0.12, D).b(0, 1.55, 0.2, 0.5, 0.1, 0.7, G);
  return paint(b.build(), P, 0x45584a, 0x98a49c, 0.16);
}

/** 두 발 수송기. 왼쪽(-x) 뒤에 낙하 문이 있다. */
function transportGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const [P, D, G, S] = [0x5d6a70, 0x2b3032, 0x8fb2c4, 0x7d8480];
  const add = (axis: Axis, s: readonly Station[], c: number, seg = 12): void => void b.geo(loft(axis, s, seg), I, c, 1, true);
  add('z', [[-8.6, 0.12, 0.12, 0, -0.3], [-8, 0.8, 0.8, 0, -0.2], [-6.4, 1.3, 1.36], [3, 1.34, 1.42], [7.5, 0.7, 0.95, 0, 0.3], [10.4, 0.16, 0.3, 0, 0.7]], P);
  add('z', [[-7.6, 0.3, 0.1, 0, 0.6], [-6.8, 0.92, 0.52, 0, 0.86], [-5.6, 0.7, 0.42, 0, 1.05]], G, 8);
  for (const s of [-1, 1]) {
    add('x', [[s * 0.8, 2.1, 0.36, -1.2, -0.5], [s * 4.6, 1.9, 0.28, -1.2, -0.36], [s * 11, 1.1, 0.13, -0.6, 0.3], [s * 14, 0.4, 0.06, -0.2, 0.56]], P, 10);
    add('z', [[-4.5, 0.6, 0.6, s * 4.4, -0.1], [-4.2, 0.82, 0.82, s * 4.4, -0.1], [-2, 0.74, 0.74, s * 4.4, -0.15], [0.8, 0.12, 0.14, s * 4.4, -0.2]], S, 12);
    add('x', [[s * 0.1, 1.1, 0.1, 9, 0.8], [s * 4.4, 0.6, 0.06, 9.2, 0.9]], P, 8);
  }
  add('y', [[0.7, 1.5, 0.1, 8.7], [2.4, 1, 0.08, 9.2], [3.6, 0.5, 0.04, 9.6]], P, 8);
  b.b(-1.3, 0, 3.4, 0.16, 1.7, 1.2, 0x191d20);
  for (let i = 0; i < 5; i++) for (const s of [-1, 1]) b.b(s * 1.32, 0.35, -4 + i * 1.3, 0.06, 0.34, 0.4, D);
  return paint(b.build(), P, 0x4a565b, 0x8c979b, 0.2);
}
const GEO: Record<Hull, () => THREE.BufferGeometry> = { fighter: () => fighterGeo(false), raider: () => fighterGeo(true), bomber: bomberGeo, transport: transportGeo };

const m4 = new THREE.Matrix4();
const local = new THREE.Matrix4();
const pos = new THREE.Vector3();
const quat = new THREE.Quaternion();
const euler = new THREE.Euler(0, 0, 0, 'YXZ');
const size = new THREE.Vector3();

/** 회전하는 프로펠러: 번진 날 세 줄이 비치는 원반. 한 화면의 모든 기체가 하나를 나눠 쓴다. */
export class Discs {
  readonly mesh: THREE.InstancedMesh;
  constructor(max: number) {
    const map = canvasTexture(128, 128, (c) => {
      const g = c.createRadialGradient(64, 64, 6, 64, 64, 63);
      g.addColorStop(0, 'rgba(40,44,46,.55)');
      g.addColorStop(0.3, 'rgba(40,44,46,.16)');
      g.addColorStop(0.9, 'rgba(60,64,66,.2)');
      g.addColorStop(0.94, 'rgba(236,196,92,.42)');
      g.addColorStop(1, 'rgba(236,196,92,0)');
      c.fillStyle = g;
      c.fillRect(0, 0, 128, 128);
      c.translate(64, 64);
      for (let i = 0; i < 3; i++) {
        c.rotate((Math.PI * 2) / 3);
        for (let k = 0; k < 7; k++) {
          c.fillStyle = `rgba(24,27,29,${0.22 - k * 0.028})`;
          c.beginPath();
          c.moveTo(0, 0);
          c.arc(0, 0, 60, k * 0.09, k * 0.09 + 0.12);
          c.fill();
        }
      }
    });
    this.mesh = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 20), new THREE.MeshBasicMaterial({ map, transparent: true, side: THREE.DoubleSide, depthWrite: false }), max);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
  }
  begin(): void {
    this.mesh.count = 0;
  }
  add(hull: THREE.Matrix4, kind: Hull, spin: number): void {
    for (const [x, y, z, r] of PROPS[kind]) {
      if (this.mesh.count >= this.mesh.instanceMatrix.count) return;
      local.makeRotationZ(spin + x).scale(size.setScalar(r)).setPosition(x, y, z);
      this.mesh.setMatrixAt(this.mesh.count++, m4.multiplyMatrices(hull, local));
    }
  }
  end(): void {
    this.mesh.visible = this.mesh.count > 0;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

export interface Pose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch?: number;
  /** 왼쪽으로 기울면 + */
  bank?: number;
}
/** 같은 기체 여럿을 한 번에 그린다 */
export class Fleet {
  readonly mesh: THREE.InstancedMesh;
  private readonly at = new THREE.Matrix4();

  constructor(private readonly kind: Hull, max: number, private readonly discs: Discs, surface?: (m: THREE.Material) => void) {
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true, emissive: 0x0c0e11 });
    surface?.(mat);
    this.mesh = new THREE.InstancedMesh(GEO[kind](), mat, max);
    this.mesh.frustumCulled = false;
  }
  begin(): void {
    this.mesh.count = 0;
  }
  /** spin: 프로펠러의 각도. 멈춘 기체면 null. */
  put({ x, y, z, yaw, pitch = 0, bank = 0 }: Pose, spin: number | null, scale = 1): void {
    if (this.mesh.count >= this.mesh.instanceMatrix.count) return;
    this.at.compose(pos.set(x, y, z), quat.setFromEuler(euler.set(pitch, yaw, bank)), size.setScalar(scale));
    this.mesh.setMatrixAt(this.mesh.count++, this.at);
    if (spin !== null) this.discs.add(this.at, this.kind, spin);
  }
  end(): void {
    this.mesh.visible = this.mesh.count > 0;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

/** 날아가는 탄: 꼬리를 끄는 빛줄기 */
export class Shots {
  readonly mesh: THREE.InstancedMesh;
  constructor(max: number, private readonly length: number, color = 0xffc766) {
    this.mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.13, 0.13, 1), new THREE.MeshBasicMaterial({ color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false }), max);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
  }
  /** near: 총구를 막 떠난 탄이 화면을 가리지 않게 줄이는 거리 */
  update(list: readonly { x: number; y: number; z: number; vx: number; vy: number; vz: number }[], from: { x: number; y: number; z: number }, lift = 0): void {
    const n = Math.min(list.length, this.mesh.instanceMatrix.count);
    for (let i = 0; i < n; i++) {
      const s = list[i]!;
      const d = Math.hypot(s.x - from.x, s.y - from.y, s.z - from.z);
      quat.setFromEuler(euler.set(Math.atan2(s.vy, Math.hypot(s.vx, s.vz)), Math.atan2(-s.vx, -s.vz), 0));
      const w = 1 + d / 130;
      this.mesh.setMatrixAt(i, m4.compose(pos.set(s.x, s.y + lift, s.z), quat, size.set(w, w, Math.min(this.length, d * 0.8 + 0.5))));
    }
    this.mesh.count = n;
    this.mesh.visible = n > 0;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

/** 낙하산: 열두 폭 천과 줄. 원점은 매달린 병사의 발밑이다. */
export const CHUTE = { r: 3.2, rim: 6.1, top: 7.9 } as const;
export function chuteGeo(lines = true): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const G = 12;
  const rows = [0, 0.3, 0.58, 0.8, 0.94, 1];
  const { r, rim, top } = CHUTE;
  // 폭마다 가운데가 부풀고 이음매가 파인다
  const at = (k: number, i: number): THREE.Vector3 => {
    const a = (i / (G * 2)) * Math.PI * 2;
    const w = Math.sin((k * Math.PI) / 2) * r * (i % 2 ? 1.05 : 0.95);
    return new THREE.Vector3(Math.cos(a) * w, rim + (top - rim) * Math.cos((k * Math.PI) / 2) + (i % 2 && k === 1 ? 0.22 : 0), Math.sin(a) * w);
  };
  for (let g = 0; g < G * 2; g++) {
    const p: number[] = [];
    const ix: number[] = [];
    rows.forEach((k) => p.push(...at(k, g).toArray(), ...at(k, g + 1).toArray()));
    for (let s = 0; s < rows.length - 1; s++) ix.push(s * 2, s * 2 + 1, s * 2 + 2, s * 2 + 1, s * 2 + 3, s * 2 + 2);
    const q = new THREE.BufferGeometry();
    q.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    q.setIndex(ix);
    q.computeVertexNormals();
    b.geo(q, I, g % 4 < 2 ? 0xffffff : 0xdadada, 1, true);
  }
  if (lines) {
    for (let i = 0; i < G; i++) {
      const e = at(1, i * 2);
      const s = i < G / 4 || i >= (G * 3) / 4 ? 0.2 : -0.2;
      b.limb(s, 1.5, 0, e.x, e.y, e.z, 0.012, 0.012, 0x6d6a62, 3, 0);
    }
  }
  return b.build();
}
/** 멀리 매달린 병사: 두 팔을 들고 다리를 모은 실루엣. 원점은 발밑. */
export function dollGeo(cloth: number, gear: number): THREE.BufferGeometry {
  const b = new GeoBuilder();
  b.ball(0, 1.62, 0, 0.17, gear, 8).b(0, 1.2, 0, 0.42, 0.56, 0.26, cloth).b(0, 1.2, 0.22, 0.36, 0.46, 0.2, gear).b(0, 0.86, 0, 0.36, 0.2, 0.24, gear);
  for (const s of [-1, 1]) b.limb(s * 0.24, 1.42, 0, s * 0.24, 1.86, -0.06, 0.07, 0.05, cloth, 5).limb(s * 0.11, 0.82, 0, s * 0.12, 0.42, -0.16, 0.1, 0.08, cloth, 5).limb(s * 0.12, 0.42, -0.16, s * 0.1, 0.04, 0.02, 0.08, 0.07, gear, 5);
  return b.build();
}
/** 여러 낙하산을 한 번에 그린다 */
export class Chutes {
  readonly mesh: THREE.InstancedMesh;
  private readonly tint = new THREE.Color();
  constructor(max: number) {
    this.mesh = new THREE.InstancedMesh(chuteGeo(), new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, emissive: 0x14161a }), max);
    this.mesh.frustumCulled = false;
    for (let i = 0; i < max; i++) this.mesh.setColorAt(i, this.tint.setHex(0xffffff));
  }
  begin(): void {
    this.mesh.count = 0;
  }
  /** open: 펴진 정도 0..1, flat: 주저앉은 정도 0..1 */
  put(x: number, y: number, z: number, yaw: number, lean: { x: number; z: number }, open: number, flat: number, color: number): void {
    const i = this.mesh.count;
    if (i >= this.mesh.instanceMatrix.count) return;
    const w = 0.22 + 0.78 * open;
    m4.compose(pos.set(x, y, z), quat.setFromEuler(euler.set(lean.x, yaw, lean.z)), size.set(w * (1 + flat * 0.1), (0.62 + 0.38 * open) * (1 - flat * 0.95), w * (1 - flat * 0.25)));
    this.mesh.setMatrixAt(i, m4);
    this.mesh.setColorAt(i, this.tint.setHex(color));
    this.mesh.count++;
  }
  end(): void {
    this.mesh.visible = this.mesh.count > 0;
    this.mesh.instanceMatrix.needsUpdate = this.mesh.instanceColor!.needsUpdate = true;
  }
}
/** 낙하산 천의 빛깔: 번호마다 정해진다 */
export const clothOf = (id: number, foe: boolean): number => {
  const k = mulberry32(id * 7 + (foe ? 1 : 2))();
  return foe ? (k < 0.4 ? 0xc9bfa2 : k < 0.75 ? 0x9b8f6c : 0xb8a58a) : k < 0.5 ? 0xb9c8d6 : 0x8fa7bb;
};
