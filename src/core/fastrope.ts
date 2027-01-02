import { clamp, lerp, smooth } from './math';

/**
 * 수송헬기 고속 레펠 강하. 상륙돌격차 대신 해변 상공의 호버링 헬기에서 굵은 로프를 타고 내려와
 * 물가 북쪽에 내리는 1인칭 진입 연출이다. 접안 시네마틱(core/landfall)과 같이 누를 것도 맞힐 것도 없고,
 * 자기 시계 하나로 흐르다가 끝나는 순간 카메라가 플레이어의 눈과 정확히 겹친다.
 */
export type RopePhase = 'idle' | 'approach' | 'hover' | 'rope' | 'descend' | 'land' | 'ready' | 'done' | 'skipped';
/** 장면마다 걸리는 시간(초): 헬기 돌입 → 호버링·문 열기 → 로프 잡기 → 강하 → 착지 충격 → 무장하고 일어서기 */
export const FASTROPE = { approach: 2.4, hover: 1.8, rope: 1, descend: 4.4, land: 0.6, ready: 0.9 } as const;
export type RopeScene = keyof typeof FASTROPE;
export const ROPE_SCENES = Object.keys(FASTROPE) as readonly RopeScene[];
/** 장면이 시작되는 때 */
export const ROPE_AT = (() => {
  let t = 0;
  const at = {} as Record<RopeScene, number>;
  for (const s of ROPE_SCENES) {
    at[s] = t;
    t += FASTROPE[s];
  }
  return { ...at, end: t };
})();
const sceneAt = (t: number): RopeScene => ROPE_SCENES.filter((s) => t >= ROPE_AT[s]).at(-1)!;

/** 착지점: 물가 북쪽 모래밭. 해변으로 걸어 들어가면 해변 하선이 이어지고, 둔덕 엄폐물이 7m 앞에 있다. */
export const ROPE_SPOT = { x: -49.4, y: 0, z: 15.4 } as const;
/** 헬기: 지면에서 배까지의 높이, 해변 밖 먼바다에서 들어오는 거리, 좌우로 기우는 각(라디안) */
export const HELI = { alt: 15.2, approach: 86, bank: 0.2 } as const;
/** 헬기 몸체 좌표(로컬): 뱃머리 +x, 문은 왼쪽(-z). 로프가 매달리는 문틀의 자리 */
export const ROPE_MOUNT = { x: 0.25, y: 0.35, z: -2.55 } as const;
/** 로프의 굵기와, 헬기 문 안의 눈(카메라) 자리 */
export const ROPE = { r: 0.062, cam: { x: 0.25, y: 1.25, z: -1.55 } } as const;
/** 착지 뒤 플레이어의 눈높이와 화각 */
export const ROPE_EYE = 1.6;
export const ROPE_FOV = 75;
/** 호버링하는 동안 헬기가 서 있는 회전(라디안): 뱃머리는 +z, 문은 해변(+x)을 본다 */
export const HELI_YAW = -Math.PI / 2;
/** 로프를 타는 동안 카메라가 로프에서 비켜 선 자리 */
const CAM_OFF = { x: -0.3, z: 0.04 } as const;

export interface RopeLook {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;
  fov: number;
}
export interface HeliPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  bank: number;
}
export type RopeCueId = 'door' | 'rope' | 'grab' | 'descend' | 'touch' | 'release' | 'ready' | 'go';
export interface RopeCue {
  at: number;
  id: RopeCueId;
}
export const ROPE_CUES: readonly RopeCue[] = [
  { at: ROPE_AT.hover + 0.15, id: 'door' },
  { at: ROPE_AT.hover + 0.7, id: 'rope' },
  { at: ROPE_AT.rope + 0.1, id: 'grab' },
  { at: ROPE_AT.descend + 0.05, id: 'descend' },
  { at: ROPE_AT.land, id: 'touch' },
  { at: ROPE_AT.land + 0.42, id: 'release' },
  { at: ROPE_AT.ready + 0.2, id: 'ready' },
  { at: ROPE_AT.end, id: 'go' },
];

/** 헬기 로컬 좌표를 월드로 옮긴다 (옆으로 기운 정도는 무시한 근사) */
export function heliToWorld(h: Pick<HeliPose, 'x' | 'y' | 'z' | 'yaw'>, lx: number, ly: number, lz: number): { x: number; y: number; z: number } {
  const [c, s] = [Math.cos(h.yaw), Math.sin(h.yaw)];
  return { x: h.x + lx * c + lz * s, y: h.y + ly, z: h.z - lx * s + lz * c };
}
/** 호버링 자리: 로프가 착지점 바로 위에 드리우도록 헬기 몸통을 옮겨 둔다 */
export const HOVER = (() => {
  const at = heliToWorld({ x: 0, y: 0, z: 0, yaw: HELI_YAW }, ROPE_MOUNT.x, 0, ROPE_MOUNT.z);
  return { x: ROPE_SPOT.x - at.x, z: ROPE_SPOT.z - at.z, yaw: HELI_YAW } as const;
})();
/** 로프가 매달린 높이(지면 기준)와 카메라가 내려앉을 자리 */
export const ROPE_TOP = HELI.alt + ROPE_MOUNT.y;
/** 강하 진행 0..1: 처음엔 조금 무겁게 떨어지고 바닥 앞에서 장갑으로 로프를 감아 멈춘다 */
export const dropAt = (u: number): number => {
  const k = clamp(u, 0, 1);
  const heavy = k * k * (2.1 - 1.1 * k);
  return clamp(heavy - 0.06 * smooth(0.82, 1, k) * (1 - smooth(0.82, 1, k)) * 4, 0, 1);
};

export class FastRope {
  phase: RopePhase = 'idle';
  /** 연출 시계(초) */
  t = 0;

  get active(): boolean {
    return ROPE_SCENES.includes(this.phase as RopeScene);
  }
  get over(): boolean {
    return this.phase === 'done' || this.phase === 'skipped';
  }
  start(): void {
    this.phase = 'approach';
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
  /** 이번 걸음에 지나친 일들 */
  step(dt: number): RopeCue[] {
    if (!this.active || !(dt > 0)) return [];
    const from = this.t;
    this.t = Math.min(ROPE_AT.end, from + dt);
    this.phase = this.t >= ROPE_AT.end ? 'done' : sceneAt(this.t);
    return ROPE_CUES.filter((c) => c.at > from && c.at <= this.t);
  }
  /** 자동 검증용: 장면의 어느 때로 바로 옮긴다 */
  seek(sec: number): boolean {
    if (!this.active || !Number.isFinite(sec)) return false;
    this.t = clamp(sec, 0, ROPE_AT.end - 0.01);
    this.phase = sceneAt(this.t);
    return true;
  }
  /** 강하 진행 0..1 (로프를 타기 전에는 0, 착지하면 1) */
  get drop(): number {
    if (this.over) return 1;
    if (this.t < ROPE_AT.descend) return 0;
    return dropAt((this.t - ROPE_AT.descend) / FASTROPE.descend);
  }
  /** 로프가 풀려 내려온 정도 0..1 */
  get ropeOut(): number {
    if (this.over) return 1;
    return smooth(ROPE_AT.hover + 0.55, ROPE_AT.rope + FASTROPE.rope, this.t);
  }
  /** 플레이어의 발 높이: 강하하는 동안에는 로프 위, 착지하면 땅 */
  get feet(): number {
    if (this.over) return ROPE_SPOT.y;
    const top = ROPE_TOP - 0.35;
    return lerp(top, ROPE_SPOT.y, this.drop);
  }
  /** 로프를 잡기 전까지의 시선 방향: 헬기 문에서 해변을 내려다본다 */
  get heli(): HeliPose {
    const { approach, hover } = FASTROPE;
    const u = clamp(this.t / approach, 0, 1);
    const fly = 1 - smooth(0, 1, u);
    const bob = this.active && !this.over ? 1 : 0;
    return {
      x: HOVER.x - HELI.approach * fly,
      y: lerp(HELI.alt + 7, HELI.alt, smooth(0, 1, clamp(this.t / (approach + hover * 0.5), 0, 1))) + Math.sin(this.t * 2.3) * 0.12 * bob,
      z: HOVER.z + Math.sin(this.t * 0.7) * 0.35 * (1 - u) + Math.sin(this.t * 1.9) * 0.08 * bob,
      yaw: HOVER.yaw + Math.sin(this.t * 0.9) * 0.03 * bob,
      pitch: 0.1 * fly + Math.sin(this.t * 1.7) * 0.012 * bob,
      bank: -HELI.bank * fly + Math.sin(this.t * 1.4) * 0.02 * bob,
    };
  }

  /** 카메라: 헬기 문 안에서 해변을 보다가, 로프를 잡고 내려와, 착지해 일어선다. 끝나면 플레이어의 눈과 같다. */
  camera(time: number, still = false): RopeLook {
    const eye: RopeLook = { x: ROPE_SPOT.x, y: ROPE_SPOT.y + ROPE_EYE, z: ROPE_SPOT.z, yaw: -Math.PI / 2, pitch: 0, roll: 0, fov: ROPE_FOV };
    if (this.over) return eye;
    const { t } = this;
    const sway = still ? 0 : 1;
    const h = this.heli;
    // 문 안의 눈: 헬기와 함께 흔들리며 해변을 내려다본다
    const inCabin = (): RopeLook => {
      const p = heliToWorld(h, ROPE.cam.x, ROPE.cam.y, ROPE.cam.z);
      const down = smooth(ROPE_AT.approach * 0.4, ROPE_AT.hover + 0.4, t);
      const hang = smooth(ROPE_AT.hover + 0.2, ROPE_AT.rope + 0.4, t);
      return {
        x: p.x + Math.sin(t * 1.8) * 0.02 * sway, y: p.y + Math.sin(t * 2.2 + 1) * 0.025 * sway, z: p.z + Math.sin(t * 1.5 + 2) * 0.02 * sway,
        yaw: -Math.PI / 2 + lerp(0.28, 0, smooth(0, 1, clamp(t / ROPE_AT.approach, 0, 1))) + Math.sin(t * 0.8) * 0.02 * sway,
        pitch: lerp(-0.36, -0.82, down) - 0.3 * hang, roll: h.bank * 0.55 * (1 - down) + Math.sin(t * 1.1) * 0.012 * sway, fov: lerp(84, 78, down),
      };
    };
    // 로프 위의 눈: 착지점 바로 곁에서 아래를 보며 내려온다
    const onRope = (k: number, y: number, pitch: number, fov: number, extra = 0): RopeLook => ({
      x: ROPE_SPOT.x + CAM_OFF.x + Math.sin(time * 1.3) * 0.03 * sway * k, y: y + extra, z: ROPE_SPOT.z + CAM_OFF.z + Math.sin(time * 1.1 + 1) * 0.03 * sway * k,
      yaw: -Math.PI / 2 + Math.sin(time * 0.9) * 0.04 * sway * k, pitch: pitch + Math.sin(time * 1.7) * 0.02 * sway * k, roll: Math.sin(time * 1.2) * 0.035 * sway * k, fov,
    });
    if (t < ROPE_AT.rope + 0.35) return inCabin();
    if (t < ROPE_AT.descend) {
      // 로프를 잡고 몸을 돌려 아래를 본다
      const grab = smooth(ROPE_AT.rope + 0.35, ROPE_AT.descend, t);
      const top = ROPE_TOP - 0.35;
      const q = onRope(grab, lerp(ROPE_TOP - 0.1, top, grab), lerp(-1.08, -1.2, grab), lerp(78, 76, grab));
      return q;
    }
    if (t < ROPE_AT.land) {
      const u = (t - ROPE_AT.descend) / FASTROPE.descend;
      const slide = (1 - u) * 0.25;
      const top = ROPE_TOP - 0.35;
      // 내려오는 동안 로프가 몸을 따라 미끄러지는 잔떨림
      return onRope(1, lerp(top, ROPE_SPOT.y + ROPE_EYE, this.drop), lerp(-1.2, -1.08, u), lerp(76, 74, u), Math.sin(t * 9.3) * 0.018 * sway + Math.sin(t * 15.1) * 0.01 * sway * slide * 8);
    }
    if (t < ROPE_AT.ready) {
      // 착지 충격: 무릎이 꺾이며 눈이 내려앉았다가 돌아온다. 화각이 한 번 튄다
      const u = (t - ROPE_AT.land) / FASTROPE.land;
      const dip = Math.sin(Math.min(1, u * 1.6) * Math.PI) * 0.55;
      const punch = Math.exp(-u * 3.4) * Math.sin(Math.min(1, u * 2.2) * Math.PI * 0.5) * 9;
      return {
        x: ROPE_SPOT.x, y: ROPE_SPOT.y + ROPE_EYE - dip, z: ROPE_SPOT.z,
        yaw: -Math.PI / 2, pitch: lerp(-1.02, -0.3, smooth(0.08, 0.7, u)) - dip * 0.15, roll: Math.sin(u * 9) * 0.03 * (1 - u) * sway * 10 * 0.12,
        fov: ROPE_FOV + punch,
      };
    }
    // 일어서며 총을 든다: 고개를 들고 화각이 제자리로
    const u = clamp((t - ROPE_AT.ready) / FASTROPE.ready, 0, 1);
    const k = smooth(0, 1, u);
    return { x: lerp(ROPE_SPOT.x, eye.x, k), y: lerp(ROPE_SPOT.y + ROPE_EYE - 0.12, eye.y, k), z: ROPE_SPOT.z, yaw: -Math.PI / 2, pitch: lerp(-0.3, 0, k), roll: lerp(0.01, 0, k), fov: lerp(ROPE_FOV + 2, ROPE_FOV, k) };
  }

  state(): { active: boolean; phase: RopePhase; elapsed: number; duration: number; drop: number; rope: number; spot: { x: number; z: number } } {
    return { active: this.active, phase: this.phase, elapsed: this.active ? this.t : this.over ? ROPE_AT.end : 0, duration: ROPE_AT.end, drop: this.drop, rope: this.ropeOut, spot: { x: ROPE_SPOT.x, z: ROPE_SPOT.z } };
  }
}
