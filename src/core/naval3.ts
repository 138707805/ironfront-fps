import { clamp, damp, wrapAngle, type Rng, type Vec3 } from './math';
import { ahead, ECHO, Echoes, flat, Quarters, relative, swing, yawOf, type Echo, type NavalRules, type Spot } from './navalop';

/** 제3막 「소리 없는 항로」의 국면 */
export const ROUTE_PHASES = ['depart', 'picket', 'harbor', 'identify', 'clear'] as const;
export type RoutePhase = (typeof ROUTE_PHASES)[number];

/** 잠수함 「은빛고래」: 빠르기, 조용한 빠르기, 트는 빠르기, 오르내리는 빠르기 */
export const WHALE = { fast: 16, quiet: 8.6, accel: 2.4, turn: 0.26, dive: 8, rise: 7, min: 9, start: 70 } as const;
/** 깊이의 눈금(m): 충전할 수 있는 곳, 수온약층, 경고, 압괴, 바다 밑 */
export const DEPTH = { snorkel: 15, layer: 120, warn: 230, crush: 260, floor: 330 } as const;
/** 약층 밑에서는 위의 소나가 이만큼만 듣는다 */
export const UNDER = 0.28;
/** 압괴 심도를 1m 넘을 때마다 1초에 잃는 내구 */
export const CRUSH = { rate: 0.32 } as const;
/** 전지: 가만히 있어도, 달릴 때, 긴급 잠항에 드는 양, 얕은 곳의 충전, 다 떨어진 뒤 버티는 시간 */
export const CELL = { idle: 0.1, run: 0.95, crash: 9, charge: 5, dead: 26, low: 25 } as const;
/** 긴급 잠항: 시간, 빠르기, 다시 쓰기까지, 소리 */
export const PLUNGE = { sec: 3.4, speed: 27, reload: 9, noise: 0.45 } as const;
/** 유선 어뢰: 수, 빠르기, 트는 빠르기, 스스로 찾는 거리, 선이 끊기는 빠르기와 길이 */
export const WIRE = { ammo: 5, speed: 34, turn: 0.75, seek: 210, life: 55, reload: 4, r: 24, slack: 11.5, length: 1600, noise: 0.4 } as const;
/** 기만기: 수, 떠 있는 시간, 발각 게이지를 낮추는 양 */
export const PUPPET = { ammo: 4, life: 13, reload: 4, calm: 38 } as const;
/** 발각: 듣는 거리, 1초에 오르는 양, 잦아드는 빠르기, 들킨 뒤 남는 양 */
export const DETECT = { range: 820, rate: 46, ping: 17, pingRange: 470, every: 6.5, cool: 3.4, left: 48, buoy: 26, buoyRange: 270, spot: 34 } as const;
/** 폭뢰: 한 번에 떨어지는 수와 간격, 가라앉는 빠르기, 다치는 반지름과 피해 */
export const RAIN = { n: 7, gap: 0.62, sink: 26, r: 58, damage: 27 } as const;
/** 초계기: 지나가는 간격과 빠르기, 떨어뜨리는 부표의 수와 듣는 시간 */
export const PLANE = { every: 34, first: 24, speed: 88, y: 60, buoys: 3, life: 34 } as const;
/** 목적지와 정박한 전략잠수함, 정체를 확인하는 거리·각·시간 */
export const GOAL = { z: -1750, boss: { x: 90, y: 96, z: -1800 }, range: 330, cone: 0.5, sec: 6 } as const;
/** 초계 구축함의 순찰 길: [이름, 가운데 x, z, 오가는 폭] */
export const PATROLS = [['초계함 하나', -60, -560, 330], ['초계함 둘', 80, -1040, 360], ['문지기', 40, -1500, 240]] as const;

/** 우리 능동 소나: 다시 쏘기까지, 물결의 빠르기와 닿는 거리, 자리가 드러나는 시간, 단번에 오르는 발각 */
export const SONAR = { reload: 6, wave: 620, range: ECHO.range, exposed: 10, give: 34 } as const;
/** 핑을 들은 구축함의 어뢰: 빠르기, 트는 빠르기, 깊이를 쫓는 빠르기, 달리는 시간, 피해, 맞는 거리, 쏘는 거리, 기만기에 꾀이는 거리와 확률, 다시 쏘기까지 */
export const STING = { speed: 21, turn: 0.4, sink: 9, life: 60, damage: 30, r: 17, range: 1300, lure: 480, sure: 0.9, every: 14 } as const;
/** 바닥의 높이: 두 벽 사이로 난 골짜기와 낮은 둔덕 */
export function bedAt(x: number, z: number): number {
  const roll = Math.sin(x * 0.011 + z * 0.006) * 14 + Math.sin(x * 0.027 - z * 0.017 + 2) * 8 + Math.sin(z * 0.043 + x * 0.031) * 3.6;
  const wall = Math.max(0, (Math.abs(x + Math.sin(z * 0.0045) * 70) - 560) / 220);
  return -DEPTH.floor - 14 + roll + Math.min(1, wall) ** 1.3 * (230 + Math.sin(z * 0.013 + Math.sign(x)) * 60 + roll * 2);
}

export interface Hunter extends Spot {
  id: number;
  name: string;
  yaw: number;
  v: number;
  hp: number;
  state: 'patrol' | 'hunt' | 'sunk';
  t: number;
  leg: number;
  home: Spot;
  span: number;
  pingT: number;
  /** 소나 물결의 반지름. 없으면 -1. */
  wave: number;
  /** 쫓아가는 자리 */
  datum: Spot;
}
export interface WireFish extends Vec3 {
  id: number;
  yaw: number;
  t: number;
  wired: boolean;
  hot: boolean;
}
/** 핑을 듣고 쏜 적 어뢰 */
export interface Sting extends Vec3 {
  id: number;
  yaw: number;
  t: number;
  lure: (Vec3 & { t: number }) | null;
  /** 이미 가려 본 기만기 */
  tried: Vec3 | null;
}
export type RouteEvent =
  | { t: 'sonar'; n: number; dist: number }
  | { t: 'echo' }
  | { t: 'quarters' }
  | { t: 'hostile'; yaw: number }
  | { t: 'lured' }
  | { t: 'phase'; phase: RoutePhase }
  | { t: 'layer'; under: boolean }
  | { t: 'loud' }
  | { t: 'ping'; at: Vec3; k: number }
  | { t: 'plane' }
  | { t: 'buoy'; at: Vec3 }
  | { t: 'caught'; by: Hunter | null }
  | { t: 'drop'; at: Vec3 }
  | { t: 'blast'; at: Vec3; dist: number }
  | { t: 'hurt'; at: Vec3; by: 'charge' | 'crush' | 'torp' }
  | { t: 'crash' }
  | { t: 'creak'; k: number }
  | { t: 'battery' }
  | { t: 'fire' }
  | { t: 'cut' }
  | { t: 'puppet'; at: Vec3 }
  | { t: 'dry'; what: 'torp' | 'puppet' | 'battery' }
  | { t: 'kill'; foe: Hunter; at: Vec3 }
  | { t: 'boom'; at: Vec3 }
  | { t: 'found' }
  | { t: 'done' }
  | { t: 'fail'; why: string };

/** 제3막의 규칙. 깊이는 아래로 +, 북쪽(-z)으로 나아간다. */
export class Route implements NavalRules {
  readonly act = 3;
  time = 0;
  phase: RoutePhase = 'depart';
  failed: string | null = null;
  hp = 100;
  battery = 100;
  /** 발각 0..100 */
  detect = 0;
  /** 그동안의 최고 발각 */
  peak = 0;
  noise = 0;
  readonly me = { x: 0, y: WHALE.start as number, z: 0, yaw: 0, v: 5, turn: 0, lever: 0.4, climb: 0 };
  /** 유선 어뢰를 이끄는 쪽 */
  readonly aim = { yaw: 0 };
  readonly crash = { left: 0, reload: 0 };
  hunters: Hunter[] = PATROLS.map(([name, x, z, span], i) => ({ id: i + 1, name, x: x - span * (i % 2 ? 1 : -1) * 0.8, z, yaw: i % 2 ? -Math.PI / 2 : Math.PI / 2, v: 9, hp: 100, state: 'patrol', t: 0, leg: i % 2 ? 1 : -1, home: { x, z }, span, pingT: 2 + i * 1.7, wave: -1, datum: { x, z } }));
  fish: WireFish[] = [];
  torps: number = WIRE.ammo;
  /** 우리 능동 소나: 남은 충전, 물결의 반지름(없으면 -1), 자리가 드러난 시간 */
  pingT = 0;
  wave = -1;
  exposed = 0;
  readonly echoes = new Echoes();
  readonly quarters = new Quarters();
  eels: Sting[] = [];
  private stingT = 0;
  puppets: (Vec3 & { t: number })[] = [];
  puppetsLeft: number = PUPPET.ammo;
  charges: (Vec3 & { deep: number; wait: number })[] = [];
  buoys: (Vec3 & { t: number })[] = [];
  readonly plane = { x: 0, z: 0, yaw: 0, on: false, t: PLANE.first as number, dropped: 0 };
  /** 정체 확인 0..1 */
  scan = 0;
  events: RouteEvent[] = [];
  private fireT = 0;
  private puppetT = 0;
  private burst = 0;
  private under = false;
  private loudT = 0;
  private creakT = 0;
  private deadT = 0;
  private alarmT = 0;
  private next = 10;
  readonly tally = { torps: 0, sunk: 0, caught: 0, crashes: 0, pings: 0 };

  constructor(private readonly rng: Rng) {}

  get over(): boolean {
    return this.phase === 'clear' || !!this.failed;
  }
  get deep(): number {
    return this.me.y;
  }
  get below(): boolean {
    return this.me.y > DEPTH.layer;
  }
  get quiet(): boolean {
    return this.me.v <= WHALE.quiet && !this.crash.left;
  }
  get active(): Hunter[] {
    return this.hunters.filter((h) => h.state !== 'sunk');
  }
  /** 이끌고 있는 어뢰 */
  get led(): WireFish | null {
    return this.fish.find((f) => f.wired) ?? null;
  }
  /** 쫓아오는 가장 가까운 적 어뢰 */
  get danger(): (Sting & { dist: number }) | null {
    return this.eels.filter((e) => !e.lure).map((e) => ({ ...e, dist: flat(e, this.me) })).sort((a, b) => a.dist - b.dist)[0] ?? null;
  }
  /** 가야 할 곳 */
  get goal(): Vec3 {
    if (this.phase === 'depart') return { x: 0, y: 0, z: -400 };
    if (this.phase === 'picket') return { x: 20, y: 0, z: -1260 };
    return { x: GOAL.boss.x, y: -GOAL.boss.y, z: GOAL.boss.z };
  }

  steer(turn: number, lever: number, climb: number): void {
    this.me.turn = clamp(turn, -1, 1);
    this.me.lever = clamp(lever, 0, 1);
    this.me.climb = clamp(climb, -1, 1);
  }
  plunge(): boolean {
    if (this.over || this.crash.reload > 0) return false;
    if (this.battery < CELL.crash) {
      this.events.push({ t: 'dry', what: 'battery' });
      return false;
    }
    this.battery -= CELL.crash;
    this.crash.left = PLUNGE.sec;
    this.crash.reload = PLUNGE.reload;
    this.tally.crashes++;
    this.events.push({ t: 'crash' });
    return true;
  }
  fire(): boolean {
    if (this.over || this.fireT > 0) return false;
    if (!this.torps) {
      this.events.push({ t: 'dry', what: 'torp' });
      return false;
    }
    const p = ahead(this.me, this.me.yaw, 46);
    // 한 번에 한 발만 이끈다
    for (const f of this.fish) f.wired = false;
    this.fish.push({ id: this.next++, x: p.x, y: -this.me.y, z: p.z, yaw: this.me.yaw, t: 0, wired: true, hot: false });
    this.torps--;
    this.fireT = WIRE.reload;
    this.burst = WIRE.noise;
    this.tally.torps++;
    this.events.push({ t: 'fire' });
    return true;
  }
  decoy(): boolean {
    if (this.over || this.puppetT > 0) return false;
    if (!this.puppetsLeft) {
      this.events.push({ t: 'dry', what: 'puppet' });
      return false;
    }
    this.puppetsLeft--;
    this.puppetT = PUPPET.reload;
    const p = ahead(this.me, this.me.yaw + Math.PI, 50);
    const at = { x: p.x, y: -this.me.y, z: p.z };
    this.puppets.push({ ...at, t: 0 });
    this.detect = Math.max(0, this.detect - PUPPET.calm);
    // 쫓던 배들은 소리 나는 쪽으로 돌아선다
    for (const h of this.active) if (h.state === 'hunt') h.datum = { x: at.x, z: at.z };
    this.events.push({ t: 'puppet', at });
    return true;
  }

  /* ---------- 능동 소나 ---------- */
  /** 지금 깊이에서 물결이 부딪히는 비탈. 15도마다 한 곳. */
  private shore(): (Spot & { kind: 'rock' })[] {
    const out: (Spot & { kind: 'rock' })[] = [];
    for (let i = 0; i < 24; i++) {
      for (let d = 60; d <= SONAR.range; d += 40) {
        const p = ahead(this.me, (i * Math.PI) / 12, d);
        if (bedAt(p.x, p.z) < 6 - this.me.y) continue;
        out.push({ ...p, kind: 'rock' });
        break;
      }
    }
    return out;
  }
  /** 핑을 쏜다. 거리까지 알지만, 들은 구축함이 이 자리로 달려오며 어뢰를 쏜다. */
  ping(): boolean {
    const { me } = this;
    if (this.over || this.pingT > 0) return false;
    Object.assign(this, { pingT: SONAR.reload, wave: 0, exposed: SONAR.exposed });
    this.tally.pings++;
    const foes = this.active.filter((h) => flat(h, me) < SONAR.range).sort((a, b) => flat(a, me) - flat(b, me));
    this.echoes.ping(me, SONAR.wave, SONAR.range, [...foes.map(({ x, z, name }) => ({ x, z, name, kind: 'foe' as const })), ...this.eels.map(({ x, z }) => ({ x, z, name: '어뢰', kind: 'eel' as const })), ...this.buoys.map(({ x, z }) => ({ x, z, kind: 'buoy' as const })), { x: GOAL.boss.x, z: GOAL.boss.z, kind: 'boss' }, ...this.shore()]);
    this.detect = Math.min(100, this.detect + SONAR.give * (foes.length ? 1 : 0.4));
    for (const h of foes) h.datum = { x: me.x, z: me.z };
    const [near] = foes;
    this.events.push({ t: 'sonar', n: foes.length, dist: near ? flat(near, me) : 0 });
    if (!near) return true;
    Object.assign(near, { state: 'hunt', t: 0 });
    if (this.stingT <= 0 && flat(near, me) < STING.range) this.sting(near);
    return true;
  }
  /** 구축함이 핑이 들린 자리로 어뢰를 쏜다 */
  sting(h: Spot): void {
    this.stingT = STING.every;
    this.eels.push({ id: this.next++, x: h.x, y: -5, z: h.z, yaw: yawOf(h, this.me), t: 0, lure: null, tried: null });
    this.events.push({ t: 'hostile', yaw: yawOf(this.me, h) });
    if (!this.quarters.on) this.battle();
  }
  /** 적과 처음 맞닥뜨렸거나 맞았다 */
  private battle(): void {
    if (this.quarters.call(this.time)) this.events.push({ t: 'quarters' });
  }
  private chase(dt: number): void {
    const { me } = this;
    this.eels = this.eels.filter((e) => {
      e.t += dt;
      const p = this.puppets.at(-1);
      if (p && !e.lure && e.tried !== p && flat(p, e) < STING.lure) {
        e.tried = p;
        if (this.rng() < STING.sure) {
          e.lure = p;
          this.events.push({ t: 'lured' });
        }
      }
      const to = e.lure ?? { x: me.x, y: -me.y, z: me.z };
      e.yaw = swing(e.yaw, yawOf(e, to), STING.turn * dt);
      Object.assign(e, ahead(e, e.yaw, STING.speed * dt));
      // 깊이를 따라오는 것은 느리다. 긴급 잠항으로 떨쳐 낼 수 있다.
      e.y += clamp(to.y - e.y, -STING.sink * dt, STING.sink * dt);
      if (e.t > STING.life) return false;
      if (Math.hypot(e.x - to.x, e.y - to.y, e.z - to.z) > STING.r) return true;
      const at = { x: e.x, y: e.y, z: e.z };
      this.events.push({ t: 'boom', at });
      if (e.lure) return false;
      this.hp = Math.max(0, this.hp - STING.damage);
      this.events.push({ t: 'hurt', at, by: 'torp' });
      this.battle();
      return false;
    });
  }

  step(dt: number): void {
    if (this.over) return;
    this.time += dt;
    this.fireT = Math.max(0, this.fireT - dt);
    this.puppetT = Math.max(0, this.puppetT - dt);
    this.alarmT = Math.max(0, this.alarmT - dt);
    this.pingT = Math.max(0, this.pingT - dt);
    this.quarters.step(dt);
    this.exposed = Math.max(0, this.exposed - dt);
    this.stingT = Math.max(0, this.stingT - dt);
    if (this.wave >= 0 && (this.wave += SONAR.wave * dt) > SONAR.range * 1.1) this.wave = -1;
    if (this.echoes.step(dt).some((e: Echo) => e.kind !== 'rock')) this.events.push({ t: 'echo' });
    this.sail(dt);
    this.press(dt);
    let gain = 0;
    for (const h of this.hunters) gain += this.watch(h, dt);
    gain += this.sky(dt);
    this.gauge(gain, dt);
    this.rain(dt);
    this.run(dt);
    this.chase(dt);
    this.puppets = this.puppets.filter((p) => (p.t += dt) < PUPPET.life);
    if (this.hp <= 0 && !this.failed) this.lose('hull');
    if (!this.failed) this.route(dt);
  }
  private lose(why: string): void {
    this.failed = why;
    this.events.push({ t: 'fail', why });
  }
  private sail(dt: number): void {
    const { me, crash } = this;
    const top = this.battery > 0 ? 3 + (WHALE.fast - 3) * me.lever : Math.min(3, 3 * me.lever);
    me.v += clamp(top - me.v, -WHALE.accel * dt, WHALE.accel * dt);
    me.yaw = wrapAngle(me.yaw - me.turn * WHALE.turn * clamp(me.v / 7, 0.4, 1) * dt);
    Object.assign(me, ahead(me, me.yaw, me.v * dt));
    me.x = clamp(me.x, -620, 620);
    me.z = clamp(me.z, GOAL.z - 330, 60);
    crash.reload = Math.max(0, crash.reload - dt);
    crash.left = Math.max(0, crash.left - dt);
    const v = crash.left ? PLUNGE.speed : me.climb > 0 ? -WHALE.rise * me.climb : -WHALE.dive * me.climb;
    me.y = clamp(me.y + v * dt, WHALE.min, DEPTH.floor - 14);
    if (this.below !== this.under) {
      this.under = this.below;
      this.events.push({ t: 'layer', under: this.under });
    }
    // 전지
    const was = this.battery;
    const run = (me.v / WHALE.fast) ** 2;
    this.battery = clamp(this.battery - (CELL.idle + CELL.run * run) * dt + (me.y < DEPTH.snorkel ? CELL.charge * dt : 0), 0, 100);
    if (was >= CELL.low && this.battery < CELL.low) this.events.push({ t: 'battery' });
    this.deadT = this.battery <= 0 ? this.deadT + dt : 0;
    if (this.deadT > CELL.dead) this.lose('power');
    // 소리: 빠를수록, 얕은 데서 빠르게 돌면 거품 소리까지
    this.burst = Math.max(0, this.burst - dt * 0.16);
    const churn = me.y < 60 && me.v > WHALE.quiet ? 0.2 : 0;
    this.noise = clamp(0.06 + 0.85 * run + churn + this.burst + (crash.left ? PLUNGE.noise : 0), 0, 1);
  }
  /** 깊이가 누르는 힘 */
  private press(dt: number): void {
    const { y } = this.me;
    if (y > DEPTH.warn && (this.creakT -= dt) <= 0) {
      this.creakT = y > DEPTH.crush ? 1.1 : 2.6;
      this.events.push({ t: 'creak', k: clamp((y - DEPTH.warn) / 60, 0.2, 1) });
    }
    if (y <= DEPTH.crush) return;
    this.hp = Math.max(0, this.hp - (y - DEPTH.crush) * CRUSH.rate * dt);
    if (this.hp <= 0) this.lose('crush');
  }

  /* ---------- 위에서 찾는 것들 ---------- */
  /** 구축함 하나를 움직이고, 이번에 발각을 얼마나 올렸는지 돌려준다 */
  private watch(h: Hunter, dt: number): number {
    h.t += dt;
    if (h.state === 'sunk') return 0;
    const { me } = this;
    if (h.wave >= 0 && (h.wave += 420 * dt) > DETECT.pingRange * 1.3) h.wave = -1;
    const chase = h.state === 'hunt';
    if (chase && h.t > 20) Object.assign(h, { state: 'patrol', t: 0 });
    const to = chase ? h.datum : { x: h.home.x + h.leg * h.span, z: h.home.z };
    if (!chase && flat(h, to) < 40) h.leg = -h.leg;
    h.v += ((chase ? 17 : 9) - h.v) * damp(0.8, dt);
    h.yaw = swing(h.yaw, yawOf(h, to), 0.5 * dt);
    if (!chase || flat(h, to) > 26) Object.assign(h, ahead(h, h.yaw, h.v * dt));
    const d = flat(h, me);
    const k = this.below ? UNDER : 1;
    let gain = d < DETECT.range ? DETECT.rate * this.noise ** 1.5 * (1 - d / DETECT.range) * k * dt : 0;
    if ((h.pingT -= dt) <= 0) {
      h.pingT = DETECT.every;
      h.wave = 0;
      if (d < DETECT.range * 1.4) this.events.push({ t: 'ping', at: { x: h.x, y: 0, z: h.z }, k: 1 - d / (DETECT.range * 1.4) });
      if (d < DETECT.pingRange) gain += DETECT.ping * (1 - (d / DETECT.pingRange) * 0.6) * k;
    }
    return gain;
  }
  /** 초계기와 청음 부표 */
  private sky(dt: number): number {
    const { plane, me } = this;
    plane.t -= dt;
    if (!plane.on && plane.t <= 0) {
      const side = this.rng() < 0.5 ? -1 : 1;
      Object.assign(plane, { on: true, x: me.x - side * 900, z: me.z - 190, yaw: -side * Math.PI / 2, dropped: 0 });
      this.events.push({ t: 'plane' });
    }
    if (plane.on) {
      Object.assign(plane, ahead(plane, plane.yaw, PLANE.speed * dt));
      // 머리 위를 지나는 동안 앞·위·뒤에 하나씩
      const run = (plane.x - me.x) * -Math.sign(plane.yaw);
      if (plane.dropped < PLANE.buoys && run > (plane.dropped - 1) * 240) {
        plane.dropped++;
        const at = { x: plane.x, y: 0, z: plane.z };
        this.buoys.push({ ...at, t: 0 });
        this.events.push({ t: 'buoy', at });
      }
      if (run > 1000) Object.assign(plane, { on: false, t: PLANE.every });
    }
    this.buoys = this.buoys.filter((b) => (b.t += dt) < PLANE.life);
    let gain = 0;
    for (const b of this.buoys) {
      const d = flat(b, me);
      if (d < DETECT.buoyRange) gain += DETECT.buoy * this.noise * (this.below ? UNDER : 1) * (1 - (d / DETECT.buoyRange) * 0.6) * dt;
    }
    // 얕으면 하늘에서 그림자가 보인다
    if (plane.on && me.y < 34 && flat(plane, me) < 260) gain += DETECT.spot * dt;
    return gain;
  }
  private gauge(gain: number, dt: number): void {
    this.detect = clamp(this.detect + gain - DETECT.cool * dt, 0, 100);
    this.peak = Math.max(this.peak, this.detect);
    this.loudT -= dt;
    if (this.detect > 45 && this.noise > 0.42 && this.loudT <= 0) {
      this.loudT = 9;
      this.events.push({ t: 'loud' });
    }
    if (this.detect >= 100 && this.alarmT <= 0) this.alarm();
  }
  /** 들켰다: 가까운 구축함이 달려와 지금 깊이로 폭뢰를 뿌린다 */
  alarm(): void {
    const { me } = this;
    this.detect = DETECT.left;
    this.alarmT = 9;
    this.tally.caught++;
    const h = this.active.sort((a, b) => flat(a, me) - flat(b, me))[0] ?? null;
    const lure = this.puppets.at(-1);
    const at: Spot = lure ?? me;
    if (h) Object.assign(h, { state: 'hunt', t: 0, datum: { x: at.x, z: at.z } });
    const to = lure ? at : ahead(me, me.yaw, me.v * 3);
    for (let i = 0; i < RAIN.n; i++) this.charges.push({ x: to.x + (this.rng() - 0.5) * 84, y: 6, z: to.z + (this.rng() - 0.5) * 84, deep: me.y + (this.rng() - 0.5) * 26, wait: 0.9 + i * RAIN.gap });
    this.events.push({ t: 'caught', by: h });
    if (!this.quarters.on) this.battle();
  }
  private rain(dt: number): void {
    this.charges = this.charges.filter((c) => {
      if (c.wait > 0) {
        if ((c.wait -= dt) <= 0) this.events.push({ t: 'drop', at: { x: c.x, y: 0, z: c.z } });
        return true;
      }
      c.y -= RAIN.sink * dt;
      if (-c.y < c.deep) return true;
      const { me } = this;
      const at = { x: c.x, y: c.y, z: c.z };
      const dist = Math.hypot(c.x - me.x, c.z - me.z, c.deep - me.y);
      this.events.push({ t: 'blast', at, dist });
      if (dist < RAIN.r) {
        this.hp = Math.max(0, this.hp - RAIN.damage * (1 - dist / RAIN.r));
        this.events.push({ t: 'hurt', at, by: 'charge' });
        this.battle();
      }
      return false;
    });
  }

  /* ---------- 유선 어뢰 ---------- */
  private run(dt: number): void {
    const { me } = this;
    this.fish = this.fish.filter((f) => {
      f.t += dt;
      if (f.wired && (me.v > WIRE.slack || flat(f, me) > WIRE.length)) {
        f.wired = false;
        this.events.push({ t: 'cut' });
      }
      const prey = this.active.filter((h) => flat(h, f) < WIRE.seek && Math.abs(wrapAngle(yawOf(f, h) - f.yaw)) < 1.2).sort((a, b) => flat(a, f) - flat(b, f))[0];
      f.hot = !!prey;
      if (prey) f.yaw = swing(f.yaw, yawOf(f, prey), WIRE.turn * dt);
      // 선으로 이끄는 동안에는 보는 쪽 먼 곳을 향해 휜다
      else if (f.wired) f.yaw = swing(f.yaw, yawOf(f, ahead(me, this.aim.yaw, flat(f, me) + 220)), WIRE.turn * dt);
      Object.assign(f, ahead(f, f.yaw, WIRE.speed * dt));
      f.y += (-7 - f.y) * damp(prey ? 1.1 : 0.32, dt);
      if (prey && flat(prey, f) < WIRE.r) {
        this.sink(prey);
        return false;
      }
      return f.t < WIRE.life;
    });
  }
  sink(h: Hunter): void {
    if (h.state === 'sunk') return;
    Object.assign(h, { state: 'sunk', t: 0, hp: 0 });
    this.tally.sunk++;
    this.events.push({ t: 'kill', foe: h, at: { x: h.x, y: -3, z: h.z } });
  }

  /* ---------- 길 ---------- */
  private enter(phase: RoutePhase): void {
    this.phase = phase;
    this.events.push({ t: 'phase', phase });
    if (phase === 'clear') this.events.push({ t: 'done' });
  }
  /** 전략잠수함을 뱃머리 앞에 두고 조용히 다가가 있는지 */
  get sighting(): boolean {
    const { me } = this;
    return flat(me, GOAL.boss) < GOAL.range && Math.abs(wrapAngle(yawOf(me, GOAL.boss) - me.yaw)) < GOAL.cone && this.quiet;
  }
  private route(dt: number): void {
    const { z } = this.me;
    if (this.phase === 'depart' && z < -330) this.enter('picket');
    else if (this.phase === 'picket' && z < -1200) this.enter('harbor');
    if (this.phase !== 'harbor' && this.phase !== 'identify') return;
    if (this.sighting) {
      if (this.phase === 'harbor') this.enter('identify');
      this.scan = Math.min(1, this.scan + dt / GOAL.sec);
    } else this.scan = Math.max(0, this.scan - dt * 0.05);
    if (this.scan < 1) return;
    this.events.push({ t: 'found' });
    this.enter('clear');
  }

  /* ---------- 검증용 ---------- */
  damage(n: number): void {
    this.hp = Math.max(0, this.hp - n);
  }
  jump(phase: string): boolean {
    const p = ROUTE_PHASES.find((x) => x === phase);
    if (!p || this.over) return false;
    const at = { depart: 0, picket: -340, harbor: -1210, identify: -1530, clear: this.me.z }[p];
    Object.assign(this.me, { x: p === 'identify' ? GOAL.boss.x : 0, z: at, yaw: 0, y: p === 'depart' ? WHALE.start : 140 });
    if (p === 'identify') this.me.lever = 0.3;
    this.charges = [];
    this.eels = [];
    this.detect = 0;
    this.enter(p);
    return true;
  }
  /** 어뢰를 채우고 가장 가까운 구축함 쪽으로 겨눈다 */
  ready(): boolean {
    this.fireT = this.puppetT = this.crash.reload = this.pingT = 0;
    const h = this.active.sort((a, b) => flat(a, this.me) - flat(b, this.me))[0];
    if (h) this.aim.yaw = yawOf(this.me, h);
    return !!h;
  }
  /** 원형 화면의 점. 스크루 소리로 듣는 적함·적 어뢰·전략잠수함은 방위만 안다(k 없음). 거리는 능동 소나의 반향으로 안다. */
  blips(range = 900): { a: number; k: number | null; kind: 'foe' | 'buoy' | 'boss' | 'torp' | 'eel'; conf: number }[] {
    const { me } = this;
    const dot = (p: Spot, kind: 'foe' | 'buoy' | 'boss' | 'torp' | 'eel', conf = 1) => ({ a: relative(me, me.yaw, p), k: kind === 'buoy' || kind === 'torp' ? Math.min(1, flat(p, me) / range) : null, kind, conf });
    return [
      ...this.active.filter((h) => flat(h, me) < range * 1.25).map((h) => dot(h, 'foe', h.state === 'hunt' ? 1 : 0.8)),
      ...this.buoys.filter((b) => flat(b, me) < range).map((b) => dot(b, 'buoy')),
      ...(flat(GOAL.boss, me) < range ? [dot(GOAL.boss, 'boss')] : []),
      ...this.fish.map((f) => dot(f, 'torp')),
      ...this.eels.filter((e) => !e.lure).map((e) => dot(e, 'eel')),
    ];
  }
  record(): Record<string, number> {
    return { sec: this.time, ...this.tally, scan: this.scan, peak: Math.round(this.peak), battery: Math.round(this.battery), hp: Math.ceil(this.hp) };
  }
}
