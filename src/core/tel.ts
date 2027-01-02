import type { Point } from './conquest';
import { angleOf, sub } from './flight';
import { clamp, dirFromAngles, type Team, type Vec3 } from './math';
import { LAUNCH, TEL_STOPS, TEL_LOOP, telAt } from './opsmap';
import { makeBody } from './physics';
import type { Mission, Sim } from './sim';
import { blocked, type Solid } from './solids';
import { Watch } from './watch';

export const TEL = {
  /** 멈춰 숨는 시간(초)과 달리는 빠르기 */
  hide: 24,
  speed: 5.2,
  /** 차체가 길 모퉁이에서 도는 최대 빠르기(라디안/초). 사람처럼 제자리에서 홱 돌지 않는다 */
  turn: 1.0,
  /** 알아보는 거리(m)와 시선에서 벗어나도 되는 각 */
  see: 78,
  glance: 0.34,
  spot: 0.7,
  /** 레이저: 닿는 거리, 표적에서 벗어나도 되는 거리(m), 잠그는 시간, 놓쳤을 때 풀리는 빠르기 */
  range: 96,
  aim: 3.4,
  lock: 3.2,
  slip: 0.38,
  /** 항공기가 오기까지(초), 폭탄이 떨어지는 시간, 다시 부를 수 있는 수 */
  inbound: 9,
  drop: 1.5,
  sorties: 3,
  /** 발사까지 남은 시간(초). 마지막 30초 동안 발사관을 세운다. */
  launch: 270,
  erect: 30,
  exit: 4,
  outro: 3.6,
} as const;
export type TelPhase = 'search' | 'mark' | 'inbound' | 'drop' | 'exfil' | 'done' | 'failed';
export type TelEvent =
  | { t: 'found' }
  | { t: 'moving'; on: boolean }
  | { t: 'lock' }
  | { t: 'inbound'; left: number }
  | { t: 'abort'; left: number }
  | { t: 'drop' }
  | { t: 'hit'; at: Vec3 }
  | { t: 'launch'; at: Vec3 }
  | { t: 'done' }
  | { t: 'fail'; why: 'down' | 'launch' | 'spent' };

/** 이동식 발사대를 찾아 레이저로 비추고, 항공기를 불러 부순다 */
export class TelMission implements Mission {
  time = 0;
  outro = 0;
  phase: TelPhase = 'search';
  events: TelEvent[] = [];
  readonly watch: Watch;
  /** 발사대가 길을 따라 온 거리, 달리는 중인지, 남은 대기 시간 */
  run: number = TEL_STOPS[0]!;
  moving = false;
  hideT: number = TEL.hide;
  private stop = 0;
  /** 레이저 0..1, 지금 비추고 있는지 */
  lock = 0;
  lasing = false;
  holding = false;
  sorties: number = TEL.sorties;
  /** 항공기가 오기까지 남은 시간 */
  eta = 0;
  countdown: number = TEL.launch;
  destroyed = false;
  private spotT = 0;
  private ready = false;
  readonly solid: Solid = { x0: 0, y0: 0, z0: 0, x1: 0, y1: 3.2, z1: 0, mat: 'metal' };

  constructor(lamps: readonly Vec3[]) {
    this.watch = new Watch(LAUNCH.routes, lamps);
    this.place();
  }
  get over(): boolean {
    return this.phase === 'done' || this.phase === 'failed';
  }
  get at(): Vec3 {
    const { x, z } = telAt(this.run);
    return { x, y: 1.7, z };
  }
  get yaw(): number {
    const { dx, dz } = telAt(this.run);
    return Math.atan2(-dx, -dz);
  }
  /** 발사관이 선 정도 0..1 */
  get erect(): number {
    return clamp(1 - this.countdown / TEL.erect, 0, 1);
  }
  live(points: readonly Point[]): readonly Point[] {
    return points.slice(0, 1);
  }
  judge(sim: Sim): Team | null {
    if (this.phase === 'failed' || !sim.player.alive) return 'enemy';
    return this.phase === 'done' && this.outro >= TEL.outro ? 'ally' : null;
  }
  setup(sim: Sim): void {
    if (this.ready) return;
    this.ready = true;
    this.watch.setup(sim);
    sim.solids.push(this.solid);
    Object.assign(sim.player, makeBody(LAUNCH.start.x, 0, LAUNCH.start.z), { yaw: -Math.PI / 2, pitch: 0 });
  }
  private place(): void {
    const { x, z, dx } = telAt(this.run);
    // 축에 맞춘 상자라 비스듬할 때는 조금 넉넉하다
    const [w, l] = Math.abs(dx) > 0.7 ? [4.6, 1.8] : [1.8, 4.6];
    Object.assign(this.solid, { x0: x - w, x1: x + w, z0: z - l, z1: z + l });
  }
  /** 눈에서 발사대까지 트였는지. 발사대 자신은 빼고 본다. */
  clear(sim: Sim): boolean {
    return !blocked(sim.eye(sim.player), this.at, sim.solids.filter((s) => s !== this.solid));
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

  step(sim: Sim, dt: number): void {
    this.setup(sim);
    if (this.over) return void (this.outro += dt);
    this.time += dt;
    this.watch.step(sim, dt);
    if (!sim.player.alive) return this.fail('down');
    if (!this.destroyed) {
      this.drive(dt);
      if (this.phase !== 'drop' && (this.countdown -= dt) <= 0) {
        this.events.push({ t: 'launch', at: this.at });
        return this.fail('launch');
      }
    }
    if (this.phase === 'search') this.search(sim, dt);
    if (this.phase === 'mark' || this.phase === 'inbound') this.lase(sim, dt);
    else this.lasing = false;
    if (this.phase === 'inbound' && (this.eta -= dt) <= 0) {
      this.phase = 'drop';
      this.eta = TEL.drop;
      this.events.push({ t: 'drop' });
    } else if (this.phase === 'drop' && (this.eta -= dt) <= 0) this.strike();
    else if (this.phase === 'exfil' && Math.hypot(sim.player.x - LAUNCH.exit.x, sim.player.z - LAUNCH.exit.z) < TEL.exit) {
      this.phase = 'done';
      this.events.push({ t: 'done' });
    }
  }
  private drive(dt: number): void {
    // 발사관을 세우면 더 움직이지 않는다. 폭탄이 떨어지는 동안에도 선다.
    if (this.erect > 0 || this.phase === 'drop') return void (this.moving = false);
    if (!this.moving) {
      if ((this.hideT -= dt) > 0) return;
      this.moving = true;
      this.stop = (this.stop + 1) % TEL_STOPS.length;
      this.events.push({ t: 'moving', on: true });
    }
    const left = (((TEL_STOPS[this.stop]! - this.run) % TEL_LOOP) + TEL_LOOP) % TEL_LOOP;
    const step = TEL.speed * Math.min(1, 0.35 + left / 10) * dt;
    this.run += Math.min(step, left);
    this.place();
    if (left > step) return;
    this.moving = false;
    this.hideT = TEL.hide;
    this.events.push({ t: 'moving', on: false });
  }
  private search(sim: Sim, dt: number): void {
    const p = sim.player;
    const seen = this.dist(sim) < TEL.see && angleOf(sub(this.at, sim.eye(p)), dirFromAngles(p.yaw, p.pitch)) < TEL.glance && this.clear(sim);
    this.spotT = seen ? this.spotT + dt : 0;
    if (this.spotT < TEL.spot) return;
    this.phase = 'mark';
    this.events.push({ t: 'found' });
  }
  private lase(sim: Sim, dt: number): void {
    this.lasing = this.holding && this.dist(sim) < TEL.range && this.off(sim) < TEL.aim && this.clear(sim);
    this.lock = clamp(this.lock + (this.lasing ? dt / TEL.lock : -dt * TEL.slip), 0, 1);
    if (this.phase === 'mark') {
      if (this.lock < 1) return;
      this.phase = 'inbound';
      this.sorties--;
      this.eta = TEL.inbound;
      this.events.push({ t: 'lock' }, { t: 'inbound', left: this.sorties });
    } else if (this.lock <= 0) {
      this.events.push({ t: 'abort', left: this.sorties });
      if (!this.sorties) return this.fail('spent');
      this.phase = 'mark';
    }
  }
  /** 명중. 발사대가 부서지고 기지가 깨어난다. */
  strike(): void {
    this.destroyed = true;
    this.moving = this.lasing = false;
    this.phase = 'exfil';
    this.events.push({ t: 'hit', at: this.at });
  }
  private fail(why: 'down' | 'launch' | 'spent'): void {
    this.phase = 'failed';
    this.events.push({ t: 'fail', why });
  }
}
