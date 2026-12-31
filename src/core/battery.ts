import type { Airdrop } from './airdrop';
import { LINE_X } from './fieldmap';
import { anglesTo } from './flight';
import { Losses, type LossEvent, type LossPlan, type Tumble } from './losses';
import { damp, lerp, mulberry32, wrapAngle, type Vec3 } from './math';
import { AXIS_Y, mouthOf, tubeOfGun } from './muzzle';

/** 적 수송기 편대가 지나는 길: 북(-z)에서 남(+z)으로. life는 하늘에 떠 있는 시간. */
export const PASS = { y: 96, speed: 64, from: -230, life: 11, lead: 3.4 } as const;
/** 편대의 비행로. glide: 멀리서는 이 기울기만큼 높이 떠 있다가 내려온다. reach: 아군 포대가 노리는 거리. */
export interface Pass {
  readonly y: number;
  readonly speed: number;
  readonly from: number;
  readonly life: number;
  readonly lead: number;
  readonly glide?: number;
  readonly reach?: number;
}
/** 내려오기 시작하는 곳: 전장에서 이만큼 앞에서 강하 고도에 닿는다 */
const LEVEL = -260;
/** 비행로의 z에서 강하 고도보다 얼마나 높이 떠 있는지 */
export const climbOf = (way: Pass, z: number): number => Math.max(0, LEVEL - z) * (way.glide ?? 0);
/** 나란히 나는 세 대의 자리 */
export const TRIO = [[-2, 0, 0], [-26, 5, -30], [24, 3, -34]] as const;
/** 아군 대공포 진지. 참호 앞에 둘, 길가 뒤에 둘. tracer는 예광탄의 색. */
export const GUNS: readonly { x: number; z: number; tracer: number }[] = [
  { x: LINE_X + 14, z: -17.5, tracer: 0xff2408 },
  { x: LINE_X + 13, z: 14.5, tracer: 0x18ff30 },
  { x: LINE_X - 6.5, z: -16.5, tracer: 0xffb400 },
  { x: LINE_X - 6.5, z: 17.5, tracer: 0xff2408 },
];
/** 포좌의 회전축 높이 */
export const GUN_Y = AXIS_Y;
/** 무리마다 대공포가 떨어뜨리는 수송기(TRIO의 차례)와 맞는 때. 이미 낙하산을 뿌리러 들어온 뒤라 내리는 수는 같다. */
const KILLS: readonly Readonly<Record<number, number>>[] = [{ 2: 1.9 }, {}, { 1: 2.4 }, { 0: 2.1 }, { 1: 1.8, 2: 2.9 }];
/** 한 줄기의 길이와 쉬는 시간, 발 사이(초). 수송기가 없으면 멀리 내려오는 무리를 이따금 쏜다. */
const BURST = { on: 1.15, off: 0.5, gap: 0.12, idle: [9, 3.6] } as const;
/** 총열이 표적에서 이보다 벌어져 있으면(라디안) 돌리기만 하고 쏘지 않는다 */
const LINED = 0.14;

export interface Gun extends Vec3 {
  yaw: number;
  pitch: number;
  firing: boolean;
  /** 다음 발까지 */
  cool: number;
  /** 이번에 쏠 총열(0 왼쪽, 1 오른쪽). 번갈아 쏜다. */
  side: number;
}
export type BatteryEvent =
  | { t: 'shot'; gun: number; /** 쏜 총열과 그 총구의 자리 */ side: number; from: Vec3; to: Vec3; /** 표적 곁에서 터지는 탄 */ burst: boolean }
  | LossEvent;

/** 제5막의 아군 대공포. 적 수송기만 노리며, 낙하산·방어선 규칙과 점수에는 끼지 않는다. */
export class Battery {
  readonly guns: Gun[] = GUNS.map(({ x, z }) => ({ x, y: GUN_Y, z, yaw: -Math.PI / 2, pitch: 0.7, firing: false, cool: 0, side: 0 }));
  /** 이번 편대가 나타난 뒤 지난 시간. 하늘이 비었으면 -1. */
  t = -1;
  /** 검증용 명령: true는 계속 쏘기, false는 멈추기, null이면 스스로 정한다 */
  order: boolean | null = null;
  private clock = 0;
  private no = 0;
  private losses = new Losses([]);
  private before = 0;
  private readonly rng = mulberry32(505);

  /** way: 비행로, slots: 함께 나는 기체의 자리. 비우면 가까이 나타나는 세 대다. */
  constructor(readonly way: Pass = PASS, readonly slots: readonly (readonly [number, number, number])[] = TRIO) {}

  /** 대공포가 떨어뜨린 수송기 수 */
  get downed(): number {
    return this.before + this.losses.lost;
  }
  get firing(): boolean {
    return this.guns.some((g) => g.firing);
  }
  get plan(): Losses {
    return this.losses;
  }
  /** 편대가 나타난다. kills가 비면 아무도 떨어지지 않는 편대다. */
  private raid(kills: Readonly<Record<number, number>>, from = 0): void {
    this.t = from;
    this.before += this.losses.lost;
    // 먼 길을 오는 편대는 그만큼 늦게, 같은 자리에서 맞는다
    const late = this.way.lead - PASS.lead;
    this.losses = new Losses(this.slots.map(([, y], id): LossPlan => ({ id, at: (kills[id] ?? Infinity) + late, side: 1, burn: 0.8, depth: this.way.y + y })));
  }
  /** 다음 무리의 편대. 이미 하늘에 있으면 그대로 둔다. */
  pass(): void {
    if (this.t < 0) this.raid(KILLS[this.no++] ?? {});
  }
  /** 수송기 n대를 지금 맞힌다. 하늘이 비었으면 한 편대를 불러온다. 맞힌 수를 돌려준다. */
  strike(n = 1): number {
    if (this.t < 0) this.raid({}, this.way.lead - 1.4);
    let hit = 0;
    while (hit < n && this.losses.strike() !== null) hit++;
    return hit;
  }

  tumble(id: number): Tumble | null {
    return this.losses.tumble(id);
  }
  /** 수송기의 자리. 맞은 기체는 기운 쪽(동쪽)으로 미끄러지며 떨어진다. */
  plane(id: number): Vec3 {
    const { way } = this;
    const [x, y, back] = this.slots[id]!;
    const t = this.losses.tumble(id);
    const z = way.from + this.t * way.speed + back - (t?.z ?? 0);
    // 높은 데서 맞은 기체도 땅에 닿을 때 터진다
    return { x: x - (t?.x ?? 0), y: way.y + y + (t?.y ?? 0) + climbOf(way, z) * (1 + (t?.y ?? 0) / (way.y + y)), z };
  }
  /** 성한 기체의 속도 */
  flow(id: number): { vx: number; vy: number; vz: number } {
    const { way } = this;
    return { vx: 0, vy: climbOf(way, this.plane(id).z) > 0 ? -(way.glide ?? 0) * way.speed : 0, vz: way.speed };
  }

  step(dt: number, drop: Airdrop): BatteryEvent[] {
    this.clock += dt;
    // 무리가 뛰어내릴 즈음 머리 위에 오도록 미리 나타난다
    if (this.t < 0 && drop.wave < drop.waves && drop.next < this.way.lead && !drop.over) this.pass();
    const out: BatteryEvent[] = [];
    if (this.t >= 0) {
      this.t += dt;
      out.push(...this.losses.step(dt));
      if (this.t > this.way.life && !this.slots.some((_, id) => this.losses.hit(id) && !this.losses.down(id))) this.t = -1;
    }
    this.guns.forEach((g, i) => this.aim(g, i, dt, drop.over, out));
    return out;
  }
  /** 가장 가까운 성한 수송기, 없으면 마을 너머로 내려오는 먼 무리 */
  private target(g: Gun, i: number): { at: Vec3; plane: boolean } {
    let at: Vec3 | null = null;
    if (this.t >= 0) {
      for (let id = 0; id < this.slots.length; id++) {
        const p = this.plane(id);
        if (this.losses.down(id) || Math.abs(p.z) > (this.way.reach ?? 210) || (at && Math.abs(at.z - g.z) <= Math.abs(p.z - g.z))) continue;
        at = p;
      }
    }
    if (at) return { at, plane: true };
    return { at: { x: 210 + i * 22, y: 62 + Math.sin(this.clock * 0.35 + i) * 26, z: Math.sin(this.clock * 0.21 + i * 1.9) * 120 }, plane: false };
  }
  private aim(g: Gun, i: number, dt: number, over: boolean, out: BatteryEvent[]): void {
    const { at, plane } = this.target(g, i);
    const want = anglesTo(g, at);
    g.yaw = wrapAngle(g.yaw + wrapAngle(want.yaw - g.yaw) * damp(7, dt));
    g.pitch = lerp(g.pitch, want.pitch, damp(7, dt));
    const [every, sec] = BURST.idle;
    const busy = plane || (this.clock + i * 2.3) % every < sec;
    const on = (this.clock + i * 0.4) % (BURST.on + BURST.off) < BURST.on;
    g.firing = this.order ?? (!over && busy && on);
    if (!g.firing) return;
    // 느린 기기에서 한 걸음이 길어도 한 번에 한 발씩만 낸다
    if ((g.cool -= dt) > 0) return;
    if (Math.hypot(wrapAngle(want.yaw - g.yaw) * Math.cos(want.pitch), want.pitch - g.pitch) > LINED) return;
    g.cool = BURST.gap;
    const { side } = g;
    g.side = 1 - side;
    const off = (k: number): number => (this.rng() * 2 - 1) * k;
    const miss = plane ? 7 : 26;
    out.push({ t: 'shot', gun: i, side, from: mouthOf(g, g.yaw, g.pitch, tubeOfGun(side)), to: { x: at.x + off(miss), y: at.y + off(miss), z: at.z + off(miss) + (plane ? 6 : 0) }, burst: this.rng() < 0.34 });
  }
}
