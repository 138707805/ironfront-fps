import * as THREE from 'three';
import { plated } from '../render/pbr';
import type { Crater, Naval, Wreck } from '../core/naval';
import { levelAt, MAX_CRATERS, shellAt } from '../core/naval';
import { BARRAGE, FLEET } from '../core/barrage';
import { CLIFF } from '../core/landmap';
import type { PillboxDef } from '../core/pillbox';
import { GeoBuilder } from './build';
import { Shots } from './planes';
import { scorch } from './textures';

const HULL = 0x66757f;
const DECK = 0x4a4f52;
const DARK = 0x39434b;
const TRIM = 0x8f9ca4;
const HIDE = new THREE.Matrix4().makeScale(0, 0, 0);
const m4 = new THREE.Matrix4();
const pos = new THREE.Vector3();
const quat = new THREE.Quaternion();
const euler = new THREE.Euler(0, 0, 0, 'YXZ');
const scale = new THREE.Vector3();
const put = (x: number, y: number, z: number, rx = 0, ry = 0, sx = 1, sy = 1, sz = 1): THREE.Matrix4 =>
  m4.compose(pos.set(x, y, z), quat.setFromEuler(euler.set(rx, ry, 0)), scale.set(sx, sy, sz));

/** 포탑 둘. 뒤쪽이 한 층 높아 앞 포탑 위로 쏜다. */
const TURRETS = [{ x: -168, y: 7.2 }, { x: -178.5, y: 9.9 }] as const;
const STERN = -236;
const BOW = -146;

/** 구축함 몸체. 뱃머리는 해안(+x) 쪽이고, 앞갑판 위로 포탑 둘이 보인다. */
function shipGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  // 선체: 앞뒤로 좁아지는 마디를 이어 붙인다 [x, 반폭, 갑판 높이]
  const ribs = [[STERN, 3.4, 4.6], [-226, 4.9, 4.6], [-206, 5.4, 4.8], [-186, 5.4, 5.4], [-170, 4.6, 5.9], [-158, 2.9, 6.6], [BOW, 0.25, 7.6]] as const;
  const quad = (p: readonly (readonly [number, number, number])[], c: number): void => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 1, 2, 0, 2, 3].flatMap((i) => p[i]!), 3));
    b.geo(g, new THREE.Matrix4(), c);
  };
  for (let i = 0; i < ribs.length - 1; i++) {
    const [x0, w0, h0] = ribs[i]!;
    const [x1, w1, h1] = ribs[i + 1]!;
    quad([[x0, h0, -w0], [x0, h0, w0], [x1, h1, w1], [x1, h1, -w1]], DECK);
    for (const s of [1, -1]) {
      const side = (y0: readonly [number, number], y1: readonly [number, number], k: number, c: number): void => {
        const p = [[x0, y0[0], s * w0 * k], [x1, y0[1], s * w1 * k], [x1, y1[1], s * w1], [x0, y1[0], s * w0]] as const;
        quad(s > 0 ? p : [...p].reverse(), c);
      };
      side([1.1, 1.1], [h0, h1], 0.86, HULL);
      side([-0.8, -0.8], [1.1, 1.1], 0.8, 0x5a3a34);
      // 방어대의 푸른 띠
      if (i > 0 && i < 4) side([3.2, 3.2], [3.7, 3.7], 1.01, 0x3c86d6);
    }
  }
  quad([[STERN, -0.8, -2.9], [STERN, -0.8, 2.9], [STERN, 4.6, 3.4], [STERN, 4.6, -3.4]], HULL);
  // 함교: 조준경은 이 바로 앞에 달려 있다
  b.b(-196, 8.3, 0, 13, 6.4, 7.6, HULL).b(-197, 12.6, 0, 9.4, 2.6, 6.6, TRIM).b(-192.2, 12.9, 0, 0.12, 0.9, 6, 0x24323d);
  b.b(-197.4, 14.2, 0, 10.4, 0.3, 7.8, DARK).b(-198.6, 15.4, 0, 5, 2.2, 4.4, HULL).b(-196, 15.7, 0, 0.12, 0.7, 3.8, 0x24323d);
  for (const s of [-1, 1]) {
    b.b(-193.5, 11.9, s * 4.4, 4.4, 0.2, 1.8, DARK).b(-193.5, 12.4, s * 5.2, 4.4, 0.9, 0.12, HULL);
    b.b(-195.6, 13, s * 3.34, 6, 0.8, 0.08, 0x24323d);
    // 구명정과 난간
    b.b(-211, 6.6, s * 4.4, 6, 1.1, 1.5, 0xd8d2c4).b(-211, 5.4, s * 4.4, 0.3, 1.6, 0.3, DARK);
    for (let x = STERN + 3; x < -164; x += 4) b.b(x, 5.5 + Math.max(0, (x + 186) * 0.04), s * (x > -176 ? 4.2 : x < -228 ? 4 : 5), 0.09, 1.1, 0.09, TRIM);
    b.b(-207, 5.9, s * 5.1, 40, 0.07, 0.07, TRIM);
  }
  // 연돌 둘
  for (const [x, h] of [[-206, 9], [-217, 7.6]] as const) {
    b.b(x, 5 + h * 0.16, 0, 5.6, h * 0.34, 4.6, HULL);
    b.cyl({ x, y: 5 + h * 0.62, z: 0, r0: 1.35, r1: 1.7, h: h * 0.8, c: HULL, seg: 10, rz: 0.1 }).cyl({ x: x - 0.45, y: 5 + h * 1.02, z: 0, r0: 1.45, r1: 1.42, h: 1, c: 0x23282c, seg: 10, rz: 0.1 });
  }
  // 삼각 마스트와 가로대
  b.cyl({ x: -201.6, y: 20, z: 0, r0: 0.13, r1: 0.3, h: 13, c: DARK, seg: 6 });
  for (const s of [-1, 1]) b.limb(-204.5, 13, s * 2.4, -201.8, 21.5, 0, 0.16, 0.12, DARK, 5, 0);
  b.b(-201.6, 22.4, 0, 0.18, 0.18, 7, DARK).b(-201.6, 24.4, 0, 0.16, 0.16, 4.4, DARK).b(-201.6, 26.7, 0, 0.34, 0.34, 0.34, 0xff5a3c);
  // 깃발: 푸른 바탕에 흰 줄
  b.b(-203.2, 25.6, 0, 2.8, 1.7, 0.05, 0x2f74c8, 0, 0.14).b(-203.2, 25.6, 0, 2.82, 0.34, 0.07, 0xf2efe6, 0, 0.14);
  // 뒷갑판: 부포와 폭뢰 받침
  b.b(-226, 6.1, 0, 4.4, 2.2, 3.6, TRIM).tube(-222.4, 6.5, 0, 0.2, 0.1, DARK, 6);
  for (const s of [-1, 1]) b.cyl({ x: -229.4, y: 6.5, z: s * 0.5, r0: 0.16, r1: 0.2, h: 5, c: DARK, seg: 6, rz: Math.PI / 2 - 0.12 });
  // 포탑 받침 (바벳)
  for (const t of TURRETS) b.cyl({ x: t.x, y: (t.y + 5) / 2, z: 0, r0: 2.5, r1: 2.7, h: t.y - 5, c: DARK, seg: 14 });
  b.b(-182, 7.5, 0, 6, 4.2, 5.6, HULL);
  return b.build();
}
/** 2연장 포탑. 원점은 회전축, 포신은 -z. */
function turretGeo(): THREE.BufferGeometry {
  return new GeoBuilder().b(0, 1, 0.5, 4.4, 2, 4.4, TRIM).b(0, 1.1, -1.9, 3.8, 1.7, 1, HULL, 0.24).b(0, 2.06, 0.6, 3.4, 0.16, 3.4, DARK)
    .b(-1.5, 2.3, 1.2, 0.7, 0.5, 0.9, DARK).b(1.5, 2.3, 1.2, 0.7, 0.5, 0.9, DARK).build();
}
function barrelGeo(): THREE.BufferGeometry {
  return new GeoBuilder().tube(0, 0, -1, 0.36, 2, DARK, 10).tube(0, 0, -4.4, 0.2, 5.4, 0x545f67, 10, 0.26).tube(0, 0, -7.2, 0.26, 0.5, DARK, 10).build();
}
function radarGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  b.b(0, 0, 0, 0.3, 1, 0.3, DARK);
  for (let i = -3; i <= 3; i++) b.b(i * 0.55, 0.7, Math.abs(i) * -0.08, 0.5, 1.5, 0.08, i % 2 ? TRIM : 0xb4bec4, 0, -i * 0.1);
  return b.build();
}
/** 뱃전과 배꼬리에서 벌어지는 흰 물살. 색의 네 번째 값이 투명도다. */
function wakeGeo(): THREE.BufferGeometry {
  const p: number[] = [];
  const c: number[] = [];
  const strip = (x0: number, z0: number, w0: number, a0: number, x1: number, z1: number, w1: number, a1: number): void => {
    for (const [x, z, a] of [[x0, z0 - w0, 0], [x1, z1 - w1, 0], [x0, z0, a0], [x0, z0, a0], [x1, z1 - w1, 0], [x1, z1, a1], [x0, z0, a0], [x1, z1, a1], [x0, z0 + w0, 0], [x0, z0 + w0, 0], [x1, z1, a1], [x1, z1 + w1, 0]] as const) {
      p.push(x, 0.5, z);
      c.push(1, 1, 1, a);
    }
  };
  for (const s of [-1, 1]) {
    strip(BOW + 1, 0, 0.6, 0.9, -178, s * 6.4, 1.6, 0.55);
    strip(-178, s * 6.4, 1.6, 0.55, -240, s * 15, 3.4, 0.18);
    strip(-240, s * 15, 3.4, 0.18, -330, s * 30, 6, 0);
  }
  strip(STERN + 2, 0, 3.2, 0.9, -285, 0, 5.5, 0.4);
  strip(-285, 0, 5.5, 0.4, -400, 0, 9, 0);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(c, 4));
  return g;
}

/** 무너진 토치카: 몸체(서쪽이 총안)를 덮는 그을린 판과 내려앉은 지붕. 원점은 몸체 바닥 가운데. */
function wreckGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(true);
  const [C, S, K] = [0x4d4844, 0x37322f, 0x211d1c];
  // 뚫린 총안과 그 둘레의 검댕
  b.b(-2.36, 1.55, 0, 0.2, 1.5, 3.6, 0x0f0d0d).b(-2.42, 2.55, -1.5, 0.3, 0.8, 2, S, 0.18, 0, 0.12).b(-2.42, 0.75, 1.4, 0.34, 1.3, 1.9, C, -0.22, 0, -0.1);
  b.b(-2.4, 1.6, -2.15, 0.26, 2.6, 0.7, S, 0.05).b(-2.4, 1.5, 2.2, 0.24, 2.7, 0.6, S, -0.06);
  for (const s of [-1, 1]) b.b(0.1, 1.4, s * 2.56, 4.5, 2.7, 0.12, S).b(-1, 2.3, s * 2.62, 1.8, 1.3, 0.12, K, 0, 0, s * 0.3);
  // 두 토막 나 기운 지붕
  b.b(-1.15, 3.06, 0.7, 2.7, 0.42, 3.5, C, 0.12, 0.1, 0.26).b(1.25, 3.2, -0.9, 2.5, 0.42, 3.1, S, -0.16, -0.12, -0.18).b(0, 2.97, 0, 4.4, 0.12, 4.9, K);
  // 휘어 나온 철근
  for (const [x, z, a, t] of [[-2.2, -0.9, 0.5, 0.4], [-2.5, 0.2, 0.9, -0.3], [-1.6, 1.6, 0.3, 0.7], [0.2, -0.3, -0.4, 0.2], [0.5, 0.9, 0.2, -0.6]] as const) b.b(x, 3.6, z, 0.06, 1.5, 0.06, 0x6a4632, t, 0, a);
  return b.build();
}
/** 총안 앞으로 쏟아진 콘크리트 덩어리. 절벽 위의 토치카에서는 절벽 아래로 떨어져 있다. */
function spillGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(true);
  for (let i = 0; i < 22; i++) {
    const r = (n: number): number => {
      const v = Math.sin((i + 1) * n) * 43758.5453;
      return v - Math.floor(v);
    };
    const k = 0.24 + r(3.7) * 0.6;
    b.b(-2.6 - r(12.9) * 2.6 * (1 - k * 0.6), k * 0.26, (r(78.2) - 0.5) * 6.4, k, k * 0.7, k * 0.9, [0x4d4844, 0x37322f, 0x6b645d][i % 3]!, r(5) * 2, r(7) * 3, r(9) * 2);
  }
  return b.build();
}

/** 함포 구덩이: 얕게 솟은 테두리와 어두운 바닥. 반지름 1로 만들고 인스턴스마다 키운다. */
export function craterGeo(): THREE.BufferGeometry {
  const seg = 24;
  // [반지름, 높이, 밝기]
  const rings = [[0, 0.035, 0.44], [0.42, 0.04, 0.5], [0.7, 0.1, 0.7], [0.82, 0.3, 1.02], [0.95, 0.16, 0.9], [1.25, -0.05, 0.78]] as const;
  const p: number[] = [];
  const c: number[] = [];
  const idx: number[] = [];
  rings.forEach(([r, y, k], i) => {
    for (let j = 0; j < seg; j++) {
      const a = (j / seg) * Math.PI * 2;
      const wob = 1 + Math.sin(a * 3 + i) * 0.06;
      p.push(Math.cos(a) * r * wob, y * (1 + Math.sin(a * 5) * 0.25), Math.sin(a) * r * wob);
      c.push(k, k, k);
      if (!i) continue;
      const [q, n] = [i * seg, (j + 1) % seg];
      idx.push(q - seg + j, q + n, q + j, q - seg + j, q - seg + n, q + n);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
const CRATER_COLOR: Record<Crater['kind'], number> = { sand: 0xa08659, dirt: 0x665242, concrete: 0x6a645d };

/** 함포 시점의 구축함과 포탄, 그리고 보병 전장에 남는 잔해와 구덩이 */
export class NavalView {
  readonly group = new THREE.Group();
  /** 구축함은 함포 시점과 첫 컷신에서만 보인다 */
  private readonly ship = new THREE.Group();
  private readonly turrets: THREE.InstancedMesh;
  private readonly barrels: THREE.InstancedMesh;
  private readonly radar: THREE.Mesh;
  private readonly shells: THREE.InstancedMesh;
  private readonly rubble: THREE.InstancedMesh;
  private readonly spill: THREE.InstancedMesh;
  private readonly pits: THREE.InstancedMesh;
  private readonly soot: THREE.InstancedMesh;
  /** 하늘을 가르는 포탄의 빛줄기. 함포 시점이 끝난 뒤에도 남은 탄은 그린다. */
  private readonly streaks = new Shots(BARRAGE.per * 3, 26, 0xffc27a);
  /** 포신이 뒤로 밀린 양 0..1 */
  private kick = 0;

  constructor(private readonly boxes: readonly PillboxDef[]) {
    const mat = plated(new THREE.MeshLambertMaterial({ vertexColors: true }), { seam: 3.2, line: 0.03, grime: 0.34, rust: 0.35, flow: 'y' });
    const inst = (g: THREE.BufferGeometry, m: THREE.Material, n: number, to: THREE.Group): THREE.InstancedMesh => {
      const i = new THREE.InstancedMesh(g, m, n);
      i.frustumCulled = false;
      to.add(i);
      return i;
    };
    const wake = new THREE.Mesh(wakeGeo(), new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, opacity: 0.75, side: THREE.DoubleSide }));
    this.radar = new THREE.Mesh(radarGeo(), mat);
    this.radar.position.set(-201.6, 27.4, 0);
    const hull = shipGeo();
    this.ship.add(new THREE.Mesh(hull, mat), wake, this.radar);
    // 멀리 늘어선 함대
    const fleet = inst(hull, mat, FLEET.length - 1, this.ship);
    FLEET.slice(1).forEach((f, i) => fleet.setMatrixAt(i, put(f.x, f.y, f.z)));
    this.turrets = inst(turretGeo(), mat, 2, this.ship);
    this.barrels = inst(barrelGeo(), mat, 4, this.ship);
    this.shells = inst(new THREE.IcosahedronGeometry(0.55, 0), new THREE.MeshBasicMaterial({ color: 0xffd9a0, fog: false }), 3, this.ship);
    this.rubble = inst(wreckGeo(), mat, boxes.length, this.group);
    this.rubble.receiveShadow = this.rubble.castShadow = true;
    this.spill = inst(spillGeo(), mat, boxes.length, this.group);
    this.spill.receiveShadow = true;
    this.pits = inst(craterGeo(), mat, MAX_CRATERS, this.group);
    this.pits.receiveShadow = true;
    this.soot = inst(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: scorch(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 }), MAX_CRATERS + boxes.length, this.group);
    this.soot.renderOrder = 1;
    this.group.add(this.ship, this.streaks.mesh);
  }

  fired(): void {
    this.kick = 1;
  }
  /** 쏜 포탑의 포구 (월드 좌표) */
  muzzle(n: number, out: THREE.Vector3): THREE.Vector3 {
    this.barrels.getMatrixAt((n % 2) * 2 + 1, m4);
    return out.set(-1, 0, -7.4).applyMatrix4(m4);
  }

  /** 잔해와 구덩이를 놓는다 */
  scars(craters: readonly Crater[], wrecks: readonly Wreck[]): void {
    this.pits.count = craters.length;
    // 절벽 끝에 걸친 구덩이는 테두리가 허공에 뜨지 않게 안쪽으로 물린다
    const inland = (c: Crater): number => (c.x > CLIFF.x ? Math.max(c.x, CLIFF.x + c.r * 1.35) : Math.abs(c.x - CLIFF.x) < c.r * 1.35 ? CLIFF.x - c.r * 1.35 : c.x);
    craters.forEach((c, i) => {
      this.pits.setMatrixAt(i, put(inland(c), levelAt(c.x), c.z, 0, c.x * 7, c.r, c.r * 0.55, c.r));
      this.pits.setColorAt(i, new THREE.Color(CRATER_COLOR[c.kind]));
    });
    const burnt = this.boxes.filter((b) => wrecks.some((w) => w.destroyed && w.id === b.id));
    this.rubble.count = this.spill.count = burnt.length;
    burnt.forEach(({ solid: s }, i) => {
      this.rubble.setMatrixAt(i, put((s.x0 + s.x1) / 2, s.y0, (s.z0 + s.z1) / 2));
      this.spill.setMatrixAt(i, put((s.x0 + s.x1) / 2, 0, (s.z0 + s.z1) / 2));
    });
    this.soot.count = craters.length + burnt.length;
    craters.forEach((c, i) => this.soot.setMatrixAt(i, put(inland(c), levelAt(c.x) + 0.05, c.z, 0, c.z * 5, c.r * (c.x > CLIFF.x ? 2.7 : 4.2), 1, c.r * (c.x > CLIFF.x ? 2.7 : 4.2))));
    burnt.forEach(({ solid: s }, i) => this.soot.setMatrixAt(craters.length + i, put(s.x0 - 0.8, 0.05, (s.z0 + s.z1) / 2, 0, i, 11, 1, 9)));
    for (const m of [this.pits, this.rubble, this.spill, this.soot]) {
      m.visible = m.count > 0;
      m.instanceMatrix.needsUpdate = true;
    }
    if (this.pits.instanceColor) this.pits.instanceColor.needsUpdate = true;
  }

  /** 날아가는 포탄의 빛줄기. from: 이 가까이에서는 짧게 그린다. */
  air(list: readonly { x: number; y: number; z: number; vx: number; vy: number; vz: number }[], from: THREE.Vector3): void {
    this.streaks.update(list, from);
  }

  update(dt: number, naval: Naval, ship: boolean, time: number): void {
    this.ship.visible = ship;
    if (!ship) return;
    this.kick = Math.max(0, this.kick - dt * 1.4);
    this.ship.rotation.x = Math.sin(time * 0.5) * 0.008;
    this.radar.rotation.y = time * 1.6;
    const { yaw } = naval.sight;
    const lift = 0.1 + Math.max(0, naval.pitch + 0.1) * 0.6;
    const back = this.kick ** 2 * 1.5;
    TURRETS.forEach((t, i) => {
      this.turrets.setMatrixAt(i, put(t.x, t.y, 0, 0, yaw));
      for (const [j, s] of [-1, 1].entries()) {
        put(t.x, t.y, 0, 0, yaw);
        const base = m4.clone();
        // 쏜 포탑만 포신이 밀린다
        const slide = (naval.fired + 1) % 2 === i ? back : 0;
        this.barrels.setMatrixAt(i * 2 + j, base.multiply(put(s * 0.95, 1.15, -1.7 + slide, lift)));
      }
    });
    this.turrets.instanceMatrix.needsUpdate = this.barrels.instanceMatrix.needsUpdate = this.shells.instanceMatrix.needsUpdate = true;
    for (let i = 0; i < 3; i++) {
      const s = naval.shells[i];
      const p = s && shellAt(s);
      this.shells.setMatrixAt(i, p ? put(p.x, p.y, p.z) : HIDE);
    }
  }
}
