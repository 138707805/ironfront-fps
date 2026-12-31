import * as THREE from 'three';
import { type Building, type City, LOTS } from '../../core/aircity';
import { AIR, type AirDefense } from '../../core/airdef';
import { HORNET } from '../planes';
import { mulberry32, smooth, type Vec3 } from '../../core/math';
import { barrelGeo, pitGeo, yoke } from '../aa';
import { GeoBuilder } from '../build';
import { HIDE, pool } from '../front';
import { ballisticGeo, cruiseGeo, launcherGeo, place, poseOf, samGeo, shellGeo, Terrain } from '../ordnance';
import { Discs, Fleet, Lamps, Shots, Swarm } from '../planes';

const [ASPHALT, WALK, LINE, CONCRETE, STEEL, DARK] = [0x3b3d42, 0x86827a, 0xd8d2bc, 0x9b968c, 0x565e66, 0x23262b];
/** 외벽 색: 건물마다 하나 */
const PAINT = [0xc9b79c, 0xe3e2da, 0xc08a62, 0x9fb0b8, 0x8f8a7c, 0xd8cdb4, 0x7f94a6, 0xb9a58c, 0x9aa79c, 0xc4a898, 0xb0a48e, 0x8a9096] as const;
/** 무너지는 데 걸리는 시간(초) */
const FALL = 3;
const RUBBLE = 16;
/** 외벽 한 칸의 너비와 층 높이(m) */
const [CELL, FLOOR] = [5.4, 4];

/** 외벽 한 칸: 벽과 창. lit이면 창에 불이 켜져 있다(1을 넘는 색은 그늘에서도 밝다). */
function wallGeo(lit: boolean): THREE.BufferGeometry {
  const b = new GeoBuilder().b(0, 0, 0, 1, 1, 0.34, 0xffffff).b(0, -0.33, 0.2, 0.8, 0.05, 0.1, 0xb8b4aa);
  for (const s of [-1, 1]) b.box({ x: s * 0.19, y: 0.05, z: 0.165, w: 0.33, h: 0.6, d: 0.04, c: lit ? 0xffd08a : 0x35454f }, lit ? 2.6 : 1);
  return b.build();
}
/** 도시의 바닥, 진지가 앉은 언덕, 가운데의 방공탑 */
function groundGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(true);
  b.b(0, 0.02, -162, 268, 0.1, 176, ASPHALT);
  for (const l of LOTS) b.b(l.x, 0.12, l.z, l.w + 15, 0.16, l.d + 14, WALK);
  for (let x = -126; x <= 126; x += 9) for (const z of [-134, -190]) b.b(x, 0.09, z, 3.4, 0.04, 0.4, LINE);
  for (let z = -244; z <= -80; z += 9) for (const x of [-58, 0, 58]) if (x || Math.abs(z + 134) > 12) b.b(x, 0.09, z, 0.4, 0.04, 3.4, LINE);
  // 언덕: 넓은 자락 위에 평평한 꼭대기
  b.cyl({ x: 0, y: 15, z: 44, r0: 48, r1: 100, h: 30.6, c: 0x5e6644, seg: 22 }).cyl({ x: 0, y: 31, z: 44, r0: 46, r1: 49, h: 2, c: 0x776a4e, seg: 22 });
  const { gate } = AIR.seat;
  b.b(gate.x, 0.8, gate.z, 9, 1.6, 9, CONCRETE);
  for (const p of [-1, 1]) for (const q of [-1, 1]) b.b(gate.x + p * 2.6, 23, gate.z + q * 2.6, 0.6, 46, 0.6, STEEL);
  for (let y = 5; y < 46; y += 6) b.b(gate.x, y, gate.z, 5.8, 0.3, 5.8, STEEL).b(gate.x, y + 3, gate.z - 2.6, 7.2, 0.24, 0.24, STEEL, 0, 0, 0.78).b(gate.x, y + 3, gate.z + 2.6, 7.2, 0.24, 0.24, STEEL, 0, 0, -0.78);
  b.b(gate.x, 46.4, gate.z, 8.4, 0.5, 8.4, CONCRETE);
  for (const s of [-1, 1]) b.b(gate.x + s * 4.1, 47.1, gate.z, 0.14, 0.9, 8.4, STEEL).b(gate.x, 47.1, gate.z + s * 4.1, 8.4, 0.9, 0.14, STEEL);
  return b.build();
}
/** 「문지기」의 포신 뭉치: 여섯 총열이 한 축에 묶여 돈다 */
function clusterGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder().tube(0, 0, 0.1, 0.26, 1.2, STEEL, 12);
  for (let i = 0; i < 6; i++) b.tube(Math.cos(i * 1.047) * 0.15, Math.sin(i * 1.047) * 0.15, -1.5, 0.055, 2.6, 0x2b3035, 8);
  return b.tube(0, 0, -2.5, 0.23, 0.12, STEEL, 12).tube(0, 0, -1.4, 0.22, 0.1, STEEL, 12).build();
}
/** 포신을 받치는 몸통과 둥근 레이더 덮개 */
const turretGeo = (): THREE.BufferGeometry => new GeoBuilder().b(-0.72, -0.1, 0.5, 0.5, 1.1, 1.7, 0xc8ccc8).b(0.72, -0.1, 0.5, 0.5, 1.1, 1.7, 0xc8ccc8).b(0, -0.9, 0.8, 2, 0.5, 2, STEEL).build();
const chunkGeo = (): THREE.BufferGeometry => {
  const g = new THREE.DodecahedronGeometry(1, 0).toNonIndexed();
  g.computeVertexNormals();
  return g;
};

interface Cell extends Vec3 {
  lit: number;
  i: number;
  ry: number;
  w: number;
  h: number;
  /** 0..1. 어느 칸이 먼저 그을리고 떨어질지 */
  k: number;
  gone: boolean;
}
interface Block extends Vec3 {
  i: number;
  w: number;
  h: number;
  d: number;
}
interface Shell {
  cells: Cell[];
  blocks: Block[];
  seen: number;
  key: string;
  /** 무너짐이 다 그려졌는지 */
  done: boolean;
}

/** 도시 방공망의 화면: 부서지는 건물 열두 동, 세 체계, 날아오는 것들 */
export class CityView {
  readonly group = new THREE.Group();
  private readonly walls: readonly [THREE.InstancedMesh, THREE.InstancedMesh];
  private readonly blocks: THREE.InstancedMesh;
  private readonly rubble: THREE.InstancedMesh;
  private readonly shells: Shell[];
  private readonly terrain = new Terrain(360, 1, (rng) => {
    const a = rng() * 6.2832;
    const r = 210 + rng() * rng() * 520;
    return { x: Math.cos(a) * r, z: -120 + Math.sin(a) * r };
  }, (x, z) => (Math.abs(x) > 150 || z < -300 || z > 60) && Math.hypot(x, z - 44) > 108);
  private readonly mount: THREE.Mesh;
  private readonly barrels: THREE.InstancedMesh;
  private readonly turret: THREE.Mesh;
  private readonly cluster: THREE.Mesh;
  private readonly kick = [0, 0];
  private side = 0;
  private readonly discs = new Discs(24);
  private readonly hornets = new Fleet('kamikaze', 24, this.discs);
  private readonly lamps = new Lamps(24);
  private readonly fast = {
    cruise: new Swarm(cruiseGeo(), 12, { haze: 0.5, emissive: 0x20262c }), ballistic: new Swarm(ballisticGeo(), 10, { haze: 0.4, emissive: 0x20262c }),
    shell: new Swarm(shellGeo(), 16, { haze: 0.4, emissive: 0x3a2412 }), spear: new Swarm(samGeo(), 8, { emissive: 0x2c2620 }),
  };
  private readonly tracers = { gun: new Shots(20, 12), gate: new Shots(28, 9, 0xffe3a8) };
  /** 포탄이 떨어질 지붕의 고리 */
  private readonly rings: THREE.InstancedMesh;
  private readonly tint = new THREE.Color();
  private readonly tip = new THREE.Vector3();
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly one = new THREE.Vector3(1, 1, 1);
  private city: City | null = null;

  constructor() {
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const plain = new THREE.MeshLambertMaterial();
    const rng = mulberry32(2026);
    const count = [0, 0];
    let solid = 0;
    this.shells = LOTS.map((l) => {
      const cells: Cell[] = [];
      const floors = Math.max(2, Math.round(l.h / FLOOR));
      const fh = l.h / floors;
      const wall = (n: number, w: number, at: (u: number) => readonly [number, number], ry: number): void => {
        for (let f = 0; f < floors; f++) for (let i = 0; i < n; i++) {
          const [x, z] = at(((i + 0.5) / n - 0.5) * w);
          const lit = rng() < 0.3 ? 1 : 0;
          cells.push({ lit, i: count[lit]!++, x: l.x + x, y: (f + 0.5) * fh, z: l.z + z, ry, w: w / n, h: fh, k: rng(), gone: false });
        }
      };
      const [nx, nz] = [Math.round(l.w / CELL), Math.round(l.d / CELL)];
      wall(nx, l.w, (u) => [u, l.d / 2], 0);
      wall(nx, l.w, (u) => [u, -l.d / 2], Math.PI);
      wall(nz, l.d, (u) => [l.w / 2, u], Math.PI / 2);
      wall(nz, l.d, (u) => [-l.w / 2, u], -Math.PI / 2);
      const blocks: Block[] = [];
      const add = (x: number, y: number, z: number, w: number, h: number, d: number): void => void blocks.push({ i: solid++, x: l.x + x, y, z: l.z + z, w, h, d });
      // 안쪽의 어두운 속, 층마다의 바닥판, 지붕, 옥상 설비
      add(0, l.h / 2 - 0.3, 0, l.w - 5, l.h - 0.6, l.d - 5);
      for (let f = 1; f < floors; f++) add(0, f * fh, 0, l.w - 0.5, 0.4, l.d - 0.5);
      add(0, l.h + 0.2, 0, l.w + 0.7, 0.8, l.d + 0.7);
      add(-l.w * 0.22, l.h + 1.6, l.d * 0.15, l.w * 0.26, 2.2, l.d * 0.3);
      add(l.w * 0.25, l.h + 1.2, -l.d * 0.2, l.w * 0.2, 1.4, l.d * 0.24);
      // 눈으로 가려지게: 병원의 붉은 십자, 시청의 탑, 방송국의 철탑, 발전소의 굴뚝
      if (l.name === '시민 병원') for (const [w, d] of [[8, 2.4], [2.4, 8]] as const) add(0, l.h + 0.8, 0, w, 0.5, d);
      if (l.name === '한빛 시청') add(0, l.h + 5, 0, 7, 9, 7);
      if (l.name === '방송국') for (const [y, w] of [[5, 2.4], [13, 1.2]] as const) add(0, l.h + y, 0, w, 9, w);
      if (l.name === '발전소') for (const s of [-1, 1]) add(s * 8, l.h + 7, -2, 4, 14, 4);
      return { cells, blocks, seen: 0, key: '', done: false };
    });
    this.walls = [0, 1].map((lit) => {
      const m = pool(this.group, wallGeo(!!lit), mat, count[lit]!, false);
      return m;
    }) as unknown as [THREE.InstancedMesh, THREE.InstancedMesh];
    this.blocks = pool(this.group, new THREE.BoxGeometry(1, 1, 1), plain, solid);
    this.rubble = pool(this.group, chunkGeo(), plain, LOTS.length * RUBBLE, false);
    this.outskirts(plain, rng);
    const still = new THREE.Mesh(groundGeo(), mat);
    still.receiveShadow = true;
    const [pit, launcher] = [new THREE.Mesh(pitGeo(), mat), new THREE.Mesh(launcherGeo(), mat)];
    const { gun, missile, gate } = AIR.seat;
    pit.position.set(gun.x, gun.y - 2.5, gun.z);
    pit.rotation.y = -Math.PI / 2;
    launcher.position.set(missile.x - 5.4, missile.y - 6, missile.z - 7);
    this.mount = new THREE.Mesh(yoke().build(), mat);
    this.mount.position.set(gun.x, gun.y - 2.5, gun.z);
    this.barrels = pool(this.group, barrelGeo(), mat, 2, false);
    this.turret = new THREE.Mesh(turretGeo(), mat);
    this.cluster = new THREE.Mesh(clusterGeo(), mat);
    this.turret.position.set(gate.x, gate.y - 1.5, gate.z);
    this.rings = pool(this.group, new THREE.RingGeometry(0.82, 1, 36).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xff4a2a, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, fog: false, toneMapped: false }), 4, false);
    this.rings.renderOrder = 6;
    this.group.add(this.terrain.group, still, pit, launcher, this.mount, this.turret, this.cluster, this.hornets.mesh, this.discs.mesh, this.lamps.points, ...Object.values(this.fast).map((s) => s.mesh), ...Object.values(this.tracers).map((s) => s.mesh));
  }
  /** 도심을 두른 낮은 집과 길가의 차. 맞지 않는 배경이다. */
  private outskirts(mat: THREE.Material, rng: () => number): void {
    const [homes, cars] = [120, 26];
    const m = pool(this.group, new THREE.BoxGeometry(1, 1, 1), mat, homes * 2 + cars, false);
    const [walls, roofs] = [[0x9c8f7c, 0xa89a88, 0x8b8a84, 0xb0a28c], [0x6b4a3c, 0x4e5a62, 0x7a5a44]];
    for (let i = 0; i < homes; i++) {
      const west = i % 3;
      const x = west === 2 ? (rng() - 0.5) * 300 : (west ? 1 : -1) * (146 + rng() * 110);
      const z = west === 2 ? -268 - rng() * 90 : -70 - rng() * 220;
      const [w, h, d, ry] = [8 + rng() * 6, 4 + rng() * 5, 8 + rng() * 5, (rng() - 0.5) * 0.3];
      this.box(m, i * 2, x, h / 2, z, w, h, d, ry);
      this.box(m, i * 2 + 1, x, h + 0.5, z, w + 1, 1.1, d + 1, ry);
      m.setColorAt(i * 2, this.tint.setHex(walls[i % 4]!));
      m.setColorAt(i * 2 + 1, this.tint.setHex(roofs[i % 3]!));
    }
    for (let i = 0; i < cars; i++) {
      const down = i % 2 === 0;
      const lane = (rng() < 0.5 ? -1 : 1) * 3.4;
      const [x, z] = down ? [[-58, 0, 58][i % 3]! + lane, -90 - rng() * 150] : [-120 + rng() * 240, (i % 4 === 1 ? -134 : -190) + lane];
      this.box(m, homes * 2 + i, x, 0.9, z, down ? 2 : 4.4, 1.5, down ? 4.4 : 2, 0);
      m.setColorAt(homes * 2 + i, this.tint.setHex([0x8c2f28, 0x35506a, 0xc9c4b8, 0x3c4238][i % 4]!));
    }
  }
  private box(m: THREE.InstancedMesh, i: number, x: number, y: number, z: number, w: number, h: number, d: number, ry = 0, rx = 0, rz = 0): void {
    m.setMatrixAt(i, this.m.compose(this.tip.set(x, y, z), this.q.setFromEuler(this.e.set(rx, ry, rz)), new THREE.Vector3(w, h, d)));
  }

  /** 새 판: 모든 건물을 다시 세운다 */
  private rebuild(city: City): void {
    this.city = city;
    this.rubble.count = this.rubble.instanceMatrix.count;
    for (let i = 0; i < this.rubble.count; i++) this.rubble.setMatrixAt(i, HIDE);
    this.rubble.instanceMatrix.needsUpdate = true;
    this.shells.forEach((s, no) => {
      Object.assign(s, { seen: 0, key: '', done: false });
      for (const c of s.cells) c.gone = false;
      s.blocks.forEach((b, j) => {
        this.box(this.blocks, b.i, b.x, b.y, b.z, b.w, b.h, b.d);
        const { name } = LOTS[no]!;
        const floors = s.blocks.findIndex((q) => q.y > LOTS[no]!.h);
        const badge = j > floors + 2;
        this.blocks.setColorAt(b.i, this.tint.setHex(!j ? DARK : badge ? (name === '시민 병원' ? 0xd0362a : name === '발전소' ? 0xa8604a : name === '방송국' ? 0xc9402c : 0xb8a888) : j < floors ? 0x8d887e : 0x77736a));
      });
    });
    this.blocks.instanceMatrix.needsUpdate = true;
    this.blocks.instanceColor!.needsUpdate = true;
  }
  /** 새로 뜯겨 나간 외벽 칸들. 파편은 부른 쪽이 날린다. */
  readonly torn: (Vec3 & { color: number })[] = [];

  private building(b: Building): void {
    const s = this.shells[b.id]!;
    if (b.fell >= 0) {
      if (!s.done) this.topple(b, s);
      return;
    }
    const key = `${b.wounds.length}|${Math.round(b.left * 16)}|${Math.round(b.fire * 4)}`;
    if (key === s.key) return;
    s.key = key;
    for (; s.seen < b.wounds.length; s.seen++) {
      const w = b.wounds[s.seen]!;
      // 폭풍은 건물을 뚫고 반대쪽 벽까지 뜯는다
      for (const c of s.cells) if (!c.gone && Math.hypot(c.x - w.x, c.y - w.y, (c.z - w.z) * 0.22) < w.r * (0.75 + c.k * 0.5)) {
        c.gone = true;
        this.torn.push({ x: c.x, y: c.y, z: c.z, color: PAINT[b.id]! });
      }
    }
    for (const c of s.cells) {
      const mesh = this.walls[c.lit]!;
      const burnt = c.k > b.left * 1.15;
      if (c.gone) mesh.setMatrixAt(c.i, HIDE);
      else this.box(mesh, c.i, c.x, c.y, c.z, c.w, c.h, 1, c.ry, 0, burnt ? (c.k - 0.5) * 0.12 : 0);
      // 타는 층은 창이 붉게 달아오르고, 상한 벽은 그을린다
      this.tint.setHex(PAINT[b.id]!);
      if (b.fire > 0.2 && c.k * 7 % 1 < b.fire * 0.34) this.tint.setRGB(2.3, 0.85, 0.24);
      else if (burnt) this.tint.multiplyScalar(0.34);
      mesh.setColorAt(c.i, this.tint);
    }
    this.touch();
  }
  private touch(): void {
    for (const m of [...this.walls, this.blocks]) {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
  }
  /** 층이 아래로 꺼지며 외벽이 떨어지고, 돌무더기가 남는다 */
  private topple(b: Building, s: Shell): void {
    const { lot } = b;
    const t = Math.min(1, b.fell / FALL);
    const k = t * t;
    for (const c of s.cells) {
      const mesh = this.walls[c.lit]!;
      if (c.gone || c.k < t * 1.25 - 0.1) {
        if (!c.gone && c.k > 0.6) this.torn.push({ x: c.x, y: c.y * (1 - k), z: c.z, color: PAINT[b.id]! });
        c.gone = true;
        mesh.setMatrixAt(c.i, HIDE);
      } else this.box(mesh, c.i, c.x, c.y * (1 - k) + 0.4, c.z, c.w, c.h, 1, c.ry, (c.k - 0.5) * k * 2, (c.k - 0.3) * k * 1.6);
    }
    s.blocks.forEach((q, j) => {
      const sway = ((j * 0.37) % 1) - 0.5;
      this.box(this.blocks, q.i, q.x + sway * 5 * k, q.y * (1 - k * 0.94) + 0.3, q.z + sway * 3 * k, q.w * (1 - k * 0.12), j ? q.h : q.h * (1 - k * 0.92), q.d * (1 - k * 0.1), sway * k * 0.5, sway * k * 0.36, -sway * k * 0.42);
    });
    for (let i = 0; i < RUBBLE; i++) {
      const [a, r, h] = [i * 2.4, 0.25 + ((i * 0.618) % 1) * 0.42, (i * 0.37) % 1];
      const size = (1.6 + h * 2.6) * smooth(0.35, 0.9, t);
      this.rubble.setMatrixAt(b.id * RUBBLE + i, place(lot.x + Math.cos(a) * r * lot.w, size * 0.4 + h * 1.4 * t, lot.z + Math.sin(a) * r * lot.d, a, size, h, a, size * 0.7));
      this.rubble.setColorAt(b.id * RUBBLE + i, this.tint.setHex(i % 3 ? 0x6d6860 : PAINT[b.id]!).multiplyScalar(0.8));
    }
    this.rubble.instanceMatrix.needsUpdate = true;
    if (this.rubble.instanceColor) this.rubble.instanceColor.needsUpdate = true;
    this.touch();
    s.done = t >= 1;
  }

  /** 쏜 총열을 뒤로 밀고 총구의 자리를 돌려준다 */
  fired(by: 'gun' | 'gate'): THREE.Vector3 {
    if (by === 'gate') return this.tip.set(0, 0, -2.9).applyMatrix4(this.cluster.matrixWorld);
    this.side ^= 1;
    this.kick[this.side] = 1;
    this.barrels.getMatrixAt(this.side, this.m);
    return this.tip.set(0, -0.56, -3.35).applyMatrix4(this.m);
  }
  update(g: AirDefense, dt: number, night: number): void {
    if (g.city !== this.city) this.rebuild(g.city);
    this.terrain.update(night, []);
    for (const b of g.city.buildings) this.building(b);
    this.weapons(g, dt);
    const { cruise, ballistic, shell, spear } = this.fast;
    const sets = { cruise, ballistic, shell };
    for (const s of Object.values(this.fast)) s.begin();
    this.discs.begin();
    this.hornets.begin();
    this.lamps.begin(g.time);
    for (const f of g.threats) {
      if (f.t < 0) continue;
      if (f.kind !== 'hornet') {
        sets[f.kind].put(poseOf(f), f.kind === 'shell' ? 1.3 : 1.15, f.kind === 'shell' ? 1.3 : 1.15);
        continue;
      }
      const pose = poseOf(f, Math.sin(g.time * 6 + f.phase * 9) * 0.55);
      this.hornets.put(pose, g.time * 34 + f.phase, HORNET);
      this.lamps.put(pose, HORNET, f.phase);
    }
    for (const s of g.spears) spear.put(poseOf(s), 1.4, 1.4);
    for (const s of Object.values(this.fast)) s.end();
    this.hornets.end();
    this.lamps.end();
    this.discs.end();
    this.tracers.gun.update(g.rounds.filter((r) => r.by === 'gun'), AIR.seat.gun);
    this.tracers.gate.update(g.rounds.filter((r) => r.by === 'gate'), AIR.seat.gate);
    this.targets(g);
  }
  private weapons(g: AirDefense, dt: number): void {
    const { gun, gate } = g.aim;
    this.mount.rotation.y = gun.yaw;
    this.q.setFromEuler(this.e.set(gun.pitch, gun.yaw, 0));
    [-1, 1].forEach((s, i) => {
      const k = (this.kick[i] = Math.max(0, this.kick[i]! - dt * 13));
      this.tip.set(s * 0.72, 0, k * 0.2).applyQuaternion(this.q);
      this.barrels.setMatrixAt(i, this.m.compose(this.tip.add(AIR.seat.gun as THREE.Vector3), this.q, this.one));
    });
    this.barrels.instanceMatrix.needsUpdate = true;
    this.turret.rotation.y = gate.yaw;
    this.cluster.position.copy(AIR.seat.gate as THREE.Vector3);
    this.cluster.position.y -= 1.15;
    this.cluster.rotation.set(gate.pitch, gate.yaw, (this.cluster.rotation.z + dt * (g.gate.heat > 1 ? 26 : 2)) % 6.2832, 'YXZ');
    this.cluster.updateMatrixWorld();
  }
  private targets(g: AirDefense): void {
    const goals = [...new Set(g.threats.filter((f) => f.kind === 'shell').map((f) => f.goal))].slice(0, 4);
    this.rings.count = goals.length;
    this.rings.visible = goals.length > 0;
    goals.forEach((id, i) => {
      const { lot } = g.city.buildings[id]!;
      const eta = Math.min(...g.threats.filter((f) => f.goal === id && f.kind === 'shell').map((f) => g.eta(f)));
      this.rings.setMatrixAt(i, place(lot.x, lot.h + 1.4, lot.z, 0, 9 + Math.min(eta, 6) * 2.2 + Math.sin(g.time * 12) * 0.5));
    });
    this.rings.instanceMatrix.needsUpdate = true;
  }
}
