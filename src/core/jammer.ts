import type { Vec3 } from './math';
import type { Solid } from './solids';

/** 차단 중계기. 양철 상자라 총알도 그대로 먹히고, 폭발은 두 배로 먹힌다. */
export const JAMMER = { hp: 360, blast: 2 } as const;

export interface JammerDef extends Vec3 {
  id: string;
  place: string;
  solid: Solid;
}
export interface Jammer {
  def: JammerDef;
  hp: number;
  alive: boolean;
  hitAt: number;
}

const HALF = 0.75;
/** 시가전 맵의 빈터 세 곳: 야적장 남쪽, 북동 뒷골목, 남쪽 하천 길. (x, y, z)는 바닥 중심. */
export const JAMMERS: readonly JammerDef[] = ([['J1', '야적장 남쪽', -44, -14], ['J2', '북동 뒷골목', 45, -28], ['J3', '하천 길', 14, 44]] as const).map(([id, place, x, z]) => ({
  id, place, x, y: 0, z,
  solid: { x0: x - HALF, y0: 0, z0: z - HALF, x1: x + HALF, y1: 3.3, z1: z + HALF, mat: 'metal' },
}));

export const makeJammer = (def: JammerDef): Jammer => ({ def, hp: JAMMER.hp, alive: true, hitAt: -99 });

/** 누적 피해. 이번 피해로 부서졌으면 true. */
export function hurtJammer(j: Jammer, dmg: number): boolean {
  if (!j.alive) return false;
  j.hp = Math.max(0, j.hp - dmg);
  j.alive = j.hp > 0;
  return !j.alive;
}
/** 전파 방해의 세기 0..1. 남은 중계기만큼 지도와 무전이 흐려진다. */
export const jamming = (list: readonly Jammer[]): number => (list.length ? list.filter((j) => j.alive).length / list.length : 0);
