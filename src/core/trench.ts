import { gap, sub, turnToward, unit } from './flight';
import { clamp, dirFromAngles, lerp, mulberry32, type Rng, type Team, type Vec3 } from './math';
import type { Point } from './conquest';
import { makeBody } from './physics';
import { BOT_VS_PLAYER, type Mission, type Sim } from './sim';
import { bunkerAt, DEPTH, DUGOUTS, inTrench, rimAt, underRoof } from './trenchmap';

/** 드론을 본 병사와 전차의 네 가지 반응 */
export const REACTIONS = ['flee', 'rifle', 'jammer', 'tank'] as const;
export type Reaction = (typeof REACTIONS)[number];
export const isReaction = (v: unknown): v is Reaction => REACTIONS.includes(v as Reaction);
export const REACTION_NAME: Record<Reaction, string> = { flee: '대피', rifle: '소총 요격', jammer: '전파총', tank: '전차 피폭' };

/** 장면이 벌어지는 곳: 여기까지 오면 시작되고, 여기 서면 잘 보인다 */
export const SPOTS: Record<Reaction, { from: number; see: Vec3; look: Vec3; sec: number }> = {
  flee: { from: -37, see: { x: -28, y: 0.45, z: -0.82 }, look: { x: -42, y: 3, z: -13 }, sec: 8 },
  rifle: { from: -9, see: { x: 1.6, y: 0, z: 0.7 }, look: { x: -14.4, y: 5.4, z: -11.2 }, sec: 7.5 },
  jammer: { from: 18, see: { x: 29, y: 0, z: 0.7 }, look: { x: 13.5, y: 5.4, z: -12.2 }, sec: 8 },
  tank: { from: 46, see: { x: 53, y: 0.45, z: -0.82 }, look: { x: 49, y: 2.4, z: -24 }, sec: 13 },
};
export const TRENCH = {
  /** 총알 몇 발에 떨어지는지, 빗맞아도 맞은 것으로 치는 거리(m) */
  hp: 2,
  aim: 0.85,
  /** 노리는 드론: 처음 오기까지, 다시 오기까지, 맴도는 시간(초), 높이, 빠르기 */
  hunt: { first: 9, gap: 13, open: 4, circle: 3.4, alt: 13, speed: 15, dive: 24, max: 2 },
  /** 직격, 참호에 튄 파편, 숙였을 때 */
  hit: { open: 82, trench: 16, low: 7 },
  outro: 3.6,
} as const;

export type Cover = 'open' | 'trench' | 'roof';
export const COVER_NAME: Record<Cover, string> = { open: '노출', trench: '참호', roof: '덮개 밑' };
/** 발이 흉벽 아래에 있으면 참호 안이다. 참호 바닥에서 뛰어오른 것만으로는 드러나지 않는다. */
export const coverAt = (p: Vec3): Cover => (p.y > rimAt(p.x, p.z) ? 'open' : underRoof(p.x, p.z) || bunkerAt(p) ? 'roof' : inTrench(p.x, p.z) ? 'trench' : 'open');

export type DroneMode = 'fly' | 'jam' | 'fall' | 'dive' | 'gone';
export interface TrenchDrone extends Vec3 {
  id: number;
  role: Reaction | 'hunter';
  mode: DroneMode;
  hp: number;
  vx: number;
  vy: number;
  vz: number;
  /** 비틀거림 0..1 */
  wobble: number;
  t: number;
  to: Vec3 | null;
  /** 노리는 드론이 더 맴돌 시간(초) */
  loiter: number;
}
export interface Runner extends Vec3 {
  yaw: number;
  moving: boolean;
}
export type TrenchEvent =
  | { t: 'start'; kind: Reaction }
  | { t: 'seen'; kind: Reaction }
  | { t: 'shot'; from: Vec3; to: Vec3 }
  | { t: 'jam'; on: boolean }
  | { t: 'blast'; at: Vec3; big: boolean }
  | { t: 'down'; at: Vec3; by: Reaction | 'player' }
  | { t: 'hunter' }
  | { t: 'spark'; at: Vec3 }
  | { t: 'struck'; cover: Cover; at: Vec3 }
  | { t: 'cook'; at: Vec3 }
  | { t: 'done' | 'fail' };

/* ---------- 장면마다 정해진 길. 시간만 넣으면 자리가 나와 언제나 똑같이 재현된다. ---------- */
const RUNS: readonly (readonly (readonly [number, number, number])[])[] = [
  [[-48, DEPTH, -15], [-33.4, DEPTH, -2.4], [-33, 0, -0.4], [-31, 0, 0.6], [-30.4, 0, 3.8]],
  [[-51, DEPTH, -18], [-35, DEPTH, -2.6], [-34.6, 0, -0.4], [-32.4, 0, 0.6], [-32.2, 0, 4.4]],
];
const RUN = 6.4;
/** 달리는 병사의 자리. 끝에 닿으면 웅크린다. */
export function runnerAt(i: number, t: number): Runner {
  const path = RUNS[i]!;
  let left = Math.max(0, t - i * 0.35) * RUN;
  for (let k = 1; k < path.length; k++) {
    const [a, b] = [path[k - 1]!, path[k]!];
    const d = Math.hypot(b[0] - a[0], b[2] - a[2]);
    if (left <= d) {
      const u = left / d;
      return { x: lerp(a[0], b[0], u), y: a[1] === b[1] ? a[1] : lerp(a[1], b[1], u * u), z: lerp(a[2], b[2], u), yaw: Math.atan2(a[0] - b[0], a[2] - b[2]), moving: left > 0 };
    }
    left -= d;
  }
  const [x, y, z] = path.at(-1)!;
  return { x, y, z, yaw: 0, moving: false };
}
/** 사수 둘과 전파총 병사의 자리 */
export const SHOOTERS: readonly Vec3[] = [{ x: -5.6, y: 0.45, z: -0.82 }, { x: -2.6, y: 0.45, z: -0.82 }];
export const GUNNER: Vec3 = { x: 23.4, y: 0.45, z: -0.82 };
const muzzleOf = (p: Vec3, to: Vec3): Vec3 => {
  const d = unit(sub(to, { x: p.x, y: p.y + 1.45, z: p.z }));
  return { x: p.x + d.x * 0.9, y: p.y + 1.45 + d.y * 0.9, z: p.z + d.z * 0.9 };
};
/** 전차: 길을 따라 달리다 선다 */
export const TANK = { z: -24, from: 76, to: 49, speed: 5.6, hit: 6.4, cook: 8.1 } as const;
export const tankAt = (t: number): { x: number; z: number; speed: number } => {
  const run = (TANK.from - TANK.to) / TANK.speed;
  const u = clamp(t / run, 0, 1);
  // 멈출 때 부드럽게 선다
  return { x: lerp(TANK.from, TANK.to, u < 0.8 ? u * 1.111 : 1 - (1 - u) ** 2 * 2.78), z: TANK.z, speed: u < 1 ? TANK.speed : 0 };
};
/** 유폭으로 날아간 포탑: 차체 위에서의 자리와 기울기. since: 유폭 뒤 지난 시간 */
export function turretAt(since: number): { x: number; y: number; z: number; rx: number; rz: number } {
  if (since <= 0) return { x: 0, y: 0, z: 0, rx: 0, rz: 0 };
  const t = Math.min(since, 1.9);
  return { x: 2.6 * t, y: Math.max(-1.05, 10.5 * t - 5.9 * t * t), z: 1.5 * t, rx: 1.35 * t, rz: Math.min(Math.PI - 0.2, 1.55 * t) };
}
const FLIGHTS: Record<Reaction, (t: number) => Vec3> = {
  flee: (t) => {
    const r = runnerAt(0, Math.max(0, t - 0.5));
    const k = clamp(t / 2.4, 0, 1);
    return { x: lerp(-74, r.x - 5, k), y: lerp(17, 6.5, k) + Math.sin(t * 3) * 0.3, z: lerp(-34, r.z - 4.5, k) };
  },
  rifle: (t) => ({ x: -11 + Math.sin(t * 1.25) * 5, y: 8.4 + Math.sin(t * 2.1) * 0.9, z: lerp(-46, -17, clamp(t / 2, 0, 1)) + Math.cos(t * 0.9) * 2 }),
  jammer: (t) => ({ x: 18.5 + Math.sin(t * 0.8) * 3, y: 8 + Math.sin(t * 1.9) * 0.6, z: lerp(-48, -18, clamp(t / 2, 0, 1)) }),
  tank: (t) => ({ x: lerp(84, 55, clamp((t - 0.6) / 4, 0, 1)) + Math.sin(t * 1.4), y: lerp(22, 14, clamp((t - 0.6) / 4, 0, 1)), z: TANK.z + lerp(-14, -3, clamp((t - 0.6) / 4, 0, 1)) }),
};
const jitter = (t: number, k: number): Vec3 => ({ x: Math.sin(t * 17) * k, y: Math.sin(t * 23 + 1) * k * 0.7, z: Math.cos(t * 19) * k });

/** 드론 아래의 참호를 지나 동쪽 엄폐호까지 간다. 네 장면이 길목마다 벌어진다. */
export class TrenchMission implements Mission {
  time = 0;
  outro = 0;
  done = false;
  failed = false;
  events: TrenchEvent[] = [];
  readonly seen = new Set<Reaction>();
  /** 지금 벌어지는 장면. 끝난 장면의 시계는 멈춘 채 남아 잔해가 그대로 있다. */
  readonly scenes = new Map<Reaction, { t: number; over: boolean; fired: number }>();
  drones: TrenchDrone[] = [];
  /** 반응마다의 횟수 */
  readonly count = { fled: 0, shotDown: 0, jammed: 0, tankHits: 0, player: 0 };
  downed = 0;
  spawned = 0;
  struck = 0;
  cover: Cover = 'trench';
  jamming = false;
  /** 길목마다 네 반응 장면을 저절로 틀지 */
  scenic = true;
  private huntT: number = TRENCH.hunt.first;
  private serial = 0;
  private ready = false;
  private readonly rng: Rng;
  private readonly shots = new WeakSet<object>();

  /** hunters: 머리 위를 맴도는 드론을 부를지. 입구로 파고드는 드론을 따로 부르는 미션은 끈다. */
  constructor(seed = 5, private readonly hunters = true) {
    this.rng = mulberry32(seed);
  }
  get over(): boolean {
    return this.done || this.failed;
  }
  /** 살아서 날고 있는 드론 */
  get active(): TrenchDrone[] {
    return this.drones.filter((d) => d.mode !== 'gone');
  }
  get running(): Reaction | null {
    return [...this.scenes].filter(([, s]) => !s.over).at(-1)?.[0] ?? null;
  }
  /** 다음에 볼 반응 */
  get next(): Reaction | null {
    return REACTIONS.find((r) => !this.seen.has(r)) ?? null;
  }
  /** 나를 노리는 드론이 있는지 */
  get hunted(): boolean {
    return this.drones.some((d) => d.role === 'hunter' && (d.mode === 'dive' || d.mode === 'fly'));
  }
  live(points: readonly Point[]): readonly Point[] {
    return points.slice(0, 1);
  }
  judge(sim: Sim): Team | null {
    if (this.failed || !sim.player.alive) return 'enemy';
    return this.done && this.outro >= TRENCH.outro ? 'ally' : null;
  }
  setup(sim: Sim): void {
    if (this.ready) return;
    this.ready = true;
    for (const s of sim.soldiers) if (s.brain) Object.assign(s, { alive: false, respawnT: Infinity, diedAt: -99 });
    Object.assign(sim.player, makeBody(-61, 0, 0), { yaw: -Math.PI / 2, pitch: 0 });
  }

  /** 장면 하나를 처음부터 연다. 전에 본 장면이면 되감는다. */
  play(kind: Reaction): void {
    this.scenes.set(kind, { t: 0, over: false, fired: 0 });
    this.drones = this.drones.filter((d) => d.role !== kind);
    this.drones.push(this.make(kind, FLIGHTS[kind](0)));
    this.events.push({ t: 'start', kind });
  }
  private make(role: TrenchDrone['role'], at: Vec3): TrenchDrone {
    this.spawned++;
    return { id: this.serial++, role, mode: 'fly', hp: role === 'hunter' ? TRENCH.hp : Infinity, ...at, vx: 0, vy: 0, vz: 0, wobble: 0, t: 0, to: null, loiter: TRENCH.hunt.circle };
  }

  step(sim: Sim, dt: number): void {
    this.setup(sim);
    if (!this.over) this.time += dt;
    else this.outro += dt;
    const p = sim.player;
    this.cover = coverAt(p);
    for (const kind of REACTIONS) if (this.scenic && !this.over && !this.scenes.has(kind) && p.x > SPOTS[kind].from && p.x < SPOTS[kind].from + 24) this.play(kind);
    for (const d of this.drones) {
      const was = { x: d.x, y: d.y, z: d.z };
      d.t += dt;
      if (d.mode === 'fall') this.fall(d, dt);
      else if (d.role === 'hunter') this.stalk(d, sim, dt);
      if (d.role === 'hunter' && d.mode !== 'gone') [d.vx, d.vy, d.vz] = [(d.x - was.x) / dt, (d.y - was.y) / dt, (d.z - was.z) / dt];
    }
    for (const [kind, s] of this.scenes) if (!s.over) this.run(kind, s, dt);
    if (this.over) return;
    if (!p.alive) {
      this.failed = true;
      this.events.push({ t: 'fail' });
      return;
    }
    this.aimed(sim);
    this.huntT -= dt * (this.cover === 'open' ? TRENCH.hunt.gap / TRENCH.hunt.open : 1);
    if (this.hunters && this.huntT <= 0 && this.drones.filter((d) => d.role === 'hunter' && d.mode !== 'gone').length < TRENCH.hunt.max) {
      this.huntT = TRENCH.hunt.gap * (0.8 + this.rng() * 0.5);
      this.hunt(p);
    }
    this.drones = this.drones.filter((d) => d.mode !== 'gone' || d.role !== 'hunter');
    const goal = DUGOUTS.at(-1)!;
    if (this.seen.size === REACTIONS.length && p.x > goal.x0 && p.x < goal.x1 && p.z > goal.z0 && this.cover === 'roof') this.finish();
  }
  finish(): void {
    this.done = true;
    this.events.push({ t: 'done' });
  }
  /** 나를 노리는 드론을 하나 부른다 */
  hunt(p: Vec3): TrenchDrone {
    const a = this.rng() * 6.2832;
    const d = this.make('hunter', { x: p.x + Math.cos(a) * 55, y: TRENCH.hunt.alt + 8, z: p.z + Math.sin(a) * 55 });
    this.drones.push(d);
    this.events.push({ t: 'hunter' });
    return d;
  }

  /* ---------- 노리는 드론 ---------- */
  private stalk(d: TrenchDrone, sim: Sim, dt: number): void {
    const { hunt } = TRENCH;
    const p = sim.player;
    if (d.mode === 'fly') {
      const a = d.t * 1.5 + d.id;
      const ring = { x: p.x + Math.cos(a) * 7, y: hunt.alt, z: p.z + Math.sin(a) * 7 };
      const l = gap(ring, d);
      const k = Math.min(1, (hunt.speed * dt) / (l || 1));
      for (const q of ['x', 'y', 'z'] as const) d[q] += (ring[q] - d[q]) * k;
      // 맴돌다 자리를 정하면 되돌리지 않는다. 그 사이에 덮개로 들어가면 산다.
      if (l < 6 && (d.loiter -= dt) <= 0) {
        d.mode = 'dive';
        d.to = { x: p.x, y: Math.max(p.y, 0) + 0.6, z: p.z };
      }
      return;
    }
    if (d.mode !== 'dive') return;
    const dir = unit(sub(d.to!, d));
    const step = hunt.dive * dt;
    if (gap(d, d.to!) > step) {
      d.x += dir.x * step;
      d.y += dir.y * step;
      d.z += dir.z * step;
      // 덮개에 닿으면 거기서 터진다
      if (!(underRoof(d.x, d.z) && d.y < 2.7)) return;
    }
    d.mode = 'gone';
    this.strike(sim, { x: d.x, y: d.y, z: d.z });
  }
  /** 드론이 터졌다. 노출이면 직격, 참호면 파편, 덮개 밑이면 흙먼지뿐이다. */
  strike(sim: Sim, at: Vec3): void {
    const p = sim.player;
    this.events.push({ t: 'blast', at, big: false });
    const near = Math.hypot(at.x - p.x, at.z - p.z);
    if (near > 6 || !p.alive || this.over) return;
    this.struck++;
    const { hit } = TRENCH;
    const cover = coverAt(p);
    this.events.push({ t: 'struck', cover, at });
    if (cover === 'roof') return;
    const n = (cover === 'open' ? hit.open : p.crouch || p.slideT > 0 ? hit.low : hit.trench) * clamp(1.25 - near / 8, 0.3, 1);
    // 병사가 준 피해는 플레이어에게 깎여 들어가므로 되돌려 놓는다
    sim.damage(p, n / BOT_VS_PLAYER, sim.soldiers.find((s) => s.team === 'enemy')!, false, 'grenade', at);
  }
  /** 내가 쏜 총알이 드론 옆을 지났는지 */
  private aimed(sim: Sim): void {
    for (const e of sim.events) {
      if (e.t !== 'shot' || e.who !== sim.player || this.shots.has(e)) continue;
      this.shots.add(e);
      const eye = sim.eye(sim.player);
      const dir = dirFromAngles(sim.player.yaw, sim.player.pitch);
      const hit = this.drones.filter((d) => d.mode === 'fly' || d.mode === 'dive' || d.mode === 'jam').find((d) => {
        const to = sub(d, eye);
        const along = to.x * dir.x + to.y * dir.y + to.z * dir.z;
        return along > 0 && along < 120 && Math.hypot(to.x - dir.x * along, to.y - dir.y * along, to.z - dir.z * along) < TRENCH.aim;
      });
      if (!hit) continue;
      this.events.push({ t: 'spark', at: { x: hit.x, y: hit.y, z: hit.z } });
      if (hit.role === 'hunter' && --hit.hp <= 0) this.drop(hit, 'player');
    }
  }
  private drop(d: TrenchDrone, by: Reaction | 'player'): void {
    d.mode = 'fall';
    d.wobble = 1;
    this.downed++;
    if (by === 'player') this.count.player++;
    else if (by === 'rifle') this.count.shotDown++;
    else if (by === 'jammer') this.count.jammed++;
    this.events.push({ t: 'down', at: { x: d.x, y: d.y, z: d.z }, by });
  }
  /** 자세를 잃고 떨어진다 */
  private fall(d: TrenchDrone, dt: number): void {
    d.vy -= 12 * dt;
    d.x += d.vx * dt;
    d.y += d.vy * dt;
    d.z += d.vz * dt;
    if (d.y > DEPTH + 0.2) return;
    d.y = DEPTH + 0.2;
    d.mode = 'gone';
    this.events.push({ t: 'blast', at: { x: d.x, y: d.y, z: d.z }, big: false });
  }

  /* ---------- 네 장면 ---------- */
  private run(kind: Reaction, s: { t: number; over: boolean; fired: number }, dt: number): void {
    const d = this.drones.find((q) => q.role === kind)!;
    const was = { x: d.x, y: d.y, z: d.z };
    s.t += dt;
    const { t } = s;
    if (d.mode === 'fly' || d.mode === 'jam') {
      const at = FLIGHTS[kind](t);
      const j = jitter(t, d.wobble * 1.5);
      Object.assign(d, { x: at.x + j.x, y: at.y + j.y - d.wobble * 1.6, z: at.z + j.z });
      [d.vx, d.vy, d.vz] = [(d.x - was.x) / dt, (d.y - was.y) / dt, (d.z - was.z) / dt];
    } else if (d.mode === 'dive') {
      const dir = turnToward(unit({ x: d.vx, y: d.vy, z: d.vz }), sub(d.to!, d), 9 * dt);
      const step = Math.min(gap(d, d.to!), 26 * dt);
      d.x += dir.x * step;
      d.y += dir.y * step;
      d.z += dir.z * step;
      [d.vx, d.vy, d.vz] = [dir.x * 26, dir.y * 26, dir.z * 26];
      if (gap(d, d.to!) < 1) {
        d.mode = 'gone';
        this.events.push({ t: 'blast', at: { ...d.to! }, big: kind === 'tank' });
        if (kind === 'flee') this.count.fled += RUNS.length;
        else this.count.tankHits++;
      }
    }
    if (kind === 'flee' && d.mode === 'fly' && t > 3) {
      d.mode = 'dive';
      const r = runnerAt(0, 1.7);
      d.to = { x: r.x, y: DEPTH, z: r.z };
    }
    if (kind === 'rifle') this.rifles(d, s);
    if (kind === 'jammer') this.jam(d, t);
    if (kind === 'tank') {
      if (d.mode === 'fly' && t > TANK.hit - 0.62) {
        d.mode = 'dive';
        d.to = { x: TANK.to, y: DEPTH + 2.5, z: TANK.z };
      }
      if (t >= TANK.cook && t - dt < TANK.cook) this.events.push({ t: 'cook', at: { x: TANK.to, y: DEPTH + 1.9, z: TANK.z } });
    }
    if (!this.seen.has(kind) && t > SPOTS[kind].sec * 0.8) {
      this.seen.add(kind);
      this.events.push({ t: 'seen', kind });
    }
    if (t < SPOTS[kind].sec) return;
    s.over = true;
    if (kind === 'jammer') this.beam(false);
  }
  /** 두 사수가 번갈아 끊어 쏜다. 일곱째 발부터 스치다 맞는다. */
  private rifles(d: TrenchDrone, s: { t: number; fired: number }): void {
    if (d.mode !== 'fly') return;
    const due = Math.floor(Math.max(0, s.t - 1.5) / 0.13);
    while (s.fired < due) {
      const i = s.fired++;
      // 네 발 쏘고 네 박자 쉰다. 두 사수의 박자가 엇갈린다.
      for (const [k, p] of SHOOTERS.entries()) if ((i + k * 3) % 8 < 4) {
        const miss = Math.max(0, 2.4 - i * 0.09);
        const to = { x: d.x + (this.rng() - 0.5) * miss * 2, y: d.y + (this.rng() - 0.5) * miss * 2, z: d.z + (this.rng() - 0.5) * miss };
        this.events.push({ t: 'shot', from: muzzleOf(p, d), to });
      }
    }
    if (s.t < 5) return;
    this.events.push({ t: 'spark', at: { x: d.x, y: d.y, z: d.z } });
    this.drop(d, 'rifle');
  }
  /** 빔을 쬐면 제어가 끊겨 비틀거리다 떨어진다 */
  private jam(d: TrenchDrone, t: number): void {
    if (d.mode === 'fly' && t > 2.4) {
      d.mode = 'jam';
      this.beam(true);
    }
    if (d.mode !== 'jam') return;
    d.wobble = clamp((t - 2.4) / 2.6, 0, 1);
    if (t < 5.6) return;
    this.drop(d, 'jammer');
    this.beam(false);
  }
  private beam(on: boolean): void {
    if (this.jamming === on) return;
    this.jamming = on;
    this.events.push({ t: 'jam', on });
  }
  /** 유폭 뒤 지난 시간. 아직이면 음수. */
  get cooked(): number {
    const s = this.scenes.get('tank');
    return s ? s.t - TANK.cook : -1;
  }
  /** 전차가 맞은 뒤 지난 시간 */
  get burning(): number {
    const s = this.scenes.get('tank');
    return s && this.count.tankHits ? Math.max(0, s.t - TANK.hit) : -1;
  }
}
