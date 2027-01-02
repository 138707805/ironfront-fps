import { makeBrain, updateBot, type Brain } from './ai';
import { attachmentOf, fit, noFitting, type Attachment, type Fitting } from './attachments';
import {
  drainTickets, inZone, loseTickets, makePoint, makeTickets, stepPoint, winnerOf,
  type CaptureEvent, type Point, type PointId, type Tickets,
} from './conquest';
import { Drone, GAIN } from './drone';
import { centerOf, CHAIN_DELAY, gapTo, makeCovers, restsOn, type Cover } from './covers';
import { BARREL_BLAST, blastAt, blastDamage, GRENADE, predictBlast, stepGrenade, type Blast, type Grenade } from './explosion';
import type { Mission, MissionEvent } from './mission';
import { bearing, KillStreak, WIN_STREAK } from './feedback';
import { raySoldier } from './hit';
import { BASES, HALF_X, HALF_Z, POINT_DEFS, type Layout } from './layout';
import { clamp, dirFromAngles, mulberry32, other, yawTo, type Rng, type Team, type Vec3 } from './math';
import { Nav } from './nav';
import { makeBody, PHYS, stepBody, type Body } from './physics';
import { blocked, rayWorld, type Material, type Solid } from './solids';
import { Vault, vaultPlan, type VaultPlan } from '../../../src/core/vault';
import { targetPoint, type Order, type OrderType } from './squad';
import { damageAt, Loadout, scatter, spreadOf, WEAPON_ORDER, type WeaponId } from './weapons';
import { SQUADS } from '../story';

export const PLAYER_RESPAWN = 3;
export const BOT_RESPAWN = 5;
export const ALLY_BOTS = SQUADS.ally.length;
export const ENEMY_BOTS = SQUADS.enemy.length;
export const MAX_GRENADES = 2;
const MAX_HP = 100;
const REGEN_DELAY = 4.5;
const REGEN_RATE = 22;
/** 봇 탄환 피해 보정: 플레이어가 순삭되지 않으면서 봇끼리는 교전이 늘어지지 않게 */
export const BOT_VS_PLAYER = 0.42;
const BOT_VS_BOT = 0.6;
/** 봇의 빗나간 탄에 엄폐물이 금세 사라지지 않게 */
const BOT_VS_COVER = 0.3;
const SPAWN_SHIELD = 1.5;
/** 피격 경직 시간과 재발동 간격 (연사에 영영 굳지 않게) */
const STAGGER = 0.24;
const STAGGER_GAP = 0.9;
/** 이 거리 안에 떨어질 적 수류탄을 경고한다 */
const WARN_RANGE = 11;
/** 총성으로 들킨 뒤 위치가 드러나 있는 시간과, 들은 적이 경계하는 시간(초) */
export const EXPOSE_TIME = 2.5;
const ALERT_TIME = 3;
/** 근접 공격: 닿는 거리(m), 다시 휘두르기까지(초), 손이 묶이는 시간(초) */
export const MELEE = { reach: 2.3, gap: 0.85, busy: 0.38 } as const;
/** 임무에서 드는 총 */
export const VINTAGE_KIT = ['garand', 'thompson'] as const satisfies readonly WeaponId[];

export type SpawnId = 'hq' | 'a' | 'b' | 'c';
export const SPAWN_IDS: readonly SpawnId[] = ['hq', 'a', 'b', 'c'];
export interface SpawnOption {
  id: SpawnId;
  owned: boolean;
  selectable: boolean;
  selected: boolean;
  /** 잠긴 이유 (선택 가능하면 빈 문자열) */
  reason: string;
}
export type Cause = WeaponId | 'grenade' | 'barrel' | 'shell' | 'melee';

export interface Soldier extends Body {
  id: number;
  name: string;
  team: Team;
  brain: Brain | null;
  yaw: number;
  pitch: number;
  hp: number;
  alive: boolean;
  ads: number;
  loadout: Loadout;
  respawnT: number;
  diedAt: number;
  shotAt: number;
  hurtAt: number;
  spawnAt: number;
  kills: number;
  deaths: number;
}

export interface PlayerInput {
  /** 로컬 이동: x 오른쪽, z 앞 */
  mx: number;
  mz: number;
  yaw: number;
  pitch: number;
  sprint: boolean;
  fire: boolean;
  ads: boolean;
  /** 아래는 한 번만 소비되는 펄스 */
  jump: boolean;
  slide: boolean;
  reload: boolean;
  grenade: boolean;
  melee: boolean;
  weapon: number;
  /** 누르고 있는 동안 참 (폭약 설치 등) */
  use: boolean;
}
export const idleInput = (): PlayerInput => ({
  mx: 0, mz: 0, yaw: 0, pitch: 0, sprint: false, fire: false, ads: false,
  jump: false, slide: false, reload: false, grenade: false, melee: false, weapon: -1, use: false,
});

export interface Impact extends Vec3 {
  nx: number;
  ny: number;
  nz: number;
  kind: Material | 'flesh' | 'none';
}
export type GameEvent =
  | MissionEvent
  | { t: 'shot'; who: Soldier; weapon: WeaponId; impacts: Impact[] }
  | { t: 'hit'; by: Soldier; victim: Soldier; damage: number; head: boolean; lethal: boolean; from: Vec3 }
  | { t: 'kill'; by: Soldier; victim: Soldier; head: boolean; cause: Cause }
  | { t: 'streak'; count: number }
  /** 쓰러지지 않고 이어 온 처치가 '연승' 단위에 닿음 */
  | { t: 'winstreak'; run: number }
  | { t: 'order'; order: Order }
  | { t: 'drone'; on: boolean }
  | { t: 'cover'; cover: Cover; by: Soldier; at: Vec3; broke: boolean }
  | { t: 'shout' | 'lob'; who: Soldier }
  | { t: 'point'; point: Point; ev: CaptureEvent }
  | { t: 'explosion'; x: number; y: number; z: number; big: boolean; shell?: boolean }
  | { t: 'melee'; hit: boolean }
  | { t: 'spawn'; who: Soldier }
  | { t: 'land'; speed: number }
  | { t: 'end'; winner: Team }
  | { t: 'dry' | 'reload' | 'reloaded' | 'switch' | 'throw' | 'jump' | 'slide' | 'vault' | 'bounce' };

export interface LiveGrenade extends Grenade {
  by: Soldier;
  /** 예상 폭발 지점 */
  land?: Vec3;
}
export interface Incoming {
  /** 시선 기준 방향(도, 오른쪽 +)과 플레이어까지의 거리 */
  angleDeg: number;
  dist: number;
  ttl: number;
  land: Vec3;
}

export class Sim {
  /** 매치마다 복사한 입체 목록: 엄폐물이 부서지면 빠진다. 원본 맵은 건드리지 않는다. */
  readonly solids: Solid[];
  readonly covers: Cover[];
  readonly points: Point[];
  readonly tickets: Tickets = makeTickets();
  readonly soldiers: Soldier[] = [];
  readonly player: Soldier;
  readonly grenades: LiveGrenade[] = [];
  readonly streak = new KillStreak();
  /** 마지막으로 쓰러진 뒤의 처치 수 */
  run = 0;
  readonly drone = new Drone();
  /** 분대 명령. null이면 분대원이 스스로 거점을 고른다. */
  order: Order | null = null;
  /** 마지막으로 적에게 들린 내 총성 */
  noise: { x: number; z: number; time: number } | null = null;
  /** 봇 AI 정지 (자동 검증용) */
  frozen = false;
  /** 이어지는 임무. 거점전이면 null이다. */
  readonly mission: Mission | null = null;
  /** 창문이나 담장을 넘고 있는 중. 아니면 null. */
  vault: Vault | null = null;
  meleeAt = -9;
  private nextId = 0;
  /** 팀별 다음 수류탄까지 남은 시간: 한꺼번에 쏟아지지 않게 */
  readonly nadeGap: Record<Team, number> = { ally: 5, enemy: 5 };
  /** 배치 선택. null이면 전선에서 가장 가까운 아군 거점으로 자동 배치한다. */
  spawnPick: SpawnId | null = null;
  events: GameEvent[] = [];
  winner: Team | null = null;
  time = 0;
  captures = 0;
  grenadeCount = MAX_GRENADES;
  pathBudget = 0;
  readonly rng: Rng;
  private supplyT = 0;
  private lastPoint: PointId | null = null;
  /** 엄폐물이 아닌 지형: 폭발로부터 엄폐물을 가려 주는 것들 */
  private readonly terrain: readonly Solid[];
  private readonly coverOf: ReadonlyMap<Solid, Cover>;

  /**
   * demo: 타이틀 배경용. 플레이어 없이 봇만 싸우고 티켓은 줄지 않는다.
   * fitting: 고른 부착물. 도중에 바꾸면 다음 스폰부터 단다.
   * campaign: 주면 거점전 대신 그 임무를 진행한다. 거점·티켓·부활이 없고 병사는 임무가 부른다.
   */
  constructor(layout: Layout, readonly nav: Nav, seed: number, readonly demo = false, public fitting: Fitting = noFitting(), campaign?: (sim: Sim) => Mission) {
    this.solids = layout.solids.slice();
    this.covers = makeCovers(layout.covers);
    this.coverOf = new Map(this.covers.map((c) => [c.def.solid, c]));
    this.terrain = this.solids.filter((s) => !this.coverOf.has(s));
    this.rng = mulberry32(seed);
    this.points = campaign ? [] : POINT_DEFS.map((p) => makePoint(p.id, p.x, p.y, p.z, p.r));
    this.player = this.add('나', 'ally', null, new Loadout(campaign ? VINTAGE_KIT : WEAPON_ORDER));
    if (campaign) {
      this.mission = campaign(this);
      return;
    }
    for (const t of ['ally', 'enemy'] as const) for (const m of SQUADS[t]) this.addBot(m.callsign, t, m.gun);
    for (const s of this.soldiers) this.spawn(s, true);
    if (demo) this.player.alive = false;
    this.events = [];
  }

  private addBot(name: string, team: Team, gun: WeaponId): Soldier {
    const l = new Loadout([gun]);
    l.slot.reserve = Infinity;
    return this.add(name, team, makeBrain(0.35 + this.rng() * 0.5), l);
  }
  /** 임무 도중 병사 한 명을 그 자리에 세운다. post가 있으면 그 둘레를 지킨다. */
  recruit(name: string, team: Team, gun: WeaponId, at: Vec3, over: Partial<Brain> = {}): Soldier {
    const s = this.addBot(name, team, gun);
    Object.assign(s, makeBody(at.x, at.y, at.z), { yaw: team === 'ally' ? -Math.PI / 2 : Math.PI / 2, spawnAt: this.time });
    Object.assign(s.brain!, over);
    return s;
  }
  private add(name: string, team: Team, brain: Brain | null, loadout: Loadout): Soldier {
    const s: Soldier = {
      ...makeBody(0, 0, 0), id: this.nextId++, name, team, brain, loadout,
      yaw: 0, pitch: 0, hp: MAX_HP, alive: true, ads: 0, respawnT: 0,
      diedAt: -99, shotAt: -99, hurtAt: -99, spawnAt: 0, kills: 0, deaths: 0,
    };
    this.soldiers.push(s);
    return s;
  }

  /** 플레이어가 쓰러진 뒤 배치 화면을 연다. 고르지 않으면 본부에서 부활한다. */
  openSpawnSelect(): void {
    if (!this.player.alive) this.spawnPick = 'hq';
  }
  spawnOptions(): SpawnOption[] {
    return SPAWN_IDS.map((id, i) => {
      const owner = i ? this.points[i - 1]!.owner : 'ally';
      const owned = owner === 'ally';
      return {
        id, owned, selectable: owned, selected: this.spawnPick === id,
        reason: owned ? '' : owner === 'enemy' ? '적 점령 중' : '중립 거점',
      };
    });
  }
  /** 아군이 점령한 거점과 본부만 고를 수 있다. */
  pickSpawn(id: SpawnId): boolean {
    if (this.player.alive || !this.spawnOptions().find((o) => o.id === id)?.selectable) return false;
    this.spawnPick = id;
    return true;
  }

  /** 플레이어는 전선에 가장 가까운 안전한 아군 거점, 봇은 기지/거점 중 무작위 */
  private spawnAnchor(s: Soldier): Vec3 {
    const owned = this.points.filter((p) => p.owner === s.team && !p.contested && !p.capturing);
    if (s.brain) return owned.length && this.rng() < 0.45 ? owned[Math.floor(this.rng() * owned.length)]! : BASES[s.team];
    const front = this.points.filter((p) => p.owner !== s.team);
    const gap = (p: Vec3): number => Math.min(...front.map((f) => Math.hypot(f.x - p.x, f.z - p.z)));
    return owned.sort((a, b) => gap(a) - gap(b))[0] ?? BASES[s.team];
  }

  /** 분대 전체에 명령을 내린다. 거점을 비우면 targetPoint가 정한다. */
  command(type: OrderType, pick?: PointId): Order {
    const point = targetPoint(type, pick, this.lastPoint, this.points, this.player);
    if (point) this.lastPoint = point;
    this.order = { type, point, since: this.time };
    // 다음 틱에 바로 새 길을 찾는다
    for (const s of this.soldiers) if (s.team === 'ally' && s.brain) s.brain.repathT = 0;
    this.events.push({ t: 'order', order: this.order });
    return this.order;
  }
  launchDrone(): boolean {
    if (!this.drone.launch()) return false;
    this.events.push({ t: 'drone', on: true });
    return true;
  }
  /** 고른 부착물을 플레이어의 총에 단다. 탄약은 refill이 채운다. */
  equip(): void {
    for (const slot of this.player.loadout.slots) {
      slot.fitted = attachmentOf(this.fitting, slot.def.id);
      slot.def = fit(slot.def.id, slot.fitted);
    }
  }
  get attachment(): Attachment | null {
    return this.player.loadout.slot.fitted ?? null;
  }
  /** 총성으로 위치가 드러나 있는지 */
  get exposed(): boolean {
    return !!this.noise && this.time - this.noise.time < EXPOSE_TIME;
  }

  spawn(s: Soldier, atBase = false): void {
    const pick = s.brain ? null : this.spawnPick;
    if (pick) this.spawnPick = null;
    const a = atBase || pick === 'hq' ? BASES[s.team] : pick ? this.points[SPAWN_IDS.indexOf(pick) - 1]! : this.spawnAnchor(s);
    const base = a === BASES[s.team];
    let n = 0;
    // 적 시야에 바로 노출되는 자리는 피한다
    for (let i = 0; i < 10; i++) {
      n = this.nav.randomNear(a, base ? 7 : 12, this.rng);
      const p = this.nav.nodes[n]!;
      const seen = this.soldiers.some(
        (e) =>
          e.alive && e.team !== s.team && Math.hypot(e.x - p.x, e.z - p.z) < 35 &&
          !blocked({ x: e.x, y: e.y + 1.6, z: e.z }, { x: p.x, y: p.y + 1.2, z: p.z }, this.solids),
      );
      const crowded = this.soldiers.some((e) => e !== s && e.alive && Math.hypot(e.x - p.x, e.z - p.z) < 1.3);
      if (!seen && !crowded) break;
    }
    const p = this.nav.nodes[n]!;
    Object.assign(s, makeBody(p.x, p.y, p.z));
    s.yaw = base ? (s.team === 'ally' ? -Math.PI / 2 : Math.PI / 2) : yawTo(BASES[other(s.team)].x - p.x, -p.z);
    s.pitch = 0;
    s.hp = MAX_HP;
    s.alive = true;
    s.ads = 0;
    s.spawnAt = this.time;
    s.hurtAt = -99;
    if (!s.brain) this.equip();
    s.loadout.refill();
    if (s.brain) {
      s.loadout.slot.reserve = Infinity;
      s.brain = makeBrain(s.brain.skill);
    } else {
      this.grenadeCount = MAX_GRENADES;
    }
    this.events.push({ t: 'spawn', who: s });
  }

  eye(s: Soldier): Vec3 {
    return { x: s.x, y: s.y + s.height - 0.2, z: s.z };
  }

  step(dt: number, input: PlayerInput): void {
    const n = Math.max(1, Math.ceil(dt * 30));
    for (let i = 0; i < n && !this.winner; i++) {
      this.tick(dt / n, input);
      input.jump = input.slide = input.reload = input.grenade = input.melee = false;
      input.weapon = -1;
    }
  }

  private tick(dt: number, input: PlayerInput): void {
    this.time += dt;
    this.pathBudget = 2;
    this.mission?.step(dt, input);
    if (!this.demo) this.stepPlayer(dt, input);
    for (const s of this.soldiers) {
      s.loadout.update(s.brain ? dt : 0);
      if (!s.brain) continue;
      if (s.alive) {
        if (!this.frozen && !s.brain.idle) updateBot(this, s, dt);
      } else if ((s.respawnT -= dt) <= 0) this.spawn(s);
    }
    this.nadeGap.ally -= dt;
    this.nadeGap.enemy -= dt;
    this.stepGrenades(dt);
    if (this.drone.update(dt)) this.events.push({ t: 'drone', on: false });
    for (const c of this.covers) if (c.fuse > 0 && (c.fuse -= dt) <= 0) this.breakCover(c, c.by!);
    for (const p of this.points) {
      const count = (t: Team): number => this.soldiers.filter((s) => s.alive && s.team === t && inZone(p, s)).length;
      const ev = stepPoint(p, count('ally'), count('enemy'), dt);
      if (!ev) continue;
      this.events.push({ t: 'point', point: p, ev });
      if (ev.kind === 'captured' && ev.team === 'ally' && this.player.alive && inZone(p, this.player)) {
        this.captures++;
        this.drone.gain(GAIN.point);
      }
    }
    if (this.demo || this.mission) return;
    drainTickets(this.tickets, this.points, dt);
    this.winner = winnerOf(this.tickets);
    if (this.winner) this.events.push({ t: 'end', winner: this.winner });
  }

  /** 지금 정면의 창문·담장을 넘을 수 있으면 그 길. Space와 뛰어넘기 단추가 점프 대신 이 길을 탄다. */
  get vaultable(): VaultPlan | null {
    const p = this.player;
    return p.alive && p.grounded && p.slideT <= 0 && !this.vault && !this.mission?.riding ? vaultPlan(p, p.yaw, this.solids) : null;
  }
  /** 뛰어넘기를 시작하거나 잇는다. 그동안은 걷지도 쏘지도 못한다. */
  private vaulting(p: Soldier, i: PlayerInput, dt: number): boolean {
    if (!this.vault) {
      const plan = i.jump ? this.vaultable : null;
      if (!plan) return false;
      this.vault = new Vault(plan);
      this.events.push({ t: 'vault' });
    }
    // 맞았거나 뒤로 당기면 물러선다
    if (i.mz < -0.5 || (this.vault.t > 0.05 && this.time - p.hurtAt < 0.05)) this.vault.retreat();
    p.ads = Math.max(0, p.ads - dt * 6);
    if (this.vault.step(p, dt, this.solids)) this.vault = null;
    return true;
  }
  private stepPlayer(dt: number, i: PlayerInput): void {
    const p = this.player;
    if (!p.alive) {
      this.vault = null;
      // 임무에서는 부활하지 않고 저장 지점부터 다시 한다
      if (this.mission) return;
      // 기다리는 사이 거점을 빼앗기면 본부로 되돌린다
      if (this.spawnPick && !this.pickSpawn(this.spawnPick)) this.spawnPick = 'hq';
      if ((p.respawnT -= dt) <= 0) this.spawn(p);
      return;
    }
    p.yaw = i.yaw;
    p.pitch = i.pitch;
    if (this.mission?.riding) return;
    const g = p.loadout;
    if (g.update(dt) === 'reloaded') this.events.push({ t: 'reloaded' });
    if (this.vaulting(p, i, dt)) return;

    const sprint = i.sprint && i.mz > 0.3 && !i.fire && !i.ads;
    const cos = Math.cos(i.yaw);
    const sin = Math.sin(i.yaw);
    let mx = i.mx;
    let mz = i.mz;
    const l = Math.hypot(mx, mz);
    if (l > 1) {
      mx /= l;
      mz /= l;
    }
    // 멈췄거나 천천히 걸을 때는 앉고, 빠르게 움직일 때는 미끄러진다. 임무에서는 늘 앉는다.
    const slide = i.slide && !this.mission && Math.hypot(p.vx, p.vz) > PHYS.minSlideSpeed;
    if (i.slide && !slide) p.crouch = !p.crouch;
    if (sprint && this.mission) p.crouch = false;
    const r = stepBody(
      p,
      { dirX: cos * mx - sin * mz, dirZ: -sin * mx - cos * mz, sprint, ads: i.ads, jump: i.jump, slide, pace: g.def.pace * (this.mission?.wade(p) ?? 1) },
      dt,
      this.solids,
    );
    if (r.jumped) this.events.push({ t: 'jump' });
    if (r.slid) this.events.push({ t: 'slide' });
    if (r.landed > 2) this.events.push({ t: 'land', speed: r.landed });

    if (i.weapon >= 0 && g.switchTo(i.weapon)) this.events.push({ t: 'switch' });
    const wantAds = i.ads && g.switchT <= 0 && g.reloadT <= 0;
    p.ads = clamp(p.ads + ((wantAds ? 1 : -1) * dt) / g.def.adsTime, 0, 1);
    if (i.reload && g.reload()) this.events.push({ t: 'reload' });
    if (i.melee) this.melee(p);
    this.trigger(p, i.fire);
    if (g.slot.mag === 0 && g.cooldown <= 0.05 && g.reload()) this.events.push({ t: 'reload' });
    if (i.grenade && this.grenadeCount > 0) this.throwGrenade(p);

    if (this.time - p.hurtAt > REGEN_DELAY) p.hp = Math.min(MAX_HP, p.hp + REGEN_RATE * dt);
    this.resupply(p, dt);
  }

  /** 아군 기지나 안전한 아군 거점에서 탄약·수류탄이 천천히 채워진다. */
  private resupply(p: Soldier, dt: number): void {
    const near = this.mission
      ? this.mission.crates.some((c) => Math.hypot(p.x - c.x, p.z - c.z) < 3 && Math.abs(p.y - c.y) < 1.5)
      : Math.hypot(p.x - BASES.ally.x, p.z - BASES.ally.z) < 14 || this.points.some((q) => q.owner === 'ally' && !q.contested && inZone(q, p));
    this.supplyT = near ? this.supplyT + dt : 0;
    if (this.supplyT < (this.mission ? 1 : 3)) return;
    this.supplyT = 0;
    this.grenadeCount = Math.min(MAX_GRENADES, this.grenadeCount + 1);
    for (const s of p.loadout.slots) s.reserve = Math.min(s.def.reserve, s.reserve + s.def.mag);
  }

  /** 총으로 후려치기: 코앞의 적 하나를 쓰러뜨린다. 휘두르는 동안에는 쏠 수 없다. */
  private melee(p: Soldier): void {
    if (this.time - this.meleeAt < MELEE.gap) return;
    this.meleeAt = this.time;
    const g = p.loadout;
    g.reloadT = 0;
    g.cooldown = Math.max(g.cooldown, MELEE.busy);
    const eye = this.eye(p);
    const reach = (e: Soldier): number => Math.hypot(e.x - p.x, e.z - p.z);
    const foe = this.soldiers
      .filter((e) => e.alive && e.team !== p.team && reach(e) < MELEE.reach && Math.abs(e.y - p.y) < 1.6 && Math.abs(bearing(p.yaw, e.x - p.x, e.z - p.z)) < 50 && !blocked(eye, { x: e.x, y: e.y + e.height * 0.7, z: e.z }, this.solids))
      .sort((a, b) => reach(a) - reach(b))[0];
    this.events.push({ t: 'melee', hit: !!foe });
    if (foe) this.damage(foe, 250, p, false, 'melee');
  }

  /** 방아쇠 처리 + 명중 판정. 실제로 발사되면 true. */
  trigger(s: Soldier, pressed: boolean): boolean {
    const g = s.loadout;
    const bloom = g.bloom;
    const r = g.pull(pressed);
    if (r === 'dry' && !s.brain) this.events.push({ t: 'dry' });
    if (r !== 'fire') return false;
    s.shotAt = this.time;
    const w = g.def;
    const o = this.eye(s);
    const spread = spreadOf(w, {
      ads: s.ads, speed: Math.hypot(s.vx, s.vz), airborne: !s.grounded, bloom,
    });
    const aim = dirFromAngles(s.yaw, s.pitch);
    const impacts: Impact[] = [];
    const hurt = new Map<Soldier, { dmg: number; head: boolean }>();
    const struck = new Map<Cover, { dmg: number; at: Vec3 }>();
    for (let k = 0; k < w.pellets; k++) {
      const d = scatter(aim, spread, this.rng);
      const wall = rayWorld(o, d, 220, this.solids);
      let t = wall?.t ?? 220;
      let victim: Soldier | null = null;
      let head = false;
      for (const e of this.soldiers) {
        if (!e.alive || e.team === s.team) continue;
        const h = raySoldier(o, d, e, t);
        if (h) {
          t = h.t;
          victim = e;
          head = h.part === 'head';
        }
      }
      const at = { x: o.x + d.x * t, y: o.y + d.y * t, z: o.z + d.z * t };
      if (victim) {
        const rec = hurt.get(victim) ?? { dmg: 0, head: false };
        rec.dmg += damageAt(w, t, head ? 'head' : 'body');
        rec.head ||= head;
        hurt.set(victim, rec);
        impacts.push({ ...at, nx: -d.x, ny: -d.y, nz: -d.z, kind: 'flesh' });
      } else {
        const c = wall?.solid && this.coverOf.get(wall.solid);
        if (c) struck.set(c, { dmg: (struck.get(c)?.dmg ?? 0) + damageAt(w, t, 'body'), at });
        impacts.push({ ...at, nx: wall?.nx ?? 0, ny: wall?.ny ?? 1, nz: wall?.nz ?? 0, kind: wall?.mat ?? 'none' });
      }
    }
    this.events.push({ t: 'shot', who: s, weapon: w.id, impacts });
    if (!s.brain && w.noise) this.alarm(s, w.noise);
    for (const [v, h] of hurt) this.damage(v, h.dmg, s, h.head, w.id);
    for (const [c, h] of struck) this.damageCover(c, h.dmg * (s.brain ? BOT_VS_COVER : 1), s, h.at);
    return true;
  }

  /** 플레이어의 총성: 들리는 거리의 적이 쏜 자리를 돌아보고, 내 위치가 잠시 드러난다. */
  private alarm(s: Soldier, range: number): void {
    this.noise = { x: s.x, z: s.z, time: this.time };
    for (const e of this.soldiers) {
      if (e.brain && e.team !== s.team && Math.hypot(e.x - s.x, e.z - s.z) <= range) e.brain.alertT = ALERT_TIME;
    }
  }

  /** from: 피해가 날아온 지점 (폭발이면 폭심) */
  damage(v: Soldier, raw: number, by: Soldier, head: boolean, cause: Cause, from: Vec3 = by): void {
    if (!v.alive) return;
    if (!v.brain && this.time - v.spawnAt < SPAWN_SHIELD) return;
    let dmg = raw * (by.brain ? (v.brain ? BOT_VS_BOT : BOT_VS_PLAYER) : 1);
    // 이야기에 꼭 필요한 병사는 플레이어만 쓰러뜨릴 수 있다
    if (v.brain?.tough && by.brain) dmg = Math.min(dmg, Math.max(0, v.hp - 30));
    v.hp -= dmg;
    v.hurtAt = this.time;
    const lethal = v.hp <= 0;
    this.events.push({ t: 'hit', by, victim: v, damage: dmg, head, lethal, from: { x: from.x, y: from.y, z: from.z } });
    if (v.brain && this.time > v.brain.staggerAt + STAGGER_GAP) v.brain.staggerAt = this.time;
    if (v.brain && !v.brain.target) {
      // 맞으면 쏜 쪽을 돌아본다
      v.brain.thinkT = 0;
      v.yaw = yawTo(by.x - v.x, by.z - v.z);
    }
    if (!lethal) return;
    v.hp = 0;
    v.alive = false;
    v.diedAt = this.time;
    v.deaths++;
    v.respawnT = this.mission ? Infinity : v.brain ? BOT_RESPAWN : PLAYER_RESPAWN;
    if (by.team !== v.team) by.kills++;
    if (!this.demo && !this.mission) loseTickets(this.tickets, v.team);
    this.events.push({ t: 'kill', by, victim: v, head, cause });
    if (v === this.player) this.run = 0;
    if (by !== this.player || v.team === by.team || this.mission) return;
    this.events.push({ t: 'streak', count: this.streak.add(this.time) });
    if (++this.run % WIN_STREAK === 0) this.events.push({ t: 'winstreak', run: this.run });
    // 아군 거점에 들어온 적을 막아 내면 거점 몫으로 쳐준다
    this.drone.gain(this.points.some((p) => p.owner === 'ally' && inZone(p, v)) ? GAIN.point : GAIN.kill);
  }
  staggered(s: Soldier): boolean {
    return !!s.brain && this.time - s.brain.staggerAt < STAGGER;
  }

  damageCover(c: Cover, dmg: number, by: Soldier, at: Vec3, chain = false): void {
    if (c.broken || c.fuse > 0) return;
    c.hp = Math.max(0, c.hp - dmg);
    c.hitAt = this.time;
    // 다른 폭발에 휘말린 드럼통은 한 박자 늦게 터진다
    const cook = chain && c.def.kind === 'barrel';
    if (c.hp <= 0 && !cook) return this.breakCover(c, by);
    this.events.push({ t: 'cover', cover: c, by, at, broke: false });
    if (c.hp > 0) return;
    c.fuse = CHAIN_DELAY;
    c.by = by;
  }

  /** 충돌 입체를 없애고, 위에 얹힌 엄폐물도 함께 무너뜨린다. 드럼통이면 폭발한다. */
  private breakCover(c: Cover, by: Soldier): void {
    if (c.broken) return;
    const { solid, kind } = c.def;
    c.broken = true;
    c.hp = c.fuse = 0;
    c.hitAt = this.time;
    this.solids.splice(this.solids.indexOf(solid), 1);
    this.events.push({ t: 'cover', cover: c, by, at: centerOf(solid), broke: true });
    for (const o of this.covers) if (!o.broken && restsOn(o.def.solid, solid)) this.breakCover(o, by);
    if (kind === 'barrel') this.explode(centerOf(solid), by, 'barrel', BARREL_BLAST);
  }

  /**
   * 폭발 한 번. 수류탄은 던진 팀을 다치게 하지 않지만(플레이어 자신은 예외),
   * 드럼통은 환경 폭발이라 근처의 모두를 휩쓴다.
   */
  explode(at: Vec3, by: Soldier, cause: 'grenade' | 'barrel' | 'shell', b: Blast = GRENADE): void {
    this.events.push({ t: 'explosion', x: at.x, y: at.y, z: at.z, big: cause !== 'grenade', ...(cause === 'shell' && { shell: true }) });
    const c = { x: at.x, y: at.y + 0.25, z: at.z };
    const hits = this.soldiers.map((s): [Soldier, number] => {
      if (!s.alive || (cause === 'grenade' && s.team === by.team && (s !== by || by.brain))) return [s, 0];
      const dmg = blastAt(c, s, this.solids, b);
      return [s, s === by ? dmg * 0.6 : dmg];
    });
    for (const o of this.covers) {
      const { solid } = o.def;
      const gap = gapTo(c, solid);
      if (o.broken || gap >= b.radius) continue;
      this.damageCover(o, blastDamage(gap, blocked(c, centerOf(solid), this.terrain), b), by, centerOf(solid), true);
    }
    for (const [s, dmg] of hits) if (dmg > 0) this.damage(s, dmg, by, false, cause, at);
  }

  private throwGrenade(p: Soldier): void {
    this.grenadeCount--;
    const d = dirFromAngles(p.yaw, Math.min(1.3, p.pitch + 0.16));
    const e = this.eye(p);
    this.launch(p, {
      x: e.x, y: e.y - 0.1, z: e.z,
      vx: d.x * GRENADE.throwSpeed + p.vx * 0.5, vy: d.y * GRENADE.throwSpeed, vz: d.z * GRENADE.throwSpeed + p.vz * 0.5,
      fuse: GRENADE.fuse,
    });
    this.events.push({ t: 'throw' });
  }
  launch(by: Soldier, g: Grenade): void {
    this.grenades.push({ ...g, by, land: predictBlast(g, this.solids) });
  }

  /** 플레이어를 위협하는 가장 급한 적 수류탄 */
  incoming(): Incoming | null {
    const p = this.player;
    if (!p.alive) return null;
    let best: Incoming | null = null;
    for (const g of this.grenades) {
      if (g.by.team === p.team || (best && best.ttl < g.fuse)) continue;
      const at = g.land ?? g;
      const land = Math.hypot(at.x - p.x, at.z - p.z);
      const dist = Math.hypot(g.x - p.x, g.z - p.z);
      if (Math.min(land, dist) > WARN_RANGE) continue;
      best = { angleDeg: bearing(p.yaw, g.x - p.x, g.z - p.z), dist, ttl: Math.max(0, g.fuse), land: at };
    }
    return best;
  }

  private stepGrenades(dt: number): void {
    for (let i = this.grenades.length - 1; i >= 0; i--) {
      const g = this.grenades[i]!;
      if (stepGrenade(g, dt, this.solids)) this.events.push({ t: 'bounce' });
      if (g.fuse > 0) continue;
      this.grenades.splice(i, 1);
      this.explode(g, g.by, 'grenade');
    }
  }
}

// shortcut: 엄폐물이 부서져도 길찾기 격자는 그대로라 봇이 빈자리를 돌아간다, 파괴물이 길목을 막는 맵이 생기면 해당 칸만 다시 굽는다
export function makeNav(layout: Layout): Nav {
  return new Nav(layout.solids, HALF_X, HALF_Z, BASES.ally);
}
export { PHYS };
