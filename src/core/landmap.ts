import { CAR } from './assaultcar';
import { STAGES } from './frontline';
import { CRAFT, CRAFTS } from './landing';
import { Builder, CON, GLASS, grassiness, HALF_X, HALF_Z, LIT, shade, STEEL, type Layout } from './layout';
import { smooth } from './math';
import type { RampDir } from './solids';

/**
 * 해안 상륙작전 맵. 서쪽 바다 → 젖은 모래 → 방벽과 토치카 → 돌파구 뒤 진지 → 절벽 위 관측소.
 * 시가전과 같은 Builder로 만들어 충돌·그래픽·미니맵·길찾기가 한 데이터에서 나온다.
 */
/** 물가. 이보다 서쪽은 발이 잠기는 얕은 바다다. */
export const SHORE = -50;
/** 걸어 나갈 수 있는 서쪽 끝 (부표 줄) */
export const WADE = -67;
/** 방벽의 앞면과 뒷면 */
export const WALL = { x0: -4.6, x1: -3, h: 3.4 } as const;
/** 절벽의 앞면과 높이 */
export const CLIFF = { x: 40, y: 6 } as const;

/** 옆 울타리 너머 모래밭: 둘레의 상륙정이 닿는 곳. 걸어 들어갈 수 없어 충돌체는 없다. */
export const FLANK = { x1: -20, z: 200 } as const;
/** 바닥판이 끝나는 바다 밑. 더 나가면 물결의 골 위로 모래가 드러난다. */
export const SEABED = -62;
/** 그 모래밭이 적의 비탈로 오르는 높이. 바닥판이 덮는 물가 쪽은 판 아래로 숨긴다. */
export const flankRise = (x: number): number => 2.6 * smooth(-24, -10, x) - 0.5;

const ROCK = 0x857663;
const CONCRETE = 0x9b958a;
const SAND = 0xb99a6c;

const POINTS = [
  { x: -26, y: 0, z: 0, r: 9 },
  { x: 12, y: 0, z: 0, r: 10 },
  { x: 58, y: CLIFF.y, z: 0, r: 9 },
].map((p, i) => ({ ...p, id: STAGES[i]!.point, name: STAGES[i]!.place }));

/** 단계마다: 해변 → 방벽 앞 → 절벽 입구 / 방벽 뒤 → 절벽 위 → 지휘 벙커 옆 */
const SPAWNS = [
  { ally: { x: -43, y: 0, z: 0 }, enemy: { x: 8, y: 0, z: 0 } },
  { ally: { x: -12, y: 0, z: 0 }, enemy: { x: 50, y: CLIFF.y, z: -8 } },
  { ally: { x: 30, y: 0, z: -9 }, enemy: { x: 72, y: CLIFF.y, z: 16 } },
];

/** 걸어 올라가는 경사로: 쐐기 충돌체 + 기울인 상판 + 속을 채운 계단식 옹벽 */
function slope(b: Builder, x0: number, z0: number, x1: number, z1: number, h: number, dir: RampDir, c: number): void {
  const alongX = dir[0] === 'x';
  const up = dir[1] === '+' ? 1 : -1;
  const [cx, cz] = [(x0 + x1) / 2, (z0 + z1) / 2];
  const [len, wid] = alongX ? [x1 - x0, z1 - z0] : [z1 - z0, x1 - x0];
  const tilt = Math.atan2(h, len);
  const L = Math.hypot(h, len);
  b.solid(cx, 0, cz, x1 - x0, h, z1 - z0, 'concrete', dir);
  if (alongX) b.vis(cx, h / 2 - 0.3, cz, L, 0.3, wid, c, { rz: up * tilt });
  else b.vis(cx, h / 2 - 0.3, cz, wid, 0.3, L, c, { rx: -up * tilt });
  const n = Math.ceil(len / 1.6);
  for (let i = 0; i < n; i++) {
    const u = (i + 0.5) / n;
    const top = h * (u - 0.5 / n) - 0.2;
    if (top < 0.1) continue;
    const at = up * len * (u - 0.5);
    if (alongX) b.vis(cx + at, 0, cz, len / n, top, wid - 0.06, shade(c, 0.86));
    else b.vis(cx, 0, cz + at, wid - 0.06, top, len / n, shade(c, 0.86));
  }
}

/** 엄폐가 되는 모래 둔덕 (넘어 다닐 수 있다) */
function berm(b: Builder, x: number, z: number, len: number): void {
  const H = 1.15;
  const W = 2.6;
  b.solid(x - W / 2, 0, z, W, H, len, 'sand', 'x+');
  b.solid(x + W / 2, 0, z, W, H, len, 'sand', 'x-');
  const tilt = Math.atan2(H, W);
  const L = Math.hypot(H, W);
  for (const s of [-1, 1]) b.vis(x + (s * W) / 2, H / 2 - 0.42, z, L, 0.4, len, SAND, { rz: -s * tilt });
  for (const s of [-1, 1]) for (const k of [0.25, 0.6]) b.vis(x, 0, z + s * (len / 2 - 0.1), W * 2 * (1 - k), H * k, 0.4, shade(SAND, 0.9));
}

/** 삼각 장애물: 엇갈린 강철 빔 셋 */
function hedgehog(b: Builder, x: number, z: number): void {
  const turn = b.rng() * 3;
  b.solid(x, 0, z, 1.1, 1.2, 1.1, 'metal');
  for (let i = 0; i < 3; i++) b.vis(x, 0.56, z, 2.1, 0.17, 0.17, i ? 0x5d4a3f : 0x6b5344, { ry: turn + (i * Math.PI * 2) / 3, rz: 0.72 });
}

/** 토치카 몸체: 두꺼운 벽, 처마, 총안. 서쪽을 본다. */
function pillbox(b: Builder, id: string, x: number, y: number, z: number, offAt: number): void {
  const [W, H, D] = [4.6, 2.9, 5];
  const cx = x + W / 2;
  const solid = b.solid(cx, y, z, W, H, D, 'concrete');
  b.vis(cx, y, z, W, 1.2, D, CONCRETE, { brick: true });
  b.vis(cx + 0.15, y + 1.2, z, W - 0.3, 0.75, D - 0.3, 0x15171b);
  b.vis(cx, y + 1.95, z, W, 0.75, D, shade(CONCRETE, 1.05), { brick: true });
  b.vis(cx - 0.1, y + 2.7, z, W + 0.5, 0.35, D + 0.5, shade(CONCRETE, 0.82));
  for (const s of [-1, 1]) b.vis(cx, y + 1.2, z + s * (D / 2 - 0.55), W, 0.75, 1.1, CONCRETE);
  b.vis(cx + 1.2, y + 1.2, z, 2.2, 0.75, D, CONCRETE);
  for (const s of [-1, 1]) b.vis(x - 0.35, y, z + s * 1.7, 0.7, 0.9, 1.5, shade(SAND, 0.92), { rz: 0.06 });
  b.out.coast!.pillboxes.push({ id, x: x - 0.45, y: y + 1.6, z, yaw: Math.PI / 2, solid, offAt });
}

function sea(b: Builder): void {
  b.solid(WADE - 0.3, 0, 0, 0.6, 40, HALF_Z * 2, 'metal');
  for (let z = -HALF_Z + 4; z < HALF_Z; z += 8) {
    b.cyl(WADE - 0.6, 0.05, z, 0.32, 0.42, 0.5, 0xd2622a, 8);
    b.cyl(WADE - 0.6, 0.55, z, 0.05, 0.05, 0.7, 0xd9d3c4, 5);
  }
  // 상륙돌격차의 충돌체. 뱃머리(-x)를 해변(+x)에 둔 채 서고, 후방 램프가 서쪽(바다 쪽)으로 내려온다.
  // 겉모습은 움직여야 하므로 view가 따로 그린다.
  const { len, wid, deck, wall, ramp } = CRAFT;
  for (const c of CRAFTS) {
    b.solid(c.x, 0, c.z, len, deck, wid, 'metal');
    for (const s of [-1, 1]) b.solid(c.x, 0, c.z + s * (wid / 2 - 0.13), len, wall, 0.26, 'metal');
    b.solid(c.x + len / 2 - 1.2, 0, c.z, 2.4, 3, wid, 'metal');
    b.solid(c.x - (len + ramp) / 2, 0, c.z, ramp, deck, wid - 0.6, 'metal', 'x+');
  }
  // 물결을 막는 말뚝 줄
  for (const z of [-46, 46]) {
    for (let x = -62; x <= -37; x += 1.6) {
      const h = 1 + b.rng() * 0.9;
      b.cyl(x, -0.1, z + (b.rng() - 0.5) * 0.3, 0.2, 0.24, h, b.rng() < 0.5 ? 0x5f4a38 : 0x6f5742, 6);
    }
    b.solid(-49.6, 0, z, 25.6, 1.5, 0.6, 'wood');
  }
}

function beach(b: Builder): void {
  for (const [x, z] of [
    [-45, -20], [-44.6, -11], [-45.4, 11.5], [-44.8, 20.5], [-45, 37], [-45.4, -37],
    [-39, -26], [-38.6, 27], [-39.5, -42], [-39, 42], [-31, -9.5], [-31.4, 9.8],
    [-24, -18], [-23.6, 18.5], [-24.4, -36], [-24, 37],
  ] as const) hedgehog(b, x + (b.rng() - 0.5), z + (b.rng() - 0.5));
  const wires = b.out.coast!.wires;
  for (const [x, z0, z1] of [
    [-35, -46, -36], [-35.4, -31, -20], [-35, -14, -6.5], [-35, 6.5, 14], [-35.4, 20, 31], [-35, 36, 46],
    [-15.5, -50, -40], [-15, -34, -25], [-15.5, -17, -9], [-15.5, 9, 17], [-15, 25, 34], [-15.5, 40, 50],
  ] as const) wires.push({ x0: x - 0.7, z0, x1: x + 0.7, z1 });
  for (const s of [-1, 1]) {
    berm(b, -40.5, 16 * s, 8);
    berm(b, -28.5, 28 * s, 9);
    b.sandbags(-38, 5.5 * s, 'z', 3.8, 5);
    b.sandbags(-31.5, 3.4 * s, 'z', 3.4, 5);
    b.sandbags(-21, 6.5 * s, 'z', 4.4, 5);
    b.sandbags(-32, 18 * s, 'z', 3.8, 5);
    b.sandbags(-19, 25 * s, 'z', 3.8, 5);
    b.sandbags(-9.5, 7 * s, 'x', 3.4, 5);
    b.sandbags(-39, 33 * s, 'z', 3.8, 5);
    b.crate(-27.8, 6.6 * s, 1.3);
    b.crate(-26.5, 6.9 * s, 1);
    b.crate(-27.6, 6.6 * s, 0.9, 1.3);
    b.crate(-20.4, 13.6 * s, 1.3);
    b.crate(-10.5, 11.5 * s, 1.2);
    for (const [x, z] of [[-24.6, 8.8], [-25.3, 9.2], [-18.4, 12], [-33, 24.4], [-12.4, 21.5], [-10, 13.2]] as const) b.barrel(x, z * s);
  }
  b.sandbags(-26, 0, 'z', 3, 5);
  b.truck(-22.5, 33.5, 'x', 0x4a3f3a, 0x3a322e, -1);
  b.car(-33, -40.5, 'x', 0x5d5a50, true);
  b.car(-11, -31, 'z', 0x5d5a50, true);
  for (const [x, z, s] of [
    [-47, -50, 2.2], [-43, -52.5, 3], [-36, -52, 2.4], [-46, 51, 2.6], [-40, 53, 3], [-31, 51.5, 2], [-20, 46, 1.2], [-12, -45, 1.3], [-29, 44, 0.9], [-28, -44, 1],
  ] as const) b.rock(x, z, s);
  // 상륙 지점 신호기
  for (const z of [-7.5, 7.5]) {
    b.cyl(-48, 0, z, 0.06, 0.08, 5, 0xcfcac0, 6);
    b.out.flags.push({ x: -48, y: 4.8, z, team: 'ally' });
  }
}

/** 물가의 첫 엄폐물. 램프에서 내린 분대가 숨을 고를 자리다. 다른 배치가 흔들리지 않게 맨 마지막에 놓는다. */
function waterline(b: Builder): void {
  for (const s of [-1, 1]) {
    b.sandbags(-45.5, 3.6 * s, 'z', 3.4, 5);
    if (s > 0) b.sandbags(-42.4, 9.6, 'z', 3.8, 5);
    hedgehog(b, -40.6, 1.7 * s);
    hedgehog(b, -34, 4.6 * s);
  }
}

/**
 * 해변에 멈춰 선 아군 수륙양용 상륙돌격장갑차. 뱃머리를 뭍(+x)에 대고 올라와 그대로 섰다.
 * 겉모습은 view/assaultcar가 플레이어의 차와 같은 부품으로 그린다.
 */
export const WRECKS = [
  { x: -42.5, z: -10.4, burnt: false }, { x: -28, z: 13, burnt: true }, { x: -23.4, z: -12.9, burnt: true },
] as const;
/** 파도에 밀려 올라온 콘크리트 방파제 블록의 한가운데 */
export const BREAKERS = [
  { x: -37.2, z: -2.8 }, { x: -41.6, z: 6.4 }, { x: -33.2, z: -14.6 }, { x: -22.5, z: 3.6 }, { x: -12.9, z: 7.6 }, { x: -32.6, z: -6.6 },
] as const;
const BLOCK = { w: 2.2, h: 1.45 } as const;
/** 방벽 뒤 보급 진지에서 해변을 때리는 박격포 */
export const MORTAR = { x: 16.2, y: 0, z: 0.6 } as const;

/** 장갑차와 방파제 블록의 충돌체. 난수를 쓰지 않고 맨 끝에 붙여, 먼저 놓인 것들은 그대로다. */
function armor(b: Builder): void {
  // -1: 뱃머리가 +x(뭍)를 보고 후방 램프가 -x(바다)로 열린 차. 플레이어가 탄 차와 먼저 올라온 차 모두 같다
  const shell = (x: number, z: number, dir: 1 | -1, open: boolean): void => {
    const slab = (x0: number, x1: number, y0: number, y1: number, half: number, off = 0): void => void b.solid(x + (dir * (x0 + x1)) / 2, y0, z + off, x1 - x0, y1 - y0, half * 2, 'metal');
    const { outer, inner, track, top, roof, bulkhead, lip, nose, vane } = CAR;
    if (!open) slab(bulkhead, 5.9, 0, top, outer);
    else {
      for (const s of [-1, 1]) slab(bulkhead, 4.9, CRAFT.wall, top, (outer - inner) / 2, (s * (outer + inner)) / 2);
      slab(bulkhead, lip, roof, top, outer);
      for (const s of [-1, 1]) slab(CAR.bench.x0, CAR.bench.x1, CRAFT.deck, CAR.bench.y, (CAR.bench.z1 - CAR.bench.z0) / 2, (s * (CAR.bench.z0 + CAR.bench.z1)) / 2);
    }
    for (const s of [-1, 1]) slab(-5.45, 5.6, 0, 1.17, (track - outer) / 2, (s * (track + outer)) / 2);
    // 경사 철갑은 두 층으로 깎는다
    if (!open) {
      slab(-4.75, bulkhead, 0.2, 2.6, outer);
      slab(nose, -4.75, 0.5, 1.9, outer);
    }
    slab(vane, nose, 0.7, 2.2, 2.25);
    slab(-0.8, 0.7, top, top + 0.8, 0.65, 1.25 * dir);
  };
  for (const c of CRAFTS) shell(c.x, c.z, -1, true);
  for (const w of WRECKS) shell(w.x, w.z, -1, false);
  BREAKERS.forEach(({ x, z }, i) => {
    b.solid(x, 0, z, BLOCK.w, BLOCK.h, BLOCK.w, 'concrete');
    b.vis(x, 0, z, BLOCK.w, BLOCK.h - 0.12, BLOCK.w, shade(CONCRETE, 0.86 + (i % 3) * 0.06));
    b.vis(x, BLOCK.h - 0.12, z, BLOCK.w - 0.24, 0.12, BLOCK.w - 0.24, shade(CONCRETE, 1.04));
    for (const s of [-1, 1]) b.vis(x + s * 0.55, BLOCK.h - 0.06, z, 0.08, 0.2, 0.42, 0x5a3f33);
    b.vis(x, 0, z, BLOCK.w + 0.1, 0.34, BLOCK.w + 0.1, 0x5c6a58);
  });
  // 박격포: 받침판과 비스듬한 포신, 두 다리
  const { x, z } = MORTAR;
  b.vis(x + 0.35, 0, z, 0.8, 0.08, 0.8, 0x33383c);
  b.vis(x, 0.02, z, 0.17, 1.35, 0.17, 0x2a2e31, { rz: 0.52 });
  for (const s of [-1, 1]) b.vis(x - 0.5, 0, z + s * 0.22, 0.06, 0.95, 0.06, 0x3c4246, { rz: -0.3, rx: s * 0.2 });
}

function seawall(b: Builder): void {
  const cx = (WALL.x0 + WALL.x1) / 2;
  const w = WALL.x1 - WALL.x0;
  // 가운데가 무너진 돌파구, 양 끝은 배수문이 떨어져 나간 통로
  for (const [z0, z1] of [[-HALF_Z, -40], [-34.5, -6], [6, 35], [40.5, HALF_Z]] as const) {
    const [mid, len] = [(z0 + z1) / 2, z1 - z0];
    b.block(cx, 0, mid, w, WALL.h, len, CONCRETE);
    b.vis(cx - 0.2, WALL.h, mid, w + 0.7, 0.35, len, shade(CONCRETE, 0.82));
    b.vis(cx - 0.55, 0, mid, w + 0.5, 0.8, len, shade(CONCRETE, 0.72));
    for (let z = z0 + 2; z < z1 - 1; z += 4.4) b.vis(WALL.x0 - 0.1, 0.8, z, 0.3, WALL.h - 0.8, 0.5, shade(CONCRETE, 0.9));
  }
  for (const [z, s] of [[-6, 1], [6, -1]] as const) {
    // 부러진 단면과 드러난 철근
    b.block(cx, 0, z + s * 0.5, w, 2.1, 1, shade(CONCRETE, 0.94));
    b.block(cx, 0, z + s * 1.4, w * 0.9, 1, 0.9, shade(CONCRETE, 0.88));
    for (const y of [2.3, 2.7, 3.1]) b.vis(cx, y, z + s * 0.7, 0.05, 0.05, 1.8, 0x5a3f33, { rx: s * (y - 2) * 0.4 });
  }
  for (const [x, z, k, ry, rz] of [[-7.4, -3.6, 1.6, 0.5, 0.25], [-8.8, 3.6, 1.3, 1.1, -0.2], [-1, 3.9, 1.5, 0.3, 0.3], [0.4, -3.8, 1.2, 0.9, -0.3], [-5.8, 4.4, 0.9, 0.2, 0.4]] as const) {
    b.solid(x, 0, z, k * 1.1, k * 0.62, k * 1.1, 'concrete');
    b.vis(x, -0.1, z, k * 1.5, k * 0.6, k, shade(CONCRETE, 0.9), { ry, rz });
  }
  for (let i = 0; i < 60; i++) {
    const s = 0.15 + b.rng() * 0.4;
    b.vis(-9 + b.rng() * 12, -0.04, (b.rng() * 2 - 1) * 6.5, s * 1.5, s * 0.6, s, shade(CONCRETE, 0.75 + b.rng() * 0.3), { ry: b.rng() * 3, rz: (b.rng() - 0.5) * 0.6 });
  }
  pillbox(b, 'P1', -7.4, 0, -20, 2);
  pillbox(b, 'P2', -7.4, 0, 22, 3);
  for (const z of [-11, 11]) {
    b.cyl(cx, WALL.h, z, 0.06, 0.08, 4.4, 0xcfcac0, 6);
    b.out.flags.push({ x: cx, y: WALL.h + 4.2, z, team: 'enemy' });
  }
}

/** 방벽 뒤 보급 진지 */
function breach(b: Builder): void {
  b.house(15, -27, 14, 11, 0xa9a08c, 0xd9d0ba, ['s', 'w'], 'n');
  b.house(14, 28, 14, 11, 0x9aa39a, 0xd9d0ba, ['n', 'w'], 's');
  b.container(26, 16, 0, 'z', CON.green, 6);
  b.container(26, 9, 0, 'x', CON.red, 6, true);
  b.container(6.5, 17, 0, 'x', CON.navy, 6);
  b.container(27.5, -21, 0, 'z', CON.navy, 6);
  b.container(5, -15, 0, 'x', CON.orange, 6);
  b.truck(20, 10.6, 'x', 0x6d4a3a, 0x7d5240, 1);
  b.tent(26.5, 27, 'z', 0x8c4b3a);
  for (const s of [-1, 1]) {
    b.sandbags(5.5, 5 * s, 'z', 4, 5);
    b.sandbags(12, 8.4 * s, 'x', 4.4, 5);
    b.sandbags(18.6, 4.4 * s, 'z', 3.8, 5);
    b.sandbags(3, 36 * s, 'z', 4.2, 5);
    b.jersey(23, 12 * s, 'z', 1);
    b.crate(9.4, 6.4 * s, 1.2);
    b.crate(10.6, 6.9 * s, 0.9);
    b.crate(15.4, 7.4 * s, 1.3);
    for (const [x, z] of [[8.2, 7.6], [20.6, 7], [21.2, 6.4], [2.6, 12.4], [24.4, 24]] as const) b.barrel(x, z * s);
  }
  b.jersey(12, 0, 'z', 1);
  // 감시 망루
  for (const sx of [-1.3, 1.3]) for (const sz of [-1.3, 1.3]) b.block(1.5 + sx, 0, -22 + sz, 0.3, 7, 0.3, 0x6d5137, 'wood');
  b.vis(1.5, 6.8, -22, 3.6, 0.25, 3.6, 0x7d5f40);
  for (const s of [-1, 1]) {
    b.vis(1.5, 7.05, -22 + s * 1.7, 3.6, 0.9, 0.14, 0x6d5137);
    b.vis(1.5 + s * 1.7, 7.05, -22, 0.14, 0.9, 3.6, 0x6d5137);
    for (const q of [-1, 1]) b.vis(1.5 + s * 1.6, 7.9, -22 + q * 1.6, 0.14, 1.4, 0.14, 0x6d5137);
  }
  b.vis(1.5, 9.3, -22, 4.2, 0.2, 4.2, 0x54402d);
  b.lamp(1, -9, 0, 1);
  b.lamp(21, 14, -1, 0);
  b.lamp(22, -13, 0, 1);
}

function cliff(b: Builder): void {
  const { x: X, y: Y } = CLIFF;
  b.solid((X + HALF_X) / 2, 0, 0, HALF_X - X, Y, HALF_Z * 2, 'dirt');
  b.out.coast!.terraces.push({ x0: X, z0: -HALF_Z, x1: HALF_X, z1: HALF_Z, y: Y });
  // 층층이 갈라진 절벽 면
  b.vis(X + 0.55, 0, 0, 1, Y - 0.02, HALF_Z * 2, shade(ROCK, 0.8));
  for (let z = -HALF_Z; z < HALF_Z; ) {
    const w = 1.3 + b.rng() * 2.4;
    const h = 3.4 + b.rng() * 2.6;
    b.vis(X + 0.7 - b.rng() * 0.36, 0, z + w / 2, 1.1, Math.min(Y, h), w, shade(ROCK, 0.86 + b.rng() * 0.26), { ry: (b.rng() - 0.5) * 0.12 });
    if (b.rng() < 0.6) b.vis(X + 0.5 - b.rng() * 0.2, 0, z + w * 0.4, 1.4, 0.8 + b.rng() * 1.8, w * 0.7, shade(ROCK, 0.8 + b.rng() * 0.2), { ry: (b.rng() - 0.5) * 0.3 });
    z += w * 0.94;
  }
  // 오르는 길 셋: 가운데 계단길, 절벽을 따라 도는 남북 진입로
  slope(b, 24, -3, X, 3, Y, 'x+', 0x9a8f7e);
  slope(b, 33.4, -36, X, -14, Y, 'z+', 0x94897a);
  slope(b, 33.4, 12, X, 34, Y, 'z-', 0x94897a);
  b.block((33.4 + X) / 2, 0, -10.6, X - 33.4, Y, 6.8, shade(ROCK, 0.95));
  b.block((33.4 + X) / 2, 0, 8.6, X - 33.4, Y, 6.8, shade(ROCK, 0.95));
  // 낭떠러지 난간
  for (const [z0, z1] of [[-HALF_Z + 1, -37], [-36, -15], [13, 17], [23, 33], [35, HALF_Z - 1]] as const) b.block(X + 0.5, Y, (z0 + z1) / 2, 0.4, 0.95, z1 - z0, CONCRETE);
  pillbox(b, 'P3', X + 0.2, Y, 20, 0);

  // 관측소: 낮은 콘크리트 청사와 둥근 관측탑
  b.block(68.5, Y, 0, 7, 3.4, 10, 0xb0a894);
  b.vis(68.5, Y + 3.4, 0, 7.6, 0.4, 10.6, shade(CONCRETE, 0.8));
  b.vis(64.96, Y, 0, 0.1, 2.3, 1.6, 0x3c4046);
  for (const z of [-3.2, 3.2]) b.vis(64.96, Y + 1.3, z, 0.1, 0.8, 2.2, LIT, { glow: true });
  b.cyl(69, Y + 3.8, 0, 2.5, 2.9, 5.4, 0xc0b8a4, 14);
  b.cyl(69, Y + 9.2, 0, 3.3, 3.3, 0.35, shade(CONCRETE, 0.75), 14);
  b.cyl(69, Y + 9.55, 0, 2.7, 2.7, 1.1, LIT, 14, { glow: true });
  for (let i = 0; i < 7; i++) b.vis(69 + Math.cos((i / 7) * 6.283) * 2.72, Y + 9.5, Math.sin((i / 7) * 6.283) * 2.72, 0.16, 1.25, 0.16, 0x3c4046);
  b.cyl(69, Y + 10.65, 0, 0.6, 3.5, 1.3, 0x6e4438, 14);
  b.cyl(69, Y + 11.9, 0, 0.05, 0.08, 5, STEEL, 5);
  b.vis(69, Y + 16.8, 0, 0.3, 0.3, 0.3, 0xff3b26, { glow: true });
  b.out.lamps.push({ x: 69, y: Y + 17, z: 0, s: 5, r: 0, kind: 1 });

  // 지휘 벙커
  b.block(68, Y, -23, 11, 2.9, 9, shade(CONCRETE, 0.95));
  b.vis(68, Y + 2.9, -23, 11.8, 0.5, 9.8, shade(CONCRETE, 0.74));
  b.vis(68, Y + 3.4, -23, 7, 0.7, 6, shade(CONCRETE, 0.86));
  b.vis(62.46, Y, -20.6, 0.1, 2.2, 1.6, 0x3a2f2a);
  for (const z of [-25.6, -23.4]) b.vis(62.46, Y + 1.5, z, 0.1, 0.35, 1.5, 0x15171b);
  for (const [x, z] of [[62, -12], [55.6, -20.6]] as const) {
    b.cyl(x, Y, z, 0.06, 0.08, 7, 0xcfcac0, 6);
    b.out.flags.push({ x, y: Y + 6.8, z, team: 'enemy' });
  }

  for (const s of [-1, 1]) {
    b.sandbags(52, 4.6 * s, 'z', 4.4, 5, Y);
    b.sandbags(58, 7.6 * s, 'x', 4.4, 5, Y);
    b.sandbags(46.5, 8 * s, 'z', 3.8, 5, Y);
    b.crate(55, 6.8 * s, 1.2, Y);
    b.crate(56.1, 7.1 * s, 0.9, Y);
    b.crate(62.4, 5.4 * s, 1.3, Y);
    b.crate(48.6, 13.4 * s, 1.3, Y);
    for (const [x, z] of [[53.6, 7.6], [63.4, 7.4], [49.6, 12.2], [47, 25]] as const) b.barrel(x, z * s, Y);
    b.sandbags(47.5, 28 * s, 'z', 4.2, 5, Y);
    b.jersey(54, 13.5 * s, 'x', 2, Y);
  }
  b.sandbags(57, 0, 'z', 3, 5, Y);
  b.container(54, 24, 0, 'x', CON.green, 6, false, Y);
  b.container(52, -29, 0, 'z', CON.red, 6, false, Y);
  b.lamp(50, -10, 1, 0, Y);
  b.lamp(61, 12, 0, -1, Y);
}

function rim(b: Builder): void {
  const { x: X, y: Y } = CLIFF;
  for (const s of [-1, 1]) {
    b.solid(0, 0, s * (HALF_Z - 0.3), HALF_X * 2, 40, 0.6, 'concrete');
    for (let x = -34; x < HALF_X; ) {
      const w = 2.4 + b.rng() * 3;
      const h = (x > X ? Y : 0) + 2.6 + b.rng() * 3.4 + Math.min(3, (x + 34) * 0.12);
      b.vis(x + w / 2, 0, s * (HALF_Z + 0.5), w, h, 2.2 + b.rng() * 0.3, shade(ROCK, 0.8 + b.rng() * 0.3), { ry: (b.rng() - 0.5) * 0.12 });
      x += w * 0.93;
    }
    for (let x = -66; x < -34; x += 4) b.cyl(x, 0, s * (HALF_Z - 0.4), 0.16, 0.2, 1.7, 0x5f4a38, 6);
  }
  b.solid(HALF_X - 0.3, 0, 0, 0.6, 40, HALF_Z * 2, 'concrete');
  for (let z = -HALF_Z + 2; z < HALF_Z; z += 4) {
    b.vis(HALF_X - 0.3, Y, z, 0.4, 2.5, 3.94, 0xa39b8e);
    b.vis(HALF_X - 0.3, Y, z - 2, 0.56, 2.9, 0.36, 0x857d72);
  }
  // 절벽 너머 솔바크 시가지의 윤곽. 창문은 바다 쪽 면에만 낸다.
  for (let i = 0; i < 26; i++) {
    const [w, h, d] = [9 + b.rng() * 7, 14 + b.rng() * 18, 9 + b.rng() * 8];
    const [x, z] = [98 + (i % 3) * 15 + b.rng() * 6, -92 + i * 7.4];
    b.vis(x, 0, z, w, h, d, [0x8c7a68, 0x75808a, 0x9a8468, 0x7f7468][i % 4]!);
    for (let y = 9; y < h - 2; y += 3.4) b.vis(x - w / 2, y, z + (b.rng() - 0.5) * d * 0.4, 0.1, 1.2, d * (0.2 + b.rng() * 0.3), b.rng() < 0.6 ? LIT : GLASS, { glow: true });
  }
  b.vis(104, 0, 34, 7, 30, 7, 0xb0664a);
  b.cyl(104, 30, 34, 0.05, 5.4, 7, 0x3d6b73, 4);
  b.cyl(100.4, 25, 34, 2.2, 2.2, 0.2, 0xffdf9c, 14, { rz: Math.PI / 2, glow: true });
}

export function buildLanding(): Layout {
  const b = new Builder();
  Object.assign(b.out, {
    mode: 'landing', points: POINTS, bases: SPAWNS[0], coast: { spawns: SPAWNS, wires: [], pillboxes: [], terraces: [] },
  } satisfies Partial<Layout>);
  sea(b);
  beach(b);
  seawall(b);
  breach(b);
  cliff(b);
  rim(b);

  b.out.smokes.push(
    { x: -22.5, y: 1.6, z: 33.5, s: 1.2, r: 0, kind: 1 },
    { x: -33, y: 1.2, z: -40.5, s: 1, r: 0, kind: 1 },
    { x: -11, y: 1.2, z: -31, s: 0.8, r: 0, kind: 1 },
    { x: 118, y: 14, z: -46, s: 6, r: 0, kind: 0 },
    { x: 126, y: 14, z: 60, s: 5, r: 0, kind: 0 },
  );

  // 뭍의 나무·바위·풀. 모래밭에는 드문드문 마른 풀만 난다.
  const solids = b.out.solids.slice();
  const level = (x: number): number => (x > CLIFF.x ? CLIFF.y : 0);
  const free = (x: number, z: number, m: number): boolean =>
    !solids.some((s) => s.y0 < level(x) + 3 && s.y1 > level(x) + 0.05 && s.y1 < 40 && x > s.x0 - m && x < s.x1 + m && z > s.z0 - m && z < s.z1 + m) &&
    !POINTS.some((p) => Math.hypot(p.x - x, p.z - z) < p.r + m) && !SPAWNS.some((s) => Object.values(s).some((q) => Math.hypot(q.x - x, q.z - z) < 7));
  for (let i = 0, n = 0; i < 400 && n < 30; i++) {
    const x = 2 + b.rng() * (HALF_X - 6);
    const z = (b.rng() * 2 - 1) * (HALF_Z - 3);
    // 절벽 끝은 해변이 내려다보이도록 비워 둔다
    if (!free(x, z, 1.6) || (x > CLIFF.x - 3 && x < CLIFF.x + 8)) continue;
    const s = 0.8 + b.rng() * 0.6;
    b.solid(x, level(x), z, 0.5 * s, 3, 0.5 * s, 'wood');
    b.out.trees.push({ x, y: level(x), z, s, r: b.rng() * 6.28, kind: b.rng() < 0.7 ? 0 : 1 });
    n++;
  }
  for (let i = 0; i < 7000 && b.out.tufts.length < 1500; i++) {
    const x = -14 + b.rng() * (HALF_X + 13);
    const z = (b.rng() * 2 - 1) * (HALF_Z - 1);
    if (grassiness(x, z) < (x < 0 ? 0.6 : 0.44) || !free(x, z, 0.1)) continue;
    b.out.tufts.push({ x, y: level(x), z, s: 0.6 + b.rng() * 0.7, r: b.rng() * 6.28, kind: b.rng() < 0.5 ? 1 : 0 });
  }
  // 경계 밖 숲 (충돌 없음)
  for (let i = 0; i < 90; i++) {
    const s = b.rng() < 0.5 ? -1 : 1;
    b.out.trees.push({ x: -6 + b.rng() * 110, y: 0, z: s * (HALF_Z + 6 + b.rng() * 46), s: 1.3 + b.rng() * 1.2, r: b.rng() * 6.28, kind: 0 });
  }
  waterline(b);
  armor(b);
  return b.out;
}
