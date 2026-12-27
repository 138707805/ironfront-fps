import {
  BARRICADES, BOUNDS, buildFront, CHOKES, ENEMIES, FOES, GATE, groundY, laneZ, PROPS, START, type BarricadeDef, type EnemyKind, type Front, type FrontProp,
} from './front';
import { clamp, dirFromAngles, lerp, mulberry32, wrapAngle, yawTo, type Rng, type Vec3 } from './math';
import { MAX_CRATERS } from './naval';
import { raySolid, type RayHit, type Solid } from './solids';
import type { WeaponId } from './weapons';

/** 제3막 전차 돌파. 규칙과 숫자만 있고 화면은 모른다. */
export const TANK = {
  hp: 100,
  /** 싣고 있는 포탄, 바리케이드를 부술 때마다 받는 포탄과 수리 */
  shells: 40,
  resupply: 12,
  repair: 18,
  /** 포탄이 떨어지면 탄약수가 한 발씩 옮겨 온다(초) */
  scrape: 5,
  forward: 9,
  back: 4.5,
  accel: 5.5,
  brake: 11,
  turn: 0.95,
  /** 오를 수 있는 기울기(높이/거리) */
  grade: 0.6,
  radius: 2.2,
  /** 포탑이 도는 빠르기와 포신이 오르내리는 빠르기(라디안/초) */
  slew: 1.5,
  elev: 0.8,
  /** 포신의 상하각 한계(라디안). 멀리 쏘려면 탄도만큼 들어 올린다. */
  pitch: [-0.16, 0.36],
  reload: 2.6,
  zoom: 3,
  shell: 150,
  gravity: 9.8,
  /** 포구의 높이와 포신 길이 */
  muzzle: { up: 2.25, len: 4.9 },
  direct: 100,
  splash: { r: 4.8, dmg: 46 },
  mg: { gap: 0.09, dmg: 26, range: 120, spread: 0.011 },
  /** 시선이 오르내리는 한계 */
  look: [-0.5, 0.3],
  /** 추격 카메라: 포탑 뒤로 물러난 거리와 높이. 망원은 포탑 위의 조준경이다. */
  chase: { back: 11, up: 5.1 },
  scope: 2.95,
  range: 330,
  /** 조준선이 이만큼(라디안) 가까우면 사통 장치가 거리와 앞지름을 맞춘다 */
  lock: 0.024,
} as const;
/** 관문을 차지하는 데 걸리는 시간(초) */
export const GATE_SEC = 7;
export const FOE_SHELL = 95;
/** 적이 쏘기 전에 조준하는 시간(초). 이 동안 경고가 뜬다. */
export const AIM_SEC = 1.8;
/** 한꺼번에 플레이어를 노릴 수 있는 적의 수 */
const AIMERS = 2;
export const BARRICADE = { hp: 200, depth: 2.6, h: 2.3, score: 150 } as const;
export const FOE: Record<EnemyKind, { label: string; hp: number; speed: number; turn: number; reload: number; range: number; dmg: number; r: number; h: number; score: number }> = {
  light: { label: '적 경전차', hp: 160, speed: 4.4, turn: 0.8, reload: 5.4, range: 125, dmg: 12, r: 2, h: 2.5, score: 300 },
  car: { label: '적 장갑차', hp: 100, speed: 6.4, turn: 1.4, reload: 4.2, range: 105, dmg: 7, r: 1.8, h: 2.4, score: 200 },
  gun: { label: '적 대전차 진지', hp: 90, speed: 0, reload: 6.2, turn: 0, range: 140, dmg: 15, r: 1.6, h: 1.7, score: 200 },
};
/** 함께 진격하는 아군 전차 */
export const MATE = { hp: 220, reload: 4.8, dmg: 50, range: 135, speed: 8.6 } as const;
/** 분대의 이름과 총. 이야기의 명단과 같은 순서다. */
const SQUAD: readonly WeaponId[] = ['rifle', 'rifle', 'shotgun', 'smg', 'dmr', 'rifle'];
/** 쓰러진 분대원이 다시 일어나는 시간(초) */
const REVIVE = 7;

/* ---------- 탄도 ---------- */
/** 그 거리와 높이 차이를 맞히는 포신의 각도. 닿지 않으면 null. */
export function solveArc(dist: number, dy: number, v: number, g: number = TANK.gravity): number | null {
  const v2 = v * v;
  const q = v2 * v2 - g * (g * dist * dist + 2 * dy * v2);
  if (q < 0) return null;
  return Math.atan2(v2 - Math.sqrt(q), g * Math.max(dist, 0.01));
}
/** 중심에서 d만큼 떨어진 곳이 받는 폭발 피해 */
export const splashAt = (d: number, dmg: number = TANK.splash.dmg): number => (d >= TANK.splash.r ? 0 : dmg * (1 - (d / TANK.splash.r) * 0.6));
/** 바리케이드의 파손 단계 0(멀쩡)..3(무너짐) */
export const damageStage = (hp: number, max: number = BARRICADE.hp): 0 | 1 | 2 | 3 => (hp <= 0 ? 3 : hp <= max * 0.5 ? 2 : hp < max ? 1 : 0);

/* ---------- 전장에 있는 것 ---------- */
export interface Vehicle extends Vec3 {
  heading: number;
  speed: number;
  turretYaw: number;
  pitch: number;
  hp: number;
  max: number;
  alive: boolean;
  /** 땅에 기댄 기울기: 앞뒤, 좌우 */
  tilt: number;
  roll: number;
  firedAt: number;
  hurtAt: number;
  diedAt: number;
  reload: number;
}
export interface Enemy extends Vehicle {
  id: string;
  kind: EnemyKind;
  awake: boolean;
  path: readonly (readonly [number, number])[];
  leg: number;
  /** 쏘기까지 남은 조준 시간. 0이면 겨누지 않는다. */
  aiming: number;
  target: Vehicle | null;
  shots: number;
  think: number;
  wakeX: number;
}
export interface Mate extends Vehicle {
  id: string;
  side: number;
  trail: number;
  target: Enemy | null;
  think: number;
}
export interface Barricade extends BarricadeDef {
  y: number;
  hp: number;
  destroyed: boolean;
  solid: Solid;
  hurtAt: number;
  brokeAt: number;
}
export interface Prop6 extends FrontProp {
  hp: number;
  broken: boolean;
  brokeAt: number;
  /** 넘어지는 방향(yaw) */
  fall: number;
}
/** 걸어 다니는 병사. 화면은 보병 전장의 병사 그림(view/soldiers)을 그대로 쓴다. */
export interface Foot extends Vec3 {
  id: number;
  team: 'ally' | 'enemy';
  yaw: number;
  pitch: number;
  height: number;
  alive: boolean;
  hp: number;
  ads: number;
  diedAt: number;
  hurtAt: number;
  shotAt: number;
  brain: { windT: number };
  loadout: { reloadT: number; def: { id: WeaponId } };
  /** 다음 사격까지, 엎드린 자리 */
  next: number;
  home: { x: number; z: number };
}
export type Shooter = 'player' | 'mate' | 'enemy';
export interface Round extends Vec3 {
  vx: number;
  vy: number;
  vz: number;
  by: Shooter;
  dmg: number;
  age: number;
}
export interface Scar {
  x: number;
  y: number;
  z: number;
  r: number;
  sand: boolean;
}
type Struck =
  | { on: 'ground' }
  | { on: 'solid' }
  | { on: 'prop'; prop: Prop6 }
  | { on: 'barricade'; barricade: Barricade }
  | { on: 'enemy'; enemy: Enemy }
  | { on: 'mate'; mate: Mate }
  | { on: 'player' };
export type FrontHit = Struck & RayHit;

export type TankEvent =
  | { t: 'fire'; by: Shooter; at: Vec3; yaw: number; pitch: number; kind: EnemyKind | 'tank' }
  | { t: 'ready' }
  | { t: 'dry' }
  | { t: 'impact'; at: Vec3; by: Shooter; on: Struck['on']; water: boolean; big: boolean }
  | { t: 'barricade'; barricade: Barricade; broke: boolean; by: Shooter }
  | { t: 'enemy'; enemy: Enemy; dead: boolean; direct: boolean; by: Shooter }
  | { t: 'prop'; prop: Prop6; crushed: boolean }
  | { t: 'mate'; mate: Mate; dead: boolean }
  | { t: 'hurt'; dmg: number; from: { x: number; z: number } }
  | { t: 'low' }
  | { t: 'warn'; enemy: Enemy }
  | { t: 'contact'; enemy: Enemy }
  | { t: 'mg'; from: Vec3; to: Vec3; hit: FrontHit | null }
  | { t: 'shot'; foot: Foot; to: Vec3 }
  | { t: 'down'; foot: Foot }
  | { t: 'supply'; shells: number; hp: number }
  | { t: 'open' }
  | { t: 'gate'; on: boolean }
  | { t: 'done' }
  | { t: 'fail' };

export interface TankRecord {
  barricades: number;
  barricadeAll: number;
  enemies: number;
  enemyAll: number;
  foot: number;
  /** 아군이 부순 수 */
  assists: number;
  gate: number;
  shots: number;
  hits: number;
  hp: number;
  mates: number;
  sec: number;
  score: number;
}

const flat = (a: { x: number; z: number }, b: { x: number; z: number }): number => Math.hypot(a.x - b.x, a.z - b.z);
const boxOf = (v: Vec3, r: number, h: number): Solid => ({ x0: v.x - r, y0: v.y - 0.5, z0: v.z - r, x1: v.x + r, y1: v.y + h, z1: v.z + r, mat: 'metal' });
const EAST = -Math.PI / 2;
const WEST = Math.PI / 2;

export class TankBattle {
  readonly front: Front;
  readonly props: Prop6[];
  readonly barricades: Barricade[];
  readonly enemies: Enemy[];
  readonly mates: Mate[];
  readonly feet: Foot[];
  readonly rounds: Round[] = [];
  readonly scars: Scar[] = [];
  readonly gate = { progress: 0, secured: false, inside: false };
  /** 플레이어 전차 */
  readonly me: Vehicle;
  events: TankEvent[] = [];
  time = 0;
  /** 조작: 앞뒤(-1..1), 오른쪽 돌기(-1..1) */
  drive = { forward: 0, turn: 0 };
  /** 시선. 포탑은 이쪽으로 따라 돈다. */
  yaw = EAST;
  look = -0.07;
  zoomed = false;
  mg = false;
  shells: number = TANK.shells;
  shots = 0;
  hits = 0;
  /** 플레이어가 직접 부순 적 차량과 진지 */
  kills = 0;
  footKills = 0;
  assists = 0;
  bonus = 0;
  /** 조준선이 닿는 곳. 사통 장치가 표적을 물면 lock에 그 적이 들어간다. */
  aim: Vec3 & { dist: number; lock: Enemy | Barricade | null } = { x: 0, y: 0, z: 0, dist: 0, lock: null };
  private mgT = 0;
  private scrapeT: number = TANK.scrape;
  private opened = false;
  private failed = false;
  private readonly rng: Rng;

  constructor(seed = 1, front: Front = buildFront()) {
    this.rng = mulberry32(seed);
    this.front = front;
    this.props = front.props.map((p) => ({ ...p, hp: PROPS[p.kind].hp, broken: false, brokeAt: -9, fall: 0 }));
    this.barricades = BARRICADES.map((b) => {
      const y = groundY(b.x, b.z);
      return {
        ...b, y, hp: BARRICADE.hp, destroyed: false, hurtAt: -9, brokeAt: -9,
        solid: { x0: b.x - BARRICADE.depth / 2, y0: y - 1, z0: b.z - b.len / 2, x1: b.x + BARRICADE.depth / 2, y1: y + BARRICADE.h, z1: b.z + b.len / 2, mat: 'concrete' },
      };
    });
    const car = (x: number, z: number, heading: number, hp: number): Vehicle => {
      const v: Vehicle = { x, y: groundY(x, z), z, heading, speed: 0, turretYaw: heading, pitch: 0, hp, max: hp, alive: true, tilt: 0, roll: 0, firedAt: -9, hurtAt: -9, diedAt: -9, reload: 0 };
      this.settle(v, 1);
      return v;
    };
    this.me = car(START.x, START.z, EAST, TANK.hp);
    this.enemies = ENEMIES.map((e) => ({
      ...car(e.path[0]![0], e.path[0]![1], WEST, FOE[e.kind].hp), id: e.id, kind: e.kind, path: e.path, wakeX: e.wakeX, awake: false, leg: 0, aiming: 0, target: null, shots: 0, think: 0,
    }));
    this.mates = [[-1, 9], [1, 17]].map(([side, trail], i) => ({
      ...car(START.x + 3 - i * 4, side! * 13, EAST, MATE.hp), id: `M${i + 1}`, side: side!, trail: trail!, target: null, think: 0, reload: 2 + i * 1.7,
    }));
    let id = 0;
    const foot = (team: Foot['team'], x: number, z: number, gun: WeaponId): Foot => ({
      id: id++, team, x, y: groundY(x, z), z, yaw: team === 'ally' ? EAST : WEST, pitch: 0, height: 1.8, alive: true, hp: 100, ads: 1, diedAt: -99, hurtAt: -99, shotAt: -99,
      brain: { windT: 0 }, loadout: { reloadT: 0, def: { id: gun } }, next: 1 + this.rng() * 2, home: { x, z },
    });
    this.feet = [
      ...SQUAD.map((gun, i) => foot('ally', START.x - 2 - (i % 3) * 2.4, (i < 3 ? -1 : 1) * (9 + (i % 3) * 1.8), gun)),
      ...FOES.map(([x, z], i) => foot('enemy', x, z, i % 4 === 3 ? 'dmr' : i % 3 ? 'rifle' : 'smg')),
    ];
    this.sightAim();
  }

  /* ---------- 상태 ---------- */
  get ready(): boolean {
    return this.me.reload <= 0;
  }
  get loaded(): number {
    return 1 - this.me.reload / TANK.reload;
  }
  get over(): boolean {
    return this.gate.secured || this.failed;
  }
  get barricadesDown(): number {
    return this.barricades.filter((b) => b.destroyed).length;
  }
  get enemiesDown(): number {
    return this.enemies.filter((e) => !e.alive).length;
  }
  /** 바리케이드와 적 차량을 모두 부숴 관문을 차지할 수 있는지 */
  get gateOpen(): boolean {
    return this.barricadesDown === this.barricades.length && this.enemiesDown === this.enemies.length;
  }
  get accuracy(): number {
    return this.shots ? Math.min(100, Math.round((this.hits / this.shots) * 100)) : 0;
  }
  get score(): number {
    if (!this.shots && !this.bonus) return 0;
    const time = this.gate.secured ? Math.max(0, 420 - this.time) * 2 : 0;
    return Math.round(this.bonus + (this.gate.secured ? 500 + this.me.hp * 3 + this.accuracy * 3 + time : 0));
  }
  get record(): TankRecord {
    return {
      barricades: this.barricadesDown, barricadeAll: this.barricades.length, enemies: this.enemiesDown, enemyAll: this.enemies.length,
      foot: this.footKills, assists: this.assists, gate: this.gate.secured ? 1 : 0, shots: this.shots, hits: this.hits, hp: Math.ceil(this.me.hp),
      mates: this.mates.filter((m) => m.alive).length, sec: this.time, score: this.score,
    };
  }
  /** 플레이어를 겨누고 있는 적 가운데 가장 먼저 쏠 적 */
  get warn(): Enemy | null {
    return this.enemies.filter((e) => e.alive && e.aiming > 0 && e.target === this.me).sort((a, b) => a.aiming - b.aiming)[0] ?? null;
  }
  /** 다음에 할 일: 앞길을 막은 것부터 */
  get goal(): { kind: 'barricade' | 'enemy' | 'gate' | 'done'; ref: Barricade | Enemy | null; x: number; z: number } {
    if (this.gate.secured) return { kind: 'done', ref: null, x: GATE.x, z: GATE.z };
    const wall = this.barricades.find((b) => !b.destroyed);
    // 막힌 곳보다 앞이나 바로 너머에 있는 적부터 치운다
    const foe = this.enemies.filter((e) => e.alive && (!wall || e.x < wall.x + 6)).sort((a, b) => a.x - b.x)[0];
    if (foe) return { kind: 'enemy', ref: foe, x: foe.x, z: foe.z };
    if (wall) return { kind: 'barricade', ref: wall, x: wall.x, z: wall.z };
    return { kind: 'gate', ref: null, x: GATE.x, z: GATE.z };
  }
  /** 화면과 조준이 함께 쓰는 눈의 자리 */
  get eye(): Vec3 {
    const { me } = this;
    if (this.zoomed) return { x: me.x, y: me.y + TANK.scope, z: me.z };
    const d = dirFromAngles(this.yaw, 0);
    const [x, z] = [me.x - d.x * TANK.chase.back, me.z - d.z * TANK.chase.back];
    return { x, y: Math.max(me.y + TANK.chase.up, groundY(x, z) + 1.6), z };
  }
  /** 포구의 자리 */
  muzzle(v: Vehicle = this.me, up: number = TANK.muzzle.up, len: number = TANK.muzzle.len): Vec3 {
    const d = dirFromAngles(v.turretYaw, v.pitch);
    return { x: v.x + d.x * len, y: v.y + up + d.y * len, z: v.z + d.z * len };
  }

  /* ---------- 광선 ---------- */
  /** 땅과 전장의 모든 것 가운데 가장 가까운 것. skip은 쏜 쪽이라 지나친다. */
  cast(o: Vec3, d: Vec3, maxT: number, skip: 'ally' | 'enemy' | null = null, from = 0): FrontHit | null {
    let best: FrontHit | null = null;
    let t = maxT;
    // 땅: 성기게 훑고, 파고든 구간만 반씩 좁힌다
    const pitch = 2;
    for (let s = from, prev = from; s <= t + pitch; prev = s, s += pitch) {
      const k = Math.min(s, t);
      const under = (q: number): boolean => o.y + d.y * q < groundY(o.x + d.x * q, o.z + d.z * q);
      if (!under(k)) {
        if (k === t) break;
        continue;
      }
      let [lo, hi] = [prev, k];
      for (let i = 0; i < 7; i++) {
        const m = (lo + hi) / 2;
        if (under(m)) hi = m;
        else lo = m;
      }
      t = hi;
      best = { on: 'ground', t: hi, nx: 0, ny: 1, nz: 0, mat: o.x + d.x * hi < 2 ? 'sand' : 'dirt' };
      break;
    }
    const start = from ? { x: o.x + d.x * from, y: o.y + d.y * from, z: o.z + d.z * from } : o;
    const test = (s: Solid, hit: Struck): void => {
      const h = raySolid(start, d, s, t - from);
      if (!h || h.t + from >= t) return;
      t = h.t + from;
      best = { ...hit, ...h, t };
    };
    for (const s of this.front.solids) test(s, { on: 'solid' });
    for (const p of this.props) if (!p.broken) test(p.solid, { on: 'prop', prop: p });
    for (const b of this.barricades) if (!b.destroyed) test(b.solid, { on: 'barricade', barricade: b });
    if (skip !== 'enemy') for (const e of this.enemies) if (e.alive) test(boxOf(e, FOE[e.kind].r, FOE[e.kind].h), { on: 'enemy', enemy: e });
    if (skip !== 'ally') {
      for (const m of this.mates) if (m.alive) test(boxOf(m, 2, 2.6), { on: 'mate', mate: m });
      test(boxOf(this.me, 2, 2.6), { on: 'player' });
    }
    return best;
  }
  /** 두 점 사이에 언덕이나 건물이 없는지 */
  sees(a: Vec3, b: Vec3): boolean {
    const [dx, dy, dz] = [b.x - a.x, b.y - a.y, b.z - a.z];
    const len = Math.hypot(dx, dy, dz);
    const d = { x: dx / len, y: dy / len, z: dz / len };
    for (let s = 4; s < len - 3; s += 4) if (a.y + d.y * s < groundY(a.x + d.x * s, a.z + d.z * s)) return false;
    const wall = (s: Solid): boolean => raySolid(a, d, s, len) !== null;
    return !this.front.solids.some(wall) && !this.props.some((p) => p.kind === 'house' && !p.broken && wall(p.solid));
  }

  /** 시선이 닿는 곳을 찾고, 가까운 표적이 있으면 거리와 앞지름을 맞춘다 */
  private sightAim(): void {
    const { eye } = this;
    const d = dirFromAngles(this.yaw, this.look);
    const near = this.zoomed ? 3 : TANK.chase.back + 5;
    const h = this.cast(eye, d, TANK.range, 'ally', near);
    const t = h?.t ?? TANK.range;
    let lock: Enemy | Barricade | null = h?.on === 'enemy' ? h.enemy : h?.on === 'barricade' ? h.barricade : null;
    let best: number = TANK.lock;
    if (!lock) {
      for (const e of this.enemies) {
        if (!e.alive) continue;
        const [dx, dy, dz] = [e.x - eye.x, e.y + 1.2 - eye.y, e.z - eye.z];
        const len = Math.hypot(dx, dy, dz);
        if (len > TANK.range) continue;
        const off = Math.hypot(wrapAngle(yawTo(dx, dz) - this.yaw), Math.asin(dy / len) - this.look);
        if (off < best && this.sees(eye, { x: e.x, y: e.y + 1.8, z: e.z })) [best, lock] = [off, e];
      }
    }
    const p = { x: eye.x + d.x * t, y: eye.y + d.y * t, z: eye.z + d.z * t };
    if (lock && 'kind' in lock) Object.assign(p, this.lead(lock, TANK.shell));
    this.aim = { ...p, dist: flat(this.me, p), lock };
  }
  /** 포탄이 닿을 때 표적이 있을 자리 */
  private lead(v: Vehicle, speed: number, k = 1): Vec3 {
    const sec = (flat(this.me, v) / speed) * k;
    const f = dirFromAngles(v.heading, 0);
    return { x: v.x + f.x * v.speed * sec, y: v.y + 1.2, z: v.z + f.z * v.speed * sec };
  }
  /** 그 점을 맞히는 포탑의 방향과 포신의 각도 */
  private solve(v: Vehicle, p: Vec3, speed: number, up: number = TANK.muzzle.up): { yaw: number; pitch: number } {
    const [dx, dz] = [p.x - v.x, p.z - v.z];
    const dist = Math.hypot(dx, dz);
    // 포구는 회전축보다 앞에 있다: 그만큼 뺀 거리를 날아간다
    return { yaw: yawTo(dx, dz), pitch: solveArc(Math.max(1, dist - TANK.muzzle.len), p.y - v.y - up, speed) ?? TANK.pitch[1] };
  }

  /* ---------- 조작 ---------- */
  aimAt(yaw: number, look: number): void {
    this.yaw = wrapAngle(yaw);
    this.look = clamp(look, ...TANK.look);
  }
  /** 그 점을 바라보고 포탑까지 바로 돌린다 (자동 검증용) */
  snap(p: Vec3): void {
    for (let i = 0; i < 2; i++) {
      const e = this.eye;
      this.aimAt(yawTo(p.x - e.x, p.z - e.z), Math.atan2(p.y - e.y, flat(p, e)));
    }
    this.align();
  }
  /** 포탑을 지금 시선에 바로 맞춘다 */
  align(): void {
    this.sightAim();
    const s = this.solve(this.me, this.aim, TANK.shell);
    this.me.turretYaw = s.yaw;
    this.me.pitch = clamp(s.pitch, ...TANK.pitch);
  }
  /** 주포 한 발. 자리를 주면 그 지면을 바로 겨눠 쏜다. */
  fire(at?: { x: number; z: number }): boolean {
    const { me } = this;
    if (!me.alive || this.over) return false;
    if (!this.ready) return false;
    if (this.shells <= 0) {
      this.events.push({ t: 'dry' });
      return false;
    }
    if (at) {
      const s = this.solve(me, { x: at.x, y: groundY(at.x, at.z) + 1, z: at.z }, TANK.shell);
      me.turretYaw = s.yaw;
      me.pitch = clamp(s.pitch, ...TANK.pitch);
    }
    this.shells--;
    this.shots++;
    me.reload = TANK.reload;
    this.launch(me, 'player', TANK.shell, TANK.direct, 'tank');
    // 반동에 차체가 밀린다
    me.speed -= Math.cos(wrapAngle(me.turretYaw - me.heading)) * 0.9;
    return true;
  }
  private launch(v: Vehicle, by: Shooter, speed: number, dmg: number, kind: EnemyKind | 'tank'): void {
    const [up, len] = [kind === 'gun' ? 1.1 : TANK.muzzle.up, kind === 'tank' ? TANK.muzzle.len : 3];
    const at = this.muzzle(v, up, len);
    const d = dirFromAngles(v.turretYaw, v.pitch);
    // 바짝 붙으면 포구가 벽을 뚫고 나간다: 그때는 포탑에서부터 날려 그 벽에 맞힌다
    const root = this.muzzle(v, up, 0);
    const from = this.cast(root, d, len, by === 'enemy' ? 'enemy' : 'ally') ? root : at;
    v.firedAt = this.time;
    this.rounds.push({ ...from, vx: d.x * speed, vy: d.y * speed, vz: d.z * speed, by, dmg, age: 0 });
    this.events.push({ t: 'fire', by, at, yaw: v.turretYaw, pitch: v.pitch, kind });
  }

  /* ---------- 한 걸음 ---------- */
  step(dt: number): void {
    for (let left = dt; left > 1e-6; left -= 1 / 30) this.tick(Math.min(left, 1 / 30));
  }
  private tick(dt: number): void {
    this.time += dt;
    const { me } = this;
    if (me.alive && !this.over) this.stepMe(dt);
    else this.roll(me, 0, 0, dt);
    for (const m of this.mates) this.stepMate(m, dt);
    for (const e of this.enemies) this.stepEnemy(e, dt);
    this.stepFeet(dt);
    this.stepRounds(dt);
    this.sightAim();
    if (!this.over) this.stepGate(dt);
  }

  private stepMe(dt: number): void {
    const { me } = this;
    this.roll(me, clamp(this.drive.forward, -1, 1), clamp(this.drive.turn, -1, 1), dt);
    // 포탑은 차체가 돌아도 조준점을 붙든다. 도는 빠르기에는 한계가 있다.
    const s = this.solve(me, this.aim, TANK.shell);
    me.turretYaw = wrapAngle(me.turretYaw + clamp(wrapAngle(s.yaw - me.turretYaw), -TANK.slew * dt, TANK.slew * dt));
    me.pitch = clamp(me.pitch + clamp(s.pitch - me.pitch, -TANK.elev * dt, TANK.elev * dt), ...TANK.pitch);
    if (me.reload > 0) {
      me.reload = Math.max(0, me.reload - dt);
      if (this.ready && this.shells > 0) this.events.push({ t: 'ready' });
    }
    if (this.shells <= 0 && (this.scrapeT -= dt) <= 0) {
      this.scrapeT = TANK.scrape;
      this.shells = 1;
      this.events.push({ t: 'supply', shells: 1, hp: 0 });
    }
    this.mgT -= dt;
    while (this.mg && this.mgT <= 0) {
      this.mgT = Math.max(this.mgT, -dt) + TANK.mg.gap;
      this.burst();
    }
  }
  /** 동축 기관총 한 발 */
  private burst(): void {
    const { me } = this;
    const from = this.muzzle(me, 2.2, 2);
    const spread = (): number => (this.rng() - 0.5) * 2 * TANK.mg.spread;
    const flatD = Math.max(1, flat(from, this.aim));
    const d = dirFromAngles(me.turretYaw + spread(), Math.atan2(this.aim.y - from.y, flatD) + spread());
    let hit = this.cast(from, d, TANK.mg.range, 'ally');
    const reach = hit?.t ?? TANK.mg.range;
    // 보병은 몸통 가까이만 지나가도 맞은 것으로 친다
    let foe: Foot | null = null;
    let best = reach + 1.2;
    for (const f of this.feet) {
      if (f.team !== 'enemy' || !f.alive) continue;
      const [rx, ry, rz] = [f.x - from.x, f.y + 0.9 - from.y, f.z - from.z];
      const t = rx * d.x + ry * d.y + rz * d.z;
      if (t > 0 && t < best && Math.hypot(rx - d.x * t, ry - d.y * t, rz - d.z * t) < 1.1) [best, foe] = [t, f];
    }
    if (foe) {
      hit = null;
      this.wound(foe, TANK.mg.dmg * 2);
    } else if (hit?.on === 'prop') this.harm(hit.prop, TANK.mg.dmg * 0.4, me.turretYaw);
    else if (hit?.on === 'enemy') this.strike(hit.enemy, hit.enemy.kind === 'gun' ? 5 : hit.enemy.kind === 'car' ? 2.5 : 0.6, false, 'player');
    const t = foe ? best : reach;
    this.events.push({ t: 'mg', from, to: { x: from.x + d.x * t, y: from.y + d.y * t, z: from.z + d.z * t }, hit });
  }

  /** 차체의 움직임. 급경사·바다·벽은 막고, 낮은 엄폐물은 밀고 지나간다. */
  private roll(v: Vehicle, forward: number, turn: number, dt: number): void {
    const want = forward > 0 ? forward * TANK.forward : forward * TANK.back;
    this.accelerate(v, want, dt);
    // 제자리에서도 돌지만 빠를수록 크게 돈다
    v.heading = wrapAngle(v.heading - turn * TANK.turn * (1 - (Math.abs(v.speed) / TANK.forward) * 0.25) * dt);
    this.move(v, dt, true);
  }
  private accelerate(v: Vehicle, want: number, dt: number): void {
    const rate = Math.abs(want) < Math.abs(v.speed) || want * v.speed < 0 ? TANK.brake : TANK.accel;
    v.speed += clamp(want - v.speed, -rate * dt, rate * dt);
  }
  private move(v: Vehicle, dt: number, walled: boolean): void {
    const f = dirFromAngles(v.heading, 0);
    const [ox, oz] = [v.x, v.z];
    const step = v.speed * dt;
    v.x += f.x * step;
    v.z += f.z * step;
    if (walled && step) {
      // 앞 2m의 기울기로 오르막을 잰다
      const way = Math.sign(step) * 2;
      const rise = (groundY(v.x + f.x * way, v.z + f.z * way) - groundY(v.x, v.z)) / 2;
      if (rise > TANK.grade || v.x < BOUNDS.x0 || v.x > BOUNDS.x1 || Math.abs(v.z) > BOUNDS.z) {
        [v.x, v.z] = [ox, oz];
        v.speed = 0;
      } else if (rise > 0.1) v.speed *= 1 - rise * dt * 0.8;
      const push = (s: Solid): void => {
        const r = TANK.radius;
        if (v.x < s.x0 - r || v.x > s.x1 + r || v.z < s.z0 - r || v.z > s.z1 + r) return;
        const [cx, cz] = [clamp(v.x, s.x0, s.x1), clamp(v.z, s.z0, s.z1)];
        const [dx, dz] = [v.x - cx, v.z - cz];
        const d = Math.hypot(dx, dz);
        if (d >= r) return;
        if (d > 1e-4) {
          v.x = cx + (dx / d) * r;
          v.z = cz + (dz / d) * r;
        } else [v.x, v.z] = [ox, oz];
        // 정면으로 받으면 멈추고, 비스듬하면 미끄러진다
        const into = d > 1e-4 ? -(f.x * dx + f.z * dz) / d * Math.sign(step) : 1;
        if (into > 0.3) v.speed *= 1 - into * 0.8;
      };
      for (const s of this.front.solids) push(s);
      for (const b of this.barricades) if (!b.destroyed) push(b.solid);
      for (const p of this.props) if (!p.broken && !PROPS[p.kind].soft) push(p.solid);
      for (const o of [...this.enemies, ...this.mates]) {
        if (o === v || (o.alive && this.mates.includes(o as Mate))) continue;
        const d = flat(v, o);
        if (d >= 4 || d < 1e-4) continue;
        v.x = o.x + ((v.x - o.x) / d) * 4;
        v.z = o.z + ((v.z - o.z) / d) * 4;
        v.speed *= 0.86;
      }
    }
    if (Math.abs(v.speed) > 0.8) {
      for (const p of this.props) {
        if (p.broken || !PROPS[p.kind].soft || Math.abs(p.x - v.x) > 5 || Math.abs(p.z - v.z) > 5) continue;
        const { solid: s } = p;
        if (Math.hypot(clamp(v.x, s.x0, s.x1) - v.x, clamp(v.z, s.z0, s.z1) - v.z) > TANK.radius - 0.2) continue;
        v.speed *= PROPS[p.kind].drag;
        this.wreckProp(p, v.speed < 0 ? v.heading + Math.PI : v.heading, true);
      }
    }
    this.settle(v, dt);
  }
  /** 땅의 높이와 기울기에 차체를 앉힌다 */
  private settle(v: Vehicle, dt: number): void {
    const f = dirFromAngles(v.heading, 0);
    const [fy, by] = [groundY(v.x + f.x * 2, v.z + f.z * 2), groundY(v.x - f.x * 2, v.z - f.z * 2)];
    const [ry, ly] = [groundY(v.x - f.z * 1.5, v.z + f.x * 1.5), groundY(v.x + f.z * 1.5, v.z - f.x * 1.5)];
    const k = Math.min(1, dt * 9);
    v.y = lerp(v.y, Math.max((fy + by) / 2, groundY(v.x, v.z)), Math.min(1, dt * 14));
    v.tilt = lerp(v.tilt, Math.atan2(fy - by, 4), k);
    v.roll = lerp(v.roll, Math.atan2(ry - ly, 3), k);
  }
  /** 그 자리 쪽으로 차체를 돌리며 나아간다. 닿으면 true. */
  private steer(v: Vehicle, x: number, z: number, speed: number, turn: number, dt: number): boolean {
    const [dx, dz] = [x - v.x, z - v.z];
    const d = Math.hypot(dx, dz);
    if (d < 1.6) {
      this.accelerate(v, 0, dt);
      this.move(v, dt, false);
      return true;
    }
    const off = wrapAngle(yawTo(dx, dz) - v.heading);
    v.heading = wrapAngle(v.heading + clamp(off, -turn * dt, turn * dt));
    this.accelerate(v, Math.abs(off) > 0.9 ? 0.6 : Math.min(speed, 1 + d * 0.8), dt);
    this.move(v, dt, false);
    return false;
  }

  /* ---------- 아군 전차 ---------- */
  private stepMate(m: Mate, dt: number): void {
    if (!m.alive) return;
    m.reload = Math.max(0, m.reload - dt);
    const wall = this.barricades.find((b) => !b.destroyed);
    // 플레이어보다 조금 뒤에서 따라가고, 막힌 곳 앞에서는 멈춰 선다
    const want = Math.max(m.x, Math.min(this.me.x - (Math.min(...CHOKES.map((c) => Math.abs(c - this.me.x))) < 26 ? m.trail + 4 : m.trail * 0.5), (wall?.x ?? 999) - 13, GATE.x - 16));
    if (want - m.x > 1.5) {
      const x = Math.min(want, m.x + 7);
      this.steer(m, x, laneZ(x, m.side), Math.min(MATE.speed, 2 + (want - m.x) * 0.7), 1.3, dt);
    } else {
      this.accelerate(m, 0, dt);
      this.move(m, dt, false);
    }
    // 플레이어에게 길을 비킨다
    for (const o of [this.me, ...this.mates]) {
      const d = flat(m, o);
      if (o === m || d > 5 || d < 1e-3) continue;
      const k = Math.min(5 - d, dt * 5);
      m.x += ((m.x - o.x) / d) * k;
      m.z += ((m.z - o.z) / d) * k;
    }
    if ((m.think -= dt) <= 0) {
      m.think = 0.5;
      const eye = { x: m.x, y: m.y + 2.4, z: m.z };
      m.target = this.enemies.filter((e) => e.alive && e.awake && flat(e, m) < MATE.range && this.sees(eye, { x: e.x, y: e.y + 1.8, z: e.z })).sort((a, b) => flat(a, m) - flat(b, m))[0] ?? null;
    }
    const t = m.target?.alive ? m.target : null;
    const s = t ? this.solve(m, this.scatter({ x: t.x, y: t.y + 1.1, z: t.z }, 0), TANK.shell) : { yaw: m.heading, pitch: 0 };
    m.turretYaw = wrapAngle(m.turretYaw + clamp(wrapAngle(s.yaw - m.turretYaw), -1.1 * dt, 1.1 * dt));
    m.pitch = lerp(m.pitch, clamp(s.pitch, ...TANK.pitch), Math.min(1, dt * 4));
    if (!t || m.reload > 0 || this.over || Math.abs(wrapAngle(s.yaw - m.turretYaw)) > 0.05) return;
    const aim = this.solve(m, this.scatter({ x: t.x, y: t.y + 1.1, z: t.z }, 1.2 + flat(m, t) * 0.026), TANK.shell);
    m.turretYaw = aim.yaw;
    m.pitch = clamp(aim.pitch, ...TANK.pitch);
    m.reload = MATE.reload * (0.85 + this.rng() * 0.4);
    this.launch(m, 'mate', TANK.shell, MATE.dmg, 'tank');
  }
  private scatter(p: Vec3, r: number): Vec3 {
    if (!r) return p;
    const a = this.rng() * Math.PI * 2;
    const k = r * Math.sqrt(this.rng());
    return { x: p.x + Math.cos(a) * k, y: p.y, z: p.z + Math.sin(a) * k };
  }

  /* ---------- 적 ---------- */
  /** 그 거리와 표적의 빠르기에서 탄착이 흩어지는 반지름(m) */
  static spread(dist: number, speed: number, shots: number): number {
    return 1.5 + dist * 0.032 + Math.abs(speed) * 0.34 + (shots ? 0 : 3.5);
  }
  private stepEnemy(e: Enemy, dt: number): void {
    if (!e.alive) return;
    const def = FOE[e.kind];
    if (!e.awake) {
      if (this.over || (this.me.x < e.wakeX && !this.mates.some((m) => m.alive && flat(m, e) < 45))) return;
      this.wake(e);
    }
    e.reload = Math.max(0, e.reload - dt);
    if ((e.think -= dt) <= 0) {
      e.think = 0.45;
      this.pick(e);
    }
    const t = e.target?.alive ? e.target : null;
    if (e.aiming > 0 && !t) e.aiming = 0;
    if (e.path.length > 1 && !e.aiming) {
      const [x, z] = e.path[e.leg]!;
      if (this.steer(e, x, z, def.speed, def.turn, dt)) e.leg = (e.leg + 1) % e.path.length;
    } else if (def.speed) {
      this.accelerate(e, 0, dt);
      this.move(e, dt, false);
    }
    const s = t ? this.solve(e, { x: t.x, y: t.y + 1.2, z: t.z }, FOE_SHELL, e.kind === 'gun' ? 1.1 : TANK.muzzle.up) : { yaw: e.heading, pitch: 0 };
    e.turretYaw = wrapAngle(e.turretYaw + clamp(wrapAngle(s.yaw - e.turretYaw), -0.9 * dt, 0.9 * dt));
    e.pitch = lerp(e.pitch, clamp(s.pitch, ...TANK.pitch), Math.min(1, dt * 4));
    if (!t || this.over) return;
    if (e.aiming > 0) {
      if ((e.aiming -= dt) > 0) return;
      e.aiming = 0;
      this.shoot(e, t);
    } else if (e.reload <= 0 && Math.abs(wrapAngle(s.yaw - e.turretYaw)) < 0.12) {
      e.aiming = AIM_SEC;
      if (t === this.me) this.events.push({ t: 'warn', enemy: e });
    }
  }
  private wake(e: Enemy): void {
    if (e.awake) return;
    e.awake = true;
    e.reload = 1 + this.rng() * 2;
    this.events.push({ t: 'contact', enemy: e });
  }
  /** 노릴 상대. 플레이어에게 몰리지 않게 나머지는 아군 전차를 노린다. */
  private pick(e: Enemy): void {
    const def = FOE[e.kind];
    const eye = { x: e.x, y: e.y + def.h - 0.2, z: e.z };
    const open = (v: Vehicle): boolean => v.alive && flat(v, e) < def.range && this.sees(eye, { x: v.x, y: v.y + 2, z: v.z });
    if (e.aiming > 0) {
      if (!e.target || !open(e.target)) e.aiming = 0;
      return;
    }
    const busy = this.enemies.filter((o) => o !== e && o.alive && o.target === this.me).length >= AIMERS;
    const mates = this.mates.filter(open).sort((a, b) => flat(a, e) - flat(b, e));
    const me = open(this.me);
    e.target = me && !(busy && mates.length) ? this.me : (mates[0] ?? null);
  }
  private shoot(e: Enemy, t: Vehicle): void {
    const d = flat(e, t);
    const f = dirFromAngles(t.heading, 0);
    const sec = (d / FOE_SHELL) * 0.7;
    const at = this.scatter({ x: t.x + f.x * t.speed * sec, y: t.y + 1.1, z: t.z + f.z * t.speed * sec }, TankBattle.spread(d, t.speed, e.shots));
    const s = this.solve(e, at, FOE_SHELL, e.kind === 'gun' ? 1.1 : TANK.muzzle.up);
    e.turretYaw = s.yaw;
    e.pitch = clamp(s.pitch, ...TANK.pitch);
    e.shots++;
    e.reload = FOE[e.kind].reload * (0.85 + this.rng() * 0.4);
    this.launch(e, 'enemy', FOE_SHELL, FOE[e.kind].dmg, e.kind);
  }

  /* ---------- 보병 ---------- */
  private stepFeet(dt: number): void {
    const lead = this.mates.map((m) => (m.alive ? m : this.me));
    this.feet.forEach((f, i) => {
      if (!f.alive) {
        // 분대원은 뒤처졌다가 다시 따라붙는다
        if (f.team === 'enemy' || this.time - f.diedAt < REVIVE) return;
        const v = lead[i < 3 ? 0 : 1]!;
        Object.assign(f, { alive: true, hp: 100, x: v.x - 9, z: clamp(v.z, -60, 60) });
      }
      const foe = this.nearFoe(f);
      if (f.team === 'ally') {
        const v = lead[i < 3 ? 0 : 1]!;
        const h = dirFromAngles(v.heading, 0);
        const k = i % 3;
        const [bx, sx] = [4.6 + k * 1.7, (k - 1) * 2.1];
        const [tx, tz] = [v.x - h.x * bx - h.z * sx, v.z - h.z * bx + h.x * sx];
        const d = Math.hypot(tx - f.x, tz - f.z);
        const run = d > (foe ? 7 : 1.4);
        const pace = d > 14 ? 9.4 : 6.8;
        if (run) {
          f.x += ((tx - f.x) / d) * Math.min(d, pace * dt);
          f.z += ((tz - f.z) / d) * Math.min(d, pace * dt);
        }
        f.ads = run ? 0 : 1;
        f.height = run ? 1.8 : 1.2;
        const face = run ? yawTo(tx - f.x, tz - f.z) : foe ? yawTo(foe.x - f.x, foe.z - f.z) : v.heading;
        f.yaw = wrapAngle(f.yaw + wrapAngle(face - f.yaw) * Math.min(1, dt * 9));
        if (run) f.next = Math.max(f.next, 0.4);
      } else {
        f.height = 1.2;
        if (foe) f.yaw = wrapAngle(f.yaw + wrapAngle(yawTo(foe.x - f.x, foe.z - f.z) - f.yaw) * Math.min(1, dt * 7));
      }
      f.y = groundY(f.x, f.z);
      f.pitch = foe ? Math.atan2(foe.y - f.y, flat(foe, f)) : 0;
      if (!foe || this.over || (f.next -= dt) > 0) return;
      f.next = this.rng() < 0.7 ? 0.16 : 1.4 + this.rng() * 1.8;
      f.shotAt = this.time;
      const miss = 0.9 + flat(f, foe) * 0.02;
      const to = { x: foe.x + (this.rng() - 0.5) * miss, y: foe.y + 0.6 + this.rng() * 0.8, z: foe.z + (this.rng() - 0.5) * miss };
      this.events.push({ t: 'shot', foot: f, to });
      if (this.rng() < 0.09) this.wound(foe, 34);
    });
  }
  private nearFoe(f: Foot): Foot | null {
    let best: Foot | null = null;
    let d = 62;
    for (const o of this.feet) {
      if (o.team === f.team || !o.alive) continue;
      const k = flat(o, f);
      if (k < d) [d, best] = [k, o];
    }
    return best;
  }
  private wound(f: Foot, dmg: number): void {
    if (!f.alive) return;
    f.hp -= dmg;
    f.hurtAt = this.time;
    if (f.hp > 0) return;
    f.alive = false;
    f.diedAt = this.time;
    if (f.team === 'enemy') {
      this.footKills++;
      this.bonus += 20;
    }
    this.events.push({ t: 'down', foot: f });
  }

  /* ---------- 포탄 ---------- */
  private stepRounds(dt: number): void {
    for (const r of [...this.rounds]) {
      r.age += dt;
      const v = Math.hypot(r.vx, r.vy, r.vz);
      const d = { x: r.vx / v, y: r.vy / v, z: r.vz / v };
      const hit = this.cast(r, d, v * dt, r.by === 'enemy' ? 'enemy' : 'ally');
      if (hit) {
        this.rounds.splice(this.rounds.indexOf(r), 1);
        this.land(r, { x: r.x + d.x * hit.t, y: r.y + d.y * hit.t, z: r.z + d.z * hit.t }, hit);
        continue;
      }
      r.x += r.vx * dt;
      r.y += r.vy * dt;
      r.z += r.vz * dt;
      r.vy -= TANK.gravity * dt;
      if (r.age > 6) this.rounds.splice(this.rounds.indexOf(r), 1);
    }
  }
  private land(r: Round, at: Vec3, hit: FrontHit): void {
    const water = at.x < -51.5;
    this.events.push({ t: 'impact', at, by: r.by, on: hit.on, water, big: r.by !== 'enemy' });
    if (hit.on === 'ground' && !water) this.scar(at, r.by === 'enemy' ? 1.3 : 1.9);
    let scored = false;
    const main = hit.on === 'enemy' ? hit.enemy : hit.on === 'barricade' ? hit.barricade : null;
    if (hit.on === 'enemy') scored = this.strike(hit.enemy, r.dmg, true, r.by);
    else if (hit.on === 'barricade') scored = this.batter(hit.barricade, r.by === 'enemy' ? 0 : r.dmg, r.by);
    else if (hit.on === 'prop') this.harm(hit.prop, r.dmg, yawTo(r.vx, r.vz));
    else if (hit.on === 'mate') this.hurtMate(hit.mate, r.dmg);
    else if (hit.on === 'player') this.damage(r.dmg, { x: at.x - r.vx, z: at.z - r.vz });
    // 둘레의 폭발 피해
    if (r.by !== 'enemy') {
      const dmg = r.by === 'player' ? TANK.splash.dmg : TANK.splash.dmg * 0.5;
      for (const e of this.enemies) {
        const s = splashAt(Math.max(0, flat(e, at) - FOE[e.kind].r) + Math.max(0, Math.abs(e.y + 1 - at.y) - 2), dmg);
        if (e !== main && e.alive && s > 0) scored = this.strike(e, s, false, r.by) || scored;
      }
      for (const b of this.barricades) {
        const off = Math.hypot(at.x - clamp(at.x, b.solid.x0, b.solid.x1), at.z - clamp(at.z, b.solid.z0, b.solid.z1));
        if (b !== main && !b.destroyed && splashAt(off, dmg) > 0) scored = this.batter(b, splashAt(off, dmg), r.by) || scored;
      }
    } else if (hit.on !== 'player' && splashAt(flat(this.me, at) - 1.4) > 0) this.damage(r.dmg * 0.25, { x: at.x, z: at.z });
    if (r.by === 'player' && scored) this.hits++;
    for (const f of this.feet) if (f.alive && f.team === (r.by === 'enemy' ? 'ally' : 'enemy') && flat(f, at) < TANK.splash.r) this.wound(f, splashAt(flat(f, at), 170));
    this.blast(at, TANK.splash.r * 0.75, r.dmg, hit.on === 'prop' ? hit.prop : null);
  }
  /** 폭발에 휩쓸린 담장·나무·드럼통 */
  private blast(at: Vec3, r: number, dmg: number, skip: Prop6 | null = null): void {
    for (const p of this.props) {
      if (p === skip || p.broken) continue;
      const { solid: s } = p;
      const d = Math.hypot(at.x - clamp(at.x, s.x0, s.x1), at.y - clamp(at.y, s.y0, s.y1), at.z - clamp(at.z, s.z0, s.z1));
      if (d < r) this.harm(p, dmg * (1 - (d / r) * 0.6), yawTo(p.x - at.x, p.z - at.z));
    }
  }
  private harm(p: Prop6, dmg: number, yaw: number): void {
    if (p.broken) return;
    p.hp -= dmg;
    if (p.hp <= 0) this.wreckProp(p, yaw, false);
  }
  private wreckProp(p: Prop6, yaw: number, crushed: boolean): void {
    if (p.broken) return;
    p.broken = true;
    p.brokeAt = this.time;
    p.fall = yaw;
    this.events.push({ t: 'prop', prop: p, crushed });
    if (p.kind !== 'barrel') return;
    // 드럼통은 터지며 둘레를 함께 부순다
    const at = { x: p.x, y: p.y + 0.5, z: p.z };
    this.events.push({ t: 'impact', at, by: 'player', on: 'prop', water: false, big: true });
    for (const e of this.enemies) if (e.alive && flat(e, p) < 6) this.strike(e, 60, false, 'player');
    for (const f of this.feet) if (f.alive && f.team === 'enemy' && flat(f, p) < 6) this.wound(f, 120);
    this.blast(at, 4.5, 60, p);
  }
  private scar({ x, y, z }: Vec3, r: number): void {
    this.scars.push({ x, y, z, r, sand: x < 2 });
    if (this.scars.length > MAX_CRATERS) this.scars.shift();
  }

  /** 적에게 피해를 준다. 살아 있던 적이 맞았으면 true. */
  private strike(e: Enemy, dmg: number, direct: boolean, by: Shooter): boolean {
    if (!e.alive || dmg <= 0) return false;
    this.wake(e);
    e.hp = Math.max(0, e.hp - dmg);
    e.hurtAt = this.time;
    const dead = e.hp === 0;
    if (dead) {
      e.alive = false;
      e.diedAt = this.time;
      e.speed = e.aiming = 0;
      if (by === 'player') this.kills++;
      else this.assists++;
      this.bonus += FOE[e.kind].score * (by === 'player' ? 1 : 0.5);
    }
    if (dead || dmg > 6) this.events.push({ t: 'enemy', enemy: e, dead, direct, by });
    if (dead) this.checkOpen();
    return true;
  }
  private batter(b: Barricade, dmg: number, by: Shooter): boolean {
    if (b.destroyed || dmg <= 0) return false;
    b.hp = Math.max(0, b.hp - dmg);
    b.hurtAt = this.time;
    b.destroyed = b.hp === 0;
    this.events.push({ t: 'barricade', barricade: b, broke: b.destroyed, by });
    if (!b.destroyed) return true;
    b.brokeAt = this.time;
    this.bonus += BARRICADE.score;
    // 길이 뚫리면 뒤따르던 보급조가 포탄을 채우고 수리한다
    const { me } = this;
    const [shells, hp] = [Math.min(TANK.resupply, TANK.shells - this.shells), Math.min(TANK.repair, TANK.hp - me.hp)];
    this.shells += shells;
    if (me.alive) me.hp += hp;
    for (const m of this.mates) if (m.alive) m.hp = Math.min(m.max, m.hp + 60);
    if (shells || hp) this.events.push({ t: 'supply', shells, hp });
    this.checkOpen();
    return true;
  }
  private checkOpen(): void {
    if (this.opened || !this.gateOpen) return;
    this.opened = true;
    this.events.push({ t: 'open' });
  }
  private hurtMate(m: Mate, dmg: number): void {
    if (!m.alive) return;
    m.hp = Math.max(0, m.hp - dmg * 1.4);
    m.hurtAt = this.time;
    if (m.hp === 0) {
      m.alive = false;
      m.diedAt = this.time;
      m.speed = 0;
    }
    this.events.push({ t: 'mate', mate: m, dead: !m.alive });
  }
  /** 플레이어 전차가 맞았다 */
  damage(dmg: number, from: { x: number; z: number } = { x: this.me.x + 1, z: this.me.z }): void {
    const { me } = this;
    if (!me.alive || this.over || dmg <= 0) return;
    const before = me.hp;
    me.hp = Math.max(0, me.hp - dmg);
    me.hurtAt = this.time;
    this.events.push({ t: 'hurt', dmg, from });
    if (before > 35 && me.hp <= 35 && me.hp > 0) this.events.push({ t: 'low' });
    if (me.hp > 0) return;
    me.alive = false;
    me.diedAt = this.time;
    me.speed = 0;
    this.failed = true;
    this.events.push({ t: 'fail' });
  }

  private stepGate(dt: number): void {
    const { gate } = this;
    const inside = this.gateOpen && flat(this.me, GATE) < GATE.r;
    if (inside !== gate.inside) {
      gate.inside = inside;
      this.events.push({ t: 'gate', on: inside });
    }
    gate.progress = clamp(gate.progress + (inside ? dt / GATE_SEC : -dt / 20), 0, 1);
    if (gate.progress < 1) return;
    gate.secured = true;
    this.events.push({ t: 'done' });
  }

  /* ---------- 자동 검증용 ---------- */
  destroyBarricade(n = 1): number {
    const live = this.barricades.filter((b) => !b.destroyed).slice(0, n);
    for (const b of live) {
      this.events.push({ t: 'impact', at: { x: b.x, y: b.y + 1, z: b.z }, by: 'player', on: 'barricade', water: false, big: true });
      this.batter(b, b.hp, 'player');
    }
    return live.length;
  }
  destroyEnemy(n = 1): number {
    const live = this.enemies.filter((e) => e.alive).sort((a, b) => a.x - b.x).slice(0, n);
    for (const e of live) {
      this.events.push({ t: 'impact', at: { x: e.x, y: e.y + 1, z: e.z }, by: 'player', on: 'enemy', water: false, big: true });
      this.strike(e, e.hp, true, 'player');
    }
    return live.length;
  }
  /** 남은 것을 모두 부수고 관문을 확보한다 */
  complete(): boolean {
    if (this.over) return false;
    this.destroyBarricade(99);
    this.destroyEnemy(99);
    Object.assign(this.me, { x: GATE.x - 4, z: GATE.z, y: groundY(GATE.x - 4, GATE.z), speed: 0 });
    this.gate.progress = 1;
    this.gate.secured = true;
    this.events.push({ t: 'done' });
    return true;
  }
}
