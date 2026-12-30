import { gap, sub, turnToward, unit, type Mover } from './flight';
import type { Vec3 } from './math';

/** 요격 미사일 방어 체계 「철우산」: 레이더로 포탄의 포물선을 쫓아 떨어질 자리를 내다보고, 요격 미사일로 공중에서 부순다 */
export const SHIELD = {
  name: '철우산',
  /** 발사관의 자리 */
  at: { x: 6.4, y: 2.6, z: 4.6 },
  /** 발사관에 든 수와 하나를 다시 채우는 시간(초) */
  max: 6,
  reload: 5.2,
  /** 한꺼번에 떠 있을 수 있는 수 */
  tubes: 2,
  /** 다시 쏘기까지(초). 스스로 쏠 때는 확인을 거쳐 더 느리다. */
  gap: 0.6,
  auto: 2.4,
  /** 레이더가 보는 거리(m)와 고도 */
  radar: { range: 760, floor: 12 },
  /** 이보다 늦으면 닿지 못하고, 이보다 이르면 자동으로는 쏘지 않는다(떨어지기까지 남은 초) */
  late: 0.9,
  early: 4.2,
  speed: 240,
  turn: 3.4,
  /** 근접 신관이 터지는 거리(m) */
  burst: 9,
  life: 5,
} as const;

export interface Falling extends Mover {
  id: number;
}
/** 떨어질 자리와 남은 시간 */
export interface Impact {
  id: number;
  eta: number;
  /** 지키는 진지까지(m) */
  dist: number;
  x: number;
  z: number;
}
export interface Umbrella extends Mover {
  id: number;
  target: number;
  left: number;
}
export type ShieldEvent = { t: 'fire'; auto: boolean } | { t: 'kill'; id: number; at: Vec3 } | { t: 'miss'; at: Vec3 };

/** 지금의 자리와 빠르기만으로 포물선을 이어 땅에 닿을 자리를 셈한다. g: 떨어지는 가속도(m/s²) */
export function predict(s: Falling, g: number): Impact {
  const eta = (s.vy + Math.sqrt(Math.max(0, s.vy * s.vy + 2 * g * Math.max(0, s.y)))) / g;
  const [x, z] = [s.x + s.vx * eta, s.z + s.vz * eta];
  return { id: s.id, eta, dist: Math.hypot(x, z), x, z };
}

export class Shield {
  ammo: number = SHIELD.max;
  auto = true;
  cooldown = 0;
  fired = 0;
  kills = 0;
  up: Umbrella[] = [];
  /** 레이더에 잡힌 포탄의 낙탄 예상. 급한 순서다. */
  incoming: Impact[] = [];
  events: ShieldEvent[] = [];
  private autoT = 0;
  private refill = 0;
  private serial = 0;

  constructor(private readonly g: number) {}
  get active(): boolean {
    return this.incoming.length > 0 || this.up.length > 0;
  }
  /** 아직 아무도 맡지 않은 가장 급한 포탄 */
  get next(): Impact | null {
    return this.incoming.find((i) => i.eta > SHIELD.late && !this.up.some((m) => m.target === i.id)) ?? null;
  }
  get ready(): boolean {
    return this.ammo > 0 && this.cooldown <= 0 && this.up.length < SHIELD.tubes;
  }
  toggle(on = !this.auto): boolean {
    this.auto = on;
    return on;
  }
  /** 가장 급한 낙탄 예상 포탄으로 쏜다 */
  fire(auto = false): boolean {
    const to = this.next;
    if (!to || !this.ready) return false;
    this.ammo--;
    this.fired++;
    this.cooldown = SHIELD.gap;
    this.autoT = SHIELD.auto;
    const { x, y, z } = SHIELD.at;
    // 세워진 발사관에서 떨어질 쪽 하늘로 튀어 나간다
    const d = unit({ x: to.x * 0.3 - x * 0.1, y: 60, z: -34 });
    this.up.push({ id: this.serial++, target: to.id, x, y, z, vx: d.x * 70, vy: d.y * 70, vz: d.z * 70, left: SHIELD.life });
    this.events.push({ t: 'fire', auto });
    return true;
  }
  step(dt: number, shells: readonly Falling[]): void {
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.autoT = Math.max(0, this.autoT - dt);
    // 하나씩 천천히 채운다
    this.refill = this.ammo < SHIELD.max ? this.refill + dt : 0;
    if (this.refill >= SHIELD.reload) {
      this.refill = 0;
      this.ammo++;
    }
    const { range, floor } = SHIELD.radar;
    this.incoming = shells.filter((s) => s.y > floor && Math.hypot(s.x, s.z) < range).map((s) => predict(s, this.g)).sort((a, b) => a.eta - b.eta);
    if (this.auto && this.autoT <= 0 && (this.next?.eta ?? Infinity) < SHIELD.early) this.fire(true);
    this.fly(dt, shells);
  }
  private fly(dt: number, shells: readonly Falling[]): void {
    const down = new Set<number>();
    this.up = this.up.filter((m) => {
      const t = shells.find((s) => s.id === m.target && !down.has(s.id));
      const speed = Math.min(SHIELD.speed, Math.hypot(m.vx, m.vy, m.vz) + 420 * dt);
      let d: Vec3 = unit({ x: m.vx, y: m.vy, z: m.vz });
      if (t) {
        // 포탄이 포물선을 따라 가 있을 자리를 겨눈다
        const k = Math.min(3, gap(m, t) / (speed + Math.hypot(t.vx, t.vy, t.vz)));
        d = turnToward(d, sub({ x: t.x + t.vx * k, y: t.y + t.vy * k - (this.g * k * k) / 2, z: t.z + t.vz * k }, m), SHIELD.turn * dt);
      }
      [m.vx, m.vy, m.vz] = [d.x * speed, d.y * speed, d.z * speed];
      m.x += m.vx * dt;
      m.y += m.vy * dt;
      m.z += m.vz * dt;
      m.left -= dt;
      // 마주 오는 둘이 한 걸음에 지나치는 거리의 절반까지 신관이 닿는다
      if (t && gap(m, t) < SHIELD.burst + Math.hypot(m.vx - t.vx, m.vy - t.vy, m.vz - t.vz) * dt * 0.5) {
        down.add(t.id);
        this.kills++;
        this.events.push({ t: 'kill', id: t.id, at: { x: t.x, y: t.y, z: t.z } });
        return false;
      }
      if (t && m.left > 0 && m.y > 0) return true;
      this.events.push({ t: 'miss', at: { x: m.x, y: Math.max(1, m.y), z: m.z } });
      return false;
    });
  }
}
