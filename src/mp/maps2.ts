import type { Material, RampDir, Solid } from '../core/solids';
import { topAt } from '../core/solids';

/**
 * 높낮이가 있는 마당 둘. 옛 36×36m 마당(match.ts의 ARENA)은 그대로 있고, 맵을 고른 방은 여기서 논다.
 * 서버도 이 표로 경계와 스폰과 높이를 본다.
 */
export const MAP_IDS = ['yard', 'cross'] as const;
export type MapId = (typeof MAP_IDS)[number];
export const isMap = (v: unknown): v is MapId => (MAP_IDS as readonly unknown[]).includes(v);

/** edge 담, trench 널빤지 벽, bags 모래주머니, crate 상자, wall·pillar·slab·block·barrier 콘크리트, deck 나무 발판, post 받침 기둥, ramp·stair 비탈 */
export type Shape = 'edge' | 'trench' | 'bags' | 'crate' | 'wall' | 'pillar' | 'slab' | 'block' | 'barrier' | 'deck' | 'post' | 'ramp' | 'stair';
export interface Piece extends Solid {
  prop: Shape;
}
export interface Spot {
  x: number;
  z: number;
}
export interface MapDef {
  id: MapId;
  name: string;
  /** 로비에 적는 한 줄 */
  note: string;
  /** 한 변의 절반(m) */
  half: number;
  /** 발을 디딜 수 있는 가장 높은 곳 */
  top: number;
  spawns: readonly [readonly [Spot, Spot], readonly [Spot, Spot]];
  solids: readonly Piece[];
}

const MAT: Record<Shape, Material> = { edge: 'concrete', trench: 'wood', bags: 'sand', crate: 'wood', wall: 'concrete', pillar: 'concrete', slab: 'concrete', block: 'concrete', barrier: 'concrete', deck: 'wood', post: 'wood', ramp: 'wood', stair: 'concrete' };
const TURN: Record<RampDir, RampDir> = { 'x+': 'x-', 'x-': 'x+', 'z+': 'z-', 'z-': 'z+' };
/** 중심, 크기, 윗면, 밑면, 비탈이 높아지는 쪽 */
type Row = readonly [prop: Shape, x: number, z: number, w: number, d: number, top: number, base?: number, ramp?: RampDir];
const cm = (v: number): number => Math.round(v * 100) / 100;
const piece = ([prop, x, z, w, d, top, base = 0, ramp]: Row): Piece => ({ prop, mat: MAT[prop], x0: cm(x - w / 2), x1: cm(x + w / 2), y0: base, y1: top, z0: cm(z - d / 2), z1: cm(z + d / 2), ...(ramp && { ramp }) });
/** 가운데를 축으로 반 바퀴 돌린 짝. 두 진영이 똑같다. */
export const twin = (p: Piece): Piece => ({ ...p, x0: -p.x1, x1: -p.x0, z0: -p.z1, z1: -p.z0, ...(p.ramp && { ramp: TURN[p.ramp] }) });
function make(id: MapId, name: string, note: string, half: number, spawns: readonly [Spot, Spot], middle: readonly Row[], side: readonly Row[]): MapDef {
  const solids = [...middle.map(piece), ...side.map(piece).flatMap((p) => [p, twin(p)])];
  const back = (s: Spot): Spot => ({ x: -s.x, z: -s.z });
  return { id, name, note, half, top: Math.max(...solids.filter((s) => s.prop !== 'edge' && s.prop !== 'pillar').map((s) => s.y1)), spawns: [spawns, [back(spawns[0]), back(spawns[1])]], solids };
}

/** 맵 A. 왼쪽(-x) 절반을 적고 나머지는 돌려 얻는다. */
const YARD = make('yard', '참호 마당', '48×48m · 저녁 · 보행로와 옆 참호', 24, [{ x: -21.5, z: -5 }, { x: -21.5, z: 5 }], [
  // 한가운데 벙커의 지붕. 안으로 지나갈 수 있고 위에도 설 수 있다.
  ['slab', 0, 0, 8.4, 6.4, 2.6, 2.3],
], [
  ['edge', -24.5, 0, 1, 50, 5],
  ['edge', 0, -24.5, 48, 1, 5],
  // 벙커 벽: 옆은 총안, 앞뒤는 문
  ['wall', -3.75, 0, 0.5, 6, 1.05],
  ['wall', -3.75, 0, 0.5, 6, 2.3, 1.65],
  ['wall', -2.35, -2.75, 2.3, 0.5, 2.3],
  ['wall', 2.15, -2.75, 2.7, 0.5, 2.3],
  // 스폰 앞의 참호 벽
  ['trench', -17, -5, 0.6, 6, 2.4],
  ['trench', -17, 5, 0.6, 6, 2.4],
  // 보행로: 비탈로 오르고, 끝에서 상자로 내려선다
  ['ramp', -14.6, -13.6, 5.2, 2.8, 2.4, 0, 'x+'],
  ['deck', -7, -13.6, 10, 2.8, 2.4, 2.15],
  ['post', -11.6, -12.4, 0.24, 0.24, 2.15],
  ['post', -7, -12.4, 0.24, 0.24, 2.15],
  ['post', -2.4, -12.4, 0.24, 0.24, 2.15],
  ['post', -7, -14.8, 0.24, 0.24, 2.15],
  ['bags', -8.6, -12.5, 3.4, 0.6, 3.2, 2.4],
  ['bags', -3.7, -12.5, 2.2, 0.6, 3.2, 2.4],
  ['crate', -1.1, -13.8, 1.5, 1.5, 1.2],
  // 북쪽 옆 참호. 벽 사이가 드나드는 개구부다.
  ['trench', -9.4, -18, 10.4, 0.6, 2.4],
  ['trench', 8.4, -18, 11.2, 0.6, 2.4],
  ['trench', 14.3, -12.6, 0.6, 5.6, 2.4],
  ['bags', -8, -22.4, 0.9, 3, 1.15],
  ['bags', 0.4, -20.6, 0.9, 2.6, 1.15],
  ['crate', 9.4, -21.2, 1.4, 1.4, 1.3],
  // 층층이 뛰어오르는 단: 1.3 → 2.5m
  ['block', -10.4, 11.4, 4.4, 4, 1.3],
  ['block', -9.5, 15, 2.6, 3.2, 2.5],
  ['bags', -8.95, 13.8, 1.5, 0.5, 3.2, 2.5],
  ['crate', -13.25, 12, 1.3, 1.3, 1.2],
  // 가운데 교전선
  ['bags', -9.6, 0.4, 0.9, 4.4, 1.15],
  ['barrier', -7, 6.4, 4, 0.5, 1.1],
  ['barrier', -9.4, -6.4, 0.5, 4, 1.1],
  ['trench', -13.2, -7.4, 3.6, 0.6, 2.4],
  ['crate', -4.9, -4.6, 1.5, 1.5, 1.3],
  ['crate', -14, 1.2, 1.4, 1.4, 1.2],
  ['block', -1.4, 8.6, 2.6, 1.2, 1.2],
  ['crate', -3.4, 11.2, 1.4, 1.4, 1.3],
]);

/** 맵 B */
const CROSS = make('cross', '콘크리트 교차로', '44×44m · 맑은 낮 · 2층 골조와 발코니', 22, [{ x: -19.5, z: -3.2 }, { x: -19.5, z: 3.2 }], [
  // 교차로 한가운데의 받침대
  ['block', 0, 0, 3.4, 3.4, 1.3],
  ['pillar', 0, 0, 1.4, 1.4, 4.4, 1.3],
], [
  ['edge', -22.5, 0, 1, 46, 6.5],
  ['edge', 0, -22.5, 44, 1, 6.5],
  // 스폰 앞 차단벽
  ['wall', -15.4, -2.95, 0.6, 3.5, 2.8],
  ['barrier', -15.4, 2.4, 0.6, 2.6, 1.1],
  // 골조 건물: 기둥, 1층 벽, 2층 바닥
  ['pillar', -15.7, -15.7, 0.6, 0.6, 2.9],
  ['pillar', -6.3, -15.7, 0.6, 0.6, 2.9],
  ['pillar', -15.7, -10.3, 0.6, 0.6, 2.9],
  ['pillar', -6.3, -10.3, 0.6, 0.6, 2.9],
  ['pillar', -11, -10.3, 0.6, 0.6, 2.9],
  ['wall', -13.8, -15.85, 3.2, 0.3, 2.9],
  ['wall', -8.6, -15.85, 4, 0.3, 2.9],
  ['wall', -15.85, -14.2, 0.3, 2.4, 2.9],
  ['wall', -6.15, -14.4, 0.3, 2, 2.9],
  ['wall', -6.15, -11.4, 0.3, 1.6, 1.1],
  ['wall', -13.35, -10.15, 4.1, 0.3, 1.1],
  ['slab', -11, -13, 10, 6, 3.2, 2.9],
  // 큰길을 굽어보는 발코니와 난간
  ['slab', -5.1, -13, 1.8, 4.4, 3.2, 2.9],
  ['barrier', -4.3, -13, 0.2, 4.4, 4.1, 3.2],
  ['barrier', -11, -15.9, 9.6, 0.2, 4.1, 3.2],
  ['barrier', -8.6, -10.1, 5, 0.2, 4.1, 3.2],
  // 계단: 북서쪽 뜰에서 2층으로
  ['stair', -14.6, -7.4, 2.2, 5.2, 3.2, 0, 'z-'],
  // 남서쪽의 무너진 터: 1.3 → 2.6m
  ['block', -9, 10.6, 5.2, 4.4, 1.3],
  ['block', -10.3, 14.4, 2.6, 3.2, 2.6],
  ['barrier', -11.5, 14.4, 0.2, 3.2, 3.5, 2.6],
  ['crate', -5.2, 13.6, 1.4, 1.4, 1.2],
  ['wall', -14.6, 11.4, 0.4, 7, 2.6],
  // 옆길의 엄폐물
  ['crate', -10.4, -19.4, 1.4, 1.4, 1.3],
  ['barrier', 1.4, -18.6, 0.5, 3.4, 1.1],
  ['block', -11.6, 19.4, 2.4, 1.2, 1.2],
  // 큰길의 차단벽
  ['barrier', -8.6, 2.6, 3.4, 0.5, 1.1],
  ['barrier', -9.4, -2.4, 0.5, 3, 1.1],
  ['wall', -5.4, -6.2, 0.4, 3.4, 2.4],
  ['crate', -3.1, 6.6, 1.4, 1.4, 1.2],
  ['barrier', -2.4, -9.4, 3, 0.5, 1.1],
]);
export const MAPS: Record<MapId, MapDef> = { yard: YARD, cross: CROSS };

/** (x, z)에서 y의 발이 단단한 것 안에 파묻혔는지. 한 걸음 높이까지는 올라선 것으로 본다. */
export const buried = (solids: readonly Solid[], x: number, y: number, z: number, step = 0.55): boolean =>
  solids.some((s) => x > s.x0 + 0.05 && x < s.x1 - 0.05 && z > s.z0 + 0.05 && z < s.z1 - 0.05 && s.y0 < y + 1 && topAt(s, x, z) > y + step);
