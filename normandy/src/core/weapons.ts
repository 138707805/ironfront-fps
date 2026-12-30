import { clamp, lerp, type Rng, type Vec3 } from './math';
import type { Attachment } from './attachments';
import type { HitPart } from './hit';

/** 거점전에서 쓰는 가상의 총 */
export type ModernId = 'rifle' | 'dmr' | 'shotgun' | 'smg';
/** 1944년 임무에서 쓰는 실제 총 */
export type VintageId = 'garand' | 'thompson' | 'kar98k' | 'mp40' | 'mg42';
export type WeaponId = ModernId | VintageId;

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
  /** 전환에 걸리는 시간(초)과 이동 속도 배율 */
  swap: number;
  pace: number;
  /** 총성이 들려 적이 돌아보는 거리(m). 0이면 들키지 않는다. */
  noise: number;
  /** 반동이 가라앉는 빠르기 배율 */
  recover: number;
}

export const SWITCH_TIME = 0.45;

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  rifle: {
    id: 'rifle', name: 'VK-7', label: '돌격소총', auto: true, rpm: 690, mag: 30, reserve: 120,
    damage: 27, headMult: 1.9, pellets: 1, spreadHip: 1.9, spreadAds: 0.18, bloom: 0.32,
    recoilPitch: 0.52, recoilYaw: 0.26, adsFov: 45, adsTime: 0.2, reload: 2.1,
    falloffStart: 28, falloffEnd: 75, minDamage: 17, swap: SWITCH_TIME, pace: 1, noise: 45, recover: 1,
  },
  dmr: {
    id: 'dmr', name: 'LR-10', label: '지정사수총', auto: false, rpm: 210, mag: 10, reserve: 50,
    damage: 58, headMult: 2.4, pellets: 1, spreadHip: 4.2, spreadAds: 0.02, bloom: 0.9,
    recoilPitch: 1.9, recoilYaw: 0.5, adsFov: 18, adsTime: 0.3, reload: 2.5,
    falloffStart: 80, falloffEnd: 160, minDamage: 46, swap: SWITCH_TIME, pace: 1, noise: 60, recover: 1,
  },
  shotgun: {
    id: 'shotgun', name: 'BR-8', label: '산탄총', auto: false, rpm: 82, mag: 7, reserve: 35,
    damage: 17, headMult: 1.4, pellets: 9, spreadHip: 3.4, spreadAds: 2.2, bloom: 0.6,
    recoilPitch: 3.1, recoilYaw: 0.8, adsFov: 45, adsTime: 0.22, reload: 2.7,
    falloffStart: 9, falloffEnd: 26, minDamage: 4, swap: SWITCH_TIME, pace: 1, noise: 50, recover: 1,
  },
  smg: {
    id: 'smg', name: 'VP-9', label: '기관단총', auto: true, rpm: 900, mag: 32, reserve: 160,
    damage: 18, headMult: 1.4, pellets: 1, spreadHip: 3.2, spreadAds: 0.45, bloom: 0.2,
    recoilPitch: 0.36, recoilYaw: 0.2, adsFov: 54, adsTime: 0.13, reload: 1.45,
    falloffStart: 11, falloffEnd: 34, minDamage: 7, swap: 0.28, pace: 1.12, noise: 35, recover: 1,
  },
  // 장탄수와 발사 방식은 실제 총을 따르고, 피해와 반동은 게임에 맞춘 값이다
  garand: {
    id: 'garand', name: 'M1 개런드', label: '반자동 소총', auto: false, rpm: 330, mag: 8, reserve: 96,
    damage: 56, headMult: 2.2, pellets: 1, spreadHip: 2.7, spreadAds: 0.05, bloom: 0.7,
    recoilPitch: 1.35, recoilYaw: 0.42, adsFov: 46, adsTime: 0.23, reload: 1.85,
    falloffStart: 70, falloffEnd: 150, minDamage: 44, swap: SWITCH_TIME, pace: 1, noise: 60, recover: 1.1,
  },
  thompson: {
    id: 'thompson', name: '톰슨 M1A1', label: '기관단총', auto: true, rpm: 700, mag: 30, reserve: 150,
    damage: 31, headMult: 1.5, pellets: 1, spreadHip: 2.7, spreadAds: 0.45, bloom: 0.24,
    recoilPitch: 0.56, recoilYaw: 0.28, adsFov: 52, adsTime: 0.2, reload: 2.4,
    falloffStart: 14, falloffEnd: 48, minDamage: 14, swap: SWITCH_TIME, pace: 1, noise: 45, recover: 1,
  },
  kar98k: {
    id: 'kar98k', name: 'Kar98k', label: '볼트액션 소총', auto: false, rpm: 45, mag: 5, reserve: 60,
    damage: 62, headMult: 1.6, pellets: 1, spreadHip: 2.4, spreadAds: 0.16, bloom: 0.8,
    recoilPitch: 2, recoilYaw: 0.5, adsFov: 45, adsTime: 0.3, reload: 2.8,
    falloffStart: 70, falloffEnd: 150, minDamage: 48, swap: SWITCH_TIME, pace: 1, noise: 60, recover: 1,
  },
  mp40: {
    id: 'mp40', name: 'MP40', label: '기관단총', auto: true, rpm: 500, mag: 32, reserve: 160,
    damage: 26, headMult: 1.4, pellets: 1, spreadHip: 3, spreadAds: 0.6, bloom: 0.2,
    recoilPitch: 0.42, recoilYaw: 0.22, adsFov: 52, adsTime: 0.2, reload: 2.4,
    falloffStart: 13, falloffEnd: 42, minDamage: 11, swap: SWITCH_TIME, pace: 1, noise: 45, recover: 1,
  },
  mg42: {
    id: 'mg42', name: 'MG42', label: '기관총', auto: true, rpm: 1200, mag: 100, reserve: 900,
    damage: 24, headMult: 1.2, pellets: 1, spreadHip: 1.5, spreadAds: 0.75, bloom: 0.02,
    recoilPitch: 0.3, recoilYaw: 0.2, adsFov: 50, adsTime: 0.2, reload: 4.2,
    falloffStart: 90, falloffEnd: 160, minDamage: 18, swap: SWITCH_TIME, pace: 1, noise: 60, recover: 1,
  },
};
export const WEAPON_ORDER: readonly ModernId[] = ['rifle', 'dmr', 'shotgun', 'smg'];
/** 숫자키 1~4 → 슬롯 번호, 다른 키는 -1 */
export const slotOfKey = (code: string): number => (/^Digit[1-4]$/.test(code) ? Number(code[5]) - 1 : -1);
/** 휠·터치 버튼: 든 무기를 차례로 순환 */
export const cycleSlot = (cur: number, dir: 1 | -1, n = WEAPON_ORDER.length): number => (cur + dir + n) % n;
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

/** 연사 n번째 발이 좌우로 쏠리는 길. 무기마다 정해져 있어 손에 익히면 눌러 잡을 수 있다. */
const SWAY: Record<WeaponId, readonly number[]> = {
  rifle: [0, 0.3, 0.7, 1, 0.9, 0.4, -0.3, -0.9, -1.2, -0.9, -0.3, 0.2],
  smg: [0, -0.5, -1, -0.6, 0.4, 1.1, 1.2, 0.5, -0.4, -1.1],
  dmr: [0.4, -0.5, 0.7, -0.6],
  shotgun: [0.8, -0.8],
  garand: [0.5, -0.4, 0.8, -0.7, 0.3],
  thompson: [0, 0.4, 0.8, 1.1, 0.7, 0, -0.6, -1, -0.5],
  kar98k: [0.5, -0.5],
  mp40: [0, 0.4, -0.4],
  mg42: [0, 0.6, -0.6],
};
/** 연사가 길어질수록 총구가 더 들린다 (6발째부터 상한) */
const CLIMB = 0.07;

/** 발사 1회의 카메라 킥 (라디안). 조준 시 40% 감소. shot은 이어 쏜 순번(0부터). */
export function recoilKick(w: WeaponDef, ads: number, rng: Rng, shot = 0): { pitch: number; yaw: number } {
  const k = (lerp(1, 0.6, ads) * Math.PI) / 180;
  const sway = SWAY[w.id];
  return {
    pitch: w.recoilPitch * k * (0.85 + rng() * 0.3) * (1 + CLIMB * Math.min(shot, 5)),
    yaw: w.recoilYaw * k * (sway[shot % sway.length]! + (rng() - 0.5) * 0.8),
  };
}

export interface Slot {
  def: WeaponDef;
  mag: number;
  reserve: number;
  /** 달린 부착물 (def에는 이미 반영돼 있다) */
  fitted?: Attachment | null;
}

/** 조준경 화면으로 보는 중인지. 지정사수총은 원래 조준경이 달려 있다. */
export const scoped = (s: { ads: number; loadout: Loadout }): boolean =>
  s.ads > 0.86 && (s.loadout.def.id === 'dmr' || s.loadout.slot.fitted === 'scope');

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
    // 프레임 경계에서 남는 시간을 다음 발에 넘겨야 60Hz에서도 표기 rpm이 나온다
    this.cooldown = Math.max(-dt, this.cooldown - dt);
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
    if (this.cooldown > 1e-6 || this.switchT > 0 || this.reloadT > 0) {
      // 반자동은 쿨다운 직전 클릭을 버리지 않도록 다음 틱에 다시 시도
      if (!this.def.auto && this.reloadT <= 0 && this.cooldown < 0.12) this.held = false;
      return null;
    }
    if (this.slot.mag <= 0) return fresh ? 'dry' : null;
    this.slot.mag--;
    this.cooldown = (fresh ? 0 : this.cooldown) + 60 / this.def.rpm;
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
    this.switchT = this.def.swap;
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
