import { SITE, TOWER, massif } from './mountmap';
import { clamp, type Rng, type Vec3 } from './math';

/** 강하 구역: 착지 지점을 둘러싼 뒤집힌 고깔. 벗어나 머물면 산에 숨은 대공포와 저격수가 쏜다. */
export const OFFZONE = {
  /** 땅에서의 반경(m)과 높이 1m마다 넓어지는 폭 */
  base: 125,
  slope: 0.42,
  /** 벗어난 뒤 첫 발까지의 말미(초) */
  grace: 2.6,
  /** 쏘는 간격(초)과 한 발이 맞았을 때의 피해 */
  gap: [0.42, 0.85],
  damage: 9,
  /** 처음 맞힐 확률과 머무는 1초마다 느는 폭, 상한 */
  aim: [0.24, 0.07, 0.72],
  /** 너무 높이 편 낙하산을 노릴 때: 간격의 배율, 확률, 피해 */
  high: { slow: 2.2, hit: 0.34, damage: 6 },
  /** 되돌아온 뒤 눈이 멀어지는 빠르기(초당) */
  forget: 1.6,
} as const;
const Z = OFFZONE;
/** 그 높이에서 벗어나면 안 되는 반경 */
export const zoneRadius = (alt: number): number => Z.base + Math.max(0, alt) * Z.slope;

/** 대공포와 저격 자리. 땅 높이에 붙어 있고 예광탄은 여기서 솟는다. */
export const NESTS: readonly Vec3[] = ([[TOWER.x + 6, TOWER.z + 4], [-4, -42], [70, -8], [-126, 86], [-150, -40], [-40, 118], [36, 110], [40, -96]] as const).map(([x, z]) => ({ x, y: 0, z }));
let seated: readonly Vec3[] | null = null;
export const nests = (): readonly Vec3[] => (seated ??= NESTS.map(({ x, z }) => ({ x, y: massif().height(x, z), z })));

export type ZoneEvent = { t: 'out' } | { t: 'back' } | { t: 'shot'; nest: number; hit: boolean; damage: number };
export class OffZone {
  out = false;
  /** 벗어나 머문 시간과, 되돌아오면 식는 노출 */
  heat = 0;
  hits = 0;
  shots = 0;
  private gap = 0;

  constructor(private readonly rng: Rng) {}

  get firing(): boolean {
    return this.heat > Z.grace;
  }
  /** 벗어난 거리(m). 안쪽이면 0. */
  static beyond(p: { x: number; z: number }, alt: number): number {
    return Math.max(0, Math.hypot(p.x - SITE.drop.x, p.z - SITE.drop.z) - zoneRadius(alt));
  }
  /** exposed: 너무 높이 펴 낙하산이 드러나 있는지 */
  step(dt: number, p: { x: number; z: number }, alt: number, exposed: boolean): ZoneEvent[] {
    const ev: ZoneEvent[] = [];
    const out = OffZone.beyond(p, alt) > 0;
    if (out !== this.out) ev.push({ t: out ? 'out' : 'back' });
    this.out = out;
    this.heat = out ? this.heat + dt : Math.max(0, Math.min(this.heat, Z.grace + 1) - Z.forget * dt);
    // 구역 안으로 돌아오면 바로 사격이 멎는다
    const hunted = out && this.firing;
    if (!hunted && !exposed) {
      this.gap = 0;
      return ev;
    }
    if ((this.gap -= dt) > 0) return ev;
    const [a, b] = Z.gap;
    this.gap = (a + this.rng() * (b - a)) * (hunted ? 1 : Z.high.slow);
    const [first, more, most] = Z.aim;
    const hit = this.rng() < (hunted ? clamp(first + (this.heat - Z.grace) * more, 0, most) : Z.high.hit);
    this.shots++;
    if (hit) this.hits++;
    // 가까운 세 자리가 번갈아 쏜다
    const near = NESTS.map((n, i) => ({ i, d: Math.hypot(n.x - p.x, n.z - p.z) })).sort((m, n) => m.d - n.d);
    ev.push({ t: 'shot', nest: near[Math.floor(this.rng() * 3)]!.i, hit, damage: hit ? (hunted ? Z.damage : Z.high.damage) : 0 });
    return ev;
  }
}
