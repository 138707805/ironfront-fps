import { clamp, yawTo, type Rng, type Vec3 } from '../core/math';
import { groundUnder, PHYS } from '../core/physics';
import { blocked, topAt } from '../core/solids';
import { ATTACK, OPS, type Field, type Op, type OpId } from './ops';
import type { TeamNo } from './protocol';

/** 전술 모드의 AI 병사. 서버만 움직이고, 화면은 받은 자리를 그린다. */
export const BOT = {
  count: 5,
  hp: 100,
  height: PHYS.height,
  speed: 4.2,
  /** 알아보는 거리와 쏘는 거리(m) */
  sight: 28,
  range: 40,
  /** 한 발에서 다음 발까지(ms)와 한 발의 피해 */
  gapMs: [600, 1000],
  dmg: [8, 14],
  /** 몇 틱마다 적과 길을 다시 살피는지. 병사마다 어긋나게 돈다. */
  think: 5,
  /** 다시 오기까지(ms): 병사마다 1초씩 다르다 */
  backMs: 6000,
  /** 낙하산: 뛰어내리는 높이와 내려오는 빠르기(m/s) */
  dropY: 40,
  fall: [1.7, 2.5],
} as const;
export const ORDERS = ['assault', 'hold', 'follow'] as const;
export type Order = (typeof ORDERS)[number];
export const ORDER_NAME: Record<Order, string> = { assault: '돌격', hold: '방어', follow: '집결' };
export const isOrder = (v: unknown): v is Order => (ORDERS as readonly unknown[]).includes(v);
/** 아무도 지시하지 않은 분대: 지키는 쪽은 방어, 치는 쪽은 돌격 */
export const firstOrders = (op: Op): [Order, Order] => (op.attack === ATTACK ? ['hold', 'assault'] : ['assault', 'hold']);

export interface Bot {
  /** b팀-번호. 사람의 id에는 '-'가 없다. */
  id: string;
  team: TeamNo;
  x: number;
  y: number;
  z: number;
  yaw: number;
  hp: number;
  alive: boolean;
  downAt: number;
  fireAt: number;
  /** 지나온 길목의 수 */
  wp: number;
  /** go 이동, fight 교전, drop 낙하산, down 쓰러짐 */
  state: 'go' | 'fight' | 'drop' | 'down';
  target: string | null;
  /** 가는 칸의 번호 */
  to: number;
}
const TAG = ['참호', '화살'] as const;
export const botName = (id: string): string => `${TAG[+id[1]!]}-${id.slice(3)}`;
export const isBot = (id: string): boolean => /^b[01]-\d$/.test(id);

/* ---------- 길 ---------- */
/** 1m 칸. 병사의 발이 닿는 높이와, 목표 칸까지의 걸음 수를 담는다. */
interface Nav {
  n: number;
  half: number;
  floor: Float32Array;
  ways: Map<number, Uint16Array>;
}
const [WALL, FAR] = [99, 0xffff];
/** 한 칸에 오르내리는 높이. 비탈만 걸린다: 전장에는 0.5m보다 높고 1m보다 낮은 단이 없다. */
const UP = 0.8;
/** 목표마다 길을 기억해 두는 수. 넘치면 비우고 다시 셈한다. */
const WAYS = 96;
/** 전장은 바뀌지 않으므로 방이 아니라 모듈에 둔다. 셈한 값이라 지워져도 같은 답이 나온다. */
const navs = new WeakMap<Field, Nav>();
export const navOf = (id: OpId): Nav => navFor(OPS[id].field);
export function navFor(field: Field): Nav {
  const had = navs.get(field);
  if (had) return had;
  const { half, solids } = field;
  const n = half * 2;
  const floor = new Float32Array(n * n);
  // 아래 것부터 쌓는다. 몸이 들어가지 않는 틈은 벽이다.
  for (const s of [...solids].sort((a, b) => a.y0 - b.y0)) {
    const r = 0.4;
    for (let iz = Math.max(0, Math.ceil(s.z0 - r + half - 0.5)); iz <= Math.min(n - 1, Math.floor(s.z1 + r + half - 0.5)); iz++) for (let ix = Math.max(0, Math.ceil(s.x0 - r + half - 0.5)); ix <= Math.min(n - 1, Math.floor(s.x1 + r + half - 0.5)); ix++) {
      const i = iz * n + ix;
      if (s.y0 <= floor[i]! + 0.3) floor[i] = Math.max(floor[i]!, topAt(s, ix - half + 0.5, iz - half + 0.5));
      else if (s.y0 < floor[i]! + BOT.height + 0.1) floor[i] = WALL;
    }
  }
  const nav: Nav = { n, half, floor, ways: new Map() };
  navs.set(field, nav);
  return nav;
}
export const cellOf = ({ n, half }: Nav, x: number, z: number): number => clamp(Math.floor(z + half), 0, n - 1) * n + clamp(Math.floor(x + half), 0, n - 1);
const midOf = ({ n, half }: Nav, i: number): { x: number; z: number } => ({ x: (i % n) - half + 0.5, z: Math.floor(i / n) - half + 0.5 });
const climbs = ({ floor }: Nav, a: number, b: number): boolean => floor[b]! < 2 && Math.abs(floor[b]! - floor[a]!) <= UP;
/** 모든 칸에서 goal까지의 걸음 수. 닿지 않으면 FAR. */
export function wayTo(nav: Nav, goal: number): Uint16Array {
  const had = nav.ways.get(goal);
  if (had) return had;
  const { n } = nav;
  const far = new Uint16Array(n * n).fill(FAR);
  const line = new Int32Array(n * n);
  far[goal] = 0;
  line[0] = goal;
  for (let head = 0, tail = 1; head < tail; head++) {
    const i = line[head]!;
    const x = i % n;
    for (const j of [x > 0 ? i - 1 : -1, x < n - 1 ? i + 1 : -1, i - n, i + n]) {
      if (j < 0 || j >= n * n || far[j] !== FAR || !climbs(nav, j, i)) continue;
      far[j] = far[i]! + 1;
      line[tail++] = j;
    }
  }
  if (nav.ways.size >= WAYS) nav.ways.clear();
  nav.ways.set(goal, far);
  return far;
}
/** 거점에서 걸어올 수 있는, (x, z)에 가장 가까운 칸 */
export function standAt(nav: Nav, op: Op, x: number, z: number): number {
  const open = wayTo(nav, cellOf(nav, op.base.x, op.base.z));
  const here = cellOf(nav, x, z);
  if (open[here] !== FAR) return here;
  let [best, near] = [here, Infinity];
  for (let i = 0; i < open.length; i++) {
    if (open[i] === FAR) continue;
    const m = midOf(nav, i);
    const d = Math.hypot(m.x - x, m.z - z);
    if (d < near) [best, near] = [i, d];
  }
  return best;
}
/** i 칸에서 길을 따라 한 칸 나아간 곳 */
function nextCell(nav: Nav, way: Uint16Array, i: number): number {
  const { n } = nav;
  const x = i % n;
  let best = i;
  for (const dx of [-1, 0, 1]) for (const dz of [-n, 0, n]) {
    const j = i + dx + dz;
    if (j === i || x + dx < 0 || x + dx >= n || j < 0 || j >= n * n || way[j]! >= way[best]! || !climbs(nav, i, j)) continue;
    // 모서리를 질러 벽을 스치지 않는다
    if (dx && dz && !(climbs(nav, i, i + dx) && climbs(nav, i, i + dz) && climbs(nav, i + dx, j) && climbs(nav, i + dz, j))) continue;
    best = j;
  }
  return best;
}

/* ---------- 분대 ---------- */
/** 전장에서 걸어 나오는 자리: 팀 스폰 둘 언저리에 흩어 선다 */
export function botSpawn(id: OpId, team: TeamNo, i: number): { x: number; z: number } {
  const op = OPS[id];
  const nav = navOf(id);
  const s = op.field.spawns[team][i % 2]!;
  const side = team ? -1 : 1;
  return midOf(nav, standAt(nav, op, s.x + side * (2 + (i >> 1) * 1.6), s.z + (i % 2 ? 1 : -1) * (i >> 1) * 1.4));
}
export function makeBots(id: OpId, now: number, rng: Rng): Bot[] {
  return ([0, 1] as const).flatMap((team) => Array.from({ length: BOT.count }, (_, i): Bot => {
    const b = makeBot(team, i + 1);
    return raise(id, b, now, rng), b;
  }));
}
export const makeBot = (team: TeamNo, no: number): Bot => ({ id: `b${team}-${no}`, team, x: 0, y: 0, z: 0, yaw: 0, hp: BOT.hp, alive: true, downAt: 0, fireAt: 0, wp: 0, state: 'go', target: null, to: 0 });
/** 새로 나온다. 낙하 분대는 하늘에서 내려온다. */
export function raise(id: OpId, b: Bot, now: number, rng: Rng): void {
  const op = OPS[id];
  const i = +b.id.slice(3) - 1;
  const jump = op.drops && b.team === op.attack ? op.drops[i % op.drops.length] : undefined;
  plant(op, b, jump ?? botSpawn(id, b.team, i), now, rng);
  if (jump) Object.assign(b, { y: BOT.dropY, state: 'drop' });
}
/** 그 자리에 새 병사로 세운다 */
export function plant(op: Op, b: Bot, at: { x: number; z: number }, now: number, rng: Rng): void {
  Object.assign(b, { x: at.x, z: at.z, y: floorUnder(op, at.x, at.z, 0), yaw: b.team ? Math.PI / 2 : -Math.PI / 2, hp: BOT.hp, alive: true, downAt: 0, fireAt: now + 800 + rng() * 800, wp: 0, state: 'go', target: null, to: cellOf(navFor(op.field), at.x, at.z) });
}
const floorUnder = (op: Op, x: number, z: number, y: number): number => groundUnder(x, z, y + UP, op.field.solids);
export const chestOf = (p: { x: number; y?: number; z: number; c?: boolean }): Vec3 => ({ x: p.x, y: (p.y ?? 0) + (p.c ? PHYS.crouchHeight : PHYS.height) * 0.7, z: p.z });
export const gunEye = (b: Pick<Bot, 'x' | 'y' | 'z'>): Vec3 => ({ x: b.x, y: b.y + 1.55, z: b.z });

/** 명령을 내린 사람이 서 있는 모습 */
export interface Lead {
  x: number;
  z: number;
  yaw: number;
}
/** 이 병사가 명령대로 가야 할 자리. escort: 돌격할 때 곁을 지킬 전차. */
export const aimSpot = (id: OpId, b: Bot, order: Order, lead: Lead | null, escort: { x: number; z: number } | null = null): { x: number; z: number } => aimIn(OPS[id], b, order, lead, escort);
/** 아래의 …In은 표에 없는 임무(협동 작전의 단계)도 받는다 */
export function aimIn(op: Op, b: Bot, order: Order, lead: Lead | null, escort: { x: number; z: number } | null = null): { x: number; z: number } {
  const nav = navFor(op.field);
  const i = +b.id.slice(3) - 1;
  const home = postOf(op, b.team);
  if (order === 'follow' && lead) {
    // 명령자의 등 뒤로 3~6m, 두 줄로 선다
    const [back, side] = [3.2 + (i >> 1) * 1.3, i % 2 ? 1.1 : -1.1];
    const [s, c] = [Math.sin(lead.yaw), Math.cos(lead.yaw)];
    return { x: lead.x + back * s + side * c, z: lead.z + back * c - side * s };
  }
  if (order === 'assault') {
    if (escort) return ring(escort, i, 4.5);
    const goal = postOf(op, b.team ? 0 : 1);
    const lane = op.lanes[i % op.lanes.length]!;
    const end = wayTo(nav, standAt(nav, op, goal.x, goal.z));
    const here = end[cellOf(nav, b.x, b.z)]!;
    // 이미 지나온 길목은 건너뛴다. 중간에 돌격을 받아도 되돌아가지 않는다.
    for (; b.wp < lane.length; b.wp++) {
      const s = lane[b.team === op.attack ? b.wp : lane.length - 1 - b.wp]!;
      if (end[standAt(nav, op, s.x, s.z)]! < here && Math.hypot(s.x - b.x, s.z - b.z) > 2.5) return s;
    }
    return ring(goal, i, 2.6);
  }
  return ring(home, i, 3.4 + (i % 3) * 0.9);
}
const ring = (c: { x: number; z: number }, i: number, r: number): { x: number; z: number } => ({ x: c.x + Math.cos(0.6 + i * 1.257) * r, z: c.z + Math.sin(0.6 + i * 1.257) * r });
/** 그 팀이 지키는 자리: 지키는 쪽은 거점, 치는 쪽은 출발선 */
export const postOf = (op: Op, team: TeamNo): { x: number; z: number } => (team === op.attack ? op.base : op.zone);

export interface Mark {
  id: string;
  team: TeamNo;
  x: number;
  y: number;
  z: number;
  c?: boolean;
}
/**
 * 쏠 상대를 고른다. 돌격은 나에게, 방어는 지키는 자리에, 집결은 명령자에게 가장 가까운 적이다.
 * 벽에 가린 적은 세 명까지만 살펴보고 넘긴다. shortcut: 넷째로 가까운 적은 보이더라도 놓친다, 병사가 몰려 멍하니 선다는 말이 나오면 늘린다.
 */
export const pickMark = (id: OpId, b: Bot, order: Order, lead: Lead | null, marks: readonly Mark[], hidden: (a: Vec3, c: Vec3) => boolean): Mark | null => pickIn(OPS[id], b, order, lead, marks, hidden);
export function pickIn(op: Op, b: Bot, order: Order, lead: Lead | null, marks: readonly Mark[], hidden: (a: Vec3, c: Vec3) => boolean): Mark | null {
  const from = order === 'assault' ? b : order === 'follow' && lead ? lead : postOf(op, b.team);
  const eye = gunEye(b);
  const near = marks.filter((m) => m.team !== b.team && Math.hypot(m.x - b.x, m.y - b.y, m.z - b.z) <= BOT.sight).sort((p, q) => Math.hypot(p.x - from.x, p.z - from.z) - Math.hypot(q.x - from.x, q.z - from.z));
  return near.slice(0, 3).find((m) => !blocked(eye, chestOf(m), op.field.solids) && !hidden(eye, chestOf(m))) ?? null;
}
/** 낙하산으로 dt초 내려온다. 땅에 닿으면 싸우기 시작한다. */
export function descend(id: OpId, b: Bot, dt: number): void {
  const i = +b.id.slice(3) - 1;
  const land = floorUnder(OPS[id], b.x, b.z, 3);
  b.y = Math.max(land, b.y - (BOT.fall[0] + ((BOT.fall[1] - BOT.fall[0]) * i) / (BOT.count - 1)) * dt);
  if (b.y <= land) b.state = 'go';
}
/** 가던 길로 dt초 걷는다. 다 왔으면 false. */
export const march = (id: OpId, b: Bot, dt: number, pace = 1): boolean => marchIn(OPS[id], b, dt, pace);
export function marchIn(op: Op, b: Bot, dt: number, pace = 1): boolean {
  const nav = navFor(op.field);
  const way = wayTo(nav, b.to);
  let left = BOT.speed * pace * dt;
  for (let hop = 0; left > 1e-4 && hop < 3; hop++) {
    const here = cellOf(nav, b.x, b.z);
    const at = midOf(nav, here === b.to ? here : way[here] === FAR ? standAt(nav, op, b.x, b.z) : nextCell(nav, way, here));
    const d = Math.hypot(at.x - b.x, at.z - b.z);
    if (d < 0.05) return here !== b.to;
    const k = Math.min(1, left / d);
    b.yaw = yawTo(at.x - b.x, at.z - b.z);
    step(op, b, b.x + (at.x - b.x) * k, b.z + (at.z - b.z) * k);
    left -= d * k;
  }
  return true;
}
/** 가던 길이 inside인 곳을 지나 빠져나오는 자리. 그런 곳을 지나지 않거나 그 안에서 끝나면 null. */
export const beyond = (id: OpId, b: Bot, inside: (p: { x: number; z: number }) => boolean): { x: number; z: number } | null => beyondIn(OPS[id], b, inside);
export function beyondIn(op: Op, b: Bot, inside: (p: { x: number; z: number }) => boolean): { x: number; z: number } | null {
  const nav = navFor(op.field);
  const way = wayTo(nav, b.to);
  let was = false;
  for (let i = cellOf(nav, b.x, b.z), hop = 0; hop < 14; hop++) {
    const at = midOf(nav, i);
    const now = inside(at);
    if (was && !now) return at;
    was ||= now;
    const j = nextCell(nav, way, i);
    if (j === i) break;
    i = j;
  }
  return null;
}
const step = (op: Op, b: Bot, x: number, z: number): void => void Object.assign(b, { x, z, y: floorUnder(op, x, z, b.y) });
/** 밀려난 자리로 옮긴다. 걸을 수 없는 칸이면 버틴다. */
export const nudge = (id: OpId, b: Bot, x: number, z: number): void => nudgeIn(OPS[id], b, x, z);
export function nudgeIn(op: Op, b: Bot, x: number, z: number): void {
  const nav = navFor(op.field);
  const [i, j] = [cellOf(nav, b.x, b.z), cellOf(nav, x, z)];
  if (Math.max(Math.abs(x), Math.abs(z)) < nav.half - 0.5 && (i === j ? nav.floor[j]! < WALL : climbs(nav, i, j))) step(op, b, x, z);
}
