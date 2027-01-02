import { DROP, WINGS, type DropPhase } from './drop';
import type { Losses, LossPlan } from './losses';
import { smooth, type Vec3 } from './math';

/** 제7막에서 내가 탄 수송기가 맞는다. 강하 규칙(core/drop)은 그대로 두고 그 위에 얹는다. */
export const PLANE_HIT = {
  /** 맞는 때: 문이 열리는 중이고 초록 불 전이다(초) */
  at: 2.2,
  /** 맞은 뒤 엔진 하나가 완전히 멎기까지 */
  stall: 1.1,
  /** 경보가 울기 시작하는 때와 삐- 소리의 간격 */
  alarm: 0.5,
  beep: 0.46,
  /** 왼쪽으로 기우는 각과 숙이는 각(라디안), 다 기울기까지(초) */
  bank: 0.24,
  nose: 0.12,
  settle: 2.8,
  /** 초록 불이 켜지고 점프마스터가 마지막으로 재촉하기까지. 강하 제한 시각(DROP.shove)보다 이르다. */
  bail: 2.7,
} as const;
const H = PLANE_HIT;

/** stall: 엔진이 멎었다, shout: 초록 불에 점프마스터가 외친다, bail: 마지막 재촉. v0.30.0부터는 떠밀지 않는다. */
export type HitEvent = 'hit' | 'stall' | 'beep' | 'shout' | 'bail';

export class PlaneHit {
  hit = false;
  /** 맞은 뒤 지난 시간 */
  t = 0;
  /** 점프마스터가 마지막으로 재촉했다 */
  forced = false;
  light: 'red' | 'green' = 'red';
  private inside = true;
  private clock = 0;
  private lit = 0;

  /** 맞은 엔진이 도는 정도. 1이면 성하고 0이면 멎었다. */
  get engine(): number {
    return this.hit ? 1 - smooth(0.1, H.stall, this.t) : 1;
  }
  /** 왼쪽으로 기운 각(라디안) */
  get tilt(): number {
    return this.hit ? H.bank * smooth(0, H.settle, this.t) : 0;
  }
  get nose(): number {
    return this.hit ? H.nose * smooth(0.3, H.settle, this.t) : 0;
  }
  /** 기내 경보. 뛰어내리면 들리지 않는다. */
  get alarm(): boolean {
    return this.hit && this.inside && this.t >= H.alarm;
  }
  /** 맞은 뒤 기체가 계속 떠는 정도 0..1 */
  get rattle(): number {
    return this.hit && this.inside ? 0.26 + 0.74 * (1 - smooth(0.2, 2.4, this.t)) : 0;
  }

  /** 지금 맞힌다. 이미 맞았거나 뛰어내렸으면 false. */
  strike(): boolean {
    if (this.hit || !this.inside) return false;
    this.hit = true;
    this.t = 0;
    return true;
  }
  step(dt: number, drop: { phase: DropPhase; green: boolean }): HitEvent[] {
    const out: HitEvent[] = [];
    this.inside = drop.phase === 'plane';
    this.light = drop.green ? 'green' : 'red';
    this.clock += dt;
    const was = this.hit ? this.t : -1;
    if (this.hit) this.t += dt;
    else if (this.clock >= H.at && this.strike()) out.push('hit');
    if (!this.hit) return out;
    if (was < H.stall && this.t >= H.stall) out.push('stall');
    if (!this.inside) return out;
    const beeps = (t: number): number => Math.floor((t - H.alarm) / H.beep);
    if (this.t >= H.alarm && beeps(this.t) !== beeps(was)) out.push('beep');
    if (!drop.green || this.forced) return out;
    if (!this.lit) out.push('shout');
    this.lit += dt;
    if (this.lit >= H.bail) {
      this.forced = true;
      out.push('bail');
    }
    return out;
  }
}

/** PLANE_LOSS 세 대에 더해 떨어지는 네 대. 내가 내려오는 길 반대편으로 기울고, 더 오래 타며 연기를 끈다. */
export const EXTRA_LOSS: readonly LossPlan[] = ([[1, 7, 1], [3, 10.6, -1], [4, 15.5, 1], [5, 19, -1]] as const).map(([id, at, side]) => ({ id, at, side, burn: 3.4, depth: DROP.alt + WINGS[id]!.y }));

/** 겹치지 않는 두 손실 표를 화면이 하나처럼 읽는다 */
export type Fates = Pick<Losses, 'plan' | 'hit' | 'down' | 'tumble'>;
export const join = (a: Fates, b: Fates): Fates => ({
  plan: [...a.plan, ...b.plan],
  hit: (id) => a.hit(id) || b.hit(id),
  down: (id) => a.down(id) || b.down(id),
  tumble: (id) => a.tumble(id) ?? b.tumble(id),
});

/** 예광탄 그물: 땅의 화점마다 다른 빛깔로 편대를 훑어 서로 엇갈린다 */
export const NET: readonly { x: number; z: number; color: number; speed: number; phase: number }[] = [
  { x: -96, z: -112, color: 0xff3008, speed: 0.9, phase: 0 },
  { x: 34, z: -128, color: 0x18ff38, speed: 0.7, phase: 1.9 },
  { x: -26, z: -168, color: 0xffc81a, speed: 1.1, phase: 3.4 },
  { x: 78, z: -58, color: 0xff3008, speed: 0.8, phase: 4.6 },
  { x: -70, z: 96, color: 0x18ff38, speed: 1, phase: 0.8 },
  { x: 58, z: 104, color: 0xffc81a, speed: 0.6, phase: 2.7 },
];
/** i번째 화점이 t초에 겨누는 곳(편대 가운데에서 벗어난 거리). 숨을 고르는 동안은 null. */
export function netAim(i: number, t: number): Vec3 | null {
  const { speed, phase } = NET[i]!;
  if ((t * 0.55 + phase) % 1 > 0.74) return null;
  return { x: Math.sin(t * speed + phase) * 72, y: 8 + Math.sin(t * speed * 1.7 + phase) * 26, z: Math.cos(t * speed * 0.8 + phase * 2) * 40 };
}
