import { clamp, lerp, type Rng, type Vec3 } from './math';
import type { HitPart } from './hit';

export type WeaponId = 'rifle' | 'dmr' | 'shotgun';

export interface WeaponDef {
  id: WeaponId;
  name: string;
  label: string;
  auto: boolean;
  rpm: number;
  mag: number;
  reserve: number;
  damage: number;
  headMult: number;
  pellets: number;
  /** 탄퍼짐 반각(도) */
  spreadHip: number;
  spreadAds: number;
  bloom: number;
  /** 한 발당 반동 (도) */
  recoilPitch: number;
  recoilYaw: number;
  adsFov: number;
  adsTime: number;
  reload: number;
  falloffStart: number;
  falloffEnd: number;
  minDamage: number;
}

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  rifle: {
    id: 'rifle', name: 'VK-7', label: '돌격소총', auto: true, rpm: 690, mag: 30, reserve: 120,
    damage: 27, headMult: 1.9, pellets: 1, spreadHip: 1.9, spreadAds: 0.18, bloom: 0.32,
    recoilPitch: 0.52, recoilYaw: 0.26, adsFov: 45, adsTime: 0.2, reload: 2.1,
    falloffStart: 28, falloffEnd: 75, minDamage: 17,
  },
  dmr: {
    id: 'dmr', name: 'LR-10', label: '지정사수총', auto: false, rpm: 210, mag: 10, reserve: 50,
    damage: 58, headMult: 2.4, pellets: 1, spreadHip: 4.2, spreadAds: 0.02, bloom: 0.9,
    recoilPitch: 1.9, recoilYaw: 0.5, adsFov: 18, adsTime: 0.3, reload: 2.5,
    falloffStart: 80, falloffEnd: 160, minDamage: 46,
  },
  shotgun: {
    id: 'shotgun', name: 'BR-8', label: '산탄총', auto: false, rpm: 82, mag: 7, reserve: 35,
    damage: 17, headMult: 1.4, pellets: 9, spreadHip: 3.4, spreadAds: 2.2, bloom: 0.6,
    recoilPitch: 3.1, recoilYaw: 0.8, adsFov: 45, adsTime: 0.22, reload: 2.7,
    falloffStart: 9, falloffEnd: 26, minDamage: 4,
  },
};
export const WEAPON_ORDER: readonly WeaponId[] = ['rifle', 'dmr', 'shotgun'];
export const SWITCH_TIME = 0.45;
const MAX_BLOOM = 4;

export function damageAt(w: WeaponDef, dist: number, part: HitPart): number {
  const k = clamp((dist - w.falloffStart) / (w.falloffEnd - w.falloffStart), 0, 1);
  return lerp(w.damage, w.minDamage, k) * (part === 'head' ? w.headMult : 1);
}

export interface SpreadState {
  /** 조준 진행도 0..1 */
  ads: number;
  speed: number;
  airborne: boolean;
  bloom: number;
}
export function spreadOf(w: WeaponDef, s: SpreadState): number {
  const move = clamp(s.speed / 7, 0, 1) * lerp(1.5, 0.35, s.ads);
  const air = s.airborne ? lerp(3, 1.5, s.ads) : 0;
  return lerp(w.spreadHip, w.spreadAds, s.ads) + move + air + s.bloom * lerp(1, 0.25, s.ads);
}

/** 원뿔 안에서 균등하게 방향을 흩뜨린다. */
export function scatter(d: Vec3, spreadDeg: number, rng: Rng): Vec3 {
  const r = Math.tan((spreadDeg * Math.PI) / 180) * Math.sqrt(rng());
  const a = rng() * Math.PI * 2;
  // d에 수직인 두 축
  const flat = Math.hypot(d.x, d.z);
  const rx = flat > 1e-6 ? -d.z / flat : 1;
  const rz = flat > 1e-6 ? d.x / flat : 0;
  const ux = -rz * d.y;
  const uy = rz * d.x - rx * d.z;
  const uz = rx * d.y;
  const p = Math.cos(a) * r;
  const q = Math.sin(a) * r;
  const x = d.x + rx * p + ux * q;
  const y = d.y + uy * q;
  const z = d.z + rz * p + uz * q;
  const l = Math.hypot(x, y, z);
  return { x: x / l, y: y / l, z: z / l };
}

/** 발사 1회의 카메라 킥 (라디안). 조준 시 40% 감소. */
export function recoilKick(w: WeaponDef, ads: number, rng: Rng): { pitch: number; yaw: number } {
  const k = (lerp(1, 0.6, ads) * Math.PI) / 180;
  return {
    pitch: w.recoilPitch * k * (0.85 + rng() * 0.3),
    yaw: w.recoilYaw * k * (rng() * 2 - 1),
  };
}

export interface Slot {
  def: WeaponDef;
  mag: number;
  reserve: number;
}

/** 무기 슬롯·탄약·연사·재장전·전환 상태 기계 (플레이어와 봇 공용) */
export class Loadout {
  readonly slots: Slot[];
  cur = 0;
  cooldown = 0;
  reloadT = 0;
  switchT = 0;
  bloom = 0;
  private held = false;

  constructor(ids: readonly WeaponId[] = WEAPON_ORDER) {
    this.slots = ids.map((id) => ({ def: WEAPONS[id], mag: WEAPONS[id].mag, reserve: WEAPONS[id].reserve }));
  }

  get slot(): Slot {
    return this.slots[this.cur]!;
  }
  get def(): WeaponDef {
    return this.slot.def;
  }

  update(dt: number): 'reloaded' | null {
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.switchT = Math.max(0, this.switchT - dt);
    this.bloom = Math.max(0, this.bloom - dt * 5);
    if (this.reloadT > 0) {
      this.reloadT -= dt;
      if (this.reloadT <= 0) {
        this.reloadT = 0;
        const s = this.slot;
        const n = Math.min(s.def.mag - s.mag, s.reserve);
        s.mag += n;
        s.reserve -= n;
        return 'reloaded';
      }
    }
    return null;
  }

  pull(trigger: boolean): 'fire' | 'dry' | null {
    const fresh = trigger && !this.held;
    this.held = trigger;
    if (!trigger || (!this.def.auto && !fresh)) return null;
    if (this.cooldown > 0 || this.switchT > 0 || this.reloadT > 0) {
      // 반자동은 쿨다운 직전 클릭을 버리지 않도록 다음 틱에 다시 시도
      if (!this.def.auto && this.reloadT <= 0 && this.cooldown < 0.12) this.held = false;
      return null;
    }
    if (this.slot.mag <= 0) return fresh ? 'dry' : null;
    this.slot.mag--;
    this.cooldown = 60 / this.def.rpm;
    this.bloom = Math.min(MAX_BLOOM, this.bloom + this.def.bloom);
    return 'fire';
  }

  reload(): boolean {
    const s = this.slot;
    if (this.reloadT > 0 || this.switchT > 0 || s.mag >= s.def.mag || s.reserve <= 0) return false;
    this.reloadT = s.def.reload;
    return true;
  }

  /** 전환하면 진행 중이던 재장전은 취소된다. */
  switchTo(i: number): boolean {
    if (i === this.cur || !this.slots[i]) return false;
    this.cur = i;
    this.reloadT = 0;
    this.cooldown = 0;
    this.bloom = 0;
    this.switchT = SWITCH_TIME;
    return true;
  }

  refill(): void {
    for (const s of this.slots) {
      s.mag = s.def.mag;
      s.reserve = s.def.reserve;
    }
    this.reloadT = this.switchT = this.cooldown = this.bloom = 0;
  }
}
