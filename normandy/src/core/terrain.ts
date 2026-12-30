import { clamp } from './math';
import type { Solid } from './solids';

export type Ground = 'sand' | 'shingle' | 'grass' | 'dirt';
/** 1m 격자에 칠하는 땅 한 조각. to가 있으면 x0에서 x1까지 y → to로 기운다. 뒤에 칠한 것이 앞을 덮는다. */
export interface Patch {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  y: number;
  to?: number;
  ground: Ground;
}

/** 높낮이가 있는 땅. 같은 칠에서 충돌 입체와 화면 높이를 함께 얻는다. 아무것도 칠하지 않은 곳은 높이 0의 모래다. */
export class Terrain {
  private readonly nx: number;
  private readonly nz: number;
  private readonly owner: Int16Array;

  constructor(readonly hx: number, readonly hz: number, readonly patches: readonly Patch[]) {
    this.nx = hx * 2;
    this.nz = hz * 2;
    this.owner = new Int16Array(this.nx * this.nz).fill(-1);
    patches.forEach((p, k) => {
      for (let j = p.z0 + hz; j < p.z1 + hz; j++) for (let i = p.x0 + hx; i < p.x1 + hx; i++) this.owner[j * this.nx + i] = k;
    });
  }

  private static heightOf(p: Patch | undefined, x: number): number {
    if (!p) return 0;
    return p.to === undefined ? p.y : p.y + (p.to - p.y) * clamp((x - p.x0) / (p.x1 - p.x0), 0, 1);
  }
  /** 그 점이 놓인 칸의 땅 조각 (맵 밖이면 가장자리 칸) */
  patchAt(x: number, z: number): Patch | undefined {
    const i = clamp(Math.floor(x + this.hx), 0, this.nx - 1);
    const j = clamp(Math.floor(z + this.hz), 0, this.nz - 1);
    return this.patches[this.owner[j * this.nx + i]!];
  }
  heightAt(x: number, z: number): number {
    return Terrain.heightOf(this.patchAt(x, z), x);
  }

  /** 같은 조각이 이어진 칸을 큰 직사각형으로 묶어 입체로 만든다. 경사는 받침 상자와 쐐기 하나씩이다. */
  solids(): Solid[] {
    const out: Solid[] = [];
    const left = this.owner.slice();
    for (let j = 0; j < this.nz; j++) {
      for (let i = 0; i < this.nx; i++) {
        const k = left[j * this.nx + i]!;
        if (k < 0) continue;
        let w = 1;
        while (i + w < this.nx && left[j * this.nx + i + w] === k) w++;
        let h = 1;
        const same = (row: number): boolean => {
          for (let c = i; c < i + w; c++) if (left[row * this.nx + c] !== k) return false;
          return true;
        };
        while (j + h < this.nz && same(j + h)) h++;
        for (let r = j; r < j + h; r++) left.fill(-1, r * this.nx + i, r * this.nx + i + w);
        const p = this.patches[k]!;
        const box = { x0: i - this.hx, x1: i + w - this.hx, z0: j - this.hz, z1: j + h - this.hz };
        const [a, b] = [Terrain.heightOf(p, box.x0), Terrain.heightOf(p, box.x1)];
        const lo = Math.min(a, b);
        const mat = p.ground === 'sand' ? 'sand' : p.ground === 'shingle' ? 'concrete' : 'dirt';
        if (lo > 0) out.push({ ...box, y0: -1, y1: lo, mat });
        if (a !== b) out.push({ ...box, y0: lo, y1: Math.max(a, b), mat, ramp: b > a ? 'x+' : 'x-' });
      }
    }
    return out;
  }
}
