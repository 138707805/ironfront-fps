import type { Blast } from '../core/explosion';
import { clamp, wrapAngle, type Vec3 } from '../core/math';
import { PHYS } from '../core/physics';
import { raySolid, topAt } from '../core/solids';
import { buried } from './maps2';
import type { Field, Op, TankSpawn } from './ops';
import type { TeamNo } from './protocol';

/** 탈 수 있는 전차의 수치. 서버와 화면이 같은 표를 쓴다. */
export const TANK = {
  hp: 420,
  /** 전진·후진(m/s), 그 빠르기까지 붙는 힘, 차체와 포탑의 선회(rad/s) */
  fwd: 6.2,
  back: 2.8,
  accel: 5,
  turn: 1,
  turret: 1.4,
  /** 주포: 다음 발까지, 사거리, 바로 맞았을 때 전차와 사람의 피해 */
  gapMs: 4500,
  range: 90,
  shell: 160,
  body: 130,
  /** 탈 수 있는 거리와 내려서는 거리(m) */
  board: 3.2,
  out: 2,
  respawnMs: 15_000,
  /** 차체의 절반 폭과 절반 길이, 높이, 포탑의 눈, 해치 위의 시점 */
  halfW: 1.5,
  halfL: 2.6,
  high: 2.1,
  eye: 2.2,
  hatch: 2.55,
  /** 운전대 소식이 이만큼 끊기면 선다(ms) */
  staleMs: 400,
  /** 부순 팀이 받는 점수 */
  score: 3,
  /** 승무원이 혼자 몰 때: 떠나기까지 기다리는 시간, 빠르기, 쏘는 간격 */
  crewWaitMs: 12_000,
  crewPace: 0.2,
  crewGapMs: 7000,
} as const;
export const SHELL_BLAST: Blast = { radius: 4.6, damage: 75, core: 0.8 };

export interface Tank {
  /** t0, t1 … OPS의 tanks 차례 */
  id: string;
  team: TeamNo;
  x: number;
  z: number;
  /** 차체와 포탑이 보는 쪽. 둘 다 월드 각이다. */
  yaw: number;
  tur: number;
  hp: number;
  alive: boolean;
  downAt: number;
  rider: string | null;
  shotAt: number;
  spawn: number;
  /** 지금 빠르기와, 마지막으로 받은 운전대 */
  v: number;
  f: number;
  r: number;
  driveAt: number;
  /** 승무원이 몬다. 사람이 한 번 타면 꺼지고, 새 전차로 돌아오면 다시 켜진다. */
  auto: boolean;
  leg: number;
}
export const makeTank = (s: TankSpawn, i: number, now: number): Tank => ({
  id: `t${i}`, team: s.team, x: s.x, z: s.z, yaw: s.yaw, tur: s.yaw, hp: TANK.hp, alive: true, downAt: 0, rider: null, shotAt: now - TANK.gapMs, spawn: i, v: 0, f: 0, r: 0, driveAt: 0, auto: !!s.lane, leg: 0,
});
type Pose2 = Pick<Tank, 'x' | 'z' | 'yaw'>;

/** 차체를 기준으로 오른쪽과 앞으로 얼마나 떨어졌는지 */
function inside(t: Pose2, x: number, z: number): [side: number, along: number] {
  const [dx, dz, s, c] = [x - t.x, z - t.z, Math.sin(t.yaw), Math.cos(t.yaw)];
  return [dx * c - dz * s, -dx * s - dz * c];
}
const outside = (t: Pose2, side: number, along: number): { x: number; z: number } => {
  const [s, c] = [Math.sin(t.yaw), Math.cos(t.yaw)];
  return { x: t.x + side * c - along * s, z: t.z - side * s - along * c };
};
/** 전차가 밟는 땅: 흙 둔덕만 오른다 */
export function floorAt(field: Field, x: number, z: number): number {
  let y = 0;
  for (const s of field.solids) if (s.prop === 'ridge' && x >= s.x0 && x <= s.x1 && z >= s.z0 && z <= s.z1) y = Math.max(y, topAt(s, x, z));
  return y;
}
/** p에서 차체 겉까지의 거리. 안이면 0. */
export function hullGap(t: Pose2, y: number, p: Vec3): number {
  const [side, along] = inside(t, p.x, p.z);
  return Math.hypot(Math.max(0, Math.abs(side) - TANK.halfW), Math.max(0, Math.abs(along) - TANK.halfL), Math.max(0, y - p.y, p.y - y - TANK.high));
}
/** 광선이 차체에 닿는 거리. 빗나가면 null. */
export function rayTank(o: Vec3, d: Vec3, t: Pose2, y: number, maxT: number): number | null {
  const [side, along] = inside(t, o.x, o.z);
  const [s, c] = [Math.sin(t.yaw), Math.cos(t.yaw)];
  const { halfW: w, halfL: l, high } = TANK;
  return raySolid({ x: side, y: o.y, z: along }, { x: d.x * c - d.z * s, y: d.y, z: -d.x * s - d.z * c }, { x0: -w, x1: w, y0: y, y1: y + high, z0: -l, z1: l, mat: 'metal' }, maxT)?.t ?? null;
}
/** 전차에 겹친 사람을 가까운 옆으로 밀어낸 자리. 겹치지 않았으면 null. */
export function shoved(t: Pose2, p: { x: number; z: number }, r: number): { x: number; z: number } | null {
  const [side, along] = inside(t, p.x, p.z);
  const [gx, gz] = [TANK.halfW + r - Math.abs(side), TANK.halfL + r - Math.abs(along)];
  if (gx <= 0 || gz <= 0) return null;
  return gx < gz ? outside(t, side + Math.sign(side || 1) * gx, along) : outside(t, side, along + Math.sign(along || 1) * gz);
}
/** 차체에 막힌 사람이 너머의 goal로 가려면 들러야 할 모서리 */
export function detour(t: Pose2, p: { x: number; z: number }, goal: { x: number; z: number }): { x: number; z: number } {
  const { halfW: w, halfL: l } = TANK;
  const [[side, along], [gs, ga]] = [inside(t, p.x, p.z), inside(t, goal.x, goal.z)];
  // 옆구리에서는 앞뒤로, 앞뒤에서는 옆으로 돈다. 모서리에서는 목표가 건너편일 때만 앞뒤를 가로지른다.
  const flank = Math.abs(along) <= l || (Math.abs(side) > w && side * gs > 0);
  const way = (to: number, at: number, edge: number): number => Math.sign(Math.abs(to) > edge || Math.abs(at) > edge ? to || 1 : at || 1);
  return outside(t, (flank ? Math.sign(side) : way(gs, side, w)) * (w + 1), (flank ? way(ga, along, l) : Math.sign(along)) * (l + 1));
}

/* ---------- 지형 ---------- */
/** 차체 둘레의 여덟 점 */
const RIM = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]] as const;
/** 땅이 이보다 가파르거나 끊겼으면 가지 않는다 */
const [SLOPE, LEDGE] = [0.22, 0.3];
/** 축에 나란한 상자와 차체가 위에서 보아 겹치는지 (분리축) */
function overlaps(t: Pose2, b: { x0: number; x1: number; z0: number; z1: number }): boolean {
  const [s, c] = [Math.abs(Math.sin(t.yaw)), Math.abs(Math.cos(t.yaw))];
  const { halfW: w, halfL: l } = TANK;
  const [hx, hz] = [(b.x1 - b.x0) / 2, (b.z1 - b.z0) / 2];
  const [mx, mz] = [(b.x0 + b.x1) / 2, (b.z0 + b.z1) / 2];
  if (Math.abs(mx - t.x) >= hx + w * c + l * s || Math.abs(mz - t.z) >= hz + w * s + l * c) return false;
  const [side, along] = inside(t, mx, mz);
  return Math.abs(side) < w + hx * c + hz * s && Math.abs(along) < l + hx * s + hz * c;
}
/** 두 전차를 앞뒤 두 원으로 보아 가장 가까운 사이 */
function apart(a: Pose2, b: Pose2): number {
  const ends = (t: Pose2): { x: number; z: number }[] => [outside(t, 0, 1.1), outside(t, 0, -1.1)];
  return Math.min(...ends(a).flatMap((p) => ends(b).map((q) => Math.hypot(p.x - q.x, p.z - q.z))));
}
/** 그 자리에 설 수 있는지: 경계, 깊은 물, 벽, 가파른 땅, 다른 전차를 본다 */
export function fits(op: Op, t: Tank, to: Pose2, others: readonly Tank[]): boolean {
  const { field } = op;
  const y = floorAt(field, to.x, to.z);
  if (to.x > (op.deep ?? Infinity) || Math.abs(y - floorAt(field, t.x, t.z)) > LEDGE) return false;
  for (const [i, k] of RIM) {
    const [side, along] = [i * TANK.halfW, k * TANK.halfL];
    const p = outside(to, side, along);
    if (Math.abs(p.x) > field.half || Math.abs(p.z) > field.half || Math.abs(floorAt(field, p.x, p.z) - y) > LEDGE + SLOPE * Math.hypot(side, along)) return false;
  }
  // 한 걸음 높이(철조망)는 밟고 넘는다
  if (field.solids.some((s) => s.prop !== 'ridge' && s.y1 > y + PHYS.step && s.y0 < y + TANK.high && overlaps(to, s))) return false;
  // 이미 붙어 있으면 멀어지는 쪽으로만 움직인다
  return others.every((o) => o === t || !o.alive || apart(to, o) >= Math.min(2 * TANK.halfW + 0.1, apart(t, o)));
}
/** 운전대대로 dt초 나아간다. 막히면 그 자리에 선다. */
export function drive(op: Op, t: Tank, others: readonly Tank[], dt: number): void {
  const want = t.f >= 0 ? t.f * TANK.fwd : t.f * TANK.back;
  for (let left = dt; left > 1e-6; left -= 0.05) {
    const h = Math.min(left, 0.05);
    const yaw = wrapAngle(t.yaw - t.r * TANK.turn * h);
    if (t.r && fits(op, t, { x: t.x, z: t.z, yaw }, others)) t.yaw = yaw;
    t.v += clamp(want - t.v, -TANK.accel * 2 * h, TANK.accel * h);
    if (!t.v) continue;
    const to = { ...outside(t, 0, t.v * h), yaw: t.yaw };
    if (fits(op, t, to, others)) Object.assign(t, to);
    else t.v = 0;
  }
}
/** 포탑이 want를 따라 돈다 */
export const swing = (t: Tank, want: number, dt: number): void => {
  const gap = wrapAngle(want - t.tur);
  t.tur = wrapAngle(t.tur + clamp(gap, -TANK.turret * dt, TANK.turret * dt));
};
/** 내려설 자리: 왼쪽, 막혔으면 오른쪽, 뒤, 앞. 모두 막혔으면 전차 위다. */
export function stepOff(field: Field, t: Tank, others: readonly Tank[]): { x: number; y: number; z: number } {
  const [w, l] = [TANK.out, TANK.halfL + 0.5];
  const clear = ({ x, z }: { x: number; z: number }): boolean => {
    const y = floorAt(field, x, z);
    return Math.max(Math.abs(x), Math.abs(z)) < field.half - 0.5 && Math.abs(y - floorAt(field, t.x, t.z)) < 1.3 && !others.some((o) => o.alive && o !== t && shoved(o, { x, z }, PHYS.radius)) &&
      [[0, 0], [0.4, 0.4], [0.4, -0.4], [-0.4, 0.4], [-0.4, -0.4]].every(([a, b]) => !buried(field.solids.filter((s) => s.prop !== 'ridge'), x + a!, y, z + b!));
  };
  const at = [[-w, 0], [w, 0], [0, -l], [0, l]].map(([a, b]) => outside(t, a!, b!)).find(clear);
  return at ? { ...at, y: floorAt(field, at.x, at.z) } : { x: t.x, y: floorAt(field, t.x, t.z), z: t.z };
}
