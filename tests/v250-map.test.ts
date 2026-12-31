import { describe, expect, it } from 'vitest';
import { groundUnder, makeBody, PHYS } from '../src/core/physics';
import { blocked, topAt, type Solids } from '../src/core/solids';
import { ARENA } from '../src/mp/match';
import { buried, isMap, MAP_IDS, MAPS, twin, type MapId, type Piece } from '../src/mp/maps2';
import { eyeAt, move, tall } from '../src/mp/motion';

const over = (a: Piece, b: Piece, e = 0.005): boolean => a.x0 < b.x1 - e && b.x0 < a.x1 - e && a.z0 < b.z1 - e && b.z0 < a.z1 - e && a.y0 < b.y1 - e && b.y0 < a.y1 - e;
const inside = (p: Piece, x: number, z: number): boolean => x >= p.x0 && x <= p.x1 && z >= p.z0 && z <= p.z1;
const key = (p: Piece): string => [p.prop, p.x0, p.x1, p.y0, p.y1, p.z0, p.z1, p.ramp ?? ''].map((v) => (typeof v === 'number' ? (v + 0).toFixed(2).replace('-0.00', '0.00') : v)).join('|');

/* 0.5m 칸마다 설 수 있는 높이를 찾고, 걷거나 뛰어서 옮겨 갈 수 있는 곳을 잇는다 */
const CELL = 0.5;
const HOP = PHYS.jumpSpeed ** 2 / (2 * PHYS.gravity) + 0.4;
interface Node {
  i: number;
  j: number;
  x: number;
  z: number;
  y: number;
}
function graph(id: MapId) {
  const { half, solids } = MAPS[id];
  const n = (half * 2) / CELL - 1;
  const near = (x: number, z: number): Piece[] => solids.filter((s) => x > s.x0 - PHYS.radius && x < s.x1 + PHYS.radius && z > s.z0 - PHYS.radius && z < s.z1 + PHYS.radius);
  const cells: Node[][] = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const [x, z] = [-half + (i + 1) * CELL, -half + (j + 1) * CELL];
    const around = near(x, z);
    const tops = [...new Set([0, ...around.filter((s) => inside(s, x, z)).map((s) => topAt(s, x, z))])];
    cells.push(tops.filter((y) => !around.some((s) => s.y0 < y + PHYS.height && s.y1 > y + PHYS.step && topAt(s, Math.min(Math.max(x, s.x0), s.x1), Math.min(Math.max(z, s.z0), s.z1)) > y + PHYS.step)).map((y) => ({ i, j, x, z, y })));
  }
  const at = (i: number, j: number): Node[] => (i < 0 || j < 0 || i >= n || j >= n ? [] : cells[i * n + j]!);
  const from = (s: { x: number; z: number }): Node => at(Math.round((s.x + half) / CELL) - 1, Math.round((s.z + half) / CELL) - 1).find((c) => c.y === 0)!;
  /** climb까지 오를 수 있을 때 닿는 곳과 거기까지의 앞 칸 */
  const reach = (start: Node, climb: number): Map<Node, Node | null> => {
    const seen = new Map<Node, Node | null>([[start, null]]);
    for (const a of seen.keys()) for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      for (const b of at(a.i + di, a.j + dj)) if (b.y - a.y <= climb && !seen.has(b)) seen.set(b, a);
      // 턱에 몸이 닿는 칸에는 서지 못하므로, 뛸 때는 한 칸을 건너뛴다
      if (climb > PHYS.step) for (const b of at(a.i + 2 * di, a.j + 2 * dj)) if (b.y > a.y && b.y - a.y <= climb && !seen.has(b) && !buried(solids, (a.x + b.x) / 2, b.y, (a.z + b.z) / 2)) seen.set(b, a);
    }
    return seen;
  };
  return { cells: cells.flat(), from, reach };
}
const GRAPH = Object.fromEntries(MAP_IDS.map((id) => [id, graph(id)])) as Record<MapId, ReturnType<typeof graph>>;
const pathTo = (seen: Map<Node, Node | null>, end: Node): Node[] => {
  const out: Node[] = [];
  for (let a: Node | null | undefined = end; a; a = seen.get(a)) out.unshift(a);
  return out;
};
/** 진짜 물리로 길을 따라간다. 끝까지 간 자리를 돌려준다. */
function follow(path: Node[], solids: Solids): { done: boolean; sunk: number; b: ReturnType<typeof makeBody> } {
  const b = makeBody(path[0]!.x, path[0]!.y, path[0]!.z);
  let [k, wait, sunk] = [1, 0, 0];
  for (; k < path.length && wait < 240; wait++) {
    const to = path[k]!;
    const [dx, dz] = [to.x - b.x, to.z - b.z];
    const far = Math.hypot(dx, dz);
    if (far < 0.3 && Math.abs(b.y - to.y) < 0.6) {
      k++;
      wait = 0;
      continue;
    }
    move(b, { mx: 0, mz: Math.min(1, far * 4), yaw: Math.atan2(-dx, -dz), sprint: false, ads: false, jump: to.y - b.y > PHYS.step && b.grounded, crouch: false, pace: 1 }, 1 / 60, solids);
    if (buried(solids as Piece[], b.x, b.y, b.z)) sunk++;
  }
  for (let i = 0; i < 60 && !b.grounded; i++) move(b, { mx: 0, mz: 0, yaw: 0, sprint: false, ads: false, jump: false, crouch: false, pace: 1 }, 1 / 60, solids);
  return { done: k >= path.length, sunk, b };
}

describe('맵 두 장의 표', () => {
  it('이름과 크기', () => {
    expect(MAP_IDS.map((id) => [MAPS[id].name, MAPS[id].half * 2])).toEqual([['참호 마당', 48], ['콘크리트 교차로', 44]]);
    for (const id of MAP_IDS) expect(MAPS[id].note).toContain(`${MAPS[id].half * 2}×${MAPS[id].half * 2}m`);
  });
  it.each([['yard', true], ['cross', true], ['moon', false], ['toString', false], [0, false], [undefined, false]])('isMap(%j) = %s', (v, ok) => expect(isMap(v)).toBe(ok));
  it('옛 36m 마당은 그대로 따로 있다', () => {
    expect(ARENA.some((b) => Math.abs(b.x1) > 19)).toBe(false);
    for (const id of MAP_IDS) expect(MAPS[id].half).toBeGreaterThan(18);
  });
});
describe.each(MAP_IDS)('%s', (id) => {
  const map = MAPS[id];
  const { solids, half, spawns } = map;
  const g = GRAPH[id];
  it('반 바퀴 돌리면 똑같다', () => {
    const all = new Set(solids.map(key));
    for (const p of solids) expect(all.has(key(twin(p))), key(p)).toBe(true);
    expect(spawns[1]).toEqual(spawns[0].map((s) => ({ x: -s.x, z: -s.z })));
  });
  it('겹치는 덩어리가 없다', () => {
    const bad: string[] = [];
    solids.forEach((a, i) => solids.slice(i + 1).forEach((b) => over(a, b) && bad.push(`${key(a)} × ${key(b)}`)));
    expect(bad).toEqual([]);
  });
  it('네 변이 뛰어넘지 못할 담으로 막혀 있다', () => {
    const edge = solids.filter((p) => p.prop === 'edge');
    expect(edge).toHaveLength(4);
    for (const e of edge) expect(e.y1).toBeGreaterThan(map.top + HOP);
    for (const v of [-half, half]) for (const [x, z] of [[v, 0], [0, v], [v, v]] as const) expect(edge.some((e) => x >= e.x0 && x <= e.x1 && z >= e.z0 && z <= e.z1)).toBe(true);
  });
  it('스폰은 팀마다 둘이고 1.5m 안에 아무것도 없다', () => {
    const all = spawns.flat();
    expect(all).toHaveLength(4);
    for (const s of all) for (const p of solids) expect(Math.hypot(s.x - Math.min(Math.max(s.x, p.x0), p.x1), s.z - Math.min(Math.max(s.z, p.z0), p.z1)), key(p)).toBeGreaterThan(1.4);
  });
  it('두 진영의 스폰은 서거나 앉거나 서로 보이지 않는다', () => {
    for (const a of spawns[0]) for (const b of spawns[1]) for (const ca of [false, true]) for (const h of [0.5, 0.9, 1.62, 1.78]) expect(blocked(eyeAt({ x: a.x, y: 0, z: a.z, height: tall(ca) }), { x: b.x, y: h, z: b.z }, solids)).toBe(true);
  });
  it('땅 위의 빈 칸은 모두 걸어서 갈 수 있다', () => {
    const seen = g.reach(g.from(spawns[0][0]), PHYS.step);
    const ground = g.cells.filter((c) => c.y === 0);
    expect(ground.length).toBeGreaterThan(4000);
    expect(ground.filter((c) => !seen.has(c)).map((c) => `${c.x},${c.z}`)).toEqual([]);
  });
  it('뛰면 설 수 있는 곳의 거의 전부에 닿고, 1m 넘는 발판이 넉넉하다', () => {
    const seen = g.reach(g.from(spawns[0][0]), HOP);
    const high = g.cells.filter((c) => c.y > 1 && c.y <= map.top && seen.has(c));
    expect(high.length).toBeGreaterThan(250);
    expect(Math.max(...high.map((c) => c.y))).toBeGreaterThan(2.3);
  });
  it('2m 넘는 고지에 걸어서 오르는 길이 있다', () => {
    const seen = g.reach(g.from(spawns[0][0]), PHYS.step);
    expect([...seen.keys()].some((c) => c.y > 2.3)).toBe(true);
  });
  it('점프로만 오르는 1.1~1.4m 엄폐물이 여럿이다', () => {
    const walk = g.reach(g.from(spawns[0][0]), PHYS.step);
    const hop = g.reach(g.from(spawns[0][0]), HOP);
    const on = solids.filter((p) => p.y0 === 0 && p.y1 >= 1.1 && p.y1 <= 1.4 && g.cells.some((c) => c.y === p.y1 && inside(p, c.x, c.z) && hop.has(c) && !walk.has(c)));
    expect(on.length).toBeGreaterThanOrEqual(8);
  });
  it('가운데를 지나지 않고도 양옆으로 건너갈 수 있다', () => {
    for (const side of [-1, 1]) {
      const start = g.from(spawns[0][0]);
      const ends = g.reach(start, PHYS.step);
      expect(ends.has(g.from(spawns[1][0]))).toBe(true);
      const lane = g.cells.filter((c) => c.y === 0 && c.z * side > half * 0.6 && Math.abs(c.x) < 0.3);
      expect(lane.length, `${side}`).toBeGreaterThan(2);
    }
  });
  it.each([[0, 0], [0, 1], [1, 0], [1, 1]] as const)('진짜 물리로 스폰 %d에서 맞은편 %d까지 끼지 않고 걸어간다', (i, j) => {
    const seen = g.reach(g.from(spawns[0][i]!), PHYS.step);
    const r = follow(pathTo(seen, g.from(spawns[1][j]!)), solids);
    expect([r.done, r.sunk]).toEqual([true, 0]);
  });
  it('진짜 물리로 뛰어서 단 위까지 오른다', () => {
    const seen = g.reach(g.from(spawns[0][1]), HOP);
    const block = solids.find((p) => p.prop === 'block' && p.y1 >= 2.5 && p.x0 < 0)!;
    const top = [...seen.keys()].find((c) => c.y === block.y1 && inside(block, c.x, c.z))!;
    const r = follow(pathTo(seen, top), solids);
    expect([r.done, r.b.y]).toEqual([true, block.y1]);
  });
  it('어느 쪽으로 달려도 밖으로 나가거나 파묻히지 않는다', () => {
    for (let k = 0; k < 24; k++) {
      const b = makeBody(spawns[0][k % 2]!.x, 0, spawns[0][k % 2]!.z);
      for (let i = 0; i < 360; i++) {
        move(b, { mx: 0, mz: 1, yaw: (k * Math.PI) / 12 + Math.floor(i / 60), sprint: true, ads: false, jump: i % 40 === 0, crouch: false, pace: 1.12 }, 1 / 60, solids);
        if (Math.abs(b.x) > half || Math.abs(b.z) > half || buried(solids, b.x, b.y, b.z)) throw new Error(`${k} ${b.x} ${b.y} ${b.z}`);
      }
      expect(b.y).toBeLessThanOrEqual(map.top + HOP);
    }
  });
  it('발밑의 높이가 표와 같다', () => {
    for (const p of solids.filter((q) => q.y0 === 0 && !q.ramp && q.prop !== 'edge')) {
      const [x, z] = [(p.x0 + p.x1) / 2, (p.z0 + p.z1) / 2];
      expect(groundUnder(x, z, p.y1 + 0.01, solids)).toBeCloseTo(p.y1, 6);
    }
  });
});
