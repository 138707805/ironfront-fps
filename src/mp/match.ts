import { raySoldier } from '../core/hit';
import { dirFromAngles, type Vec3 } from '../core/math';
import { makeBody, PHYS, stepBody, type Body } from '../core/physics';
import { rayWorld, type Material, type Solid } from '../core/solids';
import type { Pose } from './interp';
import { TEAM_NAMES, type TeamNo } from './protocol';
import { HALF, RULES } from './roomcore';

/** 총 한 자루의 규칙. 피해와 부활은 서버(roomcore)가 정한다. */
export const GUN = { range: 60, gap: 0.2 } as const;
export const EYE = 1.62;
/** 마당이 좁고 달리기가 없어 걸음을 조금 재게 한다 */
const PACE = 1.2;

/* ---------- 마당 ---------- */
export type Prop = 'edge' | 'trench' | 'bags' | 'crate' | 'bunker';
export interface Block extends Solid {
  prop: Prop;
}
const MAT: Record<Prop, Material> = { edge: 'concrete', trench: 'wood', bags: 'sand', crate: 'wood', bunker: 'concrete' };
/** 중심, 크기, 높이로 적은 절반. 나머지 절반은 가운데를 축으로 반 바퀴 돌린 것이라 두 진영이 똑같다. */
const SIDE: readonly [prop: Prop, x: number, z: number, w: number, d: number, h: number][] = [
  ['edge', -HALF - 0.5, 0, 1, HALF * 2 + 2, 3],
  ['edge', 0, -HALF - 0.5, HALF * 2, 1, 3],
  // 스폰 앞을 가리는 참호 벽. 맞은편 스폰이 보이지 않는다.
  ['trench', -11.3, -4.2, 0.6, 5.2, 2.4],
  ['trench', -11.3, 4.2, 0.6, 5.2, 2.4],
  ['trench', -5.6, 8.4, 0.6, 6.4, 2.4],
  ['trench', -8.6, 11.3, 5.4, 0.6, 2.4],
  ['trench', -1.6, -9.8, 6.4, 0.6, 2.4],
  // 허리 높이의 모래주머니
  ['bags', -6.6, 0, 0.9, 4.6, 1.15],
  ['bags', -1.2, 5.6, 3.8, 0.9, 1.15],
  ['bags', -11.6, -11.4, 3.6, 0.9, 1.15],
  ['bags', -1.4, 14.2, 0.9, 3.2, 1.15],
  // 엄폐 상자
  ['crate', -5.4, -6.2, 1.4, 1.4, 1.4],
  ['crate', -8.4, -14.6, 1.4, 1.4, 1.4],
  ['crate', -6.9, -14.4, 1.4, 1.4, 1.4],
  ['crate', -14.4, 9.4, 1.4, 1.4, 1.4],
  ['crate', -9.4, 15.6, 1.4, 1.4, 1.4],
];
const block = (prop: Prop, x: number, z: number, w: number, d: number, h: number): Block => ({ prop, mat: MAT[prop], x0: x - w / 2, x1: x + w / 2, y0: 0, y1: h, z0: z - d / 2, z1: z + d / 2 });
export const ARENA: readonly Block[] = [block('bunker', 0, 0, 4, 3, 2.3), ...SIDE.flatMap(([p, x, z, w, d, h]) => [block(p, x, z, w, d, h), block(p, -x, -z, w, d, h)])];

/* ---------- 걷기 ---------- */
export const makeLocal = (x: number, z: number): Body => makeBody(x, 0, z);
/** 보는 쪽을 기준으로 한 걸음. mx는 오른쪽, mz는 앞이다. */
export function walk(b: Body, i: { mx: number; mz: number; yaw: number }, dt: number): void {
  const l = Math.max(1, Math.hypot(i.mx, i.mz));
  const [s, c] = [Math.sin(i.yaw), Math.cos(i.yaw)];
  const [r, f] = [i.mx / l, i.mz / l];
  stepBody(b, { dirX: r * c - f * s, dirZ: -r * s - f * c, sprint: false, ads: false, jump: false, slide: false, pace: PACE }, dt, ARENA);
}

/* ---------- 사격 ---------- */
export interface Mark {
  id: string;
  x: number;
  z: number;
}
export interface Shot {
  /** 맞은 거리와 자리 */
  t: number;
  at: Vec3;
  /** 맞은 사람. 벽이나 허공이면 null. */
  id: string | null;
  wall: { nx: number; ny: number; nz: number; mat: Material } | null;
}
export const eyeOf = (p: { x: number; z: number }): Vec3 => ({ x: p.x, y: EYE, z: p.z });
/** 눈에서 곧게 나가는 한 발. 벽이 먼저 막으면 그 뒤의 사람은 맞지 않는다. */
export function castShot(o: Vec3, d: Vec3, marks: readonly Mark[], range: number = GUN.range): Shot {
  const wall = rayWorld(o, d, range, ARENA);
  let t = wall?.t ?? range;
  let id: string | null = null;
  for (const m of marks) {
    const hit = raySoldier(o, d, { x: m.x, y: 0, z: m.z, height: PHYS.height }, t);
    if (hit) [t, id] = [hit.t, m.id];
  }
  return { t, at: { x: o.x + d.x * t, y: o.y + d.y * t, z: o.z + d.z * t }, id, wall: id === null ? wall : null };
}
export const aimOf = (p: Pose): Vec3 => dirFromAngles(p.yaw, p.pitch);
/** 몇 발에 쓰러지는가 */
export const shotsToDown = (dmg: number = RULES.dmg): number => Math.ceil(RULES.hp / dmg);

/* ---------- 화면에 적을 글 ---------- */
export const clock = (sec: number): string => `${Math.floor(Math.ceil(sec) / 60)}:${String(Math.ceil(sec) % 60).padStart(2, '0')}`;
/** 아군 : 적군 */
export const scoreText = (scores: readonly [number, number], team: TeamNo): string => `${scores[team]} : ${scores[team ? 0 : 1]}`;
export const resultText = (winner: TeamNo | null): string => (winner === null ? '무승부' : `${TEAM_NAMES[winner]} 승리`);
