import * as THREE from 'three';
import type { HeliPose } from '../core/fastrope';
import { ROPE, ROPE_SPOT, ROPE_TOP, type RopePhase } from '../core/fastrope';
import { clamp } from '../core/math';
import { GeoBuilder } from './build';

/** 헬기 몸체: 어두운 올리브의 수송헬기. 뱃머리 +x, 열린 문은 왼쪽(-z) */
function heliBody(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const [BODY, DARK, TRIM, GLASS, RUBBER] = [0x3f4636, 0x22261f, 0x59614a, 0x1d2a33, 0x161815] as const;
  // 기체: 창이 넓은 조종석 → 통통한 병력칸 → 가는 꼬리
  b.b(2.9, 1.75, 0, 2.6, 2.1, 2.5, BODY).b(3.9, 1.5, 0, 1.1, 1.4, 2.1, BODY);
  b.b(4.28, 1.82, 0, 0.28, 0.95, 1.9, GLASS).b(4.05, 2.55, 0, 1.0, 0.22, 1.9, BODY);
  b.b(0.3, 2.05, 0, 5.8, 3.0, 3.0, BODY).b(0.3, 3.62, 0, 5.6, 0.14, 2.6, TRIM);
  // 위장 얼룩
  b.b(-1.4, 2.2, 1.52, 1.5, 1.1, 0.05, 0x2f3628).b(1.2, 1.5, 1.52, 1.3, 0.9, 0.05, 0x4a3f2c).b(-0.6, 2.6, -1.52, 1.4, 0.8, 0.05, 0x2f3628);
  // 엔진 덮개와 배기, 로터 축
  b.b(0.6, 4.1, 0, 3.2, 0.9, 1.8, DARK).b(0.2, 4.35, 0, 1.2, 0.5, 2.2, TRIM);
  for (const s of [-1, 1]) b.cyl({ x: 2.3, y: 4.15, z: s * 1.05, r0: 0.28, r1: 0.34, h: 0.9, c: 0x2a2622, seg: 8, rz: Math.PI / 2, rx: s * 0.5 });
  b.cyl({ x: 0.2, y: 4.9, z: 0, r0: 0.26, r1: 0.22, h: 1.1, c: DARK, seg: 10 });
  // 꼬리: 가는 꼬리통, 수직 꼬리날개, 수평 안정판, 꼬리 로터
  b.b(-6.4, 2.45, 0, 8.2, 1.15, 1.05, BODY).b(-6.4, 2.95, 0, 8.2, 0.14, 0.7, TRIM);
  b.b(-10.7, 3.2, 0, 1.5, 2.6, 0.32, BODY).b(-11.3, 2.4, 0, 1.1, 1.0, 0.3, TRIM);
  b.b(-10.2, 2.5, 0, 1.3, 0.16, 3.6, BODY);
  for (const s of [-1, 1]) b.b(-9.6, 2.45, s * 1.8, 0.8, 1.3, 0.14, BODY);
  // 착륙 바퀴와 기둥, 발판
  for (const [x, z] of [[2.9, -1.35], [2.9, 1.35], [-1.3, -1.35], [-1.3, 1.35]] as const) {
    b.cyl({ x, y: -0.05, z, r0: 0.42, r1: 0.42, h: 0.26, c: RUBBER, seg: 10, rx: Math.PI / 2 });
    b.b(x, 0.35, z, 0.16, 0.8, 0.16, DARK);
  }
  for (const s of [-1, 1]) b.b(0.4, 0.52, s * 1.5, 4.6, 0.1, 0.34, DARK);
  // 짧은 날개와 연료통
  for (const s of [-1, 1]) b.b(-2.4, 1.3, s * 1.95, 1.7, 0.22, 1.1, BODY).cyl({ x: -2.4, y: 1.05, z: s * 2.3, r0: 0.3, r1: 0.3, h: 1.7, c: 0x4a4f3c, seg: 8, rz: Math.PI / 2 });
  // 문틀: 병력칸 왼쪽의 큰 문. 안쪽은 어둡고, 문짝은 뒤로 밀어 열어 두었다
  b.b(0.25, 1.72, -1.53, 2.05, 1.95, 0.08, 0x0b0d0e);
  b.b(-1.95, 1.72, -1.56, 1.9, 1.95, 0.1, BODY).b(-1.95, 1.72, -1.62, 1.7, 1.75, 0.05, TRIM);
  for (const x of [-0.82, 1.32]) b.b(x, 1.72, -1.58, 0.14, 2.2, 0.16, TRIM);
  b.b(0.25, 2.82, -1.58, 2.28, 0.16, 0.16, TRIM).b(0.25, 0.63, -1.6, 2.3, 0.1, 0.22, DARK);
  // 꼬리 날개의 붉은 항법등
  b.b(-11.4, 4.4, 0, 0.16, 0.16, 0.16, 0xff3b26);
  return b.build();
}

/** 네 날의 주 로터. 원점은 축 머리, +x로 날이 뻗는다 */
function rotorGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const [BLADE, DARK, TIP] = [0x1b1e1a, 0x2b2f28, 0xd8b23a] as const;
  b.cyl({ x: 0, y: 0, z: 0, r0: 0.3, r1: 0.26, h: 0.3, c: DARK, seg: 10 });
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    b.b(c * 3.6, 0.05, s * 3.6, 6.9, 0.09, 0.46, BLADE, 0, -a, 0);
    b.b(c * 6.6, 0.05, s * 6.6, 0.7, 0.1, 0.47, TIP, 0, -a, 0);
  }
  return b.build();
}

/** 문 앞에 드리운 굵은 로프 한 가닥: 위가 원점이고 아래로 늘어진다. 끝에는 추 하나. */
function ropeGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const [ROPEC, ROPE2] = [0xc9b98a, 0x8e8058] as const;
  b.cyl({ x: 0, y: -0.5, z: 0, r0: ROPE.r, r1: ROPE.r, h: 1, c: ROPEC, seg: 8 });
  // 꼬인 자국: 가는 고리를 조금씩 비틀어 감은 표시
  for (let i = 1; i <= 9; i++) b.cyl({ x: 0.012 * Math.sin(i * 2), y: -i * 0.1, z: 0.012 * Math.cos(i * 2), r0: ROPE.r + 0.006, r1: ROPE.r + 0.006, h: 0.035, c: ROPE2, seg: 8 });
  return b.build();
}

/** 양손: 소매와 장갑. 원점은 장갑, +z로 팔이 카메라 쪽으로 뻗는다 */
function handGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const [SLEEVE, GLOVE, CUFF] = [0x48503a, 0x25281f, 0x33382a] as const;
  b.b(0, 0, 0, 0.075, 0.085, 0.11, GLOVE).b(0, 0.04, -0.035, 0.068, 0.032, 0.07, CUFF);
  b.b(0, 0, 0.19, 0.072, 0.082, 0.2, SLEEVE).b(0, 0, 0.07, 0.076, 0.086, 0.05, CUFF);
  return b.build();
}

/** 로프에 감긴 손을 놓을 때 쓰는 투명도용 재질 */
export class FastRopeView {
  readonly group = new THREE.Group();
  private readonly body: THREE.Mesh;
  private readonly rotor: THREE.Mesh;
  private readonly disc: THREE.Mesh;
  private readonly rope: THREE.Mesh;
  private readonly hands: THREE.Mesh[] = [];
  private readonly heli = new THREE.Group();
  private readonly door = new THREE.Group();
  private readonly v = new THREE.Vector3();

  constructor() {
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.body = new THREE.Mesh(heliBody(), mat);
    this.body.castShadow = true;
    this.rotor = new THREE.Mesh(rotorGeo(), mat);
    this.rotor.position.set(0.2, 5.55, 0);
    this.disc = new THREE.Mesh(
      new THREE.CircleGeometry(8.2, 24).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0x9aa3a2, transparent: true, opacity: 0.12, depthWrite: false, side: THREE.DoubleSide }),
    );
    this.disc.position.set(0.2, 5.52, 0);
    this.disc.renderOrder = 2;
    this.heli.add(this.body, this.rotor, this.disc);
    this.rope = new THREE.Mesh(ropeGeo(), new THREE.MeshLambertMaterial({ vertexColors: true }));
    this.rope.frustumCulled = false;
    const hm = new THREE.MeshLambertMaterial({ vertexColors: true });
    for (let i = 0; i < 2; i++) {
      const h = new THREE.Mesh(handGeo(), hm);
      h.frustumCulled = false;
      h.visible = false;
      this.hands.push(h);
      this.group.add(h);
    }
    // 문 안에서 보는 동안 화면 가장자리를 두르는 문틀 (카메라를 따라온다)
    const frame = new GeoBuilder();
    const [F, D] = [0x59614a, 0x1c201a] as const;
    for (const x of [-0.85, 0.85]) frame.b(x, 0, -1.28, 0.12, 1.6, 0.12, F);
    frame.b(0, 0.82, -1.28, 1.82, 0.13, 0.14, F).b(0, -0.82, -1.3, 1.9, 0.1, 0.2, D);
    frame.b(0.9, -0.05, -1.28, 0.1, 1.6, 0.1, F);
    this.door.add(new THREE.Mesh(frame.build(), new THREE.MeshLambertMaterial({ vertexColors: true })));
    this.door.visible = false;
    this.group.add(this.heli, this.rope, this.door);
    this.group.visible = false;
  }

  /** heli: 헬기 자세. ropeOut: 로프가 내려온 정도. hands: 로프를 잡은 손의 무게중심(월드)과 떨림 박자. */
  update(time: number, phase: RopePhase, heli: HeliPose, ropeOut: number, drop: number, camera: THREE.PerspectiveCamera | null, still: boolean): void {
    const on = phase === 'approach' || phase === 'hover' || phase === 'rope' || phase === 'descend' || phase === 'land' || phase === 'ready';
    this.group.visible = on;
    if (!on) return;
    this.heli.position.set(heli.x, heli.y, heli.z);
    this.heli.rotation.set(heli.pitch, heli.yaw, heli.bank, 'YXZ');
    const spin = still ? 0 : time * 31;
    this.rotor.rotation.y = spin;
    this.disc.visible = !still;
    // 로프: 문틀에서 착지점까지 곧게 내려온다. 풀리기 전에는 보이지 않고, 내려오는 동안 끝이 흔들린다
    const len = ROPE_TOP * clamp(ropeOut, 0, 1);
    this.rope.visible = ropeOut > 0.02;
    if (this.rope.visible) {
      const sway = still ? 0 : Math.sin(time * 1.6) * 0.012 * (1 - drop);
      this.rope.position.set(ROPE_SPOT.x, ROPE_TOP, ROPE_SPOT.z);
      this.rope.scale.set(1, len, 1);
      this.rope.rotation.set(sway, 0, sway * 0.6);
    }
    // 문틀은 문 안에서 밖을 볼 때만 카메라 앞에 둔다
    const inCabin = phase === 'approach' || phase === 'hover' || phase === 'rope';
    this.door.visible = inCabin && !!camera;
    if (camera && inCabin) {
      this.door.position.copy(camera.position);
      this.door.quaternion.copy(camera.quaternion);
    }
    // 손: 로프를 잡은 동안 양손이 번갈아 로프를 감아 내려온다. 로프를 감싼 장갑 자리를 잡고,
    // 소매는 카메라 옆·아래(어깨 쪽)로 뻗는다
    const grip = phase === 'rope' || phase === 'descend';
    for (let i = 0; i < 2; i++) {
      const h = this.hands[i]!;
      h.visible = grip && !!camera;
      if (!h.visible || !camera) continue;
      const side = i ? 1 : -1;
      const beat = Math.sin(time * (5.2 + 2.4 * (1 - drop)) + (i ? Math.PI : 0));
      const c = camera.position;
      // 장갑 자리: 카메라보다 0.52m 아래 로프 위, 로프에서 카메라 쪽으로 0.06m 물러나고 좌우로 0.055m 비켜선다
      const gy = clamp(c.y - 0.7 + beat * 0.1, 0.3, ROPE_TOP - 0.2);
      const dx = c.x - ROPE_SPOT.x;
      const dz = c.z - ROPE_SPOT.z;
      const dl = Math.hypot(dx, dz) || 1;
      h.position.set(ROPE_SPOT.x + (dx / dl) * 0.06 - side * 0.07 * (dz / dl), gy, ROPE_SPOT.z + (dz / dl) * 0.06 + side * 0.07 * (dx / dl));
      // 어깨 쪽: 카메라 오른/왼쪽 0.26m, 아래 0.34m, 뒤 0.14m
      this.v.set(side * 0.26, -0.34, 0.14).applyQuaternion(camera.quaternion).add(c);
      h.lookAt(this.v);
      h.rotateZ(side * 0.55);
    }
  }
  dispose(): void {
    this.group.visible = false;
  }
}
