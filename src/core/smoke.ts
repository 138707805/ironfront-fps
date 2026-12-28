import { stepGrenade, type Grenade } from './explosion';
import { clamp, smooth, type Vec3 } from './math';
import { blocked, type Solid } from './solids';

export const SMOKE = {
  /** 미션마다(재시도·부활마다) 다시 채우는 수 */
  count: 3,
  /** 다음 연막탄까지(초) */
  cooldown: 1,
  /** 바닥에 처음 닿은 뒤 터지기까지. 어디에도 닿지 않으면 limit에 터진다. */
  fuse: 1.2,
  limit: 6,
  radius: 6.5,
  height: 4,
  life: 14,
  /** 다 부푸는 시간과, 끝에 옅어지는 시간 */
  rise: 1.6,
  fade: 2.8,
  /** 이만큼 연기를 지나면 완전히 가린 것으로 친다(m) */
  opaque: 5,
  /** 한꺼번에 남아 있는 구름 수 */
  max: 6,
} as const;
/** 시야와 명중률이 줄어드는 몫. inside는 표적이 연기 속에 있을 때 더 줄어드는 시야. */
export const SMOKE_EFFECT = { sight: 0.85, aim: 0.75, inside: 0.5 } as const;

export interface Cloud extends Vec3 {
  id: number;
  /** 다 부풀었을 때의 반경 */
  r: number;
  age: number;
  life: number;
}

/** 지금 반경: 터진 순간 1/4에서 시작해 rise 동안 부푼다 */
export const cloudRadius = (c: Cloud): number => c.r * (0.25 + 0.75 * Math.sqrt(clamp(c.age / SMOKE.rise, 0, 1)));
/** 짙기 0..1: 금세 차오르고 마지막 fade초에 옅어진다 */
export const cloudDensity = (c: Cloud): number => smooth(0, 0.5, c.age) * (1 - smooth(c.life - SMOKE.fade, c.life, c.age));

/** 구름은 바닥에 앉은 타원체다. 세로를 늘려 구로 본다. */
function local(c: Cloud, p: Vec3): Vec3 {
  const k = cloudRadius(c);
  const h = SMOKE.height * (k / c.r) * 0.65;
  return { x: (p.x - c.x) / k, y: (p.y - c.y - h * 0.54) / h, z: (p.z - c.z) / k };
}
/** 선분 ab가 구름 속을 지나는 구간 [t0, t1] (0..1). 지나지 않으면 null. */
function pierce(c: Cloud, a: Vec3, b: Vec3): readonly [number, number] | null {
  const p = local(c, a);
  const q = local(c, b);
  const d = { x: q.x - p.x, y: q.y - p.y, z: q.z - p.z };
  const A = d.x * d.x + d.y * d.y + d.z * d.z;
  const B = p.x * d.x + p.y * d.y + p.z * d.z;
  const C = p.x * p.x + p.y * p.y + p.z * p.z - 1;
  if (A < 1e-9) return C < 0 ? [0, 1] : null;
  const D = B * B - A * C;
  if (D <= 0) return null;
  const s = Math.sqrt(D);
  const t0 = Math.max(0, (-B - s) / A);
  const t1 = Math.min(1, (-B + s) / A);
  return t1 > t0 ? [t0, t1] : null;
}
const mix = (a: Vec3, b: Vec3, t: number): Vec3 => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t });
/** 벽과 닫힌 문은 연기를 막는다: 구름 가운데에서 그 점까지 뚫려 있어야 연기가 닿는다 */
const reaches = (c: Cloud, p: Vec3, solids: readonly Solid[]): boolean => !blocked({ x: c.x, y: c.y + 1.4, z: c.z }, p, solids);

/** 날아가는 연막탄 */
export interface Canister extends Grenade {
  landed: boolean;
}
export type SmokeEvent = { t: 'bounce' | 'pop'; at: Vec3 };

/** 한 판의 연막: 날아가는 통과 피어난 구름, 그리고 구름이 가리는 시선 */
export class SmokeField {
  readonly clouds: Cloud[] = [];
  readonly cans: Canister[] = [];
  /** 구름을 밀어내는 바람(m/s). 실내에서는 0으로 둔다. */
  wind = { x: 0.16, z: 0.07 };
  private ids = 0;

  constructor(private readonly solids: readonly Solid[] = []) {}

  /** 구름이 하나도 없으면 시선 계산을 통째로 건너뛰어 예전과 똑같이 돈다 */
  get idle(): boolean {
    return !this.clouds.length;
  }

  throw(g: Omit<Grenade, 'fuse'>): void {
    this.cans.push({ ...g, fuse: SMOKE.limit, landed: false });
  }
  add(at: Vec3, r: number = SMOKE.radius, life: number = SMOKE.life): Cloud {
    const c = { x: at.x, y: Math.max(0, at.y), z: at.z, id: ++this.ids, r: Math.max(0.5, r), age: 0, life: Math.max(0.1, life) };
    this.clouds.push(c);
    if (this.clouds.length > SMOKE.max) this.clouds.shift();
    return c;
  }
  /** 가장 최근에 던진 통을 바로 터뜨린다 */
  pop(): Cloud | null {
    const g = this.cans.pop();
    return g ? this.add({ x: g.x, y: g.y - 0.09, z: g.z }) : null;
  }
  clear(): void {
    this.clouds.length = this.cans.length = 0;
  }

  step(dt: number): SmokeEvent[] {
    const out: SmokeEvent[] = [];
    for (let i = this.clouds.length - 1; i >= 0; i--) {
      const c = this.clouds[i]!;
      c.age += dt;
      c.x += this.wind.x * dt;
      c.z += this.wind.z * dt;
      if (c.age >= c.life) this.clouds.splice(i, 1);
    }
    for (let i = this.cans.length - 1; i >= 0; i--) {
      const g = this.cans[i]!;
      const bounced = stepGrenade(g, dt, this.solids);
      if (bounced) out.push({ t: 'bounce', at: { x: g.x, y: g.y, z: g.z } });
      if (bounced && !g.landed) {
        g.landed = true;
        g.fuse = Math.min(g.fuse, SMOKE.fuse);
      }
      if (g.fuse > 0) continue;
      this.cans.splice(i, 1);
      const { x, y, z } = this.add({ x: g.x, y: g.y - 0.09, z: g.z });
      out.push({ t: 'pop', at: { x, y, z } });
    }
    return out;
  }

  /**
   * 두 점을 잇는 시선이 연기에 가린 비율 0..1.
   * 구름 속을 지나는 길이를 선분 길이로 나누되, 먼 시선도 opaque(m)만큼 지나면 다 가린 것으로 친다.
   */
  coverage(a: Vec3, b: Vec3): number {
    const len = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    if (this.idle || !len) return 0;
    let through = 0;
    for (const c of this.clouds) {
      const cut = pierce(c, a, b);
      if (cut && reaches(c, mix(a, b, (cut[0] + cut[1]) / 2), this.solids)) through += (cut[1] - cut[0]) * len * cloudDensity(c);
    }
    return clamp(through / Math.min(len, SMOKE.opaque), 0, 1);
  }
  /** 한 점이 연기에 숨은 정도 0..1. 가장자리로 갈수록 옅다. */
  conceal(p: Vec3): number {
    let best = 0;
    for (const c of this.clouds) {
      const q = local(c, p);
      const d = Math.hypot(q.x, q.y, q.z);
      if (d < 1 && reaches(c, p, this.solids)) best = Math.max(best, (1 - smooth(0.7, 1, d)) * cloudDensity(c));
    }
    return best;
  }
  /** from에서 to를 알아보는 거리에 곱하는 값 */
  sight(from: Vec3, to: Vec3): number {
    return this.idle ? 1 : (1 - SMOKE_EFFECT.sight * this.coverage(from, to)) * (1 - SMOKE_EFFECT.inside * this.conceal(to));
  }
  /** from에서 to를 맞힐 확률에 곱하는 값 */
  aim(from: Vec3, to: Vec3): number {
    return this.idle ? 1 : 1 - SMOKE_EFFECT.aim * this.coverage(from, to);
  }
}

/** 구름 목록만으로 바로 묻는 순수 함수 (벽은 보지 않는다) */
const fieldOf = (clouds: readonly Cloud[]): SmokeField => {
  const f = new SmokeField();
  f.clouds.push(...clouds);
  return f;
};
export const smokeCoverage = (a: Vec3, b: Vec3, clouds: readonly Cloud[]): number => fieldOf(clouds).coverage(a, b);
export const concealAt = (p: Vec3, clouds: readonly Cloud[]): number => fieldOf(clouds).conceal(p);
