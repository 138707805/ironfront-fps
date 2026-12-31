import type { Wreck } from './firstwave';
import { LANDING_SEC, type Shot } from './landing';
import { DUCK, LandingDuck } from './landingduck';
import { LandingQte, QTE, type Press } from './landingqte';
import { lerp, smooth } from './math';

export type ActNo3 = 1 | 2 | 3;
/** 상륙정 90초 3막 대본의 시각(초). 램프부터는 기존 상륙 연출(core/landing)이 그대로 이어받는다. */
export const LANDING_ACT = {
  sec: 90,
  acts: [{ no: 1, from: 0, label: '정적' }, { no: 2, from: 25, label: '탐조등' }, { no: 3, from: 60, label: '램프 5초! 숙여!' }],
  /** 탐조등이 하나씩 켜지는 때 */
  lights: [25, 28, 31],
  /** 다섯을 세는 카운트다운. 한 칸이 step초라 마지막 두 사격 구간과 펌프 박자가 그 안에 든다. */
  count: { from: 60, step: 5, n: 5 },
  ramp: 90 - LANDING_SEC,
  /** 왼쪽 배가 앞서 가다 맞고 가라앉는다. relay부터 해변에는 먼저 닿아 타는 배가 보인다. */
  boat: { hit: 8, sunk: 23, lead: 30, relay: 50 },
  /** 뱃전의 전우 하나가 쓰러지는 때 */
  fall: 15,
  /** 출발할 때 해변까지의 거리(m) */
  far: 200,
  /** 펌프와 출력이 살아 있는 동안 새는 물: 간격(초, 속도 배율을 곱한다)과 출력 손실 */
  leak: { every: 5, damage: 0.03 },
  /** 동트기 전 바다의 밝기 (고른 하늘의 배율) */
  dark: 0.46,
  /** 먼저 닿은 배에서 병력이 쏟아지는 옆 모래밭을 돌아보는 때 [부터, 까지, 왼쪽 -1·오른쪽 1]. 기관총이 우리 배를 노리는 구간은 비켜 간다. */
  aside: [[39.6, 43.8, -1], [70, 76.6, 1]],
  haze: 0.5,
  /** 펌프를 두드리던 손이 램프가 내려오는 순간 건너뛰지 않게 두는 틈(초) */
  grace: 1.5,
} as const;
const A = LANDING_ACT;
/** 뱃머리가 모래에 닿는 때. 기존 연출이 미끄러져 와 멈추는 시간과 같다. */
const TOUCH = A.ramp + 1.2;
const nominal = (t: number): number => Math.max(0, A.far * (1 - t / TOUCH));
/** 맞은 배가 멈춰 선 곳 */
const LEFT = nominal(A.boat.hit) - A.boat.lead;

export type ActEvent =
  | { t: 'act'; no: ActNo3 } | { t: 'light'; i: number } | { t: 'count'; n: number }
  | { t: 'boat' } | { t: 'fall' } | { t: 'ramp' } | { t: 'end' }
  | { t: 'open' } | { t: 'miss' }
  | { t: 'shot' | 'leak'; blocked: boolean };

/** 상륙 오프닝 90초: 1막 정적 → 2막 탐조등·기관총 → 3막 램프 카운트다운. 배는 저절로 나아가고 사람은 펌프와 숙이기만 맡는다. */
export class LandingAct {
  active = false;
  t = 0;
  /** 해변까지 남은 거리 */
  away: number = A.far;
  qte = new LandingQte();
  duck = new LandingDuck();
  /** 배의 흔들림을 끈다 (움직임 줄이기 설정) */
  calm = false;
  /** 넓어진 바다의 배율과, 배마다 물결을 타는 자세(core/landingrush). 상륙 전선이 켠다. */
  stretch = 1;
  rock: (i: number) => { y: number; pitch: number } = () => ({ y: 0, pitch: 0 });
  private leakT: number = A.leak.every;

  start(): void {
    this.reset();
    this.active = true;
  }
  reset(): void {
    Object.assign(this, { active: false, t: 0, away: A.far, qte: new LandingQte(), duck: new LandingDuck(), leakT: A.leak.every });
  }

  get act(): ActNo3 {
    return this.t >= A.acts[2].from ? 3 : this.t >= A.acts[1].from ? 2 : 1;
  }
  get label(): string {
    return A.acts[this.act - 1]!.label;
  }
  /** 5 → 1. 세는 동안이 아니면 null. */
  get countdown(): number | null {
    const k = Math.floor((this.t - A.count.from) / A.count.step);
    return this.active && k >= 0 && k < A.count.n ? A.count.n - k : null;
  }
  /** 켜진 탐조등의 수 */
  get lights(): number {
    return this.active ? A.lights.filter((at) => this.t >= at).length : 0;
  }
  /** 램프가 내려오기 시작한 뒤의 시간. 아직이면 0. */
  get landed(): number {
    return Math.max(0, this.t - A.ramp);
  }
  /** Space가 건너뛰기가 아니라 펌프인 동안 */
  get pumping(): boolean {
    return this.active && this.t >= QTE.from && this.t < QTE.to + A.grace;
  }

  /** 지나온 시간 사이에 일어난 일 */
  step(dt: number): ActEvent[] {
    if (!this.active) return [];
    const from = this.t;
    const t = (this.t = Math.min(A.sec, from + dt));
    const now = (at: number): boolean => at > from && at <= t;
    const out: ActEvent[] = [
      ...A.acts.flatMap(({ no, from: at }): ActEvent[] => (now(at) ? [{ t: 'act', no }] : [])),
      ...A.lights.flatMap((at, i): ActEvent[] => (now(at) ? [{ t: 'light', i }] : [])),
      ...Array.from({ length: A.count.n }, (_, i) => i).flatMap((i): ActEvent[] => (now(A.count.from + i * A.count.step) ? [{ t: 'count', n: A.count.n - i }] : [])),
      ...(now(A.boat.hit) ? [{ t: 'boat' } as const] : []),
      ...(now(A.fall) ? [{ t: 'fall' } as const] : []),
    ];
    // 사격이 먼저다: 휘청인 뒤에 열리는 창이 짧아진다
    for (const blocked of this.duck.step(t)) {
      this.qte.hurt(this.duck.take(DUCK.damage), !blocked);
      out.push({ t: 'shot', blocked });
    }
    for (const e of this.qte.step(t)) out.push({ t: e });
    // 느린 배는 더 자주 맞는다
    if (this.qte.active && (this.leakT -= t - from) <= 0) {
      this.leakT = A.leak.every * this.qte.speed;
      this.qte.hurt(this.duck.take(A.leak.damage), false);
      out.push({ t: 'leak', blocked: this.duck.down });
    }
    if (now(A.ramp)) out.push({ t: 'ramp' });
    // 속도 배율은 2막부터 듣고, 닿기 전에 잦아들어 늘 같은 때에 닿는다
    const pace = lerp(1, this.qte.speed, smooth(QTE.from, QTE.from + 3, t) * (1 - smooth(72, 82, t)));
    const left = TOUCH - from;
    this.away = left <= t - from ? 0 : Math.max(0, this.away * (1 - ((t - from) / left) * pace));
    if (t >= A.sec) {
      out.push({ t: 'end' });
      this.active = false;
    }
    return out;
  }
  pump(): Press | null {
    return this.active ? this.qte.press() : null;
  }
  /** 대본을 그 초로 옮긴다. 건너뛴 사이의 사건은 이미 벌어진 것으로 친다. */
  seek(t: number): boolean {
    if (!this.active || !(t >= 0 && t <= A.sec)) return false;
    this.t = t;
    this.away = nominal(t);
    this.leakT = A.leak.every;
    this.duck.seek(t);
    this.qte.seek(t);
    return true;
  }
  skip(): void {
    this.active = false;
  }

  /* ---------- 화면이 읽는 것 ---------- */
  /** 첫 파도(core/firstwave)의 시계. 왼쪽 배가 맞고 한 명이 쓰러진 데서 멈췄다가 램프와 함께 다시 흐른다. */
  get wave(): number {
    const { hit } = A.boat;
    return Math.max(this.landed, this.t < hit ? (this.t / hit) * 0.9 : lerp(0.91, 1.51, Math.min(1, (this.t - hit) / (A.fall - hit))));
  }
  /** 배마다 해변까지 남은 거리. 오른쪽 배는 조금 앞서 나란히 간다. */
  off(i: number): number {
    if (!this.active) return 0;
    if (i === 1) return this.t >= A.boat.relay ? 0 : (this.t >= A.boat.hit ? LEFT + A.boat.lead : this.away) * this.stretch - A.boat.lead;
    return i ? this.gap * 0.93 : this.gap;
  }
  /** 화면에서 해변까지 남은 거리 */
  get gap(): number {
    return this.away * this.stretch;
  }
  /** 바다에서 맞은 왼쪽 배. 맞기 전이거나 해변의 배로 넘어간 뒤에는 null. */
  get sinking(): Wreck | null {
    const { hit, sunk, relay } = A.boat;
    if (!this.active || this.t < hit || this.t >= relay) return null;
    const k = smooth(hit + 0.8, sunk, this.t);
    return { k, drop: 3.8 * k, roll: -(0.08 + 0.55 * k), pitch: 0.24 * k, ramp: 0 };
  }
  /** 카메라가 맞은 배를 돌아보는 정도 0..1 */
  get glance(): number {
    return smooth(6.5, 8.2, this.t) * (1 - smooth(17, 20.5, this.t));
  }
  /** 옆 모래밭을 돌아보는 정도: 왼쪽 -1 .. 오른쪽 1. 움직임 줄이기에서는 돌아보지 않는다. */
  get aside(): number {
    return this.calm ? 0 : A.aside.reduce((k, [from, to, side]) => k + side * smooth(from, from + 1.2, this.t) * (1 - smooth(to - 1.2, to, this.t)), 0);
  }
  /** 돌파하며 저절로 비틀거리는 뱃머리. 조타가 아니라 연출이다. */
  get weave(): { z: number; yaw: number; roll: number } {
    const { t } = this;
    const k = this.calm ? 0 : smooth(QTE.from, 32, t) * (1 - smooth(78, 84, t));
    return { z: k * (1.5 * Math.sin(t * 0.7) + 0.6 * Math.sin(t * 1.3 + 1)), yaw: -k * 0.1 * Math.cos(t * 0.7), roll: k * 0.055 * Math.sin(t * 1.1) };
  }
  /** i번째 탐조등이 비추는 곳이 우리 배에서 비켜 선 거리. 사격 구간에는 셋이 배에 달라붙는다. 켜질 때는 빛이 잘 보이게 해의 반대쪽(+z)에서 들어온다. */
  beam(i: number): { x: number; z: number } {
    const wide = 1 - 0.94 * this.duck.lock;
    return { x: 22 * Math.sin(this.t * 0.5 + i * 1.7) * wide, z: -62 * Math.sin(this.t * (0.42 + i * 0.09) + i * 2.1) * wide };
  }
  /** 동트기 전의 밝기. 해변에 닿을 무렵 고른 하늘로 돌아온다. */
  get dawn(): number {
    return lerp(A.dark, 1, smooth(62, 88, this.t));
  }
  /** 거리 안개의 배율. 먼바다에서도 해안의 불과 연기가 보이다가, 다가가며 원래대로 짙어진다. */
  get haze(): number {
    return lerp(A.haze, 1, smooth(45, 85, this.t));
  }
  /** 물에 떠 있는 높이. 닿으면 0. */
  get lift(): number {
    return 0.42 * smooth(0, 12, this.away);
  }
  /** base는 기존 상륙 연출의 구도(배를 따라 옮긴 것). 2·3막에는 조타실 위로 다가섰다가 램프 앞에서 되돌아온다. low 0..1은 숙인 정도. */
  shot(base: Shot, low: number): Shot {
    const { t } = this;
    const near = smooth(18, 27, t) * (1 - smooth(82, A.ramp, t));
    const wide = smooth(0, 5, t) * (1 - smooth(8, 16, t));
    const c = base.x + 9.5;
    const at = (from: number, close: number, down: number): number => lerp(lerp(from, close, near), down, low);
    const [y, z] = [base.y - 6.2, base.z - 4.4];
    return {
      x: at(base.x - wide * 4, c - 4.8, c - 2.5), y: at(base.y - wide * 1.4, y + 4.5, y + 1.5), z: at(base.z + wide * 2.6, z + 0.7, z + 0.2),
      lx: at(base.lx, base.lx, c + 4), ly: at(base.ly, y + 1.4, y + 1.75), lz: at(base.lz, base.lz, z),
    };
  }

  state() {
    const { qte: q, duck: d } = this;
    return {
      active: this.active, t: this.t, act: this.act, label: this.label, countdown: this.countdown,
      qte: { active: this.active && q.active, output: q.output, speed: q.speed, beats: q.beats, hits: q.hits, misses: q.misses, window: this.active && q.window, prompt: this.active ? q.prompt : '' },
      duck: { down: d.down, warn: this.active && d.warn, hits: d.hits, blocked: d.blocked },
      searchlights: { on: this.lights > 0, count: this.lights },
    };
  }
}
