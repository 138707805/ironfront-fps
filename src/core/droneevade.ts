import { sub, unit } from './flight';
import { clamp, type Rng, type Vec3 } from './math';

/**
 * 작은 드론은 총으로 잘 맞지 않는다. 빠르고, 쉬지 않고 꺾고, 몸이 작다.
 * 조준선이 스친 것으로 치지 않고 탄을 실제로 날려 재므로, 앞질러 겨눠도 그 사이에 꺾으면 빗나간다.
 * 산탄총·그물·요격 드론·방어포는 넓게 덮거나 쫓아가므로 이 규칙을 타지 않는다.
 */
export const EVADE = {
  /** 소총탄의 빠르기(m/s)와 나는 시간(초) */
  bullet: 640,
  life: 0.25,
  /** 드론 몸의 반지름(m). 기존 조준 판정(0.85)의 5분의 1이다. */
  body: 0.17,
  /** 꺾는 사이(초)와 새 자리로 붙는 세기 */
  beat: [0.14, 0.4],
  grip: 9,
  /** 이만큼(m/s²) 꺾으면 최대 기동으로 친다 */
  hard: 34,
} as const;

/** 진행 방향의 옆과 위아래로 불규칙하게 꺾는 흔들림. 길 위의 자리에 더해 쓴다. */
export class Weave {
  readonly off: Vec3 = { x: 0, y: 0, z: 0 };
  private t = 0;
  private side = 0;
  private rise = 0;
  private to = { side: 0, rise: 0 };
  constructor(private readonly rng: Rng) {}

  /** amp: 벌어지는 폭(m), yaw: 나아가는 쪽 */
  step(dt: number, amp: number, yaw: number): Vec3 {
    if ((this.t -= dt) <= 0) {
      const [lo, hi] = EVADE.beat;
      this.t = lo + this.rng() * (hi - lo);
      const a = this.rng() * Math.PI * 2;
      const r = amp * (0.45 + 0.55 * this.rng());
      this.to = { side: Math.cos(a) * r, rise: Math.sin(a) * r * 0.55 };
    }
    const k = 1 - Math.exp(-EVADE.grip * dt);
    this.side += (this.to.side - this.side) * k;
    this.rise += (this.to.rise - this.rise) * k;
    return Object.assign(this.off, { x: Math.cos(yaw) * this.side, y: this.rise, z: -Math.sin(yaw) * this.side });
  }
}

/** 지금 얼마나 세게 꺾고 있는지 0..1. 곧게 날면 0으로 가라앉는다. */
export class Agility {
  level = 0;
  private was: Vec3 | null = null;
  step(dt: number, vx: number, vy: number, vz: number): number {
    const { was } = this;
    const pull = was && dt > 0 ? Math.hypot(vx - was.x, vy - was.y, vz - was.z) / dt : 0;
    this.was = { x: vx, y: vy, z: vz };
    const now = clamp(pull / EVADE.hard, 0, 1);
    this.level += (now - this.level) * (1 - Math.exp(-(now > this.level ? 9 : 2.2) * dt));
    return this.level;
  }
}

/** 날아가는 소총탄. 드론과의 상대 운동으로 가장 가까이 스친 거리를 잰다. */
interface Round extends Vec3 {
  vx: number;
  vy: number;
  vz: number;
  left: number;
}
export interface Flyer extends Vec3 {
  vx: number;
  vy: number;
  vz: number;
}
/** p에서 dt 동안 나아가는 탄이 q에 가장 가까이 가는 거리 */
export function passes(p: Flyer, q: Flyer, dt: number): number {
  const [x, y, z] = [p.x - q.x, p.y - q.y, p.z - q.z];
  const [vx, vy, vz] = [p.vx - q.vx, p.vy - q.vy, p.vz - q.vz];
  const t = clamp(-(x * vx + y * vy + z * vz) / (vx * vx + vy * vy + vz * vz || 1), 0, dt);
  return Math.hypot(x + vx * t, y + vy * t, z + vz * t);
}
export class Rounds {
  list: Round[] = [];
  fired = 0;
  hits = 0;
  constructor(readonly body: number = EVADE.body, readonly speed: number = EVADE.bullet, readonly life: number = EVADE.life) {}
  /** from에서 to 쪽으로 한 발. 총의 퍼짐은 to에 이미 들어 있다. */
  fire(from: Vec3, to: Vec3): void {
    const d = unit(sub(to, from));
    this.fired++;
    this.list.push({ x: from.x, y: from.y, z: from.z, vx: d.x * this.speed, vy: d.y * this.speed, vz: d.z * this.speed, left: this.life });
  }
  /** 맞은 것들. 한 발은 하나만 맞힌다. */
  step<T extends Flyer>(dt: number, list: readonly T[], hidden?: (a: Vec3, b: Vec3) => boolean): T[] {
    const struck: T[] = [];
    this.list = this.list.filter((r) => {
      const hit = list.find((d) => passes(r, d, dt) <= this.body && !hidden?.(r, d));
      if (hit) struck.push(hit);
      r.x += r.vx * dt;
      r.y += r.vy * dt;
      r.z += r.vz * dt;
      return !hit && (r.left -= dt) > 0;
    });
    this.hits += struck.length;
    return struck;
  }
}

/** 드론을 쏘는 적 사수의 솜씨 */
export interface GuardSkill {
  /** 눈이 드론의 움직임을 따라잡는 데 걸리는 시간(초). 꺾으면 이만큼 뒤처진다. */
  lag: number;
  /** 점사마다 앞지름을 잘못 재는 폭(비율) */
  lead: number;
  /** 탄 퍼짐·피해·점사 사이의 쉼에 곱하는 값 */
  scatter: number;
  damage: number;
  rest: number;
  /** 사수마다 처음 이만큼은 크게 빗나가는 예광탄으로 자리를 알린다 */
  warn: number;
}
/** 기존 사수. 눈이 곧바로 따라붙는다. */
export const SHARP: GuardSkill = { lag: 0, lead: 0, scatter: 1, damage: 1, rest: 1, warn: 0 };
/** 사람다운 사수: 늦게 따라가고, 앞지름을 틀리고, 길게 쉰다 */
export const HUMAN: GuardSkill = { lag: 0.42, lead: 0.55, scatter: 1.15, damage: 0.85, rest: 1.45, warn: 4 };

/** 총탄이 확률로 맞는 곳(참호 너머의 적)에서 쓰는 배율: 곧게 날면 그대로, 세게 꺾으면 5분의 1 */
export const dodgeOdds = (agility: number): number => 0.85 * (1 - 0.8 * clamp(agility, 0, 1));
