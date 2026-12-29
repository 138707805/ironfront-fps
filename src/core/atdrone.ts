import { drainOf, lockOf, turnOf } from './atescale';
import { armorZone, forwardOf, rayVehicle, VEHICLES, type ArmorZone, type Vehicle } from './antitank';
import { clamp, damp, dirFromAngles, wrapAngle, yawTo, type Vec3 } from './math';
import { rayWorld, type Solid } from './solids';

export const DRONE = {
  count: 3,
  /** 파도를 막을 때마다 더 받는 수. 처음 것까지 7기로 차량 6대를 잡는다. */
  supply: 2,
  /** 한 번 떠 있을 수 있는 시간(초) */
  battery: 28,
  /** 조종할 때, 서두를 때, 들이받을 때의 빠르기(m/s) */
  cruise: 20,
  boost: 31,
  ram: 48,
  /** 쫓을 차 없이 돌진할 때 버티는 시간(초) */
  reach: 3.6,
  /** 조종간을 따라붙는 빠르기. 작을수록 미끄러진다. */
  grip: 3.4,
  /** 띄우면 저절로 솟는 시간과 빠르기 */
  rise: { sec: 1.1, speed: 6 },
  floor: 0.35,
  ceiling: 48,
  /** 교차로에서 이보다 멀리는 전파가 닿지 않는다 */
  range: 330,
  /** 조준선에서 이 각(도) 안의 차를 잡고, 돌진하는 동안 이 빠르기(라디안/초)로 끌려간다 */
  lock: { deg: 15, range: 140, turn: 1.7 },
  /** 들이받으면 어디를 맞혀도 전차까지 한 방이다 */
  damage: 260,
  /** 빗나가 바로 옆에서 터졌을 때: 차체에서 이 거리 안이면 절반이 들어간다 */
  near: 2.4,
  /** 이보다 가파르게(도) 내려다보면 상단 엔진이다 */
  steep: 15,
} as const;
export type DroneSpot = ArmorZone | 'top';
export const SPOT_TEXT: Record<DroneSpot, string> = { top: '상단 엔진', rear: '후면 엔진', side: '측면', front: '정면' };

/** from에서 곧장 들이받으면 맞을 자리 */
export function weakSpotOf(v: Vehicle, from: Vec3 = { x: v.x, y: 9, z: v.z }): DroneSpot {
  const flat = Math.hypot(v.x - from.x, v.z - from.z);
  if ((Math.atan2(from.y - VEHICLES[v.kind].h, flat) * 180) / Math.PI > DRONE.steep) return 'top';
  return armorZone({ x: v.x - from.x, z: v.z - from.z }, forwardOf(v.heading));
}

/** 조종간. 몸으로 걸을 때와 같이 보는 쪽이 앞이다. */
export interface DroneStick {
  mx: number;
  mz: number;
  sprint: boolean;
}
export type DroneEvent =
  | { t: 'hit'; at: Vec3; v: Vehicle; spot: DroneSpot }
  /** 땅이나 벽을 들이받아 터졌다 */
  | { t: 'crash'; at: Vec3 }
  /** 배터리가 다했다 */
  | { t: 'expire'; at: Vec3 };

/** 자폭 드론. 플레이어가 기체의 눈으로 보며 직접 몰고, 돌진하면 무엇에든 부딪혀 터진다. */
export class AttackDrone {
  count: number = DRONE.count;
  phase: 'idle' | 'fly' | 'dive' = 'idle';
  battery: number = DRONE.battery;
  x = 0;
  y = 0;
  z = 0;
  vx = 0;
  vy = 0;
  vz = 0;
  yaw = 0;
  pitch = 0;
  /** 조준선에 잡힌 차. 돌진을 시작하면 그 차로 굳는다. */
  target: Vehicle | null = null;
  spot: DroneSpot = 'top';
  dives = 0;
  kills = 0;
  /** 적 재밍의 세기 0..1. 배터리가 빨리 닳고 락이 짧고 무뎌진다. */
  jam = 0;
  private age = 0;

  get active(): boolean {
    return this.phase !== 'idle';
  }
  get speed(): number {
    return Math.hypot(this.vx, this.vy, this.vz);
  }
  launch(from: Vec3, yaw: number): boolean {
    if (this.active || !this.count) return false;
    this.count--;
    const d = dirFromAngles(yaw, 0);
    Object.assign(this, { phase: 'fly', battery: DRONE.battery, x: from.x + d.x * 0.6, y: from.y + 0.5, z: from.z + d.z * 0.6, vx: 0, vy: DRONE.rise.speed, vz: 0, yaw, pitch: 0, target: null, age: 0 });
    return true;
  }
  /** 불러들이면 다시 쓸 수 있다. 돌진하는 중에는 되돌리지 못한다. */
  recall(): boolean {
    if (this.phase !== 'fly') return false;
    this.off();
    this.count++;
    return true;
  }
  /** 눈앞으로 들이받는다. v를 주면 조준선 밖이라도 그 차를 쫓는다. */
  dive(v: Vehicle | null = this.target): boolean {
    if (this.phase !== 'fly') return false;
    this.phase = 'dive';
    this.target = v;
    this.dives++;
    return true;
  }
  off(): void {
    this.phase = 'idle';
    this.target = null;
  }

  step(dt: number, stick: DroneStick, vehicles: readonly Vehicle[], solids: readonly Solid[]): DroneEvent | null {
    if (!this.active) return null;
    const ram = this.phase === 'dive';
    this.age += dt;
    this.battery = Math.max(0, this.battery - dt * drainOf(this.jam));
    // 쫓을 차 없이 돌진하면 몇 초 만에 떨어진다
    if (ram && !this.target?.alive) this.battery = Math.min(this.battery, DRONE.reach);
    if (!this.battery) return this.end({ t: 'expire', at: this.at });
    if (ram) this.home(dt);
    const d = dirFromAngles(this.yaw, this.pitch);
    const fast = stick.sprint ? DRONE.boost : DRONE.cruise;
    const [go, side] = ram ? [DRONE.ram, 0] : [stick.mz * fast, stick.mx * fast * 0.7];
    const up = ram || this.age > DRONE.rise.sec ? 0 : DRONE.rise.speed;
    const k = damp(DRONE.grip, dt);
    this.vx += (d.x * go + Math.cos(this.yaw) * side - this.vx) * k;
    this.vy += (d.y * go + up - this.vy) * k;
    this.vz += (d.z * go - Math.sin(this.yaw) * side - this.vz) * k;

    const from = this.at;
    const len = this.speed * dt;
    if (len > 1e-6) {
      const m = { x: this.vx / this.speed, y: this.vy / this.speed, z: this.vz / this.speed };
      const block = rayWorld(from, m, len, solids);
      // 땅은 아래에서 따로 다룬다. 몰다가 낮게 깔려도 튕기지 않는다.
      const wall = block && (block.solid || ram) ? block.t : Infinity;
      let hit: Vehicle | null = null;
      let t = Math.min(wall, len);
      for (const v of vehicles) {
        const h = rayVehicle(from, m, v, t, 0.3);
        if (h !== null) [hit, t] = [v, h];
      }
      const at = { x: from.x + m.x * t, y: from.y + m.y * t, z: from.z + m.z * t };
      // 들어온 길을 거슬러 올라가 본 쪽이 맞은 곳이다
      if (hit) return this.end({ t: 'hit', at, v: hit, spot: weakSpotOf(hit, { x: hit.x - m.x * 9, y: VEHICLES[hit.kind].h - m.y * 9, z: hit.z - m.z * 9 }) });
      if (wall <= len) {
        if (ram) return this.end({ t: 'crash', at });
        // 몰다가 벽을 스치면 튕겨 나올 뿐이다
        [this.vx, this.vy, this.vz] = [-this.vx * 0.3, -this.vy * 0.3, -this.vz * 0.3];
      } else Object.assign(this, at);
    }
    if (this.y < DRONE.floor) {
      if (ram) return this.end({ t: 'crash', at: { x: this.x, y: 0.1, z: this.z } });
      this.y = DRONE.floor;
      this.vy = Math.max(0, this.vy);
    }
    this.y = Math.min(DRONE.ceiling, this.y);
    const out = Math.hypot(this.x, this.z) / DRONE.range;
    if (out > 1) [this.x, this.z] = [this.x / out, this.z / out];
    if (!ram) this.target = this.seek(vehicles);
    if (this.target) this.spot = weakSpotOf(this.target, this);
    return null;
  }
  /** 조준선에 가장 가까운 차 */
  private seek(vehicles: readonly Vehicle[]): Vehicle | null {
    const d = dirFromAngles(this.yaw, this.pitch);
    let best: Vehicle | null = null;
    let near = Math.cos((DRONE.lock.deg * Math.PI) / 180);
    for (const v of vehicles) {
      const [x, y, z] = [v.x - this.x, 1 - this.y, v.z - this.z];
      const far = Math.hypot(x, y, z);
      const k = (x * d.x + y * d.y + z * d.z) / (far || 1);
      if (far < DRONE.lock.range * lockOf(this.jam) && k > near) [best, near] = [v, k];
    }
    return best;
  }
  /** 돌진하는 동안 잡은 차 쪽으로 기수를 당겨 준다. 움직이는 차는 앞을 겨눈다. */
  private home(dt: number): void {
    const v = this.target;
    if (!v?.alive) return;
    const f = forwardOf(v.heading);
    const t = Math.hypot(v.x - this.x, v.z - this.z) / DRONE.ram;
    const [x, y, z] = [v.x + f.x * v.speed * t - this.x, VEHICLES[v.kind].h - this.y, v.z + f.z * v.speed * t - this.z];
    const max = DRONE.lock.turn * turnOf(this.jam) * dt;
    this.yaw = wrapAngle(this.yaw + clamp(wrapAngle(yawTo(x, z) - this.yaw), -max, max));
    this.pitch += clamp(Math.atan2(y, Math.hypot(x, z)) - this.pitch, -max, max);
  }
  private end(e: DroneEvent): DroneEvent {
    this.off();
    return e;
  }
  private get at(): Vec3 {
    return { x: this.x, y: this.y, z: this.z };
  }
}
