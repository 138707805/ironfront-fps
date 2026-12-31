import { raySoldier, type HitPart } from '../core/hit';
import { clamp, lerp, type Rng, type Vec3 } from '../core/math';
import { PHYS, stepBody, type Body, type MoveResult } from '../core/physics';
import { rayWorld, type Solids } from '../core/solids';
import { scatter } from '../core/weapons';
import type { Gun } from './loadout';
import type { Shot } from './match';

/** 맵을 고른 방의 이동과 사격. 물리는 혼자 하는 게임의 stepBody를 그대로 쓴다. */
export interface Want {
  /** 오른쪽과 앞. 스틱이면 0..1 사이다. */
  mx: number;
  mz: number;
  yaw: number;
  sprint: boolean;
  ads: boolean;
  jump: boolean;
  /** 앉고 싶은지. 머리 위가 막혔으면 일어서지 못한다. */
  crouch: boolean;
  /** 든 총의 이동 배율 */
  pace: number;
}
/** 눈은 머리끝에서 이만큼 아래다. 서면 1.62m, 앉으면 0.87m. */
const BROW = PHYS.height - 1.62;
export const eyeAt = (p: { x: number; y: number; z: number; height: number }): Vec3 => ({ x: p.x, y: p.y + p.height - BROW, z: p.z });
export const tall = (crouch: boolean | number): number => lerp(PHYS.height, PHYS.crouchHeight, +crouch);
/** 물리를 이보다 길게 나아가지 않는다. 느린 화면에서도 같은 높이까지 뛴다. */
const TICK = 1 / 90;

/** 앞으로 달릴 때만 질주다. 조준하거나 앉으려 하면 걷는다. */
export const sprints = (w: Want): boolean => w.sprint && !w.ads && !w.crouch && w.mz > 0.3 && w.mz >= Math.abs(w.mx) * 0.7;
export function move(b: Body, w: Want, dt: number, solids: Solids): MoveResult {
  const l = Math.max(1, Math.hypot(w.mx, w.mz));
  const [s, c] = [Math.sin(w.yaw), Math.cos(w.yaw)];
  const [r, f] = [w.mx / l, w.mz / l];
  const sprint = sprints(w);
  const out: MoveResult = { jumped: false, leapt: false, slid: false, landed: 0 };
  for (let left = dt, first = true; left > 1e-6; left -= TICK, first = false) {
    // 미끄러지기는 없다. 쿨다운을 채워 두면 slide는 앉고 서는 단추로만 쓰인다.
    b.slideCd = 1;
    const m = stepBody(b, { dirX: r * c - f * s, dirZ: -r * s - f * c, sprint, ads: w.ads, jump: w.jump && first, slide: b.grounded && b.crouch !== w.crouch && !sprint && !w.jump, pace: w.pace }, Math.min(left, TICK), solids);
    out.jumped ||= m.jumped;
    out.landed = Math.max(out.landed, m.landed);
  }
  return out;
}

/* ---------- 조준 ---------- */
export const adsStep = (k: number, want: boolean, adsTime: number, dt: number): number => clamp(k + (want ? dt : -dt) / adsTime, 0, 1);
/** 배율만큼 좁힌 화각(도). k: 조준이 된 정도 0..1 */
export const zoomFov = (fov: number, zoom: number, k: number): number => (Math.atan(Math.tan((fov * Math.PI) / 360) / lerp(1, zoom, k)) * 360) / Math.PI;

/* ---------- 사격 ---------- */
export interface Body3 extends Vec3 {
  id: string;
  /** 지금 키. 앉으면 낮다. */
  height: number;
}
export interface Shot3 extends Shot {
  part: HitPart | null;
}
/** 눈에서 곧게 나가는 한 알. 벽이 먼저 막으면 그 뒤의 사람은 맞지 않는다. */
export function trace(o: Vec3, d: Vec3, marks: readonly Body3[], range: number, solids: Solids): Shot3 {
  const wall = rayWorld(o, d, range, solids);
  let t = wall?.t ?? range;
  let [id, part]: [string | null, HitPart | null] = [null, null];
  for (const m of marks) {
    const hit = raySoldier(o, d, m, t);
    if (hit) [t, id, part] = [hit.t, m.id, hit.part];
  }
  return { t, at: { x: o.x + d.x * t, y: o.y + d.y * t, z: o.z + d.z * t }, id, part, wall: id === null ? wall : null };
}
/** 한 사람에게 박힌 알의 수 */
export type Tally = [to: string, head: number, body: number];
/** 방아쇠 한 번. 산탄이면 알마다 흩어진다. */
export function volley(o: Vec3, d: Vec3, g: Gun, spreadDeg: number, rng: Rng, marks: readonly Body3[], solids: Solids): { shots: Shot3[]; hits: Tally[] } {
  const shots = Array.from({ length: g.pellets }, () => trace(o, scatter(d, spreadDeg, rng), marks, g.range, solids));
  const hits: Tally[] = [];
  for (const { id, part } of shots) {
    if (!id) continue;
    let h = hits.find((q) => q[0] === id);
    if (!h) hits.push((h = [id, 0, 0]));
    h[part === 'head' ? 1 : 2]++;
  }
  return { shots, hits };
}
