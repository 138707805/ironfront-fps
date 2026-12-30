import { GOALS, LINES, PROMPTS, SQUAD, STAGES, type Cue, type StageId } from '../normandy';
import { SHELL_BLAST } from './explosion';
import { clamp, yawTo, type Vec3 } from './math';
import { DECK, DUNE, SEA, SITE, TOP, TRENCH, type Beach } from './normandy';
import { makeBody, PHYS } from './physics';
import { blocked } from './solids';
import type { PlayerInput, Sim, Soldier } from './sim';
import type { VintageId } from './weapons';

export type MissionEvent =
  | { t: 'say'; by: string; text: string }
  /** 새 목표 */
  | { t: 'goal'; text: string }
  /** 저장 지점에 닿음 */
  | { t: 'stage'; stage: number }
  /** 포탄이 날아오는 소리. eta초 뒤 그 자리에 떨어진다. */
  | { t: 'whistle'; at: Vec3; eta: number }
  /** 벙커의 포가 불을 뿜음 */
  | { t: 'cannon' }
  | { t: 'ramp' | 'wire' | 'charge' | 'flare' | 'smoke' | 'crew' };

export interface Prompt {
  text: string;
  /** 누르고 있어야 하는 정도 0..1 */
  k: number;
}
interface Smoke extends Vec3 {
  r: number;
  from: number;
  until: number;
}
/** 다음 엄폐물까지 뛰었다가 숨을 고르는 병사 */
interface Runner {
  s: Soldier;
  wait: number;
}

/** 상륙정이 출발하는 x와 닿기까지 걸리는 시간, 램프가 내려가고 뛰어나가는 시각(초) */
const LAUNCH_X = -192;
export const RIDE = { sail: 19, ramp: 19.6, out: 21.4 } as const;
export const HOLD_SEC = 85;
const FUSE = 5;
/** 기관총이 드러난 표적을 정확히 겨누기까지 걸리는 시간(초) */
export const ZERO_IN = 6.5;
/** 진지를 차지했다고 보는 거리: 이보다 멀리서 사수를 쏘면 다른 병사가 이어받는다 */
export const SEIZE = 15;
const RELIEF = 6;
/** 저장 지점마다 플레이어가 서는 자리 */
const START: readonly (Vec3 & { yaw?: number })[] = [
  { ...SITE.boat }, { x: -100, y: 0.2, z: 0 }, { x: -23.4, y: 2.1, z: 1 }, { x: -19, y: 3.4, z: 0 }, { x: 27, y: TRENCH, z: 2 }, { x: 46, y: TRENCH, z: -8 },
];
const HOLD_POSTS: readonly Vec3[] = [{ x: 65.4, y: TOP, z: -5.6 }, { x: 65.4, y: TOP, z: 5.6 }, { x: 60.4, y: TOP, z: -10 }, { x: 69.2, y: TOP, z: 0.4 }];
/** 생울타리가 트인 곳: 적이 밀려드는 길목 */
const GAPS: readonly Vec3[] = [{ x: 104, y: TOP, z: 0 }, { x: 102, y: TOP, z: -29 }, { x: 102, y: TOP, z: 27 }];

/**
 * 오마하 해변 임무의 진행. 단계마다 목표를 세우고, 병사를 부르고, 대사와 포격을 맞춘다.
 * 화면을 모르며, 알릴 일은 sim.events로 내보낸다.
 */
export class Mission {
  stage = 0;
  /** 이 단계가 시작된 뒤 흐른 시간 */
  t = 0;
  goal = '';
  marks: Vec3[] = [];
  prompt: Prompt | null = null;
  /** 남은 시간을 보여 줄 때만 숫자 */
  timer: number | null = null;
  boat = { x: LAUNCH_X, bob: 0, ramp: 0 };
  /** 끊긴 철조망, 부서진 벙커 */
  open = false;
  wrecked = false;
  /** 도화선이 타들어 가는 남은 시간과 자리 */
  fuse: (Vec3 & { left: number; kind: 'wire' | 'gun' }) | null = null;
  carrying = false;
  readonly smokes: Smoke[] = [];
  readonly crates: readonly Vec3[];
  readonly heroes: Soldier[] = [];
  readonly crews: (Soldier | null)[] = [null, null];
  /** 멀리서 쏘는 포병. 전장에는 없고 포탄의 주인으로만 쓴다. */
  private readonly battery: Soldier;
  private readonly runners: Runner[] = [];
  private readonly shells: (Vec3 & { eta: number })[] = [];
  private cues: { at: number; cue: Cue; i: number }[] = [];
  private readonly said = new Map<Cue, number>();
  private step_ = '';
  private stepT = 0;
  private shellT = 3;
  private landT = 1;
  private still = { x: 0, z: 0, t: 0 };
  private relief = [0, 0];
  readonly taken = [false, false];
  private pins = 0;
  private quiet = false;
  /** 기관총이 보는 곳에 몸을 드러내고 있던 시간(초). 길어질수록 조준이 좁혀진다. */
  exposed = 0;
  private sent = 0;
  private spared = 0;
  private overAt = 0;

  constructor(private readonly sim: Sim, private readonly map: Beach, from = 0) {
    this.crates = map.crates;
    this.battery = sim.recruit('포병', 'enemy', 'kar98k', { x: 60, y: TOP, z: 0 }, { idle: true });
    sim.soldiers.pop();
    this.stage = from;
    const at = START[from]!;
    Object.assign(sim.player, makeBody(at.x, at.y, at.z), { yaw: -Math.PI / 2, pitch: 0 });
    SQUAD.forEach((m, i) => {
      const s = sim.recruit(m.name, 'ally', m.gun, { x: at.x - 1.4 - (i >> 1) * 1.5, y: at.y, z: at.z + (i % 2 ? 1 : -1) * 0.8 }, { tough: true, skill: 0.4 });
      this.heroes.push(s);
      if (from) this.settle(s, { x: at.x - 2 - i * 0.6, y: at.y, z: at.z + (i - 1.5) * 1.6 });
    });
    if (from >= 1) Object.assign(this.boat, { x: SITE.boat.x, ramp: 1 });
    if (from >= 3) this.cut();
    if (from >= 5) this.wrecked = true;
    if (from >= 4) this.taken.fill(true);
    else this.crewUp();
    this.enter();
  }

  get id(): StageId {
    return STAGES[this.stage]!.id;
  }
  /** 상륙정에 타고 있어 둘러보기만 할 수 있다 */
  get riding(): boolean {
    return this.id === 'boat';
  }
  /** 물에 잠긴 만큼 느려지는 이동 배율 */
  wade(p: Vec3): number {
    return 1 - clamp(SEA - p.y, 0, 0.5) * 0.85;
  }
  /** 두 점 사이를 연막이 가리는지 */
  hazy(a: Vec3, b: Vec3): boolean {
    const [dx, dz] = [b.x - a.x, b.z - a.z];
    const l2 = dx * dx + dz * dz || 1;
    return this.smokes.some((s) => {
      if (this.sim.time < s.from + 1.2 || this.sim.time > s.until) return false;
      const k = clamp(((s.x - a.x) * dx + (s.z - a.z) * dz) / l2, 0, 1);
      return Math.hypot(a.x + dx * k - s.x, a.z + dz * k - s.z) < s.r * 0.8 && Math.abs(a.y + (b.y - a.y) * k - s.y) < s.r + 1.5;
    });
  }

  /* ---------- 공통 ---------- */
  private emit(e: MissionEvent): void {
    this.sim.events.push(e);
  }
  /** 그 상황의 대사를 delay초 뒤부터 차례로 내보낸다. one이면 돌아가며 한 줄만. */
  say(cue: Cue, delay = 0, one = false): void {
    const lines = LINES[cue];
    const n = this.said.get(cue) ?? 0;
    this.said.set(cue, n + 1);
    if (one) this.cues.push({ at: this.sim.time + delay, cue, i: n % lines.length });
    else lines.forEach((_, i) => this.cues.push({ at: this.sim.time + delay + i * 3.6, cue, i }));
  }
  private aim(goal: keyof typeof GOALS, ...marks: Vec3[]): void {
    this.goal = GOALS[goal];
    this.marks = marks;
    this.step_ = goal;
    this.stepT = 0;
    this.emit({ t: 'goal', text: this.goal });
  }
  /** 가까이에서 단추를 누르고 있으면 차오른다. 다 차면 true. */
  private hold(input: PlayerInput, text: string, at: Vec3, sec: number, dt: number, reach = 2.2): boolean {
    const p = this.sim.player;
    if (!p.alive || Math.hypot(p.x - at.x, p.z - at.z) > reach || Math.abs(p.y - at.y) > 1.8) {
      this.prompt = null;
      return false;
    }
    const k = this.prompt?.text === text ? this.prompt.k : 0;
    this.prompt = { text, k: input.use ? Math.min(1, k + dt / sec) : Math.max(0, k - dt * 2) };
    if (this.prompt.k < 1) return false;
    this.prompt = null;
    return true;
  }
  private settle(s: Soldier, at: Vec3, r = 1.6): void {
    s.brain!.post = { ...at, r };
    s.brain!.repathT = 0;
  }
  private foe(gun: VintageId, at: Vec3, r = 2, skill = 0.3): Soldier {
    return this.sim.recruit('독일군', 'enemy', gun, at, { post: { ...at, r }, skill, react: 0.9 });
  }
  private alive(team: 'ally' | 'enemy'): number {
    return this.sim.soldiers.filter((s) => s.alive && s.brain && s.team === team).length;
  }
  private near(at: Vec3, r: number): boolean {
    const p = this.sim.player;
    return p.alive && Math.hypot(p.x - at.x, p.z - at.z) < r;
  }

  /* ---------- 단계 ---------- */
  private next(): void {
    this.stage++;
    this.sim.player.loadout.slots.forEach((s) => (s.reserve = s.def.reserve));
    this.sim.grenadeCount = Math.max(this.sim.grenadeCount, 2);
    this.emit({ t: 'stage', stage: this.stage });
    this.enter();
  }
  private enter(): void {
    const { sim } = this;
    this.t = 0;
    this.prompt = this.timer = null;
    switch (this.id) {
      case 'boat':
        this.aim('ride');
        this.board();
        this.say('ride', 1.5);
        break;
      case 'beach':
        this.aim('beach', SITE.bank);
        this.say('beach', 0.4);
        for (const s of this.heroes) this.run(s, 0.4 + sim.rng() * 2);
        this.wave(6, -50);
        break;
      case 'wire':
        this.aim('charge', SITE.charge);
        this.say('bank', 0.3);
        this.heroes.forEach((s, i) => this.settle(s, { x: -23, y: 2.2, z: [-3, 4.6, -5.5, 3][i]! }, 1.2));
        break;
      case 'nests':
        this.aim('nests', ...SITE.nests);
        for (const c of this.crews) if (c) c.brain!.skill = 0.2;
        this.say('gap', 0.2);
        this.say('nests', 7);
        // 비탈과 참호의 소총수
        for (const [x, z, g] of [[24.6, -21, 'kar98k'], [24.6, 21, 'kar98k'], [31, -14, 'kar98k'], [31, 20, 'kar98k'], [35, 4, 'mp40'], [31, 29, 'kar98k'], [31, -29, 'kar98k']] as const) {
          this.foe(g, { x, y: Math.abs(z) === 21 ? 8.6 : TRENCH, z }, 1.6, 0.15);
        }
        break;
      case 'bunker':
        this.aim('door', SITE.door);
        this.say('door', 9);
        for (const [x, z, g] of [[35, -7, 'mp40'], [42, -3, 'kar98k'], [46, -12, 'mp40'], [46, -18, 'kar98k'], [43, -21, 'mp40'], [39.5, -19.6, 'kar98k'], [39.5, -24.5, 'mp40'], [31, -12, 'kar98k']] as const) this.foe(g, { x, y: TRENCH, z }, 1.8, 0.2);
        break;
      case 'hold':
        this.aim('rally', SITE.rally);
        this.heroes.forEach((s, i) => this.settle(s, HOLD_POSTS[i]!, 1.4));
        break;
    }
  }

  step(dt: number, input: PlayerInput): void {
    this.t += dt;
    this.stepT += dt;
    const { sim } = this;
    const due = this.cues.filter((c) => c.at <= sim.time);
    if (due.length) {
      this.cues = this.cues.filter((c) => c.at > sim.time);
      for (const { cue, i } of due) this.emit({ t: 'say', by: LINES[cue][i]![0], text: LINES[cue][i]![1] });
    }
    switch (this.id) {
      case 'boat': this.ride(dt, input); break;
      case 'beach': this.beach(dt); break;
      case 'wire': this.wire(dt, input); break;
      case 'nests': this.nests(); break;
      case 'bunker': this.bunker(dt, input); break;
      case 'hold': this.stand(dt, input); break;
    }
    this.barrage(dt);
    this.burn(dt);
    this.crewStep(dt);
    this.hop(dt);
    for (const s of this.heroes) if (sim.time - s.hurtAt > 2.5) s.hp = 100;
    // 오래전에 쓰러진 병사는 명단에서 지운다
    for (let i = sim.soldiers.length - 1; i >= 0; i--) {
      const s = sim.soldiers[i]!;
      if (s.brain && !s.alive && sim.time - s.diedAt > 7) sim.soldiers.splice(i, 1);
    }
    while (this.smokes[0] && this.smokes[0].until < sim.time) this.smokes.shift();
  }

  /* ---------- 1. 상륙정 ---------- */
  private riders: { s: Soldier; dx: number; dz: number }[] = [];
  private board(): void {
    const { sim } = this;
    const seats = [[-0.4, 0.7], [1.2, 0.85], [1.5, -0.8], [-1.6, -0.85]] as const;
    this.riders = this.heroes.map((s, i) => ({ s, dx: seats[i]![0], dz: i ? seats[i]![1] : -0.75 }));
    for (const [dx, dz] of [[2.9, -0.8], [3.1, 0.75], [4, 0], [-2.8, 0.8], [-3, -0.6]] as const) this.riders.push({ s: sim.recruit('소총수', 'ally', 'garand', SITE.boat), dx, dz });
    for (const r of this.riders) Object.assign(r.s.brain!, { idle: true });
    this.wave(9, -60);
  }
  private ride(dt: number, input: PlayerInput): void {
    const { sim, boat, t } = this;
    if (t > 2) this.reinforce(dt, 15);
    const p = sim.player;
    const k = clamp(t / RIDE.sail, 0, 1);
    boat.x = LAUNCH_X + (SITE.boat.x - LAUNCH_X) * (1 - Math.pow(1 - k, 1.35));
    boat.bob = (Math.sin(t * 1.7) * 0.13 + Math.sin(t * 2.9 + 1) * 0.05) * (1 - k * 0.8);
    Object.assign(p, { x: boat.x - 0.1, y: DECK.y + boat.bob, z: 0.55, vx: 0, vz: 0, grounded: true });
    for (const { s, dx, dz } of this.riders) {
      if (!s.alive || !s.brain!.idle) continue;
      // 포탄이 가까워지면 몸을 낮춘다
      Object.assign(s, { x: boat.x + dx, y: DECK.y + boat.bob, z: dz, yaw: -Math.PI / 2 + Math.sin(t * 0.7 + s.id * 2) * 0.16, height: PHYS.height * (t > 11 ? 0.82 : 1) });
    }
    // 타는 장면은 건너뛸 수 있다
    if (t < RIDE.sail - 1 && this.hold(input, PROMPTS.skip, p, 0.9, dt)) this.t = RIDE.sail - 0.6;
    if (t < RIDE.ramp) return;
    if (!boat.ramp) {
      this.emit({ t: 'ramp' });
      this.say('ramp');
      this.prompt = null;
    }
    boat.ramp = clamp((t - RIDE.ramp) / 0.9, 0.01, 1);
    // 램프가 열리자마자 맨 앞줄이 기관총에 맞는다
    this.riders.filter((r) => r.dx > 2.5).forEach(({ s }, i) => {
      if (s.alive && t > RIDE.ramp + 0.8 + i * 0.22) this.sim.damage(s, 999, this.crews[i % 2] ?? this.battery, false, 'mg42');
    });
    if (t < RIDE.out) return;
    for (const { s } of this.riders) {
      s.brain!.idle = false;
      s.height = PHYS.height;
      if (s.alive && !this.heroes.includes(s)) this.run(s, 0.3 + sim.rng());
    }
    p.spawnAt = sim.time;
    this.next();
  }

  /* ---------- 2. 갯벌 ---------- */
  private beach(dt: number): void {
    const { sim } = this;
    const p = sim.player;
    this.reinforce(dt, 12);
    // 기관총 둘이 함께 멎으면 뛰라고 알린다
    const quiet = this.crews.every((c) => !c?.alive || c.brain!.pauseT > 0.5 || c.loadout.reloadT > 0.6);
    if (quiet && !this.quiet && this.t > 6 && sim.time > this.pins) {
      this.pins = sim.time + 9;
      this.say('pinned', 0, true);
    }
    this.quiet = quiet;
    // 드러난 채 오래 달리면 조준이 따라붙고, 숨으면 금세 다시 흩어진다
    const chest = { x: p.x, y: p.y + p.height * 0.7, z: p.z };
    const seen = this.crews.some((c) => c?.alive && !blocked(sim.eye(c), chest, sim.solids));
    this.exposed = clamp(this.exposed + (seen ? dt : -dt * 3), 0, ZERO_IN);
    for (const c of this.crews) if (c) c.brain!.skill = -0.4 + (this.exposed / ZERO_IN) * 2.2;
    if (p.alive && p.x > -26.5) this.next();
  }

  /* ---------- 3. 철조망 ---------- */
  private wire(dt: number, input: PlayerInput): void {
    const { sim } = this;
    this.reinforce(dt, 5);
    if (this.step_ === 'charge' && this.hold(input, PROMPTS.charge, SITE.charge, 0.7, dt)) {
      this.carrying = true;
      this.emit({ t: 'charge' });
      this.say('charge', 0.2);
      this.aim('smoke', SITE.wire);
      for (const z of [-4.5, 0, 4.5]) this.smokes.push({ x: -8.5, y: DUNE + 1.2, z, r: 5, from: sim.time + 1.8, until: sim.time + 60 });
      this.emit({ t: 'smoke' });
    } else if (this.step_ === 'smoke' && this.stepT > 4) this.aim('wire', SITE.wire);
    else if (this.step_ === 'wire') {
      // 연막이 걷히면 새로 던진다
      if (this.smokes.every((s) => s.until < sim.time + 8)) for (const z of [-4.5, 0, 4.5]) this.smokes.push({ x: -8.5, y: DUNE + 1.2, z, r: 5, from: sim.time, until: sim.time + 40 });
      if (!this.hold(input, PROMPTS.wire, SITE.wire, 2.2, dt, 2.6)) return;
      this.carrying = false;
      this.fuse = { x: -13, y: DUNE + 0.3, z: 0, left: FUSE, kind: 'wire' };
      this.say('lit');
      this.aim('back', { x: -23.5, y: 2.1, z: 3 });
    } else if (this.step_ === 'back' && this.open && this.stepT > FUSE + 0.8) this.next();
  }
  private cut(): void {
    this.open = true;
    const i = this.sim.solids.indexOf(this.map.wire);
    if (i >= 0) this.sim.solids.splice(i, 1);
  }

  /* ---------- 4. 기관총 진지 ---------- */
  private nests(): void {
    this.follow();
    SITE.nests.forEach((n, i) => {
      if (!this.crews[i]?.alive && this.near(n, SEIZE)) this.taken[i] = true;
    });
    const left = SITE.nests.filter((_, i) => !this.taken[i]);
    if (left.length < this.marks.length) {
      this.marks = left;
      this.emit({ t: 'crew' });
      if (left.length) this.say('nest1', 0.6);
      else {
        this.say('nest2', 0.6);
        this.next();
      }
    }
    this.minefield();
  }
  private minefield(): void {
    const { sim } = this;
    const p = sim.player;
    const i = this.map.mines.findIndex((m) => !this.tripped.has(m) && Math.hypot(m.x - p.x, m.z - p.z) < 0.75 && Math.abs(p.y - m.y) < 0.5);
    if (i < 0 || !p.alive) return;
    const m = this.map.mines[i]!;
    this.tripped.add(m);
    sim.explode({ x: m.x, y: m.y + 0.1, z: m.z }, this.battery, 'shell', { radius: 4.5, damage: 200, core: 1.2 });
    if (p.alive) this.say('mine', 0.3);
  }
  readonly tripped = new Set<Vec3>();

  /* ---------- 5. 벙커 ---------- */
  private bunker(dt: number, input: PlayerInput): void {
    this.follow();
    if (this.step_ === 'door' && this.near(SITE.door, 2.6)) this.aim('gun', SITE.gun);
    else if (this.step_ === 'gun' && this.hold(input, PROMPTS.gun, SITE.gun, 2.2, dt, 2.4)) {
      this.fuse = { x: SITE.gun.x - 0.6, y: TRENCH + 0.8, z: SITE.gun.z, left: FUSE + 2, kind: 'gun' };
      this.say('fuse');
      this.aim('out', SITE.outside);
    } else if (this.step_ === 'out' && this.wrecked && this.stepT > FUSE + 3.4) {
      this.say('boom', 0.2);
      this.next();
    }
  }

  /* ---------- 6. 반격 ---------- */
  private stand(dt: number, input: PlayerInput): void {
    const { sim } = this;
    if (this.step_ === 'rally') {
      if (!this.near(SITE.rally, 9)) return;
      this.aim('hold');
      this.say('hold');
      this.sent = 0;
      this.spared = sim.time + 2;
    } else if (this.step_ === 'hold') {
      this.timer = Math.max(0, HOLD_SEC - this.stepT);
      // 뒤로 갈수록 많이, 자주 온다
      const cap = 4 + Math.floor(this.stepT / 18);
      if (this.timer > 9 && sim.time > this.spared && this.alive('enemy') < cap) {
        this.spared = sim.time + 1.6 + sim.rng() * 1.6;
        const g = GAPS[Math.floor(sim.rng() * GAPS.length)]!;
        const s = this.foe(this.sent % 3 ? 'kar98k' : 'mp40', { ...g, z: g.z + (sim.rng() - 0.5) * 3 }, 2, 0.15 + this.stepT / 400);
        s.brain!.sight = 48;
        this.run(s, 0);
        if (++this.sent % 7 === 0) this.say('wave', 0.5, true);
      }
      if (this.timer > 0) return;
      this.timer = null;
      for (const s of sim.soldiers) {
        if (!s.alive || s.team !== 'enemy') continue;
        // 물러나는 적은 돌아서서 울타리 너머로 뛴다
        Object.assign(s.brain!, { post: { x: 122, y: TOP, z: s.z, r: 3 }, repathT: 0, sight: 0, target: null });
        this.runners.splice(0, this.runners.length, ...this.runners.filter((r) => r.s !== s));
      }
      this.say('over', 0.4);
      this.aim('flare', { ...SITE.rally, x: SITE.rally.x + 1.5 });
    } else if (this.step_ === 'flare' && !this.overAt && this.hold(input, PROMPTS.flare, { ...SITE.rally, x: SITE.rally.x + 1.5 }, 0.8, dt, 3)) {
      this.overAt = sim.time + 9;
      this.goal = '';
      this.marks = [];
      this.emit({ t: 'flare' });
      this.say('flare', 1.4);
    } else if (this.overAt && sim.time > this.overAt) {
      sim.winner = 'ally';
      sim.events.push({ t: 'end', winner: 'ally' });
    }
  }

  /* ---------- 병사 ---------- */
  /** 분대는 플레이어 뒤를 따라 붙는다 */
  private follow(): void {
    const p = this.sim.player;
    this.heroes.forEach((s, i) => {
      s.brain!.post = { x: p.x - 2.5, y: p.y, z: p.z + (i - 1.5) * 1.2, r: 5 };
    });
  }
  /** 두 진지의 사수. 가까이 가서 차지하기 전에는 쓰러뜨려도 잠시 뒤 다른 병사가 이어받는다. */
  private crewUp(i?: number): void {
    SITE.nests.forEach((n, k) => {
      if (i !== undefined && i !== k) return;
      this.crews[k] = this.sim.recruit('기관총 사수', 'enemy', 'mg42', n, {
        mount: yawTo(-1, k ? -0.3 : 0.3), sight: 125, tough: true, skill: 0.1, react: 0.4, pauseT: 1 + k,
      });
      Object.assign(this.crews[k]!, { yaw: Math.PI / 2 });
    });
  }
  private crewStep(dt: number): void {
    this.crews.forEach((c, i) => {
      if (this.taken[i] || c?.alive) return;
      if (!this.relief[i]) {
        this.relief[i] = RELIEF;
        if (this.stage) this.say('relieve', RELIEF - 2, true);
      }
      if ((this.relief[i]! -= dt) > 0) return;
      this.relief[i] = 0;
      this.crewUp(i);
    });
  }
  /** 뒤따라 내리는 상륙 부대. 화면에 늘 뛰는 사람이 있게 한다. */
  private reinforce(dt: number, cap: number): void {
    const { sim } = this;
    if ((this.landT -= dt) > 0) return;
    this.landT = 1.1 + sim.rng() * 1.4;
    if (this.alive('ally') - this.heroes.length >= cap) return;
    const b = SITE.others[Math.floor(sim.rng() * SITE.others.length)]!;
    this.run(sim.recruit('소총수', 'ally', 'garand', { x: this.riding ? -93 : b.x + 5.5, y: 0.1, z: b.z + (sim.rng() - 0.5) * 2 }, { skill: 0.1 }), 0);
  }
  /** 먼저 내린 병사들: 해변의 엄폐물마다 흩어져 있다 */
  private wave(n: number, far: number): void {
    const spots = this.map.hides.filter((h) => h.x < far && Math.abs(h.z) > 3);
    for (let i = 0; i < n; i++) {
      const h = spots[Math.floor(this.sim.rng() * spots.length)]!;
      this.run(this.sim.recruit('소총수', 'ally', 'garand', h, { skill: 0.1 }), 1 + this.sim.rng() * 6);
    }
  }
  private run(s: Soldier, wait: number): void {
    this.runners.push({ s, wait });
  }
  /** 다음 엄폐물로 한 번에 하나씩 옮겨 간다 */
  private hop(dt: number): void {
    const { sim, map } = this;
    for (let i = this.runners.length - 1; i >= 0; i--) {
      const r = this.runners[i]!;
      const { s } = r;
      const b = s.brain!;
      if (!s.alive) {
        this.runners.splice(i, 1);
        continue;
      }
      const arrived = !b.post || Math.hypot(s.x - b.post.x, s.z - b.post.z) < b.post.r + 0.6;
      if (!arrived || (r.wait -= dt) > 0) continue;
      const foe = s.team === 'enemy';
      const dir = foe ? -1 : 1;
      const spots = foe ? sim.covers.filter((c) => !c.broken && c.def.x > 60 && c.def.x < 86).map((c) => ({ x: c.def.x + 1.2, y: TOP, z: c.def.z })) : map.hides;
      const ahead = spots.filter((h) => (h.x - s.x) * dir > 4 && Math.abs(h.z - s.z) < 13 && !sim.soldiers.some((o) => o !== s && o.alive && o.brain?.post && Math.hypot(o.brain.post.x - h.x, o.brain.post.z - h.z) < 0.8));
      ahead.sort((p, q) => Math.hypot(p.x - s.x, p.z - s.z) - Math.hypot(q.x - s.x, q.z - s.z));
      const to = ahead[Math.floor(sim.rng() * Math.min(3, ahead.length))];
      if (!to) {
        this.runners.splice(i, 1);
        continue;
      }
      this.settle(s, to, 0.9);
      r.wait = foe ? 2.5 + sim.rng() * 5 : 0.8 + sim.rng() * 2.4;
    }
  }

  /* ---------- 포격과 폭약 ---------- */
  private barrage(dt: number): void {
    const { sim } = this;
    const p = sim.player;
    for (let i = this.shells.length - 1; i >= 0; i--) {
      const s = this.shells[i]!;
      if ((s.eta -= dt) > 0) continue;
      this.shells.splice(i, 1);
      sim.explode(s, this.battery, 'shell', SHELL_BLAST);
    }
    if (this.stage > 4 || this.wrecked || (this.shellT -= dt) > 0) return;
    const ride = this.riding;
    this.shellT = this.stage < 2 ? 1.5 + sim.rng() * 2.2 : 6 + sim.rng() * 2.6;
    if (this.crews.some((c) => c) || this.stage === 4) this.emit({ t: 'cannon' });
    // 갯벌에서 한곳에 오래 머물면 포탄이 점점 가까이 떨어진다
    if (Math.hypot(p.x - this.still.x, p.z - this.still.z) > 6) this.still = { x: p.x, z: p.z, t: sim.time };
    const camping = this.id === 'beach' && p.alive && sim.time - this.still.t > 14;
    if (camping) this.say('linger', 0, true);
    const d = camping ? 2.5 + sim.rng() * 2.5 : 10 + sim.rng() * 12;
    const a = sim.rng() * Math.PI * 2;
    const at = ride
      ? { x: this.boat.x + 8 + sim.rng() * 22, z: (sim.rng() < 0.5 ? -1 : 1) * (6 + sim.rng() * 16) }
      : this.stage === 1 && sim.rng() < 0.75 ? { x: p.x + Math.cos(a) * d, z: p.z + Math.sin(a) * d } : { x: -40 - sim.rng() * 55, z: (sim.rng() * 2 - 1) * 38 };
    const y = Math.max(ride ? SEA : 0, this.map.terrain.heightAt(at.x, at.z));
    const shell = { x: Math.min(at.x, this.stage === 1 ? -29 : 99), y: y + 0.15, z: clamp(at.z, -42, 42), eta: 1.15 };
    this.shells.push(shell);
    this.emit({ t: 'whistle', at: shell, eta: shell.eta });
  }
  private burn(dt: number): void {
    const f = this.fuse;
    if (!f || (f.left -= dt) > 0) return;
    this.fuse = null;
    if (f.kind === 'wire') {
      this.sim.explode(f, this.battery, 'shell', { radius: 7, damage: 420, core: 2.5 });
      this.cut();
      this.emit({ t: 'wire' });
      return;
    }
    this.wrecked = true;
    // 벙커 안에 남아 있으면 살아남지 못한다
    this.sim.explode(f, this.battery, 'shell', { radius: 11, damage: 900, core: 5 });
    this.sim.explode({ x: 41, y: TRENCH + 0.8, z: -20 }, this.battery, 'shell', { radius: 7, damage: 600, core: 3 });
  }
}
