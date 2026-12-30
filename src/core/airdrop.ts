import type { Point } from './conquest';
import { LINE_X, landingSpots } from './fieldmap';
import type { Layout, Rect } from './layout';
import { clamp, mulberry32, type Rng, type Team, type Vec3 } from './math';
import { makeBody } from './physics';
import type { Mission, Sim, Soldier } from './sim';

/** 제5막 적 공수 저지. 규칙과 숫자만 있고 화면은 모른다. */
export const AIRDROP = {
  /** 무리마다 내리는 수. 갈수록 많다. */
  waves: [4, 5, 6, 6, 7],
  /** 낙하산이 펴지는 높이와 내려오는 속도 */
  alt: 62,
  fall: 3.3,
  /** 뛰어내리는 간격, 첫 무리까지, 무리 사이의 가장 긴 간격과 숨 고르기(초) */
  gap: 0.8,
  first: 4,
  limit: 27,
  rest: 3.5,
  /** 한 번에 하늘과 땅에 있을 수 있는 수: 적 병사 자리와 같다 */
  slots: 8,
  /** 쓰러진 병사의 자리를 비우기까지 */
  body: 2.4,
  hp: 70,
  line: 100,
  /** 땅에 내린 적 하나가 방어선을 깎는 속도(초당): 멀리서, 코앞에서 */
  chew: [0.16, 0.9],
  reach: [62, 16],
  /** 떨어지는 속도: 맞고 난 뒤 */
  drop: 11,
  outro: 3.4,
} as const;
export const AIRDROP_TOTAL = AIRDROP.waves.reduce((a, b) => a + b, 0);
/** 내려앉는 들판 */
export const DROP_AREA: Rect = { x0: -22, z0: -36, x1: 14, z1: 36 };

export type JumperState = 'fall' | 'downed' | 'ground' | 'body' | 'gone';
export interface Jumper extends Vec3 {
  id: number;
  wave: number;
  /** 병사 자리 번호 0..slots-1 */
  slot: number;
  state: JumperState;
  /** 내려앉을 자리 */
  tx: number;
  tz: number;
  wind: { x: number; z: number };
  /** 이 상태로 지낸 시간 */
  t: number;
  /** 흔들리는 박자 */
  sway: number;
  /** 플레이어가 떨어뜨렸는지 */
  mine: boolean;
}
export type AirdropEvent =
  | { t: 'wave'; no: number; count: number }
  | { t: 'jump' | 'land' | 'crash'; who: Jumper }
  | { t: 'downed'; who: Jumper; left: number }
  | { t: 'line'; hp: number }
  | { t: 'done' | 'fail' };

export class Airdrop {
  time = 0;
  /** 시작한 무리 수 */
  wave = 0;
  readonly waves = AIRDROP.waves.length;
  readonly total = AIRDROP_TOTAL;
  jumpers: Jumper[] = [];
  lineHp: number = AIRDROP.line;
  downed = 0;
  landed = 0;
  /** 땅에서 쓰러뜨린 수 */
  cleared = 0;
  mine = 0;
  done = false;
  failed = false;
  events: AirdropEvent[] = [];
  /** 모두 막은 뒤 지난 시간 */
  outro = 0;
  private queue = 0;
  private jumpT = 0;
  /** 다음 무리까지 */
  next: number = AIRDROP.first;
  private wind = { x: 0, z: 0 };
  private ids = 0;
  private lineT = 0;
  private readonly rng: Rng;

  /** pace: 첫 무리까지와 무리 사이의 숨 고르기(초). 멀리서 오는 편대는 더 일찍 떠야 한다. */
  constructor(seed: number, private readonly spots: readonly Vec3[], private readonly pace: { readonly first: number; readonly rest: number } = AIRDROP) {
    this.rng = mulberry32(seed);
    this.next = pace.first;
  }

  get over(): boolean {
    return this.done || this.failed;
  }
  get falling(): Jumper[] {
    return this.jumpers.filter((j) => j.state === 'fall');
  }
  get grounded(): Jumper[] {
    return this.jumpers.filter((j) => j.state === 'ground');
  }
  /** 하늘에 있거나 아직 수송기에 있는 이번 무리의 수 */
  get inbound(): number {
    return this.falling.length + this.queue;
  }
  /** 아직 막아야 할 수 */
  get left(): number {
    return this.total - this.downed - this.cleared;
  }
  /** 낙하산이 이 높이에서 땅에 닿기까지 */
  static airtime(y: number): number {
    return y / AIRDROP.fall;
  }

  step(dt: number): void {
    const n = Math.max(1, Math.ceil(dt * 30));
    for (let i = 0; i < n; i++) this.tick(dt / n);
  }
  private tick(dt: number): void {
    this.time += dt;
    if (this.done) this.outro += dt;
    for (const j of this.jumpers) this.move(j, dt);
    this.jumpers = this.jumpers.filter((j) => j.state !== 'gone');
    if (this.over) return;
    this.release(dt);
    this.chew(dt);
    if (this.over || this.left > 0) return;
    this.done = true;
    this.events.push({ t: 'done' });
  }

  private release(dt: number): void {
    this.jumpT -= dt;
    this.next -= dt;
    // 앞 무리를 거의 다 치우면 기다리지 않고 다음 무리가 온다
    const alive = this.inbound + this.grounded.length;
    if (!this.queue && this.wave && alive <= 1) this.next = Math.min(this.next, this.pace.rest);
    if (this.wave < this.waves && !this.queue && this.next <= 0) {
      this.queue = AIRDROP.waves[this.wave++]!;
      this.next = AIRDROP.limit;
      const a = this.rng() * Math.PI * 2;
      const v = 0.6 + this.rng() * 1.1;
      this.wind = { x: Math.cos(a) * v, z: Math.sin(a) * v };
      this.events.push({ t: 'wave', no: this.wave, count: this.queue });
    }
    if (!this.queue || this.jumpT > 0) return;
    const slot = this.freeSlot();
    if (slot < 0) return;
    this.queue--;
    this.jumpT = AIRDROP.gap;
    const at = this.spots[Math.floor(this.rng() * this.spots.length)]!;
    this.jump(slot, at.x, at.z);
  }
  private freeSlot(): number {
    for (let s = 0; s < AIRDROP.slots; s++) if (!this.jumpers.some((j) => j.slot === s)) return s;
    return -1;
  }
  private jump(slot: number, tx: number, tz: number): Jumper {
    const T = Airdrop.airtime(AIRDROP.alt);
    const j: Jumper = {
      id: ++this.ids, wave: this.wave, slot, state: 'fall', tx, tz, wind: { ...this.wind }, t: 0, sway: this.rng() * 6.28, mine: false,
      x: tx - this.wind.x * T, y: AIRDROP.alt, z: tz - this.wind.z * T,
    };
    this.jumpers.push(j);
    this.events.push({ t: 'jump', who: j });
    return j;
  }

  private move(j: Jumper, dt: number): void {
    j.t += dt;
    if (j.state === 'body' && j.t > AIRDROP.body) j.state = 'gone';
    if (j.state !== 'fall' && j.state !== 'downed') return;
    const v = j.state === 'fall' ? AIRDROP.fall : AIRDROP.drop;
    const k = Math.min(dt, j.y / v);
    j.y -= v * k;
    // 바람에 흘러 정해진 자리로 내려앉는다
    j.x += j.wind.x * k;
    j.z += j.wind.z * k;
    if (j.y > 1e-6) return;
    j.y = 0;
    j.t = 0;
    if (j.state === 'downed') {
      j.state = 'body';
      this.events.push({ t: 'crash', who: j });
      return;
    }
    [j.x, j.z] = [j.tx, j.tz];
    j.state = 'ground';
    this.landed++;
    this.events.push({ t: 'land', who: j });
  }

  /** 땅에 내린 적이 다가올수록 방어선이 빨리 무너진다 */
  private chew(dt: number): void {
    const [far, near] = AIRDROP.reach;
    let loss = 0;
    for (const j of this.grounded) {
      const k = clamp((far - (j.x - LINE_X)) / (far - near), 0, 1);
      if (k > 0) loss += AIRDROP.chew[0] + (AIRDROP.chew[1] - AIRDROP.chew[0]) * k * k;
    }
    if (loss) this.damageLine(loss * dt, dt);
  }
  /** 방어선을 깎는다. 0이면 실패다. */
  damageLine(n: number, dt = Infinity): void {
    if (this.over) return;
    this.lineHp = Math.max(0, this.lineHp - n);
    if ((this.lineT -= dt) <= 0) {
      this.lineT = 1.5;
      this.events.push({ t: 'line', hp: this.lineHp });
    }
    if (this.lineHp > 0) return;
    this.failed = true;
    this.events.push({ t: 'fail' });
  }

  /** 총에 맞아 쓰러졌다. 하늘에 있었으면 낙하 저지다. */
  shot(j: Jumper, mine: boolean): void {
    if (j.state === 'fall') {
      j.state = 'downed';
      this.downed++;
      j.mine = mine;
      if (mine) this.mine++;
      j.t = 0;
      this.events.push({ t: 'downed', who: j, left: this.left });
    } else if (j.state === 'ground') {
      j.state = 'body';
      this.cleared++;
      j.t = 0;
    }
  }

  /* ---------- 자동 검증용 ---------- */
  /** 하늘에 떠 있는 적 n명을 바로 땅에 내린다 */
  land(n = 1): number {
    const list = this.falling.slice(0, n);
    for (const j of list) Object.assign(j, { x: j.tx, z: j.tz, y: 1e-4 });
    return list.length;
  }
  /** 남은 무리까지 모두 막은 것으로 친다 */
  complete(): void {
    if (this.over) return;
    for (const j of this.jumpers) if (j.state === 'fall' || j.state === 'ground') this.shot(j, true);
    const rest = this.left;
    this.wave = this.waves;
    this.queue = 0;
    this.downed += rest;
    this.mine += rest;
    this.done = true;
    this.events.push({ t: 'done' });
  }
}

/** 낙하 규칙을 보병 전장(Sim) 위에 얹는다: 적 병사 여덟 자리를 돌려 쓰며 하늘에서 내려보낸다 */
export class AirdropMission implements Mission {
  readonly drop: Airdrop;
  private ready = false;
  /** 지난 틱까지의 플레이어 처치 수 */
  private kills = 0;

  constructor(layout: Layout, seed: number, pace?: { readonly first: number; readonly rest: number }) {
    this.drop = new Airdrop(seed, landingSpots(60, seed, DROP_AREA, layout.solids), pace);
  }
  live(points: readonly Point[]): readonly Point[] {
    return points.slice(0, 1);
  }
  /** 그 자리의 병사 */
  soldier(sim: Sim, j: Jumper): Soldier {
    return sim.soldiers.filter((s) => s.team === 'enemy')[j.slot]!;
  }
  step(sim: Sim, dt: number): void {
    const { drop } = this;
    if (!this.ready) {
      this.ready = true;
      Object.assign(sim.points[0]!, { owner: 'ally', value: 1 });
    }
    // 총에 맞은 병사부터 거둔다
    for (const j of drop.jumpers) {
      const s = this.soldier(sim, j);
      if (s.alive || (j.state !== 'fall' && j.state !== 'ground')) continue;
      const mine = sim.player.kills > this.kills;
      if (mine) this.kills++;
      drop.shot(j, mine);
    }
    this.kills = sim.player.kills;
    drop.step(dt);
    for (const j of drop.jumpers) this.place(sim, j, this.soldier(sim, j));
  }
  private place(sim: Sim, j: Jumper, s: Soldier): void {
    if (j.state === 'ground') {
      if (s.chute) this.touch(sim, j, s);
      // 걷기 시작한 뒤로는 병사가 간 곳을 따라간다
      [j.x, j.y, j.z] = [s.x, s.y, s.z];
      return;
    }
    if (j.state === 'fall' && !s.chute) {
      Object.assign(s, makeBody(j.x, j.y, j.z), { chute: true, alive: true, hp: AIRDROP.hp, yaw: Math.PI / 2, pitch: 0, ads: 0, hurtAt: -99, shotAt: -99, spawnAt: -99 });
      s.loadout.refill();
      s.loadout.slot.reserve = Infinity;
    }
    if (!s.chute) return;
    Object.assign(s, { x: j.x, y: j.y, z: j.z, vx: 0, vy: 0, vz: 0, grounded: false });
    // 맞은 병사는 땅에 닿을 때 쓰러진다
    if (j.state === 'downed') s.diedAt = sim.time;
    if (j.state === 'body') s.chute = false;
  }
  /** 발이 땅에 닿았다: 이제부터 보통 적이다 */
  private touch(sim: Sim, j: Jumper, s: Soldier): void {
    const n = sim.nav.nodes[sim.nav.nearest({ x: j.tx, y: 0, z: j.tz })]!;
    Object.assign(s, makeBody(n.x, n.y, n.z), { chute: false, spawnAt: -99 });
    s.brain!.repathT = 0;
  }
  judge(): Team | null {
    const { drop } = this;
    if (drop.failed) return 'enemy';
    return drop.done && drop.outro >= AIRDROP.outro ? 'ally' : null;
  }
  /** 하늘의 적 n명을 맞힌다 (자동 검증용) */
  hit(sim: Sim, n: number): number {
    const list = this.drop.falling.filter((j) => this.soldier(sim, j).chute && this.soldier(sim, j).alive).slice(0, n);
    for (const j of list) sim.damage(this.soldier(sim, j), 9999, sim.player, false, 'rifle');
    return list.length;
  }
}
