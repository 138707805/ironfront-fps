import { LANDING_ACT } from './landingact';
import { clamp, lerp, smooth, type Rng, type Vec3 } from './math';

/**
 * 고속 상륙과 버티기. 상륙 90초 대본(core/landingact)의 시각과 사건은 그대로 두고 그 위에 얹는다:
 * 대본 시계를 앞당기고 바다를 넓혀 배가 몇 배로 빨라지고, 선체 내구도·침수·카운트다운을 따로 센다.
 */
export const RUSH = {
  /** 대본 시계의 배율 [이 초까지, 배율]. 램프가 내려온 뒤는 기존 연출의 빠르기다. */
  pace: [[25, 2.2], [LANDING_ACT.ramp, 1.45], [Infinity, 1]],
  /** 해변까지의 거리 배율 */
  stretch: 3,
  /** 물결의 배가 모두 멈추는 물가. 이보다 바다 쪽만 늘어난다. */
  shore: -57,
  /** 선체: 서서 맞은 한 발, 숙여서 튕긴 한 발, 지근탄, 물이 가득 찼을 때 */
  hull: { max: 100, hit: 4, graze: 1, near: 14, drown: 10 },
  /** 이 내구도 아래로 내려갈 때마다 선체가 뚫린다 */
  breach: [70, 45, 20],
  /** 틈을 막는 데 드는 펌프 박자의 수, 새는 빠르기와 펌프가 퍼내는 양, 막은 뒤 저절로 빠지는 빠르기(초당) */
  patch: { need: 3, flood: 0.05, pump: 0.14, drain: 0.09, output: 0.02 },
  /** 지근탄이 뱃전 곁에서 터지는 때(대본의 초). 숙이고만 있어도 한 번은 물을 퍼내게 된다. */
  near: 52,
  /** 옆 배가 맞는 때와 타는 시간: craft 1·2는 나란히 가는 배, wave는 WAVE_BOATS의 차례 */
  scars: [{ at: 29.5, wave: 8, sec: 14 }, { at: 40.5, wave: 1, sec: 14 }, { at: 47, craft: 2, sec: 16 }, { at: 63.5, wave: 14, sec: 12 }],
  /** 맞은 배의 탄약이 다시 터지기까지(대본의 초) */
  cook: 4,
  /** 카운트다운 무전: 램프까지 남은 실제 초 */
  calls: [{ sec: 30, say: '30초!' }, { sec: 10, say: '10초!' }, { sec: 5, say: '5초! 숙여!' }],
  /** 무전 자막이 다음 줄에 자리를 내주기까지 */
  callFor: 2.2,
  /** 뱃머리가 물결을 타는 높이(m)·기울기(rad)와 박자(초당 바퀴), 달릴 때 들리는 뱃머리 */
  heave: { y: 0.34, pitch: 0.055, beat: 0.62, trim: 0.045 },
  /** 선체가 바닥나도 남는 체력의 아래쪽 */
  hp: 60,
} as const;

export const paceAt = (t: number): number => RUSH.pace.find(([to]) => t < to)![1];
/** 대본의 시각 t에서 램프가 내려오기까지 걸리는 실제 시간(초) */
export function etaAt(t: number): number {
  let [s, from] = [0, t];
  for (const [to, k] of RUSH.pace) {
    const end = Math.min(to, LANDING_ACT.ramp);
    if (from < end) {
      s += (end - from) / k;
      from = end;
    }
  }
  return s;
}
/** 상륙 물결의 바다 쪽 x를 넓어진 바다로 옮긴다 */
export const farther = (x: number, k: number): number => (x < RUSH.shore ? RUSH.shore + (x - RUSH.shore) * k : x);

export type RushEvent =
  | { t: 'call'; say: string; sec: number } | { t: 'slam'; k: number } | { t: 'near' } | { t: 'breach' } | { t: 'sealed' } | { t: 'drown' }
  | { t: 'scar'; i: number; again: boolean };

export class LandingRush {
  hull: number = RUSH.hull.max;
  /** 선실에 찬 물 0..1 */
  flood = 0;
  /** 뚫린 곳을 막기까지 남은 박자. 0이면 온전하다. */
  breach = 0;
  sealed = 0;
  /** 마지막 카운트다운 무전과 지난 시간 */
  call = '';
  callAge = Infinity;
  private script = 0;
  private clock = 0;
  private torn = 0;

  reset(): void {
    Object.assign(this, { hull: RUSH.hull.max, flood: 0, breach: 0, sealed: 0, call: '', callAge: Infinity, script: 0, clock: 0, torn: 0 });
  }
  /** 이번 걸음에 대본이 나아갈 시간 */
  scripted(dt: number, t: number): number {
    return dt * paceAt(t);
  }
  get eta(): number {
    return etaAt(this.script);
  }
  /** 물결을 타는 높이와 기울기. 멈춘 배는 흔들리지 않는다. go 0..1: 달리는 정도, i: 배의 차례 (물은 우리 배에만 찬다) */
  heave(go: number, i = 0): { y: number; pitch: number } {
    const h = RUSH.heave;
    const a = this.clock * h.beat * Math.PI * 2 + i * 1.9;
    return {
      y: go * h.y * (Math.sin(a) * 0.7 + Math.sin(a * 1.63 + 1) * 0.3) - (i ? 0 : 0.3 * this.flood),
      pitch: go * (h.trim + h.pitch * (Math.cos(a) * 0.75 + Math.cos(a * 1.63 + 1) * 0.25)) - (i ? 0 : 0.03 * this.flood),
    };
  }

  /** t: 대본의 시각. go: 달리는 정도. */
  step(dt: number, t: number, go: number): RushEvent[] {
    const out: RushEvent[] = [];
    const was = this.script;
    const [from, to] = [etaAt(was), etaAt(t)];
    this.script = t;
    this.callAge += dt;
    const now = (at: number): boolean => at > was && at <= t;
    for (const c of RUSH.calls) {
      if (!(to <= c.sec && from > c.sec)) continue;
      [this.call, this.callAge] = [c.say, 0];
      out.push({ t: 'call', ...c });
    }
    // 뱃머리가 물결 꼭대기에서 떨어져 물을 때린다
    const beat = (s: number): number => Math.floor(s * RUSH.heave.beat - 0.5);
    if (beat(this.clock + dt) > beat(this.clock) && go > 0.15) out.push({ t: 'slam', k: go });
    this.clock += dt;
    RUSH.scars.forEach((s, i) => {
      if (now(s.at)) out.push({ t: 'scar', i, again: false });
      if (now(s.at + RUSH.cook)) out.push({ t: 'scar', i, again: true });
    });
    if (now(RUSH.near)) {
      out.push({ t: 'near' }, ...this.wound(RUSH.hull.near));
      if (!this.breach) out.push(this.tear());
    }
    const p = RUSH.patch;
    if (this.breach) this.flood = Math.min(1, this.flood + p.flood * dt);
    else this.flood = Math.max(0, this.flood - p.drain * dt);
    if (this.flood >= 1) {
      this.flood = 0.6;
      out.push({ t: 'drown' }, ...this.wound(RUSH.hull.drown));
    }
    return out;
  }
  tear(): RushEvent {
    this.breach = RUSH.patch.need;
    return { t: 'breach' };
  }
  /** 선체가 깎인다. 문턱을 넘으면 뚫린다. */
  private wound(n: number): RushEvent[] {
    this.hull = Math.max(0, this.hull - n);
    const torn = RUSH.breach.filter((b) => this.hull < b).length;
    if (torn <= this.torn) return [];
    this.torn = torn;
    return this.breach ? [] : [this.tear()];
  }
  /** 내구도를 바로 정한다 (디버그) */
  set(n: number): RushEvent[] {
    return this.wound(this.hull - clamp(n, 0, RUSH.hull.max));
  }
  /** 기관총 한 발. blocked: 숙이고 있었다. */
  shot(blocked: boolean): RushEvent[] {
    return this.wound(blocked ? RUSH.hull.graze : RUSH.hull.hit);
  }
  /** 펌프 박자를 맞혔다. 틈을 다 막았으면 'sealed'. */
  pump(): RushEvent | null {
    this.flood = Math.max(0, this.flood - RUSH.patch.pump);
    if (!this.breach || --this.breach) return null;
    this.sealed++;
    return { t: 'sealed' };
  }
  /** 대본을 옮겼다. 지나친 일은 다시 알리지 않는다. */
  seek(t: number): void {
    this.script = t;
    [this.call, this.callAge] = ['', Infinity];
  }
  /** 해변에 내릴 때의 체력: 배가 버틴 만큼 */
  get hp(): number {
    return Math.round(lerp(RUSH.hp, 100, this.hull / RUSH.hull.max));
  }
  /** 숫자판에 적는 지금 배의 빠르기(km/h) */
  static kmh(from: number, to: number, dt: number): number {
    return dt > 0 ? Math.max(0, ((from - to) / dt) * 3.6) : 0;
  }
  state() {
    return { hull: this.hull, flood: this.flood, breach: this.breach, sealed: this.sealed, call: this.callAge < RUSH.callFor ? this.call : '', eta: this.eta };
  }
}

/* ---------- 램프 앞의 탄막 ---------- */
export const STORM = {
  sec: 18,
  /** 드러난 채 이만큼 지나면 맞기 시작한다 */
  grace: 1.6,
  every: 0.5,
  damage: 13,
  /** 탄막이 깎을 수 있는 체력의 합. 엄폐를 배우는 자리지 죽는 자리가 아니다. */
  cap: 42,
  /** 이만큼 숨어 있으면 사수들이 다른 곳을 찾는다. 처음 min초 동안은 놓아주지 않는다. */
  hold: 3,
  min: 6,
  /** 여기를 넘으면 이미 돌파했다 */
  past: -26,
  /** 진지마다 쏘는 간격 */
  rate: 0.09,
  burst: [7, 13],
  rest: [0.25, 0.8],
  /** 노린 곳에서 비켜 가는 거리: 드러났을 때와 숨었을 때 */
  miss: [0.5, 2.6],
  /** 엄폐물 뒤로 치는 거리 */
  behind: 1.15,
} as const;
export type StormEnd = '' | 'cover' | 'past' | 'time';
export type StormEvent = { t: 'fire'; gun: number; to: Vec3 } | { t: 'hurt'; gun: number } | { t: 'end'; how: Exclude<StormEnd, ''> };

/** 램프가 열린 뒤 정면에서 쏟아지는 기관총. 해안의 철재 장애물 뒤로 숨으면 잦아든다. */
export class Storm {
  active = false;
  t = 0;
  /** 드러난 시간과 숨은 시간 */
  open = 0;
  held = 0;
  dealt = 0;
  hidden = false;
  how: StormEnd = '';
  private guns: { left: number; wait: number }[] = [];
  private hitT = 0;

  constructor(private readonly rng: Rng) {}
  private span([a, b]: readonly [number, number]): number {
    return a + this.rng() * (b - a);
  }
  start(guns: number): void {
    Object.assign(this, { active: true, t: 0, open: 0, held: 0, dealt: 0, hidden: false, how: '', hitT: 0 });
    this.guns = Array.from({ length: guns }, (_, i) => ({ left: 0, wait: i * 0.15 }));
  }
  stop(): void {
    this.active = false;
  }
  get left(): number {
    return this.active ? clamp(Math.max(STORM.hold - this.held, STORM.min - this.t), 0, STORM.sec - this.t) : 0;
  }
  /** me: 가슴의 자리. hidden: 엄폐물이 총구를 가린다. wall: 숨은 엄폐물의 자리(불꽃이 튄다). */
  step(dt: number, me: Vec3, hidden: boolean, wall: Vec3 | null): StormEvent[] {
    if (!this.active) return [];
    const out: StormEvent[] = [];
    this.t += dt;
    this.hidden = hidden;
    this.held = hidden ? this.held + dt : 0;
    this.open = hidden ? 0 : this.open + dt;
    const how = me.x > STORM.past ? 'past' : this.held >= STORM.hold && this.t >= STORM.min ? 'cover' : this.t >= STORM.sec ? 'time' : '';
    if (how) {
      [this.active, this.how] = [false, how];
      return [{ t: 'end', how }];
    }
    this.guns.forEach((g, gun) => {
      if ((g.wait -= dt) > 0) return;
      if (!g.left) g.left = Math.round(this.span(STORM.burst));
      g.wait = --g.left ? STORM.rate : this.span(STORM.rest);
      const [a, r] = [this.rng() * Math.PI * 2, this.span(STORM.miss)];
      const to = hidden && wall && this.rng() < 0.6
        ? { x: wall.x + (this.rng() - 0.5), y: 0.25 + this.rng() * 0.9, z: wall.z + (this.rng() - 0.5) }
        : { x: me.x + Math.cos(a) * r, y: this.rng() < 0.5 ? 0 : 0.4 + this.rng(), z: me.z + Math.sin(a) * r };
      out.push({ t: 'fire', gun, to });
    });
    if (this.open > STORM.grace && (this.hitT -= dt) <= 0 && this.dealt < STORM.cap) {
      this.hitT = STORM.every;
      out.push({ t: 'hurt', gun: Math.floor(this.rng() * this.guns.length) });
    }
    return out;
  }
  /** 실제로 깎인 체력을 센다 */
  took(n: number): void {
    this.dealt += n;
  }
  state() {
    return { active: this.active, t: this.t, hidden: this.hidden, held: this.held, dealt: this.dealt, how: this.how };
  }
}
/** 가까운 철재 장애물. 내륙 쪽으로 가는 길에 있는 것을 먼저 고른다. */
export function nearestSteel(me: Vec3, steel: readonly Vec3[]): Vec3 | null {
  const cost = (s: Vec3): number => Math.hypot(s.x - me.x, s.z - me.z) + (s.x < me.x + 0.5 ? 6 : 0);
  return steel.reduce<Vec3 | null>((a, b) => (!a || cost(b) < cost(a) ? b : a), null);
}
/** 장애물 뒤 몸을 붙일 자리: 바다 쪽 */
export const coverSpot = (s: Vec3): Vec3 => ({ x: s.x - STORM.behind, y: 0, z: s.z });
/** 달리는 정도 0..1: 닿기 전에 잦아든다 */
export const goOf = (away: number, speed: number): number => smooth(0, 14, away) * clamp(speed / 1.1, 0.5, 1);
