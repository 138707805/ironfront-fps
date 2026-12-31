import * as THREE from 'three';
import { clamp, damp, fitFov, lerp, smooth } from '../../core/math';
import { GUN_IDS, GUNS, type GunId } from '../../mp/loadout';
import { GeoBuilder } from '../build';
import { arm, dmr, gb, mesh, rifle, shotgun, smg, weld, type Rig } from '../viewmodel';

/** 총 다섯 자루의 모습. 손에 든 것은 혼자 하는 게임의 뼈대에 권총을 더했고, 상대의 것은 멀리서 가려지게 단순하다. */
const [STEEL, STEEL2, DARK, WOOD, WOOD2, TEAL, TAN, GREEN] = [0x2b2e34, 0x3b4048, 0x17181c, 0x8a5a34, 0x6b4426, 0x3d5a66, 0xa98658, 0x59664a];

function pistol(): Rig {
  const root = new THREE.Group();
  const b = gb();
  // 아래틀과 손잡이, 방아쇠울
  b.b(0, -0.016, -0.03, 0.03, 0.022, 0.17, STEEL).b(0, -0.032, -0.085, 0.024, 0.014, 0.05, DARK).b(0, -0.075, 0.062, 0.032, 0.1, 0.044, DARK, -0.22).b(0, -0.075, 0.063, 0.0355, 0.07, 0.03, STEEL2, -0.22);
  b.b(0, -0.055, 0.0, 0.01, 0.005, 0.055, STEEL).b(0, -0.043, -0.027, 0.01, 0.026, 0.005, STEEL).b(0, -0.04, 0.008, 0.007, 0.022, 0.008, 0xb06a34, 0.3);
  mesh(b, root);
  // 뒤로 밀리는 슬라이드와 가늠쇠
  const s = gb().b(0, 0.012, -0.03, 0.031, 0.034, 0.2, STEEL2).b(0, 0.0315, -0.03, 0.022, 0.006, 0.19, DARK).tube(0, 0.012, -0.135, 0.0085, 0.02, DARK, 8);
  for (let i = 0; i < 6; i++) for (const k of [-1, 1]) s.b(k * 0.0158, 0.012, 0.03 + i * 0.007, 0.002, 0.026, 0.003, DARK);
  s.b(0, 0.0405, -0.118, 0.0035, 0.012, 0.005, 0xfff0d0).b(-0.0085, 0.0405, 0.058, 0.006, 0.012, 0.007, DARK).b(0.0085, 0.0405, 0.058, 0.006, 0.012, 0.007, DARK).b(0.0163, 0.016, -0.02, 0.002, 0.016, 0.05, 0xa3a7ae);
  const bolt = mesh(s, root);
  const mag = mesh(gb().b(0, -0.05, 0, 0.024, 0.09, 0.032, 0x5a6068, -0.22).b(0, -0.098, 0.012, 0.031, 0.01, 0.042, STEEL2, -0.22), root);
  mag.position.set(0, -0.035, 0.058);
  const left = arm(false, 0.95, -0.62);
  left.position.set(-0.014, -0.082, 0.05);
  const r = arm(true, 0.75, 0.32);
  r.position.set(0.004, -0.066, 0.064);
  root.add(left);
  weld(root, r);
  return { root, mag, bolt, left, muzzle: new THREE.Vector3(0, 0.012, -0.15), sight: new THREE.Vector3(0, 0.0475, 0), hip: new THREE.Vector3(0.125, -0.135, -0.4), adsZ: -0.36, kick: 0.045 };
}
const RIGS: Record<GunId, () => Rig> = { rifle, smg, shotgun, dmr, pistol };

/** 벽에 붙어도 파묻히지 않게 깊이를 앞쪽으로 눌러 그린다 */
function squeeze<M extends THREE.Material>(m: M): M {
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\ngl_Position.z = gl_Position.z * 0.04 - gl_Position.w * 0.96;');
  };
  m.customProgramCacheKey = () => 'mp-hands';
  return m;
}
/** 뼈대의 크기는 이 화각에 맞춰져 있다 */
const RIG_FOV = 56;

export interface Grip {
  id: GunId;
  /** 조준 0..1 */
  ads: number;
  /** 장전이 된 정도 0..1. 하고 있지 않으면 null. */
  reload: number | null;
  /** 바꿔 드는 중 1..0 */
  swap: number;
  speed: number;
  sprint: boolean;
  grounded: boolean;
  /** 이번 프레임에 돌아간 시점(라디안) */
  look: { x: number; y: number };
}
/** 1인칭 손과 총. 카메라에 붙여 쓴다. */
export class HandsView {
  readonly root = new THREE.Group();
  private readonly mat = squeeze(new THREE.MeshLambertMaterial({ vertexColors: true, fog: false, emissive: 0x15171b }));
  private readonly rigs = new Map<GunId, Rig & { rest: { mag: THREE.Vector3; left: THREE.Vector3; bolt: number } }>();
  private cur: GunId = 'rifle';
  private kick = 0;
  private slam = 0;
  private bob = 0;
  private run = 0;
  private lift = 0;
  private throwing = 0;
  private readonly sway = new THREE.Vector2();

  /** 처음 들 때 만든다 */
  private rig(id: GunId) {
    let r = this.rigs.get(id);
    if (!r) {
      const made = RIGS[id]();
      made.root.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        const { material } = o as THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
        o.material = material instanceof THREE.MeshStandardMaterial ? this.mat : squeeze(material);
        o.frustumCulled = false;
      });
      r = { ...made, rest: { mag: made.mag.position.clone(), left: made.left.position.clone(), bolt: made.bolt.position.z } };
      this.rigs.set(id, r);
      this.root.add(made.root);
    }
    return r;
  }
  fired(): void {
    this.kick = Math.min(0.12, this.kick + this.rig(this.cur).kick);
    this.slam = 1;
  }
  threw(): void {
    this.throwing = 1;
  }
  /** 총구의 월드 자리 */
  muzzle(out: THREE.Vector3): THREE.Vector3 {
    const r = this.rig(this.cur);
    return r.root.localToWorld(out.copy(r.muzzle));
  }
  update(g: Grip, dt: number, fov: number, aspect: number): void {
    this.cur = g.id;
    const r = this.rig(g.id);
    for (const [id, q] of this.rigs) q.root.visible = id === g.id;
    // 화각이 달라도 손에 든 것은 같은 크기로 보인다
    this.root.scale.z = Math.tan((fitFov(RIG_FOV, aspect) * Math.PI) / 360) / Math.tan((fov * Math.PI) / 360);
    // 스코프를 들여다보면 총은 치운다
    this.root.visible = !(GUNS[g.id].scope && g.ads > 0.85);
    const pump = g.id === 'shotgun';
    const ads = smooth(0, 1, g.ads);
    const free = 1 - ads * 0.93;
    const pace = g.grounded ? clamp(g.speed / 5, 0, 1.4) : 0;
    this.kick *= Math.exp(-dt * 13);
    this.slam = Math.max(0, this.slam - dt * (pump ? 2.1 : 11));
    this.throwing = Math.max(0, this.throwing - dt * 2.6);
    this.run += (+(g.sprint && g.reload === null) - this.run) * damp(9, dt);
    this.lift += (Math.max(Math.sin(g.swap * Math.PI * 0.5), this.throwing > 0.35 ? 1 : 0) - this.lift) * damp(22, dt);
    this.bob += dt * (3 + g.speed * 1.45);
    this.sway.x += (clamp(g.look.x * 0.9, -0.06, 0.06) - this.sway.x) * damp(9, dt);
    this.sway.y += (clamp(g.look.y * 0.9, -0.05, 0.05) - this.sway.y) * damp(9, dt);

    // 장전: 눕히고 → 탄창을 빼고 → 끼우고 → 노리쇠
    const k = g.reload ?? 1;
    const part = (a: number, b: number, c: number, d: number): number => (g.reload === null ? 0 : smooth(a, b, k) * (1 - smooth(c, d, k)));
    const [tilt, out, rack, grab] = [part(0, 0.16, 0.82, 1), part(0.14, 0.34, 0.42, 0.66), part(0.7, 0.78, 0.8, 0.88), part(0.05, 0.16, 0.66, 0.76)];
    const { root, rest } = r;
    root.position.set(
      lerp(r.hip.x, -r.sight.x, ads) + Math.sin(this.bob) * 0.011 * pace * free * (1 + this.run * 1.7) - this.sway.x * 0.45 * free - this.run * 0.045 - tilt * 0.03,
      lerp(r.hip.y, -r.sight.y, ads) - Math.abs(Math.cos(this.bob)) * 0.012 * pace * free * (1 + this.run * 1.5) + Math.sin(this.bob * 0.5) * 0.0018 * free + this.sway.y * 0.4 * free - this.lift * 0.3 - this.run * 0.03 + tilt * 0.035,
      lerp(r.hip.z, r.adsZ, ads) + this.kick * lerp(1, 0.55, ads) + this.run * 0.05,
    );
    root.rotation.set(
      this.kick * 1.5 * lerp(1, 0.18, ads) + this.sway.y * 0.8 * free + tilt * 0.42 - this.lift * 0.9 - this.run * 0.22,
      lerp(0.045, 0, ads) + this.sway.x * 1.1 * free + this.run * 0.72,
      -tilt * 0.62 + this.sway.x * 0.9 * free + this.run * 0.14,
    );
    const cycle = pump ? (this.slam > 0 ? Math.sin(clamp((0.75 - this.slam) / 0.75, 0, 1) * Math.PI) : 0) : this.slam;
    const back = Math.max(cycle, rack);
    r.bolt.position.z = rest.bolt + back * (pump ? 0.1 : g.id === 'pistol' ? 0.035 : 0.05);
    if (pump) {
      // 산탄을 한 발씩 밀어 넣는다
      const load = g.reload !== null && k > 0.15 && k < 0.72 ? (k * 7) % 1 : 0;
      r.mag.visible = load > 0;
      r.mag.position.set(0, -0.12 + load * 0.085, -0.02 - load * 0.03);
      r.left.position.set(-0.004 - (load ? 0.012 : 0), load ? -0.15 + load * 0.08 : -0.05, load ? -0.03 : -0.33 + back * 0.1);
    } else {
      r.mag.position.y = rest.mag.y - out * 0.34;
      r.mag.rotation.x = out * 0.5;
      r.left.position.set(lerp(rest.left.x, -0.012, grab) + rack * 0.02, lerp(rest.left.y, rest.mag.y - 0.1 - out * 0.34, grab), lerp(rest.left.z, rest.mag.z, grab) + rack * 0.18);
    }
  }
}

/* ---------- 상대가 든 총 ---------- */
/** 원점은 어깨, -z가 앞이다. 다섯 자루의 길이와 굵기와 색이 달라 멀리서도 가려진다. */
function sideGeo(id: GunId): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const grip = (z: number): GeoBuilder => b.b(0.05, -0.1, z, 0.045, 0.16, 0.07, DARK, -0.25);
  switch (id) {
    case 'rifle':
      return grip(-0.24).b(0.05, 0.02, -0.4, 0.06, 0.11, 0.62, STEEL).b(0.05, 0.015, -0.6, 0.068, 0.085, 0.24, TAN).b(0.05, -0.12, -0.4, 0.05, 0.2, 0.09, DARK, 0.2).tube(0.05, 0.03, -0.86, 0.02, 0.3, DARK, 5).b(0.05, 0.02, -0.02, 0.06, 0.12, 0.2, TAN).b(0.05, 0.1, -0.36, 0.04, 0.06, 0.08, DARK).build();
    case 'smg':
      return grip(-0.24).b(0.05, 0.02, -0.36, 0.065, 0.11, 0.4, TEAL).b(0.05, -0.16, -0.38, 0.04, 0.28, 0.06, DARK).tube(0.05, 0.02, -0.62, 0.024, 0.14, DARK, 5).b(0.05, -0.01, -0.08, 0.03, 0.05, 0.18, STEEL2).build();
    case 'shotgun':
      return grip(-0.2).b(0.05, 0.02, -0.34, 0.065, 0.1, 0.34, STEEL).b(0.05, -0.01, -0.66, 0.08, 0.08, 0.2, WOOD).tube(0.05, 0.045, -0.76, 0.026, 0.56, DARK, 5).tube(0.05, -0.005, -0.7, 0.022, 0.44, STEEL2, 5).b(0.05, -0.03, -0.02, 0.06, 0.13, 0.26, WOOD2, 0.1).build();
    case 'dmr':
      return grip(-0.24).b(0.05, 0.02, -0.42, 0.06, 0.11, 0.7, GREEN).tube(0.05, 0.03, -1.0, 0.019, 0.56, DARK, 5).tube(0.05, 0.03, -1.28, 0.03, 0.08, STEEL2, 5).tube(0.05, 0.135, -0.38, 0.036, 0.32, DARK, 6).b(0.05, 0.09, -0.38, 0.03, 0.06, 0.16, STEEL).b(0.05, 0.0, 0.02, 0.06, 0.15, 0.26, GREEN).b(0.05, -0.09, -0.42, 0.05, 0.1, 0.09, DARK).build();
    case 'pistol':
      return b.b(0.05, -0.05, -0.5, 0.045, 0.14, 0.07, DARK, -0.2).b(0.05, 0.035, -0.56, 0.05, 0.065, 0.24, STEEL2).b(0.05, 0.0, -0.55, 0.04, 0.03, 0.2, DARK).build();
  }
}
/** 상대들의 총. 자루마다 드로우콜 한 번이고, 아무도 들지 않은 것은 그리지 않는다. */
export class SideArms {
  readonly group = new THREE.Group();
  private readonly meshes: Record<GunId, THREE.InstancedMesh>;
  constructor(max: number) {
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true, emissive: 0x1a1c20 });
    const make = (id: GunId): THREE.InstancedMesh => {
      const m = new THREE.InstancedMesh(sideGeo(id), mat, max);
      m.frustumCulled = false;
      m.castShadow = true;
      this.group.add(m);
      return m;
    };
    this.meshes = { rifle: make('rifle'), smg: make('smg'), shotgun: make('shotgun'), dmr: make('dmr'), pistol: make('pistol') };
    this.begin();
  }
  begin(): void {
    for (const id of GUN_IDS) this.meshes[id].count = 0;
  }
  put(id: GunId, arms: THREE.Matrix4): void {
    const m = this.meshes[id];
    if (m.count < m.instanceMatrix.count) m.setMatrixAt(m.count++, arms);
  }
  end(): void {
    for (const id of GUN_IDS) {
      const m = this.meshes[id];
      m.visible = m.count > 0;
      m.instanceMatrix.needsUpdate = true;
    }
  }
}
