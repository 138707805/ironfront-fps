import { arc } from './artillery';
import { angleOf, flyRound, gap, leadOf, sub, turnToward, unit, type Mover, type Round } from './flight';
import { clamp, damp, dirFromAngles, wrapAngle, type Rng, type Vec3 } from './math';
import { Shield } from './shield';

/** 공습 방어: 원점의 대공 진지에서 북쪽 하늘을 막는다 */
export const DEF = {
  eye: { x: 0, y: 2.5, z: 0 },
  hp: 100,
  base: 100,
  /** 대공포: 발사 간격, 탄속, 터지는 거리, 피해, 달아오름, 식음, 돌아가는 빠르기 */
  gun: { gap: 0.115, speed: 430, life: 1.7, burst: 5.5, damage: 34, heat: 2.5, cool: 24, hot: 100, ready: 45, slew: 9 },
  yaw: 1.35,
  pitch: { min: -0.08, max: 1.35 },
  /** 요격탄: 수, 빠르기, 터지는 거리, 다시 쏘기까지(초) */
  sam: { count: 6, speed: 230, turn: 3.2, burst: 9, life: 7, gap: 0.7 },
  /** 엄폐호에 들어가 있을 때 받는 피해의 배율과, 드나드는 시간(초) */
  shelter: 0.08,
  duck: 0.45,
  /** 이 안에 떨어지면 다친다(m) */
  near: 17,
  rest: 3.2,
} as const;
/** 포탄이 날아오는 시간(초)과 꼭대기(m) */
const SHELL = { flight: 6.6, apex: 260 } as const;
export type WaveNo = 1 | 2 | 3;
export type Foe = 'shell' | 'cruise' | 'ballistic' | 'drone';
export const WAVES = [
  { no: 1, name: '포탄', hint: '포탄 — 기관포로 못 막습니다. 철우산과 엄폐호로', kinds: Array.from({ length: 16 }, () => 'shell') as Foe[], gap: 0.95 },
  { no: 2, name: '미사일', hint: '미사일 — 앞을 겨눠 쏘고 요격탄을 보태세요', kinds: ['cruise', 'cruise', 'ballistic', 'cruise', 'ballistic', 'cruise', 'cruise', 'ballistic'] as Foe[], gap: 2.4 },
  { no: 3, name: '자폭 드론 편대', hint: '드론 편대 — 낮게 옵니다', kinds: Array.from({ length: 18 }, () => 'drone') as Foe[], gap: 0.62 },
] as const;
/** 표적마다의 내구도, 크기(m), 진지와 몸에 주는 피해 */
export const FOE: Record<Foe, { hp: number; r: number; base: number; body: number }> = {
  shell: { hp: 30, r: 1.2, base: 1, body: 46 }, cruise: { hp: 90, r: 2.4, base: 16, body: 62 }, ballistic: { hp: 70, r: 2.2, base: 20, body: 70 }, drone: { hp: 30, r: 1.5, base: 7, body: 40 },
};
export interface Attacker extends Mover {
  id: number;
  kind: Foe;
  hp: number;
  t: number;
  from: Vec3;
  to: Vec3;
  /** 날아오는 시간(초) */
  flight: number;
  phase: number;
}
export interface Interceptor extends Round {
  target: number;
}
export type DefenseEvent =
  | { t: 'siren' }
  | { t: 'wave'; no: WaveNo }
  | { t: 'clear'; no: WaveNo }
  | { t: 'shot' }
  | { t: 'sam' }
  | { t: 'shield'; auto: boolean }
  | { t: 'shieldmiss'; at: Vec3 }
  | { t: 'down'; at: Vec3; kind: Foe; by: 'gun' | 'sam' | 'shield' }
  | { t: 'hit'; at: Vec3 }
  | { t: 'impact'; at: Vec3; kind: Foe; near: number }
  | { t: 'hurt'; damage: number }
  | { t: 'overheat' | 'cooled' }
  | { t: 'done' | 'fail' };
export type DefenseState = 'ready' | 'wave' | 'rest' | 'won' | 'lost';

export class Defense {
  time = 0;
  state: DefenseState = 'ready';
  wave: 0 | WaveNo = 0;
  hp: number = DEF.hp;
  base: number = DEF.base;
  yaw = 0;
  pitch = 0.35;
  readonly want = { yaw: 0, pitch: 0.35 };
  trigger = false;
  heat = 0;
  overheated = false;
  cover = false;
  /** 숨은 정도 0..1 */
  duck = 0;
  sams: number = DEF.sam.count;
  foes: Attacker[] = [];
  rounds: Round[] = [];
  missiles: Interceptor[] = [];
  craters: { x: number; z: number; r: number }[] = [];
  events: DefenseEvent[] = [];
  siren = false;
  shots = 0;
  downed = 0;
  bySam = 0;
  leaked = 0;
  /** 포탄을 막는 요격 미사일 방어 체계 */
  readonly shield = new Shield((8 * SHELL.apex) / SHELL.flight ** 2);
  readonly results: ('won' | null)[] = [null, null, null];
  private queue: Foe[] = [];
  private nextT = 2.4;
  private coolT = 0;
  private samT = 0;
  private serial = 0;

  constructor(private readonly rng: Rng, start: WaveNo = 1) {
    this.jump(start);
  }
  get over(): boolean {
    return this.state === 'won' || this.state === 'lost';
  }
  get left(): number {
    return this.queue.length + this.foes.length;
  }
  get covered(): boolean {
    return this.duck > 0.6;
  }
  /** 그 파도부터 다시 시작한다 */
  jump(no: WaveNo): void {
    this.wave = (no - 1) as 0 | WaveNo;
    this.state = 'ready';
    this.queue = [];
    this.foes = [];
    this.nextT = 2.4;
  }
  private open(): void {
    this.wave = (this.wave + 1) as WaveNo;
    this.state = 'wave';
    this.queue = [...WAVES[this.wave - 1]!.kinds];
    this.nextT = 0.4;
    if (!this.siren) this.events.push({ t: 'siren' });
    this.siren = true;
    this.events.push({ t: 'wave', no: this.wave });
  }

  aim(yaw: number, pitch: number): void {
    this.want.yaw = clamp(wrapAngle(yaw), -DEF.yaw, DEF.yaw);
    this.want.pitch = clamp(pitch, DEF.pitch.min, DEF.pitch.max);
  }
  hide(on = !this.cover): boolean {
    if (this.over) return false;
    this.cover = on;
    return true;
  }
  /** 조준점에 가장 가까운 표적으로 요격탄을 보낸다. 포탄은 철우산의 몫이다. */
  intercept(): boolean {
    const foes = this.foes.filter((f) => f.kind !== 'shell');
    if (this.over || !this.sams || this.samT > 0 || !foes.length) return false;
    const look = dirFromAngles(this.yaw, this.pitch);
    const free = foes.filter((f) => !this.missiles.some((m) => m.target === f.id));
    const t = (free.length ? free : foes).reduce((a, b) => (angleOf(sub(a, DEF.eye), look) <= angleOf(sub(b, DEF.eye), look) ? a : b));
    this.sams--;
    this.samT = DEF.sam.gap;
    const d = unit(sub(t, DEF.eye));
    this.missiles.push({ x: 4, y: 3, z: 3, vx: d.x * 60, vy: d.y * 60 + 30, vz: d.z * 60, left: DEF.sam.life, target: t.id });
    this.events.push({ t: 'sam' });
    return true;
  }
  /** 가장 급한 낙탄 예상 포탄으로 철우산을 쏜다 */
  umbrella(): boolean {
    return !this.over && this.shield.fire();
  }
  /** 맞히려면 겨눠야 할 점. 포탄은 기관포로 맞힐 수 없어 겨눌 점도 없다. */
  lead(f: Attacker): (Vec3 & { t: number }) | null {
    if (f.kind === 'shell') return null;
    const p = leadOf(DEF.eye, f, DEF.gun.speed);
    return p && p.t < DEF.gun.life ? p : null;
  }
  /** 가장 급한 표적 */
  get focus(): Attacker | null {
    return this.foes.reduce<Attacker | null>((a, b) => (!a || b.flight - b.t < a.flight - a.t ? b : a), null);
  }

  private spawn(kind: Foe): void {
    const { rng } = this;
    const a = (rng() - 0.5) * 1.7;
    const far = { shell: 900, cruise: 620, ballistic: 1000, drone: 360 }[kind];
    const from = { x: Math.sin(a) * far, y: kind === 'cruise' ? 70 + rng() * 30 : kind === 'drone' ? 26 + rng() * 14 : 0, z: -Math.cos(a) * far };
    // 셋에 하나는 진지로 똑바로 온다
    const aimed = rng() < 0.36;
    const r = aimed ? rng() * 6 : 12 + rng() * 44;
    const b = rng() * 6.2832;
    const to = { x: Math.cos(b) * r, y: 0, z: -4 + Math.sin(b) * r * 0.7 };
    const flight = kind === 'shell' ? SHELL.flight : kind === 'ballistic' ? 8.6 : gap(from, to) / (kind === 'cruise' ? 82 : 27);
    this.foes.push({ id: this.serial++, kind, hp: FOE[kind].hp, t: 0, ...from, vx: 0, vy: 0, vz: 0, from, to, flight, phase: rng() * 6.2832 });
  }
  private at(f: Attacker, t: number): Vec3 {
    const k = Math.min(1, t / f.flight);
    if (f.kind === 'shell') return arc(f.from, f.to, SHELL.apex, k);
    if (f.kind === 'ballistic') return arc(f.from, f.to, 380, k);
    const flat = arc(f.from, f.to, 0, k);
    // 순항은 마지막에 솟았다 꽂히고, 드론은 비틀거리며 내려온다
    if (f.kind === 'cruise') return { ...flat, y: f.from.y * (1 - clamp((k - 0.82) / 0.18, 0, 1) ** 2) };
    const s = 1 - k;
    return { x: flat.x + Math.sin(t * 1.7 + f.phase) * 9 * s, y: Math.max(0, f.from.y * (1 - k ** 5) + Math.sin(t * 2.6 + f.phase) * 2.4 * s), z: flat.z + Math.cos(t * 1.3 + f.phase) * 5 * s };
  }

  step(dt: number): void {
    this.time += dt;
    this.samT -= dt;
    this.duck = clamp(this.duck + (this.cover ? dt : -dt) / DEF.duck, 0, 1);
    this.turn(dt);
    if (!this.over) {
      this.shoot(dt);
      this.pace(dt);
    }
    for (const f of this.foes) {
      const was = { x: f.x, y: f.y, z: f.z };
      f.t += dt;
      Object.assign(f, this.at(f, f.t));
      [f.vx, f.vy, f.vz] = [(f.x - was.x) / dt, (f.y - was.y) / dt, (f.z - was.z) / dt];
    }
    this.fly(dt);
    this.guard(dt);
    for (const f of this.foes.filter((q) => q.t >= q.flight)) this.land(f);
    this.foes = this.foes.filter((f) => f.hp > 0 && f.t < f.flight);
  }
  private turn(dt: number): void {
    const k = damp(DEF.gun.slew, dt);
    this.yaw += wrapAngle(this.want.yaw - this.yaw) * k;
    this.pitch += (this.want.pitch - this.pitch) * k;
  }
  private pace(dt: number): void {
    this.nextT -= dt;
    if (this.state !== 'wave') return void (this.nextT <= 0 && this.open());
    const w = WAVES[this.wave - 1]!;
    if (this.queue.length && this.nextT <= 0) {
      this.nextT = w.gap * (0.7 + this.rng() * 0.6);
      this.spawn(this.queue.shift()!);
    }
    if (this.left) return;
    this.results[this.wave - 1] = 'won';
    this.events.push({ t: 'clear', no: this.wave as WaveNo });
    if (this.wave === 3) {
      this.state = 'won';
      this.siren = false;
      return void this.events.push({ t: 'done' });
    }
    // 파도 사이에 숨을 돌린다
    this.state = 'rest';
    this.nextT = DEF.rest;
    this.hp = Math.min(DEF.hp, this.hp + 25);
    this.sams = Math.min(DEF.sam.count, this.sams + 2);
  }
  private shoot(dt: number): void {
    const { gun } = DEF;
    this.coolT -= dt;
    const firing = this.trigger && !this.overheated && !this.cover && this.duck < 0.3;
    if (!firing) this.heat = Math.max(0, this.heat - gun.cool * dt);
    if (this.overheated && this.heat <= gun.ready) {
      this.overheated = false;
      this.events.push({ t: 'cooled' });
    }
    if (!firing || this.coolT > 0) return;
    this.coolT = gun.gap;
    this.heat += gun.heat;
    this.shots++;
    const d = dirFromAngles(this.yaw + (this.rng() - 0.5) * 0.007, this.pitch + (this.rng() - 0.5) * 0.007);
    this.rounds.push({ ...DEF.eye, vx: d.x * gun.speed, vy: d.y * gun.speed, vz: d.z * gun.speed, left: gun.life });
    this.events.push({ t: 'shot' });
    if (this.heat < gun.hot) return;
    this.overheated = true;
    this.events.push({ t: 'overheat' });
  }
  private fly(dt: number): void {
    // 포탄은 작고 빨라 기관포탄이 그냥 스쳐 간다
    this.rounds = this.rounds.filter((r) => {
      const f = flyRound(r, dt, this.foes.filter((q) => q.hp > 0 && q.kind !== 'shell'), (q) => FOE[q.kind].r + DEF.gun.burst * 0.5);
      if (f) this.wound(f, DEF.gun.damage, 'gun');
      return !f && r.left > 0;
    });
    const { sam } = DEF;
    this.missiles = this.missiles.filter((m) => {
      const t = this.foes.find((f) => f.id === m.target && f.hp > 0);
      const speed = Math.min(sam.speed, Math.hypot(m.vx, m.vy, m.vz) + 300 * dt);
      let d: Vec3 = unit({ x: m.vx, y: m.vy, z: m.vz });
      if (t) {
        const ahead = Math.min(2, gap(m, t) / speed);
        d = turnToward(d, sub(this.at(t, t.t + ahead), m), sam.turn * dt);
      }
      [m.vx, m.vy, m.vz] = [d.x * speed, d.y * speed, d.z * speed];
      m.x += m.vx * dt;
      m.y += m.vy * dt;
      m.z += m.vz * dt;
      m.left -= dt;
      if (t && gap(m, t) < sam.burst + speed * dt * 0.5) {
        this.wound(t, 999, 'sam');
        return false;
      }
      return m.left > 0 && m.y > 0;
    });
  }
  /** 철우산: 하늘에 있는 포탄만 본다 */
  private guard(dt: number): void {
    const { shield } = this;
    shield.step(dt, this.over ? [] : this.foes.filter((f) => f.kind === 'shell' && f.hp > 0 && f.t < f.flight));
    for (const e of shield.events.splice(0)) {
      if (e.t === 'fire') this.events.push({ t: 'shield', auto: e.auto });
      else if (e.t === 'miss') this.events.push({ t: 'shieldmiss', at: e.at });
      else this.wound(this.foes.find((f) => f.id === e.id)!, 999, 'shield');
    }
  }
  private wound(f: Attacker, n: number, by: 'gun' | 'sam' | 'shield'): void {
    f.hp -= n;
    if (f.hp > 0) return void this.events.push({ t: 'hit', at: { x: f.x, y: f.y, z: f.z } });
    this.downed++;
    if (by === 'sam') this.bySam++;
    this.events.push({ t: 'down', at: { x: f.x, y: f.y, z: f.z }, kind: f.kind, by });
  }
  private land(f: Attacker): void {
    this.leaked++;
    const near = Math.hypot(f.to.x, f.to.z);
    this.craters.push({ x: f.to.x, z: f.to.z, r: 1.6 + FOE[f.kind].base * 0.12 });
    if (this.craters.length > 28) this.craters.shift();
    this.events.push({ t: 'impact', at: { ...f.to }, kind: f.kind, near });
    if (this.over) return;
    this.base = Math.max(0, this.base - FOE[f.kind].base);
    if (near < DEF.near) this.hurt(FOE[f.kind].body * (1 - near / DEF.near) * (this.covered ? DEF.shelter : 1));
    if (this.base > 0 && this.hp > 0) return;
    this.state = 'lost';
    this.events.push({ t: 'fail' });
  }
  hurt(n: number): void {
    this.hp = Math.max(0, this.hp - n);
    this.events.push({ t: 'hurt', damage: n });
  }
  /** 지금 파도를 바로 막아 낸다 (자동 검증용) */
  clearWave(): boolean {
    if (this.over) return false;
    if (this.state !== 'wave') this.open();
    for (const f of this.foes) this.wound(f, 999, 'gun');
    this.foes = [];
    this.queue = [];
    this.pace(0);
    return true;
  }
}
