import type { Sound } from '../audio';
import { clamp, damp, wrapAngle, type Vec3 } from '../core/math';
import { PHYS, type Body } from '../core/physics';
import type { Seen } from '../view/mp/arena';
import type { MpBot, MpClient, MpPlayer, MpTank } from './client';
import { CHIEF_ID } from './coop';
import type { Pose } from './interp';
import { buried } from './maps2';
import { clock } from './match';
import type { Body3, Shot3 } from './motion';
import { ROCKET, type Op } from './ops';
import { TEAM_NAMES, type Aim, type TeamNo } from './protocol';
import { BOT, botName, chestOf, ORDER_NAME, ORDERS, type Order } from './squad';
import { floorAt, rayTank, shoved, TANK } from './tank';
import { planOf } from './war';

const $ = (id: string): HTMLElement => document.getElementById(id)!;
const put = (id: string, text: string): void => {
  const el = $(id);
  if (el.textContent !== text) el.textContent = text;
};
const bar = (id: string, k: number): string => ($(id).style.transform = `scaleX(${clamp(k, 0, 1)})`);
/** 화면이 그릴 전차 한 대 */
export interface SeenTank {
  id: string;
  team: TeamNo;
  x: number;
  y: number;
  z: number;
  yaw: number;
  tur: number;
  alive: boolean;
  /** 앞뒤와 옆으로 기운 땅 */
  tilt: [pitch: number, roll: number];
  /** 마지막으로 쏜 때부터의 초 */
  since: number;
}
export interface Named {
  name: string;
  team: TeamNo;
}

/** 전술 모드와 협동 작전에서만 만들어지는 손: 전차, 로켓, 분대 명령과 그 표시. 피해와 승패는 모두 서버가 정한다. */
export class WarPlay {
  /** 마지막으로 쏜 때: 전차마다, 그리고 내 로켓 */
  private readonly shots = new Map<string, number>();
  private rocketAt = -Infinity;
  private readonly gait = new Map<string, { x: number; z: number; step: number; fall: number }>();
  /** 탄 전차의 빠르기 0..1. 기관 소리와 흔들림에 쓴다. */
  private speed = 0;
  private from: { x: number; z: number } | null = null;

  constructor(private readonly client: MpClient, private readonly sound: Sound) {}

  /** 지금 방의 임무 표 */
  get op(): Op {
    return planOf({ ...this.client.room!, stage: this.client.goal?.stage });
  }
  private get team(): TeamNo {
    return this.client.you?.team ?? 0;
  }
  /** 내가 탄 전차 */
  get ride(): MpTank | null {
    return this.client.tanks.find((t) => t.alive && t.rider !== null && t.rider === this.client.you?.id) ?? null;
  }
  /** 걸어가 탈 수 있는, 가장 가까운 우리 전차 */
  near(p: { x: number; z: number }): MpTank | null {
    const gap = (t: MpTank): number => Math.hypot(t.x - p.x, t.z - p.z);
    return this.client.tanks.filter((t) => t.alive && t.team === this.team && t.rider === null && gap(t) <= TANK.board).sort((a, b) => gap(a) - gap(b))[0] ?? null;
  }
  get order(): Order {
    return ORDERS[this.client.goal?.orders[this.team] ?? 0]!;
  }
  get rockets(): number {
    const { goal, you } = this.client;
    return goal?.rk[goal.ids.indexOf(you?.id ?? '')] ?? 0;
  }
  /** 살아 있는 AI의 수 */
  get count(): { ally: number; foe: number } {
    const n = (mine: boolean): number => this.client.bots.filter((b) => b.state && (b.team === this.team) === mine).length;
    return { ally: n(true), foe: n(false) };
  }

  /* ---------- 손 ---------- */
  /** 타고 있으면 내리고, 아니면 곁의 전차에 탄다. 보낸 전차의 id나 null. */
  board(p: { x: number; z: number }): string | null {
    const { ride } = this;
    const t = ride ?? this.near(p);
    return t && this.client.board(ride ? null : t.id) ? t.id : null;
  }
  command(order: Order): boolean {
    return this.client.order(order);
  }
  /** 다시 쏠 때까지 남은 정도 1..0 */
  wait(id: string, gap: number = TANK.gapMs): number {
    return clamp(1 - (performance.now() - (this.shots.get(id) ?? -Infinity)) / gap, 0, 1);
  }
  cannon(aim: Aim): boolean {
    const { ride } = this;
    if (!ride || this.wait(ride.id) > 0 || !this.client.cannon(aim)) return false;
    this.fired(ride.id);
    return true;
  }
  fired(tank: string): void {
    this.shots.set(tank, performance.now());
  }
  get reloading(): number {
    return clamp(1 - (performance.now() - this.rocketAt) / ROCKET.gapMs, 0, 1);
  }
  rocket(aim: Aim): boolean {
    if (this.ride || !this.rockets || this.reloading > 0 || !this.client.rocket(aim)) return false;
    this.rocketAt = performance.now();
    return true;
  }
  /** 부활하면 로켓이 새것이다 */
  fresh(): void {
    this.rocketAt = -Infinity;
  }
  /** 전차에 앉아 있는 한 프레임: 몸을 전차에 얹고 운전대를 보낸다 */
  crew(t: MpTank, body: Body, go: { mx: number; mz: number }, eye: { yaw: number; pitch: number }, dt: number): void {
    const { x, z } = this.client.pose(t);
    const gone = this.from ? Math.hypot(x - this.from.x, z - this.from.z) / dt / TANK.fwd : 0;
    this.speed += (Math.min(1, gone) - this.speed) * damp(6, dt);
    this.from = { x, z };
    Object.assign(body, { x, z, y: floorAt(this.op.field, x, z), vx: 0, vy: 0, vz: 0, grounded: true });
    if (this.client.state({ x, y: body.y, z, ...eye })) this.client.drive(clamp(go.mz, -1, 1), clamp(go.mx, -1, 1));
    this.sound.engine(this.speed, 0.55);
  }
  /** 내렸거나 화면을 떠난다 */
  quiet(): void {
    if (!this.from) return;
    this.from = null;
    this.speed = 0;
    this.sound.engine(null);
  }

  /* ---------- 전장 ---------- */
  floor(p: { x: number; z: number }): number {
    return floorAt(this.op.field, p.x, p.z);
  }
  /** 전차와 겹친 몸을 밀어낸다. 벽 속으로는 밀지 않는다. */
  push(body: Body): void {
    const { solids } = this.op.field;
    for (const t of this.client.tanks) {
      const at = t.alive && body.y < floorAt(this.op.field, t.x, t.z) + TANK.high ? shoved(t, body, PHYS.radius) : null;
      if (at && !buried(solids, at.x, body.y, at.z)) Object.assign(body, at);
    }
  }
  /** 눈에서 그쪽으로 가장 먼저 닿는 산 전차까지의 거리. 없으면 far 그대로다. */
  private wall(eye: Vec3, d: Vec3, far: number): number {
    for (const tank of this.client.tanks) {
      if (!tank.alive) continue;
      const at = this.client.pose(tank);
      far = rayTank(eye, d, at, this.floor(at), far) ?? far;
    }
    return far;
  }
  /** 총알이 전차에 막히면 거기서 튄다 */
  clip(eye: Vec3, shots: readonly Shot3[]): Shot3[] {
    return shots.map((s) => {
      const [dx, dy, dz] = [s.at.x - eye.x, s.at.y - eye.y, s.at.z - eye.z];
      const l = Math.hypot(dx, dy, dz) || 1;
      const d = { x: dx / l, y: dy / l, z: dz / l };
      const t = this.wall(eye, d, l);
      return t < l ? { ...s, t, id: null, part: null, at: { x: eye.x + d.x * t, y: eye.y + d.y * t, z: eye.z + d.z * t }, wall: { nx: -d.x, ny: -d.y, nz: -d.z, mat: 'metal' } } : s;
    });
  }
  /** 전차에 가렸는지. 서버도 같은 잣대로 본다. */
  screened(eye: Vec3, p: Body3): boolean {
    const c = chestOf({ ...p, c: p.height < PHYS.height - 0.3 });
    const [dx, dy, dz] = [c.x - eye.x, c.y - eye.y, c.z - eye.z];
    const l = Math.hypot(dx, dy, dz) || 1;
    return this.wall(eye, { x: dx / l, y: dy / l, z: dz / l }, l) < l;
  }
  rides(p: MpPlayer): boolean {
    return this.client.tanks.some((t) => t.alive && t.rider === p.id);
  }
  /** 총에 맞을 수 있는 병사 */
  bodies(skip: (p: { id: string; team: TeamNo }) => boolean): Body3[] {
    return this.client.bots.filter((b) => b.state && !skip(b)).map((b) => {
      const { x, y = 0, z } = this.client.pose(b);
      return { id: b.id, x, y, z, height: BOT.height };
    });
  }
  /** 사람이 아닌 것의 이름과 자리 */
  named(id: string): (Named & { at: Pose }) | null {
    const b = this.client.bots.find((q) => q.id === id);
    if (b) return { name: id === CHIEF_ID ? '적 지휘관' : botName(id), team: b.team, at: this.client.pose(b) };
    const t = this.client.tanks.find((q) => q.id === id);
    return t ? { name: `${TEAM_NAMES[t.team]} 전차`, team: t.team, at: this.client.pose(t) } : null;
  }

  /* ---------- 그리기 ---------- */
  /** 병사들. 우리 편에만 머리 위 표식을 단다. */
  squad(dt: number): Seen[] {
    return this.client.bots.map((b: MpBot) => {
      const pose = this.client.pose(b);
      let g = this.gait.get(b.id);
      if (!g) this.gait.set(b.id, (g = { x: pose.x, z: pose.z, step: 0, fall: b.state ? 0 : 1 }));
      const gone = Math.hypot(pose.x - g.x, pose.z - g.z);
      g.step = b.state === 1 && gone > 0.004 && gone < 1 ? g.step + gone * 2.4 : 0;
      g.fall += ((b.state ? 0 : 1) - g.fall) * damp(b.state ? 30 : 8, dt);
      [g.x, g.z] = [pose.x, pose.z];
      return { ...pose, id: b.id, name: b.team === this.team ? '▼' : b.id === CHIEF_ID ? '적 지휘관' : '', team: b.team, alive: b.state > 0, stride: g.step, fall: g.fall, gun: 'rifle', ...(b.state === 2 && { chute: true }) };
    });
  }
  tanks(): SeenTank[] {
    const { field } = this.op;
    return this.client.tanks.map((t) => {
      const { x, z, yaw, pitch: tur } = this.client.pose(t);
      const [s, c] = [Math.sin(yaw), Math.cos(yaw)];
      const lean = (ax: number, az: number, r: number): number => Math.atan2(floorAt(field, x + ax * r, z + az * r) - floorAt(field, x - ax * r, z - az * r), 2 * r);
      return { id: t.id, team: t.team, x, y: floorAt(field, x, z), z, yaw, tur, alive: t.alive, tilt: [lean(-s, -c, 1.6), lean(c, -s, 1.1)], since: (performance.now() - (this.shots.get(t.id) ?? -Infinity)) / 1000 };
    });
  }
  /** 표시를 모두 새로 쓴다 */
  paint(body: { x: number; z: number }, alive: boolean, look: number): void {
    const { client, op, ride, team } = this;
    const { goal, tanks } = client;
    const near = alive && !ride ? this.near(body) : null;
    const guard = team !== op.attack;
    const last = op.lastTanks ? ` · 공격 전차 ${tanks.filter((t) => t.alive && t.team === op.attack).length}` : goal?.troops !== undefined ? ` · 낙하 병력 ${goal.troops}` : '';
    put('mp-op-text', `${op.name} · 거점 ${guard ? '사수' : '점령'} ${clock(client.timeLeft)}`);
    put('mp-op-left', `점유 ${goal?.hold ?? 0}%${last}`);
    bar('mp-op-bar', (goal?.hold ?? 0) / 100);
    $('mp-op').dataset.side = guard ? 'guard' : 'attack';

    $('mp-tank-hud').hidden = !ride && !near;
    if (ride) {
      const left = this.wait(ride.id);
      put('mp-tank-text', `전차 ${ride.hp} / ${TANK.hp}`);
      put('mp-tank-note', left > 0 ? `주포 장전 ${((left * TANK.gapMs) / 1000).toFixed(1)}초` : Math.abs(wrapAngle(look - client.pose(ride).pitch)) > 0.14 ? '포탑 회전 중' : '주포 준비됨');
      put('mp-tank-act', '하차 E');
      bar('mp-tank-hp', ride.hp / TANK.hp);
      bar('mp-tank-gun', 1 - left);
    } else if (near) {
      put('mp-tank-text', '우리 전차');
      put('mp-tank-note', `체력 ${near.hp}`);
      put('mp-tank-act', 'E 탑승');
      bar('mp-tank-hp', near.hp / TANK.hp);
      bar('mp-tank-gun', 1 - this.wait(near.id));
    }
    const tank = $('mp-tank');
    tank.hidden = !ride && !near;
    tank.setAttribute('aria-pressed', String(!!ride));
    put('mp-tank-name', ride ? '하차' : '탑승');
    $('mp-game').dataset.ride = String(!!ride);

    const lead = goal && client.players.find((p) => p.id === goal.ids[goal.by[team]]);
    put('mp-order', `명령 ${ORDER_NAME[this.order]}${lead ? ` · ${lead.name}` : ''}`);
    for (const o of ORDERS) $(`mp-order-${o}`).setAttribute('aria-pressed', String(this.order === o));
    const { ally, foe } = this.count;
    const load = this.reloading;
    put('mp-squad', `분대 ${ally} · 적 ${foe} · 로켓 ${this.rockets}${load > 0 && this.rockets ? ` (${Math.ceil((load * ROCKET.gapMs) / 1000)}초)` : ''}`);
    put('mp-rocket-count', String(this.rockets));
  }
}
