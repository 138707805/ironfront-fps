import type { Rng, Vec3 } from './math';

/** 가상 도시 「한빛시」의 건물 열두 동. 진지는 남쪽 언덕, 공습은 북쪽(-z)에서 온다. */
export type Zone = 'west' | 'center' | 'east';
export const ZONES: Readonly<Record<Zone, { name: string; weight: number }>> = {
  west: { name: '서구', weight: 1 }, center: { name: '중앙', weight: 1.25 }, east: { name: '동구', weight: 1 },
};
export interface Lot {
  readonly name: string;
  readonly zone: Zone;
  readonly x: number;
  readonly z: number;
  /** 너비(x), 깊이(z), 높이(m) */
  readonly w: number;
  readonly d: number;
  readonly h: number;
  readonly hp: number;
  /** 도시 방호율에서 차지하는 몫 */
  readonly weight: number;
}
const lot = (name: string, zone: Zone, x: number, z: number, w: number, d: number, h: number, hp: number, weight: number): Lot => ({ name, zone, x, z, w, d, h, hp, weight });
export const LOTS: readonly Lot[] = [
  lot('강변 아파트', 'west', -86, -106, 24, 18, 36, 100, 1), lot('시민 병원', 'center', -30, -104, 28, 20, 24, 120, 2), lot('중앙 학교', 'center', 30, -104, 30, 18, 16, 100, 1.4), lot('동문 상가', 'east', 86, -106, 24, 20, 20, 90, 0.9),
  lot('서문 창고', 'west', -86, -162, 28, 22, 16, 90, 0.8), lot('한빛 시청', 'center', -30, -162, 26, 20, 40, 130, 1.8), lot('방송국', 'center', 30, -162, 22, 20, 44, 110, 1.3), lot('동구 아파트', 'east', 86, -162, 24, 18, 36, 100, 1),
  lot('급수장', 'west', -86, -218, 24, 24, 16, 100, 1.4), lot('북문 아파트', 'center', -30, -218, 24, 18, 32, 100, 1), lot('도서관', 'center', 30, -218, 28, 20, 20, 100, 1), lot('발전소', 'east', 86, -218, 30, 24, 24, 120, 2),
];

export type ThreatKind = 'hornet' | 'cruise' | 'ballistic' | 'shell';
export type Stage = 'intact' | 'cracked' | 'burning' | 'collapsed';
export const STAGE_TEXT: Readonly<Record<Stage, string>> = { intact: '온전', cracked: '파손', burning: '화재', collapsed: '붕괴' };
export const CITY = {
  /** 하나가 건물에 주는 피해 */
  hit: { hornet: 21, cruise: 48, ballistic: 72, shell: 15 },
  /** 폭풍이 옆 건물에 미치는 거리(m)와 몫 */
  splash: { reach: 24, share: 0.25, by: ['cruise', 'ballistic'] as readonly ThreatKind[] },
  /** 남은 내구가 이 밑이면 금이 가고, 이 밑에서 맞으면 불이 붙는다 */
  crack: 0.95,
  ignite: 0.62,
  /** 불: 자라는 빠르기, 다 탄 불이 깎는 초당 내구, 타는 시간, 옮겨붙기까지, 번지는 거리와 초당 확률 */
  fire: { grow: 0.16, burn: 1.05, life: 24, wait: 7, reach: 36, chance: 0.035 },
  /** 도시 방호율이 이 밑이면 진다 */
  lost: 0.4,
} as const;
/** 두 건물 벽 사이의 거리(m) */
export const gapOf = (a: Lot, b: Lot): number => Math.hypot(Math.max(0, Math.abs(a.x - b.x) - (a.w + b.w) / 2), Math.max(0, Math.abs(a.z - b.z) - (a.d + b.d) / 2));

export type CityEvent =
  | { t: 'struck'; id: number; kind: ThreatKind; at: Vec3; stage: Stage }
  | { t: 'ignite'; id: number; from: number | null }
  | { t: 'out'; id: number }
  | { t: 'collapse'; id: number };

export class Building {
  hp: number;
  /** 불길 0..1과 붙은 뒤의 시간 */
  fire = 0;
  fireT = 0;
  /** 무너진 뒤의 시간. 서 있으면 -1. */
  fell = -1;
  /** 한 불은 한 번만 옮겨붙는다 */
  spread = false;
  /** 맞은 자리. 화면이 이 둘레의 외벽을 뜯어 낸다. */
  readonly wounds: (Vec3 & { r: number })[] = [];
  constructor(readonly id: number, readonly lot: Lot) {
    this.hp = lot.hp;
  }
  get standing(): boolean {
    return this.hp > 0;
  }
  /** 남은 내구 0..1 */
  get left(): number {
    return Math.max(0, this.hp) / this.lot.hp;
  }
  get stage(): Stage {
    return !this.standing ? 'collapsed' : this.fire > 0 ? 'burning' : this.left < CITY.crack ? 'cracked' : 'intact';
  }
}

/** 도시: 맞으면 외벽이 깨지고, 불이 붙어 번지고, 다 깎이면 무너진다 */
export class City {
  readonly buildings = LOTS.map((l, i) => new Building(i, l));
  readonly events: CityEvent[] = [];
  /** 지금까지 불이 난 건물 수 */
  ignited = 0;

  constructor(private readonly rng: Rng) {}

  static worth({ weight, zone }: Lot): number {
    return weight * ZONES[zone].weight;
  }
  private static share(list: readonly Building[]): number {
    const sum = (f: (b: Building) => number): number => list.reduce((n, b) => n + f(b), 0);
    return sum((b) => City.worth(b.lot) * b.left) / sum((b) => City.worth(b.lot));
  }
  /** 도시 방호율 0..1: 건물의 남은 내구를 건물과 구역의 무게로 평균한다 */
  get guard(): number {
    return City.share(this.buildings);
  }
  zone(z: Zone): number {
    return City.share(this.buildings.filter((b) => b.lot.zone === z));
  }
  get fires(): number {
    return this.buildings.filter((b) => b.standing && b.fire > 0).length;
  }
  get standing(): number {
    return this.buildings.filter((b) => b.standing).length;
  }
  /** 다음에 노릴 건물: 서 있는 것 가운데 무거운 것이 더 자주 뽑힌다 */
  pick(): Building {
    const up = this.buildings.filter((b) => b.standing);
    let r = this.rng() * up.reduce((n, b) => n + City.worth(b.lot), 0);
    return up.find((b) => (r -= City.worth(b.lot)) <= 0) ?? up.at(-1) ?? this.buildings[0]!;
  }

  hit(id: number, kind: ThreatKind, at: Vec3): void {
    const b = this.buildings[id];
    if (!b) return;
    const n = CITY.hit[kind];
    this.wound(b, n, kind, at);
    const { reach, share, by } = CITY.splash;
    if (by.includes(kind)) for (const o of this.buildings) if (o !== b && gapOf(o.lot, b.lot) < reach) this.hurt(o, n * share);
  }
  private wound(b: Building, n: number, kind: ThreatKind, at: Vec3): void {
    if (!b.standing) return;
    b.wounds.push({ ...at, r: 3 + n * 0.09 });
    this.hurt(b, n);
    this.events.push({ t: 'struck', id: b.id, kind, at, stage: b.stage });
    if (b.standing && b.left < CITY.ignite) this.ignite(b, null);
  }
  private hurt(b: Building, n: number): void {
    if (!b.standing) return;
    b.hp = Math.max(0, b.hp - n);
    if (b.standing) return;
    b.fell = 0;
    this.events.push({ t: 'collapse', id: b.id });
  }
  ignite(b: Building, from: number | null): boolean {
    if (!b.standing) return false;
    // 이미 타고 있으면 불이 되살아난다
    b.fireT = 0;
    if (b.fire > 0) return false;
    b.fire = 0.12;
    b.spread = false;
    this.ignited++;
    this.events.push({ t: 'ignite', id: b.id, from });
    return true;
  }
  step(dt: number): void {
    const { grow, burn, life, wait, reach, chance } = CITY.fire;
    for (const b of this.buildings) {
      if (b.fell >= 0) b.fell += dt;
      if (!b.standing || b.fire <= 0) continue;
      b.fireT += dt;
      b.fire = Math.min(1, b.fire + grow * dt);
      this.hurt(b, burn * b.fire * dt);
      if (!b.standing) continue;
      if (b.fireT > life) {
        b.fire = 0;
        this.events.push({ t: 'out', id: b.id });
        continue;
      }
      if (b.spread || b.fireT < wait || this.rng() >= chance * b.fire * dt) continue;
      const next = this.buildings.filter((o) => o !== b && o.standing && o.fire <= 0 && gapOf(o.lot, b.lot) < reach);
      if (!next.length) continue;
      b.spread = true;
      this.ignite(next[Math.floor(this.rng() * next.length)]!, b.id);
    }
  }
}
