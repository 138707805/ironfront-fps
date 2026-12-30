import { makeBrain } from './ai';
import { BUNKER_PLAN, DOOR_H, foesOf, SECTORS, type CqbPlan, type DoorDef, type FoeDef, type SectorDef } from './bunkermap';
import type { Point } from './conquest';
import type { Rect } from './layout';
import { clamp, yawTo, type Team, type Vec3 } from './math';
import { makeBody, PHYS } from './physics';
import { chestOf } from './pillbox';
import type { Impact, Mission, Sim, Soldier } from './sim';
import { SMOKE } from './smoke';
import { blocked, rayWorld, type Solid } from './solids';
import { scatter } from './weapons';

export { BUNKER_PLAN, buildBunker, DOORS, foesOf, NEST, SECTORS, type CqbPlan, type DoorDef, type SectorNo } from './bunkermap';

export const CQB = {
  /** 문이 다 열리거나 닫히는 시간, 이만큼 열려야 지나가고 내다본다 */
  swing: 0.55,
  gap: 0.45,
  /**
   * 당겨 여는 문: 문짝이 앞을 가려 더 열려야 지나간다. 여는 사람은 back(m)만큼 물러서고,
   * 소리는 noise배만 퍼지며 적은 delay초 늦게 알아챈다. cover: 다 열려도 이만큼은 가려져 있다.
   */
  pull: { gap: 0.7, back: 0.55, noise: 0.65, delay: 0.3, cover: 0.4 },
  /** 손이 닿는 거리 */
  reach: 2.3,
  /** 소리가 들리는 거리(m): 뛰는 발, 걷는 발, 문, 총. 벽 너머는 muffle배 멀게 들린다. */
  hear: { run: 9, walk: 3.6, crouch: 1.3, door: 11, shot: 19 },
  muffle: 1.5,
  /** 들은 쪽을 뒤지는 시간(초)과 반경 */
  hunt: 9,
  search: 3.4,
  /** 기관총: 연사 간격, 한 번에 쏘는 수, 쉬는 시간, 피해(플레이어에게는 0.42배), 퍼짐(도) */
  mg: { gap: 0.085, burst: 14, rest: 1.25, damage: 22, spread: 1.5, blind: 7, range: 34, lag: 0.55 },
  outro: 3.4,
} as const;
export const CQB_TOTAL = foesOf(BUNKER_PLAN);

/* ---------- 문 ---------- */
export type DoorState = 'closed' | 'opening' | 'open' | 'closing';
/** 안으로 밀기 / 밖으로 당기기. 늘 여는 사람이 기준이다. */
export type DoorDir = 'push' | 'pull';
export const isDoorDir = (v: unknown): v is DoorDir => v === 'push' || v === 'pull';
/** 여닫이 철문 하나. 닫혀 있으면 길과 시선과 총알과 연기를 모두 막고, 총이나 폭발로는 열리지 않는다. */
export class Door {
  state: DoorState = 'closed';
  /** 열린 정도 0..1 */
  t = 0;
  locked: boolean;
  dir: DoorDir = 'push';
  /** 문짝이 돌아 나가는 쪽(벽의 -쪽/+쪽). 경첩은 문틀에 박혀 있어 바뀌지 않는다. */
  swings: 1 | -1 = 1;
  readonly solid: Solid;

  constructor(readonly def: DoorDef) {
    this.locked = !!def.gate;
    const { x, z, w, axis } = def;
    const [hx, hz] = axis === 'x' ? [w / 2, 0.07] : [0.07, w / 2];
    this.solid = { x0: x - hx, y0: 0, z0: z - hz, x1: x + hx, y1: DOOR_H, z1: z + hz, mat: 'metal' };
  }
  /** 경첩이 달린 끝(벽을 따라 -쪽/+쪽) */
  get hinge(): 1 | -1 {
    return this.def.hinge;
  }
  /** 지나갈 수 있고 너머가 보이는지 */
  get passable(): boolean {
    return this.t >= (this.dir === 'pull' ? CQB.pull.gap : CQB.gap);
  }
  /** 문간에 선 사람이 안쪽에 드러나는 정도 0..1. 당긴 문짝은 몸을 얼마쯤 가린다. */
  get exposed(): number {
    return this.passable ? this.t * (this.dir === 'pull' ? 1 - CQB.pull.cover : 1) : 0;
  }
  /** 문의 앞뒤(across)와 좌우(along) 어느 쪽에 있는지 */
  sideOf(p: { x: number; z: number }): { across: 1 | -1; along: 1 | -1 } {
    const [dx, dz] = [p.x - this.def.x, p.z - this.def.z];
    const [across, along] = this.def.axis === 'z' ? [dx, dz] : [dz, dx];
    return { across: across > 0 ? 1 : -1, along: along < 0 ? -1 : 1 };
  }
  /** 여닫는다. 잠겨 있거나 이미 그 상태면 false. by: 여는 사람의 자리. 비우면 벽의 -쪽에 선 것으로 친다. */
  set(open: boolean, dir: DoorDir = 'push', by: { x: number; z: number } | null = null): boolean {
    if (this.locked || open === (this.state === 'open' || this.state === 'opening')) return false;
    // 닫히던 문을 도로 열 때는 돌던 방향을 지킨다
    if (this.state === 'closed') {
      const across = by ? this.sideOf(by).across : -1;
      this.dir = dir;
      // 밀면 저쪽으로, 당기면 이쪽으로 열린다
      this.swings = dir === 'push' ? (-across as 1 | -1) : across;
    }
    this.state = open ? 'opening' : 'closing';
    return true;
  }
  /** blocked: 문간에 누가 서 있으면 닫다가 도로 연다 */
  step(dt: number, blocked = false): void {
    if (this.state === 'closing' && blocked) this.state = 'opening';
    if (this.state === 'opening' && (this.t = Math.min(1, this.t + dt / CQB.swing)) === 1) this.state = 'open';
    if (this.state === 'closing' && (this.t = Math.max(0, this.t - dt / CQB.swing)) === 0) this.state = 'closed';
  }
}

/* ---------- 구역과 체크포인트 ---------- */
const inside = (r: Rect, p: { x: number; z: number }): boolean => p.x > r.x0 && p.x < r.x1 && p.z > r.z0 && p.z < r.z1;
/** 그 자리가 속한 구역. 벙커 밖이면 null. */
export const sectorAt = (p: { x: number; z: number }, sectors: readonly SectorDef[] = SECTORS): SectorDef | null => sectors.find((s) => s.rooms.some((r) => inside(r, p))) ?? null;

/** 확보한 구역까지의 기록. 쓰러진 뒤 다시 하면 여기서 이어진다. */
export interface Checkpoint {
  /** 확보한 구역 수 0..4 */
  secured: number;
  kills: number;
  smokes: number;
  crossed: boolean;
  retries: number;
  sec: number;
  shots: number;
  hits: number;
}
export const freshCheckpoint = (): Checkpoint => ({ secured: 0, kills: 0, smokes: 0, crossed: false, retries: 0, sec: 0, shots: 0, hits: 0 });

export type CqbEvent =
  | { t: 'door'; door: Door; open: boolean; mine: boolean; dir: DoorDir }
  | { t: 'locked'; door: Door }
  /** 적이 소리를 듣고 외친다 */
  | { t: 'heard'; who: Soldier }
  | { t: 'mg'; impact: Impact; first: boolean }
  | { t: 'secured'; sector: SectorDef }
  | { t: 'crossed' }
  | { t: 'done' | 'fail' };

export interface CqbFoe {
  def: FoeDef;
  who: Soldier;
  /** 소리를 듣고 움직이기까지, 뒤지기를 그만두기까지 */
  wakeT: number;
  huntT: number;
  /** 지금 맡은 자리로 돌아가야 하는지 */
  home: { x: number; y: number; z: number; r: number };
}

/** 네 구역을 차례로 비우는 근접전. 적의 총싸움은 보병 전장(Sim)이 맡고, 여기서는 문·소리·구역만 다룬다. */
export class CqbMission implements Mission {
  readonly doors: Door[];
  events: CqbEvent[] = [];
  /** 마지막으로 남긴 체크포인트 */
  saved: Checkpoint;
  private run: Checkpoint;
  time = 0;
  done = false;
  failed = false;
  outro = 0;
  foes: CqbFoe[] = [];
  private ready = false;
  private heard = -1;
  private stepT = 0;
  private shoutT = 0;
  private smokes: number = SMOKE.count;
  /** 기관총: 남은 연사, 다음 발까지, 조준이 붙기까지, 마지막으로 본 자리 */
  private readonly mg = { left: 0, t: 0, lag: CQB.mg.lag as number, seen: null as Vec3 | null, seenT: 0 };
  /** 문을 당기며 물러서는 중: 방향과 남은 거리 */
  private back: { x: number; z: number; left: number } | null = null;
  /** 연막 뒤에 숨어 중앙 통로에 들어섰다 */
  private veiled = false;

  constructor(from: Checkpoint = freshCheckpoint(), readonly plan: CqbPlan = BUNKER_PLAN) {
    this.doors = plan.doors.map((d) => new Door(d));
    this.saved = { ...from };
    this.run = { ...from };
    this.time = from.sec;
    for (const d of this.doors) if (d.def.gate && d.def.gate <= from.secured) d.locked = false;
  }

  /** 지금 비우는 구역. 다 끝냈으면 마지막 구역. */
  get sector(): SectorDef {
    const { sectors } = this.plan;
    return sectors[Math.min(this.run.secured, sectors.length - 1)]!;
  }
  get secured(): number {
    return this.run.secured;
  }
  get left(): number {
    return this.foes.filter((f) => f.who.alive).length;
  }
  get over(): boolean {
    return this.done || this.failed;
  }
  /** 살아서 기관총을 잡고 있는 사수 */
  get gunner(): Soldier | null {
    return this.foes.find((f) => f.def.gunner && f.who.alive)?.who ?? null;
  }
  record() {
    const { secured, kills, smokes, crossed, retries, shots, hits } = this.run;
    return { sectors: secured, kills, accuracy: shots ? hits / shots : 0, smokes, crossed: crossed ? 1 : 0, retries, sec: this.time };
  }
  live(points: readonly Point[]): readonly Point[] {
    return points.slice(0, 1);
  }
  judge(sim: Sim): Team | null {
    if (this.failed || !sim.player.alive) return 'enemy';
    return this.done && this.outro >= CQB.outro ? 'ally' : null;
  }

  /* ---------- 배치 ---------- */
  /** 문을 달고, 분대를 출구에 남기고, 지금 구역의 적을 세운다. 첫 걸음에 저절로 불린다. */
  setup(sim: Sim): void {
    if (this.ready) return;
    this.ready = true;
    sim.smoke.wind.x = sim.smoke.wind.z = 0;
    sim.solids.push(...this.doors.map((d) => d.solid));
    for (const s of sim.soldiers) if (s.brain) Object.assign(s, { alive: false, respawnT: Infinity, diedAt: -99 });
    const { start } = this.sector;
    Object.assign(sim.player, makeBody(start.x, 0, start.z), { yaw: -Math.PI / 2, pitch: 0 });
    this.post(sim);
  }
  /** 적 병사 여덟 자리를 구역마다 돌려 쓴다. 문이 닫혀 있어 서는 모습은 보이지 않는다. */
  protected post(sim: Sim): void {
    this.foes = this.place(this.sector, sim.soldiers.filter((s) => s.team === 'enemy'));
  }
  protected place(sector: SectorDef, bodies: readonly Soldier[]): CqbFoe[] {
    return sector.foes.slice(0, bodies.length).map((def, i) => {
      const who = bodies[i]!;
      const home = { x: def.x, y: 0, z: def.z, r: def.hold ? 1.6 : 2.6 };
      Object.assign(who, makeBody(def.x, 0, def.z), { alive: true, hp: 100, yaw: Math.PI / 2, pitch: 0, ads: 0, hurtAt: -99, shotAt: -99, spawnAt: -99 });
      who.loadout.refill();
      who.loadout.slot.reserve = Infinity;
      who.brain = makeBrain(who.brain!.skill);
      who.brain.post = home;
      return { def, who, wakeT: -1, huntT: 0, home };
    });
  }

  step(sim: Sim, dt: number): void {
    this.setup(sim);
    if (this.done) this.outro += dt;
    if (!this.over) this.time += dt;
    this.swing(sim, dt);
    this.backOff(sim, dt);
    if (this.over) return;
    if (!sim.player.alive) {
      this.failed = true;
      this.events.push({ t: 'fail' });
      return;
    }
    this.tally(sim);
    this.listen(sim, dt);
    this.hunt(sim, dt);
    this.gun(sim, dt);
    this.cross(sim);
    if (!this.left) this.secure(sim);
  }
  /** 사격과 명중, 연막을 센다 */
  private tally(sim: Sim): void {
    if (sim.smokeCount < this.smokes) this.run.smokes += this.smokes - sim.smokeCount;
    this.smokes = sim.smokeCount;
    for (const e of sim.events) {
      if (e.t !== 'shot' || e.who !== sim.player || this.counted.has(e)) continue;
      this.counted.add(e);
      this.run.shots++;
      if (e.impacts.some((i) => i.kind === 'flesh')) this.run.hits++;
    }
  }
  /** 화면이 가져가기 전까지 같은 사건이 여러 틱에 남아 있다 */
  private readonly counted = new WeakSet<object>();

  private secure(sim: Sim): void {
    const { sector, run } = this;
    run.kills += sector.foes.length;
    run.secured++;
    run.sec = this.time;
    this.saved = { ...run };
    this.events.push({ t: 'secured', sector });
    // 체크포인트마다 탄약과 투척물을 채운다
    sim.player.loadout.refill();
    sim.restock();
    this.smokes = sim.smokeCount;
    for (const d of this.doors) if (d.def.gate === sector.no) d.locked = false;
    this.foes = [];
    if (run.secured < this.plan.sectors.length) return this.post(sim);
    this.done = true;
    this.events.push({ t: 'done' });
  }

  /* ---------- 문 ---------- */
  private swing(sim: Sim, dt: number): void {
    for (const d of this.doors) {
      if (d.state === 'open' || d.state === 'closed') continue;
      const { x0, x1, z0, z1 } = d.solid;
      const busy = sim.soldiers.some((s) => s.alive && s.x > x0 - 0.45 && s.x < x1 + 0.45 && s.z > z0 - 0.45 && s.z < z1 + 0.45);
      d.step(dt, busy);
      const at = sim.solids.indexOf(d.solid);
      if (d.passable && at >= 0) sim.solids.splice(at, 1);
      else if (!d.passable && at < 0) sim.solids.push(d.solid);
    }
  }
  /** 손이 닿는 문. 바라보는 쪽을 먼저 고른다. */
  doorNear(p: { x: number; z: number; yaw: number }): Door | null {
    return this.reach(p, this.doors);
  }
  protected reach(p: { x: number; z: number; yaw: number }, doors: readonly Door[]): Door | null {
    let best: Door | null = null;
    let score = Infinity;
    for (const d of doors) {
      const [dx, dz] = [d.def.x - p.x, d.def.z - p.z];
      const dist = Math.hypot(dx, dz);
      if (dist > CQB.reach) continue;
      const facing = dist < 0.4 ? 1 : (-Math.sin(p.yaw) * dx - Math.cos(p.yaw) * dz) / dist;
      if (facing < 0.1) continue;
      if (dist - facing < score) {
        score = dist - facing;
        best = d;
      }
    }
    return best;
  }
  /** 밀지 당길지 고를 수 있는, 바로 앞의 닫힌 문 */
  prompt(sim: Sim): Door | null {
    const d = sim.player.alive && !this.over ? this.doorNear(sim.player) : null;
    return d && !d.locked && d.state === 'closed' ? d : null;
  }
  /** 문간에 서서 안쪽에 드러난 정도 0..1. 문에서 떨어져 있으면 0. */
  exposure(p: { x: number; z: number }): number {
    return Math.max(0, ...this.doors.filter((d) => Math.hypot(d.def.x - p.x, d.def.z - p.z) < CQB.reach + CQB.pull.back).map((d) => d.exposed));
  }
  /** 플레이어가 앞의 문을 여닫는다. 문이 없거나 잠겼으면 false. */
  use(sim: Sim, mode: DoorDir = 'push'): boolean {
    const d = this.doorNear(sim.player);
    if (!d) return false;
    if (d.locked) {
      this.events.push({ t: 'locked', door: d });
      return false;
    }
    return this.move(sim, d, d.state === 'closed' || d.state === 'closing', sim.player, mode);
  }
  private move(sim: Sim, d: Door, open: boolean, by: Soldier, mode: DoorDir = 'push'): boolean {
    if (!d.set(open, mode, by)) return false;
    const mine = by === sim.player;
    const pulled = open && d.dir === 'pull';
    this.events.push({ t: 'door', door: d, open, mine, dir: d.dir });
    if (!mine) return true;
    this.noise(sim, d.def, CQB.hear.door * (pulled ? CQB.pull.noise : 1), pulled ? CQB.pull.delay : 0);
    if (pulled && Math.hypot(d.def.x - by.x, d.def.z - by.z) < CQB.reach) {
      this.back = { x: d.def.axis === 'z' ? d.swings : 0, z: d.def.axis === 'x' ? d.swings : 0, left: CQB.pull.back };
    }
    return true;
  }
  /** 문짝이 돌아 나올 자리를 비켜 준다. 등 뒤가 막혔으면 거기까지만. */
  private backOff(sim: Sim, dt: number): void {
    const { back: b } = this;
    const p = sim.player;
    if (!b || !p.alive) return;
    const step = Math.min(b.left, 5 * dt);
    const wall = rayWorld({ x: p.x, y: p.y + 0.6, z: p.z }, { x: b.x, y: 0, z: b.z }, 2, sim.solids)?.t ?? 2;
    const free = clamp(wall - PHYS.radius, 0, step);
    p.x += b.x * free;
    p.z += b.z * free;
    if ((b.left -= step) < 1e-6 || free < step) this.back = null;
  }

  /* ---------- 소리와 수색 ---------- */
  protected noise(sim: Sim, at: { x: number; z: number }, range: number, delay = 0): void {
    const from = { x: at.x, y: 1.4, z: at.z };
    let woke = false;
    for (const f of this.foes) {
      if (!f.who.alive) continue;
      const ear = { x: f.who.x, y: 1.6, z: f.who.z };
      const far = Math.hypot(ear.x - from.x, ear.z - from.z);
      if (far * (blocked(from, ear, sim.solids) ? CQB.muffle : 1) > range) continue;
      woke = true;
      f.who.brain!.alertT = 3;
      if (f.wakeT < 0 && !f.huntT) f.wakeT = 0.3 + sim.rng() * 1.3 + delay;
      if (this.shoutT > 0) continue;
      this.shoutT = 3.5;
      this.events.push({ t: 'heard', who: f.who });
    }
    if (!woke) return;
    sim.noise = { x: at.x, z: at.z, time: sim.time };
    this.heard = sim.time;
  }
  private listen(sim: Sim, dt: number): void {
    const p = sim.player;
    this.shoutT -= dt;
    // 총성은 전장이 이미 알렸다. 여기서는 가까운 적을 움직이게 한다.
    if (sim.noise && sim.noise.time > this.heard) {
      this.heard = sim.noise.time;
      this.noise(sim, p, CQB.hear.shot);
    }
    if ((this.stepT -= dt) > 0 || !p.grounded) return;
    const speed = Math.hypot(p.vx, p.vz);
    if (speed < (p.crouch ? 1 : 2.5)) return;
    this.stepT = 0.4;
    this.noise(sim, p, p.crouch ? CQB.hear.crouch : speed > 5.6 ? CQB.hear.run : CQB.hear.walk);
  }
  private hunt(sim: Sim, dt: number): void {
    for (const f of this.foes) {
      const { who, def } = f;
      if (!who.alive) continue;
      const b = who.brain!;
      // 자리를 지키는 적은 돌아보기만 한다
      if (f.wakeT > 0 && (f.wakeT -= dt) <= 0) {
        f.wakeT = -1;
        if (!def.hold && sim.noise) {
          b.post = { x: sim.noise.x, y: 0, z: sim.noise.z, r: CQB.search };
          b.repathT = 0;
          f.huntT = CQB.hunt;
        }
      }
      if (f.huntT > 0 && (f.huntT -= dt) <= 0) {
        f.huntT = 0;
        b.post = f.home;
        b.repathT = 0;
      }
      if (!b.path.length || def.gunner) continue;
      const d = this.doors.find((q) => !q.locked && q.state === 'closed' && Math.hypot(q.def.x - who.x, q.def.z - who.z) < 1.5);
      if (d) this.move(sim, d, true, who);
    }
  }

  /* ---------- 기관총 진지 ---------- */
  /** 중앙 통로를 훑는다. 연기 너머는 보지 못해 마지막으로 본 자리에 흩뿌린다. */
  private gun(sim: Sim, dt: number): void {
    const { mg, plan: { nest: NEST } } = this;
    const who = this.gunner;
    if (!who || !NEST) return;
    // 사수는 자기 총 대신 거치된 총을 쏘고, 자리를 뜨지 않는다
    who.loadout.slot.mag = who.loadout.slot.reserve = 0;
    Object.assign(who, { x: NEST.x + 1.2, z: NEST.z, vx: 0, vz: 0, ads: 1 });
    const p = sim.player;
    const at = chestOf(p);
    const away = Math.hypot(at.x - NEST.x, at.z - NEST.z);
    const front = at.x < NEST.x - 0.6 && Math.abs(at.z - NEST.z) < (NEST.x - at.x) * 1.4 && away < CQB.mg.range;
    const clear = front && !blocked(NEST, at, sim.solids);
    const seen = clear && sim.smoke.sight(NEST, at) * sim.flash.sightMult(NEST) > 0.45;
    mg.seenT -= dt;
    if (seen) {
      mg.seen = at;
      mg.seenT = 3;
      mg.lag -= dt;
    } else if (mg.seenT <= 0) {
      mg.lag = CQB.mg.lag;
      mg.left = 0;
      mg.seen = null;
    }
    if (!mg.seen) return;
    who.yaw = yawTo(mg.seen.x - who.x, mg.seen.z - who.z);
    if (mg.lag > 0 || sim.frozen || (mg.t -= dt) > 0) return;
    const first = mg.left <= 0;
    if (first) mg.left = CQB.mg.burst;
    mg.t = --mg.left > 0 ? CQB.mg.gap : CQB.mg.rest;
    const l = Math.hypot(mg.seen.x - NEST.x, mg.seen.y - NEST.y, mg.seen.z - NEST.z);
    const dir = { x: (mg.seen.x - NEST.x) / l, y: (mg.seen.y - NEST.y) / l, z: (mg.seen.z - NEST.z) / l };
    const hit = sim.cast(NEST, scatter(dir, Math.min(22, (seen ? CQB.mg.spread : CQB.mg.blind) / sim.flash.aimMult(NEST)), sim.rng), 'enemy', CQB.mg.range * 1.5);
    this.events.push({ t: 'mg', impact: hit.impact, first });
    if (hit.victim) sim.damage(hit.victim, CQB.mg.damage, who, false, 'pillbox', NEST);
  }
  /** 사수가 살아 있는 동안 연기에 가려 통로를 건넜는지 */
  private cross(sim: Sim): void {
    const p = sim.player;
    const { hall: HALL, nest: NEST } = this.plan;
    if (!HALL || !NEST || this.run.crossed || this.sector.no !== 3) return;
    if (!inside(HALL, p)) {
      this.veiled = false;
      return;
    }
    if (this.gunner && p.x < 6 && sim.smoke.coverage(NEST, chestOf(p)) > 0.5) this.veiled = true;
    if (!this.veiled || p.x < 6) return;
    this.run.crossed = true;
    this.events.push({ t: 'crossed' });
  }

  /* ---------- 자동 검증용 ---------- */
  /** 문을 연다. id를 비우면 가장 가까운 닫힌 문. 잠긴 문이면 null. */
  openDoor(sim: Sim, id?: string, mode: DoorDir = 'push'): Door | null {
    const p = sim.player;
    const gap = (d: Door): number => Math.hypot(d.def.x - p.x, d.def.z - p.z);
    const d = id ? this.doors.find((q) => q.def.id === id) : this.doors.filter((q) => !q.locked && q.state === 'closed').sort((a, b) => gap(a) - gap(b))[0];
    return d && this.move(sim, d, true, sim.player, mode) ? d : null;
  }
  /** 지금 구역의 적 n명을 쓰러뜨린다 */
  kill(sim: Sim, n = 1): number {
    const list = this.foes.filter((f) => f.who.alive).slice(0, clamp(Math.floor(n), 0, 99));
    for (const f of list) sim.damage(f.who, 9999, sim.player, false, 'rifle');
    return list.length;
  }
  /** 지금 구역을 바로 확보하고 다음 구역 앞에 선다 */
  skip(sim: Sim): boolean {
    if (this.over) return false;
    this.setup(sim);
    this.kill(sim, 99);
    this.secure(sim);
    const { start } = this.sector;
    if (!this.done) Object.assign(sim.player, makeBody(start.x, 0, start.z), { yaw: -Math.PI / 2, pitch: 0 });
    return true;
  }
}
