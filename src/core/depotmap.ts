import { beacon, desk, lockers, NO_POINTS, pipes, rooms, work, type CqbPlan, type DoorDef, type SectorDef, type WallDef } from './bunkermap';
import { Builder, LIT, shade, STEEL, type Layout } from './layout';

/**
 * 대테러 작전의 건물: 전갈 분대가 차지한 창고 사무동. 서쪽 정문에서 로비, 사무 구역, 창고, 기계실이 이어진다.
 * 벽의 중심선을 .5에 놓는 까닭은 벙커와 같다.
 */
const DOORS: readonly DoorDef[] = [
  { id: 'entry', x: -40.5, z: 0, axis: 'z', w: 2, hinge: -1 },
  { id: 'guard', x: -35, z: -5.5, axis: 'x', w: 2, hinge: -1 },
  { id: 'store', x: -33, z: 5.5, axis: 'x', w: 2, hinge: 1 },
  { id: 'gate-1', x: -28.5, z: 0, axis: 'z', w: 2, hinge: 1, gate: 1 },
  { id: 'office-a', x: -24, z: -1.5, axis: 'x', w: 2, hinge: -1 },
  { id: 'office-b', x: -13, z: -1.5, axis: 'x', w: 2, hinge: 1 },
  { id: 'office-c', x: -24, z: 1.5, axis: 'x', w: 2, hinge: 1 },
  { id: 'office-d', x: -13, z: 1.5, axis: 'x', w: 2, hinge: -1 },
  { id: 'office-ab', x: -18.5, z: -9, axis: 'z', w: 2, hinge: -1 },
  { id: 'gate-2', x: -8.5, z: 0, axis: 'z', w: 2, hinge: -1, gate: 2 },
  { id: 'tool', x: -3, z: 7.5, axis: 'x', w: 2, hinge: -1 },
  { id: 'gate-3', x: 9.5, z: -8, axis: 'z', w: 2, hinge: 1, gate: 3 },
  { id: 'machine', x: 12, z: -1.5, axis: 'x', w: 2, hinge: -1 },
  { id: 'meeting', x: 15.5, z: -8, axis: 'z', w: 2, hinge: -1 },
  { id: 'back', x: 21, z: -1.5, axis: 'x', w: 2, hinge: 1 },
];
const SECTORS: readonly SectorDef[] = [
  {
    no: 1, name: '로비', start: { x: -49.5, z: 0 },
    rooms: [{ x0: -40.5, z0: -5.5, x1: -28.5, z1: 5.5 }, { x0: -40.5, z0: -14.5, x1: -28.5, z1: -5.5 }, { x0: -40.5, z0: 5.5, x1: -28.5, z1: 14.5 }],
    foes: [{ x: -37.5, z: -3.5, hold: true }, { x: -31.5, z: -11.5 }, { x: -38.5, z: 11.5 }],
  },
  {
    no: 2, name: '사무 구역', start: { x: -30.5, z: 0 },
    rooms: [{ x0: -28.5, z0: -1.5, x1: -8.5, z1: 1.5 }, { x0: -28.5, z0: -14.5, x1: -18.5, z1: -1.5 }, { x0: -18.5, z0: -14.5, x1: -8.5, z1: -1.5 }, { x0: -28.5, z0: 1.5, x1: -18.5, z1: 14.5 }, { x0: -18.5, z0: 1.5, x1: -8.5, z1: 14.5 }],
    foes: [{ x: -26.5, z: -10.5, hold: true }, { x: -21.5, z: -5.5 }, { x: -10.5, z: -9.5 }, { x: -20.5, z: 11.5, hold: true }, { x: -26.5, z: 7.5 }, { x: -11.5, z: 6.5, hold: true }],
  },
  {
    no: 3, name: '창고', start: { x: -10.5, z: 0 },
    rooms: [{ x0: -8.5, z0: -14.5, x1: 9.5, z1: 7.5 }, { x0: 1.5, z0: 7.5, x1: 9.5, z1: 14.5 }, { x0: -8.5, z0: 7.5, x1: 1.5, z1: 14.5 }],
    foes: [{ x: 7.5, z: 4.5, hold: true }, { x: -5.5, z: -11.5 }, { x: 4.5, z: -10.5 }, { x: -6.5, z: 12.5, hold: true }, { x: 5.5, z: 12.5 }],
  },
  {
    no: 4, name: '기계실', start: { x: 7.5, z: -8 },
    rooms: [{ x0: 9.5, z0: -14.5, x1: 15.5, z1: -1.5 }, { x0: 15.5, z0: -14.5, x1: 26.5, z1: -1.5 }, { x0: 9.5, z0: -1.5, x1: 26.5, z1: 14.5 }],
    foes: [{ x: 11.5, z: -4.5, hold: true }, { x: 24.5, z: -12.5 }, { x: 18.5, z: -4.5, hold: true }, { x: 23.5, z: 10.5 }, { x: 11.5, z: 9.5, hold: true }],
  },
];
export const DEPOT_PLAN: CqbPlan = { doors: DOORS, sectors: SECTORS, nest: null, hall: null };

const WALLS: readonly WallDef[] = [
  ['z', -40.5, -14.5, 14.5], ['z', -28.5, -14.5, 14.5], ['z', -18.5, -14.5, -1.5], ['z', -18.5, 1.5, 14.5], ['z', -8.5, -14.5, 14.5], ['z', 1.5, 7.5, 14.5], ['z', 9.5, -14.5, 14.5], ['z', 15.5, -14.5, -1.5], ['z', 26.5, -14.5, 14.5],
  ['x', -14.5, -40.5, 26.5], ['x', 14.5, -40.5, 26.5], ['x', -5.5, -40.5, -28.5], ['x', 5.5, -40.5, -28.5], ['x', -1.5, -28.5, -8.5], ['x', 1.5, -28.5, -8.5], ['x', 7.5, -8.5, 1.5], ['x', -1.5, 9.5, 26.5],
];
const H = 3;
const BRICK = 0xa08a74;
const BASES = { ally: { x: -49.5, y: 0, z: 0 }, enemy: { x: 20, y: 0, z: 6 } } as const;

/** 철제 선반 한 줄: 아래는 상자로 차 있어 몸을 숨긴다 */
function rack(b: Builder, x: number, z: number, len: number): void {
  b.solid(x, 0, z, 1, 2.3, len, 'metal');
  for (const y of [0.1, 0.95, 1.8]) b.vis(x, y, z, 1, 0.06, len, STEEL);
  for (const s of [-1, 1]) for (let l = -len / 2 + 0.05; l <= len / 2; l += len / 3 - 0.03) b.vis(x + s * 0.46, 0, z + l, 0.06, 2.3, 0.06, 0x3c5a78);
  for (let l = -len / 2 + 0.5, i = 0; l < len / 2 - 0.3; l += 0.92, i++) for (const y of [0.16, 1.01, 1.86]) {
    if ((i * 7 + y * 10) % 5 > 3.6) continue;
    b.vis(x, y, z + l, 0.78, 0.42 + ((i * 3) % 4) * 0.08, 0.74, shade([0x9a7748, 0x7d8a5e, 0x8a6a4c][i % 3]!, 0.9 + ((i * 5) % 3) * 0.08));
  }
}
function yard(b: Builder): void {
  for (const s of [-1, 1]) b.block(-50, 0, s * 13.5, 19, 2.6, 0.5, 0x8b857a);
  b.block(-59.5, 0, 0, 0.5, 2.6, 27.5, 0x8b857a);
  for (const [x, z, w, d] of [[-50, -14.2, 20, 1], [-50, 14.2, 20, 1], [-60, 0, 1, 28]] as const) b.solid(x, 0, z, w, 30, d, 'concrete');
  b.truck(-52, -9, 'x', 0x4f6a86, 0x7c776a);
  b.car(-46, 9.5, 'x', 0x8a8f96);
  b.jersey(-45, -4, 'z', 2);
  b.jersey(-45, 4, 'z', 2);
  b.crate(-42, -7.5, 1.1);
  b.crate(-42.2, 7, 1);
  b.vis(-40.85, 2.6, 0, 0.7, 0.14, 4.4, 0x3d444a);
  for (const z of [-3, 3]) {
    b.vis(-40.75, 2.3, z, 0.3, 0.1, 0.3, LIT, { glow: true });
    b.out.lamps.push({ x: -41.2, y: 2.4, z, s: 1.6, r: 0, kind: 0 });
  }
}
function furnish(b: Builder): void {
  // 1. 로비: 안내 데스크와 기둥, 경비실, 물품 보관실
  desk(b, 'z', -31.05, 2.8, 3, -1);
  for (const [x, z] of [[-36.5, -3], [-36.5, 3]] as const) b.block(x, 0, z, 0.6, H, 0.6, shade(BRICK, 0.9));
  lockers(b, 'x', -36, -14, 7, 1);
  desk(b, 'x', -31.5, -9, 2.6, -1);
  for (const [x, z, s] of [[-39.5, 7, 1.1], [-39.4, 8.3, 1], [-30, 13.4, 1.1], [-31.2, 13.5, 0.9], [-36.5, 10, 1.2]] as const) b.crate(x, z, s);
  // 2. 사무 구역: 복도에는 상자 하나뿐, 방마다 책상 줄
  b.crate(-18.6, 0.95, 0.8);
  for (const [x, z, f] of [[-24.5, -7, 1], [-22, -12.5, 1], [-13, -6, 1], [-14.5, -12, 1], [-24, 7, -1], [-23, 12, -1], [-13, 9.5, -1], [-15, 5.8, -1]] as const) desk(b, 'x', x, z, 3, f);
  lockers(b, 'z', -28, -11, 5, 1);
  lockers(b, 'z', -9, -12, 4, -1);
  lockers(b, 'z', -28, 11.5, 5, 1);
  lockers(b, 'z', -9, 12, 4, -1);
  // 3. 창고: 선반 세 줄과 나무 상자 더미
  rack(b, -4.5, -9, 7.5);
  rack(b, 0.5, -7, 9);
  rack(b, 5.5, -5, 6);
  for (const [x, z, s, y] of [[-1, 1.6, 1.2, 0], [0.3, 1.5, 1.1, 0], [-0.4, 1.6, 0.9, 1.2], [5.5, 2.5, 1.2, 0], [5.6, 3.8, 1, 0], [-6.8, 4.8, 1.1, 0], [3, 10.5, 1.2, 0], [4.3, 10.4, 1, 0], [8.4, 9.5, 1.1, 0], [-1.2, 12.8, 1, 0]] as const) b.crate(x, z, s, y);
  lockers(b, 'z', 1, 11.5, 4, -1);
  // 4. 기계실: 발전기 둘과 배관, 회의실 탁자
  for (const [x, z] of [[17, 5], [17, 10]] as const) {
    b.solid(x, 0, z, 4.6, 1.5, 2, 'metal');
    b.vis(x, 0, z, 4.6, 0.25, 2, 0x31383d);
    b.vis(x, 0.25, z, 4.2, 1.15, 1.6, 0x5a7a6a);
    b.vis(x - 1.2, 1.4, z, 1, 0.3, 1.1, 0x3f4a4e);
    b.vis(x + 2.12, 0.5, z, 0.06, 0.5, 0.8, 0xc78a3e, { glow: true });
  }
  pipes(b, 'x', 18, 14.1, 16);
  pipes(b, 'z', 26.1, 6, 15);
  for (const [x, z] of [[22.5, 3], [13, 13]] as const) b.crate(x, z, 1.1);
  b.solid(21, 0, -8.5, 4.6, 0.95, 1.9, 'wood');
  b.vis(21, 0, -8.5, 3.8, 0.85, 1.3, 0x4d3b28);
  b.vis(21, 0.85, -8.5, 4.6, 0.1, 1.9, 0x7d5f3b);
  lockers(b, 'x', 21.5, -14, 6, 1);
  b.sandbags(12.4, -11.4, 'x', 2.6, 4);
}

export function buildDepot(): Layout {
  const b = new Builder();
  Object.assign(b.out, { mode: 'depot', points: NO_POINTS, bases: BASES } satisfies Partial<Layout>);
  yard(b);
  rooms(b, WALLS, DEPOT_PLAN, BRICK, 0x6a6660, [0x4f7a86, 0x7a8a5c, 0x9a7a4a, 0x86605c]);
  // 지붕
  b.solid(-7, H, 0, 67.6, 0.6, 29.6, 'concrete');
  b.vis(-7, H, 0, 67.6, 0.5, 29.6, 0x7d7b74, { brick: true });
  for (const s of [-1, 1]) b.vis(-7, H + 0.5, s * 14.6, 67.6, 0.8, 0.3, shade(BRICK, 0.8));
  for (const x of [-40.7, 26.7]) b.vis(x, H + 0.5, 0, 0.3, 0.8, 29.4, shade(BRICK, 0.8));
  furnish(b);
  for (const [x, z] of [[-34.5, 0], [-34.5, -10], [-34.5, 10], [-23.5, 0], [-13.5, 0], [-23.5, -8], [-13.5, -8], [-23.5, 8], [-13.5, 8], [-6.5, 0], [2.8, -9], [4, 5], [-3.5, 11], [12.5, -8], [21, -8], [14, 7], [22, 7]] as const) work(b, x, z);
  for (const d of DOORS) if (d.gate) beacon(b, d.x - 0.3, d.z);
  return b.out;
}
