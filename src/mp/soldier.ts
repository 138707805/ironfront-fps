import { damp, dirFromAngles, lerp, type Rng, type Vec3 } from '../core/math';
import { makeBody, PHYS, type Body, type MoveResult } from '../core/physics';
import type { Solids } from '../core/solids';
import { recoilKick, spreadOf } from '../core/weapons';
import { fullKit, GUNS, pull, reloadK, settle, startReload, swapTo, type Gun, type GunId, type Kit } from './loadout';
import { adsStep, eyeAt, move, sprints, volley, type Body3, type Shot3, type Tally } from './motion';
import type { Aim } from './protocol';

/** 한 프레임의 손. 앉기는 누를 때마다 바뀌는 단추라 여기 없고 crouch로 들고 있다. */
export interface Hands {
  mx: number;
  mz: number;
  yaw: number;
  fire: boolean;
  ads: boolean;
  sprint: boolean;
  jump: boolean;
}
const [BLOOM_MAX, BLOOM_FADE] = [4, 5];
/** 반동의 이만큼은 저절로 돌아오고, 나머지는 손으로 눌러야 한다 */
const RECOVER = 0.6;
/** 반자동은 다음 발까지 이만큼(ms) 남았을 때 누른 것도 쏜다 */
const EARLY = 120;

/** 내 병사. 화면도 통신도 모르고 시각과 난수를 밖에서 받는다. 서버는 같은 규칙으로 뒤에서 확인한다. */
export class Soldier {
  body: Body = makeBody(0, 0, 0);
  kit: Kit = fullKit();
  /** 조준이 된 정도 0..1 */
  ads = 0;
  bloom = 0;
  /** 앉아 있으려는지 */
  crouch = false;
  sprinting = false;
  /** 저절로 돌아오는 반동(라디안) */
  kick = { pitch: 0, yaw: 0 };
  private burst = 0;
  private held = false;

  constructor(private readonly rng: Rng) {}

  get gun(): Gun {
    return GUNS[this.kit.w];
  }
  get speed(): number {
    return Math.hypot(this.body.vx, this.body.vz);
  }
  get spread(): number {
    return spreadOf(this.gun, { ads: this.ads, speed: this.speed, airborne: !this.body.grounded, bloom: this.bloom, crouch: this.body.crouch });
  }
  reloading(now: number): number | null {
    return reloadK(this.kit, now);
  }
  /** 스폰에 선다. 든 총은 그대로고 탄약은 새것이다. */
  stand(p: { x: number; z: number; y?: number }, w: GunId = this.kit.w): void {
    this.body = makeBody(p.x, p.y ?? 0, p.z);
    this.kit = fullKit(w);
    this.ads = this.bloom = this.burst = 0;
    this.crouch = this.sprinting = false;
    this.kick = { pitch: 0, yaw: 0 };
  }

  /** 움직이고, 조준하고, 하던 장전을 마친다 */
  step(h: Hands, dt: number, now: number, solids: Solids): MoveResult & { loaded: boolean } {
    const loaded = settle(this.kit, now);
    const g = this.gun;
    const ads = h.ads && !this.kit.reloadAt && now >= this.kit.readyAt;
    const want = { mx: h.mx, mz: h.mz, yaw: h.yaw, sprint: h.sprint && !h.fire, ads, jump: h.jump, crouch: false, pace: g.pace };
    // 앉은 채 뛰거나 달리려 하면 일어선다
    if (h.jump || sprints(want)) this.crouch = false;
    want.crouch = this.crouch;
    this.sprinting = sprints(want);
    this.ads = adsStep(this.ads, ads, g.adsTime, dt);
    this.bloom = Math.max(0, this.bloom - dt * BLOOM_FADE);
    this.kick.pitch -= this.kick.pitch * damp(7, dt);
    this.kick.yaw -= this.kick.yaw * damp(7, dt);
    return { ...move(this.body, want, dt, solids), loaded };
  }
  swap(w: GunId, now: number): boolean {
    if (!swapTo(this.kit, w, now)) return false;
    this.ads = this.bloom = this.burst = 0;
    this.held = true;
    return true;
  }
  reload(now: number): boolean {
    return startReload(this.kit, now);
  }
  /** 방아쇠. 자동은 누르고 있는 동안, 반자동은 누를 때마다 나간다. */
  trigger(down: boolean, now: number): 'fire' | 'dry' | null {
    const g = this.gun;
    const fresh = down && !this.held;
    this.held = down;
    if (!down) this.burst = 0;
    if (!down || (!g.auto && !fresh)) return null;
    const r = pull(this.kit, now);
    if (r === 'fire') return r;
    if (r === 'wait' && !g.auto && !this.kit.reloadAt && this.kit.fireAt - now < EARLY) this.held = false;
    return r === 'dry' && fresh ? r : null;
  }
  /** 겨눈 쪽으로 한 번 쏜다. up: 손으로 눌러야 하는 만큼 위로 들린 시점. */
  fire(yaw: number, pitch: number, marks: readonly Body3[], solids: Solids): { aim: Aim; shots: Shot3[]; hits: Tally[]; up: { yaw: number; pitch: number } } {
    const aim = this.aim(yaw, pitch);
    const { shots, hits } = volley(eyeAt(this.body), { x: aim.dx, y: aim.dy, z: aim.dz }, this.gun, this.spread, this.rng, marks, solids);
    const k = recoilKick(this.gun, this.ads, this.rng, this.burst++);
    this.bloom = Math.min(BLOOM_MAX, this.bloom + this.gun.bloom);
    this.kick.pitch += k.pitch * RECOVER;
    this.kick.yaw += k.yaw * RECOVER;
    return { aim, shots, hits, up: { yaw: k.yaw * (1 - RECOVER), pitch: k.pitch * (1 - RECOVER) } };
  }
  /** 반동까지 얹은, 지금 겨눈 쪽 */
  aim(yaw: number, pitch: number): Aim {
    const { x, y, z, crouch } = this.body;
    const d: Vec3 = dirFromAngles(yaw + this.kick.yaw, Math.min(1.5, pitch + this.kick.pitch));
    return { x, y, z, ...(crouch && { c: true }), dx: d.x, dy: d.y, dz: d.z };
  }
  /** 화면의 눈높이가 따라갈 곳 */
  get eyeY(): number {
    return eyeAt(this.body).y;
  }
  /** 조준할수록 시점이 느리게 돈다 */
  get sense(): number {
    return lerp(1, 1 / this.gun.zoom, this.ads);
  }
}
/** 상대가 볼 질주: 그만큼 빨리 움직이고 있을 때만이다 */
export const runs = (s: Soldier): boolean => s.sprinting && s.speed > PHYS.walk;
