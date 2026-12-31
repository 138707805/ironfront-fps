import { blastAt, type Blast } from './explosion';
import { AttackDrone, DRONE, type DroneSpot, type DroneStick } from './atdrone';
import type { DroneGuard, GuardEvent } from './counterdrone';
import { fireOf, HEAVY, pierceOf, rocketOf, scorch, stageOf, trackOf, type Plating, type StageNo } from './atescale';
import { aheadOf, MINE, MineField, mineSpot, reachSpot, under, type Mine } from './atmine';
import type { Point } from './conquest';
import { FIRE } from './incendiary';
import { CROSS_AT, roadAt, roadLen, type Branch } from './crossmap';
import { clamp, damp, dirFromAngles, wrapAngle, yawTo, type Team, type Vec3 } from './math';
import { makeBody } from './physics';
import { chestOf } from './pillbox';
import type { Impact, Mission, Sim } from './sim';
import { blocked, raySolid, rayWorld, type Solid } from './solids';
import { THROWABLES } from './throwables';
import { scatter } from './weapons';

export { buildCrossroads } from './crossmap';

export type ArmorZone = 'front' | 'side' | 'rear';
export type VehicleKind = 'car' | 'tank';

/** 로켓: 초속, 낙차, 재장전, 싣고 있는 수 */
export const ROCKET = {
  speed: 105, gravity: 4, life: 4.5, damage: 100, reload: 3.2,
  /** 쏘고 나서 저절로 재장전을 시작하기까지 */
  auto: 0.6,
  count: 6,
  /** 다 떨어졌을 때 한 번 더 갖다주는 수와 걸리는 시간 */
  spare: 3, spareSec: 7,
  /** 반동: 들리는 각(라디안)과 돌아오는 빠르기 */
  kick: 0.05, settle: 5,
  zoom: 3,
  /** 빗나가 가까이에서 터졌을 때 자기에게 미치는 폭풍 */
  splash: { radius: 5, damage: 60, core: 1 } as Blast,
} as const;
/** 부위별 배율. 정면은 튕겨 낸다. */
export const ZONE_MULT: Record<ArmorZone, number> = { front: 0.1, side: 1, rear: 1.6 };
export const ZONE_TEXT: Record<ArmorZone, string> = { front: '정면 · 도탄', side: '측면 명중 · 유효타', rear: '후면 명중 · 치명타' };
/** 정면은 앞 ±35°, 후면은 뒤 ±45° */
export const ZONE_DEG = { front: 35, rear: 135 } as const;

export interface VehicleSpec {
  label: string;
  hp: number;
  speed: number;
  /** 차체 반폭, 반길이, 높이 */
  w: number;
  l: number;
  h: number;
  /** 차체와 포탑이 도는 빠르기(라디안/초) */
  turn: number;
  slew: number;
  range: number;
  /** 도로 위 멈춰 쏘는 자리(교차로까지의 거리, 음수는 지난 뒤)와 머무는 시간 */
  halts: readonly (readonly [at: number, sec: number])[];
}
export const VEHICLES: Record<VehicleKind, VehicleSpec> = {
  car: { label: '적 장갑차', hp: 100, speed: 11, w: 1.35, l: 2.7, h: 1.75, turn: 1.6, slew: 1.8, range: 130, halts: [[58, 2.4], [-26, 2.6]] },
  tank: { label: '적 전차', hp: 250, speed: 7, w: 1.6, l: 3.1, h: 1.6, turn: 0.9, slew: 0.8, range: 170, halts: [[108, 4.5], [30, 4], [-24, 4.5]] },
};
/** 장갑차 기관총과 전차 주포. 플레이어에게 가는 피해에는 전장의 0.42배가 또 걸린다. */
export const FOE_GUN = {
  car: { gap: 0.11, burst: 9, rest: 1.7, damage: 13, spread: 1.05 },
  tank: { speed: 85, reload: 5.2, spread: 0.85, blast: { radius: 6.5, damage: 150, core: 1.4 } as Blast },
} as const;
/** 파도 하나: 무엇이, 어느 길로, 앞차보다 몇 초 뒤에 */
export type Wave = readonly (readonly [VehicleKind, Branch, gap: number])[];
export const WAVES: readonly Wave[] = [
  [['car', 'north', 0], ['car', 'south', 3.2]],
  [['car', 'south', 0], ['tank', 'north', 1.5]],
  [['tank', 'south', 0], ['car', 'north', 3]],
];
export const ARMOR_TOTAL = WAVES.reduce((n, w) => n + w.length, 0);
/** 첫 파도까지, 파도 사이, 이긴 뒤의 여운(초) */
const PACE = { first: 5, between: 8, outro: 3.6 } as const;
/** 교차로에서 이보다 먼 길에서는 이만큼 빨리 달린다 */
const RUSH = { until: 135, speed: 1.6 } as const;
/** 큰길에서 두 대가 겹치지 않게 비켜 달리는 폭 */
const LANE: Record<Branch, number> = { north: -1.7, south: 1.7 };

/* ---------- 순수 함수 ---------- */
/** 날아온 방향과 차가 바라보는 방향으로 맞은 부위를 정한다. 높이는 보지 않는다. */
export function armorZone(impactDir: { x: number; z: number }, vehicleForward: { x: number; z: number }): ArmorZone {
  const l = Math.hypot(impactDir.x, impactDir.z) * Math.hypot(vehicleForward.x, vehicleForward.z);
  if (l < 1e-9) return 'side';
  // 마주 보고 날아오면 0°, 뒤에서 쫓아오면 180°
  const deg = (Math.acos(clamp(-(impactDir.x * vehicleForward.x + impactDir.z * vehicleForward.z) / l, -1, 1)) * 180) / Math.PI;
  return deg <= ZONE_DEG.front ? 'front' : deg >= ZONE_DEG.rear ? 'rear' : 'side';
}
export const zoneDamage = (zone: ArmorZone, base: number = ROCKET.damage): number => base * ZONE_MULT[zone];
/** 그 부위만 맞혀 부수는 데 드는 발수 */
export const shotsToKill = (kind: VehicleKind, zone: ArmorZone): number => Math.ceil(VEHICLES[kind].hp / zoneDamage(zone));
export const forwardOf = (heading: number): { x: number; z: number } => ({ x: -Math.sin(heading), z: -Math.cos(heading) });

export interface Rocket extends Vec3 {
  vx: number;
  vy: number;
  vz: number;
  age: number;
}
export function launchRocket(from: Vec3, yaw: number, pitch: number): Rocket {
  const d = dirFromAngles(yaw, pitch);
  return { ...from, vx: d.x * ROCKET.speed, vy: d.y * ROCKET.speed, vz: d.z * ROCKET.speed, age: 0 };
}
export function stepRocket(r: Rocket, dt: number): void {
  r.vy -= ROCKET.gravity * dt;
  r.x += r.vx * dt;
  r.y += r.vy * dt;
  r.z += r.vz * dt;
  r.age += dt;
}
/** 수평 거리 d, 높이차 up인 곳을 맞히는 올림각 */
export function rocketPitch(d: number, up: number): number {
  const { speed: v, gravity: g } = ROCKET;
  const k = v ** 4 - g * (g * d * d + 2 * up * v * v);
  return k < 0 ? Math.PI / 4 : Math.atan2(v * v - Math.sqrt(k), g * d);
}

/** 발사기: 장전됨 → 발사 → 재장전. 약실에 든 한 발도 남은 수에 든다. */
export class Launcher {
  left: number = ROCKET.count;
  loaded = true;
  /** 재장전이 끝나기까지. 0이면 재장전 중이 아니다. */
  reloadT = 0;
  private autoT = 0;

  fire(): boolean {
    if (!this.loaded) return false;
    this.loaded = false;
    this.left--;
    this.autoT = ROCKET.auto;
    return true;
  }
  /** 빈 발사기에 다음 로켓을 밀어 넣기 시작한다 */
  reload(): boolean {
    if (this.loaded || this.reloadT > 0 || !this.left) return false;
    this.reloadT = ROCKET.reload;
    return true;
  }
  /** 막 장전이 끝났으면 true */
  step(dt: number): boolean {
    if (this.loaded) return false;
    if (this.reloadT > 0) return (this.reloadT = Math.max(0, this.reloadT - dt)) === 0 && this.finish();
    if ((this.autoT -= dt) <= 0) this.reload();
    return false;
  }
  finish(): boolean {
    if (this.loaded || !this.left) return false;
    this.reloadT = 0;
    return (this.loaded = true);
  }
  refill(n: number = ROCKET.count): void {
    this.left = Math.max(this.left, n);
  }
}

/* ---------- 차량 ---------- */
export interface Vehicle extends Vec3, Plating {
  id: number;
  kind: VehicleKind;
  branch: Branch;
  hp: number;
  alive: boolean;
  /** 길 위에서 달린 거리, 비켜 선 폭 */
  s: number;
  off: number;
  heading: number;
  turretYaw: number;
  speed: number;
  /** 다음에 멈출 자리와 멈춰 있는 시간 */
  halt: number;
  haltT: number;
  /** 자동 검증이 차를 돌려 세운 방향과 남은 시간 */
  held: number | null;
  heldT: number;
  fireT: number;
  burst: number;
  /** 플레이어를 보고 있는지 */
  sees: boolean;
  hurtAt: number;
  firedAt: number;
  diedAt: number;
  /** 마지막으로 맞은 부위 */
  zone: ArmorZone | null;
  /** 엔진이 타는 시간과 궤도가 끊겨 멈춘 시간 */
  burnT: number;
  trackedT: number;
}
export function makeVehicle(id: number, kind: VehicleKind, branch: Branch): Vehicle {
  const at = roadAt(branch, 0);
  const heading = yawTo(at.dx, at.dz);
  return {
    id, kind, branch, x: at.x, y: 0, z: at.z, hp: VEHICLES[kind].hp, alive: true, s: 0, off: LANE[branch], heading, turretYaw: heading, speed: 0,
    halt: 0, haltT: 0, held: null, heldT: 0, fireT: 1.5, burst: 0, sees: false, hurtAt: -99, firedAt: -99, diedAt: -99, zone: null, burnT: 0, trackedT: 0, heavy: false, era: 0,
  };
}
export const labelOf = (v: Vehicle): string => (v.heavy ? HEAVY.label : VEHICLES[v.kind].label);
export const turnTo = (a: number, to: number, max: number): number => wrapAngle(a + clamp(wrapAngle(to - a), -max, max));
export const muzzleOf = (v: Vehicle): Vec3 => {
  const d = forwardOf(v.turretYaw);
  const len = v.kind === 'tank' ? 3 : 1.6;
  return { x: v.x + d.x * len, y: v.kind === 'tank' ? 2 : 2.05, z: v.z + d.z * len };
};

/** 차체와 포탑 상자에 광선이 닿는 거리. 빗나가면 null. pad: 상자를 부풀리는 폭. */
export function rayVehicle(o: Vec3, d: Vec3, v: Vehicle, maxT: number, pad = 0): number | null {
  const c = Math.cos(v.heading);
  const s = Math.sin(v.heading);
  const [dx, dz] = [o.x - v.x, o.z - v.z];
  const lo = { x: dx * c - dz * s, y: o.y, z: dx * s + dz * c };
  const ld = { x: d.x * c - d.z * s, y: d.y, z: d.x * s + d.z * c };
  const { w, l, h } = VEHICLES[v.kind];
  const box = (x: number, z: number, y0: number, y1: number): Solid => ({ x0: -x - pad, y0: y0 - pad, z0: -z - pad, x1: x + pad, y1: y1 + pad, z1: z + pad, mat: 'metal' });
  const hits = [box(w, l, 0.3, h), box(w * 0.62, l * 0.42, h, h + 0.75)].flatMap((b) => raySolid(lo, ld, b, maxT)?.t ?? []);
  return hits.length ? Math.min(...hits) : null;
}

/** 차에서 본 자리: x는 오른쪽, z는 뒤쪽 */
export function localOf(v: Vehicle, at: { x: number; z: number }): { x: number; z: number } {
  const [c, s, dx, dz] = [Math.cos(v.heading), Math.sin(v.heading), at.x - v.x, at.z - v.z];
  return { x: dx * c - dz * s, z: dx * s + dz * c };
}
/** 차체에 닿은 자리가 어느 면인지 */
export function spotAt(v: Vehicle, at: Vec3): DroneSpot {
  const { w, l, h } = VEHICLES[v.kind];
  if (at.y > h - 0.05) return 'top';
  const { x, z } = localOf(v, at);
  return Math.abs(x) / w > Math.abs(z) / l ? 'side' : z > 0 ? 'rear' : 'front';
}

export interface Shell extends Vec3 {
  vx: number;
  vy: number;
  vz: number;
  life: number;
  by: Vehicle;
}
export type AtkEvent =
  | { t: 'wave'; no: number; count: number; tank: boolean }
  /** 전술 단계가 바뀌었다 */
  | { t: 'stage'; n: StageNo; label: string }
  /** 반응장갑이 벗겨졌다 */
  | { t: 'era'; v: Vehicle; by: 'rocket' | 'drone' | 'mine' | 'fire' }
  | { t: 'fire'; from: Vec3; dir: Vec3 }
  | { t: 'loaded' | 'dry' | 'empty' }
  | { t: 'supply'; n: number }
  | { t: 'hit'; v: Vehicle; zone: ArmorZone; at: Vec3; damage: number; killed: boolean; absorbed?: boolean }
  | { t: 'burst'; at: Vec3 }
  | { t: 'cannon'; v: Vehicle; from: Vec3 }
  | { t: 'mg'; v: Vehicle; impact: Impact }
  | { t: 'splash'; at: Vec3; near: boolean }
  /** 자폭 드론. empty: 남은 드론이 없다, back: 불러들였다, crash: 차가 아닌 것을 들이받았다 */
  | { t: 'drone'; ev: 'launch' | 'dive' | 'expire' | 'empty' | 'back' | 'crash'; at: Vec3 }
  | { t: 'drone'; ev: 'hit'; at: Vec3; v: Vehicle; spot: DroneSpot; damage: number; killed: boolean }
  /** 대전차 지뢰. bad: 묻을 수 없는 자리 */
  | { t: 'mine'; ev: 'place' | 'armed' | 'bad' | 'empty'; at: Vec3; id: number }
  | { t: 'mine'; ev: 'blast'; at: Vec3; id: number; v: Vehicle | null; killed: boolean }
  /** 소이탄이 차체에 바로 맞아 불이 붙었다 */
  | { t: 'ignite'; at: Vec3; v: Vehicle }
  /** 대드론 사격. 'wear'가 down이면 드론을 잃었다. */
  | { t: 'guard'; e: GuardEvent }
  /** 로켓이 아닌 것에 부서졌다 */
  | { t: 'wreck'; v: Vehicle; by: 'drone' | 'mine' | 'fire' }
  | { t: 'done' | 'fail' };

/** 조준선 끝에 걸린 차와 그 부위 */
export interface Sight {
  v: Vehicle;
  zone: ArmorZone;
  /** 로켓이 실제로 닿는 조준인지. 아니면 조준선이 가까울 뿐이다. */
  hit: boolean;
  range: number;
}

/** 교차로 방어. 플레이어의 몸과 엄폐·연막은 보병 전장(Sim)이 맡고, 여기서는 로켓과 장갑 대열을 다룬다. */
export class AntitankMission implements Mission {
  readonly launcher = new Launcher();
  vehicles: Vehicle[] = [];
  rockets: Rocket[] = [];
  shells: Shell[] = [];
  events: AtkEvent[] = [];
  time = 0;
  /** 지금까지 시작한 파도 수 */
  wave = 0;
  /** 전술 단계. 파도가 실제로 나올 때만 오른다. */
  stage: StageNo = 1;
  done = false;
  failed = false;
  outro = 0;
  /** 반동으로 들린 각 */
  kick = 0;
  zoomed = false;
  fired = 0;
  readonly hits: Record<ArmorZone, number> = { front: 0, side: 0, rear: 0 };
  /** 마지막 일격이 어느 부위였는지. other: 드론·지뢰·소이탄 */
  readonly kills: Record<ArmorZone | 'other', number> = { front: 0, side: 0, rear: 0, other: 0 };
  readonly drone = new AttackDrone();
  /** 드론을 쏘는 보병과 승무원. 붙이지 않으면 드론은 배터리와 재밍만 걱정한다. */
  guard: DroneGuard | null = null;
  /** 드론의 조종간. 화면 쪽이 채운다. */
  stick: DroneStick = { mx: 0, mz: 0, sprint: false };
  /** 드론을 띄우기 전에 서 있었는지 */
  private stood = true;
  /** 이 판에 나올 대열 */
  readonly waves: readonly Wave[] = WAVES;
  readonly mines = new MineField();
  protected hp = 100;
  protected nextT: number = PACE.first;
  protected spareT = 0;
  protected readonly queue: { kind: VehicleKind; branch: Branch; t: number }[] = [];
  private ready = false;

  get left(): number {
    return this.total - this.killed;
  }
  get total(): number {
    return this.waves.reduce((n, w) => n + w.length, 0);
  }
  get killed(): number {
    return this.kills.front + this.kills.side + this.kills.rear + this.kills.other;
  }
  get over(): boolean {
    return this.done || this.failed;
  }
  get alive(): Vehicle[] {
    return this.vehicles.filter((v) => v.alive);
  }
  record() {
    const { side, rear } = this.kills;
    return { kills: this.killed, total: this.total, side, rear, bounced: this.hits.front, fired: this.fired, hp: this.hp, sec: this.time };
  }
  live(points: readonly Point[]): readonly Point[] {
    return points.slice(0, 1);
  }
  judge(sim: Sim): Team | null {
    if (this.failed || !sim.player.alive) return 'enemy';
    return this.done && this.outro >= PACE.outro ? 'ally' : null;
  }
  setup(sim: Sim): void {
    if (this.ready) return;
    this.ready = true;
    sim.unarmed = true;
    sim.fire.strike = (from, to) => this.douse(sim, from, to);
    for (const s of sim.soldiers) if (s.brain) Object.assign(s, { alive: false, respawnT: Infinity, diedAt: -99 });
    Object.assign(sim.player, makeBody(-39.3, 0, 7), { yaw: -Math.PI / 2, pitch: 0 });
  }

  step(sim: Sim, dt: number): void {
    this.setup(sim);
    if (this.done) this.outro += dt;
    if (!this.over) this.time += dt;
    this.kick *= Math.exp(-dt * ROCKET.settle);
    this.fly(sim, dt);
    this.shellsFly(sim, dt);
    if (this.over) return;
    this.hp = Math.ceil(sim.player.hp);
    if (!sim.player.alive) {
      this.failed = true;
      this.hp = 0;
      this.drone.off();
      this.events.push({ t: 'fail' });
      return;
    }
    if (this.launcher.step(dt)) this.events.push({ t: 'loaded' });
    this.supply(dt);
    this.flow(dt);
    this.resist(sim, dt);
    this.pilot(sim, dt);
    this.field(sim, dt);
    for (const v of this.vehicles) {
      if (v.alive) this.scald(sim, v, dt);
      if (!v.alive) continue;
      this.drive(v, dt);
      this.shove(sim, v);
      this.shoot(sim, v, dt);
    }
    if (this.killed >= this.total) {
      this.done = true;
      this.recall();
      this.events.push({ t: 'done' });
    }
  }

  /* ---------- 파도와 보급 ---------- */
  protected flow(dt: number): void {
    for (const q of this.queue) if ((q.t -= dt) <= 0) this.send(q.kind, q.branch);
    this.queue.splice(0, this.queue.length, ...this.queue.filter((q) => q.t > 0));
    if (this.wave >= this.waves.length || this.queue.length || this.alive.length || (this.nextT -= dt) > 0) return;
    const list = this.waves[this.wave++]!;
    this.escalate(this.wave);
    list.forEach(([kind, branch, gap]) => (gap ? this.queue.push({ kind, branch, t: gap }) : this.send(kind, branch)));
    this.nextT = PACE.between;
    this.events.push({ t: 'wave', no: this.wave, count: list.length, tank: list.some(([k]) => k === 'tank') });
  }
  protected send(kind: VehicleKind, branch: Branch): void {
    const v = makeVehicle(this.vehicles.length, kind, branch);
    this.plate(v);
    this.vehicles.push(v);
  }
  /** 지금 단계에 맞는 장갑을 전차에 두른다 */
  protected plate(v: Vehicle): void {
    const heavy = v.kind === 'tank' && stageOf(this.stage).heavy;
    Object.assign(v, { heavy, era: heavy ? 1 : 0 });
  }
  /** 전술 단계를 올린다. 드론이 받는 재밍도 함께 바뀐다. */
  escalate(n: number): void {
    const { no, label, jam } = stageOf(n);
    this.stage = no;
    this.drone.jam = jam;
    this.events.push({ t: 'stage', n: no, label });
  }
  /** 반응장갑을 벗긴다. 이미 없으면 아무 일도 없다. */
  protected strip(v: Vehicle, by: 'rocket' | 'drone' | 'mine' | 'fire', left = 0): void {
    if (!v.era) return;
    v.era = left;
    if (!left) this.events.push({ t: 'era', v, by });
  }
  protected supply(dt: number): void {
    if (this.launcher.left || !this.spareT) return;
    if ((this.spareT -= dt) > 0) return;
    this.spareT = 0;
    this.give(ROCKET.spare);
  }
  private give(n: number): void {
    this.launcher.refill(n);
    this.events.push({ t: 'supply', n: this.launcher.left });
  }

  /* ---------- 발사기 ---------- */
  fire(sim: Sim): boolean {
    const p = sim.player;
    if (this.over || !p.alive) return false;
    if (!this.launcher.fire()) {
      this.events.push({ t: 'dry' });
      return false;
    }
    this.fired++;
    const from = sim.eye(p);
    this.rockets.push(launchRocket(from, p.yaw, p.pitch));
    this.kick = ROCKET.kick;
    // 뒤로 뿜은 연기가 자리를 드러낸다
    sim.noise = { x: p.x, z: p.z, time: sim.time };
    this.events.push({ t: 'fire', from, dir: dirFromAngles(p.yaw, p.pitch) });
    if (!this.launcher.left) {
      this.spareT = ROCKET.spareSec;
      this.events.push({ t: 'empty' });
    }
    return true;
  }
  reload(): boolean {
    return !this.over && this.launcher.reload();
  }
  private fly(sim: Sim, dt: number): void {
    const hard = sim.solids.filter((s) => s.y1 < 39);
    this.rockets = this.rockets.filter((r) => {
      const from = { x: r.x, y: r.y, z: r.z };
      stepRocket(r, dt);
      const len = Math.hypot(r.x - from.x, r.y - from.y, r.z - from.z);
      const d = { x: (r.x - from.x) / len, y: (r.y - from.y) / len, z: (r.z - from.z) / len };
      const wall = rayWorld(from, d, len, hard)?.t ?? Infinity;
      let best: Vehicle | null = null;
      let t = Math.min(wall, len);
      for (const v of this.vehicles) {
        const h = rayVehicle(from, d, v, t);
        if (h === null) continue;
        t = h;
        best = v;
      }
      if (!best && wall > len) return r.age < ROCKET.life;
      const at = { x: from.x + d.x * t, y: from.y + d.y * t, z: from.z + d.z * t };
      if (best?.alive) this.strike(sim, best, armorZone(d, forwardOf(best.heading)), at);
      else this.events.push({ t: 'burst', at });
      const own = blastAt(at, sim.player, hard, ROCKET.splash);
      if (own > 0) sim.damage(sim.player, own, sim.player, false, 'grenade', at);
      return false;
    });
  }
  /** 장갑 앞에 선 것이 남기는 피해의 몫. 기본 규칙에는 앞에 선 것이 없다. */
  protected shield(_v: Vehicle, _spot: DroneSpot, _at: Vec3, _by: 'rocket' | 'drone' | 'fire'): number {
    return 1;
  }
  protected strike(sim: Sim, v: Vehicle, zone: ArmorZone, at: Vec3): void {
    // 정면은 원래 튕겨 내므로 반응장갑이 닳지 않는다
    const plated = zone !== 'front' && v.era > 0;
    const damage = (zone === 'front' ? zoneDamage(zone) : rocketOf(v, zoneDamage(zone))) * this.shield(v, zone, at, 'rocket');
    this.hits[zone]++;
    v.zone = zone;
    v.hp = Math.max(0, v.hp - damage);
    v.hurtAt = this.time;
    const killed = v.hp <= 0;
    if (killed) this.wreck(sim, v, zone);
    this.events.push({ t: 'hit', v, zone, at, damage, killed, ...(plated && { absorbed: true }) });
    if (plated) this.strip(v, 'rocket');
  }

  /* ---------- 드론·지뢰·불 ---------- */
  /** 띄우거나, 떠 있으면 불러들인다 */
  useDrone(sim: Sim): boolean {
    return this.drone.active ? this.recall() : this.launch(sim);
  }
  launch(sim: Sim): boolean {
    const p = sim.player;
    if (this.over || !p.alive || this.drone.active) return false;
    const at = sim.eye(p);
    const ok = this.drone.launch(at, p.yaw);
    this.events.push({ t: 'drone', ev: ok ? 'launch' : 'empty', at });
    // 화면을 보는 동안 몸은 엄폐물 뒤로 숙인다
    if (ok) [this.stood, p.crouch] = [!p.crouch, true];
    return ok;
  }
  recall(): boolean {
    const { x, y, z } = this.drone;
    if (!this.drone.recall()) return false;
    this.events.push({ t: 'drone', ev: 'back', at: { x, y, z } });
    return true;
  }
  /** 눈앞으로 들이받는다. v를 주면 그 차를 쫓는다. */
  dive(v?: Vehicle | null): boolean {
    const { x, y, z } = this.drone;
    if (this.over || !this.drone.dive(v ?? undefined)) return false;
    this.events.push({ t: 'drone', ev: 'dive', at: { x, y, z } });
    return true;
  }
  /** 드론을 내려놓고 띄우기 전의 자세로 돌아온다 */
  stand(sim: Sim): void {
    if (this.stood) sim.player.crouch = false;
  }
  /** 드론이 다가오면 보병과 승무원이 쏜다. 연막과 섬광은 이들의 눈도 가린다. */
  protected resist(sim: Sim, dt: number): void {
    const { guard: g } = this;
    if (!g) return;
    g.step(dt, this.drone, this.vehicles, sim.solids.filter((s) => s.y1 < 39), (from, to) => sim.smoke.sight(from, to) * sim.flash.sightMult(from));
    for (const e of g.events.splice(0)) this.events.push({ t: 'guard', e });
  }
  protected pilot(sim: Sim, dt: number): void {
    if (!this.drone.active) return;
    const e = this.drone.step(dt, this.stick, this.alive, sim.solids.filter((s) => s.y1 < 39));
    if (!e) return;
    if (e.t === 'hit') {
      const { at, v, spot } = e;
      const damage = this.warhead(v) * this.shield(v, spot, at, 'drone');
      const killed = this.hurt(sim, v, damage, 'drone');
      if (killed) this.drone.kills++;
      this.events.push({ t: 'drone', ev: 'hit', at, v, spot, damage, killed });
      return this.strip(v, 'drone');
    }
    this.events.push({ t: 'drone', ev: e.t, at: e.at });
    if (e.t !== 'crash') return;
    // 바로 옆에 떨어져도 차체가 폭풍을 맞는다
    for (const v of this.alive) {
      if (Math.hypot(v.x - e.at.x, v.z - e.at.z) < VEHICLES[v.kind].l + DRONE.near && this.hurt(sim, v, (this.warhead(v) * this.shield(v, armorZone({ x: v.x - e.at.x, z: v.z - e.at.z }, forwardOf(v.heading)), e.at, 'drone')) / 2, 'drone')) this.drone.kills++;
    }
  }
  /** 드론이 그 차에 주는 피해. 요격망과 반응장갑이 깎는다. */
  protected warhead(v: Vehicle): number {
    return pierceOf(v, DRONE.damage * stageOf(this.stage).drone);
  }
  /** 불길: 중장갑도 달아오르고, 불 속에 있는 동안 반응장갑이 타 없어진다 */
  protected scald(sim: Sim, v: Vehicle, dt: number): void {
    const burn = sim.fire.burn(v, dt, VEHICLES[v.kind].w);
    if (burn > 0) this.strip(v, 'fire', scorch(v, dt));
    this.hurt(sim, v, fireOf(v, burn), 'fire');
  }
  /** 날아가던 소이탄이 차체에 맞았는지. 맞으면 바로 다치고 불이 붙는다. */
  protected douse(sim: Sim, from: Vec3, to: Vec3): { at: Vec3; on: Vehicle } | null {
    const len = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
    if (len < 1e-6) return null;
    const d = { x: (to.x - from.x) / len, y: (to.y - from.y) / len, z: (to.z - from.z) / len };
    for (const v of this.alive) {
      const t = rayVehicle(from, d, v, len, 0.15);
      if (t === null) continue;
      const at = { x: from.x + d.x * t, y: from.y + d.y * t, z: from.z + d.z * t };
      this.events.push({ t: 'ignite', at, v });
      this.hurt(sim, v, fireOf(v, FIRE.direct) * this.shield(v, spotAt(v, at), at, 'fire'), 'fire');
      return { at, on: v };
    }
    return null;
  }
  /** 바로 앞에 지뢰를 묻는다. 자리를 주면 거기에 묻는다. */
  placeMine(sim: Sim, spot?: { x: number; z: number }): Mine | null {
    const p = sim.player;
    if (this.over || !p.alive || (!spot && this.mines.placing)) return null;
    const at = spot ? mineSpot(spot.x, spot.z, sim.solids) : reachSpot(p, sim.solids);
    const mine = at && this.mines.place(at);
    const { x, z } = at ?? spot ?? aheadOf(p);
    this.events.push({ t: 'mine', ev: mine ? 'place' : this.mines.left ? 'bad' : 'empty', at: { x, y: at?.y ?? 0, z }, id: mine?.id ?? 0 });
    return mine;
  }
  private field(sim: Sim, dt: number): void {
    for (const e of this.mines.step(dt, this.alive)) {
      const { x, y, z, id } = e.mine;
      if (e.t === 'armed') this.events.push({ t: 'mine', ev: 'armed', at: { x, y, z }, id });
      else this.burst(sim, e.mine);
    }
  }
  /** 터진 지뢰: 밟은 차는 부서지거나 궤도가 끊기고, 가까운 사람도 다친다 */
  private burst(sim: Sim, m: Mine): void {
    const at = { x: m.x, y: m.y + 0.2, z: m.z };
    const on = this.alive.filter((v) => under(m, v));
    let killed = false;
    for (const v of on) {
      // 바닥에서 터지는 지뢰는 반응장갑이 막지 못하고 함께 벗긴다
      v.trackedT = trackOf(v, MINE.track);
      this.strip(v, 'mine');
      killed = this.hurt(sim, v, v.kind === 'car' ? v.hp : MINE.damage, 'mine') || killed;
    }
    this.events.push({ t: 'mine', ev: 'blast', at, id: m.id, v: on[0] ?? null, killed });
    const own = blastAt(at, sim.player, sim.solids, MINE.blast);
    if (own > 0) sim.damage(sim.player, own, sim.player, false, 'grenade', at);
  }
  /** 로켓이 아닌 피해. 이번에 부서졌으면 true. */
  protected hurt(sim: Sim, v: Vehicle, damage: number, by: 'drone' | 'mine' | 'fire'): boolean {
    if (!v.alive || damage <= 0) return false;
    v.hp = Math.max(0, v.hp - damage);
    v.hurtAt = this.time;
    if (v.hp > 0) return false;
    this.wreck(sim, v, 'other');
    this.events.push({ t: 'wreck', v, by });
    return true;
  }
  private wreck(sim: Sim, v: Vehicle, zone: ArmorZone | 'other'): void {
    v.alive = false;
    v.hp = 0;
    v.speed = 0;
    v.diedAt = this.time;
    this.kills[zone]++;
    // 잔해는 몸도 총알도 막는 엄폐물로 남는다
    const { w, l, h } = VEHICLES[v.kind];
    const [c, s] = [Math.abs(Math.cos(v.heading)), Math.abs(Math.sin(v.heading))];
    const [hx, hz] = [w * c + l * s * 0.85, w * s + l * c * 0.85];
    sim.solids.push({ x0: v.x - hx, y0: 0, z0: v.z - hz, x1: v.x + hx, y1: h, z1: v.z + hz, mat: 'metal' });
    if (this.alive.length || this.queue.length || this.killed >= this.total) return;
    // 파도 하나를 막으면 로켓과 투척무기를 채우고, 드론과 지뢰도 더 받는다
    this.nextT = PACE.between;
    this.spareT = 0;
    this.give(ROCKET.count);
    sim.smokeCount = Math.max(sim.smokeCount, 2);
    sim.flashCount = Math.max(sim.flashCount, THROWABLES.flash.count);
    sim.incendiaryCount = Math.max(sim.incendiaryCount, THROWABLES.incendiary.count);
    this.drone.count += DRONE.supply;
    this.mines.left++;
  }

  /* ---------- 대열 ---------- */
  protected drive(v: Vehicle, dt: number): void {
    const spec = VEHICLES[v.kind];
    v.trackedT = Math.max(0, v.trackedT - dt);
    if ((v.heldT -= dt) > 0 || v.trackedT > 0) {
      v.speed = 0;
      return;
    }
    v.held = null;
    const end = roadLen(v.branch);
    const halt = spec.halts[v.halt];
    // 사거리 밖의 먼 길은 서둘러 달려와 기다리는 시간을 줄인다
    let want = v.s >= end - 1 ? 0 : spec.speed * (v.s < CROSS_AT - RUSH.until ? RUSH.speed : 1);
    if (halt && v.s >= CROSS_AT - halt[0]) {
      want = 0;
      if ((v.haltT += dt) >= halt[1]) {
        v.halt++;
        v.haltT = 0;
      }
    }
    // 큰길에서는 앞차와 거리를 둔다
    if (this.vehicles.some((o) => o !== v && o.alive && o.s > v.s && o.s - v.s < 11 && v.s < CROSS_AT - 4)) want = Math.min(want, spec.speed * 0.35);
    v.speed += clamp(want - v.speed, -14 * dt, 5 * dt);
    v.s = Math.min(end, v.s + v.speed * dt);
    const at = roadAt(v.branch, v.s);
    // 길을 막은 잔해는 옆으로 비켜 간다
    const block = this.vehicles.find((o) => !o.alive && Math.hypot(o.x - at.x, o.z - at.z) < 13);
    const side = block ? (block.x - at.x) * -at.dz + (block.z - at.z) * at.dx : 0;
    v.off += ((block ? (side > 0 ? side - 4.4 : side + 4.4) : LANE[v.branch]) - v.off) * damp(1.3, dt) * Math.min(1, v.speed / 3);
    const [px, pz] = [v.x, v.z];
    v.x = at.x - at.dz * v.off;
    v.z = at.z + at.dx * v.off;
    const moved = Math.hypot(v.x - px, v.z - pz);
    v.heading = turnTo(v.heading, moved > 0.02 ? yawTo(v.x - px, v.z - pz) : yawTo(at.dx, at.dz), spec.turn * dt);
  }
  /** 달리는 차는 사람을 밀어낸다 */
  private shove(sim: Sim, v: Vehicle): void {
    const p = sim.player;
    const [dx, dz] = [p.x - v.x, p.z - v.z];
    const d = Math.hypot(dx, dz);
    const r = VEHICLES[v.kind].l + 0.3;
    if (d >= r || d < 1e-3) return;
    p.x += (dx / d) * (r - d);
    p.z += (dz / d) * (r - d);
  }
  protected shoot(sim: Sim, v: Vehicle, dt: number): void {
    const spec = VEHICLES[v.kind];
    const p = sim.player;
    const at = chestOf(p);
    const from = { x: v.x, y: spec.h + 0.45, z: v.z };
    const away = Math.hypot(at.x - from.x, at.z - from.z);
    const hard = sim.solids.filter((s) => s.y1 < 39);
    // 연기가 사이에 끼거나 섬광에 눈이 멀면 그만큼 가까워야 보이고, 보여도 더 빗나간다
    v.sees = away < spec.range * sim.smoke.sight(from, at) * sim.flash.sightMult(from) && !blocked(from, sim.eye(p), hard);
    v.turretYaw = turnTo(v.turretYaw, v.sees ? yawTo(at.x - v.x, at.z - v.z) : v.heading, spec.slew * dt);
    if ((v.fireT -= dt) > 0) return;
    if (!v.sees || sim.frozen || Math.abs(wrapAngle(yawTo(at.x - v.x, at.z - v.z) - v.turretYaw)) > 0.06) {
      v.burst = 0;
      v.fireT = Math.max(v.fireT, 0.25);
      return;
    }
    const by = sim.soldiers.find((s) => s.brain && s.team === 'enemy')!;
    const muzzle = muzzleOf(v);
    const loose = (1 + v.speed * 0.12) / Math.max(0.25, sim.smoke.aim(from, at)) / sim.flash.aimMult(from);
    v.firedAt = this.time;
    const aim = (up: number): Vec3 => {
      const [dx, dy, dz] = [at.x - muzzle.x, at.y + up - muzzle.y, at.z - muzzle.z];
      const l = Math.hypot(dx, dy, dz);
      return { x: dx / l, y: dy / l, z: dz / l };
    };
    if (v.kind === 'car') {
      const g = FOE_GUN.car;
      if (v.burst <= 0) v.burst = g.burst;
      v.fireT = --v.burst > 0 ? g.gap : g.rest * (0.8 + sim.rng() * 0.5);
      const d = scatter(aim(0), g.spread * loose, sim.rng);
      // 맵 가장자리의 보이지 않는 벽 안쪽에서 총알을 잇는다
      const skip = muzzle.x > 78 ? (78 - muzzle.x) / d.x : 0;
      const hit = sim.cast({ x: muzzle.x + d.x * skip, y: muzzle.y + d.y * skip, z: muzzle.z + d.z * skip }, d, 'enemy', spec.range * 1.3);
      this.events.push({ t: 'mg', v, impact: hit.impact });
      if (hit.victim) sim.damage(hit.victim, g.damage, by, false, 'pillbox', from);
      return;
    }
    const g = FOE_GUN.tank;
    v.fireT = g.reload * (0.85 + sim.rng() * 0.4);
    const t = away / g.speed;
    const d = scatter(aim(0), g.spread * loose, sim.rng);
    this.shells.push({ ...muzzle, vx: d.x * g.speed, vy: d.y * g.speed + (SHELL_DROP * t) / 2, vz: d.z * g.speed, life: 4, by: v });
    this.events.push({ t: 'cannon', v, from: muzzle });
  }
  private shellsFly(sim: Sim, dt: number): void {
    if (!this.shells.length) return;
    const hard = sim.solids.filter((s) => s.y1 < 39);
    const p = sim.player;
    this.shells = this.shells.filter((s) => {
      const from = { x: s.x, y: s.y, z: s.z };
      s.vy -= SHELL_DROP * dt;
      const v = Math.hypot(s.vx, s.vy, s.vz);
      const d = { x: s.vx / v, y: s.vy / v, z: s.vz / v };
      let hit = rayWorld(from, d, v * dt, hard)?.t ?? null;
      const chest = chestOf(p);
      const k = (chest.x - from.x) * d.x + (chest.y - from.y) * d.y + (chest.z - from.z) * d.z;
      if (p.alive && k > 0 && k < (hit ?? v * dt) && Math.hypot(from.x + d.x * k - chest.x, from.y + d.y * k - chest.y, from.z + d.z * k - chest.z) < 0.7) hit = k;
      if (hit === null) {
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        s.z += s.vz * dt;
        return (s.life -= dt) > 0;
      }
      const at = { x: from.x + d.x * hit, y: Math.max(0.1, from.y + d.y * hit), z: from.z + d.z * hit };
      // 폭심을 조금 물려 자기가 때린 벽 속에서 터지지 않게 한다
      const c = { x: at.x - d.x * 0.3, y: at.y + 0.15, z: at.z - d.z * 0.3 };
      const { blast } = FOE_GUN.tank;
      const dmg = blastAt(c, p, hard, blast) * (blocked(c, chest, hard) ? 0.4 : 1);
      const by = sim.soldiers.find((q) => q.brain && q.team === 'enemy')!;
      if (p.alive && dmg > 0) sim.damage(p, dmg, by, false, 'grenade', at);
      this.events.push({ t: 'splash', at, near: Math.hypot(at.x - p.x, at.z - p.z) < 14 });
      return false;
    });
  }

  /* ---------- 조준경과 경고 ---------- */
  /** 지금 쏘면 로켓이 닿을 차. 없으면 조준선에서 가장 가까운 차. */
  sight(sim: Sim): Sight | null {
    const p = sim.player;
    const eye = sim.eye(p);
    const r = launchRocket(eye, p.yaw, p.pitch);
    const hard = sim.solids.filter((s) => s.y1 < 39);
    const live = this.alive;
    if (!live.length) return null;
    for (let i = 0; i < 70; i++) {
      const from = { x: r.x, y: r.y, z: r.z };
      stepRocket(r, 1 / 25);
      const len = Math.hypot(r.x - from.x, r.y - from.y, r.z - from.z);
      const d = { x: (r.x - from.x) / len, y: (r.y - from.y) / len, z: (r.z - from.z) / len };
      const wall = rayWorld(from, d, len, hard)?.t ?? Infinity;
      for (const v of live) {
        const t = rayVehicle(from, d, v, Math.min(len, wall));
        if (t !== null) return { v, zone: armorZone(d, forwardOf(v.heading)), hit: true, range: Math.hypot(v.x - eye.x, v.z - eye.z) };
      }
      if (wall < len) break;
    }
    const look = dirFromAngles(p.yaw, 0);
    let best: Sight | null = null;
    let near = 0.14;
    for (const v of live) {
      const [dx, dz] = [v.x - eye.x, v.z - eye.z];
      const range = Math.hypot(dx, dz);
      const off = Math.acos(clamp((dx * look.x + dz * look.z) / range, -1, 1));
      if (off >= near) continue;
      near = off;
      best = { v, zone: armorZone({ x: dx, z: dz }, forwardOf(v.heading)), hit: false, range };
    }
    return best;
  }
  /** 가장 가까운(먼저 보이는) 살아 있는 차 */
  nearest(sim: Sim): Vehicle | null {
    const gap = (v: Vehicle): number => Math.hypot(v.x - sim.player.x, v.z - sim.player.z);
    return this.alive.sort((a, b) => gap(a) - gap(b))[0] ?? null;
  }
  /** 교차로로 다가오는 맨 앞 차와 남은 도로 */
  get approach(): { v: Vehicle; range: number } | null {
    const v = this.alive.filter((o) => o.s < CROSS_AT - 20).sort((a, b) => b.s - a.s)[0];
    return v ? { v, range: Math.round((CROSS_AT - v.s) / 10) * 10 } : null;
  }

  /* ---------- 자동 검증용 ---------- */
  /**
   * 가장 가까운 차의 그 부위를 겨눈다. 그 부위가 플레이어 쪽을 보지 않거나 멀고 가려져 있으면
   * 차를 방어선 앞 도로로 옮겨 돌려 세운 뒤 겨눈다. 겨눈 차는 6초 동안 서 있다.
   */
  aimZone(sim: Sim, zone: ArmorZone): boolean {
    this.setup(sim);
    if (!this.alive.length && this.wave < this.waves.length) {
      this.nextT = 0;
      this.flow(0);
    }
    const v = this.nearest(sim);
    if (!v || this.over) return false;
    const eye = sim.eye(sim.player);
    const hard = sim.solids.filter((s) => s.y1 < 39);
    const center = (): Vec3 => ({ x: v.x, y: 1, z: v.z });
    if (Math.hypot(v.x - eye.x, v.z - eye.z) > 80 || blocked(eye, center(), hard)) {
      const spot = Array.from({ length: 60 }, (_, i) => CROSS_AT + 24 - i).find((s) => {
        const at = roadAt(v.branch, s);
        return !blocked(eye, { x: at.x, y: 1, z: at.z }, hard) && this.vehicles.every((o) => o === v || Math.hypot(o.x - at.x, o.z - at.z) > 8);
      }) ?? CROSS_AT;
      const at = roadAt(v.branch, spot);
      Object.assign(v, { s: spot, x: at.x, z: at.z, off: 0 });
    }
    const [dx, dz] = [v.x - eye.x, v.z - eye.z];
    const toward = yawTo(dx, dz);
    if (armorZone({ x: dx, z: dz }, forwardOf(v.heading)) !== zone) v.heading = wrapAngle(toward + (zone === 'front' ? Math.PI : zone === 'rear' ? 0 : Math.PI / 2));
    v.held = v.heading;
    v.heldT = 6;
    sim.player.yaw = toward;
    sim.player.pitch = rocketPitch(Math.hypot(dx, dz), 1 - eye.y);
    return true;
  }
  /** 상대가 없으면 뒤따르는 차나 다음 파도를 바로 부른다 */
  rouse(sim: Sim): void {
    this.setup(sim);
    if (this.alive.length) return;
    this.nextT = 0;
    this.flow(this.queue.length ? 99 : 0);
  }
  /** 장전된 지뢰를 바로 터뜨린다. id를 비우면 플레이어에게 가장 가까운 것. */
  blastMine(sim: Sim, id?: number): Mine | null {
    const p = sim.player;
    const gap = (m: Mine): number => Math.hypot(m.x - p.x, m.z - p.z);
    const m = this.mines.mines.filter((q) => q.armed && (id === undefined || q.id === id)).sort((a, b) => gap(a) - gap(b))[0];
    if (!m || this.over || !this.mines.blast(m)) return null;
    this.burst(sim, m);
    return m;
  }
  /** 파도는 그대로 두고 단계만 옮긴다. 다음 파도가 나오면 단계는 다시 파도를 따른다. */
  force(n: number): void {
    this.escalate(n);
    for (const v of this.alive) this.plate(v);
  }
  kill(sim: Sim, n = 1): number {
    let done = 0;
    for (; done < Math.floor(n) && !this.over; done++) {
      this.rouse(sim);
      const v = this.nearest(sim);
      if (!v) break;
      Object.assign(v, { hp: 1, era: 0 });
      this.strike(sim, v, 'side', { x: v.x, y: 1, z: v.z });
    }
    return done;
  }
}
const SHELL_DROP = 6;
