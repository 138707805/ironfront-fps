import { Grid, type Spotted, type Thinker, type Turns } from './herd';
import { Covers, decide, enter, hear, makeMind, makeSense, patienceOf, roleOf, settle, suppress, walk, type Mind, type Role, type Spot } from './infantry';
import { clamp, yawTo, type Rng, type Vec3 } from './math';
import type { Solid } from './solids';
import { pathAt, pathOf } from './trenchcuas';
import { DEPTH, DUGOUTS, HMG_POSTS, LINE, STEPS, STEP_Y, underRoof } from './trenchmap';

/**
 * 참호를 지키는 아군 경보병. 참호 길 위의 한 자리(s)로만 움직이므로 길찾기 없이 수십 명을 다룬다.
 * 발판에 서서 쏘고, 포격이 오면 덮개로 뛰고, 대전차병은 전차의 옆이 보이는 자리로 옮기고, 명령이 떨어지면 흙둑을 넘어 나간다.
 */
export const GUARD = {
  hp: 100, run: 4.4, field: 4.8,
  /** 걸을 때 중심선에서 비켜 서는 거리와 서로 벌리는 거리(m) */
  aside: 0.45, gap: 0.85,
  /** 흙둑을 오르내리는 시간(초) */
  climb: 0.7,
  /** 대전차병이 노리는 거리, 옆을 보려고 벌리는 거리(m), 다시 쏘기까지(초) */
  at: { range: 34, side: 6, far: 17, every: 9 },
  /** 총을 맞아 쓰러진 뒤 의무병을 기다리는 시간과 돌보는 시간(초) */
  wound: { sec: 18, care: 2.4, hp: 60, reach: 45 },
  /** 이만큼 쉬면 덮개를 떠나 자리로 돌아간다(초) */
  calm: 2.5,
  body: 14,
} as const;

/** 서서 쏠 자리 */
export interface Station extends Vec3 {
  s: number;
  by: number;
}
/** 발판 위의 자리가 먼저고, 모자라면 들판을 보는 참호 벽에 붙는다 */
function stations(): Station[] {
  const out: Station[] = [];
  const add = (x: number, y: number, z: number): void => {
    if (HMG_POSTS.some((h) => Math.hypot(h.x - x, h.z - z) < 1.4)) return;
    out.push({ x, y, z, s: pathOf(x, z).s, by: -1 });
  };
  for (const r of STEPS) for (let x = r.x0 + 0.8; x < r.x1 - 0.5; x += 1.7) add(x, STEP_Y, (r.z0 + r.z1) / 2);
  for (let i = 1; i < LINE.length; i++) {
    const [[x0, z0], [x1, z1]] = [LINE[i - 1]!, LINE[i]!];
    if (z0 !== z1) continue;
    for (let x = x0 + 2; x < x1 - 1.6; x += 2.1) if (!underRoof(x, z0 - 0.6) && !STEPS.some((r) => x > r.x0 - 1 && x < r.x1 + 1 && Math.abs(r.z0 - z0) < 2)) add(x, 0.35, z0 - 0.62);
  }
  return out;
}
/** 덮개 밑의 숨는 자리: 참호 길의 어디서 들어가는지(s)와 안쪽의 두 줄 */
const HOLES = DUGOUTS.map((d) => {
  const x = (d.x0 + d.x1) / 2;
  const z = (d.z0 + d.z1) / 2;
  return { x, z, s: pathOf(x, z).s, wide: d.x1 - d.x0 - 1.4, deep: d.z1 - d.z0 > 4 ? 1.1 : 0.5 };
});

export type GuardMode = 'hide' | 'move' | 'man' | 'climb' | 'field' | 'hold' | 'downed' | 'dead';
export interface Guard extends Vec3, Thinker {
  id: number;
  hp: number;
  yaw: number;
  mode: GuardMode;
  t: number;
  pace: number;
  readonly mind: Mind;
  order: 'hold' | 'sortie';
  /** 참호 길 위의 자리와 가려는 자리 */
  s: number;
  to: Station | null;
  hole: number;
  /** 들판에서 가려는 곳과 엄폐 */
  goalX: number;
  goalZ: number;
  spot: Spot | null;
  left: number;
  care: Guard | null;
  rocketT: number;
  hurtAt: number;
  shotAt: number;
  diedAt: number;
}
export type GuardEvent =
  | { t: 'rocket'; from: Vec3; who: Guard; target: number }
  | { t: 'revive'; at: Vec3 }
  | { t: 'down'; at: Vec3; left: number };
export interface GuardWorld {
  /** 그 자리의 포격 위험 0..1 */
  danger(x: number, z: number): number;
  /** 매복해 옆을 쏠 만한 전차들 */
  prey(): readonly { id: number; x: number; z: number }[];
  /** 가장 가까운 적의 자리 */
  foe(x: number, z: number, r: number): Spotted | null;
}

export class Garrison {
  men: Guard[] = [];
  readonly events: GuardEvent[] = [];
  readonly herd = new Grid<Guard>(5);
  /** 들판 쪽에서 북으로 나아갈 때의 엄폐 */
  readonly covers = new Covers();
  readonly stations = stations();
  world: GuardWorld = { danger: () => 0, prey: () => [], foe: () => null };
  readonly stats = { revived: 0, lost: 0, rockets: 0 };
  private serial = 0;
  private readonly sense = makeSense();
  private self!: Guard;
  private me: Spotted = { x: 0, z: 0 };

  constructor(private readonly roll: Rng, private readonly turns: Turns) {}

  get alive(): Guard[] {
    return this.men.filter((g) => g.hp > 0);
  }
  get count(): number {
    return this.herd.count;
  }
  get out(): number {
    let n = 0;
    for (const g of this.men) if (g.hp > 0 && g.order === 'sortie') n++;
    return n;
  }
  clear(): void {
    this.men = [];
    this.herd.clear();
    for (const s of this.stations) s.by = -1;
    this.events.length = 0;
  }
  /** n명이 될 때까지 덮개에서 불러낸다. 플레이어가 선 덮개에서는 나오지 않는다. */
  call(n: number, me: Spotted): void {
    const holes = HOLES.map((h, i) => ({ h, i })).filter(({ h }) => Math.hypot(h.x - me.x, h.z - me.z) > 9);
    for (let k = this.herd.count; k < n; k++) {
      const { h, i } = holes[this.serial % holes.length]!;
      const role = roleOf(this.serial);
      const id = this.serial++;
      const row = Math.floor(id / holes.length);
      const g: Guard = {
        id, x: h.x + ((row % 4) / 3 - 0.5) * h.wide, y: 0, z: h.z + (row % 2 ? 1 : -1) * h.deep * 0.5, hp: GUARD.hp, yaw: 0, mode: 'hide', t: GUARD.calm, pace: 0.92 + this.roll() * 0.2,
        mind: makeMind(role), thinkT: this.turns.phase(id), order: 'hold', s: h.s, to: null, hole: i, goalX: 0, goalZ: 0, spot: null,
        left: patienceOf(role, this.roll), care: null, rocketT: 1 + this.roll() * 3, hurtAt: -9, shotAt: -9, diedAt: 0,
      };
      this.men.push(g);
      this.herd.put(g);
    }
  }
  /** 가까운 n명이 (x, z)로 치고 나간다. 나간 수를 돌려준다. */
  sortie(n: number, x: number, z: number): number {
    const list = this.men.filter((g) => g.hp > 0 && g.order === 'hold' && g.mind.role !== 'medic').sort((a, b) => Math.abs(a.x - x) - Math.abs(b.x - x)).slice(0, n);
    list.forEach((g, i) => {
      g.order = 'sortie';
      g.goalX = clamp(x + (i - (list.length - 1) / 2) * 2.6, -72, 72);
      g.goalZ = z - (i % 2) * 2;
      g.left = patienceOf(g.mind.role, this.roll) * 1.5;
      this.leave(g);
      this.seat(g, this.pick(g, (s) => 30 - Math.abs(s.x - g.goalX)));
    });
    return list.length;
  }
  /** 들판에 나간 이들을 불러들인다 */
  recall(): void {
    for (const g of this.men) if (g.hp > 0 && g.order === 'sortie') {
      g.order = 'hold';
      if (g.mode !== 'field' && g.mode !== 'hold') continue;
      this.claim(g, null);
      [g.goalX, g.goalZ, g.mode] = [pathAt(g.s).x, pathAt(g.s).z, 'field'];
    }
  }

  step(dt: number, time: number, me: Vec3, boxes: readonly Solid[]): void {
    this.me = me;
    for (const g of this.men) {
      if (g.hp <= 0) {
        if (g.mode === 'downed' && time - g.diedAt > GUARD.wound.sec) [g.mode, g.mind.state] = ['dead', 'dead'];
        continue;
      }
      g.t += dt;
      g.rocketT -= dt;
      settle(g.mind, dt, g.mode === 'hide' || g.mind.state === 'cover');
      if (this.turns.take(g)) this.think(g);
      this.move(g, dt, me, boxes);
      this.herd.put(g);
    }
    this.spread(me);
    if (this.men.length > this.herd.count + GUARD.body) {
      const i = this.men.findIndex((g) => g.mode === 'dead');
      if (i >= 0) this.men.splice(i, 1);
    }
  }

  /* ---------- 판단 ---------- */
  private readonly mates = (o: Guard): void => {
    if (o === this.self) return;
    this.sense.allies++;
    if (o.mind.state === 'suppress' || o.mind.state === 'cover') this.sense.firing++;
  };
  private think(g: Guard): void {
    const { sense: s, world } = this;
    if (g.mode === 'climb' || (g.mode === 'field' && g.order === 'hold')) return;
    if (g.mind.role === 'medic' && this.tend(g)) return;
    const foe = world.foe(g.x, g.z, 42);
    s.hp = g.hp / GUARD.hp;
    s.danger = world.danger(g.x, g.z);
    s.seen = !!foe;
    s.allies = s.firing = 0;
    this.self = g;
    this.herd.near(g.x, g.z, 9, this.mates);
    if (g.order === 'sortie') return this.raid(g, foe);
    s.shielded = g.mode === 'man';
    s.cover = s.shielded ? 0.85 : 0.4;
    const prey = g.mind.role === 'at' ? this.ambush(g) : null;
    s.flank = prey ? 1 : 0;
    // 포격이 떨어지는 동안과 크게 다쳤을 때는 덮개로 뛴다
    if (s.danger > 0.45 || (s.hp < 0.45 && g.mind.supp > 0.3)) return this.hide(g);
    if (g.mode === 'hide' && g.t < GUARD.calm) return;
    if (prey) return;
    const next = decide(g.mind, s);
    if (next === 'retreat') return this.hide(g);
    // 발판에 닿은 뒤에는 쏘고 숙이기를 되풀이하고, 적이 몰린 쪽이 멀면 자리를 옮긴다
    const far = foe && g.to ? Math.abs(foe.x - g.to.x) : 0;
    const taken = !!g.to && g.mode === 'move' && Math.hypot(g.to.x - this.me.x, g.to.z - this.me.z) < 1.2;
    if (!g.to || taken || (far > 20 && g.mode === 'man' && (next === 'bound' || next === 'advance'))) {
      enter(g.mind, g.to ? 'bound' : 'advance');
      const x = foe?.x ?? g.x;
      return this.seat(g, this.pick(g, (q) => 40 - Math.abs(q.x - x) * 1.1 - Math.abs(q.s - g.s) * 0.25 + (q.y >= STEP_Y ? 9 : 0)));
    }
    if (g.mode !== 'man') return;
    enter(g.mind, next === 'suppress' || next === 'cover' ? next : foe ? 'suppress' : 'cover');
    if (foe) g.yaw = yawTo(foe.x - g.x, foe.z - g.z);
    else g.yaw = g.mind.alertT > 0 ? yawTo(g.mind.earX - g.x, g.mind.earZ - g.z) : 0;
  }
  private pick(g: Guard, score: (s: Station) => number): Station | null {
    let best: Station | null = null;
    let top = -Infinity;
    for (const s of this.stations) {
      if (s.by >= 0 && s.by !== g.id) continue;
      // 플레이어가 선 자리는 비켜 준다
      const n = score(s) - (Math.hypot(s.x - this.me.x, s.z - this.me.z) < 1.7 ? 60 : 0);
      if (n > top) [best, top] = [s, n];
    }
    return best;
  }
  private leave(g: Guard): void {
    if (g.to?.by === g.id) g.to.by = -1;
    g.to = null;
  }
  private seat(g: Guard, s: Station | null): void {
    this.leave(g);
    if (!s) return;
    s.by = g.id;
    g.to = s;
    [g.mode, g.t] = ['move', 0];
  }
  private hide(g: Guard): void {
    enter(g.mind, 'retreat');
    if (g.mode === 'hide') {
      // 아직 위험하면 더 기다린다
      if (this.sense.danger > 0.1) g.t = 0;
      return;
    }
    if (g.mode === 'move' && !g.to) return;
    this.leave(g);
    g.hole = HOLES.reduce((a, h, i) => (Math.abs(h.s - g.s) < Math.abs(HOLES[a]!.s - g.s) ? i : a), 0);
    [g.mode, g.t] = ['move', 0];
  }
  /** 대전차병: 다가온 전차의 옆이 보이는 자리로 옮겨 쏜다 */
  private ambush(g: Guard): boolean {
    const { range, side, far, every } = GUARD.at;
    let prey: { id: number; x: number; z: number } | null = null;
    for (const t of this.world.prey()) if (Math.hypot(t.x - g.x, t.z - g.z) < range && (!prey || Math.abs(t.x - g.x) < Math.abs(prey.x - g.x))) prey = t;
    if (!prey) return false;
    const { x, z, id } = prey;
    const off = Math.abs(x - g.x);
    if (g.mode === 'man' && off >= side && off > Math.abs(z - g.z) * 1.05) {
      enter(g.mind, 'flank');
      g.yaw = yawTo(x - g.x, z - g.z);
      if (g.rocketT > 0) return true;
      g.rocketT = every * (0.8 + this.roll() * 0.4);
      this.stats.rockets++;
      this.events.push({ t: 'rocket', from: { x: g.x, y: Math.max(g.y, 0) + 1.55, z: g.z }, who: g, target: id });
      return true;
    }
    if (g.mode === 'move' && g.mind.state === 'flank') return true;
    const at = this.pick(g, (q) => {
      const n = Math.abs(q.x - x);
      return n < side || n > far || n < Math.abs(z - q.z) * 1.1 ? -Infinity : 60 - Math.abs(q.s - g.s);
    });
    if (!at || at === g.to) return false;
    enter(g.mind, 'flank');
    this.seat(g, at);
    return true;
  }
  /** 의무병: 참호에 쓰러진 동료에게 간다 */
  private tend(g: Guard): boolean {
    const { reach } = GUARD.wound;
    if (g.care?.mode !== 'downed') g.care = null;
    if (!g.care) for (const o of this.men) if (o.mode === 'downed' && o.y < DEPTH - 0.2 && Math.abs(o.s - g.s) < reach && !this.men.some((q) => q.care === o)) {
      g.care = o;
      break;
    }
    if (!g.care) return false;
    enter(g.mind, 'bound');
    this.leave(g);
    g.mode = 'move';
    return true;
  }
  /** 들판으로 나간 이의 판단: 엄폐에서 엄폐로, 동료가 쏘는 동안 나아간다 */
  private raid(g: Guard, foe: Spotted | null): void {
    const { sense: s, covers } = this;
    if (g.mode === 'move' || g.mode === 'man') return;
    s.shielded = g.mode === 'hold' && !!g.spot;
    s.cover = g.spot?.q ?? 0;
    s.flank = foe ? clamp(1 - Math.abs(foe.x - g.x) / 10, 0, 1) : 0;
    const there = Math.hypot(g.goalX - g.x, g.goalZ - g.z) < 3;
    const next = there ? (foe ? 'suppress' : 'cover') : g.left <= 0 ? 'advance' : decide(g.mind, s);
    if (foe) g.yaw = yawTo(foe.x - g.x, foe.z - g.z);
    if (next === g.mind.state && (g.mode === 'hold' || g.spot)) return;
    enter(g.mind, next);
    if (next === 'cover' || next === 'suppress') {
      if (!there && g.mode === 'field' && !g.spot) this.claim(g, covers.pick(g.x, g.z, 6, g.id, (q, far) => 0.4 + q.q * 0.6 - far * 0.08));
      if (there) [g.mode, g.t] = ['hold', 0];
      return;
    }
    const back = next === 'retreat' ? 1 : -1;
    const side = next === 'flank' ? Math.sign(g.x - (foe?.x ?? g.goalX)) || 1 : 0;
    const near = (q: Spot): number => Math.hypot(q.x - g.goalX, q.z - g.goalZ);
    const now = Math.hypot(g.goalX - g.x, g.goalZ - g.z);
    this.claim(g, covers.pick(g.x + side * 6, g.z + back * 7, 9, g.id, (q, far) => ((q.z - g.z) * back < 2 || (back < 0 && !side && near(q) > now) ? -1 : 0.5 + q.q * 0.5 - far * 0.02)));
    [g.mode, g.t] = ['field', 0];
  }
  private claim(g: Guard, s: Spot | null): void {
    if (g.spot?.by === g.id) g.spot.by = -1;
    g.spot = s;
    if (s) s.by = g.id;
  }

  /* ---------- 몸 ---------- */
  private toward(g: Guard, x: number, y: number, z: number, v: number, dt: number): number {
    const [dx, dz] = [x - g.x, z - g.z];
    const far = Math.hypot(dx, dz);
    const n = Math.min(far, v * dt);
    if (far > 1e-4) {
      g.x += (dx / far) * n;
      g.z += (dz / far) * n;
      if (far > 0.25) g.yaw = yawTo(dx, dz);
    }
    g.y += clamp(y - g.y, -3 * dt, 3 * dt);
    return far;
  }
  /** 참호 길의 그 자리. 지나는 사람끼리 비키게 가운데에서 조금 벗어난다. */
  private lane(s: number, side: number): { x: number; z: number } {
    const p = pathAt(s);
    const q = pathAt(s + 0.4 > pathOf(66, 0).s ? s - 0.4 : s + 0.4);
    const along = Math.abs(q.x - p.x) > Math.abs(q.z - p.z);
    return along ? { x: p.x, z: p.z + GUARD.aside * side } : { x: p.x + GUARD.aside * side, z: p.z };
  }
  /** 길을 따라 s까지 간다. 길의 끝에 닿았으면 true이고, 그 뒤의 몇 걸음은 부른 쪽이 옮긴다. */
  private follow(g: Guard, s: number, me: Vec3, dt: number): boolean {
    if (Math.abs(s - g.s) <= 0.05) return true;
    const v = GUARD.run * g.pace;
    // 플레이어와 마주치면 반대쪽 벽에 붙는다
    const q = pathOf(me.x, me.z);
    const mid = pathAt(q.s);
    const side = Math.abs(q.s - g.s) < 2.2 && me.y > -0.5 ? (me.x - mid.x + me.z - mid.z > 0 ? -1.35 : 1.35) : Math.sign(s - g.s);
    const at = this.lane(g.s, side);
    // 몸이 길보다 뒤처지면 기다렸다 나아가므로 모퉁이를 가로지르지 않는다
    if (Math.hypot(at.x - g.x, at.z - g.z) < 0.9) g.s += clamp(s - g.s, -v * dt, v * dt);
    this.toward(g, at.x, 0, at.z, v * 1.25, dt);
    return false;
  }
  private move(g: Guard, dt: number, me: Vec3, boxes: readonly Solid[]): void {
    if (g.care && g.mode === 'move') {
      const o = g.care;
      if (this.follow(g, o.s, me, dt) && this.toward(g, o.x + 0.8, 0, o.z, GUARD.run, dt) < 0.9) {
        if (g.t > GUARD.wound.care) this.revive(g);
      } else g.t = 0;
      return;
    }
    if (g.mode === 'hide') {
      g.y += clamp(-g.y, -3 * dt, 3 * dt);
      return;
    }
    if (g.mode === 'man') {
      const st = g.to!;
      this.toward(g, st.x, st.y, st.z, GUARD.run, dt);
      if (g.order === 'sortie') [g.mode, g.t] = ['climb', 0];
      return;
    }
    if (g.mode === 'move') {
      if (g.to) {
        if (this.follow(g, g.to.s, me, dt) && this.toward(g, g.to.x, g.to.y, g.to.z, GUARD.run * 0.8, dt) < 0.12) [g.mode, g.t] = ['man', 0];
        return;
      }
      const h = HOLES[g.hole]!;
      const row = g.id % 8;
      if (this.follow(g, h.s, me, dt) && this.toward(g, h.x + ((row % 4) / 3 - 0.5) * h.wide, 0, h.z + (row > 3 ? 1 : -1) * h.deep * 0.5, GUARD.run * 0.8, dt) < 0.15) [g.mode, g.t] = ['hide', 0];
      return;
    }
    if (g.mode === 'climb') {
      const st = g.to ?? g;
      const k = Math.min(1, g.t / GUARD.climb);
      // 먼저 딛고 올라선 뒤 흙둑을 넘는다
      g.y = (g.to?.y ?? 0) + (DEPTH - (g.to?.y ?? 0)) * Math.min(1, k * 1.8);
      g.z = st.z - 2.1 * Math.max(0, (k - 0.35) / 0.65);
      if (k < 1) return;
      g.z = st.z - 2.1;
      this.leave(g);
      [g.mode, g.t, g.y] = ['field', 0, DEPTH];
      g.mind.state = 'advance';
      return;
    }
    // 들판
    g.y = DEPTH;
    if (g.mode === 'hold') {
      g.left -= dt;
      return;
    }
    const [x, z] = g.spot ? [g.spot.x, g.spot.z] : [g.goalX, g.goalZ];
    walk(g, x, z, GUARD.field * g.pace, dt, boxes);
    if (Math.hypot(x - g.x, z - g.z) > 0.55) return;
    if (g.order === 'hold') return this.home(g);
    [g.mode, g.t] = ['hold', 0];
    if (g.spot) enter(g.mind, g.mind.role === 'mg' ? 'suppress' : 'cover');
  }
  /** 들판에서 돌아와 참호로 내려선다 */
  private home(g: Guard): void {
    g.mode = 'hold';
    this.hide(g);
  }
  private revive(g: Guard): void {
    const o = g.care!;
    g.care = null;
    g.to = null;
    Object.assign(o, { hp: GUARD.wound.hp, mode: 'move', t: 0, to: null });
    o.mind.state = 'retreat';
    o.hole = HOLES.reduce((a, h, i) => (Math.abs(h.s - o.s) < Math.abs(HOLES[a]!.s - o.s) ? i : a), 0);
    this.herd.put(o);
    this.stats.revived++;
    this.events.push({ t: 'revive', at: { x: o.x, y: o.y + 0.9, z: o.z } });
  }
  /** 서로 겹치지 않게 벌리고 플레이어 앞에서는 비켜선다 */
  private spread(me: Vec3): void {
    for (const g of this.men) {
      if (g.hp <= 0 || g.mode === 'climb') continue;
      this.self = g;
      this.herd.near(g.x, g.z, GUARD.gap, this.push);
      const [dx, dz] = [g.x - me.x, g.z - me.z];
      const far = Math.hypot(dx, dz);
      if (far > 0.8 || Math.abs(g.y - me.y) > 1.2) continue;
      // 벽 쪽으로는 밀리지 않게 참호를 따라 비킨다
      const along = g.y < DEPTH - 0.2 ? Math.sign(dx || g.id % 2 - 0.5) : dx / (far || 1);
      g.x += along * (0.82 - far);
      if (g.y >= DEPTH - 0.2) g.z += (dz / (far || 1)) * (0.82 - far);
    }
  }
  private readonly push = (b: Guard): void => {
    const a = this.self;
    if (b.id <= a.id || b.mode === 'climb' || Math.abs(a.y - b.y) > 1) return;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const far = Math.hypot(dx, dz);
    if (far >= GUARD.gap) return;
    const n = (GUARD.gap - far) / 2;
    const [ux, uz] = far > 0.02 ? [dx / far, dz / far] : [1, 0];
    // 자리에 선 이는 밀리지 않는다
    const [ka, kb] = a.mode === 'man' && b.mode !== 'man' ? [0, 2] : b.mode === 'man' && a.mode !== 'man' ? [2, 0] : [1, 1];
    a.x -= ux * n * ka;
    a.z -= uz * n * ka * 0.5;
    b.x += ux * n * kb;
    b.z += uz * n * kb * 0.5;
  };

  /* ---------- 맞고 쓰러짐 ---------- */
  static height(g: Guard): number {
    return g.mode === 'downed' || g.mode === 'dead' ? 0.5 : g.mode === 'hide' || g.mode === 'hold' || (g.mode === 'man' && g.mind.state === 'cover') ? 1.1 : 1.75;
  }
  /** 몸이 들판 위로 나와 총에 맞을 수 있는지 */
  static open(g: Guard): boolean {
    return g.hp > 0 && g.y + Garrison.height(g) > DEPTH + 0.2;
  }
  hurt(g: Guard, n: number, time: number): boolean {
    if (g.hp <= 0) return false;
    g.hp = Math.max(0, g.hp - n * (g.mode === 'hold' && g.spot ? 1 - 0.45 * g.spot.q : 1));
    g.hurtAt = time;
    suppress(g.mind, 0.3);
    if (g.hp > 0) return false;
    this.leave(g);
    this.claim(g, null);
    g.care = null;
    this.herd.drop(g);
    Object.assign(g, { mode: 'downed', diedAt: time, t: 0 });
    g.mind.state = 'downed';
    this.stats.lost++;
    this.events.push({ t: 'down', at: { x: g.x, y: g.y + 0.6, z: g.z }, left: this.herd.count });
    return true;
  }
  blast(at: Vec3, r: number, n: number, time: number): void {
    for (const g of this.men) {
      if (g.hp <= 0 || Math.abs(g.y - at.y) > 2.2 || g.mode === 'hide') continue;
      const far = Math.hypot(g.x - at.x, g.z - at.z);
      if (far < r) this.hurt(g, n * (1.1 - far / r), time);
      else if (far < r * 2) suppress(g.mind, 0.3 * (1 - far / (r * 2)));
    }
  }
  noise(at: Spotted, loud: number): void {
    this.herd.near(at.x, at.z, loud, (g) => void hear(g.mind, g, at, loud));
  }
  /** 쏘고 있는 사람 가운데 (x, z)에 가장 가까운 이 */
  shooter(x: number, z: number): Guard | null {
    let best: Guard | null = null;
    let top = Infinity;
    for (const g of this.men) {
      if (g.hp <= 0 || (g.mode !== 'man' && g.mode !== 'hold' && g.mode !== 'field')) continue;
      // 기관총 사수와 제압 중인 이가 먼저 쏜다
      const far = Math.hypot(g.x - x, g.z - z) - (g.mind.state === 'suppress' ? 8 : 0) - (g.mind.role === 'mg' ? 6 : 0);
      if (far < top) [best, top] = [g, far];
    }
    return best;
  }
  roles(): Record<Role, number> {
    const n: Record<Role, number> = { rifleman: 0, mg: 0, at: 0, medic: 0 };
    for (const g of this.men) if (g.hp > 0) n[g.mind.role]++;
    return n;
  }
}
