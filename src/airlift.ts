import * as THREE from 'three';
import { extra } from './beach';
import { dropAt, HELI, HELI_YAW, HOVER, ROPE_SPOT, ROPE_TOP, type HeliPose } from './core/fastrope';
import { clamp, lerp, mulberry32, smooth } from './core/math';
import { PHYS } from './core/physics';
import type { Game } from './game';
import { FastRopeView } from './view/fastrope';
import { SoldierView, type Figure } from './view/soldiers';

/** 수송헬기 한 대가 내려 주는 일: 로프를 드리울 자리(z의 부호가 물러날 쪽)와 늦게 오는 시간(초) */
export interface Sortie {
  x: number;
  z: number;
  late: number;
}
/** 한 대의 시간표(초)와 빠르기(m/s). 돌입 → 로프 → 사람마다 gap 간격으로 slide 동안 강하 → 이탈 */
export const LIFT = { approach: 2.8, far: 92, rope: 0.7, gap: 0.95, slide: 2.5, men: 5, leave: 7, run: 5.6, gone: 72 } as const;
/** 첫 편대는 해치 밖으로 보이는 해변에, 둘째 편대는 상륙한 뒤 방벽 앞의 양옆에 온다. 가운데(z 0)의 상륙로는 비워 둔다. */
export const SORTIES: readonly (readonly Sortie[])[] = [
  [{ x: -34, z: -12, late: 0 }, { x: -36, z: 14, late: 0.9 }],
  [{ x: -10, z: 16, late: 1.5 }, { x: -8.5, z: -16, late: 3.4 }],
];
const DOWN = LIFT.approach + LIFT.rope;
/** 마지막 사람이 로프를 놓는 때. 그 뒤 헬기가 물러난다. */
export const LAST_OFF = DOWN + LIFT.gap * (LIFT.men - 1) + LIFT.slide;

/** 로프를 드리운 헬기의 자세. FastRopeView의 좌표(뱃머리 +z, 로프는 ROPE_SPOT)로 적는다. t: 이 헬기의 시계 */
export function liftPose(t: number, side: number): HeliPose {
  const u = clamp(t / LIFT.approach, 0, 1);
  const fly = 1 - u * (2 - u);
  // 바다 위로 떠오르며 해변의 바깥쪽으로 돌아 나간다
  const out = Math.max(0, t - LAST_OFF - 0.4);
  const turn = 1.9 * smooth(0, 3.4, out);
  const go = 2.6 * out * out;
  return {
    x: HOVER.x - side * go * Math.sin(turn / 2), y: lerp(HELI.alt, HELI.alt + 9, fly) + Math.sin(t * 2.1) * 0.14 + out * 2.2,
    z: HOVER.z - LIFT.far * fly + go * Math.cos(turn / 2),
    yaw: HELI_YAW - side * turn, pitch: side * 0.3 * smooth(0, 1.2, out), bank: 0.13 * Math.sin(Math.PI * u) - 0.16 * smooth(0, 1.5, out),
  };
}
/** k번째 사람이 로프를 탄 정도 0..1. 헬기 안이면 음수, 땅에 내렸으면 1보다 크다. */
export const slideOf = (t: number, k: number): number => (t - DOWN - k * LIFT.gap) / LIFT.slide;

interface Bird extends Sortie {
  view: FastRopeView;
  men: Figure[];
}

/**
 * 배경의 레펠: 아군 수송헬기 편대가 해변에 로프를 드리워 병력을 내린다. 플레이어는 타지 않고, 규칙에도 끼지 않는다.
 * 헬기와 로프는 view/fastrope를, 사람은 보병의 몸을 그대로 쓴다.
 */
export class Airlift {
  private readonly group = new THREE.Group();
  private readonly troops = new SoldierView();
  private readonly views = SORTIES[0]!.map(() => new FastRopeView());
  private readonly rng = mulberry32(281);
  private birds: Bird[] = [];
  private clock = 0;
  private dust = 0;

  constructor(private readonly game: Game) {
    this.group.add(this.troops.group, ...this.views.map((v) => v.group));
  }
  get active(): boolean {
    return this.birds.length > 0;
  }
  /** wave: 몇 번째 편대인지(SORTIES의 차례) */
  open(wave: number): void {
    this.close();
    this.clock = 0;
    this.birds = SORTIES[wave]!.map((s, i) => {
      const view = this.views[i]!;
      // 화면 부품의 뱃머리(+z)를 해변(+x)으로 돌리고, 로프 자리를 s에 맞춘다
      view.group.rotation.y = Math.PI / 2;
      view.group.position.set(s.x - ROPE_SPOT.z, 0, s.z + ROPE_SPOT.x);
      return { ...s, view, men: Array.from({ length: LIFT.men }, (_, k) => extra(960 + i * LIFT.men + k, 'ally', { x: s.x, y: 0, z: s.z }, PHYS.height)) };
    });
    this.game.world.scene.add(this.group);
  }
  close(): void {
    if (!this.active) return;
    this.birds = [];
    this.group.removeFromParent();
    this.game.sound.chopper(0);
  }

  step(dt: number): void {
    const { game, birds } = this;
    if (!this.active) return;
    this.clock += dt;
    const end = LAST_OFF + Math.max(LIFT.leave, (LIFT.gone - 18) / LIFT.run);
    if (birds.every((b) => this.clock - b.late > end)) return this.close();
    // 함포나 대공포에 앉으면 보병 전장처럼 그리지 않는다
    this.group.visible = !game.manned;
    const time = game.world.time.value;
    const still = game.still.matches;
    const ear = game.camera.position;
    let near = 0;
    const seen: Figure[] = [];
    for (const b of birds) {
      const t = this.clock - b.late;
      const side = Math.sign(b.z);
      const h = liftPose(t, side);
      const flying = t > 0 && t < LAST_OFF + LIFT.leave;
      const rope = smooth(LIFT.approach, DOWN, t) * (1 - smooth(LAST_OFF, LAST_OFF + 0.4, t));
      b.view.update(time, flying ? 'hover' : 'idle', h, rope, 1, null, still);
      if (flying) near = Math.max(near, 1 - Math.hypot(b.x + h.z - HOVER.z - ear.x, h.y - ear.y, b.z - h.x + HOVER.x - ear.z) / 150);
      b.men.forEach((m, k) => {
        if (this.pose(m, slideOf(t, k), b, side, k)) seen.push(m);
      });
      if (flying && t > LIFT.approach * 0.7 && t < LAST_OFF) this.wash(b, dt);
    }
    game.sound.chopper(game.manned ? 0 : 0.75 * clamp(near, 0, 1) ** 1.4 * (game.landing.sealed ? 0.4 : 1));
    this.troops.update({ soldiers: [], time: this.clock, demo: false }, dt, game.camera, seen, this.clock);
  }
  /** 로프에 매달려 내려온 뒤 해변의 바깥쪽으로 달려 나간다. 보이지 않을 때는 false. */
  private pose(m: Figure, u: number, { x, z }: Sortie, side: number, k: number): boolean {
    if (u < 0) return false;
    if (u < 1) {
      Object.assign(m, { x: x - 0.24, y: (1 - dropAt(u)) * (ROPE_TOP - PHYS.height), z, yaw: -Math.PI / 2, chute: true });
      return true;
    }
    const run = (u - 1) * LIFT.slide * LIFT.run;
    Object.assign(m, { x: x + Math.min(run * 0.16, 1.2) * ((k % 3) - 1), y: 0, z: z + side * run, yaw: side > 0 ? Math.PI : 0, chute: false });
    return Math.abs(m.z) < LIFT.gone;
  }
  /** 로터 바람에 밀려나는 모래와 물보라 */
  private wash({ x, z }: Sortie, dt: number): void {
    for (this.dust += dt * (this.game.still.matches ? 4 : 14); this.dust >= 1; this.dust--) {
      const a = this.rng() * Math.PI * 2;
      const r = 2 + this.rng() * 4;
      this.game.fx.emit({ x: x + Math.cos(a) * r, y: 0.2, z: z + Math.sin(a) * r, vx: Math.cos(a) * 4, vy: 0.6 + this.rng(), vz: Math.sin(a) * 4, life: 1.3, size: 0.6, grow: 2.6, color: x < -48 ? 0xe6f0f2 : 0xc7b089, alpha: 0.3, drag: 1.6 });
    }
  }

  state() {
    return { active: this.active, clock: this.clock, birds: this.birds.map((b) => ({ x: b.x, z: b.z, t: this.clock - b.late })), roping: this.birds.flatMap((b) => b.men.filter((m) => m.chute)).length };
  }
}
