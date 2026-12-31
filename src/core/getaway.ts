import { angleOf } from './flight';
import { clamp, dirFromAngles, smooth, type Rng, type Vec3 } from './math';
import { massif, TEL_TRAIL } from './mountmap';

/** 전술 차량 퇴출: 계곡 길을 돌아 서쪽으로 빠진다. 운전은 동료가 하고 나는 뒷자리에서 뒤쫓는 차를 떼어 낸다. */
export const GETAWAY = {
  /** 올라탈 수 있는 거리(m) */
  reach: 4.4,
  /** 달리는 빠르기(m/s)와 거기까지 오르는 시간 */
  speed: 13.5,
  up: 2.4,
  /** 뒤쫓는 차: 수, 버티는 정도, 따라붙는 간격(m), 나타나는 때(초) */
  foes: 2,
  hp: 100,
  gap: [17, 27],
  from: [3, 5.4],
  /** 내 총: 연사 간격(초), 맞는 각(라디안), 한 발의 피해 */
  rate: 0.1,
  cone: 0.06,
  hit: 7,
  /** 뒤쫓는 차의 사격: 쏘는 간격(초), 맞힐 확률, 피해 */
  fire: [0.16, 0.34],
  aim: 0.16,
  damage: 4,
  /** 연막: 개수, 가리는 시간(초), 가려졌을 때 확률의 배율, 처지는 거리(m) */
  smoke: 3,
  veil: 4.5,
  blind: 0.12,
  fallback: 14,
  /** 길 끝의 안개로 사라지는 거리(m) */
  fade: 26,
  /** 길섶에 세워 둔 폭과 길 가운데로 들어서기까지(m) */
  park: 5,
  merge: 14,
  /** 부서진 발사대를 비켜 가는 폭과 그 앞뒤(m) */
  dodge: 4.4,
  room: 13,
} as const;
const G = GETAWAY;
/** 차가 서 있는 자리에서 계곡 길을 한 바퀴 돌아 착지했던 마당을 지나 서쪽 안개로 */
const WAY: readonly (readonly [number, number])[] = [...[1, 2, 3, 4, 5, 6, 7, 8, 0].map((i): [number, number] => [TEL_TRAIL[i]![0], TEL_TRAIL[i]![1]]), [-32, 28], [-48, 25], [-62, 30], [-76, 31]];
/** 점들을 부드럽게 잇는 곡선을 0.5m 토막으로 편다 */
const LINE: readonly { x: number; z: number; s: number }[] = (() => {
  const out: { x: number; z: number; s: number }[] = [];
  const at = (i: number): readonly [number, number] => WAY[clamp(i, 0, WAY.length - 1)]!;
  let s = 0;
  for (let i = 0; i < WAY.length - 1; i++) {
    const [p, a, b, n] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    const k = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) * 2);
    for (let j = i ? 1 : 0; j <= k; j++) {
      const t = j / k;
      const q = (c: 0 | 1): number => 0.5 * (2 * a[c] + (b[c] - p[c]) * t + (2 * p[c] - 5 * a[c] + 4 * b[c] - n[c]) * t * t + (3 * a[c] - p[c] - 3 * b[c] + n[c]) * t ** 3);
      const [x, z] = [q(0), q(1)];
      const last = out.at(-1);
      if (last) s += Math.hypot(x - last.x, z - last.z);
      out.push({ x, z, s });
    }
  }
  return out;
})();
export const ROUTE_LEN = LINE.at(-1)!.s;
/** 길 위의 자리와 나아가는 쪽. s: 길을 따라 잰 거리(m). */
export function routeAt(s: number): { x: number; z: number; dx: number; dz: number } {
  const v = clamp(s, 0, ROUTE_LEN);
  let [lo, hi] = [0, LINE.length - 1];
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (LINE[m]!.s <= v) lo = m;
    else hi = m;
  }
  const [a, b] = [LINE[lo]!, LINE[hi]!];
  const l = b.s - a.s || 1;
  const k = (v - a.s) / l;
  return { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k, dx: (b.x - a.x) / l, dz: (b.z - a.z) / l };
}
/** 차가 기다리는 길섶 */
export const GARAGE: Vec3 = ((p) => ({ x: p.x - p.dz * G.park, y: TEL_TRAIL[1]![2], z: p.z + p.dx * G.park }))(routeAt(0));

export interface CarPose extends Vec3 {
  yaw: number;
  pitch: number;
  roll: number;
}
export interface Chaser {
  id: number;
  /** 길을 따라 잰 자리 */
  s: number;
  hp: number;
  /** 부서진 뒤 지난 시간. 성하면 -1. */
  down: number;
  gunT: number;
}
export type GetawayEvent =
  | { t: 'chase'; id: number }
  | { t: 'mine'; to: Vec3; hit: boolean }
  | { t: 'theirs'; id: number; hit: boolean; damage: number }
  | { t: 'down'; id: number }
  | { t: 'smoke' };

export class Getaway {
  /** 달린 거리(m)와 시간(초) */
  s = 0;
  t = 0;
  on = false;
  smokes: number = G.smoke;
  /** 연막이 가려 주는 남은 시간 */
  veil = 0;
  foes: Chaser[] = [];
  downs = 0;
  events: GetawayEvent[] = [];
  /** 비켜 갈 잔해. 없으면 null. */
  wreck: { x: number; z: number } | null = null;
  private gunT = 0;

  constructor(private readonly rng: Rng) {}

  get speed(): number {
    return this.on ? G.speed * smooth(0, G.up, this.t) : 0;
  }
  get left(): number {
    return ROUTE_LEN - this.s;
  }
  get done(): boolean {
    return this.on && this.left <= G.fade * 0.35;
  }
  /** 길 끝의 안개에 묻힌 정도 0..1 */
  get fade(): number {
    return this.on ? smooth(G.fade, G.fade * 0.3, this.left) : 0;
  }
  start(): void {
    this.on = true;
    this.t = 0;
  }
  poseAt(s: number): CarPose {
    const { height } = massif();
    const p = routeAt(s);
    // 잔해 곁에서는 바깥으로 비켜 간다
    const d = this.wreck ? Math.hypot(this.wreck.x - p.x, this.wreck.z - p.z) : Infinity;
    const side = this.wreck && (this.wreck.x - p.x) * -p.dz + (this.wreck.z - p.z) * p.dx > 0 ? -1 : 1;
    const off = side * G.dodge * (1 - smooth(G.room * 0.35, G.room, d)) + G.park * (1 - smooth(2, G.merge, s));
    const [x, z] = [p.x - p.dz * off, p.z + p.dx * off];
    // 길섶에서 빠져나올 때는 기수도 길 쪽을 본다
    const veer = -((G.park * 1.5) / G.merge) * smooth(0, 3, s) * (1 - smooth(G.merge - 4, G.merge, s));
    const [f, b] = [height(x + p.dx * 1.5, z + p.dz * 1.5), height(x - p.dx * 1.5, z - p.dz * 1.5)];
    const [l, r] = [height(x + p.dz, z - p.dx), height(x - p.dz, z + p.dx)];
    return { x, y: (f + b) / 2, z, yaw: Math.atan2(-p.dx + p.dz * veer, -p.dz - p.dx * veer), pitch: Math.atan2(f - b, 3), roll: Math.atan2(l - r, 2) * 0.8 };
  }
  get pose(): CarPose {
    return this.poseAt(this.s);
  }
  foePose(c: Chaser): CarPose {
    return this.poseAt(c.s);
  }
  /** 연막을 터뜨린다. 뒤쫓는 차가 눈이 멀어 처진다. */
  smoke(): boolean {
    if (!this.on || !this.smokes || this.veil > G.veil * 0.3) return false;
    this.smokes--;
    this.veil = G.veil;
    this.events.push({ t: 'smoke' });
    return true;
  }
  /** aim: 뒷자리 총이 보는 쪽. 방아쇠를 놓았으면 null. */
  step(dt: number, aim: { eye: Vec3; yaw: number; pitch: number } | null): void {
    if (!this.on) return;
    this.t += dt;
    this.s = Math.min(ROUTE_LEN, this.s + this.speed * dt);
    this.veil = Math.max(0, this.veil - dt);
    G.from.forEach((at, id) => {
      if (this.t < at || this.foes.some((f) => f.id === id)) return;
      this.foes.push({ id, s: Math.max(0, this.s - 30 - id * 8), hp: G.hp, down: -1, gunT: 0.9 });
      this.events.push({ t: 'chase', id });
    });
    for (const f of this.foes) this.chase(f, dt);
    this.gunT -= dt;
    if (aim && this.gunT <= 0) this.shoot(aim);
  }
  private chase(f: Chaser, dt: number): void {
    if (f.down >= 0) return void (f.down += dt);
    const want = this.s - G.gap[f.id]! - (this.veil > 0 ? G.fallback : 0);
    f.s = Math.max(f.s, f.s + clamp((want - f.s) * 1.2, 0, G.speed * 1.5) * dt);
    if ((f.gunT -= dt) > 0) return;
    f.gunT = G.fire[0] + this.rng() * (G.fire[1] - G.fire[0]) + (this.rng() < 0.12 ? 0.9 : 0);
    const hit = this.rng() < G.aim * (this.veil > 0 ? G.blind : 1);
    this.events.push({ t: 'theirs', id: f.id, hit, damage: hit ? G.damage : 0 });
  }
  private shoot({ eye, yaw, pitch }: { eye: Vec3; yaw: number; pitch: number }): void {
    this.gunT = G.rate;
    const dir = dirFromAngles(yaw + (this.rng() - 0.5) * 0.02, pitch + (this.rng() - 0.5) * 0.02);
    const near = this.foes.filter((f) => f.down < 0).map((f) => {
      const p = this.foePose(f);
      const to = { x: p.x - eye.x, y: p.y + 1 - eye.y, z: p.z - eye.z };
      return { f, to, d: Math.hypot(to.x, to.y, to.z), off: angleOf(dir, to) };
    }).sort((a, b) => a.off - b.off)[0];
    const hit = !!near && near.off < G.cone + 1 / Math.max(6, near.d);
    const far = near ? near.d : 60;
    this.events.push({ t: 'mine', to: { x: eye.x + dir.x * far, y: eye.y + dir.y * far, z: eye.z + dir.z * far }, hit });
    if (hit) this.hurt(near.f, G.hit);
  }
  hurt(f: Chaser, n: number): void {
    if (f.down >= 0 || (f.hp -= n) > 0) return;
    f.hp = 0;
    f.down = 0;
    this.downs++;
    this.events.push({ t: 'down', id: f.id });
  }
}
