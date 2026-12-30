import { CLIFF, SHORE, WALL } from './landmap';
import { HALF_X, HALF_Z } from './layout';
import { clamp, dirFromAngles, lerp, wrapAngle, yawTo, type Vec3 } from './math';
import type { PillboxDef } from './pillbox';
import { rayWorld, type Solid } from './solids';

/** 구축함 함포 사수. 규칙과 숫자만 있고 화면은 모른다. */
export const NAVAL = {
  /** 조준경이 달린 함교 앞. 해안선에서 140m 떨어진 바다 위다. */
  eye: { x: -190, y: 16, z: 0 },
  /** 앞 주포의 포구 */
  muzzle: { x: -162, y: 9, z: 0 },
  hp: 100,
  direct: { r: 4.5, dmg: 60 },
  near: { r: 9, dmg: 30 },
  reload: 3.2,
  /** 탄착까지(초). 가까운 해안선에서 사거리 끝까지 거리에 비례한다. */
  flight: [0.55, 0.9],
  range: [140, 262],
  /** 정동에서 좌우로 돌 수 있는 폭과 위아래 한계(라디안) */
  yaw: 0.55,
  pitch: [-0.3, 0.03],
  zoom: 3,
} as const;
/** 저곡사 탄도의 솟는 높이(m): 포구와 탄착점을 이은 직선 위로 base + 거리×perM. 수평 거리는 포구에서 잰다. */
export const SHELL_ARC = { base: 3, perM: 0.025 } as const;
/** 정동 */
const EAST = -Math.PI / 2;
/** 지면에 남기는 탄흔의 수. 넘치면 가장 오래된 것부터 지운다. */
export const MAX_CRATERS = 24;

export type Ground = 'water' | 'sand' | 'dirt' | 'concrete';
export interface Crater {
  x: number;
  z: number;
  r: number;
  kind: Exclude<Ground, 'water'>;
}
const CRATER_R: Record<Crater['kind'], number> = { sand: 2.9, dirt: 2.4, concrete: 2 };

export interface Target extends Vec3 {
  id: string;
  hp: number;
  destroyed: boolean;
  /** 맞은 횟수(직격·근접) */
  hits: number;
  solid: Solid;
}
export interface Shell extends Vec3 {
  ground: Ground;
  left: number;
  total: number;
}
export interface Wreck {
  id: string;
  destroyed: boolean;
  x: number;
  z: number;
}
export type NavalEvent =
  | { t: 'fire'; shell: Shell }
  | { t: 'impact'; at: Vec3; ground: Ground; target: Target | null; direct: boolean; broke: boolean }
  | { t: 'ready' }
  | { t: 'open' };

export const levelAt = (x: number): number => (x > CLIFF.x ? CLIFF.y : 0);
export const groundAt = (x: number): Ground => (x < SHORE ? 'water' : x < WALL.x0 ? 'sand' : 'dirt');
export const flatDist = (a: { x: number; z: number }, b: { x: number; z: number }): number => Math.hypot(a.x - b.x, a.z - b.z);

export const flightTime = (dist: number): number =>
  lerp(...NAVAL.flight, clamp((dist - NAVAL.range[0]) / (NAVAL.range[1] - NAVAL.range[0]), 0, 1));
export const navalDamage = (dist: number): number => (dist <= NAVAL.direct.r ? NAVAL.direct.dmg : dist <= NAVAL.near.r ? NAVAL.near.dmg : 0);
/** 표적 한가운데서 탄착점까지. 몸체보다 낮은 절벽 면에 맞았으면 그 높이 차이만큼 멀다. */
export function missBy(t: Target, p: Vec3): number {
  return Math.hypot(t.x - p.x, t.z - p.z, Math.max(t.solid.y0 - p.y, 0, p.y - t.solid.y1));
}
/** 포수가 볼 때 표적보다 얼마나 멀리(+), 오른쪽(+)에 떨어졌는지(m) */
export function spotting(t: Target, p: { x: number; z: number }): { over: number; right: number } {
  const [d, e] = [flatDist(NAVAL.eye, t), flatDist(NAVAL.eye, p)];
  const off = wrapAngle(yawTo(t.x - NAVAL.eye.x, t.z - NAVAL.eye.z) - yawTo(p.x - NAVAL.eye.x, p.z - NAVAL.eye.z));
  return { over: e - d, right: off * d };
}
/** 탄착점까지의 탄도가 직선 위로 솟는 높이 */
export const arcRise = (to: { x: number; z: number }): number => SHELL_ARC.base + flatDist(NAVAL.muzzle, to) * SHELL_ARC.perM;
/** 날아가는 포탄의 자리. 포구에서 조금 솟았다가 낮고 곧게 내려앉는다. */
export function shellAt(s: Shell): Vec3 {
  const k = 1 - s.left / s.total;
  const { muzzle: m } = NAVAL;
  return { x: lerp(m.x, s.x, k), y: lerp(m.y, s.y, k) + 4 * arcRise(s) * k * (1 - k), z: lerp(m.z, s.z, k) };
}
/** 탄도에서 가장 높은 점의 높이 */
export function apexOf(to: Vec3): number {
  const { muzzle: m } = NAVAL;
  const rise = arcRise(to);
  const k = clamp(0.5 + (to.y - m.y) / (8 * rise), 0, 1);
  return lerp(m.y, to.y, k) + 4 * rise * k * (1 - k);
}
/** 그 점을 겨누는 시선 */
export function aimAt(p: Vec3): { yaw: number; pitch: number } {
  const { eye } = NAVAL;
  return { yaw: yawTo(p.x - eye.x, p.z - eye.z), pitch: Math.atan2(p.y - eye.y, flatDist(eye, p)) };
}
/** 시선이 닿는 곳. 사거리 밖을 보면 사거리 끝에 떨어진다. */
export function impactAt(yaw: number, pitch: number, solids: readonly Solid[]): Vec3 & { ground: Ground } {
  const { eye, range } = NAVAL;
  const d = dirFromAngles(yaw, pitch);
  const h = rayWorld(eye, d, 400, solids);
  const flat = Math.hypot(d.x, d.z);
  if (h && h.t * flat <= range[1]) {
    const p = { x: eye.x + d.x * h.t, y: eye.y + d.y * h.t, z: eye.z + d.z * h.t };
    return { ...p, ground: h.mat === 'concrete' ? 'concrete' : groundAt(p.x) };
  }
  const x = eye.x + (d.x / flat) * range[1];
  return { x, y: levelAt(x), z: eye.z + (d.z / flat) * range[1], ground: groundAt(x) };
}

export class Naval {
  readonly targets: Target[];
  readonly shells: Shell[] = [];
  readonly craters: Crater[] = [];
  events: NavalEvent[] = [];
  yaw = EAST;
  pitch = -0.05;
  zoomed = false;
  /** 다음 발까지 남은 시간. 0이면 쏠 수 있다. */
  reload = 0;
  fired = 0;
  hits = 0;
  time = 0;
  /** 배의 요동을 끈다 (움직임 줄이기 설정) */
  calm = false;
  /** 바다를 둘러싼 보이지 않는 경계벽(높이 40m)에는 포탄이 걸리지 않는다 */
  private readonly solids: readonly Solid[];

  constructor(defs: readonly PillboxDef[], solids: readonly Solid[]) {
    this.solids = solids.filter((s) => s.y1 - s.y0 < 40);
    this.targets = defs.map(({ id, solid: s }) => ({ id, x: (s.x0 + s.x1) / 2, y: (s.y0 + s.y1) / 2, z: (s.z0 + s.z1) / 2, hp: NAVAL.hp, destroyed: false, hits: 0, solid: s }));
  }

  get ready(): boolean {
    return this.reload <= 0;
  }
  /** 장전이 얼마나 됐는지 0..1 */
  get loaded(): number {
    return 1 - this.reload / NAVAL.reload;
  }
  get left(): number {
    return this.targets.filter((t) => !t.destroyed).length;
  }
  /** 토치카가 모두 부서져 상륙정이 들어갈 길이 났는지 */
  get corridorOpen(): boolean {
    return this.left === 0;
  }
  /** 보병 전장으로 넘기는 토치카의 상태 */
  get wrecks(): Wreck[] {
    return this.targets.map(({ id, destroyed, x, z }) => ({ id, destroyed, x, z }));
  }
  /** 겨눌 수 있는 범위 안으로 조인다 */
  aim(yaw: number, pitch: number): void {
    this.yaw = EAST + clamp(wrapAngle(yaw - EAST), -NAVAL.yaw, NAVAL.yaw);
    this.pitch = clamp(pitch, ...NAVAL.pitch);
  }
  /** 배의 요동이 얹힌 실제 시선. 화면과 포탄이 같은 값을 쓴다. */
  get sight(): { yaw: number; pitch: number } {
    const k = this.calm ? 0 : 1;
    return { yaw: this.yaw + Math.sin(this.time * 0.8) * 0.0011 * k, pitch: this.pitch + Math.sin(this.time * 0.57 + 1) * 0.0007 * k };
  }
  get impact(): Vec3 & { ground: Ground; dist: number; sec: number } {
    const { yaw, pitch } = this.sight;
    const p = impactAt(yaw, pitch, this.solids);
    const dist = flatDist(NAVAL.eye, p);
    return { ...p, dist, sec: flightTime(dist) };
  }

  /** 한 발. 자리를 주면 그 지면을, 비우면 조준점을 때린다. 장전 중이면 false. */
  fire(at?: { x: number; z: number }): boolean {
    if (!this.ready) return false;
    const p = at ? { x: at.x, y: levelAt(at.x), z: at.z, ground: groundAt(at.x) } : this.impact;
    const total = flightTime(flatDist(NAVAL.eye, p));
    const shell: Shell = { x: p.x, y: p.y, z: p.z, ground: p.ground, left: total, total };
    this.shells.push(shell);
    this.reload = NAVAL.reload;
    this.fired++;
    this.events.push({ t: 'fire', shell });
    return true;
  }

  step(dt: number): void {
    this.time += dt;
    if (this.reload > 0) {
      this.reload = Math.max(0, this.reload - dt);
      if (this.ready) this.events.push({ t: 'ready' });
    }
    for (const s of this.shells) s.left -= dt;
    for (const s of this.shells.filter((q) => q.left <= 0)) {
      this.shells.splice(this.shells.indexOf(s), 1);
      this.land(s);
    }
  }

  private land(s: Shell): void {
    const at = { x: s.x, y: s.y, z: s.z };
    this.scar(s);
    const target = this.targets.find((t) => !t.destroyed && navalDamage(missBy(t, at)) > 0) ?? null;
    const dmg = target ? navalDamage(missBy(target, at)) : 0;
    let broke = false;
    if (target) {
      this.hits++;
      target.hits++;
      target.hp = Math.max(0, target.hp - dmg);
      broke = target.destroyed = target.hp === 0;
    }
    this.events.push({ t: 'impact', at, ground: s.ground, target, direct: dmg === NAVAL.direct.dmg, broke });
    if (broke && this.corridorOpen) this.events.push({ t: 'open' });
  }
  /** 물 위와 맵 밖에는 자국이 남지 않는다 */
  private scar({ x, z, ground }: Pick<Shell, 'x' | 'z' | 'ground'>): void {
    if (ground === 'water' || Math.abs(x) > HALF_X || Math.abs(z) > HALF_Z) return;
    this.craters.push({ x, z, r: CRATER_R[ground], kind: ground });
    if (this.craters.length > MAX_CRATERS) this.craters.shift();
  }

  /** 남은 토치카를 모두 부순다. 탄흔도 쏜 것처럼 표적 앞에 남긴다. */
  complete(): void {
    for (const t of this.targets.filter((q) => !q.destroyed)) {
      for (const [dx, dz] of [[-2.2, -1.6], [-2, 2]] as const) {
        if (t.destroyed) break;
        this.fired++;
        const p = { x: t.x + dx, z: t.z + dz };
        this.land({ ...p, y: levelAt(p.x), ground: groundAt(p.x), left: 0, total: 1 });
      }
    }
  }
}
