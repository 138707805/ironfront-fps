import { SHORE } from './landmap';
import { clamp, dirFromAngles, wrapAngle, yawTo, type Rng, type Vec3 } from './math';
import { levelAt } from './naval';

const DEG = Math.PI / 180;
/** 2연장 대공포. 규칙과 숫자만 있고 화면은 모른다. */
export const AA = {
  /** 교두보와 돌파구 사이, 둘레 6m가 빈 모래밭 */
  post: { x: -15.5, y: 0, z: 0 },
  /** 좌석에 앉은 눈높이 */
  seat: 2.6,
  /** 처음 보는 쪽: 바다(서쪽). 교두보의 깃발이 시야 한가운데를 가리지 않게 조금 북쪽으로 튼다. */
  facing: Math.PI * 0.41,
  pitch: [5 * DEG, 85 * DEG],
  rate: 10,
  speed: 190,
  /** 탄이 사라지기까지(초) */
  life: 2.2,
  spread: 0.006,
  /** 좌석에서 총열까지의 좌우 간격 */
  barrel: 0.42,
  damage: 20,
  /** 한 발에 오르는 과열(%)과 쉬는 동안 초당 식는 양 */
  heat: 2.4,
  cool: 26,
  /** 100%에 닿으면 이만큼 쏘지 못한다 */
  lock: 2.5,
  kill: 100,
  hit: 25,
  /** 이 시간 안에 이어 떨어뜨리면 연속 격추: 두 기째부터 한 단계마다 보너스 */
  streak: { gap: 6, bonus: 50 },
  /** 편대 사이와 마지막 격추 뒤의 숨 고르기 */
  rest: 2,
  outro: 2.6,
  /** 폭탄 한 발에 잃는 아군 티켓 */
  bomb: [10, 15],
  /** 앉을 때 이보다 적게 남았으면 채워 준다 */
  floor: 60,
} as const;

export type PlaneKind = 'raider' | 'heavy' | 'diver';
/** 급강하 폭격기만 폭탄을 두 발 싣는다. 모두 맞아도 티켓 150장이다. */
export const PLANES: Record<PlaneKind, { hp: number; speed: number; r: number; alt: number; bombs: number }> = {
  raider: { hp: 60, speed: 52, r: 6.2, alt: 58, bombs: 0 },
  heavy: { hp: 120, speed: 42, r: 8, alt: 76, bombs: 0 },
  diver: { hp: 80, speed: 48, r: 6.6, alt: 118, bombs: 2 },
};
/** 편대: 구성과 나타나는 방위(yaw). 첫 편대는 좌석이 보는 쪽, 다음은 남서와 북서. */
export const WAVES: readonly { from: number; planes: readonly PlaneKind[] }[] = [
  { from: AA.facing, planes: ['raider', 'raider', 'heavy', 'diver'] },
  { from: Math.PI * 0.72, planes: ['raider', 'diver', 'raider', 'heavy', 'diver'] },
  { from: Math.PI * 0.28, planes: ['raider', 'diver', 'heavy', 'raider', 'diver', 'heavy'] },
];
const FAR = 400;
const RING = 200;
const TURN = 0.6;
const DIVE = { reach: 170, speed: 52, release: 30, climb: 17 } as const;
const BOMB_SEC = 1.1;
/** 폭격이 노리는 자리: 진지 둘레의 아군 집결지 */
const MARKS = [[-29, 3], [-24, -13], [-23, 14], [-6, -9], [-34, -6], [-8, 11]] as const;

export type PlaneState = 'cruise' | 'dive' | 'climb' | 'falling' | 'gone';
export interface Plane extends Vec3 {
  id: number;
  kind: PlaneKind;
  hp: number;
  alive: boolean;
  state: PlaneState;
  vx: number;
  vy: number;
  vz: number;
  /** 향하는 곳 */
  tx: number;
  ty: number;
  tz: number;
  bombs: number;
  mark: { x: number; z: number };
}
export interface Shot extends Vec3 {
  vx: number;
  vy: number;
  vz: number;
  left: number;
}
export interface Bomb extends Vec3 {
  from: Vec3;
  x1: number;
  z1: number;
  left: number;
}
export type AAEvent =
  | { t: 'shot'; side: 1 | -1 }
  | { t: 'overheat' }
  | { t: 'cooled' }
  | { t: 'wave'; no: number; count: number }
  | { t: 'dive'; plane: Plane }
  | { t: 'release'; plane: Plane }
  | { t: 'bomb'; x: number; z: number; loss: number }
  | { t: 'hit'; plane: Plane }
  | { t: 'kill'; plane: Plane; streak: number; left: number; saved: boolean }
  | { t: 'crash'; x: number; y: number; z: number; water: boolean }
  | { t: 'done' }
  | { t: 'fail' };

/** 등속으로 나는 표적을 맞히려면 지금 겨눠야 할 점. t는 탄이 닿기까지의 시간, 따라잡지 못하면 null. */
export function leadPoint(from: Vec3, p: Vec3, v: Vec3, speed: number): (Vec3 & { t: number }) | null {
  const [dx, dy, dz] = [p.x - from.x, p.y - from.y, p.z - from.z];
  const a = v.x * v.x + v.y * v.y + v.z * v.z - speed * speed;
  const b = 2 * (dx * v.x + dy * v.y + dz * v.z);
  const c = dx * dx + dy * dy + dz * dz;
  const q = b * b - 4 * a * c;
  if (a >= 0 || q < 0) return null;
  const t = (-b - Math.sqrt(q)) / (2 * a);
  return { x: p.x + v.x * t, y: p.y + v.y * t, z: p.z + v.z * t, t };
}
export const velocityOf = (p: Plane): Vec3 => ({ x: p.vx, y: p.vy, z: p.vz });
export const streakBonus = (n: number): number => Math.max(0, n - 1) * AA.streak.bonus;

export class AntiAir {
  yaw: number = AA.facing;
  pitch = 0.35;
  trigger = false;
  heat = 0;
  /** 과열로 묶인 남은 시간 */
  lock = 0;
  score = 0;
  kills = 0;
  shotsFired = 0;
  shotsHit = 0;
  streak = 0;
  bestStreak = 0;
  /** 시작한 편대 수 */
  wave = 0;
  readonly waves = WAVES.length;
  total = WAVES.reduce((n, w) => n + w.planes.length, 0);
  tickets: number;
  lost = 0;
  done = false;
  failed = false;
  planes: Plane[] = [];
  readonly shots: Shot[] = [];
  readonly bombs: Bomb[] = [];
  events: AAEvent[] = [];
  time = 0;
  private wait = 0;
  private side: 1 | -1 = 1;
  private killAt = -99;
  /** 다음 편대나 마무리까지 */
  private rest = 0.6;
  private ids = 0;

  constructor(tickets: number, private readonly rng: Rng) {
    this.tickets = Math.max(AA.floor, tickets);
  }

  get overheated(): boolean {
    return this.lock > 0;
  }
  get over(): boolean {
    return this.done || this.failed;
  }
  get firing(): boolean {
    return this.trigger && !this.overheated && !this.over;
  }
  get alive(): Plane[] {
    return this.planes.filter((p) => p.alive);
  }
  get accuracy(): number {
    return this.shotsFired ? this.shotsHit / this.shotsFired : 0;
  }
  get eye(): Vec3 {
    return { ...AA.post, y: AA.post.y + AA.seat };
  }
  /** 내리꽂는 중이거나 폭탄이 떨어지고 있는, 가장 급한 기체 */
  get diving(): Plane | null {
    return this.alive.filter((p) => p.state === 'dive').sort((a, b) => a.y - b.y)[0] ?? null;
  }
  aim(yaw: number, pitch: number): void {
    this.yaw = wrapAngle(yaw);
    this.pitch = clamp(pitch, ...AA.pitch);
  }
  leadOf(p: Plane): (Vec3 & { t: number }) | null {
    return leadPoint(this.eye, p, velocityOf(p), AA.speed);
  }
  /** 화면 한가운데에 가장 가까운 기체. 내리꽂는 기체는 그만큼 앞세운다. */
  get focus(): Plane | null {
    const d = dirFromAngles(this.yaw, this.pitch);
    const e = this.eye;
    const off = (p: Plane): number => {
      const l = Math.hypot(p.x - e.x, p.y - e.y, p.z - e.z);
      return Math.acos(clamp(((p.x - e.x) * d.x + (p.y - e.y) * d.y + (p.z - e.z) * d.z) / l, -1, 1)) - (p.state === 'dive' ? 0.3 : 0);
    };
    return this.alive.sort((a, b) => off(a) - off(b))[0] ?? null;
  }

  step(dt: number): void {
    if (this.over) return this.settle(dt);
    const n = Math.max(1, Math.ceil(dt * 30));
    for (let i = 0; i < n && !this.over; i++) this.tick(dt / n);
  }
  /** 끝난 뒤에는 남은 것들만 마저 떨어진다 */
  private settle(dt: number): void {
    this.time += dt;
    this.fly(dt);
  }

  private tick(dt: number): void {
    this.time += dt;
    this.gun(dt);
    this.hitTest(dt);
    this.fly(dt);
    this.drop(dt);
    if (this.failed || this.alive.length) return;
    // 편대가 비었다: 잠깐 쉬고 다음 편대, 마지막이었으면 마무리
    this.rest -= dt;
    if (this.rest > 0) return;
    if (this.wave < WAVES.length) this.launch();
    else {
      this.done = true;
      this.events.push({ t: 'done' });
    }
  }

  private gun(dt: number): void {
    if (this.overheated) {
      this.lock = Math.max(0, this.lock - dt);
      this.heat = 100 * (this.lock / AA.lock);
      if (!this.overheated) this.events.push({ t: 'cooled' });
      return;
    }
    this.wait -= dt;
    if (!this.firing) {
      this.wait = Math.max(0, this.wait);
      this.heat = Math.max(0, this.heat - AA.cool * dt);
      return;
    }
    if (this.wait > 1e-6) return;
    this.wait += 1 / AA.rate;
    this.shoot();
    this.heat = Math.min(100, this.heat + AA.heat);
    if (this.heat < 100) return;
    this.lock = AA.lock;
    this.events.push({ t: 'overheat' });
  }
  private shoot(): void {
    const s = (this.side = this.side === 1 ? -1 : 1);
    const jitter = (): number => (this.rng() * 2 - 1) * AA.spread;
    const d = dirFromAngles(this.yaw + jitter(), this.pitch + jitter());
    const e = this.eye;
    // 오른쪽 방향은 시선을 수평으로 90도 돌린 것
    const r = { x: Math.cos(this.yaw), z: -Math.sin(this.yaw) };
    this.shots.push({
      x: e.x + d.x * 2.4 + r.x * AA.barrel * s, y: e.y + d.y * 2.4 - 0.25, z: e.z + d.z * 2.4 + r.z * AA.barrel * s,
      vx: d.x * AA.speed, vy: d.y * AA.speed, vz: d.z * AA.speed, left: AA.life,
    });
    this.shotsFired++;
    this.events.push({ t: 'shot', side: s });
  }
  /** 이번 틱 동안 탄과 기체가 가장 가까워지는 거리로 명중을 가린다. 탄이 한 틱에 6m를 가도 뚫고 지나가지 않는다. */
  private hitTest(dt: number): void {
    for (const s of [...this.shots]) {
      const hit = this.alive.find((p) => {
        const [x, y, z] = [s.x - p.x, s.y - p.y, s.z - p.z];
        const [vx, vy, vz] = [s.vx - p.vx, s.vy - p.vy, s.vz - p.vz];
        const t = clamp(-(x * vx + y * vy + z * vz) / (vx * vx + vy * vy + vz * vz), 0, dt);
        return Math.hypot(x + vx * t, y + vy * t, z + vz * t) <= PLANES[p.kind].r;
      });
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.z += s.vz * dt;
      s.left -= dt;
      if (hit || s.left <= 0) this.shots.splice(this.shots.indexOf(s), 1);
      if (!hit) continue;
      this.shotsHit++;
      this.hurt(hit, AA.damage);
    }
  }
  /** 명중 한 발의 점수까지 센다 */
  hurt(p: Plane, dmg: number): void {
    if (!p.alive) return;
    this.score += AA.hit;
    p.hp = Math.max(0, p.hp - dmg);
    this.events.push({ t: 'hit', plane: p });
    if (p.hp > 0) return;
    const saved = p.state === 'dive';
    p.alive = false;
    p.state = 'falling';
    this.kills++;
    this.streak = this.time - this.killAt <= AA.streak.gap ? this.streak + 1 : 1;
    this.killAt = this.time;
    this.bestStreak = Math.max(this.bestStreak, this.streak);
    this.score += AA.kill + streakBonus(this.streak);
    this.events.push({ t: 'kill', plane: p, streak: this.streak, left: this.total - this.kills, saved });
    if (!this.alive.length) this.rest = this.wave < WAVES.length ? AA.rest : AA.outro;
  }

  private fly(dt: number): void {
    for (const p of this.planes) {
      if (p.state === 'gone') continue;
      if (p.state === 'falling') this.fall(p, dt);
      else this.steer(p, dt);
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.state !== 'falling' || p.y > levelAt(p.x)) continue;
      p.state = 'gone';
      this.events.push({ t: 'crash', x: p.x, y: levelAt(p.x), z: p.z, water: p.x < SHORE });
    }
  }
  private fall(p: Plane, dt: number): void {
    // 나선으로 돌며 떨어진다
    const yaw = yawTo(p.vx, p.vz) + 1.9 * dt;
    const v = Math.hypot(p.vx, p.vz) * (1 - 0.25 * dt);
    [p.vx, p.vz] = [-Math.sin(yaw) * v, -Math.cos(yaw) * v];
    p.vy = Math.max(-58, p.vy - 24 * dt);
  }
  private steer(p: Plane, dt: number): void {
    const { speed, alt } = PLANES[p.kind];
    if (p.state === 'dive') {
      if (p.y > DIVE.release) return;
      p.bombs--;
      this.bombs.push({ x: p.x, y: p.y, z: p.z, from: { x: p.x, y: p.y, z: p.z }, x1: p.mark.x, z1: p.mark.z, left: BOMB_SEC });
      this.events.push({ t: 'release', plane: p });
      p.state = 'climb';
      this.route(p);
      return;
    }
    if (p.state === 'climb' && p.y > alt * 0.8) p.state = 'cruise';
    if (p.state === 'cruise' && p.bombs > 0 && p.y > alt * 0.8 && Math.hypot(p.mark.x - p.x, p.mark.z - p.z) < DIVE.reach) {
      const [dx, dy, dz] = [p.mark.x - p.x, -p.y, p.mark.z - p.z];
      const k = DIVE.speed / Math.hypot(dx, dy, dz);
      Object.assign(p, { state: 'dive', vx: dx * k, vy: dy * k, vz: dz * k });
      this.events.push({ t: 'dive', plane: p });
      return;
    }
    if (Math.hypot(p.tx - p.x, p.tz - p.z) < 50) this.route(p);
    const now = yawTo(p.vx, p.vz);
    const yaw = now + clamp(wrapAngle(yawTo(p.tx - p.x, p.tz - p.z) - now), -TURN * dt, TURN * dt);
    p.vy += (clamp((p.ty - p.y) * 0.5, -10, DIVE.climb) - p.vy) * Math.min(1, dt * 2.5);
    const flat = Math.sqrt(Math.max(1, speed * speed - p.vy * p.vy));
    p.vx = -Math.sin(yaw) * flat;
    p.vz = -Math.cos(yaw) * flat;
  }
  /** 진지 위를 가로질러 맞은편으로 빠지는 다음 길. 떨어질 때까지 되돌아온다. */
  private route(p: Plane): void {
    const { post } = AA;
    const a = Math.atan2(p.z - post.z, p.x - post.x) + Math.PI + (this.rng() * 2 - 1) * 0.55;
    p.tx = post.x + Math.cos(a) * RING;
    p.tz = post.z + Math.sin(a) * RING;
    p.ty = PLANES[p.kind].alt * (0.9 + this.rng() * 0.3);
    const [x, z] = MARKS[Math.floor(this.rng() * MARKS.length)]!;
    p.mark = { x, z };
  }

  private drop(dt: number): void {
    for (const b of [...this.bombs]) {
      b.left -= dt;
      const k = 1 - Math.max(0, b.left) / BOMB_SEC;
      b.x = b.from.x + (b.x1 - b.from.x) * k;
      b.y = b.from.y * (1 - k * (0.45 + 0.55 * k));
      b.z = b.from.z + (b.z1 - b.from.z) * k;
      if (b.left > 0) continue;
      this.bombs.splice(this.bombs.indexOf(b), 1);
      const loss = Math.min(this.tickets, AA.bomb[0] + Math.round(this.rng() * (AA.bomb[1] - AA.bomb[0])));
      this.tickets -= loss;
      this.lost += loss;
      this.events.push({ t: 'bomb', x: b.x1, z: b.z1, loss });
      if (this.tickets > 0) continue;
      this.failed = true;
      this.trigger = false;
      this.events.push({ t: 'fail' });
      return;
    }
  }

  private launch(): void {
    const w = WAVES[this.wave++]!;
    this.planes = this.planes.filter((p) => p.state !== 'gone');
    // 쐐기꼴: 앞장선 기체의 뒤로 좌우 번갈아 물러선다
    w.planes.forEach((kind, i) => this.enter(kind, w.from, (i % 2 ? 1 : -1) * ((i + 1) >> 1) * 17, ((i + 1) >> 1) * 16));
    this.events.push({ t: 'wave', no: this.wave, count: w.planes.length });
  }
  private enter(kind: PlaneKind, from: number, side: number, back: number, dist = FAR): Plane {
    const { hp, speed, alt, bombs } = PLANES[kind];
    const d = dirFromAngles(from, 0);
    const p: Plane = {
      id: ++this.ids, kind, hp, alive: true, state: 'cruise', bombs, mark: { x: 0, z: 0 }, tx: 0, ty: 0, tz: 0,
      x: AA.post.x + d.x * (dist + back) + d.z * side, y: alt + (this.ids % 3) * 5, z: AA.post.z + d.z * (dist + back) - d.x * side,
      vx: -d.x * speed, vy: 0, vz: -d.z * speed,
    };
    this.route(p);
    this.planes.push(p);
    return p;
  }

  /* ---------- 자동 검증용 ---------- */
  /** 지금 편대에 한 기를 더한다. 정면 170m 앞에서 날아온다. */
  spawn(kind: PlaneKind = 'raider'): Plane {
    this.total++;
    return this.enter(kind, this.yaw, 0, 0, 170);
  }
  /** n기를 떨어뜨린다. 떨어뜨린 수를 돌려준다. */
  shootDown(n = 1): number {
    const list = this.alive.slice(0, n);
    for (const p of list) this.hurt(p, p.hp);
    return list.length;
  }
  /** 남은 편대까지 모두 떨어뜨린다 */
  complete(): void {
    while (!this.over) {
      if (this.alive.length) this.shootDown(this.alive.length);
      if (this.wave < WAVES.length) this.launch();
      else {
        this.done = true;
        this.events.push({ t: 'done' });
      }
    }
  }
  /** 남은 티켓을 모두 잃는다 */
  collapse(): void {
    this.lost += this.tickets;
    this.tickets = 0;
    this.failed = true;
    this.trigger = false;
    this.events.push({ t: 'fail' });
  }
}
