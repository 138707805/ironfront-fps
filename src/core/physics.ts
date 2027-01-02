import { clamp } from './math';
import { cool, glide, launch, noSlideJump, settle, touchdown, type SlideJump } from './slidejump';
import { floorAt, topAt, type Land, type Solid, type Solids } from './solids';

export const PHYS = {
  gravity: 16,
  jumpSpeed: 5.8,
  walk: 4.9,
  sprint: 7.6,
  adsWalk: 2.8,
  slideStart: 11.5,
  slideEnd: 4.5,
  slideTime: 0.65,
  slideCooldown: 1.1,
  /** 걷다가 누르면 미끄러지지 않고 숙인다 */
  minSlideSpeed: 5.5,
  groundAccel: 60,
  airAccel: 14,
  step: 0.5,
  radius: 0.36,
  height: 1.8,
  slideHeight: 1.1,
  /** 숙이면 모래주머니 뒤에 머리까지 들어간다 */
  crouch: 2.6,
  crouchHeight: 1.05,
} as const;
/** 한 번에 옮기는 거리의 한도(m). 30Hz로 달릴 때의 한 걸음이다. */
const HOP = 0.26;

export interface Body extends SlideJump {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  height: number;
  grounded: boolean;
  slideT: number;
  slideCd: number;
  crouch: boolean;
}

export interface MoveInput {
  /** 월드 좌표계 희망 이동 방향 (길이 0..1) */
  dirX: number;
  dirZ: number;
  sprint: boolean;
  ads: boolean;
  jump: boolean;
  /** 달리는 중이면 슬라이딩, 아니면 숙이기와 일어서기 */
  slide: boolean;
  /** 무기에 따른 이동 속도 배율 */
  pace?: number;
}

export interface MoveResult {
  jumped: boolean;
  /** 미끄러지다 뛰었다 */
  leapt: boolean;
  slid: boolean;
  /** 착지 순간의 낙하 속도 (없으면 0) */
  landed: number;
}

export function makeBody(x: number, y: number, z: number): Body {
  return { x, y, z, vx: 0, vy: 0, vz: 0, height: PHYS.height, grounded: true, slideT: 0, slideCd: 0, crouch: false, ...noSlideJump() };
}

export function targetSpeed(i: Pick<MoveInput, 'sprint' | 'ads'>): number {
  return i.ads ? PHYS.adsWalk : i.sprint ? PHYS.sprint : PHYS.walk;
}

export function groundUnder(x: number, z: number, maxY: number, solids: Solids): number {
  let g = solids.land?.height(x, z) ?? floorAt(x, z, solids.pits);
  for (const s of solids) {
    if (x < s.x0 || x > s.x1 || z < s.z0 || z > s.z1) continue;
    const top = topAt(s, x, z);
    if (top <= maxY && top > g) g = top;
  }
  return g;
}

function headBlocked(b: Body, height: number, solids: readonly Solid[], margin = 0.2): boolean {
  return solids.some(
    (s) =>
      s.y0 < b.y + height &&
      s.y0 > b.y + 0.6 &&
      b.x > s.x0 - margin &&
      b.x < s.x1 + margin &&
      b.z > s.z0 - margin &&
      b.z < s.z1 + margin,
  );
}

/** 암벽에는 발을 들이지 못하고 벽을 따라 미끄러진다. 오르막도 내리막도 같아, 되돌아올 수 없는 골에 갇히지 않는다. */
function cling(b: Body, x: number, z: number, land: Land): void {
  if (!land.steep(b.x, b.z) || land.steep(x, z)) return;
  if (!land.steep(b.x, z)) [b.z, b.vz] = [z, 0];
  else if (!land.steep(x, b.z)) [b.x, b.vx] = [x, 0];
  else [b.x, b.z, b.vx, b.vz] = [x, z, 0, 0];
}

/** 땅을 박차고 뛴다. 미끄러지던 중이면 슬라이드를 끊고 기세를 싣는다(슬점). */
export function leap(b: Body): boolean {
  b.vy = PHYS.jumpSpeed;
  b.grounded = false;
  if (b.slideT <= 0) return false;
  b.slideT = 0;
  b.slideCd = PHYS.slideCooldown;
  launch(b);
  return true;
}

export function stepBody(b: Body, i: MoveInput, dt: number, solids: Solids): MoveResult {
  const res: MoveResult = { jumped: false, leapt: false, slid: false, landed: 0 };
  const speed = Math.hypot(b.vx, b.vz);

  // 슬라이딩: 진행 방향으로 급가속 후 감속, 점프로 캔슬 가능
  b.slideCd = Math.max(0, b.slideCd - dt);
  cool(b, dt);
  if (i.slide && b.grounded && b.slideT <= 0 && b.slideCd <= 0 && speed > PHYS.minSlideSpeed) {
    b.slideT = PHYS.slideTime;
    b.crouch = false;
    b.vx = (b.vx / speed) * PHYS.slideStart;
    b.vz = (b.vz / speed) * PHYS.slideStart;
    res.slid = true;
  } else if (i.slide && b.grounded && b.slideT <= 0 && !i.sprint) b.crouch = !b.crouch || headBlocked(b, PHYS.height, solids);
  // 숙인 채 뛰거나 달리려 하면 먼저 일어선다. 머리 위가 막혔으면 그대로 숙인다.
  let { jump } = i;
  if (b.crouch && (jump || i.sprint)) {
    b.crouch = headBlocked(b, PHYS.height, solids);
    jump = false;
  }
  if (b.slideT > 0) {
    b.slideT = Math.max(0, b.slideT - dt);
    const v = Math.hypot(b.vx, b.vz);
    if (v > 1e-3) {
      const want = PHYS.slideEnd + (PHYS.slideStart - PHYS.slideEnd) * (b.slideT / PHYS.slideTime);
      const k = Math.min(1, want / v);
      b.vx *= k;
      b.vz *= k;
    }
    if (b.slideT === 0) b.slideCd = PHYS.slideCooldown;
  } else {
    const max = (b.crouch ? Math.min(PHYS.crouch, targetSpeed(i)) : targetSpeed(i)) * (i.pace ?? 1);
    const run = PHYS.sprint * (i.pace ?? 1);
    // 슬점으로 얻은 기세는 공중에서 거의 그대로, 착지한 뒤에는 서서히 잦아든다
    if (b.slideJumpAir && speed > max) glide(b, i.dirX, i.dirZ, dt);
    else if (b.grounded && b.settleT > 0 && speed > run) settle(b, i.dirX, i.dirZ, run, dt);
    else {
      const ax = i.dirX * max - b.vx;
      const az = i.dirZ * max - b.vz;
      const need = Math.hypot(ax, az);
      const step = (b.grounded ? PHYS.groundAccel : PHYS.airAccel) * dt;
      const k = need > step ? step / need : 1;
      b.vx += ax * k;
      b.vz += az * k;
    }
  }
  b.settleT = Math.max(0, b.settleT - dt);

  if (jump && b.grounded) {
    res.leapt = leap(b);
    res.jumped = true;
  }

  const wantHeight = b.slideT > 0 ? PHYS.slideHeight : b.crouch ? PHYS.crouchHeight : PHYS.height;
  if (wantHeight < b.height || !headBlocked(b, wantHeight, solids)) b.height = wantHeight;

  // 수평 이동 후 원-사각형 밀어내기. 빠른 틱은 나눠 옮겨, 벽 모서리에 끼어 반대편으로 밀려나지 않는다.
  const hops = Math.max(1, Math.ceil((Math.hypot(b.vx, b.vz) * dt) / HOP));
  for (let pass = 0; pass < hops * 2; pass++) {
    if (pass % 2 === 0) {
      const { x, z } = b;
      b.x += (b.vx * dt) / hops;
      b.z += (b.vz * dt) / hops;
      if (solids.land) cling(b, x, z, solids.land);
    }
    for (const s of solids) {
      if (s.y0 >= b.y + b.height || s.y1 <= b.y + PHYS.step) continue;
      const cx = clamp(b.x, s.x0, s.x1);
      const cz = clamp(b.z, s.z0, s.z1);
      let dx = b.x - cx;
      let dz = b.z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 >= PHYS.radius * PHYS.radius) continue;
      if (s.ramp && topAt(s, cx, cz) <= b.y + PHYS.step) continue;
      let push: number;
      if (d2 > 1e-10) {
        const d = Math.sqrt(d2);
        dx /= d;
        dz /= d;
        push = PHYS.radius - d;
      } else {
        // 중심이 안쪽: 가장 가까운 면으로 탈출
        const l = b.x - s.x0;
        const r = s.x1 - b.x;
        const n = b.z - s.z0;
        const f = s.z1 - b.z;
        const m = Math.min(l, r, n, f);
        dx = m === l ? -1 : m === r ? 1 : 0;
        dz = dx ? 0 : m === n ? -1 : 1;
        push = m + PHYS.radius;
      }
      b.x += dx * push;
      b.z += dz * push;
      const into = b.vx * dx + b.vz * dz;
      if (into < 0) {
        b.vx -= into * dx;
        b.vz -= into * dz;
      }
    }
  }

  // 수직 이동
  const wasGrounded = b.grounded;
  const prevY = b.y;
  b.vy -= PHYS.gravity * dt;
  b.y += b.vy * dt;
  if (b.vy > 0) {
    for (const s of solids) {
      if (b.x < s.x0 || b.x > s.x1 || b.z < s.z0 || b.z > s.z1) continue;
      if (prevY + b.height <= s.y0 && b.y + b.height > s.y0) {
        b.y = s.y0 - b.height;
        b.vy = 0;
      }
    }
  }
  const ground = groundUnder(b.x, b.z, prevY + PHYS.step, solids);
  if (b.vy <= 0 && (b.y <= ground || (wasGrounded && b.y - ground < 0.35))) {
    if (!wasGrounded) res.landed = -b.vy;
    b.y = ground;
    b.vy = 0;
    b.grounded = true;
    touchdown(b);
    // 천장 낮은 상자에 올라서면 숙인다. 선 채로는 머리가 천장에 박혀 벽 너머로 밀려난다.
    if (b.y > prevY && headBlocked(b, b.height, solids, 0)) {
      b.crouch = true;
      b.height = PHYS.crouchHeight;
    }
  } else {
    b.grounded = false;
  }
  return res;
}
