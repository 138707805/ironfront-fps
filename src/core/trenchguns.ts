import { armorZone, forwardOf, type ArmorZone } from './antitank';
import { clamp, dirFromAngles, wrapAngle, type Vec3 } from './math';
import { DEPTH, HMG_POSTS, STEP_Y } from './trenchmap';

/** 참호의 중기관총. 오래 당기면 과열로 잠기고, 탄띠가 비면 갈아야 한다. */
export const HMG = {
  rate: 11, belt: 120, belts: 6, reload: 3.2,
  /** 한 발의 열, 쉴 때 식는 빠르기와 식기 시작하기까지, 잠긴 뒤 풀리는 시간 */
  heat: 1.15, cool: 24, rest: 0.25, lock: 3,
  damage: 48, range: 130, spread: 0.008, bloom: 0.014,
  /** 좌우·위아래로 돌릴 수 있는 각 */
  yaw: 1.1, up: 0.3, down: -0.3,
  /** 이만큼 다가가면 잡을 수 있다 */
  reach: 1.9,
  /** 방패 뒤에서 맞을 확률과 전차 포탄의 피해에 곱하는 값 */
  shield: 0.4,
} as const;

export type HmgEvent = 'mount' | 'leave' | 'jam' | 'cooled' | 'reload' | 'loaded' | 'empty';
export class HeavyGun {
  /** 잡고 있는 자리. 없으면 null */
  post: number | null = null;
  heat = 0;
  ammo: number = HMG.belt;
  belts: number = HMG.belts;
  reloadT = 0;
  jamT = 0;
  shots = 0;
  shotAt = -9;
  readonly events: HmgEvent[] = [];
  private cool = 0;
  private restT = 0;

  get mounted(): boolean {
    return this.post !== null;
  }
  /** 총을 잡은 사람이 서는 자리 */
  static stand(i: number): Vec3 {
    const { x, z } = HMG_POSTS[i]!;
    return { x, y: STEP_Y, z };
  }
  static nearest(p: { x: number; z: number }): { i: number; far: number } {
    return HMG_POSTS.map((q, i) => ({ i, far: Math.hypot(q.x - p.x, q.z - p.z) })).reduce((a, b) => (a.far <= b.far ? a : b));
  }
  mount(p: { x: number; z: number }): boolean {
    const { i, far } = HeavyGun.nearest(p);
    if (this.mounted || far > HMG.reach) return false;
    this.post = i;
    this.events.push('mount');
    return true;
  }
  leave(): boolean {
    if (!this.mounted) return false;
    this.post = null;
    this.events.push('leave');
    return true;
  }
  static clampAim(yaw: number, pitch: number): { yaw: number; pitch: number } {
    return { yaw: clamp(wrapAngle(yaw), -HMG.yaw, HMG.yaw), pitch: clamp(pitch, HMG.down, HMG.up) };
  }
  /** 총구의 자리. 흉벽의 모래주머니 바로 위다. */
  static muzzle(i: number, yaw: number): Vec3 {
    const { x } = HMG_POSTS[i]!;
    const d = forwardOf(yaw);
    return { x: x + d.x * 0.9, y: DEPTH + 0.5, z: -1.45 + d.z * 0.9 };
  }
  reload(): boolean {
    if (this.reloadT > 0 || this.ammo >= HMG.belt) return false;
    if (!this.belts) {
      if (!this.ammo) this.events.push('empty');
      return false;
    }
    this.reloadT = HMG.reload;
    this.events.push('reload');
    return true;
  }
  refill(): void {
    this.belts = HMG.belts;
  }
  /** 이번 틱에 나간 발수. 열과 탄띠, 잠김을 함께 센다. */
  step(dt: number, trigger: boolean, time: number): number {
    if (this.reloadT > 0 && (this.reloadT -= dt) <= 0) {
      this.reloadT = 0;
      this.belts--;
      this.ammo = HMG.belt;
      this.events.push('loaded');
    }
    if (this.jamT > 0 && (this.jamT -= dt) <= 0) {
      this.jamT = 0;
      this.events.push('cooled');
    }
    if ((this.restT += dt) > HMG.rest || this.jamT > 0) this.heat = Math.max(0, this.heat - HMG.cool * dt);
    this.cool = Math.max(0, this.cool - dt);
    if (!this.mounted || !trigger || this.reloadT > 0 || this.jamT > 0) return 0;
    let n = 0;
    // 한 프레임이 길어도 밀린 발을 한꺼번에 쏟지 않는다
    for (; n < 3 && this.cool <= 0 && this.ammo > 0 && this.jamT <= 0; n++) {
      this.cool += 1 / HMG.rate;
      this.ammo--;
      this.shots++;
      this.restT = 0;
      this.shotAt = time;
      if ((this.heat += HMG.heat) < 100) continue;
      this.heat = 100;
      this.jamT = HMG.lock;
      this.events.push('jam');
    }
    if (!this.ammo) this.reload();
    return n;
  }
}

/* ---------- 대전차 무기 ---------- */
export const AT_KINDS = ['rocket', 'recoilless', 'grenade'] as const;
export type AtKind = (typeof AT_KINDS)[number];
export const isAtKind = (v: unknown): v is AtKind => AT_KINDS.includes(v as AtKind);
export const AT: Record<AtKind, { name: string; carry: number; reload: number; speed: number; gravity: number; damage: number; blast: number; pace: number; lift: number }> = {
  /** 가벼워 들고 뛸 만하다 */
  rocket: { name: '대전차 로켓', carry: 4, reload: 3.2, speed: 95, gravity: 4, damage: 70, blast: 4, pace: 0.8, lift: 0 },
  /** 가장 세고 곧게 나가지만 무겁다 */
  recoilless: { name: '무반동총', carry: 4, reload: 4.6, speed: 190, gravity: 2.5, damage: 100, blast: 3.2, pace: 0.55, lift: 0 },
  /** 코앞의 전차 위로 던진다 */
  grenade: { name: '대전차 수류탄', carry: 3, reload: 1.3, speed: 17, gravity: 12, damage: 85, blast: 3, pace: 0.95, lift: 0.22 },
};
/** 맞은 자리의 배율. 정면 장갑은 두껍고, 윗면과 옆·뒤는 얇다. */
export const WEAK: Record<ArmorZone | 'top', number> = { front: 0.4, side: 1.25, rear: 1.8, top: 1.3 };
/** 궤도: 땅에서 이 높이까지. 맞으면 이만큼 더 아프고 이만큼 멈춘다. */
export const TRACK = { high: 0.85, bonus: 0.3, sec: 11 } as const;
export const SPOT_NAME: Record<ArmorZone | 'top', string> = { front: '정면 · 얕은 관통', side: '측면 약점', rear: '후면 치명타', top: '상판 약점' };

/** 날아온 방향과 닿은 높이로 맞은 부위를 정한다. heading은 차체가 보는 쪽이다. */
export function spotOf(dir: Vec3, heading: number, high: number): { zone: ArmorZone | 'top'; track: boolean; k: number; weak: boolean } {
  const zone = dir.y < -0.5 ? 'top' : armorZone(dir, forwardOf(heading));
  const track = zone !== 'top' && zone !== 'rear' && high < TRACK.high;
  return { zone, track, k: WEAK[zone] + (track ? TRACK.bonus : 0), weak: zone !== 'front' || track };
}
export interface AtRound extends Vec3 {
  id: number;
  kind: AtKind;
  vx: number;
  vy: number;
  vz: number;
  age: number;
}
export class AtKit {
  /** 손에 든 것. 없으면 소총이다. */
  weapon: AtKind | null = null;
  readonly ammo: Record<AtKind, number> = { rocket: AT.rocket.carry, recoilless: AT.recoilless.carry, grenade: AT.grenade.carry };
  private readonly loaded: Record<AtKind, boolean> = { rocket: true, recoilless: true, grenade: true };
  reloadT = 0;
  shots = 0;
  kills = 0;
  weakHits = 0;
  rounds: AtRound[] = [];

  /** 들고 뛰는 빠르기의 배율 */
  get pace(): number {
    return this.weapon ? AT[this.weapon].pace : 1;
  }
  get ready(): boolean {
    return !!this.weapon && this.loaded[this.weapon] && this.ammo[this.weapon] > 0 && this.reloadT <= 0;
  }
  pick(kind: AtKind | null): void {
    if (kind === this.weapon) return;
    this.weapon = kind;
    // 바꿔 들면 장전은 처음부터다
    this.reloadT = 0;
    this.reload();
  }
  /** 탄이 남은 다음 무기. 다 돌면 소총으로 돌아온다. */
  next(): AtKind | null {
    const from = this.weapon ? AT_KINDS.indexOf(this.weapon) + 1 : 0;
    this.pick(AT_KINDS.slice(from).find((k) => this.ammo[k] > 0) ?? null);
    return this.weapon;
  }
  reload(): boolean {
    const k = this.weapon;
    if (!k || this.loaded[k] || this.reloadT > 0 || !this.ammo[k]) return false;
    this.reloadT = AT[k].reload;
    return true;
  }
  refill(): void {
    for (const k of AT_KINDS) this.ammo[k] = Math.max(this.ammo[k], AT[k].carry);
  }
  fire(from: Vec3, yaw: number, pitch: number): AtRound | null {
    const k = this.weapon;
    if (!k || !this.ready) return null;
    const { speed, lift } = AT[k];
    const d = dirFromAngles(yaw, pitch + lift);
    this.loaded[k] = false;
    this.ammo[k]--;
    this.shots++;
    const r: AtRound = { id: this.shots, kind: k, x: from.x + d.x * 0.5, y: from.y + d.y * 0.5, z: from.z + d.z * 0.5, vx: d.x * speed, vy: d.y * speed, vz: d.z * speed, age: 0 };
    this.rounds.push(r);
    this.reload();
    return r;
  }
  /** 막 장전이 끝났으면 true */
  step(dt: number): boolean {
    if (this.reloadT <= 0 || (this.reloadT -= dt) > 0) return false;
    this.reloadT = 0;
    if (this.weapon) this.loaded[this.weapon] = true;
    return true;
  }
}
