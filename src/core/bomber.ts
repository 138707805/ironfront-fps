import { angleOf, clockAt, flyRound, gap, leadOf, len, sub, turnToward, unit, type Mover, type Round } from './flight';
import type { WingGunners } from './gunners';
import type { LossPlan } from './losses';
import { clamp, dirFromAngles, wrapAngle, type Rng, type Vec3 } from './math';

const DEG = Math.PI / 180;
/** 제6막 폭격기 엄호 사수. 좌표는 편대와 함께 나는 틀이고, 앞이 -z다. */
export const BOMBER = {
  /** 위쪽 회전 터렛에 앉은 눈 */
  eye: { x: 0, y: 2.5, z: 3.4 },
  pitch: [-16 * DEG, 80 * DEG],
  /** 터렛이 도는 빠르기(초당 라디안) */
  slew: 3.4,
  rate: 14,
  speed: 300,
  life: 2,
  spread: 0.0045,
  barrel: 0.34,
  damage: 16,
  heat: 1.9,
  cool: 32,
  lock: 2.4,
  formation: 100,
  /** 적 요격기 */
  hp: 60,
  r: 4.4,
  pace: 74,
  turn: 0.95,
  far: 600,
  /** 사격 거리와 비켜 나가는 거리, 다시 돌아서는 거리 */
  fire: 300,
  near: 62,
  back: 330,
  /** 쏘는 동안 편대가 초당 잃는 내구도 */
  sting: 1.6,
  rest: 2.4,
  /** 폭격 지점을 지나는 동안의 긴 쉼 */
  run: 7,
  limit: 34,
  outro: 3.2,
} as const;
/** 함께 나는 폭격기: 내 기체에서 본 자리 */
export const MATES: readonly Vec3[] = [{ x: -31, y: 5, z: -20 }, { x: 33, y: -1, z: -4 }, { x: -36, y: -5, z: 30 }, { x: 25, y: 13, z: 38 }];
/** 아군 오사: 한 발의 손해와, 연기·화재·추락으로 넘어가는 누적 손해(0~100) */
export const FRIENDLY = { damage: 2.5, smoke: 25, fire: 60, max: 100 } as const;
/** 동료 기체의 실루엣: 날개, 동체, 꼬리날개를 감싸는 상자. 가운데와 반폭(m). */
const HULL: readonly { at: Vec3; half: Vec3 }[] = [
  { at: { x: 0, y: 0.3, z: -1.5 }, half: { x: 15, y: 1.5, z: 4 } },
  { at: { x: 0, y: 0.4, z: 1.8 }, half: { x: 2, y: 2.4, z: 13.4 } },
  { at: { x: 0, y: 1.5, z: 12.2 }, half: { x: 6, y: 2.4, z: 1.8 } },
];
const AXES = ['x', 'y', 'z'] as const;
/** 이번 걸음에 a에서 b로 간 탄이 그 동료의 몸을 지나는지 */
export const crosses = (a: Vec3, b: Vec3, mate: Vec3): boolean => HULL.some(({ at, half }) => {
  let [from, to] = [0, 1];
  for (const k of AXES) {
    const [p, d] = [a[k] - mate[k] - at[k], b[k] - a[k]];
    const [q, r] = [(-half[k] - p) / d, (half[k] - p) / d];
    if (!d && Math.abs(p) > half[k]) return false;
    if (!d) continue;
    from = Math.max(from, Math.min(q, r));
    to = Math.min(to, Math.max(q, r));
  }
  return from <= to;
});
export type FriendlyStage = '' | 'smoke' | 'fire' | 'down';
export const scarOf = (damage: number): FriendlyStage => (damage >= FRIENDLY.max ? 'down' : damage >= FRIENDLY.fire ? 'fire' : damage >= FRIENDLY.smoke ? 'smoke' : '');
/** 첫 파도가 나타난 뒤 떨어져 나가는 동료(MATES의 차례). 누가 어떻게 쏘든 같은 때에 맞는다. */
export const WING_LOSS: readonly LossPlan[] = [{ id: 0, at: 10, side: 1 }, { id: 1, at: 25, side: -1 }];
/** 동료 한 기가 떨어질 때 편대 내구도가 줄어드는 만큼. 이것만으로 실패하지는 않는다. */
export const WING_COST = 5;
/** 파도: 나타나는 방위(yaw, 왼쪽 +)와 높이 각, 그 자리에서 오는 수 */
export const BOMBER_WAVES: readonly (readonly { from: number; up: number; n: number }[])[] = [
  [{ from: 0, up: 0.34, n: 3 }],
  [{ from: 1.05, up: 0.2, n: 2 }, { from: -1.05, up: 0.28, n: 2 }],
  [{ from: -1.57, up: 0.12, n: 4 }],
  [{ from: 1.75, up: 0.42, n: 4 }],
  [{ from: 0.4, up: 0.3, n: 3 }, { from: Math.PI, up: 0.24, n: 2 }],
  [{ from: 2.7, up: 0.36, n: 2 }, { from: -2.7, up: 0.36, n: 2 }],
];
export const BOMBER_TOTAL = BOMBER_WAVES.flat().reduce((n, g) => n + g.n, 0);
/** 이 파도를 막으면 활주로 위다 */
export const BOMB_RUN = 4;
/** 폭탄 투하: 활주로까지 다가가는 시간, 투하 지점을 지나는 시간(초), 놓치면 잃는 편대 내구도 */
export const SIGHT = { lead: 3.2, open: 6, miss: 10 } as const;
export type SightStage = 'approach' | 'open' | 'dropped' | 'missed';

export type RaiderState = 'attack' | 'break' | 'turn' | 'falling' | 'gone';
export interface Raider extends Mover {
  id: number;
  hp: number;
  alive: boolean;
  state: RaiderState;
  /** 노리는 폭격기: 0이 내 기체, 1부터 MATES */
  mark: number;
  /** 비켜 나갈 쪽 */
  out: Vec3;
  t: number;
  firing: boolean;
}
export interface Flak extends Vec3 {
  size: number;
}
export type BomberEvent =
  | { t: 'shot'; side: 1 | -1 }
  /** approach: 투하 지점으로 들어선다, open: 지금 누르면 떨어진다, missed: 지나쳤다, bombs: 내가 떨어뜨렸다 */
  | { t: 'overheat' | 'cooled' | 'approach' | 'open' | 'missed' | 'bombs' | 'done' | 'fail' }
  | { t: 'wave'; no: number; count: number; clock: number }
  | { t: 'hit'; who: Raider; at: Vec3 }
  /** by: 떨어뜨린 동료의 차례. 내가 떨어뜨렸으면 없다. */
  | { t: 'kill'; who: Raider; left: number; by?: number }
  | { t: 'gun'; who: Raider; to: Vec3 }
  | { t: 'formation'; hp: number }
  | { t: 'friendly'; id: number; at: Vec3; damage: number }
  | { t: 'friendlystage'; id: number; stage: Exclude<FriendlyStage, ''> }
  | { t: 'flak'; at: Flak };

export class Bomber {
  time = 0;
  yaw = 0;
  pitch = 0.2;
  /** 겨누려는 곳. 터렛이 뒤따라 돈다. */
  want = { yaw: 0, pitch: 0.2 };
  trigger = false;
  heat = 0;
  lock = 0;
  formation: number = BOMBER.formation;
  wave = 0;
  readonly waves = BOMBER_WAVES.length;
  total = BOMBER_TOTAL;
  kills = 0;
  shotsFired = 0;
  shotsHit = 0;
  raiders: Raider[] = [];
  readonly rounds: Round[] = [];
  done = false;
  failed = false;
  /** 폭탄을 떨어뜨렸는지 */
  bombed = false;
  /** 폭격 조준. 아직 그 파도가 아니면 null. */
  sight: { stage: SightStage; t: number } | null = null;
  /** 떨어뜨린 폭탄이 표적 가운데에 얼마나 가까운지 0..1 */
  precision = 0;
  /** 떨어져 나간 동료. 적기는 빈자리 대신 내 기체를 노린다. */
  readonly gone = new Set<number>();
  /** 내 총에 맞은 동료들의 누적 손해와 맞은 횟수. 적기가 깎는 편대 내구도와는 따로 센다. */
  readonly friendly = { damage: MATES.map(() => 0), hits: 0, downed: 0, failed: false };
  /** 동료 폭격기의 사수들. 붙이지 않으면 나만 쏜다. */
  gunners: WingGunners | null = null;
  /** 동료 사수들이 떨어뜨린 수. kills와 합하면 total이 된다. */
  wingKills = 0;
  events: BomberEvent[] = [];
  private wait = 0;
  private side: 1 | -1 = 1;
  private rest = 2.6;
  private waveT = 0;
  private flakT = 1;
  private ids = 0;
  private hurtT = 0;

  constructor(private readonly rng: Rng) {}

  get over(): boolean {
    return this.done || this.failed;
  }
  get overheated(): boolean {
    return this.lock > 0;
  }
  get firing(): boolean {
    return this.trigger && !this.overheated && !this.over;
  }
  get alive(): Raider[] {
    return this.raiders.filter((p) => p.alive);
  }
  get accuracy(): number {
    return this.shotsFired ? this.shotsHit / this.shotsFired : 0;
  }
  get status(): '과열' | '식는 중' | '사격 가능' {
    return this.overheated ? '과열' : this.heat > 4 && !this.firing ? '식는 중' : '사격 가능';
  }
  /** 투하 창: 열렸는지, 닫히기까지와 열리기까지 남은 시간(초), 표적이 조준선을 지나는 자리 -1..1 */
  get dropWindow(): { open: boolean; left: number; lead: number; mark: number } {
    const s = this.sight;
    const open = s?.stage === 'open';
    return { open, left: open ? SIGHT.open - s.t : 0, lead: s?.stage === 'approach' ? SIGHT.lead - s.t : 0, mark: open ? (s.t / SIGHT.open) * 2 - 1 : -1 };
  }
  /** 폭탄을 떨어뜨린다. 투하 지점 위가 아니면 false. */
  drop(): boolean {
    if (!this.dropWindow.open || this.over) return false;
    this.precision = 1 - Math.abs(this.dropWindow.mark);
    this.sight = { stage: 'dropped', t: 0 };
    this.bombed = true;
    this.rest = BOMBER.run;
    this.events.push({ t: 'bombs' });
    return true;
  }
  aim(yaw: number, pitch: number): void {
    this.want = { yaw: wrapAngle(yaw), pitch: clamp(pitch, ...BOMBER.pitch) };
  }
  lead(p: Raider): (Vec3 & { t: number }) | null {
    return leadOf(BOMBER.eye, p, BOMBER.speed);
  }
  /** 조준선에 가장 가까운 적기 */
  get focus(): Raider | null {
    const d = dirFromAngles(this.yaw, this.pitch);
    const off = (p: Raider): number => angleOf(sub(p, BOMBER.eye), d) + gap(p, BOMBER.eye) / 2400;
    return this.alive.sort((a, b) => off(a) - off(b))[0] ?? null;
  }
  /** 편대에 가장 가까이 다가온, 뒤나 옆의 적기 방향(시) */
  get threat(): number | null {
    const near = this.alive.filter((p) => p.state === 'attack' && len(p) < BOMBER.fire * 1.5).sort((a, b) => len(a) - len(b))[0];
    return near ? clockAt(Math.atan2(-near.x, -near.z)) : null;
  }

  step(dt: number): void {
    const n = Math.max(1, Math.ceil(dt * 30));
    for (let i = 0; i < n; i++) this.tick(dt / n);
  }
  private tick(dt: number): void {
    this.time += dt;
    this.slew(dt);
    this.gun(dt);
    this.shoot(dt);
    this.gunners?.step(dt, this);
    for (const p of this.raiders) this.fly(p, dt);
    if (this.over) return;
    if ((this.flakT -= dt) <= 0) this.flak();
    if (this.pass(dt)) return;
    this.waveT += dt;
    const alive = this.alive.length;
    if (alive && (this.waveT < BOMBER.limit || this.wave >= this.waves)) return;
    if ((this.rest -= dt) > 0 && !alive) return;
    // 네 번째 파도를 다 막지 못했어도 활주로는 지나간다
    if (this.wave === BOMB_RUN && !this.sight) return this.approach();
    if (this.wave < this.waves) return this.launch();
    if (alive) return;
    this.done = true;
    this.trigger = false;
    this.events.push({ t: 'done' });
  }
  private approach(): void {
    this.sight = { stage: 'approach', t: 0 };
    this.events.push({ t: 'approach' });
  }
  /** 활주로 위를 지난다. 그동안은 다음 파도가 오지 않는다. */
  private pass(dt: number): boolean {
    const s = this.sight;
    if (s?.stage !== 'approach' && s?.stage !== 'open') return false;
    s.t += dt;
    if (s.stage === 'approach' && s.t >= SIGHT.lead) {
      this.sight = { stage: 'open', t: 0 };
      this.events.push({ t: 'open' });
    } else if (s.stage === 'open' && s.t >= SIGHT.open) {
      this.sight = { stage: 'missed', t: 0 };
      this.rest = BOMBER.rest;
      this.events.push({ t: 'missed' });
      // 살아남은 활주로의 대공포가 편대를 긁는다. 이것만으로 지지는 않는다.
      this.damageFormation(Math.min(SIGHT.miss, this.formation - 1));
    }
    return true;
  }
  private slew(dt: number): void {
    const max = BOMBER.slew * dt;
    this.yaw = wrapAngle(this.yaw + clamp(wrapAngle(this.want.yaw - this.yaw), -max, max));
    this.pitch += clamp(this.want.pitch - this.pitch, -max, max);
  }

  private gun(dt: number): void {
    if (this.overheated) {
      this.lock = Math.max(0, this.lock - dt);
      this.heat = 100 * (this.lock / BOMBER.lock);
      if (!this.overheated) this.events.push({ t: 'cooled' });
      return;
    }
    this.wait -= dt;
    if (!this.firing) {
      this.wait = Math.max(0, this.wait);
      this.heat = Math.max(0, this.heat - BOMBER.cool * dt);
      return;
    }
    while (this.wait <= 1e-6 && !this.overheated) {
      this.wait += 1 / BOMBER.rate;
      this.round();
      this.heat = Math.min(100, this.heat + BOMBER.heat);
      if (this.heat >= 100) this.overheat();
    }
  }
  /** 과열로 잠근다 */
  overheat(): void {
    this.heat = 100;
    this.lock = BOMBER.lock;
    this.events.push({ t: 'overheat' });
  }
  private round(): void {
    const s = (this.side = this.side === 1 ? -1 : 1);
    const jitter = (): number => (this.rng() * 2 - 1) * BOMBER.spread;
    const d = dirFromAngles(this.yaw + jitter(), this.pitch + jitter());
    const { eye, barrel, speed, life } = BOMBER;
    const [rx, rz] = [Math.cos(this.yaw) * barrel * s, -Math.sin(this.yaw) * barrel * s];
    this.rounds.push({ x: eye.x + d.x * 2.6 + rx, y: eye.y + d.y * 2.6 - 0.3, z: eye.z + d.z * 2.6 + rz, vx: d.x * speed, vy: d.y * speed, vz: d.z * speed, left: life });
    this.shotsFired++;
    this.events.push({ t: 'shot', side: s });
  }
  private shoot(dt: number): void {
    for (const s of [...this.rounds]) {
      const was = { x: s.x, y: s.y, z: s.z };
      const hit = flyRound(s, dt, this.alive, () => BOMBER.r);
      const mate = hit ? -1 : MATES.findIndex((m, id) => !this.gone.has(id) && crosses(was, s, m));
      if (hit || mate >= 0 || s.left <= 0) this.rounds.splice(this.rounds.indexOf(s), 1);
      if (mate >= 0) this.wound(mate, FRIENDLY.damage, was);
      if (!hit) continue;
      this.shotsHit++;
      this.events.push({ t: 'hit', who: hit, at: { x: s.x, y: s.y, z: s.z } });
      this.hurt(hit, BOMBER.damage);
    }
  }
  /** 내 탄이 동료를 맞혔다. 연기, 화재를 거쳐 다 깎이면 떨어지고 임무는 실패다. */
  wound(id: number, n: number, at: Vec3 = MATES[id]!): boolean {
    if (this.over || this.gone.has(id) || !MATES[id]) return false;
    const f = this.friendly;
    const was = scarOf(f.damage[id]!);
    f.damage[id] = Math.min(FRIENDLY.max, f.damage[id]! + n);
    f.hits++;
    this.events.push({ t: 'friendly', id, at: { x: at.x, y: at.y, z: at.z }, damage: f.damage[id]! });
    const stage = scarOf(f.damage[id]!);
    if (stage !== was && stage) this.events.push({ t: 'friendlystage', id, stage });
    if (stage !== 'down') return true;
    f.downed++;
    f.failed = this.failed = true;
    this.trigger = false;
    this.gone.add(id);
    this.events.push({ t: 'fail' });
    return true;
  }
  /** by: 쏜 동료의 차례 */
  hurt(p: Raider, dmg: number, by?: number): void {
    if (!p.alive) return;
    p.hp = Math.max(0, p.hp - dmg);
    if (p.hp > 0) return;
    p.alive = p.firing = false;
    p.state = 'falling';
    p.t = 0;
    if (by === undefined) this.kills++;
    else this.wingKills++;
    this.events.push({ t: 'kill', who: p, left: this.total - this.kills - this.wingKills, ...(by !== undefined && { by }) });
    if (this.alive.length) return;
    this.rest = this.wave >= this.waves ? BOMBER.outro : BOMBER.rest;
    if (this.wave === BOMB_RUN && !this.sight) this.approach();
  }

  private markOf(p: Raider): Vec3 {
    return p.mark && !this.gone.has(p.mark - 1) ? MATES[p.mark - 1]! : { x: 0, y: 0, z: 0 };
  }
  private fly(p: Raider, dt: number): void {
    if (p.state === 'gone') return;
    p.t += dt;
    if (p.state === 'falling') {
      // 연기를 끌며 뒤로 처져 떨어진다
      p.vy -= 26 * dt;
      p.vz += 14 * dt;
      if (p.t > 7) p.state = 'gone';
    } else {
      const to = this.markOf(p);
      const d = sub(to, p);
      const far = len(d);
      if (p.state === 'attack' && far < BOMBER.near) {
        p.state = 'break';
        p.t = 0;
        // 스치며 위나 아래로 빠진다
        const u = unit({ x: p.vx, y: 0, z: p.vz });
        const s = this.rng() < 0.5 ? -1 : 1;
        p.out = { x: u.x + u.z * s * 0.5, y: this.rng() < 0.4 ? -0.45 : 0.5, z: u.z - u.x * s * 0.5 };
      } else if (p.state === 'break' && far > BOMBER.back) [p.state, p.t] = ['turn', 0];
      else if (p.state === 'turn' && far > BOMBER.fire * 0.8 && angleOf({ x: p.vx, y: p.vy, z: p.vz }, d) < 0.16) {
        [p.state, p.t] = ['attack', 0];
        p.mark = Math.floor(this.rng() * (MATES.length + 1));
      }
      const goal = p.state === 'break' ? p.out : d;
      const v = turnToward({ x: p.vx, y: p.vy, z: p.vz }, goal, BOMBER.turn * dt * (p.state === 'break' ? 1.3 : 1));
      Object.assign(p, { vx: v.x * BOMBER.pace, vy: v.y * BOMBER.pace, vz: v.z * BOMBER.pace });
      this.strafe(p, far, dt);
    }
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.z += p.vz * dt;
  }
  /** 다가오는 동안 끊어 쏜다 */
  private strafe(p: Raider, far: number, dt: number): void {
    const was = p.firing;
    p.firing = !this.over && p.state === 'attack' && far < BOMBER.fire && p.t % 1.4 < 0.8;
    if (!p.firing) return;
    if (!was || Math.floor(p.t * 9) !== Math.floor((p.t - dt) * 9)) this.events.push({ t: 'gun', who: p, to: this.markOf(p) });
    this.damageFormation(BOMBER.sting * dt, dt);
  }
  /** 편대를 깎는다. 0이면 실패다. */
  damageFormation(n: number, dt = Infinity): void {
    if (this.over) return;
    this.formation = Math.max(0, this.formation - n);
    if ((this.hurtT -= dt) <= 0) {
      this.hurtT = 0.7;
      this.events.push({ t: 'formation', hp: this.formation });
    }
    if (this.formation > 0) return;
    this.failed = true;
    this.trigger = false;
    this.events.push({ t: 'fail' });
  }

  private flak(): void {
    // 활주로가 가까울수록 자주 터진다
    this.flakT = (this.wave >= 3 ? 0.35 : 0.8) + this.rng() * 1.1;
    const a = this.rng() * Math.PI * 2;
    const r = 36 + this.rng() * 90;
    this.events.push({ t: 'flak', at: { x: Math.cos(a) * r, y: (this.rng() - 0.55) * 46, z: Math.sin(a) * r, size: 0.7 + this.rng() * 0.8 } });
  }
  private launch(): void {
    const w = BOMBER_WAVES[this.wave++]!;
    this.waveT = 0;
    this.rest = BOMBER.rest;
    this.raiders = this.raiders.filter((p) => p.state !== 'gone');
    for (const g of w) for (let i = 0; i < g.n; i++) this.enter(g.from + (i - (g.n - 1) / 2) * 0.09, g.up + (i % 2) * 0.05, BOMBER.far + i * 34);
    this.events.push({ t: 'wave', no: this.wave, count: w.reduce((n, g) => n + g.n, 0), clock: clockAt(w[0]!.from) });
  }
  private enter(from: number, up: number, dist: number): Raider {
    const d = dirFromAngles(from, up);
    const p: Raider = {
      id: ++this.ids, hp: BOMBER.hp, alive: true, state: 'attack', mark: Math.floor(this.rng() * (MATES.length + 1)), out: { x: 0, y: 1, z: 0 }, t: 0, firing: false,
      x: d.x * dist, y: d.y * dist, z: d.z * dist, vx: -d.x * BOMBER.pace, vy: -d.y * BOMBER.pace, vz: -d.z * BOMBER.pace,
    };
    this.raiders.push(p);
    return p;
  }

  /* ---------- 자동 검증용 ---------- */
  shootDown(n = 1): number {
    if (this.over) return 0;
    if (!this.alive.length && this.wave < this.waves) this.launch();
    const list = this.alive.slice(0, n);
    for (const p of list) this.hurt(p, p.hp);
    return list.length;
  }
  complete(): void {
    if (!this.bombed) [this.bombed, this.precision, this.sight] = [true, 1, { stage: 'dropped', t: 0 }];
    while (!this.over) {
      if (this.alive.length) this.shootDown(this.alive.length);
      else if (this.wave < this.waves) this.launch();
      else {
        this.done = true;
        this.trigger = false;
        this.events.push({ t: 'done' });
      }
    }
  }
}
