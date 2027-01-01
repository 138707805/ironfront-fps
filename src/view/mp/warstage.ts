import * as THREE from 'three';
import { CLEAR, ENVIRONMENTS, SEA_DAWN, type Environment } from '../../core/environment';
import { mulberry32, wrapAngle, type Vec3 } from '../../core/math';
import { topAt } from '../../core/solids';
import { OPS, type Op, type OpId, type WarPiece, type WarShape, type Zone } from '../../mp/ops';
import { TANK } from '../../mp/tank';
import type { SeenTank } from '../../mp/warplay';
import { addSurface, GeoBuilder } from '../build';
import { HIDE, pool } from '../front';
import type { Fx } from '../fx';
import { hullGeo, trackGeo, trackMaterial, turretGeo, type Paint } from '../tank';
import { canvasTexture } from '../textures';
import { TEAM_HEX, type Stage } from './stage';

/* 전술 모드의 그림: 전장 셋과 전차, 낙하산, 거점. 전술 모드 방에서만 만들고, 협동 작전의 전장(coopstage.ts)도 이 솜씨로 짓는다. */
const [CEMENT, CEMENT2, DARK, IRON, RUST, SAND, GRASS, GRASS2, EARTH, EARTH2, STEEL] = [0xa39f94, 0x827f76, 0x14161a, 0x2f3339, 0x6b4733, 0xb39a6c, 0x6a7443, 0x59633a, 0x71593f, 0x5b4733, 0x5c6a72];
/** 경계 담이 낮은 하늘을 가리지 않게 해를 조금 올린다 */
export const LIGHT: Record<OpId, Environment> = {
  beach: { ...SEA_DAWN, label: '새벽 해안', sunY: 0.5, fog: 0.0024, lowFog: 0.0008, sky: { ...SEA_DAWN.sky, power: 2.2 }, ambient: { ...SEA_DAWN.ambient, power: 0.75 } },
  air: { ...CLEAR, label: '고지 시가지', sunY: 0.95, fog: 0.0018, lowFog: 0, ambient: { ...CLEAR.ambient, power: 0.7 } },
  at: { ...ENVIRONMENTS.overcast, label: '돌파로', rain: 0, fog: 0.0042, lowFog: 0.001 },
};
/** 전장을 짓는 데 쓰는 만큼의 임무 표 */
export type Scape = Pick<Op, 'field' | 'tanks' | 'drops' | 'zone' | 'exit' | 'attack' | 'shore'> & {
  /** 풀밭인지 흙인지 */
  grass: boolean;
  /** 해안에 얹힌 상륙정의 가운데 */
  boats: readonly { x: number; z: number }[];
};
const scapeOf = (id: OpId): Scape => ({ ...OPS[id], grass: id === 'air', boats: id === 'beach' ? [-10, 10].map((z) => ({ x: 27, z })) : [] });
type Ctx = CanvasRenderingContext2D;
/** 전장 바닥을 칠하는 붓. 캔버스의 오른쪽이 +x, 아래쪽이 +z다. */
export function brushes(half: number, seed: number) {
  const size = 1024;
  const k = size / (half * 2);
  const at = (v: number): number => (v + half) * k;
  const rng = mulberry32(seed);
  const stain = (c: Ctx, n: number, colors: readonly string[], big: number, alpha: number): void => {
    for (let i = 0; i < n; i++) {
      c.fillStyle = `rgba(${colors[Math.floor(rng() * colors.length)]},${alpha * (0.4 + rng())})`;
      c.beginPath();
      c.ellipse(rng() * size, rng() * size, 6 + rng() * big, 4 + rng() * big * 0.45, rng() * 3, 0, 7);
      c.fill();
    }
  };
  /** 궤도 자국이 난 길 */
  const road = (c: Ctx, pts: readonly { x: number; z: number }[], wide: number, color: string): void => {
    for (const [w, style, off] of [[wide, color, 0], [0.5, 'rgba(38,30,22,.28)', -1.2], [0.5, 'rgba(38,30,22,.28)', 1.2]] as const) {
      c.strokeStyle = style;
      c.lineWidth = w * k;
      c.lineJoin = c.lineCap = 'round';
      c.beginPath();
      pts.forEach((p, i) => (i ? c.lineTo(at(p.x), at(p.z) + off * k) : c.moveTo(at(p.x), at(p.z) + off * k)));
      c.stroke();
    }
  };
  return { size, k, at, stain, road };
}
const floorOf = (id: OpId) => (): THREE.CanvasTexture => {
  const op = OPS[id];
  const { size, k, at, stain, road } = brushes(op.field.half, 0x77 + id.length);
  return canvasTexture(size, size, (c) => {
    c.fillStyle = { beach: '#b59b70', air: '#717a4c', at: '#6e5b45' }[id];
    c.fillRect(0, 0, size, size);
    stain(c, 460, { beach: ['146,118,78', '206,184,142'], air: ['84,92,50', '146,138,92', '104,86,58'], at: ['74,58,42', '132,112,84', '92,84,70'] }[id], 58, 0.13);
    if (id === 'beach') {
      // 물에 젖은 모래와 물결 자국
      const wet = c.createLinearGradient(at(10), 0, at(19), 0);
      wet.addColorStop(0, 'rgba(92,76,54,0)');
      wet.addColorStop(1, 'rgba(70,60,46,.72)');
      c.fillStyle = wet;
      c.fillRect(at(10), 0, size, size);
      road(c, [{ x: 30, z: 0 }, { x: -12, z: 0 }], 4.4, 'rgba(120,98,66,.3)');
    }
    if (id === 'air') {
      for (const s of [-1, 1]) road(c, [{ x: -34, z: s * 11.5 }, { x: 34, z: s * 11.5 }], 5, '#83827c');
      road(c, [{ x: -34, z: 0 }, { x: 4, z: 0 }], 7, '#83827c');
      road(c, [{ x: 1.6, z: -34 }, { x: 1.6, z: 34 }], 4.6, '#7b7a75');
      c.fillStyle = '#9a958a';
      c.beginPath();
      c.arc(at(op.zone.x), at(op.zone.z), 9 * k, 0, 7);
      c.fill();
      stain(c, 260, ['40,42,44', '190,184,168'], 40, 0.07);
    }
    if (id === 'at') {
      for (const t of op.tanks) if (t.lane) road(c, [t, ...t.lane], 5.4, 'rgba(96,86,72,.75)');
      stain(c, 200, ['48,38,28', '126,112,90'], 46, 0.1);
    }
  });
};
const OLD: readonly WarShape[] = ['edge', 'trench', 'bags', 'crate', 'wall', 'pillar', 'slab', 'block', 'barrier', 'deck', 'post', 'ramp', 'stair'];
/** 마당을 짓던 솜씨로 지을 수 있는 것만 넘긴다. 나머지는 warGeo가 짓는다. */
export const stageWith = ({ field: { half, solids, spawns }, shore }: Pick<Op, 'field' | 'shore'>, light: Environment, floor: Stage['floor']): Stage =>
  ({ half, light, paved: false, solids: solids.filter((s) => OLD.includes(s.prop)) as unknown as Stage['solids'], spawns, floor, ...(shore !== undefined && { open: true as const }) });
export const warStageOf = (id: OpId): Stage => stageWith(OPS[id], LIGHT[id], floorOf(id));

/** 한쪽이 바닥까지 기운 덩이 */
function wedge(s: WarPiece, w: number, h: number, d: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const [axis, up] = [s.ramp?.[0] === 'x' ? 0 : 2, s.ramp?.[1] === '+' ? 1 : -1];
  if (s.ramp) for (let i = 0; i < p.count; i++) if (p.getY(i) > 0 && p.getComponent(i, axis) * up < 0) p.setY(i, -h / 2);
  return g;
}
const m4 = new THREE.Matrix4();
/** 둔덕·토치카·방파제·장애물·철조망·잔해·상륙정. 지오메트리 하나로 합친다. */
function warGeo({ field, grass, boats, attack }: Scape): THREE.BufferGeometry {
  const rng = mulberry32(0x26a);
  const b = new GeoBuilder(true);
  const [soil, soil2] = grass ? [GRASS, GRASS2] : [EARTH, EARTH2];
  for (const s of field.solids as readonly WarPiece[]) {
    const [w, h, d] = [s.x1 - s.x0, s.y1 - s.y0, s.z1 - s.z0];
    const [x, y, z] = [(s.x0 + s.x1) / 2, (s.y0 + s.y1) / 2, (s.z0 + s.z1) / 2];
    const along = w > d;
    const spot = (): [number, number] => [s.x0 + rng() * w, s.z0 + rng() * d];
    switch (s.prop) {
      case 'ridge':
        b.geo(wedge(s, w, h, d), m4.makeTranslation(x, y, z), soil);
        // 흙덩이와 돌
        for (let i = 0; i < (w * d) / 7; i++) {
          const [px, pz] = spot();
          b.b(px, topAt(s, px, pz) + 0.01, pz, 0.2 + rng() * 0.7, 0.07, 0.2 + rng() * 0.5, rng() < 0.7 ? soil2 : CEMENT2, 0, rng() * 3);
        }
        break;
      case 'bunker':
        b.b(x, y, z, w, h, d, CEMENT);
        if (h < 0.7 && s.y0 > 2) b.b(x, s.y1 + 0.08, z, w - 0.7, 0.16, d - 0.7, SAND).b(x, s.y0 + 0.06, z, w + 0.14, 0.12, d + 0.14, CEMENT2);
        else if (s.y0 > 1) b.b(x, s.y0 + 0.03, z, w + 0.06, 0.07, d, DARK);
        break;
      case 'seawall':
        b.b(x, y, z, w, h, d, CEMENT2).b(x, s.y1 - 0.08, z, w + 0.12, 0.16, d + 0.06, CEMENT).b(s.x1 + 0.1, h * 0.36, z, 0.5, h * 0.72, d, CEMENT2, 0, 0, 0.35);
        break;
      case 'hedgehog':
        for (const [rx, rz] of [[0.85, 0.62], [-0.85, 0.62], [0, -0.95]] as const) b.b(x, 0.56, z, 0.13, 1.75, 0.13, RUST, rx, 0, rz);
        break;
      case 'teeth':
        b.cyl({ x, y, z, r0: 0.3, r1: 0.72, h, c: CEMENT, seg: 4 });
        break;
      case 'wire': {
        const long = Math.max(w, d);
        for (let i = 0.2; i < long; i += 1.5) for (const k of [-0.6, 0.6]) b.b(along ? s.x0 + i : x, 0.5, along ? z : s.z0 + i, 0.06, 1.1, 0.06, RUST, along ? k : 0, 0, along ? 0 : k);
        for (let i = 0.1; i < long; i += 0.34) b.geo(new THREE.TorusGeometry(0.36, 0.013, 3, 9), m4.makeRotationY((along ? Math.PI / 2 : 0) + 0.35).setPosition(along ? s.x0 + i : x, 0.4, along ? z : s.z0 + i), IRON);
        break;
      }
      case 'rubble':
        for (let i = 0; i < 16; i++) {
          const [px, pz] = [x + (rng() - 0.5) * w * 0.8, z + (rng() - 0.5) * d * 0.8];
          const r = 0.3 + rng() * 0.55;
          b.b(px, r * 0.35 + rng() * (h - 0.6), pz, r * 1.5, r * 0.8, r, rng() < 0.6 ? CEMENT : CEMENT2, rng() * 0.7, rng() * 3, rng() * 0.7);
        }
        b.b(x, h * 0.36, z, w * 0.86, h * 0.7, d * 0.86, CEMENT2, 0, 0.1).b(x, s.y1 - 0.14, z, w * 0.5, 0.2, 0.05, RUST, 0.4, 0.6, 0.3);
        break;
      case 'boat':
        b.b(x, y, z, w, h, d, STEEL).b(x, s.y1, z, w + 0.08, 0.1, d + 0.08, IRON).b(x, 0.5, z, w + 0.05, 0.22, d + 0.05, TEAM_HEX[attack]);
        break;
    }
  }
  // 상륙정의 바닥과 내려간 앞문
  for (const { x, z } of boats) b.b(x, 0.24, z, 7, 0.06, 2.9, STEEL).b(x - 4.5, 0.16, z, 2.1, 0.08, 2.9, IRON, 0, 0, 0.1);
  return b.build();
}
/** 얕은 데서 깊어지는 바다. 물결은 법선을 흔들어 햇빛이 반짝이게 한다. */
function sea(shore: number, time: { value: number }): THREE.Mesh {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.2, metalness: 0.05, transparent: true });
  mat.onBeforeCompile = (s) => {
    s.uniforms.uTime = time;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vSea;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvSea = position.xz;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vSea; uniform float uTime;')
      .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
        float off = vSea.x - ${shore.toFixed(1)} - 0.7 * sin(vSea.y * 0.35 + uTime * 0.5) - 0.35 * sin(vSea.y * 1.1 - uTime * 0.8);
        float deep = smoothstep(2.0, 20.0, off);
        float foam = smoothstep(0.55, 0.0, abs(off - 0.35)) + 0.6 * smoothstep(0.3, 0.0, abs(off - 2.6 - 0.8 * sin(uTime * 0.4 + vSea.y * 0.2)));
        diffuseColor.rgb = mix(mix(vec3(0.17, 0.33, 0.34), vec3(0.03, 0.12, 0.17), deep), vec3(0.85), foam * 0.8);
        diffuseColor.a = smoothstep(0.0, 1.0, off) * mix(0.62, 1.0, deep) + foam * 0.4;`)
      .replace('#include <normal_fragment_maps>', /* glsl */ `#include <normal_fragment_maps>
        vec2 w = vec2(cos(vSea.x * 1.7 + uTime * 1.3) + 0.6 * cos(vSea.x * 3.1 - vSea.y * 1.2 + uTime * 2.1), cos(vSea.y * 1.4 - uTime) + 0.5 * cos(vSea.y * 3.7 + vSea.x * 0.9 + uTime * 1.7));
        normal = normalize(normal + (viewMatrix * vec4(w.x, 0.0, w.y, 0.0)).xyz * 0.07);`);
  };
  const m = new THREE.Mesh(new THREE.PlaneGeometry(240, 360).rotateX(-Math.PI / 2).translate(shore + 119, 0.2, 0), mat);
  m.receiveShadow = true;
  return m;
}
/** 돔과 줄. 원점은 매달린 사람의 발이다. */
function canopyGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  for (let i = 0; i < 10; i++) b.geo(new THREE.SphereGeometry(2.7, 2, 5, (i / 10) * Math.PI * 2, Math.PI / 5, 0, Math.PI * 0.42), m4.makeTranslation(0, 3.4, 0), i % 2 ? 0xd8d2bd : 0xb7a98a, 1, true);
  for (let i = 0; i < 10; i += 2) {
    const a = (i / 10) * Math.PI * 2;
    b.limb(0, 1.5, 0, Math.cos(a) * 2.6, 4.05, Math.sin(a) * 2.6, 0.012, 0.012, 0x3a3a34, 3, 0);
  }
  return b.build();
}
const PAINTS: readonly [Paint, Paint] = [[0x55697a, 0x3d4d5b, 0x6c8294, TEAM_HEX[0]], [0x7a5a48, 0x563d31, 0x94705a, TEAM_HEX[1]]];
/** 포탑의 축, 포신의 축이 그 위로 솟은 만큼, 포신의 길이 */
const [NECK, BREECH, BARREL] = [1.5, 0.42, 2.7];
const TOP = 0.8;
const pos = new THREE.Vector3();
const quat = new THREE.Quaternion();
const euler = new THREE.Euler(0, 0, 0, 'YXZ');
const one = new THREE.Vector3(1, 1, 1);
const color = new THREE.Color();
const set = (m: THREE.Matrix4, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, s = one): THREE.Matrix4 => m.compose(pos.set(x, y, z), quat.setFromEuler(euler.set(rx, ry, rz)), s);
const hull = new THREE.Matrix4();
const crown = new THREE.Matrix4();
const shrink = new THREE.Vector3(0.9, 0.94, TANK.halfL / 2.95);

/** 전장의 움직이지 않는 것과 전차·낙하산·거점 표시 */
export class WarStage {
  readonly group = new THREE.Group();
  private readonly parts: readonly (readonly [hull: THREE.InstancedMesh, turret: THREE.InstancedMesh, gun: THREE.InstancedMesh])[];
  private readonly tracks: THREE.InstancedMesh;
  private readonly rolls: THREE.InstancedBufferAttribute;
  private readonly canopies: THREE.InstancedMesh;
  private readonly ring: THREE.Mesh;
  private readonly fill: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  /** 전차마다 궤도가 구른 거리와 지난 자리 */
  private readonly went = new Map<string, { roll: [number, number]; x: number; z: number; yaw: number }>();

  constructor(what: OpId | Scape, mobile: boolean, private readonly time: { value: number }) {
    const op = typeof what === 'string' ? scapeOf(what) : what;
    const { group } = this;
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const rough = new THREE.MeshLambertMaterial({ vertexColors: true });
    addSurface(rough, false, !mobile);
    const fixed = new THREE.Mesh(warGeo(op), rough);
    fixed.castShadow = fixed.receiveShadow = true;
    group.add(fixed);
    if (op.shore !== undefined) group.add(sea(op.shore, time));

    const gun = (p: Paint): THREE.BufferGeometry => new GeoBuilder(false, 0.2).tube(0, 0, -1 - BARREL / 2, 0.085, BARREL, p[1], 10, 0.07).tube(0, 0, -1.9, 0.12, 0.5, p[2], 10).tube(0, 0, -0.9 - BARREL, 0.125, 0.36, IRON, 10).build();
    this.parts = ([0, 1] as const).map((team) => {
      const n = Math.max(1, op.tanks.filter((t) => t.team === team).length);
      const p = PAINTS[team];
      return [pool(group, hullGeo(p, TANK.halfW * 2, TANK.halfL * 2, 1.26), mat, n), pool(group, turretGeo(p, TOP, 0), mat, n), pool(group, gun(p), mat, n)] as const;
    });
    const track = trackGeo();
    this.rolls = new THREE.InstancedBufferAttribute(new Float32Array(op.tanks.length * 2), 1);
    track.setAttribute('aRoll', this.rolls);
    this.tracks = pool(group, track, trackMaterial(), op.tanks.length * 2, false);
    this.canopies = pool(group, canopyGeo(), new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), op.drops?.length ?? 1);

    // 거점: 땅의 고리와, 점유한 만큼 차오르는 원
    const flat = (g: THREE.BufferGeometry, hex: number, opacity: number, { x, z }: { x: number; z: number }, y: number): THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> => {
      const m = new THREE.Mesh(g.rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: hex, transparent: true, opacity, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
      m.position.set(x, y, z);
      group.add(m);
      return m;
    };
    const { zone, exit } = op;
    this.ring = flat(new THREE.RingGeometry(zone.r - 0.28, zone.r, 56), 0xffe2a0, 0.85, zone, 0.05);
    this.fill = flat(new THREE.CircleGeometry(zone.r - 0.3, 48), TEAM_HEX[op.attack], 0.34, zone, 0.04);
    if (exit) for (const r of [exit.r, exit.r * 0.62]) flat(new THREE.RingGeometry(r - 0.24, r, 40), TEAM_HEX[op.attack], 0.8, exit, 0.06);
  }

  /** 거점 표시를 옮긴다. null이면 감춘다. y는 땅의 높이다. */
  mark(zone: Zone | null, y = 0): void {
    this.ring.visible = this.fill.visible = !!zone;
    if (!zone) return;
    this.ring.position.set(zone.x, y + 0.05, zone.z);
    this.fill.position.set(zone.x, y + 0.04, zone.z);
  }
  /** chutes: 낙하산에 매달린 병사의 발. hold: 거점 점유 0..100. */
  update(dt: number, tanks: readonly SeenTank[], chutes: readonly Vec3[], hold: number, fx: Fx): void {
    const seen: [number, number] = [0, 0];
    tanks.forEach((t, n) => {
      const i = seen[t.team]++;
      const [body, turret, gun] = this.parts[t.team]!;
      let w = this.went.get(t.id);
      if (!w) this.went.set(t.id, (w = { roll: [0, 0], x: t.x, z: t.z, yaw: t.yaw }));
      const ahead = -(t.x - w.x) * Math.sin(t.yaw) - (t.z - w.z) * Math.cos(t.yaw);
      const turn = wrapAngle(t.yaw - w.yaw);
      Object.assign(w, { x: t.x, z: t.z, yaw: t.yaw });
      const kick = t.alive ? Math.max(0, 1 - t.since * 3.2) ** 2 : 0;
      const rel = wrapAngle(t.tur - t.yaw);
      // 쏘면 포신 반대쪽으로 차체가 들린다
      set(hull, t.x, t.y - (t.alive ? 0 : 0.1), t.z, t.tilt[0] + Math.cos(rel) * kick * 0.05, t.yaw, t.tilt[1] - Math.sin(rel) * kick * 0.05);
      body.setMatrixAt(i, hull);
      turret.setMatrixAt(i, set(crown, 0, NECK - (t.alive ? 0 : 0.16), 0.1, t.alive ? 0 : -0.1, rel, t.alive ? 0 : 0.14).premultiply(hull));
      gun.setMatrixAt(i, set(m4, 0, BREECH, kick * 0.55, t.alive ? 0 : -0.22).premultiply(crown));
      for (const m of [body, turret, gun]) m.setColorAt(i, color.setScalar(t.alive ? 1 : 0.2));
      for (const s of [-1, 1] as const) {
        const k = s > 0 ? 1 : 0;
        // 스폰으로 옮겨 간 것은 구른 것이 아니다
        if (Math.abs(ahead) < 2) w.roll[k] += ahead + s * turn * 1.2;
        this.rolls.setX(n * 2 + k, w.roll[k]);
        this.tracks.setMatrixAt(n * 2 + k, set(m4, s * (TANK.halfW - 0.3), 0, 0, 0, 0, 0, shrink).premultiply(hull));
        this.tracks.setColorAt(n * 2 + k, color.setScalar(t.alive ? 1 : 0.4));
      }
      const puff = (rate: number): boolean => (this.time.value * rate) % 1 < dt * rate;
      if (!t.alive && puff(9)) {
        fx.emit({ x: t.x, y: t.y + 1.7, z: t.z, vx: 0.4, vy: 2, life: 3, size: 0.9, grow: 1.5, color: 0x2b2826, alpha: 0.6, drag: 0.3, gravity: -0.2 });
        fx.emit({ x: t.x + 0.3, y: t.y + 1.5, z: t.z - 0.2, vy: 1.6, life: 0.5, size: 0.7, grow: 0.8, color: 0xff7a24, alpha: 0.7, add: 0.5 });
      }
      if (t.alive && Math.abs(ahead) > 0.01 && puff(12)) fx.emit({ x: t.x + Math.sin(t.yaw) * 2.5, y: t.y + 0.3, z: t.z + Math.cos(t.yaw) * 2.5, vy: 0.5, life: 0.9, size: 0.5, grow: 1.6, color: 0xb99765, alpha: 0.32, drag: 2 });
    });
    for (let i = 0; i < this.canopies.count; i++) {
      const p = chutes[i];
      this.canopies.setMatrixAt(i, p ? set(m4, p.x, p.y, p.z, Math.sin(this.time.value * 1.1 + i) * 0.05, i, Math.cos(this.time.value * 0.9 + i) * 0.05) : HIDE);
    }
    this.fill.scale.setScalar(Math.max(0.001, Math.sqrt(hold / 100)));
    for (const m of [...this.parts.flat(), this.tracks, this.canopies]) {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
    this.rolls.needsUpdate = true;
  }
  /** 포구의 자리 */
  static mouth({ x, y = 0, z }: { x: number; y?: number; z: number }, tur: number, out: THREE.Vector3): THREE.Vector3 {
    const r = BARREL + 1.2;
    return out.set(x - Math.sin(tur) * r, y + NECK + BREECH, z - Math.cos(tur) * r);
  }
}
