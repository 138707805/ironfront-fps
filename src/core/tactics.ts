import { angleOf, sub } from './flight';
import { clamp, dirFromAngles, lerp, smooth, wrapAngle, yawTo, type Vec3 } from './math';
import type { Sim, Soldier } from './sim';
import { blocked, type Land } from './solids';
import type { Watch } from './watch';

/** 특수전에서 쓰는 도구들. 저마다 닳거나 바닥나고, 순찰과 경계 게이지에 바로 듣는다. 화면은 모른다. */

/* ---------- 열상 ---------- */
export const THERMAL = { battery: 60, charge: 0.5, min: 5, range: 95 } as const;
/** 뜨거운 몸만 떠오르는 눈. 켜 두면 전지가 닳고, 끄면 천천히 되찬다. */
export class Thermal {
  on = false;
  battery: number = THERMAL.battery;
  toggle(on = !this.on): boolean {
    if (on && !this.on && this.battery < THERMAL.min) return false;
    this.on = on;
    return true;
  }
  /** 전지가 다해 꺼진 순간 true */
  step(dt: number): boolean {
    this.battery = clamp(this.battery + (this.on ? -dt : dt * THERMAL.charge), 0, THERMAL.battery);
    if (!this.on || this.battery > 0) return false;
    this.on = false;
    return true;
  }
}

/* ---------- 정찰 드론 ---------- */
export const SCOUT = { flights: 2, air: 18, cool: 14, high: 24, ring: 24, see: 20, ahead: 34 } as const;
/** 앞쪽 하늘을 한 바퀴 훑고 돌아오는 작은 드론. 아래로 지나간 것을 표식한다. */
export class Scout {
  left: number = SCOUT.flights;
  up = false;
  t = 0;
  readonly at: Vec3 = { x: 0, y: 0, z: 0 };
  private wait = 0;
  private from: Vec3 = { x: 0, y: 0, z: 0 };
  private mid = { x: 0, z: 0 };

  get ready(): boolean {
    return !this.up && this.left > 0 && this.wait <= 0;
  }
  /** to: 훑을 쪽. 너무 멀면 닿는 데까지만 간다. */
  launch(from: Vec3, to: { x: number; z: number }): boolean {
    if (!this.ready) return false;
    this.left--;
    this.up = true;
    this.t = 0;
    this.from = { x: from.x, y: from.y + 1.4, z: from.z };
    const d = Math.hypot(to.x - from.x, to.z - from.z) || 1;
    const k = Math.min(1, SCOUT.ahead / d);
    this.mid = { x: from.x + (to.x - from.x) * k, z: from.z + (to.z - from.z) * k };
    Object.assign(this.at, this.from);
    return true;
  }
  /** 돌아온 순간 true */
  step(dt: number, land: Land): boolean {
    this.wait = Math.max(0, this.wait - dt);
    if (!this.up) return false;
    this.t += dt;
    const a = (this.t / SCOUT.air) * Math.PI * 4;
    const r = SCOUT.ring * (0.35 + 0.65 * smooth(0, SCOUT.air * 0.6, this.t));
    const [x, z] = [this.mid.x + Math.cos(a) * r, this.mid.z + Math.sin(a) * r];
    const k = smooth(0, 3, this.t) * (1 - smooth(SCOUT.air - 3, SCOUT.air, this.t));
    this.at.x = lerp(this.from.x, x, k);
    this.at.z = lerp(this.from.z, z, k);
    this.at.y = lerp(this.from.y, Math.max(land.height(this.at.x, this.at.z), this.from.y - 1.4) + SCOUT.high, k);
    if (this.t < SCOUT.air) return false;
    this.up = false;
    this.wait = SCOUT.cool;
    return true;
  }
  sees(p: { x: number; z: number }): boolean {
    return this.up && Math.hypot(this.at.x - p.x, this.at.z - p.z) < SCOUT.see;
  }
}

/* ---------- 유인 ---------- */
export const LURE = { stones: 5, range: [6, 28], hear: 22, hold: 8, cool: 1.1, fly: 0.9 } as const;
/** 돌을 던져 순찰을 그쪽으로 꾀어낸다 */
export class Lures {
  left: number = LURE.stones;
  /** 날아가는 돌 */
  stone: { from: Vec3; to: Vec3; t: number } | null = null;
  /** 마지막으로 떨어진 자리 */
  last: Vec3 | null = null;
  private wait = 0;

  get ready(): boolean {
    return this.left > 0 && this.wait <= 0 && !this.stone;
  }
  /** 보는 쪽으로 던진다. 고개를 들수록 멀리 간다. */
  static reach(pitch: number): number {
    const [a, b] = LURE.range;
    return lerp(a, b, clamp((pitch + 0.5) / 0.8, 0, 1));
  }
  toss(from: Vec3, to: { x: number; z: number }, land: Land): boolean {
    if (!this.ready) return false;
    this.left--;
    this.wait = LURE.cool;
    this.stone = { from: { ...from }, to: { x: to.x, y: land.height(to.x, to.z), z: to.z }, t: 0 };
    return true;
  }
  /** 떨어진 순간의 자리 */
  step(dt: number): Vec3 | null {
    this.wait = Math.max(0, this.wait - dt);
    if (!this.stone || (this.stone.t += dt / LURE.fly) < 1) return null;
    this.last = this.stone.to;
    this.stone = null;
    return this.last;
  }
  /** 날아가는 돌의 자리 */
  get flying(): Vec3 | null {
    if (!this.stone) return null;
    const { from: a, to: b, t } = this.stone;
    return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) + Math.sin(t * Math.PI) * 3, z: lerp(a.z, b.z, t) };
  }
}

/* ---------- 시체 은닉 ---------- */
export const BODY = { reach: 2.3, hide: 2.4, see: 16, notice: 1.2, call: 26 } as const;
export interface Body {
  who: Soldier;
  hidden: boolean;
  /** 순찰의 눈에 걸린 시간과 쓰러진 뒤 지난 시간 */
  seen: number;
  age: number;
  /** 확인하러 사람을 보냈는지 */
  called: boolean;
}
export type BodyEvent = 'hidden' | 'called' | 'found';
/** 쓰러뜨린 보초. 치우지 않으면 동료가 찾아 나서고, 눈에 띄면 경보가 울린다. */
export class Bodies {
  readonly list: Body[] = [];
  /** 끌어 숨기는 진행 0..1 */
  hold = 0;

  near(p: Vec3): Body | null {
    return this.list.find((b) => !b.hidden && Math.hypot(b.who.x - p.x, b.who.z - p.z) < BODY.reach) ?? null;
  }
  get hidden(): number {
    return this.list.filter((b) => b.hidden).length;
  }
  step(sim: Sim, watch: Watch, dragging: boolean, dt: number): BodyEvent[] {
    const out: BodyEvent[] = [];
    // 교전이 벌어지면 시체는 더 이상 비밀이 아니다
    if (watch.alarm) {
      this.hold = 0;
      return out;
    }
    for (const { who } of watch.guards) if (!who.alive && !this.list.some((b) => b.who === who)) this.list.push({ who, hidden: false, seen: 0, age: 0, called: false });
    const mine = this.near(sim.player);
    this.hold = dragging && mine ? this.hold + dt / BODY.hide : 0;
    if (mine && this.hold >= 1) {
      this.hold = 0;
      mine.hidden = true;
      out.push('hidden');
    }
    for (const b of this.list) {
      // 치운 시체는 가라앉혀 감추고, 남은 시체는 그 자리에 눕혀 둔다
      b.who.diedAt = sim.time - (b.hidden ? 9 : 3);
      if (b.hidden) continue;
      b.age += dt;
      const eyes = watch.guards.filter((g) => g.who.alive);
      const lit = eyes.some(({ who: w }) => Math.hypot(w.x - b.who.x, w.z - b.who.z) < BODY.see && Math.abs(wrapAngle(yawTo(b.who.x - w.x, b.who.z - w.z) - w.yaw)) < 1.1 && !blocked(sim.eye(w), { x: b.who.x, y: b.who.y + 0.4, z: b.who.z }, sim.solids));
      b.seen = lit ? b.seen + dt : 0;
      if (b.seen >= BODY.notice) {
        out.push('found');
        watch.sound(sim);
        return out;
      }
      if (b.called || b.age < BODY.call) continue;
      b.called = true;
      // 대답이 없는 초소로 가장 가까운 동료가 확인하러 간다
      if (watch.lure(b.who, sim, Infinity, 6, 1)) out.push('called');
    }
    return out;
  }
}

/* ---------- C4 ---------- */
export const C4 = { delays: [30, 45, 60], range: 85, near: 14 } as const;
export type C4Mode = 'delay' | 'remote';
/** 폭약의 기폭 방식. 놓기 전까지 바꿀 수 있다. */
export class Trigger {
  mode: C4Mode = 'delay';
  delay: number = C4.delays[1];
  /** 30 → 45 → 60 → 원격 → 30 */
  cycle(): void {
    const { delays } = C4;
    const i = delays.indexOf(this.delay as (typeof delays)[number]);
    if (this.mode === 'remote') Object.assign(this, { mode: 'delay', delay: delays[0] });
    else if (i < delays.length - 1) this.delay = delays[i + 1]!;
    else this.mode = 'remote';
  }
  set(to: C4Mode | number): boolean {
    if (to === 'remote') this.mode = 'remote';
    else if (to === 'delay') this.mode = 'delay';
    else if (C4.delays.includes(to as (typeof C4.delays)[number])) Object.assign(this, { mode: 'delay', delay: to });
    else return false;
    return true;
  }
  /** 원격 신호가 닿는 거리인지. 지연 기폭은 거리를 따지지 않는다. */
  reaches(d: number): boolean {
    return this.mode === 'delay' || d <= C4.range;
  }
  get label(): string {
    return this.mode === 'remote' ? '원격' : `${this.delay}초`;
  }
}

/* ---------- 표식 ---------- */
export const MARK = { need: 5, cone: 0.07, range: 95, dwell: 0.45, close: 14 } as const;
/** 쌍안경이 겨누는 각 안에 들었는지. ads가 아니면 코앞의 것만 알아본다. bulk: 그것의 몸집(m). */
export function sighted(sim: Sim, at: Vec3, ads: boolean, bulk = 0): boolean {
  const p = sim.player;
  const eye = sim.eye(p);
  const to = sub(at, eye);
  const d = Math.hypot(to.x, to.y, to.z);
  const near = d < MARK.close;
  if (!near && (!ads || d > MARK.range)) return false;
  // 제 몸집에 가린 것은 가린 것이 아니다
  const k = Math.max(0, d - bulk) / d;
  return angleOf(to, dirFromAngles(p.yaw, p.pitch)) < (near ? 0.5 : Math.max(MARK.cone, 1.2 / d)) && !blocked(eye, { x: eye.x + to.x * k, y: eye.y + to.y * k, z: eye.z + to.z * k }, sim.solids);
}
