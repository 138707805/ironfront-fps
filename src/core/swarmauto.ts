import { gap, turnToward, unit } from './flight';
import { clamp, type Rng, type Vec3 } from './math';
import { BASE, closest, Compound, EASY, Strike, type Easy, type Salvo, type Site, type Threat } from './strike';
import { SWARM } from './swarm';

export const AUTO = {
  /** 한 번에 떠나는 수 */
  wing: 6,
  /** 다음 편대를 보내기까지(초) */
  gap: 1.6,
  /** 떠나는 자리: 관측 고지의 양옆 뒤 */
  from: { x: 34, y: 58, z: 70 },
  /** 파고드는 높이와 내리꽂기 시작하는 거리(m) */
  low: 11,
  dive: 46,
  turn: 1.9,
  /** 좌우로 흔드는 폭(m)과 이웃으로 치는 거리(m) */
  weave: 16,
  crowd: 15,
  /** 이 시간이 지나도 못 닿으면 떨어진다(초) */
  life: 20,
  /** 드론은 느리고 낮아 포탄과 미사일보다 조금 더 걸린다 */
  easy: { ...EASY, gun: 0.4, sure: 0.62 },
} as const;

export interface AutoDrone extends Threat {
  state: 'fly' | 'gone';
  phase: number;
  t: number;
  /** 맡은 표적과 노리는 자리 */
  goal: Site | null;
  to: Vec3;
  /** 저마다 어긋나 내리꽂는 자리 */
  off: Vec3;
  salvo: Salvo;
}

/** 3단계 자폭 드론 「말벌」: 표적만 정해 주면 여섯 대씩 스스로 파고든다. 떠난 뒤에는 손댈 수 없다. */
export class SwarmAuto extends Strike {
  readonly field: Compound;
  drones: AutoDrone[] = [];
  /** 아직 떠나지 않은 수 */
  left: number = SWARM.count;
  sorties = 0;
  private wait = 0;
  private serial = 0;

  constructor(private readonly rng: Rng, easy: Easy = AUTO.easy) {
    super();
    this.field = new Compound(rng, ['ammo', 'radar', 'trucks', 'fuel-2'], easy);
  }
  protected get spent(): boolean {
    return !this.left && !this.drones.length;
  }
  get ready(): boolean {
    return !this.over && this.left > 0 && this.wait <= 0;
  }
  /** 조준점 곁의 표적(없으면 조준점 그대로)으로 한 편대를 한꺼번에 보낸다 */
  fire(): boolean {
    if (!this.ready) return false;
    const { rng, pick } = this;
    const goal = pick && Math.hypot(pick.x - this.aim.x, pick.z - this.aim.z) < 40 ? pick : null;
    const n = Math.min(AUTO.wing, this.left);
    const salvo = this.muster(n);
    if (!goal) salvo.name = '조준점';
    for (let i = 0; i < n; i++) {
      const side = i % 2 ? 1 : -1;
      const row = Math.floor(i / 2);
      const at = { x: side * (AUTO.from.x + row * 9 + rng() * 4), y: AUTO.from.y + rng() * 7, z: AUTO.from.z + row * 13 + rng() * 6 };
      const off = { x: (rng() - 0.5) * 9, y: 0, z: (rng() - 0.5) * 9 };
      this.drones.push({ id: this.serial++, ...at, vx: 0, vy: 0, vz: -SWARM.dash, alive: true, seen: 0, lockable: true, state: 'fly', phase: rng() * 6.28, t: 0, goal, to: { x: this.aim.x, y: 0, z: this.aim.z }, off, salvo });
    }
    this.left -= n;
    this.counter.fired += n;
    this.sorties++;
    this.wait = AUTO.gap;
    this.field.events.push({ t: 'launch', at: { ...this.drones.at(-1)! }, kind: 'drone' });
    return true;
  }
  /** 떠난 드론은 조종하지 않는다 */
  act(): boolean {
    return false;
  }
  alt(): boolean {
    return false;
  }

  step(dt: number): void {
    this.time += dt;
    this.wait -= dt;
    for (const d of this.drones) this.fly(d, dt);
    this.field.step(dt, this.drones);
    for (const d of this.drones) {
      if (!d.alive) {
        d.state = 'gone';
        this.field.events.push({ t: 'down', at: { x: d.x, y: d.y, z: d.z }, kind: 'drone' });
        this.tally('down', d.salvo);
      } else if (d.y < 1 || d.t > AUTO.life) {
        d.state = 'gone';
        d.alive = false;
        const { easy } = this.field;
        this.tally(this.strike({ x: d.x, y: 0, z: d.z }, SWARM.blast * (easy?.blast ?? 1), SWARM.damage * (easy?.damage ?? 1)) ? 'hit' : 'miss', d.salvo);
      }
    }
    this.drones = this.drones.filter((d) => d.state === 'fly');
    this.settle();
  }
  private fly(d: AutoDrone, dt: number): void {
    d.t += dt;
    // 맡은 표적이 먼저 무너졌으면 가장 가까운 남은 표적으로 돌린다
    if (d.goal && !d.goal.alive) d.goal = closest(this.field.goals, d);
    if (d.goal) d.to = { x: d.goal.x, y: 0, z: d.goal.z };
    const [dx, dz] = [d.to.x + d.off.x - d.x, d.to.z + d.off.z - d.z];
    const flat = Math.hypot(dx, dz) || 1;
    let want: Vec3;
    if (flat < AUTO.dive) want = { x: dx, y: -d.y * 1.1, z: dz };
    else {
      // 낮게 깔려 좌우로 흔들며 간다
      const sway = (Math.cos(d.t * 2.3 + d.phase) * AUTO.weave) / SWARM.dash;
      const y = AUTO.low + Math.sin(d.t * 1.7 + d.phase) * 3;
      want = { x: dx / flat - (dz / flat) * sway, y: clamp((y - d.y) / 60, -0.5, 0.35), z: dz / flat + (dx / flat) * sway };
    }
    const dir = turnToward(unit({ x: d.vx, y: d.vy, z: d.vz }), want, AUTO.turn * (flat < AUTO.dive ? 1.8 : 1) * dt);
    [d.vx, d.vy, d.vz] = [dir.x * SWARM.dash, dir.y * SWARM.dash, dir.z * SWARM.dash];
    d.x += d.vx * dt;
    d.y += d.vy * dt;
    d.z += d.vz * dt;
    if (Math.hypot(d.x - BASE.x, d.z - BASE.z) < SWARM.detect) this.field.alarm();
    // 높이 뜨고 서로 뭉칠수록 방공망에 잘 걸린다
    const near = this.drones.reduce((n, o) => n + (o !== d && gap(o, d) < AUTO.crowd ? 1 : 0), 0);
    d.seen = clamp(clamp((d.y - 3) / 45, 0.2, 1) * (1 + near * 0.18), 0, 1);
  }
}
