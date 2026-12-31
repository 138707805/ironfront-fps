import type { Blast } from '../core/explosion';
import type { Vec3 } from '../core/math';
import type { WeaponDef, WeaponId } from '../core/weapons';

/**
 * 멀티플레이의 총 다섯 자루와 탄약의 규칙. 서버(roomcore)와 화면이 같은 표와 같은 함수를 쓴다.
 * 시각은 밖에서 ms로 받는다.
 */
export const GUN_IDS = ['rifle', 'smg', 'shotgun', 'dmr', 'pistol'] as const;
export type GunId = (typeof GUN_IDS)[number];
/** 무엇에 맞았는가 */
export type Cause = GunId | 'nade';
export const isGun = (v: unknown): v is GunId => (GUN_IDS as readonly unknown[]).includes(v);

/** id는 소리와 반동의 갈래다. 총성·탄피·쏠림은 혼자 하는 게임의 것을 그대로 쓴다. */
export interface Gun extends WeaponDef {
  key: GunId;
  /** 초당이 아니라 한 발에서 다음 발까지(ms) */
  gapMs: number;
  /** 조준할 때의 배율 */
  zoom: number;
  /** 원형 스코프로 보는지 */
  scope: boolean;
  /** 이보다 먼 상대는 맞지 않는다(m) */
  range: number;
  /** 로비에 적는 한 줄 */
  note: string;
}
type Spec = Omit<Gun, 'key' | 'id' | 'label' | 'rpm' | 'adsFov' | 'noise' | 'recover'>;
const gun = (key: GunId, id: WeaponId, s: Spec): Gun => ({ ...s, key, id, label: s.name, rpm: 60_000 / s.gapMs, adsFov: 74 / s.zoom, noise: 0, recover: 1 });
export const GUNS: Record<GunId, Gun> = {
  rifle: gun('rifle', 'rifle', {
    name: '돌격소총', note: '균형 연사 · 중거리', auto: true, gapMs: 110, mag: 30, reserve: 120, reload: 2.1, damage: 26, minDamage: 18, headMult: 1.7, pellets: 1, falloffStart: 22, falloffEnd: 50, range: 90,
    spreadHip: 1.7, spreadAds: 0.16, bloom: 0.3, recoilPitch: 0.5, recoilYaw: 0.24, zoom: 1.4, scope: false, adsTime: 0.2, swap: 0.28, pace: 1,
  }),
  smg: gun('smg', 'smg', {
    name: '기관단총', note: '빠른 연사 · 근접', auto: true, gapMs: 85, mag: 30, reserve: 150, reload: 1.6, damage: 18, minDamage: 9, headMult: 1.5, pellets: 1, falloffStart: 10, falloffEnd: 30, range: 70,
    spreadHip: 2.6, spreadAds: 0.6, bloom: 0.2, recoilPitch: 0.3, recoilYaw: 0.18, zoom: 1.2, scope: false, adsTime: 0.14, swap: 0.24, pace: 1.06,
  }),
  shotgun: gun('shotgun', 'shotgun', {
    name: '산탄총', note: '아홉 알 · 코앞에서 폭발력', auto: false, gapMs: 800, mag: 6, reserve: 30, reload: 2.8, damage: 13, minDamage: 3, headMult: 1.5, pellets: 9, falloffStart: 6, falloffEnd: 20, range: 40,
    spreadHip: 3.6, spreadAds: 2.5, bloom: 0.5, recoilPitch: 3, recoilYaw: 0.8, zoom: 1.15, scope: false, adsTime: 0.2, swap: 0.3, pace: 0.98,
  }),
  dmr: gun('dmr', 'dmr', {
    name: '정밀소총', note: '단발 고피해 · 2.6배 스코프', auto: false, gapMs: 550, mag: 7, reserve: 35, reload: 2.4, damage: 78, minDamage: 70, headMult: 2, pellets: 1, falloffStart: 50, falloffEnd: 90, range: 120,
    spreadHip: 4.4, spreadAds: 0.02, bloom: 0.8, recoilPitch: 2, recoilYaw: 0.5, zoom: 2.6, scope: true, adsTime: 0.28, swap: 0.3, pace: 0.94,
  }),
  pistol: gun('pistol', 'smg', {
    name: '권총', note: '가벼운 걸음 · 빠른 전환', auto: false, gapMs: 170, mag: 12, reserve: 60, reload: 1.2, damage: 24, minDamage: 14, headMult: 2, pellets: 1, falloffStart: 14, falloffEnd: 36, range: 60,
    spreadHip: 1.5, spreadAds: 0.3, bloom: 0.4, recoilPitch: 0.8, recoilYaw: 0.3, zoom: 1.15, scope: false, adsTime: 0.12, swap: 0.18, pace: 1.12,
  }),
};
/** 가장 빠른 걸음. 서버가 옮겨 갈 수 있는 거리를 잴 때 쓴다. */
export const MAX_PACE = Math.max(...GUN_IDS.map((id) => GUNS[id].pace));
export const CAUSE_NAME = (by: Cause): string => (by === 'nade' ? '수류탄' : GUNS[by].name);
/** 숫자키 1~5. 다른 키는 null. */
export const gunOfKey = (code: string): GunId | null => GUN_IDS[/^Digit[1-5]$/.test(code) ? +code[5]! - 1 : -1] ?? null;
export const nextGun = (id: GunId): GunId => GUN_IDS[(GUN_IDS.indexOf(id) + 1) % GUN_IDS.length]!;

/* ---------- 수류탄 ---------- */
export const NADE = { count: 2, fuse: 2.6, gapMs: 800 } as const;
export const NADE_BLAST: Blast = { radius: 5.5, damage: 110, core: 1.5 };
/** 보는 쪽보다 조금 위로 던진다 */
const LIFT = 0.17;
const THROW = 17;
export function tossOf(eye: Vec3, d: Vec3): { x: number; y: number; z: number; vx: number; vy: number; vz: number } {
  const l = Math.hypot(d.x, d.y + LIFT, d.z);
  return { x: eye.x, y: eye.y - 0.1, z: eye.z, vx: (d.x / l) * THROW, vy: ((d.y + LIFT) / l) * THROW, vz: (d.z / l) * THROW };
}

/* ---------- 탄약, 연사, 장전, 교체 ---------- */
/** 한 사람이 든 것. mags·left는 GUN_IDS의 차례다. 0인 시각은 없는 것이다. */
export interface Kit {
  w: GunId;
  mags: number[];
  left: number[];
  nades: number;
  /** 다음 발, 교체가 끝나는 때, 장전이 끝나는 때, 다음 투척 */
  fireAt: number;
  readyAt: number;
  reloadAt: number;
  tossAt: number;
}
export const fullKit = (w: GunId = 'rifle'): Kit => ({ w, mags: GUN_IDS.map((id) => GUNS[id].mag), left: GUN_IDS.map((id) => GUNS[id].reserve), nades: NADE.count, fireAt: 0, readyAt: 0, reloadAt: 0, tossAt: 0 });
const at = (k: Kit): number => GUN_IDS.indexOf(k.w);
export const magOf = (k: Kit): number => k.mags[at(k)]!;
export const leftOf = (k: Kit): number => k.left[at(k)]!;
/** 다 된 장전을 탄창에 옮긴다. 옮겼으면 true. */
export function settle(k: Kit, now: number): boolean {
  if (!k.reloadAt || now < k.reloadAt) return false;
  const i = at(k);
  const n = Math.min(GUNS[k.w].mag - k.mags[i]!, k.left[i]!);
  k.mags[i]! += n;
  k.left[i]! -= n;
  k.reloadAt = 0;
  return true;
}
/** 바꿔 들면 하던 장전은 없던 일이 된다 */
export function swapTo(k: Kit, w: GunId, now: number): boolean {
  settle(k, now);
  if (k.w === w) return false;
  k.w = w;
  k.reloadAt = 0;
  k.fireAt = 0;
  k.readyAt = now + GUNS[w].swap * 1000;
  return true;
}
export function startReload(k: Kit, now: number): boolean {
  settle(k, now);
  if (k.reloadAt || now < k.readyAt || magOf(k) >= GUNS[k.w].mag || leftOf(k) <= 0) return false;
  k.reloadAt = now + GUNS[k.w].reload * 1000;
  return true;
}
/** 장전이 된 정도 0..1. 장전하고 있지 않으면 null. */
export const reloadK = (k: Kit, now: number): number | null => (k.reloadAt ? Math.min(1, Math.max(0, 1 - (k.reloadAt - now) / (GUNS[k.w].reload * 1000))) : null);
/** 화면 박자에 밀린 만큼 다음 발을 당기는 한도(ms) */
const CARRY = 17;
/**
 * 방아쇠 한 번. slack은 통신이 몰려 온 만큼 봐주는 시간이다. 봐준 만큼은 다음 발이 갚으므로 길게 보면 연사는 표의 값을 넘지 못한다.
 */
export function pull(k: Kit, now: number, slack = 0): 'fire' | 'dry' | 'wait' {
  settle(k, now + slack);
  if (k.reloadAt || now + slack < k.readyAt || now + slack < k.fireAt) return 'wait';
  if (magOf(k) <= 0) return 'dry';
  k.mags[at(k)]!--;
  k.fireAt = Math.max(k.fireAt, now - CARRY) + GUNS[k.w].gapMs;
  return 'fire';
}
export function toss(k: Kit, now: number, slack = 0): boolean {
  if (k.nades <= 0 || now + slack < k.tossAt) return false;
  k.nades--;
  k.tossAt = Math.max(k.tossAt, now) + NADE.gapMs;
  return true;
}
