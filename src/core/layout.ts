import type { PointId } from './conquest';
import type { Bases } from './frontline';
import { mulberry32, noise2, type Vec3 } from './math';
import type { Mode } from './mode';
import type { PillboxDef } from './pillbox';
import type { Land, Material, Pit, RampDir, Solid } from './solids';

/**
 * 맵의 유일한 원본. 같은 데이터에서 충돌 입체와 렌더용 박스/실린더/소품을 함께 만든다.
 * x: 서(-, 아군) → 동(+, 적군), z: 북(-) → 남(+)
 */
export const HALF_X = 80;
export const HALF_Z = 56;

export interface VBox {
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
  c: number;
  rx?: number;
  ry?: number;
  rz?: number;
  glow?: boolean;
  /** 벽돌·블록을 쌓아 올린 벽 (표면 무늬용) */
  brick?: boolean;
}
export interface VCyl {
  x: number;
  y: number;
  z: number;
  r0: number;
  r1: number;
  h: number;
  c: number;
  seg: number;
  rx?: number;
  rz?: number;
  glow?: boolean;
}
export interface Prop {
  x: number;
  y: number;
  z: number;
  s: number;
  r: number;
  kind: number;
}
export type CoverKind = 'crate' | 'sandbag' | 'barrel';
/** 파괴 가능한 엄폐물. solid는 solids 배열에도 들어 있는 같은 객체다. (x,y,z)는 바닥 중심. */
export interface CoverDef {
  kind: CoverKind;
  solid: Solid;
  x: number;
  y: number;
  z: number;
  s: number;
  r: number;
  /** 모래주머니 벽을 이루는 낱개 자루 */
  bags: Prop[];
}
export interface Rect {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}
export interface PointDef extends Vec3 {
  id: PointId;
  name: string;
  r: number;
}
/** 해안 맵에만 있는 것 */
export interface Coast {
  /** 전선 단계별 양 팀 스폰 */
  spawns: readonly Bases[];
  wires: Rect[];
  pillboxes: PillboxDef[];
  /** 절벽 위처럼 높은 평지. 바닥 그림을 이 높이에도 깐다. */
  terraces: (Rect & { y: number })[];
}
export interface Layout {
  mode: Mode;
  points: readonly PointDef[];
  bases: Bases;
  coast: Coast | null;
  /** 땅보다 높은 평지. 바닥 그림을 이 높이에도 깐다. 그 사이의 틈이 참호가 된다. */
  terraces?: readonly (Rect & { y: number })[];
  /** 평평하지 않은 땅 (산악) */
  land?: Land;
  /** 땅보다 낮게 파낸 자리 (참호의 대피굴) */
  pits?: readonly Pit[];
  solids: Solid[];
  boxes: VBox[];
  cyls: VCyl[];
  trees: Prop[];
  rocks: Prop[];
  covers: CoverDef[];
  tufts: Prop[];
  /** 불빛 후광 위치 (kind: 0 가로등, 1 경고등) */
  lamps: Prop[];
  /** 연기 기둥 위치 (kind: 0 연기, 1 불+연기) */
  smokes: Prop[];
  flags: { x: number; y: number; z: number; team: 'ally' | 'enemy' }[];
}

export const POINT_DEFS = [
  { id: 'A', name: '컨테이너 야적장', x: -36, y: 0, z: -36, r: 9 },
  { id: 'B', name: '시계탑 광장', x: 0, y: 0.7, z: 0, r: 10 },
  { id: 'C', name: '철교', x: 36, y: 4, z: 36, r: 9 },
] as const;
export const BASES = { ally: { x: -70, y: 0, z: 0 }, enemy: { x: 70, y: 0, z: 0 } } as const;

export const ROADS: Rect[] = [
  { x0: -80, z0: -5, x1: 80, z1: 5 },
  { x0: -50, z0: 32, x1: 66, z1: 40 },
  { x0: -16, z0: -40, x1: 50, z1: -32 },
  { x0: -54, z0: 5, x1: -46, z1: 40 },
  { x0: 46, z0: -40, x1: 54, z1: -5 },
  { x0: -40, z0: -20, x1: -32, z1: -5 },
  { x0: 62, z0: 5, x1: 70, z1: 40 },
];
export const YARD: Rect = { x0: -57, z0: -55, x1: -15, z1: -20 };
export const STREAM: Rect = { x0: 30, z0: 16, x1: 42, z1: 60 };
export const PLAZA_R = 17;

export const CON = {
  teal: 0x1f8f8c, orange: 0xdd6a26, blue: 0x2d63b8, red: 0xb93a2d, yellow: 0xdca52a, green: 0x4e8f46,
  white: 0xd9d3c4, navy: 0x2a3d5e,
};
export const GLASS = 0x2a3b4d;
export const LIT = 0xffc46b;
export const STEEL = 0x4a4f58;
const WOOD = 0x9c6f42;

type Axis = 'x' | 'z';

export class Builder {
  readonly out: Layout = {
    mode: 'city', points: POINT_DEFS, bases: BASES, coast: null,
    solids: [], boxes: [], cyls: [], trees: [], rocks: [], covers: [], tufts: [], lamps: [], smokes: [], flags: [],
  };
  readonly rng = mulberry32(20260);

  /** 렌더 전용 박스 (y는 바닥 높이) */
  vis(x: number, y: number, z: number, w: number, h: number, d: number, c: number, extra: Partial<VBox> = {}): void {
    this.out.boxes.push({ x, y: y + h / 2, z, w, h, d, c, ...extra });
  }
  solid(x: number, y: number, z: number, w: number, h: number, d: number, mat: Material, ramp?: RampDir): Solid {
    const s: Solid = { x0: x - w / 2, y0: y, z0: z - d / 2, x1: x + w / 2, y1: y + h, z1: z + d / 2, mat, ...(ramp && { ramp }) };
    this.out.solids.push(s);
    return s;
  }
  block(x: number, y: number, z: number, w: number, h: number, d: number, c: number, mat: Material = 'concrete'): void {
    this.solid(x, y, z, w, h, d, mat);
    this.vis(x, y, z, w, h, d, c, mat === 'concrete' ? { brick: true } : {});
  }
  cyl(x: number, y: number, z: number, r0: number, r1: number, h: number, c: number, seg = 8, extra: Partial<VCyl> = {}): void {
    this.out.cyls.push({ x, y: y + h / 2, z, r0, r1, h, c, seg, ...extra });
  }
  /** 길이 방향(l)과 폭 방향(s)을 축에 맞춰 배치하는 렌더 박스 */
  ax(a: Axis, x: number, y: number, z: number, l: number, s: number, len: number, h: number, wid: number, c: number, extra: Partial<VBox> = {}): void {
    if (a === 'x') this.vis(x + l, y, z + s, len, h, wid, c, extra);
    else this.vis(x + s, y, z + l, wid, h, len, c, extra);
  }
  axSolid(a: Axis, x: number, y: number, z: number, l: number, s: number, len: number, h: number, wid: number, mat: Material): Solid {
    return a === 'x' ? this.solid(x + l, y, z + s, len, h, wid, mat) : this.solid(x + s, y, z + l, wid, h, len, mat);
  }

  container(x: number, z: number, level: number, a: Axis, c: number, len = 6, open = false, floor = 0): void {
    const H = 2.6;
    const W = 2.44;
    const y = floor + level * H;
    const dark = shade(c, 0.62);
    if (open) {
      for (const s of [-1, 1]) {
        this.axSolid(a, x, y, z, 0, s * (W / 2 - 0.06), len, H, 0.12, 'metal');
        this.ax(a, x, y, z, 0, s * (W / 2 - 0.06), len, H, 0.1, c);
      }
      this.axSolid(a, x, y + H - 0.12, z, 0, 0, len, 0.12, W, 'metal');
      this.ax(a, x, y + H - 0.12, z, 0, 0, len, 0.12, W, c);
      this.ax(a, x, y, z, 0, 0, len, 0.05, W - 0.2, 0x5b4630);
      // 활짝 열린 문짝
      for (const e of [-1, 1]) {
        for (const s of [-1, 1]) this.ax(a, x, y + 0.1, z, e * (len / 2 + 0.5), s * (W / 2 + 0.06), 1.1, H - 0.2, 0.08, dark);
      }
    } else {
      this.axSolid(a, x, y, z, 0, 0, len, H, W, 'metal');
      this.ax(a, x, y + 0.06, z, 0, 0, len - 0.12, H - 0.12, W - 0.14, c);
      for (const e of [-1, 1]) {
        // 문 봉, 손잡이
        for (const s of [-0.72, -0.3, 0.3, 0.72]) this.ax(a, x, y + 0.15, z, e * (len / 2 - 0.03), s, 0.08, H - 0.3, 0.06, dark);
        this.ax(a, x, y + 1.05, z, e * (len / 2), 0.5, 0.06, 0.08, 0.5, 0xcfcac0);
      }
    }
    // 골판 리브 + 프레임
    for (let l = -len / 2 + 0.4; l < len / 2 - 0.2; l += 0.42) {
      for (const s of [-1, 1]) this.ax(a, x, y + 0.2, z, l, s * (W / 2 - 0.02), 0.2, H - 0.4, 0.07, shade(c, 1.07));
    }
    for (const s of [-1, 1]) {
      for (const e of [-1, 1]) this.ax(a, x, y, z, e * (len / 2 - 0.08), s * (W / 2 - 0.05), 0.18, H, 0.16, dark);
      this.ax(a, x, y, z, 0, s * (W / 2 - 0.03), len, 0.17, 0.1, dark);
      this.ax(a, x, y + H - 0.17, z, 0, s * (W / 2 - 0.03), len, 0.17, 0.1, dark);
      // 옆면 라벨 띠
      this.ax(a, x, y + 1.72, z, -len / 2 + 1.25, s * (W / 2 + 0.02), 1.3, 0.4, 0.04, 0xe9e3d4);
      this.ax(a, x, y + 1.8, z, -len / 2 + 1.05, s * (W / 2 + 0.045), 0.62, 0.1, 0.02, dark);
      this.ax(a, x, y + 1.95, z, -len / 2 + 1.25, s * (W / 2 + 0.045), 1.0, 0.07, 0.02, dark);
    }
  }

  crate(x: number, z: number, s = 1, y = 0): void {
    this.out.covers.push({ kind: 'crate', solid: this.solid(x, y, z, s, s, s, 'wood'), x, y, z, s, r: 0, bags: [] });
  }

  /** 모래주머니 벽: 엄폐용 (가슴 높이) */
  sandbags(x: number, z: number, a: Axis, len: number, rows = 4, y = 0): void {
    const h = rows * 0.26;
    const solid = this.axSolid(a, x, y, z, 0, 0, len, h, 0.72, 'sand');
    const bags: Prop[] = [];
    for (let r = 0; r < rows; r++) {
      const n = Math.round(len / 0.62) - (r % 2);
      for (let i = 0; i < n; i++) {
        const l = (i - (n - 1) / 2) * 0.62;
        for (const s of r < rows - 1 ? [-0.17, 0.17] : [0]) {
          const j = (this.rng() - 0.5) * 0.06;
          bags.push({
            x: x + (a === 'x' ? l : s + j), y: y + 0.13 + r * 0.26, z: z + (a === 'x' ? s + j : l),
            s: 0.95 + this.rng() * 0.12, r: (a === 'x' ? 0 : Math.PI / 2) + (this.rng() - 0.5) * 0.25, kind: 0,
          });
        }
      }
    }
    this.out.covers.push({ kind: 'sandbag', solid, x, y, z, s: 1, r: 0, bags });
  }

  jersey(x: number, z: number, a: Axis, n = 1, y = 0): void {
    for (let i = 0; i < n; i++) {
      const l = (i - (n - 1) / 2) * 2.1;
      this.axSolid(a, x, y, z, l, 0, 2, 0.95, 0.5, 'concrete');
      this.ax(a, x, y, z, l, 0, 2, 0.3, 0.62, 0x9b958b);
      this.ax(a, x, y + 0.3, z, l, 0, 2, 0.65, 0.3, 0xb3ada2);
      for (const e of [-0.55, 0, 0.55]) this.ax(a, x, y + 0.55, z, l + e, 0, 0.3, 0.22, 0.32, i % 2 ? 0xd8d2c5 : 0xcf5a2b);
    }
  }

  /** 폭발하는 빨간 드럼통 */
  barrel(x: number, z: number, y = 0): void {
    this.out.covers.push({ kind: 'barrel', solid: this.solid(x, y, z, 0.6, 0.92, 0.6, 'metal'), x, y, z, s: 1, r: this.rng() * 6, bags: [] });
  }

  car(x: number, z: number, a: Axis, c: number, burnt = false, y = 0): void {
    const body = burnt ? 0x4a3f3a : c;
    const dk = shade(body, 0.7);
    this.axSolid(a, x, y, z, 0, 0, 4.2, 0.95, 1.85, 'metal');
    this.axSolid(a, x, y, z, -0.25, 0, 2.2, 1.5, 1.6, 'metal');
    this.ax(a, x, y + 0.32, z, 0, 0, 4.2, 0.5, 1.85, body);
    this.ax(a, x, y + 0.82, z, 1.3, 0, 1.45, 0.12, 1.7, shade(body, 1.1));
    this.ax(a, x, y + 0.82, z, -1.75, 0, 0.65, 0.14, 1.7, shade(body, 1.05));
    this.ax(a, x, y + 0.82, z, -0.3, 0, 2.2, 0.56, 1.58, burnt ? 0x1d1a19 : GLASS);
    this.ax(a, x, y + 1.38, z, -0.35, 0, 1.75, 0.12, 1.62, body);
    for (const l of [-1.4, 0.55, 0.85]) for (const s of [-1, 1]) this.ax(a, x, y + 0.8, z, l, s * 0.76, 0.12, 0.62, 0.1, body);
    this.ax(a, x, y + 0.22, z, 2.1, 0, 0.12, 0.22, 1.8, dk);
    this.ax(a, x, y + 0.22, z, -2.1, 0, 0.12, 0.22, 1.8, dk);
    if (!burnt) {
      for (const s of [-0.65, 0.65]) {
        this.ax(a, x, y + 0.52, z, 2.1, s, 0.06, 0.16, 0.36, 0xfff0c4, { glow: true });
        this.ax(a, x, y + 0.52, z, -2.1, s, 0.06, 0.14, 0.34, 0xd8321f, { glow: true });
      }
    }
    for (const l of [-1.35, 1.35]) {
      for (const s of [-0.86, 0.86]) {
        const [wx, wz] = a === 'x' ? [x + l, z + s] : [x + s, z + l];
        this.cyl(wx, y + 0.22, wz, 0.36, 0.36, 0.24, 0x1f1f22, 9, a === 'x' ? { rx: Math.PI / 2 } : { rz: Math.PI / 2 });
        this.cyl(wx, y + 0.22, wz, 0.17, 0.17, 0.27, 0x9a9a9a, 6, a === 'x' ? { rx: Math.PI / 2 } : { rz: Math.PI / 2 });
      }
    }
  }

  truck(x: number, z: number, a: Axis, c: number, cover: number, dir = 1): void {
    this.axSolid(a, x, 0, z, -0.9 * dir, 0, 4.6, 2.9, 2.3, 'metal');
    this.axSolid(a, x, 0, z, 2.4 * dir, 0, 1.9, 2.2, 2.2, 'metal');
    this.ax(a, x, 0.65, z, 0, 0, 6.6, 0.3, 2.1, 0x3a3c3e);
    this.ax(a, x, 0.95, z, -0.95 * dir, 0, 4.5, 0.6, 2.3, c);
    this.ax(a, x, 1.55, z, -0.95 * dir, 0, 4.4, 1.15, 2.2, cover);
    this.ax(a, x, 2.7, z, -0.95 * dir, 0, 4.4, 0.24, 1.7, shade(cover, 1.08));
    for (const l of [-2.7, -1.2, 0.4]) this.ax(a, x, 1.5, z, l * dir, 0, 0.12, 1.25, 2.28, shade(cover, 0.75));
    this.ax(a, x, 0.85, z, 2.4 * dir, 0, 1.8, 0.75, 2.15, c);
    this.ax(a, x, 1.6, z, 2.15 * dir, 0, 1.2, 0.65, 2.0, GLASS);
    this.ax(a, x, 2.2, z, 2.1 * dir, 0, 1.4, 0.14, 2.1, c);
    this.ax(a, x, 0.6, z, 3.35 * dir, 0, 0.16, 0.35, 2.2, 0x2b2d2f);
    for (const s of [-0.75, 0.75]) this.ax(a, x, 1.1, z, 3.32 * dir, s, 0.06, 0.22, 0.3, 0xfff0c4, { glow: true });
    for (const l of [-2.6, -1.4, 2.4]) {
      for (const s of [-1, 1]) {
        const [wx, wz] = a === 'x' ? [x + l * dir, z + s] : [x + s, z + l * dir];
        this.cyl(wx, 0.33, wz, 0.5, 0.5, 0.34, 0x1f1f22, 10, a === 'x' ? { rx: Math.PI / 2 } : { rz: Math.PI / 2 });
        this.cyl(wx, 0.33, wz, 0.2, 0.2, 0.38, 0x77756f, 6, a === 'x' ? { rx: Math.PI / 2 } : { rz: Math.PI / 2 });
      }
    }
  }

  tent(x: number, z: number, a: Axis, c: number): void {
    this.axSolid(a, x, 0, z, 0, 0, 6, 1.6, 4.2, 'wood');
    for (const s of [-1, 1]) {
      const tilt = s * 0.72;
      this.ax(a, x, 1.35, z, 0, s * 1.12, 6, 0.1, 3.1, c, a === 'x' ? { rx: tilt } : { rz: -tilt });
      this.ax(a, x, 0, z, 0, s * 2.15, 5.9, 0.7, 0.1, shade(c, 0.75));
    }
    this.ax(a, x, 0, z, -2.9, 0, 0.08, 1.6, 2.6, shade(c, 0.55));
    this.ax(a, x, 0, z, 2.9, 0, 0.08, 1.6, 2.6, shade(c, 0.55));
    this.ax(a, x, 2.28, z, 0, 0, 6.2, 0.12, 0.2, shade(c, 0.7));
  }

  lamp(x: number, z: number, dx: number, dz: number, y = 0): void {
    this.solid(x, y, z, 0.24, 5, 0.24, 'metal');
    this.vis(x, y, z, 0.42, 0.5, 0.42, 0x6b6760);
    this.vis(x, y, z, 0.14, 5.4, 0.14, STEEL);
    this.vis(x + dx * 0.7, y + 5.3, z + dz * 0.7, 0.12 + Math.abs(dx) * 1.5, 0.12, 0.12 + Math.abs(dz) * 1.5, STEEL);
    this.vis(x + dx * 1.4, y + 5.14, z + dz * 1.4, 0.55, 0.14, 0.55, 0xffdf9e, { glow: true });
    this.out.lamps.push({ x: x + dx * 1.4, y: y + 5.05, z: z + dz * 1.4, s: 2.6, r: 0, kind: 0 });
  }

  tree(x: number, z: number, s: number, kind: number, solid = true): void {
    if (solid) this.solid(x, 0, z, 0.5 * s, 3, 0.5 * s, 'wood');
    this.out.trees.push({ x, y: 0, z, s, r: this.rng() * 6.28, kind });
  }
  rock(x: number, z: number, s: number, solid = true): void {
    if (solid) this.solid(x, 0, z, s * 1.35, s * 0.85, s * 1.35, 'concrete');
    this.out.rocks.push({ x, y: s * 0.22, z, s, r: this.rng() * 6.28, kind: 0 });
  }

  /** a축을 따라 [from,to]를 잇는 벽. 개구부마다 턱·인방만 남긴다. */
  wall(a: Axis, fixed: number, from: number, to: number, y: number, h: number, c: number, open: Opening[], th = 0.3): void {
    const seg = (l0: number, l1: number, y0: number, y1: number): void => {
      if (l1 - l0 < 0.02 || y1 - y0 < 0.02) return;
      const m = (l0 + l1) / 2;
      if (a === 'x') this.block(m, y + y0, fixed, l1 - l0, y1 - y0, th, c);
      else this.block(fixed, y + y0, m, th, y1 - y0, l1 - l0, c);
    };
    let cur = from;
    for (const o of [...open].sort((p, q) => p.at - q.at)) {
      seg(cur, o.at - o.w / 2, 0, h);
      seg(o.at - o.w / 2, o.at + o.w / 2, 0, o.y0);
      seg(o.at - o.w / 2, o.at + o.w / 2, o.y1, h);
      cur = o.at + o.w / 2;
    }
    seg(cur, to, 0, h);
  }

  /** 진입 가능한 2층 건물: 문·창문 개구부, 계단, 2층 바닥, 옥상 난간 */
  house(x: number, z: number, w: number, d: number, c: number, trim: number, doors: Side[], stair: 'n' | 's'): void {
    const F = 3.2;
    const t = 0.3;
    const [x0, x1, z0, z1] = [x - w / 2, x + w / 2, z - d / 2, z + d / 2];
    const base = shade(c, 0.72);
    for (let f = 0; f < 2; f++) {
      const y = f * F;
      for (const side of ['n', 's', 'w', 'e'] as const) {
        const horiz = side === 'n' || side === 's';
        const [from, to] = horiz ? [x0, x1] : [z0 + t, z1 - t];
        const mid = (from + to) / 2;
        const fixed = side === 'n' ? z0 + t / 2 : side === 's' ? z1 - t / 2 : side === 'w' ? x0 + t / 2 : x1 - t / 2;
        const out = side === 'n' || side === 'w' ? -1 : 1;
        const door = f === 0 && doors.includes(side);
        const open: Opening[] = [];
        const off = horiz ? w * 0.3 : d * 0.28;
        if (door) open.push({ at: mid, w: 2, y0: 0, y1: 2.4 });
        else open.push({ at: mid, w: 1.5, y0: 1.05, y1: 2.3 });
        for (const s of [-1, 1]) open.push({ at: mid + s * off, w: 1.4, y0: 1.05, y1: 2.3 });
        this.wall(horiz ? 'x' : 'z', fixed, from, to, y, F, c, open);
        for (const o of open) this.frame(horiz ? 'x' : 'z', fixed + out * (t / 2), out, o, y, trim, f === 1);
        // 하단 굽도리
        if (f === 0) {
          const face = fixed + out * (t / 2 + 0.03);
          const parts = door ? [[from, mid - 1.15], [mid + 1.15, to]] : [[from, to]];
          for (const [a, b] of parts as [number, number][]) {
            if (horiz) this.vis((a + b) / 2, 0, face, b - a, 0.5, 0.08, base);
            else this.vis(face, 0, (a + b) / 2, 0.08, 0.5, b - a, base);
          }
        }
      }
    }
    // 층 띠, 모서리 기둥
    for (const y of [F - 0.14, F * 2 - 0.1]) {
      this.vis(x, y, z0 - 0.02, w + 0.24, 0.24, 0.12, trim);
      this.vis(x, y, z1 + 0.02, w + 0.24, 0.24, 0.12, trim);
      this.vis(x0 - 0.02, y, z, 0.12, 0.24, d + 0.24, trim);
      this.vis(x1 + 0.02, y, z, 0.12, 0.24, d + 0.24, trim);
    }
    // 계단 (경사 충돌체 + 보이는 디딤판). 계단 구멍만 남기고 2층 바닥을 깐다.
    const L = 7;
    const sw = 1.7;
    const sx0 = x0 + 1.2;
    const sz = stair === 's' ? z1 - t - sw / 2 : z0 + t + sw / 2;
    this.solid(sx0 + L / 2, 0, sz, L, F, sw, 'wood', 'x+');
    for (let i = 0; i < 16; i++) {
      const h = (F / 16) * (i + 1);
      this.vis(sx0 + (L / 16) * (i + 0.5), Math.max(0, h - 0.34), sz, L / 16 + 0.01, Math.min(h, 0.34), sw, i % 2 ? 0x8a6540 : 0x7d5a38);
    }
    const fy = F - 0.22;
    const inner = d - t * 2;
    const main = inner - sw;
    this.block(x, fy, stair === 's' ? z0 + t + main / 2 : z1 - t - main / 2, w - t * 2, 0.22, main, 0x8f7350, 'wood');
    this.block((x0 + t + sx0) / 2, fy, sz, sx0 - x0 - t, 0.22, sw, 0x8f7350, 'wood');
    this.block((sx0 + L + x1 - t) / 2, fy, sz, x1 - t - sx0 - L, 0.22, sw, 0x8f7350, 'wood');
    // 난간
    const rz = stair === 's' ? sz - sw / 2 - 0.05 : sz + sw / 2 + 0.05;
    this.block(sx0 + 2.6, F, rz, 5.2, 0.95, 0.08, 0x6d4f31, 'wood');
    this.vis(x, 0.01, z, w - t * 2, 0.03, d - t * 2, 0x7c6a55);
    // 지붕, 난간벽, 옥상 설비
    this.block(x, F * 2, z, w, 0.25, d, shade(c, 0.8));
    for (const s of [-1, 1]) {
      this.vis(x, F * 2 + 0.25, z + s * (d / 2 - 0.12), w, 0.55, 0.24, c);
      this.vis(x + s * (w / 2 - 0.12), F * 2 + 0.25, z, 0.24, 0.55, d, c);
    }
    this.roofClutter(x, F * 2 + 0.25, z, w, d);
    // 실내 소품
    this.crate(x1 - 1.1, stair === 's' ? z0 + 1.2 : z1 - 1.2, 1.05);
    this.crate(x0 + 1.1, stair === 's' ? z0 + 1.2 : z1 - 1.2, 0.95, F);
    this.vis(x, 2.74, z, 0.5, 0.1, 0.5, LIT, { glow: true });
    this.vis(x, F * 2 - 0.12, z, 0.5, 0.1, 0.5, LIT, { glow: true });
  }

  private frame(a: Axis, face: number, out: number, o: Opening, y: number, trim: number, shutters: boolean): void {
    const f = face + out * 0.04;
    const put = (l: number, yy: number, len: number, h: number, th: number, c: number): void => {
      if (a === 'x') this.vis(l, y + yy, f, len, h, th, c);
      else this.vis(f, y + yy, l, th, h, len, c);
    };
    put(o.at, o.y1, o.w + 0.34, 0.16, 0.16, trim);
    for (const s of [-1, 1]) put(o.at + s * (o.w / 2 + 0.08), o.y0, 0.16, o.y1 - o.y0, 0.14, trim);
    if (o.y0 > 0) {
      put(o.at, o.y0 - 0.14, o.w + 0.4, 0.14, 0.24, trim);
      if (shutters) for (const s of [-1, 1]) put(o.at + s * (o.w / 2 + 0.42), o.y0, 0.48, o.y1 - o.y0, 0.09, shade(trim, 0.7));
    }
  }

  private roofClutter(x: number, y: number, z: number, w: number, d: number): void {
    const px = x + w * 0.22;
    const pz = z - d * 0.2;
    this.vis(px, y, pz, 1.5, 0.9, 1.1, 0xb9b4a8);
    this.vis(px, y + 0.2, pz + 0.57, 1.1, 0.5, 0.05, 0x55585c);
    this.cyl(x - w * 0.25, y + 0.5, z + d * 0.18, 0.8, 0.8, 1.5, 0x5c7d88, 10);
    this.cyl(x - w * 0.25, y + 2, z + d * 0.18, 0, 0.85, 0.4, 0x4b6671, 10);
    for (const s of [-0.5, 0.5]) for (const q of [-0.5, 0.5]) this.vis(x - w * 0.25 + s, y, z + d * 0.18 + q, 0.1, 0.6, 0.1, STEEL);
    this.vis(x + w * 0.4, y, z + d * 0.38, 0.07, 3.2, 0.07, STEEL);
    for (const h of [1.8, 2.3, 2.8]) this.vis(x + w * 0.4, y + h, z + d * 0.38, 1.1 - h * 0.2, 0.05, 0.05, STEEL);
  }

  /** 진입 불가 배경 건물: 창문 격자, 일부는 불 켜짐 */
  tower(x: number, z: number, w: number, d: number, floors: number, c: number, trim: number, roof: 'flat' | 'gable' = 'flat'): void {
    const F = 3.1;
    const h = floors * F + 0.4;
    this.block(x, 0, z, w, h, d, c);
    this.vis(x, 0, z, w + 0.16, 0.6, d + 0.16, shade(c, 0.68));
    for (let f = 1; f < floors; f++) this.vis(x, f * F + 0.2, z, w + 0.14, 0.18, d + 0.14, trim);
    const face = (a: Axis, out: number): void => {
      const len = a === 'x' ? w : d;
      const n = Math.floor((len - 1) / 2.4);
      const fixed = a === 'x' ? z + (out * d) / 2 : x + (out * w) / 2;
      for (let f = 0; f < floors; f++) {
        for (let i = 0; i < n; i++) {
          const l = (i - (n - 1) / 2) * 2.4 + (a === 'x' ? x : z);
          const y = f * F;
          const isDoor = f === 0 && i === Math.floor(n / 2);
          const o: Opening = isDoor ? { at: l, w: 1.3, y0: 0, y1: 2.3 } : { at: l, w: 1.25, y0: 1.05, y1: 2.45 };
          const lit = !isDoor && this.rng() < 0.3;
          const col = isDoor ? 0x5b3b26 : lit ? LIT : GLASS;
          const gh = o.y1 - o.y0;
          if (a === 'x') this.vis(l, y + o.y0, fixed + out * 0.01, o.w, gh, 0.05, col, { glow: lit });
          else this.vis(fixed + out * 0.01, y + o.y0, l, 0.05, gh, o.w, col, { glow: lit });
          if (!isDoor) {
            if (a === 'x') this.vis(l, y + o.y0, fixed + out * 0.03, 0.07, gh, 0.06, trim);
            else this.vis(fixed + out * 0.03, y + o.y0, l, 0.06, gh, 0.07, trim);
          }
          this.frame(a, fixed, out, o, y, trim, f > 0);
        }
      }
    };
    face('x', -1);
    face('x', 1);
    face('z', -1);
    face('z', 1);
    if (roof === 'gable') {
      const tilt = 0.55;
      const half = d / 2 + 0.5;
      const slope = half / Math.cos(tilt);
      const rise = Math.tan(tilt) * half;
      for (const s of [-1, 1]) {
        this.out.boxes.push({ x, y: h + rise / 2, z: z + (s * half) / 2, w: w + 0.8, h: 0.24, d: slope, c: 0xa8492f, rx: s * tilt });
      }
      for (let k = 0; k < 6; k++) {
        const u = (k + 0.5) / 6;
        this.vis(x, h + rise * u - rise / 12, z, w - 0.1, rise / 6 + 0.02, d * (1 - u), c);
      }
      this.vis(x + w * 0.28, h + 0.4, z + d * 0.18, 0.9, rise + 0.9, 0.9, 0x8c5b45);
    } else {
      for (const s of [-1, 1]) {
        this.vis(x, h, z + s * (d / 2 - 0.12), w + 0.1, 0.6, 0.3, trim);
        this.vis(x + s * (w / 2 - 0.12), h, z, 0.3, 0.6, d + 0.1, trim);
      }
      this.roofClutter(x, h, z, w, d);
    }
  }

  /** 반파된 건물: 들쭉날쭉한 벽 조각과 잔해 */
  ruin(x: number, z: number, w: number, d: number, c: number): void {
    const side = (a: Axis, fixed: number, from: number, to: number, gapAt: number): void => {
      const step = 1.5;
      for (let l = from; l < to - 0.1; l += step) {
        const m = l + step / 2;
        if (Math.abs(m - gapAt) < 1.6) continue;
        const h = 1.1 + noise2(m * 0.7 + fixed, fixed * 1.3) * 5.2;
        if (a === 'x') this.block(m, 0, fixed, step, h, 0.35, c);
        else this.block(fixed, 0, m, 0.35, h, step, c);
        const bx = a === 'x' ? m + 0.2 : fixed;
        const bz = a === 'x' ? fixed : m + 0.2;
        this.vis(bx, h - 0.05, bz, 0.5, 0.35, 0.34, shade(0xa4573f, 0.8 + this.rng() * 0.3), { ry: this.rng() * 0.4 });
      }
    };
    side('x', z - d / 2, x - w / 2, x + w / 2, x - 2);
    side('x', z + d / 2, x - w / 2, x + w / 2, x + 3);
    side('z', x - w / 2, z - d / 2, z + d / 2, z + 2);
    side('z', x + w / 2, z - d / 2, z + d / 2, z - 2);
    for (let i = 0; i < 46; i++) {
      const s = 0.2 + this.rng() * 0.6;
      const rx = x + (this.rng() - 0.5) * w * 1.15;
      const rz = z + (this.rng() - 0.5) * d * 1.15;
      this.vis(rx, -0.05, rz, s * 1.5, s * 0.6, s, this.rng() < 0.5 ? shade(c, 0.85) : 0xa4573f, {
        ry: this.rng() * 3, rx: (this.rng() - 0.5) * 0.6, rz: (this.rng() - 0.5) * 0.6,
      });
    }
    this.vis(x - 1, 2.6, z + 1, w * 0.7, 0.28, 0.4, 0x6d4f31, { rz: 0.34, ry: 0.5 });
    this.vis(x + 2, 1.8, z - 1.5, 0.35, 0.28, d * 0.6, 0x6d4f31, { rx: 0.4 });
    this.block(x + 1.5, 0, z + 1.2, 2.4, 0.95, 0.8, shade(c, 0.9));
  }
}
type Side = 'n' | 's' | 'w' | 'e';
export interface Opening {
  at: number;
  w: number;
  y0: number;
  y1: number;
}

export function shade(c: number, k: number): number {
  const f = (v: number): number => Math.min(255, Math.round(v * k));
  return (f((c >> 16) & 255) << 16) | (f((c >> 8) & 255) << 8) | f(c & 255);
}

export function onRoad(x: number, z: number, m = 0): boolean {
  if (Math.hypot(x, z) < PLAZA_R + m) return true;
  return [...ROADS, YARD, STREAM].some((r) => x > r.x0 - m && x < r.x1 + m && z > r.z0 - m && z < r.z1 + m);
}
/** 0=모래 .. 1=풀. 바닥 페인팅과 식생이 같은 함수를 쓴다. */
export const grassiness = (x: number, z: number): number =>
  noise2(x * 0.055 + 40, z * 0.055 + 9) * 0.65 + noise2(x * 0.19, z * 0.19 + 77) * 0.35;

function yardA(b: Builder): void {
  const c = CON;
  b.container(-49, -51.5, 0, 'x', c.teal, 12);
  b.container(-49, -51.5, 1, 'x', c.orange, 12);
  b.container(-35.5, -52, 0, 'x', c.red, 12);
  b.container(-37, -52, 1, 'x', c.blue, 12);
  b.container(-38, -52, 2, 'x', c.yellow, 6);
  b.container(-22, -51.5, 0, 'x', c.yellow, 12);
  b.container(-20, -51.5, 1, 'x', c.green, 6);
  b.container(-54.5, -41, 0, 'z', c.blue, 12);
  b.container(-54.5, -40, 1, 'z', c.white, 6);
  b.container(-51.5, -44, 0, 'z', c.green, 6);
  b.container(-45.5, -45, 0, 'x', c.orange, 6);
  b.container(-45.5, -45, 1, 'x', c.yellow, 6);
  b.container(-26.5, -45.5, 0, 'x', c.teal, 12);
  b.container(-24, -45.5, 1, 'x', c.red, 6);
  b.container(-18, -41, 0, 'z', c.green, 12);
  b.container(-18, -43, 1, 'z', c.blue, 6);
  b.container(-45.2, -35.5, 0, 'z', c.red, 6);
  b.container(-27.5, -33.5, 0, 'z', c.blue, 6, true);
  b.container(-52.5, -29, 0, 'x', c.yellow, 6);
  b.container(-46, -23.6, 0, 'x', c.teal, 12, true);
  b.container(-46, -23.6, 1, 'x', c.orange, 6);
  b.container(-27, -24, 0, 'x', c.orange, 6);
  b.container(-27, -24, 1, 'x', c.white, 6);
  b.container(-18.2, -27, 0, 'z', c.red, 12);
  b.container(-18.2, -25, 1, 'z', c.teal, 6);
  b.crate(-39.5, -40.5, 1.2);
  b.crate(-38.2, -40.8, 1);
  b.crate(-39.4, -40.5, 0.9, 1.2);
  b.crate(-32, -39.6, 1.15);
  b.crate(-43.6, -31.8, 1.1);
  b.sandbags(-36, -29.6, 'x', 4.4);
  b.sandbags(-40.2, -34.5, 'z', 3.2);
  b.sandbags(-31, -33.8, 'z', 3);
  for (const [x, z] of [[-33, -41.8], [-33.7, -42.3], [-42.8, -41.6], [-23.6, -29.5], [-24.3, -29.1], [-49.6, -33]] as const) b.barrel(x, z);

  // 랜드마크: 갠트리 크레인
  const Y = 0xe9a11f;
  const legs = [[-50, -48.6], [-50, -26.5], [-22.5, -48.4], [-22.5, -26.5]] as const;
  for (const [x, z] of legs) {
    b.block(x, 0, z, 0.9, 13, 0.9, Y, 'metal');
    b.vis(x, 0, z, 1.5, 0.7, 1.5, 0x3c3f45);
    b.vis(x, 6, z, 1.0, 0.5, 1.0, 0x2b2b2e);
  }
  for (const x of [-50, -22.5]) {
    b.vis(x, 11.8, -37.5, 0.8, 1, 23, Y);
    b.vis(x, 4.6, -37.5, 0.35, 0.35, 22, shade(Y, 0.8));
  }
  for (const z of [-39.2, -35.8]) {
    b.vis(-36.2, 13, z, 38, 1.3, 0.7, Y);
    for (let x = -54; x < -18; x += 3) b.vis(x, 13.2, z, 1.2, 0.5, 0.74, 0x2b2b2e, { rz: 0.5 });
  }
  b.vis(-30, 12.4, -37.5, 3, 2.3, 4.6, 0xc94f27);
  b.vis(-30, 10.6, -37.5, 1.8, 1.9, 1.8, GLASS);
  b.vis(-30, 10.4, -37.5, 2, 0.25, 2, Y);
  for (const s of [-1.6, 1.6]) for (const q of [-0.8, 0.8]) b.vis(-41 + s, 9.1, -37.5 + q, 0.07, 4, 0.07, 0x222222);
  b.vis(-41, 12.7, -37.5, 4, 0.8, 4.2, 0x3c3f45);
  hungContainer(b, -41, 6.5, -37.5, c.red);
  for (const x of [-54.6, -17.8]) {
    b.vis(x, 14.3, -37.5, 0.4, 0.4, 0.4, 0xff3b26, { glow: true });
    b.out.lamps.push({ x, y: 14.6, z: -37.5, s: 3, r: 0, kind: 1 });
  }
  b.lamp(-30, -21.6, 0, -1);
  b.lamp(-42.5, -47.5, 0, 1);
}

function hungContainer(b: Builder, x: number, y: number, z: number, c: number): void {
  b.solid(x, y, z, 6, 2.6, 2.44, 'metal');
  b.vis(x, y, z, 6, 2.6, 2.3, c);
  for (let l = -2.7; l < 2.8; l += 0.45) for (const s of [-1, 1]) b.vis(x + l, y + 0.2, z + s * 1.18, 0.2, 2.2, 0.08, shade(c, 1.1));
  for (const s of [-1, 1]) for (const yy of [0, 2.43]) b.vis(x, y + yy, z + s * 1.18, 6.05, 0.17, 0.12, shade(c, 0.6));
}

function plazaB(b: Builder): void {
  // 기단 (계단식, 걸어 올라갈 수 있음)
  b.block(0, 0, 0, 7, 0.35, 7, 0xc7b697);
  b.block(0, 0.35, 0, 4.6, 0.35, 4.6, 0xd6c7a8);
  // 화단
  for (const [x, z] of [[-9, -9], [9, 9], [-9, 9], [9, -9]] as const) {
    b.block(x, 0, z, 3.2, 0.85, 3.2, 0xb7a78c);
    b.vis(x, 0.85, z, 2.8, 0.06, 2.8, 0x5f4a30);
    b.out.trees.push({ x, y: 0.7, z, s: 0.95, r: x, kind: 1 });
    b.solid(x, 0.85, z, 0.5, 3, 0.5, 'wood');
  }
  for (const [x, z, a] of [[-6.8, 0, 'z'], [6.8, 0, 'z']] as const) b.sandbags(x, z, a, 3.8);
  for (const [x, z, a] of [[0, -8.4, 'x'], [0, 8.4, 'x']] as const) b.sandbags(x, z, a, 4.6);
  for (const [x, z] of [[-13, -4.6], [13, 4.6]] as const) {
    b.block(x, 0, z, 2.2, 0.45, 0.6, WOOD, 'wood');
    b.vis(x, 0.45, z + 0.25, 2.2, 0.5, 0.1, WOOD);
  }
  for (const [x, z, dx, dz] of [[-12.5, -12.2, 1, 0], [12.5, 12.2, -1, 0], [-12.5, 12.2, 1, 0], [12.5, -10, -1, 0]] as const) b.lamp(x, z, dx, dz);

  b.house(-20, -14.4, 14, 11, 0xc9905c, 0xefe0c2, ['s', 'e'], 'n');
  b.house(20, 14.4, 14, 11, 0x7fa0a8, 0xe9e2d0, ['n', 'w'], 's');

  // 랜드마크: 시계탑 청사
  b.tower(20.5, -18, 14, 12, 2, 0xc2694a, 0xead9b8);
  b.block(15.8, 6.6, -14.6, 5, 11, 5, 0xc2694a);
  b.vis(15.8, 8.6, -14.6, 5.3, 0.3, 5.3, 0xead9b8);
  b.vis(15.8, 13, -14.6, 5.4, 0.35, 5.4, 0xead9b8);
  b.vis(15.8, 17.4, -14.6, 5.8, 0.45, 5.8, 0xead9b8);
  b.cyl(15.8, 17.85, -14.6, 0.05, 4, 4.4, 0x3d6b73, 4);
  b.cyl(15.8, 22.1, -14.6, 0.07, 0.07, 1.6, 0xd9b25a, 5);
  for (const [dx, dz] of [[0, 1], [0, -1], [1, 0], [-1, 0]] as const) {
    const rot = dz ? { rx: Math.PI / 2 } : { rz: Math.PI / 2 };
    const [fx, fz] = [15.8 + dx * 2.52, -14.6 + dz * 2.52];
    b.cyl(fx, 15.25 - 0.06, fz, 1.75, 1.75, 0.12, 0x3b2f2a, 14, rot);
    b.cyl(fx + dx * 0.06, 15.25 - 0.06, fz + dz * 0.06, 1.5, 1.5, 0.12, 0xffdf9c, 14, { ...rot, glow: true });
    const o = 0.15;
    b.vis(fx + dx * o, 15.2, fz + dz * o, dz ? 0.13 : 0.05, 1.15, dx ? 0.13 : 0.05, 0x2a2220);
    b.vis(fx + dx * o + (dz ? 0.35 : 0), 15.18, fz + dz * o + (dx ? 0.35 : 0), dz ? 0.8 : 0.05, 0.13, dx ? 0.8 : 0.05, 0x2a2220);
    for (const s of [-1, 1]) b.vis(15.8 + dx * 2.5 + (dz ? s * 1.4 : 0), 9.4, -14.6 + dz * 2.5 + (dx ? s * 1.4 : 0), dz ? 0.9 : 0.1, 2.6, dx ? 0.9 : 0.1, LIT, { glow: true });
  }
  b.ruin(-20, 16, 13, 11, 0xb9a98d);
}

function bridgeC(b: Builder): void {
  const R = 0xc8472c;
  const D = 0x8f8a80;
  // 상판과 진입 경사로
  b.block(36, 3.4, 36, 24, 0.6, 8, D);
  b.solid(17, 0, 36, 14, 4, 8, 'concrete', 'x+');
  b.solid(55, 0, 36, 14, 4, 8, 'concrete', 'x-');
  const tilt = Math.atan2(4, 14);
  const len = Math.hypot(4, 14);
  for (const s of [-1, 1]) {
    const x = 36 + s * 19;
    b.vis(x - Math.sin(tilt) * -s * 0.15, 1.86 - 0.15, 36, len, 0.3, 8, 0x8a857d, { rz: -s * tilt });
    for (let i = 0; i < 7; i++) {
      const h = (4 * (i + 0.5)) / 7;
      for (const q of [-3.96, 3.96]) b.vis(36 + s * (26 - 2 * i - 1), 0, 36 + q, 2, h - 0.2, 0.2, 0xa1988a);
    }
    for (const q of [-3.85, 3.85]) {
      b.vis(x, 2.35, 36 + q, len, 0.14, 0.14, R, { rz: -s * tilt });
      for (let i = 0; i < 6; i++) b.vis(36 + s * (25 - 2.4 * i), (4 * (1 + 2.4 * i)) / 14, 36 + q, 0.12, 0.95, 0.12, R);
    }
  }
  // 난간 + 트러스 아치
  for (const q of [-3.85, 3.85]) {
    b.solid(36, 4, 36 + q, 24, 0.95, 0.18, 'metal');
    b.vis(36, 4, 36 + q, 24, 0.3, 0.25, 0x9a9186);
    b.vis(36, 4.85, 36 + q, 24, 0.12, 0.16, R);
    const arch = (u: number): number => 4 + 6.6 * (1 - u * u);
    const n = 12;
    for (let i = 0; i < n; i++) {
      const u0 = (i / n) * 2 - 1;
      const u1 = ((i + 1) / n) * 2 - 1;
      const [xa, ya, xb, yb] = [36 + u0 * 12, arch(u0), 36 + u1 * 12, arch(u1)];
      b.vis((xa + xb) / 2, (ya + yb) / 2 - 0.27, 36 + q, Math.hypot(xb - xa, yb - ya) + 0.15, 0.55, 0.5, R, { rz: Math.atan2(yb - ya, xb - xa) });
      if (i > 0) {
        b.vis(xa, 4, 36 + q, 0.2, ya - 4, 0.2, shade(R, 0.85));
        const nx = 36 + u1 * 12;
        if (i < n - 1) {
          const ny = arch(u1);
          const up = i < n / 2;
          const [y0, y1] = up ? [4.9, ny] : [ya, 4.9];
          b.vis((xa + nx) / 2, (y0 + y1) / 2 - 0.05, 36 + q, Math.hypot(nx - xa, y1 - y0), 0.1, 0.1, shade(R, 0.7), { rz: Math.atan2(y1 - y0, nx - xa) });
        }
      }
    }
  }
  for (const u of [-0.45, -0.15, 0.15, 0.45]) b.vis(36 + u * 12, 4 + 6.6 * (1 - u * u) - 0.2, 36, 0.35, 0.35, 7.7, R);
  for (const x of [26.2, 45.8]) {
    b.block(x, 0, 36, 1.3, 3.4, 6.6, 0x9d9588);
    b.vis(x, 0, 36, 1.9, 0.6, 7.2, 0x8a8276);
  }
  for (const z of [33.4, 36, 38.6]) b.vis(36, 3.05, z, 24, 0.4, 0.35, shade(R, 0.75));
  // 상판 위 엄폐물: 멈춘 버스, 바리케이드
  const bus = 0xe0b033;
  b.solid(30.4, 4, 34.1, 7.6, 2.7, 2.3, 'metal');
  b.vis(30.4, 4.35, 34.1, 7.6, 1.0, 2.3, bus);
  b.vis(30.4, 5.35, 34.1, 7.4, 0.8, 2.2, GLASS);
  b.vis(30.4, 6.15, 34.1, 7.6, 0.5, 2.3, bus);
  b.vis(30.4, 4.7, 34.1, 7.62, 0.12, 2.34, 0x33302b);
  for (let l = -3.7; l <= 3.8; l += 1.48) b.vis(30.4 + l, 5.3, 34.1, 0.16, 0.9, 2.32, bus);
  for (const l of [-2.4, 2.4]) for (const s of [-1.05, 1.05]) b.cyl(30.4 + l, 4.25, 34.1 + s, 0.45, 0.45, 0.3, 0x1f1f22, 10, { rx: Math.PI / 2 });
  b.sandbags(38.8, 38.2, 'z', 2.4, 4, 4);
  b.sandbags(40.5, 33.6, 'z', 2.4, 4, 4);
  b.jersey(45, 37.6, 'z', 1, 4);
  b.jersey(27.2, 38.4, 'z', 1, 4);
  b.crate(43.4, 33.2, 1, 4);
  for (const [x, z] of [[33.2, 39.3], [41.9, 39.2], [42.6, 39]] as const) b.barrel(x, z, 4);
  // 배수로 입구와 강변 바위
  b.block(36, 0, 15.4, 14, 2.6, 1.2, 0x9d9588);
  b.vis(36, 0, 16.05, 5, 2, 0.12, 0x1c1f24);
  for (let i = -2; i <= 2; i++) b.vis(36 + i, 0, 16.15, 0.12, 2, 0.1, STEEL);
  for (const [x, z, s] of [[30.4, 21, 1.1], [41.6, 24, 1.3], [29.8, 29, 0.9], [42.4, 44, 1.2], [30, 46, 1.4], [41.4, 51, 1], [31, 53, 0.8], [36.5, 25.5, 0.8], [34.5, 47.5, 0.9]] as const) b.rock(x, z, s);
  b.lamp(11.4, 41, 1, 0);
  b.lamp(60.6, 31, -1, 0);
}

function base(b: Builder, s: -1 | 1): void {
  const ally = s < 0;
  const main = ally ? 0x3f6f9e : 0x9e4436;
  const cloth = ally ? 0x4b83b8 : 0xb5523c;
  const x = 70 * s;
  b.tent(x + 3 * s, -14, 'z', cloth);
  b.tent(x - 3.5 * s, -14, 'z', cloth);
  b.tent(x + 3 * s, 14, 'z', cloth);
  b.truck(x - 3 * s, 11, 'x', main, shade(main, 0.8), -s);
  b.container(x + 5.6 * s, 0, 0, 'z', ally ? CON.navy : CON.red, 6);
  b.sandbags(x - 10 * s, -7, 'z', 4.4);
  b.sandbags(x - 10 * s, 7, 'z', 4.4);
  b.jersey(x - 12.5 * s, 0, 'z', 2);
  b.crate(x + 1 * s, 7.4, 1.1);
  b.crate(x + 2.1 * s, 7.1, 0.9);
  b.barrel(x - 0.5 * s, -8.2);
  b.barrel(x + 0.3 * s, -8.7);
  for (const z of [-9.4, 9.4]) {
    b.cyl(x - 9 * s, 0, z, 0.06, 0.08, 7, 0xcfcac0, 6);
    b.out.flags.push({ x: x - 9 * s, y: 6.8, z, team: ally ? 'ally' : 'enemy' });
  }
  b.lamp(x - 6 * s, -5.8, 0, 1);
  b.lamp(x - 6 * s, 5.8, 0, -1);
}

export function buildLayout(): Layout {
  const b = new Builder();

  // 맵 경계: 콘크리트 벽 + 그 위 보이지 않는 벽
  for (const s of [-1, 1]) {
    b.solid(0, 0, s * (HALF_Z - 0.3), HALF_X * 2, 40, 0.6, 'concrete');
    b.solid(s * (HALF_X - 0.3), 0, 0, 0.6, 40, HALF_Z * 2, 'concrete');
    for (let x = -HALF_X + 2; x < HALF_X; x += 4) {
      if (s > 0 && x > STREAM.x0 && x < STREAM.x1) b.vis(x, 1.1, s * (HALF_Z - 0.3), 3.9, 0.25, 0.3, STEEL);
      else b.vis(x, 0, s * (HALF_Z - 0.3), 3.94, 2.5, 0.4, 0xa39b8e);
      b.vis(x - 2, 0, s * (HALF_Z - 0.3), 0.36, 2.9, 0.56, 0x857d72);
      b.vis(x, 2.75, s * (HALF_Z - 0.3), 4, 0.05, 0.05, STEEL);
    }
    for (let z = -HALF_Z + 2; z < HALF_Z; z += 4) {
      b.vis(s * (HALF_X - 0.3), 0, z, 0.4, 2.5, 3.94, 0xa39b8e);
      b.vis(s * (HALF_X - 0.3), 0, z - 2, 0.56, 2.9, 0.36, 0x857d72);
      b.vis(s * (HALF_X - 0.3), 2.75, z, 0.05, 0.05, 4, STEEL);
    }
  }

  yardA(b);
  plazaB(b);
  bridgeC(b);
  base(b, -1);
  base(b, 1);

  // 북동 주거지 / 남서 마을 (180도 회전 대칭)
  b.house(36, -21, 13, 11, 0xd3b483, 0x6e8f74, ['s', 'w'], 'n');
  b.house(-36, 21, 13, 11, 0xb7715a, 0xe8d8b6, ['n', 'e'], 's');
  b.tower(36, -48, 14, 8, 2, 0x8fa2a0, 0xe5dcc6, 'gable');
  b.tower(-36, 48, 14, 8, 2, 0xd0a96c, 0xf0e4c8, 'gable');
  b.tower(9, -49, 10, 8, 3, 0xcdb793, 0x7a4a38);
  b.tower(-9, 48.5, 10, 8, 3, 0x93a98b, 0xe9e0c9);
  b.tower(62, -24, 9, 9, 2, 0xbd8a5f, 0xefe0c2, 'gable');
  b.tower(-64, 28, 9, 9, 2, 0x86a0ae, 0xe9e2d0, 'gable');

  // 급수탑 (남서) / 무선탑 (북동)
  for (const sx of [-2, 2]) for (const sz of [-2, 2]) b.block(-60 + sx, 0, 46 + sz, 0.35, 10, 0.35, 0x7d5a45, 'metal');
  for (const y of [3, 6.5]) {
    b.vis(-60, y, 44, 4.2, 0.2, 0.2, 0x7d5a45);
    b.vis(-60, y, 48, 4.2, 0.2, 0.2, 0x7d5a45);
    b.vis(-62, y, 46, 0.2, 0.2, 4.2, 0x7d5a45);
    b.vis(-58, y, 46, 0.2, 0.2, 4.2, 0x7d5a45);
  }
  b.cyl(-60, 10, 46, 3.3, 3.3, 0.3, 0x5b4638, 12);
  b.cyl(-60, 10.3, 46, 2.9, 2.9, 4.2, 0xb9553a, 12);
  b.cyl(-60, 11.9, 46, 2.95, 2.95, 0.8, 0xe9dcc0, 12);
  b.cyl(-60, 14.5, 46, 0.1, 3.2, 1.8, 0x8a3e2a, 12);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.vis(62 + sx, 0, -46 + sz, 0.16, 22, 0.16, 0xc84a30, { rx: -sz * 0.035, rz: sx * 0.035 });
  b.solid(62, 0, -46, 2.4, 22, 2.4, 'metal');
  for (let y = 2; y < 22; y += 2) b.vis(62, y, -46, 2.2 - y * 0.06, 0.12, 2.2 - y * 0.06, y % 4 ? 0xe9e3d4 : 0xc84a30);
  b.vis(62, 22, -46, 0.12, 4, 0.12, 0xe9e3d4);
  b.vis(62, 26, -46, 0.35, 0.35, 0.35, 0xff3b26, { glow: true });
  b.out.lamps.push({ x: 62, y: 26.2, z: -46, s: 5, r: 0, kind: 1 });
  b.block(57.5, 0, -47, 3.4, 2.6, 3, 0x9fa9a4);
  b.vis(57.5, 2.6, -47, 3.8, 0.2, 3.4, 0x5b6660);

  // 도로변 엄폐물: 양 팀에 180도 대칭
  for (const s of [1, -1] as const) {
    b.car(-46 * s, 2.6 * s, 'x', 0x5d7f8f, s < 0);
    b.car(-27 * s, -2.8 * s, 'x', 0xc9b48a);
    b.jersey(-38 * s, 0.6 * s, 'z', 2);
    b.sandbags(-31 * s, 3.4 * s, 'z', 3.4);
    b.crate(-41 * s, -3.9 * s, 1.1);
    b.car(-50 * s, 22 * s, 'z', 0xb0563c, s > 0);
    b.jersey(-49 * s, 13 * s, 'x', 2);
    b.sandbags(-46 * s, 31.2 * s, 'x', 4.4);
    b.car(-26 * s, 36.2 * s, 'x', 0x6c8a5a, s < 0);
    b.jersey(-15 * s, 35 * s, 'z', 2);
    b.sandbags(-3 * s, 37 * s, 'z', 4.2);
    b.crate(-4.4 * s, 34 * s, 1.1);
    b.sandbags(-6 * s, 25 * s, 'x', 4.4);
    b.crate(-1 * s, 21.6 * s, 1.2);
    b.crate(0.2 * s, 21.4 * s, 0.9);
    b.sandbags(-58 * s, 12 * s, 'z', 3.8);
    b.sandbags(6 * s, 28.6 * s, 'z', 3.4);
    b.crate(-0.9 * s, 21.7 * s, 0.8, 1.2);
    b.crate(9.4 * s, 5.9 * s, 1);
    for (const [x, z] of [[-24.6, 7], [-25.3, 7.4], [-42, 14], [-39.7, -4.1], [-5.6, 33.9], [1.4, 21.9], [10.6, 5.8]] as const) b.barrel(x * s, z * s);
    b.lamp(-34 * s, 6.2 * s, 0, -s);
    b.lamp(-54 * s, -6.2 * s, 0, s);
    b.lamp(-44.6 * s, 30.8 * s, -s, 0);
  }
  b.jersey(57, 14, 'z', 1);

  b.out.smokes.push(
    { x: -20, y: 1.4, z: 16, s: 1.4, r: 0, kind: 1 },
    { x: 46, y: 1.2, z: -2.6, s: 1, r: 0, kind: 1 },
    { x: -50, y: 1.2, z: 22, s: 0.9, r: 0, kind: 1 },
    { x: 105, y: 6, z: -95, s: 5, r: 0, kind: 0 },
    { x: 130, y: 6, z: 20, s: 6, r: 0, kind: 0 },
    { x: -40, y: 6, z: -120, s: 5, r: 0, kind: 0 },
  );

  // 나무·바위·풀: 도로와 건물을 피해 시드 난수 배치
  const free = (x: number, z: number, m: number): boolean =>
    !onRoad(x, z, m) &&
    Math.abs(x) < 60 &&
    !b.out.solids.some((s) => s.y0 < 3 && x > s.x0 - m && x < s.x1 + m && z > s.z0 - m && z < s.z1 + m);
  const fixed = b.out.solids.length;
  for (let i = 0, n = 0; i < 900 && n < 62; i++) {
    const x = (b.rng() * 2 - 1) * (HALF_X - 3);
    const z = (b.rng() * 2 - 1) * (HALF_Z - 3);
    if (!free(x, z, 2.2) || grassiness(x, z) < 0.42) continue;
    b.tree(x, z, 0.85 + b.rng() * 0.6, b.rng() < 0.45 ? 0 : 1 + (b.rng() < 0.3 ? 1 : 0));
    n++;
  }
  for (let i = 0, n = 0; i < 500 && n < 24; i++) {
    const x = (b.rng() * 2 - 1) * (HALF_X - 3);
    const z = (b.rng() * 2 - 1) * (HALF_Z - 3);
    if (!free(x, z, 1.8)) continue;
    b.rock(x, z, 0.6 + b.rng() * 0.9);
    n++;
  }
  const still = b.out.solids.slice(0, fixed).filter((s) => s.y0 < 0.5);
  for (let i = 0; i < 9000 && b.out.tufts.length < 2400; i++) {
    const x = (b.rng() * 2 - 1) * (HALF_X - 1);
    const z = (b.rng() * 2 - 1) * (HALF_Z - 1);
    const g = grassiness(x, z);
    if (g < 0.44 || onRoad(x, z, 0.4)) continue;
    if (still.some((s) => x > s.x0 && x < s.x1 && z > s.z0 && z < s.z1)) continue;
    b.out.tufts.push({ x, y: 0, z, s: 0.6 + b.rng() * 0.7, r: b.rng() * 6.28, kind: g > 0.56 ? 0 : 1 });
  }
  // 경계 밖 숲과 바위 (충돌 없음)
  for (let i = 0; i < 230; i++) {
    const a = b.rng() * Math.PI * 2;
    const r = 1.28 + b.rng() * 0.7;
    b.tree(Math.cos(a) * HALF_X * r * 1.12, Math.sin(a) * HALF_Z * r * 1.3, 1.1 + b.rng() * 1.1, b.rng() < 0.6 ? 0 : 1, false);
  }
  return b.out;
}
