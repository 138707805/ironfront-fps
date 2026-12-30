import { compass } from './aafar';
import { anglesTo, gap, sub, turnToward } from './flight';
import { clamp, dirFromAngles, wrapAngle, type Rng, type Vec3 } from './math';

/**
 * 안티드론 네 겹: 찾고(탐지) 끊고(소프트킬) 쏘고(하드킬) 막는다(수동 방호).
 * 규칙뿐이라 화면도 전장도 모른다. 드론이 어떻게 나는지는 부르는 쪽이 정한다.
 */
export type DroneKind = 'wireless' | 'fiber';
export const isKind = (v: unknown): v is DroneKind => v === 'wireless' || v === 'fiber';
export const KIND_NAME: Record<DroneKind, string> = { wireless: '무선', fiber: '광섬유(재밍 면역)' };
export const IMMUNE_TEXT = '재밍 무효 — 광섬유 유선';

export const CUAS = {
  /** 소형 레이더: 거리(m)와 한 바퀴 도는 시간(초) */
  radar: { range: 500, sweep: 2.2 },
  /** 음향 탐지가 들을 수 있는 거리 */
  acoustic: 90,
  /** 닿기까지 이만큼(초) 남았을 때 조기경보를 낸다 */
  early: { min: 6, max: 10 },
  /** 휴대용 재머 건 「귀막이」. deg는 조준선에서 벌어지는 각 */
  gun: { range: 180, deg: 12, hold: 1.2, drain: 13, charge: 9, again: 12 },
  /** 거점 재머 「고요」 */
  site: { x: -18, z: 7, radius: 120, hold: 3, drain: 100 / 15, charge: 100 / 26, again: 60 },
  /** 대드론 산탄총 「파수꾼」 */
  shotgun: { range: 25, deg: 6.5, ammo: 8, gap: 0.62, reload: 2.6, near: 13 },
  /** 넷건 「그물포」 */
  netgun: { range: 20, speed: 32, charges: 2, r: 1.8, gap: 0.8 },
  /** 요격 드론 「송곳」 */
  interceptor: { count: 2, speed: 28, turn: 5.5, hit: 1.3, life: 14 },
  /** 근접 자동 방어포 「문지기」. sky보다 낮게 숨은 드론은 못 본다. */
  cdef: { x: -14, y: 3.1, z: 4.4, range: 80, ammo: 100, rate: 12, burst: 0.5, rest: 0.45, heat: 3.4, cool: 14, turn: 4.5, sky: 2.3 },
} as const;

/** 방어망이 보는 드론 하나 */
export interface Uav extends Vec3 {
  readonly id: number;
  readonly kind: DroneKind;
  vx: number;
  vy: number;
  vz: number;
  hp: number;
  /** 아직 살아서 노리고 있는지. 떨어지거나 길을 잃으면 false. */
  hot: boolean;
  /** 재머 건에 끊긴 정도와 거점 재머에 속은 정도 0..1 */
  link: number;
  spoof: number;
}
/** 무엇이 떨어뜨렸는지 */
export type Layer = 'jam' | 'net' | 'shotgun' | 'interceptor' | 'guns';
export const LAYERS: readonly Layer[] = ['jam', 'net', 'shotgun', 'interceptor', 'guns'];
export const LAYER_NAME: Record<Layer, string> = { jam: '재머', net: '그물', shotgun: '산탄총', interceptor: '요격기', guns: '총포' };

export type CuasEvent =
  | { t: 'ping'; id: number; kind: DroneKind }
  | { t: 'cut'; id: number; at: Vec3; how: 'gun' | 'site' }
  | { t: 'immune'; id: number; at: Vec3 }
  | { t: 'site'; on: boolean }
  | { t: 'scatter'; from: Vec3; dir: Vec3; hits: number }
  | { t: 'reload' }
  | { t: 'netshot' }
  | { t: 'netcatch'; id: number; at: Vec3 }
  | { t: 'intercept'; at: Vec3 }
  | { t: 'ram'; id: number; at: Vec3 }
  | { t: 'cdef'; from: Vec3; to: Vec3; hit: boolean }
  | { t: 'hot' }
  | { t: 'spark'; at: Vec3 };

/* ---------- ① 탐지·조기경보 ---------- */
export interface Contact {
  id: number;
  kind: DroneKind;
  x: number;
  z: number;
  dist: number;
  alt: number;
  /** 북쪽(-z)을 0도로 시계 방향 */
  bearing: number;
}
export const contactOf = (from: Vec3, d: Uav): Contact => ({ id: d.id, kind: d.kind, x: d.x, z: d.z, dist: Math.hypot(d.x - from.x, d.z - from.z), alt: d.y, bearing: compass(from, d) });

/** 한 바퀴 돌며 닿은 것만 새로 찍는 레이더. 다음 바퀴까지는 마지막에 본 자리가 남는다. */
export class Radar {
  /** 살이 가리키는 각(도) */
  sweep = 0;
  contacts: Contact[] = [];

  step(dt: number, from: Vec3, list: readonly Uav[]): Contact[] {
    const turn = (360 / CUAS.radar.sweep) * dt;
    const seen: Contact[] = [];
    const live = new Set<number>();
    for (const d of list) {
      if (!d.hot) continue;
      const c = contactOf(from, d);
      if (c.dist > CUAS.radar.range) continue;
      live.add(c.id);
      if ((((c.bearing - this.sweep) % 360) + 360) % 360 >= turn) continue;
      seen.push(c);
      const i = this.contacts.findIndex((o) => o.id === c.id);
      if (i < 0) this.contacts.push(c);
      else this.contacts[i] = c;
    }
    this.contacts = this.contacts.filter((c) => live.has(c.id));
    this.sweep = (this.sweep + turn) % 360;
    return seen;
  }
}

export interface Acoustic {
  bearing: number;
  dist: number;
  /** 0..1. 가까울수록 정확하다. */
  confidence: number;
}
/** 가장 크게 들리는 프로펠러 소리의 방향과 대략의 거리. 멀면 방향도 거리도 흔들린다. */
export function acousticOf(ear: Vec3, list: readonly Uav[], time = 0): Acoustic | null {
  let best: { d: Uav; far: number } | null = null;
  for (const d of list) {
    const far = gap(ear, d);
    if (d.hot && far < CUAS.acoustic && far < (best?.far ?? Infinity)) best = { d, far };
  }
  if (!best) return null;
  const { d, far } = best;
  const confidence = clamp(1 - far / CUAS.acoustic, 0.05, 1);
  const off = (1 - confidence) * 24 * Math.sin(time * 1.7 + d.id * 2.4);
  const step = confidence > 0.7 ? 1 : confidence > 0.4 ? 5 : 10;
  return { bearing: (compass(ear, d) + off + 360) % 360, dist: Math.max(1, Math.round(far / step) * step), confidence };
}
/** 닿기까지 남은 시간이 조기경보를 낼 만큼인지 */
export const isEarly = (eta: number): boolean => eta <= CUAS.early.max;

/* ---------- 조준 ---------- */
export interface Aim {
  eye: Vec3;
  yaw: number;
  pitch: number;
}
/** 조준선에서 벌어진 각(라디안)과 거리 */
export function offOf(a: Aim, p: Vec3): { off: number; far: number } {
  const to = sub(p, a.eye);
  const far = Math.hypot(to.x, to.y, to.z) || 1e-6;
  const d = dirFromAngles(a.yaw, a.pitch);
  return { off: Math.acos(clamp((to.x * d.x + to.y * d.y + to.z * d.z) / far, -1, 1)), far };
}
export const inCone = (a: Aim, p: Vec3, deg: number, range: number): boolean => {
  const { off, far } = offOf(a, p);
  return far <= range && off <= (deg * Math.PI) / 180;
};
/** 벽에 가렸는지 묻는 함수. 비우면 아무것도 가리지 않는다. */
export type Hidden = (from: Vec3, to: Vec3) => boolean;
const open: Hidden = () => false;

/* ---------- ② 소프트킬 ---------- */
/** 휴대용 재머 건: 무선 드론을 원뿔 안에 1.2초 잡아 두면 끊긴다 */
export class JammerGun {
  battery = 100;
  on = false;
  /** 원뿔에 든 드론 */
  target: number | null = null;
  /** 가장 많이 끊긴 정도 0..1 */
  lock = 0;
  private flat = false;

  /** held: 방아쇠. 끊긴 드론을 돌려준다. */
  step(dt: number, held: boolean, aim: Aim, list: readonly Uav[], hidden: Hidden = open): { cut: Uav[]; immune: Uav[] } {
    const { gun } = CUAS;
    if (this.battery <= 0) this.flat = true;
    else if (this.battery >= gun.again) this.flat = false;
    this.on = held && !this.flat && this.battery > 0;
    this.battery = clamp(this.battery + (this.on ? -gun.drain : gun.charge) * dt, 0, 100);
    const cut: Uav[] = [];
    const immune: Uav[] = [];
    this.target = null;
    this.lock = 0;
    let near = Infinity;
    for (const d of list) {
      if (!d.hot) continue;
      const hit = this.on && inCone(aim, d, gun.deg, gun.range) && !hidden(aim.eye, d);
      if (hit) {
        const { off } = offOf(aim, d);
        if (off < near) [near, this.target] = [off, d.id];
      }
      if (d.kind === 'fiber') {
        if (hit) immune.push(d);
        continue;
      }
      d.link = clamp(d.link + (hit ? dt / gun.hold : -dt * 0.6), 0, 1);
      if (hit) this.lock = Math.max(this.lock, d.link);
      if (d.link >= 1) cut.push(d);
    }
    return { cut, immune };
  }
}
/** 거점 재머: 켜져 있는 동안 반경 안의 무선 드론이 항법 신호를 잘못 읽고 길을 벗어난다 */
export class SiteJammer {
  power = 100;
  on = false;
  /** 스스로 켜는지. 무선 드론이 반경에 들면 켜고 힘이 다하면 쉰다. */
  auto = false;
  readonly radius = CUAS.site.radius;

  within(d: Vec3): boolean {
    return Math.hypot(d.x - CUAS.site.x, d.z - CUAS.site.z) <= this.radius;
  }
  toggle(on = !this.on): boolean {
    this.on = on && this.power > 0;
    return this.on;
  }
  step(dt: number, list: readonly Uav[]): { cut: Uav[]; immune: Uav[] } {
    const { site } = CUAS;
    const near = list.filter((d) => d.hot && this.within(d));
    if (this.auto) {
      if (!this.on && this.power >= site.again && near.some((d) => d.kind === 'wireless')) this.on = true;
      else if (this.on && !near.length) this.on = false;
    }
    if (this.on && this.power <= 0) this.on = false;
    this.power = clamp(this.power + (this.on ? -site.drain : site.charge) * dt, 0, 100);
    const cut: Uav[] = [];
    for (const d of near) {
      if (d.kind === 'fiber') continue;
      d.spoof = clamp(d.spoof + (this.on ? dt / site.hold : -dt * 0.3), 0, 1);
      if (d.spoof >= 1) cut.push(d);
    }
    return { cut, immune: this.on ? near.filter((d) => d.kind === 'fiber') : [] };
  }
}
/** 속은 드론의 뒤틀린 길: 가려던 방향에서 점점 크게 휘며 오르내린다 */
export function strayOf(t: number, seed: number): { turn: number; climb: number } {
  const s = seed % 2 ? 1 : -1;
  return { turn: s * (0.9 + t * 0.7) + Math.sin(t * 5 + seed) * 0.8, climb: Math.sin(t * 3.1 + seed) * 4 + 1.5 };
}

/* ---------- ③ 하드킬 ---------- */
/** 거리에 따른 산탄 피해: 가까우면 한 발에 떨어진다 */
export const scatterDamage = (far: number): number => (far > CUAS.shotgun.range ? 0 : far <= CUAS.shotgun.near ? 3 : 2);
export class AntiDroneShotgun {
  ammo: number = CUAS.shotgun.ammo;
  wait = 0;
  reload = 0;
  get ready(): boolean {
    return this.ammo > 0 && this.wait <= 0 && this.reload <= 0;
  }
  /** 다시 채운다. 가득이거나 채우는 중이면 false. */
  fill(): boolean {
    if (this.reload > 0 || this.ammo >= CUAS.shotgun.ammo) return false;
    this.reload = CUAS.shotgun.reload;
    return true;
  }
  step(dt: number): void {
    this.wait = Math.max(0, this.wait - dt);
    if (this.reload > 0 && (this.reload -= dt) <= 0) {
      this.reload = 0;
      this.ammo = CUAS.shotgun.ammo;
    }
  }
  /** 쏘지 못했으면 null, 쏘았으면 맞은 드론과 피해 */
  fire(aim: Aim, list: readonly Uav[], hidden: Hidden = open): { d: Uav; n: number }[] | null {
    if (!this.ready) return null;
    this.ammo--;
    this.wait = CUAS.shotgun.gap;
    if (!this.ammo) this.fill();
    const { deg, range } = CUAS.shotgun;
    return list.filter((d) => d.hot && inCone(aim, d, deg, range) && !hidden(aim.eye, d)).map((d) => ({ d, n: scatterDamage(gap(aim.eye, d)) }));
  }
}
export interface NetShot extends Vec3 {
  vx: number;
  vy: number;
  vz: number;
  flown: number;
}
export class NetGun {
  charges: number = CUAS.netgun.charges;
  wait = 0;
  shots: NetShot[] = [];
  fire(aim: Aim): boolean {
    if (!this.charges || this.wait > 0) return false;
    this.charges--;
    this.wait = CUAS.netgun.gap;
    const d = dirFromAngles(aim.yaw, aim.pitch);
    const { speed } = CUAS.netgun;
    this.shots.push({ x: aim.eye.x + d.x * 0.6, y: aim.eye.y + d.y * 0.6 - 0.15, z: aim.eye.z + d.z * 0.6, vx: d.x * speed, vy: d.y * speed, vz: d.z * speed, flown: 0 });
    return true;
  }
  /** 이번 프레임에 싸인 드론 */
  step(dt: number, list: readonly Uav[]): Uav[] {
    this.wait = Math.max(0, this.wait - dt);
    const caught: Uav[] = [];
    this.shots = this.shots.filter((s) => {
      // 빠른 그물이 한 프레임에 드론을 지나치지 않게 지나간 선분으로 잰다
      const n = Math.max(1, Math.ceil((CUAS.netgun.speed * dt) / 0.8));
      for (let i = 0; i < n; i++) {
        const h = dt / n;
        s.vy -= 3 * h;
        s.x += s.vx * h;
        s.y += s.vy * h;
        s.z += s.vz * h;
        s.flown += CUAS.netgun.speed * h;
        const d = list.find((q) => q.hot && !caught.includes(q) && gap(q, s) < CUAS.netgun.r);
        if (!d) continue;
        caught.push(d);
        return false;
      }
      return s.flown < CUAS.netgun.range && s.y > 0;
    });
    return caught;
  }
}
export interface Interceptor extends Vec3 {
  id: number;
  dir: Vec3;
  target: number | null;
  age: number;
}
export class Interceptors {
  left: number = CUAS.interceptor.count;
  live: Interceptor[] = [];
  private serial = 0;
  /** 쫓을 드론이 없으면 띄우지 않는다 */
  launch(from: Vec3, list: readonly Uav[]): boolean {
    if (!this.left || !list.some((d) => d.hot)) return false;
    this.left--;
    this.live.push({ id: this.serial++, x: from.x, y: from.y, z: from.z, dir: { x: 0, y: 1, z: 0 }, target: null, age: 0 });
    return true;
  }
  /** 들이받은 짝 */
  step(dt: number, list: readonly Uav[]): { q: Interceptor; d: Uav }[] {
    const { speed, turn, hit, life } = CUAS.interceptor;
    const rams: { q: Interceptor; d: Uav }[] = [];
    this.live = this.live.filter((q) => {
      q.age += dt;
      // 다른 요격기가 이미 쫓는 드론은 피하되, 하나뿐이면 함께 쫓는다
      const free = list.filter((d) => d.hot && !rams.some((r) => r.d === d));
      const mine = free.find((d) => d.id === q.target);
      const taken = new Set(this.live.filter((o) => o !== q).map((o) => o.target));
      const pick = mine ?? nearest(q, free.filter((d) => !taken.has(d.id))) ?? nearest(q, free);
      q.target = pick?.id ?? null;
      if (pick) {
        const t = gap(q, pick) / speed;
        const to = sub({ x: pick.x + pick.vx * t * 0.7, y: pick.y + pick.vy * t * 0.7, z: pick.z + pick.vz * t * 0.7 }, q);
        // 처음 반 초는 참호 밖으로 솟는다
        q.dir = q.age < 0.45 ? { x: 0, y: 1, z: 0 } : turnToward(q.dir, to, turn * dt * (gap(q, pick) < 8 ? 3 : 1));
      }
      const step = speed * dt;
      const was = { x: q.x, y: q.y, z: q.z };
      q.x += q.dir.x * step;
      q.y = Math.max(0.6, q.y + q.dir.y * step);
      q.z += q.dir.z * step;
      if (pick && (gap(q, pick) < hit || gap(was, pick) < step + hit * 0.5)) {
        rams.push({ q, d: pick });
        return false;
      }
      return q.age < life;
    });
    return rams;
  }
}
const nearest = (from: Vec3, list: readonly Uav[]): Uav | null => list.reduce<Uav | null>((a, b) => (a && gap(from, a) <= gap(from, b) ? a : b), null);

/** 근접 자동 방어포: 반경 80m의 드론을 스스로 찾아 끊어 쏜다 */
export class CloseDefense {
  on = false;
  ammo: number = CUAS.cdef.ammo;
  heat = 0;
  /** 너무 뜨거워 쉬는 중인지 */
  hot = false;
  yaw = 0;
  pitch = 0.3;
  target: number | null = null;
  private beat = 0;
  private due = 0;

  toggle(on = !this.on): boolean {
    this.on = on && this.ammo > 0;
    return this.on;
  }
  step(dt: number, list: readonly Uav[], rng: Rng): { from: Vec3; to: Vec3; d: Uav; hit: boolean }[] {
    const c = CUAS.cdef;
    this.heat = Math.max(0, this.heat - c.cool * dt);
    if (this.hot && this.heat < 35) this.hot = false;
    const d = this.on ? nearest(c, list.filter((q) => q.hot && q.y > c.sky && gap(c, q) < c.range)) : null;
    this.target = d?.id ?? null;
    if (!this.ammo) this.on = false;
    if (!d) return [];
    const want = anglesTo(c, d);
    const off = wrapAngle(want.yaw - this.yaw);
    this.yaw = wrapAngle(this.yaw + clamp(off, -c.turn * dt, c.turn * dt));
    this.pitch += clamp(want.pitch - this.pitch, -c.turn * dt, c.turn * dt);
    this.beat = (this.beat + dt) % (c.burst + c.rest);
    if (this.hot || Math.abs(off) > 0.12 || this.beat > c.burst) return [];
    const out: { from: Vec3; to: Vec3; d: Uav; hit: boolean }[] = [];
    for (this.due += dt * c.rate; this.due >= 1 && this.ammo > 0; this.due--) {
      this.ammo--;
      this.heat = Math.min(100, this.heat + c.heat);
      if (this.heat >= 100) this.hot = true;
      const hit = rng() < 0.17 * (1 - gap(c, d) / (c.range * 1.5));
      const miss = hit ? 0 : 1.6;
      out.push({ from: { x: c.x, y: c.y, z: c.z }, to: { x: d.x + (rng() - 0.5) * miss * 2, y: d.y + (rng() - 0.5) * miss * 2, z: d.z + (rng() - 0.5) * miss * 2 }, d, hit });
      if (this.hot) break;
    }
    return out;
  }
}

/* ---------- ④ 수동 방호 ---------- */
/** 전차 위의 철망 우리. 걸린 드론은 밖에서 터져 장갑까지 닿는 피해가 크게 준다. */
export const CAGE = { panels: 3, armor: 0.82, thin: 0.35 } as const;
/** 우리가 남아 있으면 82%를 걷어 낸다. 다 떨어지면 장갑이 35%만 막는다. */
export const cageDamage = (raw: number, panels: number): number => raw * (1 - (panels > 0 ? CAGE.armor : CAGE.thin));

/* ---------- 한데 묶기 ---------- */
export interface CuasInput {
  aim: Aim;
  /** 재머 건의 방아쇠 */
  jam: boolean;
  hidden?: Hidden;
}
export class Cuas {
  readonly radar = new Radar();
  readonly gun = new JammerGun();
  readonly site = new SiteJammer();
  readonly shotgun = new AntiDroneShotgun();
  readonly netgun = new NetGun();
  readonly interceptors = new Interceptors();
  readonly cdef = new CloseDefense();
  readonly kills: Record<Layer, number> = { jam: 0, net: 0, shotgun: 0, interceptor: 0, guns: 0 };
  acoustic: Acoustic | null = null;
  events: CuasEvent[] = [];
  private time = 0;
  private readonly told = new Set<number>();

  /** down: 떨어뜨린 드론을 어떻게 할지는 부르는 쪽이 정한다 */
  constructor(private readonly rng: Rng, private readonly down: (d: Uav, by: Layer, how: 'gun' | 'site' | 'net' | 'shot') => void) {}

  get total(): number {
    return LAYERS.reduce((n, k) => n + this.kills[k], 0);
  }
  kill(d: Uav, by: Layer, how: 'gun' | 'site' | 'net' | 'shot' = 'shot'): void {
    if (!d.hot) return;
    d.hot = false;
    this.kills[by]++;
    this.down(d, by, how);
  }
  hurt(d: Uav, n: number, by: Layer): void {
    if (!d.hot) return;
    d.hp -= n;
    this.events.push({ t: 'spark', at: at(d) });
    if (d.hp <= 0) this.kill(d, by);
  }
  fireShotgun(aim: Aim, list: readonly Uav[], hidden?: Hidden): boolean {
    const hits = this.shotgun.fire(aim, list, hidden);
    if (!hits) return false;
    this.events.push({ t: 'scatter', from: { ...aim.eye }, dir: dirFromAngles(aim.yaw, aim.pitch), hits: hits.length });
    for (const { d, n } of hits) this.hurt(d, n, 'shotgun');
    if (this.shotgun.reload > 0) this.events.push({ t: 'reload' });
    return true;
  }
  fillShotgun(): boolean {
    const ok = this.shotgun.fill();
    if (ok) this.events.push({ t: 'reload' });
    return ok;
  }
  fireNet(aim: Aim): boolean {
    const ok = this.netgun.fire(aim);
    if (ok) this.events.push({ t: 'netshot' });
    return ok;
  }
  launch(from: Vec3, list: readonly Uav[]): boolean {
    const ok = this.interceptors.launch(from, list);
    if (ok) this.events.push({ t: 'intercept', at: { ...from } });
    return ok;
  }

  step(dt: number, list: readonly Uav[], { aim, jam, hidden }: CuasInput): void {
    this.time += dt;
    for (const c of this.radar.step(dt, aim.eye, list)) this.events.push({ t: 'ping', id: c.id, kind: c.kind });
    this.acoustic = acousticOf(aim.eye, list, this.time);
    const was = this.site.on;
    for (const [how, r] of [['gun', this.gun.step(dt, jam, aim, list, hidden)], ['site', this.site.step(dt, list)]] as const) {
      for (const d of r.cut) if (d.hot) {
        this.events.push({ t: 'cut', id: d.id, at: at(d), how });
        this.kill(d, 'jam', how);
      }
      for (const d of r.immune) if (!this.told.has(d.id)) {
        this.told.add(d.id);
        this.events.push({ t: 'immune', id: d.id, at: at(d) });
      }
    }
    if (this.site.on !== was) this.events.push({ t: 'site', on: this.site.on });
    this.shotgun.step(dt);
    for (const d of this.netgun.step(dt, list)) {
      this.events.push({ t: 'netcatch', id: d.id, at: at(d) });
      this.kill(d, 'net', 'net');
    }
    for (const { d } of this.interceptors.step(dt, list)) {
      this.events.push({ t: 'ram', id: d.id, at: at(d) });
      this.kill(d, 'interceptor');
    }
    const cool = !this.cdef.hot;
    for (const s of this.cdef.step(dt, list, this.rng)) {
      this.events.push({ t: 'cdef', from: s.from, to: s.to, hit: s.hit });
      if (s.hit) this.hurt(s.d, 1, 'guns');
    }
    if (cool && this.cdef.hot) this.events.push({ t: 'hot' });
  }
  /** getState에 싣는 모양 */
  state(passive: { net: number; dugout: number; cage: number }) {
    const r1 = (n: number): number => Math.round(n * 10) / 10;
    return {
      radar: { contacts: this.radar.contacts.map((c) => ({ id: c.id, kind: c.kind, x: r1(c.x), z: r1(c.z), dist: r1(c.dist), alt: r1(c.alt), bearing: Math.round(c.bearing) })) },
      acoustic: this.acoustic ? { bearing: Math.round(this.acoustic.bearing), dist: this.acoustic.dist, confidence: Math.round(this.acoustic.confidence * 100) / 100 } : { bearing: 0, dist: 0, confidence: 0 },
      jammer: { gun: { on: this.gun.on, battery: r1(this.gun.battery) }, site: { on: this.site.on, radius: this.site.radius, power: r1(this.site.power) } },
      hard: { shotgun: { ammo: this.shotgun.ammo }, netgun: { charges: this.netgun.charges }, interceptor: { left: this.interceptors.left }, cdef: { on: this.cdef.on, ammo: this.cdef.ammo, heat: r1(this.cdef.heat) } },
      passive, kills: { ...this.kills }, total: this.total,
    };
  }
}
const at = ({ x, y, z }: Vec3): Vec3 => ({ x, y, z });
export type CuasState = ReturnType<Cuas['state']>;
/** 미션 밖의 빈 상태 */
export const idleCuas = (): CuasState => {
  return new Cuas(() => 0.5, () => {}).state({ net: 0, dugout: 0, cage: 0 });
};
