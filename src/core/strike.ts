import { gap, turnToward, unit, sub, type Mover } from './flight';
import { clamp, type Rng, type Vec3 } from './math';

/** 공습의 무대: 관측 고지(원점)에서 북쪽(-z)으로 내려다보이는 적 진지 */
export const BASE = { x: 0, z: -430, r: 105 } as const;
export const EYE: Vec3 = { x: 0, y: 47, z: 0 };

export type SiteKind = 'fuel' | 'ammo' | 'command' | 'radar' | 'hangar' | 'barracks' | 'trucks';
export interface SiteDef {
  id: string;
  kind: SiteKind;
  name: string;
  x: number;
  z: number;
  r: number;
  hp: number;
  /** 터지면 이 반경 안의 이웃까지 번진다. 0이면 무너지기만 한다. */
  chain: number;
}
export const SITES: readonly SiteDef[] = [
  { id: 'fuel-1', kind: 'fuel', name: '연료고', x: -44, z: -446, r: 8, hp: 80, chain: 34 },
  { id: 'fuel-2', kind: 'fuel', name: '예비 연료고', x: -22, z: -458, r: 8, hp: 80, chain: 34 },
  { id: 'ammo', kind: 'ammo', name: '탄약고', x: 34, z: -458, r: 9, hp: 100, chain: 40 },
  { id: 'command', kind: 'command', name: '지휘소', x: 2, z: -420, r: 9, hp: 140, chain: 0 },
  { id: 'radar', kind: 'radar', name: '방공 레이더', x: 56, z: -410, r: 6, hp: 90, chain: 0 },
  { id: 'hangar', kind: 'hangar', name: '격납고', x: -58, z: -404, r: 11, hp: 130, chain: 16 },
  { id: 'barracks', kind: 'barracks', name: '막사', x: 26, z: -388, r: 9, hp: 90, chain: 0 },
  { id: 'trucks', kind: 'trucks', name: '차량 대기소', x: -18, z: -382, r: 8, hp: 70, chain: 22 },
];
export interface Launcher extends Vec3 {
  id: string;
  kind: 'gun' | 'sam';
}
/** 방공망: 대공포 여섯 문과 요격탄 발사대 두 기 */
export const DEFENSES: readonly Launcher[] = [
  { id: 'gun-1', kind: 'gun', x: -78, y: 2, z: -372 }, { id: 'gun-2', kind: 'gun', x: -8, y: 2, z: -350 }, { id: 'gun-3', kind: 'gun', x: 66, y: 2, z: -376 },
  { id: 'gun-4', kind: 'gun', x: 84, y: 2, z: -446 }, { id: 'gun-5', kind: 'gun', x: 8, y: 2, z: -492 }, { id: 'gun-6', kind: 'gun', x: -82, y: 2, z: -462 },
  { id: 'sam-1', kind: 'sam', x: -34, y: 3, z: -362 }, { id: 'sam-2', kind: 'sam', x: 44, y: 3, z: -484 },
];

export const AIR = {
  /** 대공포: 닿는 거리, 한 줄기 간격, 노출 1인 표적을 한 줄기로 맞힐 확률 */
  gun: { range: 340, gap: 0.15, hit: 0.07 },
  /** 요격탄: 닿는 거리, 다시 쏘기까지, 빠르기, 초당 선회, 터지는 거리, 연료(초), 이보다 낮으면 놓치기 시작한다 */
  sam: { range: 560, gap: 2.1, speed: 200, turn: 1.35, burst: 7, life: 6.5, floor: 20, lose: 0.5 },
  /** 한 번에 떠 있는 요격탄의 한도 */
  max: 10,
  craters: 36,
} as const;

/** 특수작전의 공습이 쓰는 완만한 방공망. 규칙에 넘기지 않으면 원래의 세기 그대로다. */
export const EASY = {
  /** 대공포 한 줄기가 맞힐 확률의 배율 */
  gun: 0.14,
  /** 요격탄이 곁에서 터졌을 때 정말로 떨어뜨릴 확률 */
  sure: 0.5,
  /** 요격탄을 다시 쏘기까지의 배율 */
  reload: 1.2,
  /** 이 높이까지 내려온 것도 요격탄이 쫓는다(m) */
  floor: 4,
  /** 요격탄이 도는 빠르기의 배율. 내리꽂히는 포탄과도 마주칠 수 있게 한다. */
  turn: 1.7,
  /** 요격탄이 닿는 거리의 배율 */
  range: 1,
  /** 우리 탄의 폭발 반경과 피해 */
  blast: 1.4,
  damage: 1.5,
} as const;
export type Easy = { readonly [K in keyof typeof EASY]: number };

/** 방공망이 노리는 것 */
export interface Threat extends Mover {
  id: number;
  alive: boolean;
  /** 대공포에 드러난 정도 0..1. 낮고 흩어질수록 작다. */
  seen: number;
  /** 요격탄이 노리는지. 기만체도 노린다. */
  lockable: boolean;
}
export interface Sam extends Mover {
  id: number;
  target: number;
  left: number;
  /** 표적을 놓친 시간 */
  lost: number;
}
export interface Site extends SiteDef {
  left: number;
  alive: boolean;
  /** 옆 폭발이 번져 터지기까지. 음수면 없다. */
  fuse: number;
}
export interface Crater {
  x: number;
  z: number;
  r: number;
}
export type StrikeEvent =
  | { t: 'siren' }
  | { t: 'tracer'; from: Vec3; to: Vec3; hit: boolean }
  | { t: 'sam'; from: Vec3; id: number }
  | { t: 'burst'; at: Vec3; hit: boolean }
  | { t: 'impact'; at: Vec3; big: boolean }
  | { t: 'site'; site: Site; chain: boolean }
  | { t: 'launch'; at: Vec3; kind: Ordnance }
  | { t: 'splash'; right: number; over: number }
  | { t: 'down'; at: Vec3; kind: Ordnance }
  | { t: 'say'; text: string }
  | { t: 'salvo'; salvo: Salvo }
  | { t: 'done' | 'fail' };
export type Ordnance = 'shell' | 'cruise' | 'ballistic' | 'drone';
/** 한 번에 쏜 묶음의 성적. 모두 끝나면 요약해 알린다. */
export interface Salvo {
  /** 겨눈 표적의 이름 */
  name: string;
  size: number;
  hits: number;
  downed: number;
  left: number;
}

/** 적 진지: 건물과 연쇄 폭발, 구덩이, 사이렌, 실시간으로 맞서는 방공망. 공습 세 단계가 함께 쓴다. */
export class Compound {
  readonly sites: Site[] = SITES.map((s) => ({ ...s, left: s.hp, alive: true, fuse: -1 }));
  readonly guns: (Launcher & { alive: boolean; cool: number })[];
  craters: Crater[] = [];
  sams: Sam[] = [];
  events: StrikeEvent[] = [];
  siren = false;
  /** 구덩이는 오래된 것부터 지워도 수는 계속 센다 */
  impacts = 0;
  chains = 0;
  tracers = 0;
  samsFired = 0;
  intercepted = 0;
  evaded = 0;
  private serial = 0;

  constructor(private readonly rng: Rng, readonly targets: readonly string[], readonly easy?: Easy) {
    this.guns = DEFENSES.map((d) => ({ ...d, alive: true, cool: rng() * AIR.gun.gap }));
  }
  get goals(): Site[] {
    return this.sites.filter((s) => this.targets.includes(s.id));
  }
  get destroyed(): number {
    return this.goals.filter((s) => !s.alive).length;
  }
  get cleared(): boolean {
    return this.destroyed === this.targets.length;
  }
  alarm(): void {
    if (this.siren) return;
    this.siren = true;
    this.events.push({ t: 'siren' });
  }

  /** 땅에 닿은 폭발 하나. 건물의 둘레부터 잰 거리로 피해가 준다. */
  blast(at: Vec3, radius: number, damage: number, big = false): void {
    this.impacts++;
    this.craters.push({ x: at.x, z: at.z, r: radius * 0.34 });
    if (this.craters.length > AIR.craters) this.craters.shift();
    this.events.push({ t: 'impact', at: { ...at }, big });
    this.alarm();
    for (const s of this.sites) this.wound(s, damage * clamp(1 - Math.max(0, Math.hypot(s.x - at.x, s.z - at.z) - s.r) / radius, 0, 1), false);
    for (const g of this.guns) if (g.alive && Math.hypot(g.x - at.x, g.z - at.z) < radius * 0.6) g.alive = false;
  }
  private wound(s: Site, dmg: number, chain: boolean): void {
    if (!s.alive || dmg <= 0 || (s.left -= dmg) > 0) return;
    s.alive = false;
    s.left = 0;
    if (chain) this.chains++;
    this.events.push({ t: 'site', site: s, chain });
    if (!s.chain) return;
    // 연료와 탄약은 조금 뒤 이웃으로 번진다
    for (const o of this.sites) {
      const d = Math.hypot(o.x - s.x, o.z - s.z) - o.r;
      if (o.alive && o.fuse < 0 && d < s.chain) o.fuse = 0.35 + this.rng() * 0.6;
    }
  }

  step(dt: number, threats: readonly Threat[]): Threat[] {
    for (const s of this.sites) if (s.alive && s.fuse > 0 && (s.fuse -= dt) <= 0) this.wound(s, 110, true);
    const down = this.siren ? [...this.shoot(dt, threats), ...this.launch(dt, threats)] : [];
    for (const t of down) {
      t.alive = false;
      this.intercepted++;
      this.events.push({ t: 'burst', at: { x: t.x, y: t.y, z: t.z }, hit: true });
    }
    return down;
  }
  /** 예광탄 줄기. 가장 가까운 것을 노린다. */
  private shoot(dt: number, threats: readonly Threat[]): Threat[] {
    const down: Threat[] = [];
    for (const g of this.guns) {
      if (g.kind !== 'gun' || !g.alive || (g.cool -= dt) > 0) continue;
      g.cool = AIR.gun.gap * (0.7 + this.rng() * 0.6);
      const near = nearest(g, threats.filter((t) => t.alive && t.seen > 0 && !down.includes(t)), AIR.gun.range);
      if (!near) continue;
      this.tracers++;
      const hit = this.rng() < AIR.gun.hit * near.seen * (this.easy?.gun ?? 1);
      const miss = hit ? 0 : 5 + this.rng() * 9;
      const to = { x: near.x + (this.rng() - 0.5) * miss, y: near.y + (this.rng() - 0.4) * miss, z: near.z + (this.rng() - 0.5) * miss };
      this.events.push({ t: 'tracer', from: { x: g.x, y: g.y, z: g.z }, to, hit });
      if (hit) down.push(near);
      else if (this.rng() < 0.16) this.events.push({ t: 'burst', at: to, hit: false });
    }
    return down;
  }
  private launch(dt: number, threats: readonly Threat[]): Threat[] {
    const { sam } = AIR;
    const { easy } = this;
    const floor = easy?.floor ?? sam.floor;
    const down: Threat[] = [];
    // 레이더를 잃으면 요격탄을 반밖에 못 쏜다
    const eyes = this.sites.find((s) => s.kind === 'radar')!.alive ? 1 : 2;
    for (const g of this.guns) {
      if (g.kind !== 'sam' || !g.alive || (g.cool -= dt) > 0 || this.sams.length >= AIR.max) continue;
      const t = nearest(g, threats.filter((q) => q.alive && q.lockable && q.y > floor && !(easy && this.sams.some((s) => s.target === q.id))), sam.range * (easy?.range ?? 1));
      if (!t) continue;
      g.cool = sam.gap * eyes * (easy?.reload ?? 1) * (0.85 + this.rng() * 0.3);
      const d = unit({ x: t.x - g.x, y: Math.max(60, t.y - g.y), z: t.z - g.z });
      this.sams.push({ id: this.serial++, x: g.x, y: g.y, z: g.z, vx: d.x * 90, vy: d.y * 90, vz: d.z * 90, target: t.id, left: sam.life, lost: 0 });
      this.samsFired++;
      this.events.push({ t: 'sam', from: { x: g.x, y: g.y, z: g.z }, id: this.serial - 1 });
    }
    this.sams = this.sams.filter((s) => {
      const t = threats.find((q) => q.id === s.target && q.alive && !down.includes(q));
      const speed = Math.min(sam.speed, Math.hypot(s.vx, s.vy, s.vz) + 260 * dt);
      s.lost = !t || t.y < floor ? s.lost + dt : 0;
      let d: Vec3 = unit({ x: s.vx, y: s.vy, z: s.vz });
      if (t && s.lost < sam.lose) {
        // 표적이 갈 자리를 겨눈다
        const lead = easy ? Math.min(3, gap(s, t) / (speed + Math.hypot(t.vx, t.vy, t.vz) * 0.7)) : Math.min(1.2, gap(s, t) / speed);
        d = turnToward(d, sub({ x: t.x + t.vx * lead, y: t.y + t.vy * lead, z: t.z + t.vz * lead }, s), sam.turn * (easy?.turn ?? 1) * dt);
      }
      [s.vx, s.vy, s.vz] = [d.x * speed, d.y * speed, d.z * speed];
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.z += s.vz * dt;
      s.left -= dt;
      // 마주 오는 둘은 한 걸음에 서로를 지나칠 수 있다
      const pass = easy && t ? Math.hypot(s.vx - t.vx, s.vy - t.vy, s.vz - t.vz) : speed;
      if (t && gap(s, t) < sam.burst + pass * dt * 0.5) {
        // 완만한 방공망은 곁에서 터뜨리고도 자주 놓친다
        if (!easy || this.rng() < easy.sure) down.push(t);
        else {
          this.evaded++;
          this.events.push({ t: 'burst', at: { x: s.x, y: s.y, z: s.z }, hit: false });
        }
        return false;
      }
      if (s.left > 0 && s.y > 0 && s.lost < 1.6) return true;
      this.evaded++;
      this.events.push({ t: 'burst', at: { x: s.x, y: Math.max(1, s.y), z: s.z }, hit: false });
      return false;
    });
    return down;
  }
  /** 가장 급한 요격탄이 닿기까지(초). 없으면 null. */
  threat(ids: readonly number[]): number | null {
    const left = this.sams.filter((s) => ids.includes(s.target)).map((s) => s.left);
    return left.length ? Math.max(0, Math.min(...left)) : null;
  }
}
function nearest<T extends Vec3>(from: Vec3, list: readonly T[], range: number): T | null {
  let best: T | null = null;
  let near = range;
  for (const t of list) {
    const d = gap(from, t);
    if (d < near) [near, best] = [d, t];
  }
  return best;
}

/** 남은 표적 가운데 가장 가까운 것 */
export const closest = (goals: readonly Site[], at: { x: number; z: number }): Site | null => goals.filter((g) => g.alive).reduce<Site | null>((a, b) => (!a || Math.hypot(b.x - at.x, b.z - at.z) < Math.hypot(a.x - at.x, a.z - at.z) ? b : a), null);

/** 공습 한 단계. 규칙은 저마다 다르고 진지와 끝나는 방식만 같다. */
export abstract class Strike {
  abstract readonly field: Compound;
  time = 0;
  done = false;
  failed = false;
  get over(): boolean {
    return this.done || this.failed;
  }
  /** 조준점(땅 위) */
  aim: Vec3 = { x: BASE.x, y: 0, z: BASE.z };
  /** 화면 위의 실시간 집계. downed는 intercepted와 같은 수다(떨어진 드론을 세는 이름). */
  readonly counter = { fired: 0, intercepted: 0, hits: 0, downed: 0 };
  /** 방금 끝난 묶음 */
  summary: Salvo | null = null;
  /** 조준점에 가장 가까운 남은 표적 */
  get pick(): Site | null {
    return closest(this.field.goals, this.aim);
  }
  protected muster(size: number): Salvo {
    return { name: this.pick?.name ?? '조준점', size, hits: 0, downed: 0, left: size };
  }
  /** 한 발의 끝을 적는다. 묶음이 다 끝나면 요약을 알린다. */
  protected tally(how: 'hit' | 'down' | 'miss', salvo?: Salvo): void {
    if (how === 'hit') this.counter.hits++;
    if (how === 'down') this.counter.downed = ++this.counter.intercepted;
    if (!salvo) return;
    if (how === 'hit') salvo.hits++;
    if (how === 'down') salvo.downed++;
    if (--salvo.left) return;
    this.summary = salvo;
    this.field.events.push({ t: 'salvo', salvo });
  }
  /** 폭발 하나. 건물을 다치게 했거나 이미 무너진 표적의 자리에 떨어졌으면 명중이다. */
  protected strike(at: Vec3, radius: number, damage: number, big = false): boolean {
    const { sites, goals } = this.field;
    const sum = (): number => sites.reduce((n, s) => n + s.left, 0);
    const before = sum();
    this.field.blast(at, radius, damage, big);
    return sum() < before || goals.some((g) => Math.hypot(g.x - at.x, g.z - at.z) < g.r + radius * 0.7);
  }
  abstract step(dt: number): void;
  abstract fire(): boolean;
  /** E: 집중 사격 · 저고도 · 산개, Q: 새 표적 · 분산 */
  abstract act(): boolean;
  abstract alt(): boolean;
  /** 남은 수단이 없는지 */
  protected abstract get spent(): boolean;
  protected settle(): void {
    if (this.over) return;
    if (this.field.cleared) {
      this.done = true;
      this.field.events.push({ t: 'done' });
    } else if (this.spent) {
      this.failed = true;
      this.field.events.push({ t: 'fail' });
    }
  }
  /** 남은 표적을 바로 무너뜨린다 (자동 검증용) */
  complete(): boolean {
    if (this.over) return false;
    for (const s of this.field.goals) if (s.alive) this.field.blast({ x: s.x, y: 0, z: s.z }, 14, 999, true);
    this.settle();
    return true;
  }
}
