import { stepGrenade, type Grenade } from './explosion';
import { clamp, smooth, type Vec3 } from './math';
import type { Canister, SmokeEvent } from './smoke';
import { blocked, type Solid } from './solids';

export const FLASH = {
  radius: 16,
  /** 눈이 머는 시간(초). 마지막 fade초에 걸쳐 돌아온다. */
  blind: 3.4,
  cooldown: 1.0,
  count: 2,
  /** 어딘가에 처음 닿은 뒤 터지기까지. 닿지 않아도 limit에는 터진다. */
  fuse: 0.7,
  limit: 2.4,
  fade: 1.4,
  max: 4,
} as const;
/** 눈앞에서 터졌을 때 시야와 명중률이 줄어드는 몫 */
export const FLASH_EFFECT = { sight: 0.95, aim: 0.9 } as const;

export interface Flash extends Vec3 {
  id: number;
  r: number;
  age: number;
  life: number;
}

/**
 * 한 판의 섬광: 날아가는 섬광탄과 아직 눈이 먼 자리.
 * shortcut: 눈마다 기억하지 않고 터진 자리까지의 거리로 따져, 그 사이 들어온 적도 눈이 멀고 빠져나간 적은 바로 낫는다, 병사별 상태가 필요해지면 Brain에 담는다
 */
export class FlashField {
  readonly flashes: Flash[] = [];
  readonly cans: Canister[] = [];
  private ids = 0;

  constructor(private readonly solids: readonly Solid[] = []) {}

  /** 섬광이 없으면 계산을 통째로 건너뛰어 예전과 똑같이 돈다 */
  get idle(): boolean {
    return !this.flashes.length;
  }

  throw(g: Omit<Grenade, 'fuse'>): void {
    this.cans.push({ ...g, fuse: FLASH.limit, landed: false });
  }
  /** 그 자리에서 바로 터뜨린다 */
  pop(at: Vec3, r: number = FLASH.radius, life: number = FLASH.blind): Flash {
    const f = { x: at.x, y: Math.max(0, at.y), z: at.z, id: ++this.ids, r: Math.max(0.5, r), age: 0, life: Math.max(0.1, life) };
    this.flashes.push(f);
    if (this.flashes.length > FLASH.max) this.flashes.shift();
    return f;
  }
  step(dt: number): SmokeEvent[] {
    const out: SmokeEvent[] = [];
    for (let i = this.flashes.length - 1; i >= 0; i--) {
      const f = this.flashes[i]!;
      if ((f.age += dt) >= f.life) this.flashes.splice(i, 1);
    }
    for (let i = this.cans.length - 1; i >= 0; i--) {
      const g = this.cans[i]!;
      if (stepGrenade(g, dt, this.solids)) {
        out.push({ t: 'bounce', at: { x: g.x, y: g.y, z: g.z } });
        if (!g.landed) g.fuse = Math.min(g.fuse, FLASH.fuse);
        g.landed = true;
      }
      if (g.fuse > 0) continue;
      this.cans.splice(i, 1);
      const { x, y, z } = this.pop(g);
      out.push({ t: 'pop', at: { x, y, z } });
    }
    return out;
  }

  /** 그 자리의 눈이 먼 정도 0..1. 가까울수록, 막 터졌을수록 세다. 허리 높이 엄폐는 넘지만 벽 뒤에는 닿지 않는다. */
  blindAt(eye: Vec3): number {
    let best = 0;
    for (const f of this.flashes) {
      const d = Math.hypot(eye.x - f.x, eye.y - f.y, eye.z - f.z);
      if (d >= f.r || blocked({ x: f.x, y: f.y + 1, z: f.z }, eye, this.solids)) continue;
      best = Math.max(best, (1 - smooth(0.45, 1, d / f.r)) * (1 - smooth(f.life - FLASH.fade, f.life, f.age)));
    }
    return clamp(best, 0, 1);
  }
  /** 그 눈이 알아보는 거리에 곱하는 값 */
  sightMult(eye: Vec3): number {
    return this.idle ? 1 : 1 - FLASH_EFFECT.sight * this.blindAt(eye);
  }
  /** 그 눈이 맞힐 확률에 곱하는 값 */
  aimMult(eye: Vec3): number {
    return this.idle ? 1 : 1 - FLASH_EFFECT.aim * this.blindAt(eye);
  }
}
