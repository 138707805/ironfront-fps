import { makeBrain } from './ai';
import { angleOf, sub } from './flight';
import { AA_SITES, HeloFight } from './heloguns';
import { clamp, dirFromAngles, lerp, type Rng, type Vec3 } from './math';
import type { MountainOp, RadioKey } from './mountain';
import { makeBody } from './physics';
import { PLANT, plantMotion, workMotion, type PlantMotion, type WorkKind } from './plantmotion';
import type { Sim, Soldier } from './sim';
import { blocked, type Land, type Solid } from './solids';
import { Bodies, C4, LURE, Lures, MARK, Scout, sighted, Thermal, Trigger, type BodyEvent } from './tactics';

/** 한 판을 여섯 단계로 늘리는 복합 임무. 강하·표적·퇴출의 원래 규칙(core/mountain) 위에 얹히고, 켜지 않으면 아무 일도 없다. */
export const RAID = {
  /** 공작물: 손이 닿는 거리, 손을 대는 시간(초), 총으로 부술 때 드는 발수와 그때 오르는 경계 */
  reach: 2.6,
  work: 5,
  shots: 4,
  loud: 45,
  slip: 0.25,
  /** 레이더에 붙인 폭약이 터질 때의 반경(m)과 피해, 순찰이 끌려오는 거리 */
  blast: 11,
  hurt: 120,
  draw: 45,
  /** 늘어난 임무만큼 더 주는 시간(초): 봉쇄, 발사, 퇴출 */
  lockdown: 75,
  launch: 330,
  left: 120,
  /** 역습: 첫 물결까지와 사이(초), 한 물결의 사람 수, 나타나는 거리(m), 따돌린 것으로 치는 시간 */
  first: 4,
  gap: 16,
  squad: 3,
  spawn: 26,
  lose: 70,
  /** 이만큼만 남으면 역습을 꺾은 것으로 친다 */
  few: 1,
  /** 우회로: 표식한 순찰의 길에서 이만큼(m) 떨어져 걷고, 스칠 때 치르는 값 */
  berth: 11,
  toll: 6,
} as const;
const R = RAID;

export const RAID_STAGES = ['insert', 'recon', 'sabotage', 'strike', 'counter', 'exfil'] as const;
export type RaidStage = (typeof RAID_STAGES)[number];
export const STAGE_NAME: Record<RaidStage, string> = { insert: '침투', recon: '정찰', sabotage: '교란 공작', strike: '주표적', counter: '역습', exfil: '퇴출' };

export type SiteId = 'relay' | 'generator' | 'radar' | 'intel' | 'aa1' | 'aa2';
/** cut: 손으로 끊는다, charge: 폭약을 붙여 물러난 뒤 터뜨린다 */
export interface RaidSite extends Vec3 {
  id: SiteId;
  name: string;
  how: 'cut' | 'charge';
  /** 하지 않아도 다음으로 넘어가는 일 */
  optional: boolean;
  /** 손을 댄 정도 0..1, 붙인 폭약이 터지기까지(붙이기 전에는 -1), 남은 내구 */
  work: number;
  fuse: number;
  hp: number;
  done: boolean;
  /** 총이나 폭약으로 요란하게 끝냈는지 */
  loud: boolean;
}
const NAME: Record<SiteId, string> = { relay: '통신 중계기', generator: '발전기', radar: '방공 레이더', intel: '지휘 천막 지도', aa1: '능선 대공 진지', aa2: '계곡 대공 진지' };
const PLACE: Record<SiteId, readonly [x: number, z: number]> = { relay: [-21, -9], generator: [13, 30], radar: [13, 30], intel: [-27, 21], aa1: [AA_SITES[0].x, AA_SITES[0].z], aa2: [AA_SITES[1].x, AA_SITES[1].z] };
const PLAN = { stealth: ['relay', 'generator', 'intel', 'aa1', 'aa2'], tel: ['relay', 'radar', 'intel', 'aa1', 'aa2'] } as const satisfies Record<string, readonly SiteId[]>;
/** 시설마다의 손놀림. 규칙(how·work)은 그대로라, 레이더는 해킹으로 폭약을 전원부에 물려 놓고 물러나 터뜨린다. */
const KIND: Record<SiteId, WorkKind> = { relay: 'hack', generator: 'rig', radar: 'hack', intel: 'take', aa1: 'tamper', aa2: 'tamper' };
/** 계곡이 내려다보이는 첫 감시 자리 */
export const LOOKOUT = { x: -19.5, z: 43.5 } as const;
/** 증원이 나타나는 길목 */
const GATES: readonly (readonly [number, number])[] = [[-42, 29], [24, 42], [57, 15], [7, -15], [45, -46], [-14, 21], [30, 18]];

export interface Objective {
  id: string;
  label: string;
  stage: RaidStage;
  done: boolean;
  optional: boolean;
}
export type RaidEvent =
  | { t: 'stage'; stage: RaidStage }
  | { t: 'mark'; name: string; count: number }
  | { t: 'work'; id: SiteId }
  | { t: 'charged'; id: SiteId }
  | { t: 'site'; id: SiteId; loud: boolean; at: Vec3 }
  | { t: 'stone'; at: Vec3; drawn: number }
  | { t: 'body'; e: BodyEvent }
  | { t: 'wave'; no: number; of: number }
  | { t: 'slip' }
  | { t: 'scout'; up: boolean }
  | { t: 'flat' };

export class Raid {
  stage: RaidStage = 'insert';
  /** 이 단계에 들어온 뒤의 시간 */
  t = 0;
  readonly sites: RaidSite[];
  /** 표식한 적과 시설 */
  readonly marks = new Set<number | SiteId | 'main'>();
  readonly thermal = new Thermal();
  readonly scout = new Scout();
  readonly lures = new Lures();
  readonly bodies = new Bodies();
  readonly c4 = new Trigger();
  fight: HeloFight | null = null;
  /** 표식한 순찰을 피해 돌아가는 길을 안내할지 */
  detour = true;
  /** F를 누르고 있는지, 조준경을 보고 있는지 */
  dragging = false;
  ads = false;
  /** 손을 놓친 시간(초)과 방금 놓쳤는지 */
  stun = 0;
  struck = false;
  /** 역습의 물결 */
  waves = 0;
  spawned = 0;
  events: RaidEvent[] = [];
  private hp = -1;
  private gaze = new Map<number | SiteId | 'main', number>();
  private readonly fired = new WeakSet<object>();

  constructor(readonly op: 'stealth' | 'tel', private readonly land: Land, private readonly rng: Rng) {
    this.sites = PLAN[op].map((id) => {
      const [x, z] = PLACE[id];
      return { id, name: NAME[id], how: id === 'radar' ? 'charge' : 'cut', optional: id === 'intel' || id.startsWith('aa'), x, y: land.height(x, z), z, work: 0, fuse: -1, hp: R.shots, done: false, loud: false };
    });
  }
  /** 시설을 막는 상자들. 새로 지은 것이라 지도 대신 여기서 세운다. */
  solids(): Solid[] {
    return this.sites.map(({ x, y, z, id }) => {
      const [w, h] = id === 'relay' ? [0.7, 6] : id === 'intel' ? [0.6, 1] : id === 'radar' ? [1.3, 3] : id === 'generator' ? [1.2, 1.7] : [1.1, 1.5];
      return { x0: x - w, x1: x + w, y0: y - 0.5, y1: y + h, z0: z - w, z1: z + w, mat: 'metal' };
    });
  }
  site(id: SiteId): RaidSite | undefined {
    return this.sites.find((s) => s.id === id);
  }
  private get main(): string {
    return this.op === 'stealth' ? '탄약고 폭파' : '발사대 격파';
  }
  get no(): number {
    return RAID_STAGES.indexOf(this.stage) + 1;
  }
  /** 주표적에 손댈 수 있는지: 앞의 공작을 다 마쳐야 자물쇠와 하늘이 열린다 */
  get open(): boolean {
    return this.no >= 4;
  }
  /** 헬기와 차가 데리러 올 수 있는지 */
  get clear(): boolean {
    return this.stage === 'exfil';
  }
  get marked(): number {
    return this.marks.size;
  }
  get objectives(): Objective[] {
    const { no } = this;
    const site = (s: RaidSite): Objective => ({ id: s.id, label: `${s.name} ${s.id === 'intel' ? '확보' : s.how === 'charge' ? '폭파' : s.id === 'generator' ? '정지' : '침묵'}`, stage: s.id.startsWith('aa') ? 'counter' : 'sabotage', done: s.done, optional: s.optional });
    const own = this.sites.map(site);
    return [
      { id: 'land', label: '은밀 강하', stage: 'insert', done: no > 1, optional: false },
      { id: 'recon', label: `적과 표적 ${MARK.need}곳 표식`, stage: 'recon', done: no > 2, optional: false },
      ...own.filter((o) => o.stage === 'sabotage'),
      { id: 'main', label: this.main, stage: 'strike', done: no > 4, optional: false },
      ...own.filter((o) => o.stage === 'counter'),
      { id: 'counter', label: '역습을 꺾거나 따돌리기', stage: 'counter', done: no > 5, optional: false },
      { id: 'leave', label: '헬기나 차량으로 퇴출', stage: 'exfil', done: false, optional: false },
    ];
  }

  /* ---------- 단계 ---------- */
  private enter(m: MountainOp, to: RaidStage): void {
    if (RAID_STAGES.indexOf(to) <= RAID_STAGES.indexOf(this.stage)) return;
    this.stage = to;
    this.t = 0;
    this.events.push({ t: 'stage', stage: to });
    m.say(({ insert: 'jump', recon: 'recon', sabotage: 'sabotage', strike: this.op === 'stealth' ? 'unlocked' : 'skies', counter: 'counter', exfil: 'broken' } as const satisfies Record<RaidStage, RadioKey>)[to]);
  }
  landed(m: MountainOp): void {
    this.enter(m, 'recon');
  }
  /** 주표적을 이루었다. 역습이 시작된다. */
  struckMain(m: MountainOp): void {
    // 지도를 손에 넣었으면 증원의 길목을 미리 막고, 요란하게 부쉈으면 더 몰려온다
    this.waves = clamp(2 - (this.site('intel')!.done ? 1 : 0) + (this.sites.some((s) => s.loud) ? 1 : 0), 1, 3);
    m.left += R.left;
    this.enter(m, 'counter');
  }
  /** 역습까지 건너뛰어 퇴출을 연다 (자동 검증용으로도 쓴다) */
  settle(m: MountainOp): void {
    this.spawned = this.waves;
    this.enter(m, 'exfil');
  }
  /** 꼭 할 공작을 다 마쳤으면 주표적이 열린다 */
  private advance(m: MountainOp): void {
    if (this.stage === 'sabotage' && !this.sites.some((s) => !s.optional && !s.done)) this.enter(m, 'strike');
  }
  /** 걸어서 하는 단계 하나를 바로 넘긴다. 주표적은 부른 쪽이 이룬다. */
  skip(m: MountainOp): boolean {
    if (this.stage === 'recon') this.enter(m, 'sabotage');
    else if (this.stage === 'sabotage') {
      const s = this.sites.find((q) => !q.optional && !q.done);
      if (s) this.finish(m, s, false);
      this.advance(m);
    } else return false;
    return true;
  }
  /** 다음에 갈 시설. 가까운 것부터. */
  next(p: { x: number; z: number }): RaidSite | null {
    const d = (s: RaidSite): number => Math.hypot(s.x - p.x, s.z - p.z);
    const want = this.sites.filter((s) => !s.done && s.fuse < 0 && (this.stage === 'counter' ? s.id.startsWith('aa') : !s.optional));
    return want.sort((a, b) => d(a) - d(b))[0] ?? null;
  }
  /** 우회로의 값: 표식한 순찰이 도는 길에 가까울수록 비싸다 */
  toll(m: MountainOp): ((p: Vec3) => number) | undefined {
    if (!this.detour || m.watch.alarm || this.no > 4) return undefined;
    const legs = m.watch.guards.filter((g) => g.who.alive && this.marks.has(g.who.id)).flatMap((g) => g.route.map((a, i) => [a, g.route[(i + 1) % g.route.length]!] as const));
    if (!legs.length) return undefined;
    return (p) => {
      let near: number = R.berth;
      for (const [a, b] of legs) {
        const [vx, vz] = [b[0] - a[0], b[1] - a[1]];
        const k = clamp(((p.x - a[0]) * vx + (p.z - a[1]) * vz) / (vx * vx + vz * vz || 1), 0, 1);
        near = Math.min(near, Math.hypot(a[0] + vx * k - p.x, a[1] + vz * k - p.z));
      }
      return R.toll * (1 - near / R.berth);
    };
  }

  /* ---------- 한 걸음 ---------- */
  /** 땅에 있는 동안. MountainOp이 순찰을 굴린 뒤 부른다. */
  step(m: MountainOp, sim: Sim, dt: number): void {
    const p = sim.player;
    this.t += dt;
    if (this.thermal.step(dt)) this.events.push({ t: 'flat' });
    this.grip(m, sim, dt);
    if (this.scout.step(dt, this.land)) this.events.push({ t: 'scout', up: false });
    const at = this.lures.step(dt);
    if (at) this.events.push({ t: 'stone', at, drawn: m.watch.lure(at, sim, LURE.hear, LURE.hold) });
    for (const e of this.bodies.step(sim, m.watch, this.dragging && p.alive, dt)) {
      this.events.push({ t: 'body', e });
      m.say(e === 'hidden' ? 'hidden' : e === 'called' ? 'rollcall' : 'corpse');
    }
    if (p.alive) this.look(m, sim, dt);
    this.shotAt(m, sim);
    for (const s of this.sites) this.labour(m, sim, s, dt);
    if (this.stage === 'recon' && this.marks.size >= MARK.need) this.enter(m, 'sabotage');
    this.advance(m);
    if (this.stage === 'counter') this.press(m, sim);
  }
  /** 두 손이 폭약에 묶인 동안 맞으면 손을 놓치고 더 다친다 */
  private grip(m: MountainOp, sim: Sim, dt: number): void {
    const p = sim.player;
    this.stun = Math.max(0, this.stun - dt);
    this.struck = false;
    const lost = this.hp - p.hp;
    if (lost > 0.5 && this.motion(m, sim).vulnerable) {
      this.struck = true;
      this.stun = PLANT.stun;
      p.hp = Math.max(1, p.hp - lost * PLANT.extra);
      this.events.push({ t: 'slip' });
    }
    this.hp = p.hp;
  }
  /** 쌍안경이나 드론에 걸린 것을 표식한다 */
  private look(m: MountainOp, sim: Sim, dt: number): void {
    const { target } = m as unknown as { target: Vec3 };
    const things: { id: number | SiteId | 'main'; at: Vec3; name: string; bulk: number }[] = [
      ...m.watch.guards.filter((g) => g.who.alive).map(({ who }) => ({ id: who.id, at: { x: who.x, y: who.y + 1.2, z: who.z }, name: '보초', bulk: 0 })),
      ...this.sites.filter((s) => !s.done).map((s) => ({ id: s.id, at: { x: s.x, y: s.y + 1.2, z: s.z }, name: s.name, bulk: 2.5 })),
      { id: 'main', at: this.op === 'stealth' ? { ...target, y: target.y + 1.5 } : target, name: this.op === 'stealth' ? '탄약고' : '발사대', bulk: 7 },
    ];
    for (const { id, at, name, bulk } of things) {
      if (this.marks.has(id)) continue;
      const seen = this.scout.sees(at) || sighted(sim, at, this.ads, bulk);
      const t = seen ? (this.gaze.get(id) ?? 0) + dt : 0;
      this.gaze.set(id, t);
      if (t < MARK.dwell) continue;
      this.marks.add(id);
      this.events.push({ t: 'mark', name, count: this.marks.size });
    }
  }
  /** 총으로 부순다: 빠르지만 요란하다 */
  private shotAt(m: MountainOp, sim: Sim): void {
    for (const e of sim.events) {
      if (e.t !== 'shot' || e.who !== sim.player || this.fired.has(e)) continue;
      this.fired.add(e);
      const eye = sim.eye(sim.player);
      const dir = dirFromAngles(sim.player.yaw, sim.player.pitch);
      const s = this.sites.find((q) => {
        const to = sub({ x: q.x, y: q.y + 1, z: q.z }, eye);
        const d = Math.hypot(to.x, to.y, to.z);
        // 시설 자신의 상자는 1.6m 앞에서 끊어 비껴 본다
        const k = Math.max(0, d - 1.8) / d;
        return !q.done && q.how === 'cut' && q.id !== 'intel' && d < 60 && angleOf(to, dir) < 0.9 / d && !blocked(eye, { x: eye.x + to.x * k, y: eye.y + to.y * k, z: eye.z + to.z * k }, sim.solids);
      });
      if (s && --s.hp <= 0) this.finish(m, s, true, sim);
    }
  }
  /** 손이 닿는 시설 */
  reach(p: Vec3): RaidSite | null {
    if (this.stage === 'insert' || this.stage === 'exfil') return null;
    return this.sites.find((s) => !s.done && s.fuse < 0 && Math.hypot(s.x - p.x, s.z - p.z) < R.reach + (s.how === 'charge' ? 0.8 : 0)) ?? null;
  }
  /** 붙여 두고 물러난 폭약 */
  get charge(): RaidSite | null {
    return this.sites.find((s) => s.fuse >= 0 && !s.done) ?? null;
  }
  private labour(m: MountainOp, sim: Sim, s: RaidSite, dt: number): void {
    if (s.done) return;
    if (s.fuse >= 0) {
      if (this.c4.mode === 'delay' && (s.fuse -= dt) <= 0) this.finish(m, s, true, sim);
      return;
    }
    const mine = this.reach(sim.player) === s;
    if (this.struck && mine) s.work = Math.max(0, s.work - PLANT.back);
    const on = mine && m.holding && sim.player.alive && this.stun <= 0;
    if (on && !s.work) this.events.push({ t: 'work', id: s.id });
    s.work = clamp(s.work + (on ? dt / R.work : -dt * R.slip), 0, 1);
    if (s.work < 1) return;
    if (s.how === 'cut') return this.finish(m, s, false, sim);
    s.fuse = this.c4.delay;
    this.events.push({ t: 'charged', id: s.id });
  }
  canBlow(p: Vec3): boolean {
    const s = this.charge;
    const d = s ? Math.hypot(s.x - p.x, s.z - p.z) : 0;
    return !!s && d >= C4.near && this.c4.reaches(d);
  }
  /** 붙여 둔 폭약을 터뜨린다 */
  blow(m: MountainOp, sim: Sim): boolean {
    if (!this.canBlow(sim.player)) return false;
    this.finish(m, this.charge!, true, sim);
    return true;
  }
  private finish(m: MountainOp, s: RaidSite, loud: boolean, sim?: Sim): void {
    if (s.done) return;
    Object.assign(s, { done: true, work: 1, loud: loud && s.how === 'cut' });
    this.events.push({ t: 'site', id: s.id, loud, at: { x: s.x, y: s.y, z: s.z } });
    m.say(({ relay: 'relay', generator: 'dark', radar: 'radar', intel: 'intel', aa1: 'aadown', aa2: 'aadown' } as const)[s.id]);
    if (s.id === 'generator') m.douse();
    if (this.stage === 'recon' && !s.optional) this.enter(m, 'sabotage');
    if (!sim || !loud) return;
    if (s.how === 'charge') {
      const p = sim.player;
      const d = Math.hypot(s.x - p.x, s.z - p.z);
      if (d < R.blast) sim.damage(p, R.hurt * (1 - d / R.blast) + 15, p, false, 'grenade', s);
      // 멀리서 터뜨리면 순찰의 눈이 폭연 쪽으로 쏠린다
      m.watch.lure(s, sim, R.draw, LURE.hold * 2, 4);
      m.watch.raise(R.loud * 0.4, sim);
    } else m.watch.raise(R.loud, sim);
  }

  /* ---------- 역습 ---------- */
  /** 남아서 쫓는 적 */
  hunters(m: MountainOp): Soldier[] {
    return m.watch.guards.map((g) => g.who).filter((w) => w.alive);
  }
  private press(m: MountainOp, sim: Sim): void {
    if (this.spawned < this.waves && this.t >= R.first + this.spawned * R.gap) {
      this.spawned++;
      this.reinforce(m, sim);
      this.events.push({ t: 'wave', no: this.spawned, of: this.waves });
      m.say('wave');
    }
    if (this.spawned < this.waves) return;
    if (this.hunters(m).length <= R.few || this.t >= R.lose) this.enter(m, 'exfil');
  }
  /** 쓰러진 몸을 빌려 새 증원을 길목에 세운다 */
  private reinforce(m: MountainOp, sim: Sim): void {
    const p = sim.player;
    const far = GATES.map(([x, z]) => ({ x, z, d: Math.hypot(x - p.x, z - p.z) })).filter((g) => g.d > R.spawn).sort((a, b) => a.d - b.d);
    const spare = sim.soldiers.filter((s) => s.team === 'enemy' && s.brain && !s.alive).slice(0, R.squad);
    spare.forEach((who, i) => {
      const g = far[Math.floor(this.rng() * Math.min(2, far.length))]!;
      const n = sim.nav.nodes[sim.nav.nearest({ x: g.x + (i % 2 ? 1.8 : -1.8), y: this.land.height(g.x, g.z), z: g.z + i * 1.4 })]!;
      Object.assign(who, makeBody(n.x, n.y, n.z), { alive: true, hp: 100, pitch: 0, ads: 0, hurtAt: -99, shotAt: -99, diedAt: -99, spawnAt: -99, respawnT: Infinity });
      who.loadout.refill();
      who.loadout.slot.reserve = Infinity;
      who.brain = makeBrain(lerp(0.35, 0.7, this.rng()));
      if (!m.watch.guards.some((q) => q.who === who)) m.watch.guards.push({ who, route: [[n.x, n.z]], leg: 0, wait: 0, sees: 0 });
      this.bodies.list.splice(0, this.bodies.list.length, ...this.bodies.list.filter((b) => b.who !== who));
    });
    m.watch.sound(sim);
  }

  /* ---------- 도구 ---------- */
  /** 시설에 맞는 손놀림: 전자 장비는 해킹, 동력은 시한 교란기, 지도는 확보, 대공 진지의 기계 장치는 손으로 끈다 */
  siteKind(s: RaidSite): WorkKind {
    return KIND[s.id];
  }
  /** 지금 두 손으로 하는 일의 몸짓 */
  motion(m: MountainOp, sim: Sim): PlantMotion {
    const { plant = 0 } = m as unknown as { plant?: number };
    const s = this.reach(sim.player) ?? undefined;
    if (s && s.work > 0) return workMotion(this.siteKind(s), s.work, m.holding && this.stun <= 0, false, m.time);
    // 탄약고 폭탄은 폭탄 설치 작전(stealth)의 주표적에만 있다
    const armed = m.primed;
    return plantMotion(armed ? 1 : m.phase === 'infil' ? plant : 0, plant > 0 && m.holding && this.stun <= 0, armed, m.time);
  }
  send(m: MountainOp, from: Vec3, to: { x: number; z: number }): boolean {
    if (m.phase === 'drop' || m.aboard || !this.scout.launch(from, to)) return false;
    this.events.push({ t: 'scout', up: true });
    m.say('scoutup');
    return true;
  }
  toss(m: MountainOp, sim: Sim, to?: { x: number; z: number }): boolean {
    if (m.phase === 'drop' || m.aboard || m.watch.alarm || !sim.player.alive) return false;
    const p = sim.player;
    const d = dirFromAngles(p.yaw, 0);
    const r = Lures.reach(p.pitch);
    return this.lures.toss(sim.eye(p), to ?? { x: p.x + d.x * r, z: p.z + d.z * r }, this.land);
  }
  /** 헬기에 올랐다. 땅에서 끈 대공 진지는 쏘지 않는다. */
  embark(): HeloFight {
    const dead = this.sites.filter((s) => s.done && s.id.startsWith('aa')).map((s) => (s.id === 'aa1' ? 0 : 1));
    return (this.fight = new HeloFight(this.rng, dead));
  }
}
/** 첫 감시 자리 */
export const lookout = (land: Land): Vec3 => ({ ...LOOKOUT, y: land.height(LOOKOUT.x, LOOKOUT.z) });
