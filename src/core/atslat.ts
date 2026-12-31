import { AntitankMission, armorZone, forwardOf, localOf, turnTo, VEHICLES, type Vehicle, type Wave } from './antitank';
import type { DroneSpot } from './atdrone';
import { fireOf, HEAVY, scorch, stageOf } from './atescale';
import { DRONE } from './atdrone';
import type { Shooter } from './counterdrone';
import { CROSS_AT, roadAt, type Branch } from './crossmap';
import { blastAt, type Blast } from './explosion';
import { clamp, wrapAngle, yawTo, type Vec3 } from './math';
import { chestOf } from './pillbox';
import type { Impact, Sim } from './sim';
import { blocked, rayWorld, type Solid } from './solids';
import { scatter } from './weapons';

/**
 * 제10막의 새 흐름. 전차가 두른 살창(슬랫아머)이 드론·로켓·소이탄의 피해를 반으로 줄이고, 같은 면을 거듭 맞히면 뜯겨 나간다.
 * 마지막에는 로켓과 드론이 떨어져 소이탄만 들고 엔진룸까지 숨어 들어간다.
 * 기본 규칙(core/antitank, core/atescale)은 그대로 두고 여기서만 덧댄다.
 */
export type SlatPart = 'top' | 'left' | 'right' | 'rear';
export const SLAT_PARTS: readonly SlatPart[] = ['top', 'left', 'right', 'rear'];
export const isSlatPart = (x: unknown): x is SlatPart => SLAT_PARTS.includes(x as SlatPart);
export const PART_TEXT: Record<SlatPart, string> = { top: '상단', left: '좌측', right: '우측', rear: '후면' };
export type SlatState = 'intact' | 'crack' | 'torn' | 'bare';
export const SLAT_STATES: readonly SlatState[] = ['intact', 'crack', 'torn', 'bare'];
export const isSlatState = (x: unknown): x is SlatState => SLAT_STATES.includes(x as SlatState);
export const SLAT_TEXT: Record<SlatState, string> = { intact: '온전', crack: '균열', torn: '이탈', bare: '노출' };
export type SlatCause = 'rocket' | 'drone' | 'fire';
export const SLAT = {
  /** 살창이 남기는 피해의 몫 */
  cut: 0.5,
  /** 정면에는 살창이 없는 대신 두꺼운 앞판이 드론을 받아 낸다 */
  glacis: 0.5,
  hp: 100,
  /** 이 아래로 깎이면 균열, 이탈 */
  crack: 75,
  torn: 40,
  /** 한 번 맞을 때마다 그 면이 닳는 양과, 불길 속에서 온 면이 초마다 닳는 양 */
  wear: { rocket: 45, drone: 60, fire: 35 } satisfies Record<SlatCause, number>,
  burn: 5,
} as const;
export const slatState = (hp: number): SlatState => (hp <= 0 ? 'bare' : hp <= SLAT.torn ? 'torn' : hp <= SLAT.crack ? 'crack' : 'intact');
const HP_OF: Record<SlatState, number> = { intact: SLAT.hp, crack: SLAT.crack, torn: SLAT.torn, bare: 0 };

/** 살창 한 면은 세 쪽이다. 쪽마다 기운 각과 처진 높이. null이면 떨어져 나갔다. */
export const SEGMENTS = 3;
export type SlatLook = readonly ({ tilt: number; sag: number } | null)[];
const LOOKS: Record<SlatState, SlatLook> = {
  intact: [{ tilt: 0, sag: 0 }, { tilt: 0, sag: 0 }, { tilt: 0, sag: 0 }],
  crack: [{ tilt: 0.05, sag: 0 }, { tilt: 0.3, sag: 0.05 }, { tilt: -0.08, sag: 0 }],
  torn: [{ tilt: 0.34, sag: 0.06 }, null, { tilt: 0.95, sag: 0.26 }],
  bare: [null, null, null],
};
export const slatLook = (s: SlatState): SlatLook => LOOKS[s];

/** 맞은 곳을 덮고 있는 면. 정면에는 살창이 없다. */
export function partOf(v: Vehicle, spot: DroneSpot, at: { x: number; z: number }): SlatPart | null {
  if (spot === 'front') return null;
  return spot === 'side' ? (localOf(v, at).x > 0 ? 'right' : 'left') : spot;
}
/** 전차 한 대가 두른 살창 네 면 */
export class SlatArmor {
  readonly hp: Record<SlatPart, number> = { top: SLAT.hp, left: SLAT.hp, right: SLAT.hp, rear: SLAT.hp };

  state(part: SlatPart): SlatState {
    return slatState(this.hp[part]);
  }
  /** 그 면에 맞은 것이 남기는 피해의 몫 */
  cut(part: SlatPart): number {
    return this.hp[part] > 0 ? SLAT.cut : 1;
  }
  /** 그 면을 깎는다. 단계가 바뀌었으면 새 단계를 돌려준다. */
  wear(part: SlatPart, n: number): SlatState | null {
    const was = this.state(part);
    this.hp[part] = Math.max(0, this.hp[part] - n);
    const now = this.state(part);
    return now === was ? null : now;
  }
  set(part: SlatPart, state: SlatState): void {
    this.hp[part] = HP_OF[state];
  }
}

/* ---------- 국면 ---------- */
export interface SlatStage {
  no: 1 | 2 | 3 | 4;
  label: string;
  tactic: string;
  alert: string;
}
export const SLAT_STAGES: readonly SlatStage[] = [
  { no: 1, label: '1단계 · 드론', tactic: '드론으로 처리하세요', alert: '' },
  { no: 2, label: '2단계 · 슬랫아머', tactic: '살창이 피해를 반으로 줄입니다. 같은 면을 거듭 맞혀 뜯어내세요', alert: '슬랫아머 전차 · 피해 반감' },
  { no: 3, label: '3단계 · 중장갑', tactic: '살창 뒤에 반응장갑이 있습니다. 지뢰로 세우고 노출된 면을 치세요', alert: '중장갑 전차 · 슬랫아머와 반응장갑' },
  { no: 4, label: '최종 · 소이탄 은밀 접근', tactic: '앉아서 시야를 피해 뒤로 돌고, 엔진룸에 소이탄을 붙이세요', alert: '로켓·드론 소진 · 소이탄만 남았다' },
];
export const slatStageOf = (n: number): SlatStage => SLAT_STAGES[clamp(Math.floor(n) || 1, 1, SLAT_STAGES.length) - 1]!;
export const SLAT_WAVES: readonly Wave[] = [
  [['car', 'north', 0], ['car', 'south', 3.2]],
  [['tank', 'south', 0], ['car', 'north', 3]],
  [['tank', 'north', 0]],
  [['tank', 'south', 0], ['tank', 'north', 3]],
];

/* ---------- 은밀 접근 ---------- */
export const STEALTH = {
  /** 보이는 거리와 시야 원뿔의 절반(도) */
  tank: { range: 40, cone: 30 },
  /** 포탑이 앞쪽을 훑는 폭(라디안)과 박자 */
  sweep: 1.25,
  beat: 0.36,
  sentry: { range: 27, cone: 50 },
  /** 앉으면, 그늘에 있으면, 뛰면 달라지는 거리 */
  crouch: 0.6,
  shade: 0.75,
  run: 1.3,
  /** 등 뒤에서 뛰면 이 안에서는 소리로 안다 */
  hear: 8,
  /** 게이지가 차는 빠르기(멀 때, 코앞)와 비는 빠르기 */
  rise: [0.45, 2.4],
  fall: 0.28,
  /** 들킨 뒤 이만큼 시야를 끊으면 놓친다 */
  lose: 2.6,
  /** 놓친 뒤에 남는 의심 */
  doubt: 0.35,
} as const;
/** 저무는 해가 있는 쪽. 이쪽이 막혀 있으면 그늘이다. */
const SUN = { x: 0.637, y: 0.277, z: -0.719 } as const;
export const inShade = (p: Vec3, solids: readonly Solid[]): boolean => !!rayWorld(p, SUN, 30, solids);

export interface Watcher extends Vec3 {
  yaw: number;
  kind: 'tank' | 'sentry';
}
export interface Prowler {
  crouch: boolean;
  speed: number;
  shade: boolean;
}
/** 한 쌍의 눈이 그를 얼마나 또렷이 보는지 0..1. veil: 연막과 섬광의 배율. 담에 막혔는지는 부르는 쪽이 본다. */
export function noticeOf(w: Watcher, at: Vec3, p: Prowler, veil = 1): number {
  const far = Math.hypot(at.x - w.x, at.z - w.z);
  if (p.speed > 5.5 && far < STEALTH.hear) return 0.5;
  const { range, cone } = STEALTH[w.kind];
  const reach = range * (p.crouch ? STEALTH.crouch : 1) * (p.shade ? STEALTH.shade : 1) * (p.speed > 5.5 ? STEALTH.run : 1) * veil;
  if (far >= reach) return 0;
  if (far > 0.5 && Math.abs(wrapAngle(yawTo(at.x - w.x, at.z - w.z) - w.yaw)) > (cone * Math.PI) / 180) return 0;
  return Math.max(0.15, 1 - far / reach);
}
/** 발각 게이지. 다 차면 들키고, 얼마간 시야를 끊으면 놓친다. */
export class Stealth {
  level = 0;
  spotted = false;
  times = 0;
  private awayT = 0;

  /** k: 가장 또렷이 본 눈 */
  step(dt: number, k: number): 'spot' | 'lost' | null {
    if (this.spotted) {
      this.awayT = k > 0 ? 0 : this.awayT + dt;
      if (this.awayT < STEALTH.lose) return null;
      [this.spotted, this.level] = [false, STEALTH.doubt];
      return 'lost';
    }
    const [lo, hi] = STEALTH.rise;
    this.level = clamp(this.level + (k > 0 ? lo + (hi - lo) * k : -STEALTH.fall) * dt, 0, 1);
    return this.level >= 1 ? this.alarm() : null;
  }
  alarm(): 'spot' {
    [this.spotted, this.level, this.awayT] = [true, 1, 0];
    this.times++;
    return 'spot';
  }
}

/* ---------- 엔진룸 ---------- */
export const ENGINE = {
  /** 소이탄이 엔진룸에 맞으면 오르는 열. 살창이 남아 있으면 반만 든다. */
  heat: 1,
  /** 부착: 엔진룸까지의 거리와 누르고 있을 시간 */
  reach: 2.6,
  hold: 1.8,
  /** 불이 붙고 나서 엔진이 멎을 때까지, 유폭할 때까지(초) */
  stop: 3.2,
  blast: 5.4,
  splash: { radius: 7.5, damage: 95, core: 1.5 } as Blast,
} as const;
export const FINALE = {
  flasks: 5,
  smoke: 3,
  flash: 2,
  /** 전차들이 방어선을 넘기까지(초) */
  sec: 180,
  /** 병이 떨어진 뒤 마지막 불을 지켜보는 시간 */
  dry: 3.5,
  /** 이 거리에서 나타나 이 자리(교차로에서 남은 길)에 눌러앉는다 */
  from: 86,
  post: { south: -10, north: 24 } satisfies Record<Branch, number>,
  /** 엔진룸이 아닌 곳의 불은 두꺼운 차체가 견딘다 */
  hull: 0.25,
} as const;
/** 들킨 뒤의 사격: 전차 공축 기관총과 호위의 소총. 플레이어에게는 전장의 0.42배가 또 걸린다. */
export const HUNT = {
  coax: { gap: 0.13, burst: 7, rest: 2.6, damage: 9, spread: 2.6, near: 30 },
  rifle: { rate: 1.1, damage: 7, spread: 3.6, range: 30 },
} as const;
/** 호위가 차 곁을 오가는 길: 옆으로 비켜 선 폭, 앞끝과 뒤끝, 한 바퀴의 시간과 어긋난 박자 */
const BEATS = [{ side: -4.6, z: [-5, 4.5], sec: 17, off: 0 }, { side: 4.6, z: [-5, 4.5], sec: 17, off: 0.12 }, { side: 0.6, z: [-8.5, -8.5], sec: 11, off: 0.5 }] as const;
/** 박자 t에 그 호위가 서 있는 자리와 보는 쪽(차 기준). 앞끝과 뒤끝에서 잠시 멈춰 선다. */
export function beatAt(i: number, t: number): { x: number; z: number; back: boolean } {
  const b = BEATS[i % BEATS.length]!;
  const k = (((t / b.sec + b.off) % 1) + 1) % 1;
  const [a, z] = b.z;
  // 앞으로 0.42, 멈춤 0.08, 뒤로 0.42, 멈춤 0.08
  const go = k < 0.42 ? k / 0.42 : k < 0.5 ? 1 : k < 0.92 ? 1 - (k - 0.5) / 0.42 : 0;
  return { x: b.side, z: z + (a - z) * go, back: k >= 0.5 };
}
/** 엔진 덱의 한가운데 */
export function engineOf(v: Vehicle): Vec3 {
  const { l, h } = VEHICLES[v.kind];
  const f = forwardOf(v.heading);
  return { x: v.x - f.x * l * 0.82, y: h, z: v.z - f.z * l * 0.82 };
}
/** 차체의 뒤 삼분의 일, 위나 뒤에 맞았는지 */
export function onEngine(v: Vehicle, at: Vec3): boolean {
  const { w, l } = VEHICLES[v.kind];
  const { x, z } = localOf(v, at);
  return z > l * 0.3 && at.y > 0.7 && (Math.abs(x) < w - 0.12 || z > l - 0.1);
}

export type EngineState = 'ok' | 'fire' | 'stop' | 'dead';
export const ENGINE_TEXT: Record<EngineState, string> = { ok: '가동', fire: '화재', stop: '정지', dead: '유폭' };
export interface Engine {
  heat: number;
  state: EngineState;
  t: number;
}
export type SlatFail = '' | 'down' | 'dry' | 'late';
export const FAIL_TEXT: Record<SlatFail, string> = {
  '': '',
  down: '은밀 접근 중에 쓰러졌습니다. 앉아서 엄폐물을 따라 시야 밖으로 움직이세요.',
  dry: '소이탄을 모두 썼습니다. 살창이 남은 엔진룸은 두 병, 뒤에서 부착하면 한 병이면 됩니다.',
  late: '시간이 다 되어 전차가 방어선을 넘었습니다. 호위가 앞을 볼 때 곧바로 뒤로 도세요.',
};
export type SlatEvent =
  | { t: 'dull'; v: Vehicle; part: SlatPart; at: Vec3; by: SlatCause }
  | { t: 'slat'; v: Vehicle; part: SlatPart; state: SlatState; at: Vec3 }
  | { t: 'finale' }
  | { t: 'spot' | 'lost' }
  | { t: 'rifle'; by: Shooter; impact: Impact }
  | { t: 'coax'; v: Vehicle; impact: Impact }
  | { t: 'engine'; ev: 'hit' | 'attach' | 'fire' | 'stop' | 'blast'; v: Vehicle; at: Vec3 }
  | { t: 'out'; why: SlatFail };

/** 슬랫아머와 소이탄 최종전을 얹은 제10막 */
export class SlatMission extends AntitankMission {
  override readonly waves: readonly Wave[] = SLAT_WAVES;
  readonly slats = new Map<number, SlatArmor>();
  readonly engines = new Map<number, Engine>();
  readonly stealth = new Stealth();
  readonly news: SlatEvent[] = [];
  act: SlatStage['no'] = 1;
  why: SlatFail = '';
  /** 남은 소이탄. 보급이 닿지 않으므로 전장의 수를 여기에 맞춘다. */
  flasks = 0;
  attached = 0;
  /** 부착 키를 누르고 있는지. 화면 쪽이 채운다. */
  holding = false;
  holdT = 0;
  finaleT = 0;
  shaded = false;
  /** 지금 가장 또렷이 본 눈 0..1 */
  seen = 0;
  private dryT = 0;
  private readonly aim = new Map<number, { t: number; burst: number }>();

  get finale(): boolean {
    return this.act === 4;
  }
  get timeLeft(): number {
    return Math.max(0, FINALE.sec - this.finaleT);
  }
  slat(v: Vehicle): SlatArmor | null {
    return this.slats.get(v.id) ?? null;
  }
  engine(v: Vehicle): Engine {
    let e = this.engines.get(v.id);
    if (!e) this.engines.set(v.id, (e = { heat: 0, state: 'ok', t: 0 }));
    return e;
  }

  /* ---------- 파도와 장갑 ---------- */
  /** 파도마다 국면이 오른다. 재밍은 어느 국면에도 없다. */
  override escalate(n: number): void {
    const { no, label } = slatStageOf(n);
    this.act = no;
    this.stage = stageOf(no).no;
    this.drone.jam = 0;
    this.events.push({ t: 'stage', n: this.stage, label });
    if (no === 4) this.empty();
  }
  /** 로켓도 드론도 떨어졌다. 소이탄과 몸을 숨길 것만 남는다. */
  private empty(): void {
    this.recall();
    this.drone.count = 0;
    Object.assign(this.launcher, { left: 0, loaded: false, reloadT: 0 });
    this.mines.left = 0;
    this.spareT = 0;
    this.flasks = FINALE.flasks;
    this.stock = true;
    this.finaleT = 0;
    this.news.push({ t: 'finale' });
  }
  /** 전장의 투척무기를 아직 채우지 않았다 */
  private stock = false;
  protected override plate(v: Vehicle): void {
    const tank = v.kind === 'tank';
    const heavy = tank && (this.act === 3 || (this.act === 4 && v.branch === 'north'));
    Object.assign(v, { heavy, era: heavy ? 1 : 0 });
    if (tank && this.act > 1 && !this.slats.has(v.id)) this.slats.set(v.id, new SlatArmor());
  }
  protected override send(kind: Vehicle['kind'], branch: Branch): void {
    super.send(kind, branch);
    if (!this.finale) return;
    // 먼 길을 기다리지 않게 가까이서 나타나고, 멈춰 쏘지 않고 제자리까지 곧장 온다
    const v = this.vehicles.at(-1)!;
    v.s = CROSS_AT - FINALE.from;
    v.halt = 9;
    const at = roadAt(branch, v.s);
    Object.assign(v, { x: at.x, z: at.z, heading: yawTo(at.dx, at.dz), turretYaw: yawTo(at.dx, at.dz) });
  }
  protected override supply(dt: number): void {
    if (!this.finale) super.supply(dt);
  }
  protected override warhead(v: Vehicle): number {
    return DRONE.damage * (1 - HEAVY.absorb * v.era);
  }
  /** 살창에 걸린 것은 반만 들어가고, 그 면이 닳는다 */
  protected override shield(v: Vehicle, spot: DroneSpot, at: Vec3, by: SlatCause): number {
    const slat = this.slat(v);
    if (by === 'fire' && this.finale && onEngine(v, at)) this.scorch(v, slat?.cut(partOf(v, spot, at) ?? 'rear') ?? 1, at);
    const hull = by === 'fire' && this.finale ? FINALE.hull : 1;
    if (!slat) return hull;
    const part = partOf(v, spot, at);
    if (!part) return hull * (by === 'drone' ? SLAT.glacis : 1);
    const cut = slat.cut(part);
    if (cut < 1) this.news.push({ t: 'dull', v, part, at, by });
    this.chip(v, part, SLAT.wear[by], at);
    return cut * hull;
  }
  /** 그 면을 깎고, 단계가 바뀌었으면 알린다 */
  chip(v: Vehicle, part: SlatPart, n: number, at: Vec3 = engineOf(v)): SlatState | null {
    const state = this.slat(v)?.wear(part, n) ?? null;
    if (state) this.news.push({ t: 'slat', v, part, state, at });
    return state;
  }
  protected override scald(sim: Sim, v: Vehicle, dt: number): void {
    const burn = sim.fire.burn(v, dt, VEHICLES[v.kind].w);
    if (burn <= 0) return;
    this.strip(v, 'fire', scorch(v, dt));
    const slat = this.slat(v);
    // 불은 살창을 달구며 새어 들어간다. 온 면이 조금씩 약해진다.
    const cut = slat ? (slat.cut('top') + slat.cut('rear')) / 2 : 1;
    if (slat) for (const part of SLAT_PARTS) this.chip(v, part, SLAT.burn * dt);
    this.hurt(sim, v, fireOf(v, burn) * cut * (this.finale ? FINALE.hull : 1), 'fire');
  }

  /* ---------- 최종전 ---------- */
  override step(sim: Sim, dt: number): void {
    super.step(sim, dt);
    if (!this.finale || this.over) return;
    if (this.stock) {
      this.stock = false;
      sim.throwable = 'incendiary';
      [sim.incendiaryCount, sim.smokeCount, sim.flashCount] = [this.flasks, FINALE.smoke, FINALE.flash];
    }
    // 기지 곁에 서 있어도 병은 늘지 않는다
    this.flasks = sim.incendiaryCount = Math.min(this.flasks, sim.incendiaryCount);
    this.finaleT += dt;
    this.sneak(sim, dt);
    this.fix(sim, dt);
    for (const v of this.alive) this.smolder(sim, v, dt);
    const hot = sim.fire.cans.length > 0 || this.alive.some((v) => this.engine(v).state !== 'ok');
    this.dryT = this.flasks || hot ? 0 : this.dryT + dt;
    if (this.over || !this.alive.length) return;
    if (this.dryT > FINALE.dry) this.lose(sim, 'dry');
    else if (this.finaleT >= FINALE.sec) this.lose(sim, 'late');
  }
  /** 쓰러지면 전장이 그 자리에서 멎으므로 까닭을 여기서 적는다 */
  override judge(sim: Sim): ReturnType<AntitankMission['judge']> {
    if (this.finale && !sim.player.alive && !this.why) [this.why, this.hp] = ['down', 0];
    return super.judge(sim);
  }
  private lose(sim: Sim, why: SlatFail): void {
    this.why = why;
    this.news.push({ t: 'out', why });
    if (this.failed) return;
    this.failed = true;
    this.hp = Math.ceil(sim.player.hp);
    this.events.push({ t: 'fail' });
  }
  /** 눈이 살아 있는 것들: 전차의 조준수와 걸어 다니는 호위 */
  watchers(): Watcher[] {
    const eyes: Watcher[] = this.alive.filter((v) => !['stop', 'dead'].includes(this.engine(v).state)).map((v) => ({ x: v.x, y: VEHICLES[v.kind].h + 0.45, z: v.z, yaw: v.turretYaw, kind: 'tank' }));
    for (const s of this.sentries) eyes.push({ x: s.x, y: s.y, z: s.z, yaw: s.yaw, kind: 'sentry' });
    return eyes;
  }
  get sentries(): Shooter[] {
    return this.guard?.shooters.filter((s) => s.kind === 'rifle' && s.alive) ?? [];
  }
  private sneak(sim: Sim, dt: number): void {
    const p = sim.player;
    const hard = sim.solids.filter((s) => s.y1 < 39);
    const chest = chestOf(p);
    this.shaded = inShade(chest, hard);
    const look: Prowler = { crouch: p.crouch, speed: Math.hypot(p.vx, p.vz), shade: this.shaded };
    this.seen = 0;
    if (!sim.frozen) for (const w of this.watchers()) {
      const k = noticeOf(w, chest, look, sim.smoke.sight(w, chest) * sim.flash.sightMult(w));
      if (k > this.seen && !blocked(w, chest, hard)) this.seen = k;
    }
    const e = this.stealth.step(dt, this.seen);
    if (e) this.news.push({ t: e });
  }
  /** 드론이 없으니 호위는 차 곁을 돌며 망을 본다. 들키면 멈춰 서서 쏜다. */
  protected override resist(sim: Sim, dt: number): void {
    super.resist(sim, dt);
    const g = this.guard;
    if (!g || !this.finale) return;
    const p = sim.player;
    const hard = sim.solids.filter((s) => s.y1 < 39);
    for (const s of this.sentries) {
      if (sim.fire.dpsAt({ x: s.x, y: 0, z: s.z })) {
        // 불길은 곁에 선 호위도 쓰러뜨린다
        [s.alive, s.firing, s.diedAt] = [false, false, g.time];
        continue;
      }
      const b = beatAt(s.id % 4, this.finaleT + s.of.id * 5);
      const [c, n] = [Math.cos(s.of.heading), Math.sin(s.of.heading)];
      Object.assign(s, { x: s.of.x + b.x * c + b.z * n, z: s.of.z - b.x * n + b.z * c });
      const chase = this.stealth.spotted && !blocked(s, chestOf(p), hard);
      const want = chase ? yawTo(p.x - s.x, p.z - s.z) : wrapAngle(s.of.heading + (b.back ? Math.PI : 0));
      s.yaw = turnTo(s.yaw, want, 2.6 * dt);
      s.firing = false;
      if (chase) this.rifle(sim, s, dt);
    }
  }
  private rifle(sim: Sim, s: Shooter, dt: number): void {
    const g = HUNT.rifle;
    const at = chestOf(sim.player);
    const far = Math.hypot(at.x - s.x, at.z - s.z);
    const st = this.aim.get(1000 + s.id) ?? { t: 1 + sim.rng() * 0.8, burst: 0 };
    this.aim.set(1000 + s.id, st);
    if (far > g.range || Math.abs(wrapAngle(yawTo(at.x - s.x, at.z - s.z) - s.yaw)) > 0.2) return;
    s.firing = true;
    if ((st.t -= dt) > 0) return;
    st.t = (0.7 + sim.rng() * 0.6) / g.rate;
    const d = scatter(unit(s, at), g.spread / Math.max(0.25, sim.smoke.aim(s, at) * sim.flash.aimMult(s)), sim.rng);
    const hit = sim.cast(s, d, 'enemy', g.range * 1.4);
    this.news.push({ t: 'rifle', by: s, impact: hit.impact });
    if (hit.victim) sim.damage(hit.victim, g.damage, foeOf(sim), false, 'pillbox', s);
  }
  protected override drive(v: Vehicle, dt: number): void {
    if (this.finale && (this.engine(v).state !== 'ok' || v.s >= CROSS_AT - FINALE.post[v.branch])) return void (v.speed = 0);
    super.drive(v, dt);
  }
  /** 숨어 있는 동안 포탑은 앞쪽을 훑기만 하고, 들키면 기관총부터 돌아온다 */
  protected override shoot(sim: Sim, v: Vehicle, dt: number): void {
    if (!this.finale) return super.shoot(sim, v, dt);
    const { state } = this.engine(v);
    v.sees = false;
    if (state === 'stop' || state === 'dead') return;
    const slew = VEHICLES[v.kind].slew;
    if (!this.stealth.spotted) {
      v.turretYaw = turnTo(v.turretYaw, v.heading + Math.sin(this.finaleT * STEALTH.beat + v.id) * STEALTH.sweep, slew * dt);
      return;
    }
    const at = chestOf(sim.player);
    if (Math.hypot(at.x - v.x, at.z - v.z) > HUNT.coax.near) return super.shoot(sim, v, dt);
    const from = { x: v.x, y: VEHICLES[v.kind].h + 0.45, z: v.z };
    v.sees = !blocked(from, sim.eye(sim.player), sim.solids.filter((s) => s.y1 < 39));
    const want = yawTo(at.x - v.x, at.z - v.z);
    if (v.sees) v.turretYaw = turnTo(v.turretYaw, want, slew * dt);
    const g = HUNT.coax;
    const st = this.aim.get(v.id) ?? { t: 1, burst: g.burst };
    this.aim.set(v.id, st);
    if ((st.t -= dt) > 0 || !v.sees || Math.abs(wrapAngle(want - v.turretYaw)) > 0.09) return;
    if (--st.burst > 0) st.t = g.gap;
    else [st.t, st.burst] = [g.rest * (0.8 + sim.rng() * 0.5), g.burst];
    v.firedAt = -99;
    const f = forwardOf(v.turretYaw);
    const muzzle = { x: v.x + f.x * 1.7, y: from.y, z: v.z + f.z * 1.7 };
    const hit = sim.cast(muzzle, scatter(unit(muzzle, at), g.spread / Math.max(0.25, sim.smoke.aim(from, at) * sim.flash.aimMult(from)), sim.rng), 'enemy', 60);
    this.news.push({ t: 'coax', v, impact: hit.impact });
    if (hit.victim) sim.damage(hit.victim, g.damage, foeOf(sim), false, 'pillbox', from);
  }

  /** 지금 손이 닿는 엔진룸 */
  reach(sim: Sim): Vehicle | null {
    const p = sim.player;
    if (!this.finale || this.over || !p.alive) return null;
    return this.alive.find((v) => {
      const e = engineOf(v);
      return this.engine(v).state === 'ok' && Math.hypot(p.x - e.x, p.z - e.z) < ENGINE.reach && armorZone({ x: v.x - p.x, z: v.z - p.z }, forwardOf(v.heading)) === 'rear';
    }) ?? null;
  }
  /** 가장 가까운 엔진룸까지의 거리 */
  engineGap(sim: Sim): { v: Vehicle; range: number } | null {
    let best: { v: Vehicle; range: number } | null = null;
    for (const v of this.alive) {
      if (this.engine(v).state !== 'ok') continue;
      const e = engineOf(v);
      const range = Math.hypot(sim.player.x - e.x, sim.player.z - e.z);
      if (!best || range < best.range) best = { v, range };
    }
    return best;
  }
  /** 부착: 손이 닿는 동안 누르고 있어야 붙는다 */
  private fix(sim: Sim, dt: number): void {
    const v = this.holding && this.flasks > 0 ? this.reach(sim) : null;
    this.holdT = v ? this.holdT + dt : 0;
    if (v && this.holdT >= ENGINE.hold) this.attach(sim, v);
  }
  /** 살창 안쪽, 엔진룸 덮개에 바로 붙인다. 한 병이면 충분하다. */
  attach(sim: Sim, v: Vehicle | null = this.reach(sim)): boolean {
    if (!this.finale || this.over || !v?.alive || this.engine(v).state !== 'ok' || this.flasks <= 0) return false;
    this.flasks--;
    sim.incendiaryCount = Math.min(sim.incendiaryCount, this.flasks);
    this.holdT = 0;
    this.attached++;
    this.news.push({ t: 'engine', ev: 'attach', v, at: engineOf(v) });
    this.scorch(v, 1, engineOf(v), true);
    return true;
  }
  /** 엔진룸이 달아오른다. 다 달아오르면 불이 붙는다. */
  private scorch(v: Vehicle, k: number, at: Vec3, quiet = false): void {
    const e = this.engine(v);
    if (e.state !== 'ok') return;
    e.heat = Math.min(1, e.heat + ENGINE.heat * k);
    if (!quiet) this.news.push({ t: 'engine', ev: 'hit', v, at });
    if (e.heat < 1) return;
    Object.assign(e, { state: 'fire', t: 0 });
    this.news.push({ t: 'engine', ev: 'fire', v, at: engineOf(v) });
  }
  /** 화재 → 엔진 정지 → 유폭 */
  private smolder(sim: Sim, v: Vehicle, dt: number): void {
    const e = this.engine(v);
    if (e.state === 'ok' || e.state === 'dead') return;
    e.t += dt;
    v.burnT = Math.max(v.burnT, 0.2);
    if (e.state === 'fire' && e.t >= ENGINE.stop) {
      e.state = 'stop';
      this.news.push({ t: 'engine', ev: 'stop', v, at: engineOf(v) });
    }
    if (e.t < ENGINE.blast) return;
    e.state = 'dead';
    const at = engineOf(v);
    this.news.push({ t: 'engine', ev: 'blast', v, at });
    this.hurt(sim, v, v.hp, 'fire');
    const own = blastAt(at, sim.player, sim.solids, ENGINE.splash);
    if (own > 0) sim.damage(sim.player, own, sim.player, false, 'grenade', at);
  }

  /* ---------- 자동 검증용 ---------- */
  /** 앞 파도를 모두 넘기고 최종전을 바로 연다 */
  skip(sim: Sim): boolean {
    this.setup(sim);
    if (this.over || this.finale) return this.finale;
    const before = this.waves.slice(0, -1).reduce((n, w) => n + w.length, 0);
    this.kill(sim, before - this.killed);
    this.rouse(sim);
    return this.finale;
  }
  /** 그 면을 한 번 때린다: 깎인 체력과 그 면의 단계 */
  pound(sim: Sim, v: Vehicle, part: SlatPart, by: 'drone' | 'rocket'): { id: number; damage: number; state: SlatState; hp: number } | null {
    const slat = this.slat(v);
    if (!slat || !v.alive || this.over) return null;
    const { w, l, h } = VEHICLES[v.kind];
    const f = forwardOf(v.heading);
    const [side, back] = part === 'left' ? [-w, 0] : part === 'right' ? [w, 0] : part === 'rear' ? [0, l] : [0, 0];
    const at = { x: v.x - f.z * side - f.x * back, y: part === 'top' ? h + 0.7 : 1, z: v.z + f.x * side - f.z * back };
    const was = v.hp;
    if (by === 'rocket') this.strike(sim, v, part === 'rear' ? 'rear' : 'side', at);
    else {
      const spot = part === 'left' || part === 'right' ? 'side' : part;
      const damage = this.warhead(v) * this.shield(v, spot, at, 'drone');
      const killed = this.hurt(sim, v, damage, 'drone');
      this.events.push({ t: 'drone', ev: 'hit', at, v, spot, damage, killed });
      this.strip(v, 'drone');
    }
    return { id: v.id, damage: Math.round(was - v.hp), state: slat.state(part), hp: Math.ceil(v.hp) };
  }
  override force(n: number): void {
    this.act = slatStageOf(n).no;
    super.force(n);
  }
}
const unit = (a: Vec3, b: Vec3): Vec3 => {
  const [x, y, z] = [b.x - a.x, b.y - a.y, b.z - a.z];
  const l = Math.hypot(x, y, z) || 1;
  return { x: x / l, y: y / l, z: z / l };
};
/** 탄의 임자로 세울 적 하나. 장갑 대열에는 전장의 병사가 없다. */
const foeOf = (sim: Sim) => sim.soldiers.find((s) => s.brain && s.team === 'enemy')!;
