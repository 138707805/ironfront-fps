import type { Point } from './conquest';
import { windAt } from './drop';
import { angleOf, sub } from './flight';
import { GARAGE, GETAWAY, Getaway, type GetawayEvent } from './getaway';
import { HALO, type Halo, type HaloEvent } from './halo';
import { HALF_X, HALF_Z } from './layout';
import { clamp, dirFromAngles, lerp, smooth, wrapAngle, yawTo, type Rng, type Team, type Vec3 } from './math';
import { PATROLS, SITE, TOWER, TRAIL_LEN, TRAIL_STOPS, trailAt } from './mountmap';
import type { OffZone, ZoneEvent } from './offzone';
import { makeBody } from './physics';
import { PLANT } from './plantmotion';
import { RAID, type Raid, type RaidEvent } from './raid';
import type { HeloFight, HeloGunEvent } from './heloguns';
import type { Mission, Sim } from './sim';
import { blocked, type Land, type Solid, type Solids } from './solids';
import { BOMB } from './stealth';
import { TEL } from './tel';
import { Watch, type Post } from './watch';

/** 고공침투 → 산악 임무 → 퇴출로 이어지는 두 작전의 규칙. 화면은 모른다. */
export const MOUNT = {
  /** 뛰어내리는 높이(땅에서 m)와 착지 지점까지의 수평 거리 */
  alt: [660, 840],
  away: [230, 320],
  /** 낙하산이 펴지기까지(초), 그 전과 뒤의 하강 속도, 줄을 당겼을 때의 하강 속도(m/s) */
  open: 3.2,
  free: 46,
  sink: 14.5,
  brake: 7.5,
  /** 조종 가속도와 공기 저항: 바람 없이 초당 14m쯤 흐른다 */
  pull: 8,
  drag: 0.56,
  gust: 1.7,
  /** 착지 지점의 원(m), 이보다 빠르게 닿으면 다친다(m/s) */
  ring: 10,
  hard: 11,
  /** 산줄기 위로 벗어나면 이 높이에서 상승 기류가 떠받쳐 방향을 다시 잡을 수 있다(m) */
  ridge: 95,
  /** 퇴출: 지점의 반경(m), 제한 시간(초), 헬기 문까지 손이 닿는 거리 */
  lz: 6,
  limit: 180,
  board: 4.6,
  /** 헬기: 다가오고, 떠 있고, 내려앉고, 떠오르고, 안개 속으로 빠지는 데 걸리는 시간(초) */
  inbound: 9,
  hover: 2.4,
  settle: 3,
  lift: 4,
  clearing: 5.5,
  /** 빠지는 길을 다 나는 시간. 결과 카드가 뜰 때까지 화면이 멎지 않는다. */
  way: 9.5,
} as const;
export type MountPhase = 'drop' | 'infil' | 'exfil' | 'done' | 'failed';
export type HeloState = 'none' | 'inbound' | 'hover' | 'landing' | 'ready' | 'lift' | 'away';
export type MountFail = 'down' | 'lockdown' | 'launch' | 'spent' | 'late' | 'crash' | 'shot' | 'downed';
export const FAIL_TEXT: Record<MountFail, string> = { down: '쓰러졌습니다', lockdown: '탄약고가 봉쇄됐습니다', launch: '발사대가 미사일을 쐈습니다', spent: '남은 출격이 없습니다', late: '퇴출 시간이 지나 헬기가 떠났습니다', crash: '낙하산을 펴지 못하고 추락했습니다', shot: '강하 중 대공 사격에 쓰러졌습니다', downed: '퇴출 헬기가 격추됐습니다' };
export type MountEvent =
  | { t: 'canopy' }
  | { t: 'lost' }
  | { t: 'land'; error: number; inside: boolean; speed: number }
  | { t: 'exfil' }
  | { t: 'helo'; state: HeloState }
  | { t: 'radio'; speaker: string; line: string }
  | { t: 'done' }
  | { t: 'fail'; why: MountFail }
  // 기내와 자유 낙하, 강하 구역, 차량 퇴출, 헬기의 엄호 사격
  | { t: 'halo'; e: HaloEvent }
  | { t: 'zone'; e: ZoneEvent }
  | { t: 'car'; e: GetawayEvent }
  | { t: 'cover'; from: Vec3; to: Vec3 }
  // 여러 단계로 늘린 임무와 헬기의 교전
  | { t: 'raid'; e: RaidEvent }
  | { t: 'gun'; e: HeloGunEvent }
  // 탄약고
  | { t: 'planting' }
  | { t: 'planted' }
  | { t: 'blown'; at: Vec3 }
  // 발사대
  | { t: 'found' }
  | { t: 'moving'; on: boolean }
  | { t: 'lock' }
  | { t: 'inbound'; left: number }
  | { t: 'abort'; left: number }
  | { t: 'drop' }
  | { t: 'hit'; at: Vec3 }
  | { t: 'launch'; at: Vec3 };

/** 무전. 매-1은 나, 하늘눈은 위에서 보는 눈, 기장은 데리러 오는 헬기다. */
export const RADIO = {
  jump: ['하늘눈', '매-1, 강하 확인. 계곡에 안개가 깔렸다.'],
  canopy: ['매-1', '낙하산 폈다. 착지 지점으로 간다.'],
  lost: ['하늘눈', '착지 지점에서 벗어났다. 방향을 다시 잡아라.'],
  low: ['하늘눈', '곧 땅이다. 줄을 당겨 속도를 줄여라.'],
  land: ['매-1', '착지. 낙하산을 묻고 이동한다.'],
  wide: ['매-1', '빗나가 내렸다. 걸어서 따라붙겠다.'],
  approach: ['하늘눈', '능선은 훤하고 계곡은 어둡다. 길을 골라라.'],
  alarm: ['하늘눈', '들켰다! 서둘러라.'],
  planted: ['매-1', '폭탄 설치 끝. 물러난다.'],
  blown: ['하늘눈', '탄약고 폭파 확인. 퇴출 지점으로 이동하라.'],
  scout: ['하늘눈', '발사대가 계곡 길을 돈다. 높은 데서 찾아라.'],
  found: ['매-1', '발사대 발견. 레이저로 비춘다.'],
  inbound: ['하늘눈', '항공기 진입. 계속 비춰라.'],
  abort: ['하늘눈', '조준을 놓쳤다. 항공기가 돌아간다.'],
  bombs: ['하늘눈', '투하. 엎드려라.'],
  hit: ['하늘눈', '명중. 퇴출 지점으로 이동하라.'],
  lz: ['기장', '퇴출 지점 도착, 헬기 접근 중.'],
  hover: ['기장', '불빛이 보인다. 내려간다.'],
  ready: ['기장', '내려앉았다. 어서 타라!'],
  board: ['매-1', '탑승했다. 띄워라.'],
  away: ['기장', '안개 속으로 빠진다. 꽉 잡아라.'],
  done: ['하늘눈', '매-1 퇴출 확인. 작전 성공.'],
  down: ['하늘눈', '매-1, 응답하라. 매-1!'],
  lockdown: ['하늘눈', '탄약고가 봉쇄됐다. 작전을 멈춘다.'],
  launch: ['하늘눈', '발사를 막지 못했다. 작전을 멈춘다.'],
  spent: ['하늘눈', '남은 출격이 없다. 작전을 멈춘다.'],
  late: ['기장', '더는 못 기다린다. 이탈한다.'],
  ramp: ['기장', '강하 지점 접근. 램프를 연다.'],
  high: ['하늘눈', '너무 높다! 낙하산이 드러난다.'],
  fault: ['매-1', '주 낙하산 이상! 예비를 편다.'],
  reserved: ['매-1', '예비 낙하산 폈다. 살았다.'],
  zone: ['하늘눈', '구역 이탈! 적 방공망에 걸렸다.'],
  back: ['하늘눈', '구역 복귀 확인. 계속 활공하라.'],
  choose: ['하늘눈', '헬기나 차량, 가까운 쪽으로 가라.'],
  drive: ['매-1', '차에 올랐다. 밟아라!'],
  chase: ['하늘눈', '뒤에 추격 차량. 떼어 내라.'],
  gone: ['하늘눈', '추격을 따돌렸다. 매-1 이탈.'],
  crash: ['하늘눈', '매-1 신호 끊김. 매-1!'],
  shot: ['하늘눈', '매-1 피격! 응답하라!'],
  downed: ['기장', '꼬리를 맞았다! 떨어진다!'],
  // 여러 단계로 늘린 임무
  recon: ['하늘눈', '먼저 훑어라. 적과 표적을 표식하라.'],
  sabotage: ['하늘눈', '표식 확인. 눈과 귀부터 끊어라.'],
  unlocked: ['하늘눈', '자물쇠가 풀렸다. 탄약고로 가라.'],
  early: ['매-1', '발사대 발견. 레이더부터 끊겠다.'],
  skies: ['하늘눈', '하늘이 열렸다. 발사대를 비춰라.'],
  counter: ['하늘눈', '증원이 몰려온다. 버티거나 따돌려라.'],
  broken: ['하늘눈', '추격이 끊겼다. 헬기가 뜬다.'],
  relay: ['매-1', '중계기 침묵. 놈들 무전이 끊겼다.'],
  dark: ['매-1', '발전기 정지. 등불이 꺼졌다.'],
  radar: ['매-1', '방공 레이더 파괴. 하늘이 비었다.'],
  intel: ['매-1', '지도 확보. 증원 길목을 알았다.'],
  aadown: ['매-1', '대공 진지 하나를 껐다.'],
  wave: ['하늘눈', '증원 접근. 엄폐하고 맞아라.'],
  hidden: ['매-1', '흔적을 치웠다.'],
  rollcall: ['하늘눈', '응답 없는 초소로 순찰이 간다.'],
  corpse: ['하늘눈', '시체가 발견됐다! 서둘러라.'],
  scoutup: ['매-1', '정찰 드론을 띄운다.'],
  gunner: ['기장', '땅에서 쏜다! 문의 총을 잡아라!'],
  swept: ['기장', '조용해졌다. 그대로 빠진다.'],
} as const satisfies Record<string, readonly [speaker: string, line: string]>;
export type RadioKey = keyof typeof RADIO;

/** 탐조등이 계곡을 훑는 길: 망루에서 서쪽으로 부채꼴을 그린다 */
export function sweepAt(t: number): Vec3 {
  const a = Math.PI + 0.95 * Math.sin(t * 0.21);
  const r = 26 + 9 * Math.sin(t * 0.13 + 1);
  return { x: TOWER.x + Math.cos(a) * r, y: 0, z: TOWER.z + 8 - Math.sin(a) * r * 0.7 };
}

/** 계곡의 안개 0..1. 낮을수록, 시간이 갈수록 짙다. */
export const mistAt = (y: number, sec: number): number => (1 - smooth(6, 34, y)) * lerp(0.55, 1, smooth(0, 240, sec));

const PAD = SITE.pad;
const hold = (dy: number): Vec3 => ({ x: PAD.x, y: PAD.y + dy, z: PAD.z });
const bend = (a: Vec3, b: Vec3, c: Vec3, k: number): Vec3 => {
  const q = 1 - k;
  const mix = (p: number, m: number, n: number): number => q * q * p + 2 * q * k * m + k * k * n;
  return { x: mix(a.x, b.x, c.x), y: mix(a.y, b.y, c.y), z: mix(a.z, b.z, c.z) };
};
/** 들어오는 길과 빠지는 길: 서쪽 계곡 위로 들고 난다 */
const COME = [{ x: -300, y: 150, z: 6 }, { x: -20, y: 118, z: -10 }, hold(15)] as const;
const GO = [hold(20), { x: 52, y: 82, z: -74 }, { x: -230, y: 150, z: 14 }] as const;
export interface HeloPose extends Vec3 {
  yaw: number;
  pitch: number;
  bank: number;
}
/** 헬기의 자리. 기수가 -z고, 왼쪽 문이 퇴출 지점을 본다. */
export function heloAt(state: HeloState, t: number): HeloPose {
  if (state === 'inbound' || state === 'away') {
    const come = state === 'inbound';
    const k = come ? 1 - (1 - clamp(t / MOUNT.inbound, 0, 1)) ** 1.7 : clamp(t / MOUNT.way, 0, 1) ** 1.5;
    const [a, b, c] = come ? COME : GO;
    const [p, n] = [bend(a, b, c, k), bend(a, b, c, Math.min(1, k + 0.02))];
    const turn = come ? smooth(0.8, 1, k) : 1 - smooth(0, 0.3, k);
    const dir = k < 0.98 ? yawTo(n.x - p.x, n.z - p.z) : come ? -Math.PI / 2 : Math.PI / 2;
    return { ...p, yaw: wrapAngle(dir * (1 - turn)), pitch: come ? 0.16 * smooth(0.5, 0.9, k) * (1 - turn) : -0.2 * (1 - turn), bank: come ? 0 : 0.3 * smooth(0.05, 0.3, k) * smooth(0.8, 0.4, k) };
  }
  const y = state === 'hover' ? 15 : state === 'landing' ? 15 * (1 - smooth(0, MOUNT.settle, t)) : state === 'lift' ? 20 * smooth(0, MOUNT.lift, t) : 0;
  return { ...hold(y), yaw: 0, pitch: 0, bank: state === 'hover' ? Math.sin(t * 2) * 0.02 : 0 };
}
/** 헬기 문의 사수가 닿는 거리(m)와 쏘는 간격(초), 한 발의 피해 */
export const COVER = { range: 72, gap: 0.55, damage: 34 } as const;
/** 헬기에 오르는 문 앞 */
export const DOOR = { x: PAD.x - 1.9, z: PAD.z } as const;

/** 하늘에서 내려와, 걸어서 임무를 마치고, 헬기로 빠져나간다. 가운데 임무만 아래 두 작전이 채운다. */
export abstract class MountainOp implements Mission {
  phase: MountPhase = 'drop';
  time = 0;
  /** 이 단계에 들어온 뒤의 시간 */
  t = 0;
  why: MountFail | null = null;
  events: MountEvent[] = [];
  readonly radio: { speaker: string; line: string }[] = [];
  /** 하늘에서의 자리와 속도 */
  x = 0;
  y = 0;
  z = 0;
  vx = 0;
  vy = 0;
  vz = 0;
  canopy = 0;
  braking = false;
  /** 산줄기 위로 벗어나 상승 기류를 타는 중인지 */
  lost = false;
  /** 착지 오차(m)와 원 안인지. 내리기 전에는 -1. */
  error = -1;
  inside = false;
  /** 퇴출까지 남은 시간(초) */
  left: number = MOUNT.limit;
  helo: HeloState = 'none';
  heloT = 0;
  aboard = false;
  /** E를 누르고 있는지 */
  holding = false;
  readonly watch: Watch;
  /** 망루의 탐조등이 비추는 자리. 등불처럼 나를 드러낸다. */
  readonly spot: Vec3 = { ...sweepAt(0) };
  protected readonly solid: Solid = { x0: PAD.x - 1.3, x1: PAD.x + 1.3, y0: PAD.y, y1: PAD.y + 2.6, z0: PAD.z - 3.2, z1: PAD.z + 3, mat: 'metal' };
  private pull = { x: 0, z: 0 };
  private readonly wind0: number;
  private warned = false;
  private ready = false;
  /** 기내 출발과 손으로 하는 산개, 강하 구역의 사격, 차량 퇴출. 작전이 켰을 때만 있다(rig). */
  halo: Halo | null = null;
  zone: OffZone | null = null;
  wheels: Getaway | null = null;
  /** 여러 단계로 늘린 임무와 전술 도구, 헬기의 교전. 켜지 않으면 원래의 짧은 작전이다(brief). */
  raid: Raid | null = null;
  /** 뒤쫓는 차를 겨누는 눈. 방아쇠를 놓았으면 null. */
  aim: { eye: Vec3; yaw: number; pitch: number } | null = null;
  private coverT = 0;

  constructor(readonly land: Land, routes: readonly Post[], lamps: readonly Vec3[], rng: Rng) {
    this.watch = new Watch(routes, [...lamps, this.spot]);
    this.wind0 = rng() * Math.PI * 2;
    const [a, d] = [rng() * Math.PI * 2, lerp(...MOUNT.away, rng())];
    this.x = SITE.drop.x + Math.cos(a) * d;
    this.z = SITE.drop.z + Math.sin(a) * d;
    this.y = land.height(this.x, this.z) + lerp(...MOUNT.alt, rng());
    this.vx = -Math.sin(a) * 22;
    this.vz = Math.cos(a) * 22;
    this.vy = -4;
    this.say('jump');
  }
  /** 수송기 안에서 시작한다. 초록 불이 켜질 때 원래 뛰어내리던 하늘에 닿도록 뒤에서 날아온다. */
  rig(halo: Halo, zone: OffZone, wheels: Getaway): void {
    Object.assign(this, { halo, zone, wheels });
    const v = Math.hypot(this.vx, this.vz) || 1;
    [this.vx, this.vz, this.vy] = [(this.vx / v) * HALO.speed, (this.vz / v) * HALO.speed, 0];
    this.x -= this.vx * HALO.green;
    this.z -= this.vz * HALO.green;
    // 능선 위를 지나도 높이를 잃지 않게 기체의 높이는 뛰어내릴 자리에서 정한 그대로 둔다
    this.radio.length = this.events.length = 0;
  }
  /** 여러 단계의 복합 임무로 늘린다. setup 다음에 부른다. */
  brief(raid: Raid, sim: Sim): void {
    this.raid = raid;
    sim.solids.push(...raid.solids());
  }
  /** 발전기가 멎었다: 탐조등과 등불이 꺼져 어둠이 나를 가린다 */
  douse(): void {
    (this.watch.lamps as Vec3[]).length = 0;
  }
  /** 탐조등이 아직 도는지 */
  get lit(): boolean {
    return this.watch.lamps.length > 0;
  }
  get cabin(): boolean {
    return this.halo?.phase === 'cabin';
  }
  /** 차를 타고 빠지는 중인지 */
  get riding(): boolean {
    return !!this.wheels?.on;
  }
  /** 수송기에 실려 있으면 낙하산을 편 채 그 자리로 건너뛴다 (자동 검증용) */
  hang(): void {
    this.halo?.hang();
    this.canopy = 1;
    this.vy = -MOUNT.sink;
  }
  /** 하늘이나 차에서 쓰러졌는지. 보병 전장의 심판이 보지 못한다. */
  get fallen(): boolean {
    return this.phase === 'failed' && (this.why === 'crash' || this.why === 'shot' || this.aboard);
  }
  /** 걸어서 하는 임무 */
  protected abstract work(sim: Sim, dt: number): void;
  /** 임무 중에 갈 곳 */
  protected abstract readonly target: Vec3;
  abstract readonly opening: RadioKey;

  get over(): boolean {
    return this.phase === 'done' || this.phase === 'failed';
  }
  /** 보병의 규칙을 세워 두는 동안: 하늘에 있거나 헬기에 탔을 때 */
  get aloft(): boolean {
    return this.phase === 'drop' || this.aboard;
  }
  /** 땅에서 잰 높이. 걸을 때는 0이다. */
  get alt(): number {
    if (this.phase === 'drop') return Math.max(0, this.y - this.land.height(this.x, this.z));
    if (!this.aboard || this.riding) return 0;
    const p = this.bird;
    return Math.max(0, p.y - this.land.height(p.x, p.z));
  }
  get descent(): number {
    return this.phase === 'drop' ? Math.max(0, -this.vy) : 0;
  }
  get wind(): { x: number; z: number } {
    const w = windAt(Math.min(200, this.alt * 0.4), this.wind0 + this.alt * 0.002);
    return { x: w.x * MOUNT.gust, z: w.z * MOUNT.gust };
  }
  /** 지금 향할 지점: 하늘에서는 착지 지점, 땅에서는 퇴출 지점 */
  get lz(): Vec3 {
    return this.phase === 'drop' ? SITE.drop : SITE.lz;
  }
  /** 이대로 내려가면 닿을 자리 */
  get mark(): { x: number; z: number } {
    const T = this.vy < -1 ? this.alt / -this.vy : 0;
    return { x: this.x + this.vx * T, z: this.z + this.vz * T };
  }
  get goal(): Vec3 {
    return this.phase === 'infil' ? this.target : this.phase === 'exfil' && this.helo === 'ready' ? { ...DOOR, y: PAD.y } : this.lz;
  }
  get bird(): HeloPose {
    if (this.raid?.fight) return this.raid.fight.pose(this.helo === 'lift' ? this.heloT : null);
    return heloAt(this.helo, this.heloT);
  }
  lzDist(p: { x: number; z: number }): number {
    return Math.hypot(this.lz.x - p.x, this.lz.z - p.z);
  }
  say(key: RadioKey): void {
    const [speaker, line] = RADIO[key];
    this.radio.push({ speaker, line });
    this.events.push({ t: 'radio', speaker, line });
  }

  live(points: readonly Point[]): readonly Point[] {
    return points.slice(0, 1);
  }
  judge(sim: Sim): Team | null {
    if (this.phase === 'failed' || !sim.player.alive) return 'enemy';
    // 이기는 것은 헬기가 빠져나간 뒤라 보병의 심판이 볼 일이 없다
    return null;
  }
  /** 보초를 세우고 나를 착지 지점에 둔다. 하늘에 있는 동안 보병 전장은 멈춰 있다. */
  setup(sim: Sim): void {
    if (this.ready) return;
    this.ready = true;
    this.watch.setup(sim);
    Object.assign(sim.player, makeBody(SITE.drop.x, this.land.height(SITE.drop.x, SITE.drop.z), SITE.drop.z), { yaw: -Math.PI / 2, pitch: 0 });
    this.tread();
  }
  /** 보초의 발을 비탈에 붙인다 */
  private tread(): void {
    for (const { who } of this.watch.guards) who.y = this.land.height(who.x, who.z);
  }

  /* ---------- 하늘 ---------- */
  /** 조종 줄을 당긴다. 월드 좌표의 방향이고 크기는 0..1. */
  steer(x: number, z: number, brake = false): void {
    const l = Math.max(1, Math.hypot(x, z));
    this.pull = { x: x / l, z: z / l };
    this.braking = brake;
  }
  /** 하늘에 있는 동안의 한 걸음: 강하이거나, 헬기의 이륙이거나 */
  fly(sim: Sim, dt: number): void {
    const n = Math.max(1, Math.ceil(dt * 30));
    for (let i = 0; i < n && this.aloft; i++) {
      if (!this.over) this.time += dt / n;
      this.t += dt / n;
      if (this.riding) this.flee(sim, dt / n);
      else if (this.aboard) this.ride(sim, dt / n);
      else if (this.cabin) this.cruise(dt / n);
      else this.fall(sim, dt / n);
    }
  }
  /** 수송기에 실려 난다. 맞은 뒤에는 기체와 함께 처진다. */
  private cruise(dt: number): void {
    const h = this.halo!;
    this.y += h.crisis.lost;
    h.step(dt, this.alt);
    this.y -= h.crisis.lost;
    this.x += this.vx * dt;
    this.z += this.vz * dt;
    this.tell();
  }
  /** 기내와 낙하산의 일을 밖으로 알린다 */
  private tell(): void {
    for (const e of this.halo!.events.splice(0)) {
      this.events.push({ t: 'halo', e });
      if (e.t === 'jump') {
        this.t = 0;
        this.vy = -4;
      }
      if (e.t === 'jump' || e.t === 'ramp' || e.t === 'canopy' || e.t === 'fault' || e.t === 'reserved') this.say(e.t);
      if (e.t === 'early') this.say('high');
    }
  }
  /** 뛰고, 펴고, 예비를 편다 */
  leap(force = false): boolean {
    const ok = this.phase === 'drop' && !!this.halo?.jump(force);
    if (ok) this.tell();
    return ok;
  }
  deploy(): boolean {
    const ok = this.phase === 'drop' && !!this.halo?.open(this.alt);
    if (ok) this.tell();
    return ok;
  }
  reserve(): boolean {
    const ok = this.phase === 'drop' && !!this.halo?.pull();
    if (ok) this.tell();
    return ok;
  }
  /** 하늘과 차에서 맞는다 */
  private wound(sim: Sim, n: number, why: MountFail): void {
    const p = sim.player;
    p.hp = Math.max(0, p.hp - n);
    if (p.hp <= 0) this.fail(why);
  }
  /** 구역을 벗어났거나 너무 높이 폈으면 대공포와 저격이 노린다 */
  private hunted(sim: Sim, dt: number): void {
    const h = this.halo!;
    const exposed = h.canopy > 0.5 && h.pulledAt > HALO.early && this.alt > HALO.band[1];
    for (const e of this.zone!.step(dt, this, this.alt, exposed)) {
      this.events.push({ t: 'zone', e });
      if (e.t === 'out') this.say('zone');
      else if (e.t === 'back') this.say('back');
      else if (e.hit) this.wound(sim, e.damage, 'shot');
    }
  }
  private fall(sim: Sim, dt: number): void {
    const h = this.halo;
    if (h) {
      h.step(dt, this.alt);
      this.tell();
      this.hunted(sim, dt);
      if (this.over) return;
    }
    const was = this.canopy;
    this.canopy = h ? h.canopy : smooth(MOUNT.open, MOUNT.open + 1.1, this.t);
    if (!h && !was && this.canopy) {
      this.events.push({ t: 'canopy' });
      this.say('canopy');
    }
    const [k, wind, alt] = [this.canopy, this.wind, this.alt];
    let { x, z } = this.pull;
    const out = Math.abs(this.x) > HALF_X - 6 || Math.abs(this.z) > HALF_Z - 5;
    // 접힌 낙하산은 기류를 타지 못한다
    const up = (out ? 1 - smooth(MOUNT.ridge * 0.45, MOUNT.ridge, alt) : 0) * (h ? k : 1);
    if (up > 0 && !this.lost) {
      this.events.push({ t: 'lost' });
      this.say('lost');
    }
    this.lost = up > 0;
    if (this.lost) {
      // 기류가 떠받치는 동안 착지 지점 쪽으로 조금씩 밀린다
      const d = this.lzDist(this) || 1;
      x += ((SITE.drop.x - this.x) / d) * 0.6 * up;
      z += ((SITE.drop.z - this.z) / d) * 0.6 * up;
    }
    const thick = h ? lerp(HALO.slip, MOUNT.drag, k) : MOUNT.drag * (0.2 + 0.8 * k);
    // 자유 낙하에서는 몸을 기울여 흐르고, 찢긴 천에 매달리면 거의 듣지 않는다
    const grip = h ? lerp(HALO.track * (1 - 0.8 * h.wild), MOUNT.pull, k) : MOUNT.pull * k;
    this.vx += (x * grip - thick * (this.vx - wind.x * k)) * dt;
    this.vz += (z * grip - thick * (this.vz - wind.z * k)) * dt;
    const sink = this.braking ? MOUNT.brake : MOUNT.sink;
    const want = -(h ? h.sink(MOUNT.free, sink) : lerp(MOUNT.free, sink, k)) * (1 - up) + 5 * up;
    this.vy += (want - this.vy) * Math.min(1, dt * (k ? 2.2 : 0.8));
    this.x += this.vx * dt;
    this.y += this.vy * dt;
    this.z += this.vz * dt;
    if (!this.warned && this.alt < 90 && !out) {
      this.warned = true;
      this.say('low');
    }
    if (this.y <= this.land.height(this.x, this.z)) this.touch(sim);
  }
  /** 땅에 닿는다. 벼랑에 걸리면 가장 가까운 길로 미끄러져 선다. */
  touch(sim: Sim): void {
    if (this.phase !== 'drop') return;
    const speed = Math.max(0, -this.vy);
    if (this.halo && speed > HALO.fatal) {
      this.y = this.land.height(this.x, this.z);
      this.error = this.lzDist(this);
      return this.wound(sim, Infinity, 'crash');
    }
    this.halo?.land();
    const [x, z] = [clamp(this.x, 4 - HALF_X, HALF_X - 4), clamp(this.z, 4 - HALF_Z, HALF_Z - 4)];
    this.error = Math.hypot(SITE.drop.x - this.x, SITE.drop.z - this.z);
    this.inside = this.error <= MOUNT.ring;
    const at = sim.nav.nodes[sim.nav.nearest({ x, y: this.land.height(x, z), z })]!;
    [this.x, this.y, this.z, this.canopy] = [at.x, at.y, at.z, 0];
    this.pass('infil');
    const { hp } = sim.player;
    Object.assign(sim.player, makeBody(at.x, at.y, at.z), { yaw: yawTo(this.target.x - at.x, this.target.z - at.z), pitch: 0, hp: Math.max(Math.min(40, hp), hp - Math.max(0, speed - MOUNT.hard) * 4) });
    this.events.push({ t: 'land', error: this.error, inside: this.inside, speed });
    this.say(this.inside ? 'land' : 'wide');
    this.say(this.opening);
    this.raid?.landed(this);
    this.relay();
  }
  /** 늘어난 임무의 일을 밖으로 알린다 */
  private relay(): void {
    for (const e of this.raid?.events.splice(0) ?? []) this.events.push({ t: 'raid', e });
  }
  protected pass(to: MountPhase): void {
    this.phase = to;
    this.t = 0;
  }

  /* ---------- 땅 ---------- */
  step(sim: Sim, dt: number): void {
    this.setup(sim);
    if (this.aloft || this.over) return;
    this.time += dt;
    this.t += dt;
    Object.assign(this.spot, sweepAt(this.time));
    const { alarm } = this.watch;
    this.watch.step(sim, dt);
    if (!this.watch.alarm) this.tread();
    else if (!alarm && this.phase === 'infil') this.say('alarm');
    if (!sim.player.alive) return this.fail('down');
    this.raid?.step(this, sim, dt);
    if (this.phase === 'infil') this.work(sim, dt);
    else this.leave(sim, dt);
    this.relay();
  }
  /** 목표를 이루었다. 퇴출 지점이 열린다. */
  protected clear(): void {
    this.pass('exfil');
    this.left = MOUNT.limit;
    this.events.push({ t: 'exfil' });
    this.raid?.struckMain(this);
    if (!this.wheels) return;
    this.halo?.exfil();
    if (!this.raid) this.say('choose');
  }
  private leave(sim: Sim, dt: number): void {
    if ((this.left -= dt) <= 0) return this.fail('late');
    if (this.helo === 'none') {
      if (this.lzDist(sim.player) <= MOUNT.lz && (!this.raid || this.raid.clear)) this.call();
      return;
    }
    this.heloT += dt;
    if (this.wheels && this.helo !== 'inbound') this.cover(sim, dt);
    if (this.helo === 'inbound' && this.heloT >= MOUNT.inbound) this.turn('hover', 'hover');
    else if (this.helo === 'hover' && this.heloT >= MOUNT.hover) this.turn('landing');
    else if (this.helo === 'landing' && this.heloT >= MOUNT.settle) {
      sim.solids.push(this.solid);
      this.turn('ready', 'ready');
    }
  }
  /** 떠 있거나 앉은 헬기의 문 사수가 몰려오는 보초를 막는다 */
  private cover(sim: Sim, dt: number): void {
    if ((this.coverT -= dt) > 0) return;
    this.coverT = COVER.gap;
    const p = this.bird;
    const from = { x: p.x - 1.4, y: p.y + 1.9, z: p.z };
    const foe = this.watch.guards.map((g) => g.who).filter((w) => w.alive && this.watch.alarm && Math.hypot(w.x - from.x, w.z - from.z) < COVER.range)
      .sort((a, b) => Math.hypot(a.x - from.x, a.z - from.z) - Math.hypot(b.x - from.x, b.z - from.z)).find((w) => !blocked(from, { x: w.x, y: w.y + 1.2, z: w.z }, sim.solids));
    if (!foe) return;
    const to = { x: foe.x, y: foe.y + 1.1, z: foe.z };
    this.events.push({ t: 'cover', from, to });
    sim.damage(foe, COVER.damage, sim.soldiers.find((s) => s.team === 'ally' && s !== sim.player) ?? sim.player, false, 'rifle', from);
  }
  private turn(to: HeloState, key?: RadioKey): void {
    this.helo = to;
    this.heloT = 0;
    this.events.push({ t: 'helo', state: to });
    if (key) this.say(key);
  }
  /** 헬기를 부른다. 퇴출 지점에 들어서면 저절로 온다. */
  call(): boolean {
    if (this.phase !== 'exfil' || this.helo !== 'none') return false;
    this.turn('inbound', 'lz');
    return true;
  }
  /** 기다리는 차에 오를 수 있는지 */
  canDrive(sim: Sim): boolean {
    const p = sim.player;
    return !!this.wheels && !this.aboard && this.phase === 'exfil' && (!this.raid || this.raid.clear) && p.alive && Math.hypot(GARAGE.x - p.x, GARAGE.z - p.z) < GETAWAY.reach;
  }
  canBoard(sim: Sim): boolean {
    const p = sim.player;
    return this.canDrive(sim) || (this.phase === 'exfil' && this.helo === 'ready' && p.alive && Math.hypot(DOOR.x - p.x, DOOR.z - p.z) < MOUNT.board);
  }
  board(sim: Sim): boolean {
    if (!this.canBoard(sim)) return false;
    const car = this.canDrive(sim);
    this.aboard = true;
    if (car) {
      this.helo = 'none';
      this.t = 0;
      this.wheels!.start();
      this.say('drive');
      return true;
    }
    this.turn('lift', 'board');
    if (this.raid?.embark()) this.say('gunner');
    return true;
  }
  /** 뒷자리에서 뒤쫓는 차를 떼어 내며 길 끝까지 달린다 */
  private flee(sim: Sim, dt: number): void {
    const w = this.wheels!;
    w.step(dt, this.over ? null : this.aim);
    for (const e of w.events.splice(0)) {
      if (this.over) return;
      this.events.push({ t: 'car', e });
      if (e.t === 'chase' && !e.id) this.say('chase');
      if (e.t === 'theirs' && e.hit) this.wound(sim, e.damage, 'down');
    }
    if (w.done && !this.over) {
      this.say('gone');
      this.finish();
    }
  }
  private ride(sim: Sim, dt: number): void {
    this.heloT += dt;
    const f = this.raid?.fight;
    if (f && this.helo === 'away') f.fly(dt);
    if (this.over) return;
    if (this.helo === 'lift' && this.heloT >= MOUNT.lift) this.turn('away', 'away');
    else if (this.helo === 'away' && (f ? f.gone : this.heloT >= MOUNT.clearing)) this.finish();
    if (f && !this.over) this.battle(sim, f, dt);
  }
  /** 땅의 저항과 문의 총. 기체가 버티지 못하거나 내가 쓰러지면 끝이다. */
  private battle(sim: Sim, f: HeloFight, dt: number): void {
    this.raid!.thermal.step(dt);
    const p = this.bird;
    f.step(dt, { x: p.x, y: p.y + 1.5, z: p.z }, this.aim, sim.solids);
    this.report(sim, f);
  }
  /** 헬기의 교전에서 벌어진 일을 밖으로 알리고 피해를 매긴다 */
  report(sim: Sim, f: HeloFight): void {
    for (const e of f.events.splice(0)) {
      this.events.push({ t: 'gun', e });
      if (e.t === 'clear') this.say('swept');
      if (e.t === 'theirs' && e.body && !this.over) this.wound(sim, e.body, 'down');
    }
    if (f.hp <= 0) this.fail('downed');
  }
  finish(): void {
    if (this.over) return;
    this.pass('done');
    this.say('done');
    this.events.push({ t: 'done' });
  }
  fail(why: MountFail): void {
    if (this.over) return;
    this.pass('failed');
    this.why = why;
    this.say(why);
    this.events.push({ t: 'fail', why });
  }
  /** 놓아 두고 아직 터뜨리지 않은 폭약이 있는지 */
  get primed(): boolean {
    return !!this.raid?.charge;
  }
  /** 주표적에 놓은 폭탄을 터뜨린다. 폭탄이 없는 작전은 늘 false. */
  detonate(_sim: Sim): boolean {
    return false;
  }
  /** E를 한 번 누름 */
  use(sim: Sim): boolean {
    return !this.over && !this.aloft && (this.board(sim) || this.watch.takedown(sim) || !!this.raid?.blow(this, sim));
  }
}

/** 산속 탄약고에 폭탄을 심고, 터뜨리고, 헬기로 빠져나온다 */
export class MountainStealth extends MountainOp {
  readonly opening = 'approach';
  stage: 'infil' | 'armed' = 'infil';
  /** 설치 0..1. 손을 떼면 조금씩 풀린다. */
  plant = 0;
  fuse: number = BOMB.fuse;
  lockdown: number = BOMB.lockdown;
  readonly at: Vec3 = { x: SITE.depot.x + 3.6, y: SITE.depot.y, z: SITE.depot.z };

  constructor(land: Land, lamps: readonly Vec3[], rng: Rng) {
    super(land, PATROLS.depot, lamps, rng);
  }
  protected get target(): Vec3 {
    return this.at;
  }
  away(p: { x: number; z: number }): number {
    return Math.hypot(this.at.x - p.x, this.at.z - p.z);
  }
  canPlant(sim: Sim): boolean {
    return this.phase === 'infil' && this.stage === 'infil' && (!this.raid || this.raid.open) && sim.player.alive && this.away(sim.player) < BOMB.reach;
  }
  canBlow(sim: Sim): boolean {
    const d = this.away(sim.player);
    return this.phase === 'infil' && this.stage === 'armed' && d >= BOMB.safe && (!this.raid || this.raid.c4.reaches(d));
  }
  override brief(raid: Raid, sim: Sim): void {
    super.brief(raid, sim);
    this.lockdown += RAID.lockdown;
  }
  override get primed(): boolean {
    return super.primed || (this.phase === 'infil' && this.stage === 'armed');
  }
  override use(sim: Sim): boolean {
    return super.use(sim) || this.detonate(sim);
  }
  override detonate(sim: Sim): boolean {
    if (!this.canBlow(sim)) return false;
    this.blow(sim);
    return true;
  }
  protected work(sim: Sim, dt: number): void {
    const { raid } = this;
    if (this.stage === 'armed') {
      if (raid?.c4.mode !== 'remote' && (this.fuse -= dt) <= 0) this.blow(sim);
      return;
    }
    // 맞으면 손을 놓치고 놓던 일이 되돌아간다
    if (raid?.struck) this.plant = Math.max(0, this.plant - PLANT.back);
    const on = this.holding && this.canPlant(sim) && !raid?.stun;
    if (on && !this.plant) this.events.push({ t: 'planting' });
    this.plant = clamp(this.plant + (on ? dt / BOMB.plant : -dt / 3), 0, 1);
    if (this.plant >= 1) this.arm();
    // 중계기가 끊겼으면 봉쇄 명령이 닿지 않는다
    else if (this.watch.alarm && !raid?.site('relay')?.done && (this.lockdown -= dt) <= 0) this.fail('lockdown');
  }
  arm(): void {
    this.plant = 1;
    this.stage = 'armed';
    if (this.raid) this.fuse = this.raid.c4.delay;
    this.events.push({ t: 'planted' });
    this.say('planted');
  }
  /** 터진다. 가까이 있으면 휘말린다. */
  blow(sim: Sim): void {
    this.events.push({ t: 'blown', at: { ...this.at, y: this.at.y + 1 } });
    this.clear();
    this.say('blown');
    this.watch.sound(sim);
    const d = this.away(sim.player);
    if (d < BOMB.blast) sim.damage(sim.player, 140 * (1 - d / BOMB.blast) + 20, sim.player, false, 'grenade', this.at);
  }
}

export type TelStage = 'search' | 'mark' | 'inbound' | 'bomb' | 'clear';
/** 계곡 길을 도는 이동식 발사대를 찾아 레이저로 비추고, 항공기를 불러 부순 뒤 헬기로 빠져나온다 */
export class MountainTel extends MountainOp {
  readonly opening = 'scout';
  stage: TelStage = 'search';
  /** 발사대가 길을 따라 온 거리(착지한 곳에서 먼 숨는 자리부터), 달리는 중인지, 남은 대기 시간 */
  run: number = TRAIL_STOPS[1]!;
  moving = false;
  /** 차체가 지금 향한 쪽(라디안). 길의 접선을 최대 TEL.turn 빠르기로 따라간다 */
  heading = 0;
  /** 바퀴가 굴러간 거리(m) */
  traveled = 0;
  hideT: number = TEL.hide;
  private stop = 1;
  /** 레이저 0..1, 지금 비추고 있는지 */
  lock = 0;
  lasing = false;
  /** 레이저를 켰는지. E는 시설에 손댈 때도 누르므로 holding과 따로 센다: 하늘이 열렸고 손이 시설에 가 있지 않을 때만 켜진다. */
  beam = false;
  sorties: number = TEL.sorties;
  /** 항공기가 오기까지 남은 시간 */
  eta = 0;
  countdown: number = TEL.launch;
  destroyed = false;
  private spotT = 0;
  private readonly hull: Solid = { x0: 0, y0: 0, z0: 0, x1: 0, y1: 0, z1: 0, mat: 'metal' };

  constructor(land: Land, lamps: readonly Vec3[], rng: Rng) {
    super(land, PATROLS.trail, lamps, rng);
    this.place();
    this.heading = this.yaw;
  }
  protected get target(): Vec3 {
    return this.at;
  }
  get at(): Vec3 {
    const { x, z } = trailAt(this.run);
    return { x, y: this.land.height(x, z) + 1.7, z };
  }
  get yaw(): number {
    const { dx, dz } = trailAt(this.run);
    return Math.atan2(-dx, -dz);
  }
  /** 발사관이 선 정도 0..1 */
  get erect(): number {
    return clamp(1 - this.countdown / TEL.erect, 0, 1);
  }
  override setup(sim: Sim): void {
    if (!sim.solids.includes(this.hull)) sim.solids.push(this.hull);
    super.setup(sim);
  }
  private place(): void {
    const { x, z, dx } = trailAt(this.run);
    // 축에 맞춘 상자라 비스듬할 때는 조금 넉넉하다
    const [w, l] = Math.abs(dx) > 0.7 ? [4.6, 1.8] : [1.8, 4.6];
    const y = this.land.height(x, z);
    Object.assign(this.hull, { x0: x - w, x1: x + w, z0: z - l, z1: z + l, y0: y - 1, y1: y + 3.2 });
  }
  /** 눈에서 발사대까지 트였는지. 발사대 자신은 빼고 본다. */
  open(sim: Sim): boolean {
    const others: Solids = Object.assign(sim.solids.filter((s) => s !== this.hull), { land: this.land });
    return !blocked(sim.eye(sim.player), this.at, others);
  }
  /** 조준선이 발사대를 비껴간 거리(m). 뒤쪽이면 Infinity. */
  off(sim: Sim): number {
    const p = sim.player;
    const to = sub(this.at, sim.eye(p));
    const a = angleOf(to, dirFromAngles(p.yaw, p.pitch));
    return a > 1.2 ? Infinity : Math.hypot(to.x, to.y, to.z) * Math.sin(a);
  }
  dist(sim: Sim): number {
    return Math.hypot(this.at.x - sim.player.x, this.at.z - sim.player.z);
  }

  override brief(raid: Raid, sim: Sim): void {
    super.brief(raid, sim);
    this.countdown += RAID.launch;
  }
  protected work(sim: Sim, dt: number): void {
    this.drive(dt);
    if (this.stage !== 'bomb' && (this.countdown -= dt) <= 0) {
      this.events.push({ t: 'launch', at: this.at });
      return this.fail('launch');
    }
    if (this.stage === 'search') this.search(sim, dt);
    if (this.stage === 'mark' || this.stage === 'inbound') this.lase(sim, dt);
    else this.beam = this.lasing = false;
    if (this.stage === 'inbound' && (this.eta -= dt) <= 0) {
      this.stage = 'bomb';
      this.eta = TEL.drop;
      this.events.push({ t: 'drop' });
      this.say('bombs');
    } else if (this.stage === 'bomb' && (this.eta -= dt) <= 0) this.strike();
  }
  private drive(dt: number): void {
    // 차체는 길의 방향을 최대 TEL.turn 빠르기로 따라 돈다. 멈춰 있을 때도 길에 정면을 맞춰 안정된다
    const diff = wrapAngle(this.yaw - this.heading);
    const most = TEL.turn * dt;
    this.heading = wrapAngle(this.heading + clamp(diff, -most, most));
    // 발사관을 세우면 더 움직이지 않는다. 폭탄이 떨어지는 동안에도 선다.
    if (this.erect > 0 || this.stage === 'bomb') return void (this.moving = false);
    if (!this.moving) {
      if ((this.hideT -= dt) > 0) return;
      this.moving = true;
      this.stop = (this.stop + 1) % TRAIL_STOPS.length;
      this.events.push({ t: 'moving', on: true });
    }
    const left = (((TRAIL_STOPS[this.stop]! - this.run) % TRAIL_LEN) + TRAIL_LEN) % TRAIL_LEN;
    const step = TEL.speed * Math.min(1, 0.35 + left / 10) * dt;
    this.run += Math.min(step, left);
    this.traveled += Math.min(step, left);
    this.place();
    if (left > step) return;
    this.moving = false;
    this.hideT = TEL.hide;
    this.events.push({ t: 'moving', on: false });
  }
  private search(sim: Sim, dt: number): void {
    const p = sim.player;
    const seen = this.dist(sim) < TEL.see && angleOf(sub(this.at, sim.eye(p)), dirFromAngles(p.yaw, p.pitch)) < TEL.glance && this.open(sim);
    this.spotT = seen ? this.spotT + dt : 0;
    if (this.spotT >= TEL.spot) this.find();
  }
  find(): void {
    this.stage = 'mark';
    this.events.push({ t: 'found' });
    this.say(this.raid && !this.raid.open ? 'early' : 'found');
  }
  private lase(sim: Sim, dt: number): void {
    // 레이더가 살아 있으면 항공기를 부를 수 없어 비춰도 소용이 없다
    this.beam = this.holding && (!this.raid || (this.raid.open && !this.raid.reach(sim.player)));
    this.lasing = this.beam && this.dist(sim) < TEL.range && this.off(sim) < TEL.aim && this.open(sim);
    this.lock = clamp(this.lock + (this.lasing ? dt / TEL.lock : -dt * TEL.slip), 0, 1);
    if (this.stage === 'mark') {
      if (this.lock < 1) return;
      this.stage = 'inbound';
      this.sorties--;
      this.eta = TEL.inbound;
      this.events.push({ t: 'lock' }, { t: 'inbound', left: this.sorties });
      this.say('inbound');
    } else if (this.lock <= 0) {
      this.events.push({ t: 'abort', left: this.sorties });
      if (!this.sorties) return this.fail('spent');
      this.stage = 'mark';
      this.say('abort');
    }
  }
  /** 명중. 발사대가 부서지고 퇴출 지점이 열린다. */
  strike(): void {
    this.destroyed = true;
    this.moving = this.beam = this.lasing = false;
    this.stage = 'clear';
    this.events.push({ t: 'hit', at: this.at });
    this.clear();
    this.say('hit');
  }
}
