import { Builder, shade, type Layout } from './layout';
import { mulberry32, noise2, type Vec3 } from './math';
import { Nav } from './nav';
import { blocked, type Solid } from './solids';
import { Terrain, type Patch } from './terrain';

/**
 * 1944년 6월 6일 오마하 해변을 줄여 옮긴 임무 지도.
 * x: 바다(-) → 내륙(+), z: 동(-) → 서(+). 해변이 북쪽을 보므로 내륙 쪽이 남쪽이다.
 * 갯벌, 장애물 띠, 자갈 둑, 철조망, 지뢰밭, 비탈, 절벽 위 참호 순서는 실제 지형을 따르고 거리만 줄였다.
 */
export const BEACH_X = 130;
export const BEACH_Z = 44;
/** 바닷물 높이 */
export const SEA = 0.55;
/** 절벽 위 평지와 참호 바닥의 높이 */
export const TOP = 11;
export const TRENCH = 9.7;
/** 철조망이 있는 모래턱 위 높이 */
export const DUNE = 4;

const patch = (x0: number, z0: number, x1: number, z1: number, y: number, ground: Patch['ground'], to?: number): Patch => ({ x0, z0, x1, z1, y, ground, ...(to !== undefined && { to }) });
const wide = (x0: number, x1: number, y: number, ground: Patch['ground'], to?: number): Patch => patch(x0, -BEACH_Z, x1, BEACH_Z, y, ground, to);

const PATCHES: readonly Patch[] = [
  wide(-112, -26, 0, 'sand', 1.6),
  wide(-26, -21, 1.6, 'shingle', 2.6),
  wide(-21, 4, DUNE, 'sand'),
  // 포탄에 무너진 모래턱: 여기로만 올라갈 수 있다
  patch(-22, -3, -17, 3, 2.4, 'sand', DUNE),
  wide(4, 28, DUNE, 'grass', TOP),
  wide(28, BEACH_X, TOP, 'grass'),
  patch(62, -3, BEACH_X, 3, TOP, 'dirt'),
  // 비탈에 파 넣은 기관총 진지 둘
  patch(20, -24, 25, -19, 8.6, 'dirt'),
  patch(20, 19, 25, 24, 8.6, 'dirt'),
  // 꺾인 전방 참호와 비탈에서 들어가는 입구
  patch(30, -36, 32, -6, TRENCH, 'dirt'),
  patch(30, -8, 36, -6, TRENCH, 'dirt'),
  patch(34, -8, 36, 12, TRENCH, 'dirt'),
  patch(30, 10, 36, 12, TRENCH, 'dirt'),
  patch(30, 10, 32, 36, TRENCH, 'dirt'),
  patch(24, 1, 34, 3, TRENCH, 'dirt'),
  // 교통호: 벙커 뒷문과 뒤쪽 평지로 이어진다
  patch(36, -4, 48, -2, TRENCH, 'dirt'),
  patch(45, -25, 47, -2, TRENCH, 'dirt'),
  patch(48, -4, 53, -2, TRENCH, 'dirt', TOP),
  patch(34, -27, 45, -17, TRENCH, 'dirt'),
  // 생울타리 둑: 세 군데가 트여 있다
  wide(88, 90, TOP + 1.5, 'grass'),
  patch(88, -5, 90, 5, TOP, 'dirt'),
  patch(88, -32, 90, -26, TOP, 'grass'),
  patch(88, 24, 90, 30, TOP, 'grass'),
];

/** 지도 밖까지 이어지는 화면용 땅 높이. 내륙은 완만한 언덕으로 솟아 바다에서 볼 때 절벽의 윤곽이 된다. */
export function backdrop(x: number, z: number): number {
  const k = Math.max(0, (x - BEACH_X) / 120);
  return TOP + k * k * (3 - 2 * Math.min(1, k)) * (22 + noise2(x * 0.017 + 4, z * 0.013 + 9) * 26);
}

/** 지도 양옆에서 더 높이 솟는 절벽. 가운데의 낮은 길목을 사이에 두고 해변을 내려다본다. 놀이 구역 안에서는 0이다. */
export function flank(x: number, z: number): number {
  const s = (a: number, b: number, v: number): number => {
    const k = Math.min(1, Math.max(0, (v - a) / (b - a)));
    return k * k * (3 - 2 * k);
  };
  return s(BEACH_Z, BEACH_Z + 30, Math.abs(z)) * s(2, 34, x) * (1 - s(70, BEACH_X, x)) * (13 + noise2(x * 0.05 + 3, z * 0.05) * 7);
}

export type ObstacleKind = 'hedgehog' | 'gate' | 'ramp' | 'stake';
export interface Beach extends Layout {
  terrain: Terrain;
  /** 폭약통으로 끊어야 열리는 철조망 */
  wire: Solid;
  mines: Vec3[];
  /** 뛰어가며 몸을 숨길 자리 (바다 쪽에서 본 장애물 뒤) */
  hides: Vec3[];
  crates: Vec3[];
}

/** 임무가 가리키는 자리 */
export const SITE = {
  /** 상륙정이 멈추는 자리 (배 가운데) */
  boat: { x: -108, y: 0.35, z: 0 },
  /** 함께 닿는 다른 상륙정 */
  others: [{ x: -106, z: -17 }, { x: -111, z: 15 }, { x: -108, z: -33 }, { x: -105, z: 32 }],
  bank: { x: -23, y: 2.2, z: 0 },
  charge: { x: -24.4, y: 1.9, z: 7 },
  wire: { x: -15.2, y: DUNE, z: 0 },
  nests: [{ x: 21.9, y: 8.6, z: -21.5 }, { x: 21.9, y: 8.6, z: 21.5 }],
  door: { x: 46, y: TRENCH, z: -21 },
  gun: { x: 37.4, y: TRENCH, z: -22 },
  outside: { x: 46, y: TRENCH, z: -8 },
  rally: { x: 60, y: TOP, z: 0 },
} as const;
/** 상륙정 안쪽 크기 (배 가운데 기준) */
export const DECK = { x0: -4.6, x1: 4.6, z: 1.6, y: 0.35, wall: 1.75 } as const;

const STEEL = 0x6a665e;
const RUST = 0x7a6657;
const LOG = 0x7f6a50;
const CONCRETE = 0x9a958a;
const OLIVE = 0x6f7452;

/** 체코 고슴도치: 강철 빔 셋을 엇갈려 묶은 장애물 */
function hedgehog(b: Builder, x: number, z: number, y: number, r: number, solid = true): void {
  for (const [rx, ry, rz] of [[0.62, r, 0.62], [-0.62, r + 2.1, 0.62], [0.62, r + 4.2, -0.62]] as const) {
    b.vis(x, y - 0.35, z, 0.17, 2.1, 0.17, RUST, { rx, ry, rz });
  }
  if (solid) b.solid(x, y, z, 1.35, 1.3, 1.35, 'metal');
}
/** 벨기에 문: 바다를 향해 선 강철 격자 */
function gate(b: Builder, x: number, z: number, y: number, solid = true): void {
  for (let i = 0; i < 7; i++) b.vis(x, y, z - 1.5 + i * 0.5, 0.12, 2.5, 0.12, STEEL);
  for (const h of [0.35, 1.2, 2.3]) b.vis(x, y + h, z, 0.14, 0.14, 3.2, STEEL);
  for (const s of [-1.2, 1.2]) b.vis(x + 0.85, y + 0.9, z + s, 2.3, 0.12, 0.12, STEEL, { rz: -0.78 });
  b.vis(x + 0.8, y, z, 1.9, 0.14, 2.7, RUST);
  if (solid) b.solid(x, y, z, 0.5, 2.4, 3.2, 'metal');
}
/** 통나무 경사대: 끝에 원반 지뢰를 단 기둥 */
function logRamp(b: Builder, x: number, z: number, y: number, solid = true): void {
  b.vis(x, y + 0.55, z, 3.6, 0.26, 0.26, LOG, { rz: -0.32 });
  b.vis(x + 0.9, y, z - 0.3, 0.2, 0.95, 0.2, LOG);
  b.vis(x + 0.9, y, z + 0.3, 0.2, 0.95, 0.2, LOG);
  b.cyl(x - 1.7, y + 1.32, z, 0.2, 0.2, 0.1, 0x3b3d33, 10);
  if (solid) b.solid(x, y, z, 2.6, 1.05, 0.55, 'wood');
}
function stake(b: Builder, x: number, z: number, y: number, mined: boolean): void {
  b.cyl(x, y, z, 0.11, 0.13, 2.1, LOG, 6, { rz: 0.12 });
  if (mined) b.cyl(x - 0.12, y + 2.1, z, 0.2, 0.2, 0.1, 0x3b3d33, 10);
}

/** 해변에서 멈춰 선 M4 전차 */
function tank(b: Builder, x: number, z: number, y: number, dir: 1 | -1): void {
  b.lift = y;
  const dk = shade(OLIVE, 0.72);
  b.solid(x, 0, z, 5.9, 1.9, 2.7, 'metal');
  b.solid(x - 0.2 * dir, 1.9, z, 2.4, 0.85, 2, 'metal');
  b.vis(x, 0.95, z, 5.6, 0.95, 2.5, OLIVE);
  b.vis(x + 2.45 * dir, 0.75, z, 1.3, 0.9, 2.45, OLIVE, { rz: -0.75 * dir });
  for (const s of [-1.12, 1.12]) {
    b.vis(x, 0.1, z + s, 5.2, 0.85, 0.44, 0x2f2d28);
    b.vis(x, 0.95, z + s, 5.8, 0.1, 0.5, dk);
    for (let i = 0; i < 6; i++) b.cyl(x - 2.1 + i * 0.84, 0.18, z + s * 1.21, 0.27, 0.27, 0.12, dk, 10, { rx: Math.PI / 2 });
    for (let i = 0; i < 14; i++) b.vis(x - 2.5 + i * 0.385, 0.06, z + s, 0.12, 0.95, 0.47, 0x24231f);
  }
  b.cyl(x - 0.2 * dir, 1.9, z, 0.95, 1.12, 0.75, OLIVE, 12);
  b.vis(x + 0.75 * dir, 2.05, z, 0.5, 0.45, 0.9, dk);
  b.cyl(x + 1.95 * dir, 1.25, z, 0.075, 0.09, 2.1, dk, 8, { rz: Math.PI / 2 });
  b.cyl(x - 0.45 * dir, 2.62, z + 0.35, 0.3, 0.32, 0.12, dk, 10);
  // 물에 뜨려고 두른 천막 가림막이 접혀 늘어졌다
  for (const s of [-1.36, 1.36]) b.vis(x, 0.85, z + s, 5.4, 0.32, 0.08, 0x6e6a4c);
  for (const [fx, w] of [[-0.55, 0.12], [0.1, 0.12]] as const) b.vis(x + fx, 1.2, z + 1.26, 0.5, w, 0.03, 0xd7d4c4, { rz: 0.785 });
  b.lift = 0;
}

/** 전방 총안과 뒷문이 있는 콘크리트 벙커. 바닥이 참호와 이어진다. */
function bunker(b: Builder): void {
  const first = b.out.boxes.length;
  b.lift = TRENCH;
  const [x0, x1, z0, z1, h, t] = [33, 45, -28, -16, 3.1, 1];
  const mid = (z0 + z1) / 2;
  const c = CONCRETE;
  // 앞벽: 총안 (바닥에서 1.2~2.3m, 폭 5m)
  b.block(x0 + t / 2, 0, mid, t, 1.2, z1 - z0, c);
  b.block(x0 + t / 2, 2.35, mid, t, h - 2.35, z1 - z0, c);
  for (const s of [-1, 1]) b.block(x0 + t / 2, 1.2, mid + s * 4.25, t, 1.15, 3.5, c);
  b.vis(x0 - 0.12, 2.28, mid, 0.5, 0.3, 6.2, shade(c, 0.85));
  // 옆벽과 뒷벽 (문 z -22 ~ -20)
  for (const z of [z0 + t / 2, z1 - t / 2]) b.block((x0 + x1) / 2, 0, z, x1 - x0, h, t, c);
  b.block(x1 - t / 2, 0, (z0 - 22) / 2, t, h, -22 - z0, c);
  b.block(x1 - t / 2, 0, (z1 - 20) / 2, t, h, z1 + 20, c);
  b.block(x1 - t / 2, 2.2, -21, t, h - 2.2, 2, c);
  b.block((x0 + x1) / 2, h, mid, x1 - x0 + 1.2, 0.8, z1 - z0 + 1.2, shade(c, 0.92));
  // 지붕 위 흙과 풀
  b.vis((x0 + x1) / 2, h + 0.72, mid, x1 - x0 - 0.6, 0.3, z1 - z0 - 0.6, 0x5c6238);
  // 해변 쪽 지붕 가장자리와 관측 틈: 멀리서도 포대로 읽히게 한다
  b.vis(x0 - 0.35, h + 0.8, mid, 1.1, 0.55, 7.4, shade(c, 0.88));
  b.vis(x0 + 0.4, h + 1.35, mid - 3.2, 2.2, 0.75, 2.4, shade(c, 0.95));
  b.vis(x0 - 0.72, h + 1.62, mid - 3.2, 0.06, 0.2, 1.7, 0x15140f);
  // 안쪽 탄약 상자와 칸막이
  b.block(41.2, 0, -26, 2.6, 0.95, 1.1, 0x5a5a44, 'wood');
  b.block(41.6, 0.95, -26, 1.2, 0.5, 0.9, 0x4f503c, 'wood');
  b.block(41, 0, -18.4, 3, h, 0.5, c);
  // 75mm급 야포: 바퀴, 방패, 포신
  const g = 0x55584a;
  b.solid(36.3, 0, mid, 1.9, 1.25, 1.9, 'metal');
  b.vis(35.7, 0.35, mid, 0.09, 1.25, 1.9, g);
  b.vis(36.8, 0.7, mid, 2.4, 0.32, 0.4, shade(g, 0.9));
  b.cyl(34.4, 0.05, mid, 0.09, 0.12, 2.9, shade(g, 0.8), 10, { rz: Math.PI / 2 });
  b.vis(33.1, 1.42, mid, 0.35, 0.22, 0.26, shade(g, 0.7));
  for (const s of [-0.95, 0.95]) b.cyl(36.2, 0.45, mid + s, 0.52, 0.52, 0.12, 0x35332d, 12, { rx: Math.PI / 2 });
  for (const s of [-0.35, 0.35]) b.vis(38.1, 0.12, mid + s * 1.8, 2.4, 0.16, 0.16, shade(g, 0.8), { ry: s });
  // 벽돌이 아니라 통째로 부은 콘크리트다
  for (const q of b.out.boxes.slice(first)) delete q.brick;
  b.lift = 0;
}

/** 해변을 내려다보는 콘크리트 포대. 지도 밖이라 충돌이 없다. */
function casemate(b: Builder, x: number, z: number, y: number, s: number): void {
  const c = shade(CONCRETE, 0.94);
  b.lift = y;
  b.vis(x + 3.5 * s, -9, z, 8 * s, 9 + 2.6 * s, 10 * s, c);
  b.vis(x + 3.2 * s, 2.6 * s, z, 9 * s, 0.9 * s, 11.4 * s, shade(c, 0.9));
  for (const k of [-1, 1]) b.vis(x - 1.4 * s, -9, z + k * 4.4 * s, 3 * s, 9 + 2 * s, 1.6 * s, c, { ry: k * 0.35 });
  // 총안: 안으로 갈수록 좁아지는 어두운 틈
  b.vis(x - 0.55 * s, 0.75 * s, z, 0.2, 1.35 * s, 5 * s, 0x15140f);
  b.vis(x - 0.7 * s, 2.05 * s, z, 0.5, 0.35 * s, 6 * s, shade(c, 0.8));
  b.vis(x - 0.7 * s, 0.35 * s, z, 0.5, 0.4 * s, 6 * s, shade(c, 0.86));
  b.cyl(x - 1.4 * s, 1.35 * s, z, 0.11 * s, 0.15 * s, 2.6 * s, 0x33362f, 10, { rz: Math.PI / 2 });
  b.vis(x + 3.4 * s, 3.4 * s, z, 7.4 * s, 0.35, 9.6 * s, 0x59613a);
  b.lift = 0;
}

/** 참호 벽을 받치는 널판과 말뚝, 바닥 깔판 */
function revet(b: Builder, t: Terrain): void {
  const deep = (x: number, z: number): boolean => t.heightAt(x, z) < TRENCH + 0.05 && t.heightAt(x, z) > TRENCH - 0.05;
  for (let x = 25; x < 53; x++) {
    for (let z = -36; z < 36; z++) {
      const [cx, cz] = [x + 0.5, z + 0.5];
      if (!deep(cx, cz) || (cx > 33 && cx < 45 && cz > -28 && cz < -16)) continue;
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const rise = t.heightAt(cx + dx, cz + dz) - TRENCH;
        if (rise < 0.9) continue;
        const [px, pz] = [cx + dx * 0.47, cz + dz * 0.47];
        for (let k = 0; k < 4; k++) b.vis(px, TRENCH + k * 0.32, pz, dx ? 0.06 : 1, 0.28, dz ? 0.06 : 1, shade(0x7a6248, 0.82 + noise2(x * 3.1 + k, z * 2.3) * 0.36));
        if ((x + z) % 2 === 0) b.vis(px - dx * 0.05, TRENCH, pz - dz * 0.05, 0.1, 1.42, 0.1, 0x55432f);
      }
      if ((x + z) % 2) b.vis(cx, TRENCH, cz, 0.85, 0.05, 0.85, 0x6d583f);
    }
  }
}

/** 철조망 한 줄: 말뚝과 둥글게 감긴 가시철선 */
export function wireRun(b: Builder, z0: number, z1: number): void {
  for (let z = z0; z <= z1; z += 2) for (const x of [-13.7, -12.3]) b.vis(x, DUNE, z, 0.09, 1.25, 0.09, 0x4c4338);
  for (let z = z0; z < z1; z += 0.75) {
    for (const [x, r] of [[-13.6, 0.55], [-12.4, 0.55], [-13, 0.62]] as const) {
      const y = DUNE + (x === -13 ? 1.05 : 0.55);
      for (let k = 0; k < 8; k++) {
        const a = ((k + 0.5) / 8) * Math.PI * 2;
        b.vis(x + Math.cos(a) * r, y + Math.sin(a) * r, z + k * 0.09, r * 0.84, 0.013, 0.013, 0x6b665e, { rz: a + Math.PI / 2 });
      }
    }
  }
}

export function buildBeach(): Beach {
  const b = new Builder(mulberry32(1944));
  b.lights = false;
  const t = new Terrain(BEACH_X, BEACH_Z, PATCHES);
  b.out.solids.push(...t.solids());
  const at = (x: number, z: number): number => t.heightAt(x, z);
  const hides: Vec3[] = [];
  const hide = (x: number, z: number): void => void hides.push({ x, y: at(x, z), z });

  // 맵 가장자리: 보이지 않는 벽
  for (const s of [-1, 1]) b.solid(0, -1, s * (BEACH_Z - 0.3), BEACH_X * 2, 60, 0.6, 'dirt');
  b.solid(-119, -1, 0, 0.6, 60, BEACH_Z * 2, 'dirt');
  b.solid(BEACH_X - 0.3, -1, 0, 0.6, 60, BEACH_Z * 2, 'dirt');

  // 상륙정 다섯 척의 뱃전과 뒷부분 (닿은 자리)
  for (const { x, z } of [SITE.boat, ...SITE.others]) {
    for (const s of [-1, 1]) b.solid(x, 0, z + s * (DECK.z + 0.1), DECK.x1 - DECK.x0, DECK.wall, 0.2, 'metal');
    b.solid(x + DECK.x0 - 0.6, 0, z, 1.2, 2.1, DECK.z * 2 + 0.4, 'metal');
    b.solid(x, 0, z, DECK.x1 - DECK.x0, DECK.y, DECK.z * 2, 'metal');
  }

  // 해변 장애물 띠: 바다 쪽부터 벨기에 문, 말뚝, 통나무 경사대, 고슴도치
  const rows: [ObstacleKind, number, number, number][] = [
    ['gate', -89, 11, 0], ['stake', -80, 5, 2], ['ramp', -72, 9, 3], ['hedgehog', -62, 7, 1], ['hedgehog', -53, 7, 4.5], ['hedgehog', -44, 7.5, 2], ['hedgehog', -36, 10, 5],
  ];
  // 옆으로 이어지는 해변에도 같은 띠를 그린다 (충돌 없음)
  for (const [kind, x, gap, shift] of rows) {
    for (let z = -BEACH_Z * 2.4 + shift; z < BEACH_Z * 2.4; z += gap) {
      const px = x + (b.rng() - 0.5) * 3;
      const pz = z + (b.rng() - 0.5) * gap * 0.35;
      const inside = Math.abs(pz) < BEACH_Z - 2.5;
      const y = at(px, pz);
      if (kind === 'gate') gate(b, px, pz, y, inside);
      else if (kind === 'ramp') logRamp(b, px, pz, y, inside);
      else if (kind === 'stake') stake(b, px, pz, y, b.rng() < 0.5);
      else hedgehog(b, px, pz, y, b.rng() * 6, inside);
      if (inside && (kind === 'gate' || kind === 'hedgehog')) hide(px - 1.35, pz);
    }
  }
  tank(b, -57, -13, at(-57, -13), 1);
  tank(b, -74, 21, at(-74, 21), 1);
  hide(-60.8, -13);
  hide(-77.8, 21);
  for (let z = -40; z <= 40; z += 4) hide(-22.6, z + 0.7);

  // 철조망: 가운데 4m만 폭약통으로 끊긴다
  for (const [z0, z1] of [[-BEACH_Z, -2], [2, BEACH_Z]] as const) {
    const s = b.solid(-13, DUNE, (z0 + z1) / 2, 1.8, 2.4, z1 - z0, 'metal');
    s.open = true;
    wireRun(b, z0, z1);
  }
  const wire: Solid = { x0: -13.9, x1: -12.1, y0: DUNE, y1: DUNE + 2.4, z0: -2, z1: 2, mat: 'metal', open: true };

  // 지뢰밭: 흰 띠로 표시한 가운데 길만 안전하다
  const mines: Vec3[] = [];
  for (let i = 0; i < 400 && mines.length < 34; i++) {
    const p = { x: -9.5 + b.rng() * 12, y: DUNE, z: (b.rng() * 2 - 1) * 40 };
    if (Math.abs(p.z) < 4.6 || mines.some((m) => Math.hypot(m.x - p.x, m.z - p.z) < 3)) continue;
    mines.push(p);
    b.cyl(p.x, DUNE - 0.02, p.z, 0.15, 0.17, 0.07, 0x4a4a3a, 9);
  }
  for (const s of [-1, 1]) {
    b.vis(-4, DUNE + 0.03, s * 3.3, 15.5, 0.02, 0.09, 0xe9e6da);
    for (let x = -11; x < 5; x += 3) b.vis(x, DUNE, s * 3.3, 0.05, 0.7, 0.05, 0x6b5a42);
  }

  // 비탈: 엄폐할 바위, 통나무, 덤불
  for (const [x, z, s] of [[8, -7, 1.5], [12, 6.5, 1.6], [9, -20, 1.4], [14, -31, 1.7], [15, -14, 1.3], [8.5, 17, 1.5], [14.5, 30, 1.6], [16, 12, 1.4], [18.5, -4.5, 1.5], [11.5, -28, 1.2], [10.5, 26, 1.2], [6.5, 1.5, 1.1], [18.5, 7.5, 1.3]] as const) {
    b.lift = at(x, z);
    b.rock(x, z, s);
  }
  for (const [x, z, len] of [[10.5, -13, 4], [13, 21, 4], [6, -26, 3.6], [6.2, 11, 3.6]] as const) {
    b.lift = at(x, z);
    b.solid(x, -0.2, z, 0.62, 0.95, len, 'wood');
    b.cyl(x, 0.36 - len / 2, z, 0.31, 0.34, len, LOG, 9, { rx: Math.PI / 2 });
  }
  b.lift = 0;
  for (const n of SITE.nests) {
    b.sandbags(20.4, n.z, 'z', 2.5, 4, n.y);
    // 받침대 위의 기관총
    b.vis(20.75, n.y + 1.02, n.z, 1.15, 0.09, 0.09, 0x26272a);
    b.vis(21.25, n.y + 0.98, n.z, 0.5, 0.16, 0.1, 0x2d2f33);
    b.vis(21.1, n.y + 0.86, n.z - 0.2, 0.22, 0.2, 0.3, 0x4a4c3c);
    for (const s of [-1, 1]) b.vis(23.6, n.y, n.z + s * 1.7, 0.9, 0.5, 0.55, 0x55573f);
  }
  revet(b, t);
  bunker(b);
  for (const [x, z, s] of [[29, 62, 1.15], [33, -68, 1.3], [27, 104, 1.2], [30, -112, 1.25]] as const) casemate(b, x, z, TOP - 0.6 + flank(x, z), s);
  // 참호 앞 모래주머니
  for (const z of [-32, -20, 15, 22, 30]) b.sandbags(29.4, z, 'z', 3, 2, TOP);
  b.sandbags(33.4, -3.5, 'z', 2.6, 2, TOP);
  b.sandbags(33.4, 7, 'z', 2.6, 2, TOP);

  // 절벽 위 집결지: 반격을 막을 모래주머니와 무너진 농가
  b.lift = TOP;
  b.ruin(73, -17, 12, 10, 0xb3a68c);
  b.tower(110, -22, 14, 9, 2, 0xb7a98d, 0x7d7463, 'gable');
  b.tower(114, 20, 11, 8, 2, 0xa99c84, 0x6f6759, 'gable');
  b.lift = 0;
  for (const [x, z, a, len] of [[67, -5.6, 'z', 3.8], [67, 5.6, 'z', 3.8], [64.5, 14, 'z', 4], [71, 0.4, 'z', 2.6], [62, -10, 'z', 3.4], [60, 9, 'x', 3]] as const) b.sandbags(x, z, a, len, 4, TOP);
  for (const [x, z, s] of [[58, -5, 1.1], [57, -4.2, 0.9], [63, 6.4, 1], [70, 12.5, 1.1], [75, 6, 1.1], [80, -8, 1.2], [82, 13, 1.2], [78, 22, 1.1], [84, 2.5, 1]] as const) b.crate(x, z, s, TOP);
  for (const [x, z] of [[77, -4.6], [81.5, 6.5], [73.5, 17], [83, -20]] as const) {
    b.lift = TOP;
    b.rock(x, z, 1.5);
  }
  b.lift = 0;

  // 생울타리와 비탈 덤불, 들판의 나무
  for (let z = -BEACH_Z * 2; z < BEACH_Z * 2; z += 1.7) {
    if (Math.abs(z) < 5.5 || (z > -33 && z < -25) || (z > 23 && z < 31)) continue;
    b.out.trees.push({ x: 89 + (b.rng() - 0.5) * 0.8, y: TOP + 0.6 + flank(89, z), z, s: 0.75 + b.rng() * 0.35, r: b.rng() * 6, kind: 1 });
  }
  for (let i = 0; i < 150; i++) {
    const x = 5 + b.rng() * 22;
    const z = (b.rng() * 2 - 1) * BEACH_Z * 2;
    if (Math.abs(z) < 3.5 || SITE.nests.some((n) => Math.hypot(n.x - x, n.z - z) < 6)) continue;
    b.out.trees.push({ x, y: at(x, z) - 1.15 + flank(x, z), z, s: 0.45 + b.rng() * 0.3, r: b.rng() * 6, kind: 1 });
  }
  for (let i = 0; i < 60; i++) {
    const x = 95 + b.rng() * 90;
    const z = (b.rng() * 2 - 1) * BEACH_Z * 2.4;
    if (Math.abs(z) < 5 || Math.hypot(x - 110, z + 22) < 12 || Math.hypot(x - 114, z - 20) < 11) continue;
    b.out.trees.push({ x, y: backdrop(x, z) - 0.2 + flank(x, z), z, s: 1 + b.rng() * 0.7, r: b.rng() * 6, kind: 1 });
  }
  // 언덕의 밭을 가르는 생울타리
  for (const x0 of [142, 166, 192, 222]) {
    for (let z = -158; z < 158; z += 3.6) {
      if (b.rng() < 0.12) continue;
      const x = x0 + Math.sin(z * 0.021 + x0) * 9 + b.rng() * 1.5;
      b.out.trees.push({ x, y: backdrop(x, z) - 1, z, s: 0.9 + b.rng() * 0.6, r: b.rng() * 6, kind: 1 });
    }
  }
  for (let i = 0; i < 40000 && b.out.tufts.length < 13000; i++) {
    const x = -20 + b.rng() * 120;
    const z = (b.rng() * 2 - 1) * BEACH_Z * 1.5;
    const g = t.patchAt(x, z)?.ground;
    // 참호 가장자리의 풀은 눈높이를 가리므로 비워 둔다
    if ([-2.4, 2.4].some((d) => t.heightAt(x + d, z) < TRENCH + 0.1 || t.heightAt(x, z + d) < TRENCH + 0.1) && x > 21) continue;
    if ((x < 2 && b.rng() > 0.25) || g === 'dirt' || g === 'shingle' || b.out.solids.some((s) => s.y1 > at(x, z) + 0.1 && x > s.x0 && x < s.x1 && z > s.z0 && z < s.z1)) continue;
    b.out.tufts.push({ x, y: at(x, z), z, s: 0.45 + b.rng() * 0.6, r: b.rng() * 6.28, kind: x < 2 ? 1 : 0 });
  }
  b.out.smokes.push(
    { x: -57, y: at(-57, -13) + 2.9, z: -13, s: 2.3, r: 0, kind: 1 },
    { x: -74, y: 2.6, z: 21, s: 1.9, r: 0, kind: 1 },
    { x: 16, y: 8, z: -52, s: 1.2, r: 0, kind: 1 },
    { x: 12, y: 7, z: 58, s: 1.3, r: 0, kind: 1 },
    { x: 73, y: TOP + 1.4, z: -17, s: 1.2, r: 0, kind: 1 },
    { x: 40, y: TOP + 18, z: 66, s: 3, r: 0, kind: 0 },
    { x: 44, y: TOP + 18, z: -74, s: 3.4, r: 0, kind: 0 },
    { x: 100, y: 16, z: -95, s: 5, r: 0, kind: 0 },
    { x: 60, y: 16, z: 105, s: 5, r: 0, kind: 0 },
  );
  b.out.solids.push(wire);
  // 두 기관총 가운데 하나라도 앉은 몸을 볼 수 있으면 엄폐물로 치지 않는다
  const safe = hides.filter((h) => SITE.nests.every((n) => blocked({ x: n.x, y: n.y + 1.6, z: n.z }, { x: h.x, y: h.y + 0.84, z: h.z }, b.out.solids)));
  return { ...b.out, terrain: t, wire, mines, hides: safe, crates: [{ x: -24.4, y: 1.9, z: -6 }, { x: 47.2, y: TRENCH, z: -3 }, { x: 57.6, y: TOP, z: -4.6 }] };
}

/** 길찾기는 철조망이 끊긴 뒤의 지도로 굽는다. 그 전에는 임무가 봇을 둑 아래에 붙들어 둔다. */
export const beachNav = (l: Beach): Nav => new Nav(l.solids.filter((s) => s !== l.wire), BEACH_X, BEACH_Z, SITE.rally);
