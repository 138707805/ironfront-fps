import { makeBrain } from './ai';
import { clamp, damp, wrapAngle, yawTo, type Vec3 } from './math';
import { makeBody, PHYS } from './physics';
import type { Sim, Soldier } from './sim';
import { blocked } from './solids';

/** 들키지 않고 움직이는 작전(잠입·정찰)의 경계 게이지. 시야·소리·빛·자세로 오르내린다. */
export const WATCH = {
  /** 보이는 거리(m)와 똑바로·곁눈으로 보는 각의 절반(라디안) */
  range: 34,
  cone: 1,
  side: 1.75,
  sideRange: 7,
  /** 훤히 보일 때 초당 오르는 양 */
  rise: 95,
  /** 숙이기·미끄러지기·달리기의 배율, 어두운 곳의 배율 */
  crouch: 0.5,
  sprint: 1.35,
  dark: 0.4,
  /** 등불이 비추는 거리(m) */
  lamp: 9,
  /** 소리: 달리기·걷기가 들리는 거리와 초당 오르는 양, 총성 한 번 */
  noise: { sprint: { r: 13, up: 34 }, walk: { r: 5, up: 18 }, shot: { r: 60, up: 70 }, muffled: { r: 10, up: 22 } },
  /** 눈에서 벗어난 뒤 식기까지와 초당 식는 양 */
  linger: 1.1,
  fall: 11,
  /** 이만큼 오르면 그쪽을 돌아본다 */
  wary: 38,
  pace: 1.35,
  /** 뒤에서 조용히 쓰러뜨리는 거리 */
  reach: 1.9,
} as const;
export type Post = readonly (readonly [x: number, z: number])[];
export interface Guard {
  who: Soldier;
  route: Post;
  leg: number;
  wait: number;
  /** 지금 나를 보는 정도 0..1 */
  sees: number;
  /** 소리나 끊긴 응답에 끌려가는 길. t는 그 자리에서 살피는 시간이고, 다 살피면 제 길로 돌아간다. */
  pull?: { path: Vec3[]; at: { x: number; z: number }; t: number } | null;
}
export type WatchEvent = { t: 'wary'; who: Soldier } | { t: 'alarm' } | { t: 'takedown'; who: Soldier };

/** 등불이 비추는 정도 0..1 */
export const lightAt = (p: Vec3, lamps: readonly Vec3[]): number => clamp(Math.max(0, ...lamps.map((l) => 1.25 - Math.hypot(l.x - p.x, l.z - p.z) / WATCH.lamp)), 0, 1);

export class Watch {
  guards: Guard[] = [];
  events: WatchEvent[] = [];
  /** 경계 0..100 */
  level = 0;
  peak = 0;
  alarm = false;
  light = 0;
  takedowns = 0;
  /** 마지막으로 눈이나 귀에 걸린 자리 */
  last: Vec3 | null = null;
  private quietT = 0;
  private heard = -1;
  private chaseT = 0;
  private wasWary = false;
  private readonly shots = new WeakSet<object>();

  constructor(private readonly routes: readonly Post[], readonly lamps: readonly Vec3[]) {}

  /** 분대를 비우고 보초를 세운다. 들키기 전까지 보병 AI는 멈춰 있고 순찰은 여기서 움직인다. */
  setup(sim: Sim): void {
    for (const s of sim.soldiers) if (s.brain) Object.assign(s, { alive: false, respawnT: Infinity, diedAt: -99 });
    const bodies = sim.soldiers.filter((s) => s.team === 'enemy');
    this.guards = this.routes.slice(0, bodies.length).map((route, i) => {
      const who = bodies[i]!;
      const [x, z] = route[0]!;
      const [nx, nz] = route[1 % route.length]!;
      Object.assign(who, makeBody(x, 0, z), { alive: true, hp: 100, yaw: yawTo(nx - x, nz - z), pitch: 0, ads: 0, hurtAt: -99, shotAt: -99, spawnAt: -99 });
      who.loadout.refill();
      who.loadout.slot.reserve = Infinity;
      return { who, route, leg: 0, wait: i * 0.4, sees: 0 };
    });
    sim.frozen = true;
  }
  get left(): number {
    return this.guards.filter((g) => g.who.alive).length;
  }

  step(sim: Sim, dt: number): void {
    const p = sim.player;
    this.light = lightAt(p, this.lamps);
    if (this.alarm) return this.chase(sim, dt);
    for (const g of this.guards) if (g.who.alive) this.patrol(sim, g, dt);
    if (!p.alive) return;
    const stance = (p.crouch || p.slideT > 0 ? WATCH.crouch : Math.hypot(p.vx, p.vz) > PHYS.walk + 0.8 ? WATCH.sprint : 1) * (WATCH.dark + (1 - WATCH.dark) * this.light);
    let up = 0;
    for (const g of this.guards) {
      g.sees = g.who.alive ? this.sight(sim, g.who) : 0;
      up = Math.max(up, g.sees);
    }
    up *= stance * WATCH.rise;
    up += this.hear(sim);
    if (up > 0) {
      this.last = { x: p.x, y: p.y, z: p.z };
      this.quietT = 0;
    } else this.quietT += dt;
    this.raise(up * dt - (up <= 0 && this.quietT > WATCH.linger ? WATCH.fall * dt : 0), sim);
    this.shoot(sim);
    const wary = this.level > WATCH.wary;
    if (wary && !this.wasWary) {
      const g = this.guards.filter((q) => q.who.alive).sort((a, b) => b.sees - a.sees)[0];
      if (g) this.events.push({ t: 'wary', who: g.who });
    }
    this.wasWary = wary;
  }
  raise(n: number, sim: Sim): void {
    if (this.alarm) return;
    this.level = clamp(this.level + n, 0, 100);
    this.peak = Math.max(this.peak, this.level);
    if (this.level >= 100) this.sound(sim);
  }
  /** 발각: 보초가 총을 들고 몰려온다 */
  sound(sim: Sim): void {
    if (this.alarm) return;
    this.alarm = true;
    this.level = this.peak = 100;
    this.last ??= { x: sim.player.x, y: sim.player.y, z: sim.player.z };
    sim.frozen = false;
    for (const g of this.guards) if (g.who.brain) g.who.brain = makeBrain(g.who.brain.skill);
    this.events.push({ t: 'alarm' });
  }
  /** 눈에 띄는 정도 0..1. 가려져 있으면 0. */
  private sight(sim: Sim, who: Soldier): number {
    const p = sim.player;
    const [dx, dz] = [p.x - who.x, p.z - who.z];
    const d = Math.hypot(dx, dz);
    if (d > WATCH.range) return 0;
    const off = Math.abs(wrapAngle(yawTo(dx, dz) - who.yaw));
    const k = off < WATCH.cone ? 1 : off < WATCH.side && d < WATCH.sideRange ? 0.5 : 0;
    if (!k || blocked(sim.eye(who), { x: p.x, y: p.y + p.height * 0.75, z: p.z }, sim.solids)) return 0;
    return k * (1 - d / WATCH.range);
  }
  private hear(sim: Sim): number {
    const p = sim.player;
    const speed = Math.hypot(p.vx, p.vz);
    if (p.crouch || speed < 1) return 0;
    const n = speed > PHYS.walk + 0.8 ? WATCH.noise.sprint : WATCH.noise.walk;
    const d = Math.min(Infinity, ...this.guards.filter((g) => g.who.alive).map((g) => Math.hypot(g.who.x - p.x, g.who.z - p.z)));
    return d < n.r ? n.up * (1 - d / n.r) : 0;
  }
  /** 총성: 소음기를 달면 바로 옆에서만 들린다 */
  private shoot(sim: Sim): void {
    for (const e of sim.events) {
      if (e.t !== 'shot' || e.who !== sim.player || this.shots.has(e)) continue;
      this.shots.add(e);
      const loud = !!sim.noise && sim.noise.time !== this.heard;
      const n = loud ? WATCH.noise.shot : WATCH.noise.muffled;
      if (loud) this.heard = sim.noise!.time;
      if (this.guards.some((g) => g.who.alive && Math.hypot(g.who.x - sim.player.x, g.who.z - sim.player.z) < n.r)) {
        this.last = { x: sim.player.x, y: sim.player.y, z: sim.player.z };
        this.raise(n.up, sim);
      }
    }
  }
  /** 그 자리로 꾀어낸다. 가까운 순서로 most명까지, 끌려간 수를 돌려준다. */
  lure(at: { x: number; y?: number; z: number }, sim: Sim, r: number, hold: number, most = 3): number {
    if (this.alarm) return 0;
    const { nav } = sim;
    const to = { x: at.x, y: at.y ?? sim.solids.land?.height(at.x, at.z) ?? 0, z: at.z };
    const gap = (g: Guard): number => Math.hypot(g.who.x - at.x, g.who.z - at.z);
    const near = this.guards.filter((g) => g.who.alive && gap(g) < r).sort((a, b) => gap(a) - gap(b)).slice(0, most);
    for (const g of near) g.pull = { path: nav.path(nav.nearest(g.who), nav.nearest(to)), at: { x: at.x, z: at.z }, t: hold };
    return near.length;
  }
  /** 끌려간 자리로 걸어가 살피고, 다시 제 길로 돌아온다 */
  private follow(sim: Sim, g: Guard, dt: number): void {
    const { who, route } = g;
    const pull = g.pull!;
    const next = pull.path[0];
    who.vx = who.vz = 0;
    if (!next) {
      who.yaw = wrapAngle(who.yaw + Math.sin(sim.time * 1.3 + who.id) * 1.2 * dt);
      if ((pull.t -= dt) > 0) return;
      const [x, z] = route[(g.leg + 1) % route.length]!;
      const { nav } = sim;
      const back = nav.path(nav.nearest(who), nav.nearest({ x, y: who.y, z }));
      // 돌아가는 길에는 살피지 않는다
      g.pull = pull.t > -100 && back.length > 1 ? { path: back, at: pull.at, t: -100 } : null;
      return;
    }
    const [dx, dz] = [next.x - who.x, next.z - who.z];
    const d = Math.hypot(dx, dz);
    if (d < 0.4) return void pull.path.shift();
    const v = WATCH.pace * 1.25;
    [who.vx, who.vz] = [(dx / d) * v, (dz / d) * v];
    who.x += who.vx * dt;
    who.z += who.vz * dt;
    who.yaw = wrapAngle(who.yaw + wrapAngle(yawTo(dx, dz) - who.yaw) * damp(4, dt));
  }
  private patrol(sim: Sim, g: Guard, dt: number): void {
    const { who, route } = g;
    const wary = this.last && this.level > WATCH.wary && Math.hypot(this.last.x - who.x, this.last.z - who.z) < WATCH.range;
    if (g.pull && !wary) return this.follow(sim, g, dt);
    const [x, z] = route[(g.leg + 1) % route.length]!;
    const [dx, dz] = [x - who.x, z - who.z];
    const d = Math.hypot(dx, dz);
    let yaw = who.yaw;
    who.vx = who.vz = 0;
    if (wary) yaw = yawTo(this.last!.x - who.x, this.last!.z - who.z);
    else if (g.wait > 0) {
      g.wait -= dt;
      yaw = who.yaw + Math.sin(sim.time * 0.9 + who.id) * 0.7 * dt;
    } else if (d < 0.3) {
      g.leg = (g.leg + 1) % route.length;
      g.wait = 1.6 + (who.id % 3) * 0.8;
    } else {
      yaw = yawTo(dx, dz);
      [who.vx, who.vz] = [(dx / d) * WATCH.pace, (dz / d) * WATCH.pace];
      who.x += who.vx * dt;
      who.z += who.vz * dt;
    }
    who.yaw = wrapAngle(who.yaw + wrapAngle(yaw - who.yaw) * damp(wary ? 5 : 3, dt));
  }
  /** 들킨 뒤: 마지막으로 본 자리로 몰려온다. 보병 AI가 싸움을 맡는다. */
  private chase(sim: Sim, dt: number): void {
    if ((this.chaseT -= dt) > 0) return;
    this.chaseT = 2;
    const { x, y, z } = sim.player;
    this.last = { x, y, z };
    for (const { who } of this.guards) if (who.alive && who.brain) {
      who.brain.post = { x, y, z, r: 7 };
      who.brain.repathT = 0;
      who.brain.alertT = 3;
    }
  }
  /** 손이 닿는, 나를 보지 못한 보초 */
  prey(sim: Sim): Guard | null {
    const p = sim.player;
    if (this.alarm || !p.alive) return null;
    return this.guards.find((g) => g.who.alive && Math.hypot(g.who.x - p.x, g.who.z - p.z) < WATCH.reach && Math.abs(wrapAngle(yawTo(p.x - g.who.x, p.z - g.who.z) - g.who.yaw)) > 1.2) ?? null;
  }
  takedown(sim: Sim): boolean {
    const g = this.prey(sim);
    if (!g) return false;
    sim.damage(g.who, 999, sim.player, false, sim.player.loadout.slot.def.id);
    this.takedowns++;
    this.events.push({ t: 'takedown', who: g.who });
    return true;
  }
}
