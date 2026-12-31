import * as THREE from 'three';
import { HALO, type Halo } from '../../core/halo';
import { damp, lerp, mulberry32, smooth, type Vec3 } from '../../core/math';
import { GeoBuilder } from '../build';
import { dollGeo } from '../planes';

/** 벽등 아래의 명암과 그늘을 꼭짓점 색에 곱한다 */
export function bake(g: THREE.BufferGeometry, lamps: readonly { at: Vec3; k: number }[], base: number): THREE.BufferGeometry {
  const [p, n, c] = [g.getAttribute('position'), g.getAttribute('normal'), g.getAttribute('color')] as THREE.BufferAttribute[] as [THREE.BufferAttribute, THREE.BufferAttribute, THREE.BufferAttribute];
  for (let i = 0; i < p.count; i++) {
    let l = base;
    for (const { at, k } of lamps) {
      const [x, y, z] = [at.x - p.getX(i), at.y - p.getY(i), at.z - p.getZ(i)];
      const d = Math.hypot(x, y, z) || 1;
      l += (k * Math.max(0.12, (x * n.getX(i) + y * n.getY(i) + z * n.getZ(i)) / d)) / (0.5 + d * d * 0.55);
    }
    c.setXYZ(i, c.getX(i) * l, c.getY(i) * l, c.getZ(i) * l);
  }
  return g;
}


const RED = new THREE.Color(1, 0.34, 0.26);
const GREEN = new THREE.Color(0.14, 0.72, 0.5);
const WHITE = new THREE.Color(1, 0.94, 0.84);
const FLASH = new THREE.Color(1.5, 1.2, 0.8);
const BULB = { red: new THREE.Color(1, 0.05, 0.03), green: new THREE.Color(0.04, 1, 0.22) } as const;
/** 램프의 돌쩌귀(z)와 길이, 닫힌 각과 열린 각. 천장까지의 높이. */
const RAMP = { z: -1.5, len: 2.7, shut: 1.05, open: -0.2, top: 2.34 } as const;
const HALF = 1.5;

/** 뒤쪽 램프가 난 화물칸. 바닥 가운데가 원점이고 -z가 꼬리다. 열린 문밖으로 밤하늘이 보인다. */
function holdGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const [W, R, F, S] = [0x6d7672, 0x545d5a, 0x4a4f4c, 0x7a6a4a];
  const end = RAMP.z - Math.cos(RAMP.shut) * RAMP.len - 0.25;
  const [mid, len] = [(6 + end) / 2, 6 - end];
  b.b(0, -0.05, (6 + RAMP.z) / 2, HALF * 2, 0.1, 6 - RAMP.z, F).b(0, RAMP.top + 0.04, mid, HALF * 2 + 0.1, 0.08, len, W).b(0, 1.15, 6, HALF * 2, 2.4, 0.1, W).b(0, 1, 5.93, 0.85, 1.9, 0.06, R);
  for (const s of [-1, 1]) {
    b.b(s * (HALF + 0.04), RAMP.top / 2, (6 + RAMP.z) / 2, 0.08, RAMP.top, 6 - RAMP.z, W);
    // 램프 곁의 비스듬한 옆벽: 위로 갈수록 꼬리 쪽으로 길다
    for (let i = 0; i < 6; i++) {
      const y = ((i + 0.5) / 6) * RAMP.top;
      const out = (y / Math.tan(RAMP.shut)) * 1.06 + 0.1;
      b.b(s * (HALF + 0.04), y, RAMP.z - out / 2, 0.08, RAMP.top / 6 + 0.01, out, i % 2 ? W : 0x65706b);
    }
    for (let z = -1; z <= 5; z += 1) b.b(s * (HALF - 0.05), RAMP.top / 2, z, 0.1, RAMP.top, 0.1, R);
    // 벽을 따라 접는 의자와 등받이 끈, 머리 위 고리줄
    b.b(s * 1.22, 0.45, 2.6, 0.5, 0.06, 6, S);
    for (let z = 0; z <= 5.4; z += 0.6) b.b(s * 1.45, 1.05, z, 0.03, 1.15, 0.05, 0x8d7b52);
    b.b(s * 0.62, 2.12, 2, 0.02, 0.02, 7.4, 0xd2d6d2).b(s * 0.34, 0.012, 2, 0.05, 0.03, 7, 0x3b403d).b(s * (HALF - 0.02), 1.2, RAMP.z + 0.02, 0.1, 2.3, 0.1, 0xd9b23a);
  }
  for (let z = -1; z <= 5; z += 1) b.b(0, RAMP.top - 0.04, z, HALF * 2, 0.1, 0.1, R).b(0, 0.012, z, HALF * 2, 0.026, 0.05, 0x3b403d);
  b.b(0, RAMP.top - 0.06, end + 0.1, HALF * 2, 0.16, 0.14, 0xd9b23a);
  // 램프 곁의 신호등 상자
  b.b(HALF - 0.12, 1.86, RAMP.z + 0.4, 0.14, 0.46, 0.22, 0x25292b);
  return b.build();
}
function rampGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  b.b(0, -0.05, -RAMP.len / 2, HALF * 2 - 0.04, 0.09, RAMP.len, 0x565f5b);
  for (let i = 1; i < 7; i++) b.b(0, 0.01, (-RAMP.len * i) / 7, HALF * 2 - 0.3, 0.03, 0.06, 0x3b403d);
  for (const s of [-1, 1]) b.b(s * (HALF - 0.1), 0.02, -RAMP.len / 2, 0.07, 0.05, RAMP.len, 0xd9b23a);
  return b.b(0, 0.02, -RAMP.len + 0.06, HALF * 2 - 0.1, 0.05, 0.08, 0xe8d9b0).build();
}
/** 함께 나는 편대: 내 기체를 기준으로 오른쪽, 위, 앞(m). 열린 램프 밖 뒤편에 늘어선다. */
const seeded = mulberry32(0x4a10);
export const CONVOY = [[-46, 5, -74], [44, -5, -104], [-84, 12, -168], [92, 3, -206]] as const;
export const COLUMN: readonly (readonly [number, number, number])[] = Array.from({ length: 56 }, (_, i) => [(seeded() * 2 - 1) * 460, (seeded() * 2 - 1) * 58, -240 - i * 15 - seeded() * 40] as const);
/** 기내에서 내 눈이 가는 길: 의자에서 일어나 램프 끝까지 */
export const eyeZ = (h: Halo): number => lerp(2.4, RAMP.z - 0.7, smooth(4.4, HALO.green - 0.5, h.t));

/** 고고도 강하의 화물칸: 램프가 열리면 강풍과 야경이 들이친다 */
export class RampCabin {
  readonly group = new THREE.Group();
  private readonly shell: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private readonly ramp: THREE.Mesh;
  private readonly lamp = new THREE.Mesh(new THREE.SphereGeometry(0.07, 12, 8), new THREE.MeshBasicMaterial({ fog: false, toneMapped: false }));
  private readonly tint = new THREE.Color();

  constructor() {
    const lamps = [{ at: { x: HALF - 0.4, y: 1.8, z: RAMP.z + 0.6 }, k: 1.5 }, { at: { x: -0.9, y: 2.1, z: 1.4 }, k: 1 }, { at: { x: 0.9, y: 2.1, z: 4 }, k: 0.9 }];
    this.shell = new THREE.Mesh(bake(holdGeo(), lamps, 0.15), new THREE.MeshBasicMaterial({ vertexColors: true, fog: false }));
    this.ramp = new THREE.Mesh(bake(rampGeo(), [{ at: { x: HALF - 0.4, y: 1.2, z: -0.4 }, k: 1.6 }], 0.16), this.shell.material);
    this.ramp.position.set(0, 0, RAMP.z);
    // 벽을 따라 앉은 분대와, 램프 곁에서 손짓하는 강하 조장
    const crew = new GeoBuilder();
    const mate = dollGeo(0x4f5d68, 0x31373c);
    for (const [x, z, r] of [[-1.1, 0.5, -1.5], [-1.1, 1.5, -1.4], [-1.1, 3.6, -1.6], [1.1, 1.1, 1.5], [1.1, 2.3, 1.6], [1.1, 3.4, 1.4], [-1.12, RAMP.z + 0.35, -1.1]] as const) crew.geo(mate, new THREE.Matrix4().makeRotationY(r).setPosition(x, 0, z), 0x5a6670);
    this.group.add(this.shell, this.ramp, this.lamp, new THREE.Mesh(bake(crew.build(), lamps, 0.15), this.shell.material));
    this.group.rotation.order = 'YXZ';
  }
  /** 화물칸의 한 점을 월드로 */
  indoors(x: number, y: number, z: number): THREE.Vector3 {
    return this.group.localToWorld(new THREE.Vector3(x, y, z));
  }
  /** at: 바닥 가운데, yaw: 꼬리를 보는 쪽 */
  update(h: Halo, at: Vec3, yaw: number, dt: number): void {
    const { hit, crisis } = h;
    this.group.position.set(at.x, at.y, at.z);
    // 왼쪽 엔진이 멎어 왼쪽으로 기운다. 꼬리를 보고 서면 오른쪽이 처진다.
    this.group.rotation.set(hit.nose, yaw, -hit.tilt);
    this.group.updateMatrixWorld();
    this.ramp.rotation.x = lerp(RAMP.shut, RAMP.open, h.ramp);
    this.lamp.position.set(HALF - 0.21, h.green ? 1.74 : 1.98, RAMP.z + 0.4);
    this.lamp.material.color.copy(h.green ? BULB.green : BULB.red);
    const beat = hit.alarm && (hit.t / 0.46) % 1 < 0.5;
    const dim = crisis.dark ? 0.5 : hit.hit ? (Math.sin(hit.t * 47) * Math.sin(hit.t * 13) > 0.55 ? 0.35 : 0.82) : 1;
    this.tint.copy(beat ? RED : h.green ? GREEN : RED).lerp(WHITE, beat ? 0.05 : 0.3).multiplyScalar((beat ? 1.2 : h.green ? 0.72 : 0.95) * dim);
    this.shell.material.color.lerp(this.tint, damp(beat ? 30 : 9, dt));
    // 램프 밖에서 포탄이 터지는 순간 안이 하얗게 드러난다
    if (crisis.shock > 0.7) this.shell.material.color.lerp(FLASH, smooth(0.7, 1, crisis.shock));
  }
}
