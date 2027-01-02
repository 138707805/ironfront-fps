import type { Battle, CampLink, Field, Fighter, Group, Stand } from '../../src/mp/camplink';
import type { FoeRow, Packed, World } from '../../src/mp/camp';
import type { Vec3 } from './core/math';
import { clamp, yawTo } from './core/math';
import { HOLD_SEC, RIDE } from './core/mission';
import { SITE } from './core/normandy';
import { idleInput, type Sim, type Soldier } from './core/sim';
import type { WeaponId } from './core/weapons';
import type { Game } from './game';
import { LINES, PROMPTS, SQUAD, STAGES } from './normandy';

// 임무의 규칙은 혼자 하는 것 그대로다. 함께 깰 때만 그 판의 안쪽에 귀를 대므로, 감춰진 칸을 이름으로 짚는다.
// shortcut: 규칙의 감춰진 이름에 기댄다, 그 이름을 바꾸면 tests/v310-coop.test.ts가 먼저 깨진다.
type Inner = any;

const num = (v: unknown): number => (typeof v === 'number' ? v : 0);
const ASKS = Object.values(PROMPTS);
const SAYINGS = Object.values(LINES).flat();
/** 동료의 몸은 이 번호부터다 (camplink) */
const GUEST_ID = 900;
/** 상륙정에서 동료가 서는 자리 (배의 x에서, z) */
const BERTHS = [[-1.45, 0.3], [0.5, -0.1], [-2.15, -0.1]] as const;
/** 병사의 종류: 분대 넷, 사수 둘, 그 밖의 병사, 상륙정의 나머지 자리 다섯 */
const CREW = SQUAD.length;
const KINDS: readonly (readonly [name: string, team: 'ally' | 'enemy', gun: WeaponId])[] = [
  ...SQUAD.map((m) => [m.name, 'ally', m.gun] as const), ['기관총 사수', 'enemy', 'mg42'], ['기관총 사수', 'enemy', 'mg42'],
  ['소총수', 'ally', 'garand'], ['독일군', 'enemy', 'kar98k'], ['독일군', 'enemy', 'mp40'],
];
const SEAT = KINDS.length;

function wrap(o: Inner, name: string, make: (raw: (...a: any[]) => any) => (...a: any[]) => any): void {
  o[name] = make(o[name].bind(o));
}

/** 제2전역의 여섯 단계를 CampLink에 보여 주는 창. 단계는 한 임무 안에서 카드 없이 이어진다. */
export class NormandyField implements Field {
  link!: CampLink;
  readonly local = false;
  private wired: object | null = null;
  /** 받은 전장을 옮겨 적어 본 임무. 이어받을 때 이것만 다시 추스른다. */
  private followed: object | null = null;
  /** 앞장선 사람이 알리는 대사와 소리. 번호는 늘기만 한다. */
  private log: { id: number; t: string; n: number; at: number }[] = [];
  private logNo = 0;
  private heard = { from: '', no: 0 };
  private steps = 0;

  constructor(private readonly game: Game) {}
  get camera(): Game['camera'] {
    return this.game.camera;
  }
  private get m(): Inner {
    return this.game.sim.mission;
  }
  get live(): boolean {
    return this.game.phase === 'playing' || this.game.phase === 'paused';
  }
  get act(): number {
    return this.game.phase === 'title' ? 0 : this.m.stage + 1;
  }
  get sim(): Battle | null {
    return this.live ? (this.game.sim as unknown as Battle) : null;
  }
  get me(): { hp: number } | null {
    return this.live ? this.game.sim.player : null;
  }
  get shots(): number {
    return Math.max(0, this.game.sim.player.shotAt);
  }
  get stand(): Stand {
    const p = this.game.sim.player;
    const s = this.game.input.state;
    return { x: p.x, y: p.y, z: p.z, yaw: p.yaw, pitch: p.pitch, c: p.height < 1.5, a: p.ads > 0.5, s: s.sprint && s.mz > 0.3 };
  }
  get mark(): { stage: number; prog: number; name: string } {
    const { m } = this;
    const k = [m.t / RIDE.out, (m.sim.player.x + 100) / (SITE.bank.x + 100), (this.steps - 1) / 4, m.taken.filter(Boolean).length / 2, (this.steps - 1) / 3, m.overAt ? 1 : m.timer === null ? 0 : 1 - m.timer / HOLD_SEC][m.stage as number]!;
    return { stage: Math.max(1, this.steps), prog: Math.round(clamp(k, 0, 1) * 100), name: STAGES[m.stage]!.name };
  }

  /* ---------- 옮길 것 ---------- */
  get groups(): Record<string, Group> {
    const { m, link } = this;
    const sim = this.game.sim as Inner;
    const by = (): unknown => link.striker ?? ((link.mirroring && m.battery) || sim.player);
    const both: Record<string, Group> = {
      o: { list: () => sim.covers, keys: ['hp', 'broken'], hurt: (c, d) => sim.damageCover(c, d, by(), c.def) },
      // 누구든 단추를 끝까지 누르면 그 일이 된다
      h: { list: () => ASKS.map((text) => ({ text })), keys: [], hurt: (a: { text: string }) => void (m.helped = a.text) },
    };
    if (!link.lead) return both;
    const now = sim.time;
    m.shells.forEach((s: Inner) => (s.id ??= ++this.logNo));
    return {
      ...both,
      k: { list: () => [{ t: m.t, step: m.step_, stepT: m.stepT, timer: m.timer, open: m.open, wrecked: m.wrecked, carrying: m.carrying, t0: m.taken[0], t1: m.taken[1], over: !!m.overAt }] },
      m: { list: () => m.marks, keys: ['x', 'y', 'z'] },
      s: { list: () => m.smokes.map((s: Inner) => ({ x: s.x, y: s.y, z: s.z, r: s.r, from: s.from - now, until: s.until - now })) },
      x: { list: () => m.shells, keys: ['id', 'x', 'y', 'z', 'eta'] },
      f: { list: () => (m.fuse ? [m.fuse] : []) },
      l: { list: () => this.log.filter((e) => now - e.at < 1.5), keys: ['id', 't', 'n'] },
    };
  }

  /* ---------- 규칙에 귀 대기 ---------- */
  wire(): void {
    const { m, link, game } = this;
    if (this.wired === m) return;
    this.wired = m;
    this.steps = 1;
    const sim = game.sim as Inner;
    const mates = (): { x: number; z: number }[] => link.others.filter((p) => p.alive && !p.v).map((p) => link.poseOf(p)!);
    // 따라가는 쪽에서는 병사를 부르고 국면을 넘기고 말하는 일을 모두 앞장선 사람이 한다
    for (const name of ['next', 'reinforce', 'wave', 'foe', 'crewStep', 'hop', 'follow', 'say', 'aim', 'emit']) wrap(m, name, (raw) => (...a) => (link.muted ? undefined : raw(...a)));
    wrap(m, 'enter', (raw) => () => {
      this.steps = 0;
      if (link.on && !link.lead) return void (this.steps = 1);
      raw();
    });
    wrap(m, 'aim', (raw) => (...a) => {
      if (!link.muted) this.steps++;
      raw(...a);
    });
    wrap(m, 'emit', (raw) => (e) => {
      if (link.lead && !['goal', 'stage', 'whistle'].includes(e.t)) {
        this.log.push({ id: ++this.logNo, t: e.t, n: e.t === 'say' ? SAYINGS.findIndex(([, line]) => line === e.text) : -1, at: sim.time });
        this.log = this.log.slice(-12);
      }
      raw(e);
    });
    wrap(m, 'near', (raw) => (at: Vec3, r: number) => !link.muted && (raw(at, r) || mates().some((q) => Math.hypot(q.x - at.x, q.z - at.z) < r)));
    wrap(m, 'hold', (raw) => (...a) => {
      const text = a[1] as string;
      const done = raw(...a);
      if (link.muted) {
        if (done) link.act('h', ASKS.indexOf(text as (typeof ASKS)[number]));
        return false;
      }
      if (m.helped !== text) return done;
      m.helped = m.prompt = null;
      return true;
    });
    wrap(m, 'ride', (raw) => (...a) => {
      raw(...a);
      const at = BERTHS[link.seats.indexOf(link.leader!) % BERTHS.length];
      if (m.riding && !link.lead && at) Object.assign(sim.player, { x: m.boat.x + at[0], z: at[1] });
    });
    wrap(m, 'beach', (raw) => (dt: number) => {
      raw(dt);
      // 누구든 둑에 닿으면 다음 국면이다
      if (!link.muted && m.stage === 1 && mates().some((q) => q.x > -26.5)) m.next();
    });
    wrap(m, 'stand', (raw) => (dt: number, input) => {
      if (!link.muted) return raw(dt, input);
      if (m.step_ === 'flare' && !m.overAt) m.hold(input, PROMPTS.flare, { ...SITE.rally, x: SITE.rally.x + 1.5 }, 0.8, dt, 3);
    });
    // 지뢰는 밟은 사람의 전장에서 터진다
    wrap(m, 'minefield', (raw) => () => link.aloud(raw));
    wrap(m, 'barrage', (raw) => (dt: number) => {
      if (link.muted) m.shellT = 9;
      raw(dt);
    });
    wrap(m, 'step', (raw) => (...a) => {
      // 임무는 오래 쓰러진 병사를 명단에서 지운다. 동료의 몸은 남긴다.
      const kept = sim.soldiers.filter((s: Soldier) => s.id >= GUEST_ID);
      raw(...a);
      for (const s of kept) if (!sim.soldiers.includes(s)) sim.soldiers.push(s);
    });
    // 받은 포탄은 소리와 그림뿐이다. 맞았는지는 앞장선 사람의 전장이 정한다.
    wrap(sim, 'explode', (raw) => (at: Vec3, who: Soldier, cause: string, ...more) => {
      if (link.muted && who !== sim.player) return void sim.events.push({ t: 'explosion', x: at.x, y: at.y, z: at.z, big: true, shell: cause === 'shell' });
      raw(at, who, cause, ...more);
    });
  }

  /* ---------- 받은 전장 ---------- */
  see({ g = {} }: World): void {
    const { m, link, game } = this;
    const sim = game.sim;
    const k: Packed | undefined = g.k?.[0];
    if (!k) return;
    this.followed = m;
    const marks = (g.m ?? []) as unknown as Vec3[];
    if (Math.abs(num(k.t) - m.t) > 0.35) m.t = num(k.t);
    if (m.stage) Object.assign(m.boat, { x: SITE.boat.x, ramp: 1, bob: 0 });
    if (k.step !== m.step_) m.aim(k.step, ...marks);
    m.marks = marks;
    Object.assign(m, { stepT: num(k.stepT), timer: k.timer, carrying: k.carrying === true });
    Object.assign(m.taken, [k.t0 === true, k.t1 === true]);
    if (k.over === true) Object.assign(m, { overAt: Infinity, goal: '', marks: [], prompt: null });
    const f = g.f?.[0];
    if (f && !m.fuse && !(f.kind === 'wire' ? m.open : m.wrecked)) m.fuse = { ...f };
    // 불은 저마다 타들어 간다. 늦은 쪽은 마저 터뜨리고, 도화선을 보지 못한 쪽은 결과만 받는다.
    if (k.open === true && !m.open) m.fuse?.kind === 'wire' ? (m.fuse.left = 0) : m.cut();
    if (k.wrecked === true && !m.wrecked) m.fuse?.kind === 'gun' ? (m.fuse.left = 0) : (m.wrecked = true);
    m.smokes.splice(0, Infinity, ...(g.s ?? []).map((s) => ({ ...s, from: sim.time + num(s.from), until: sim.time + num(s.until) })));
    const from = link.leader?.id ?? '';
    if (this.heard.from !== from) this.heard = { from, no: 0 };
    let last = this.heard.no;
    for (const s of g.x ?? []) {
      if (num(s.id) <= this.heard.no) continue;
      last = Math.max(last, num(s.id));
      m.shells.push({ ...s });
      sim.events.push({ t: 'whistle', at: { x: num(s.x), y: num(s.y), z: num(s.z) }, eta: num(s.eta) });
    }
    for (const e of g.l ?? []) {
      if (num(e.id) <= this.heard.no) continue;
      last = Math.max(last, num(e.id));
      const line = SAYINGS[num(e.n)];
      if (e.t !== 'say') sim.events.push({ t: e.t } as Inner);
      else if (line) sim.events.push({ t: 'say', by: line[0], text: line[1] });
    }
    this.heard.no = last;
  }
  /** 이어받았다: 받은 병사들에게 지킬 자리를 주고 분대와 사수를 다시 묶는다 */
  take(): void {
    const { m, game } = this;
    const sim = game.sim as Inner;
    sim.nextId = 1 + Math.max(0, ...sim.soldiers.map((s: Soldier) => s.id).filter((id: number) => id < GUEST_ID));
    if (this.followed !== m) return;
    this.followed = null;
    for (const s of sim.soldiers as Inner[]) {
      if (!s.brain || s.id >= GUEST_ID) continue;
      if (!m.riding) s.brain.idle = false;
      s.brain.post ??= { x: s.x, y: s.y, z: s.z, r: 2 };
      if (s.alive && !m.heroes.includes(s) && !m.crews.includes(s) && (s.team === 'ally' ? m.stage < 3 : m.stage === 5)) m.run(s, 1);
    }
    m.shellT = 3;
    if (m.overAt) m.overAt = sim.time + 3;
  }

  /* ---------- 병사 ---------- */
  kit(s: Fighter): number {
    const { m } = this;
    const who = s as unknown as Soldier;
    const hero = m.heroes.indexOf(who);
    if (hero >= 0) return hero;
    const crew = m.crews.indexOf(who);
    if (crew >= 0) return CREW + crew;
    const seat = m.riding ? m.riders.findIndex((r: Inner) => r.s === who) : -1;
    if (seat >= 0) return SEAT + seat - CREW;
    return s.team === 'ally' ? CREW + 2 : s.loadout.def.id === 'mp40' ? CREW + 4 : CREW + 3;
  }
  recruit([id, x, y, z]: FoeRow, kit: number): Fighter | null {
    const { m } = this;
    const sim = this.game.sim;
    const [name, team, gun] = KINDS[kit] ?? KINDS[CREW + 2]!;
    const crew = kit === CREW || kit === CREW + 1;
    const s = sim.recruit(name, team, gun, { x: x!, y: y!, z: z! }, { tough: kit < CREW + 2, ...(crew && { mount: yawTo(-1, kit > CREW ? -0.3 : 0.3), sight: 125, skill: 0.1, react: 0.4 }) });
    s.id = id!;
    if (kit < CREW) m.heroes[kit] = s;
    else if (crew) m.crews[kit - CREW] = s;
    // 상륙정의 병사는 배를 따라 저마다의 화면에서 선다
    const seat = m.riding && m.riders[kit < CREW ? kit : kit - SEAT + CREW];
    if (seat && (kit < CREW || kit >= SEAT)) {
      seat.s = s;
      s.brain!.idle = true;
    }
    return s as unknown as Fighter;
  }
  enlist(name: string, id: number): Fighter {
    const s = this.game.sim.recruit(name, 'ally', 'garand', this.game.sim.player, { idle: true });
    return Object.assign(s, { id, respawnT: Infinity }) as unknown as Fighter;
  }
  /** 여섯 단계 모두 두 발로 싸운다: 앉는 자리가 없다 */
  crew(): void {}
  flare(): void {}
  smite(): void {}
  spot(): null {
    return null;
  }
  place(at: Vec3): void {
    Object.assign(this.game.sim.player, { x: at.x, y: at.y, z: at.z, vx: 0, vy: 0, vz: 0 });
    this.game['placePlayer']();
  }
  rest(): void {
    const { state } = this.game.input;
    Object.assign(state, idleInput(), { yaw: state.yaw, pitch: state.pitch });
  }

  /* ---------- 단계를 열고 닫기 ---------- */
  go(act: number, late: boolean): void {
    const { game, link } = this;
    game.resume();
    // 앞장선 사람이 저장 지점을 지났다: 같은 전장을 이어 간다
    if (!late && !link.lead && this.live && act === this.act + 1) return this.m.next();
    game.startMission(act - 1);
    if (link.lead) return;
    // 따라가는 쪽의 병사와 대사는 받은 것으로 채운다
    const { m } = this;
    const sim = game.sim as Sim;
    sim.soldiers.splice(0, Infinity, sim.player);
    m.heroes.length = 0;
    m.crews.fill(null);
    m.cues = [];
    m.runners.length = 0;
  }
  conclude(win: boolean): void {
    this.game.resume();
    if (this.live) this.game['finish'](win);
  }
}
