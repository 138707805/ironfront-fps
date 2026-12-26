import { wrapAngle, yawTo, type Vec3 } from './math';
import { blocked, type Solid } from './solids';

export const PILLBOX = {
  hp: 600,
  /** 사거리(m)와 부채꼴 시야각(도) */
  range: 32,
  fov: 110,
  /** 발견하고 첫 발까지. 이동안 경고를 보고 숨을 수 있다. */
  spot: 1.1,
  burst: 7,
  rate: 0.1,
  rest: 1.8,
  damage: 26,
  spread: 0.032,
  /** 콘크리트라 총알은 절반만, 폭발은 두 배로 먹힌다 */
  bullet: 0.5,
  blast: 2,
} as const;

/** (x, y, z)는 총구. 총구는 몸체 바깥에 있어 자기 벽에 막히지 않는다. */
export interface PillboxDef extends Vec3 {
  id: string;
  yaw: number;
  solid: Solid;
  /** 이 단계가 열리면 무력화된다 (0이면 끝까지 버틴다) */
  offAt: number;
}
export interface Pillbox {
  def: PillboxDef;
  hp: number;
  alive: boolean;
  /** 꺼지면 보지도 쏘지도 않는다 */
  active: boolean;
  /** 플레이어를 보고 있는지 */
  inSight: boolean;
  firing: boolean;
  /** 표적을 이어서 본 시간, 점사에서 남은 발, 다음 발까지 */
  spotT: number;
  burst: number;
  wait: number;
  hitAt: number;
}
export const makePillbox = (def: PillboxDef): Pillbox => ({
  def, hp: PILLBOX.hp, alive: true, active: true, inSight: false, firing: false, spotT: 0, burst: 0, wait: 0, hitAt: -99,
});

/** 가슴 높이. 허리까지 오는 엄폐물 뒤에 서 있기만 해도 안전하다. */
export const chestOf = (s: Vec3 & { height: number }): Vec3 => ({ x: s.x, y: s.y + s.height * 0.6, z: s.z });

/** 사거리와 부채꼴 안에 있고, 총구에서 가슴까지 막힌 것이 없는지 */
export function covers(d: PillboxDef, s: Vec3 & { height: number }, solids: readonly Solid[]): boolean {
  const [dx, dz] = [s.x - d.x, s.z - d.z];
  if (Math.hypot(dx, dz) > PILLBOX.range) return false;
  if (Math.abs(wrapAngle(yawTo(dx, dz) - d.yaw)) > (PILLBOX.fov / 360) * Math.PI) return false;
  return !blocked(d, chestOf(s), solids);
}

/** 표적이 보이는 동안 발견 → 점사 → 쉼을 되풀이한다. 이번 틱에 한 발 나가면 true. */
export function stepPillbox(p: Pillbox, seen: boolean, dt: number): boolean {
  if (!p.alive || !p.active || !seen) {
    p.firing = false;
    p.spotT = p.burst = p.wait = 0;
    return false;
  }
  p.spotT += dt;
  p.wait -= dt;
  if (p.spotT < PILLBOX.spot || p.wait > 0) return false;
  if (p.burst <= 0) p.burst = PILLBOX.burst;
  p.firing = --p.burst > 0;
  p.wait = p.firing ? PILLBOX.rate : PILLBOX.rest;
  return true;
}

/** 누적 피해. 이번 피해로 부서졌으면 true. */
export function hurtPillbox(p: Pillbox, dmg: number): boolean {
  if (!p.alive) return false;
  p.hp = Math.max(0, p.hp - dmg);
  if (p.hp > 0) return false;
  p.alive = p.active = p.inSight = p.firing = false;
  return true;
}
