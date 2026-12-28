import { raySoldier } from './hit';
import { clamp, dirFromAngles, lerp, smooth, wrapAngle, yawTo, type Vec3 } from './math';
import type { Sim } from './sim';
import { blocked, type Solid } from './solids';
import type { WeaponDef } from './weapons';

/** 모바일 조준 보조. 각도는 도 단위. */
export const ASSIST = {
  cone: 7,
  range: 60,
  /** 표적 위에서의 시점 감도 배율 */
  slow: 0.7,
  /** 오차를 줄이는 속도(1/s)와 상한(도/s). hot = 발사·조준 중 */
  pull: 1.1,
  pullMax: 3,
  hotPull: 3.4,
  hotMax: 12,
} as const;
const DEG = Math.PI / 180;

export interface AssistFoe extends Vec3 {
  height: number;
}
export interface AssistAim {
  /** 표적까지 남은 회전량(라디안)과 조준선에서 벗어난 각도(도) */
  yaw: number;
  pitch: number;
  angle: number;
}

/** 조준선 원뿔 안에서 가장 가까운 각도의 보이는 적. 머리~배 사이라면 상하로는 당기지 않는다. */
export function findAssist(eye: Vec3, yaw: number, pitch: number, foes: readonly AssistFoe[], solids: readonly Solid[]): AssistAim | null {
  const look = dirFromAngles(yaw, pitch);
  let best: AssistAim | null = null;
  for (const f of foes) {
    const dx = f.x - eye.x;
    const dz = f.z - eye.z;
    const flat = Math.hypot(dx, dz);
    if (flat > ASSIST.range || flat < 0.5) continue;
    const y = clamp(eye.y + Math.tan(pitch) * flat, f.y + f.height * 0.5, f.y + f.height * 0.92);
    const dy = y - eye.y;
    const len = Math.hypot(flat, dy);
    const angle = Math.acos(clamp((dx * look.x + dy * look.y + dz * look.z) / len, -1, 1)) / DEG;
    if (angle > (best?.angle ?? ASSIST.cone) || blocked(eye, { x: f.x, y, z: f.z }, solids)) continue;
    best = { yaw: wrapAngle(yawTo(dx, dz) - yaw), pitch: Math.atan2(dy, flat) - pitch, angle };
  }
  return best;
}

/** 시점 드래그 감도 배율: 표적 중심에서 0.7, 원뿔 끝에서 1 */
export const assistGain = (aim: AssistAim | null): number =>
  aim ? ASSIST.slow + (1 - ASSIST.slow) * smooth(ASSIST.cone * 0.35, ASSIST.cone, aim.angle) : 1;

/** 이번 프레임에 더할 자석 보정량(라디안). 절대 표적을 지나치지 않는다. */
export function assistPull(aim: AssistAim | null, hot: boolean, dt: number): { yaw: number; pitch: number } {
  if (!aim) return { yaw: 0, pitch: 0 };
  const err = Math.hypot(aim.yaw, aim.pitch);
  if (err < 1e-5) return { yaw: 0, pitch: 0 };
  const fade = 1 - smooth(ASSIST.cone * 0.5, ASSIST.cone, aim.angle);
  const step = Math.min(err * Math.min(1, (hot ? ASSIST.hotPull : ASSIST.pull) * dt), (hot ? ASSIST.hotMax : ASSIST.pullMax) * DEG * dt) * fade;
  return { yaw: (aim.yaw / err) * step, pitch: (aim.pitch / err) * step };
}

/** 자동 발사: 탄퍼짐 원의 반지름이 이만큼(m) 벌어지는 거리까지, 멀어도 range까지. slack은 조준선의 여유(도). */
export const AUTO_FIRE = { size: 1.5, range: 80, slack: 0.7, smoke: 0.5 } as const;

/** 총과 조준 정도에 따라 저절로 쏘는 거리(m). 먼 적은 조준해야 쏜다. */
export const autoReach = (w: WeaponDef, ads: number): number => Math.min(AUTO_FIRE.range, AUTO_FIRE.size / Math.tan(lerp(w.spreadHip, w.spreadAds, ads) * DEG));

/** 방아쇠를 대신 당겨도 되는지: 조준선 바로 옆까지의 적에게 탄이 닿고, 그 앞에 벽·아군·짙은 연기가 없다 */
export function autoFire(sim: Sim, yaw: number, pitch: number): boolean {
  const p = sim.player;
  const g = p.loadout;
  if (!p.alive || sim.unarmed || !g.slot.mag || g.reloadT > 0 || g.switchT > 0) return false;
  const eye = sim.eye(p);
  const reach = autoReach(g.def, p.ads);
  const mid = dirFromAngles(yaw, pitch);
  // 조준선 한가운데가 벽에 먼저 막히면 옆으로 보이는 적에게도 쏘지 않는다. 1m는 적이 딛거나 기댄 면의 여유다.
  const open = sim.cast(eye, mid, p.team, reach).t + 1;
  return [0, -1, 1].some((k) => {
    const d = dirFromAngles(yaw + k * AUTO_FIRE.slack * DEG, pitch);
    const { t, victim, impact } = sim.cast(eye, d, p.team, reach);
    return !!victim && t < open && sim.smoke.coverage(eye, impact) < AUTO_FIRE.smoke
      && !sim.soldiers.some((s) => s !== p && s.alive && s.team === p.team && (raySoldier(eye, d, s, t) || raySoldier(eye, mid, s, t)));
  });
}
