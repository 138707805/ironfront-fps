import { clamp, wrapAngle, type Vec3 } from '../core/math';
import { CAMP, FLAG, leadOf, openerOf, type ArcId, type Blow, type FoeRow, type Mark, type Packed, type Scalar, type World } from './camp';
import { actName, ARC_NAMES } from './campnames';
import type { MpClient, MpPlayer } from './client';
import type { Pose } from './interp';
import type { ServerMsg } from './protocol';

/** 두 게임(본편과 노르망디)의 병사가 함께 가진 칸 */
export interface Fighter extends Vec3 {
  id: number;
  name: string;
  team: 'ally' | 'enemy';
  brain: unknown;
  yaw: number;
  pitch: number;
  height: number;
  hp: number;
  ads: number;
  alive: boolean;
  respawnT: number;
  spawnAt: number;
  diedAt: number;
  shotAt: number;
  chute?: boolean;
  loadout: { def: { id: string } };
}
/** 두 게임의 보병 전장이 함께 가진 칸 */
export interface Battle {
  soldiers: Fighter[];
  player: Fighter;
  frozen: boolean;
  time: number;
  winner: unknown;
  /** 두 전장의 사건은 이름이 조금씩 다르다. 여기서는 총성과 처치만 넣는다. */
  events: any[];
  damage(v: any, raw: number, by: any, head: boolean, cause: any, from?: Vec3): void;
}
/** 전장의 물건 한 묶음. 병사가 아닌 것(기체, 전차, 거점, 문, 규칙의 시계)은 모두 이 꼴로 옮긴다. */
export interface Group<T extends object = any> {
  list(): T[];
  /** 나고 지는 목록: id로 맞추고, 앞장선 사람에게 없는 것은 걷는다. 아니면 차례로 맞춘다. */
  live?: boolean;
  /** 옮길 칸. 비우면 수·글·참거짓과 그것만 담은 얕은 꾸러미 모두다. 이름이 At으로 끝나는 시각은 저마다의 시계라 뺀다. */
  keys?: readonly string[];
  /** 아직 서 있는지. 비우면 alive·destroyed·broken을 본다. */
  up?(o: T | Packed): boolean;
  /** 묶음에 함께 있지만 옮기지 않는 것 (동료가 대신 앉은 기체) */
  skip?(o: T | Packed): boolean;
  /** 나에게 없는 것을 만든다. 비우면 받은 그대로 쓴다. */
  make?(row: Packed): T | null;
  /** 피해를 준다. 제 규칙의 소리와 그림이 함께 난다. */
  hurt?(o: T, dmg: number): void;
}
export interface Stand extends Vec3 {
  yaw: number;
  pitch: number;
  c?: boolean;
  a?: boolean;
  s?: boolean;
}
/** 저마다의 게임이 제 전장을 보여 주는 창 */
export interface Field {
  /** 이 기기에서 벌어지는 막(1부터). 없으면 0. */
  readonly act: number;
  /** 싸우는 중인지. 카드나 컷신 뒤의 정적에서는 거짓이다. */
  readonly live: boolean;
  /** 두 발로 선 전장. 포탑이나 조종석에 앉은 막이면 null. */
  readonly sim: Battle | null;
  /** 내 체력이 든 것. 체력이 없는 자리(함포, 대공포)면 null. */
  readonly me: { hp: number; max?: number } | null;
  readonly stand: Stand;
  /** 지금까지 쏜 수. 늘면 동료의 화면에서도 내 총구가 번쩍인다. */
  readonly shots: number;
  /** 적이 사람마다 제 전장에서 쏘는 막. 맞는 것도 제 전장에서 정한다. */
  readonly local: boolean;
  readonly groups: Readonly<Record<string, Group>>;
  readonly mark: Omit<Mark, 'act'>;
  /** 새로 생긴 규칙에 귀를 댄다. 걸음마다 불린다. */
  wire(): void;
  /** 받은 전장을 옮겨 적기 전: 파도나 국면이 넘어갔으면 내 규칙도 제 손으로 넘긴다 */
  see(w: World): void;
  /** 전장을 이어받았다 */
  take(): void;
  /** 동료의 몸이 될 아군 병사를 전장에 세운다 */
  enlist(name: string, id: number): Fighter;
  /** 병사의 종류를 숫자 하나로 적고, 그것으로 없는 병사를 세운다 */
  kit?(s: Fighter): number;
  recruit?(row: FoeRow, kit: number): Fighter | null;
  /** 자리에 앉은 동료들: 그림이 있는 막에서는 AI 전우의 기체를 대신 몬다 */
  crew(dt: number): void;
  /** 자리에 앉은 동료가 쏘았다 */
  flare(p: MpPlayer): void;
  /** 자리에 앉은 내가 맞는다 */
  smite(dmg: number, from: Vec3): void;
  /** 자리에 앉은 막에서 동료가 보이는 곳. 보이지 않으면 null. */
  spot(p: MpPlayer): Vec3 | null;
  /** 뒤늦게 온 나를 그 자리에 세운다 */
  place(at: Vec3): void;
  /** 쓰러진 동안 손을 놓는다 */
  rest(): void;
  /** 그 막을 연다. late: 이미 벌어진 판에 끼어들어 연출을 건너뛴다. */
  go(act: number, late: boolean): void;
  /** 방의 승패대로 막을 끝낸다 */
  conclude(win: boolean): void;
}

/** 지금 깨는 막의 요약 */
export interface CampInfo {
  arc: ArcId;
  arcName: string;
  act: number;
  actName: string;
  /** 전장을 쥔 쪽인지, 따라가는 쪽인지 */
  role: 'host' | 'guest';
  count: number;
  /** 이 방에서 함께 끝낸 막 */
  done: number[];
  stage: number;
  stageName: string | null;
  progress: number;
  revives: number;
  down: { left: number } | null;
  allyDown: { id: string; name: string; dist: number; left: number; can: boolean } | null;
  /** 쓰러져 있는 사람들의 id */
  fallen: string[];
}
const title = (arc: ArcId, act: number): Pick<CampInfo, 'arc' | 'arcName' | 'act' | 'actName'> => ({ arc, arcName: ARC_NAMES[arc], act, actName: actName(arc, act) });
/** 방 없이 혼자 연 막의 요약 */
export const soloInfo = (arc: ArcId, { act, mark }: Pick<Field, 'act' | 'mark'>): CampInfo => ({
  ...title(arc, act), role: 'host', count: 1, done: [], stage: mark.stage, stageName: mark.name, progress: mark.prog, revives: 0, down: null, allyDown: null, fallen: [],
});

const KIT = 16;
/** 내 화면에서 쓰러뜨린 것을 이만큼은 살려 내지 않는다(ms). 앞장선 사람의 답이 오는 시간이다. */
const CLAIM_MS = 700;
/** 쓰러졌다는 말이 서버에 닿지 않았으면 다시 한다(ms) */
const RECHECK_MS = 1500;
const SNAP_FAR = 7;
/** 동료의 몸과 내 몸 사이의 가장 가까운 거리(m) */
const ELBOW = 0.75;
const r3 = (n: number): number => Math.round(n * 1000) / 1000;
const scalar = (v: unknown): v is Scalar => v === null || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v.length <= 40);
const tidy = (v: Scalar): Scalar => (typeof v === 'number' ? r3(v) : v);
const flat = (v: unknown): v is Record<string, Scalar> => !!v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype && Object.values(v).every(scalar);
/** 물건 하나를 보낼 수 있는 꼴로 옮겨 적는다 */
export function pack(o: object, keys: readonly string[] = Object.keys(o).filter((k) => !k.endsWith('At'))): Packed {
  const out: Packed = {};
  for (const k of keys) {
    const v = (o as Record<string, unknown>)[k];
    if (scalar(v)) out[k] = tidy(v);
    else if (flat(v)) out[k] = Object.fromEntries(Object.entries(v).map(([q, w]) => [q, tidy(w)]));
  }
  return out;
}
/** 받은 것을 물건에 옮겨 적는다. 원래 가진 칸만 고친다: 남이 보낸 이름으로 새 칸이나 원형을 건드리지 못한다. */
export function unpack(o: object, row: Packed): void {
  const to = o as Record<string, unknown>;
  for (const [k, v] of Object.entries(row)) {
    if (!Object.hasOwn(to, k)) continue;
    const was = to[k];
    if (v !== null && typeof v === 'object') {
      if (flat(was)) unpack(was, v as Packed);
    } else if (v === null || was === null || typeof v === typeof was) to[k] = v;
  }
}
const upright = (o: { alive?: unknown; destroyed?: unknown; broken?: unknown }): boolean => o.alive !== false && o.destroyed !== true && o.broken !== true;
const standing = (g: Group, o: object): boolean => (g.up ?? upright)(o as Packed);
/** 아직 제 전장을 열지 못한 사람의 자리는 비어 있다 */
const known = ({ x, z }: { x: number; z: number }): boolean => x !== 0 || z !== 0;
const hpOf = (o: object): number => (o as { hp?: number }).hp ?? 0;

/**
 * 실제 캠페인을 함께 깨는 연결. 앞장선 사람(lead)의 전장이 진짜다: 그 사람은 전장을 적어 보내고 동료가 준 피해를 받아 넣는다.
 * 나머지는 같은 막을 저마다 열고, 적과 목표를 받은 대로 맞추며, 제가 준 피해만 돌려보낸다. 화면도 문서도 모른다.
 */
export class CampLink {
  /** 함께 깨는 막이 벌어지고 있는지 */
  on = false;
  felled = false;
  /** 방의 승패를 받았다. 이때부터 카드를 띄워도 된다. */
  private over = false;
  private echo = false;
  /** 받은 전장을 옮겨 적는 중 */
  mirroring = false;
  /** 지금 넣는 피해를 준 동료. 내가 준 것이면 null. */
  striker: Fighter | null = null;
  private told = false;
  private stage = 0;
  private acted = 0;
  private sentAt = -Infinity;
  private fellAt = -Infinity;
  private upAt = -Infinity;
  private fires = 0;
  private blows: Blow[] = [];
  private pains: NonNullable<World['h']> = [];
  private inbox: World | null = null;
  private froze: Battle | null = null;
  private was: [Group, object, number, string, number][] = [];
  private readonly raw = new WeakMap<Battle, Battle['damage']>();
  private readonly fired = new WeakMap<object, number>();
  /** 나는 쓰러뜨렸는데 앞장선 사람은 아직이라는 것과, 그 말을 처음 들은 때 */
  private readonly claims = new WeakMap<object, number>();
  private late = false;
  private mine = false;
  private readonly aims = new Map<Fighter, FoeRow>();
  private readonly mates = new Map<string, { s: Fighter; sim: Battle }>();

  constructor(private readonly client: MpClient, private readonly field: Field, private readonly now: () => number = () => performance.now()) {}

  get lead(): boolean {
    return this.client.leading;
  }
  /** 끝난 뒤 다음 막을 내가 여는지 */
  get opener(): boolean {
    return openerOf(this.client.players, this.client.room?.camp) === this.client.me;
  }
  /** 쓰러져도 살려 줄 사람이 있는지 */
  get company(): boolean {
    return this.on && this.others.length > 0;
  }
  get leader(): MpPlayer | undefined {
    return leadOf(this.client.players, this.client.room?.camp);
  }
  poseOf(p: MpPlayer): Pose | null {
    return this.client.pose(p);
  }
  /** AI 전우의 자리를 대신 앉는 사람들. 앞장선 사람을 뺀 차례대로이고, 내 차례에는 (내 몸은 따로 있으니) 앞장선 사람이 앉아 보인다. */
  get seats(): MpPlayer[] {
    if (!this.on) return [];
    const { players, me } = this.client;
    const lead = this.leader;
    return players.filter((p) => p.connected && p !== lead).sort((a, b) => a.slot - b.slot).map((p) => (p === me ? lead! : p));
  }
  /** 나 말고 붙어 있는 사람들 */
  get others(): MpPlayer[] {
    return this.client.players.filter((p) => p.connected && p.id !== this.client.you?.id);
  }
  /** 내 규칙이 스스로 낸 피해와 승패를 듣지 않는 때: 남의 전장을 비추는 중이다 */
  get muted(): boolean {
    return this.on && !this.lead && !this.echo;
  }

  /* ---------- 막의 시작과 끝 ---------- */
  /** 방이 그 막을 시작했다. 이미 그 막에 있으면 하던 대로 둔다. */
  enter(act: number, late: boolean): void {
    const again = this.over || !this.on || !this.field.live;
    Object.assign(this, { on: true, over: false, told: false, felled: false, stage: 0, blows: [], was: [], pains: [], inbox: null, sentAt: -Infinity, upAt: this.now() });
    if (!again && this.field.act === act) return;
    this.aloud(() => this.field.go(act, late));
    Object.assign(this, { late: late && !this.lead, fires: this.field.shots });
  }
  leave(): void {
    if (this.froze) this.froze.frozen = false;
    for (const { s, sim } of this.mates.values()) this.dismiss(s, sim);
    this.mates.clear();
    this.aims.clear();
    Object.assign(this, { on: false, over: false, felled: false, froze: null, inbox: null });
  }
  /** 내 전장의 승패. 카드를 띄워도 되면 true. 앞장선 사람의 승패는 모두의 것이고, 나머지는 방의 소식을 기다린다. */
  settle(win: boolean): boolean {
    if (!this.on || this.over) return true;
    if (!this.lead) return false;
    if (!this.told) this.told = this.client.verdict(win);
    return this.over = true;
  }

  /* ---------- 걸음마다 ---------- */
  /** 규칙이 걷기 전: 받은 전장을 맞추고 동료를 세운다 */
  before(dt: number): void {
    const { field } = this;
    if (!this.on || !field.live) return;
    const { sim } = field;
    if (sim) this.hook(sim);
    field.wire();
    this.reconcile();
    if (sim) this.muster(sim, true);
    if (this.lead) {
      // 전장을 이어받았다: 멈춰 있던 적이 다시 움직인다
      if (this.froze) {
        for (const s of this.froze.soldiers) if (s.brain && s.respawnT === Infinity && !s.alive) s.respawnT = 4;
        this.froze.frozen = false;
      }
      if (this.mine === false) field.take();
      this.froze = null;
      this.aims.clear();
      this.was = [];
    } else {
      this.heed();
      if (sim) {
        sim.frozen = true;
        this.froze = sim;
        for (const s of sim.soldiers) if (s.brain) s.respawnT = Infinity;
      }
      this.echo = true;
      try {
        if (this.inbox) {
          this.mirroring = true;
          field.see(this.inbox);
          this.absorb(this.inbox, field.sim);
          if (this.late) this.join();
        }
      } finally {
        this.echo = this.mirroring = false;
        this.inbox = null;
      }
      this.glide(dt);
      this.was = Object.entries(field.groups).flatMap(([k, g]) => (g.hurt ? g.list().map((o, i): [Group, object, number, string, number] => [g, o, hpOf(o), k, g.live ? (o as { id: number }).id : i]) : []));
    }
    this.mine = this.lead;
    if (this.felled) field.rest();
  }
  /** 뒤늦게 온 사람은 앞장선 사람 곁에서 시작한다 */
  private join(): void {
    const p = this.others.find((q) => q === this.leader);
    const at = p?.alive && !p.v && this.field.sim ? this.client.pose(p) : null;
    if (at && !known(at)) return;
    this.late = false;
    if (at) this.field.place({ x: at.x, y: at.y ?? 0, z: at.z });
  }
  /** 규칙이 걸은 뒤: 내가 준 피해를 모으고, 때가 되면 보낸다 */
  after(dt: number): void {
    const { field, client } = this;
    if (!this.on || !field.live) return;
    const { sim, me, stand } = field;
    // 쓰러진 몸은 저절로 낫지 않는다
    if (this.felled && me) me.hp = 1;
    if (!this.lead) {
      this.heed();
      // 승패는 앞장선 사람의 전장에서만 난다
      if (sim) sim.winner = null;
    }
    if (sim) this.muster(sim, false);
    field.crew(dt);
    client.state({ ...stand, life: Math.round(clamp(this.felled ? 1 : me ? (me.hp / (me.max ?? 100)) * 100 : 100, 1, 100)), v: !sim });
    const now = this.now();
    if (now - this.sentAt < CAMP.worldMs) return;
    this.sentAt = now;
    if (this.lead) this.tell(sim);
    if (field.shots > this.fires && this.others.length) this.blows.push(['f', 0, 0]);
    this.fires = field.shots;
    if (this.blows.length && client.foe(this.blows.slice(0, CAMP.hits))) this.blows = this.blows.slice(CAMP.hits);
  }
  /** 지난번에 적어 둔 뒤로 내가 깎은 만큼을 모은다. 걸음 밖(단추·예약)에서 준 피해도 놓치지 않는다. */
  private heed(): void {
    for (const row of this.was) {
      const [, o, hp, k, id] = row;
      row[2] = hpOf(o);
      if (hp - row[2] > 0.01) this.strikes(k, id, hp - row[2]);
    }
  }
  /** 앞장선 사람의 전장을 적어 보낸다 */
  private tell(sim: Battle | null): void {
    const { field } = this;
    const { stage, prog, name } = field.mark;
    // 카드 없이 이어지는 막에서는 국면을 처음부터 다시 센다
    this.stage = Math.max(field.act === this.acted ? this.stage : 0, Math.round(stage));
    this.acted = field.act;
    const g: NonNullable<World['g']> = {};
    for (const [k, q] of Object.entries(field.groups)) g[k] = q.list().filter((o) => !q.skip?.(o)).slice(0, CAMP.rows).map((o) => pack(o, q.keys));
    const mine = new Set([...this.mates.values()].map((m) => m.s));
    const s = sim?.soldiers.filter((q) => q.brain && q.alive && !mine.has(q)).slice(0, CAMP.rows).map((q): FoeRow => {
      const fire = q.shotAt > (this.fired.get(q) ?? -Infinity);
      this.fired.set(q, q.shotAt);
      return [q.id, r3(q.x), r3(q.y), r3(q.z), r3(q.yaw), r3(q.hp), FLAG.alive + (q.chute ? FLAG.chute : 0) + (fire ? FLAG.fire : 0) + (q.height < 1.5 ? FLAG.crouch : 0) + KIT * (field.kit?.(q) ?? 0)];
    });
    const h = this.pains.splice(0, CAMP.hits);
    this.client.world({ act: field.act, stage: this.stage, prog: clamp(prog, 0, 100), name: name.slice(0, 60) }, { ...(s && { s }), g, ...(h.length && { h }) });
  }

  /* ---------- 받기 ---------- */
  hear(m: ServerMsg): void {
    const mine = (id: string): boolean => id === this.client.you?.id;
    if (!this.on) return;
    if (m.t === 'world') {
      if (this.lead || m.act !== this.field.act) return;
      for (const [id, dmg, x, z] of m.w.h ?? []) if (mine(id)) this.suffer(dmg, { x, y: 1.4, z });
      this.inbox = m.w;
    } else if (m.t === 'foe') for (const b of m.hits) this.take(m.by, b);
    else if (m.t === 'revived' && mine(m.id)) this.rise(m.hp);
    else if (m.t === 'end' && !this.over) {
      this.over = true;
      // 남은 파도를 끝낸 셈 치려면 내 규칙이 다시 들어야 한다: 재갈을 문 채로는 끝나지 않는다
      this.aloud(() => this.field.conclude(m.winner === 0));
      // 끝내느라 치운 것은 내가 준 피해가 아니다
      this.was = [];
    }
  }
  /** 동료가 내 전장에 준 것 */
  private take(by: string, [kind, id, dmg]: Blow): void {
    const { sim, groups } = this.field;
    const mate = this.mates.get(by)?.s;
    if (kind === 'f') {
      const p = this.client.players.find((q) => q.id === by);
      if (sim && mate?.alive) this.flash(sim, mate);
      else if (p?.v) this.field.flare(p);
      return;
    }
    if (!this.lead) return;
    // 쏜 사람을 뇌 없는 병사로 적어 준 피해가 그대로 들어가게 한다 (AI끼리는 피해가 깎인다)
    this.striker = mate ? { ...mate, brain: null } : null;
    try {
      if (kind === 's') {
        const v = sim?.soldiers.find((s) => s.id === id && s.alive && s.team === 'enemy');
        const by = this.striker ?? sim?.player;
        if (v) this.raw.get(sim!)!(v, dmg, by, false, 'rifle', by);
        return;
      }
      const g = Object.hasOwn(groups, kind) ? groups[kind] : undefined;
      const o = g?.live ? g.list().find((q) => (q as { id: number }).id === id) : g?.list()[id];
      if (o && standing(g!, o)) g!.hurt?.(o, dmg);
    } finally {
      this.striker = null;
    }
  }
  private absorb(w: World, sim: Battle | null): void {
    if (w.s && sim) {
      const seen = new Set<Fighter>();
      const byId = new Map(sim.soldiers.filter((s) => s.brain).map((s) => [s.id, s]));
      for (const row of w.s) {
        const s = byId.get(row[0]!) ?? this.field.recruit?.(row, Math.floor(row[6]! / KIT));
        if (!s) continue;
        seen.add(s);
        this.puppet(sim, s, row);
      }
      const mine = new Set([...this.mates.values()].map((q) => q.s));
      for (const s of sim.soldiers) if (s.brain && s.alive && !seen.has(s) && !mine.has(s)) this.drop(sim, s);
    }
    for (const [k, rows] of Object.entries(w.g ?? {})) {
      const g = Object.hasOwn(this.field.groups, k) ? this.field.groups[k] : undefined;
      if (g) this.mirror(g, rows);
    }
  }
  private puppet(sim: Battle, s: Fighter, row: FoeRow): void {
    const [, x, y, z, yaw, hp, flags] = row as [number, number, number, number, number, number, number];
    if (!s.alive) {
      if (this.claimed(s)) return;
      this.claims.delete(s);
      Object.assign(s, { alive: true, x, y, z, yaw, vx: 0, vy: 0, vz: 0, diedAt: -99, hurtAt: -99 });
    }
    s.hp = hp;
    if (s.chute !== undefined) s.chute = !!(flags & FLAG.chute);
    this.aims.set(s, row);
    if (flags & FLAG.fire) this.flash(sim, s);
  }
  /** 총구의 불빛과 총성. 보는 쪽으로 곧게 나간 것으로 그린다. */
  private flash(sim: Battle, s: Fighter): void {
    s.shotAt = sim.time;
    const [cy, far] = [Math.cos(s.pitch), 32];
    sim.events.push({ t: 'shot', who: s, weapon: s.loadout.def.id, impacts: [{ x: s.x - Math.sin(s.yaw) * cy * far, y: s.y + s.height - 0.2 + Math.sin(s.pitch) * far, z: s.z - Math.cos(s.yaw) * cy * far, nx: 0, ny: 1, nz: 0, kind: 'none' }] });
  }
  /** 앞장선 사람의 전장에서 쓰러진 병사 */
  private drop(sim: Battle, s: Fighter): void {
    Object.assign(s, { alive: false, hp: 0, diedAt: sim.time, respawnT: Infinity });
    this.claims.delete(s);
    this.aims.delete(s);
    const by = this.mates.values().next().value?.s;
    if (by && s.team === 'enemy') sim.events.push({ t: 'kill', by, victim: s, head: false, cause: 'rifle' });
  }
  private glide(dt: number): void {
    for (const [s, [, x, y, z, yaw, , flags]] of this.aims as Map<Fighter, [number, number, number, number, number, number, number]>) {
      if (!s.alive) continue;
      const k = Math.hypot(x - s.x, y - s.y, z - s.z) > SNAP_FAR ? 1 : 1 - Math.exp(-dt * 11);
      s.x += (x - s.x) * k;
      s.y += (y - s.y) * k;
      s.z += (z - s.z) * k;
      s.yaw = wrapAngle(s.yaw + wrapAngle(yaw - s.yaw) * k);
      const tall = flags & FLAG.crouch ? 1.2 : 1.8;
      s.height += (tall - s.height) * k;
    }
  }
  private mirror(g: Group, rows: readonly Packed[]): void {
    const list = g.list();
    const had = new Set<object>();
    rows.forEach((row, i) => {
      if (g.skip?.(row)) return;
      let o: object | null | undefined = g.live ? list.find((q) => (q as { id: number }).id === row.id) : list[i];
      const up = standing(g, row);
      if (!o) {
        if (!g.live) return;
        o = g.make ? g.make(row) : { ...row };
        if (!o) return;
        list.push(o);
      } else if (up && !standing(g, o) && this.claimed(o)) return void had.add(o);
      else if (!up && standing(g, o)) g.hurt?.(o, 1e5);
      had.add(o);
      this.claims.delete(o);
      const { x, y, z } = o as Partial<Vec3>;
      unpack(o, row);
      // 소식이 오가는 박자의 흔들림은 반만 따라가 눅인다
      const q = o as Vec3;
      if (x !== undefined && y !== undefined && z !== undefined && Math.hypot(q.x - x, q.y - y, q.z - z) < SNAP_FAR * 3) Object.assign(q, { x: (q.x + x) / 2, y: (q.y + y) / 2, z: (q.z + z) / 2 });
    });
    if (g.live) for (let i = list.length; i--;) if (!had.has(list[i]!) && !g.skip?.(list[i]!)) list.splice(i, 1);
  }
  private claimed(o: object): boolean {
    const since = this.claims.get(o) ?? this.now();
    this.claims.set(o, since);
    return this.now() - since < CLAIM_MS;
  }

  /* ---------- 내가 주고 받는 피해 ---------- */
  private strikes(kind: string, id: number, dmg: number): void {
    const same = this.blows.find((b) => b[0] === kind && b[1] === id);
    if (same) same[2] = Math.min(2000, same[2] + dmg);
    else this.blows.push([kind, id, Math.min(2000, r3(dmg))]);
  }
  /** 피해가 없는 일: 문을 열거나 송신기를 켠다 */
  act(kind: string, id: number): void {
    if (this.muted) this.blows.push([kind, id, 0]);
  }
  /** 동료의 기체나 병사가 내 전장에서 맞았다. 피해는 그 사람이 입는다. */
  wound(p: MpPlayer | string, dmg: number, from: { x: number; z: number }): void {
    const id = typeof p === 'string' ? p : p.id;
    if (this.lead && dmg > 0 && this.client.players.find((q) => q.id === id)?.alive) this.pains.push([id, r3(Math.min(dmg, 1000)), r3(from.x), r3(from.z)]);
  }
  /** 앞장선 사람의 전장에서 내가 맞은 피해를 내 규칙에 넣는다 */
  private suffer(dmg: number, from: Vec3): void {
    const { sim, me } = this.field;
    this.aloud(() => {
      if (sim) {
        const near = sim.soldiers.filter((s) => s.team === 'enemy').sort((a, b) => Math.hypot(a.x - from.x, a.z - from.z) - Math.hypot(b.x - from.x, b.z - from.z))[0];
        if (near) sim.damage(sim.player, dmg, near, false, 'rifle', from);
      } else if (me) this.field.smite(dmg, from);
    });
  }
  /** 따라가는 쪽에서도 이 일만은 내 규칙이 그대로 듣게 한다 */
  aloud(f: () => void): void {
    const was = this.echo;
    this.echo = true;
    try {
      f();
    } finally {
      this.echo = was;
    }
  }
  /** 자동 검증용: 나를 쓰러뜨린다. 체력이 없는 자리거나 곁에 아무도 없으면 false. */
  topple(): boolean {
    const { me } = this.field;
    if (!me || !this.company || this.felled) return false;
    this.aloud(() => this.guard(me, true, () => (me.hp = 0)));
    return this.felled;
  }
  /** 내 몸이 맞는 모든 길목. 곁에 동료가 있으면 죽는 대신 쓰러진다. foe: 적이 준 피해인지. */
  guard(me: { hp: number }, foe: boolean, hit: () => void): void {
    if (!this.on) return hit();
    if (this.felled || this.mirroring || (foe && this.muted && !this.field.local)) return;
    if (!this.others.length) return hit();
    me.hp += 1e4;
    hit();
    me.hp -= 1e4;
    if (me.hp > 0) return;
    me.hp = 1;
    this.fall();
  }
  private fall(): void {
    this.felled = true;
    this.fellAt = this.now();
    this.client.fell();
  }
  private rise(hp: number): void {
    this.felled = false;
    this.upAt = this.now();
    const { me, sim } = this.field;
    if (me) me.hp = Math.max(me.hp, (hp / 100) * (me.max ?? 100));
    // 일어서자마자 다시 쓰러지지 않게 갓 나온 사람처럼 지킨다
    if (sim) sim.player.spawnAt = sim.time;
  }
  /** 말이 길에서 사라졌을 때 서버와 나를 다시 맞춘다 */
  private reconcile(): void {
    const { me } = this.client;
    const now = this.now();
    if (!me || this.client.conn !== 'connected') return;
    if (this.felled && me.alive && now - this.fellAt > RECHECK_MS) {
      this.fellAt = now;
      this.client.fell();
    } else if (!this.felled && !me.alive && now - this.upAt > RECHECK_MS) this.felled = true;
  }

  /* ---------- 동료 ---------- */
  /** step: 규칙이 걷는 동안에는 낙하산을 멘 것으로 적어 AI가 그 몸을 움직이지 못하게 한다 */
  private muster(sim: Battle, step: boolean): void {
    const here = this.others.filter((p) => !p.v && known(this.client.pose(p)));
    for (const [id, m] of this.mates) {
      if (m.sim === sim && here.some((p) => p.id === id)) continue;
      this.dismiss(m.s, m.sim);
      this.mates.delete(id);
    }
    for (const p of here) {
      let m = this.mates.get(p.id);
      if (!m) this.mates.set(p.id, (m = { s: this.field.enlist(p.name, 900 + p.slot), sim }));
      const { s } = m;
      const at = { ...this.client.pose(p) };
      if (s.alive && !p.alive) s.diedAt = sim.time;
      // 같은 자리에서 시작한 두 사람이 서로의 몸속에 서지 않게 비켜 세운다
      const { player: q } = sim;
      const gap = Math.hypot(at.x - q.x, at.z - q.z);
      if (gap < ELBOW && Math.abs((at.y ?? 0) - q.y) < 1.5) {
        at.x = q.x + (gap > 0.01 ? (at.x - q.x) / gap : 0) * ELBOW;
        at.z = q.z + (gap > 0.01 ? (at.z - q.z) / gap : p.slot % 2 ? 1 : -1) * ELBOW;
      }
      Object.assign(s, { x: at.x, y: at.y ?? 0, z: at.z, yaw: at.yaw, pitch: at.pitch, height: (at.c ?? 0) > 0.5 ? 1.2 : 1.8, ads: at.a ?? 0, alive: p.alive, hp: Math.max(1, p.hp), respawnT: Infinity });
      if (s.chute !== undefined) s.chute = step && p.alive;
    }
  }
  private dismiss(s: Fighter, sim: Battle): void {
    const i = sim.soldiers.indexOf(s);
    if (i >= 0) sim.soldiers.splice(i, 1);
  }
  private hook(sim: Battle): void {
    if (this.raw.has(sim)) return;
    const raw = sim.damage.bind(sim);
    this.raw.set(sim, raw);
    sim.damage = (v: Fighter, dmg, by: Fighter, head, cause, from = by) => {
      if (!this.on) return raw(v, dmg, by, head, cause, from);
      const mate = [...this.mates].find(([, m]) => m.s === v)?.[0];
      // 동료의 몸은 여기 없다. 맞은 만큼 그 사람에게 알린다.
      if (mate) return by.team === 'enemy' ? this.wound(mate, dmg, from) : undefined;
      if (v === sim.player) return this.guard(v, by.team === 'enemy', () => raw(v, dmg, by, head, cause, from));
      if (!this.muted) return raw(v, dmg, by, head, cause, from);
      if (by !== sim.player || v.team !== 'enemy') return;
      const was = v.hp;
      raw(v, dmg, by, head, cause, from);
      if (was > v.hp) this.strikes('s', v.id, was - Math.max(0, v.hp));
    };
  }
  /** 내가 살릴 수 있는, 쓰러진 가장 가까운 동료. 자리에 앉은 막에서는 떨어져 있어도 된다. */
  get fallen(): { p: MpPlayer; dist: number; left: number; near: boolean } | null {
    if (!this.on || this.over) return null;
    const { stand, sim } = this.field;
    const list = this.others.filter((p) => !p.alive && this.client.graceOf(p) > 0).map((p) => {
      const at = this.client.pose(p);
      const dist = Math.hypot(at.x - stand.x, (at.y ?? 0) - stand.y, at.z - stand.z);
      return { p, dist, left: this.client.graceOf(p), near: !this.felled && (!sim || !!p.v || dist <= CAMP.range) };
    });
    return list.sort((a, b) => a.dist - b.dist)[0] ?? null;
  }
  revive(): string | null {
    const f = this.fallen;
    return f?.near && this.client.revive(f.p.id) ? f.p.id : null;
  }
  /** 방이 함께 깨는 막의 요약. 본편과 노르망디가 같은 꼴로 내놓는다. 캠페인 방이 아니면 null. */
  get info(): CampInfo | null {
    const { client } = this;
    const { room, run, me } = client;
    if (!room?.camp) return null;
    const { arc, act, done } = room.camp;
    const f = this.fallen;
    const down = room.phase === 'playing' && me?.alive === false;
    return {
      ...title(arc, act), role: client.leading ? 'host' : 'guest', count: client.players.filter((p) => p.connected).length, done: [...done],
      stage: run?.stage ?? 0, stageName: run?.name || null, progress: run?.prog ?? 0, revives: run?.revives ?? 0,
      down: down ? { left: client.graceOf(me!) } : null, allyDown: f && { id: f.p.id, name: f.p.name, dist: f.dist, left: f.left, can: f.near },
      fallen: room.phase === 'playing' ? client.players.filter((p) => !p.alive).map((p) => p.id) : [],
    };
  }
  /** 동료들의 머리 위. 이름표를 다는 데 쓴다. */
  get party(): { p: MpPlayer; at: Vec3 | null }[] {
    if (!this.on) return [];
    return this.others.map((p) => {
      if (p.v || !this.field.sim) return { p, at: this.field.spot(p) };
      const { x, y = 0, z } = this.client.pose(p);
      return { p, at: known({ x, z }) ? { x, y: y + 2.15, z } : null };
    });
  }
}
