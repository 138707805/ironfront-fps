import type { AttackDrone } from './atdrone';
import { forwardOf, VEHICLES, type Vehicle } from './antitank';
import { SHARP, type GuardSkill } from './droneevade';
import { angleOf, anglesTo, leadOf, sub } from './flight';
import { clamp, dirFromAngles, wrapAngle, type Rng, type Vec3 } from './math';
import { rayWorld, type Solid } from './solids';

/**
 * 장갑 대열의 대드론 사격: 차 곁을 걷는 보병의 소총과, 해치로 몸을 내민 승무원의 기관총이 떠 있는 드론을 쏜다.
 * 탄은 실제로 날아가고, 드론의 몸(반지름 body)을 스친 발만 맞는다. 맴돌면 떨어지고, 빠르게 내리꽂으면 대개 뚫고 들어간다.
 */
export const GUARD = {
  hp: 100,
  body: 0.5,
  /** 이 아래로 깎이면 흔들리고(파손), 조종이 무뎌진다(반파) */
  smoke: 65,
  cripple: 32,
  /** 반파된 드론이 스스로 가라앉는 빠르기와 흔들림 */
  sink: 2.2,
  sway: 7,
  slew: 2.6,
  /** 알아채고 총을 들기까지(초) */
  notice: 0.8,
  rifle: { range: 70, rate: 4.5, speed: 340, spread: 0.036, damage: 7, burst: [0.5, 1.1], rest: [0.7, 1.7], y: 1.42 },
  gun: { range: 95, rate: 9, speed: 340, spread: 0.036, damage: 7, burst: [0.8, 1.5], rest: [0.8, 1.6], y: 0.95 },
} as const;
/** 차 한 대에 딸린 보병이 걷는 자리(차에서 본 옆, 앞뒤) */
export const ESCORT: readonly (readonly [side: number, back: number])[] = [[-2.7, 1.2], [2.7, -0.4], [-2.5, 3.9]];

export type ShooterKind = 'rifle' | 'gun';
export interface Shooter extends Vec3 {
  id: number;
  kind: ShooterKind;
  /** 딸린 차 */
  of: Vehicle;
  alive: boolean;
  diedAt: number;
  yaw: number;
  pitch: number;
  firing: boolean;
  shots: number;
  hits: number;
}
export interface GuardRound extends Vec3 {
  vx: number;
  vy: number;
  vz: number;
  left: number;
  by: Shooter;
}
export type DroneWear = 'ok' | 'smoke' | 'cripple' | 'down';
export const wearOf = (hp: number): DroneWear => (hp <= 0 ? 'down' : hp <= GUARD.cripple ? 'cripple' : hp <= GUARD.smoke ? 'smoke' : 'ok');
export const WEAR_TEXT: Record<DroneWear, string> = { ok: '정상', smoke: '파손', cripple: '반파', down: '격추' };
export type GuardEvent =
  | { t: 'alert' }
  | { t: 'shot'; by: Shooter; from: Vec3; to: Vec3 }
  | { t: 'hit'; at: Vec3; hp: number }
  | { t: 'wear'; wear: DroneWear; at: Vec3 };
/** 눈을 가리는 것: 연막과 섬광의 배율(0..1) */
export type Veil = (from: Vec3, to: Vec3) => number;

export class DroneGuard {
  readonly shooters: Shooter[] = [];
  rounds: GuardRound[] = [];
  events: GuardEvent[] = [];
  hp: number = GUARD.hp;
  shots = 0;
  hits = 0;
  downs = 0;
  time = 0;
  private flew = false;
  private seenT = 0;
  private readonly known = new Set<number>();
  private readonly wait = new Map<number, number>();
  private readonly left = new Map<number, number>();
  /** 사수들의 눈에 비친 드론의 속도와, 점사마다 앞지름을 틀리는 배율 */
  private readonly eyed = { x: 0, y: 0, z: 0 };
  private readonly skew = new Map<number, number>();

  /** skill: 사수의 솜씨. 비우면 기존 사수 그대로다. */
  constructor(private readonly rng: Rng, readonly skill: GuardSkill = SHARP) {}

  get wear(): DroneWear {
    return wearOf(this.hp);
  }
  get firing(): number {
    return this.shooters.filter((s) => s.firing).length;
  }
  get alive(): Shooter[] {
    return this.shooters.filter((s) => s.alive);
  }
  /** 총구. 보병은 어깨에서, 승무원은 해치 위에서 쏜다. */
  muzzle(s: Shooter): Vec3 {
    const d = dirFromAngles(s.yaw, s.pitch);
    const reach = s.kind === 'gun' ? 1.1 : 0.85;
    return { x: s.x + d.x * reach, y: s.y + d.y * reach, z: s.z + d.z * reach };
  }

  step(dt: number, q: AttackDrone, vehicles: readonly Vehicle[], solids: readonly Solid[], veil: Veil = () => 1): void {
    this.time += dt;
    for (const v of vehicles) this.join(v);
    for (const s of this.shooters) this.walk(s, dt);
    // 새로 띄운 드론은 성하다
    if (q.active && !this.flew) [this.hp, this.seenT] = [GUARD.hp, 0];
    const follow = this.skill.lag ? 1 - Math.exp(-dt / this.skill.lag) : 1;
    this.eyed.x += (q.vx - this.eyed.x) * follow;
    this.eyed.y += (q.vy - this.eyed.y) * follow;
    this.eyed.z += (q.vz - this.eyed.z) * follow;
    this.flew = q.active;
    for (const s of this.shooters) this.man(s, dt, q, solids, veil);
    this.fly(dt, q);
    if (q.active && this.wear === 'cripple') {
      // 반파된 기체는 가라앉으며 좌우로 비틀거린다
      q.y -= GUARD.sink * dt;
      q.yaw = wrapAngle(q.yaw + Math.sin(this.time * GUARD.sway) * 0.35 * dt);
    }
  }
  private join(v: Vehicle): void {
    if (this.known.has(v.id)) return;
    this.known.add(v.id);
    const add = (kind: ShooterKind): void => {
      const id = this.shooters.length;
      this.shooters.push({ id, kind, of: v, alive: true, diedAt: -99, x: v.x, y: 0, z: v.z, yaw: v.heading, pitch: 0, firing: false, shots: 0, hits: 0 });
      this.wait.set(id, this.rng() * GUARD[kind].rest[1]);
    };
    ESCORT.forEach(() => add('rifle'));
    add('gun');
  }
  /** 차 곁의 제자리를 따라 걷는다. 차가 부서지면 함께 쓰러진다. */
  private walk(s: Shooter, dt: number): void {
    const v = s.of;
    if (s.alive && !v.alive) [s.alive, s.firing, s.diedAt] = [false, false, this.time];
    if (!s.alive) return;
    if (s.kind === 'gun') return void Object.assign(s, { x: v.x, y: VEHICLES[v.kind].h + GUARD.gun.y, z: v.z });
    const f = forwardOf(v.heading);
    const [side, back] = ESCORT[s.id % (ESCORT.length + 1)]!;
    const to = { x: v.x - f.z * side - f.x * back, z: v.z + f.x * side - f.z * back };
    const gap = Math.hypot(to.x - s.x, to.z - s.z);
    // 처음 나타났거나 멀리 처졌으면 바로 제자리에 선다
    const k = gap > 12 || gap < 1e-6 ? 1 : Math.min(1, ((v.speed + 3) * dt) / gap);
    Object.assign(s, { x: s.x + (to.x - s.x) * k, y: GUARD.rifle.y, z: s.z + (to.z - s.z) * k });
  }
  private man(s: Shooter, dt: number, q: AttackDrone, solids: readonly Solid[], veil: Veil): void {
    s.firing = false;
    if (!s.alive) return;
    const g = GUARD[s.kind];
    const at = { x: q.x, y: q.y, z: q.z };
    const far = Math.hypot(at.x - s.x, at.y - s.y, at.z - s.z);
    this.wait.set(s.id, Math.max(0, this.wait.get(s.id)! - dt));
    const sees = q.active && far < g.range * veil(s, at) && !rayWorld(s, dirOf(s, at), far, solids);
    if (!sees) {
      s.yaw = wrapAngle(s.yaw + clamp(wrapAngle(s.of.heading - s.yaw), -dt, dt));
      s.pitch += clamp(-s.pitch, -dt, dt);
      return;
    }
    if (!this.seenT) this.events.push({ t: 'alert' });
    this.seenT ||= this.time;
    const { skill, eyed } = this;
    // 눈이 뒤처진 만큼 옛 자리를 본다. 솜씨가 기본이면 보이는 그대로다.
    const spot = { x: at.x - (q.vx - eyed.x) * skill.lag, y: at.y - (q.vy - eyed.y) * skill.lag, z: at.z - (q.vz - eyed.z) * skill.lag };
    const err = this.skew.get(s.id) ?? 1;
    const lead = leadOf(s, { ...spot, vx: eyed.x * err, vy: eyed.y * err, vz: eyed.z * err }, g.speed) ?? { ...at, t: 0 };
    const to = anglesTo(s, lead);
    const max = GUARD.slew * dt;
    s.yaw = wrapAngle(s.yaw + clamp(wrapAngle(to.yaw - s.yaw), -max, max));
    s.pitch += clamp(to.pitch - s.pitch, -max, max);
    if (this.time - this.seenT < GUARD.notice) return;
    let left = this.left.get(s.id) ?? 0;
    if (left <= 0) {
      if (this.wait.get(s.id)! > 0) return;
      left = g.burst[0] + this.rng() * (g.burst[1] - g.burst[0]);
      if (skill.lead) this.skew.set(s.id, 1 + (this.rng() * 2 - 1) * skill.lead);
    }
    const was = left;
    left -= dt;
    this.left.set(s.id, left);
    if (left <= 0) return void this.wait.set(s.id, (g.rest[0] + this.rng() * (g.rest[1] - g.rest[0])) * skill.rest);
    if (angleOf(dirFromAngles(s.yaw, s.pitch), sub(lead, s)) > 0.09) return;
    s.firing = true;
    if (Math.floor(left * g.rate) === Math.floor(was * g.rate)) return;
    const from = this.muzzle(s);
    const wide = g.spread * skill.scatter * (s.shots < skill.warn ? 3.5 : 1);
    const jitter = (): number => (this.rng() + this.rng() - 1) * wide;
    const d = dirFromAngles(s.yaw + jitter(), s.pitch + jitter());
    this.rounds.push({ ...from, vx: d.x * g.speed, vy: d.y * g.speed, vz: d.z * g.speed, left: g.range / g.speed + 0.08, by: s });
    s.shots++;
    this.shots++;
    const run = far + 14;
    this.events.push({ t: 'shot', by: s, from, to: { x: from.x + d.x * run, y: from.y + d.y * run, z: from.z + d.z * run } });
  }
  private fly(dt: number, q: AttackDrone): void {
    this.rounds = this.rounds.filter((r) => {
      const [x, y, z] = [r.x - q.x, r.y - q.y, r.z - q.z];
      const [vx, vy, vz] = [r.vx - q.vx, r.vy - q.vy, r.vz - q.vz];
      const t = clamp(-(x * vx + y * vy + z * vz) / (vx * vx + vy * vy + vz * vz || 1), 0, dt);
      const hit = q.active && Math.hypot(x + vx * t, y + vy * t, z + vz * t) <= GUARD.body;
      r.x += r.vx * dt;
      r.y += r.vy * dt;
      r.z += r.vz * dt;
      if (hit) this.hurt(q, GUARD[r.by.kind].damage * this.skill.damage, r.by);
      return !hit && (r.left -= dt) > 0;
    });
  }
  /** 드론을 깎는다. 다 깎이면 추락한다. */
  hurt(q: AttackDrone, n: number, by?: Shooter): void {
    if (!q.active) return;
    const was = this.wear;
    this.hp = Math.max(0, this.hp - n);
    this.hits++;
    if (by) by.hits++;
    const at = { x: q.x, y: q.y, z: q.z };
    this.events.push({ t: 'hit', at, hp: this.hp });
    const wear = this.wear;
    if (wear === was) return;
    if (wear === 'down') {
      this.downs++;
      q.off();
      this.flew = false;
    }
    this.events.push({ t: 'wear', wear, at });
  }
}
const dirOf = (a: Vec3, b: Vec3): Vec3 => {
  const l = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) || 1;
  return { x: (b.x - a.x) / l, y: (b.y - a.y) / l, z: (b.z - a.z) / l };
};
