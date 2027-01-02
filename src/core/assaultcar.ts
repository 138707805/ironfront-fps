import { CRAFT } from './landing';

/**
 * 수륙양용 상륙돌격장갑차 한 대의 부품표. 이름도 치수도 지어낸 것이다.
 * 원점은 차체 바닥 한가운데, +x가 후방 램프, -x가 뱃머리다. 물 위에서는 뱃머리로 달리고 해변에서는 돌아서 램프를 연다.
 * 겉모습(view/assaultcar)과 충돌체(core/landmap)가 같은 치수를 쓴다.
 */
export const CAR = {
  /** 지붕의 아랫면과 윗면 */
  roof: 2.7,
  top: 3,
  /** 지붕이 끝나는 곳. 닫힌 램프의 윗변이 여기에 닿는다. */
  lip: 4.4,
  /** 옆 철갑의 안쪽 면과 바깥 면, 궤도의 바깥 면 */
  inner: 2.24,
  outer: 2.5,
  track: 2.96,
  /** 앞 격벽과 경사 철갑이 꺾이는 곳 */
  bulkhead: -3.5,
  nose: -CRAFT.len / 2,
  /** 앞 유도날의 끝 */
  vane: -6.95,
  /** 긴 의자의 윗면과 폭 */
  bench: { y: 0.76, z0: 1.5, z1: 2.16, x0: -3.1, x1: 3.9 },
} as const;
/** 닫힌 램프가 안쪽으로 누운 각도: 길이 3m의 윗변이 지붕 끝에 닿는다 */
export const RAMP_SHUT = Math.PI / 2 + Math.acos((CAR.top - 0.12 - CRAFT.deck) / CRAFT.ramp);
/** 다 내려와 모래에 닿은 각도 */
export const RAMP_DOWN = -Math.atan2(CRAFT.deck, CRAFT.ramp);
export const rampAngle = (open: number): number => RAMP_SHUT + (RAMP_DOWN - RAMP_SHUT) * open;

export type Tag = 'hull' | 'glacis' | 'track' | 'wheel' | 'vane' | 'hatch' | 'turret' | 'mast' | 'exhaust' | 'band' | 'fitting' | 'floor' | 'wall' | 'rib' | 'bench' | 'pipe' | 'chain' | 'strap' | 'rivet' | 'lamp' | 'radio' | 'piston' | 'ramp' | 'torso' | 'leg' | 'arm' | 'rifle' | 'head';
interface Base {
  tag: Tag;
  c: number;
  /** 스스로 빛나는 것(실내등·계기) */
  glow?: number;
  /** 멀리 있는 차에서는 빼는 잔부품 */
  fine?: true;
}
/** 중심 좌표와 크기 */
export interface Box extends Base {
  k: 'box';
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
  rx?: number;
  ry?: number;
  rz?: number;
}
/** 원통. axis가 눕는 방향이다. */
export interface Cyl extends Base {
  k: 'cyl';
  x: number;
  y: number;
  z: number;
  r: number;
  len: number;
  axis: 'x' | 'y' | 'z';
  seg?: number;
}
/** 옆에서 본 다각형을 z0에서 z1까지 뽑은 철갑판 */
export interface Prism extends Base {
  k: 'prism';
  pts: readonly (readonly [number, number])[];
  z0: number;
  z1: number;
}
export type Part = Box | Cyl | Prism;

// 우드랜드 3색 위장: 올리브 바탕에 짙은 녹색과 흙갈색 판, 검은 궤도와 회색 철못
const [HULL, DARK, TRIM, RUBBER, STEEL, BLUE, GREEN, BROWN] = [0x555c3a, 0x2a2e24, 0x6b7350, 0x1d1f1c, 0x8f938c, 0x3c86d6, 0x3a442d, 0x4d3c2a] as const;
const box = (tag: Tag, x: number, y: number, z: number, w: number, h: number, d: number, c: number, more: Partial<Box> = {}): Box => ({ k: 'box', tag, x, y, z, w, h, d, c, ...more });
const cyl = (tag: Tag, x: number, y: number, z: number, r: number, len: number, axis: Cyl['axis'], c: number, more: Partial<Cyl> = {}): Cyl => ({ k: 'cyl', tag, x, y, z, r, len, axis, c, ...more });
const SIDES = [-1, 1] as const;
const span = (from: number, to: number, step: number): number[] => Array.from({ length: Math.floor((to - from) / step + 1e-6) + 1 }, (_, i) => from + i * step);

/** 밑굴림바퀴의 x */
export const WHEELS: readonly number[] = span(-3.75, 4, 1.55);
const [SPROCKET, IDLER] = [{ x: -5.05, y: 0.72, r: 0.42 }, { x: 5.25, y: 0.62, r: 0.38 }] as const;
const RUN = (CAR.outer + CAR.track) / 2;
/** 양옆에 붙는 위장 얼룩의 자리: [x, y, 폭, 높이, 색] — 좌우 대칭으로 같은 판을 얹는다 */
const CAMO = [
  [-4.3, 1.15, 1.7, 0.75, BROWN], [-2.3, 0.9, 1.5, 0.62, GREEN], [-0.4, 1.2, 1.9, 0.8, BROWN], [1.7, 0.95, 1.4, 0.6, GREEN], [3.5, 1.25, 1.6, 0.7, BROWN],
] as const;

/**
 * 겉차체: 해변에 상륙하는 수륙양용 상륙돌격장갑차. 뱃머리를 뾰족한 배 모양 경사 철갑으로 깎고,
 * 물을 가르는 넓은 파수판(트림 베인)을 앞에 펼쳤다. 지붕에는 기관총·유탄 발사기를 단 포탑 해치,
 * 양옆에는 궤도 덮개와 환기구·장구류, 뒤에는 물분사 추진구와 후방 램프가 있다.
 */
export const HULL_PARTS: readonly Part[] = [
  // 뱃머리: 배처럼 뾰족하게 깎은 경사 철갑과 바닥. 뱃머리(-x)가 뭍을 본다
  { k: 'prism', tag: 'glacis', c: HULL, z0: -CAR.outer, z1: CAR.outer, pts: [[-5.3, 0.22], [CAR.nose, 0.8], [CAR.nose, 1.5], [CAR.bulkhead, CAR.top], [CAR.bulkhead, 0.22]] },
  // 경사판 위의 물깨는 턱과 위장 얼룩
  { k: 'prism', tag: 'glacis', c: TRIM, z0: -1.9, z1: 1.9, pts: [[-5.94, 1.66], [-5.98, 1.74], [-3.95, 2.94], [-3.9, 2.84]] },
  box('glacis', -5.35, 1.32, -1.05, 0.07, 1.5, 1.35, BROWN, { rz: 0.5, fine: true }), box('glacis', -4.85, 1.86, 0.95, 0.07, 1.3, 1.55, GREEN, { rz: 0.52, fine: true }),
  box('glacis', -4.15, 2.35, -0.75, 0.06, 0.8, 1.1, BROWN, { rz: 0.56, fine: true }),
  // 뱃머리 갑판의 계류 고리와 앞 전조등
  ...SIDES.map((s) => box('fitting', -5.75, 1.62, s * 1.3, 0.2, 0.1, 0.24, STEEL, { fine: true })),
  box('floor', 1.25, 0.2, 0, 9.5, 0.2, CAR.outer * 2, DARK),
  // 옆 철갑. 램프가 닫히면 그 뒤 모서리에 맞물린다.
  ...SIDES.map((s): Prism => ({ k: 'prism', tag: 'hull', c: HULL, z0: s > 0 ? CAR.inner : -CAR.outer, z1: s > 0 ? CAR.outer : -CAR.inner, pts: [[CAR.bulkhead, 0.22], [6.04, 0.22], [6.04, 0.85], [4.6, CAR.top], [CAR.bulkhead, CAR.top]] })),
  // 지붕: 앞은 낮고 뒤 차체로 갈수록 두꺼운 장갑판
  box('hull', (CAR.bulkhead + CAR.lip) / 2, (CAR.roof + CAR.top) / 2, 0, CAR.lip - CAR.bulkhead, CAR.top - CAR.roof, CAR.inner * 2, HULL),
  box('hull', (CAR.bulkhead + CAR.lip) / 2, CAR.top + 0.03, 0, CAR.lip - CAR.bulkhead + 0.1, 0.06, CAR.outer * 2 + 0.06, TRIM),
  // 지붕 위장 얼룩
  box('hull', -2.9, CAR.top + 0.05, 0.9, 1.9, 0.03, 1.6, GREEN, { fine: true }), box('hull', 1.4, CAR.top + 0.05, -0.85, 1.8, 0.03, 1.7, BROWN, { fine: true }),
  ...SIDES.flatMap((s): Part[] => [
    // 옆 철갑판과 위장 얼룩, 궤도 덮개(skirt), 푸른 식별 띠
    ...span(-2.75, 3.4, 1.52).map((x, i) => box('hull', x, 1.72, s * (CAR.outer + 0.05), 1.42, 1.06, 0.1, i % 2 ? HULL : TRIM, { rx: s * 0.05 })),
    ...CAMO.map(([x, y, w, h, c]) => box('hull', x, y, s * (CAR.outer + 0.115), w, h, 0.05, c, { rx: s * 0.05, fine: true })),
    box('band', 0.3, 2.62, s * (CAR.outer + 0.03), 7, 0.24, 0.06, BLUE),
    // 궤도 위를 덮는 궤도 스커트: 앞은 경사지고 뒤는 수직인 판과 고정 철몰이
    ...span(-4.4, 4.6, 1.5).map((x, i) => box('hull', x, 1.32, s * (CAR.track - 0.02), 1.42, 0.42, 0.08, i % 2 ? GREEN : HULL, { fine: true })),
    ...span(-3.9, 4.1, 1.6).map((x) => box('fitting', x, 1.32, s * (CAR.track + 0.03), 0.1, 0.16, 0.05, STEEL, { fine: true })),
    box('hull', 0, 1.13, s * RUN, 11.3, 0.08, CAR.track - CAR.outer + 0.04, DARK),
    box('hull', -5.7, 0.98, s * RUN, 0.5, 0.08, CAR.track - CAR.outer, DARK, { rz: 0.5 }),
    // 궤도: 아랫줄, 윗줄, 앞뒤로 감아 오르는 두 토막과 흙막이 판
    box('track', 0.05, 0.09, s * RUN, 8.7, 0.16, 0.42, RUBBER), box('track', 0.1, 1, s * RUN, 10, 0.1, 0.42, RUBBER),
    box('track', -4.86, 0.24, s * RUN, 1.15, 0.14, 0.42, RUBBER, { rz: -0.42 }), box('track', 4.92, 0.2, s * RUN, 1.05, 0.14, 0.42, RUBBER, { rz: 0.32 }),
    cyl('track', SPROCKET.x, SPROCKET.y, s * RUN, SPROCKET.r, 0.4, 'z', RUBBER, { seg: 12 }), cyl('track', IDLER.x, IDLER.y, s * RUN, IDLER.r, 0.4, 'z', RUBBER, { seg: 12 }),
    ...span(-4.1, 4.3, 0.42).map((x) => box('track', x, 0.02, s * RUN, 0.12, 0.07, 0.46, 0x191b18, { fine: true })),
    ...WHEELS.map((x) => cyl('wheel', x, 0.48, s * RUN, 0.36, 0.38, 'z', DARK, { seg: 12 })),
    ...[...WHEELS.map((x) => [x, 0.48] as const), [SPROCKET.x, SPROCKET.y] as const, [IDLER.x, IDLER.y] as const].map(([x, y]) => cyl('wheel', x, y, s * (CAR.track - 0.03), 0.15, 0.08, 'z', STEEL, { seg: 8, fine: true })),
    // 옆의 환기구(루버)와 장구류: 통풍 그릴, 삽·곡괭이 손잡이, 접은 천막, 연료통, 견인 밧줄
    box('fitting', 2.95, 2.02, s * (CAR.outer + 0.12), 1.05, 0.52, 0.14, DARK, { fine: true }),
    ...span(2.55, 3.35, 0.2).map((x) => box('fitting', x, 2.02, s * (CAR.outer + 0.2), 0.07, 0.44, 0.04, STEEL, { fine: true })),
    box('fitting', -1.4, 2.05, s * (CAR.outer + 0.14), 0.09, 2.1, 0.07, 0x6d5a3d, { rz: 0.06, fine: true }),
    box('fitting', -1.75, 2.05, s * (CAR.outer + 0.14), 0.07, 1.9, 0.22, 0x59594f, { fine: true }),
    cyl('fitting', 0.9, 2.08, s * (CAR.outer + 0.2), 0.19, 0.86, 'x', 0x6c5f45, { seg: 8, fine: true }),
    ...span(0.72, 1.08, 0.36).map((x) => box('fitting', x, 2.08, s * (CAR.outer + 0.2), 0.05, 0.42, 0.42, 0x54492f, { fine: true })),
    box('fitting', 3.6, 2.5, s * (CAR.outer + 0.1), 1.2, 0.08, 0.12, STEEL, { fine: true }),
    box('fitting', -3.3, 1.0, s * (CAR.outer + 0.14), 0.42, 0.56, 0.28, 0x4b5236, { fine: true }),
    // 앞 전조등, 견인 고리, 옆의 배기통과 연막 발사통
    cyl('fitting', -5.35, 1.98, s * 1.95, 0.15, 0.24, 'x', TRIM, { seg: 8, fine: true }), box('fitting', -5.49, 1.98, s * 1.95, 0.03, 0.18, 0.18, 0xffe9b0, { glow: 2, fine: true }),
    box('fitting', -6.04, 0.98, s * 1.5, 0.16, 0.22, 0.12, STEEL, { fine: true }),
    ...span(0, 2, 1).map((i) => cyl('fitting', -3.2 + i * 0.26, CAR.top + 0.2, s * 2.2, 0.08, 0.34, 'y', DARK, { seg: 6, fine: true })),
    cyl('mast', 3.7, CAR.top + 1.5, s * 2, 0.03, 3, 'y', 0x202428, { seg: 4 }), cyl('mast', 3.7, CAR.top + 0.12, s * 2, 0.09, 0.24, 'y', DARK, { seg: 6, fine: true }),
    // 뒤쪽 물분사 추진구(워터젯): 굵은 관과 젖힌 노즐, 그물 덮개
    cyl('fitting', 5.75, 0.78, s * 1.55, 0.36, 0.7, 'x', DARK, { seg: 10 }),
    cyl('fitting', 6.16, 0.7, s * 1.55, 0.3, 0.16, 'x', 0x1a1c19, { seg: 10, fine: true }),
    box('fitting', 5.98, 0.3, s * 1.55, 0.2, 0.5, 0.56, HULL, { fine: true }),
    ...span(-0.2, 0.2, 0.2).map((dz) => box('fitting', 6.24, 0.7, s * 1.55 + dz, 0.03, 0.46, 0.04, STEEL, { fine: true })),
  ]),
  // 앞 파수판(트림 베인): 상륙할 때 접혀 있다가 펼쳐지는 넓은 판과 힌지·버팀대
  box('vane', -6.45, 1.42, 0, 0.1, 1.72, 4.5, TRIM, { rz: 0.5 }), box('vane', -6.86, 2.16, 0, 0.16, 0.14, 4.6, DARK, { rz: 0.5 }),
  ...[-1.6, 0, 1.6].map((z) => box('vane', -6.2, 1.62, z, 0.72, 0.09, 0.12, STEEL, { rz: -0.35 })),
  ...[-1.95, 1.95].map((z) => box('vane', -6.62, 1.72, z, 0.06, 1.5, 0.5, GREEN, { rz: 0.5, fine: true })),
  cyl('vane', -6.02, 2.02, 0, 0.05, 4.4, 'z', STEEL, { seg: 8, fine: true }),
  // 배기와 냉각 그릴
  cyl('exhaust', 0.4, CAR.top + 0.34, -2.05, 0.17, 0.95, 'x', 0x4b4034, { seg: 8 }), box('exhaust', 0.9, CAR.top + 0.16, -2.05, 0.3, 0.3, 0.42, DARK), box('exhaust', 2.1, CAR.top + 0.09, -1.95, 1.3, 0.08, 0.7, 0x262a22, { fine: true }),
  // 포탑: 낮고 각진 1인승 포탑 해치, 기관총과 유탄 발사기, 탄약통과 조준경
  cyl('turret', -0.1, CAR.top + 0.12, 1.25, 0.86, 0.24, 'y', DARK, { seg: 12 }), box('turret', -0.05, CAR.top + 0.52, 1.25, 1.35, 0.58, 1.2, HULL),
  box('turret', -0.75, CAR.top + 0.5, 1.25, 0.36, 0.46, 0.9, GREEN, { rz: 0.35 }), box('turret', 0.5, CAR.top + 0.55, 0.78, 0.5, 0.4, 0.22, BROWN, { fine: true }),
  cyl('turret', -1.75, CAR.top + 0.54, 1.25, 0.055, 1.9, 'x', RUBBER, { seg: 7 }), cyl('turret', -2.72, CAR.top + 0.54, 1.25, 0.09, 0.2, 'x', DARK, { seg: 7, fine: true }),
  cyl('turret', -1.5, CAR.top + 0.62, 1.62, 0.07, 1.15, 'x', 0x23261f, { seg: 8, fine: true }), cyl('turret', -1.9, CAR.top + 0.62, 1.62, 0.095, 0.26, 'x', DARK, { seg: 8, fine: true }),
  box('turret', -0.1, CAR.top + 0.9, 1.25, 0.3, 0.2, 0.36, 0x24323d, { fine: true }), box('turret', -0.05, CAR.top + 0.84, 0.62, 0.84, 0.5, 0.16, DARK, { fine: true }),
  cyl('turret', 0.36, CAR.top + 0.86, 1.25, 0.09, 0.2, 'y', STEEL, { seg: 8, fine: true }),
  // 지붕 해치: 앞의 둥근 것은 열려 있고 뒤의 두 짝은 닫혀 있다
  cyl('hatch', -1.7, CAR.top + 0.08, 0.1, 0.56, 0.16, 'y', DARK, { seg: 14 }), box('hatch', -1.05, CAR.top + 0.52, 0.1, 0.08, 0.98, 0.98, TRIM, { rz: -0.2 }),
  box('hatch', -1.08, CAR.top + 0.72, 0.1, 0.52, 0.36, 0.06, 0x1f2a30, { rz: -0.2, fine: true }),
  ...SIDES.map((s) => box('hatch', 2.4, CAR.top + 0.09, s * 0.62, 2.7, 0.08, 1.14, TRIM)), ...SIDES.map((s) => box('hatch', 2.4, CAR.top + 0.16, s * 0.2, 0.5, 0.06, 0.08, STEEL, { fine: true })),
  // 지붕 위 장구류: 접은 천막과 구명 부기, 안테나 받침
  cyl('fitting', -2.6, CAR.top + 0.17, -1.2, 0.17, 1.3, 'x', 0x6c5f45, { seg: 8, fine: true }), box('fitting', -2.6, CAR.top + 0.2, -1.2, 1.32, 0.05, 0.38, 0x54492f, { fine: true }),
  box('fitting', 3.55, CAR.top + 0.14, 1.55, 0.62, 0.2, 0.5, 0x5e623f, { fine: true }),
];

/** 후방 램프 한 짝. 경첩이 원점이고 다 내려오면 +x로 눕는다. 윗면(+y)이 안쪽이다. 위장 도색과 미끄럼 방지 턱. */
export const RAMP_PARTS: readonly Part[] = [
  box('ramp', CRAFT.ramp / 2, -0.09, 0, CRAFT.ramp, 0.18, CAR.inner * 2 - 0.02, HULL), box('ramp', CRAFT.ramp / 2, -0.2, 0, CRAFT.ramp - 0.5, 0.06, 3.4, GREEN),
  ...span(0.35, 2.8, 0.35).map((x) => box('ramp', x, 0.03, 0, 0.09, 0.06, CAR.inner * 2 - 0.5, DARK)),
  ...SIDES.map((s) => box('ramp', CRAFT.ramp / 2, 0.05, s * (CAR.inner - 0.12), CRAFT.ramp, 0.12, 0.14, 0xd8a53a)),
  box('ramp', 2.2, 0.06, 0, 0.5, 0.08, 1, STEEL),
  // 위장 얼룩과 램프 밖으로 나가는 손잡이 사슬
  box('ramp', 0.85, 0.045, 0.85, 0.6, 0.05, 1.1, BROWN, { fine: true }), box('ramp', 1.95, 0.045, -0.9, 0.55, 0.05, 0.95, GREEN, { fine: true }),
  ...SIDES.map((s) => box('ramp', CRAFT.ramp - 0.25, 0.02, s * 1.7, 0.1, 0.07, 0.3, STEEL, { fine: true })),
];

const [LINER, SHADE, OLIVE, CANVAS] = [0x59635d, 0x39413d, 0x4e5a3d, 0x6c5f45] as const;
const RIBS = span(-2.9, 4, 1.15);
/** 실내: 격벽과 갈비, 마주 보는 긴 의자, 손잡이 끈과 사슬, 배관과 대갈못, 무전기, 붉은 실내등 */
export const CABIN_PARTS: readonly Part[] = [
  box('floor', 1.25, CRAFT.deck + 0.01, 0, 9.5, 0.04, CAR.inner * 2, SHADE), ...span(-3, 5.6, 0.6).map((x) => box('floor', x, CRAFT.deck + 0.04, 0, 0.08, 0.03, 2.6, LINER)),
  box('wall', (CAR.bulkhead + CAR.lip) / 2, CAR.roof - 0.03, 0, CAR.lip - CAR.bulkhead, 0.06, CAR.inner * 2, SHADE), box('wall', CAR.bulkhead + 0.03, 1.5, 0, 0.06, 2.4, CAR.inner * 2, LINER),
  // 앞 격벽: 조종석으로 난 좁은 문과 계기 불빛
  box('wall', CAR.bulkhead + 0.07, 1.35, -0.15, 0.04, 1.8, 0.8, 0x161a19), ...[0x7dff9a, 0xffc45a, 0x7dff9a].map((c, i) => box('lamp', CAR.bulkhead + 0.1, 1.72 + i * 0.12, -0.35 + i * 0.16, 0.02, 0.05, 0.05, c, { glow: 2.2 })),
  ...SIDES.flatMap((s): Part[] => [
    { k: 'prism', tag: 'wall', c: LINER, z0: s * CAR.inner - 0.03, z1: s * CAR.inner + 0.03, pts: [[CAR.bulkhead, 0.3], [6, 0.3], [6, 0.8], [4.5, CAR.roof], [CAR.bulkhead, CAR.roof]] },
    box('bench', (CAR.bench.x0 + CAR.bench.x1) / 2, CAR.bench.y - 0.05, s * 1.83, CAR.bench.x1 - CAR.bench.x0, 0.1, 0.66, CANVAS), box('bench', (CAR.bench.x0 + CAR.bench.x1) / 2, 1.42, s * 2.13, CAR.bench.x1 - CAR.bench.x0, 0.6, 0.08, CANVAS),
    ...RIBS.map((x) => box('bench', x, 0.52, s * 1.62, 0.07, 0.46, 0.07, SHADE)),
    ...RIBS.flatMap((x): Part[] => [box('rib', x + 0.5, 1.5, s * 2.16, 0.1, 2.4, 0.12, SHADE), box('rib', x + 0.5, CAR.roof - 0.1, s * 1.1, 0.1, 0.14, 2.1, SHADE)]),
    ...RIBS.flatMap((x) => [0.95, 1.85, 2.3].map((y) => box('rivet', x + 0.5, y, s * 2.09, 0.045, 0.045, 0.03, STEEL))),
    // 천장 손잡이와 끈, 배관
    cyl('pipe', 0.4, 2.42, s * 1.28, 0.025, 7.4, 'x', STEEL, { seg: 6 }), cyl('pipe', 0.4, 2.54, s * 1.98, 0.06, 7.6, 'x', 0x7b4a36, { seg: 7 }), cyl('pipe', 0.4, 2.36, s * 2.06, 0.035, 7.6, 'x', 0x8d8a52, { seg: 6 }),
    ...RIBS.flatMap((x): Part[] => [box('strap', x + 0.1, 2.26, s * 1.28, 0.045, 0.3, 0.02, CANVAS), box('strap', x + 0.1, 2.09, s * 1.28, 0.16, 0.05, 0.03, SHADE)]),
    // 램프를 미는 유압 실린더와 늘어진 사슬
    cyl('piston', 4.55, 0.86, s * 2.08, 0.075, 1.5, 'x', 0x2c3230, { seg: 8 }), cyl('piston', 5.45, 0.86, s * 2.08, 0.04, 0.7, 'x', 0xd7dcda, { seg: 8 }),
    ...span(0, 7, 1).map((i) => box('chain', 4.3 - i * 0.09, 2.42 - i * 0.13, s * 2.02, i % 2 ? 0.03 : 0.08, 0.13, i % 2 ? 0.08 : 0.03, STEEL)),
  ]),
  // 무전기와 탄약통, 소화기
  box('radio', -3.2, 1.98, 1.72, 0.4, 0.42, 0.6, OLIVE), box('radio', -2.98, 2.04, 1.62, 0.02, 0.12, 0.2, 0xffb34a, { glow: 1.8 }), box('radio', -2.98, 1.88, 1.84, 0.03, 0.16, 0.16, 0x15191a), cyl('radio', -2.98, 1.7, 1.55, 0.02, 0.5, 'y', RUBBER, { seg: 5 }),
  box('fitting', -3.1, 0.52, -1.1, 0.5, 0.36, 0.34, OLIVE), box('fitting', -3.1, 0.86, -1.12, 0.44, 0.3, 0.3, 0x59633f), cyl('fitting', -3.25, 1.2, -1.95, 0.11, 0.5, 'y', 0xa33226, { seg: 8 }),
  // 붉은 실내등 셋
  ...[-2.2, 0.6, 3.4].flatMap((x): Part[] => [box('lamp', x, CAR.roof - 0.1, 0, 0.42, 0.08, 0.2, SHADE), box('lamp', x, CAR.roof - 0.16, 0, 0.34, 0.05, 0.13, 0xff3a22, { glow: 3.2 })]),
];
/** 실내등의 자리: 셰이더가 여기서 붉은 빛을 퍼뜨린다 */
export const LAMPS: readonly number[] = CABIN_PARTS.filter((p): p is Box => p.k === 'box' && p.tag === 'lamp' && p.c === 0xff3a22).map((p) => p.x);

/** 마주 앉은 분대원: 몸통과 다리, 무릎 사이에 세워 든 소총. 원점은 의자 앞 바닥, 얼굴은 +z를 본다. */
const [CLOTH, VEST, SKIN, GUN] = [0x3f5872, 0x2c3b4c, 0x8b6a54, 0x1c1f22] as const;
export const MATE_PARTS: readonly Part[] = [
  box('torso', 0, 0.78, -0.12, 0.46, 0.6, 0.27, CLOTH, { rx: 0.1 }), box('torso', 0, 0.82, 0.03, 0.42, 0.42, 0.12, VEST, { rx: 0.1 }), box('torso', 0, 0.86, -0.32, 0.38, 0.5, 0.14, VEST), ...[-0.13, 0, 0.13].map((x) => box('torso', x, 0.72, 0.11, 0.1, 0.16, 0.06, SHADE)),
  ...SIDES.flatMap((s): Part[] => [
    box('leg', s * 0.13, 0.52, 0.12, 0.17, 0.17, 0.52, CLOTH), box('leg', s * 0.14, 0.24, 0.36, 0.14, 0.46, 0.15, CLOTH), box('leg', s * 0.14, 0.05, 0.42, 0.13, 0.1, 0.28, GUN), box('leg', s * 0.14, 0.44, 0.42, 0.13, 0.13, 0.06, VEST),
    box('arm', s * 0.28, 0.86, -0.02, 0.13, 0.36, 0.15, CLOTH, { rx: -0.35 }), box('arm', s * 0.19, 0.72, 0.21, 0.11, 0.12, 0.34, CLOTH, { ry: s * -0.5 }), box('arm', s * 0.07, 0.74, 0.36, 0.08, 0.1, 0.09, GUN),
  ]),
  box('rifle', 0, 0.78, 0.38, 0.05, 0.62, 0.075, GUN), box('rifle', 0, 0.28, 0.36, 0.045, 0.36, 0.11, GUN), box('rifle', 0, 0.66, 0.46, 0.035, 0.12, 0.16, 0x2b2f33), cyl('rifle', 0, 1.24, 0.38, 0.014, 0.42, 'y', GUN, { seg: 6 }), cyl('rifle', 0, 1.45, 0.38, 0.024, 0.08, 'y', GUN, { seg: 6 }),
];
/** 헬멧과 얼굴. 원점은 목이라 끄덕이면 여기서 돈다. */
export const HEAD_PARTS: readonly Part[] = [
  cyl('head', 0, 0.04, 0, 0.06, 0.12, 'y', SKIN, { seg: 7 }), box('head', 0, 0.17, 0.02, 0.17, 0.2, 0.19, SKIN), box('head', 0, 0.12, 0.06, 0.18, 0.1, 0.15, VEST),
  cyl('head', 0, 0.28, -0.01, 0.155, 0.13, 'y', CLOTH, { seg: 10 }), cyl('head', 0, 0.36, -0.01, 0.115, 0.05, 'y', CLOTH, { seg: 10 }), box('head', 0, 0.23, 0.13, 0.25, 0.04, 0.12, CLOTH), box('head', 0, 0.21, 0.115, 0.19, 0.06, 0.03, 0x14181b), ...SIDES.map((s) => box('head', s * 0.15, 0.2, 0, 0.04, 0.12, 0.1, VEST)),
];
export const NECK = { y: 1.1, z: -0.08 } as const;

export interface Mate {
  x: number;
  side: 1 | -1;
  /** 고개를 끄덕이는 박자의 어긋남 */
  phase: number;
}
/** 앉은 사람들. 플레이어(오른쪽 앞에서 첫째)의 자리는 비워 둔다. */
export const MATES: readonly Mate[] = [...[-2.35, -1.25, -0.1, 1.05, 2.2].map((x, i): Mate => ({ x, side: -1, phase: i * 1.7 })), ...[-1.2, 0, 1.15, 2.3].map((x, i): Mate => ({ x, side: 1, phase: 0.8 + i * 2.1 }))];
/** 고개의 각도: 차체의 흔들림에 맞춰 끄덕이고, 이따금 서로를 본다. brace: 충격에 웅크리는 정도 0..1 */
export function nodAt(m: Mate, time: number, brace = 0): { pitch: number; yaw: number; lean: number } {
  const look = Math.max(0, Math.sin(time * 0.37 + m.phase * 2.3) - 0.72) * 2.4;
  return { pitch: 0.16 + Math.sin(time * 1.5 + m.phase) * 0.07 + Math.sin(time * 5.1 + m.phase * 3) * 0.018 + brace * 0.42, yaw: look * (m.phase % 2 > 1 ? 1 : -1), lean: Math.sin(time * 0.95 + m.phase * 0.2) * 0.035 + brace * 0.16 };
}

/** 부품을 감싸는 상자 */
export function boundsOf(parts: readonly Part[]): { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number } {
  const b = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity, z0: Infinity, z1: -Infinity };
  const add = (x: number, y: number, z: number): void => {
    b.x0 = Math.min(b.x0, x); b.x1 = Math.max(b.x1, x);
    b.y0 = Math.min(b.y0, y); b.y1 = Math.max(b.y1, y);
    b.z0 = Math.min(b.z0, z); b.z1 = Math.max(b.z1, z);
  };
  for (const p of parts) {
    if (p.k === 'prism') for (const [x, y] of p.pts) for (const z of [p.z0, p.z1]) add(x, y, z);
    else {
      const [w, h, d] = p.k === 'box' ? [p.w, p.h, p.d] : [p.axis === 'x' ? p.len : p.r * 2, p.axis === 'y' ? p.len : p.r * 2, p.axis === 'z' ? p.len : p.r * 2];
      // 옆으로 기운 판은 z축 회전만 넉넉히 감싼다
      const r = p.k === 'box' ? Math.abs(p.rz ?? 0) : 0;
      const [hw, hh] = [(w * Math.cos(r) + h * Math.sin(r)) / 2, (h * Math.cos(r) + w * Math.sin(r)) / 2];
      for (const s of SIDES) add(p.x + s * hw, p.y + s * hh, p.z + (s * d) / 2);
    }
  }
  return b;
}
