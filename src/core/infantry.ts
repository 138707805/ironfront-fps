import { Grid, type Spotted, type Thinker } from './herd';
import { clamp, yawTo, type Rng } from './math';
import type { Solid } from './solids';

/**
 * 보병이 스스로 고르는 행동. 상태마다 점수(유틸리티)를 매겨 가장 높은 것을 한다.
 * 들판의 돌격 보병과 참호의 수비병, 침투조와 곁의 전우가 같은 판단을 쓴다.
 */
export const ROLES = ['rifleman', 'mg', 'at', 'medic'] as const;
/** 소총수 · 기관총 사수(제압) · 대전차병(측면 사격) · 의무병(부상자) */
export type Role = (typeof ROLES)[number];
export const ROLE_NAME: Record<Role, string> = { rifleman: '소총수', mg: '기관총 사수', at: '대전차병', medic: '의무병' };
/**
 * advance 엄폐까지 이동 · cover 엄폐 사격 · suppress 제압 사격 · bound 동료가 엄폐한 사이 다음 엄폐로
 * retreat 덮개로 후퇴 · flank 측면 우회 · downed 부상, 치료를 기다림 · dead
 */
export const STATES = ['advance', 'cover', 'suppress', 'bound', 'retreat', 'flank', 'downed', 'dead'] as const;
export type State = (typeof STATES)[number];
/** 스스로 고를 수 있는 상태 */
const CHOICES = ['advance', 'cover', 'suppress', 'bound', 'retreat', 'flank'] as const;

export const NERVE = {
  /** 제압이 가라앉는 빠르기(1초에): 드러나 있을 때와 엄폐했을 때 */
  calm: 0.16, covered: 0.3,
  /** 사기가 돌아오는 빠르기와, 그러기 시작하는 제압의 높이 */
  hearten: 0.06, steady: 0.35,
  /** 제압 하나가 깎는 사기 */
  shake: 0.3,
  /** 상태를 바꾸기 전에 지금 것에 얹는 점수와 그 시간 */
  grip: 0.14, dwell: 1.1,
  /** 소리로 알아챈 쪽을 경계하는 시간(초) */
  alert: 3.5,
  /** 탄이 이만큼 옆을 지나면 제압된다(m) */
  near: 2.4,
} as const;

export interface Mind extends Thinker {
  readonly role: Role;
  state: State;
  /** 이 상태로 지낸 시간 */
  t: number;
  morale: number;
  /** 제압된 정도 0..1 */
  supp: number;
  /** 마지막으로 소리가 난 곳과, 그쪽을 경계할 남은 시간 */
  earX: number;
  earZ: number;
  alertT: number;
}
/** 여덟 명의 편성: 소총수 다섯, 기관총 사수와 대전차병, 의무병 하나씩 */
const SECTION: readonly Role[] = ['rifleman', 'mg', 'rifleman', 'at', 'rifleman', 'medic', 'rifleman', 'rifleman'];
export const roleOf = (i: number): Role => SECTION[((i % SECTION.length) + SECTION.length) % SECTION.length]!;
export const makeMind = (role: Role, thinkT = 0): Mind => ({ role, state: 'advance', t: 0, morale: 1, supp: 0, earX: 0, earZ: 0, alertT: 0, thinkT });

/** 한 번의 판단에 필요한 형편 */
export interface Sense {
  /** 남은 체력 0..1 */
  hp: number;
  /** 지금 엄폐한 자리에 있는지와, 가까운 엄폐의 질 0..1 */
  shielded: boolean;
  cover: number;
  /** 가까이 살아 있는 동료 수와, 그 가운데 엄폐해 쏘고 있는 수 */
  allies: number;
  firing: number;
  /** 포격과 폭발의 위험 0..1 */
  danger: number;
  /** 옆으로 돌아가면 사선이 비는 정도 0..1 */
  flank: number;
  /** 쏠 표적이 보이는지 */
  seen: boolean;
}
export const makeSense = (): Sense => ({ hp: 1, shielded: false, cover: 0, allies: 0, firing: 0, danger: 0, flank: 0, seen: false });

const LEAN: Record<Role, Partial<Record<State, number>>> = {
  rifleman: {}, mg: { suppress: 0.34, bound: -0.12, flank: -0.2 }, at: { flank: 0.16, cover: 0.06 }, medic: { cover: 0.1, suppress: -0.3, flank: -0.2 },
};
/** 상태 하나의 점수 */
export function utility(state: State, m: Mind, s: Sense): number {
  const fear = clamp(m.supp * 0.55 + (1 - s.hp) * 0.5 + (1 - m.morale) * 0.45 + s.danger * 0.7, 0, 1.4);
  const lean = LEAN[m.role][state] ?? 0;
  const mates = Math.min(3, s.firing);
  // 한자리에 오래 머문 지겨움은 지금 하고 있는 일에만 쌓인다
  const stay = state === m.state ? m.t : 0;
  switch (state) {
    case 'advance':
      return 0.5 + 0.25 * m.morale + Math.min(0.15, s.allies * 0.04) - fear * 0.75 - (s.shielded ? 0.12 : 0) + lean;
    case 'bound':
      // 쏘아 주는 동료가 있어야 엄폐를 떠난다
      return s.shielded && mates ? 0.42 + mates * 0.09 + 0.2 * m.morale - fear * 0.55 + Math.min(0.25, m.t * 0.06) + lean : -1;
    case 'cover':
      return 0.3 + s.cover * 0.25 + m.supp * 0.42 + (s.shielded ? 0.16 : 0) + (m.alertT > 0 && !s.seen ? 0.2 : 0) - Math.min(0.4, stay * 0.05) + lean;
    case 'suppress':
      return s.seen && (s.shielded || s.cover > 0.3) ? 0.36 + s.cover * 0.15 + 0.1 * m.morale - fear * 0.3 - Math.min(0.3, stay * 0.035) + lean : -1;
    case 'flank':
      return m.supp > 0.2 ? s.flank * 0.5 + m.supp * 0.3 + 0.12 * m.morale - (1 - s.hp) * 0.3 - s.danger * 0.4 + lean : -1;
    case 'retreat':
      return fear * 1.05 - m.morale * 0.35 - 0.08 + lean;
    default:
      return -1;
  }
}
/** 다음에 할 일. 쓰러졌으면 스스로 바꾸지 못한다. */
export function decide(m: Mind, s: Sense): State {
  if (m.state === 'downed' || m.state === 'dead') return m.state;
  let best: State = m.state;
  let top = -Infinity;
  for (const c of CHOICES) {
    const n = utility(c, m, s) + (c === m.state && m.t < NERVE.dwell ? NERVE.grip : 0);
    if (n > top) [best, top] = [c, n];
  }
  return best;
}
export function enter(m: Mind, state: State): void {
  if (m.state === state) return;
  m.state = state;
  m.t = 0;
}
/** 탄이 스치거나 가까이서 터졌다. n은 0..1 */
export function suppress(m: Mind, n: number): void {
  const k = m.role === 'mg' ? 0.75 : 1;
  m.supp = Math.min(1, m.supp + n * k);
  m.morale = Math.max(0, m.morale - n * NERVE.shake * k);
}
/** 시간이 지나며 가라앉는다 */
export function settle(m: Mind, dt: number, covered: boolean): void {
  m.t += dt;
  m.supp = Math.max(0, m.supp - (covered ? NERVE.covered : NERVE.calm) * dt);
  if (m.supp < NERVE.steady) m.morale = Math.min(1, m.morale + NERVE.hearten * (covered ? 2 : 1) * dt);
  m.alertT = Math.max(0, m.alertT - dt);
}
/** 소리를 들었다. 보이지 않아도 그쪽을 경계하고, 가까우면 몸을 낮춘다. */
export function hear(m: Mind, self: Spotted, at: Spotted, loud: number): boolean {
  const far = Math.hypot(at.x - self.x, at.z - self.z);
  if (far > loud) return false;
  m.earX = at.x;
  m.earZ = at.z;
  m.alertT = NERVE.alert;
  if (far < loud * 0.25) suppress(m, 0.18 * (1 - far / (loud * 0.25)));
  return true;
}
/** 경계하는 쪽 */
export const earYaw = (m: Mind, self: Spotted): number => yawTo(m.earX - self.x, m.earZ - self.z);

/* ---------- 엄폐 ---------- */
export interface Spot extends Spotted {
  /** 가려 주는 정도 0..1 */
  q: number;
  /** 차지한 사람의 번호. 비었으면 -1 */
  by: number;
}
/** 들판의 엄폐물: 포탄 구덩이와 잔해, 바위의 뒤. 그리드로 찾는다. */
export class Covers {
  readonly grid = new Grid<Spot>(7);
  add(x: number, z: number, q: number): Spot {
    const s: Spot = { x, z, q, by: -1 };
    this.grid.put(s);
    return s;
  }
  remove(s: Spot): void {
    this.grid.drop(s);
  }
  /** r 안에서 점수가 가장 높은 빈자리. 점수가 음수면 고르지 않는다. */
  pick(x: number, z: number, r: number, id: number, score: (s: Spot, far: number) => number): Spot | null {
    let best: Spot | null = null;
    let top = 0;
    this.grid.near(x, z, r, (s, far2) => {
      if (s.by >= 0 && s.by !== id) return;
      const n = score(s, Math.sqrt(far2));
      if (n > top) [best, top] = [s, n];
    });
    return best;
  }
}

/** 들판에서 (gx, gz) 쪽으로 v만큼 간다. 물건에 막히면 돌아가기 가까운 모서리로 미끄러진다. */
export function walk(c: Spotted & { yaw: number }, gx: number, gz: number, v: number, dt: number, boxes: readonly Solid[]): void {
  const [dx, dz] = [gx - c.x, gz - c.z];
  const l = Math.hypot(dx, dz) || 1;
  const n = Math.min(l, v * dt);
  c.x = clamp(c.x + (dx / l) * n, -76, 76);
  c.z += (dz / l) * n;
  c.yaw = yawTo(dx, dz);
  for (const b of boxes) {
    const [x0, x1, z0, z1] = [b.x0 - 0.5, b.x1 + 0.5, b.z0 - 0.5, b.z1 + 0.5];
    if (c.x <= x0 || c.x >= x1 || c.z <= z0 || c.z >= z1) continue;
    const out = Math.min(c.x - x0, x1 - c.x, c.z - z0, z1 - c.z);
    if (out === c.z - z0 || out === z1 - c.z) {
      c.z = out === c.z - z0 ? z0 : z1;
      c.x += (Math.abs(c.x - x0) + Math.abs(gx - x0) < Math.abs(c.x - x1) + Math.abs(gx - x1) ? -1 : 1) * v * dt;
    } else {
      c.x = out === c.x - x0 ? x0 : x1;
      if (Math.abs(dz) < 0.6) c.z += (Math.abs(c.z - z0) + Math.abs(gz - z0) < Math.abs(c.z - z1) + Math.abs(gz - z1) ? -1 : 1) * v * dt;
    }
  }
}

/* ---------- 요약 ---------- */
export interface AiReport {
  roles: Record<Role, number>;
  states: Record<State, number>;
  avgMorale: number;
  avgSuppression: number;
}
const r2 = (n: number): number => Math.round(n * 100) / 100;
export function aiReport(minds: Iterable<Mind>): AiReport {
  const roles = Object.fromEntries(ROLES.map((r) => [r, 0])) as Record<Role, number>;
  const states = Object.fromEntries(STATES.map((s) => [s, 0])) as Record<State, number>;
  let [n, morale, supp] = [0, 0, 0];
  for (const m of minds) {
    states[m.state]++;
    if (m.state === 'dead') continue;
    roles[m.role]++;
    n++;
    morale += m.morale;
    supp += m.supp;
  }
  return { roles, states, avgMorale: n ? r2(morale / n) : 1, avgSuppression: n ? r2(supp / n) : 0 };
}
/** 저마다 다른 참을성(초). 이만큼 쉬고 나면 더 머뭇거리지 않는다. */
export const patienceOf = (role: Role, roll: Rng): number => ({ rifleman: 3, mg: 5.5, at: 4.5, medic: 4 })[role] + roll() * 2.5;
