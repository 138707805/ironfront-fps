import { compass } from './aafar';
import { makeBrain } from './ai';
import { astray } from './squad';
import { Agility, dodgeOdds, Rounds, Weave } from './droneevade';
import { gap } from './flight';
import type { Foe } from './fpvdroner';
import { clamp, dirFromAngles, mulberry32, wrapAngle, yawTo, type Rng, type Vec3 } from './math';
import { makeBody, PHYS } from './physics';
import { BOT_VS_PLAYER, type Sim, type Soldier } from './sim';
import { blocked, type Solid } from './solids';
import { cornersBetween, PATH, pathAt, pathOf, TrenchDefense, type RaidDrone, type RaidMode, type Shelter } from './trenchcuas';
import { DEPTH, DUGOUTS, inTrench, LANES, PARKED, roomAt, ROOF_TOP, underRoof } from './trenchmap';
import { damageAt } from './weapons';

/**
 * 제병협동 참호 방어전. 포격 → 전차 → 침투 보병 → 드론 떼 → 총공세가 차례로 참호선을 흔든다.
 * 드론의 길과 방어망은 TrenchDefense를 그대로 쓰고, 여기서는 포탄·전차·보병과 국면의 박자를 더한다.
 */
export const WAR_PHASES = ['barrage', 'armor', 'infiltrate', 'swarm', 'clear'] as const;
export type WarPhase = (typeof WAR_PHASES)[number];
export const isWarPhase = (v: unknown): v is WarPhase => WAR_PHASES.includes(v as WarPhase);
export const WAR_NAME: Record<WarPhase, string> = { barrage: '교차 포격', armor: '전차 돌파', infiltrate: '참호 침투', swarm: '드론 떼', clear: '마지막 총공세' };
export const WAR_GOAL: Record<WarPhase, string> = {
  barrage: '휘슬이 들리면 덮개 밑으로 숨어 포격을 버티세요',
  armor: '드론과 포격 요청으로 전차를 참호 앞에서 멈추세요',
  infiltrate: '참호로 들어온 적 보병을 몰아내세요',
  swarm: '산탄총·그물·요격기로 드론을 막고 덮개로 피하세요',
  clear: '한꺼번에 몰려온 적을 모두 막아 내세요',
};

export const WAR = {
  /** 플레이어가 서는 자리와 참호선의 체력 */
  start: { x: -1, z: 0 },
  line: 100,
  /** 국면 사이의 숨 고르기(초)와 그동안 메우는 참호선 */
  rest: 4,
  mend: 14,
  /** 교차 포격: 줄 사이의 간격(초), 한 줄의 발수와 발 사이의 거리(m)·시간(초), 떨어지기 전 휘슬의 길이 */
  rake: { salvos: 7, every: 3.6, shells: 7, step: 6.2, beat: 0.28, warn: 2.1, last: 3 },
  shell: { blast: 7.5, hit: { open: 104, trench: 30, net: 30, roof: 3 }, low: 0.5, corner: 0.35, berm: 0.6, line: 1.1 },
  /** 아군 포격 요청 */
  call: { count: 3, delay: 5, shells: 9, beat: 0.24, spread: 6.5, cooldown: 12, blast: 9, damage: 105, near: 14, far: 92, snap: 0.1 },
  /** 돌파하는 전차 */
  tank: { hp: 110, speed: 3.1, from: -52, lanes: LANES, gun: 6.4, aim: 1.3, hit: 58, blast: 5, crush: 1.5, waves: [2, 1] },
  /** 아군 전차의 지원 사격 */
  ally: { posts: [[-24, 19], [30, 18]], gun: 7, damage: 38 },
  /** 참호로 들어오는 보병과 곁을 지키는 아군 */
  foot: { count: 8, off: 44, post: 1.4, drain: 0.45, clear: 4,
    /** 두 조로 나뉘어 온다. 뒤 조는 이만큼 지나거나 앞 조가 거의 쓰러지면 움직인다. */
    second: 14,
    /** 한 번에 뛰는 거리(m), 멈춰 살피는 시간(초), 더 다가가지 않는 거리(m) */
    bound: 9, halt: 2.6, close: 5,
    /** 참호를 달려온 직후라 사격 솜씨가 떨어진다 */
    skill: 0.35,
    /** 이보다 먼 들판 너머에서는 hush초가 지난 뒤, 가장 가까운 하나가 멈춰 선 동안에만 플레이어를 쏜다 */
    reach: 17, hush: 5 },
  /** 들판의 적 진지: 고개를 내민 채 grace초가 지나면 every초마다 한 발씩 온다. 총좌는 모래주머니가 반을 막는다. */
  sniper: { above: 0.25, grace: 1.6, every: 1.15, range: 62, odds: 0.3, hit: 9, body: 0.75, bags: 0.5 },
  mates: [[-6, 0], [16, 9], [-24, -5]],
  /** 드론 떼의 파도 수와 그 앞의 보급 */
  swarm: { waves: 3, net: 3, awl: 3 },
  /** 적 포진지. 살아 있는 수만큼 포격이 촘촘하다. */
  batteries: [[-52, -51], [24, -52]],
  /** 드론이 기존보다 이만큼 빠르고, 길에서 이만큼(m) 벌어지며 꺾는다 */
  pace: { approach: 1.6, enter: 1.2, chase: 1.15, strike: 1.45, search: 1, tank: 1.4 } as Partial<Record<RaidMode, number>>,
  sway: { approach: 3.8, enter: 0.5, chase: 0.24, strike: 0.8, search: 0.12, tank: 1.6 } as Partial<Record<RaidMode, number>>,
  /** 숨은 병사가 내 포격에 휘말리는 거리는 봐주지 않는다 */
  friendly: 0.7,
} as const;

/** 포탄이 near미터 옆에 떨어졌을 때의 피해. 꺾인 참호는 폭발을 막고, 들판에 떨어진 것은 흙둑이 받는다. */
export function shellDamage(where: Shelter, near: number, o: { low?: boolean; corners?: number; berm?: boolean } = {}): number {
  const { blast, hit, low, corner, berm } = WAR.shell;
  if (near >= blast) return 0;
  const cover = where === 'trench' || where === 'net';
  return hit[where] * clamp(1.15 - near / blast, 0.15, 1) * (cover && o.low ? low : 1) * (cover && o.corners ? corner : 1) * (cover && o.berm ? berm : 1);
}
/** 아군 포탄이 적에게 주는 피해 */
export const salvoDamage = (far: number): number => (far >= WAR.call.blast ? 0 : WAR.call.damage * (1 - (far / WAR.call.blast) ** 2));

/** 들판 바로 위의 눈높이에서는 고개를 조금만 들어도 시선이 수십 미터씩 미끄러진다. 이 높이까지는 시선의 각만으로 거리를 정한다. */
const LEVEL = DEPTH + 1;
/** 보는 쪽이 들판과 만나는 자리. 참호 안에서는 올려다볼수록 멀다. */
export function groundOf(eye: Vec3, yaw: number, pitch: number): Vec3 {
  const d = dirFromAngles(yaw, pitch);
  const flat = Math.hypot(d.x, d.z) || 1e-6;
  const reach = eye.y < LEVEL ? 18 + (pitch + 0.1) * 160 : d.y < -0.004 ? ((DEPTH - eye.y) / d.y) * flat : WAR.call.far;
  const [dx, dz] = [d.x / flat, d.z / flat];
  // 들판의 끝에 걸리면 방향은 두고 거리만 줄인다
  const edge = (from: number, dir: number, max: number): number => (Math.abs(dir) < 1e-9 ? Infinity : Math.max(0, (Math.sign(dir) * max - from) / dir));
  const far = Math.min(clamp(reach, WAR.call.near, WAR.call.far), edge(eye.x, dx, 76), edge(eye.z, dz, 54));
  return { x: clamp(eye.x + dx * far, -76, 76), y: DEPTH, z: clamp(eye.z + dz * far, -54, 54) };
}

export interface Shell {
  id: number;
  x: number;
  z: number;
  /** 떨어지기까지 남은 시간 */
  eta: number;
  foe: boolean;
  told: boolean;
}
export interface WarTank {
  foe: Foe;
  lane: number;
  /** 주포를 다시 쏘기까지, 겨누는 중인 시간 */
  gunT: number;
  aimT: number;
  aim: Vec3 | null;
  breached: boolean;
  downAt: number;
  /** 탄과 드론을 막는 차체. 전차와 함께 움직인다. */
  solid: Solid;
}
/** 침투 보병 하나의 전진: 지금 자리에서 살핀 시간 */
interface Bound {
  wait: number;
  /** 뒤 조라서 아직 기다리는 중 */
  held: boolean;
}
export type WarEvent =
  | { t: 'phase'; phase: WarPhase; no: number }
  | { t: 'rest'; phase: WarPhase }
  | { t: 'whistle'; at: Vec3; sec: number; foe: boolean }
  | { t: 'shell'; at: Vec3; foe: boolean; deep: boolean }
  | { t: 'struck'; where: Shelter; n: number; at: Vec3; by: 'shell' | 'tank' }
  | { t: 'call'; at: Vec3; bearing: number; dist: number }
  | { t: 'count'; n: number }
  | { t: 'salvo'; at: Vec3 }
  | { t: 'armor'; n: number }
  | { t: 'sight'; at: Vec3 }
  | { t: 'cannon'; from: Vec3; to: Vec3; foe: boolean; hit: boolean }
  | { t: 'tankhit'; at: Vec3; hp: number }
  | { t: 'tankdown'; at: Vec3; left: number }
  | { t: 'breach'; at: Vec3 }
  | { t: 'raiders'; n: number }
  | { t: 'second'; n: number }
  | { t: 'snipe'; from: Vec3; to: Vec3; hit: boolean }
  | { t: 'mark'; at: Vec3; kind: Foe['kind']; left: number }
  | { t: 'cleared'; what: WarPhase };

export class TrenchWar extends TrenchDefense {
  phase: WarPhase = 'barrage';
  /** 이 국면에 들어와 지난 시간. 음수면 숨 고르는 중이다. */
  phaseT = 0;
  line: number = WAR.line;
  why: 'line' | 'down' | null = null;
  readonly shells: Shell[] = [];
  readonly tanks: WarTank[] = [];
  readonly craters: { x: number; z: number; r: number; y: number }[] = [];
  readonly allies = WAR.ally.posts.map(([x, z], i) => ({ x: x!, z: z!, gunT: 3 + i * 3.4, shotAt: -9, yaw: 0 }));
  /** 포격 요청: 남은 수, 다시 부르기까지, 떨어지는 중인 것 */
  readonly battery = { left: WAR.call.count as number, cooldown: 0, called: null as { at: Vec3; t: number; bearing: number; dist: number } | null };
  readonly war = { salvos: 0, impacts: 0, armor: 0, infantry: 0, calls: 0, shellHits: 0, breaches: 0, rounds: 0, rifleHits: 0, posts: 0, hurt: 0 };
  readonly news: WarEvent[] = [];
  /** 침투한 적 병사 */
  raiders: Soldier[] = [];
  private entered = false;
  /** 전장의 충돌 상자들. 전차의 차체를 여기에 얹는다. */
  private walls: Solid[] = [];
  private placed = false;
  private serial0 = 0;
  private rakeT = 1.2;
  private rakes = 0;
  private sent = 0;
  private postT = 0;
  /** 지금 침투에서 이미 전과로 센 수 */
  private felled = 0;
  private bounds = new Map<Soldier, Bound>();
  private released = true;
  /** 곁을 지키는 아군과 저마다의 자리 */
  private mates: { s: Soldier; x: number; z: number }[] = [];
  private hiding = false;
  /** 고개를 내밀고 있던 시간, 다음 저격까지 */
  private seenT = 0;
  private snipeT = 0;
  /** 새로 더한 규칙의 주사위. 기존 주사위의 차례를 건드리지 않는다. */
  private readonly dice: Rng;
  private readonly wounds = new WeakSet<object>();
  private strayT = 9;
  private readonly weaves = new Map<number, Weave>();
  private readonly nimble = new Agility();
  /** 내가 쏜 소총탄. 조준선이 아니라 날아간 탄이 드론에 닿아야 한다. */
  readonly rounds = new Rounds();

  constructor(seed = 5) {
    super(seed);
    this.dice = mulberry32(seed ^ 0x6b43);
    this.scenic = false;
    this.waves = false;
    this.fpv.available = 4;
    // 처음부터 서 있던 전차는 돌파하는 전차에게 자리를 내준다
    this.clearFoes('tank');
    for (const [x, z] of WAR.batteries) this.addFoe('battery', x!, z!, 90);
    // 싸움이 오래된 들판이라 구덩이가 이미 패어 있다
    for (let i = 0; i < 16; i++) {
      const [x, z] = [(this.roll() - 0.5) * 140, -12 - this.roll() * 34];
      if (!inTrench(x, z)) this.dig(x, z, 1.4 + this.roll() * 1.5);
    }
  }
  /** 구덩이의 흙 테두리는 반지름보다 넓다. 참호 위로 뻗지 않게 줄인다. */
  private dig(x: number, z: number, r: number): void {
    this.craters.push({ x, z, y: DEPTH, r: Math.max(0.05, Math.min(r, roomAt(x, z) / 1.25)) });
  }
  private clearFoes(kind: Foe['kind']): void {
    const { foes } = this.fpv;
    for (let i = foes.length - 1; i >= 0; i--) if (foes[i]!.kind === kind) foes.splice(i, 1);
    if (this.fpv.target?.kind === kind) this.fpv.target = null;
  }
  private addFoe(kind: Foe['kind'], x: number, z: number, hp: number): Foe {
    const f: Foe = { id: 100 + this.serial0++, kind, x, y: DEPTH, z, hp, yaw: Math.PI, shotAt: -9 };
    this.fpv.foes.push(f);
    return f;
  }
  get armor(): WarTank[] {
    return this.tanks.filter((t) => t.foe.hp > 0);
  }
  get guns(): number {
    return this.fpv.foes.filter((f) => f.kind === 'battery' && f.hp > 0).length;
  }
  get afoot(): number {
    return this.raiders.filter((s) => s.alive).length;
  }
  /** 들판에 선 아군 전차들 */
  get guards(): { x: number; z: number }[] {
    return PARKED.filter((_, i) => i || this.tank.hp > 0).map(({ x, z }) => ({ x, z }));
  }
  get stageNo(): number {
    return WAR_PHASES.indexOf(this.phase) + 1;
  }
  get resting(): boolean {
    return this.phaseT < 0;
  }
  /** 드론 떼의 몇 번째 파도인지. 규칙의 파도 번호는 둘째 난도에서 시작하므로 하나 적게 센다. */
  get round(): number {
    return clamp(this.wave - 1, 0, WAR.swarm.waves);
  }
  /** 숨은 곳에서 고개를 들판 위로 내밀었는지. 적 진지가 볼 수 있다. */
  exposed(p: Soldier): boolean {
    return p.y + p.height - 0.2 > DEPTH + WAR.sniper.above && this.shelter(p) !== 'roof';
  }
  /** 지금 국면에서 남은 일 한마디 */
  get status(): string {
    const { rake, swarm } = WAR;
    switch (this.phase) {
      case 'barrage':
        return `포격 ${Math.min(this.rakes, rake.salvos)}/${rake.salvos}줄`;
      case 'armor': {
        const near = Math.min(...this.armor.map((t) => TrenchWar.stopAt(t.lane) - t.foe.z));
        return !this.armor.length ? '다음 전차 접근 중' : near < 0.5 ? '전차가 참호에 닿음' : `참호까지 ${Math.ceil(near)}m`;
      }
      case 'infiltrate':
        return `남은 보병 ${this.afoot}명`;
      case 'swarm':
        return `드론 ${this.round}/${swarm.waves}파`;
      case 'clear':
        return `남은 적 ${this.afoot + this.armor.length + this.hot.length}`;
    }
  }
  /** 이 국면을 얼마나 막아 냈는지 0..1 */
  get progress(): number {
    const { rake, tank, foot, swarm } = WAR;
    if (this.resting) return 0;
    switch (this.phase) {
      case 'barrage':
        return clamp(this.rakes / rake.salvos, 0, 1);
      case 'armor':
        return clamp((this.tanks.length - this.armor.length) / tank.waves.reduce((a, b) => a + b, 0), 0, 1);
      case 'infiltrate':
        return 1 - this.afoot / foot.count;
      case 'swarm':
        return clamp((this.wave - 1 - (this.hot.length || this.queue.length ? 1 : 0)) / swarm.waves, 0, 1);
      case 'clear':
        return 1 - clamp((this.afoot + this.armor.length + this.hot.length) / (foot.clear + 2), 0, 1);
    }
  }

  override setup(sim: Sim): void {
    super.setup(sim);
    if (this.placed) return;
    this.placed = true;
    const { x, z } = WAR.start;
    Object.assign(sim.player, makeBody(x, 0, z), { yaw: 0, pitch: 0 });
    // 곁을 지키는 아군 셋
    const mates = sim.soldiers.filter((s) => s.team === 'ally' && s.brain);
    this.mates = WAR.mates.flatMap(([x, z], i) => (mates[i] ? [{ s: mates[i]!, x: x!, z: z! }] : []));
    for (const q of this.mates) this.stand(q.s, q.x, q.z, 3);
  }
  /** 아군은 본부에서 되살아나 떠돌지 않고, 다음 국면에 교대 병력이 제자리로 온다. 포격 중에는 가까운 덮개로 뛴다. */
  private relieve(fresh: boolean): void {
    for (const q of this.mates) {
      if (!q.s.alive) q.s.respawnT = Infinity;
      if (fresh && !q.s.alive) this.stand(q.s, q.x, q.z, 3);
    }
    const hide = this.shells.some((s) => s.foe);
    if (hide === this.hiding) return;
    this.hiding = hide;
    for (const { s, x, z } of this.mates) {
      if (!s.alive) continue;
      const roof = DUGOUTS.map((d) => ({ x: (d.x0 + d.x1) / 2, z: (d.z0 + d.z1) / 2 })).reduce((a, b) => (Math.hypot(a.x - x, a.z - z) <= Math.hypot(b.x - x, b.z - z) ? a : b));
      s.brain!.post = hide ? { ...roof, y: 0, r: 1.6 } : { x, y: 0, z, r: 3 };
      s.brain!.repathT = 0;
    }
  }
  private stand(s: Soldier, x: number, z: number, r: number, skill = s.brain!.skill): void {
    Object.assign(s, makeBody(x, 0, z), { alive: true, hp: 100, yaw: 0, pitch: 0, ads: 0, hurtAt: -99, shotAt: -99, spawnAt: -99, respawnT: Infinity });
    s.loadout.refill();
    s.loadout.slot.reserve = Infinity;
    s.brain = makeBrain(skill);
    s.brain.post = { x, y: 0, z, r };
  }

  /* ---------- 국면 ---------- */
  /** 국면 하나를 처음부터 연다. rest면 숨을 고른 뒤 시작한다. */
  enterPhase(phase: WarPhase, rest: number = 0): void {
    // 이어지는 국면이 아니라 바로 뛰어든 것이면 앞 국면의 적과 포탄을 남기지 않는다
    if (!rest) this.sweep();
    this.phase = phase;
    this.phaseT = -rest;
    this.entered = false;
    if (rest) this.news.push({ t: 'rest', phase });
  }
  private sweep(): void {
    for (const t of this.tanks) this.scrap(t);
    this.tanks.length = this.shells.length = 0;
    this.clearFoes('tank');
    this.disband();
    this.battery.called = null;
    this.waves = false;
    this.wave = 0;
    this.sent = 0;
  }
  /** 살아 있는 보병과 드론을 전과로 세지 않고 치운다 */
  private disband(): void {
    for (const s of this.raiders) if (s.alive) Object.assign(s, { alive: false, hp: 0, respawnT: Infinity, diedAt: -99 });
    this.raiders = [];
    this.queue = [];
    for (const d of this.raid) if (d.hot) Object.assign(d, { hot: false, mode: 'gone' });
  }
  private open(sim: Sim): void {
    this.entered = true;
    this.relieve(true);
    this.news.push({ t: 'phase', phase: this.phase, no: this.stageNo });
    const { phase } = this;
    // 첫 휘슬까지 덮개를 찾을 틈을 준다
    if (phase === 'barrage' || phase === 'clear') [this.rakeT, this.rakes] = [4, 0];
    if (phase === 'armor') [this.sent, this.strayT] = [0, 16];
    if (phase === 'infiltrate') this.storm(sim, WAR.foot.count);
    if (phase === 'swarm') {
      this.supply();
      this.wave = 1;
      this.waves = true;
      this.startWave();
    }
    if (phase === 'clear') {
      this.supply();
      this.muster(1);
      this.storm(sim, WAR.foot.clear);
      this.strayT = 7;
    }
  }
  /** 숨 고르는 동안의 보급 */
  private supply(): void {
    const { swarm } = WAR;
    this.cuas.netgun.charges = Math.max(this.cuas.netgun.charges, swarm.net);
    this.cuas.interceptors.left = Math.max(this.cuas.interceptors.left, swarm.awl);
    this.cuas.cdef.ammo = 100;
    this.cuas.shotgun.ammo = Math.max(this.cuas.shotgun.ammo, 8);
  }
  private get repelled(): boolean {
    switch (this.phase) {
      case 'barrage':
        return this.rakes >= WAR.rake.salvos && !this.shells.some((s) => s.foe);
      case 'armor':
        return this.sent >= WAR.tank.waves.length && !this.armor.length;
      case 'infiltrate':
        return !this.afoot;
      case 'swarm':
        return this.wave > WAR.swarm.waves && !this.queue.length && !this.hot.length;
      case 'clear':
        return this.phaseT > 8 && !this.afoot && !this.armor.length && !this.hot.length;
    }
  }
  private nextPhase(): void {
    const { phase } = this;
    this.news.push({ t: 'cleared', what: phase });
    const next = WAR_PHASES[this.stageNo];
    this.waves = false;
    if (!next) return this.finish();
    // 드론 둘과 포격 한 번을 새로 받는다
    this.fpv.available += 2;
    this.battery.left++;
    this.line = Math.min(WAR.line, this.line + WAR.mend);
    this.enterPhase(next, WAR.rest);
  }
  /** 지금 국면을 통째로 치우고 다음으로 넘긴다 (자동 검증용) */
  skip(): void {
    // 건너뛴 전차는 잔해로 남지만 전과로 세지 않는다
    for (const t of this.armor) [t.foe.hp, t.downAt] = [0, this.time];
    this.disband();
    this.shells.length = 0;
    if (this.entered) this.nextPhase();
    this.phaseT = 0;
  }

  override step(sim: Sim, dt: number): void {
    const { over } = this;
    this.wage(sim, dt);
    // 저격과 전차포까지 다 맞은 뒤에 센다
    for (const e of sim.events) if (e.t === 'hit' && e.victim === sim.player && !this.wounds.has(e)) {
      this.wounds.add(e);
      this.war.hurt++;
    }
    // 포탄과 드론은 이 단계 안에서 맞힌다. 다음 단계는 오지 않으므로 여기서 바로 끝을 적는다.
    if (!this.over && !sim.player.alive) {
      this.failed = true;
      this.events.push({ t: 'fail' });
    }
    if (!over && this.failed) this.why ??= 'down';
  }
  private wage(sim: Sim, dt: number): void {
    this.walls = sim.solids;
    super.step(sim, dt);
    const p = sim.player;
    this.nimble.step(dt, this.fpv.vx, this.fpv.vy, this.fpv.vz);
    this.fpv.dodge = dodgeOdds(this.nimble.level);
    for (const d of this.rounds.step(dt, this.hot, this.hides)) {
      this.war.rifleHits++;
      this.cuas.hurt(d, 1, 'guns');
    }
    this.fallShells(sim, dt);
    this.summon(sim, dt);
    this.relieve(false);
    if (this.over) return;
    this.phaseT += dt;
    this.apart(sim);
    this.snipe(sim, dt);
    if (this.phaseT < 0) return;
    if (!this.entered) this.open(sim);
    this.rakeOver(p, dt);
    this.drive(sim, dt);
    this.support(dt);
    this.press(sim, dt);
    this.strays(p, dt);
    if (this.repelled) this.nextPhase();
    if (this.line <= 0 && !this.over) {
      this.line = 0;
      this.failed = true;
      this.why = 'line';
      this.events.push({ t: 'fail' });
    }
  }
  /** 참호선이 깎인다 */
  wear(n: number): void {
    this.line = Math.max(0, this.line - n);
  }

  /* ---------- 드론: 빠르고 꺾는다 ---------- */
  protected override fly(d: RaidDrone, sim: Sim, dt: number): void {
    const pace = d.hot ? WAR.pace[d.mode] : undefined;
    if (!pace) return super.fly(d, sim, dt);
    let w = this.weaves.get(d.id);
    if (!w) this.weaves.set(d.id, (w = new Weave(this.roll)));
    const was = { x: d.x, y: d.y, z: d.z };
    // 길의 규칙은 흔들림을 뺀 자리에서 셈한다
    d.x -= w.off.x;
    d.y -= w.off.y;
    d.z -= w.off.z;
    super.fly(d, sim, dt * pace);
    if (!d.hot) return;
    const off = w.step(dt, WAR.sway[d.mode] ?? 0, yawTo(d.vx, d.vz));
    d.x += off.x;
    d.y = Math.max(0.4, d.y + off.y);
    d.z += off.z;
    [d.vx, d.vy, d.vz] = [(d.x - was.x) / dt, (d.y - was.y) / dt, (d.z - was.z) / dt];
  }
  override etaOf(d: RaidDrone, p: Vec3): number {
    return super.etaOf(d, p) / (WAR.pace[d.mode] ?? 1);
  }
  /** 소총은 탄을 날려 보낸다. 앞질러 겨눠도 꺾으면 빗나간다. */
  protected override shoot(sim: Sim): void {
    for (const e of sim.events) {
      if (e.t !== 'shot' || e.who !== sim.player || this.fired.has(e)) continue;
      this.fired.add(e);
      this.war.rounds++;
      const eye = sim.eye(sim.player);
      const { def } = sim.player.loadout;
      for (const at of e.impacts) {
        this.rounds.fire(eye, at);
        this.pierce(eye, at, (far) => damageAt(def, far, 'body'));
      }
    }
  }
  /** 소총탄이 들판 너머의 보병과 총좌를 맞힌다. 가장 먼저 걸리는 하나만 다친다. */
  private pierce(eye: Vec3, at: Vec3, hurt: (far: number) => number): void {
    const { body, bags } = WAR.sniper;
    const far = gap(at, eye) || 1;
    const d = { x: (at.x - eye.x) / far, y: (at.y - eye.y) / far, z: (at.z - eye.z) / far };
    const hit = this.fpv.alive.filter((f) => f.kind === 'squad' || f.kind === 'nest').map((f) => {
      const to = { x: f.x - eye.x, y: f.y + 0.95 - eye.y, z: f.z - eye.z };
      const along = to.x * d.x + to.y * d.y + to.z * d.z;
      return { f, along, side: Math.hypot(to.x - d.x * along, to.z - d.z * along), up: Math.abs(to.y - d.y * along) };
    }).filter((q) => q.along > 0 && q.along < far + 1.5 && q.side < body && q.up < 1).sort((a, b) => a.along - b.along)[0];
    if (!hit) return;
    const { f } = hit;
    this.batter(f, hurt(hit.along) * (f.kind === 'nest' ? bags : 1));
    this.news.push({ t: 'mark', at: { x: f.x, y: f.y + 1, z: f.z }, kind: f.kind, left: f.hp });
  }
  /** 고개를 내밀고 있으면 살아 있는 적 진지가 쏜다. 숙이거나 덮개로 들어가면 멎는다. */
  private snipe(sim: Sim, dt: number): void {
    const { grace, every, range, odds, hit } = WAR.sniper;
    const p = sim.player;
    // 드론을 모는 동안에는 몸을 숙이고 있다
    this.seenT = p.alive && !this.resting && !this.fpv.watching && this.exposed(p) ? this.seenT + dt : Math.max(0, this.seenT - dt * 2);
    this.snipeT -= dt;
    if (this.seenT < grace || this.snipeT > 0) return;
    this.snipeT = every * (0.7 + this.dice() * 0.7);
    const eye = sim.eye(p);
    const foes = this.fpv.alive.filter((f) => (f.kind === 'squad' || f.kind === 'nest') && Math.hypot(f.x - p.x, f.z - p.z) < range && !blocked({ x: f.x, y: f.y + 1.3, z: f.z }, eye, sim.solids));
    const f = foes[Math.floor(this.dice() * foes.length)];
    if (!f) return;
    const from = { x: f.x, y: f.y + 1.3, z: f.z };
    f.yaw = yawTo(p.x - f.x, p.z - f.z);
    f.shotAt = this.time;
    const on = this.dice() < odds * (Math.hypot(p.vx, p.vz) > 3 ? 0.6 : 1);
    const miss = on ? 0 : 1.2;
    const to = { x: eye.x + (this.dice() - 0.5) * miss * 2, y: eye.y + miss * (0.3 + this.dice() * 0.5), z: eye.z + (this.dice() - 0.5) * miss };
    this.news.push({ t: 'snipe', from, to, hit: on });
    if (on) sim.damage(p, hit / BOT_VS_PLAYER, sim.soldiers.find((q) => q.team === 'enemy')!, false, 'rifle', from);
  }
  /** 몸이 겹치면 봇이 비켜선다 */
  private apart(sim: Sim): void {
    const p = sim.player;
    const body = PHYS.radius * 2 + 0.1;
    if (!p.alive) return;
    for (const s of sim.soldiers) {
      if (s === p || !s.alive || Math.abs(s.y - p.y) > 1.5) continue;
      const [dx, dz] = [s.x - p.x, s.z - p.z];
      const far = Math.hypot(dx, dz);
      if (far >= body) continue;
      const [ux, uz] = far > 0.01 ? [dx / far, dz / far] : [1, 0];
      // 벽에 막히면 옆으로 비킨다
      for (const [x, z] of [[ux, uz], [Math.sign(ux) || 1, 0], [0, Math.sign(uz) || 1], [-ux, -uz]] as const) {
        const at = { x: p.x + x * body, z: p.z + z * body };
        if (!inTrench(at.x, at.z, PHYS.radius)) continue;
        Object.assign(s, at);
        break;
      }
    }
  }
  /** 다른 국면에도 가끔 한 대씩 온다 */
  private strays(p: Vec3, dt: number): void {
    if (this.phase !== 'armor' && this.phase !== 'clear') return;
    if ((this.strayT -= dt) > 0 || this.hot.length > 1) return;
    this.strayT = this.phase === 'clear' ? 16 : 22;
    if (this.phase === 'clear' && this.phaseT > 45) return;
    this.spawn(p, this.roll() < 0.3 ? 'fiber' : 'wireless');
  }

  /* ---------- 포병 ---------- */
  /** 줄지어 걸어 들어오는 포격. 두 포대가 번갈아 참호를 따라, 또 가로질러 쏜다. */
  private rakeOver(p: Vec3, dt: number): void {
    const { rake } = WAR;
    const total = this.phase === 'barrage' ? rake.salvos : this.phase === 'clear' ? rake.last : 0;
    if (this.rakes >= total || (this.rakeT -= dt) > 0) return;
    // 포진지를 부수면 그만큼 뜸해진다
    this.rakeT = rake.every * (this.phase === 'clear' ? 2.6 : 1) * [2, 1.45, 1][this.guns]!;
    this.rake(p, this.rakes++ % 2 === 0);
  }
  rake(p: Vec3, along: boolean): void {
    const { rake } = WAR;
    const s = this.roll() < 0.5 ? -1 : 1;
    // 셋째·넷째 발이 플레이어 둘레에 떨어지게 민다
    const mid = (this.roll() - 0.5) * 7;
    for (let i = 0; i < rake.shells; i++) {
      const u = (i - 3) * rake.step * s + mid;
      const v = (this.roll() - 0.5) * 6;
      const [x, z] = along ? [p.x + u, p.z + v] : [p.x + v + u * 0.35, p.z + u];
      this.shellAt(clamp(x, -74, 74), clamp(z, -52, 50), rake.warn + i * rake.beat, true);
    }
    this.war.salvos++;
  }
  private shellAt(x: number, z: number, eta: number, foe: boolean): void {
    this.shells.push({ id: this.serial0++, x, z, eta, foe, told: false });
  }
  private fallShells(sim: Sim, dt: number): void {
    for (const s of this.shells) {
      s.eta -= dt;
      if (!s.told && s.eta < 1.9) {
        s.told = true;
        this.news.push({ t: 'whistle', at: { x: s.x, y: DEPTH, z: s.z }, sec: s.eta, foe: s.foe });
      }
      if (s.eta <= 0) this.land(sim, s);
    }
    for (let i = this.shells.length - 1; i >= 0; i--) if (this.shells[i]!.eta <= 0) this.shells.splice(i, 1);
  }
  private land(sim: Sim, s: Shell): void {
    const deep = inTrench(s.x, s.z);
    // 덮개에 떨어진 것은 지붕 위에서 터진다
    const at = { x: s.x, y: underRoof(s.x, s.z) ? ROOF_TOP : deep ? 0 : DEPTH, z: s.z };
    this.war.impacts++;
    this.news.push({ t: 'shell', at, foe: s.foe, deep });
    if (!deep) {
      this.dig(s.x, s.z, 1.5 + this.roll());
      if (this.craters.length > 48) this.craters.shift();
    }
    if (s.foe && deep && !this.over) this.wear(WAR.shell.line);
    this.caught(sim, at, s.foe ? 1 : WAR.friendly, 'shell');
    if (s.foe) return;
    for (const f of this.fpv.alive) {
      const n = salvoDamage(Math.hypot(f.x - at.x, f.z - at.z));
      if (n) this.batter(f, n);
    }
    for (const r of this.raiders) if (r.alive) {
      const n = salvoDamage(Math.hypot(r.x - at.x, r.z - at.z)) * (deep ? 1 : 0.4);
      if (n) sim.damage(r, n, sim.player, false, 'grenade', at);
    }
  }
  /** 폭발에 휘말린 플레이어 */
  private caught(sim: Sim, at: Vec3, k: number, by: 'shell' | 'tank'): void {
    const p = sim.player;
    if (!p.alive || this.over) return;
    const near = Math.hypot(at.x - p.x, at.z - p.z);
    const where = this.shelter(p);
    const deep = at.y < DEPTH;
    const corners = deep ? cornersBetween(pathOf(at.x, at.z).s, pathOf(p.x, p.z).s) : 0;
    const n = shellDamage(where, near, { low: p.crouch || p.slideT > 0, corners, berm: !deep }) * k;
    if (n < 0.5) return;
    this.war.shellHits++;
    this.struck++;
    this.news.push({ t: 'struck', where, n, at, by });
    sim.damage(p, n / BOT_VS_PLAYER, sim.soldiers.find((q) => q.team === 'enemy')!, false, 'grenade', at);
  }
  /** 적 진지나 전차를 깎는다. 쓰러뜨리면 전과로 친다. */
  batter(f: Foe, n: number): void {
    if (f.hp <= 0) return;
    f.hp = Math.max(0, f.hp - n);
    if (!f.hp) {
      if (f.kind !== 'tank') this.war.posts++;
      this.fpv.events.push({ t: 'kill', foe: f });
    }
    else if (f.kind === 'tank') this.news.push({ t: 'tankhit', at: { x: f.x, y: f.y + 1.6, z: f.z }, hp: f.hp });
  }

  /* ---------- 포격 요청 ---------- */
  /** 겨눈 자리. 둘레에 전차가 있으면 포탄이 닿을 때의 자리로 앞질러 잡는다. */
  plot(eye: Vec3, yaw: number, pitch: number): { at: Vec3; bearing: number; dist: number; tank: boolean } {
    let at = groundOf(eye, yaw, pitch);
    // 참호에서는 거리를 맞추기 어렵다. 전차 쪽을 보고 있기만 해도 그 전차를 잡는다.
    const near = this.armor.map((t) => ({ t, far: Math.hypot(t.foe.x - at.x, t.foe.z - at.z), off: Math.abs(wrapAngle(yawTo(t.foe.x - eye.x, t.foe.z - eye.z) - yaw)) })).filter((q) => q.far < 14 || q.off < WAR.call.snap).sort((a, b) => a.off - b.off)[0];
    const tank = !!near;
    if (tank) {
      const { foe, lane } = near.t;
      at = { x: foe.x, y: DEPTH, z: Math.max(foe.z, Math.min(TrenchWar.stopAt(lane), foe.z + WAR.tank.speed * (WAR.call.delay + 1.2))) };
    }
    return { at, bearing: compass(eye, at), dist: Math.hypot(at.x - eye.x, at.z - eye.z), tank };
  }
  /** 보는 자리에 포격을 부른다. 못 부르면 까닭을 돌려준다. */
  call(from: Vec3, at: Vec3): 'ok' | 'empty' | 'busy' {
    const b = this.battery;
    if (b.called || b.cooldown > 0) return 'busy';
    if (!b.left || this.over) return 'empty';
    b.left--;
    this.war.calls++;
    const bearing = compass(from, at);
    const dist = Math.hypot(at.x - from.x, at.z - from.z);
    b.called = { at: { ...at }, t: WAR.call.delay, bearing, dist };
    this.news.push({ t: 'call', at: { ...at }, bearing, dist });
    return 'ok';
  }
  private summon(_: Sim, dt: number): void {
    const b = this.battery;
    b.cooldown = Math.max(0, b.cooldown - dt);
    const c = b.called;
    if (!c) return;
    const was = Math.ceil(c.t);
    c.t -= dt;
    const now = Math.ceil(c.t);
    if (now < was && now > 0 && now <= 3) this.news.push({ t: 'count', n: now });
    if (c.t > 0) return;
    const { shells, beat, spread, cooldown } = WAR.call;
    this.news.push({ t: 'salvo', at: c.at });
    for (let i = 0; i < shells; i++) {
      const a = this.roll() * Math.PI * 2;
      const r = Math.sqrt(this.roll()) * spread * (i ? 1 : 0.2);
      this.shellAt(c.at.x + Math.cos(a) * r, c.at.z + Math.sin(a) * r, 0.5 + i * beat, false);
    }
    b.called = null;
    b.cooldown = cooldown;
  }

  /* ---------- 전차 ---------- */
  /** 전차 n대를 들판 끝에 세운다 */
  muster(n: number): void {
    const { hp, from, lanes, gun } = WAR.tank;
    for (let i = 0; i < n; i++) {
      const lane = lanes[this.tanks.length % lanes.length]!;
      const foe = this.addFoe('tank', lane, from, hp);
      const solid: Solid = { x0: lane - 1.5, x1: lane + 1.5, y0: DEPTH, y1: DEPTH + 2.2, z0: from - 2.9, z1: from + 2.9, mat: 'metal' };
      this.tanks.push({ foe, lane, gunT: gun * (0.7 + i * 0.4), aimT: 0, aim: null, breached: false, downAt: -1, solid });
      this.walls.push(solid);
    }
    this.news.push({ t: 'armor', n });
  }
  /** 전차가 멈추는 참호 앞 */
  static stopAt(x: number): number {
    let z = 60;
    for (let s = 0; s < PATH; s += 1.5) {
      const p = pathAt(s);
      if (Math.abs(p.x - x) < 2.5) z = Math.min(z, p.z);
    }
    // 차체 앞이 흉벽의 모래주머니에 닿기 직전이다
    return z - 5.9;
  }
  /** 전차의 차체를 전장에서 걷어 낸다 */
  private scrap(t: WarTank): void {
    const i = this.walls.indexOf(t.solid);
    if (i >= 0) this.walls.splice(i, 1);
  }
  private drive(sim: Sim, dt: number): void {
    const { tank } = WAR;
    if (this.phase === 'armor' && this.sent < tank.waves.length && (!this.sent || this.armor.length <= 1) && (!this.sent || this.phaseT > 14)) this.muster(tank.waves[this.sent++]!);
    const p = sim.player;
    for (const t of this.tanks) {
      const { foe } = t;
      if (foe.hp <= 0) {
        if (t.downAt >= 0) continue;
        t.downAt = this.time;
        this.war.armor++;
        this.news.push({ t: 'tankdown', at: { x: foe.x, y: foe.y + 1.6, z: foe.z }, left: this.armor.length });
        continue;
      }
      if (t.aim) {
        // 멈춰 겨누는 동안 숙일 틈이 있다
        if ((t.aimT -= dt) > 0) continue;
        const from = { x: foe.x, y: DEPTH + 1.75, z: foe.z + 3 };
        const to = t.aim;
        t.aim = null;
        foe.shotAt = this.time;
        const near = Math.hypot(to.x - p.x, to.z - p.z) < tank.blast;
        this.news.push({ t: 'cannon', from, to, foe: true, hit: near });
        this.wear(1.5);
        if (near && p.alive && !this.over) {
          const where = this.shelter(p);
          const n = (where === 'open' ? tank.hit * 1.4 : where === 'roof' ? 4 : p.crouch ? tank.hit * 0.18 : p.y > 0.3 ? tank.hit : tank.hit * 0.45);
          this.struck++;
          this.news.push({ t: 'struck', where, n, at: to, by: 'tank' });
          sim.damage(p, n / BOT_VS_PLAYER, sim.soldiers.find((q) => q.team === 'enemy')!, false, 'grenade', to);
        }
        continue;
      }
      const stop = TrenchWar.stopAt(t.lane);
      if (foe.z < stop) {
        foe.z = Math.min(stop, foe.z + tank.speed * dt);
        [t.solid.z0, t.solid.z1] = [foe.z - 2.9, foe.z + 2.9];
      } else {
        if (!t.breached) {
          t.breached = true;
          this.war.breaches++;
          this.news.push({ t: 'breach', at: { x: foe.x, y: DEPTH, z: foe.z } });
        }
        this.wear(tank.crush * dt);
      }
      if ((t.gunT -= dt) > 0) continue;
      t.gunT = tank.gun * (0.85 + this.roll() * 0.4);
      t.aimT = tank.aim;
      t.aim = { x: p.x + (this.roll() - 0.5) * 5, y: DEPTH, z: p.z - 1.4 };
      foe.yaw = yawTo(t.aim.x - foe.x, t.aim.z - foe.z);
      this.news.push({ t: 'sight', at: { x: foe.x, y: foe.y + 1.6, z: foe.z } });
    }
  }
  /** 뒤의 아군 전차가 가까운 적 전차를 쏜다 */
  private support(dt: number): void {
    for (const a of this.allies) {
      const t = this.armor.reduce<WarTank | null>((x, y) => (x && Math.hypot(x.foe.x - a.x, x.foe.z - a.z) <= Math.hypot(y.foe.x - a.x, y.foe.z - a.z) ? x : y), null);
      if (!t) continue;
      a.yaw = yawTo(t.foe.x - a.x, t.foe.z - a.z);
      if ((a.gunT -= dt) > 0) continue;
      a.gunT = WAR.ally.gun * (0.8 + this.roll() * 0.5);
      a.shotAt = this.time;
      const far = Math.hypot(t.foe.x - a.x, t.foe.z - a.z);
      const hit = this.roll() < clamp(1.05 - far / 85, 0.2, 0.7);
      const to = { x: t.foe.x + (hit ? 0 : 3.5), y: DEPTH + (hit ? 1.5 : 0.1), z: t.foe.z + (hit ? 0 : 3) };
      this.news.push({ t: 'cannon', from: { x: a.x, y: DEPTH + 1.75, z: a.z - 3 }, to, foe: false, hit });
      if (hit) this.batter(t.foe, WAR.ally.damage);
    }
  }

  /* ---------- 침투 보병 ---------- */
  /** 참호 양쪽 끝에서 n명이 두 조로 들어온다 */
  storm(sim: Sim, n: number): void {
    const bodies = sim.soldiers.filter((s) => s.team === 'enemy' && s.brain).slice(0, n);
    const { s } = pathOf(sim.player.x, sim.player.z);
    this.raiders = bodies;
    this.felled = 0;
    this.bounds.clear();
    this.released = false;
    bodies.forEach((b, i) => {
      const side = i % 2 ? 1 : -1;
      const far = WAR.foot.off + Math.floor(i / 2) * 5;
      // 한쪽 끝이 가까우면 반대쪽에서 온다
      const u = clamp(s + side * far > PATH - 2 || s + side * far < 2 ? s - side * far : s + side * far, 2, PATH - 2);
      const at = pathAt(u);
      this.stand(b, at.x, at.z, 3, Math.min(b.brain!.skill, WAR.foot.skill));
      b.yaw = yawTo(sim.player.x - at.x, sim.player.z - at.z);
      this.bounds.set(b, { wait: 0, held: i >= n / 2 });
    });
    this.postT = 0;
    this.news.push({ t: 'raiders', n: bodies.length });
  }
  /** 참호 길을 따라 모퉁이마다 멈춰 살피며 밀고 들어온다. 살아 있는 동안 참호선이 흔들린다. */
  private press(sim: Sim, dt: number): void {
    const { foot } = WAR;
    const down = this.raiders.filter((s) => !s.alive).length;
    if (down > this.felled) [this.war.infantry, this.felled] = [this.war.infantry + down - this.felled, down];
    for (const s of this.raiders) if (!s.alive) s.respawnT = Infinity;
    const { afoot } = this;
    if (!afoot) {
      this.raiders = [];
      return;
    }
    this.wear(foot.drain * dt * Math.min(1, afoot / 4));
    const first = this.raiders.filter((s) => s.alive && !this.bounds.get(s)?.held).length;
    if (!this.released && (this.phaseT > foot.second || first <= 1)) {
      this.released = true;
      for (const b of this.bounds.values()) b.held = false;
      if (afoot > first) this.news.push({ t: 'second', n: afoot - first });
    }
    this.hush(sim.player);
    if ((this.postT -= dt) > 0) return;
    this.postT = foot.post / 4;
    const me = pathOf(sim.player.x, sim.player.z).s;
    for (const s of this.raiders) {
      const b = this.bounds.get(s);
      if (!s.alive || !b || b.held) continue;
      const at = pathOf(s.x, s.z).s;
      const left = me - at;
      // 닿으면 멈춰 살핀 뒤 다음 자리로 뛴다. 못 닿고 끼어도 넷 가운데 하나의 빠르기로 시계가 가서 끝내 움직인다.
      b.wait += (astray(s.brain!.post!, s) ? 0.25 : 1) * (foot.post / 4);
      if (b.wait < foot.halt * (0.7 + (s.id % 4) * 0.2)) continue;
      b.wait = 0;
      // 코앞까지 왔는데 보이지 않으면 숨은 엄폐호 안까지 들이친다
      const near = Math.abs(left) <= foot.close + 2.5;
      s.brain!.post = near ? { x: sim.player.x, y: 0, z: sim.player.z, r: 3.2 } : { ...pathAt(at + Math.sign(left) * Math.min(foot.bound, Math.abs(left) - foot.close)), y: 0, r: 1.8 };
      s.brain!.repathT = Math.min(s.brain!.repathT, 0.2);
    }
  }
  /** 참호를 뛰는 동안에는 고개를 숙인다. 발판에 선 플레이어에게 모두가 한꺼번에 쏘지 않는다. */
  private hush(p: Soldier): void {
    const { reach, hush, halt } = WAR.foot;
    const far = this.raiders.filter((s) => s.alive && s.brain!.target === p && gap(s, p) > reach).sort((a, b) => gap(a, p) - gap(b, p));
    far.forEach((s, i) => {
      if (i || this.phaseT < hush || (this.bounds.get(s)?.wait ?? 0) < halt * 0.35) s.brain!.seenT = 0;
    });
  }
  override startWave(): void {
    super.startWave();
    const e = this.out.at(-1);
    if (e?.t === 'wave' && this.phase === 'swarm') e.no = this.round;
  }
  /** 결과 카드에 적을 까닭 */
  get reason(): string {
    return this.done ? '다섯 국면을 모두 막고 참호선을 지켰습니다.' : this.why === 'line' ? '참호선이 무너졌습니다. 전차와 침투한 보병을 더 빨리 막으세요.' : '쓰러졌습니다. 휘슬이 들리면 덮개 밑으로 숨으세요.';
  }
  report(p: Vec3) {
    const r1 = (n: number): number => Math.round(n * 10) / 10;
    const { called, left, cooldown } = this.battery;
    return {
      phase: this.phase, no: this.stageNo, name: WAR_NAME[this.phase], phaseSec: r1(this.phaseT), resting: this.resting, progress: Math.round(this.progress * 100) / 100, line: r1(this.line), why: this.why, status: this.status, wave: this.round, waves: WAR.swarm.waves,
      mates: this.mates.filter((q) => q.s.alive).length,
      shells: this.shells.length, foeShells: this.shells.filter((s) => s.foe).length, craters: this.craters.length,
      strike: { left, cooldown: r1(cooldown), called: called && { x: r1(called.at.x), z: r1(called.at.z), eta: r1(called.t), bearing: Math.round(called.bearing), dist: r1(called.dist) } },
      tanks: this.tanks.map((t) => ({ id: t.foe.id, x: r1(t.foe.x), z: r1(t.foe.z), hp: r1(t.foe.hp), breached: t.breached, aiming: !!t.aim })),
      raiders: this.raiders.map((s) => ({ id: s.id, x: r1(s.x), z: r1(s.z), hp: r1(s.hp), alive: s.alive, dist: r1(gap(s, p)) })), batteries: this.guns, ...this.war,
    };
  }
}
