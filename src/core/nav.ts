import { clamp, type Rng, type Vec3 } from './math';
import { PHYS } from './physics';
import { floorAt, topAt, type Land, type Pit, type Solid } from './solids';

const CLEAR_R = 0.42;
const CLEAR_H = 1.75;
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const;

/**
 * 1m 격자 + 다층 노드 내비게이션. 셀마다 걸을 수 있는 높이를 여러 개 가질 수 있어
 * 다리 위/아래, 건물 1층/2층, 계단을 같은 그래프로 처리한다.
 */
export class Nav {
  readonly nodes: Vec3[] = [];
  private readonly nx: number;
  private readonly nz: number;
  private readonly cells: number[][];
  private readonly adj: (number[] | undefined)[] = [];
  private readonly reach: Uint8Array;
  private readonly g: Float32Array;
  private readonly parent: Int32Array;
  private readonly stamp: Int32Array;
  private run = 0;

  constructor(
    solids: readonly Solid[],
    private readonly hx: number,
    private readonly hz: number,
    seed: Vec3,
    private readonly land?: Land,
    private readonly pits?: readonly Pit[],
  ) {
    this.nx = hx * 2;
    this.nz = hz * 2;
    const bucket: Solid[][] = Array.from({ length: this.nx * this.nz }, () => []);
    this.cells = Array.from({ length: this.nx * this.nz }, () => []);
    for (const s of solids) {
      const i0 = clamp(Math.floor(s.x0 - CLEAR_R + hx), 0, this.nx - 1);
      const i1 = clamp(Math.floor(s.x1 + CLEAR_R + hx), 0, this.nx - 1);
      const j0 = clamp(Math.floor(s.z0 - CLEAR_R + hz), 0, this.nz - 1);
      const j1 = clamp(Math.floor(s.z1 + CLEAR_R + hz), 0, this.nz - 1);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) bucket[j * this.nx + i]!.push(s);
    }
    for (let c = 0; c < bucket.length; c++) {
      const x = (c % this.nx) + 0.5 - hx;
      const z = Math.floor(c / this.nx) + 0.5 - hz;
      const near = bucket[c]!;
      const levels = [land?.height(x, z) ?? floorAt(x, z, pits)];
      for (const s of near) {
        if (x >= s.x0 && x <= s.x1 && z >= s.z0 && z <= s.z1) levels.push(topAt(s, x, z));
      }
      for (const y of levels) {
        if (this.cells[c]!.some((n) => Math.abs(this.nodes[n]!.y - y) < 0.1)) continue;
        const bad = !!land?.steep(x, z) || near.some((s) => {
          if (s.y0 >= y + CLEAR_H) return false;
          const cx = clamp(x, s.x0, s.x1);
          const cz = clamp(z, s.z0, s.z1);
          const gap = Math.hypot(cx - x, cz - z);
          // 발밑이 입체 속이면(경사로 시작부 등) 그 윗면만 설 수 있는 층이다
          return topAt(s, cx, cz) > y + (gap ? PHYS.step : 0.05) && gap < CLEAR_R;
        });
        if (bad) continue;
        this.cells[c]!.push(this.nodes.length);
        this.nodes.push({ x, y, z });
      }
    }
    const n = this.nodes.length;
    this.g = new Float32Array(n);
    this.parent = new Int32Array(n);
    this.stamp = new Int32Array(n);
    // 기지에서 걸어서 갈 수 있는 노드만 사용 (컨테이너 지붕 등 제외)
    this.reach = new Uint8Array(n).fill(1);
    const start = this.nearest(seed);
    this.reach.fill(0);
    const stack = [start];
    this.reach[start] = 1;
    while (stack.length) {
      for (const m of this.neighbors(stack.pop()!)) {
        if (!this.reach[m]) {
          this.reach[m] = 1;
          stack.push(m);
        }
      }
    }
  }

  private at(i: number, j: number, y: number): number {
    if (i < 0 || j < 0 || i >= this.nx || j >= this.nz) return -1;
    for (const n of this.cells[j * this.nx + i]!) {
      // 비탈에서는 한 칸에 오르내리는 높이가 계단 한 단보다 크다
      if (Math.abs(this.nodes[n]!.y - y) <= (this.land ? 1 : PHYS.step)) return n;
    }
    return -1;
  }
  private cellOf(p: Vec3): [number, number] {
    return [Math.floor(p.x + this.hx), Math.floor(p.z + this.hz)];
  }

  neighbors(n: number): number[] {
    const known = this.adj[n];
    if (known) return known;
    const p = this.nodes[n]!;
    const [i, j] = this.cellOf(p);
    const out: number[] = [];
    for (const [di, dj] of DIRS) {
      const m = this.at(i + di, j + dj, p.y);
      if (m < 0) continue;
      // 대각선은 양옆이 모두 뚫려 있을 때만 (모서리 끼임 방지)
      if (di && dj && (this.at(i + di, j, p.y) < 0 || this.at(i, j + dj, p.y) < 0)) continue;
      out.push(m);
    }
    return (this.adj[n] = out);
  }

  /** 가장 가까운 도달 가능 노드 */
  nearest(p: Vec3): number {
    const [ci, cj] = this.cellOf(p);
    let best = -1;
    let bd = Infinity;
    // 바로 아래층보다 옆 칸의 같은 층이 가까울 수 있어, 다음 고리가 더 멀어질 때까지 본다
    for (let r = 0; r < 12 && r - 0.5 < bd; r++) {
      for (let j = cj - r; j <= cj + r; j++) {
        for (let i = ci - r; i <= ci + r; i++) {
          if (Math.max(Math.abs(i - ci), Math.abs(j - cj)) !== r) continue;
          if (i < 0 || j < 0 || i >= this.nx || j >= this.nz) continue;
          for (const n of this.cells[j * this.nx + i]!) {
            if (!this.reach[n]) continue;
            const q = this.nodes[n]!;
            const d = Math.hypot(q.x - p.x, q.z - p.z) + Math.abs(q.y - p.y) * 2;
            if (d < bd) {
              bd = d;
              best = n;
            }
          }
        }
      }
    }
    if (best >= 0) return best;
    // 둘레에 걸을 곳이 없으면 온 지도에서 찾는다. 아무 칸이나 돌려주면 갇힌 골에 서게 된다.
    this.nodes.forEach((q, n) => {
      const d = Math.hypot(q.x - p.x, q.z - p.z) + Math.abs(q.y - p.y) * 2;
      if (this.reach[n] && d < bd) [bd, best] = [d, n];
    });
    return Math.max(0, best);
  }

  /** 반경 안의 임의 도달 가능 노드 (없으면 가장 가까운 노드). 층이 여럿이면 p와 같은 층을 선호한다. */
  randomNear(p: Vec3, r: number, rng: Rng): number {
    for (let k = 0; k < 24; k++) {
      const a = rng() * Math.PI * 2;
      const d = Math.sqrt(rng()) * r;
      const i = Math.floor(p.x + Math.cos(a) * d + this.hx);
      const j = Math.floor(p.z + Math.sin(a) * d + this.hz);
      if (i < 0 || j < 0 || i >= this.nx || j >= this.nz) continue;
      const c = this.cells[j * this.nx + i]!.filter((n) => this.reach[n]);
      if (!c.length) continue;
      const gap = (n: number): number => Math.abs(this.nodes[n]!.y - p.y);
      return rng() < 0.8 ? c.reduce((a, b) => (gap(b) < gap(a) ? b : a)) : c[Math.floor(rng() * c.length)]!;
    }
    return this.nearest(p);
  }

  /** A* 경로를 직선 구간으로 줄인 경유점 목록. 못 가면 빈 배열. toll: 그 칸을 밟는 데 더 드는 값(0 이상)으로, 있으면 비싼 곳을 돌아간다. */
  path(from: number, to: number, toll?: (p: Vec3) => number): Vec3[] {
    if (from === to) return [this.nodes[to]!];
    const run = ++this.run;
    const goal = this.nodes[to]!;
    const h = (n: number): number => {
      const p = this.nodes[n]!;
      return Math.hypot(p.x - goal.x, p.z - goal.z);
    };
    const heap: [number, number][] = [[h(from), from]];
    this.g[from] = 0;
    this.parent[from] = -1;
    this.stamp[from] = run;
    while (heap.length) {
      const [f, n] = pop(heap);
      if (n === to) return this.simplify(to, toll ? 3 : 14);
      if (f > this.g[n]! + h(n) + 1e-3) continue;
      const p = this.nodes[n]!;
      for (const m of this.neighbors(n)) {
        const q = this.nodes[m]!;
        const g = this.g[n]! + Math.hypot(q.x - p.x, q.z - p.z) + (toll ? toll(q) : 0);
        if (this.stamp[m] === run && g >= this.g[m]! - 1e-5) continue;
        this.stamp[m] = run;
        this.g[m] = g;
        this.parent[m] = n;
        push(heap, [g + h(m), m]);
      }
    }
    return [];
  }

  /** far: 한 번에 건너뛸 칸. 돌아가는 길은 짧게 끊어 비싼 곳을 가로지르지 않게 한다. */
  private simplify(to: number, far: number): Vec3[] {
    const full: Vec3[] = [];
    for (let n = to; n >= 0; n = this.parent[n]!) full.push(this.nodes[n]!);
    full.reverse();
    const out: Vec3[] = [];
    let i = 0;
    while (i < full.length - 1) {
      let j = Math.min(full.length - 1, i + far);
      while (j > i + 1 && !this.lineClear(full[i]!, full[j]!)) j--;
      out.push(full[j]!);
      i = j;
    }
    return out;
  }

  /** 두 점 사이를 직선으로 걸어도 노드가 끊기지 않는지 */
  lineClear(a: Vec3, b: Vec3): boolean {
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    const steps = Math.ceil(len / 0.4);
    let y = a.y;
    let [pi, pj] = this.cellOf(a);
    for (let k = 1; k <= steps; k++) {
      const t = k / steps;
      const i = Math.floor(a.x + (b.x - a.x) * t + this.hx);
      const j = Math.floor(a.z + (b.z - a.z) * t + this.hz);
      const n = this.at(i, j, y);
      if (n < 0) return false;
      // 땅굴이 있는 참호에서는 벽 모서리를 비스듬히 스치는 지름길도 끊는다. 다른 전장의 길은 그대로 둔다.
      if (this.pits && i !== pi && j !== pj && (this.at(i, pj, y) < 0 || this.at(pi, j, y) < 0)) return false;
      [pi, pj] = [i, j];
      y = this.nodes[n]!.y;
    }
    return Math.abs(y - b.y) < 0.6;
  }
}

function push(h: [number, number][], v: [number, number]): void {
  let i = h.push(v) - 1;
  while (i > 0) {
    const p = (i - 1) >> 1;
    if (h[p]![0] <= h[i]![0]) break;
    [h[p], h[i]] = [h[i]!, h[p]!];
    i = p;
  }
}
function pop(h: [number, number][]): [number, number] {
  const top = h[0]!;
  const last = h.pop()!;
  if (h.length) {
    h[0] = last;
    let i = 0;
    for (;;) {
      const l = i * 2 + 1;
      let m = i;
      if (l < h.length && h[l]![0] < h[m]![0]) m = l;
      if (l + 1 < h.length && h[l + 1]![0] < h[m]![0]) m = l + 1;
      if (m === i) break;
      [h[m], h[i]] = [h[i]!, h[m]!];
      i = m;
    }
  }
  return top;
}
