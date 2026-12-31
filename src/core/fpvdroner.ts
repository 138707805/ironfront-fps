import { clamp, damp, dirFromAngles, wrapAngle, yawTo, type Rng, type Vec3 } from './math';
import { blocked, rayWorld, type Solid } from './solids';
import { DEPTH } from './trenchmap';

/** 플레이어가 직접 모는 공격 드론. 드론의 눈으로 날아가 적 진지 앞에서 기폭한다. */
export const FPV = {
  /** 한 판에 띄울 수 있는 수와 다시 띄우기까지(초) */
  count: 2,
  cooldown: 8,
  battery: 45,
  cruise: 17,
  boost: 26,
  grip: 3.2,
  rise: { speed: 6, sec: 0.7 },
  /** 신호가 닿는 거리와, 스스로 돌아오기 시작하고 조종을 돌려주는 세기 */
  range: 130,
  weak: 0.22,
  regain: 0.42,
  hp: 3,
  floor: 0.45,
  ceiling: 42,
  /** 이 안에 표적이 들면 기폭하라고 알린다. 폭발은 blast까지 닿는다. */
  reach: 8,
  blast: 9,
  /** 이만큼 붙은 채 부딪히면 저절로 기폭한다 */
  touch: 4,
  damage: 125,
  fall: 1.7,
  boom: 1.1,
} as const;

export type FoeKind = 'squad' | 'nest' | 'tank' | 'battery';
export const FOE_NAME: Record<FoeKind, string> = { squad: '보병', nest: '기관총좌', tank: '전차', battery: '포진지' };
export interface Foe extends Vec3 {
  id: number;
  kind: FoeKind;
  hp: number;
  yaw: number;
  /** 마지막으로 쏜 시각 */
  shotAt: number;
}
const HP: Record<FoeKind, number> = { squad: 30, nest: 72, tank: 210, battery: 90 };
/** 참호 너머 철조망 뒤의 적 진지: 기관총좌 셋과 보병 일곱, 전차 하나 */
const POSTS: readonly (readonly [FoeKind, number, number])[] = [
  ['nest', -36, -43], ['nest', 6, -46], ['nest', 44, -44],
  ['squad', -39, -44.4], ['squad', -33, -45], ['squad', 2.6, -47.4], ['squad', 9.4, -46.6], ['squad', 13, -49], ['squad', 40.6, -45.4], ['squad', 47.2, -46.2],
  ['tank', -12, -48],
];
export const makeFoes = (): Foe[] => POSTS.map(([kind, x, z], id) => ({ id, kind, x, y: DEPTH, z, hp: HP[kind], yaw: Math.PI, shotAt: -9 }));
/** 적이 드론을 쏘는 거리, 1초에 쏘는 수, 한 발이 맞을 확률 */
const GUNS: Record<FoeKind, { range: number; rate: number; odds: number } | null> = {
  squad: { range: 42, rate: 2.2, odds: 0.035 }, nest: { range: 50, rate: 6, odds: 0.032 }, tank: null, battery: null,
};

export type FpvState = 'ready' | 'flying' | 'boom' | 'crash' | 'cooldown';
export type FpvEvent =
  | { t: 'launch' }
  | { t: 'weak' }
  | { t: 'shot'; from: Vec3; to: Vec3 }
  | { t: 'hit'; at: Vec3; left: number }
  | { t: 'down'; at: Vec3; why: 'fire' | 'signal' | 'wall' }
  | { t: 'boom'; at: Vec3; kills: number }
  | { t: 'crash'; at: Vec3 }
  | { t: 'kill'; foe: Foe }
  | { t: 'ready' };
export interface FpvStick {
  mx: number;
  mz: number;
  sprint: boolean;
}
/** 폭발의 피해: 가까울수록 크고 blast 밖에는 없다 */
export const boomDamage = (far: number): number => (far >= FPV.blast ? 0 : FPV.damage * (1 - (far / FPV.blast) ** 2));
/** 조종기까지의 거리와 높이로 셈한 신호. 배터리가 다하면 0이다. */
export function signalOf(home: Vec3, d: Vec3, battery = 1): number {
  if (battery <= 0) return 0;
  const far = Math.hypot(d.x - home.x, d.z - home.z);
  // 땅에 붙으면 흙둑이 전파를 가린다
  const low = d.y < DEPTH + 1.2 && far > 30 ? 0.12 : 0;
  return clamp(1.12 - far / FPV.range - low, 0.02, 1);
}

export class FpvDroner {
  available: number = FPV.count;
  state: FpvState = 'ready';
  x = 0;
  y = 0;
  z = 0;
  vx = 0;
  vy = 0;
  vz = 0;
  yaw = 0;
  pitch = 0;
  hp: number = FPV.hp;
  battery: number = FPV.battery;
  signal = 1;
  cooldown = 0;
  kills = 0;
  /** 신호가 약해 스스로 돌아오는 중인지 */
  homing = false;
  target: Foe | null = null;
  readonly foes = makeFoes();
  home: Vec3 = { x: 0, y: 0, z: 0 };
  events: FpvEvent[] = [];
  /** 상태가 바뀐 뒤 지난 시간 */
  t = 0;
  /** 적이 맞힐 확률에 곱하는 값. 미션이 회피 기동을 셈해 넣는다. */
  dodge = 1;
  private time = 0;

  constructor(private readonly rng: Rng) {}

  get flying(): boolean {
    return this.state === 'flying';
  }
  /** 화면이 드론의 눈에 머무는 동안: 나는 중, 떨어지는 중, 터진 직후 */
  get watching(): boolean {
    return this.flying || this.state === 'crash' || this.state === 'boom';
  }
  get alive(): Foe[] {
    return this.foes.filter((f) => f.hp > 0);
  }
  get at(): Vec3 {
    return { x: this.x, y: this.y, z: this.z };
  }
  get speed(): number {
    return Math.hypot(this.vx, this.vy, this.vz);
  }
  /** 표적까지의 거리. 없으면 0. */
  get dist(): number {
    return this.target ? distTo(this, this.target) : 0;
  }
  launch(from: Vec3, yaw: number): boolean {
    if (this.state !== 'ready' || !this.available) return false;
    this.available--;
    const d = dirFromAngles(yaw, 0);
    this.home = { ...from };
    Object.assign(this, { x: from.x + d.x * 0.5, y: from.y + 0.3, z: from.z + d.z * 0.5, vx: 0, vy: FPV.rise.speed, vz: 0, yaw, pitch: 0, hp: FPV.hp, battery: FPV.battery, signal: 1, homing: false, target: null });
    this.go('flying');
    this.events.push({ t: 'launch' });
    return true;
  }
  /** 기폭한다. 쓰러뜨린 수, 날고 있지 않으면 null. */
  detonate(): number | null {
    if (!this.flying) return null;
    const { at } = this;
    let kills = 0;
    for (const f of this.alive) {
      f.hp -= boomDamage(distTo(this, f));
      if (f.hp > 0) continue;
      f.hp = 0;
      kills++;
      this.events.push({ t: 'kill', foe: f });
    }
    this.kills += kills;
    this.events.push({ t: 'boom', at, kills });
    this.go('boom');
    return kills;
  }
  step(dt: number, stick: FpvStick, solids: readonly Solid[]): void {
    this.time += dt;
    this.t += dt;
    if (this.state === 'cooldown') {
      this.cooldown = Math.max(0, this.cooldown - dt);
      if (this.cooldown > 0) return;
      this.go('ready');
      if (this.available) this.events.push({ t: 'ready' });
    } else if (this.state === 'boom') {
      if (this.t >= FPV.boom) this.rest();
    } else if (this.state === 'crash') this.tumble(dt);
    else if (this.flying) this.fly(dt, stick, solids);
  }

  private fly(dt: number, stick: FpvStick, solids: readonly Solid[]): void {
    this.battery = Math.max(0, this.battery - dt);
    this.signal = signalOf(this.home, this, this.battery);
    if (this.signal <= 0) return this.lose('signal');
    if (!this.homing && this.signal < FPV.weak) {
      this.homing = true;
      this.events.push({ t: 'weak' });
    } else if (this.homing && this.signal > FPV.regain) this.homing = false;

    let { mx, mz } = stick;
    if (this.homing) {
      // 조종이 끊기기 전에 띄운 자리 쪽으로 기수를 돌린다
      const want = yawTo(this.home.x - this.x, this.home.z - this.z);
      this.yaw = wrapAngle(this.yaw + clamp(wrapAngle(want - this.yaw), -2.6 * dt, 2.6 * dt));
      this.pitch += clamp(0.05 - this.pitch, -2 * dt, 2 * dt);
      [mx, mz] = [0, 1];
    }
    const d = dirFromAngles(this.yaw, this.pitch);
    const fast = stick.sprint && !this.homing ? FPV.boost : FPV.cruise;
    const [go, side] = [mz * fast, mx * fast * 0.7];
    const up = this.t < FPV.rise.sec ? FPV.rise.speed : 0;
    const k = damp(FPV.grip, dt);
    this.vx += (d.x * go + Math.cos(this.yaw) * side - this.vx) * k;
    this.vy += (d.y * go + up - this.vy) * k;
    this.vz += (d.z * go - Math.sin(this.yaw) * side - this.vz) * k;
    const len = this.speed * dt;
    if (len > 1e-6) {
      const m = { x: this.vx / this.speed, y: this.vy / this.speed, z: this.vz / this.speed };
      const wall = rayWorld(this.at, m, len + 0.2, solids);
      if (wall?.solid) {
        // 전차의 차체처럼 적에게 부딪히면 그 자리에서 터진다
        if (this.alive.some((f) => distTo(this, f) < FPV.touch)) return void this.detonate();
        // 빠르게 박으면 부서지고, 스치면 튕긴다
        if (this.speed > 13 && this.t > 1) return this.lose('wall');
        [this.vx, this.vy, this.vz] = [-this.vx * 0.3, Math.abs(this.vy) * 0.3 + 1, -this.vz * 0.3];
      } else {
        this.x += this.vx * dt;
        this.y += this.vy * dt;
        this.z += this.vz * dt;
      }
    }
    if (this.y < FPV.floor) [this.y, this.vy] = [FPV.floor, Math.max(0, this.vy)];
    this.y = Math.min(FPV.ceiling, this.y);
    this.x = clamp(this.x, -78, 78);
    this.z = clamp(this.z, -54, 54);
    this.target = this.seek();
    this.underFire(dt, solids);
  }
  /** 기수 앞쪽의 가장 가까운 적. 바로 옆이면 방향을 따지지 않는다. */
  private seek(): Foe | null {
    const d = dirFromAngles(this.yaw, this.pitch);
    let best: Foe | null = null;
    let near = Infinity;
    for (const f of this.alive) {
      const far = distTo(this, f);
      const ahead = ((f.x - this.x) * d.x + (f.y + 1 - this.y) * d.y + (f.z - this.z) * d.z) / (far || 1);
      if (far > 90 || (far > FPV.reach && ahead < 0.72)) continue;
      const score = far * (2 - ahead);
      if (score < near) [best, near] = [f, score];
    }
    return best;
  }
  /** 살아 있는 적이 드론을 쏜다. 빠를수록 덜 맞는다. */
  private underFire(dt: number, solids: readonly Solid[]): void {
    if (this.t < 1.2) return;
    for (const f of this.alive) {
      const g = GUNS[f.kind];
      if (!g) continue;
      const far = distTo(this, f);
      if (far > g.range) continue;
      f.yaw = yawTo(this.x - f.x, this.z - f.z);
      if (this.rng() > g.rate * dt) continue;
      const from = { x: f.x, y: f.y + 1.3, z: f.z };
      if (blocked(from, this.at, solids)) continue;
      f.shotAt = this.time;
      const hit = this.rng() < g.odds * (1.5 - Math.min(1, this.speed / FPV.boost)) * (1.3 - far / g.range) * this.dodge;
      const miss = hit ? 0 : 1.4;
      this.events.push({ t: 'shot', from, to: { x: this.x + (this.rng() - 0.5) * miss * 2, y: this.y + (this.rng() - 0.5) * miss * 2, z: this.z + (this.rng() - 0.5) * miss * 2 } });
      if (hit) this.damage(1);
      if (!this.flying) return;
    }
  }
  damage(n: number): void {
    if (!this.flying) return;
    this.hp = Math.max(0, this.hp - n);
    this.events.push({ t: 'hit', at: this.at, left: this.hp });
    if (!this.hp) this.lose('fire');
  }
  private lose(why: 'fire' | 'signal' | 'wall'): void {
    this.signal = why === 'signal' ? 0 : this.signal;
    this.events.push({ t: 'down', at: this.at, why });
    this.go('crash');
  }
  /** 비틀거리며 떨어져 땅에서 터진다 */
  private tumble(dt: number): void {
    this.vy -= 14 * dt;
    this.yaw = wrapAngle(this.yaw + 5 * dt);
    this.x += (this.vx * 0.6 + Math.sin(this.t * 13) * 2) * dt;
    this.y += this.vy * dt;
    this.z += (this.vz * 0.6 + Math.cos(this.t * 11) * 2) * dt;
    if (this.y > DEPTH + 0.1 && this.t < FPV.fall * 2) return;
    this.y = Math.max(this.y, 0.1);
    this.events.push({ t: 'crash', at: this.at });
    this.rest();
  }
  private rest(): void {
    this.cooldown = FPV.cooldown;
    this.target = null;
    this.signal = 0;
    this.go('cooldown');
  }
  private go(s: FpvState): void {
    this.state = s;
    this.t = 0;
  }
  /** getState에 싣는 모양 */
  report() {
    const r2 = (n: number): number => Math.round(n * 100) / 100;
    return {
      available: this.available, state: this.state, x: r2(this.x), y: r2(this.y), z: r2(this.z), dist: r2(this.dist), hp: this.hp, signal: r2(this.signal), cooldown: r2(this.cooldown), kills: this.kills,
      target: this.target && { id: this.target.id, kind: this.target.kind, hp: r2(this.target.hp) },
      battery: r2(this.battery / FPV.battery), homing: this.homing, foes: this.alive.length,
    };
  }
}
/** 몸통 높이까지의 거리 */
export const distTo = (d: Vec3, f: Vec3): number => Math.hypot(d.x - f.x, d.y - (f.y + 0.9), d.z - f.z);
