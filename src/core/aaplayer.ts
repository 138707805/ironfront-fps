import { GUN_Y } from './battery';
import { LINE_X } from './fieldmap';
import { anglesTo, flyRound, gap, leadOf, type Mover, type Round } from './flight';
import { clamp, dirFromAngles, mulberry32, type Vec3 } from './math';
import { MOUTH, mouthOf, PIT, TUBE, type Tube } from './muzzle';
import { rayWorld, type Solid } from './solids';

/** 제5막에서 플레이어가 직접 앉는 대공포 세 문. 아군 포대(battery.ts)와는 따로 돈다. */
export const AA_KINDS = ['twin20', 'flak88', 'quad'] as const;
export type AaKind = (typeof AA_KINDS)[number];
export type AaNo = 0 | 1 | 2;
export interface AaSpec {
  readonly name: string;
  /** 총열마다 [좌우, 위아래] 자리(m) */
  readonly barrels: readonly (readonly [number, number])[];
  /** 초당 발수 */
  readonly rate: number;
  /** 탄속(m/s)과 탄이 사라지기까지(초). 둘을 곱한 것이 사거리다. */
  readonly speed: number;
  readonly life: number;
  readonly spread: number;
  /** 한 발의 피해: 사람, 수송기 */
  readonly man: number;
  readonly plane: number;
  /** 한 발에 오르는 과열(%), 쉬는 동안 초당 식는 양, 100%에 닿으면 잠기는 시간 */
  readonly heat: number;
  readonly cool: number;
  readonly lock: number;
  /** 한 번에 물리는 탄과 다시 채우는 시간 */
  readonly mag: number;
  readonly reload: number;
  /** 시한신관이 터질 때 파편이 닿는 반경(m). 큰 기체는 더 멀리서도 뚫린다. */
  readonly fuse?: { readonly man: number; readonly plane: number };
}
export const AA_SPECS: Readonly<Record<AaKind, AaSpec>> = {
  twin20: { name: '20mm 2연장', barrels: [[-0.3, 0], [0.3, 0]], rate: 10, speed: 320, life: 0.95, spread: 0.004, man: 40, plane: 6, heat: 1.1, cool: 26, lock: 1.6, mag: 80, reload: 2.2 },
  flak88: { name: '88mm 중대공포', barrels: [[0, 0]], rate: 2, speed: 420, life: 1, spread: 0, man: 120, plane: 210, heat: 8, cool: 12, lock: 2, mag: 1, reload: 2.4, fuse: { man: 13, plane: 36 } },
  quad: { name: '4연장 화망포', barrels: [[-0.32, 0.1], [0.32, -0.12], [0.32, 0.1], [-0.32, -0.12]], rate: 28, speed: 260, life: 0.9, spread: 0.014, man: 26, plane: 5, heat: 1.15, cool: 36, lock: 2.6, mag: 240, reload: 3.6 },
};
export const rangeOf = (s: AaSpec): number => s.speed * s.life;
/** 포좌의 자리와 내려서는 자리. 참호 바로 뒤, 아군 포대와 상자·등 사이의 빈 땅. */
export const AA_POSTS: readonly { readonly x: number; readonly z: number; readonly exit: { readonly x: number; readonly z: number } }[] = [
  { x: LINE_X - 0.6, z: -14.5, exit: { x: LINE_X - 0.6, z: -11.6 } },
  { x: LINE_X - 4.4, z: 4.4, exit: { x: LINE_X - 1.5, z: 4.4 } },
  { x: LINE_X - 0.6, z: 16.5, exit: { x: LINE_X - 0.6, z: 13.6 } },
];
/** 플레이어 포의 총열. 총열은 축 아래에 달려 있어, 굵게 키운 만큼 들어 올린다. */
export function tubeOfPost(gun: AaNo, barrel: number): Tube {
  const [w, l] = TUBE[gun]!;
  const [x, y] = AA_SPECS[AA_KINDS[gun]!].barrels[barrel]!;
  return { x, y: y - MOUTH.y * (w - PIT.scale), w, l };
}
/** 플레이어 포의 총구 */
export const mouthOfPost = (gun: AaNo, barrel: number, yaw: number, pitch: number): Vec3 => mouthOf(AA_POSTS[gun]!, yaw, pitch, tubeOfPost(gun, barrel));
export const AA_SEAT = {
  /** 이 안에 서면 탈 수 있다 */
  reach: 4.2,
  /** 앉은 눈높이는 총열의 회전축보다 조금 위다 */
  eye: GUN_Y + 0.12,
  pitch: [-0.14, 1.48],
  /** 신관이 노릴 표적을 찾는 각도와, 없을 때의 사거리 비율 */
  gate: 0.17,
  idle: 0.6,
  /** 손을 뗀 뒤 식기 시작하기까지 */
  rest: 0.15,
} as const;
/** 수송기 한 대가 버티는 피해 */
export const AA_HULL = 200;
const BODY = { man: 1.5, plane: 9 } as const;
/** 느린 기기에서 한 걸음이 길어도 이만큼까지만 몰아 쏜다 */
const BATCH = 6;

export interface AaTarget extends Mover {
  readonly id: number;
  readonly plane: boolean;
  /** 이 기체가 버티는 피해. 비우면 AA_HULL. */
  readonly hull?: number;
}
export interface AaRound extends Round {
  readonly kind: AaKind;
  /** 쏜 총열의 번호. 화면이 예광탄을 그 총구에서 뽑아낼 때만 쓴다. */
  readonly barrel: number;
}
export type AaEvent =
  | { t: 'shot'; gun: AaNo; barrel: number; to: Vec3 }
  | { t: 'hit'; who: AaTarget; damage: number; at: Vec3; /** 수송기가 이 한 발로 떨어진다 */ down: boolean }
  | { t: 'burst'; at: Vec3 }
  | { t: 'ground'; at: Vec3 }
  | { t: 'jam' | 'ready' | 'empty' | 'loaded'; gun: AaNo };

/** 신관이 터진 데서 d미터 떨어진 표적이 입는 피해: 반경의 절반까지 온전하고 끝에서 45% */
export function burstDamage(s: AaSpec, plane: boolean, d: number): number {
  const r = s.fuse?.[plane ? 'plane' : 'man'] ?? 0;
  return d > r ? 0 : (plane ? s.plane : s.man) * (1 - 0.55 * clamp(d / (r / 2) - 1, 0, 1));
}

export class AaPlayer {
  gun: AaNo | null = null;
  yaw = -Math.PI / 2;
  pitch = 0.4;
  /** 검증용 조준점과 방아쇠 */
  point: Vec3 | null = null;
  hold = false;
  rounds: AaRound[] = [];
  /** 이 포들로 떨어뜨린 병사와 수송기 */
  men = 0;
  planes = 0;
  readonly events: AaEvent[] = [];
  readonly racks = AA_KINDS.map((k) => ({ heat: 0, jam: 0, ammo: AA_SPECS[k].mag, reload: 0, cool: 0, rest: 0, side: 0 }));
  private readonly hull = new Map<number, number>();
  private readonly rng = mulberry32(88);

  /** specs: 세 문의 제원. 비우면 가까운 하늘을 지키는 기본값이다. */
  constructor(readonly specs: Readonly<Record<AaKind, AaSpec>> = AA_SPECS) {}

  get kind(): AaKind | null {
    return this.gun === null ? null : AA_KINDS[this.gun]!;
  }
  get spec(): AaSpec | null {
    return this.kind && this.specs[this.kind];
  }
  get rack() {
    return this.gun === null ? null : this.racks[this.gun]!;
  }
  /** 앉은 눈의 자리 */
  get eye(): Vec3 {
    const { x, z } = AA_POSTS[this.gun ?? 0]!;
    return { x, y: AA_SEAT.eye, z };
  }
  /** 손이 닿는 포 */
  near(p: { x: number; z: number }): AaNo | null {
    const far = AA_POSTS.map((g) => Math.hypot(g.x - p.x, g.z - p.z));
    const i = far.indexOf(Math.min(...far));
    return far[i]! <= AA_SEAT.reach ? (i as AaNo) : null;
  }
  mount(gun: AaNo): boolean {
    if (this.gun === gun) return false;
    this.unmount();
    this.gun = gun;
    return true;
  }
  unmount(): boolean {
    if (this.gun === null) return false;
    this.gun = this.point = null;
    this.hold = false;
    return true;
  }
  look(yaw: number, pitch: number): void {
    this.yaw = yaw;
    this.pitch = clamp(pitch, AA_SEAT.pitch[0], AA_SEAT.pitch[1]);
  }
  /** 조준선에서 가장 가까운 표적. gate보다 벌어졌으면 없다. */
  focus(targets: readonly AaTarget[], gate: number = AA_SEAT.gate): AaTarget | null {
    const { eye, spec } = this;
    const d = dirFromAngles(this.yaw, this.pitch);
    let best: AaTarget | null = null;
    for (const t of targets) {
      const p = leadOf(eye, t, spec!.speed);
      if (!p || p.t > spec!.life) continue;
      const l = gap(eye, p);
      const off = Math.acos(clamp(((p.x - eye.x) * d.x + (p.y - eye.y) * d.y + (p.z - eye.z) * d.z) / l, -1, 1));
      if (off < gate) [best, gate] = [t, off];
    }
    return best;
  }
  /** 신관에 맞출 시간(초) */
  fuse(targets: readonly AaTarget[]): number {
    const { spec, eye } = this;
    if (this.point) return Math.min(spec!.life, gap(eye, this.point) / spec!.speed);
    const t = this.focus(targets);
    return t ? leadOf(eye, t, spec!.speed)!.t : spec!.life * AA_SEAT.idle;
  }

  step(dt: number, trigger: boolean, targets: readonly AaTarget[], solids: readonly Solid[] = []): void {
    this.racks.forEach((r, i) => this.tend(r, i as AaNo, dt));
    if (this.gun !== null) {
      if (this.point) {
        const a = anglesTo(this.eye, this.point);
        this.look(a.yaw, a.pitch);
      }
      if (trigger || this.hold) this.fire(targets);
    }
    this.rounds = this.rounds.filter((s) => this.fly(s, dt, targets, solids));
    // 편대가 지나가면 입힌 상처도 잊는다
    for (const id of this.hull.keys()) if (!targets.some((t) => t.plane && t.id === id)) this.hull.delete(id);
  }
  private tend(r: (typeof this.racks)[number], gun: AaNo, dt: number): void {
    const s = this.specs[AA_KINDS[gun]!];
    // 쏘는 동안에는 식지 않는다
    if ((r.rest += dt) > AA_SEAT.rest || r.jam > 0) r.heat = Math.max(0, r.heat - s.cool * dt);
    r.cool = Math.max(r.cool - dt, -dt);
    if (r.jam > 0 && (r.jam -= dt) <= 0) this.events.push({ t: 'ready', gun });
    if (r.reload > 0 && (r.reload -= dt) <= 0) {
      r.ammo = s.mag;
      this.events.push({ t: 'loaded', gun });
    }
  }
  private fire(targets: readonly AaTarget[]): void {
    const [gun, s, r, kind, eye] = [this.gun!, this.spec!, this.rack!, this.kind!, this.eye];
    for (let n = 0; n < BATCH && r.cool <= 0 && r.jam <= 0 && r.reload <= 0; n++) {
      const barrel = r.side;
      r.side = (r.side + 1) % s.barrels.length;
      r.cool += 1 / s.rate;
      r.rest = 0;
      const off = (): number => (this.rng() * 2 - 1) * s.spread;
      const d = dirFromAngles(this.yaw + off(), this.pitch + off());
      this.rounds.push({ kind, barrel, ...eye, vx: d.x * s.speed, vy: d.y * s.speed, vz: d.z * s.speed, left: s.fuse ? this.fuse(targets) : s.life });
      const k = rangeOf(s) * 0.6;
      this.events.push({ t: 'shot', gun, barrel, to: { x: eye.x + d.x * k, y: eye.y + d.y * k, z: eye.z + d.z * k } });
      if (--r.ammo <= 0) {
        r.reload = s.reload;
        this.events.push({ t: 'empty', gun });
      }
      if ((r.heat += s.heat) < 100) continue;
      r.heat = 100;
      r.jam = s.lock;
      this.events.push({ t: 'jam', gun });
    }
  }
  /** 한 발을 옮긴다. 아직 날고 있으면 true. */
  private fly(s: AaRound, dt: number, targets: readonly AaTarget[], solids: readonly Solid[]): boolean {
    const spec = this.specs[s.kind];
    const from = { x: s.x, y: s.y, z: s.z };
    // 신관은 정한 때에 정확히 터진다: 한 걸음이 길면 그만큼만 간다
    const k = Math.min(dt, s.left);
    const wall = Math.min(from.y, from.y + s.vy * k) < 14 ? rayWorld(from, { x: s.vx / spec.speed, y: s.vy / spec.speed, z: s.vz / spec.speed }, spec.speed * k, solids) : null;
    const hit = flyRound(s, wall ? wall.t / spec.speed : k, targets, (t) => BODY[t.plane ? 'plane' : 'man']);
    const at = { x: s.x, y: s.y, z: s.z };
    if (!hit && !wall && s.left > 1e-6) return true;
    if (spec.fuse) {
      this.events.push({ t: 'burst', at });
      for (const t of targets) this.hurt(t, burstDamage(spec, t.plane, gap(at, t)), at);
    } else if (hit) this.hurt(hit, hit.plane ? spec.plane : spec.man, at);
    else if (wall) this.events.push({ t: 'ground', at });
    return false;
  }
  /** 표적에 남은 몸. 맞은 적이 없으면 온전하다. */
  hullOf(t: AaTarget): number {
    return Math.max(0, this.hull.get(t.id) ?? t.hull ?? AA_HULL);
  }
  private hurt(who: AaTarget, damage: number, at: Vec3): void {
    if (!damage) return;
    let down = false;
    if (who.plane) {
      const left = this.hull.get(who.id) ?? who.hull ?? AA_HULL;
      this.hull.set(who.id, left - damage);
      down = left > 0 && left <= damage;
      if (down) this.planes++;
    }
    this.events.push({ t: 'hit', who, damage, at, down });
  }
}
