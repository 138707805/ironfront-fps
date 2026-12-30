import { densityAt, deckAt, CLOUD_LIGHT, scatter, type Deck } from '../render/clouds';
import { isleHeight, type Isle } from '../render/erosion';
import { flyCraft, type Airframe } from './dogfight';
import { angleOf, anglesTo, clockAt, dot, flyRound, gap, leadOf, sub, turnToward, unit, type Mover, type Round } from './flight';
import { clamp, dirFromAngles, lerp, mulberry32, smooth, wrapAngle, type Rng, type Vec3 } from './math';

/** 현대전 · 항모 출격. 규칙과 숫자만 있고 화면은 모른다. 뱃머리와 적은 -z 쪽이다. */
export const CARRIER_OP = 'special-op-carrier';
export const PHASES = ['launch', 'climb', 'cloud', 'intercept', 'sam', 'ace', 'return', 'ending'] as const;
export type ModernPhase = (typeof PHASES)[number];
export const PHASE_TEXT: Record<ModernPhase, string> = { launch: '사출', climb: '상승', cloud: '구름층', intercept: '요격', sam: '방공망', ace: '에이스', return: '귀환', ending: '착함' };

export const JET = {
  yawRate: 0.95,
  pitchRate: 0.85,
  climb: 1.1,
  /** 스로틀 0과 1에서의 속도, 부스트(애프터버너)가 더하는 속도(m/s) */
  slow: 140,
  fast: 235,
  boost: 95,
  /** 부스트를 다 쓰기까지, 다시 차기까지(초) */
  burn: 6,
  refill: 11,
  level: 1.4,
  hull: 100,
  /** 수면에서 이만큼은 띄운다 */
  floor: 16,
  roof: 3200,
} as const;
/** 기관포 */
export const CANNON = { ammo: 450, rate: 20, speed: 980, life: 1.1, spread: 0.0035, damage: 8, r: 11, range: 900, /** 한 발마다 오르는 열, 초당 식는 양, 다시 쏠 수 있는 열 */ heat: 0.017, cool: 0.34, resume: 0.35 } as const;
/** 공대공 미사일과 락온 */
export const AAM = { count: 6, cone: 0.24, range: 2600, min: 160, /** 락온이 차고 빠지는 데 걸리는 시간(초) */ up: 1.5, down: 1.1, speed: 600, turn: 2.6, life: 9, damage: 90, r: 16, gap: 0.6 } as const;
/** 기만 규칙: 열원이 타는 동안 reach 안에 있고 맞기까지 late초 넘게 남은 추적 미사일은 모두 열원으로 끌린다 */
export const FLARE = { sets: 4, each: 8, burn: 3.2, reach: 1500, late: 0.35, gap: 0.8, every: 0.07 } as const;
/** 에이스 편대가 들어올 때 여는 예비 무장창: 채워 주는 끝 수. 다 쏘고도 목표가 남으면 after초 뒤 more만큼 더 연다. */
export const RESERVE = { missiles: 4, flares: 3, ammo: 360, after: 3, more: { missiles: 2, ammo: 120 } } as const;
/** 나를 쫓는 미사일. 도는 각에 한계가 있어, 닿기 1초 남짓 전에 오는 쪽으로 급히 꺾으면 지나친다. 등을 보이면 맞는다. */
export const HUNTER = {
  sam: { speed: 470, turn: 0.5, life: 17, damage: 26, r: 15, rise: 0.9 },
  missile: { speed: 440, turn: 0.58, life: 10, damage: 22, r: 14, rise: 0 },
} as const;
export const FOES = {
  raider: { hp: 64, speed: 200, turn: 0.6, missiles: 1, hit: 0.26, damage: 2 },
  wing: { hp: 64, speed: 212, turn: 0.66, missiles: 1, hit: 0.26, damage: 2 },
  ace: { hp: 150, speed: 248, turn: 0.86, missiles: 2, hit: 0.36, damage: 3 },
} as const;
/** 에이스도 열원을 쓴다: 쏜 지 age초가 지난 미사일을 두 번까지 속인다. 가까이 붙어 쏘면 통하지 않는다. */
export const ACE_FLARE = { sets: 2, age: 1, eta: 1.6 } as const;
export type FoeRole = keyof typeof FOES;
export const FOE_NAME: Record<FoeRole | 'ship', string> = { raider: '공격기 약탈자', wing: '호위기', ace: '검은 갈매기', ship: '적 발사함' };
export const SHIP = { id: 90, x: -900, y: 9, z: -5300, hp: 170, r: 30 } as const;
/** 전장의 섬과 해안 발사대 */
export const ISLE: Isle = { x: 1150, z: -6300, r: 1750, h: 430, seed: 1604, cliff: Math.PI / 2 };
export const SITES = [{ x: 620, z: -5480 }, { x: 1560, z: -5400 }].map((s) => ({ ...s, y: Math.max(4, isleHeight(ISLE, s.x, s.z)) }));
/** 싸움터의 가운데와 반지름 */
export const THEATER = { x: 0, z: -3500, r: 5200 } as const;
export const FUEL = { cruise: 0.075, boost: 0.42, /** 돌아올 때 새는 양(초당)과 남는 양 */ leak: 0.26, left: 22, low: 20 } as const;
/** 사출부터 착함까지의 제한 시간(초) */
export const LIMIT = 480;
/** 구름 덩이를 뿌리는 씨앗과 크기. 그림과 규칙이 같은 덩이를 쓴다. */
export const SKY = { seed: 160, count: 120, span: 7200, y: [700, 900], size: [150, 380] } as const;
export const DECK_LAYER: Deck = { base: 640, top: 980 };
const BANKS = scatter(mulberry32(SKY.seed), SKY.count, SKY.span, SKY.y, SKY.size).banks;

/* ---------- 사출과 착함의 시간표 ---------- */
export const BOAT = { deck: 18, bow: -140, stern: 140, rail: 9, /** 바퀴가 갑판에 섰을 때 기체 가운데의 높이 */ gear: 2.3 } as const;
/** 앞 단계가 끝나는 때(초) */
export const LAUNCH = { align: 3, steam: 5.4, lock: 7.2, burner: 10.4, stroke: 12.3, dip: 14.7 } as const;
export type LaunchStep = keyof typeof LAUNCH | 'away';
export interface LaunchPose {
  step: LaunchStep;
  /** 단계 안에서 지난 만큼 0..1 */
  k: number;
  throttle: number;
  burner: number;
  steam: number;
  /** 셔틀이 물린 정도 0..1 */
  shuttle: number;
  shake: number;
  fov: number;
  blur: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  speed: number;
}
const RAIL = { from: -30, to: -137 };
/** 레일 끝에서의 빠르기: 같은 힘으로 끝까지 민다 */
export const CAT_SPEED = (2 * (RAIL.from - RAIL.to)) / (LAUNCH.stroke - LAUNCH.burner);
const dipPitch = (s: number): number => (s < 0.5 ? -0.13 * Math.sin((Math.PI * s) / 0.5) : 0.42 * smooth(0.5, 1, s));
/** 사출 시작에서 t초 뒤의 기체와 화면 */
export function launchAt(t: number): LaunchPose {
  const names = Object.keys(LAUNCH) as (keyof typeof LAUNCH)[];
  const i = names.findIndex((n) => t < LAUNCH[n]);
  const step: LaunchStep = i < 0 ? 'away' : names[i]!;
  const from = i > 0 ? LAUNCH[names[i - 1]!] : 0;
  const k = i < 0 ? 1 : clamp((t - from) / (LAUNCH[names[i]!] - from), 0, 1);
  const past = (n: keyof typeof LAUNCH): boolean => t >= LAUNCH[n];
  const pose: LaunchPose = {
    step, k, throttle: past('burner') ? 1 : step === 'burner' ? lerp(0.35, 1, smooth(0, 0.6, k)) : past('lock') ? 0.35 : 0.2,
    burner: past('burner') ? 1 : step === 'burner' ? smooth(0.25, 0.85, k) : 0,
    steam: step === 'align' ? k * 0.25 : step === 'steam' ? lerp(0.25, 1, k) : step === 'lock' ? 1 : step === 'burner' ? 0.8 : step === 'stroke' ? 1 - k * 0.5 : 0,
    shuttle: past('lock') ? 1 : step === 'lock' ? smooth(0, 0.8, k) : 0,
    shake: 0, fov: 64, blur: 0, x: BOAT.rail, y: BOAT.deck + BOAT.gear, z: RAIL.from, yaw: 0, pitch: 0, speed: 0,
  };
  if (step === 'align') {
    const e = smooth(0, 1, k);
    return { ...pose, x: BOAT.rail + (1 - e) * 3.2, z: lerp(-6, RAIL.from, e), yaw: Math.sin(Math.PI * e) * 0.16, speed: 8 * Math.sin(Math.PI * k) };
  }
  if (step === 'burner') return { ...pose, shake: 0.12 + pose.burner * 0.4, fov: 64 + pose.burner * 8, blur: pose.burner * 0.12 };
  if (step === 'stroke') return { ...pose, z: lerp(RAIL.from, RAIL.to, k * k), speed: CAT_SPEED * k, shake: 0.62 + k * 0.38, fov: 72 + smooth(0, 0.8, k) * 22, blur: 0.25 + k * 0.6 };
  if (step !== 'dip' && step !== 'away') return { ...pose, shake: step === 'lock' ? 0.06 : 0 };
  // 갑판을 떠나 수면까지 가라앉았다가 치솟는다
  const span = LAUNCH.dip - LAUNCH.stroke;
  const s = step === 'away' ? 1 : k;
  let [y, z] = [BOAT.deck + BOAT.gear, RAIL.to];
  const n = 24;
  for (let q = 0; q < n; q++) {
    const u = ((q + 0.5) / n) * s;
    const v = CAT_SPEED + u * 34;
    y += Math.sin(dipPitch(u)) * v * ((span * s) / n);
    z -= Math.cos(dipPitch(u)) * v * ((span * s) / n);
  }
  return { ...pose, y, z, pitch: dipPitch(s), speed: CAT_SPEED + s * 34, shake: 0.7 * (1 - s) + 0.1, fov: lerp(94, 82, s), blur: lerp(0.85, 0.5, s), steam: 0, shuttle: 0, k: s };
}

/** 착함: 흰 구름을 지나 활주로에 올라 줄에 걸려 선다 */
export const LAND = { veil: 1.1, touch: 7.4, stop: 9.6, end: 12.2 } as const;
const WIRE = { x: 2.1, z: 109, yaw: Math.atan2(30, 185) };
const APPROACH = 72;
export interface LandPose {
  step: 'veil' | 'approach' | 'arrest' | 'park';
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  speed: number;
  /** 화면을 덮는 구름 0..1 */
  mist: number;
}
export function landAt(t: number): LandPose {
  const d = dirFromAngles(WIRE.yaw, 0);
  const deck = BOAT.deck + BOAT.gear;
  const at = (along: number, y: number): { x: number; y: number; z: number } => ({ x: WIRE.x + d.x * along, y, z: WIRE.z + d.z * along });
  const mist = t < LAND.veil ? smooth(0, 0.8, t / LAND.veil) : 1 - smooth(LAND.veil, LAND.veil + 1.6, t);
  if (t < LAND.touch) {
    const back = (LAND.touch - t) * APPROACH;
    return { step: t < LAND.veil ? 'veil' : 'approach', ...at(-back, deck + back * 0.075 + Math.sin(t * 1.4) * 0.5 * clamp(back / 200, 0, 1)), yaw: WIRE.yaw, pitch: 0.075, speed: APPROACH, mist };
  }
  const k = clamp((t - LAND.touch) / (LAND.stop - LAND.touch), 0, 1);
  // 줄이 늘어나며 고르게 멈춘다
  const run = (APPROACH * (LAND.stop - LAND.touch) * (1 - (1 - k) ** 2)) / 2;
  return { step: k < 1 ? 'arrest' : 'park', ...at(run, deck), yaw: WIRE.yaw, pitch: 0.075 * (1 - smooth(0, 0.3, k)), speed: APPROACH * (1 - k), mist };
}

/* ---------- 전장의 것들 ---------- */
export interface Jet extends Airframe {
  id: number;
}
export interface Foe extends Jet {
  role: FoeRole;
  hp: number;
  max: number;
  state: 'chase' | 'evade' | 'extend' | 'leave' | 'falling' | 'gone';
  t: number;
  fireT: number;
  missiles: number;
  missileT: number;
  dodge: number;
  /** 남은 열원 묶음 */
  flares: number;
}
export type Source = 'me' | 'sam' | 'raider' | 'wing' | 'ace';
export interface Missile extends Round {
  id: number;
  from: Source;
  /** 쫓는 것의 번호. 0은 나다. */
  target: number;
  speed: number;
  turn: number;
  age: number;
  rise: number;
  /** 끌려간 열원 번호 */
  decoy: number | null;
  /** 표적을 지나쳐 놓쳤는지 */
  lost: boolean;
}
export interface FlareShot extends Mover {
  id: number;
  left: number;
  /** 적이 뿌린 것 */
  foe: boolean;
}
export type Threat = 'sam' | 'enemy' | 'ace';
export interface Rwr {
  on: boolean;
  threat: 'sam' | 'missile' | null;
  dist: number;
  eta: number;
  /** 시계 방향 1..12 */
  dir: number;
  source: string;
  /** 기수에서 잰 방위(라디안, 왼쪽이 +) */
  bearing: number;
}
export type FailWhy = 'hull' | 'fuel' | 'time';
export type ModernEvent =
  | { t: 'phase'; phase: ModernPhase }
  | { t: 'step'; step: LaunchStep }
  | { t: 'land'; step: LandPose['step'] }
  | { t: 'inside'; on: boolean }
  | { t: 'contact'; n: number; clock: number; role: FoeRole }
  | { t: 'shot' }
  | { t: 'dry' | 'hot' | 'rearm' }
  | { t: 'beep'; stage: number; freq: number }
  | { t: 'locked'; name: string }
  | { t: 'fire'; m: Missile }
  | { t: 'sam'; at: Vec3; m: Missile }
  | { t: 'incoming'; m: Missile; clock: number }
  | { t: 'flare'; left: number }
  | { t: 'noflare' }
  | { t: 'foeflare'; who: Foe }
  | { t: 'decoyed'; m: Missile }
  | { t: 'evaded'; m: Missile }
  | { t: 'burst'; at: Vec3 }
  | { t: 'gun'; who: Foe; to: Vec3 }
  | { t: 'hit'; at: Vec3; by: 'gun' | 'missile' }
  | { t: 'kill'; who: Foe; by: 'gun' | 'missile'; left: number }
  | { t: 'sunk'; at: Vec3 }
  | { t: 'splash'; at: Vec3 }
  | { t: 'hurt'; hull: number; by: 'gun' | 'missile' }
  | { t: 'lowfuel' | 'lowhull' | 'time' | 'done' }
  | { t: 'fail'; why: FailWhy };

/** 락온 게이지에 맞춘 소리: 찰수록 잦고 높아지다가 다 차면 이어진다 */
export function beepOf(gauge: number): { stage: 0 | 1 | 2 | 3 | 4; every: number; freq: number } {
  if (gauge <= 0.02) return { stage: 0, every: 0, freq: 0 };
  if (gauge >= 1) return { stage: 4, every: 0.08, freq: 1720 };
  const stage = gauge < 0.34 ? 1 : gauge < 0.67 ? 2 : 3;
  return { stage, every: [0, 0.4, 0.24, 0.14][stage]!, freq: [0, 760, 1020, 1340][stage]! };
}
/** 표적이 락온 범위 안인지: 기수에서 벗어난 각과 거리 */
export const inCone = (me: Jet, at: Vec3): boolean => {
  const d = gap(me, at);
  return d < AAM.range && d > AAM.min && angleOf(sub(at, me), dirFromAngles(me.yaw, me.pitch)) < AAM.cone;
};
/** 다가오는 빠르기로 잰, 맞기까지 남은 시간(초) */
export function etaOf(m: Mover, to: Mover): number {
  const r = sub(to, m);
  const d = Math.hypot(r.x, r.y, r.z);
  const close = dot(r, sub({ x: m.vx, y: m.vy, z: m.vz }, { x: to.vx, y: to.vy, z: to.vz })) / (d || 1);
  return close > 1 ? Math.min(99, d / close) : 99;
}
/** 열원이 이 미사일을 속일 수 있는지 */
export const fooled = (dist: number, eta: number, burning: number): boolean => burning > 0 && dist <= FLARE.reach && eta >= FLARE.late;

export class Sortie {
  time = 0;
  phase: ModernPhase = 'launch';
  /** 지금 단계에 들어선 뒤(초) */
  phaseT = 0;
  readonly me: Jet = { id: 0, x: BOAT.rail, y: BOAT.deck + BOAT.gear, z: RAIL.from, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, bank: 0, speed: 0 };
  launch: LaunchPose = launchAt(0);
  landing: LandPose | null = null;
  aim = { yaw: 0, pitch: 0 };
  hands = false;
  throttle = 0.2;
  /** 부스트 단추와 잔량, 실제로 타고 있는지 */
  boosting = false;
  boost = 1;
  burning = false;
  fuel = 100;
  hull: number = JET.hull;
  trigger = false;
  ammo: number = CANNON.ammo;
  heat = 0;
  overheated = false;
  readonly rounds: Round[] = [];
  missilesLeft: number = AAM.count;
  missiles: Missile[] = [];
  lock = { id: null as number | null, gauge: 0 };
  flaresLeft: number = FLARE.sets;
  flares: FlareShot[] = [];
  foes: Foe[] = [];
  readonly ship = { ...SHIP, hp: SHIP.hp as number, state: 'up' as 'up' | 'sunk', t: 0, vx: 0, vy: 0, vz: 0 };
  cloud = { inside: false, density: 0 };
  kills = 0;
  gunKills = 0;
  shots = 0;
  shotsHit = 0;
  missilesFired = 0;
  missileHits = 0;
  decoys = 0;
  deceived = 0;
  evaded = 0;
  samsFired = 0;
  hitCount = 0;
  done = false;
  failed: FailWhy | null = null;
  events: ModernEvent[] = [];
  private ids = 1;
  private spent = false;
  private wait = 0;
  private beepT = 0;
  private aamT = 0;
  private flareT = 0;
  private drops: number[] = [];
  private samT = 0;
  private dryT = 0;
  private warned = { fuel: false, hull: false, time: false };

  constructor(private readonly rng: Rng) {
    Object.assign(this.me, { x: this.launch.x, z: this.launch.z });
  }

  get over(): boolean {
    return this.done || this.failed !== null;
  }
  get flying(): boolean {
    return this.phase !== 'launch' && this.phase !== 'ending' && !this.over;
  }
  get alive(): Foe[] {
    return this.foes.filter((f) => f.hp > 0 && f.state !== 'gone' && f.state !== 'leave');
  }
  get ace(): Foe | null {
    return this.foes.find((f) => f.role === 'ace') ?? null;
  }
  get left(): number {
    return Math.max(0, LIMIT - this.time);
  }
  /** 나를 쫓고 있는 미사일들 */
  get hunters(): Missile[] {
    return this.missiles.filter((m) => m.target === 0 && m.decoy === null && !m.lost);
  }
  get samsUp(): number {
    return this.missiles.filter((m) => m.from === 'sam').length;
  }
  get firing(): boolean {
    return this.trigger && this.flying && !this.overheated && this.ammo > 0;
  }
  /** 락온할 수 있는 것들 */
  get marks(): (Mover & { id: number })[] {
    return [...this.alive, ...(this.shipUp ? [this.ship] : [])];
  }
  get shipUp(): boolean {
    return this.ship.state === 'up' && (this.phase === 'sam' || this.phase === 'ace');
  }
  /** 기수에 가장 가까운 표적 */
  get focus(): (Mover & { id: number }) | null {
    const d = dirFromAngles(this.me.yaw, this.me.pitch);
    const off = (m: Mover): number => angleOf(sub(m, this.me), d) + gap(m, this.me) / 6000;
    return this.marks.sort((a, b) => off(a) - off(b))[0] ?? null;
  }
  lead(m: Mover): (Vec3 & { t: number }) | null {
    return leadOf(this.me, m, CANNON.speed);
  }
  nameOf(id: number | null): string {
    return id === SHIP.id ? FOE_NAME.ship : FOE_NAME[this.foes.find((f) => f.id === id)?.role ?? 'raider'];
  }
  /** 가장 먼저 닿을 위협 */
  get rwr(): Rwr {
    const { me } = this;
    const near = this.hunters.map((m) => ({ m, eta: etaOf(m, me) })).sort((a, b) => a.eta - b.eta)[0];
    if (!near || this.over) return { on: false, threat: null, dist: 0, eta: 0, dir: 0, source: '', bearing: 0 };
    const bearing = wrapAngle(anglesTo(me, near.m).yaw - me.yaw);
    const sam = near.m.from === 'sam';
    return { on: true, threat: sam ? 'sam' : 'missile', dist: gap(near.m, me), eta: near.eta, dir: clockAt(bearing), source: sam ? '방공미사일' : FOE_NAME[near.m.from as FoeRole], bearing };
  }

  /* ---------- 조종 ---------- */
  steer(turn: number, climb: number): void {
    this.hands = !!(turn || climb);
    if (this.hands) this.aim = { yaw: wrapAngle(this.me.yaw - clamp(turn, -1, 1) * 0.62), pitch: clamp(climb ? this.me.pitch + clamp(climb, -1, 1) * 0.5 : this.me.pitch * 0.9, -JET.climb, JET.climb) };
  }
  point(yaw: number, pitch: number): void {
    this.hands = true;
    this.aim = { yaw: wrapAngle(this.me.yaw + clamp(wrapAngle(yaw - this.me.yaw), -0.7, 0.7)), pitch: clamp(clamp(pitch, this.me.pitch - 0.55, this.me.pitch + 0.55), -JET.climb, JET.climb) };
  }

  step(dt: number): void {
    const n = Math.max(1, Math.ceil(dt * 30));
    for (let i = 0; i < n; i++) this.tick(dt / n);
  }
  private tick(dt: number): void {
    this.phaseT += dt;
    if (!this.over) this.time += dt;
    if (this.phase === 'launch') this.catapult();
    else if (this.phase === 'ending') this.recover();
    else this.fly(dt);
    this.gun(dt);
    this.shoot(dt);
    this.seek(dt);
    this.burnFlares(dt);
    for (const m of [...this.missiles]) this.home(m, dt);
    for (const f of this.foes) this.pilot(f, dt);
    this.foes = this.foes.filter((f) => f.state !== 'gone');
    this.weather();
    if (!this.over) this.plot(dt);
  }
  private go(phase: ModernPhase): void {
    this.phase = phase;
    this.phaseT = 0;
    this.events.push({ t: 'phase', phase });
  }
  private fail(why: FailWhy): void {
    if (this.over) return;
    this.failed = why;
    this.trigger = false;
    this.events.push({ t: 'fail', why });
  }

  /* ---------- 사출과 착함 ---------- */
  private catapult(): void {
    const was = this.launch.step;
    const p = (this.launch = launchAt(this.phaseT));
    const { me } = this;
    const d = dirFromAngles(p.yaw, p.pitch);
    Object.assign(me, { x: p.x, y: p.y, z: p.z, yaw: p.yaw, pitch: p.pitch, bank: 0, speed: p.speed, vx: d.x * p.speed, vy: d.y * p.speed, vz: d.z * p.speed });
    this.throttle = p.throttle;
    this.burning = p.burner > 0.4;
    if (p.step !== was) this.events.push({ t: 'step', step: p.step });
    if (p.step !== 'away') return;
    this.aim = { yaw: 0, pitch: 0.36 };
    this.burning = false;
    this.go('climb');
  }
  private recover(): void {
    const was = this.landing?.step;
    const p = (this.landing = landAt(this.phaseT));
    const d = dirFromAngles(p.yaw, 0);
    Object.assign(this.me, { x: p.x, y: p.y, z: p.z, yaw: p.yaw, pitch: p.pitch, bank: Math.sin(this.phaseT * 1.9) * 0.05 * (p.step === 'approach' ? 1 : 0), speed: p.speed, vx: d.x * p.speed, vy: 0, vz: d.z * p.speed });
    this.throttle = p.step === 'approach' || p.step === 'veil' ? 0.45 : 0.1;
    this.burning = false;
    if (p.step !== was) this.events.push({ t: 'land', step: p.step });
    if (this.phaseT < LAND.end || this.over) return;
    this.done = true;
    this.events.push({ t: 'done' });
  }

  /* ---------- 비행 ---------- */
  private fly(dt: number): void {
    const { me } = this;
    if (this.failed) return this.tumble(me, dt);
    const up = this.phase === 'climb' || this.phase === 'cloud';
    if (!this.hands) {
      this.aim.yaw = me.yaw;
      // 손을 놓으면 상승 중에는 계속 오르고, 그 밖에는 수평을 잡는다
      this.aim.pitch = up ? 0.36 : me.pitch * (1 - Math.min(1, JET.level * dt)) * 0.6;
      if (this.phase === 'return') {
        const home = anglesTo(me, { x: 0, y: 420, z: 0 });
        this.aim = { yaw: me.yaw + clamp(wrapAngle(home.yaw - me.yaw), -0.6, 0.6), pitch: clamp(home.pitch, -0.4, 0.3) };
      }
    }
    const want = { ...this.aim };
    const [cx, cz] = [me.x - THEATER.x, me.z - THEATER.z];
    const r = Math.hypot(cx, cz);
    if (r > THEATER.r && this.phase !== 'return') {
      const home = anglesTo(me, { x: THEATER.x, y: me.y, z: THEATER.z }).yaw;
      want.yaw = me.yaw + clamp(wrapAngle(home - me.yaw), -1, 1) * Math.min(1, (r - THEATER.r) / 300);
    }
    const ground = this.ground(me);
    const low = ground + 90;
    if (me.y < low) want.pitch = Math.max(want.pitch, ((low - me.y) / 90) * 0.8);
    if (me.y > JET.roof) want.pitch = Math.min(want.pitch, -0.2);
    if (this.boost <= 0) this.spent = true;
    if (this.boost > 0.2 && this.spent) this.spent = false;
    this.burning = this.boosting && !this.spent && this.fuel > 0;
    this.boost = clamp(this.boost + (this.burning ? -dt / JET.burn : dt / JET.refill), 0, 1);
    const lever = clamp(this.throttle, 0, 1);
    flyCraft(me, want, { yaw: JET.yawRate, pitch: JET.pitchRate }, lerp(JET.slow, JET.fast, lever) + (this.burning ? JET.boost : 0), dt);
    me.y = Math.max(ground, me.y);
    this.fuel = Math.max(0, this.fuel - (FUEL.cruise * (0.6 + lever * 0.6) + (this.burning ? FUEL.boost : 0) + (this.phase === 'return' ? FUEL.leak : 0)) * dt);
    if (this.fuel <= 0) this.fail('fuel');
  }
  /** 그 자리에서 내려갈 수 있는 끝 높이 */
  private ground(p: Vec3): number {
    return Math.hypot(p.x - ISLE.x, p.z - ISLE.z) < ISLE.r * 1.4 ? Math.max(JET.floor, isleHeight(ISLE, p.x, p.z) + 24) : JET.floor;
  }
  private tumble(c: Jet, dt: number): void {
    c.bank += dt * 2.8;
    c.pitch = Math.max(-1.1, c.pitch - dt * 0.5);
    const d = dirFromAngles(c.yaw, c.pitch);
    const v = Math.max(120, c.speed);
    Object.assign(c, { vx: d.x * v, vy: d.y * v, vz: d.z * v });
    c.x += c.vx * dt;
    c.y = Math.max(2, c.y + c.vy * dt);
    c.z += c.vz * dt;
  }
  private weather(): void {
    const { me } = this;
    const deck = this.phase === 'climb' || this.phase === 'cloud' ? deckAt(DECK_LAYER, me.y) : 0;
    const density = this.phase === 'launch' ? 0 : this.landing ? this.landing.mist : Math.max(deck, densityAt(BANKS, SKY.span, me));
    const inside = density > CLOUD_LIGHT.inside;
    if (inside !== this.cloud.inside) this.events.push({ t: 'inside', on: inside });
    this.cloud = { inside, density };
  }

  /* ---------- 기관포 ---------- */
  private gun(dt: number): void {
    this.wait -= dt;
    this.dryT -= dt;
    if (this.overheated && this.heat < CANNON.resume) this.overheated = false;
    if (!this.firing) {
      this.wait = Math.max(0, this.wait);
      this.heat = Math.max(0, this.heat - CANNON.cool * dt);
      if (this.trigger && this.flying && this.ammo <= 0 && this.dryT <= 0) {
        this.dryT = 0.8;
        this.events.push({ t: 'dry' });
      }
      return;
    }
    while (this.wait <= 1e-6 && this.firing) {
      this.wait += 1 / CANNON.rate;
      this.ammo--;
      this.shots++;
      this.heat = Math.min(1, this.heat + CANNON.heat);
      const jitter = (): number => (this.rng() * 2 - 1) * CANNON.spread;
      const { me } = this;
      const d = dirFromAngles(me.yaw + jitter(), me.pitch + jitter());
      this.rounds.push({ x: me.x + d.x * 7, y: me.y + d.y * 7 - 0.5, z: me.z + d.z * 7, vx: d.x * CANNON.speed, vy: d.y * CANNON.speed, vz: d.z * CANNON.speed, left: CANNON.life });
      this.events.push({ t: 'shot' });
      if (this.heat < 1) continue;
      this.overheated = true;
      this.events.push({ t: 'hot' });
    }
  }
  private shoot(dt: number): void {
    for (const s of [...this.rounds]) {
      const hit = flyRound(s, dt, this.marks, (m) => (m.id === SHIP.id ? SHIP.r : CANNON.r));
      if (hit || s.left <= 0 || s.y < 0) this.rounds.splice(this.rounds.indexOf(s), 1);
      if (!hit) continue;
      this.shotsHit++;
      this.strike(hit.id, CANNON.damage, 'gun', s);
    }
  }
  /** 적기나 발사함이 맞는다 */
  strike(id: number, dmg: number, by: 'gun' | 'missile', at: Vec3): void {
    const spot = { x: at.x, y: at.y, z: at.z };
    this.events.push({ t: 'hit', at: spot, by });
    if (id === SHIP.id) {
      const { ship } = this;
      if (ship.state !== 'up') return;
      ship.hp = Math.max(0, ship.hp - dmg);
      if (ship.hp > 0) return;
      ship.state = 'sunk';
      ship.t = 0;
      this.events.push({ t: 'sunk', at: { x: ship.x, y: ship.y, z: ship.z } });
      return;
    }
    const f = this.foes.find((x) => x.id === id);
    if (!f || f.hp <= 0) return;
    f.hp = Math.max(0, f.hp - dmg);
    if (f.hp > 0) {
      if (f.state === 'chase' && this.rng() < 0.4) this.evade(f);
      return;
    }
    f.state = 'falling';
    f.t = 0;
    this.kills++;
    if (by === 'gun') this.gunKills++;
    this.events.push({ t: 'kill', who: f, by, left: this.alive.length });
  }

  /* ---------- 락온과 미사일 ---------- */
  private seek(dt: number): void {
    const { me, lock } = this;
    this.aamT -= dt;
    if (!this.flying || !this.missilesLeft) {
      Object.assign(lock, { id: null, gauge: 0 });
      return;
    }
    const now = this.marks.find((m) => m.id === lock.id);
    if (lock.id !== null && !now) Object.assign(lock, { id: null, gauge: 0 });
    if (now && inCone(me, now)) {
      const was = lock.gauge;
      lock.gauge = Math.min(1, lock.gauge + dt / AAM.up);
      if (was < 1 && lock.gauge >= 1) this.events.push({ t: 'locked', name: this.nameOf(lock.id) });
    } else {
      lock.gauge = Math.max(0, lock.gauge - dt / AAM.down);
      if (lock.gauge <= 0) {
        const nose = dirFromAngles(me.yaw, me.pitch);
        const next = this.marks.filter((m) => inCone(me, m)).sort((a, b) => angleOf(sub(a, me), nose) - angleOf(sub(b, me), nose))[0];
        lock.id = next?.id ?? null;
      }
    }
    const { stage, every, freq } = beepOf(lock.gauge);
    if (!stage) return void (this.beepT = 0);
    if ((this.beepT -= dt) > 0) return;
    this.beepT = every;
    this.events.push({ t: 'beep', stage, freq });
  }
  /** 락온이 다 찼을 때만 나간다 */
  fire(): Missile | null {
    const { lock, me } = this;
    if (!this.flying || lock.gauge < 1 || !this.marks.some((x) => x.id === lock.id) || !this.missilesLeft || this.aamT > 0) return null;
    this.missilesLeft--;
    this.missilesFired++;
    this.aamT = AAM.gap;
    const side = this.missilesFired % 2 ? -1 : 1;
    const d = dirFromAngles(me.yaw, me.pitch);
    const v = me.speed + 40;
    const m: Missile = {
      id: this.ids++, from: 'me', target: lock.id!, x: me.x + Math.cos(me.yaw) * 4 * side, y: me.y - 1.2, z: me.z - Math.sin(me.yaw) * 4 * side,
      vx: d.x * v, vy: d.y * v, vz: d.z * v, speed: v, turn: AAM.turn, left: AAM.life, age: 0, rise: 0, decoy: null, lost: false,
    };
    this.missiles.push(m);
    this.events.push({ t: 'fire', m });
    lock.gauge = 0.55;
    return m;
  }
  /** 나를 향해 쏜다 */
  private hunt(from: Exclude<Source, 'me'>, at: Vec3, dir: Vec3): Missile {
    const spec = HUNTER[from === 'sam' ? 'sam' : 'missile'];
    const d = unit(dir);
    const v = from === 'sam' ? 120 : 260;
    const m: Missile = { id: this.ids++, from, target: 0, x: at.x, y: at.y, z: at.z, vx: d.x * v, vy: d.y * v, vz: d.z * v, speed: v, turn: spec.turn, left: spec.life, age: 0, rise: spec.rise, decoy: null, lost: false };
    this.missiles.push(m);
    if (from === 'sam') {
      this.samsFired++;
      this.events.push({ t: 'sam', at: { x: at.x, y: at.y, z: at.z }, m });
    }
    this.events.push({ t: 'incoming', m, clock: clockAt(wrapAngle(anglesTo(this.me, m).yaw - this.me.yaw)) });
    return m;
  }
  private home(m: Missile, dt: number): void {
    const mine = m.from === 'me';
    const spec = mine ? AAM : HUNTER[m.from === 'sam' ? 'sam' : 'missile'];
    m.age += dt;
    m.speed = Math.min(spec.speed, m.speed + dt * (mine ? 420 : 300));
    const prey: Mover | undefined = m.decoy !== null ? this.flares.find((f) => f.id === m.decoy) : mine ? this.marks.find((x) => x.id === m.target) : this.me;
    let dir = unit({ x: m.vx, y: m.vy, z: m.vz });
    if (prey && !m.lost && m.age > m.rise) {
      const far = gap(m, prey);
      // 표적이 갈 자리를 앞질러 겨눈다
      const t = Math.min(2.4, far / m.speed);
      dir = turnToward(dir, sub({ x: prey.x + prey.vx * t, y: prey.y + prey.vy * t, z: prey.z + prey.vz * t }, m), m.turn * dt);
      const ace = mine && m.target !== SHIP.id ? (prey as Foe) : null;
      if (ace?.flares && m.age > ACE_FLARE.age && etaOf(m, ace) < ACE_FLARE.eta) this.trick(m, ace);
      if (m.age > m.rise + 0.6 && far < 520 && angleOf(dir, sub(prey, m)) > 1.25) this.slip(m);
    } else if (!prey) {
      // 쫓던 것이 사라지면 곧게 가다 스스로 터진다
      m.left = Math.min(m.left, 1.2);
    }
    Object.assign(m, { vx: dir.x * m.speed, vy: dir.y * m.speed, vz: dir.z * m.speed });
    const near = flyRound(m, dt, prey && !m.lost ? [prey] : [], () => (mine && m.target === SHIP.id ? SHIP.r : spec.r));
    const water = m.y < 0;
    if (!near && !water && m.left > 0) return;
    this.missiles.splice(this.missiles.indexOf(m), 1);
    const at = { x: m.x, y: Math.max(0, m.y), z: m.z };
    if (!near || m.decoy !== null) {
      if (!mine && m.decoy === null && !m.lost) this.slip(m);
      this.events.push(water ? { t: 'splash', at } : { t: 'burst', at });
      return;
    }
    this.events.push({ t: 'burst', at });
    if (mine) {
      this.missileHits++;
      return this.strike(m.target, AAM.damage, 'missile', at);
    }
    this.damage(HUNTER[m.from === 'sam' ? 'sam' : 'missile'].damage, 'missile');
  }
  /** 에이스가 열원을 뿌려 내 미사일을 흘린다 */
  private trick(m: Missile, ace: Foe): void {
    ace.flares--;
    for (let i = 0; i < 6; i++) this.toss(ace, i, true);
    this.slip(m);
    this.evade(ace);
    this.events.push({ t: 'foeflare', who: ace });
  }
  /** 표적을 지나쳤다 */
  private slip(m: Missile): void {
    if (m.lost) return;
    m.lost = true;
    m.left = Math.min(m.left, 1.4);
    if (m.from === 'me' || this.over) return;
    this.evaded++;
    this.events.push({ t: 'evaded', m });
  }

  /* ---------- 플레어 ---------- */
  /** 한 묶음을 뿌린다 */
  flare(): boolean {
    if (!this.flying || this.flareT > 0) return false;
    if (!this.flaresLeft) {
      this.flareT = 0.6;
      this.events.push({ t: 'noflare' });
      return false;
    }
    this.flaresLeft--;
    this.flareT = FLARE.gap;
    this.drops = Array.from({ length: FLARE.each }, (_, i) => i * FLARE.every);
    this.events.push({ t: 'flare', left: this.flaresLeft });
    return true;
  }
  /** i번째 열원: 좌우로 번갈아 부채처럼 쏘아 내고, 기체의 속도를 이어받아 천천히 뒤처진다 */
  private toss(c: Jet, i: number, foe: boolean): void {
    const s = i % 2 ? 1 : -1;
    const spread = 30 + (Math.floor(i / 2) % 4) * 16;
    this.flares.push({ id: 1000 + this.ids++, x: c.x, y: c.y - 1.6, z: c.z, vx: c.vx * 1.12 + Math.cos(c.yaw) * s * spread, vy: c.vy - 6 - (i % 3) * 7, vz: c.vz * 1.12 - Math.sin(c.yaw) * s * spread, left: FLARE.burn, foe });
  }
  private burnFlares(dt: number): void {
    this.flareT -= dt;
    const { me } = this;
    this.drops = this.drops.map((t) => t - dt);
    for (const _ of this.drops.filter((t) => t <= 0)) this.toss(me, this.decoys++, false);
    this.drops = this.drops.filter((t) => t > 0);
    for (const f of this.flares) {
      const drag = Math.exp(-0.32 * dt);
      f.vx *= drag;
      f.vz *= drag;
      f.vy = f.vy * drag - 9.8 * dt;
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      f.z += f.vz * dt;
      f.left -= dt;
    }
    this.flares = this.flares.filter((f) => f.left > 0 && f.y > 0);
    const mine = this.flares.filter((f) => !f.foe);
    for (const m of this.hunters) {
      if (!fooled(gap(m, me), etaOf(m, me), mine.length)) continue;
      m.decoy = mine.reduce((a, b) => (gap(b, m) < gap(a, m) ? b : a)).id;
      this.deceived++;
      this.events.push({ t: 'decoyed', m });
    }
  }

  /** 내 기체가 맞는다 */
  damage(n: number, by: 'gun' | 'missile' = 'missile'): void {
    if (this.over || this.phase === 'launch' || this.phase === 'ending') return;
    this.hull = Math.max(0, this.hull - n);
    this.hitCount++;
    this.events.push({ t: 'hurt', hull: this.hull, by });
    if (this.hull <= 0) return this.fail('hull');
    if (this.hull > 35 || this.warned.hull) return;
    this.warned.hull = true;
    this.events.push({ t: 'lowhull' });
  }

  /* ---------- 적기 ---------- */
  private spawn(role: FoeRole, x: number, y: number, z: number): Foe {
    const { hp, speed, missiles } = FOES[role];
    const yaw = anglesTo({ x, y, z }, this.me).yaw;
    const d = dirFromAngles(yaw, 0);
    const f: Foe = { id: this.ids++, role, x, y, z, vx: d.x * speed, vy: 0, vz: d.z * speed, yaw, pitch: 0, bank: 0, speed, hp, max: hp, state: 'chase', t: 0, fireT: 1 + this.rng(), missiles, missileT: 5 + this.rng() * 7, dodge: 1, flares: role === 'ace' ? ACE_FLARE.sets : 0 };
    this.foes.push(f);
    return f;
  }
  /** 내 앞 off 라디안 쪽에서 편대가 들어온다 */
  private squadron(roles: readonly FoeRole[], off: number, dist: number): void {
    const { me } = this;
    // 싸움터 가운데 쪽에서 나타나 섬 너머로 밀려나지 않게 한다
    const y = clamp(me.y + 120, DECK_LAYER.top + 160, 1900);
    roles.forEach((role, i) => {
      const a = me.yaw + off + (i - (roles.length - 1) / 2) * 0.07;
      const d = dirFromAngles(a, 0);
      const far = dist + (i % 2) * 90;
      this.spawn(role, me.x + d.x * far, y + (i % 3) * 38, me.z + d.z * far);
    });
    const lead = this.foes.at(-roles.length)!;
    this.events.push({ t: 'contact', n: roles.length, clock: clockAt(wrapAngle(anglesTo(me, lead).yaw - me.yaw)), role: roles[0]! });
  }
  private evade(f: Foe): void {
    [f.state, f.t, f.dodge] = ['evade', 0, this.rng() < 0.5 ? -1 : 1];
  }
  private pilot(f: Foe, dt: number): void {
    f.t += dt;
    if (f.state === 'falling') {
      this.tumble(f, dt);
      if (f.y <= 3 || f.t > 12) {
        f.state = 'gone';
        if (f.y <= 3) this.events.push({ t: 'splash', at: { x: f.x, y: 0, z: f.z } });
      }
      return;
    }
    const { me } = this;
    const spec = FOES[f.role];
    const d = gap(f, me);
    let want = { yaw: f.yaw, pitch: 0 };
    let speed: number = spec.speed;
    if (f.state === 'leave' || !this.flying) {
      // 물러나는 기체는 섬 쪽으로 멀어진다
      want = { yaw: anglesTo(f, { x: ISLE.x, y: f.y, z: ISLE.z - 4000 }).yaw, pitch: 0.05 };
      speed *= 1.2;
      if (f.state === 'leave' && (d > 4200 || f.t > 16)) f.state = 'gone';
    } else if (f.state === 'chase') {
      const at = leadOf(f, me, CANNON.speed) ?? me;
      want = anglesTo(f, at);
      const nose = dirFromAngles(f.yaw, f.pitch);
      // 내 미사일이 붙었거나 겨눠지고 있으면 꺾는다
      const chased = this.missiles.some((m) => m.from === 'me' && m.target === f.id && etaOf(m, f) < 2.6);
      const aimed = d < 900 && angleOf(dirFromAngles(me.yaw, me.pitch), sub(f, me)) < 0.09;
      if (d < 190) [f.state, f.t] = ['extend', 0];
      else if (chased || (aimed && this.rng() < dt * 0.6)) this.evade(f);
      else this.attack(f, d, angleOf(nose, sub(at, f)), dt);
    } else if (f.state === 'evade') {
      want = { yaw: f.yaw + f.dodge * 1.2, pitch: Math.sin(f.t * 1.9) * 0.55 };
      speed *= 1.08;
      if (f.t > 2.8) [f.state, f.t] = ['chase', 0];
    } else {
      want = { yaw: f.yaw + f.dodge * 0.1, pitch: 0.16 };
      speed *= 1.12;
      if (f.t > 2.2 && d > 700) [f.state, f.t] = ['chase', 0];
    }
    const low = this.ground(f) + 160;
    if (f.y < low) want.pitch = Math.max(want.pitch, 0.4);
    if (f.y > JET.roof) want.pitch = Math.min(want.pitch, -0.25);
    if (Math.hypot(f.x - THEATER.x, f.z - THEATER.z) > THEATER.r * 1.1 && f.state !== 'leave') want.yaw = anglesTo(f, { x: THEATER.x, y: f.y, z: THEATER.z }).yaw;
    flyCraft(f, want, { yaw: spec.turn, pitch: spec.turn }, speed, dt);
  }
  private attack(f: Foe, d: number, off: number, dt: number): void {
    if (this.over) return;
    const spec = FOES[f.role];
    f.missileT -= dt;
    if (f.missiles && f.missileT <= 0 && d > 700 && d < 2300 && off < 0.4 && this.hunters.length < 1) {
      f.missiles--;
      f.missileT = 11 + this.rng() * 5;
      this.hunt(f.role, { x: f.x, y: f.y - 2, z: f.z }, dirFromAngles(f.yaw, f.pitch));
      return;
    }
    if (d > 650 || off > 0.1 || (f.fireT -= dt) > 0) return;
    f.fireT = f.fireT < -0.9 ? 1.2 + this.rng() : f.fireT;
    if (f.fireT > 0 || Math.floor(f.fireT * 10) === Math.floor((f.fireT + dt) * 10)) return;
    this.events.push({ t: 'gun', who: f, to: { x: this.me.x, y: this.me.y, z: this.me.z } });
    if (this.rng() > spec.hit * (1 - d / 900) * (1 - Math.min(0.6, Math.abs(this.me.bank) * 0.55))) return;
    this.damage(spec.damage, 'gun');
  }
  private launchSam(): Missile {
    const { me } = this;
    const spots: Vec3[] = [...(this.phase === 'sam' ? SITES : []), ...(this.ship.state === 'up' ? [{ x: this.ship.x, y: 14, z: this.ship.z }] : [])];
    const near = spots.length ? spots.reduce((a, b) => (gap(b, me) < gap(a, me) ? b : a)) : SITES[0]!;
    const at = this.samsFired % 3 === 2 ? spots[Math.floor(this.rng() * spots.length)] ?? near : near;
    const to = unit(sub(me, at));
    return this.hunt('sam', { x: at.x, y: at.y + 6, z: at.z }, { x: to.x * 0.35, y: 1, z: to.z * 0.35 });
  }

  /* ---------- 흐름 ---------- */
  private plot(dt: number): void {
    const { me } = this;
    if (this.flying) {
      if (this.time >= LIMIT) return this.fail('time');
      if (this.left < 60 && !this.warned.time) {
        this.warned.time = true;
        this.events.push({ t: 'time' });
      }
      if (this.fuel < FUEL.low && !this.warned.fuel) {
        this.warned.fuel = true;
        this.events.push({ t: 'lowfuel' });
      }
    }
    switch (this.phase) {
      case 'climb':
        if (me.y > DECK_LAYER.base) this.go('cloud');
        return;
      case 'cloud':
        if (me.y > DECK_LAYER.top + 30) this.meet();
        return;
      case 'intercept':
        // 다 떨어뜨리거나 오래 끌면 방공망이 깨어난다
        if (!this.alive.length ? this.phaseT > 3 : this.phaseT > 95) this.wake();
        return;
      case 'sam':
        if ((this.samT -= dt) <= 0 && this.samsUp < 2) {
          this.launchSam();
          this.samT = 6.5 + this.rng() * 2;
        }
        if ((this.phaseT > 14 && this.dodged >= 2) || this.phaseT > 40) this.reinforce();
        return;
      case 'ace':
        if (this.ship.state === 'up' && (this.samT -= dt) <= 0 && this.samsUp < 1) {
          this.launchSam();
          this.samT = 11 + this.rng() * 4;
        }
        if (this.ship.state === 'sunk' && !(this.ace && this.ace.hp > 0)) return this.turnBack();
        this.emptyT = this.ammo || this.missilesLeft || this.rounds.length || this.missiles.some((m) => m.from === 'me') ? 0 : this.emptyT + dt;
        if (this.emptyT > RESERVE.after) {
          this.missilesLeft = RESERVE.more.missiles;
          this.ammo = RESERVE.more.ammo;
          this.events.push({ t: 'rearm' });
        }
        return;
      case 'return':
        if (Math.hypot(me.x, me.z) < 1700) this.go('ending');
    }
  }
  private emptyT = 0;
  /** 방공망 단계에서 따돌린 미사일 */
  private samBase = 0;
  private get dodged(): number {
    return this.evaded + this.deceived - this.samBase;
  }
  private meet(): void {
    this.go('intercept');
    this.squadron(['raider', 'raider', 'raider', 'raider'], 0, 3000);
  }
  private wake(): void {
    this.go('sam');
    this.samBase = this.evaded + this.deceived;
    this.samT = 2.6;
  }
  private reinforce(): void {
    this.go('ace');
    this.samT = 9;
    this.missilesLeft = Math.max(this.missilesLeft, RESERVE.missiles);
    this.flaresLeft = Math.max(this.flaresLeft, RESERVE.flares);
    this.ammo = Math.max(this.ammo, RESERVE.ammo);
    this.events.push({ t: 'rearm' });
    this.squadron(['ace', 'wing', 'wing'], this.rng() < 0.5 ? -0.6 : 0.6, 2600);
  }
  private turnBack(): void {
    this.go('return');
    for (const f of this.alive) [f.state, f.t] = ['leave', 0];
    this.missiles = this.missiles.filter((m) => m.from === 'me');
    // 마지막 폭발의 파편이 연료통을 뚫었다
    this.fuel = Math.min(this.fuel, FUEL.left);
    this.hull = Math.min(this.hull, 62);
  }

  /* ---------- 자동 검증용 ---------- */
  place(x: number, y: number, z: number): void {
    Object.assign(this.me, { x, y: Math.max(JET.floor, y), z });
  }
  /** 사출을 건너뛰고 상승부터 */
  skipLaunch(): boolean {
    if (this.phase !== 'launch' || this.over) return false;
    this.phaseT = LAUNCH.dip;
    this.catapult();
    return true;
  }
  /** 그 단계의 첫머리로 옮긴다 */
  jump(stage: ModernPhase): void {
    if (this.over) return;
    this.missiles = [];
    this.foes = [];
    this.flares = [];
    this.landing = null;
    this.lock = { id: null, gauge: 0 };
    this.throttle = 0.7;
    const at = (x: number, y: number, z: number, yaw: number, pitch = 0): void => {
      const speed = 220;
      const d = dirFromAngles(yaw, pitch);
      Object.assign(this.me, { x, y, z, yaw, pitch, bank: 0, speed, vx: d.x * speed, vy: d.y * speed, vz: d.z * speed });
      this.aim = { yaw, pitch };
    };
    if (stage === 'launch') return this.go('launch');
    if (stage === 'climb') {
      at(BOAT.rail, 40, -420, 0, 0.36);
      return this.go('climb');
    }
    if (stage === 'cloud') {
      at(0, DECK_LAYER.base + 20, -1500, 0, 0.36);
      return this.go('cloud');
    }
    if (stage === 'return' || stage === 'ending') {
      at(300, 900, -3600, Math.PI);
      this.ship.state = 'sunk';
      this.ship.hp = 0;
      if (stage === 'return') return this.turnBack();
      this.fuel = Math.min(this.fuel, FUEL.left);
      this.hull = Math.min(this.hull, 62);
      return this.go('ending');
    }
    at(0, stage === 'intercept' ? 1250 : 560, stage === 'intercept' ? -1600 : -2700, 0);
    if (stage === 'intercept') return this.meet();
    if (stage === 'sam') return this.wake();
    this.samBase = this.evaded + this.deceived;
    this.reinforce();
  }
  /** 표적을 앞에 두고 락온을 다 채운다. 비우면 가장 가까운 것. */
  lockOn(id?: number): number | null {
    const m = id === undefined ? this.focus : this.marks.find((x) => x.id === id);
    if (!this.flying || !m || !this.missilesLeft) return null;
    const to = anglesTo(this.me, m);
    Object.assign(this.me, to);
    this.aim = to;
    const far = gap(m, this.me);
    // 너무 멀면 락온 거리 안으로 다가선다
    if (far > AAM.range * 0.9) {
      const d = unit(sub(m, this.me));
      const go = far - AAM.range * 0.7;
      this.place(this.me.x + d.x * go, this.me.y + d.y * go, this.me.z + d.z * go);
    }
    this.lock = { id: m.id, gauge: 1 };
    return m.id;
  }
  threat(kind: Threat): number | null {
    if (!this.flying) return null;
    const { me } = this;
    if (kind === 'sam') return this.launchSam().id;
    const from = kind === 'ace' ? 'ace' : 'raider';
    const who = this.alive.find((f) => f.role === from);
    const d = dirFromAngles(me.yaw + 0.5, 0.05);
    const at = who && gap(who, me) < 2300 ? who : { x: me.x + d.x * 1500, y: me.y + 40, z: me.z + d.z * 1500 };
    return this.hunt(from, { x: at.x, y: at.y, z: at.z }, sub(me, at)).id;
  }
  kill(id: number): boolean {
    const f = this.marks.find((x) => x.id === id);
    if (!f) return false;
    this.strike(id, 999, 'gun', f);
    return true;
  }
  /** 남은 목표를 모두 치우고 갑판에 세운다 */
  complete(): void {
    if (this.over) return;
    for (const f of [...this.alive]) this.strike(f.id, 999, 'missile', f);
    if (this.ship.state === 'up') this.strike(SHIP.id, 999, 'missile', this.ship);
    this.missiles = [];
    if (this.phase !== 'ending') this.go('ending');
    this.phaseT = LAND.end;
    this.recover();
  }
  record() {
    return {
      kills: this.kills, gunKills: this.gunKills, missileHits: this.missileHits, missilesFired: this.missilesFired, accuracy: this.shots ? this.shotsHit / this.shots : 0,
      deceived: this.deceived, evaded: this.evaded, hitCount: this.hitCount, hull: Math.ceil(this.hull), fuel: Math.round(this.fuel), sec: this.time,
    };
  }
}
