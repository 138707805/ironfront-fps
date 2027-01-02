import { makeBrain, updateBot, type Brain } from './ai';
import { ASSAULT, Barrage, BARRAGE, guardOf, GUARD, PIN, POSTS, Pressure } from './assault';
import { attachmentOf, fit, noFitting, type Attachment, type Fitting } from './attachments';
import {
  drainTickets, inZone, loseTickets, makePoint, makeTickets, stepPoint, winnerOf,
  type CaptureEvent, type Point, type PointId, type Tickets,
} from './conquest';
import { Drone, GAIN } from './drone';
import { centerOf, CHAIN_DELAY, gapTo, makeCovers, restsOn, type Cover } from './covers';
import { BARREL_BLAST, blastAt, blastDamage, GRENADE, predictBlast, stepGrenade, type Blast, type Grenade } from './explosion';
import { bearing, KillStreak, WIN_STREAK } from './feedback';
import { FlashField } from './flash';
import { raySoldier } from './hit';
import { FIRE, FireField } from './incendiary';
import { Frontline, type Bases, type StageNo } from './frontline';
import { HALF_X, HALF_Z, type Layout, type Rect } from './layout';
import { hurtJammer, jamming, JAMMER, JAMMERS, makeJammer, type Jammer } from './jammer';
import { clamp, dirFromAngles, lerp, mulberry32, other, yawTo, type Rng, type Team, type Vec3 } from './math';
import { Nav } from './nav';
import { leap, makeBody, PHYS, stepBody, type Body } from './physics';
import { chestOf, covers, hurtPillbox, makePillbox, PILLBOX, stepPillbox, type Pillbox } from './pillbox';
import { SMOKE, SmokeField } from './smoke';
import { blocked, rayWorld, type Land, type Material, type RayHit, type Solid } from './solids';
import { targetPoint, type Order, type OrderType } from './squad';
import { THROWABLES, type ThrowableId } from './throwables';
import { Uplink } from './uplink';
import { Vault, vaultPlan, type VaultPlan } from './vault';
import { damageAt, Loadout, scatter, spreadOf, type WeaponId } from './weapons';
import { SQUADS, type ActNo } from '../story';

export const PLAYER_RESPAWN = 3;
export const BOT_RESPAWN = 5;
export const ALLY_BOTS = SQUADS.ally.length;
export const ENEMY_BOTS = SQUADS.enemy.length;
export const MAX_GRENADES = THROWABLES.grenade.count;
export const MAX_HP = 100;
const REGEN_DELAY = 4.5;
const REGEN_RATE = 22;
/** 봇 탄환 피해 보정: 플레이어가 순삭되지 않으면서 봇끼리는 교전이 늘어지지 않게 */
export const BOT_VS_PLAYER = 0.42;
const BOT_VS_BOT = 0.6;
/** 하늘의 낙하산은 플레이어의 몫이다: 봇은 좀처럼 떨어뜨리지 못한다 */
const BOT_VS_CHUTE = 0.3;
/** 봇의 빗나간 탄에 엄폐물이 금세 사라지지 않게 */
const BOT_VS_COVER = 0.3;
const SPAWN_SHIELD = 1.5;
/** 피격 경직 시간과 재발동 간격 (연사에 영영 굳지 않게) */
const STAGGER = 0.24;
const STAGGER_GAP = 0.9;
/** 이 거리 안에 떨어질 적 수류탄을 경고한다 */
const WARN_RANGE = 11;
/** 철조망: 걸리면 느려지고, 플레이어는 조금씩 긁힌다 (죽지는 않는다) */
export const WIRE = { pace: 0.4, damage: 4, every: 0.7 } as const;
/** 총성으로 들킨 뒤 위치가 드러나 있는 시간과, 들은 적이 경계하는 시간(초) */
export const EXPOSE_TIME = 2.5;
const ALERT_TIME = 3;
/** 캠페인: 막의 목표를 이룬 뒤 마지막 무전을 듣는 시간(초). 이동안은 다치지 않는다. */
export const OUTRO = 5.4;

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
/**
 * 보통 규칙 위에 얹는 임무. 적의 등장과 승패를 대신 정하고, 적은 스스로 되살아나지 않는다.
 * 티켓은 줄지 않는다.
 */
export interface Mission {
  /** 지금 다투는 거점 */
  live(points: readonly Point[]): readonly Point[];
  step(sim: Sim, dt: number): void;
  judge(sim: Sim): Team | null;
}
export type Cause = WeaponId | 'grenade' | 'barrel' | 'pillbox' | 'fire' | 'aa';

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
  /** 플레이어가 마지막으로 맞힌 시각 */
  taggedAt: number;
  spawnAt: number;
  kills: number;
  deaths: number;
  /** 이름 없는 해변 수비병 */
  garrison: boolean;
  /** 낙하산에 매달려 있는 동안: 걷지도 쏘지도 않고, 자리는 임무가 정한다 */
  chute: boolean;
}

export interface PlayerInput {
  /** 로컬 이동: x 오른쪽, z 앞 */
  mx: number;
  mz: number;
  yaw: number;
  pitch: number;
  sprint: boolean;
  /** W·A·S·D 두 번 연타로 달리는 중. 옆과 뒤로도 달린다. */
  dash?: boolean;
  fire: boolean;
  ads: boolean;
  /** 아래는 한 번만 소비되는 펄스 */
  jump: boolean;
  slide: boolean;
  reload: boolean;
  grenade: boolean;
  smoke: boolean;
  /** 고른 투척무기를 던진다. 총을 들지 않는 임무에서도 듣는다. */
  throw: boolean;
  weapon: number;
}
export const idleInput = (): PlayerInput => ({
  mx: 0, mz: 0, yaw: 0, pitch: 0, sprint: false, fire: false, ads: false,
  jump: false, slide: false, reload: false, grenade: false, smoke: false, throw: false, weapon: -1,
});

export interface Impact extends Vec3 {
  nx: number;
  ny: number;
  nz: number;
  kind: Material | 'flesh' | 'none';
}
export type GameEvent =
  | { t: 'shot'; who: Soldier; weapon: WeaponId; impacts: Impact[] }
  | { t: 'hit'; by: Soldier; victim: Soldier; damage: number; head: boolean; lethal: boolean; from: Vec3; cause: Cause }
  | { t: 'kill'; by: Soldier; victim: Soldier; head: boolean; cause: Cause }
  | { t: 'streak'; count: number }
  /** 쓰러지지 않고 이어 온 처치가 '연승' 단위에 닿음 */
  | { t: 'winstreak'; run: number }
  | { t: 'order'; order: Order }
  | { t: 'drone'; on: boolean }
  | { t: 'cover'; cover: Cover; by: Soldier; at: Vec3; broke: boolean }
  | { t: 'shout' | 'lob'; who: Soldier }
  | { t: 'point'; point: Point; ev: CaptureEvent }
  /** 전선이 다음 단계로 넘어감. stage는 새로 열린 단계, 끝났으면 done. */
  | { t: 'stage'; stage: StageNo; done: boolean }
  | { t: 'pillshot'; box: Pillbox; impact: Impact }
  | { t: 'pillbox'; box: Pillbox; by: Soldier; at: Vec3; broke: boolean }
  /** 표적 없이 모래밭을 훑는 제압사격 */
  | { t: 'suppress'; box: Pillbox; impact: Impact }
  /** 플레이어에게 화력이 몰리기 시작함 */
  | { t: 'pinned' }
  | { t: 'jammer'; jammer: Jammer; by: Soldier; at: Vec3; broke: boolean }
  /** 지원 요청 송신을 시작했거나(false) 끝냄(true) */
  | { t: 'uplink'; done: boolean }
  | { t: 'wire' }
  | { t: 'explosion'; x: number; y: number; z: number; big: boolean }
  /** 연막탄을 던졌거나(false) 터졌다(true) */
  | { t: 'smoke'; at: Vec3; pop: boolean }
  /** 섬광탄을 던졌거나 터졌다 */
  | { t: 'flash'; ev: 'throw' | 'pop'; at: Vec3 }
  /** 소이탄에 불을 붙여 던졌거나, 바닥에 번졌거나, 다 탔다 */
  | { t: 'fire'; ev: 'ignite' | 'pop' | 'done'; at: Vec3 }
  | { t: 'throw'; id: ThrowableId }
  | { t: 'spawn'; who: Soldier }
  /** leapt: 슬점으로 날았다 */
  | { t: 'land'; speed: number; leapt: boolean }
  | { t: 'end'; winner: Team }
  | { t: 'dry' | 'reload' | 'reloaded' | 'switch' | 'jump' | 'slide' | 'slidejump' | 'vault' | 'bounce' };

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
  readonly solids: Solid[] & { land?: Land | undefined };
  readonly covers: Cover[];
  readonly points: Point[];
  /** 해안 모드의 3단계 전선. 시가전이면 null. */
  readonly front: Frontline | null;
  readonly pillboxes: Pillbox[];
  /** 캠페인 2막에만 서 있는 차단 중계기 */
  readonly jammers: Jammer[];
  /** 캠페인 3막의 지원 요청 */
  readonly uplink = new Uplink();
  /** 막의 목표를 모두 이룬 뒤 지난 시간 */
  outro = 0;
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
  /** 팀별 다음 수류탄까지 남은 시간: 한꺼번에 쏟아지지 않게 */
  readonly nadeGap: Record<Team, number> = { ally: 5, enemy: 5 };
  /** 배치 선택. null이면 전선에서 가장 가까운 아군 거점으로 자동 배치한다. */
  spawnPick: SpawnId | null = null;
  events: GameEvent[] = [];
  winner: Team | null = null;
  time = 0;
  captures = 0;
  grenadeCount = MAX_GRENADES;
  smokeCount: number = SMOKE.count;
  readonly smoke: SmokeField;
  private smokeT = 0;
  /** G로 던질 것 */
  throwable: ThrowableId = 'grenade';
  flashCount = THROWABLES.flash.count;
  incendiaryCount = THROWABLES.incendiary.count;
  readonly flash: FlashField;
  readonly fire: FireField;
  private flashT = 0;
  private fireT = 0;
  /** 불에 탄 보병의 피해를 모으는 시간 */
  private scorchT = 0;
  /** 총 대신 다른 것을 든 임무: 방아쇠·재장전·교체·수류탄을 임무가 맡는다 */
  unarmed = false;
  /** 창문이나 담장을 넘고 있는 중. 아니면 null. */
  vault: Vault | null = null;
  pathBudget = 0;
  readonly rng: Rng;
  private supplyT = 0;
  private lastPoint: PointId | null = null;
  /** 엄폐물이 아닌 지형: 폭발로부터 엄폐물을 가려 주는 것들 */
  private readonly terrain: readonly Solid[];
  private readonly coverOf: ReadonlyMap<Solid, Cover>;
  private readonly boxOf: ReadonlyMap<Solid, Pillbox | Jammer>;
  private readonly home: Bases;
  private readonly wires: readonly Rect[];
  private wireT = 0;
  /** 토치카 사수. 명단에는 없고, 피해를 준 쪽으로만 이름이 나온다. */
  readonly gunner: Soldier;
  private readonly pressure = new Pressure();
  private readonly barrages: readonly Barrage[];

  /**
   * demo: 타이틀 배경용. 플레이어 없이 봇만 싸우고 티켓은 줄지 않는다.
   * fitting: 고른 부착물. 도중에 바꾸면 다음 스폰부터 단다.
   * act: 캠페인의 막. 0이면 자유 모드다.
   * mission: 캠페인에서만 쓰는 임무 규칙. 없으면 보통 규칙이다.
   */
  constructor(layout: Layout, readonly nav: Nav, seed: number, readonly demo = false, public fitting: Fitting = noFitting(), readonly act: ActNo | 0 = 0, readonly mission: Mission | null = null) {
    this.jammers = (act === 2 ? JAMMERS : []).map(makeJammer);
    this.solids = Object.assign([...layout.solids, ...this.jammers.map((j) => j.def.solid)], layout.land && { land: layout.land }, layout.pits && { pits: layout.pits });
    this.smoke = new SmokeField(this.solids);
    this.flash = new FlashField(this.solids);
    this.fire = new FireField(this.solids);
    this.covers = makeCovers(layout.covers);
    this.coverOf = new Map(this.covers.map((c) => [c.def.solid, c]));
    this.terrain = this.solids.filter((s) => !this.coverOf.has(s));
    this.rng = mulberry32(seed);
    this.points = layout.points.map((p) => makePoint(p.id, p.x, p.y, p.z, p.r));
    this.home = layout.bases;
    this.front = layout.coast && new Frontline(this.points, layout.coast.spawns);
    this.wires = layout.coast?.wires ?? [];
    this.pillboxes = (layout.coast?.pillboxes ?? []).map(makePillbox);
    this.boxOf = new Map<Solid, Pillbox | Jammer>([...this.pillboxes, ...this.jammers].map((b) => [b.def.solid, b]));
    this.barrages = this.pillboxes.map((_, i) => new Barrage(0.3 + i * 0.7));
    this.gunner = this.make('토치카', 'enemy', makeBrain(0.5), new Loadout());
    this.player = this.add('나', 'ally', null, new Loadout());
    for (const t of ['ally', 'enemy'] as const) for (const m of SQUADS[t]) this.addBot(m.callsign, t, m.gun);
    if (this.front) for (let i = 0; i < ASSAULT.garrison; i++) this.addBot('수비병', 'enemy', 'rifle').garrison = true;
    // 3막은 해변과 방벽을 이미 넘은 데서 시작한다
    if (act === 3) this.captureStage(2);
    for (const s of this.soldiers) if (this.spent(s)) s.alive = false; else this.spawn(s, true);
    if (this.ashore) this.deploy();
    if (demo) this.player.alive = false;
    this.events = [];
  }

  private addBot(name: string, team: Team, gun: WeaponId): Soldier {
    const l = new Loadout([gun]);
    l.slot.reserve = Infinity;
    return this.add(name, team, makeBrain(0.35 + this.rng() * 0.5), l);
  }
  /** 해변의 적 일부를 처음부터 교두보 뒤 진지에 세운다. 램프가 열리자마자 교전이 시작된다. */
  private deploy(): void {
    const foes = this.soldiers.filter((s) => s.team === 'enemy').sort((a, b) => Number(b.garrison) - Number(a.garrison));
    POSTS.forEach(([x, z], i) => {
      const n = this.nav.nodes[this.nav.nearest({ x, y: 0, z })]!;
      Object.assign(foes[i]!, makeBody(n.x, n.y, n.z));
    });
  }
  private add(name: string, team: Team, brain: Brain | null, loadout: Loadout): Soldier {
    const s = this.make(name, team, brain, loadout);
    this.soldiers.push(s);
    return s;
  }
  private make(name: string, team: Team, brain: Brain | null, loadout: Loadout): Soldier {
    return {
      ...makeBody(0, 0, 0), id: this.soldiers.length, name, team, brain, loadout,
      yaw: 0, pitch: 0, hp: MAX_HP, alive: true, ads: 0, respawnT: 0,
      diedAt: -99, shotAt: -99, hurtAt: -99, taggedAt: -99, spawnAt: 0, kills: 0, deaths: 0, garrison: false, chute: false,
    };
  }

  /** 양 팀의 본부. 해안에서는 전선을 따라 옮겨 간다. */
  get bases(): Bases {
    return this.front?.bases ?? this.home;
  }
  /** 지금 점령할 수 있는 거점. 해안에서는 열린 단계 하나뿐이다. */
  get live(): readonly Point[] {
    if (this.mission) return this.mission.live(this.points);
    return this.front ? [this.front.open] : this.points;
  }

  /** 해안의 첫 단계: 저항이 가장 거세다 */
  private get ashore(): boolean {
    return this.front?.stage === 1;
  }
  /** 상륙의 첫 파도: 적이 가장 많고 가장 빨리 돌아온다 */
  get surging(): boolean {
    return this.ashore && this.time < ASSAULT.surge;
  }
  /** 해변에 막 내려, 적이 다른 표적을 먼저 고르는 동안 */
  get sheltered(): boolean {
    return this.ashore && this.time - this.player.spawnAt < GUARD.shelter;
  }
  /** 전파 방해의 세기 0..1 */
  get jam(): number {
    return jamming(this.jammers);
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
        reason: owned ? '' : i && this.front?.locked(this.points[i - 1]!.id) ? '앞 단계 먼저' : owner === 'enemy' ? '적 점령 중' : '중립 거점',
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
    if (this.front) return this.bases[s.team];
    const owned = this.points.filter((p) => p.owner === s.team && !p.contested && !p.capturing);
    if (s.brain) return owned.length && this.rng() < 0.45 ? owned[Math.floor(this.rng() * owned.length)]! : this.bases[s.team];
    const front = this.points.filter((p) => p.owner !== s.team);
    const gap = (p: Vec3): number => Math.min(...front.map((f) => Math.hypot(f.x - p.x, f.z - p.z)));
    return owned.sort((a, b) => gap(a) - gap(b))[0] ?? this.bases[s.team];
  }

  /** 분대 전체에 명령을 내린다. 거점을 비우면 targetPoint가 정한다. */
  command(type: OrderType, pick?: PointId): Order {
    const f = this.front;
    // 해안에서는 열린 단계가 목표다. 이미 점령한 거점은 방어로만 고를 수 있다.
    const point = !f || type === 'follow'
      ? targetPoint(type, pick, this.lastPoint, this.points, this.player)
      : type === 'defend' && pick && !f.locked(pick) ? pick : f.open.id;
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
    const home = this.bases[s.team];
    const a = atBase || pick === 'hq' ? home : pick ? this.points[SPAWN_IDS.indexOf(pick) - 1]! : this.spawnAnchor(s);
    const base = a === home;
    let n = 0;
    // 적 시야에 바로 노출되는 자리는 피한다
    // 해변에서는 바로 앞에 몸을 숨길 것이 있는 자리도 찾는다
    const shore = !s.brain && this.ashore;
    for (let i = 0; i < (shore ? 40 : 10); i++) {
      n = this.nav.randomNear(a, base ? 7 : 12, this.rng);
      const p = this.nav.nodes[n]!;
      const seen = this.soldiers.some(
        (e) =>
          e.alive && e.team !== s.team && Math.hypot(e.x - p.x, e.z - p.z) < 35 &&
          !blocked({ x: e.x, y: e.y + 1.6, z: e.z }, { x: p.x, y: p.y + 1.2, z: p.z }, this.solids),
      );
      const crowded = this.soldiers.some((e) => e !== s && e.alive && Math.hypot(e.x - p.x, e.z - p.z) < 1.3);
      if (!seen && !crowded && (!shore || this.screened(p))) break;
    }
    const p = this.nav.nodes[n]!;
    Object.assign(s, makeBody(p.x, p.y, p.z));
    s.yaw = base ? (s.team === 'ally' ? -Math.PI / 2 : Math.PI / 2) : yawTo(this.bases[other(s.team)].x - p.x, -p.z);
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
      this.restock();
    }
    this.events.push({ t: 'spawn', who: s });
  }

  /** 동쪽(적 쪽) 몇 걸음 안에 엄폐물이 있는지 */
  screened(p: Vec3): boolean {
    return this.covers.some(({ broken, def: { solid: s } }) => !broken && s.x0 > p.x && gapTo(p, s) < 3.5 && Math.abs((s.z0 + s.z1) / 2 - p.z) < 2.5);
  }

  eye(s: Soldier): Vec3 {
    return { x: s.x, y: s.y + s.height - 0.2, z: s.z };
  }

  step(dt: number, input: PlayerInput): void {
    const n = Math.max(1, Math.ceil(dt * 30));
    for (let i = 0; i < n && !this.winner; i++) {
      this.tick(dt / n, input);
      input.jump = input.slide = input.reload = input.grenade = input.smoke = input.throw = false;
      input.weapon = -1;
    }
  }

  private tick(dt: number, input: PlayerInput): void {
    this.time += dt;
    this.pathBudget = 2;
    if (!this.demo) this.stepPlayer(dt, input);
    for (const s of this.soldiers) {
      s.loadout.update(s.brain ? dt : 0);
      if (!s.brain) continue;
      if (s.alive) {
        if (!this.frozen && !s.chute) updateBot(this, s, dt);
      } else if ((s.respawnT -= dt) <= 0 && !this.spent(s)) this.spawn(s);
    }
    this.stepPillboxes(dt);
    this.nadeGap.ally -= dt;
    this.nadeGap.enemy -= dt;
    this.stepGrenades(dt);
    for (const e of this.smoke.step(dt)) this.events.push(e.t === 'pop' ? { t: 'smoke', at: e.at, pop: true } : { t: 'bounce' });
    for (const e of this.flash.step(dt)) this.events.push(e.t === 'pop' ? { t: 'flash', ev: 'pop', at: e.at } : { t: 'bounce' });
    for (const e of this.fire.step(dt)) this.events.push(e.t === 'bounce' ? { t: 'bounce' } : { t: 'fire', ev: e.t, at: e.at });
    this.scorch(dt);
    if (this.drone.update(dt)) this.events.push({ t: 'drone', on: false });
    for (const c of this.covers) if (c.fuse > 0 && (c.fuse -= dt) <= 0) this.breakCover(c, c.by!);
    // 캠페인에서 끝까지 점령한 절벽은 되빼앗기지 않는다. 적은 그래도 몰려온다.
    for (const p of this.front?.done ? [] : this.live) {
      const count = (t: Team): number => this.soldiers.filter((s) => s.alive && s.team === t && inZone(p, s)).length;
      const ev = stepPoint(p, count('ally'), count('enemy'), dt);
      if (ev) this.settle(p, ev);
    }
    if (this.demo) return;
    this.mission?.step(this, dt);
    if (this.uplink.step(dt)) this.events.push({ t: 'uplink', done: true });
    if (this.goalMet) this.outro += dt;
    // 해안에서는 거점이 티켓을 깎지 않고, 쓰러질 때만 줄어든다
    if (!this.front && !this.outro && !this.mission) drainTickets(this.tickets, this.points, dt);
    this.winner = this.judge();
    if (this.winner) this.events.push({ t: 'end', winner: this.winner });
  }
  /** 캠페인에서 막의 목표를 모두 이루었는지 */
  get goalMet(): boolean {
    if (this.act === 1) return this.front!.stage > 2;
    if (this.act === 2) return !this.jam && this.points[1]!.owner === 'ally';
    return this.act === 3 && this.uplink.done;
  }
  /** 해안은 절벽을 점령하면 승리, 아군 티켓이 떨어지면 패배다. 캠페인은 막의 목표가 승리 조건이다. */
  private judge(): Team | null {
    if (this.mission) return this.mission.judge(this);
    if (this.act && this.outro) return this.outro >= OUTRO ? 'ally' : null;
    if (!this.front && !this.act) return winnerOf(this.tickets);
    return !this.act && this.front!.done ? 'ally' : this.tickets.ally <= 0 ? 'enemy' : null;
  }
  /** 해안과 캠페인에서 티켓이 바닥난 적은 더 증원되지 않는다. 수비병은 첫 파도에만 나온다. */
  private spent(s: Soldier): boolean {
    if (s.team !== 'enemy' || (!this.front && !this.act && !this.mission)) return false;
    return !!this.mission || this.tickets.enemy <= 0 || (s.garrison && !this.surging);
  }
  /** 절벽을 잡은 뒤 지원을 요청한다. 송신을 막으려고 남은 적이 모두 몰려온다. */
  startUplink(): boolean {
    if (!this.uplink.start()) return false;
    this.tickets.enemy = Math.max(this.tickets.enemy, ENEMY_BOTS);
    for (const s of this.soldiers) if (s.brain && s.team === 'enemy') s.respawnT = s.brain.repathT = 0;
    this.events.push({ t: 'uplink', done: false });
    return true;
  }
  /** 막의 남은 목표를 한꺼번에 이룬다 (자동 검증용) */
  completeAct(): void {
    if (this.act !== 2) this.captureStage(this.act === 1 ? 2 : 3);
    for (const j of this.jammers) this.damageJammer(j, j.hp, this.player, j.def);
    if (this.act === 2) Object.assign(this.points[1]!, { owner: 'ally', value: 1, contested: false, capturing: null });
    if (this.uplink.start()) this.uplink.step(Infinity);
    this.outro = OUTRO;
  }

  private settle(p: Point, ev: CaptureEvent): void {
    this.events.push({ t: 'point', point: p, ev });
    if (ev.kind !== 'captured' || ev.team !== 'ally') return;
    if (this.player.alive && inZone(p, this.player)) {
      this.captures++;
      this.drone.gain(GAIN.point);
    }
    // 타이틀 배경에서는 해변 전투가 끝나지 않게 전선을 멈춰 둔다
    if (this.demo || !this.front?.advance()) return;
    const { stage, done } = this.front;
    for (const b of this.pillboxes) if (stage === b.def.offAt) b.active = false;
    // 거점을 두고 내린 명령은 새 거점으로 이어지고, 모두 새 길을 찾는다
    if (this.order?.point && !done) this.order = { ...this.order, point: this.front.open.id };
    for (const s of this.soldiers) if (s.brain) s.brain.repathT = 0;
    this.events.push({ t: 'stage', stage, done });
    if (!done || !this.act) return;
    for (const b of this.pillboxes) b.active = false;
    this.uplink.open();
  }
  /** n단계까지의 거점을 차례로 바로 점령한다 (자동 검증용) */
  captureStage(n: number = this.front?.stage ?? 0): void {
    const f = this.front;
    while (f && !f.done && f.stage <= n) {
      Object.assign(f.open, { owner: 'ally', value: 1, contested: false, capturing: null });
      this.settle(f.open, { kind: 'captured', team: 'ally' });
    }
  }

  private stepPillboxes(dt: number): void {
    for (const [i, b] of this.pillboxes.entries()) {
      const sees = (s: Soldier): boolean => s.alive && b.active && covers(b.def, s, this.solids) && (this.smoke.idle || this.smoke.coverage(b.def, chestOf(s)) < 0.6) && this.flash.sightMult(b.def) > 0.4;
      b.inSight = sees(this.player);
      // 막 내린 플레이어에게는 겨눠 쏘지 않는다. 둘레의 모래를 때려 어디가 위험한지 먼저 알린다.
      const target = b.inSight && !this.sheltered ? this.player : this.soldiers.find((s) => s.brain && s.team === 'ally' && sees(s));
      if (stepPillbox(b, !!target, dt)) this.pillboxShot(b, target!);
      // 해변을 보는 토치카는 표적이 없어도 쉬지 않고 훑는다
      if (!target && b.active && b.def.offAt && this.ashore && this.barrages[i]!.step(dt, this.rng)) this.suppress(b);
    }
  }
  private suppress(b: Pillbox): void {
    const near = this.soldiers.filter((s) => s.alive && s.team === 'ally');
    const t = near[Math.floor(this.rng() * near.length)];
    if (!t) return;
    const a = this.rng() * Math.PI * 2;
    const r = lerp(...BARRAGE.miss, this.rng());
    const { x, y, z } = b.def;
    const [dx, dy, dz] = [t.x + Math.cos(a) * r - x, t.y - y, t.z + Math.sin(a) * r - z];
    const l = Math.hypot(dx, dy, dz);
    const d = { x: dx / l, y: dy / l, z: dz / l };
    const h = rayWorld(b.def, d, l + 6, this.solids);
    const k = h?.t ?? l;
    const impact: Impact = { x: x + d.x * k, y: y + d.y * k, z: z + d.z * k, nx: h?.nx ?? 0, ny: h?.ny ?? 1, nz: h?.nz ?? 0, kind: h?.mat ?? 'sand' };
    this.events.push({ t: 'suppress', box: b, impact });
    this.press(impact);
  }
  /** 플레이어 가까이 떨어진 탄을 센다. 몰리면 한 번 알린다. */
  private press(at: Vec3): void {
    const p = this.player;
    if (!p.alive || !this.pillboxes.some((b) => b.active) || Math.hypot(at.x - p.x, at.y - p.y, at.z - p.z) > PIN.near) return;
    if (this.pressure.add(this.time)) this.events.push({ t: 'pinned' });
  }
  /** 마지막으로 화력이 몰린 시각 */
  get pinnedAt(): number {
    return this.pressure.at;
  }
  private pillboxShot(b: Pillbox, target: Soldier): void {
    const { x, y, z } = b.def;
    // 맞은 봇이 토치카 쪽을 돌아본다
    Object.assign(this.gunner, { x, y, z });
    const at = chestOf(target);
    const l = Math.hypot(at.x - x, at.y - y, at.z - z);
    const d = scatter({ x: (at.x - x) / l, y: (at.y - y) / l, z: (at.z - z) / l }, PILLBOX.spread, this.rng);
    const h = this.cast(b.def, d, 'enemy', PILLBOX.range * 1.6);
    this.events.push({ t: 'pillshot', box: b, impact: h.impact });
    this.press(h.impact);
    if (h.victim) this.damage(h.victim, PILLBOX.damage, this.gunner, h.head, 'pillbox', b.def);
  }
  damagePillbox(b: Pillbox, dmg: number, by: Soldier, at: Vec3): void {
    if (!b.alive) return;
    const broke = hurtPillbox(b, dmg);
    b.hitAt = this.time;
    this.events.push({ t: 'pillbox', box: b, by, at, broke });
  }

  damageJammer(j: Jammer, dmg: number, by: Soldier, at: Vec3): void {
    if (!j.alive) return;
    const broke = hurtJammer(j, dmg);
    j.hitAt = this.time;
    if (broke) this.solids.splice(this.solids.indexOf(j.def.solid), 1);
    this.events.push({ t: 'jammer', jammer: j, by, at, broke });
  }

  /** 철조망에 걸린 병사의 이동 속도 배율 */
  private snag(s: Soldier): number {
    return s.y < 0.6 && this.wires.some((w) => s.x > w.x0 && s.x < w.x1 && s.z > w.z0 && s.z < w.z1) ? WIRE.pace : 1;
  }
  paceOf(s: Soldier): number {
    return s.loadout.def.pace * this.snag(s);
  }
  private scratch(p: Soldier, dt: number): void {
    if (this.snag(p) === 1) {
      this.wireT = 0;
      return;
    }
    p.slideT = 0;
    if ((this.wireT -= dt) > 0) return;
    this.wireT = WIRE.every;
    p.hp = Math.max(1, p.hp - WIRE.damage);
    p.hurtAt = this.time;
    this.events.push({ t: 'wire' });
  }

  /** 지금 미끄러지는 중이면 그 자리에서 슬점한다 */
  slideJump(): boolean {
    const p = this.player;
    if (!p.alive || !p.grounded || p.slideT <= 0) return false;
    leap(p);
    this.events.push({ t: 'slidejump' });
    return true;
  }

  /** 지금 정면의 창문·담장을 넘을 수 있으면 그 길. Space와 뛰어넘기 단추가 점프 대신 이 길을 탄다. */
  get vaultable(): VaultPlan | null {
    const p = this.player;
    return p.alive && p.grounded && p.slideT <= 0 && !this.vault ? vaultPlan(p, p.yaw, this.solids) : null;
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
      // 기다리는 사이 거점을 빼앗기면 본부로 되돌린다
      if (this.spawnPick && !this.pickSpawn(this.spawnPick)) this.spawnPick = 'hq';
      if ((p.respawnT -= dt) <= 0) this.spawn(p);
      return;
    }
    p.yaw = i.yaw;
    p.pitch = i.pitch;
    const g = p.loadout;
    if (g.update(dt) === 'reloaded') this.events.push({ t: 'reloaded' });
    if (this.vaulting(p, i, dt)) return;

    const sprint = i.sprint && (i.mz > 0.3 || (!!i.dash && Math.hypot(i.mx, i.mz) > 0.3)) && !i.fire && !i.ads;
    const cos = Math.cos(i.yaw);
    const sin = Math.sin(i.yaw);
    let mx = i.mx;
    let mz = i.mz;
    const l = Math.hypot(mx, mz);
    if (l > 1) {
      mx /= l;
      mz /= l;
    }
    const flying = p.slideJumpAir;
    const r = stepBody(
      p,
      { dirX: cos * mx - sin * mz, dirZ: -sin * mx - cos * mz, sprint, ads: i.ads, jump: i.jump, slide: i.slide, pace: this.paceOf(p) },
      dt,
      this.solids,
    );
    this.scratch(p, dt);
    if (r.jumped) this.events.push({ t: r.leapt ? 'slidejump' : 'jump' });
    if (r.slid) this.events.push({ t: 'slide' });
    if (r.landed > 2) this.events.push({ t: 'land', speed: r.landed, leapt: flying });

    this.smokeT -= dt;
    this.flashT -= dt;
    this.fireT -= dt;
    if (i.smoke) this.throwSmoke();
    if (i.throw) this.throwSelected();
    if (this.unarmed) p.ads = clamp(p.ads + ((i.ads ? 1 : -1) * dt) / 0.2, 0, 1);
    else this.handle(p, i, dt);

    if (this.time - p.hurtAt > REGEN_DELAY) p.hp = Math.min(MAX_HP, p.hp + REGEN_RATE * dt);
    this.resupply(p, dt);
  }
  /** 손에 든 총과 수류탄 */
  private handle(p: Soldier, i: PlayerInput, dt: number): void {
    const g = p.loadout;
    if (i.weapon >= 0 && g.switchTo(i.weapon)) this.events.push({ t: 'switch' });
    const wantAds = i.ads && g.switchT <= 0 && g.reloadT <= 0;
    p.ads = clamp(p.ads + ((wantAds ? 1 : -1) * dt) / g.def.adsTime, 0, 1);
    if (i.reload && g.reload()) this.events.push({ t: 'reload' });
    this.trigger(p, i.fire);
    if (g.slot.mag === 0 && g.cooldown <= 0.05 && g.reload()) this.events.push({ t: 'reload' });
    if (i.grenade && this.grenadeCount > 0) this.throwGrenade(p);
  }

  /** 아군 기지나 안전한 아군 거점에서 탄약·수류탄이 천천히 채워진다. */
  private resupply(p: Soldier, dt: number): void {
    const near =
      Math.hypot(p.x - this.bases.ally.x, p.z - this.bases.ally.z) < 14 ||
      this.points.some((q) => q.owner === 'ally' && !q.contested && inZone(q, p));
    this.supplyT = near ? this.supplyT + dt : 0;
    if (this.supplyT < 3) return;
    this.supplyT = 0;
    this.grenadeCount = Math.min(MAX_GRENADES, this.grenadeCount + 1);
    this.flashCount = Math.min(THROWABLES.flash.count, this.flashCount + 1);
    this.incendiaryCount = Math.min(THROWABLES.incendiary.count, this.incendiaryCount + 1);
    for (const s of p.loadout.slots) s.reserve = Math.min(s.def.reserve, s.reserve + s.def.mag);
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
      ads: s.ads, speed: Math.hypot(s.vx, s.vz), airborne: !s.grounded, bloom, crouch: s.crouch,
    });
    const aim = dirFromAngles(s.yaw, s.pitch);
    const impacts: Impact[] = [];
    const hurt = new Map<Soldier, { dmg: number; head: boolean }>();
    const struck = new Map<Cover | Pillbox | Jammer, { dmg: number; at: Vec3 }>();
    for (let k = 0; k < w.pellets; k++) {
      const { t, victim, head, wall, impact } = this.cast(o, scatter(aim, spread, this.rng), s.team, 220);
      impacts.push(impact);
      if (victim) {
        const rec = hurt.get(victim) ?? { dmg: 0, head: false };
        rec.dmg += damageAt(w, t, head ? 'head' : 'body');
        rec.head ||= head;
        hurt.set(victim, rec);
      } else {
        const c = wall?.solid && (this.coverOf.get(wall.solid) ?? this.boxOf.get(wall.solid));
        if (c) struck.set(c, { dmg: (struck.get(c)?.dmg ?? 0) + damageAt(w, t, 'body'), at: impact });
      }
    }
    this.events.push({ t: 'shot', who: s, weapon: w.id, impacts });
    if (s.team === 'enemy') this.press(impacts[0]!);
    if (!s.brain && w.noise) this.alarm(s, w.noise);
    for (const [v, h] of hurt) this.damage(v, h.dmg, s, h.head, w.id);
    for (const [c, h] of struck) {
      const dmg = h.dmg * (s.brain ? BOT_VS_COVER : 1);
      if ('fuse' in c) this.damageCover(c, dmg, s, h.at);
      else if (s.team !== 'ally') continue;
      else if ('burst' in c) this.damagePillbox(c, dmg * PILLBOX.bullet, s, h.at);
      else this.damageJammer(c, dmg, s, h.at);
    }
    return true;
  }
  /** 탄 한 발: 지형과 상대 팀 중 먼저 닿는 것을 찾는다 */
  cast(o: Vec3, d: Vec3, team: Team, range: number): { t: number; victim: Soldier | null; head: boolean; wall: RayHit | null; impact: Impact } {
    const wall = rayWorld(o, d, range, this.solids);
    let t = wall?.t ?? range;
    let victim: Soldier | null = null;
    let head = false;
    for (const e of this.soldiers) {
      if (!e.alive || e.team === team) continue;
      const h = raySoldier(o, d, e, t);
      if (h) {
        t = h.t;
        victim = e;
        head = h.part === 'head';
      }
    }
    const at = { x: o.x + d.x * t, y: o.y + d.y * t, z: o.z + d.z * t };
    const impact: Impact = victim
      ? { ...at, nx: -d.x, ny: -d.y, nz: -d.z, kind: 'flesh' }
      : { ...at, nx: wall?.nx ?? 0, ny: wall?.ny ?? 1, nz: wall?.nz ?? 0, kind: wall?.mat ?? 'none' };
    return { t, victim, head, wall, impact };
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
    const age = this.time - v.spawnAt;
    if (!v.brain && (age < SPAWN_SHIELD || this.outro)) return;
    const green = !v.brain && this.ashore && age < GUARD.until;
    const guard = green ? guardOf(age) : 1;
    if (!guard) return;
    const dmg = raw * guard * (by.brain ? (v.brain ? BOT_VS_BOT : BOT_VS_PLAYER) * (v.chute ? BOT_VS_CHUTE : 1) : 1);
    v.hp = green ? Math.max(1, v.hp - dmg) : v.hp - dmg;
    v.hurtAt = this.time;
    if (by === this.player) v.taggedAt = this.time;
    const lethal = v.hp <= 0;
    this.events.push({ t: 'hit', by, victim: v, damage: dmg, head, lethal, from: { x: from.x, y: from.y, z: from.z }, cause });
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
    v.respawnT = !v.brain ? PLAYER_RESPAWN : v.team === 'enemy' && this.surging ? ASSAULT.respawn : BOT_RESPAWN;
    if (by.team !== v.team) by.kills++;
    if (!this.demo) loseTickets(this.tickets, v.team);
    this.events.push({ t: 'kill', by, victim: v, head, cause });
    if (v === this.player) this.run = 0;
    if (by !== this.player || v.team === by.team) return;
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
  explode(at: Vec3, by: Soldier, cause: 'grenade' | 'barrel', b: Blast = GRENADE): void {
    this.events.push({ t: 'explosion', x: at.x, y: at.y, z: at.z, big: cause === 'barrel' });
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
    for (const o of this.pillboxes) {
      const gap = gapTo(c, o.def.solid);
      if (gap < b.radius && (by.team === 'ally' || cause === 'barrel')) this.damagePillbox(o, blastDamage(gap, false, b) * PILLBOX.blast, by, centerOf(o.def.solid));
    }
    for (const o of this.jammers) {
      const gap = gapTo(c, o.def.solid);
      if (gap < b.radius && (by.team === 'ally' || cause === 'barrel')) this.damageJammer(o, blastDamage(gap, false, b) * JAMMER.blast, by, centerOf(o.def.solid));
    }
    for (const [s, dmg] of hits) if (dmg > 0) this.damage(s, dmg, by, false, cause, at);
  }

  /** 손을 떠나는 자리와 속도. 수류탄과 연막탄이 같은 궤적을 그린다. */
  private toss(p: Soldier): Omit<Grenade, 'fuse'> {
    const d = dirFromAngles(p.yaw, Math.min(1.3, p.pitch + 0.16));
    const e = this.eye(p);
    // 대전차 막에서는 참호에서 도로까지 닿게 멀리 던진다
    const v = GRENADE.throwSpeed * (this.unarmed ? 1.35 : 1);
    return { x: e.x, y: e.y - 0.1, z: e.z, vx: d.x * v + p.vx * 0.5, vy: d.y * v, vz: d.z * v + p.vz * 0.5 };
  }
  private throwGrenade(p: Soldier): void {
    this.grenadeCount--;
    this.launch(p, { ...this.toss(p), fuse: GRENADE.fuse });
    this.events.push({ t: 'throw', id: 'grenade' });
  }
  /** 연막탄을 보는 쪽으로 던진다. 남은 것이 없거나 막 던졌으면 false. */
  throwSmoke(): boolean {
    const p = this.player;
    if (!p.alive || this.smokeCount <= 0 || this.smokeT > 0) return false;
    this.smokeCount--;
    this.smokeT = SMOKE.cooldown;
    this.smoke.throw(this.toss(p));
    this.events.push({ t: 'smoke', at: this.eye(p), pop: false });
    return true;
  }
  /** 섬광탄. 터지면 둘레의 적이 잠시 보지도 맞히지도 못한다. */
  throwFlash(): boolean {
    const p = this.player;
    if (!p.alive || this.flashCount <= 0 || this.flashT > 0) return false;
    this.flashCount--;
    this.flashT = THROWABLES.flash.cooldown;
    this.flash.throw(this.toss(p));
    this.events.push({ t: 'flash', ev: 'throw', at: this.eye(p) });
    return true;
  }
  /** 소이탄. 떨어진 자리가 얼마간 불바다가 된다. */
  throwIncendiary(): boolean {
    const p = this.player;
    if (!p.alive || this.incendiaryCount <= 0 || this.fireT > 0) return false;
    this.incendiaryCount--;
    this.fireT = THROWABLES.incendiary.cooldown;
    this.fire.throw(this.toss(p));
    this.events.push({ t: 'fire', ev: 'ignite', at: this.eye(p) });
    return true;
  }
  /** 고른 것을 던진다. 없거나 막 던졌으면 false. */
  throwSelected(): boolean {
    const p = this.player;
    switch (this.throwable) {
      case 'grenade':
        if (!p.alive || this.grenadeCount <= 0) return false;
        this.throwGrenade(p);
        return true;
      case 'smoke':
        return this.throwSmoke();
      case 'flash':
        return this.throwFlash();
      case 'incendiary':
        return this.throwIncendiary();
    }
  }
  /** 종류마다 남은 수 */
  get throwCounts(): Record<ThrowableId, number> {
    return { grenade: this.grenadeCount, smoke: this.smokeCount, flash: this.flashCount, incendiary: this.incendiaryCount };
  }
  /** 다시 던질 수 있을 때까지(초) */
  cooldownOf(id: ThrowableId): number {
    return Math.max(0, { grenade: 0, smoke: this.smokeT, flash: this.flashT, incendiary: this.fireT }[id]);
  }
  /** 투척무기를 처음 들고 나간 만큼 채운다 */
  restock(): void {
    this.grenadeCount = MAX_GRENADES;
    this.smokeCount = SMOKE.count;
    this.flashCount = THROWABLES.flash.count;
    this.incendiaryCount = THROWABLES.incendiary.count;
  }
  /** 불 속의 적 보병. 명중음과 경직이 쏟아지지 않게 모아서 준다. */
  private scorch(dt: number): void {
    this.scorchT = this.fire.idle ? 0 : this.scorchT + dt;
    if (this.scorchT < FIRE.tick) return;
    for (const s of this.soldiers) {
      const dps = s.alive && s.team === 'enemy' ? this.fire.dpsAt(s) : 0;
      if (dps) this.damage(s, dps * this.scorchT, this.player, false, 'fire');
    }
    this.scorchT = 0;
  }
  /** 가장 가까운 적의 눈이 먼 정도와, 그만큼 줄어든 시야와 명중률 */
  flashView(from: Vec3 | null = this.watcher()): { blind: number; sight: number; aim: number } {
    return from ? { blind: this.flash.blindAt(from), sight: this.flash.sightMult(from), aim: this.flash.aimMult(from) } : { blind: 0, sight: 1, aim: 1 };
  }
  /** 가장 가까운 적의 눈에 비친 플레이어: 연기가 가린 만큼 시야와 명중률이 줄어든다 */
  smokeView(from: Vec3 | null = this.watcher()): { conceal: number; sight: number; aim: number } {
    const at = chestOf(this.player);
    const eye = from ?? at;
    return { conceal: this.smoke.conceal(at), sight: this.smoke.sight(eye, at), aim: this.smoke.aim(eye, at) };
  }
  private watcher(): Vec3 | null {
    const p = this.player;
    const gap = (s: Soldier): number => Math.hypot(s.x - p.x, s.z - p.z);
    const near = this.soldiers.filter((s) => s.alive && s.team === 'enemy').sort((a, b) => gap(a) - gap(b))[0];
    return near ? this.eye(near) : null;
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
/** extra: 맵에 더 세우는 입체 (캠페인의 중계기) */
export function makeNav(layout: Layout, extra: readonly Solid[] = []): Nav {
  return new Nav([...layout.solids, ...extra], HALF_X, HALF_Z, layout.bases.ally, layout.land, layout.pits);
}
export { PHYS };
