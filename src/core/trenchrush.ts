import { Grid, Turns, type Spotted, type Thinker } from './herd';
import { clamp, yawTo, type Rng, type Vec3 } from './math';
import type { Solid } from './solids';
import { Covers, decide, earYaw, enter, hear, makeMind, makeSense, NERVE, patienceOf, roleOf, settle, suppress, walk, type Mind, type Role, type Spot } from './infantry';
import { DEPTH, HMG_POSTS, lipAt, underRoof } from './trenchmap';

/**
 * 포격이 걷히면 들판을 건너오는 적 보병의 돌격. 저마다 역할을 갖고 구덩이에서 구덩이로 뛰며, 동료가 쏘는 동안 다음 엄폐로 옮긴다.
 * 철조망에서 한 번 묶이고, 흉벽에 붙으면 수류탄을 던진 뒤 참호로 뛰어내린다.
 * 참호 길을 도는 침투 보병(Sim의 병사)과 달리 들판만 달리므로 길찾기 없이 가볍게 수십 명을 다룬다.
 */
export const RUSH = {
  /** 포격 국면과 총공세에서 파도마다 오는 수 */
  barrage: [9, 11, 13], clear: [10, 12], escort: [5],
  /** 기관총이 불을 뿜고 있으면 파도마다 이만큼 더 몰아넣는다 */
  more: 5,
  /** 다음 파도까지의 시간(초). 이만큼만 남으면 앞당긴다. */
  gap: 11, early: 2,
  /** 나타나는 줄, 퍼지는 폭의 절반, 뛰는 빠르기 */
  from: -50, wide: 17, speed: 5,
  hp: 70, tall: 1.75, lying: 0.55, kneeling: 1.1, girth: 0.42,
  wire: { z: -31, half: 1.3, pace: 0.3 },
  /** 탄이 이만큼 스치면 이 확률로 엎드리고, 이만큼 뒤에 다시 뛴다 */
  duck: { near: 1.5, odds: 0.3, sec: 1.5 },
  /** 흉벽에 붙어 버티는 시간, 그동안 수류탄까지(초), 뛰어내리는 시간 */
  lodge: 5, nade: 2, leap: 0.5,
  /** 흉벽에 붙은 하나가 1초에, 뛰어내린 하나가 한꺼번에 깎는 참호선 */
  press: 0.14, breach: 1.35,
  /** 뛰면서 쏘는 총: 간격(초), 거리, 맞을 확률, 피해 */
  fire: { every: 0.6, range: 44, odds: 0.13, hit: 7 },
  /** 던진 수류탄: 나는 시간, 터지는 반경과 피해, 참호선 */
  frag: { sec: 1.2, blast: 3.8, hit: 40, line: 0.5, reach: 9 },
  /** 시신이 남는 시간과 수 */
  body: { sec: 16, max: 14 },
  /** 다음 엄폐를 찾는 앞쪽의 거리와 둘레(m). 흉벽에서 이만큼 안이면 더 쉬지 않고 붙는다. */
  seek: { ahead: 8, wide: 9.5, last: 5 },
  /** 엄폐 뒤의 몸에 드는 피해의 몫. 질이 좋을수록 덜 다친다. */
  shelter: 0.45,
  /** 부상: 의무병이 이 거리 안에 있으면 이 확률로 숨이 붙어 있고, 이만큼 안에 이만큼 돌보면 일어난다 */
  wound: { reach: 16, odds: 0.45, sec: 12, care: 2.2, hp: 40, over: 60 },
  /** 대전차병이 아군 전차를 쏘는 간격(초)과 거리 */
  rocket: { every: 8, range: 64 },
  /** 명령마다의 빠르기: 보초의 걸음, 예비대의 구보, 쫓는 걸음 */
  gait: { guard: 1.5, reserve: 4.2, hunt: 4.4 },
  /** 호위가 전차 뒤에서 서는 자리 */
  tail: { back: 4.1, row: 1.5, side: 1.25 },
} as const;

/** 돌격 · 전차 호위 · 보초 · 예비대 · 추격 */
export type Order = 'assault' | 'escort' | 'guard' | 'reserve' | 'hunt';

export type FellBy = 'hmg' | 'rifle' | 'blast' | 'mate' | 'inside';
export interface Charger extends Vec3, Thinker {
  id: number;
  hp: number;
  yaw: number;
  mode: 'run' | 'hold' | 'down' | 'lodge' | 'leap' | 'downed' | 'dead';
  /** 이 몸짓을 한 시간 */
  t: number;
  /** 저마다의 빠르기 */
  pace: number;
  /** 흉벽 앞에 붙는 자리 */
  stop: number;
  lobbed: boolean;
  hurtAt: number;
  shotAt: number;
  diedAt: number;
  readonly mind: Mind;
  order: Order;
  /** 가려는 엄폐. 없으면 곧장 흉벽으로 뛴다. */
  spot: Spot | null;
  /** 이번 걸음의 목적지를 정했는지 */
  set: boolean;
  /** 엄폐 없이 갈 자리와 옆으로 트는 쪽 */
  goalX: number;
  goalZ: number;
  veer: number;
  /** 남은 참을성(초). 다 쓰면 끝까지 뛴다. */
  left: number;
  /** 호위하는 전차의 번호, 돌보는 부상자 */
  ward: number;
  slot: number;
  care: Charger | null;
  /** 한 번 살아난 몸은 다시 살리지 않는다 */
  saved: boolean;
  rocketT: number;
  /** 추격할 때 목적지에서 이만큼 넘게 벗어나지 않는다(m) */
  leash: number;
}
export type RushEvent =
  | { t: 'rush'; no: number; of: number; n: number }
  | { t: 'fell'; at: Vec3; by: FellBy; left: number }
  | { t: 'leap'; at: Vec3 }
  | { t: 'lob'; from: Vec3; to: Vec3 }
  | { t: 'volley'; from: Vec3; who: number }
  /** 적 대전차병의 로켓, 의무병이 일으킨 부상자 */
  | { t: 'rocket'; from: Vec3; who: number }
  | { t: 'revive'; at: Vec3 };
/** 돌격 밖의 형편: 그 자리의 포격 위험, 호위할 전차들, 쏠 만한 아군 전차가 있는지 */
export interface RushWorld {
  danger(x: number, z: number): number;
  wards(): readonly { id: number; x: number; z: number; still: boolean }[];
  prey(x: number, z: number): boolean;
}
const IDLE: RushWorld = { danger: () => 0, wards: () => [], prey: () => false };

export class Rush {
  men: Charger[] = [];
  readonly events: RushEvent[] = [];
  readonly covers = new Covers();
  /** 살아 있는 몸들의 그리드 */
  readonly herd = new Grid<Charger>(5);
  world: RushWorld = IDLE;
  /** 아직 나오지 않은 파도 */
  private waves: number[] = [];
  private order: Order = 'assault';
  private of = 0;
  private no = 0;
  private waitT = 0;
  private fireT = 0;
  private serial = 0;
  private sweepT = 0;
  private readonly sense = makeSense();
  private self!: Charger;
  readonly stats = { sent: 0, felled: 0, leaked: 0, revived: 0 };

  /** turns: 여러 무리가 생각할 차례를 함께 쓸 때 넘긴다 */
  constructor(private readonly roll: Rng, private readonly turns = new Turns(), private readonly alone = true) {}

  get alive(): Charger[] {
    return this.men.filter((c) => c.hp > 0);
  }
  get count(): number {
    return this.herd.count;
  }
  /** 파도가 남았거나 들판에 적이 있는 동안 */
  get on(): boolean {
    return this.waves.length > 0 || this.men.some((c) => c.hp > 0);
  }
  get wave(): { no: number; of: number } {
    return { no: this.no, of: this.of };
  }
  /** 이번 돌격에서 아직 쓰러뜨리지 못한 수 */
  get left(): number {
    return this.herd.count + this.waves.reduce((a, b) => a + b, 0);
  }
  begin(waves: readonly number[], delay = 0, order: Order = 'assault'): void {
    this.waves = [...waves];
    this.order = order;
    [this.of, this.no, this.waitT] = [waves.length, 0, delay];
  }
  /** 들판을 비운다. 전과로 세지 않는다. */
  clear(): void {
    for (const c of this.men) this.yieldSpot(c);
    this.men = [];
    this.herd.clear();
    this.waves = [];
  }
  /** 한 명을 그 자리에 세운다 */
  spawn(x: number, z: number, order: Order = 'assault', role: Role = roleOf(this.serial)): Charger {
    const id = this.serial++;
    const c: Charger = {
      id, x, y: DEPTH, z, hp: RUSH.hp, yaw: Math.PI, mode: 'run', t: 0, pace: 0.88 + this.roll() * 0.26,
      stop: lipAt(x) - 1.4, lobbed: false, hurtAt: -9, shotAt: -9, diedAt: 0,
      mind: makeMind(role), thinkT: this.turns.phase(id), order, spot: null, set: false, goalX: x, goalZ: z, veer: 0,
      left: patienceOf(role, this.roll), ward: -1, slot: 0, care: null, saved: false, rocketT: 2 + this.roll() * 4, leash: Infinity,
    };
    this.men.push(c);
    this.herd.put(c);
    this.stats.sent++;
    return c;
  }
  /** 가장 가까운 기관총 앞으로 몰려온다. 호위는 전차의 뒤에 붙어 나온다. */
  private send(n: number, x: number): void {
    const mid = HMG_POSTS.reduce((a, b) => (Math.abs(a.x - x) <= Math.abs(b.x - x) ? a : b)).x;
    const wards = this.order === 'escort' ? this.world.wards().filter((w) => !w.still) : [];
    for (let i = 0; i < n; i++) {
      const ward = wards[i % (wards.length || 1)];
      if (ward) {
        const c = this.spawn(ward.x + (this.roll() - 0.5) * 3, Math.max(RUSH.from - 3, ward.z - 5 - this.roll() * 2), 'escort');
        [c.ward, c.slot] = [ward.id, Math.floor(i / wards.length)];
        continue;
      }
      let at = 0;
      // 덮개 위로 뛰어내리지 않게 하늘이 트인 자리를 고른다
      for (let k = 0; k < 8; k++) {
        at = clamp(mid + ((i + 0.5) / n - 0.5) * 2 * RUSH.wide + (this.roll() - 0.5) * 5 + k * 1.3, -62, 62);
        if (!underRoof(at, lipAt(at) + 0.9)) break;
      }
      this.spawn(at, RUSH.from - this.roll() * 5);
    }
    this.events.push({ t: 'rush', no: ++this.no, of: this.of, n });
  }

  /** 새로 온 전차의 뒤에 호위 n명을 붙인다 */
  escort(n: number, w: { id: number; x: number; z: number }): void {
    for (let i = 0; i < n; i++) {
      const c = this.spawn(w.x + (this.roll() - 0.5) * 3, Math.max(RUSH.from - 3, w.z - 5 - this.roll() * 2), 'escort');
      [c.ward, c.slot] = [w.id, i];
    }
  }
  escorts(ward: number): number {
    let n = 0;
    for (const c of this.men) if (c.hp > 0 && c.order === 'escort' && c.ward === ward) n++;
    return n;
  }
  /** me: 플레이어가 선 자리. manned: 기관총을 잡고 있는지. boxes: 들판에서 비켜 가야 할 전차와 차. 깎이는 참호선을 돌려준다. */
  step(dt: number, time: number, me: Vec3, boxes: readonly Solid[], manned = false): number {
    if (this.alone) this.turns.begin(dt, this.herd.count);
    this.waitT -= dt;
    if (this.waves.length && (this.waitT <= 0 || (this.no > 0 && this.herd.count <= RUSH.early && this.waitT < RUSH.gap - 3))) {
      this.send(this.waves.shift()! + (manned && this.order === 'assault' ? RUSH.more : 0), me.x);
      this.waitT = RUSH.gap;
    }
    let worn = 0;
    for (const c of this.men) {
      if (c.hp <= 0) {
        if (c.mode === 'downed' && time - c.diedAt > RUSH.wound.sec) [c.mode, c.mind.state] = ['dead', 'dead'];
        continue;
      }
      settle(c.mind, dt, c.mode === 'hold' || c.mode === 'down');
      if (this.turns.take(c)) this.think(c, me, manned);
      worn += this.move(c, dt, time, me, boxes);
      if (c.hp > 0) this.herd.put(c);
    }
    this.spread();
    this.shoot(dt, time, me);
    if ((this.sweepT -= dt) <= 0) this.bury(time);
    return worn;
  }
  /** 오래된 시신을 걷는다 */
  private bury(time: number): void {
    this.sweepT = 0.5;
    let dead = 0;
    for (const c of this.men) if (c.hp <= 0) dead++;
    if (!dead) return;
    const extra = dead - RUSH.body.max;
    let i = 0;
    this.men = this.men.filter((c) => c.hp > 0 || (i++ >= extra && time - c.diedAt <= RUSH.body.sec));
  }

  /* ---------- 판단 ---------- */
  private yieldSpot(c: Charger): void {
    if (c.spot?.by === c.id) c.spot.by = -1;
    c.spot = null;
  }
  private claim(c: Charger, s: Spot | null): void {
    this.yieldSpot(c);
    c.spot = s;
    if (s) s.by = c.id;
    c.set = true;
  }
  private readonly mates = (o: Charger): void => {
    if (o === this.self) return;
    this.sense.allies++;
    if (o.mode === 'hold' && (o.mind.state === 'cover' || o.mind.state === 'suppress')) this.sense.firing++;
  };
  private think(c: Charger, me: Vec3, manned: boolean): void {
    if (c.mode === 'lodge' || c.mode === 'leap' || c.order === 'guard' || c.order === 'reserve') return;
    if (c.order === 'escort') return this.follow(c);
    const { sense: s, world } = this;
    // 흉벽이 코앞이면 더 쉬지 않는다
    const close = c.order === 'assault' && c.z > c.stop - RUSH.seek.last;
    if (c.mind.role === 'medic' && c.order === 'assault' && !close && this.tend(c)) return;
    s.hp = c.hp / RUSH.hp;
    s.shielded = c.mode === 'hold' && !!c.spot;
    s.cover = c.spot?.q ?? 0;
    s.allies = s.firing = 0;
    this.self = c;
    this.herd.near(c.x, c.z, 9, this.mates);
    s.danger = world.danger(c.x, c.z);
    const far = Math.hypot(me.x - c.x, me.z - c.z);
    s.seen = far < RUSH.fire.range;
    // 총구 앞에 가까이 선 줄일수록 옆으로 빠지는 이득이 크다
    s.flank = manned || c.mind.supp > 0.3 ? clamp(1 - Math.abs(c.x - me.x) / 16, 0, 1) : 0;
    const next = close || c.left <= 0 ? 'advance' : decide(c.mind, s);
    if (next === c.mind.state && c.set) return;
    enter(c.mind, next);
    if (c.mode === 'down') return;
    this.plan(c, me, close);
  }
  /** 고른 행동에 맞는 자리를 정한다 */
  private plan(c: Charger, me: Vec3, close: boolean): void {
    const { covers } = this;
    const { ahead, wide } = RUSH.seek;
    const run = (spot: Spot | null): void => {
      this.claim(c, spot);
      [c.mode, c.t] = ['run', 0];
    };
    const room = c.order === 'hunt' ? Infinity : c.stop - 2.5;
    const loose = (q: Spot): boolean => c.leash < 99 && Math.hypot(q.x - c.goalX, q.z - c.goalZ) > c.leash;
    const way = c.order === 'hunt' ? Math.sign(me.z - c.z) || 1 : 1;
    c.veer = 0;
    switch (c.mind.state) {
      case 'advance':
      case 'bound':
        if (close || c.left <= 0) return run(null);
        return run(covers.pick(c.x, c.z + way * ahead, wide, c.id, (q, far) => ((q.z - c.z) * way < 3 || q.z > room || loose(q) || Math.abs(q.x - c.x) > 7 ? -1 : 0.5 + q.q * 0.6 - Math.abs(q.x - c.x) * 0.06 - far * 0.02)));
      case 'cover':
      case 'suppress': {
        if (c.mode === 'hold') return void (c.set = true);
        const near = covers.pick(c.x, c.z, 6.5, c.id, (q, far) => (q.z > room || loose(q) ? -1 : 0.4 + q.q * 0.6 - far * 0.08));
        if (near) return run(near);
        c.set = true;
        // 숨을 데가 없으면 그 자리에 엎드린다
        if (c.mind.supp > 0.25) [c.mode, c.t] = ['down', 0];
        return;
      }
      case 'flank': {
        const side = Math.sign(c.x - me.x) || (c.id % 2 ? 1 : -1);
        const out = covers.pick(c.x + side * 8, c.z + way * 3, 9, c.id, (q) => (q.z > room || loose(q) || (q.z - c.z) * way < -3 || (q.x - c.x) * side < 3 || Math.abs(q.x) > 62 ? -1 : 0.3 + q.q * 0.4 + Math.abs(q.x - me.x) * 0.02));
        run(out);
        if (!out) c.veer = side;
        return;
      }
      case 'retreat': {
        const back = covers.pick(c.x, c.z - way * 6, 9, c.id, (q, far) => ((c.z - q.z) * way < 1.5 || q.z < RUSH.from - 2 ? -1 : 0.4 + q.q * 0.5 - far * 0.05));
        // 물러서는 것도 참을성에서 깎는다
        c.left -= 0.6;
        if (back) return run(back);
        c.set = true;
        [c.mode, c.t] = ['down', 0];
        return;
      }
    }
  }
  /** 의무병: 가까운 부상자에게 간다 */
  private tend(c: Charger): boolean {
    if (c.care && (c.care.mode !== 'downed' || c.care.saved)) c.care = null;
    if (!c.care) for (const o of this.men) if (o.mode === 'downed' && !o.saved && Math.hypot(o.x - c.x, o.z - c.z) < RUSH.wound.reach && !this.men.some((q) => q.care === o)) {
      c.care = o;
      break;
    }
    if (!c.care) return false;
    enter(c.mind, 'bound');
    if (c.mode === 'hold' && Math.hypot(c.care.x - c.x, c.care.z - c.z) < 1.3) return true;
    this.claim(c, null);
    [c.goalX, c.goalZ, c.mode] = [c.care.x + 0.7, c.care.z - 0.3, 'run'];
    return true;
  }
  /** 호위: 전차 뒤에 붙어 걷다가, 전차가 멈추거나 부서지면 스스로 돌격한다 */
  private follow(c: Charger): void {
    const w = this.world.wards().find((q) => q.id === c.ward);
    if (!w || w.still) {
      c.order = 'assault';
      c.set = false;
      return enter(c.mind, 'advance');
    }
    enter(c.mind, 'cover');
    const { back, row, side } = RUSH.tail;
    c.goalX = w.x + (c.slot % 2 ? side : -side) * (c.slot > 3 ? 0 : 1);
    c.goalZ = w.z - back - Math.floor(c.slot / 2) * row;
    [c.set, c.mode] = [true, 'run'];
  }
  /** 호위하던 전차가 위협받았다. 반은 옆으로 펼쳐 대전차병을 찾고, 반은 뒤에 남는다. */
  scatter(ward: number, from: Spotted): number {
    let n = 0;
    for (const c of this.men) {
      if (c.hp <= 0 || c.order !== 'escort' || c.ward !== ward || c.slot % 2) continue;
      c.order = 'assault';
      enter(c.mind, 'flank');
      this.plan(c, { x: from.x, y: 0, z: from.z }, false);
      n++;
    }
    return n;
  }
  /** 총성과 폭발. 들리는 이들은 그쪽을 경계한다. */
  noise(at: Spotted, loud: number): number {
    let n = 0;
    this.herd.near(at.x, at.z, loud, (c) => {
      if (hear(c.mind, c, at, loud)) n++;
    });
    return n;
  }

  /* ---------- 몸 ---------- */
  private move(c: Charger, dt: number, time: number, me: Vec3, boxes: readonly Solid[]): number {
    c.t += dt;
    const turn = (mode: Charger['mode']): void => void ([c.mode, c.t] = [mode, 0]);
    if (c.mind.role === 'at' && (c.mode === 'hold' || c.mode === 'lodge') && (c.rocketT -= dt) <= 0) {
      c.rocketT = RUSH.rocket.every * (0.8 + this.roll() * 0.5);
      if (this.world.prey(c.x, c.z)) {
        c.shotAt = time;
        this.events.push({ t: 'rocket', from: { x: c.x, y: c.y + Rush.height(c) - 0.2, z: c.z }, who: c.id });
      }
    }
    if (c.mode === 'down') {
      c.left -= dt;
      if (c.t > RUSH.duck.sec) {
        turn('run');
        c.set = false;
      }
      return 0;
    }
    if (c.mode === 'hold') {
      if (c.care) {
        if (c.t > RUSH.wound.care) this.revive(c);
        return 0;
      }
      c.left -= dt;
      // 보초와 예비대는 맡은 쪽을 보고, 보이지 않으면 소리가 난 쪽을 본다
      if (c.order === 'guard' || c.order === 'reserve') {
        if (c.mind.alertT > 0) c.yaw = earYaw(c.mind, c);
      } else c.yaw = c.mind.alertT > 0 && Math.hypot(me.x - c.x, me.z - c.z) > RUSH.fire.range ? earYaw(c.mind, c) : yawTo(me.x - c.x, me.z - c.z);
      return 0;
    }
    if (c.mode === 'run') return this.run(c, dt, time, boxes);
    if (c.mode === 'lodge') {
      c.yaw = yawTo(me.x - c.x, Math.max(0.5, me.z - c.z));
      if (!c.lobbed && c.t > RUSH.nade) {
        c.lobbed = true;
        const near = Math.hypot(me.x - c.x, me.z - c.z) < RUSH.frag.reach;
        this.events.push({ t: 'lob', from: { x: c.x, y: c.y + 1.3, z: c.z }, to: near ? { x: me.x + (this.roll() - 0.5) * 3, y: 0.1, z: me.z + (this.roll() - 0.5) * 2 } : { x: c.x + (this.roll() - 0.5) * 4, y: 0.1, z: lipAt(c.x) + 1.1 } });
      }
      if (c.t < RUSH.lodge) return RUSH.press * dt;
      if (underRoof(c.x, lipAt(c.x) + 0.9)) c.x += c.x > 0 ? 0.6 * dt * 10 : -0.6 * dt * 10;
      else turn('leap');
      return 0;
    }
    // 흉벽을 넘어 뛰어내리고, 안에서 백병전 끝에 쓰러진다
    const k = Math.min(1, c.t / RUSH.leap);
    c.z = c.stop + (2.3 * k);
    c.y = DEPTH + 0.5 * Math.sin(Math.PI * Math.min(1, k * 1.2)) * (1 - k) - DEPTH * k * k;
    if (k < 1) return 0;
    c.y = 0;
    this.stats.leaked++;
    this.events.push({ t: 'leap', at: { x: c.x, y: 0, z: c.z } });
    this.fell(c, 'inside', time);
    return RUSH.breach;
  }
  private run(c: Charger, dt: number, time: number, boxes: readonly Solid[]): number {
    const { wire, gait } = RUSH;
    const slow = Math.abs(c.z - wire.z) < wire.half ? wire.pace : 1;
    const halt = (): void => void ([c.mode, c.t] = ['hold', 0]);
    if (c.order === 'guard' || c.order === 'reserve') {
      walk(c, c.goalX, c.goalZ, gait[c.order] * c.pace, dt, boxes);
      if (Math.hypot(c.goalX - c.x, c.goalZ - c.z) < 0.6) halt();
      return 0;
    }
    const v = (c.order === 'hunt' ? gait.hunt : RUSH.speed) * c.pace * slow * (c.mind.state === 'bound' || c.mind.state === 'retreat' ? 1.08 : 1);
    if (c.care || c.order === 'escort') {
      const far = Math.hypot(c.goalX - c.x, c.goalZ - c.z);
      // 호위는 제자리에 오면 전차와 발을 맞춘다
      walk(c, c.goalX, c.goalZ, c.order === 'escort' ? Math.min(v, far * 3) : v, dt, boxes);
      if (c.care && far < 0.5) halt();
      return 0;
    }
    if (c.spot) {
      walk(c, c.spot.x, c.spot.z, v, dt, boxes);
      c.stop = lipAt(c.x) - 1.4;
      if (Math.hypot(c.spot.x - c.x, c.spot.z - c.z) < 0.55) {
        halt();
        // 닿았으니 여기서 쏘며 다음을 본다
        if (c.mind.state !== 'suppress') enter(c.mind, c.mind.role === 'mg' ? 'suppress' : 'cover');
      } else if (c.t > 7) c.set = false;
      return 0;
    }
    if (c.order === 'hunt') {
      const far = Math.hypot(c.goalX - c.x, c.goalZ - c.z);
      if (far > Math.min(9, c.leash * 0.6)) walk(c, c.goalX, c.goalZ, v, dt, boxes);
      else halt();
      return 0;
    }
    const side = Math.sin(time * 0.9 + c.id * 2.4) * 0.5 + c.veer * 2.6;
    walk(c, c.x + side, c.z + RUSH.speed, v, dt, boxes);
    // 옆으로 트는 것은 잠깐이다
    if (c.veer && c.t > 2.2) [c.veer, c.set] = [0, false];
    c.stop = lipAt(c.x) - 1.4;
    if (c.z >= c.stop) {
      c.z = c.stop;
      enter(c.mind, 'cover');
      [c.mode, c.t] = ['lodge', 0];
    }
    return 0;
  }
  private revive(c: Charger): void {
    const o = c.care!;
    c.care = null;
    c.set = false;
    if (o.mode !== 'downed') return;
    Object.assign(o, { hp: RUSH.wound.hp, mode: 'down', t: 0, saved: true, set: false, left: 1.5 });
    o.mind.state = 'cover';
    o.mind.t = 0;
    this.herd.put(o);
    this.stats.revived++;
    this.events.push({ t: 'revive', at: { x: o.x, y: o.y + 0.9, z: o.z } });
  }
  /** 서로 포개지지 않게 벌린다. 둘레 칸의 이웃만 본다. */
  private spread(): void {
    for (const c of this.men) {
      if (c.hp <= 0 || c.mode === 'leap') continue;
      this.self = c;
      this.herd.near(c.x, c.z, 1.3, this.push);
    }
  }
  private readonly push = (b: Charger): void => {
    const a = this.self;
    // 짝마다 한 번만 민다
    if (b.id <= a.id || b.mode === 'leap' || a.hp <= 0) return;
    const dx = b.x - a.x;
    if (Math.abs(dx) > 0.9 || Math.abs(a.z - b.z) > 0.9) return;
    const n = ((0.9 - Math.abs(dx)) / 2) * (dx < 0 ? -1 : 1);
    a.x -= n;
    b.x += n;
  };
  private shoot(dt: number, time: number, me: Vec3): void {
    if ((this.fireT -= dt) > 0) return;
    // 엄폐해 쏘는 이가 먼저고, 기관총 사수가 가장 자주 쏜다
    let pick: Charger | null = null;
    let sum = 0;
    let guns = 0;
    for (const c of this.men) {
      if (c.hp <= 0 || c.mode === 'leap' || c.care || c.order === 'guard' || c.order === 'reserve' || Math.hypot(c.x - me.x, c.z - me.z) >= RUSH.fire.range) continue;
      const mg = c.mind.role === 'mg' && c.mode === 'hold';
      if (mg) guns++;
      const w = mg ? 4 : c.mode === 'run' ? 1 : 2;
      sum += w;
      if (this.roll() * sum < w) pick = c;
    }
    if (!pick) return;
    this.fireT = (RUSH.fire.every * (0.7 + this.roll() * 0.6)) / (1 + Math.min(1, guns * 0.4));
    pick.shotAt = time;
    this.events.push({ t: 'volley', from: { x: pick.x, y: pick.y + Rush.height(pick) - 0.35, z: pick.z }, who: pick.id });
  }

  static height(c: Charger): number {
    return c.mode === 'down' ? RUSH.lying : c.mode === 'lodge' || (c.mode === 'hold' && c.order !== 'guard') ? RUSH.kneeling : RUSH.tall;
  }
  /** 광선에 가장 먼저 걸리는 적. 스친 적은 제압되고, 엎드리기도 한다(graze가 있을 때). 광선 둘레의 칸만 본다. */
  ray(o: Vec3, d: Vec3, max: number, graze = false): { c: Charger; t: number; head: boolean } | null {
    const flat = d.x * d.x + d.z * d.z;
    let best: { c: Charger; t: number; head: boolean } | null = null;
    if (flat < 1e-6) return null;
    this.herd.along(o.x, o.z, d.x, d.z, max * Math.sqrt(flat), NERVE.near, (c) => {
      const t = ((c.x - o.x) * d.x + (c.z - o.z) * d.z) / flat;
      if (c.hp <= 0 || t <= 0 || t > max) return;
      const side = Math.hypot(o.x + d.x * t - c.x, o.z + d.z * t - c.z);
      const up = o.y + d.y * t - c.y;
      const h = Rush.height(c);
      if (side < RUSH.girth && up > 0 && up < h) {
        if (!best || t < best.t) best = { c, t, head: c.mode !== 'down' && up > h - 0.28 };
      } else if (graze && side < NERVE.near && Math.abs(up - h / 2) < 2) {
        suppress(c.mind, 0.05 * (1 - side / NERVE.near));
        if (c.mode === 'run' && c.order === 'assault' && side < RUSH.duck.near && this.roll() < RUSH.duck.odds * 0.25) [c.mode, c.t] = ['down', 0];
      }
    });
    return best;
  }
  hurt(c: Charger, n: number, by: FellBy, time: number): boolean {
    if (c.hp <= 0) return false;
    // 엄폐물이 총알의 얼마쯤을 받아 낸다. 폭발과 아군의 마무리는 막지 못한다.
    const hit = c.mode === 'hold' && c.spot && (by === 'hmg' || by === 'rifle') ? n * (1 - RUSH.shelter * c.spot.q) : n;
    const over = hit - c.hp;
    c.hp = Math.max(0, c.hp - hit);
    c.hurtAt = time;
    suppress(c.mind, 0.3);
    if (c.hp > 0) return false;
    this.fell(c, by, time, over);
    return true;
  }
  private fell(c: Charger, by: FellBy, time: number, over = Infinity): void {
    const { wound } = RUSH;
    c.care = null;
    this.yieldSpot(c);
    this.herd.drop(c);
    const medic = !c.saved && by !== 'inside' && by !== 'blast' && over < wound.over && this.herd.nearest(c.x, c.z, wound.reach, (o) => o.mind.role === 'medic') && this.roll() < wound.odds;
    Object.assign(c, { hp: 0, mode: medic ? 'downed' : 'dead', diedAt: time });
    c.mind.state = medic ? 'downed' : 'dead';
    if (by !== 'inside') this.stats.felled++;
    this.events.push({ t: 'fell', at: { x: c.x, y: c.y + 0.9, z: c.z }, by, left: this.left });
  }
  /** 폭발에 휩쓸린 수. 둘레에 있던 이들은 제압된다. */
  blast(at: Vec3, r: number, n: number, time: number): number {
    let felled = 0;
    const hit: Charger[] = [];
    this.herd.near(at.x, at.z, r * 2, (c) => void hit.push(c));
    for (const c of hit) {
      const far = Math.hypot(c.x - at.x, c.z - at.z);
      if (far < r && this.hurt(c, n * (1.15 - far / r), 'blast', time)) felled++;
      else suppress(c.mind, 0.45 * (1 - far / (r * 2)));
    }
    return felled;
  }
}
