import { CAGE, cageDamage, Cuas, isEarly, type CuasEvent, type DroneKind, type Layer, strayOf, type Uav } from './cuas';
import { gap, sub, unit } from './flight';
import { FpvDroner } from './fpvdroner';
import { clamp, dirFromAngles, mulberry32, type Rng, type Vec3 } from './math';
import { blocked, type Solid } from './solids';
import { BOT_VS_PLAYER, type Sim } from './sim';
import { COVER_NAME, coverAt, TrenchMission, type Cover } from './trench';
import { DEPTH, DUGOUTS, LINE, ROOFS, underRoof } from './trenchmap';

/**
 * 참호 입구로 파고드는 드론과 그것을 막는 진지.
 * 드론은 높이 다가와 입구에서 낮게 가라앉고, 참호의 중심선을 따라 모서리를 돌아 등 뒤까지 쫓는다.
 */
export const RAID = {
  /** 첫 파도까지, 파도를 막은 뒤 다음까지(초). 못 막아도 이만큼 지나면 다음이 온다. */
  first: 8,
  gap: 9,
  longest: 40,
  /** 한 파도 안에서 드론끼리의 간격(초)과 한꺼번에 나는 수 */
  apart: 3.4,
  max: 6,
  /** 나타나는 거리와 높이, 다가오는 빠르기 */
  from: 165,
  alt: { lo: 12, hi: 16 },
  speed: 15,
  /** 입구에서 가라앉는 빠르기와 참호 안의 높이 */
  sink: 8.5,
  low: { lo: 1.2, hi: 1.8 },
  /** 참호 안을 쫓는 빠르기. 모서리에서는 잠깐 멈칫하며 자세를 고친다. */
  chase: 8.8,
  corner: { speed: 3.4, sec: 0.34 },
  dash: 12.5,
  /** 이만큼 다가오면 곧장 달려든다 */
  lunge: 6.5,
  touch: 1.15,
  /** 닿기 이만큼(초) 전부터 경보 */
  alarm: 2.5,
  /** 덮개나 그물 밑으로 숨은 지 이만큼 지나면 놓친다. 그 뒤 입구 앞에서 찾는 시간. */
  lose: 0.45,
  search: 5,
  /** 마지막 12m 안에서는 스쳐도 맞는다 */
  near: 12,
  aim: { far: 0.85, near: 1.6 },
  hp: { wireless: 2, fiber: 3 },
  blast: 6.5,
  /** 피해: 노출, 참호 안(서서·숙여서), 그물 밑, 덮개 밑 */
  hit: { open: 84, trench: 62, low: 44, net: 12, roof: 6 },
  /** 전차에 닿은 드론의 피해 */
  tank: 46,
} as const;

/* ---------- 참호의 길 ---------- */
const STEP = LINE.slice(1).map(([x, z], i) => Math.hypot(x - LINE[i]![0], z - LINE[i]![1]));
/** 꺾이는 곳마다의 길이. 서쪽 끝이 0이다. */
export const KNOTS: readonly number[] = STEP.reduce<number[]>((a, l) => [...a, a.at(-1)! + l], [0]);
export const PATH = KNOTS.at(-1)!;
/** 서쪽 끝에서 s미터 들어간 자리 */
export function pathAt(s: number): { x: number; z: number } {
  const u = clamp(s, 0, PATH);
  const i = Math.max(0, KNOTS.findIndex((k, n) => n > 0 && u <= k) - 1);
  const [[ax, az], [bx, bz]] = [LINE[i]!, LINE[i + 1]!];
  const k = (u - KNOTS[i]!) / STEP[i]!;
  return { x: ax + (bx - ax) * k, z: az + (bz - az) * k };
}
/** 가장 가까운 중심선의 자리. off는 중심선에서 벗어난 거리다. */
export function pathOf(x: number, z: number): { s: number; off: number } {
  let best = { s: 0, off: Infinity };
  for (let i = 0; i < STEP.length; i++) {
    const [[ax, az], [bx, bz]] = [LINE[i]!, LINE[i + 1]!];
    const k = clamp(((x - ax) * (bx - ax) + (z - az) * (bz - az)) / STEP[i]! ** 2, 0, 1);
    const off = Math.hypot(ax + (bx - ax) * k - x, az + (bz - az) * k - z);
    if (off < best.off) best = { s: KNOTS[i]! + k * STEP[i]!, off };
  }
  return best;
}
/** 두 자리 사이의 모서리 수 */
export const cornersBetween = (a: number, b: number): number => KNOTS.slice(1, -1).filter((k) => k > Math.min(a, b) + 0.01 && k < Math.max(a, b) - 0.01).length;

/** 드론이 가라앉는 참호의 입구: 양 끝과 하늘이 트인 모서리. net이면 그물이 덮여 있다. */
export interface Mouth {
  id: number;
  /** 중심선 위의 자리 */
  s: number;
  x: number;
  z: number;
  net: boolean;
}
export const MOUTHS: readonly Mouth[] = ([[0, true], [2, false], [5, true], [8, false], [10, true], [12, false], [15, true], [17, true]] as const).map(([k, net], id) => ({ id, s: KNOTS[k]!, x: LINE[k]![0], z: LINE[k]![1], net }));
/** 그물이 덮는 네모의 절반 */
export const NET_HALF = 2.7;
export const NET_Y = 2.35;
/** 들어갈 입구: 플레이어에게서 참호 길로 12~46m 떨어진 가장 가까운 둘 가운데 하나 */
export function mouthFor(s: number, roll = 0): Mouth {
  const far = (m: Mouth): number => Math.abs(m.s - s);
  const list = MOUTHS.filter((m) => far(m) >= 12 && far(m) <= 46).sort((a, b) => far(a) - far(b));
  return list[Math.min(list.length - 1, roll < 0.55 ? 0 : 1)] ?? MOUTHS.reduce((a, b) => (Math.abs(far(a) - 24) < Math.abs(far(b) - 24) ? a : b));
}
/** 참호를 가로지르는 덮개 위로는 넘어간다 */
export function altAt(x: number, z: number, low: number): number {
  const near = ROOFS.some((r) => x > r.x0 - 1.8 && x < r.x1 + 1.8 && z > r.z0 - 1 && z < r.z1 + 1 && (r.z0 < 0 || r.z0 > 2));
  return near ? 3.5 : low;
}

/* ---------- 파도 ---------- */
/** 뒤로 갈수록 많아지고, 셋째부터 재밍이 듣지 않는 유선 드론이 섞인다 */
export function waveOf(n: number): { wireless: number; fiber: number } {
  return ([{ wireless: 1, fiber: 0 }, { wireless: 2, fiber: 0 }, { wireless: 2, fiber: 1 }, { wireless: 2, fiber: 2 }] as const)[Math.max(0, n - 1)] ?? { wireless: 3, fiber: 2 };
}
/** 파도를 차례로 늘어놓은 것. 유선은 뒤에 온다. */
export const lineUp = (n: number): DroneKind[] => {
  const w = waveOf(n);
  return [...Array<DroneKind>(w.wireless).fill('wireless'), ...Array<DroneKind>(w.fiber).fill('fiber')];
};
/** 거점 재머가 켜지는 파도 */
export const SITE_WAVE = 3;

/**
 * approach 다가옴 · enter 입구로 가라앉음 · chase 참호 추격 · strike 돌입 · search 놓치고 찾음 · tank 전차로 돌입
 * lost 신호가 끊겨 비틀거림 · stray 항법 신호에 속아 벗어남 · netted 그물에 싸임 · fall 추락 · gone 사라짐
 */
export type RaidMode = 'approach' | 'enter' | 'chase' | 'strike' | 'search' | 'tank' | 'lost' | 'stray' | 'netted' | 'fall' | 'gone';
export interface RaidDrone extends Uav {
  mode: RaidMode;
  mouth: Mouth;
  /** 노리는 것 */
  aim: 'player' | 'tank';
  /** 참호 길 위의 자리 */
  s: number;
  t: number;
  /** 다가올 때의 높이와 참호 안의 높이 */
  high: number;
  low: number;
  cornerT: number;
  hideT: number;
  wobble: number;
  /** 닿기까지 남은 시간(초) */
  eta: number;
  /** 케이블이 풀려 나온 곳 */
  readonly home: Vec3;
  warned: boolean;
  alarmed: boolean;
}
export interface Incoming {
  id: number;
  dist: number;
  eta: number;
  kind: DroneKind;
  alt: number;
}
export type RaidEvent =
  | CuasEvent
  | { t: 'wave'; no: number; wireless: number; fiber: number }
  | { t: 'early'; id: number; kind: DroneKind; sec: number }
  | { t: 'enter'; id: number; at: Vec3 }
  | { t: 'corner'; id: number; at: Vec3 }
  | { t: 'alarm'; id: number; at: Vec3; sec: number }
  | { t: 'lose'; id: number; at: Vec3 }
  | { t: 'snag'; at: Vec3; mouth: number }
  | { t: 'cage'; at: Vec3; held: boolean; hp: number }
  | { t: 'boom'; at: Vec3 }
  | { t: 'hurt'; at: Vec3; where: Shelter; n: number }
  | { t: 'kill'; id: number; at: Vec3; by: Layer }
  | { t: 'land'; at: Vec3 };

export type Shelter = Cover | 'net';
export const SHELTER_NAME: Record<Shelter, string> = { ...COVER_NAME, net: '그물 밑' };
/** 드론이 near미터 옆에서 터졌을 때의 피해 */
export function raidDamage(where: Shelter, near: number, low: boolean): number {
  if (near > RAID.blast) return 0;
  const base = where === 'trench' && low ? RAID.hit.low : RAID.hit[where];
  return base * clamp(1.2 - near / RAID.blast, 0.25, 1);
}
/** 진지 옆에 세워 둔 전차. 철망 우리를 쓰고 있다. */
export const GUARD_TANK = { x: -42, z: 17, yaw: 0.35 } as const;

/** 미션 프런트가 쓰는 참호 방어전. 네 반응의 규칙은 TrenchMission 그대로다. */
export class TrenchDefense extends TrenchMission {
  readonly raid: RaidDrone[] = [];
  readonly nets: boolean[] = MOUTHS.map((m) => m.net);
  readonly tank = { hp: 100, cage: CAGE.panels as number };
  readonly cuas: Cuas;
  readonly fpv: FpvDroner;
  /** 재머 건의 방아쇠. 프런트가 프레임마다 넣는다. */
  trigger = false;
  wave = 0;
  /** 이 미션에서 플레이어에게 닿은 드론 */
  taken = 0;
  out: RaidEvent[] = [];
  /** 드론을 띄우지 않고 규칙만 볼 때 끈다 */
  waves = true;
  protected readonly roll: Rng;
  protected queue: DroneKind[] = [];
  private waveT: number = RAID.first;
  private nextT = 0;
  private sinceWave = 0;
  private no = 0;
  protected readonly fired = new WeakSet<object>();
  private solids: readonly Solid[] = [];

  constructor(seed = 5) {
    super(seed, false);
    this.roll = mulberry32(seed ^ 0x51ed27);
    this.cuas = new Cuas(mulberry32(seed ^ 0x2f1b), (d, by, how) => this.lose(d as RaidDrone, by, how));
    this.fpv = new FpvDroner(mulberry32(seed ^ 0x77a1));
  }
  /** 아직 살아서 노리는 드론 */
  get hot(): RaidDrone[] {
    return this.raid.filter((d) => d.hot);
  }
  override get hunted(): boolean {
    return this.hot.some((d) => d.aim === 'player');
  }
  /** 지금 플레이어가 숨은 곳. 그물은 멀쩡할 때만 친다. */
  shelter(p: Vec3): Shelter {
    const c = coverAt(p);
    return c === 'trench' && this.netOver(p.x, p.z) !== null ? 'net' : c;
  }
  /** 그 자리를 덮은 멀쩡한 그물의 번호 */
  netOver(x: number, z: number): number | null {
    const m = MOUTHS.find((q) => this.nets[q.id] && Math.abs(q.x - x) < NET_HALF && Math.abs(q.z - z) < NET_HALF);
    return m?.id ?? null;
  }
  get netsLeft(): number {
    return this.nets.filter(Boolean).length;
  }
  passive() {
    return { net: this.netsLeft, dugout: DUGOUTS.length, cage: this.tank.cage };
  }
  /** 플레이어를 노리는 드론을 가까운 차례로 */
  incoming(p: Vec3): Incoming[] {
    return this.hot.filter((d) => d.aim === 'player').map((d) => ({ id: d.id, dist: gap(d, { ...p, y: p.y + 1 }), eta: d.eta, kind: d.kind, alt: d.y })).sort((a, b) => a.eta - b.eta);
  }

  /** 드론 하나를 띄운다. near면 바로 가까운 입구 위에서 나타난다. */
  spawn(p: Vec3, kind: DroneKind = 'wireless', aim: RaidDrone['aim'] = 'player', near = false): RaidDrone {
    const mouth = mouthFor(pathOf(p.x, p.z).s, this.roll());
    // 적 진지가 있는 북쪽에서 부채꼴로 온다
    const a = -Math.PI / 2 + (this.roll() - 0.5) * 2;
    const to = aim === 'tank' ? GUARD_TANK : mouth;
    const far = near ? 26 : RAID.from;
    const { alt, low } = RAID;
    const high = alt.lo + this.roll() * (alt.hi - alt.lo);
    const at = { x: to.x + Math.cos(a) * far, y: high + (near ? 0 : 6), z: to.z + Math.sin(a) * far };
    const d: RaidDrone = {
      id: this.no++, kind, ...at, vx: 0, vy: 0, vz: 0, hp: RAID.hp[kind], hot: true, link: 0, spoof: 0, mode: 'approach', mouth, aim, s: mouth.s, t: 0,
      high, low: low.lo + this.roll() * (low.hi - low.lo), cornerT: 0, hideT: 0, wobble: 0, eta: far / RAID.speed, home: at, warned: near, alarmed: false,
    };
    this.raid.push(d);
    this.spawned++;
    return d;
  }

  override step(sim: Sim, dt: number): void {
    super.step(sim, dt);
    const p = sim.player;
    if (!this.solids.length) this.solids = sim.solids.filter((s) => s.y1 < 30);
    if (!this.over && p.alive) {
      if (this.waves) this.pace(p, dt);
      this.shoot(sim);
    }
    for (const d of this.raid) this.fly(d, sim, dt);
    const eye = sim.eye(p);
    this.cuas.step(dt, this.over ? [] : this.raid, { aim: { eye, yaw: p.yaw, pitch: p.pitch }, jam: this.trigger && p.alive && !this.over, hidden: (a, b) => blocked(a, b, this.solids) });
    this.out.push(...this.cuas.events.splice(0));
    for (let i = this.raid.length - 1; i >= 0; i--) if (this.raid[i]!.mode === 'gone') this.raid.splice(i, 1);
  }
  /** 조준: 플레이어의 눈과 시선 */
  aimOf(sim: Sim): { eye: Vec3; yaw: number; pitch: number } {
    return { eye: sim.eye(sim.player), yaw: sim.player.yaw, pitch: sim.player.pitch };
  }
  readonly hides = (a: Vec3, b: Vec3): boolean => blocked(a, b, this.solids);

  /* ---------- 파도의 박자 ---------- */
  private pace(p: Vec3, dt: number): void {
    this.sinceWave += dt;
    if (this.queue.length) {
      if ((this.nextT -= dt) > 0 || this.hot.length >= RAID.max) return;
      this.nextT = RAID.apart * (0.8 + this.roll() * 0.5);
      const kind = this.queue.shift()!;
      // 둘째 파도부터 짝수 파도의 끝 하나는 우리를 쓴 전차로 간다
      this.spawn(p, kind, !this.queue.length && this.wave % 2 === 0 && this.tank.hp > 0 ? 'tank' : 'player');
      return;
    }
    if (this.hot.length && this.sinceWave < RAID.longest) return;
    if ((this.waveT -= dt) > 0) return;
    this.startWave();
  }
  startWave(): void {
    this.wave++;
    this.queue = lineUp(this.wave);
    this.waveT = RAID.gap;
    this.nextT = 0;
    this.sinceWave = 0;
    if (this.wave >= SITE_WAVE) this.cuas.site.auto = true;
    this.out.push({ t: 'wave', no: this.wave, ...waveOf(this.wave) });
  }

  /* ---------- 드론의 길 ---------- */
  protected fly(d: RaidDrone, sim: Sim, dt: number): void {
    const was = { x: d.x, y: d.y, z: d.z };
    const p = sim.player;
    d.t += dt;
    if (d.mode === 'approach') this.approach(d, p, dt);
    else if (d.mode === 'enter') this.enter(d, sim, dt);
    else if (d.mode === 'chase') this.chase(d, sim, dt);
    else if (d.mode === 'strike') this.strikeOn(d, sim, dt);
    else if (d.mode === 'search') this.search(d, sim, dt);
    else if (d.mode === 'tank') this.dive(d, sim, dt);
    else return this.spin(d, dt);
    if (d.hot) {
      [d.vx, d.vy, d.vz] = [(d.x - was.x) / dt, (d.y - was.y) / dt, (d.z - was.z) / dt];
      // 신호가 끊겨 가면 비틀거린다
      d.wobble = Math.max(d.link, d.spoof * 0.8);
      d.eta = this.etaOf(d, p);
      if (d.aim === 'player') this.warn(d);
    }
  }
  private warn(d: RaidDrone): void {
    if (!d.warned && isEarly(d.eta)) {
      d.warned = true;
      this.out.push({ t: 'early', id: d.id, kind: d.kind, sec: d.eta });
    }
    if (!d.alarmed && d.eta <= RAID.alarm && d.mode !== 'search') {
      d.alarmed = true;
      this.out.push({ t: 'alarm', id: d.id, at: { x: d.x, y: d.y, z: d.z }, sec: d.eta });
    }
    if (d.eta > RAID.alarm + 1) d.alarmed = false;
  }
  /** 지금 빠르기와 남은 길로 셈한 도달 시간 */
  etaOf(d: RaidDrone, p: Vec3): number {
    if (d.aim === 'tank') return gap(d, { x: GUARD_TANK.x, y: DEPTH + 2.4, z: GUARD_TANK.z }) / RAID.speed;
    if (d.mode === 'strike') return gap(d, { ...p, y: p.y + 1 }) / RAID.dash;
    const s = pathOf(p.x, p.z).s;
    const inside = Math.max(0, Math.abs((d.mode === 'chase' || d.mode === 'search' ? d.s : d.mouth.s) - s) - RAID.lunge) / RAID.chase + RAID.lunge / RAID.dash;
    const bends = cornersBetween(d.s, s) * RAID.corner.sec * 0.6;
    if (d.mode === 'approach') return Math.hypot(d.x - d.mouth.x, d.z - d.mouth.z) / RAID.speed + (d.high - d.low) / RAID.sink + inside + bends;
    if (d.mode === 'enter') return Math.max(0, d.y - d.low) / RAID.sink + inside + bends;
    if (d.mode === 'search') return RAID.search;
    return inside + bends;
  }
  private toward(d: RaidDrone, to: Vec3, speed: number, dt: number): number {
    const l = gap(to, d);
    const k = Math.min(1, (speed * dt) / (l || 1));
    d.x += (to.x - d.x) * k;
    d.y += (to.y - d.y) * k;
    d.z += (to.z - d.z) * k;
    return l * (1 - k);
  }
  private approach(d: RaidDrone, p: Vec3, dt: number): void {
    if (d.aim === 'tank') {
      if (this.toward(d, { x: GUARD_TANK.x, y: d.high, z: GUARD_TANK.z - 6 }, RAID.speed, dt) < 1) d.mode = 'tank';
      return;
    }
    // 들판에 나와 있으면 참호를 거칠 것 없이 바로 내리꽂는다
    if (coverAt(p) === 'open' && Math.hypot(d.x - p.x, d.z - p.z) < 24) {
      d.mode = 'strike';
      return;
    }
    // 플레이어가 멀리 옮겨 갔으면 들어갈 입구도 바꾼다
    const { s } = pathOf(p.x, p.z);
    if (Math.abs(d.mouth.s - s) > 60 || Math.abs(d.mouth.s - s) < 5) {
      d.mouth = mouthFor(s, 0);
      d.s = d.mouth.s;
    }
    if (this.toward(d, { x: d.mouth.x, y: d.high, z: d.mouth.z }, RAID.speed, dt) > 0.4) return;
    d.mode = 'enter';
    d.s = d.mouth.s;
    this.out.push({ t: 'enter', id: d.id, at: { x: d.x, y: DEPTH, z: d.z } });
  }
  private enter(d: RaidDrone, sim: Sim, dt: number): void {
    d.y = Math.max(d.low, d.y - RAID.sink * dt);
    if (d.y < NET_Y && this.nets[d.mouth.id]) return this.snag(d, sim, d.mouth.id);
    if (d.y <= d.low) d.mode = 'chase';
  }
  /** 그물에 걸려 터진다. 그물은 한 번 막고 찢어진다. */
  private snag(d: RaidDrone, sim: Sim, id: number): void {
    const at = { x: d.x, y: NET_Y, z: d.z };
    const where = this.shelter(sim.player);
    this.nets[id] = false;
    this.out.push({ t: 'snag', at, mouth: id });
    this.cuas.kills.net++;
    this.downed++;
    this.end(d, sim, at, where === 'roof' ? 'roof' : 'net');
  }
  private hidden(p: Vec3): boolean {
    const c = this.shelter(p);
    return c === 'roof' || c === 'net';
  }
  private chase(d: RaidDrone, sim: Sim, dt: number): void {
    const p = sim.player;
    if (this.lostSight(d, p, dt)) return;
    if (coverAt(p) === 'open') {
      d.mode = 'strike';
      return;
    }
    const { s } = pathOf(p.x, p.z);
    const left = s - d.s;
    if (Math.abs(left) < RAID.lunge && !cornersBetween(d.s, s) && !blocked(d, { x: p.x, y: p.y + 1, z: p.z }, this.solids)) {
      d.mode = 'strike';
      return;
    }
    d.cornerT = Math.max(0, d.cornerT - dt);
    const run = Math.min(Math.abs(left), (d.cornerT > 0 ? RAID.corner.speed : RAID.chase) * dt);
    const next = d.s + Math.sign(left) * run;
    if (cornersBetween(d.s - Math.sign(left) * 0.02, next + Math.sign(left) * 0.02) && !d.cornerT && KNOTS.some((k) => (k - d.s) * Math.sign(left) >= 0 && (k - next) * Math.sign(left) <= 0)) {
      d.cornerT = RAID.corner.sec;
      this.out.push({ t: 'corner', id: d.id, at: { x: d.x, y: d.y, z: d.z } });
    }
    this.glide(d, next, dt);
  }
  /** 중심선의 s로 옮기고 덮개는 위로 넘는다 */
  private glide(d: RaidDrone, s: number, dt: number): void {
    d.s = s;
    const at = pathAt(s);
    // 모서리를 각지게 꺾지 않고 살짝 감아 돈다
    const k = 1 - Math.exp(-14 * dt);
    d.x += (at.x - d.x) * k;
    d.z += (at.z - d.z) * k;
    const y = altAt(d.x, d.z, d.low + Math.sin(d.t * 5 + d.id) * 0.08);
    d.y += clamp(y - d.y, -7 * dt, 9 * dt);
  }
  /** 덮개나 그물 밑으로 숨어 놓쳤는지 */
  private lostSight(d: RaidDrone, p: Vec3, dt: number): boolean {
    d.hideT = this.hidden(p) ? d.hideT + dt : 0;
    if (d.hideT < RAID.lose) return false;
    d.mode = 'search';
    d.t = 0;
    d.s = pathOf(d.x, d.z).s;
    this.out.push({ t: 'lose', id: d.id, at: { x: d.x, y: d.y, z: d.z } });
    return true;
  }
  /** 숨은 곳의 입구 앞에서 기웃거린다. 나오면 다시 쫓고, 끝내 못 찾으면 입구에서 터진다. */
  private search(d: RaidDrone, sim: Sim, dt: number): void {
    const p = sim.player;
    if (!this.hidden(p)) {
      d.mode = 'chase';
      d.hideT = 0;
      return;
    }
    const { s } = pathOf(p.x, p.z);
    const stop = s + (Math.sign(d.s - s) || 1) * 3.4;
    // 입구 앞에 닿은 뒤부터 찾는 시간을 센다
    const there = Math.abs(d.s - stop) < 2;
    if (!there) d.t = Math.min(d.t, dt);
    const to = there ? stop + Math.sin(d.t * 2.1) * 1.1 : stop;
    const step = RAID.chase * (there ? 0.4 : 0.9) * dt;
    this.glide(d, clamp(d.s + clamp(to - d.s, -step, step), 0, PATH), dt);
    if (d.t < RAID.search) return;
    this.end(d, sim, { x: d.x, y: d.y, z: d.z }, this.shelter(p));
  }
  private strikeOn(d: RaidDrone, sim: Sim, dt: number): void {
    const p = sim.player;
    if (d.y < 4 && this.lostSight(d, p, dt)) return;
    const to = { x: p.x, y: p.y + 1, z: p.z };
    const left = this.toward(d, to, RAID.dash, dt);
    if (left > RAID.touch && !(underRoof(d.x, d.z) && d.y < 2.8)) return;
    this.end(d, sim, { x: d.x, y: d.y, z: d.z }, this.shelter(p));
  }
  private dive(d: RaidDrone, sim: Sim, dt: number): void {
    const to = { x: GUARD_TANK.x, y: DEPTH + (this.tank.cage ? 3.3 : 2.3), z: GUARD_TANK.z };
    if (this.toward(d, to, RAID.dash * 1.4, dt) > 0.3) return;
    const held = this.tank.cage > 0;
    this.tank.hp = Math.max(0, this.tank.hp - cageDamage(RAID.tank, this.tank.cage));
    if (held) this.tank.cage--;
    this.out.push({ t: 'cage', at: { ...to }, held, hp: this.tank.hp });
    this.end(d, sim, to, this.shelter(sim.player));
  }
  /** 터진다. 옆에 있던 플레이어가 다친다. */
  private end(d: RaidDrone, sim: Sim, at: Vec3, where: Shelter): void {
    d.hot = false;
    d.mode = 'gone';
    this.out.push({ t: 'boom', at });
    const p = sim.player;
    const near = Math.hypot(at.x - p.x, at.z - p.z);
    if (!p.alive || this.over) return;
    const n = raidDamage(where, near, p.crouch || p.slideT > 0);
    if (!n) return;
    this.taken++;
    this.struck++;
    this.out.push({ t: 'hurt', at, where, n });
    // 병사가 준 피해는 플레이어에게 깎여 들어가므로 되돌려 놓는다
    sim.damage(p, n / BOT_VS_PLAYER, sim.soldiers.find((q) => q.team === 'enemy')!, false, 'grenade', at);
  }

  /* ---------- 떨어지는 드론 ---------- */
  private lose(d: RaidDrone, by: Layer, how: 'gun' | 'site' | 'net' | 'shot'): void {
    d.mode = how === 'gun' ? 'lost' : how === 'site' ? 'stray' : how === 'net' ? 'netted' : 'fall';
    d.t = 0;
    d.wobble = 1;
    this.downed++;
    if (by === 'guns') this.count.player++;
    this.out.push({ t: 'kill', id: d.id, at: { x: d.x, y: d.y, z: d.z }, by });
  }
  private spin(d: RaidDrone, dt: number): void {
    if (d.mode === 'gone') return;
    if (d.mode === 'stray') {
      const { turn, climb } = strayOf(d.t, d.id);
      const a = Math.atan2(d.vz, d.vx) + turn * dt;
      const v = Math.max(5, Math.hypot(d.vx, d.vz) * (1 - 0.12 * dt));
      [d.vx, d.vy, d.vz] = [Math.cos(a) * v, d.t < 3.2 ? climb : -7, Math.sin(a) * v];
    } else if (d.mode === 'lost' && d.t < 0.9) {
      // 끊긴 순간 잠깐 버티다 자세를 잃는다
      [d.vx, d.vy, d.vz] = [d.vx * 0.94 + Math.sin(d.t * 31) * 0.8, Math.sin(d.t * 23) * 2, d.vz * 0.94 + Math.cos(d.t * 27) * 0.8];
    } else {
      const drag = d.mode === 'netted' ? 0.9 : 0.985;
      [d.vx, d.vy, d.vz] = [d.vx * drag, d.vy - 13 * dt, d.vz * drag];
    }
    d.x += d.vx * dt;
    d.y += d.vy * dt;
    d.z += d.vz * dt;
    const floor = pathOf(d.x, d.z).off < 1.1 ? 0.12 : DEPTH + 0.12;
    if (d.y > floor && d.t < 8) return;
    d.mode = 'gone';
    this.out.push({ t: 'land', at: { x: d.x, y: Math.max(floor, d.y), z: d.z } });
  }

  /* ---------- 소총 ---------- */
  /** 내가 쏜 총알이 드론 옆을 지났는지. 12m 안에서는 넉넉히 봐준다. */
  protected shoot(sim: Sim): void {
    for (const e of sim.events) {
      if (e.t !== 'shot' || e.who !== sim.player || this.fired.has(e)) continue;
      this.fired.add(e);
      const eye = sim.eye(sim.player);
      const dir = dirFromAngles(sim.player.yaw, sim.player.pitch);
      const hit = this.hot.find((d) => rayNear(eye, dir, d) && !this.hides(eye, d));
      if (hit) this.cuas.hurt(hit, 1, 'guns');
    }
  }
}
/** 조준선이 드론을 스치는지 */
export function rayNear(eye: Vec3, dir: Vec3, d: Vec3): boolean {
  const to = sub(d, eye);
  const along = to.x * dir.x + to.y * dir.y + to.z * dir.z;
  if (along <= 0 || along > 130) return false;
  const { near, aim } = RAID;
  return Math.hypot(to.x - dir.x * along, to.y - dir.y * along, to.z - dir.z * along) < (along < near ? aim.near : aim.far);
}
/** 시선 기준으로 드론이 있는 쪽(도). 0 앞, 90 오른쪽 */
export function sideOf(p: Vec3, yaw: number, d: Vec3): number {
  const f = unit({ x: d.x - p.x, y: 0, z: d.z - p.z });
  const [fx, fz] = [-Math.sin(yaw), -Math.cos(yaw)];
  return Math.round((Math.atan2(f.x * -fz + f.z * fx, f.x * fx + f.z * fz) * 180) / Math.PI);
}
