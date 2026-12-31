import { Builder, LIT, shade, STEEL, type Layout, type Opening, type PointDef, type Rect } from './layout';

/**
 * 제9막의 실내 맵. 서쪽 철문에서 동쪽 지휘실까지 네 구역이 한 줄로 이어진다.
 * 벽의 중심선은 모두 .5에 놓는다: 길찾기 격자(1m)의 칸 한가운데를 벽이 차지해, 폭 2.7m 통로에도 두 줄이 지나간다.
 */
export type SectorNo = 1 | 2 | 3 | 4;
export interface DoorDef {
  id: string;
  x: number;
  z: number;
  /** 문이 달린 벽의 방향 */
  axis: 'x' | 'z';
  w: number;
  /** 경첩 기둥이 선 끝(벽을 따라 -쪽/+쪽). 누가 어느 쪽에서 열어도 바뀌지 않는다. */
  hinge: 1 | -1;
  /** 이 구역을 확보해야 풀리는 문. 없으면 처음부터 열 수 있다. */
  gate?: SectorNo;
}
export const DOOR_H = 2.3;
export const DOORS: readonly DoorDef[] = [
  { id: 'entry', x: -46.5, z: 0, axis: 'z', w: 2, hinge: -1 },
  { id: 'guard', x: -38.5, z: -1.5, axis: 'x', w: 1.5, hinge: 1 },
  { id: 'store', x: -33.5, z: 1.5, axis: 'x', w: 1.5, hinge: -1 },
  { id: 'store-east', x: -28.5, z: 6.5, axis: 'z', w: 1.5, hinge: 1 },
  { id: 'gate-1', x: -25.5, z: 10, axis: 'z', w: 2, hinge: 1, gate: 1 },
  { id: 'comms', x: -15, z: 3.5, axis: 'x', w: 2, hinge: 1 },
  { id: 'gate-2', x: -10.5, z: 12, axis: 'z', w: 2, hinge: -1, gate: 2 },
  { id: 'bunk-west', x: -7, z: 7.5, axis: 'x', w: 2, hinge: -1 },
  { id: 'bunk-mid', x: 2.5, z: 1, axis: 'z', w: 2, hinge: -1 },
  { id: 'bunk-east', x: 9, z: 7.5, axis: 'x', w: 2, hinge: 1 },
  { id: 'gate-3', x: 15.5, z: 12, axis: 'z', w: 2, hinge: 1, gate: 3 },
  { id: 'archive', x: 24.5, z: 8.5, axis: 'z', w: 1.5, hinge: 1 },
  { id: 'command', x: 23, z: 3.5, axis: 'x', w: 2, hinge: -1 },
  { id: 'command-east', x: 31, z: 3.5, axis: 'x', w: 2, hinge: 1 },
];

export interface FoeDef {
  x: number;
  z: number;
  /** 맡은 자리에서 벗어나지 않는다 */
  hold?: boolean;
  /** 중앙 통로 끝의 기관총 사수 */
  gunner?: boolean;
}
export interface SectorDef {
  no: SectorNo;
  name: string;
  /** 구역이 차지하는 방과 복도 */
  rooms: readonly Rect[];
  /** 이 구역부터 다시 시작할 때 서는 자리. 동쪽을 본다. */
  start: { x: number; z: number };
  foes: readonly FoeDef[];
}
/** 중앙 통로: 서쪽 문에서 기관총 앞까지 엄폐물이 드물다 */
export const HALL: Rect = { x0: -10.5, z0: 7.5, x1: 15.5, z1: 16.5 };
export const NEST = { x: 11.4, y: 1.32, z: 12 } as const;
export const SECTORS: readonly SectorDef[] = [
  {
    no: 1, name: '진입 통로', start: { x: -54.5, z: 0 },
    rooms: [{ x0: -46.5, z0: -1.5, x1: -25.5, z1: 1.5 }, { x0: -43.5, z0: -9.5, x1: -33.5, z1: -1.5 }, { x0: -38.5, z0: 1.5, x1: -28.5, z1: 9.5 }, { x0: -28.5, z0: 1.5, x1: -25.5, z1: 13.5 }],
    foes: [{ x: -41.5, z: -6.5 }, { x: -35.5, z: -5.5, hold: true }, { x: -36.5, z: 6.5 }, { x: -30.5, z: 7.5 }, { x: -26.5, z: 11.5, hold: true }],
  },
  {
    no: 2, name: '통제실', start: { x: -27, z: 8.5 },
    rooms: [{ x0: -25.5, z0: 3.5, x1: -10.5, z1: 17.5 }, { x0: -19.5, z0: -4.5, x1: -10.5, z1: 3.5 }],
    foes: [{ x: -21.5, z: 5.5 }, { x: -13.5, z: 7.5, hold: true }, { x: -14.5, z: 15.5 }, { x: -19.5, z: 15.5, hold: true }, { x: -17.5, z: -1.5 }, { x: -12.5, z: -0.5, hold: true }],
  },
  {
    no: 3, name: '중앙 통로와 병영', start: { x: -13, z: 12 },
    rooms: [HALL, { x0: -10.5, z0: -4.5, x1: 2.5, z1: 7.5 }, { x0: 2.5, z0: -4.5, x1: 15.5, z1: 7.5 }],
    foes: [{ x: 12.6, z: 12, hold: true, gunner: true }, { x: 11.5, z: 15.5, hold: true }, { x: -7.5, z: -1.5 }, { x: -0.5, z: 4.5 }, { x: 6.5, z: -1.5 }, { x: 12.5, z: 2.5 }],
  },
  {
    no: 4, name: '지휘실', start: { x: 9, z: 12 },
    rooms: [{ x0: 15.5, z0: 10.5, x1: 24.5, z1: 13.5 }, { x0: 21.5, z0: 3.5, x1: 24.5, z1: 10.5 }, { x0: 24.5, z0: 3.5, x1: 36.5, z1: 13.5 }, { x0: 16.5, z0: -14.5, x1: 38.5, z1: 3.5 }],
    foes: [{ x: 31.5, z: 9.5 }, { x: 19.5, z: -4.5, hold: true }, { x: 26.5, z: -10.5 }, { x: 34.5, z: -3.5 }, { x: 35.5, z: -11.5, hold: true }],
  },
];

/** 문과 구역으로 이루어진 실내 근접전 한 판의 설계도. 제9막 벙커와 대테러 작전의 건물이 함께 쓴다. */
export interface CqbPlan {
  doors: readonly DoorDef[];
  sectors: readonly SectorDef[];
  /** 거치 기관총과 그 앞의 통로. 없는 건물도 있다. */
  nest: { x: number; y: number; z: number } | null;
  hall: Rect | null;
}
export const BUNKER_PLAN: CqbPlan = { doors: DOORS, sectors: SECTORS, nest: NEST, hall: HALL };
export const foesOf = (plan: CqbPlan): number => plan.sectors.reduce((n, s) => n + s.foes.length, 0);

/** 거점 규칙은 쓰지 않는다. 깃발과 표시가 보이지 않게 땅 밑 구석에 둔다. */
export const NO_POINTS: readonly PointDef[] = (['A', 'B', 'C'] as const).map((id, i) => ({ id, name: '', x: -78, y: -30, z: -54 + i * 2, r: 0.1 }));
const BASES = { ally: { x: -54.5, y: 0, z: 0 }, enemy: { x: 30, y: 0, z: -6 } } as const;
const H = 3;
const WALL = 0x8b8a84;
const PAINT = [0x6f7f79, 0x6b7a86, 0x86785f, 0x7d6462] as const;
const LOCKER = 0x51605f;
const FRAME = 0x3d444a;
const PIPE = 0x6d5a48;
const ROCK = 0x6d665c;

/** 벽 목록: 방향, 고정 좌표, 시작, 끝. 문은 DOORS에서 찾아 뚫는다. */
export type WallDef = readonly [axis: 'x' | 'z', fixed: number, from: number, to: number];
const WALLS: readonly WallDef[] = [
  ['z', -46.5, -14.5, 17.5], ['z', -43.5, -9.5, -1.5], ['z', -33.5, -9.5, -1.5], ['z', -38.5, 1.5, 9.5], ['z', -28.5, 1.5, 13.5], ['z', -25.5, -1.5, 17.5],
  ['z', -19.5, -4.5, 3.5], ['z', -10.5, -4.5, 17.5], ['z', 2.5, -4.5, 7.5], ['z', 15.5, -4.5, 16.5], ['z', 21.5, 3.5, 10.5], ['z', 24.5, 3.5, 13.5], ['z', 36.5, 3.5, 13.5],
  ['z', 16.5, -14.5, 3.5], ['z', 38.5, -14.5, 3.5],
  ['x', -9.5, -43.5, -33.5], ['x', -1.5, -46.5, -25.5], ['x', 1.5, -46.5, -28.5], ['x', 9.5, -38.5, -28.5], ['x', 13.5, -28.5, -25.5], ['x', 13.5, 15.5, 36.5],
  ['x', 3.5, -25.5, -10.5], ['x', 3.5, 16.5, 38.5], ['x', 17.5, -25.5, -10.5], ['x', -4.5, -19.5, 15.5], ['x', 7.5, -10.5, 15.5], ['x', 16.5, -10.5, 15.5], ['x', 10.5, 15.5, 21.5],
  ['x', -14.5, 16.5, 38.5],
];

/** 벽에 붙은 사물함 한 줄. face: 문짝이 향하는 쪽 */
export function lockers(b: Builder, a: 'x' | 'z', x: number, z: number, n: number, face: 1 | -1): void {
  const len = n * 0.62;
  b.axSolid(a, x, 0, z, 0, 0, len, 1.95, 0.55, 'metal');
  for (let i = 0; i < n; i++) {
    const l = (i - (n - 1) / 2) * 0.62;
    b.ax(a, x, 0, z, l, 0, 0.58, 1.95, 0.53, i % 3 ? LOCKER : shade(LOCKER, 1.15));
    b.ax(a, x, 1.5, z, l, face * 0.28, 0.36, 0.05, 0.03, 0x20262a);
    b.ax(a, x, 0.95, z, l + 0.2, face * 0.29, 0.04, 0.16, 0.04, 0xc9c2b2);
  }
}
/** 계기판 책상. 낮아서 너머로 쏠 수 있다. */
export function desk(b: Builder, a: 'x' | 'z', x: number, z: number, len: number, face: 1 | -1): void {
  b.axSolid(a, x, 0, z, 0, 0, len, 1.05, 0.9, 'metal');
  b.ax(a, x, 0, z, 0, 0, len, 0.86, 0.8, 0x47525a);
  b.ax(a, x, 0.86, z, 0, 0, len + 0.06, 0.07, 0.94, 0x7b8489);
  for (let l = -len / 2 + 0.5; l < len / 2 - 0.2; l += 0.95) {
    b.ax(a, x, 0.93, z, l, -face * 0.18, 0.62, 0.42, 0.3, 0x2d363c);
    b.ax(a, x, 0.99, z, l, -face * 0.02, 0.5, 0.29, 0.03, Math.round(l * 10) % 3 ? 0x4fa39a : 0xc78a3e, { glow: true });
  }
}
/** 2단 침대 */
export function bunk(b: Builder, a: 'x' | 'z', x: number, z: number): void {
  b.axSolid(a, x, 0, z, 0, 0, 2, 1.45, 0.95, 'wood');
  for (const y of [0.35, 1.2]) {
    b.ax(a, x, y, z, 0, 0, 2, 0.08, 0.95, 0x4c4438);
    b.ax(a, x, y + 0.08, z, 0, 0, 1.9, 0.14, 0.85, 0x7a745f);
    b.ax(a, x, y + 0.2, z, -0.72, 0, 0.4, 0.1, 0.6, 0xc9c2ae);
  }
  for (const l of [-0.97, 0.97]) for (const s of [-0.44, 0.44]) b.ax(a, x, 0, z, l, s, 0.07, 1.75, 0.07, STEEL);
}
/** 벽을 따라가는 배관 두 줄 */
export function pipes(b: Builder, a: 'x' | 'z', x: number, z: number, len: number, y = 2.5): void {
  for (const [i, r] of [[0, 0.09], [1, 0.055]] as const) {
    const at = a === 'x' ? [x, z + i * 0.2] as const : [x + i * 0.2, z] as const;
    b.cyl(at[0], y + i * 0.05 - len / 2 + 0.1, at[1], r, r, len, i ? shade(PIPE, 1.25) : PIPE, 8, a === 'x' ? { rz: Math.PI / 2 } : { rx: Math.PI / 2 });
  }
}
/** 천장의 작업등 */
export function work(b: Builder, x: number, z: number, y = 2.86): void {
  b.vis(x, y, z, 0.9, 0.08, 0.3, STEEL);
  b.vis(x, y - 0.06, z, 0.76, 0.06, 0.2, LIT, { glow: true });
  b.out.lamps.push({ x, y: y - 0.12, z, s: 0.9, r: 0, kind: 0 });
}
/** 바깥문 옆의 갓등. 빛이 아래로만 새어 문과 벽을 하얗게 덮지 않는다. */
export const PORCH = { halo: 0.4, bulb: 0x7a5426 } as const;
export function porch(b: Builder, x: number, y: number, z: number): void {
  b.vis(x - 0.02, y + 0.09, z, 0.36, 0.06, 0.36, STEEL);
  b.vis(x, y, z, 0.24, 0.08, 0.22, PORCH.bulb, { glow: true });
  b.out.lamps.push({ x: x - 0.1, y: y - 0.04, z, s: PORCH.halo, r: 0, kind: 0 });
}
/** 문 위의 붉은 비상등 */
export function beacon(b: Builder, x: number, z: number): void {
  b.vis(x, 2.5, z, 0.2, 0.14, 0.2, 0xff4426, { glow: true });
  b.out.lamps.push({ x, y: 2.56, z, s: 1.1, r: 0, kind: 1 });
}

/** 문틀: 두 기둥과 윗틀, 그리고 문짝이 매달린 경첩 기둥과 세 마디 경첩 */
export function doorFrame(b: Builder, { x, z, axis, w, hinge }: DoorDef): void {
  for (const s of [-1, 1]) b.ax(axis, x, 0, z, s * (w / 2 + 0.05), 0, 0.1, DOOR_H, 0.38, s === hinge ? 0x59646c : FRAME);
  b.ax(axis, x, DOOR_H, z, 0, 0, w + 0.2, 0.15, 0.38, FRAME);
  for (const y of [0.28, 1.05, 1.82]) b.ax(axis, x, y, z, hinge * (w / 2 + 0.012), 0, 0.03, 0.22, 0.2, 0xb9b3a4);
}

/** 벽과 문틀, 바닥, 구역마다 다른 색의 벽 띠. 문 자리는 설계도에서 찾아 뚫는다. */
export function rooms(b: Builder, walls: readonly WallDef[], { doors, sectors }: Pick<CqbPlan, 'doors' | 'sectors'>, wall: number, floor: number, paint: readonly number[]): void {
  const on = (d: DoorDef, a: 'x' | 'z', fixed: number): boolean => d.axis === a && (a === 'x' ? d.z : d.x) === fixed;
  const at = (d: DoorDef): number => (d.axis === 'x' ? d.x : d.z);
  /** 벽의 그 자리에 칠할 띠의 색 번호. 문이거나 방이 없는 쪽이면 -1. */
  const paintAt = (a: 'x' | 'z', fixed: number, side: number, t: number): number => {
    if (doors.some((d) => on(d, a, fixed) && Math.abs(at(d) - t) < d.w / 2 + 0.1)) return -1;
    const [x, z] = a === 'x' ? [t, fixed + side * 0.4] : [fixed + side * 0.4, t];
    return sectors.findIndex((q) => q.rooms.some((r) => x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1));
  };
  for (const [a, fixed, from, to] of walls) {
    const open: Opening[] = doors.filter((d) => on(d, a, fixed) && at(d) > from && at(d) < to).map((d) => ({ at: at(d), w: d.w, y0: 0, y1: DOOR_H }));
    b.wall(a, fixed, from, to, 0, H, wall, open);
  }
  for (const d of doors) doorFrame(b, d);
  for (const q of sectors) for (const r of q.rooms) b.vis((r.x0 + r.x1) / 2, 0, (r.z0 + r.z1) / 2, r.x1 - r.x0, 0.02, r.z1 - r.z0, floor);
  for (const [a, fixed, from, to] of walls) for (const s of [-1, 1]) {
    // 문에서 끊기고 방이 바뀌면 색이 바뀐다
    let start = from;
    let now = -1;
    for (let t = from; t <= to; t += 0.5) {
      const next = t < to ? paintAt(a, fixed, s, t + 0.25) : -1;
      if (next === now) continue;
      const [mid, len] = [(start + t) / 2, t - start];
      if (now >= 0 && a === 'x') b.vis(mid, 1.12, fixed + s * 0.155, len, 0.1, 0.02, paint[now]!);
      else if (now >= 0) b.vis(fixed + s * 0.155, 1.12, mid, 0.02, 0.1, len, paint[now]!);
      [start, now] = [t, next];
    }
  }
}
function shell(b: Builder): void {
  rooms(b, WALLS, BUNKER_PLAN, WALL, 0x5d5b56, PAINT);
  // 천장이자 벙커를 덮은 흙더미. 밖에서는 절벽 밑동으로 보인다.
  b.solid(-4, H, 1.5, 85.3, 7, 32.3, 'concrete');
  b.vis(-4, H, 1.5, 85.3, 0.5, 32.3, 0x7d7b74, { brick: true });
  b.vis(-4, H + 0.5, 1.5, 85.3, 6.5, 32.3, ROCK);
  // 마지막 굽은 통로는 천장이 낮다
  for (const [x, z, w, d] of [[20, 12, 8.7, 2.7], [23, 7, 2.7, 6.7]] as const) b.block(x, 2.45, z, w, 0.55, d, 0x6f6d67);
}
function forecourt(b: Builder): void {
  for (const [x, z, w, d, h] of [[-54.5, -10, 17, 5, 6.5], [-54.5, 10, 17, 5, 7.5], [-64, 0, 4, 25, 5]] as const) {
    b.solid(x, 0, z, w, 30, d, 'concrete');
    b.vis(x, 0, z, w, h, d, ROCK);
    b.vis(x, h, z, w * 0.8, 1.6, d * 0.8, shade(ROCK, 0.86));
  }
  for (const [x, z, s] of [[-60.5, -6.2, 1.3], [-59, 6.4, 1.1], [-49, -6.6, 1], [-52.5, 6.8, 0.8]] as const) b.rock(x, z, s);
  b.sandbags(-50, -3.4, 'z', 2.6);
  b.sandbags(-50, 3.4, 'z', 2.6);
  b.crate(-57, -4, 1.1);
  b.crate(-57.9, -2.9, 0.9);
  b.vis(-46.75, 2.45, 0, 0.3, 0.3, 3.2, 0x3d444a);
  for (const z of [-2.6, 2.6]) {
    b.vis(-46.9, 2.3, z, 0.5, 0.2, 0.3, STEEL);
    porch(b, -47.05, 2.22, z);
  }
}
function furnish(b: Builder): void {
  // 1. 진입 통로: 상자 두 무더기와 경비실, 창고
  b.crate(-36, 0.85, 0.85);
  b.crate(-30, -0.85, 0.85);
  b.crate(-30.9, -0.95, 0.65);
  pipes(b, 'x', -36, -1.2, 20.6);
  lockers(b, 'x', -39.5, -9, 5, 1);
  desk(b, 'x', -40.5, -4.5, 2.6, -1);
  b.crate(-34.5, -8.4, 1);
  b.crate(-34.6, -4.2, 0.95);
  for (const [x, z, s, y] of [[-37.6, 3, 1.1, 0], [-37.6, 4.2, 1, 0], [-37.6, 3.1, 0.8, 1.1], [-33.5, 6, 1.1, 0], [-32.4, 6.1, 1, 0], [-29.4, 2.4, 0.9, 0], [-34, 8.7, 0.9, 0]] as const) b.crate(x, z, s, y);
  b.barrel(-37.7, 8.7);
  pipes(b, 'z', -28.2, 7.5, 11.6);
  // 2. 통제실: 계기판 줄, 가운데 지도 탁자, 기둥
  desk(b, 'x', -20.5, 7.5, 4.4, 1);
  desk(b, 'x', -14.4, 9.5, 3.4, 1);
  desk(b, 'x', -20.5, 13.5, 4.4, -1);
  desk(b, 'z', -12.4, 14.6, 2.6, -1);
  for (const [x, z] of [[-17, 6], [-17, 15]] as const) b.block(x, 0, z, 0.7, H, 0.7, shade(WALL, 0.85));
  b.solid(-17.2, 0, 10.6, 2.2, 0.95, 1.6, 'wood');
  b.vis(-17.2, 0, 10.6, 1.6, 0.85, 1.1, 0x5a4630);
  b.vis(-17.2, 0.85, 10.6, 2.2, 0.1, 1.6, 0x8c6d45);
  b.vis(-17.2, 0.95, 10.6, 1.8, 0.01, 1.2, 0xcabf9c);
  lockers(b, 'x', -22, 17, 6, -1);
  lockers(b, 'z', -19, -0.5, 4, 1);
  desk(b, 'x', -14.5, -3.9, 3.6, 1);
  b.crate(-11.4, 2.5, 1);
  b.crate(-15.6, 0.4, 0.95);
  // 3. 중앙 통로: 끝의 기관총 진지까지 몸을 숨길 것이 거의 없다
  b.sandbags(11, 12, 'z', 3.8, 4);
  b.sandbags(9.6, 15.4, 'x', 1.8, 4);
  for (const z of [10.4, 13.6]) b.sandbags(12, z, 'x', 1.4, 4);
  b.crate(-3.2, 15.4, 0.9);
  b.crate(3.8, 8.7, 0.85);
  for (const x of [-4, 4]) for (const z of [8, 16]) b.vis(x, 0, z, 0.5, H, 0.5, shade(WALL, 0.85));
  pipes(b, 'x', 2, 16.1, 25);
  b.cyl(11.4, 0.92, 12, 0.05, 0.09, 0.36, STEEL, 8);
  b.vis(11.3, 1.24, 12, 0.7, 0.16, 0.14, 0x2b2e33);
  b.cyl(10.7, 1.3 - 0.35, 12, 0.03, 0.03, 0.7, 0x1f2125, 8, { rz: Math.PI / 2 });
  b.vis(11.3, 1.05, 12.24, 0.3, 0.22, 0.26, 0x4c5a3f);
  // 병영: 침대 줄 사이로 돌아가는 길
  for (const x of [-8.8, -5.8, -2.8]) bunk(b, 'z', x, -3.2);
  for (const x of [-3.6, -0.6]) bunk(b, 'z', x, 1.6);
  lockers(b, 'z', -10, 3, 5, 1);
  b.crate(1.4, 6.4, 1);
  for (const x of [5, 8.4, 11.8]) bunk(b, 'z', x, -3.2);
  for (const x of [5.6, 9]) bunk(b, 'x', x, 2);
  lockers(b, 'z', 15, 1, 6, -1);
  b.crate(13.8, 6.2, 1.05);
  b.crate(3.6, 6.5, 0.9);
  // 4. 지휘실: 서고, 큰 탁자, 벽 지도
  // 가운데 줄은 여닫는 문짝이 닿지 않게 물려 놓는다
  for (const [x, z] of [[28, 6.2], [31, 7.1], [34, 6.2]] as const) lockers(b, 'z', x, z, 5, 1);
  b.crate(35.4, 12.3, 1);
  b.crate(27, 12.4, 0.95);
  b.solid(27.5, 0, -5, 5, 0.95, 2.2, 'wood');
  b.vis(27.5, 0, -5, 4.2, 0.85, 1.5, 0x4d3b28);
  b.vis(27.5, 0.85, -5, 5, 0.1, 2.2, 0x7d5f3b);
  b.vis(27.2, 0.95, -5, 3.4, 0.01, 1.6, 0xd3c8a4);
  for (const [x, z] of [[22, -9.5], [33, -9.5], [22, 0], [33, 0]] as const) b.block(x, 0, z, 0.8, H, 0.8, shade(WALL, 0.85));
  desk(b, 'x', 30.4, -13.4, 4.4, 1);
  desk(b, 'z', 17.6, -9.4, 3.4, 1);
  b.sandbags(20, -3, 'x', 2.6, 4);
  b.sandbags(34, -6.4, 'x', 2.6, 4);
  b.sandbags(26.4, -11.8, 'x', 2.6, 4);
  lockers(b, 'z', 38, -8, 5, -1);
  b.vis(27.5, 1.2, -14.32, 4.6, 1.5, 0.04, 0xcabf9c);
  for (const [x, y, w] of [[26.4, 1.9, 0.9], [28.2, 1.6, 1.3], [27.6, 2.2, 0.5]] as const) b.vis(x, y, -14.29, w, 0.05, 0.03, 0xb5382a);
}

export function buildBunker(): Layout {
  const b = new Builder();
  Object.assign(b.out, { mode: 'bunker', points: NO_POINTS, bases: BASES } satisfies Partial<Layout>);
  forecourt(b);
  shell(b);
  furnish(b);
  for (const [x, z, y] of [[-41, 0], [-31, 0], [-38.5, -5.6], [-33.5, 4], [-27, 9.6], [-21.5, 10.4], [-13.5, 11.8], [-15, 0], [-7.5, 12], [1.5, 12], [8.5, 9.6], [-4, 0], [9.5, 0.2], [18.6, 12, 2.32], [23, 7, 2.32], [30, 9.6], [22.5, -5], [32.5, -4.4], [28, -11.6]] as const) work(b, x, z, y);
  for (const d of DOORS) if (d.gate) beacon(b, d.x + (d.axis === 'z' ? -0.3 : 0), d.z);
  return b.out;
}
