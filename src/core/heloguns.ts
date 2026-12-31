import { angleOf } from './flight';
import { clamp, dirFromAngles, lerp, smooth, wrapAngle, yawTo, type Rng, type Vec3 } from './math';
import { massif, SITE } from './mountmap';
import { blocked, type Solids } from './solids';

/** 퇴출 헬기의 교전: 계곡을 왼쪽으로 한 바퀴 돌며 문의 총으로 땅의 저항을 걷어 낸 뒤 안개로 빠진다 */
export const HELO = {
  hp: 100,
  /** 떠오르는 시간과 높이, 계곡을 도는 시간, 안개로 빠지는 시간과 그 길을 다 나는 시간(초) */
  lift: 4,
  up: 14,
  orbit: 30,
  exit: 5.5,
  way: 9.5,
  /** 도는 길: 가운데, 반지름, 높이(m), 들어서는 각과 나서는 각(라디안) */
  mid: { x: 18, z: 6 },
  rx: 50,
  rz: 48,
  y: 47,
  from: 0.87,
  to: Math.PI * 2.5,
  /** 저항이 다 꺼지면 이만큼 서둘러 돈다 */
  rush: 2.2,
  /** 거치 기관총: 연사 간격(초), 맞는 각(라디안), 한 발의 피해, 탄, 한 발마다 오르는 열과 초당 식는 열, 방아쇠를 당긴 동안 식는 몫, 식어야 다시 쏘는 선 */
  gun: { rate: 0.075, cone: 0.05, hit: 9, ammo: 320, heat: 0.026, cool: 0.3, busy: 0.35, back: 0.35 },
  /** 개인화기: 느리고 약하지만 과열이 없고 더 곧다 */
  arm: { rate: 0.12, cone: 0.04, hit: 6, mag: 30, reload: 1.9 },
  /** 대공 진지와 소총수: 버티는 정도, 쏘는 간격, 맞힐 확률, 기체와 사람이 입는 피해, 닿는 거리 */
  aa: { hp: 80, gap: [1.1, 1.9], aim: 0.42, hull: 6, body: 5, range: 105 },
  rifle: { hp: 36, gap: [0.45, 1], aim: 0.3, hull: 1.6, body: 2.4, range: 95 },
  /** 기체가 맞았을 때 사람까지 다칠 확률 */
  spill: 0.28,
  /** 총알이 곁을 스치면 고개를 숙이는 시간(초)과 그동안의 명중 배율 */
  duck: 2.4,
  ducked: 0.15,
  /** 스치는 것으로 치는 각의 배율 */
  graze: 2.6,
  /** 쏘기 시작하기까지의 말미(초) */
  grace: 2.2,
} as const;
const H = HELO;

export type ThreatKind = 'aa' | 'rifle';
export interface Threat extends Vec3 {
  id: number;
  kind: ThreatKind;
  hp: number;
  alive: boolean;
  /** 다음에 쏘기까지와 고개를 숙이고 있을 시간 */
  t: number;
  quiet: number;
}
export type HeloGunEvent =
  | { t: 'theirs'; id: number; hit: boolean; hull: number; body: number }
  | { t: 'mine'; to: Vec3; hit: boolean }
  | { t: 'down'; id: number }
  | { t: 'overheat' }
  | { t: 'reload' }
  | { t: 'dry' }
  | { t: 'clear' };

/** 저항의 자리. 앞의 둘은 역습 때 땅에서도 끌 수 있는 대공 진지다. */
export const AA_SITES = [{ x: 16, z: -18 }, { x: 54, z: 21 }] as const;
const POSTS: readonly { x: number; z: number; kind: ThreatKind }[] = [
  ...AA_SITES.map((p) => ({ ...p, kind: 'aa' as const })),
  { x: -10, z: 23, kind: 'aa' },
  { x: 28, z: 12, kind: 'rifle' },
  { x: 45, z: 14, kind: 'rifle' },
  { x: 5, z: 13, kind: 'rifle' },
  { x: 25, z: 36, kind: 'rifle' },
  { x: 2, z: -14, kind: 'rifle' },
];

export interface GunPose extends Vec3 {
  yaw: number;
  pitch: number;
  bank: number;
}
const PAD = SITE.pad;
const ring = (u: number): Vec3 => {
  const a = lerp(H.from, H.to, clamp(u / H.orbit, 0, 1));
  return { x: H.mid.x + Math.cos(a) * H.rx, y: H.y, z: H.mid.z - Math.sin(a) * H.rz };
};
/** u: 떠오른 뒤 날아온 시간. 도는 길에 부드럽게 들어섰다가 서쪽 안개로 빠진다. */
function track(u: number): Vec3 {
  const p = ring(u);
  if (u <= H.orbit) {
    const k = smooth(0, 7, u);
    return { x: lerp(PAD.x, p.x, k), y: lerp(PAD.y + H.up, p.y, k), z: lerp(PAD.z, p.z, k) };
  }
  // 나서는 자리는 북쪽 끝이고 기수는 서쪽이다
  const k = (u - H.orbit) / H.way;
  const [v, q] = [(H.rx * (H.to - H.from)) / H.orbit, k * H.way];
  return { x: p.x - v * q - 180 * k * k, y: p.y + 100 * k * k, z: p.z + 40 * k * k };
}
export function orbitAt(u: number): GunPose {
  const [p, n] = [track(u), track(u + 0.2)];
  const settle = smooth(0, 4, u);
  const yaw = Math.hypot(n.x - p.x, n.z - p.z) > 1e-4 ? yawTo(n.x - p.x, n.z - p.z) : 0;
  return { ...p, yaw: wrapAngle(yaw * settle), pitch: -0.1 * settle, bank: 0.16 * settle * (1 - smooth(H.orbit - 1, H.orbit + 2, u)) };
}

export class HeloFight {
  hp: number = H.hp;
  threats: Threat[] = [];
  events: HeloGunEvent[] = [];
  /** 떠오른 뒤 날아온 길(초). 저항이 꺼지면 더 빨리 돈다. */
  u = 0;
  kills = 0;
  shots = 0;
  hits = 0;
  /** 거치 총을 잡고 있는지. 놓으면 개인화기를 든다. */
  mounted = true;
  ammo: number = H.gun.ammo;
  heat = 0;
  jam = false;
  mag: number = H.arm.mag;
  private load = 0;
  private shotT = 0;
  private clock = 0;
  private cleared = false;
  /** 떨어지기 시작한 뒤의 시간. 멀쩡하면 -1. */
  private sinking = -1;

  /** dead: 땅에서 미리 끈 대공 진지의 차례 */
  constructor(private readonly rng: Rng, dead: readonly number[] = []) {
    const land = massif();
    this.threats = POSTS.map(({ x, z, kind }, id) => ({ id, kind, x, y: land.height(x, z), z, hp: dead.includes(id) ? 0 : H[kind].hp, alive: !dead.includes(id), t: H.grace + rng() * 1.6, quiet: 0 }));
  }
  get live(): Threat[] {
    return this.threats.filter((t) => t.alive);
  }
  get suppressed(): number {
    return this.live.filter((t) => t.quiet > 0).length;
  }
  /** 남은 저항의 세기 0..1. 고개를 숙인 쪽은 빼고 센다. */
  get resistance(): number {
    return this.live.filter((t) => t.quiet <= 0).length / this.threats.length;
  }
  get phase(): 'lift' | 'orbit' | 'exit' {
    return this.u <= 0 ? 'lift' : this.u < H.orbit ? 'orbit' : 'exit';
  }
  get gone(): boolean {
    return this.u >= H.orbit + H.exit;
  }
  /** 다음 한 발을 쏠 수 있는지 */
  get ready(): boolean {
    return this.mounted ? !this.jam && this.ammo > 0 : this.load <= 0 && this.mag > 0;
  }
  /** lift: 막 떠오르는 동안 지난 시간. 그 뒤로는 null. */
  pose(lift: number | null): GunPose {
    if (lift !== null) return { x: PAD.x, y: PAD.y + H.up * smooth(0, H.lift, lift), z: PAD.z, yaw: 0, pitch: 0, bank: 0 };
    const p = orbitAt(this.u);
    if (this.sinking < 0) return p;
    const s = this.sinking;
    return { ...p, y: Math.max(massif().height(p.x, p.z) + 1, p.y - 5 * s * s), yaw: wrapAngle(p.yaw + s * s * 0.5), pitch: p.pitch - 0.2 * smooth(0, 2, s), bank: p.bank + 0.4 * smooth(0, 2, s) };
  }
  fly(dt: number): void {
    if (this.sinking >= 0) this.sinking += dt;
    this.u += dt * (!this.live.length && this.u < H.orbit ? H.rush : 1);
  }
  swap(on = !this.mounted): boolean {
    if (on === this.mounted) return false;
    this.mounted = on;
    this.shotT = 0.35;
    return true;
  }
  /** 기체 가운데를 노리는 저항의 사격과 총의 열. aim: 방아쇠를 당기고 있을 때의 눈 */
  step(dt: number, hull: Vec3, aim: { eye: Vec3; yaw: number; pitch: number } | null, solids: Solids): void {
    this.clock += dt;
    this.shotT = Math.max(this.shotT - dt, -dt);
    this.heat = Math.max(0, this.heat - H.gun.cool * dt * (aim && this.mounted && !this.jam ? H.gun.busy : 1));
    if (this.jam && this.heat <= H.gun.back) this.jam = false;
    if (this.load > 0 && (this.load -= dt) <= 0) this.mag = H.arm.mag;
    while (aim && this.shotT <= 0) if (!this.shoot(aim, solids)) break;
    if (this.sinking >= 0 || this.u >= H.orbit) return;
    for (const f of this.live) this.fire(f, dt, hull, solids);
  }
  private fire(f: Threat, dt: number, hull: Vec3, solids: Solids): void {
    f.quiet = Math.max(0, f.quiet - dt);
    if ((f.t -= dt) > 0) return;
    const k = H[f.kind];
    f.t = lerp(k.gap[0], k.gap[1], this.rng());
    const d = Math.hypot(hull.x - f.x, hull.y - f.y, hull.z - f.z);
    if (d > k.range || blocked({ x: f.x, y: f.y + 2, z: f.z }, hull, solids)) return;
    const hit = this.rng() < k.aim * (1 - (0.5 * d) / k.range) * (f.quiet > 0 ? H.ducked : 1);
    const body = hit && this.rng() < H.spill ? k.body : 0;
    if (hit) this.hp = Math.max(0, this.hp - k.hull);
    if (this.hp <= 0) this.sinking = 0;
    this.events.push({ t: 'theirs', id: f.id, hit, hull: hit ? k.hull : 0, body });
  }
  /** 한 발. 눈에서 가장 가까운 각에 있는 저항이 맞고, 곁을 스치면 고개를 숙인다. */
  shoot({ eye, yaw, pitch }: { eye: Vec3; yaw: number; pitch: number }, solids: Solids): boolean {
    if (!this.ready) {
      if (this.shotT <= 0) this.events.push({ t: 'dry' });
      this.shotT = 0.4;
      return false;
    }
    const w = this.mounted ? H.gun : H.arm;
    this.shotT = Math.max(this.shotT, 0) + w.rate;
    this.shots++;
    if (this.mounted) {
      this.ammo--;
      this.heat = Math.min(1, this.heat + H.gun.heat);
      if (this.heat >= 1) {
        this.jam = true;
        this.events.push({ t: 'overheat' });
      }
    } else if (--this.mag <= 0) {
      this.load = H.arm.reload;
      this.events.push({ t: 'reload' });
    }
    const dir = dirFromAngles(yaw, pitch);
    const at = (f: Threat): Vec3 => ({ x: f.x, y: f.y + 1.4, z: f.z });
    const off = (f: Threat): number => angleOf({ x: f.x - eye.x, y: f.y + 1.4 - eye.y, z: f.z - eye.z }, dir);
    const near = this.live.map((f) => ({ f, a: off(f) })).filter(({ f, a }) => a < w.cone * H.graze && !blocked(eye, at(f), solids)).sort((a, b) => a.a - b.a);
    for (const { f } of near) f.quiet = H.duck;
    const best = near[0];
    const hit = !!best && best.a < w.cone;
    const to = hit ? at(best.f) : { x: eye.x + dir.x * 120, y: eye.y + dir.y * 120, z: eye.z + dir.z * 120 };
    this.events.push({ t: 'mine', to, hit });
    if (!hit) return true;
    this.hits++;
    if ((best.f.hp -= w.hit) > 0) return true;
    best.f.alive = false;
    this.kills++;
    this.events.push({ t: 'down', id: best.f.id });
    if (!this.live.length && !this.cleared) {
      this.cleared = true;
      this.events.push({ t: 'clear' });
    }
    return true;
  }
}
