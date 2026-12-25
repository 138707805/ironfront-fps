import type { CoverDef, CoverKind } from './layout';
import { clamp, type Vec3 } from './math';
import type { Soldier } from './sim';
import type { Solid } from './solids';

export const COVER_HP: Record<CoverKind, number> = { crate: 80, sandbag: 120, barrel: 45 };
/** 다른 폭발에 휘말린 드럼통이 터지기까지의 지연 (연쇄가 눈에 보이도록) */
export const CHAIN_DELAY = 0.14;

/** 파괴 가능한 엄폐물 하나의 매치 중 상태 */
export interface Cover {
  readonly id: number;
  readonly def: CoverDef;
  hp: number;
  broken: boolean;
  /** 0보다 크면 연쇄 폭발 대기 중 */
  fuse: number;
  /** 연쇄를 일으킨 병사 (처치 기록용) */
  by: Soldier | null;
  hitAt: number;
}
export const makeCovers = (defs: readonly CoverDef[]): Cover[] =>
  defs.map((def, id) => ({ id, def, hp: COVER_HP[def.kind], broken: false, fuse: 0, by: null, hitAt: -9 }));

/** 손상 단계: 0 멀쩡 · 1 금 감 · 2 부서지기 직전 · 3 파괴 */
export function stageOf(c: Cover): 0 | 1 | 2 | 3 {
  if (c.broken) return 3;
  const k = c.hp / COVER_HP[c.def.kind];
  return k > 0.67 ? 0 : k > 0.34 ? 1 : 2;
}

export const centerOf = (s: Solid): Vec3 => ({ x: (s.x0 + s.x1) / 2, y: (s.y0 + s.y1) / 2, z: (s.z0 + s.z1) / 2 });

/** 폭심에서 가장 가까운 면까지의 거리 (긴 모래주머니 벽도 가까운 쪽 기준으로 맞는다) */
export const gapTo = (p: Vec3, s: Solid): number =>
  Math.hypot(p.x - clamp(p.x, s.x0, s.x1), p.y - clamp(p.y, s.y0, s.y1), p.z - clamp(p.z, s.z0, s.z1));

/** top이 base 위에 얹혀 있는지 */
export const restsOn = (top: Solid, base: Solid): boolean =>
  Math.abs(top.y0 - base.y1) < 0.05 && top.x0 < base.x1 && top.x1 > base.x0 && top.z0 < base.z1 && top.z1 > base.z0;
