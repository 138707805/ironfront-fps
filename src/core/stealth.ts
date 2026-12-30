import type { Point } from './conquest';
import type { Team, Vec3 } from './math';
import { makeBody } from './physics';
import { CAMP } from './opsmap';
import type { Mission, Sim } from './sim';
import { Watch } from './watch';

export const BOMB = {
  /** 손이 닿는 거리와 설치하는 데 걸리는 시간(초) */
  reach: 2.8,
  plant: 4,
  /** 저절로 터지기까지(초), 직접 터뜨릴 수 있는 거리, 이 안이면 휘말린다(m) */
  fuse: 45,
  safe: 24,
  blast: 17,
  exit: 4,
  /** 들킨 뒤 탄약고가 봉쇄되기까지(초). 설치를 마쳤으면 재지 않는다. */
  lockdown: 75,
  outro: 3.6,
} as const;
export type StealthPhase = 'infil' | 'armed' | 'exfil' | 'done' | 'failed';
export type StealthEvent = { t: 'planting' } | { t: 'planted' } | { t: 'blown'; at: Vec3 } | { t: 'done' } | { t: 'fail'; why: 'down' | 'lockdown' };

/** 잠입해 폭탄을 심고, 터뜨리고, 빠져나온다 */
export class StealthMission implements Mission {
  time = 0;
  outro = 0;
  phase: StealthPhase = 'infil';
  events: StealthEvent[] = [];
  /** 설치 0..1. 손을 떼면 조금씩 풀린다. */
  plant = 0;
  fuse: number = BOMB.fuse;
  lockdown: number = BOMB.lockdown;
  /** E를 누르고 있는지 */
  holding = false;
  readonly watch: Watch;
  readonly at: Vec3 = { x: CAMP.ammo.x + 1.6, y: 0, z: CAMP.ammo.z };
  private ready = false;

  constructor(lamps: readonly Vec3[]) {
    this.watch = new Watch(CAMP.routes, lamps);
  }
  get over(): boolean {
    return this.phase === 'done' || this.phase === 'failed';
  }
  live(points: readonly Point[]): readonly Point[] {
    return points.slice(0, 1);
  }
  judge(sim: Sim): Team | null {
    if (this.phase === 'failed' || !sim.player.alive) return 'enemy';
    return this.phase === 'done' && this.outro >= BOMB.outro ? 'ally' : null;
  }
  setup(sim: Sim): void {
    if (this.ready) return;
    this.ready = true;
    this.watch.setup(sim);
    Object.assign(sim.player, makeBody(CAMP.start.x, 0, CAMP.start.z), { yaw: -Math.PI / 2, pitch: 0 });
  }
  /** 지금 갈 곳 */
  get goal(): Vec3 {
    return this.phase === 'infil' ? this.at : { ...CAMP.exit, y: 0 };
  }
  near(p: Vec3, at: { x: number; z: number }, r: number): boolean {
    return Math.hypot(p.x - at.x, p.z - at.z) < r;
  }
  canPlant(sim: Sim): boolean {
    return this.phase === 'infil' && sim.player.alive && this.near(sim.player, this.at, BOMB.reach);
  }
  canBlow(sim: Sim): boolean {
    return this.phase === 'armed' && !this.near(sim.player, this.at, BOMB.safe);
  }
  /** E를 한 번 누름: 뒤에서 제압하거나 폭파한다 */
  use(sim: Sim): boolean {
    if (this.over) return false;
    if (this.watch.takedown(sim)) return true;
    if (!this.canBlow(sim)) return false;
    this.blow(sim);
    return true;
  }
  step(sim: Sim, dt: number): void {
    this.setup(sim);
    if (this.over) return void (this.outro += dt);
    this.time += dt;
    this.watch.step(sim, dt);
    if (!sim.player.alive) return this.fail('down');
    if (this.phase === 'infil') {
      const on = this.holding && this.canPlant(sim);
      if (on && !this.plant) this.events.push({ t: 'planting' });
      this.plant = Math.min(1, Math.max(0, this.plant + (on ? dt / BOMB.plant : -dt / 3)));
      if (this.plant >= 1) this.arm();
      else if (this.watch.alarm && (this.lockdown -= dt) <= 0) this.fail('lockdown');
    } else if (this.phase === 'armed') {
      if ((this.fuse -= dt) <= 0) this.blow(sim);
    } else if (this.near(sim.player, CAMP.exit, BOMB.exit)) {
      this.phase = 'done';
      this.events.push({ t: 'done' });
    }
  }
  arm(): void {
    this.plant = 1;
    this.phase = 'armed';
    this.events.push({ t: 'planted' });
  }
  /** 터진다. 가까이 있으면 휘말린다. */
  blow(sim: Sim): void {
    this.phase = 'exfil';
    this.events.push({ t: 'blown', at: { ...this.at, y: 1 } });
    this.watch.sound(sim);
    const d = Math.hypot(sim.player.x - this.at.x, sim.player.z - this.at.z);
    if (d < BOMB.blast) sim.damage(sim.player, 140 * (1 - d / BOMB.blast) + 20, sim.player, false, 'grenade', this.at);
  }
  private fail(why: 'down' | 'lockdown'): void {
    this.phase = 'failed';
    this.events.push({ t: 'fail', why });
  }
}
