import { gap, sub, turnToward, unit } from './flight';
import { clamp, damp, wrapAngle, type Rng, type Vec3 } from './math';
import { BASE, Compound, Strike, type Threat } from './strike';

export const SWARM = {
  count: 24,
  /** 한 번에 돌입시키는 수 */
  wing: 4,
  speed: 36,
  dash: 64,
  turn: 0.7,
  /** 날 수 있는 높이와 오르내리는 빠르기 */
  alt: { min: 7, max: 70, rate: 22 },
  start: { x: 0, y: 24, z: 330 },
  blast: 9,
  damage: 60,
  gap: 0.55,
  /** 산개: 벌어지는 배율, 유지 시간, 다시 쓰기까지(초) */
  spread: { wide: 2.3, sec: 4.5, cool: 9 },
  /** 방공망이 알아채는 거리 */
  detect: 380,
} as const;

export type DroneState = 'fly' | 'dive' | 'gone';
export interface SwarmDrone extends Threat {
  state: DroneState;
  /** 편대 안의 자리와 저마다의 흔들림 */
  slot: Vec3;
  phase: number;
  to: Vec3 | null;
}

/** 3단계 자폭 드론 편대: 낮게 몰고 들어가 네 대씩 떼어 보낸다 */
export class SwarmRaid extends Strike {
  readonly field: Compound;
  readonly drones: SwarmDrone[];
  /** 편대의 머리 */
  readonly lead = { ...SWARM.start, yaw: 0, alt: SWARM.start.y as number };
  /** 벌어진 정도 1..wide */
  spread = 1;
  wideT = 0;
  coolT = 0;
  hits = 0;
  sent = 0;
  private wait = 0;

  constructor(rng: Rng) {
    super();
    this.field = new Compound(rng, ['ammo', 'radar', 'trucks', 'fuel-2']);
    this.drones = Array.from({ length: SWARM.count }, (_, id) => {
      // 여섯 줄 네 칸을 조금씩 흐트러뜨린다
      const slot = { x: ((id % 6) - 2.5) * 5.2 + (rng() - 0.5) * 3, y: (rng() - 0.5) * 4, z: Math.floor(id / 6) * 6 + rng() * 3 };
      return { id, ...SWARM.start, vx: 0, vy: 0, vz: -SWARM.speed, x: SWARM.start.x + slot.x, y: SWARM.start.y + slot.y, z: SWARM.start.z + slot.z, alive: true, seen: 0, lockable: false, state: 'fly' as DroneState, slot, phase: rng() * 6.28, to: null };
    });
  }
  get flying(): SwarmDrone[] {
    return this.drones.filter((d) => d.state === 'fly');
  }
  get left(): number {
    return this.drones.filter((d) => d.state !== 'gone').length;
  }
  get diving(): number {
    return this.drones.filter((d) => d.state === 'dive').length;
  }
  protected get spent(): boolean {
    return !this.left;
  }
  /** 기수와 높이. yaw는 가려는 방향, climb는 -1..1 */
  steer(yaw: number, climb: number, dt: number): void {
    const { lead } = this;
    lead.yaw = wrapAngle(lead.yaw + clamp(wrapAngle(yaw - lead.yaw), -SWARM.turn * dt, SWARM.turn * dt));
    lead.alt = clamp(lead.alt + climb * SWARM.alt.rate * dt, SWARM.alt.min, SWARM.alt.max);
  }
  /** 조준점으로 네 대를 돌입시킨다 */
  fire(): boolean {
    if (this.over || this.wait > 0) return false;
    const { aim } = this;
    const wing = this.flying.sort((a, b) => gap(a, aim) - gap(b, aim)).slice(0, SWARM.wing);
    if (!wing.length) return false;
    this.wait = SWARM.gap;
    wing.forEach((d, i) => {
      d.state = 'dive';
      d.to = { x: aim.x + ((i % 2) - 0.5) * 5, y: 0, z: aim.z + (Math.floor(i / 2) - 0.5) * 5 };
    });
    this.sent += wing.length;
    this.field.events.push({ t: 'launch', at: { ...wing[0]! }, kind: 'drone' });
    return true;
  }
  /** 산개 */
  act(): boolean {
    if (this.over || this.coolT > 0) return false;
    this.wideT = SWARM.spread.sec;
    this.coolT = SWARM.spread.cool;
    return true;
  }
  /** 바로 낮게 깔린다 */
  alt(): boolean {
    if (this.over) return false;
    this.lead.alt = SWARM.alt.min;
    return true;
  }

  step(dt: number): void {
    this.time += dt;
    this.wait -= dt;
    this.coolT = Math.max(0, this.coolT - dt);
    this.wideT = Math.max(0, this.wideT - dt);
    this.spread += ((this.wideT > 0 ? SWARM.spread.wide : 1) - this.spread) * damp(3, dt);
    const { lead } = this;
    const [sin, cos] = [Math.sin(lead.yaw), Math.cos(lead.yaw)];
    lead.x -= sin * SWARM.speed * dt;
    lead.z -= cos * SWARM.speed * dt;
    lead.y += (lead.alt - lead.y) * damp(1.8, dt);
    if (Math.hypot(lead.x - BASE.x, lead.z - BASE.z) < SWARM.detect) this.field.alarm();
    for (const d of this.drones) {
      if (d.state === 'gone') continue;
      const was = { x: d.x, y: d.y, z: d.z };
      if (d.state === 'fly') {
        const s = d.slot;
        const [ox, oz] = [s.x * this.spread, s.z * this.spread];
        const bob = Math.sin(this.time * 2.1 + d.phase);
        const to = { x: lead.x + ox * cos + oz * sin + bob * 0.8, y: Math.max(4, lead.y + s.y * this.spread + bob * 0.7), z: lead.z - ox * sin + oz * cos };
        const k = damp(2.6, dt);
        d.x += (to.x - d.x) * k + d.vx * dt * (1 - k) * 0.6;
        d.y += (to.y - d.y) * k;
        d.z += (to.z - d.z) * k + d.vz * dt * (1 - k) * 0.6;
      } else {
        // 멀면 높이를 지키며 기수부터 돌리고, 곁에 와서 내리꽂는다
        const far = Math.hypot(d.to!.x - d.x, d.to!.z - d.z) > 32;
        const dir = turnToward(unit({ x: d.vx, y: d.vy, z: d.vz }), sub({ ...d.to!, y: far ? 9 : 0 }, d), 2.6 * dt);
        d.x += dir.x * SWARM.dash * dt;
        d.y += dir.y * SWARM.dash * dt;
        d.z += dir.z * SWARM.dash * dt;
      }
      [d.vx, d.vy, d.vz] = [(d.x - was.x) / dt, (d.y - was.y) / dt, (d.z - was.z) / dt];
      // 낮고 흩어질수록 덜 드러난다. 내리꽂는 동안은 빨라서 반만 맞는다.
      d.seen = clamp((d.y - 3) / 45, 0.12, 1) / this.spread * (d.state === 'dive' ? 0.5 : 1) * 0.8;
    }
    this.field.step(dt, this.drones.filter((d) => d.state !== 'gone'));
    for (const d of this.drones) {
      if (d.state === 'gone') continue;
      if (!d.alive) {
        d.state = 'gone';
        this.field.events.push({ t: 'down', at: { x: d.x, y: d.y, z: d.z }, kind: 'drone' });
      } else if (d.state === 'dive' && (d.y < 1 || gap(d, d.to!) < 3)) {
        d.state = 'gone';
        d.alive = false;
        const sum = (): number => this.field.sites.reduce((n, s) => n + s.left, 0);
        const before = sum();
        this.field.blast({ x: d.x, y: 0, z: d.z }, SWARM.blast, SWARM.damage);
        if (sum() < before) this.hits++;
      }
    }
    this.settle();
  }
}
/** 편대가 듣는 이에게 얼마나 시끄러운지 0..1. 수가 많고 가까울수록 크다. */
export function buzz(drones: readonly Vec3[], ear: Vec3): number {
  let sum = 0;
  for (const d of drones) sum += 1 / (1 + (gap(d, ear) / 22) ** 2);
  return clamp(sum / 6, 0, 1);
}
