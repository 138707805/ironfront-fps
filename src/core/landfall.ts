import { CRAFT, CRAFTS, LANDING_SEC } from './landing';
import { LANDING_ACT } from './landingact';
import { PACE, TOUCH } from './landingwave';
import { clamp, lerp, smooth, type Vec3 } from './math';

/**
 * 수륙양용 상륙돌격장갑차의 접안 시네마틱. 누를 것도 맞힐 것도 없는, 끊기지 않는 한 장면이다.
 * 게임 시간과 따로 도는 연출 시계 하나로 흐르고, 끝나는 순간 카메라는 플레이어의 눈과 겹친다.
 */
export type LandfallPhase = 'idle' | 'calm' | 'shells' | 'radio' | 'beach' | 'ramp' | 'slow' | 'shock' | 'done' | 'skipped';
/** 장면의 길이(초): 정적 → 먼 포탄 → 무전 호흡 → 접안 충격 → 램프 유압 → 슬로모션 → 쉘쇼크 → 조작 시작 */
export const LANDFALL = { calm: 4.2, shells: 4.8, radio: 4.2, beach: 4.4, ramp: 2.2, slow: 0.55, shock: 1.8 } as const;
export type Scene = keyof typeof LANDFALL;
export const SCENES = Object.keys(LANDFALL) as readonly Scene[];
/** 장면이 시작되는 때 */
export const AT = (() => {
  let t = 0;
  const at = {} as Record<Scene, number>;
  for (const s of SCENES) {
    at[s] = t;
    t += LANDFALL[s];
  }
  return { ...at, end: t };
})();
const sceneAt = (t: number): Scene => SCENES.filter((s) => t >= AT[s]).at(-1)!;
/** 슬로모션 동안 세상이 흐르는 빠르기 */
export const SLOWMO = 0.22;

/** 궤도가 모래에 닿는 때, 닿기 전에 남은 거리(m), 기어올라 멈추기까지(초) */
export const IMPACT = AT.beach + 0.5;
const RUNUP = 4;
const CLIMB = 1.7;
/** 궤도를 세우고 브레이크를 잡는 구간. 차는 뱃머리를 해변에 둔 채 서고, 후방 램프가 바다 쪽으로 내려온다. */
export const PIVOT = [IMPACT + CLIMB, AT.ramp - 0.2] as const;
/** 물결(core/landingwave)의 시계가 실제보다 빨리 흐르는 배율. 우리 차도 같은 빠르기로 물을 가른다. */
const HURRY = 2;
/** 옆의 두 대는 먼저 닿는다 */
const LEAD = 5.4;
/** 물에 떠 있을 때 차체가 잠기는 깊이 */
export const DRAFT = 0.55;
/** 해치 밖을 보는 구간. 앞뒤의 섬광과 어둠이 자리를 옮기는 순간을 가린다. */
export const HATCH = { up: 1.5, near: 8.1, shut: 8.55 } as const;

export interface Pose extends Vec3 {
  /** 0이면 후방 램프(+x)가 해변을 본다. 물 위에서는 π. */
  yaw: number;
  /** 앞뒤(z축)와 좌우(x축)로 기운 정도 */
  pitch: number;
  roll: number;
  /** 물에 뜬 정도 0..1 */
  afloat: number;
}
export interface Look extends Vec3 {
  yaw: number;
  pitch: number;
  roll: number;
  fov: number;
}

/** 대사와 소리의 때. 한 번씩만 난다. */
export type CueId = 'hatch' | 'flak' | 'near' | 'shut' | 'breath' | 'impact' | 'pivot' | 'park' | 'hydraulic' | 'open' | 'blast' | 'shock' | 'go';
export interface Cue {
  at: number;
  id: CueId;
  /** 포탄이 떨어지는 자리 */
  x?: number;
  z?: number;
}
export const CUES: readonly Cue[] = [
  { at: HATCH.up, id: 'hatch' },
  { at: AT.shells + 0.1, id: 'flak', x: -58, z: -30 }, { at: AT.shells + 0.9, id: 'flak', x: -66, z: 17 }, { at: AT.shells + 1.5, id: 'flak', x: -52, z: 40 },
  { at: AT.shells + 2.1, id: 'flak', x: -74, z: -13 }, { at: AT.shells + 2.7, id: 'flak', x: -61, z: 11 }, { at: AT.shells + 3.3, id: 'flak', x: -80, z: 12 },
  { at: HATCH.near, id: 'near' }, { at: HATCH.shut, id: 'shut' },
  { at: AT.radio + 0.7, id: 'breath' }, { at: AT.radio + 2.6, id: 'breath' },
  { at: IMPACT, id: 'impact' }, { at: PIVOT[0], id: 'pivot' }, { at: PIVOT[1], id: 'park' },
  { at: AT.ramp + 0.15, id: 'hydraulic' }, { at: AT.slow, id: 'open' }, { at: AT.slow + 0.18, id: 'blast' },
  { at: AT.shock, id: 'shock' }, { at: AT.end, id: 'go' },
];

/** 물결의 시계가 닿은 뒤 매치 시각까지 이어지는 빠르기. 슬로모션 동안에는 함께 느려진다. */
const slowBy = (t: number): number => clamp(t - AT.slow, 0, LANDFALL.slow) * (1 - SLOWMO);
const AFTER = (LANDING_ACT.sec - TOUCH) / (AT.end - IMPACT - slowBy(AT.end));

/** 좌석: 오른쪽 긴 의자의 맨 앞. 통로로 몸을 기울여 후방 램프를 본다. (차체 안 좌표) */
export const SEAT = { x: -2.5, y: 1.52, z: 1.1 } as const;
/** 해치 위로 내민 머리 */
export const TOP = { x: -1.7, y: 4.05, z: 0.1 } as const;
/** 조작이 시작되는 자리: 후방 램프 문턱 바로 안쪽의 갑판. 차체 뒤쪽(바다 쪽)이라 적의 총이 차체에 막힌다. */
export const EXIT = { x: CRAFTS[0].x - 3.8, y: CRAFT.deck, z: CRAFTS[0].z } as const;
const EYE = 1.6;
/** 플레이어 카메라와 같은 화각 */
const FOV = 75;

const mix = (a: Look, b: Look, k: number): Look => ({
  x: lerp(a.x, b.x, k), y: lerp(a.y, b.y, k), z: lerp(a.z, b.z, k), yaw: lerp(a.yaw, b.yaw, k), pitch: lerp(a.pitch, b.pitch, k), roll: lerp(a.roll, b.roll, k), fov: lerp(a.fov, b.fov, k),
});

export class Landfall {
  phase: LandfallPhase = 'idle';
  /** 연출 시계(초) */
  t = 0;

  get active(): boolean {
    return SCENES.includes(this.phase as Scene);
  }
  start(): void {
    this.phase = 'calm';
    this.t = 0;
  }
  reset(): void {
    this.phase = 'idle';
    this.t = 0;
  }
  skip(): boolean {
    if (!this.active) return false;
    this.phase = 'skipped';
    return true;
  }
  /** 이번 걸음에 지나친 일들. 마지막 것('go')이 나오면 조작이 시작된다. */
  step(dt: number): Cue[] {
    if (!this.active || !(dt > 0)) return [];
    const from = this.t;
    this.t = Math.min(AT.end, from + dt);
    this.phase = this.t >= AT.end ? 'done' : sceneAt(this.t);
    return CUES.filter((c) => c.at > from && c.at <= this.t);
  }
  /** 자동 검증용: 장면의 어느 때로 바로 옮긴다 */
  seek(t: number): boolean {
    if (!this.active || !Number.isFinite(t)) return false;
    this.t = clamp(t, 0, AT.end - 0.01);
    this.phase = sceneAt(this.t);
    return true;
  }

  get over(): boolean {
    return this.phase === 'done' || this.phase === 'skipped';
  }
  /** 후방 램프가 열린 정도. 타이틀과 연출이 끝난 뒤에는 1. 빗장이 풀리며 조금 벌어진 뒤 유압으로 내려온다. */
  get ramp(): number {
    if (!this.active) return 1;
    return 0.04 * smooth(AT.ramp + 0.1, AT.ramp + 0.4, this.t) + 0.96 * smooth(AT.ramp + 0.5, AT.slow + 0.12, this.t);
  }
  /** 세상(소리·물결·파편)이 흐르는 빠르기. 연출 시계는 늘 제 빠르기다. */
  get tempo(): number {
    if (this.phase !== 'slow') return 1;
    const s = this.t - AT.slow;
    return lerp(1, SLOWMO, smooth(0, 0.06, s) * (1 - smooth(LANDFALL.slow - 0.08, LANDFALL.slow, s)));
  }
  /** 카메라가 닫힌 차체 안에 있어 바깥이 보이지 않는다 */
  get sealed(): boolean {
    return this.active && (this.t < HATCH.up || this.t >= HATCH.shut) && this.t < AT.ramp + 0.1;
  }
  get inside(): boolean {
    return this.active && (this.t < HATCH.up || this.t >= HATCH.shut);
  }

  /** 물결의 상륙 시계(core/landingwave). 연출 동안에만 값이 있다. */
  get wave(): number | null {
    if (!this.active) return null;
    const { t } = this;
    return t < IMPACT ? TOUCH - (IMPACT - t) * HURRY : TOUCH + (t - IMPACT - slowBy(t)) * AFTER;
  }
  /** 첫 파도(core/firstwave)의 시계 0..LANDING_SEC */
  get elapsed(): number {
    return this.over ? LANDING_SEC : clamp((this.wave ?? 0) - (LANDING_ACT.sec - LANDING_SEC), 0, LANDING_SEC);
  }

  /** i번째 차가 닿는 자리에서 떨어진 거리(m) */
  off(i = 0): number {
    if (!this.active) return 0;
    const left = IMPACT - (i ? LEAD : 0) - this.t;
    return left > 0 ? RUNUP + left * PACE * HURRY : RUNUP * (1 - clamp(-left / CLIMB, 0, 1)) ** 2;
  }
  /** 옛 연출(landingfront)이 읽던 이름들: 남은 거리와 우리 차의 자리 */
  get offshore(): number {
    return this.off();
  }
  get craft(): { x: number; z: number } {
    return { x: CRAFTS[0].x - this.off(), z: CRAFTS[0].z };
  }
  /** 램프가 열린 뒤 조작이 시작될 때까지, 세상의 빠르기로 잰 0..1. 분대가 이 박자로 뛰어나간다. */
  get rush(): number {
    if (!this.active) return this.over ? 1 : 0;
    return clamp((this.t - AT.slow - slowBy(this.t)) / (AT.end - AT.slow - slowBy(AT.end)), 0, 1);
  }
  /**
   * 차체의 자세. 차는 뱃머리(-x)를 해변(+x)에 둔 채 물에서 올라와 그대로 선다. 돌아서지 않는다.
   * away: 바다에서 기다리는 거리(다중 시점). still: 움직임 줄이기.
   */
  pose(i: number, time: number, away?: number, still = false): Pose {
    const c = CRAFTS[i]!;
    const far = away ?? this.off(i);
    const afloat = smooth(0.4, RUNUP, far);
    const k = (still ? 0.25 : 1) * afloat;
    const p = i * 2.1;
    const since = this.active ? this.t - (IMPACT - (i ? LEAD : 0)) : -1;
    // 닿는 순간 앞이 번쩍 들렸다가 앞으로 숙이고, 멈추면 가라앉는다
    const jolt = since > 0 && since < 2.4 ? Math.exp(-since * 2.6) * Math.sin(since * 9) * (still ? 0.02 : 0.085) : 0;
    const nose = since > 0 ? smooth(0, 0.5, since) * (1 - smooth(CLIMB, CLIMB + 0.8, since)) * -0.055 : 0;
    // 브레이크를 잡는 동안 궤도가 모래를 긁는 잔떨림
    const stop = this.active ? smooth(PIVOT[0], PIVOT[0] + 0.2, this.t + (i ? LEAD : 0)) * (1 - smooth(PIVOT[1], PIVOT[1] + 0.25, this.t + (i ? LEAD : 0))) : 0;
    const spin = stop > 0 ? Math.sin(time * 31) * 0.005 * stop * (still ? 0 : 1) : 0;
    return {
      x: c.x - far, y: -DRAFT * afloat + (Math.sin(time * 1.35 + p) * 0.16 + Math.sin(time * 2.3 + p * 1.7) * 0.05) * k + spin, z: c.z + Math.sin(time * 0.6 + p) * 0.35 * k,
      yaw: Math.PI + Math.sin(time * 0.5 + p) * 0.035 * k,
      // 뱃머리(-x)가 해변(+x)을 보는 동안에는 앞뒤 기울기의 부호가 뒤집힌다. 돌아서지 않으므로 늘 그 부호다
      pitch: (Math.sin(time * 1.1 + p) * 0.045 + Math.sin(time * 1.9 + p) * 0.015) * k - (jolt + nose), roll: Math.sin(time * 0.85 + p * 1.3) * 0.06 * k + spin, afloat,
    };
  }

  /**
   * 차체 안 좌표로 본 카메라. 해치 위에서는 뱃머리(-x)를, 실내에서는 후방 램프(+x)를 본다.
   * yaw는 차체 기준이고, 월드로 옮기는 일은 camera가 한다.
   */
  private local(time: number, still: boolean): Look {
    const { t } = this;
    const sway = still ? 0 : 1;
    if (t >= HATCH.up && t < HATCH.shut) {
      const u = t - HATCH.up;
      // 왼쪽 물결을 훑고 해변으로 고개를 돌린 뒤, 포탄마다 움찔한다
      const pan = lerp(0.62, -0.12, smooth(0.2, 2.6, u)) + 0.34 * smooth(3.4, 4.2, u) - 0.42 * smooth(4.8, 5.6, u);
      const duck = smooth(HATCH.near, HATCH.shut, t);
      return {
        x: TOP.x, y: lerp(2.9, TOP.y, smooth(0, 0.7, u)) - duck * 1.1, z: TOP.z,
        yaw: Math.PI / 2 + pan, pitch: lerp(0.5, -0.03, smooth(0, 0.8, u)) + duck * 0.25, roll: Math.sin(time * 1.1) * 0.012 * sway, fov: lerp(80, 68, smooth(0, 3, u)),
      };
    }
    // 앉은 눈: 숨과 엔진 떨림. 시작할 때는 마주 앉은 분대원을, 곧 해치의 빛을 올려다본다.
    const up = t < HATCH.up ? smooth(0.7, HATCH.up, t) : 0;
    const glance = t < HATCH.up ? 0.5 : 0.42 * (1 - smooth(AT.radio + 1.2, AT.radio + 2.4, t)) - 0.3 * smooth(AT.beach + 0.9, AT.beach + 1.6, t) * (1 - smooth(AT.ramp - 0.8, AT.ramp, t));
    return {
      x: SEAT.x, y: SEAT.y + (Math.sin(time * 1.6) * 0.008 + Math.sin(time * 47) * 0.0022) * sway, z: SEAT.z,
      yaw: -Math.PI / 2 + glance, pitch: -0.1 + up * 0.8, roll: Math.sin(time * 0.9) * 0.02 * sway, fov: 66,
    };
  }
  /** 월드의 카메라. 끝나는 순간 EXIT에 선 플레이어의 눈과 같다. */
  camera(time: number, still = false): Look {
    const hull = this.pose(0, time, undefined, still);
    const q = this.local(time, still);
    // 차체를 따라 기울고, 흔들림은 몸이 조금 받아 낸다
    const [c, s] = [Math.cos(hull.yaw), Math.sin(hull.yaw)];
    // roll은 월드의 x축을 돈다 (view/coast가 차체를 세우는 순서와 같다)
    const side = q.z * c - q.x * s;
    const lift = q.x * Math.sin(hull.pitch) - side * Math.sin(hull.roll);
    const ahead = Math.cos(q.yaw + Math.PI / 2);
    const seat: Look = {
      x: hull.x + q.x * c + q.z * s, y: hull.y + q.y + lift, z: hull.z + side,
      yaw: q.yaw + hull.yaw, pitch: q.pitch + hull.pitch * 0.6 * ahead, roll: q.roll - hull.roll * 0.7 * ahead * c, fov: q.fov,
    };
    const exit: Look = { x: EXIT.x, y: EXIT.y + EYE, z: EXIT.z, yaw: Math.PI / 2, pitch: 0, roll: 0, fov: FOV };
    const k = this.over ? 1 : smooth(AT.slow - 0.1, AT.end - 0.25, this.t);
    return k ? mix(seat, exit, k) : seat;
  }

  state(): { active: boolean; phase: LandfallPhase; elapsed: number; duration: number; ramp: number; craft: { x: number; z: number } } {
    return { active: this.active, phase: this.phase, elapsed: this.active ? this.t : this.over ? AT.end : 0, duration: AT.end, ramp: this.ramp, craft: this.craft };
  }
}
