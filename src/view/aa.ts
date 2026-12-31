import * as THREE from 'three';
import { AA, PLANES, type AntiAir, type PlaneKind } from '../core/aa';
import { TRACE_FAR, traceWidth } from '../core/aafar';
import { AA_KINDS, AA_POSTS, AA_SEAT, mouthOfPost, type AaNo, type AaRound } from '../core/aaplayer';
import { clamp } from '../core/math';
import { GeoBuilder } from './build';

const m4 = new THREE.Matrix4();
const pos = new THREE.Vector3();
const dir = new THREE.Vector3();
const up = new THREE.Vector3();
const side = new THREE.Vector3();
const quat = new THREE.Quaternion();
const euler = new THREE.Euler(0, 0, 0, 'YXZ');
const one = new THREE.Vector3(1, 1, 1);
const UP = new THREE.Vector3(0, 1, 0);
const KINDS = Object.keys(PLANES) as PlaneKind[];
/** 한 종류의 최대 수. 디버그로 더 띄워도 넘치지 않게 여유를 둔다. */
const PER_KIND = 12;
const SHOTS = 48;
const BOMBS = 8;

/** 둘레의 모래주머니, 회전 받침, 탄약함. 원점은 진지 바닥 가운데. */
export function pitGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(true);
  const [SAND, SAND2, D, H] = [0xb39a6c, 0x9d855a, 0x3a4045, 0x5c6a58];
  for (let row = 0; row < 3; row++) {
    const n = 22 - row;
    for (let i = 0; i < n; i++) {
      const a = ((i + (row % 2) * 0.5) / n) * Math.PI * 2;
      // 돌파구 쪽(동쪽)은 드나드는 문으로 비워 둔다
      if (Math.abs(Math.atan2(Math.sin(a), Math.cos(a))) < 0.32) continue;
      const r = 3.5 - row * 0.09;
      b.b(Math.cos(a) * r, 0.16 + row * 0.29, Math.sin(a) * r, 0.98, 0.3, 0.52, (i + row) % 3 ? SAND : SAND2, 0, -a + Math.PI / 2 + Math.sin(i * 5) * 0.08);
    }
  }
  b.cyl({ x: 0, y: 0.1, z: 0, r0: 1.7, r1: 1.8, h: 0.2, c: 0x6d6a62, seg: 16 }).cyl({ x: 0, y: 0.62, z: 0, r0: 0.42, r1: 0.62, h: 0.9, c: D, seg: 12 });
  // 십자 받침다리
  for (let i = 0; i < 4; i++) b.b(Math.cos((i * Math.PI) / 2 + 0.78) * 1.05, 0.3, Math.sin((i * Math.PI) / 2 + 0.78) * 1.05, 1.5, 0.16, 0.24, H, 0, -(i * Math.PI) / 2 - 0.78);
  // 쌓아 둔 탄약함
  for (const [x, y, z, r] of [[1.9, 0.42, 1.9, 0.5], [2.1, 0.42, 1.2, 0.9], [2, 0.86, 1.6, 0.6], [1.2, 0.42, -2.5, 0.2], [1.9, 0.42, -2.1, 1]] as const) {
    b.b(x, y - 0.18, z, 0.78, 0.4, 0.42, H, 0, r).b(x, y + 0.04, z, 0.8, 0.05, 0.44, 0xd8a53a, 0, r);
  }
  return b.build();
}
/** 좌석과 방열판이 달린 회전부. 원점은 진지 바닥, 총구 쪽이 -z. 상하각과 함께 움직이지 않는다. */
export function yoke(b = new GeoBuilder()): GeoBuilder {
  const [D, H, T] = [0x33393d, 0x5c6a58, 0x7d8b76];
  b.cyl({ x: 0, y: 1.14, z: 0, r0: 0.66, r1: 0.7, h: 0.18, c: D, seg: 14 });
  for (const s of [-1, 1]) b.b(s * 0.86, 1.6, -0.35, 0.14, 1, 0.7, H).b(s * 0.5, 1.2, -0.3, 0.8, 0.14, 0.6, D).b(s * 1.12, 1.62, -0.2, 0.42, 0.5, 0.62, T).b(s * 1.12, 1.9, -0.2, 0.46, 0.06, 0.66, D);
  // 좌석과 등받이, 발판
  b.b(0, 1.32, 0.86, 0.62, 0.12, 0.6, 0x4a3b2c).b(0, 1.72, 1.18, 0.6, 0.72, 0.1, 0x4a3b2c, -0.12).b(0, 1.2, 0.5, 0.2, 0.12, 1.2, D).b(0, 0.8, 0.1, 0.9, 0.06, 0.34, D);
  return b;
}
/** 총열 하나. 원점은 상하 회전축(눈높이), 총구 쪽이 -z. 방열판·탄약함·앞가늠쇠까지 붙는다. */
export function barrelGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(false, 0.3);
  const [D, S, H] = [0x23282b, 0x4a5257, 0x5c6a58];
  b.b(0, -0.56, -0.62, 0.22, 0.26, 0.92, S).b(0, -0.42, -0.6, 0.12, 0.05, 0.7, D).b(0, -0.56, -0.06, 0.14, 0.16, 0.22, D);
  b.tube(0, -0.56, -2.1, 0.042, 2.2, D, 8);
  // 방열 덮개
  for (let i = 0; i < 9; i++) b.tube(0, -0.56, -1.2 - i * 0.115, 0.082, 0.062, i % 2 ? S : 0x5b646a, 10);
  b.tube(0, -0.56, -3.2, 0.075, 0.24, S, 8, 0.055);
  b.b(0, -0.7, -0.62, 0.3, 0.1, 0.5, H);
  return b.build();
}

/** 공격기. 기수가 -z. 단발기는 뾰족한 코와 유리 덮개, 중폭격기는 굵은 동체와 엔진 둘, 급강하기는 꺾인 날개다. */
function planeGeo(kind: PlaneKind): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const [P, Q, R, G] = [{ raider: 0x5a5f58, heavy: 0x4b4f55, diver: 0x5d5148 }[kind], 0x34383a, 0xc9402c, 0x8fb2c4];
  if (kind === 'heavy') {
    b.tube(0, 0, -0.6, 0.95, 9.6, P, 8, 0.8).tube(0, 0.1, 6, 0.42, 4, P, 8, 0.85).tube(0, 0, -5.9, 0.42, 1.2, G, 8, 0.9);
    b.b(0, -0.1, -0.6, 15.4, 0.22, 2.4, P).b(0, 0, -0.5, 15.5, 0.24, 0.5, Q);
    for (const s of [-1, 1]) b.tube(s * 3, -0.1, -1.6, 0.56, 3.2, Q, 8).b(s * 5.8, 0.04, -0.6, 1.5, 0.26, 2, R).b(s * 2.1, 1.05, 7.4, 0.14, 1.8, 1.4, P);
    b.b(0, 0.3, 7.4, 4.8, 0.14, 1.4, P).b(0, 1.02, -3, 1, 0.55, 1.8, G);
  } else {
    b.tube(0, 0, -0.6, 0.62, 5.2, P, 8, 0.72).tube(0, 0.08, 3.4, 0.22, 3, P, 8, 0.6).tube(0, 0, -3.5, 0.34, 0.8, R, 8, 0.6);
    b.b(0, 0.74, -0.2, 0.62, 0.5, 1.7, G).b(0, 0.9, 4.3, 0.12, 1.5, 1.1, P).b(0, 0.3, 4.4, 3.4, 0.1, 0.9, P);
    if (kind === 'diver') {
      // 아래로 꺾였다 올라가는 날개와 고정 바퀴, 배에 매단 폭탄
      for (const s of [-1, 1]) b.b(s * 1.4, -0.42, -0.7, 2.1, 0.16, 1.9, P, 0, 0, -s * 0.36).b(s * 3.9, -0.3, -0.5, 3.4, 0.14, 1.6, P, 0, 0, s * 0.3).b(s * 4.3, -0.1, -0.5, 1.1, 0.17, 1.4, R, 0, 0, s * 0.3).b(s * 2.2, -1.35, -0.9, 0.34, 1.2, 0.9, Q);
      b.tube(0, -1, -0.5, 0.3, 1.9, Q, 8);
    } else for (const s of [-1, 1]) b.b(s * 2.9, -0.1, -0.6 + 0.25, 5.4, 0.14, 1.7, P, 0, -s * 0.16).b(s * 4.1, -0.09, -0.4, 1.2, 0.17, 1.5, R, 0, -s * 0.16);
  }
  return b.build();
}
/** 프로펠러가 도는 자리 [좌우, 앞뒤]. 급강하기와 습격기는 하나, 중폭격기는 둘. */
const PROPS: Record<PlaneKind, readonly (readonly [number, number])[]> = { raider: [[0, -3.95]], diver: [[0, -3.95]], heavy: [[-3, -3.35], [3, -3.35]] };
const PROP_R: Record<PlaneKind, number> = { raider: 1.5, diver: 1.6, heavy: 1.7 };

/** 대공포 진지와 하늘의 공격기 편대. 종류마다 한 번에 그린다. */
export class AaView {
  readonly group = new THREE.Group();
  private readonly yoke: THREE.Mesh;
  private readonly guns: THREE.InstancedMesh;
  private readonly kick = [0, 0];
  private readonly planes: Record<PlaneKind, THREE.InstancedMesh>;
  private readonly props: THREE.InstancedMesh;
  private readonly shots: THREE.InstancedMesh;
  private readonly bombs: THREE.InstancedMesh;
  private readonly marks: THREE.InstancedMesh;
  private readonly sky = new THREE.Group();

  constructor() {
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    // 안개에 묻히지 않고 하늘을 배경으로 실루엣이 남게 한다
    const air = new THREE.MeshLambertMaterial({ vertexColors: true, fog: false, emissive: 0x0c0d10 });
    const inst = (g: THREE.BufferGeometry, m: THREE.Material, n: number, to: THREE.Object3D): THREE.InstancedMesh => {
      const i = new THREE.InstancedMesh(g, m, n);
      i.frustumCulled = false;
      to.add(i);
      return i;
    };
    const pit = new THREE.Mesh(pitGeo(), mat);
    pit.castShadow = pit.receiveShadow = true;
    this.yoke = new THREE.Mesh(yoke().build(), mat);
    const post = new THREE.Group();
    post.position.set(AA.post.x, AA.post.y, AA.post.z);
    post.add(pit, this.yoke);
    this.guns = inst(barrelGeo(), mat, 2, this.group);
    this.planes = Object.fromEntries(KINDS.map((k) => [k, inst(planeGeo(k), air, PER_KIND, this.sky)])) as Record<PlaneKind, THREE.InstancedMesh>;
    this.props = inst(new THREE.CircleGeometry(1, 14), new THREE.MeshBasicMaterial({ color: 0x23262a, transparent: true, opacity: 0.32, side: THREE.DoubleSide, depthWrite: false, fog: false }), PER_KIND * 2, this.sky);
    const glow = { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false } as const;
    this.shots = inst(new THREE.BoxGeometry(0.13, 0.13, 6), new THREE.MeshBasicMaterial({ color: 0xffc766, ...glow }), SHOTS, this.sky);
    this.bombs = inst(new GeoBuilder().tube(0, 0, 0, 0.34, 1.7, 0x24282b, 8).b(0, 0, 0.95, 0.9, 0.08, 0.5, 0x3a3f43).b(0, 0, 0.95, 0.08, 0.9, 0.5, 0x3a3f43).build(), air, BOMBS, this.sky);
    this.marks = inst(new THREE.RingGeometry(0.82, 1, 36).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xff3a22, ...glow }), BOMBS, this.sky);
    this.group.add(post, this.sky);
    this.group.visible = false;
  }

  fired(s: 1 | -1): void {
    this.kick[s > 0 ? 1 : 0] = 1;
  }
  /** 총구의 월드 좌표 */
  muzzle(s: 1 | -1, out: THREE.Vector3): THREE.Vector3 {
    this.guns.getMatrixAt(s > 0 ? 1 : 0, m4);
    return out.set(0, -0.56, -3.35).applyMatrix4(m4);
  }

  update(dt: number, aa: AntiAir | null, shown: boolean, time: number): void {
    this.group.visible = shown;
    if (!shown) return;
    const yaw = aa?.yaw ?? AA.facing;
    const pitch = aa?.pitch ?? 0.35;
    this.yoke.rotation.y = yaw;
    quat.setFromEuler(euler.set(pitch, yaw, 0));
    [-1, 1].forEach((s, i) => {
      const k = (this.kick[i] = Math.max(0, this.kick[i]! - dt * 13));
      pos.set(s * AA.barrel, 0, k * 0.2).applyQuaternion(quat);
      this.guns.setMatrixAt(i, m4.compose(pos.add(dir.set(AA.post.x, AA.post.y + AA.seat, AA.post.z)), quat, one));
    });
    this.guns.instanceMatrix.needsUpdate = true;
    this.sky.visible = !!aa;
    if (aa) this.fly(aa, time);
  }

  private fly(aa: AntiAir, time: number): void {
    const n: Record<PlaneKind, number> = { raider: 0, heavy: 0, diver: 0 };
    let prop = 0;
    for (const p of aa.planes) {
      if (p.state === 'gone' || n[p.kind] >= PER_KIND) continue;
      dir.set(p.vx, p.vy, p.vz).normalize();
      // 도는 쪽으로 기울고, 떨어질 때는 몸통째 돈다
      const want = Math.atan2(p.vx * (p.tz - p.z) - p.vz * (p.tx - p.x), p.vx * (p.tx - p.x) + p.vz * (p.tz - p.z));
      const roll = p.state === 'falling' ? time * 5 + p.id : p.state === 'dive' ? 0 : clamp(-want, -0.7, 0.7);
      side.crossVectors(dir, UP).normalize();
      up.crossVectors(side, dir);
      m4.makeBasis(side, up, pos.copy(dir).negate());
      quat.setFromRotationMatrix(m4).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), roll));
      m4.compose(pos.set(p.x, p.y, p.z), quat, one);
      this.planes[p.kind].setMatrixAt(n[p.kind]++, m4);
      const body = m4.clone();
      for (const [x, z] of PROPS[p.kind]) this.props.setMatrixAt(prop++, body.clone().multiply(m4.makeScale(PROP_R[p.kind], PROP_R[p.kind], 1).setPosition(x, x ? -0.1 : 0, z)));
    }
    for (const k of KINDS) this.planes[k].count = n[k];
    this.props.count = prop;
    this.shots.count = Math.min(SHOTS, aa.shots.length);
    aa.shots.slice(-SHOTS).forEach((s, i) => {
      quat.setFromUnitVectors(side.set(0, 0, 1), dir.set(s.vx, s.vy, s.vz).normalize());
      this.shots.setMatrixAt(i, m4.compose(pos.set(s.x, s.y, s.z), quat, one));
    });
    this.bombs.count = Math.min(BOMBS, aa.bombs.length);
    aa.bombs.slice(0, BOMBS).forEach((b, i) => {
      quat.setFromUnitVectors(side.set(0, 0, -1), dir.set(b.x1 - b.from.x, -b.from.y * 1.4, b.z1 - b.from.z).normalize());
      this.bombs.setMatrixAt(i, m4.compose(pos.set(b.x, b.y, b.z), quat, one));
    });
    // 폭격이 노리는 자리: 급강하가 시작되면 뜨고, 폭탄이 닿을 때까지 조여든다
    const spots = [
      ...aa.planes.filter((p) => p.state === 'dive').map((p) => ({ x: p.mark.x, z: p.mark.z, r: 5.4 + Math.sin(time * 9) * 0.5 })),
      ...aa.bombs.map((b) => ({ x: b.x1, z: b.z1, r: 1.6 + b.left * 3 })),
    ].slice(0, BOMBS);
    this.marks.count = spots.length;
    spots.forEach((s, i) => this.marks.setMatrixAt(i, m4.makeScale(s.r, 1, s.r).setPosition(s.x, 0.14, s.z)));
    for (const m of [...KINDS.map((k) => this.planes[k]), this.props, this.shots, this.bombs, this.marks]) {
      m.visible = m.count > 0;
      m.instanceMatrix.needsUpdate = true;
    }
  }
}

const TRACES = 64;
const ahead = new THREE.Vector3(0, 0, 1);
const paint = new THREE.Color();
const tail = new THREE.Vector3();
/**
 * 플레이어 포의 예광탄. 날아가는 탄의 실제 자리에 밝은 심과 바깥 광채를 겹쳐 그린다.
 * 멀어질수록 굵혀서 1km 밖에서도 줄기가 끊기지 않는다. 드로우콜은 둘이고, 탄이 없으면 내지 않는다.
 */
export class Tracers {
  readonly group = new THREE.Group();
  private readonly core: THREE.InstancedMesh;
  private readonly glow: THREE.InstancedMesh;

  constructor() {
    // 꼬리로 갈수록 가늘어지는 줄기. 머리가 +z다.
    const geo = new THREE.CylinderGeometry(0.5, 0.12, 1, 6, 1).rotateX(Math.PI / 2).translate(0, 0, -0.5);
    // 노을 진 하늘은 밝아서 더하기 합성이면 묻힌다. 심도 광채도 제 색으로 덮어 그린다.
    const make = (opacity: number): THREE.InstancedMesh => {
      const m = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ transparent: true, opacity, depthWrite: false, toneMapped: false, fog: false }), TRACES);
      m.frustumCulled = false;
      m.count = 0;
      m.visible = false;
      m.renderOrder = 5;
      this.group.add(m);
      return m;
    };
    [this.glow, this.core] = [make(0.5), make(1)];
  }
  update(rounds: readonly AaRound[], eye: THREE.Vector3): void {
    let n = 0;
    for (const r of rounds) {
      if (n >= TRACES) break;
      const t = TRACE_FAR[r.kind];
      // 쏜 포의 총구에서 뻗는다. 내리거나 다른 포로 옮겨 앉아도 날던 줄기의 뿌리는 그대로다.
      const gun = AA_KINDS.indexOf(r.kind) as AaNo;
      const post = AA_POSTS[gun]!;
      const flown = Math.hypot(r.x - post.x, r.y - AA_SEAT.eye, r.z - post.z);
      dir.set(r.vx, r.vy, r.vz).normalize();
      const m = mouthOfPost(gun, r.barrel, Math.atan2(-dir.x, -dir.z), Math.asin(dir.y));
      up.set(m.x - post.x, m.y - AA_SEAT.eye, m.z - post.z);
      const out = up.dot(dir);
      if (flown < out + 1) continue;
      // 탄은 눈에서 떠나지만 줄기는 총구에서 뻗어, 멀어지며 조준선으로 모인다
      up.addScaledVector(dir, -out);
      const at = (v: THREE.Vector3, d: number): THREE.Vector3 => v.set(post.x, AA_SEAT.eye, post.z).addScaledVector(dir, d).addScaledVector(up, Math.max(0, 1 - (d - out) / 620));
      const far = at(pos, flown).distanceTo(eye);
      const long = Math.min(flown - out, t.length + far * 0.08);
      quat.setFromUnitVectors(ahead, side.copy(pos).sub(at(tail, flown - long)).normalize());
      for (const [mesh, base, color] of [[this.core, t.core, t.color], [this.glow, t.glow, t.halo]] as const) {
        const w = traceWidth(base, far);
        mesh.setMatrixAt(n, m4.compose(pos, quat, side.set(w, w, long)));
        mesh.setColorAt(n, paint.setHex(color, THREE.LinearSRGBColorSpace));
      }
      n++;
    }
    for (const m of [this.core, this.glow]) {
      m.count = n;
      m.visible = n > 0;
      if (!n) continue;
      m.instanceMatrix.needsUpdate = true;
      m.instanceColor!.needsUpdate = true;
    }
  }
}
