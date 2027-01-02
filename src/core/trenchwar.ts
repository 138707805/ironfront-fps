import { compass } from './aafar';
import { forwardOf, turnTo } from './antitank';
import { makeBrain } from './ai';
import { astray } from './squad';
import { Agility, dodgeOdds, Rounds, Weave } from './droneevade';
import { gap } from './flight';
import { MineField, MINE, reachSpot, type Mine } from './atmine';
import type { Foe } from './fpvdroner';
import { Garrison, type Guard, type GuardWorld } from './garrison';
import { Grid, Turns } from './herd';
import { aiReport, decide, enter, hear, makeMind, makeSense, roleOf, settle, suppress, type Mind, type Spot } from './infantry';
import { clamp, dirFromAngles, mulberry32, wrapAngle, yawTo, type Rng, type Vec3 } from './math';
import { makeBody, PHYS } from './physics';
import { BOT_VS_PLAYER, type PlayerInput, type Sim, type Soldier } from './sim';
import { blocked, topAt, type Solid } from './solids';
import { cornersBetween, PATH, pathAt, pathOf, TrenchDefense, type RaidDrone, type RaidMode, type Shelter } from './trenchcuas';
import { AT, AtKit, HeavyGun, HMG, isAtKind, SPOT_NAME, spotOf, TRACK, type AtKind, type AtRound, type HmgEvent } from './trenchguns';
import { BUNKERS, bunkerAt, DEPTH, ROOFS, dugAt, HMG_POSTS, inComm, inTrench, LANES, PARKED, roomAt, ROOF_TOP, STEP_Y, underRoof } from './trenchmap';
import { FLANK, FRONTAL, makeOp, type FeintOp, type FlankOp, type OpEvent, type StageInfo, type Tactic } from './trenchops';
import { RUSH, Rush, type Charger, type RushEvent, type RushWorld } from './trenchrush';
import { damageAt } from './weapons';

/**
 * 제병협동 참호 방어전. 포격 → 전차 → 침투 보병 → 드론 떼 → 총공세가 차례로 참호선을 흔든다.
 * 포격이 걷힐 때마다 적 보병이 들판을 건너 몰려오고, 기관총으로 막아야 한다.
 * 드론의 길과 방어망은 TrenchDefense를 그대로 쓰고, 여기서는 포탄·전차·보병과 국면의 박자를 더한다.
 */
export const WAR_PHASES = ['barrage', 'armor', 'infiltrate', 'swarm', 'clear'] as const;
export type WarPhase = (typeof WAR_PHASES)[number];
export const isWarPhase = (v: unknown): v is WarPhase => WAR_PHASES.includes(v as WarPhase);
export const WAR_NAME: Record<WarPhase, string> = { barrage: '교차 포격', armor: '전차 돌파', infiltrate: '참호 침투', swarm: '드론 떼', clear: '마지막 총공세' };
export const WAR_GOAL: Record<WarPhase, string> = {
  barrage: '덮개에서 포격을 버티고, 그치면 기관총을 잡으세요',
  armor: '대전차 무기로 전차의 옆과 궤도를 노리세요',
  infiltrate: '참호로 들어온 적 보병을 몰아내세요',
  swarm: '산탄총·그물·요격기로 드론을 막고 덮개로 피하세요',
  clear: '기관총과 대전차 무기로 총공세를 막아 내세요',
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
  tank: { hp: 110, speed: 3.1, slew: 1.7, barrel: 3.2, from: -52, lanes: LANES, gun: 6.4, aim: 1.3, hit: 58, blast: 5, crush: 1.5, waves: [2, 1] },
  /** 아군 전차의 지원 사격 */
  ally: { posts: [[-24, 19], [30, 18]], gun: 7, damage: 38, hp: 160 },
  /** 궤도의 내구도와 무기마다 깎는 양. 다 닳으면 차체는 다시 움직이지 못하고 포탑만 돈다. */
  track: { hp: 100, hit: { rocket: 50, recoilless: 100, grenade: 60 } as Record<AtKind, number>, ambush: 50 },
  /** 위협받은 전차의 연막: 쓸 수 있는 횟수, 다시 쓰기까지(초), 퍼지는 반경과 남는 시간, 위협으로 치는 거리(m) */
  screen: { count: 2, every: 18, r: 7, life: 11, near: 13 },
  /** 전차마다 붙는 호위: 둘째 파도와 총공세의 전차 */
  guard: { second: 3, clear: 2 },
  /** 매복한 아군과 적 대전차병의 한 발: 맞을 확률과 피해 */
  ambush: { odds: 0.72, damage: 38, foe: 0.6, foeDamage: 34 },
  /** 대전차 지뢰. 차체보다 궤도를 부순다. */
  mine: { damage: 55, toss: [5, 7, 9], left: 3 },
  /** 포격이 걷히면 덮개에서 나와 함께 막는 수비병과, 역공에 나서는 수 */
  garrison: { count: 7, sortie: 5, trade: 0.14, hit: 24 },
  /** 들판에 나간 아군의 사격: 1초에 쏠 확률, 거리, 맞을 확률과 피해 */
  sortie: { rate: 0.6, reach: 30, odds: 0.4, hit: 44 },
  /** 참호 안에서 마주친 적과 수비병의 몸싸움: 간격(초)과 거리, 서로의 확률과 피해 */
  scuffle: { every: 1, reach: 6.5, odds: 0.22, hit: 26, foe: 0.3, foeHit: 34 },
  /** 총성과 폭발이 들리는 거리(m) */
  loud: { shot: 46, bang: 60 },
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
  /** 돌격을 함께 막는 아군 참호선: 이 간격(초)으로 이 거리 안의 적을 이 확률로 쓰러뜨린다 */
  cover: { every: 1.15, reach: 34, odds: 0.72 },
  /** 포격이 그친 뒤 첫 파도까지(초) */
  dash: 3.5,
  /** 내 폭발물이 돌격 보병에 닿는 반경과 피해 */
  bang: { grenade: { r: 6, n: 130 }, drone: { r: 7, n: 150 } },
  /** 숨은 병사가 내 포격에 휘말리는 거리는 봐주지 않는다 */
  friendly: 0.7,
} as const;

/** 두 몸의 가운데가 이보다 가까우면 겹친 것이다 */
const BODY = PHYS.radius * 2 + 0.02;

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

/** 광선이 공에 처음 닿는 거리. 빗나가면 Infinity. */
function rayBall(o: Vec3, d: Vec3, c: Vec3, r: number): number {
  const to = { x: c.x - o.x, y: c.y - o.y, z: c.z - o.z };
  const along = to.x * d.x + to.y * d.y + to.z * d.z;
  return along > 0 && Math.hypot(to.x - d.x * along, to.y - d.y * along, to.z - d.z * along) < r ? along : Infinity;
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
  /** 포탑이 보는 쪽. 겨눈 쪽으로 천천히 돈다. */
  turret: number;
  /** 궤도가 끊겨 멈춰 있을 시간, 약점을 맞은 횟수 */
  stallT: number;
  weak: number;
  /** 탄과 드론을 막는 차체. 전차와 함께 움직인다. */
  solid: Solid;
  /** 궤도의 남은 내구도. 0이면 mobilityKill이 되어 다시 움직이지 못한다. */
  trackHp: number;
  mobilityKill: boolean;
  /** 남은 연막과 다시 쓰기까지, 마지막으로 펼친 시각 */
  screens: number;
  screenT: number;
  screenAt: number;
  /** 호위와 지뢰가 보는 자리. still이면 멈춘 전차다. */
  mark: { id: number; x: number; z: number; still: boolean; kind: 'tank' };
  /** 부서진 뒤 뒤에 생기는 엄폐 */
  wreck: Spot[];
}
/** 궤도가 끊겨 지금 움직이지 못하는지 */
export const immobilized = (t: WarTank): boolean => t.stallT > 0 || t.mobilityKill;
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
  | { t: 'cleared'; what: WarPhase }
  /** 포격이 온다 / 걷혔다: 기관총으로 */
  | { t: 'siren' }
  | { t: 'lifted' }
  | { t: 'hmg'; ev: HmgEvent }
  | { t: 'burst'; from: Vec3; to: Vec3; hit: 'man' | 'down' | 'metal' | 'dirt' | null }
  | { t: 'cover'; from: Vec3; to: Vec3 }
  | { t: 'frag'; at: Vec3 }
  | { t: 'volleyhit'; from: Vec3; to: Vec3; hit: boolean }
  | { t: 'atpick'; kind: AtKind | null }
  | { t: 'atfire'; kind: AtKind; from: Vec3; dir: Vec3 }
  | { t: 'atready'; kind: AtKind }
  | { t: 'athit'; at: Vec3; kind: AtKind; spot: string | null; weak: boolean; track: boolean; n: number; down: boolean }
  /** 궤도가 완전히 부서짐 / 전차의 연막 / 매복한 아군의 로켓 / 적 대전차병의 로켓 */
  | { t: 'mobility'; at: Vec3 }
  | { t: 'screen'; at: Vec3 }
  | { t: 'ambush'; from: Vec3; to: Vec3; hit: boolean; spot: string | null; foe: boolean }
  | { t: 'mine'; at: Vec3; state: 'laid' | 'armed' | 'blast' }
  | { t: 'boom'; at: Vec3 }
  /** 마지막 총공세를 꺾고 아군이 참호를 나선다 */
  | { t: 'counter'; n: number }
  | { t: 'guarddown'; at: Vec3; left: number }
  | OpEvent
  | RushEvent;
/** 글쇠 하나로 달려가는 중인 자리 */
interface Errand {
  to: 'hmg' | 'shelter';
  path: Vec3[];
  /** 이만큼 지나도 못 닿으면 그만둔다 */
  t: number;
}

export class TrenchWar extends TrenchDefense {
  phase: WarPhase = 'barrage';
  /** 이 국면에 들어와 지난 시간. 음수면 숨 고르는 중이다. */
  phaseT = 0;
  line: number = WAR.line;
  why: 'line' | 'down' | null = null;
  readonly shells: Shell[] = [];
  readonly tanks: WarTank[] = [];
  readonly craters: { x: number; z: number; r: number; y: number }[] = [];
  readonly allies = WAR.ally.posts.map(([x, z], i) => ({ x: x!, z: z!, gunT: 3 + i * 3.4, shotAt: -9, yaw: 0, hp: WAR.ally.hp as number }));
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
  /** 포격이 걷히면 몰려오는 보병과, 그들을 막을 중기관총·대전차 무기 */
  readonly rush: Rush;
  readonly hmg = new HeavyGun();
  readonly at = new AtKit();
  errand: Errand | null = null;
  /** 포격이 걷힌 것을 알렸는지 */
  /** 적의 포격이 걷히고 돌격이 시작됐는지 */
  lifted = false;
  /** 기관총이나 대전차 무기의 방아쇠 */
  private pull = false;
  private coverT = 0;
  /** 던져진 적 수류탄 */
  readonly frags: { from: Vec3; to: Vec3; t: number }[] = [];
  /** 이미 센 폭발 */
  private readonly banged = new WeakSet<object>();
  /** 들판에서 돌격을 막아서는 것들 */
  private props: Solid[] = [];
  /** 총과 돌격의 주사위 */
  private readonly luck: Rng;
  /** 내가 쏜 소총탄. 조준선이 아니라 날아간 탄이 드론에 닿아야 한다. */
  readonly rounds = new Rounds();
  /** 보병들이 생각할 차례를 나누는 시계. 돌격병과 수비병, 침투조와 전우가 함께 쓴다. */
  readonly turns = new Turns();
  readonly garrison: Garrison;
  readonly mines = new MineField();
  readonly op: FeintOp | FlankOp | null;
  /** 역공에 나섰는지 */
  counter = false;
  /** 플레이어가 마지막으로 선 자리 */
  me: Vec3 = { x: WAR.start.x, y: 0, z: WAR.start.z };
  /** 침투조와 전우의 마음과, 그들을 찾는 그리드 */
  readonly minds = new Map<Soldier, Mind>();
  private readonly folk = new Grid<Soldier>(6);
  private readonly sense = makeSense();
  /** 엄폐로 쓰는 구덩이 */
  private readonly pits = new Map<object, Spot[]>();
  /** 전우에게 내린 명령: 제자리를 지키거나 나를 따른다 */
  matesOrder: 'hold' | 'follow' = 'hold';
  /** 새 규칙의 주사위. 기존 주사위의 차례를 건드리지 않는다. */
  private readonly grit: Rng;
  private sim!: Sim;
  private readonly boxes: Solid[] = [];
  private readonly marks: WarTank['mark'][] = [];
  private earT = 0;
  private scuffleT = 0;

  constructor(seed = 5, readonly tactic: Tactic = 'frontal') {
    super(seed);
    this.grit = mulberry32(seed ^ 0x77e5);
    this.garrison = new Garrison(mulberry32(seed ^ 0x1b9d), this.turns);
    this.dice = mulberry32(seed ^ 0x6b43);
    this.luck = mulberry32(seed ^ 0x2f19);
    this.rush = new Rush(mulberry32(seed ^ 0x51c7), this.turns, false);
    this.rush.world = this.field;
    this.garrison.world = this.trench;
    this.op = makeOp(tactic, this, seed);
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
    const c = { x, z, y: DEPTH, r: Math.max(0.05, Math.min(r, roomAt(x, z) / 1.25)) };
    this.craters.push(c);
    // 몸이 들어갈 만한 구덩이는 양쪽 보병의 엄폐가 된다
    if (c.r < 0.9) return;
    const q = clamp(c.r / 3, 0.35, 0.85);
    this.pits.set(c, [this.rush.covers.add(x, z, q), this.garrison.covers.add(x, z, q)]);
  }
  private fill(): void {
    const old = this.craters.shift()!;
    const spots = this.pits.get(old);
    if (!spots) return;
    this.rush.covers.remove(spots[0]!);
    this.garrison.covers.remove(spots[1]!);
    this.pits.delete(old);
  }
  /** 들판에 선 물건의 앞뒤: 적은 북쪽에, 아군은 남쪽에 숨는다 */
  private shade(s: Solid): Spot[] {
    const x = (s.x0 + s.x1) / 2;
    return [this.rush.covers.add(x, s.z0 - 0.9, 0.9), this.garrison.covers.add(x, s.z1 + 0.9, 0.9)];
  }
  private bare(spots: Spot[]): void {
    if (!spots.length) return;
    this.rush.covers.remove(spots[0]!);
    this.garrison.covers.remove(spots[1]!);
    spots.length = 0;
  }
  /** 돌격 보병이 보는 들판의 형편 */
  private readonly field: RushWorld = {
    danger: (x, z) => this.peril(x, z, false),
    wards: () => this.marks,
    prey: (x, z) => this.allies.some((a) => a.hp > 0 && Math.hypot(a.x - x, a.z - z) < RUSH.rocket.range),
  };
  private readonly targets: WarTank['mark'][] = [];
  private readonly trench: GuardWorld = {
    danger: (x, z) => this.peril(x, z, true),
    prey: () => this.targets,
    foe: (x, z, r) => this.rush.herd.nearest(x, z, r),
  };
  /** 떨어지는 포탄이 그 자리에 얼마나 위험한지 */
  private peril(x: number, z: number, foe: boolean): number {
    let n = 0;
    for (const s of this.shells) if (s.foe === foe && s.eta < 2.6) n = Math.max(n, 1 - Math.hypot(s.x - x, s.z - z) / (foe ? 26 : 13));
    return n;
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
  /** 전술마다의 지금 단계 */
  get stage(): StageInfo & { no: number; of: number } {
    const { op } = this;
    if (op) return { ...op.stage, no: op.at + 1, of: op.stages.length };
    const no = { barrage: this.lifted ? 1 : 0, armor: 2, infiltrate: 3, swarm: 4, clear: this.counter ? 6 : 5 }[this.phase];
    return { ...FRONTAL[no]!, no: no + 1, of: FRONTAL.length };
  }
  /** 지금 할 일 한 줄. 포격이 떨어지는 동안에는 숨는 것이 먼저다. */
  get objective(): string {
    if (!this.op && this.phase === 'clear' && !this.lifted) return FRONTAL[0]!.goal;
    return this.stage.goal;
  }
  get score(): number {
    if (this.op) return this.op.score;
    const { armor, infantry, posts } = this.war;
    return Math.max(0, Math.round(WAR_PHASES.indexOf(this.phase) * 120 + (this.done ? 400 : 0) + this.line * 3 + (armor + posts) * 40 + infantry * 10 + this.rush.stats.felled * 4 - this.war.hurt * 3));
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
    if (this.op) return this.op.status;
    const { rake, swarm } = WAR;
    switch (this.phase) {
      case 'barrage':
        return this.lifted ? `돌격 ${this.rush.wave.no}/${this.rush.wave.of}파 · 남은 적 ${this.rush.left}` : `포격 ${Math.min(this.rakes, rake.salvos)}/${rake.salvos}줄`;
      case 'armor': {
        const near = Math.min(...this.armor.map((t) => TrenchWar.stopAt(t.lane) - t.foe.z));
        return !this.armor.length ? '다음 전차 접근 중' : near < 0.5 ? '전차가 참호에 닿음' : `참호까지 ${Math.ceil(near)}m`;
      }
      case 'infiltrate':
        return `남은 보병 ${this.afoot}명`;
      case 'swarm':
        return `드론 ${this.round}/${swarm.waves}파`;
      case 'clear':
        return `남은 적 ${this.afoot + this.armor.length + this.hot.length + this.rush.left}`;
    }
  }
  /** 이 국면을 얼마나 막아 냈는지 0..1 */
  get progress(): number {
    if (this.op) return this.op.progress;
    const { rake, tank, foot, swarm } = WAR;
    if (this.resting) return 0;
    switch (this.phase) {
      case 'barrage':
      {
        const all = RUSH.barrage.reduce((a, b) => a + b, 0);
        return clamp(this.rakes / rake.salvos, 0, 1) * 0.5 + (this.lifted ? 0.5 * (1 - this.rush.left / all) : 0);
      }
      case 'armor':
        return clamp((this.tanks.length - this.armor.length) / tank.waves.reduce((a, b) => a + b, 0), 0, 1);
      case 'infiltrate':
        return 1 - this.afoot / foot.count;
      case 'swarm':
        return clamp((this.wave - 1 - (this.hot.length || this.queue.length ? 1 : 0)) / swarm.waves, 0, 1);
      case 'clear':
        return 1 - clamp((this.afoot + this.armor.length + this.hot.length + this.rush.left) / (foot.clear + 2 + RUSH.clear.reduce((a, b) => a + b, 0)), 0, 1);
    }
  }

  override setup(sim: Sim): void {
    super.setup(sim);
    if (this.placed) return;
    this.placed = true;
    this.props = sim.solids.filter((s) => s.mat !== 'dirt' && s.y1 > DEPTH + 0.6 && s.z0 > -53 && s.z1 < -3);
    const { x, z } = WAR.start;
    Object.assign(sim.player, makeBody(x, 0, z), { yaw: 0, pitch: 0 });
    // 곁을 지키는 아군 셋
    const mates = sim.soldiers.filter((s) => s.team === 'ally' && s.brain);
    this.mates = WAR.mates.flatMap(([x, z], i) => (mates[i] ? [{ s: mates[i]!, x: x!, z: z! }] : []));
    for (const q of this.mates) this.stand(q.s, q.x, q.z, 3);
    this.sim = sim;
    this.walls = sim.solids;
    for (const q of this.props) this.shade(q);
    this.mates.forEach((q, i) => this.minds.set(q.s, makeMind((['rifleman', 'mg', 'medic'] as const)[i % 3]!, this.turns.phase(i))));
    if (!this.op) return;
    this.entered = true;
    this.op.setup(sim);
    this.op.tell();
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
      if (this.matesOrder === 'follow' && !hide) continue;
      const roof = ROOFS.map((d) => ({ x: (d.x0 + d.x1) / 2, z: (d.z0 + d.z1) / 2 })).reduce((a, b) => (Math.hypot(a.x - x, a.z - z) <= Math.hypot(b.x - x, b.z - z) ? a : b));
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
    s.brain.pen = dugAt;
  }

  /* ---------- 국면 ---------- */
  /** 국면 하나를 처음부터 연다. rest면 숨을 고른 뒤 시작한다. */
  enterPhase(phase: WarPhase, rest: number = 0): void {
    this.counter = false;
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
    this.rush.clear();
    this.garrison.clear();
    this.frags.length = 0;
  }
  /** 살아 있는 보병과 드론을 전과로 세지 않고 치운다 */
  private disband(): void {
    for (const s of this.raiders) {
      if (s.alive) Object.assign(s, { alive: false, hp: 0, respawnT: Infinity, diedAt: -99 });
      this.minds.delete(s);
      this.folk.drop(s);
    }
    this.raiders = [];
    this.queue = [];
    for (const d of this.raid) if (d.hot) Object.assign(d, { hot: false, mode: 'gone' });
  }
  private open(sim: Sim): void {
    this.entered = true;
    this.relieve(true);
    // 교대한 전차가 다시 포를 겨눈다
    for (const a of this.allies) a.hp = WAR.ally.hp;
    this.news.push({ t: 'phase', phase: this.phase, no: this.stageNo });
    const { phase } = this;
    // 첫 휘슬까지 덮개를 찾을 틈을 준다
    this.lifted = false;
    if (phase === 'barrage' || phase === 'clear') {
      [this.rakeT, this.rakes] = [4, 0];
      this.news.push({ t: 'siren' });
    }
    if (phase === 'armor') {
      [this.sent, this.strayT] = [0, 16];
      this.rush.begin(RUSH.escort, 5, 'escort');
    }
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
        return this.lifted && !this.rush.on;
      case 'armor':
        return this.sent >= WAR.tank.waves.length && !this.armor.length;
      case 'infiltrate':
        return !this.afoot;
      case 'swarm':
        return this.wave > WAR.swarm.waves && !this.queue.length && !this.hot.length;
      case 'clear':
        return this.lifted && !this.rush.on && !this.afoot && !this.armor.length && !this.hot.length;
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
    this.hmg.refill();
    this.at.refill();
    this.mines.left = Math.max(this.mines.left, WAR.mine.left);
    this.garrison.recall();
    this.line = Math.min(WAR.line, this.line + WAR.mend);
    this.enterPhase(next, WAR.rest);
  }
  /** 지금 국면을 통째로 치우고 다음으로 넘긴다 (자동 검증용) */
  skip(): void {
    // 건너뛴 전차는 잔해로 남지만 전과로 세지 않는다
    for (const t of this.armor) [t.foe.hp, t.downAt] = [0, this.time];
    this.disband();
    this.rush.clear();
    this.garrison.recall();
    this.frags.length = 0;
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
  /** 작전의 끝: 단계를 모두 마쳤거나, 이어 갈 수 없게 됐다 */
  win(): void {
    if (!this.over) this.finish();
  }
  forfeit(): void {
    if (this.over) return;
    this.failed = true;
    this.events.push({ t: 'fail' });
  }
  private wage(sim: Sim, dt: number): void {
    this.sim = sim;
    this.walls = sim.solids;
    super.step(sim, dt);
    const p = sim.player;
    [this.me.x, this.me.y, this.me.z] = [p.x, p.y, p.z];
    this.nimble.step(dt, this.fpv.vx, this.fpv.vy, this.fpv.vz);
    this.fpv.dodge = dodgeOdds(this.nimble.level);
    for (const d of this.rounds.step(dt, this.hot, this.hides)) {
      this.war.rifleHits++;
      this.cuas.hurt(d, 1, 'guns');
    }
    this.fallShells(sim, dt);
    this.summon(sim, dt);
    this.relieve(false);
    this.arms(sim, dt);
    if (this.over) return;
    this.phaseT += dt;
    this.apart(sim);
    this.turns.begin(dt, this.rush.count + this.garrison.count + this.afoot + this.mates.length);
    this.sweepEars(p, dt);
    this.charge(sim, dt);
    this.hold(sim, dt);
    this.ponder(dt);
    this.snipe(sim, dt);
    this.mineStep(dt);
    if (this.op) {
      this.drive(sim, dt);
      this.press(sim, dt);
      return this.op.step(sim, dt);
    }
    if (this.phaseT < 0) return;
    if (!this.entered) this.open(sim);
    this.rakeOver(p, dt);
    this.liftFire();
    this.strikeBack();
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
        this.graze(eye, at);
      }
    }
  }
  /** 소총탄이 들판의 돌격 보병과 진지를 맞힌다. 가장 먼저 걸리는 하나만 다친다. */
  private pierce(eye: Vec3, at: Vec3, hurt: (far: number) => number): 'man' | 'down' | null {
    const { body, bags } = WAR.sniper;
    const far = gap(at, eye) || 1;
    const d = { x: (at.x - eye.x) / far, y: (at.y - eye.y) / far, z: (at.z - eye.z) / far };
    const hit = this.fpv.alive.filter((f) => f.kind === 'squad' || f.kind === 'nest').map((f) => {
      const to = { x: f.x - eye.x, y: f.y + 0.95 - eye.y, z: f.z - eye.z };
      const along = to.x * d.x + to.y * d.y + to.z * d.z;
      return { f, along, side: Math.hypot(to.x - d.x * along, to.z - d.z * along), up: Math.abs(to.y - d.y * along) };
    }).filter((q) => q.along > 0 && q.along < far + 1.5 && q.side < body && q.up < 1).sort((a, b) => a.along - b.along)[0];
    const man = this.rush.ray(eye, d, far + 0.5, true);
    if (man && (!hit || man.t < hit.along)) {
      const { c } = man;
      const down = this.rush.hurt(c, hurt(man.t) * (man.head ? 2 : 1), this.hmg.mounted ? 'hmg' : 'rifle', this.time);
      if (!down) this.news.push({ t: 'mark', at: { x: c.x, y: c.y + 1, z: c.z }, kind: 'squad', left: c.hp });
      return down ? 'down' : 'man';
    }
    if (!hit) return null;
    const { f } = hit;
    this.batter(f, hurt(hit.along) * (f.kind === 'nest' ? bags : 1));
    this.news.push({ t: 'mark', at: { x: f.x, y: f.y + 1, z: f.z }, kind: f.kind, left: f.hp });
    return f.hp > 0 ? 'man' : 'down';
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
    const foes = this.fpv.alive.filter((f) => (f.kind === 'squad' || f.kind === 'nest') && !this.op?.blind(f) && Math.hypot(f.x - p.x, f.z - p.z) < range && !blocked({ x: f.x, y: f.y + 1.3, z: f.z }, eye, sim.solids));
    const f = foes[Math.floor(this.dice() * foes.length)];
    if (!f) return;
    const from = { x: f.x, y: f.y + 1.3, z: f.z };
    f.yaw = yawTo(p.x - f.x, p.z - f.z);
    f.shotAt = this.time;
    const on = this.dice() < odds * (Math.hypot(p.vx, p.vz) > 3 ? 0.6 : 1) * (this.hmg.mounted ? HMG.shield : 1) * sim.smoke.aim(from, eye);
    const miss = on ? 0 : 1.2;
    const to = { x: eye.x + (this.dice() - 0.5) * miss * 2, y: eye.y + miss * (0.3 + this.dice() * 0.5), z: eye.z + (this.dice() - 0.5) * miss };
    this.news.push({ t: 'snipe', from, to, hit: on });
    if (on) sim.damage(p, hit / BOT_VS_PLAYER, sim.soldiers.find((q) => q.team === 'enemy')!, false, 'rifle', from);
  }
  /* ---------- 기관총과 대전차 무기 ---------- */
  /**
   * 플레이어의 입력을 지금 든 것에 맞게 바꾼다. 기관총을 잡으면 발이 묶이고, 대전차 무기를 들면 느려지고,
   * 글쇠 하나로 달려가는 중이면 길을 따라간다. 그동안에도 고개는 마음대로 돌린다.
   */
  hands(sim: Sim, i: PlayerInput): PlayerInput {
    const p = sim.player;
    if (!p.alive || this.over) {
      this.hmg.leave();
      this.errand = null;
      this.pull = sim.unarmed = false;
      return i;
    }
    if (i.weapon >= 0) this.rifle();
    if (this.hmg.mounted && i.jump) this.hmg.leave();
    const { mounted } = this.hmg;
    sim.unarmed = mounted || !!this.at.weapon;
    this.pull = sim.unarmed && i.fire;
    if (i.reload) mounted ? this.hmg.reload() : this.at.reload();
    if (mounted) {
      const at = HeavyGun.stand(this.hmg.post!);
      // 한 걸음씩 당겨 서므로 화면이 튀지 않는다
      Object.assign(p, { x: p.x + (at.x - p.x) * 0.3, z: p.z + (at.z - p.z) * 0.3, y: Math.max(p.y, at.y), vx: 0, vz: 0, crouch: false });
      return { ...i, ...HeavyGun.clampAim(i.yaw, i.pitch), mx: 0, mz: 0, sprint: false, dash: false, slide: false, jump: false, fire: false };
    }
    const out = this.errand ? this.follow(sim, i) : i;
    const { pace } = this.at;
    return pace < 1 ? { ...out, mx: out.mx * pace, mz: out.mz * pace, sprint: out.sprint && pace > 0.7 } : out;
  }
  private follow(sim: Sim, i: PlayerInput): PlayerInput {
    const p = sim.player;
    const e = this.errand!;
    if (Math.hypot(i.mx, i.mz) > 0.35 || e.t <= 0) {
      this.errand = null;
      return i;
    }
    while (e.path.length && Math.hypot(e.path[0]!.x - p.x, e.path[0]!.z - p.z) < (e.path.length > 1 ? 0.55 : 0.4)) e.path.shift();
    const [next] = e.path;
    if (!next || (e.to === 'hmg' && HeavyGun.nearest(p).far < HMG.reach * 0.6)) {
      this.errand = null;
      if (e.to === 'hmg') this.hmg.mount(p);
      return i;
    }
    const far = Math.hypot(next.x - p.x, next.z - p.z);
    const [dx, dz] = [(next.x - p.x) / far, (next.z - p.z) / far];
    const [cos, sin] = [Math.cos(i.yaw), Math.sin(i.yaw)];
    // 발판 앞에서는 걸어 올라선다
    return { ...i, mx: cos * dx - sin * dz, mz: -sin * dx - cos * dz, sprint: true, dash: true };
  }
  /** 가장 가까운 기관총이나 덮개로 달려간다. 이미 닿아 있으면 바로 잡는다. */
  goto(sim: Sim, to: Errand['to']): boolean {
    const p = sim.player;
    if (!p.alive || this.over) return false;
    if (to === 'hmg' && this.hmg.mount(p)) {
      this.at.pick(null);
      return true;
    }
    this.hmg.leave();
    const spots: Vec3[] = to === 'hmg' ? HMG_POSTS.map(({ x, z }) => ({ x, y: 0, z: z + 0.5 }))
      : [...ROOFS.map((d) => ({ x: (d.x0 + d.x1) / 2, y: 0, z: (d.z0 + d.z1) / 2 })), ...BUNKERS.map(({ room: r, well: w }) => ({ x: (w.x0 + w.x1) / 2, y: -1.8, z: (r.z0 + r.z1) / 2 }))];
    const from = sim.nav.nearest(p);
    const length = (path: readonly Vec3[]): number => path.reduce((n, q, k) => n + (k ? Math.hypot(q.x - path[k - 1]!.x, q.z - path[k - 1]!.z) : Math.hypot(q.x - p.x, q.z - p.z)), 0);
    const near = spots.sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z)).slice(0, 3)
      .map((at) => ({ path: [...sim.nav.path(from, sim.nav.nearest(at)), at] })).sort((a, b) => length(a.path) - length(b.path))[0]!;
    this.errand = { to, path: near.path, t: 14 };
    return true;
  }
  /** 기관총과 대전차 무기를 놓고 소총을 든다 */
  rifle(): void {
    this.hmg.leave();
    if (this.at.weapon) this.news.push({ t: 'atpick', kind: null });
    this.at.pick(null);
  }
  /** 대전차 무기를 꺼낸다. 정하지 않으면 탄이 남은 다음 것으로 바꾼다. */
  takeAt(kind?: AtKind | null): AtKind | null {
    this.hmg.leave();
    if (kind === undefined) this.at.next();
    else if (kind === null || (isAtKind(kind) && this.at.ammo[kind] > 0)) this.at.pick(kind);
    this.news.push({ t: 'atpick', kind: this.at.weapon });
    return this.at.weapon;
  }
  private arms(sim: Sim, dt: number): void {
    const p = sim.player;
    if (this.errand) this.errand.t -= dt;
    const firing = this.pull && !this.over && p.alive;
    for (let n = this.hmg.step(dt, firing, this.time); n > 0; n--) this.shootHmg(sim);
    for (const ev of this.hmg.events.splice(0)) this.news.push({ t: 'hmg', ev });
    if (this.at.step(dt) && this.at.weapon) this.news.push({ t: 'atready', kind: this.at.weapon });
    if (firing && this.at.weapon) this.fireAt(sim, p.yaw, p.pitch);
    for (const r of this.at.rounds) this.flyRound(sim, r, dt);
    this.at.rounds = this.at.rounds.filter((r) => r.age >= 0);
  }
  private shootHmg(sim: Sim): void {
    const p = sim.player;
    const eye = sim.eye(p);
    const wide = HMG.spread + HMG.bloom * (this.hmg.heat / 100);
    const d = dirFromAngles(p.yaw + (this.luck() - 0.5) * 2 * wide, p.pitch + (this.luck() - 0.5) * 2 * wide);
    const shot = sim.cast(eye, d, 'ally', HMG.range);
    const to = { x: shot.impact.x, y: shot.impact.y, z: shot.impact.z };
    this.rounds.fire(eye, to);
    this.graze(eye, to);
    let hit: 'man' | 'down' | 'metal' | 'dirt' | null = this.pierce(eye, to, () => HMG.damage);
    if (!hit && shot.victim) {
      sim.damage(shot.victim, HMG.damage, p, shot.head, 'rifle', eye);
      hit = shot.victim.alive ? 'man' : 'down';
    }
    hit ??= shot.wall ? (shot.wall.mat === 'metal' ? 'metal' : 'dirt') : null;
    this.news.push({ t: 'burst', from: HeavyGun.muzzle(this.hmg.post!, p.yaw), to, hit });
  }
  /** 든 것을 쏜다. 장전 중이면 false. */
  fireAt(sim: Sim, yaw: number, pitch: number): boolean {
    const eye = sim.eye(sim.player);
    const r = this.at.fire(eye, yaw, pitch);
    if (!r) return false;
    const v = AT[r.kind].speed;
    this.news.push({ t: 'atfire', kind: r.kind, from: { x: r.x, y: r.y, z: r.z }, dir: { x: r.vx / v, y: r.vy / v, z: r.vz / v } });
    return true;
  }
  private flyRound(sim: Sim, r: AtRound, dt: number): void {
    const spec = AT[r.kind];
    r.age += dt;
    r.vy -= spec.gravity * dt;
    const v = Math.hypot(r.vx, r.vy, r.vz);
    const d = { x: r.vx / v, y: r.vy / v, z: r.vz / v };
    const shot = sim.cast(r, d, 'ally', v * dt);
    const man = this.rush.ray(r, d, v * dt);
    const foe = this.fpv.alive.map((f) => (f.kind === 'tank' ? Infinity : rayBall(r, d, { x: f.x, y: f.y + 0.9, z: f.z }, 1))).reduce((a, b) => Math.min(a, b), Infinity);
    const t = Math.min(shot.wall || shot.victim ? shot.t : Infinity, man?.t ?? Infinity, foe);
    if (t > v * dt) {
      r.x += d.x * v * dt;
      r.y += d.y * v * dt;
      r.z += d.z * v * dt;
      if (r.age > 4 || Math.abs(r.x) > 90 || Math.abs(r.z) > 90) r.age = -1;
      return;
    }
    r.age = -1;
    const at = { x: r.x + d.x * t, y: r.y + d.y * t, z: r.z + d.z * t };
    this.burstAt(sim, at, d, r.kind, shot.wall && t === shot.t ? shot.wall.solid : undefined);
  }
  /** 대전차탄이 터진다. 전차에 맞았으면 부위를 따지고, 둘레의 보병은 함께 휩쓴다. */
  private burstAt(sim: Sim, at: Vec3, dir: Vec3, kind: AtKind, solid?: Solid): void {
    const { damage, blast } = AT[kind];
    const near = (t: WarTank): number => Math.hypot(Math.max(t.solid.x0 - at.x, 0, at.x - t.solid.x1), Math.max(t.solid.z0 - at.z, 0, at.z - t.solid.z1));
    // 수류탄은 차체 바로 옆에 떨어져도 제 몫을 한다
    const t = this.armor.find((q) => q.solid === solid) ?? (kind === 'grenade' ? this.armor.find((q) => near(q) < 1.6) : undefined);
    let n = 0;
    let spot: ReturnType<typeof spotOf> | null = null;
    if (t) {
      spot = spotOf(dir, Math.PI, at.y - DEPTH);
      n = damage * spot.k * (t.solid === solid ? 1 : 0.7);
      if (spot.weak) {
        t.weak++;
        this.at.weakHits++;
      }
      if (spot.track) this.cutTrack(t, WAR.track.hit[kind]);
      this.batter(t.foe, n);
      if (t.foe.hp <= 0) this.at.kills++;
      else this.threaten(t);
    }
    this.op?.bang(at, blast, 130);
    for (const f of this.fpv.alive) if (f.kind !== 'tank') {
      const far = Math.hypot(f.x - at.x, f.z - at.z);
      if (far < blast) this.batter(f, 120 * (1.15 - far / blast));
    }
    this.rush.blast(at, blast, 130, this.time);
    for (const s of this.raiders) {
      const far = Math.hypot(s.x - at.x, s.z - at.z);
      if (s.alive && far < blast && !blocked(at, { x: s.x, y: s.y + 1.1, z: s.z }, sim.solids)) sim.damage(s, 130 * (1.15 - far / blast), sim.player, false, 'grenade', at);
    }
    this.caught(sim, at, 0.6, 'shell');
    this.news.push({ t: 'athit', at, kind, spot: spot && SPOT_NAME[spot.zone] + (spot.track ? ' · 궤도 파손' : ''), weak: !!spot?.weak, track: !!spot?.track, n: Math.round(n), down: !!t && t.foe.hp <= 0 });
  }

  /* ---------- 돌격 ---------- */
  /** 포격이 걷히면 알리고 돌격을 부른다 */
  private liftFire(): void {
    if (this.lifted || (this.phase !== 'barrage' && this.phase !== 'clear')) return;
    const total = this.phase === 'barrage' ? WAR.rake.salvos : WAR.rake.last;
    if (this.rakes < total || this.shells.some((s) => s.foe)) return;
    this.lifted = true;
    this.news.push({ t: 'lifted' });
    this.rush.begin(RUSH[this.phase], WAR.dash);
  }
  /** 들판을 건너오는 보병과 아군 참호선의 사격, 날아드는 수류탄 */
  private charge(sim: Sim, dt: number): void {
    const p = sim.player;
    for (const e of sim.events) if (e.t === 'explosion' && !this.banged.has(e)) {
      this.banged.add(e);
      this.rush.blast(e, WAR.bang.grenade.r, WAR.bang.grenade.n, this.time);
      this.op?.bang(e, WAR.bang.grenade.r, WAR.bang.grenade.n);
      this.rush.noise(e, WAR.loud.bang);
    }
    this.fence();
    this.wear(this.rush.step(dt, this.time, p, this.boxes, this.hmg.mounted));
    this.coverFire(dt);
    for (const e of this.rush.events.splice(0)) {
      this.news.push(e);
      if (e.t === 'lob') this.frags.push({ from: e.from, to: e.to, t: RUSH.frag.sec });
      if (e.t === 'volley') this.volley(sim, e.from);
      if (e.t === 'rocket') this.foeRocket(sim, e.from);
    }
    for (const f of this.frags) if ((f.t -= dt) <= 0) this.fragAt(sim, f.to);
    for (let i = this.frags.length - 1; i >= 0; i--) if (this.frags[i]!.t <= 0) this.frags.splice(i, 1);
  }
  /** 곁의 병사들이 함께 쏜다. 살아 있는 아군이 많을수록 잘 막는다. */
  private coverFire(dt: number): void {
    const { every, reach, odds } = WAR.cover;
    if ((this.coverT -= dt) > 0) return;
    // 달리는 전차 뒤에 붙은 호위는 차체에 가려 보이지 않는다
    const list = this.rush.alive.filter((c) => c.z > -reach && c.mode !== 'leap' && c.order !== 'guard' && c.order !== 'reserve' && c.order !== 'escort');
    if (!list.length) return;
    // 기본보다 많은 수비병은 그만큼 더 자주 쏜다
    this.coverT = (every * (0.7 + this.luck() * 0.6)) / (1 + Math.max(0, this.garrison.count - WAR.garrison.count) * 0.04);
    const c: Charger = list[Math.floor(this.luck() * list.length)]!;
    const alive = this.mates.filter((q) => q.s.alive);
    const by = alive.length ? alive.reduce((a, b) => (Math.abs(a.s.x - c.x) <= Math.abs(b.s.x - c.x) ? a : b)).s : null;
    let from = by && Math.abs(by.x - c.x) < 14 ? { x: by.x, y: DEPTH + 0.3, z: by.z } : { x: clamp(c.x + (this.luck() - 0.5) * 16, -62, 62), y: DEPTH + 0.3, z: 0 };
    if (by) by.shotAt = this.time;
    // 발판에 선 수비병이 있으면 그가 쏜다. 기관총 사수의 점사는 둘레의 적까지 숙이게 한다.
    const g = this.garrison.shooter(c.x, c.z);
    if (g) {
      from = { x: g.x, y: g.y + Garrison.height(g) - 0.25, z: g.z };
      [g.shotAt, g.yaw] = [this.time, yawTo(c.x - g.x, c.z - g.z)];
      if (g.mind.role === 'mg') this.rush.herd.near(c.x, c.z, 5, (o) => suppress(o.mind, 0.22));
    }
    const aim = this.sim.smoke.aim(from, { x: c.x, y: c.y + 1, z: c.z });
    const on = this.luck() < odds * (0.55 + 0.15 * alive.length) * aim;
    this.news.push({ t: 'cover', from, to: { x: c.x + (on ? 0 : 1.2), y: c.y + 1, z: c.z } });
    if (on) this.rush.hurt(c, 999, 'mate', this.time);
  }
  /** 뛰면서 쏜 총. 고개를 숙이거나 덮개에 들면 닿지 않고, 기관총의 방패가 반을 막는다. */
  private volley(sim: Sim, from: Vec3): void {
    const p = sim.player;
    const { odds, hit } = RUSH.fire;
    const open = p.alive && !this.fpv.watching && this.exposed(p);
    const eye = sim.eye(p);
    const on = open && this.luck() < odds * (this.op?.wrath ?? 1) * (this.hmg.mounted ? HMG.shield : 1) * (Math.hypot(p.vx, p.vz) > 3 ? 0.6 : 1) * sim.smoke.aim(from, eye) && !blocked(from, eye, sim.solids);
    const miss = on ? 0 : 1.4;
    const to = { x: eye.x + (this.luck() - 0.5) * miss * 2, y: eye.y + miss * (0.2 + this.luck() * 0.5), z: eye.z + (this.luck() - 0.5) * miss };
    this.news.push({ t: 'volleyhit', from, to, hit: on });
    if (on) sim.damage(p, hit / BOT_VS_PLAYER, sim.soldiers.find((q) => q.team === 'enemy')!, false, 'rifle', from);
  }
  private fragAt(sim: Sim, at: Vec3): void {
    const { blast, hit, line } = RUSH.frag;
    const p = sim.player;
    this.news.push({ t: 'frag', at });
    this.garrison.blast(at, blast, hit * 1.4, this.time);
    this.wear(line);
    const far = Math.hypot(p.x - at.x, p.z - at.z);
    if (!p.alive || far >= blast || this.shelter(p) === 'roof' || blocked({ x: at.x, y: at.y + 0.4, z: at.z }, sim.eye(p), sim.solids)) return;
    sim.damage(p, (hit * (1.1 - far / blast)) / BOT_VS_PLAYER, sim.soldiers.find((q) => q.team === 'enemy')!, false, 'grenade', at);
  }
  /** 몸이 겹치면 비켜선다. 가려던 쪽으로 돌아 나가므로 좁은 참호에서도 서로 지나친다. */
  private apart(sim: Sim): void {
    const p = sim.player;
    const list = sim.soldiers.filter((s) => s.alive && (s === p || s.brain?.pen));
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const [a, b] = [list[i]!, list[j]!];
      const [dx, dz] = [b.x - a.x, b.z - a.z];
      const far = Math.hypot(dx, dz);
      if (far >= BODY || Math.abs(a.y - b.y) > 1.5) continue;
      const u = far > 0.01 ? { x: dx / far, z: dz / far } : { x: 1, z: 0 };
      // 플레이어는 밀리지 않는다
      const [ka, kb] = a === p ? [0, 1] : b === p ? [1, 0] : [0.5, 0.5];
      const gap = BODY - far;
      if (ka) this.nudge(sim, a, { x: -u.x, z: -u.z }, gap * ka, b);
      if (kb) this.nudge(sim, b, u, gap * kb, a);
    }
  }
  /** 밀려날 쪽에 가려던 쪽을 섞어 옮긴다. 벽에 막히면 옆으로, 그래도 막히면 상대를 돌아 반대편으로 간다. */
  private nudge(sim: Sim, s: Soldier, u: { x: number; z: number }, n: number, from: { x: number; z: number }): void {
    const next = s.brain?.path[0];
    const side = next && u.x * (next.z - s.z) - u.z * (next.x - s.x) < 0 ? -1 : 1;
    const t = { x: -u.z * side, z: u.x * side };
    const go = (x: number, z: number): boolean => {
      if (!this.fits(sim, x, z, s.y)) return false;
      [s.x, s.z] = [x, z];
      return true;
    };
    if (go(s.x + u.x * n + t.x * 0.05, s.z + u.z * n + t.z * 0.05)) return;
    for (const k of [1, -1]) {
      // 몸 둘레를 따라 미끄러진다
      const at = { x: s.x + t.x * k * 0.09 + u.x * 0.02, z: s.z + t.z * k * 0.09 + u.z * 0.02 };
      if (go(at.x, at.z)) return;
    }
    go(from.x - u.x * BODY, from.z - u.z * BODY);
  }
  /** 몸이 벽에 닿지 않고 설 수 있는 참호 안의 자리인지 */
  private fits(sim: Sim, x: number, z: number, y: number): boolean {
    const r = PHYS.radius - 0.02;
    return dugAt(x, z) && !sim.solids.some((s) => s.x0 < x + r && s.x1 > x - r && s.z0 < z + r && s.z1 > z - r && s.y0 < y + 1.5 && s.y1 > y + PHYS.step && Math.hypot(clamp(x, s.x0, s.x1) - x, clamp(z, s.z0, s.z1) - z) < r && topAt(s, x, z) > y + PHYS.step);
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
      if (this.craters.length > 48) this.fill();
    }
    if (s.foe && deep && !this.over) this.wear(WAR.shell.line);
    this.caught(sim, at, s.foe ? 1 : WAR.friendly, 'shell');
    this.garrison.blast(at, WAR.shell.blast * 0.8, s.foe ? 90 : 60, this.time);
    if (s.foe) return;
    this.op?.bang(at, WAR.call.blast, WAR.call.damage);
    this.rush.noise(at, WAR.loud.bang);
    this.rush.blast(at, WAR.call.blast, WAR.call.damage * 1.2, this.time);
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
    // 땅속 대피굴까지는 닿지 않는다
    if (!p.alive || this.over || bunkerAt(p)) return;
    const near = Math.hypot(at.x - p.x, at.z - p.z);
    const where = this.shelter(p);
    const deep = at.y < DEPTH;
    const corners = deep ? cornersBetween(pathOf(at.x, at.z).s, pathOf(p.x, p.z).s) + (inComm(at.x, at.z) !== inComm(p.x, p.z) ? 1 : 0) : 0;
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
    // 뒤로 돌아간 때에는 포 대신 연막탄이 온다. 소리가 적을 깨우지 않는다.
    if (this.op?.kind === 'flank') {
      this.screen(c.at.x, c.at.z, FLANK.veil.r, FLANK.veil.life);
      [b.called, b.cooldown] = [null, FLANK.veil.cooldown];
      this.news.push({ t: 'screen', at: { ...c.at, y: DEPTH } });
      return;
    }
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
      // 잔해나 다른 전차가 막은 길로는 오지 않는다
      const lane = lanes.find((l) => !this.tanks.some((t) => t.lane === l)) ?? this.reopen();
      const foe = this.addFoe('tank', lane, from, hp);
      const solid: Solid = { x0: lane - 1.5, x1: lane + 1.5, y0: DEPTH, y1: DEPTH + 2.2, z0: from - 2.9, z1: from + 2.9, mat: 'metal' };
      this.tanks.push({
        foe, lane, gunT: gun * (0.7 + i * 0.4), aimT: 0, aim: null, breached: false, downAt: -1, turret: Math.PI, stallT: 0, weak: 0, solid,
        trackHp: WAR.track.hp, mobilityKill: false, screens: WAR.screen.count, screenT: 0, screenAt: -99, mark: { id: foe.id, x: lane, z: from, still: false, kind: 'tank' }, wreck: [],
      });
      this.walls.push(solid);
    }
    this.news.push({ t: 'armor', n });
  }
  /** 길이 모두 막혔으면 가장 오래된 잔해를 치우고 그 길을 쓴다 */
  private reopen(): number {
    const old = this.tanks.find((t) => t.foe.hp <= 0) ?? this.tanks[0]!;
    this.scrap(old);
    this.tanks.splice(this.tanks.indexOf(old), 1);
    return old.lane;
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
    this.bare(t.wreck);
  }
  private drive(sim: Sim, dt: number): void {
    const { tank } = WAR;
    if (!this.op && this.phase === 'armor' && this.sent < tank.waves.length && (!this.sent || this.armor.length <= 1) && (!this.sent || this.phaseT > 14)) {
      this.muster(tank.waves[this.sent++]!);
      if (this.sent > 1) this.rush.escort(WAR.guard.second, this.tanks.at(-1)!.mark);
    }
    const p = sim.player;
    this.marks.length = this.targets.length = 0;
    for (const t of this.tanks) {
      const { foe } = t;
      if (foe.hp <= 0) {
        if (t.downAt >= 0) continue;
        t.downAt = this.time;
        this.war.armor++;
        this.news.push({ t: 'tankdown', at: { x: foe.x, y: foe.y + 1.6, z: foe.z }, left: this.armor.length });
        t.wreck = this.shade(t.solid);
        continue;
      }
      t.stallT = Math.max(0, t.stallT - dt);
      t.screenT = Math.max(0, t.screenT - dt);
      const halt = TrenchWar.stopAt(t.lane);
      Object.assign(t.mark, { x: foe.x, z: foe.z, still: t.breached || immobilized(t) });
      this.marks.push(t.mark);
      // 매복한 대전차병은 참호 앞까지 온 전차만 노린다. 정면으로 오는 동안에는 옆이 보이지 않는다.
      if (t.breached || t.mobilityKill) this.targets.push(t.mark);
      if (foe.z > halt - WAR.screen.near && Math.hypot(foe.x - p.x, foe.z - p.z) < WAR.screen.near && this.at.weapon) this.threaten(t);
      // 포탑은 겨눈 쪽으로 천천히 돌고, 쏠 일이 없으면 가는 쪽을 본다
      t.turret = turnTo(t.turret, t.aim || this.time - foe.shotAt < 1.5 ? foe.yaw : Math.PI, tank.slew * dt);
      if (t.aim) {
        // 멈춰 겨누는 동안 숙일 틈이 있다
        if ((t.aimT -= dt) > 0) continue;
        const d = forwardOf(t.turret);
        const from = { x: foe.x + d.x * tank.barrel, y: DEPTH + 1.75, z: foe.z + d.z * tank.barrel };
        const to = t.aim;
        t.aim = null;
        foe.shotAt = this.time;
        const near = Math.hypot(to.x - p.x, to.z - p.z) < tank.blast;
        this.news.push({ t: 'cannon', from, to, foe: true, hit: near });
        this.wear(1.5);
        if (near && p.alive && !this.over) {
          const where = this.shelter(p);
          const n = bunkerAt(p) ? 0 : (where === 'open' ? tank.hit * 1.4 : where === 'roof' ? 4 : p.crouch ? tank.hit * 0.18 : this.hmg.mounted ? tank.hit * HMG.shield : p.y > 0.3 ? tank.hit : tank.hit * 0.45);
          this.struck++;
          this.news.push({ t: 'struck', where, n, at: to, by: 'tank' });
          sim.damage(p, n / BOT_VS_PLAYER, sim.soldiers.find((q) => q.team === 'enemy')!, false, 'grenade', to);
        }
        continue;
      }
      const stop = halt;
      if (foe.z < stop) {
        // 궤도가 끊기면 그 자리에 선다. 포탑은 그대로 돈다.
        if (!immobilized(t)) {
          foe.z = Math.min(stop, foe.z + tank.speed * dt);
          [t.solid.z0, t.solid.z1] = [foe.z - 2.9, foe.z + 2.9];
        }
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
      if (a.hp <= 0) continue;
      const t = this.armor.reduce<WarTank | null>((x, y) => (x && Math.hypot(x.foe.x - a.x, x.foe.z - a.z) <= Math.hypot(y.foe.x - a.x, y.foe.z - a.z) ? x : y), null);
      if (!t) continue;
      a.yaw = yawTo(t.foe.x - a.x, t.foe.z - a.z);
      if ((a.gunT -= dt) > 0) continue;
      a.gunT = WAR.ally.gun * (0.8 + this.roll() * 0.5);
      a.shotAt = this.time;
      const far = Math.hypot(t.foe.x - a.x, t.foe.z - a.z);
      const hit = this.roll() < clamp(1.05 - far / 85, 0.2, 0.7) * this.sim.smoke.aim({ x: a.x, y: DEPTH + 1.75, z: a.z - 3 }, { x: t.foe.x, y: DEPTH + 1.5, z: t.foe.z });
      const to = { x: t.foe.x + (hit ? 0 : 3.5), y: DEPTH + (hit ? 1.5 : 0.1), z: t.foe.z + (hit ? 0 : 3) };
      this.news.push({ t: 'cannon', from: { x: a.x, y: DEPTH + 1.75, z: a.z - 3 }, to, foe: false, hit });
      if (hit) this.batter(t.foe, WAR.ally.damage);
    }
  }

  /* ---------- 전차 저지 ---------- */
  /** 궤도를 깎는다. 맞을 때마다 잠시 멈추고, 내구도가 다하면 다시 움직이지 못한다. */
  cutTrack(t: WarTank, n: number): void {
    if (t.foe.hp <= 0) return;
    t.stallT = TRACK.sec;
    t.trackHp = Math.max(0, t.trackHp - n);
    if (t.trackHp > 0 || t.mobilityKill) return;
    t.mobilityKill = true;
    this.news.push({ t: 'mobility', at: { x: t.foe.x, y: DEPTH + 0.5, z: t.foe.z } });
  }
  /** 위협받은 전차가 앞에 연막을 펼치고, 호위의 반이 옆으로 흩어져 사수를 찾는다 */
  threaten(t: WarTank): boolean {
    const { every, r, life } = WAR.screen;
    if (t.foe.hp <= 0 || !t.screens || t.screenT > 0) return false;
    t.screens--;
    [t.screenT, t.screenAt] = [every, this.time];
    const at = { x: t.foe.x, y: DEPTH, z: t.foe.z + 4.2 };
    this.sim.smoke.add(at, r, life);
    this.news.push({ t: 'screen', at });
    this.rush.scatter(t.foe.id, this.me);
    return true;
  }
  /** 매복한 아군 대전차병의 로켓. 옆과 궤도를 노리고, 연막 너머로는 빗나간다. */
  private ambush(from: Vec3, id: number): void {
    const t = this.armor.find((q) => q.foe.id === id);
    if (!t) return;
    const { odds, damage } = WAR.ambush;
    const to = { x: t.foe.x, y: DEPTH + 0.6, z: t.foe.z };
    const hit = this.grit() < odds * this.sim.smoke.aim(from, to);
    let spot: string | null = null;
    if (hit) {
      const far = gap(to, from) || 1;
      const q = spotOf({ x: (to.x - from.x) / far, y: 0, z: (to.z - from.z) / far }, Math.PI, 0.6);
      spot = SPOT_NAME[q.zone] + (q.track ? ' · 궤도 파손' : '');
      if (q.weak) t.weak++;
      if (q.track) this.cutTrack(t, WAR.track.ambush);
      this.batter(t.foe, damage * q.k);
    } else to.z += 2.6;
    this.news.push({ t: 'ambush', from, to, hit, spot, foe: false });
    if (t.foe.hp > 0) this.threaten(t);
  }
  /** 적 대전차병도 같은 규칙으로 아군 전차의 약한 곳을 노린다 */
  private foeRocket(sim: Sim, from: Vec3): void {
    const a = this.allies.filter((q) => q.hp > 0).sort((x, y) => Math.hypot(x.x - from.x, x.z - from.z) - Math.hypot(y.x - from.x, y.z - from.z))[0];
    if (!a) return;
    const to = { x: a.x, y: DEPTH + 1, z: a.z };
    const far = gap(to, from) || 1;
    const hit = this.grit() < WAR.ambush.foe * sim.smoke.aim(from, to);
    const q = spotOf({ x: (to.x - from.x) / far, y: 0, z: (to.z - from.z) / far }, a.yaw, 1);
    if (hit) a.hp = Math.max(0, a.hp - WAR.ambush.foeDamage * q.k);
    else to.x += 3;
    this.news.push({ t: 'ambush', from, to, hit, spot: hit ? SPOT_NAME[q.zone] : null, foe: true });
  }
  /** 지뢰를 묻는다. 참호 안에서는 흙둑 너머 들판으로 밀어 놓는다. */
  layMine(sim: Sim): Mine | null {
    const p = sim.player;
    if (!p.alive || this.over || !this.mines.left || this.mines.placing) return null;
    let at: Vec3 | null = p.y > DEPTH - 0.2 ? reachSpot(p, sim.solids) : null;
    if (!at) {
      const d = forwardOf(p.yaw);
      for (const far of WAR.mine.toss) {
        const [x, z] = [p.x + d.x * far, p.z + d.z * far];
        if (Math.abs(x) > 76 || Math.abs(z) > 53 || roomAt(x, z) < 0.6 || sim.solids.some((s) => x > s.x0 && x < s.x1 && z > s.z0 && z < s.z1 && s.y1 > DEPTH + 0.1 && s.y0 < DEPTH + 1)) continue;
        at = { x, y: DEPTH, z };
        break;
      }
    }
    const m = at && this.mines.place(at);
    if (m) this.news.push({ t: 'mine', at: m, state: 'laid' });
    return m;
  }
  private mineStep(dt: number): void {
    if (!this.mines.mines.length) return;
    for (const { t, mine } of this.mines.step(dt, this.marks)) {
      this.news.push({ t: 'mine', at: { x: mine.x, y: mine.y, z: mine.z }, state: t });
      if (t !== 'blast') continue;
      const tank = this.armor.find((q) => Math.hypot(q.foe.x - mine.x, q.foe.z - mine.z) < MINE.trigger.tank);
      if (tank) {
        this.cutTrack(tank, WAR.track.hp);
        this.batter(tank.foe, WAR.mine.damage);
      }
      this.rush.blast(mine, 3.4, 90, this.time);
      this.rush.noise(mine, WAR.loud.bang);
      this.caught(this.sim, mine, 0.6, 'shell');
    }
    for (let i = this.mines.mines.length - 1; i >= 0; i--) if (this.mines.mines[i]!.state === 'gone') this.mines.mines.splice(i, 1);
  }

  /* ---------- 수비병과 병사들의 판단 ---------- */
  /** 들판에서 비켜 가야 할 것들. 배열 하나를 다시 쓴다. */
  private fence(): void {
    const { boxes, props, tanks } = this;
    boxes.length = 0;
    for (const s of props) boxes.push(s);
    for (const t of tanks) boxes.push(t.solid);
  }
  /** 내 총성을 적이 듣고, 들판의 총성을 아군이 듣는다 */
  private sweepEars(p: Soldier, dt: number): void {
    if ((this.earT -= dt) > 0) return;
    this.earT = 0.35;
    if (this.time - p.shotAt < 0.4 || this.time - this.hmg.shotAt < 0.4) {
      this.rush.noise(p, WAR.loud.shot);
      for (const s of this.raiders) if (s.alive) hear(this.minds.get(s)!, s, p, WAR.loud.shot);
    }
    for (const c of this.rush.men) if (c.hp > 0 && this.time - c.shotAt < 0.4) {
      this.garrison.noise(c, WAR.loud.shot);
      for (const q of this.mates) if (q.s.alive) hear(this.minds.get(q.s)!, q.s, c, WAR.loud.shot);
      break;
    }
  }
  /** 내 탄이 스친 침투조는 숙인다 */
  private graze(eye: Vec3, at: Vec3): void {
    this.op?.shot(eye, at);
    for (const s of this.raiders) {
      if (!s.alive) continue;
      const [dx, dz] = [at.x - eye.x, at.z - eye.z];
      const k = clamp(((s.x - eye.x) * dx + (s.z - eye.z) * dz) / (dx * dx + dz * dz || 1), 0, 1);
      if (Math.hypot(eye.x + dx * k - s.x, eye.z + dz * k - s.z) < 2) suppress(this.minds.get(s)!, 0.07);
    }
  }
  /** 수비병: 포격이 걷히면 나와 막고, 총공세가 꺾이면 들판으로 나선다 */
  private hold(sim: Sim, dt: number): void {
    const { garrison, rush } = this;
    const calm = this.op || this.phase === 'barrage' || this.phase === 'clear' ? this.lifted : this.entered;
    if (!this.op && calm && this.phaseT > 0 && this.phase !== 'infiltrate' && garrison.count < 4 && !garrison.men.length) garrison.call(WAR.garrison.count, sim.player);
    garrison.step(dt, this.time, sim.player, this.boxes);
    for (const e of garrison.events) {
      if (e.t === 'rocket') this.ambush(e.from, e.target);
      else if (e.t === 'down') this.news.push({ t: 'guarddown', at: e.at, left: e.left });
      else this.news.push(e);
    }
    garrison.events.length = 0;
    if ((this.scuffleT -= dt) > 0) return;
    const { every, reach, odds, hit, foe, foeHit } = WAR.scuffle;
    this.scuffleT = every;
    // 들판의 적은 몸을 내민 수비병도 쏜다
    if (rush.count) {
      const g = garrison.men[Math.floor(this.grit() * garrison.men.length)];
      const c = g && Garrison.open(g) ? rush.herd.nearest(g.x, g.z, RUSH.fire.range, (q) => q.order !== 'guard' && q.order !== 'reserve' && q.mode !== 'leap') : null;
      if (c) this.trade(sim, c, g!, WAR.garrison.trade * (1 + Math.min(1, rush.count / 20)), WAR.garrison.hit);
    }
    // 들판으로 나간 아군은 저마다 가장 가까운 적과 총격을 주고받는다
    for (const g of garrison.men) {
      if (g.hp <= 0 || g.order !== 'sortie' || g.y < DEPTH - 0.1 || this.grit() > WAR.sortie.rate) continue;
      const c = rush.herd.nearest(g.x, g.z, WAR.sortie.reach);
      if (c) this.reply(sim, g, c);
    }
    for (const s of this.raiders) {
      if (!s.alive) continue;
      const g = garrison.herd.nearest(s.x, s.z, reach, (q) => q.y < DEPTH - 0.3 && q.mode !== 'hide');
      if (!g) continue;
      if (this.grit() < odds) {
        g.shotAt = this.time;
        sim.damage(s, hit, this.mates.find((q) => q.s.alive)?.s ?? sim.player, false, 'rifle', g);
      }
      if (this.grit() < foe) garrison.hurt(g, foeHit, this.time);
    }
  }
  /** 들판의 적 c가 아군 g를 쏜다. 연막 너머로는 잘 맞지 않는다. */
  trade(sim: Sim, c: Charger, g: Guard, odds: number, n: number): boolean {
    const from = { x: c.x, y: c.y + Rush.height(c) - 0.35, z: c.z };
    const to = { x: g.x, y: g.y + Garrison.height(g) * 0.75, z: g.z };
    c.shotAt = this.time;
    const on = this.grit() < odds * sim.smoke.aim(from, to) * (g.mind.state === 'cover' ? 0.5 : 1);
    suppress(g.mind, 0.16);
    this.news.push({ t: 'snipe', from, to: on ? to : { ...to, x: to.x + 1 }, hit: false });
    return on && this.garrison.hurt(g, n, this.time);
  }
  /** 들판의 아군 g가 적 c를 쏜다 */
  private reply(sim: Sim, g: Guard, c: Charger): void {
    const from = { x: g.x, y: g.y + Garrison.height(g) - 0.3, z: g.z };
    const to = { x: c.x, y: c.y + 1, z: c.z };
    [g.shotAt, g.yaw] = [this.time, yawTo(c.x - g.x, c.z - g.z)];
    const on = this.grit() < WAR.sortie.odds * sim.smoke.aim(from, to) * (g.mode === 'field' ? 0.6 : 1);
    this.news.push({ t: 'cover', from, to: on ? to : { ...to, x: to.x + 1.2 } });
    if (on) this.rush.hurt(c, WAR.sortie.hit, 'rifle', this.time);
    else suppress(c.mind, 0.14);
    this.rush.noise(g, WAR.loud.shot);
  }
  /** 침투조와 전우도 같은 판단을 쓴다. 몸은 Sim이 움직이고, 여기서는 맡길 자리만 고른다. */
  private ponder(dt: number): void {
    for (const s of this.raiders) this.muse(s, dt, true);
    for (const q of this.mates) this.muse(q.s, dt, false);
    if (this.matesOrder === 'follow' && !this.hiding) for (const { s } of this.mates) {
      if (!s.alive) continue;
      const post = s.brain!.post!;
      if (Math.hypot(post.x - this.me.x, post.z - this.me.z) > 3.5 && dugAt(this.me.x, this.me.z) && this.me.y > -0.5) s.brain!.post = { x: this.me.x, y: 0, z: this.me.z, r: 4 };
    }
  }
  private muse(s: Soldier, dt: number, foe: boolean): void {
    const m = this.minds.get(s);
    if (!m) return;
    if (!s.alive) {
      if (m.state !== 'dead') {
        m.state = 'dead';
        this.folk.drop(s);
      }
      return;
    }
    if (m.state === 'dead') Object.assign(m, { state: 'advance', morale: 1, supp: 0, t: 0 });
    this.folk.put(s);
    const q = this.sense;
    q.shielded = !astray(s.brain!.post!, s);
    if (this.time - s.hurtAt < dt * 1.5) suppress(m, 0.3);
    settle(m, dt, q.shielded);
    if (!this.turns.take(m)) return;
    q.hp = s.hp / 100;
    q.cover = 0.6;
    q.allies = q.firing = q.flank = 0;
    q.seen = !!s.brain!.target && s.brain!.visible;
    q.danger = this.peril(s.x, s.z, !foe);
    this.folk.near(s.x, s.z, 9, (o) => {
      if (o === s || o.team !== s.team) return;
      q.allies++;
      const st = this.minds.get(o)?.state;
      if (st === 'cover' || st === 'suppress') q.firing++;
    });
    enter(m, !foe && this.hiding ? 'retreat' : decide(m, q));
  }
  /** 총공세의 마지막 파도까지 나왔으면 아군이 참호를 나서 되받아친다 */
  private strikeBack(): void {
    if (this.counter || this.phase !== 'clear' || !this.lifted || !this.rush.on || this.rush.wave.no < this.rush.wave.of || this.rush.count > 12) return;
    this.counter = true;
    const n = this.garrison.sortie(WAR.garrison.sortie, clamp(this.me.x, -58, 58), -36);
    this.news.push({ t: 'counter', n });
  }
  /** 적 enemies명과 아군 allies명을 한꺼번에 들판과 참호에 세운다 (성능 실측용) */
  stress(sim: Sim, enemies = 30, allies = 20): { enemies: number; allies: number } {
    if (this.phaseT < 0) this.phaseT = 0;
    if (!this.op && !this.entered) this.open(sim);
    this.disband();
    this.rush.clear();
    this.garrison.clear();
    const inside = Math.min(WAR.foot.count, Math.floor(enemies / 4));
    if (inside) this.storm(sim, inside);
    const n = enemies - this.raiders.length;
    for (let i = 0; i < n; i++) this.rush.spawn(clamp(-58 + ((i + 0.5) / n) * 116, -62, 62), -32 - (i % 5) * 4.5, 'assault');
    this.garrison.call(Math.max(0, allies - this.mates.filter((q) => q.s.alive).length), { x: 999, z: 999 });
    return { enemies: this.crowd.raidersAlive, allies: this.crowd.alliesAlive };
  }
  private *heads(): Generator<Mind> {
    for (const c of this.rush.men) yield c.mind;
    for (const g of this.garrison.men) yield g.mind;
    yield* this.minds.values();
  }
  /** 살아 있는 보병의 수와 이번 프레임에 생각한 수, 역할·상태의 요약 */
  get crowd() {
    return {
      raidersAlive: this.rush.count + this.afoot, alliesAlive: this.garrison.count + this.mates.filter((q) => q.s.alive).length,
      aiThinking: this.turns.thinking, aiTotal: this.turns.total, gridCompared: this.rush.herd.compared + this.garrison.herd.compared + this.folk.compared + this.rush.covers.grid.compared + this.garrison.covers.grid.compared, ai: aiReport(this.heads()),
    };
  }
  /** 병사마다의 한 줄 요약 */
  roster(): { id: string; side: 'ally' | 'enemy'; kind: string; role: string; state: string; order: string; morale: number; suppression: number; hp: number; x: number; z: number; alert: boolean }[] {
    const r1 = (n: number): number => Math.round(n * 10) / 10;
    const row = (id: string, side: 'ally' | 'enemy', kind: string, m: Mind, order: string, b: { hp: number; x: number; z: number }) => ({ id, side, kind, role: m.role, state: m.state, order, morale: Math.round(m.morale * 100) / 100, suppression: Math.round(m.supp * 100) / 100, hp: r1(b.hp), x: r1(b.x), z: r1(b.z), alert: m.alertT > 0 });
    return [
      ...this.rush.men.map((c) => row(`rush-${c.id}`, 'enemy', 'charger', c.mind, c.order, c)),
      ...this.garrison.men.map((g) => row(`guard-${g.id}`, 'ally', 'garrison', g.mind, g.order, g)),
      ...[...this.minds].map(([s, m]) => row(`sim-${s.id}`, s.team as 'ally' | 'enemy', s.team === 'ally' ? 'mate' : 'raider', m, s.team === 'ally' ? this.matesOrder : 'assault', s)),
    ];
  }
  /* ---------- 작전이 쓰는 손 ---------- */
  /** 그 자리에 연막을 깐다 */
  screen(x: number, z: number, r: number, life: number): void {
    this.sim.smoke.add({ x, y: DEPTH, z }, r, life);
  }
  /** 들판의 붙박이 보병을 치운다. 오가는 보초가 그 몫을 한다. */
  thin(): void {
    this.clearFoes('squad');
  }
  raise(s: Solid): void {
    this.walls.push(s);
    this.props.push(s);
  }
  /** 그 자리의 포진지를 잠재운다 */
  silence(at: { x: number; z: number }): void {
    for (const f of this.fpv.foes) if (f.kind === 'battery' && Math.hypot(f.x - at.x, f.z - at.z) < 4) this.batter(f, 999);
  }
  /** 폭약이 터진다 */
  boom(sim: Sim, at: Vec3, r: number, n: number): void {
    this.news.push({ t: 'boom', at });
    this.rush.blast(at, r, n, this.time);
    for (const f of this.fpv.alive) {
      const far = Math.hypot(f.x - at.x, f.z - at.z);
      if (far < r) this.batter(f, n * (1.1 - far / r));
    }
    this.op?.bang(at, r, n);
    this.caught(sim, at, 0.8, 'shell');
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
      this.minds.set(b, makeMind(roleOf(i), this.turns.phase(i)));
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
      // 제압된 이는 더 오래 엎드려 있고, 동료가 쏘아 주면 먼저 뛴다
      const mind = this.minds.get(s)!.state;
      const pace = mind === 'retreat' ? 0.5 : mind === 'suppress' ? 0.8 : mind === 'bound' ? 1.25 : 1;
      b.wait += (astray(s.brain!.post!, s) ? 0.25 : pace) * (foot.post / 4);
      if (b.wait < foot.halt * (0.7 + (s.id % 4) * 0.2)) continue;
      b.wait = 0;
      if (mind === 'retreat') {
        // 크게 다친 이는 한 모퉁이 물러나 숨을 고른다
        s.brain!.post = { ...pathAt(clamp(at - Math.sign(left) * foot.bound, 2, PATH - 2)), y: 0, r: 1.8 };
        s.brain!.repathT = 0;
        continue;
      }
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
    if (this.op && this.done) return this.op.won;
    if (this.op?.why) return this.op.why;
    if (this.op && this.why === 'down') return this.op.kind === 'flank' ? '적 뒤에서 쓰러졌습니다. 보초의 시야를 피해 몸을 낮추세요.' : '쓰러졌습니다. 연막과 구덩이를 따라 움직이세요.';
    return this.done ? '다섯 국면을 모두 막고 참호선을 지켰습니다.' : this.why === 'line' ? '참호선이 무너졌습니다. 돌격은 기관총으로, 전차는 대전차 무기로 막으세요.' : '쓰러졌습니다. 휘슬이 들리면 덮개 밑으로 숨으세요.';
  }
  /** 대피와 기관총, 대전차 무기, 돌격의 지금 모습 */
  private armsReport(p: Vec3) {
    const r1 = (n: number): number => Math.round(n * 10) / 10;
    const roof = ROOFS.find((d) => p.x > d.x0 && p.x < d.x1 && p.z > d.z0 && p.z < d.z1)?.id ?? null;
    const deep = bunkerAt(p);
    const { hmg, at, rush } = this;
    const { i, far } = HeavyGun.nearest(p);
    return {
      roof: { under: this.shelter(p) === 'roof', id: roof }, dugout: { inside: !!deep, id: deep?.id ?? null, depth: r1(Math.max(0, -p.y)) },
      hmg: { mounted: hmg.mounted, post: hmg.post, heat: Math.round(hmg.heat), ammo: hmg.ammo, belts: hmg.belts, reloading: hmg.reloadT > 0, jammed: hmg.jamT > 0, shots: hmg.shots, near: { post: i, dist: r1(far) }, pos: { ...HMG_POSTS[hmg.post ?? i]!, y: STEP_Y } },
      at: { weapon: at.weapon, ammo: { ...at.ammo }, ready: at.ready, reloading: at.reloadT > 0, kills: at.kills, weakHits: at.weakHits, shots: at.shots, pace: at.pace },
      rush: { on: rush.on, lifted: this.lifted, wave: rush.wave.no, waves: rush.wave.of, alive: rush.alive.length, left: rush.left, ...rush.stats },
      errand: this.errand?.to ?? null,
    };
  }
  report(p: Vec3) {
    const r1 = (n: number): number => Math.round(n * 10) / 10;
    const { called, left, cooldown } = this.battery;
    return {
      phase: this.phase, no: this.stageNo, name: WAR_NAME[this.phase], phaseSec: r1(this.phaseT), resting: this.resting, progress: Math.round(this.progress * 100) / 100, line: r1(this.line), why: this.why, status: this.status, wave: this.round, waves: WAR.swarm.waves,
      mates: this.mates.filter((q) => q.s.alive).length,
      shells: this.shells.length, foeShells: this.shells.filter((s) => s.foe).length, craters: this.craters.length,
      strike: { left, cooldown: r1(cooldown), called: called && { x: r1(called.at.x), z: r1(called.at.z), eta: r1(called.t), bearing: Math.round(called.bearing), dist: r1(called.dist) } },
      tactic: this.tactic, stage: this.stage.id, stageNo: this.stage.no, stages: this.stage.of, stageName: this.stage.name, objective: this.objective, score: this.score, counter: this.counter,
      ...this.crowd, mines: { left: this.mines.left, laid: this.mines.mines.filter((q) => q.state === 'placing' || q.state === 'armed').length }, matesOrder: this.matesOrder,
      ...this.op?.report(),
      tanks: this.tanks.map((t) => ({ immobilized: t.foe.hp > 0 && immobilized(t), mobilityKill: t.mobilityKill, trackHp: r1(t.trackHp), smoke: this.time - t.screenAt < WAR.screen.life, smokeLeft: t.screens, escort: this.rush.escorts(t.foe.id), id: t.foe.id, x: r1(t.foe.x), z: r1(t.foe.z), hp: r1(t.foe.hp), breached: t.breached, aiming: !!t.aim, allegiance: 'enemy' as const, turret: Math.round(t.turret * 100) / 100, weakHits: t.weak, stalled: t.stallT > 0 })),
      allyTanks: [{ x: PARKED[0].x, z: PARKED[0].z, hp: r1(Math.max(0, this.tank.hp)), allegiance: 'ally' as const }, ...this.allies.map((a) => ({ x: a.x, z: a.z, hp: r1(a.hp), allegiance: 'ally' as const }))],
      ...this.armsReport(p),
      raiders: this.raiders.map((s) => ({ id: s.id, x: r1(s.x), z: r1(s.z), hp: r1(s.hp), alive: s.alive, dist: r1(gap(s, p)) })), batteries: this.guns, ...this.war,
    };
  }
}
