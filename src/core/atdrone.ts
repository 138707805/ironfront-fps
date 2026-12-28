import { armorZone, forwardOf, VEHICLES, type Vehicle } from './antitank';
import { clamp, damp, dirFromAngles, yawTo, type Vec3 } from './math';
import { blocked, rayWorld, type Solid } from './solids';

export const DRONE = {
  /** 처음 들고 나가는 수. 파도 하나를 막을 때마다 하나 더 받는다. */
  count: 2,
  /** 배터리(초). 다 떨어지면 그 자리에 떨어진다. */
  battery: 12,
  speed: 34,
  dive: 60,
  /** 표적 위에 떠서 기다리는 높이와 뒤로 물러난 거리(m) */
  high: 9,
  back: 13,
  /** 위에서 내리꽂을 때 이만큼 위를 거쳐 온다(m) */
  over: 9,
  engineDamage: 260,
  /** 이보다 가파르게 내려다보면 상판이다(도) */
  steep: 50,
} as const;

/** 맞은 곳. top·rear는 엔진이라 그대로 들어가고, 옆과 앞은 장갑이 막는다. */
export type DroneSpot = 'top' | 'rear' | 'side' | 'front';
export const DRONE_MULT: Record<DroneSpot, number> = { top: 1, rear: 1, side: 0.35, front: 0.15 };
export const SPOT_TEXT: Record<DroneSpot, string> = { top: '상단 엔진', rear: '후면 엔진', side: '측면 장갑', front: '정면 장갑' };
export const droneDamage = (spot: DroneSpot): number => DRONE.engineDamage * DRONE_MULT[spot];

type Hull = Pick<Vehicle, 'x' | 'z' | 'kind' | 'heading'>;
/** from에서 다가가면 차의 어디를 치는지. from을 비우면 바로 위에서 본 것이다. */
export function weakSpotOf(v: Hull, from: Vec3 = { x: v.x, y: 99, z: v.z }): DroneSpot {
  const flat = Math.hypot(from.x - v.x, from.z - v.z);
  if (Math.atan2(from.y - VEHICLES[v.kind].h, flat) * (180 / Math.PI) >= DRONE.steep) return 'top';
  return armorZone({ x: v.x - from.x, z: v.z - from.z }, forwardOf(v.heading));
}
/** 약점의 자리: 상판 뒤쪽과 차체 뒷면 */
export function spotAt(v: Hull, spot: 'top' | 'rear'): Vec3 {
  const { l, h } = VEHICLES[v.kind];
  const f = forwardOf(v.heading);
  const back = spot === 'rear' ? l : l * 0.45;
  return { x: v.x - f.x * back, y: spot === 'rear' ? h * 0.65 : h, z: v.z - f.z * back };
}
/** 노릴 약점: 뒷면이 보이면 후면 엔진, 아니면 위에서 내리꽂는 상단 엔진 */
export const pickSpot = (v: Hull, from: Vec3, solids: readonly Solid[] = []): 'top' | 'rear' =>
  weakSpotOf(v, from) === 'rear' && !blocked(from, spotAt(v, 'rear'), solids) ? 'rear' : 'top';

export type DroneEvent =
  | { t: 'expire'; at: Vec3 }
  | { t: 'hit'; at: Vec3; v: Vehicle; spot: DroneSpot };

/** 공격 드론. 띄우면 표적의 뒤쪽 하늘에 따라붙고, 다시 누르면 약점으로 돌진한다. */
export class AttackDrone {
  count: number = DRONE.count;
  phase: 'idle' | 'fly' | 'dive' = 'idle';
  battery: number = DRONE.battery;
  x = 0;
  y = 0;
  z = 0;
  yaw = 0;
  target: Vehicle | null = null;
  spot: 'top' | 'rear' = 'top';
  dives = 0;
  kills = 0;
  /** 상단으로 갈 때 표적의 위를 이미 지났는지 */
  private above = false;

  get active(): boolean {
    return this.phase !== 'idle';
  }
  launch(from: Vec3, yaw: number, target: Vehicle | null): boolean {
    if (this.active || !this.count) return false;
    this.count--;
    const d = dirFromAngles(yaw, 0);
    Object.assign(this, { phase: 'fly', battery: DRONE.battery, x: from.x + d.x, y: from.y, z: from.z + d.z, yaw, target, spot: 'top', above: false });
    return true;
  }
  dive(): boolean {
    if (this.phase !== 'fly' || !this.target?.alive) return false;
    this.phase = 'dive';
    this.above = false;
    this.dives++;
    return true;
  }
  /** next: 표적을 잃었을 때 새로 따라갈 차 */
  step(dt: number, next: () => Vehicle | null, solids: readonly Solid[]): DroneEvent | null {
    if (!this.active) return null;
    if (!this.target?.alive) {
      // 돌진하던 표적이 먼저 부서졌으면 다시 떠서 다음 차를 기다린다
      this.target = next();
      this.phase = 'fly';
    }
    this.battery = Math.max(0, this.battery - dt);
    if (!this.battery) return this.end({ t: 'expire', at: this.at });
    const { target: v } = this;
    if (this.phase === 'fly' || !v) {
      if (v) {
        this.spot = pickSpot(v, this, solids);
        const f = forwardOf(v.heading);
        this.move({ x: v.x - f.x * DRONE.back, y: this.y, z: v.z - f.z * DRONE.back }, DRONE.speed * dt);
        this.yaw = yawTo(v.x - this.x, v.z - this.z);
      }
      this.y += (DRONE.high - this.y) * damp(2.2, dt);
      return null;
    }
    const goal = spotAt(v, this.spot);
    // 상단은 표적 위까지 가서 꺾어 내려온다. 비스듬히 들어가면 앞이나 옆 장갑에 부딪힌다.
    if (this.spot === 'top' && !this.above) {
      this.above = this.move({ ...goal, y: goal.y + DRONE.over }, DRONE.dive * dt);
      return null;
    }
    const from = this.at;
    // 내려오는 동안에는 차와 나란히 움직인다
    if (this.above) [this.x, this.z] = [goal.x, goal.z];
    const hit = this.move(goal, DRONE.dive * dt);
    const [dx, dy, dz] = [this.x - from.x, this.y - from.y, this.z - from.z];
    const len = Math.hypot(dx, dy, dz) || 1;
    const d = { x: dx / len, y: dy / len, z: dz / len };
    // 들어온 길을 거슬러 올라가 본 쪽이 맞은 곳이다. 그새 차가 돌아섰으면 옆이나 앞에 부딪힌다.
    if (hit) return this.end({ t: 'hit', at: goal, v, spot: weakSpotOf(v, { x: v.x - d.x * 9, y: VEHICLES[v.kind].h - d.y * 9, z: v.z - d.z * 9 }) });
    return rayWorld(from, d, len, solids)?.solid ? this.end({ t: 'expire', at: this.at }) : null;
  }
  private end(e: DroneEvent): DroneEvent {
    this.phase = 'idle';
    this.target = null;
    return e;
  }
  private get at(): Vec3 {
    return { x: this.x, y: this.y, z: this.z };
  }
  /** 그쪽으로 나아간다. 다 왔으면 true. */
  private move(to: Vec3, step: number): boolean {
    const [dx, dy, dz] = [to.x - this.x, to.y - this.y, to.z - this.z];
    const k = clamp(step / (Math.hypot(dx, dy, dz) || 1), 0, 1);
    this.x += dx * k;
    this.y += dy * k;
    this.z += dz * k;
    return k === 1;
  }
}
