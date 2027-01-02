import * as THREE from 'three';
import type { Sim, Soldier } from '../core/sim';
import { clamp, damp, smooth, type Team } from '../core/math';
import { PHYS } from '../core/physics';
import { BOT_NADE } from '../core/ai';
import type { WeaponId } from '../core/weapons';
import { GeoBuilder, NOISE_GLSL } from './build';

/** 매치의 병사 18명 + 상륙 첫 파도와 방벽 위의 단역, 참호전의 돌격대와 수비대 */
const MAX = 128;
/** 이보다 멀면 한 덩이로 된 간소한 몸을 그린다(m, 시야각 75도 기준). 조준경으로 당기면 그만큼 늘어난다. */
const LOD = { far: 44, fov: Math.tan((75 * Math.PI) / 360) } as const;
/** 화면 밖이어도 그리는 둘레와, 그림자까지 본 몸의 반지름(m) */
const CULL = { near: 7, r: 4 } as const;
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
// 채도를 낮춘 전투복. 팀은 헬멧 띠·완장·어깨 표식의 선명한 색으로 가린다.
const PAL: Record<Team, Palette> = {
  ally: { cloth: 0x566a7e, cloth2: 0x44566a, vest: 0x262f3b, pouch: 0x323e4d, helmet: 0x34465a, accent: 0x2f9dff, skin: 0xd6a27c },
  enemy: { cloth: 0x8a6a50, cloth2: 0x705440, vest: 0x3a2a25, pouch: 0x4c382f, helmet: 0x5c3a30, accent: 0xff4630, skin: 0xc69470 },
};
const BLACK = 0x1c1c1f;

/** 쓰러질 때 튀는 장구 조각 색 */
export const gearColors = (t: Team): number[] => [PAL[t].helmet, PAL[t].vest, PAL[t].accent];

/** 오른손에 쥔 총. 원점은 팔과 같은 어깨 관절. */
const gunGeo = (): THREE.BufferGeometry =>
  new GeoBuilder(false, 0.45)
    .b(0.1, -0.06, -0.34, 0.05, 0.095, 0.4, 0x26282d)
    .b(0.1, -0.07, -0.02, 0.045, 0.1, 0.24, 0x2d3035)
    .b(0.1, -0.06, -0.64, 0.052, 0.068, 0.24, 0x4d4334)
    .tube(0.1, -0.05, -0.86, 0.013, 0.24, 0x141518, 8)
    .tube(0.1, -0.05, -0.97, 0.018, 0.05, 0x1b1c20, 8)
    .b(0.1, -0.19, -0.39, 0.036, 0.2, 0.075, 0x1b1c1f, -0.2)
    .b(0.1, -0.16, -0.2, 0.034, 0.11, 0.05, 0x1b1c1f, 0.3)
    .b(0.1, 0.02, -0.32, 0.04, 0.05, 0.12, 0x121316)
    .build();
/** 총열 길이로 총기를 구분한다 */
const GUN_LEN: Record<WeaponId, number> = { rifle: 1, dmr: 1.2, shotgun: 1.06, smg: 0.74 };

/** 멀리서 보는 몸: 총을 겨눈 한 덩이 */
const farGeo = (p: Palette): THREE.BufferGeometry =>
  new GeoBuilder(false, 0.5)
    .b(0, 1.16, 0, 0.42, 0.62, 0.3, p.vest).b(0, 1.2, 0.24, 0.3, 0.4, 0.17, p.pouch).b(0, 0.82, 0, 0.36, 0.14, 0.26, p.cloth2)
    .b(-0.26, 1.28, -0.16, 0.13, 0.3, 0.42, p.cloth).b(0.26, 1.28, -0.12, 0.13, 0.3, 0.36, p.cloth).b(-0.26, 1.36, -0.02, 0.14, 0.09, 0.15, p.accent).b(0.26, 1.36, -0.02, 0.14, 0.09, 0.15, p.accent)
    .b(-0.1, 0.4, -0.04, 0.16, 0.78, 0.18, p.cloth).b(0.1, 0.4, 0.05, 0.16, 0.78, 0.18, p.cloth2)
    .b(0, 1.58, -0.01, 0.19, 0.2, 0.2, p.skin).b(0, 1.68, 0.01, 0.29, 0.16, 0.32, p.helmet).b(0, 1.63, 0.01, 0.3, 0.04, 0.33, p.accent)
    .b(0.08, 1.34, -0.55, 0.06, 0.1, 0.84, BLACK)
    .build();
/** 각 부위 원점은 관절 위치, 정면은 -z */
function parts(p: Palette): Record<Part, THREE.BufferGeometry> {
  const gear = (): GeoBuilder => new GeoBuilder(false, 0.5);
  const torso = gear()
    // 골반, 허리띠, 몸통
    .ball(0, 0.04, 0, 0.19, p.cloth2, 10, 1, 0.72, 0.72)
    .cyl({ x: 0, y: 0.13, z: 0, r0: 0.185, r1: 0.19, h: 0.06, c: 0x2b2622, seg: 10 }, 1, true)
    .limb(0, 0.14, 0, 0, 0.5, 0, 0.165, 0.185, p.cloth, 10, 0)
    // 방탄 조끼: 앞판·뒤판·어깨끈
    .b(0, 0.37, -0.115, 0.33, 0.36, 0.11, p.vest)
    .b(0, 0.37, 0.115, 0.33, 0.36, 0.11, p.vest)
    .b(-0.12, 0.555, 0, 0.07, 0.035, 0.3, p.vest).b(0.12, 0.555, 0, 0.07, 0.035, 0.3, p.vest)
    .b(-0.185, 0.3, 0, 0.03, 0.16, 0.2, p.pouch).b(0.185, 0.3, 0, 0.03, 0.16, 0.2, p.pouch)
    // 탄입대 셋, 무전기와 안테나, 팀 표식
    .b(-0.105, 0.25, -0.19, 0.085, 0.15, 0.06, p.pouch).b(0, 0.25, -0.19, 0.085, 0.15, 0.06, p.pouch).b(0.105, 0.25, -0.19, 0.085, 0.15, 0.06, p.pouch)
    .b(-0.105, 0.33, -0.2, 0.09, 0.03, 0.065, BLACK).b(0, 0.33, -0.2, 0.09, 0.03, 0.065, BLACK).b(0.105, 0.33, -0.2, 0.09, 0.03, 0.065, BLACK)
    .b(-0.09, 0.47, -0.175, 0.12, 0.055, 0.02, p.accent)
    .b(0.115, 0.47, -0.185, 0.06, 0.11, 0.045, BLACK)
    .b(0.14, 0.66, -0.17, 0.012, 0.3, 0.012, BLACK)
    // 배낭과 말아 올린 깔개
    .b(0, 0.34, 0.24, 0.3, 0.36, 0.15, p.pouch)
    .b(0, 0.25, 0.33, 0.22, 0.16, 0.05, p.vest)
    .cyl({ x: 0, y: 0.56, z: 0.24, r0: 0.065, r1: 0.065, h: 0.32, c: 0x8d7c5c, seg: 8, rz: Math.PI / 2 }, 1, true)
    // 어깨와 목
    .ball(-0.215, 0.5, 0, 0.095, p.cloth, 6).ball(0.215, 0.5, 0, 0.095, p.cloth, 6)
    .b(-0.25, 0.5, 0, 0.05, 0.09, 0.12, p.accent).b(0.25, 0.5, 0, 0.05, 0.09, 0.12, p.accent)
    .limb(0, 0.52, 0, 0, 0.64, 0, 0.062, 0.055, p.skin, 6, 0)
    .build();
  const dome = new THREE.SphereGeometry(0.142, 12, 6, 0, Math.PI * 2, 0, Math.PI * 0.56);
  const at = (x: number, y: number, z: number, sx = 1, sy = 1, sz = 1): THREE.Matrix4 => new THREE.Matrix4().makeScale(sx, sy, sz).setPosition(x, y, z);
  const head = gear()
    .ball(0, 0.125, 0, 0.105, p.skin, 10, 0.95, 1.12, 1)
    // 목 토시, 헬멧과 챙, 팀 띠
    .ball(0, 0.07, 0.005, 0.108, p.cloth2, 10, 1, 0.75, 1)
    .geo(dome, at(0, 0.15, 0.012, 1, 0.98, 1.13), p.helmet, 1, true)
    .cyl({ x: 0, y: 0.158, z: 0.012, r0: 0.146, r1: 0.146, h: 0.026, c: p.accent, seg: 12 }, 1, true)
    .b(0, 0.168, -0.155, 0.17, 0.02, 0.06, p.helmet, 0.25)
    // 고글, 귀마개, 야간 장비 받침
    .b(0, 0.135, -0.098, 0.165, 0.055, 0.04, 0x15171c)
    .b(0, 0.137, -0.121, 0.13, 0.034, 0.008, 0x3c4a5a)
    .b(-0.125, 0.12, 0.02, 0.04, 0.1, 0.085, BLACK).b(0.125, 0.12, 0.02, 0.04, 0.1, 0.085, BLACK)
    .b(0, 0.255, -0.13, 0.05, 0.04, 0.03, BLACK)
    .build();
  // 두 팔을 한 덩어리로 (조준 피치에 맞춰 회전). 오른손은 손잡이, 왼손은 총열 덮개를 쥔다.
  const arms = gear()
    .limb(0.25, 0.02, 0, 0.25, -0.23, -0.08, 0.068, 0.058, p.cloth, 6, 2)
    .limb(0.25, -0.23, -0.08, 0.13, -0.17, -0.29, 0.056, 0.046, p.cloth2, 6, 0)
    .ball(0.115, -0.165, -0.31, 0.052, 0x25221f, 6)
    .limb(-0.25, 0.02, 0, -0.21, -0.13, -0.26, 0.068, 0.058, p.cloth, 6, 2)
    .limb(-0.21, -0.13, -0.26, 0.03, -0.13, -0.54, 0.056, 0.046, p.cloth2, 6, 0)
    .ball(0.05, -0.13, -0.56, 0.052, 0x25221f, 6)
    // 완장
    .limb(0.25, -0.05, -0.02, 0.25, -0.12, -0.045, 0.072, 0.07, p.accent, 6, 0)
    .limb(-0.243, -0.03, -0.06, -0.232, -0.07, -0.13, 0.072, 0.07, p.accent, 6, 0)
    .build();
  const thigh = gear()
    .limb(0, 0, 0, 0, -0.42, 0, 0.098, 0.078, p.cloth, 6, 1)
    .b(0.092, -0.17, 0, 0.045, 0.17, 0.12, p.pouch)
    .build();
  const shin = gear()
    .limb(0, 0, 0, 0, -0.35, 0.012, 0.074, 0.056, p.cloth2, 6, 1)
    // 무릎 보호대, 군화
    .ball(0, 0, -0.045, 0.075, p.vest, 6, 0.95, 1.05, 0.75)
    .limb(0, -0.3, 0.012, 0, -0.39, 0.012, 0.064, 0.064, 0x2a241f, 6, 0)
    .b(0, -0.395, -0.035, 0.115, 0.09, 0.27, 0x2a241f)
    .b(0, -0.43, -0.035, 0.12, 0.025, 0.28, 0x151312)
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
const flash = new THREE.Color();
const sight = new THREE.Frustum();
const ball = new THREE.Sphere(new THREE.Vector3(), CULL.r);
const trs = (m: THREE.Matrix4, x: number, y: number, z: number, rx: number, ry: number, rz: number): THREE.Matrix4 =>
  m.compose(p.set(x, y, z), q.setFromEuler(e.set(rx, ry, rz)), one);

/** 그리는 데 필요한 것만 추린 병사. 규칙에 끼지 않는 단역도 같은 몸으로 그린다. */
export type Figure = Pick<Soldier, 'id' | 'team' | 'x' | 'y' | 'z' | 'yaw' | 'pitch' | 'height' | 'alive' | 'ads' | 'diedAt' | 'shotAt' | 'hurtAt' | 'chute'> & {
  /** 배를 깔고 엎드림, 다쳐서 누워 기다림 */
  prone?: boolean;
  wounded?: boolean;
  brain: { windT: number } | null;
  loadout: { reloadT: number; def: { id: WeaponId } };
};

interface Pose {
  phase: number;
  run: number;
  crouch: number;
  lie: number;
  /** 마지막으로 그린 프레임. 오래된 것은 버린다. */
  seen: number;
  x: number;
  z: number;
  /** 쓰러지며 놓친 총 */
  drop: { p: THREE.Vector3; v: THREE.Vector3; ry: number; roll: number; spin: number } | null;
}

/** 두 팀 병사 전원을 부위별 InstancedMesh 5개와 총 1개로 그린다. 팀 색은 셰이더에서 고른다. */
export class SoldierView {
  readonly group = new THREE.Group();
  private readonly meshes: Record<Part, THREE.InstancedMesh>;
  private readonly far: THREE.InstancedMesh;
  /** 그림자는 가까운 몸도 간소한 한 덩이로 드리운다: 앞쪽이 먼 몸, 그 뒤가 가까운 몸 */
  private readonly cast = { far: 0, all: 0 };
  private readonly shades = new Float32Array(MAX * 16);
  private frame = 0;
  /** 이번 프레임에 그린 수: 가까운 몸, 먼 몸, 화면 밖이라 건너뛴 몸 */
  readonly drawn = { near: 0, far: 0, culled: 0 };
  private readonly teams: THREE.InstancedBufferAttribute[] = [];
  private readonly poses = new Map<number, Pose>();
  private readonly marks: THREE.InstancedMesh;
  private readonly guns: THREE.InstancedMesh;
  /** 열상으로 보는 정도 0..1. 살아 있는 적의 온몸이 달아오르고, 쓰러지면 천천히 식는다. */
  heat = 0;

  constructor() {
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const skin = mat.clone();
    skin.onBeforeCompile = (s) => {
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec3 aFoe; attribute float aTeam; varying vec3 vCamo;')
        .replace('#include <color_vertex>', '#include <color_vertex>\nvColor.rgb = mix(color, aFoe, aTeam) * instanceColor; vCamo = position;');
      // 몸에 붙어 움직이는 얼룩 위장. 장구와 살갗에는 때처럼 옅게 앉는다.
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', /* glsl */ `#include <common>
          varying vec3 vCamo;
          ${NOISE_GLSL}`)
        .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
          float cBlot = sNoise(vCamo.xy * 15.0 + vCamo.z * 9.0) * 0.65 + sNoise(vCamo.zy * 37.0 + vCamo.x * 21.0) * 0.35;
          diffuseColor.rgb *= 0.86 + smoothstep(0.4, 0.56, cBlot) * 0.24;`);
    };
    const [own, foe] = [parts(PAL.ally), parts(PAL.enemy)];
    const crew = (geo: THREE.BufferGeometry, other: THREE.BufferGeometry, n: number, cast = false): THREE.InstancedMesh => {
      geo.setAttribute('aFoe', other.getAttribute('color'));
      geo.setAttribute('aTeam', new THREE.InstancedBufferAttribute(new Float32Array(n), 1));
      const m = new THREE.InstancedMesh(geo, skin, n);
      m.castShadow = cast;
      m.receiveShadow = true;
      m.frustumCulled = false;
      for (let i = 0; i < n; i++) m.setColorAt(i, flash.setScalar(1));
      this.group.add(m);
      return m;
    };
    this.meshes = Object.fromEntries((Object.keys(own) as Part[]).map((key) => [key, crew(own[key], foe[key], key === 'thigh' || key === 'shin' ? MAX * 2 : MAX)])) as unknown as Record<Part, THREE.InstancedMesh>;
    this.teams.push(...Object.values(this.meshes).map((m) => m.geometry.getAttribute('aTeam') as THREE.InstancedBufferAttribute));
    this.far = crew(farGeo(PAL.ally), farGeo(PAL.enemy), MAX * 2, true);
    this.far.onBeforeShadow = () => void (this.far.count = this.cast.all);
    this.far.onBeforeRender = () => void (this.far.count = this.cast.far);
    this.guns = new THREE.InstancedMesh(gunGeo(), mat, MAX);
    this.guns.frustumCulled = false;
    this.group.add(this.guns);
    // 아군 머리 위 표식
    const tri = new THREE.BufferGeometry();
    tri.setAttribute('position', new THREE.Float32BufferAttribute([-0.13, 0.16, 0, 0, 0, 0, 0.13, 0.16, 0, -0.13, 0.2, 0, 0.13, 0.2, 0, 0.13, 0.16, 0, -0.13, 0.2, 0, 0.13, 0.16, 0, -0.13, 0.16, 0], 3));
    this.marks = new THREE.InstancedMesh(tri, new THREE.MeshBasicMaterial({ color: 0x5cc0ff, side: THREE.DoubleSide, fog: false, toneMapped: false, depthTest: false, transparent: true, forceSinglePass: true, opacity: 0.85 }), MAX);
    this.marks.frustumCulled = false;
    this.marks.renderOrder = 8;
    this.group.add(this.marks);
  }

  /** 3인칭 병사의 총구 위치 */
  muzzle(s: Figure, out: THREE.Vector3): THREE.Vector3 {
    const y = s.y + HIP * (s.height / PHYS.height) + 0.46;
    out.set(0.1, 0, -1).applyEuler(e.set(s.pitch, 0, 0));
    const c = Math.cos(s.yaw);
    const n = Math.sin(s.yaw);
    return out.set(s.x + out.x * c + out.z * n, y + out.y, s.z - out.x * n + out.z * c);
  }

  /** extras: 단역들. 저마다의 시계(clock)로 움직이고, 쓰러진 자리에 그대로 남으며 머리 위 표식이 없다. */
  update(sim: Pick<Sim, 'soldiers' | 'time' | 'demo'>, dt: number, camera: THREE.Camera, extras: readonly Figure[] = [], clock = 0): void {
    const mesh = this.meshes;
    let count = 0;
    let mark = 0;
    let far = 0;
    let culled = 0;
    this.frame++;
    sight.setFromProjectionMatrix(a.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const fov = (camera as THREE.PerspectiveCamera).fov ?? 75;
    const reach = (LOD.far * LOD.fov) / Math.tan((fov * Math.PI) / 360);
    const rim = this.far.geometry.getAttribute('aTeam') as THREE.InstancedBufferAttribute;
    const place = (s: Figure, extra: boolean): void => {
      const now = extra ? clock : sim.time;
      // 1인칭인 플레이어는 쓰러졌을 때만 보인다
      if (!s.brain && (s.alive || sim.demo)) return;
      let o = this.poses.get(s.id);
      if (!o) this.poses.set(s.id, (o = { phase: s.id, run: 0, crouch: 0, lie: 0, seen: 0, x: s.x, z: s.z, drop: null }));
      o.seen = this.frame;
      const dead = !s.alive;
      const away = camera.position.distanceTo(ball.center.set(s.x, s.y + 1, s.z));
      if ((away > CULL.near && !sight.intersectsSphere(ball)) || (away > reach ? far : count) >= MAX) {
        culled++;
        o.x = s.x;
        o.z = s.z;
        return;
      }
      const side = s.team === 'enemy' ? 1 : 0;
      const plain = away > reach;
      const i = plain ? far++ : count++;
      if (plain) rim.setX(i, side);
      else for (const t of this.teams) for (let j = i * (t.count / MAX); j < (i + 1) * (t.count / MAX); j++) t.setX(j, side);
      const since = now - s.diedAt;
      const moved = Math.min(1, Math.hypot(s.x - o.x, s.z - o.z));
      o.x = s.x;
      o.z = s.z;
      // 낙하산에 매달린 동안에는 뛰는 자세가 아니라 두 팔을 들고 다리를 늘어뜨린다
      const hang = s.chute ? 1 : 0;
      const speed = dt > 0 && !hang ? moved / dt : 0;
      const k = damp(10, dt);
      o.phase += moved * 2.35;
      o.run += (clamp(speed / PHYS.sprint, 0, 1) - o.run) * k;
      o.crouch += ((s.height < 1.6 && !dead && !s.prone && !s.wounded ? 1 : 0) - o.crouch) * k;
      o.lie += ((s.prone && !dead ? 1 : 0) - o.lie) * k;

      // 쓰러짐: 뒤로 넘어간 뒤 바닥으로 가라앉는다
      const fall = dead || s.wounded ? smooth(0, 0.45, since) : 0;
      const sink = dead && !extra ? smooth(3.4, 4.8, since) * 0.6 : 0;
      const bob = Math.abs(Math.sin(o.phase)) * 0.05 * o.run;
      const hip = HIP - o.crouch * 0.36 + bob;
      trs(base, s.x, s.y - sink, s.z, 0, s.yaw, 0);
      // 엎드리면 허리를 축으로 앞으로 눕는다
      trs(a, 0, fall * 0.13 + o.lie * 0.14, o.lie * 0.8, fall * 1.5 - o.lie * 1.44, fall * 0.4 * (s.id % 2 ? 1 : -1), 0);
      base.multiply(a);

      // 피격 섬광. 적은 붉게 번쩍여 맞았는지 멀리서도 보인다.
      const foe = s.team === 'enemy';
      const hurt = Math.max(0, 1 - (now - s.hurtAt) * (foe ? 5 : 9));
      // 열상에서는 맞은 빛 대신 체온이 보인다
      const warm = foe && this.heat ? this.heat * (dead ? Math.max(0, 1 - since / 12) : 1) : 0;
      if (foe) flash.setRGB(1 + hurt * 4.5, 1 - hurt * 0.6, 1 - hurt * 0.7);
      else flash.setScalar(1 + hurt * 2.4);
      if (plain) {
        // 먼 몸은 한 덩이라 앉으면 눌러 줄인다
        base.multiply(b.makeScale(1, 1 - o.crouch * 0.28, 1));
        this.far.setMatrixAt(i, base);
        if (warm) flash.setRGB(1 + warm * 44, 1 + warm * 38, 1 + warm * 30);
        this.far.setColorAt(i, flash);
        return;
      }

      // 그림자를 드리울 간소한 몸
      a.copy(base).multiply(b.makeScale(1, 1 - o.crouch * 0.28, 1)).toArray(this.shades, i * 16);

      // 피격 경직: 상체가 뒤로 젖혀졌다 돌아온다
      const hit = clamp((now - s.hurtAt) / 0.36, 0, 1);
      const flinch = dead ? 0 : Math.sin(Math.PI * Math.pow(hit, 0.55));
      const turn = s.id % 2 ? 1 : -1;
      const lean = -o.run * 0.24 - o.crouch * 0.16 + flinch * 0.36;
      trs(body, 0, hip, 0, lean, Math.sin(o.phase) * 0.09 * o.run + flinch * 0.42 * turn, flinch * 0.1 * turn).premultiply(base);
      mesh.torso.setMatrixAt(i, body);

      trs(a, 0, 0.62, 0, s.pitch * 0.7 - lean + fall * 0.4 + flinch * 0.3 + o.lie * 1.25, -flinch * 0.3 * turn, 0).premultiply(body);
      mesh.head.setMatrixAt(i, a);
      // 달릴 때는 총을 내리고, 재장전 중엔 기울인다
      const reload = s.loadout.reloadT > 0 ? 0.5 : 0;
      const kick = Math.max(0, 1 - (now - s.shotAt) * 12) * 0.05;
      // 수류탄 투척 준비: 팔을 치켜든다
      const wind = s.brain && s.brain.windT > 0 && !dead ? Math.sin(Math.PI * (1 - s.brain.windT / BOT_NADE.windup) * 0.75) : 0;
      trs(a, 0, 0.5, kick, s.pitch - lean - o.run * (1 - s.ads) * 0.55 - reload - fall * 0.8 + wind * 1.5 - flinch * 0.35 + hang * 1.7 + o.lie * 1.42, o.run * (1 - s.ads) * 0.5 - wind * 0.5, reload * 0.6).premultiply(body);
      mesh.arms.setMatrixAt(i, a);
      if (!dead) o.drop = null;
      else if (!o.drop) {
        p.set(0.1, 0, -0.3).applyMatrix4(a);
        // 화면 밖에서 쓰러졌으면 총은 벌써 땅에 누워 있다
        if (since > 1.2) p.y = s.y;
        o.drop = { p: p.clone(), v: new THREE.Vector3((Math.random() - 0.5) * 2.4, 1.6 + Math.random(), (Math.random() - 0.5) * 2.4), ry: s.yaw, roll: 0, spin: 6 * turn };
      }
      if (o.drop) this.drop(o.drop, s.y, dt);
      // 떨어진 총은 옆으로 누워 있다가 시신과 함께 사라진다
      const g = o.drop;
      if (g) trs(a, g.p.x, g.p.y - sink, g.p.z, 0, g.ry, g.roll);
      a.multiply(b.makeScale(1, 1, GUN_LEN[s.loadout.def.id]));
      this.guns.setMatrixAt(i, a);

      for (let side = 0; side < 2; side++) {
        const w = Math.sin(o.phase + side * Math.PI);
        const sway = hang * (0.32 + Math.sin(now * 1.6 + s.id + side * 2.4) * 0.2);
        const thigh = w * 0.85 * o.run + o.crouch * (side ? 1.25 : 0.35) + fall * (side ? 0.3 : -0.1) + sway;
        const knee = -Math.max(0, -Math.cos(o.phase + side * Math.PI)) * 1.25 * o.run - o.crouch * (side ? 1.35 : 1.5) - fall * 0.25 - sway * 1.6;
        trs(a, side ? 0.1 : -0.1, hip, 0, thigh, 0, (side ? 1 : -1) * 0.04).premultiply(base);
        mesh.thigh.setMatrixAt(i * 2 + side, a);
        trs(b, 0, -THIGH, 0, knee, 0, 0).premultiply(a);
        mesh.shin.setMatrixAt(i * 2 + side, b);
      }
      mesh.torso.setColorAt(i, flash);
      mesh.head.setColorAt(i, flash);
      if (warm) flash.setRGB(1 + warm * 44, 1 + warm * 38, 1 + warm * 30);
      mesh.arms.setColorAt(i, flash);
      if (warm) {
        mesh.torso.setColorAt(i, flash);
        mesh.head.setColorAt(i, flash);
      } else flash.setScalar(1);
      for (let j = i * 2; j < i * 2 + 2; j++) {
        mesh.thigh.setColorAt(j, flash);
        mesh.shin.setColorAt(j, flash);
      }

      if (s.team === 'ally' && s.brain && s.alive && !sim.demo && !extra) {
        const d = away;
        a.compose(p.set(s.x, s.y + 2.05 + d * 0.012, s.z), camera.quaternion, one.setScalar(clamp(d / 13, 0.7, 3.4)));
        one.setScalar(1);
        this.marks.setMatrixAt(mark++, a);
      }
    };
    for (const s of sim.soldiers) place(s, false);
    for (const s of extras) place(s, true);
    for (const t of this.teams) t.needsUpdate = true;
    rim.needsUpdate = true;
    this.fill(mesh.torso, count);
    this.fill(mesh.head, count);
    this.fill(mesh.arms, count);
    this.fill(mesh.thigh, count * 2);
    this.fill(mesh.shin, count * 2);
    this.fill(this.guns, count);
    // 가까운 몸의 그림자는 먼 몸의 뒤에 잇는다
    (this.far.instanceMatrix.array as Float32Array).set(this.shades.subarray(0, count * 16), far * 16);
    this.cast.far = far;
    this.cast.all = far + count;
    this.fill(this.far, far + count);
    this.fill(this.marks, mark);
    this.drawn.near = count;
    this.drawn.far = far;
    this.drawn.culled = culled;
    // 사라진 병사의 자세는 이따금 한꺼번에 버린다
    if (this.frame % 300 === 0) for (const [id, o] of this.poses) if (this.frame - o.seen > 300) this.poses.delete(id);
  }
  /** 앞의 n개만 그린다. 비었으면 그리기 호출도 없다. */
  private fill(m: THREE.InstancedMesh, n: number): void {
    m.count = n;
    m.visible = n > 0;
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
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
