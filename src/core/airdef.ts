import { City, CITY, type CityEvent, type ThreatKind } from './aircity';
import { Weave } from './droneevade';
import { angleOf, anglesTo, flyRound, gap, leadOf, sub, turnToward, unit, type Mover, type Round } from './flight';
import { clamp, damp, dirFromAngles, wrapAngle, type Rng, type Vec3 } from './math';

/** 도시 방공망: 세 체계를 오가며 다섯 파도의 복합 공습에서 도시를 지킨다 */
export type SystemId = 'gun' | 'missile' | 'gate';
export const SYSTEMS: readonly SystemId[] = ['gun', 'missile', 'gate'];
export const isSystem = (s: unknown): s is SystemId => SYSTEMS.includes(s as SystemId);
export const SYSTEM_TEXT: Readonly<Record<SystemId, { name: string; label: string; good: string }>> = {
  gun: { name: '수문장', label: '기관포', good: '드론 · 순항' },
  missile: { name: '창공의창', label: '미사일', good: '순항 · 탄도' },
  gate: { name: '문지기', label: '근접요격', good: '새는 것 · 포탄' },
};
export const THREAT_TEXT: Readonly<Record<ThreatKind, string>> = { hornet: '말벌', cruise: '순항', ballistic: '탄도', shell: '포탄' };

export const AIR = {
  /** 체계마다 앉는 자리: 남쪽 언덕의 두 포대와 도시 한가운데의 방공탑 */
  seat: { gun: { x: -12, y: 36, z: 6 }, missile: { x: 14, y: 38, z: 10 }, gate: { x: 0, y: 50, z: -134 } } as Readonly<Record<SystemId, Vec3>>,
  /** 갈아타는 데 걸리는 시간(초) */
  swap: 0.45,
  pitch: { min: -0.55, max: 1.45 },
  /** 기관포: 근접 신관 탄. 달아오르면 멈추고, 탄띠를 갈아야 한다. */
  gun: { gap: 0.085, speed: 640, life: 1.05, burst: 3.1, damage: 17, spread: 0.0045, mag: 150, stock: 450, supply: 150, reload: 2.6, heat: 1.5, cool: 24, hot: 100, ready: 42, slew: 7 },
  /** 요격 미사일: 원뿔 안에 두면 락온이 차고, 다 차야 나간다 */
  missile: { tubes: 4, stock: 12, supply: 4, reload: 4.6, gap: 0.55, cone: 0.17, keep: 0.26, range: 980, speed: 300, turn: 3.6, burst: 8, damage: 220, life: 6.5, lock: { hornet: 2.3, cruise: 1, ballistic: 1.15, shell: Infinity }, slew: 5 },
  /** 근접 요격: 사거리가 짧은 대신 빠르게 쏟는다. 앉으면 조준선 가까운 것(snap)에 포신이 스스로 붙고, 비워 두면 혼자 쏘지만 사람만 못하다. */
  gate: { gap: 0.03, speed: 900, range: 205, burst: 1.7, damage: 7, spread: 0.007, mag: 420, reload: 3.4, heat: 0.85, cool: 30, hot: 100, ready: 38, slew: 9, snap: 0.15, track: 4, auto: { slew: 1.9, wobble: 0.03, open: 0.06, share: 0.5 } },
  rest: 7,
  first: 3.5,
} as const;
/** 체계마다 표적에 얼마나 듣는지 */
export const EFFECT: Readonly<Record<SystemId, Readonly<Record<ThreatKind, number>>>> = {
  gun: { hornet: 1, cruise: 1, ballistic: 0.22, shell: 0.15 },
  missile: { hornet: 1, cruise: 1, ballistic: 1, shell: 0 },
  gate: { hornet: 1, cruise: 0.75, ballistic: 0.3, shell: 1 },
};
/** 공습마다의 내구, 몸 크기(m), 빠르기(m/s) */
export const FOES: Readonly<Record<ThreatKind, { hp: number; r: number; speed: number }>> = {
  hornet: { hp: 26, r: 0.9, speed: 41 }, cruise: { hp: 88, r: 1.9, speed: 104 }, ballistic: { hp: 90, r: 2, speed: 0 }, shell: { hp: 20, r: 0.8, speed: 0 },
};
const FLIGHT = { ballistic: 9.5, shell: 5.8 } as const;
/** 떨어지며 빨라지는 몫. 포탄은 거의 고르게 떨어져 근접요격이 따라잡을 수 있다. */
const GAIN = { ballistic: 0.45, shell: 0.1 } as const;
/** 말벌이 옆으로 벌어지는 폭(m) */
const WEAVE = 4.4;
/** 포격은 한 번에 세 발이 잇달아 온다 */
export const SALVO = 3;

export interface Wave {
  readonly no: number;
  readonly name: string;
  readonly hint: string;
  readonly mix: Partial<Readonly<Record<ThreatKind, number>>>;
  readonly gap: number;
}
/** shell은 세 발짜리 포격의 횟수다 */
export const AIR_WAVES: readonly Wave[] = [
  { no: 1, name: '말벌 첫 떼', hint: '말벌은 꺾으며 옵니다. 기관포로 앞을 길게 뿌리세요', mix: { hornet: 8 }, gap: 2.6 },
  { no: 2, name: '저공 침투', hint: '순항 미사일이 섞입니다. 미사일로 락온하세요', mix: { cruise: 5, hornet: 7 }, gap: 2.3 },
  { no: 3, name: '포격과 벌 떼', hint: '포탄은 근접요격만 막습니다. 붉은 고리가 떨어질 자리입니다', mix: { shell: 4, hornet: 8, cruise: 3 }, gap: 2.2 },
  { no: 4, name: '하늘에서 꽂히는 창', hint: '탄도 미사일은 높이 옵니다. 위를 보고 미사일을 쏘세요', mix: { ballistic: 5, cruise: 4, hornet: 6 }, gap: 2.2 },
  { no: 5, name: '총공습', hint: '모두 한꺼번에 옵니다. 체계를 바꿔 가며 막으세요', mix: { hornet: 11, cruise: 4, ballistic: 4, shell: 3 }, gap: 1.8 },
];
/** 종류를 고르게 섞은 차례 */
export function queueOf({ mix }: Wave): ThreatKind[] {
  return (Object.entries(mix) as [ThreatKind, number][])
    .flatMap(([kind, n]) => Array.from({ length: n }, (_, i) => ({ kind, at: (i + 0.5) / n })))
    .sort((a, b) => a.at - b.at)
    .map((q) => q.kind);
}

export type Grade = 'S' | 'A' | 'B' | 'C';
export const gradeOf = (guard: number): Grade => (guard >= 0.88 ? 'S' : guard >= 0.74 ? 'A' : guard >= 0.58 ? 'B' : 'C');

export interface Threat extends Mover {
  id: number;
  kind: ThreatKind;
  hp: number;
  /** 노리는 건물 */
  goal: number;
  from: Vec3;
  to: Vec3;
  /** 태어난 뒤의 시간(초) */
  t: number;
  phase: number;
  /** 흔들림을 뺀 길 위의 자리 */
  way: Vec3;
  weave: Weave | null;
}
export interface Spear extends Round {
  target: number;
}
export interface Lock {
  id: number;
  k: number;
}
export type AirEvent =
  | { t: 'wave'; no: number }
  | { t: 'clear'; no: number }
  | { t: 'shot'; by: 'gun' | 'gate'; auto: boolean }
  | { t: 'launch'; target: number }
  | { t: 'nolock' | 'empty' }
  | { t: 'locked'; kind: ThreatKind }
  | { t: 'reload' | 'loaded' | 'hot' | 'cooled'; by: SystemId }
  | { t: 'swap'; to: SystemId }
  | { t: 'hit'; at: Vec3 }
  | { t: 'burst'; at: Vec3 }
  | { t: 'kill'; kind: ThreatKind; at: Vec3; by: SystemId; auto: boolean }
  | { t: 'barrage'; at: Vec3; goal: number; eta: number }
  | { t: 'inbound'; kind: ThreatKind }
  | { t: 'won' | 'lost' }
  | CityEvent;
export type AirState = 'ready' | 'wave' | 'rest' | 'won' | 'lost';

interface Barrel {
  heat: number;
  hot: boolean;
  mag: number;
  /** 갈아 끼우는 중이면 남은 시간 */
  reload: number;
  next: number;
}

export class AirDefense {
  time = 0;
  state: AirState = 'ready';
  wave = 0;
  readonly city: City;
  mode: SystemId = 'gun';
  /** 갈아타는 중이면 남은 시간. 그동안은 쏘지 못한다. */
  swapT = 0;
  trigger = false;
  readonly want = { yaw: 0, pitch: 0.12 };
  /** 체계마다 지금 겨눈 각 */
  readonly aim: Record<SystemId, { yaw: number; pitch: number }> = { gun: { yaw: 0, pitch: 0.12 }, missile: { yaw: 0, pitch: 0.2 }, gate: { yaw: 0, pitch: 0.2 } };
  readonly gun: Barrel & { stock: number } = { heat: 0, hot: false, mag: AIR.gun.mag, reload: 0, next: 0, stock: AIR.gun.stock };
  readonly gate: Barrel = { heat: 0, hot: false, mag: AIR.gate.mag, reload: 0, next: 0 };
  readonly missile = { ready: AIR.missile.tubes as number, stock: AIR.missile.stock as number, reload: 0, next: 0, lock: null as Lock | null };
  /** 사람이 앉지 않은 동안 문지기가 스스로 쏠지 */
  auto = true;
  threats: Threat[] = [];
  /** 기관포와 근접포의 탄. 근접포 탄은 gate, 스스로 쏜 탄은 auto. */
  rounds: (Round & { by: 'gun' | 'gate'; auto: boolean })[] = [];
  spears: Spear[] = [];
  events: AirEvent[] = [];
  readonly killed: Record<ThreatKind, number> = { hornet: 0, cruise: 0, ballistic: 0, shell: 0 };
  readonly by: Record<SystemId, number> = { gun: 0, missile: 0, gate: 0 };
  readonly shots: Record<SystemId, number> = { gun: 0, missile: 0, gate: 0 };
  leaked = 0;
  private queue: ThreatKind[] = [];
  private nextT: number = AIR.first;
  private serial = 0;
  private wobble = 0;
  private autoT = 0;

  constructor(private readonly rng: Rng) {
    this.city = new City(rng);
  }

  get over(): boolean {
    return this.state === 'won' || this.state === 'lost';
  }
  get left(): number {
    return this.queue.length + this.threats.length;
  }
  get eye(): Vec3 {
    return AIR.seat[this.mode];
  }
  get grade(): Grade {
    return gradeOf(this.city.guard);
  }
  get kills(): number {
    return Object.values(this.killed).reduce((a, b) => a + b, 0);
  }
  find(id: number): Threat | null {
    return this.threats.find((f) => f.id === id) ?? null;
  }

  /* ---------- 체계 ---------- */
  /** 체계를 바꾼다. 비우면 다음 것. */
  swap(to: SystemId = SYSTEMS[(SYSTEMS.indexOf(this.mode) + 1) % SYSTEMS.length]!): boolean {
    if (this.over || to === this.mode) return false;
    // 자리가 달라도 보던 곳을 계속 보게 각을 옮긴다
    const look = this.focus;
    this.mode = to;
    this.swapT = AIR.swap;
    this.missile.lock = null;
    this.trigger = false;
    const at = look ? anglesTo(this.eye, look) : this.want;
    this.point(at.yaw, at.pitch);
    Object.assign(this.aim[to], this.want);
    this.events.push({ t: 'swap', to });
    return true;
  }
  point(yaw: number, pitch: number): void {
    this.want.yaw = wrapAngle(yaw);
    this.want.pitch = clamp(pitch, AIR.pitch.min, AIR.pitch.max);
  }
  /** 조준선에 가장 가까운 위협 */
  get focus(): Threat | null {
    return this.nearest(this.threats, AIR.missile.keep * 1.6);
  }
  private nearest(list: readonly Threat[], cone: number): Threat | null {
    const look = dirFromAngles(this.want.yaw, this.want.pitch);
    let best: Threat | null = null;
    let least = cone;
    for (const f of list) {
      const a = angleOf(sub(f, this.eye), look);
      if (a < least) [best, least] = [f, a];
    }
    return best;
  }
  /** 기관포와 근접포로 맞히려면 겨눌 점. 닿지 않으면 null. */
  lead(f: Threat, by: 'gun' | 'gate' = this.mode === 'gate' ? 'gate' : 'gun'): (Vec3 & { t: number }) | null {
    const at = leadOf(AIR.seat[by], f, AIR[by].speed);
    const reach = by === 'gun' ? AIR.gun.speed * AIR.gun.life : AIR.gate.range;
    return at && gap(at, AIR.seat[by]) < reach ? at : null;
  }
  /** 탄띠나 발사관을 채운다 */
  reload(): boolean {
    const g = this.mode === 'gate' ? this.gate : this.mode === 'gun' ? this.gun : null;
    if (!g || this.over || g.reload > 0 || g.mag >= (g === this.gun ? AIR.gun.mag : AIR.gate.mag) || (g === this.gun && !this.gun.stock)) return false;
    g.reload = g === this.gun ? AIR.gun.reload : AIR.gate.reload;
    this.events.push({ t: 'reload', by: this.mode });
    return true;
  }
  /** 요격 미사일을 쏜다. 락온이 다 차야 나간다. */
  launch(): boolean {
    const { missile: m } = this;
    if (this.over || this.swapT > 0 || m.next > 0) return false;
    if (!m.ready) return this.refuse('empty');
    if (!m.lock || m.lock.k < 1) return this.refuse('nolock');
    const f = this.find(m.lock.id);
    if (!f) return false;
    const at = AIR.seat.missile;
    const d = unit({ ...sub(f, at), y: Math.max(20, f.y - at.y) + gap(f, at) * 0.18 });
    this.spears.push({ x: at.x, y: at.y + 1.5, z: at.z, vx: d.x * 120, vy: d.y * 120, vz: d.z * 120, left: AIR.missile.life, target: f.id });
    m.ready--;
    m.next = AIR.missile.gap;
    m.lock = null;
    if (!m.reload && m.stock) m.reload = AIR.missile.reload;
    this.shots.missile++;
    this.events.push({ t: 'launch', target: f.id });
    return true;
  }
  private refuse(t: 'empty' | 'nolock'): false {
    this.events.push({ t });
    return false;
  }

  /* ---------- 진행 ---------- */
  step(dt: number): void {
    if (this.over) {
      // 끝난 뒤에도 불길과 무너짐은 이어진다
      this.city.step(dt);
      this.drain();
      return;
    }
    this.time += dt;
    this.swapT = Math.max(0, this.swapT - dt);
    this.pace(dt);
    this.turn(dt);
    this.cannon(dt, 'gun', this.mode === 'gun' && this.trigger && this.swapT <= 0, false);
    this.tower(dt);
    this.tubes(dt);
    this.fly(dt);
    this.advance(dt);
    this.city.step(dt);
    this.drain();
    if (this.city.guard < CITY.lost) this.end('lost');
  }
  private drain(): void {
    this.events.push(...this.city.events.splice(0));
  }
  private end(state: 'won' | 'lost'): void {
    this.state = state;
    this.trigger = false;
    this.events.push({ t: state });
  }
  private pace(dt: number): void {
    if (this.state === 'wave' && !this.queue.length && !this.threats.length) {
      this.events.push({ t: 'clear', no: this.wave });
      if (this.wave >= AIR_WAVES.length) return this.end('won');
      this.state = 'rest';
      this.nextT = AIR.rest;
      this.gun.stock += AIR.gun.supply;
      this.missile.stock += AIR.missile.supply;
      if (!this.missile.reload && this.missile.ready < AIR.missile.tubes) this.missile.reload = AIR.missile.reload;
    }
    if ((this.nextT -= dt) > 0) return;
    if (this.state !== 'wave') return this.open(this.wave + 1);
    const kind = this.queue.shift();
    if (!kind) return;
    this.nextT = AIR_WAVES[this.wave - 1]!.gap * (0.75 + this.rng() * 0.5);
    this.spawn(kind);
  }
  private open(no: number): void {
    this.wave = no;
    this.state = 'wave';
    this.queue = queueOf(AIR_WAVES[no - 1]!);
    this.nextT = 0.6;
    this.events.push({ t: 'wave', no });
  }
  /** 그 파도를 바로 연다. 하늘에 있던 것은 걷는다. */
  jump(no: number): boolean {
    if (this.over || !AIR_WAVES[no - 1]) return false;
    this.threats = [];
    this.spears = [];
    this.open(no);
    return true;
  }
  spawn(kind: ThreatKind, goal = this.city.pick().id): Threat[] {
    const { lot } = this.city.buildings[goal]!;
    const { rng } = this;
    const side = (k: number): number => (rng() - 0.5) * k;
    const n = kind === 'shell' ? SALVO : 1;
    const made = Array.from({ length: n }, (_, i): Threat => {
      // 북쪽 벽이나 지붕에 꽂힌다
      const top = kind === 'ballistic' || kind === 'shell';
      const to = { x: lot.x + side(lot.w * 0.7), y: top ? lot.h : lot.h * (0.35 + rng() * 0.45), z: top ? lot.z + side(lot.d * 0.6) : lot.z - lot.d / 2 };
      const from = kind === 'hornet' ? { x: lot.x * 0.6 + side(360), y: 40 + rng() * 26, z: -640 - rng() * 60 }
        : kind === 'cruise' ? { x: lot.x + side(520), y: 62 + rng() * 14, z: -1150 }
        : kind === 'ballistic' ? { x: lot.x + side(300), y: 760, z: lot.z - 620 }
        : { x: lot.x + side(60), y: 430, z: lot.z - 330 };
      return { id: ++this.serial, kind, hp: FOES[kind].hp, goal, from, to, t: -i * 0.4, phase: rng(), way: { ...from }, weave: kind === 'hornet' ? new Weave(rng) : null, ...from, vx: 0, vy: 0, vz: 0 };
    });
    this.threats.push(...made);
    if (kind === 'shell') this.events.push({ t: 'barrage', at: { x: lot.x, y: lot.h, z: lot.z }, goal, eta: FLIGHT.shell });
    else if (kind !== 'hornet') this.events.push({ t: 'inbound', kind });
    return made;
  }
  /** 떨어질 때까지 남은 시간(초) */
  eta(f: Threat): number {
    if (f.kind === 'ballistic' || f.kind === 'shell') return Math.max(0, FLIGHT[f.kind] - f.t);
    return gap(f.way, f.to) / FOES[f.kind].speed;
  }
  private advance(dt: number): void {
    for (const f of this.threats) {
      f.t += dt;
      if (f.t < 0) continue;
      if (f.kind === 'ballistic' || f.kind === 'shell') this.dive(f, FLIGHT[f.kind], GAIN[f.kind]);
      else this.cruise(f, dt);
    }
    this.threats = this.threats.filter((f) => {
      if (this.eta(f) > 0.012 && gap(f.way, f.to) > 0.6) return true;
      this.leaked++;
      const at = { ...f.to };
      if (this.city.buildings[f.goal]!.standing) this.city.hit(f.goal, f.kind, at);
      else this.events.push({ t: 'burst', at: { ...at, y: 3 } });
      return false;
    });
  }
  /** 높은 데서 점점 빨라지며 내리꽂힌다 */
  private dive(f: Threat, flight: number, gain: number): void {
    const k = clamp(f.t / flight, 0, 1);
    const s = (1 - gain) * k + gain * k * k;
    const v = (1 - gain + 2 * gain * k) / flight;
    for (const c of ['x', 'y', 'z'] as const) f[c] = f.way[c] = f.from[c] + (f.to[c] - f.from[c]) * s;
    f.vx = (f.to.x - f.from.x) * v;
    f.vy = (f.to.y - f.from.y) * v;
    f.vz = (f.to.z - f.from.z) * v;
  }
  /** 낮게 날아와 끝에서 건물로 내려간다. 말벌은 내내 꺾는다. */
  private cruise(f: Threat, dt: number): void {
    const { speed } = FOES[f.kind];
    const far = gap(f.way, f.to);
    const near = f.kind === 'hornet' ? 95 : 190;
    // 지붕 위로 넘어와 끝에서만 표적의 높이로 내려간다
    const goal = far > near ? { ...f.to, y: Math.max(f.from.y, f.to.y + 6) } : f.to;
    const d = unit(sub(goal, f.way));
    const go = Math.min(speed * dt, far);
    for (const c of ['x', 'y', 'z'] as const) f.way[c] += d[c] * go;
    [f.vx, f.vy, f.vz] = [d.x * speed, d.y * speed, d.z * speed];
    const off = f.weave?.step(dt, WEAVE * clamp(far / 60, 0, 1), Math.atan2(-d.x, -d.z)) ?? { x: 0, y: 0, z: 0 };
    for (const c of ['x', 'y', 'z'] as const) f[c] = f.way[c] + off[c];
  }

  /* ---------- 사격 ---------- */
  /** 문지기의 사격 통제기가 물고 있는 위협 */
  get tracked(): Threat | null {
    return this.mode === 'gate' && this.swapT <= 0 ? this.nearest(this.threats.filter((f) => f.t >= 0 && this.lead(f)), AIR.gate.snap) : null;
  }
  /** 겨눔을 to 쪽으로 정해진 빠르기로 돌린다. 남은 각을 돌려준다. */
  private slew(a: { yaw: number; pitch: number }, yaw: number, pitch: number, max: number): number {
    const [dy, dp] = [wrapAngle(yaw - a.yaw), pitch - a.pitch];
    const far = Math.hypot(dy, dp);
    const go = Math.min(1, max / (far || 1));
    a.yaw = wrapAngle(a.yaw + dy * go);
    a.pitch += dp * go;
    return far;
  }
  private turn(dt: number): void {
    const a = this.aim[this.mode];
    const f = this.tracked;
    if (f) {
      const to = anglesTo(this.eye, this.lead(f)!);
      return void this.slew(a, to.yaw, to.pitch, AIR.gate.track * dt);
    }
    const k = damp(AIR[this.mode].slew, dt);
    a.yaw = wrapAngle(a.yaw + wrapAngle(this.want.yaw - a.yaw) * k);
    a.pitch += (this.want.pitch - a.pitch) * k;
  }
  private cannon(dt: number, by: 'gun' | 'gate', firing: boolean, auto: boolean): void {
    const g = this[by];
    const c = AIR[by];
    if (g.reload > 0 && (g.reload -= dt) <= 0) {
      g.reload = 0;
      const want = c.mag - g.mag;
      const got = by === 'gun' ? Math.min(want, this.gun.stock) : want;
      g.mag += got;
      if (by === 'gun') this.gun.stock -= got;
      this.events.push({ t: 'loaded', by });
    }
    if (g.hot && g.heat <= c.ready) {
      g.hot = false;
      this.events.push({ t: 'cooled', by });
    }
    g.next -= dt;
    const live = firing && !g.hot && g.reload <= 0 && g.mag > 0;
    if (!live) {
      g.heat = Math.max(0, g.heat - c.cool * dt);
      g.next = Math.max(g.next, 0);
      return;
    }
    while (g.next <= 0 && g.mag > 0 && !g.hot) {
      g.next += c.gap;
      g.mag--;
      this.shots[by]++;
      const s = c.spread;
      const d = dirFromAngles(this.aim[by].yaw + (this.rng() - 0.5) * 2 * s, this.aim[by].pitch + (this.rng() - 0.5) * 2 * s);
      this.rounds.push({ ...AIR.seat[by], vx: d.x * c.speed, vy: d.y * c.speed, vz: d.z * c.speed, left: by === 'gun' ? AIR.gun.life : AIR.gate.range / AIR.gate.speed, by, auto });
      this.events.push({ t: 'shot', by, auto });
      if ((g.heat += c.heat) >= c.hot) {
        g.heat = c.hot;
        g.hot = true;
        this.events.push({ t: 'hot', by });
      }
    }
    if (g.mag > 0 || g.reload > 0) return;
    if (by === 'gun' && !this.gun.stock) return void this.events.push({ t: 'empty' });
    g.reload = c.reload;
    this.events.push({ t: 'reload', by });
  }
  /** 문지기: 사람이 앉으면 손으로, 비우면 가장 급한 것을 스스로 쏜다 */
  private tower(dt: number): void {
    if (this.mode === 'gate') return this.cannon(dt, 'gate', this.trigger && this.swapT <= 0, false);
    const { auto, range } = AIR.gate;
    const at = AIR.seat.gate;
    const f = this.auto ? this.threats.filter((q) => q.t >= 0 && gap(q, at) < range).reduce<Threat | null>((a, b) => (a && this.eta(a) <= this.eta(b) ? a : b), null) : null;
    const lead = f && this.lead(f, 'gate');
    this.autoT += dt;
    this.wobble = Math.sin(this.autoT * 5.1) * auto.wobble;
    if (!lead) return this.cannon(dt, 'gate', false, true);
    const to = anglesTo(at, lead);
    const a = this.aim.gate;
    this.cannon(dt, 'gate', this.slew(a, to.yaw + this.wobble, to.pitch + this.wobble * 0.5, auto.slew * dt) < auto.open, true);
  }
  private tubes(dt: number): void {
    const { missile: m } = this;
    const c = AIR.missile;
    m.next = Math.max(0, m.next - dt);
    if (m.reload > 0 && (m.reload -= dt) <= 0) {
      m.reload = 0;
      if (m.stock && m.ready < c.tubes) {
        m.stock--;
        m.ready++;
        this.events.push({ t: 'loaded', by: 'missile' });
      }
      if (m.stock && m.ready < c.tubes) m.reload = c.reload;
    }
    if (this.mode !== 'missile' || this.swapT > 0) return void (m.lock = null);
    const can = this.threats.filter((f) => f.t >= 0 && c.lock[f.kind] < Infinity && gap(f, this.eye) < c.range);
    const look = dirFromAngles(this.want.yaw, this.want.pitch);
    const held = m.lock && can.find((f) => f.id === m.lock!.id && angleOf(sub(f, this.eye), look) < c.keep);
    if (!held) {
      // 이미 쏜 것은 뒤로 미룬다
      const free = can.filter((f) => !this.spears.some((s) => s.target === f.id));
      const f = this.nearest(free, c.cone) ?? null;
      m.lock = f && { id: f.id, k: 0 };
      return;
    }
    if (m.lock!.k >= 1) return;
    m.lock!.k = Math.min(1, m.lock!.k + dt / c.lock[held.kind]);
    if (m.lock!.k >= 1) this.events.push({ t: 'locked', kind: held.kind });
  }
  private fly(dt: number): void {
    const live = this.threats.filter((f) => f.t >= 0);
    this.rounds = this.rounds.filter((s) => {
      const c = AIR[s.by];
      const hit = flyRound(s, dt, live, (f) => c.burst + FOES[f.kind].r);
      if (hit?.hp && hit.hp > 0) this.wound(hit, c.damage * EFFECT[s.by][hit.kind] * (s.auto ? AIR.gate.auto.share : 1), s.by, s.auto);
      return !hit && s.left > 0;
    });
    const c = AIR.missile;
    this.spears = this.spears.filter((s) => {
      // 표적이 먼저 떨어지면 가까운 다른 것으로 옮긴다
      const f = this.find(s.target) ?? live.filter((q) => c.lock[q.kind] < Infinity && gap(q, s) < 260).sort((a, b) => gap(a, s) - gap(b, s))[0] ?? null;
      const v = Math.min(c.speed, Math.hypot(s.vx, s.vy, s.vz) + 260 * dt);
      if (f) {
        s.target = f.id;
        const d = turnToward(unit({ x: s.vx, y: s.vy, z: s.vz }), unit(sub(leadOf(s, f, v) ?? f, s)), c.turn * dt);
        [s.vx, s.vy, s.vz] = [d.x * v, d.y * v, d.z * v];
      }
      const hit = flyRound(s, dt, f ? [f] : [], () => c.burst);
      if (hit) this.wound(hit, c.damage * EFFECT.missile[hit.kind], 'missile', false);
      else if (s.left <= 0) this.events.push({ t: 'burst', at: { x: s.x, y: s.y, z: s.z } });
      return !hit && s.left > 0;
    });
    this.threats = this.threats.filter((f) => f.hp > 0);
  }
  private wound(f: Threat, n: number, by: SystemId, auto: boolean): void {
    f.hp -= n;
    const at = { x: f.x, y: f.y, z: f.z };
    if (f.hp > 0) return void (auto || this.events.push({ t: 'hit', at }));
    this.killed[f.kind]++;
    this.by[by]++;
    this.events.push({ t: 'kill', kind: f.kind, at, by, auto });
  }

  /** 바로 이긴다(자동 검증용) */
  finish(): boolean {
    if (this.over) return false;
    this.threats = [];
    this.queue = [];
    this.wave = AIR_WAVES.length;
    this.end('won');
    return true;
  }
  record() {
    const { city, killed, by } = this;
    return { guard: Math.round(city.guard * 100), standing: city.standing, buildings: city.buildings.length, fires: city.ignited, kills: this.kills, leaked: this.leaked, ...killed, gun: by.gun, missile: by.missile, gate: by.gate, wave: this.wave, sec: this.time, grade: this.grade };
  }
}
