/** 슬라이딩 점프(슬점): 미끄러지다 뛰면 달려온 기세를 싣고 난다 */
export const SLIDE_JUMP = {
  /** 뛰는 순간 수평 속도에 곱하는 배율 */
  boost: 1.2,
  /** 아무리 이어 뛰어도 넘지 못하는 수평 속도(m/s) */
  cap: 13.5,
  /** 착지한 뒤 다음 보너스까지(초). 공중에서는 흐르지 않는다. */
  cd: 0.9,
  /** 공중에서 줄어드는 속도와 방향을 트는 세기(m/s²) */
  drag: 1,
  steer: 7,
  /** 착지한 뒤 달리기 속도로 잦아드는 시간(초)과 그동안 방향을 트는 세기(m/s²) */
  settle: 0.28,
  turn: 40,
} as const;

export interface SlideJump {
  /** 다음 보너스까지 남은 시간 */
  slideJumpCd: number;
  /** 슬점으로 떠 있는 중 */
  slideJumpAir: boolean;
  /** 이번 도약에 붙은 속도 보너스 (0.2 = +20%). 쿨다운이라 못 받았거나 착지했으면 0. */
  slideJumpBonus: number;
  /** 착지 감쇠가 끝나기까지 */
  settleT: number;
}
type Mover = SlideJump & { vx: number; vz: number };

export const noSlideJump = (): SlideJump => ({ slideJumpCd: 0, slideJumpAir: false, slideJumpBonus: 0, settleT: 0 });

/** 보너스는 쿨다운이 끝난 뒤 한 번 뜰 때 한 번만 붙는다 */
export const bonusReady = (s: Pick<SlideJump, 'slideJumpCd' | 'slideJumpAir'>): boolean => s.slideJumpCd <= 0 && !s.slideJumpAir;

/** 도약 직후의 수평 속도 */
export const leapSpeed = (speed: number, bonus: boolean): number => Math.min(SLIDE_JUMP.cap, speed * (bonus ? SLIDE_JUMP.boost : 1));

/** 진행 방향 그대로 기세를 싣는다 */
export function launch(b: Mover): void {
  const v = Math.hypot(b.vx, b.vz);
  const bonus = bonusReady(b);
  const k = v > 1e-3 ? leapSpeed(v, bonus) / v : 1;
  b.vx *= k;
  b.vz *= k;
  b.slideJumpAir = true;
  b.slideJumpBonus = bonus ? Math.max(0, k - 1) : 0;
  if (bonus) b.slideJumpCd = SLIDE_JUMP.cd;
}

export function touchdown(b: SlideJump): void {
  if (!b.slideJumpAir) return;
  b.slideJumpAir = false;
  b.slideJumpBonus = 0;
  b.settleT = SLIDE_JUMP.settle;
}

/** 쿨다운은 땅을 밟은 동안에만 흐른다 */
export function cool(b: SlideJump, dt: number): void {
  if (!b.slideJumpAir) b.slideJumpCd = Math.max(0, b.slideJumpCd - dt);
}

/** 누른 쪽으로 방향만 튼다. 속도는 to를 넘지 않아, 방향키로 더 빨라지지 않는다. */
function steer(b: Mover, dirX: number, dirZ: number, turn: number, to: number): void {
  const v = Math.hypot(b.vx, b.vz);
  const l = Math.hypot(dirX, dirZ);
  if (l > 1e-3) {
    const ax = (dirX / l) * v - b.vx;
    const az = (dirZ / l) * v - b.vz;
    const k = Math.min(1, turn / Math.max(1e-6, Math.hypot(ax, az)));
    b.vx += ax * k;
    b.vz += az * k;
  }
  const now = Math.hypot(b.vx, b.vz);
  if (now <= to) return;
  b.vx *= to / now;
  b.vz *= to / now;
}

/** 공중: 달리기 속도로 끌어내리지 않고 공기저항만 약하게 받는다 */
export function glide(b: Mover, dirX: number, dirZ: number, dt: number): void {
  steer(b, dirX, dirZ, SLIDE_JUMP.steer * dt, Math.max(0, Math.hypot(b.vx, b.vz) - SLIDE_JUMP.drag * dt));
}

/** 착지 뒤: settle초에 걸쳐 고르게 run까지 줄어든다 */
export function settle(b: Mover, dirX: number, dirZ: number, run: number, dt: number): void {
  const v = Math.hypot(b.vx, b.vz);
  steer(b, dirX, dirZ, SLIDE_JUMP.turn * dt, v + (run - v) * Math.min(1, dt / b.settleT));
}
