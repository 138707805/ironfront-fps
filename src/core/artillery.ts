import { clamp, type Rng, type Vec3 } from './math';
import { Compound, Strike, type Threat } from './strike';

export const HOW = {
  /** 화면 밖 포대: 관측자의 왼쪽 뒤 */
  battery: { x: -240, y: 0, z: 880 },
  /** 날아가는 시간(초)과 가장 높이 오르는 곳(m) */
  flight: 6.2,
  apex: 330,
  /** 한 발의 폭발 반경과 피해, 집중 사격의 수와 간격(초) */
  blast: 15,
  damage: 95,
  volley: 10,
  gap: 0.32,
  /** 흩어짐(표준편차, m): 거리 쪽이 옆보다 크다 */
  spread: { over: 9, right: 5.5 },
  /** 시험탄, 집중 사격의 수 */
  probes: 8,
  volleys: 4,
  /** 보정: 초당 옮기는 거리와 한도(m) */
  dial: 34,
  limit: 140,
} as const;

interface Shell extends Threat {
  from: Vec3;
  to: Vec3;
  t: number;
  probe: boolean;
}
export type GunPhase = 'aim' | 'flight' | 'adjust' | 'volley';

/** 포대에서 그 자리까지의 사격 제원 */
export function fireData(at: Vec3): { bearing: number; range: number; elevation: number } {
  const [dx, dz] = [at.x - HOW.battery.x, at.z - HOW.battery.z];
  const range = Math.hypot(dx, dz);
  return { bearing: ((Math.atan2(dx, -dz) * 180) / Math.PI + 360) % 360, range, elevation: (Math.atan((4 * HOW.apex) / range) * 180) / Math.PI };
}
/** 포탄이 높은 아치를 그리며 지나는 자리. t: 0..1 */
export const arc = (a: Vec3, b: Vec3, apex: number, t: number): Vec3 => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t + 4 * apex * t * (1 - t), z: a.z + (b.z - a.z) * t });
const gauss = (rng: Rng): number => Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(6.2832 * rng());

/** 1단계 곡사포 포격: 한 발 쏘아 보고, 오차를 고치고, 집중 사격한다 */
export class Artillery extends Strike {
  readonly field: Compound;
  phase: GunPhase = 'aim';
  shells: Shell[] = [];
  /** 표적으로 잡은 자리. 첫 발이나 새 표적을 정할 때 잡힌다. */
  mark: Vec3 | null = null;
  /** 관측자가 넣은 보정(m): 오른쪽, 멀리가 +. 표적을 바꿔도 남는다. */
  readonly corr = { right: 0, over: 0 };
  /** 바람과 포의 버릇. 플레이어는 모르고 탄착으로만 안다. */
  readonly bias: { right: number; over: number };
  last: { right: number; over: number } | null = null;
  probes: number = HOW.probes;
  volleys: number = HOW.volleys;
  fired = 0;
  private queue = 0;
  private wait = 0;
  private serial = 0;

  constructor(private readonly rng: Rng) {
    super();
    this.field = new Compound(rng, ['fuel-1', 'ammo', 'command']);
    const side = (): number => (rng() < 0.5 ? -1 : 1);
    this.bias = { right: side() * (22 + rng() * 26), over: side() * (28 + rng() * 34) };
  }
  protected get spent(): boolean {
    return !this.volleys && !this.queue && !this.shells.length;
  }
  /** 보정을 돌린다. right, over는 -1..1 */
  dial(right: number, over: number, dt: number): void {
    this.corr.right = clamp(this.corr.right + right * HOW.dial * dt, -HOW.limit, HOW.limit);
    this.corr.over = clamp(this.corr.over + over * HOW.dial * dt, -HOW.limit, HOW.limit);
  }
  /** 지금 넣은 제원이 겨누는 자리. 포대의 버릇은 들어 있지 않다. */
  get laid(): Vec3 {
    return this.shift(this.mark ?? this.aim, this.corr);
  }
  /** 관측자가 보는 쪽을 기준으로 옮긴다 */
  private shift(p: Vec3, by: { right: number; over: number }): Vec3 {
    const l = Math.hypot(p.x, p.z) || 1;
    const [ux, uz] = [p.x / l, p.z / l];
    return { x: p.x + ux * by.over - uz * by.right, y: 0, z: p.z + uz * by.over + ux * by.right };
  }
  private offset(p: Vec3, at: Vec3): { right: number; over: number } {
    const l = Math.hypot(p.x, p.z) || 1;
    const [ux, uz] = [p.x / l, p.z / l];
    const [dx, dz] = [at.x - p.x, at.z - p.z];
    return { over: dx * ux + dz * uz, right: -dx * uz + dz * ux };
  }
  private shoot(probe: boolean): void {
    const to = this.shift(this.laid, this.bias);
    const k = probe ? 0.25 : 1;
    const land = this.shift(to, { right: gauss(this.rng) * HOW.spread.right * k, over: gauss(this.rng) * HOW.spread.over * k });
    this.shells.push({ id: this.serial++, ...HOW.battery, vx: 0, vy: 0, vz: 0, alive: true, seen: 0, lockable: false, from: HOW.battery, to: land, t: 0, probe });
    this.fired++;
    this.field.events.push({ t: 'launch', at: HOW.battery, kind: 'shell' });
  }

  /** 시험탄 한 발. 표적이 없으면 조준점을 표적으로 잡는다. */
  fire(): boolean {
    if (this.over || this.queue || this.shells.length || !this.probes) return false;
    this.mark ??= { ...this.aim, y: 0 };
    this.probes--;
    this.phase = 'flight';
    this.shoot(true);
    return true;
  }
  /** 집중 사격 */
  act(): boolean {
    if (this.over || this.queue || this.shells.length || !this.volleys) return false;
    this.mark ??= { ...this.aim, y: 0 };
    this.volleys--;
    this.phase = 'volley';
    this.queue = HOW.volley;
    this.wait = 0;
    return true;
  }
  /** 표적을 지금 조준점으로 옮긴다. 보정은 그대로 이어진다. */
  alt(): boolean {
    if (this.over || this.queue || this.shells.length) return false;
    this.mark = { ...this.aim, y: 0 };
    this.last = null;
    this.phase = 'aim';
    return true;
  }

  step(dt: number): void {
    this.time += dt;
    if (this.queue && (this.wait -= dt) <= 0) {
      this.queue--;
      this.wait = HOW.gap;
      this.shoot(false);
    }
    for (const s of this.shells) {
      const was = { x: s.x, y: s.y, z: s.z };
      s.t += dt / HOW.flight;
      Object.assign(s, arc(s.from, s.to, HOW.apex, Math.min(1, s.t)));
      [s.vx, s.vy, s.vz] = [(s.x - was.x) / dt, (s.y - was.y) / dt, (s.z - was.z) / dt];
      // 내리꽂힐 때만 방공망에 걸린다. 시험탄 한 발은 눈에 띄지 않는다.
      s.seen = s.t > 0.68 && !s.probe ? 0.16 : 0;
    }
    this.field.step(dt, this.shells);
    const landed = this.shells.filter((s) => s.alive && s.t >= 1);
    for (const s of landed) {
      this.field.blast(s.to, HOW.blast, HOW.damage);
      if (!s.probe || !this.mark) continue;
      this.last = this.offset(this.mark, s.to);
      this.field.events.push({ t: 'splash', ...this.last });
    }
    if (landed.length || this.shells.some((s) => !s.alive)) this.shells = this.shells.filter((s) => s.alive && s.t < 1);
    if (!this.shells.length && !this.queue && (this.phase === 'flight' || this.phase === 'volley')) this.phase = 'adjust';
    this.settle();
  }
}
